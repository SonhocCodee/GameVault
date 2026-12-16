import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  initDb,
  closeDb,
  createGame,
  createSession,
  deleteSession,
  getSessionById,
  getStoredMonitorProfile,
  getPowerTodayTotals,
} from '../src/main/db.ts';
import {
  decodeEdidUint16Array,
  computeDiagonalInches,
  buildMonitorKey,
  normalizeDisplayDevicePath,
  isDummyOrVirtualMonitor,
  parseWmiMonitorJson,
  MonitorPowerManager,
} from '../src/main/power/monitor-power.ts';
import {
  parseHwinfoSharedMemoryBuffer,
  CpuPowerMonitor,
} from '../src/main/power/cpu-power.ts';
import {
  ADL_PMLOG_SENSOR,
  parseAdlPmLogSensors,
  parseNvidiaSmiOutput,
  GpuPowerMonitor,
} from '../src/main/power/gpu-power.ts';
import { PowerService } from '../src/main/power/power-service.ts';
import { DeviceCoolingDetector } from '../src/main/power/device-cooling.ts';
import { FpsMonitor } from '../src/main/fps-monitor.ts';

function toUint16Chars(str) {
  return [...str].map((ch) => ch.charCodeAt(0)).concat([0]);
}

function buildHwinfoBuffer(sensors, readings) {
  const headerSize = 44;
  const sensorSize = 264;
  const readingSize = 316;
  const sensorOffset = headerSize;
  const readingOffset = sensorOffset + sensors.length * sensorSize;
  const totalSize = readingOffset + readings.length * readingSize;
  const buf = Buffer.alloc(totalSize);

  buf.writeUInt32LE(0x53695748, 0); // 'HWiS'
  buf.writeUInt32LE(1, 4);
  buf.writeUInt32LE(0, 8);
  buf.writeBigInt64LE(123456789n, 12);
  buf.writeUInt32LE(sensorOffset, 20);
  buf.writeUInt32LE(sensorSize, 24);
  buf.writeUInt32LE(sensors.length, 28);
  buf.writeUInt32LE(readingOffset, 32);
  buf.writeUInt32LE(readingSize, 36);
  buf.writeUInt32LE(readings.length, 40);

  sensors.forEach((name, idx) => {
    const base = sensorOffset + idx * sensorSize;
    buf.writeUInt32LE(idx + 1, base);
    buf.writeUInt32LE(0, base + 4);
    buf.write(name.slice(0, 127), base + 8, 'latin1');
    buf.write(name.slice(0, 127), base + 136, 'latin1');
  });

  readings.forEach((r, idx) => {
    const base = readingOffset + idx * readingSize;
    buf.writeUInt32LE(r.type, base);
    buf.writeUInt32LE(r.sensorIndex, base + 4);
    buf.writeUInt32LE(idx + 10, base + 8);
    buf.write(r.label.slice(0, 127), base + 12, 'latin1');
    buf.write(r.label.slice(0, 127), base + 140, 'latin1');
    buf.write((r.unit || '').slice(0, 15), base + 268, 'latin1');
    buf.writeDoubleLE(r.value, base + 284);
  });

  return buf;
}

describe('Monitor EDID, DDC/CI & Resolution Chain', () => {
  let db;

  beforeEach(() => {
    closeDb();
    db = initDb(':memory:');
  });

  afterEach(() => {
    closeDb();
  });

  it('decodes WmiMonitorID uint16 arrays, computes diagonal inches, and builds sanitized keys', () => {
    assert.equal(decodeEdidUint16Array(toUint16Chars('DEL')), 'DEL');
    assert.equal(decodeEdidUint16Array([65, 49, 66, 50, 0, 0]), 'A1B2');
    assert.equal(decodeEdidUint16Array(null), '');

    // 60cm x 34cm -> ~27.1 inches
    const diag27 = computeDiagonalInches(60, 34);
    assert.ok(diag27 !== null && Math.abs(diag27 - 27.1) < 0.2);
    assert.equal(computeDiagonalInches(0, 34), null);

    assert.deepEqual(buildMonitorKey('DEL', 'A1B2', 'DELL U2723QE'), {
      monitorKey: 'DELA1B2',
      isSynthetic: false,
    });
    assert.deepEqual(buildMonitorKey('', '', '!!!'), {
      monitorKey: 'VIRTUAL_DISPLAY',
      isSynthetic: true,
    });

    const wmiJson = JSON.stringify({
      ids: [
        {
          InstanceName: 'DISPLAY\\DELA1B2\\5&1111&0&UID100_0',
          ManufacturerName: toUint16Chars('DEL'),
          ProductCodeID: toUint16Chars('A1B2'),
          UserFriendlyName: toUint16Chars('DELL U2723QE'),
          SerialNumberID: toUint16Chars('SN001'),
        },
      ],
      params: [
        {
          InstanceName: 'DISPLAY\\DELA1B2\\5&1111&0&UID100_0',
          MaxHorizontalImageSize: 60,
          MaxVerticalImageSize: 34,
        },
      ],
      conn: [
        {
          InstanceName: 'DISPLAY\\DELA1B2\\5&1111&0&UID100_0',
          VideoOutputTechnology: 10,
        },
      ],
      bright: [],
    });

    const parsed = parseWmiMonitorJson(wmiJson);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].manufacturer, 'DEL');
    assert.equal(parsed[0].productCode, 'A1B2');
    assert.equal(parsed[0].friendlyName, 'DELL U2723QE');
    assert.equal(parsed[0].isLaptopInternal, false);
    assert.ok(parsed[0].diagonalInches !== null && parsed[0].diagonalInches > 26.5);
  });

  it('preserves distinct instanceId entries for identical dual monitors and sums liveWatts', async () => {
    const manager = new MonitorPowerManager({
      db,
      wmiProvider: async () => [
        {
          instanceName: 'DISPLAY\\DELA1B2\\5&AAA&0&UID1_0',
          manufacturer: 'DEL',
          productCode: 'A1B2',
          friendlyName: 'DELL U2723QE',
          serialNumber: 'SN1',
          diagonalInches: 27,
          isLaptopInternal: false,
          wmiBrightnessPct: null,
        },
        {
          instanceName: 'DISPLAY\\DELA1B2\\5&BBB&0&UID2_0',
          manufacturer: 'DEL',
          productCode: 'A1B2',
          friendlyName: 'DELL U2723QE',
          serialNumber: 'SN2',
          diagonalInches: 27,
          isLaptopInternal: false,
          wmiBrightnessPct: null,
        },
      ],
      screenProvider: () => [
        { id: 1, bounds: { x: 0, y: 0, width: 3840, height: 2160 }, size: { width: 3840, height: 2160 }, displayFrequency: 60, internal: false },
        { id: 2, bounds: { x: 3840, y: 0, width: 3840, height: 2160 }, size: { width: 3840, height: 2160 }, displayFrequency: 60, internal: false },
      ],
      ddcProvider: () => [
        { index: 0, deviceName: 'DISPLAY1', bounds: { left: 0, top: 0, right: 3840, bottom: 2160 }, ddcSupported: true, brightnessPct: 100, vcpDisplayState: 'on' },
        { index: 1, deviceName: 'DISPLAY2', bounds: { left: 3840, top: 0, right: 7680, bottom: 2160 }, ddcSupported: true, brightnessPct: 50, vcpDisplayState: 'on' },
      ],
    });

    const snapshot = await manager.sample();
    assert.equal(snapshot.monitors.length, 2);
    assert.notEqual(snapshot.monitors[0].instanceId, snapshot.monitors[1].instanceId);
    assert.equal(snapshot.monitors[0].monitorKey, 'DELA1B2');
    assert.equal(snapshot.monitors[1].monitorKey, 'DELA1B2');
    assert.equal(snapshot.monitors[0].source, 'preset');
    assert.equal(snapshot.monitors[0].effectiveRatedWatts, 28);
    // 28W @ 100% = 28W; 28W @ 50% = 28 * (0.30 + 0.35) = 18.2W => sum = 46.2W
    assert.ok(Math.abs(snapshot.monitors[0].liveWatts - 28) < 0.1);
    assert.ok(Math.abs(snapshot.monitors[1].liveWatts - 18.2) < 0.1);
    assert.ok(Math.abs(snapshot.totalMonitorWatts - 46.2) < 0.1);
    manager.dispose();
  });

  it('resolves manual -> preset -> cloud_cache -> heuristic and skips Worker sync for synthetic displays', async () => {
    const fetchCalls = [];
    const mockFetch = async (url, init = {}) => {
      fetchCalls.push({ url: String(url), method: init.method || 'GET', body: init.body });
      if (String(url).includes('/api/monitors/UNK9999') && (init.method || 'GET') === 'GET') {
        return new Response(JSON.stringify({ found: false }), { status: 200 });
      }
      if (String(url).includes('/api/monitors/CLD1111') && (init.method || 'GET') === 'GET') {
        return new Response(
          JSON.stringify({ found: true, monitor: { monitor_key: 'CLD1111', rated_watts: 41.5 } }),
          { status: 200 },
        );
      }
      if (String(url).includes('/api/monitors/cache') && init.method === 'POST') {
        return new Response(JSON.stringify({ cached: true }), { status: 201 });
      }
      return new Response(JSON.stringify({ found: false }), { status: 404 });
    };

    // 1. Heuristic + POST /api/monitors/cache when un-cached
    const mgr1 = new MonitorPowerManager({
      db,
      fetchImpl: mockFetch,
      getWorkerBaseUrl: () => 'https://worker.test',
      getAuthToken: async () => 'jwt-token',
      wmiProvider: async () => [
        {
          instanceName: 'DISPLAY\\UNK9999\\1',
          manufacturer: 'UNK',
          productCode: '9999',
          friendlyName: 'Generic 27 Monitor',
          serialNumber: '',
          diagonalInches: 27,
          isLaptopInternal: false,
          wmiBrightnessPct: null,
        },
      ],
      screenProvider: () => [
        { id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, size: { width: 2560, height: 1440 }, displayFrequency: 144 },
      ],
      ddcProvider: () => [],
    });

    const snap1 = await mgr1.sample();
    assert.equal(snap1.monitors[0].source, 'heuristic');
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(fetchCalls.some((c) => c.url.endsWith('/api/monitors/UNK9999') && c.method === 'GET'));
    assert.ok(fetchCalls.some((c) => c.url.endsWith('/api/monitors/cache') && c.method === 'POST'));

    // Manual override beats heuristic
    const afterManual = mgr1.setManualWatts('UNK9999', 55);
    assert.equal(afterManual[0].source, 'manual');
    assert.equal(afterManual[0].effectiveRatedWatts, 55);
    mgr1.dispose();

    // 2. Cloud cache hit updates SQLite & profile
    const mgr2 = new MonitorPowerManager({
      db,
      fetchImpl: mockFetch,
      getWorkerBaseUrl: () => 'https://worker.test',
      getAuthToken: async () => 'jwt-token',
      wmiProvider: async () => [
        {
          instanceName: 'DISPLAY\\CLD1111\\1',
          manufacturer: 'CLD',
          productCode: '1111',
          friendlyName: 'Cloud Panel 32',
          serialNumber: '',
          diagonalInches: 32,
          isLaptopInternal: false,
          wmiBrightnessPct: null,
        },
      ],
      screenProvider: () => [],
      ddcProvider: () => [],
    });
    await mgr2.sample();
    await new Promise((r) => setTimeout(r, 30));
    const storedCloud = getStoredMonitorProfile('CLD1111', db);
    assert.ok(storedCloud);
    assert.equal(storedCloud.source, 'cloud_cache');
    assert.equal(storedCloud.estimated_watts, 41.5);
    mgr2.dispose();

    // 3. Synthetic display (empty WMI & non-EDID screen) NEVER calls Worker API
    fetchCalls.length = 0;
    const mgr3 = new MonitorPowerManager({
      db,
      fetchImpl: mockFetch,
      getWorkerBaseUrl: () => 'https://worker.test',
      getAuthToken: async () => 'jwt-token',
      wmiProvider: async () => [],
      screenProvider: () => [],
      ddcProvider: () => [],
    });
    const snap3 = await mgr3.sample();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(snap3.monitors[0].isSynthetic, true);
    assert.equal(fetchCalls.length, 0);
    mgr3.dispose();
  });

  it('handles DDC/CI unsupported monitors gracefully, caches unsupported until topology change, and zeroes watts when off', async () => {
    let ddcCallCount = 0;
    let skipCountObserved = 0;
    const mgr = new MonitorPowerManager({
      db,
      wmiProvider: async () => [
        {
          instanceName: 'DISPLAY\\DELA1B2\\1',
          manufacturer: 'DEL',
          productCode: 'A1B2',
          friendlyName: 'DELL U2723QE',
          serialNumber: '',
          diagonalInches: 27,
          isLaptopInternal: false,
          wmiBrightnessPct: null,
        },
      ],
      screenProvider: () => [],
      ddcProvider: (skipIndices) => {
        ddcCallCount++;
        skipCountObserved = skipIndices ? skipIndices.size : 0;
        if (skipIndices?.has(0)) return [];
        return [
          {
            index: 0,
            deviceName: 'DISPLAY1',
            bounds: { left: 0, top: 0, right: 2560, bottom: 1440 },
            ddcSupported: false,
            brightnessPct: null,
            vcpDisplayState: null,
          },
        ];
      },
    });

    const s1 = await mgr.sample();
    assert.equal(ddcCallCount, 1);
    assert.equal(s1.monitors[0].ddcSupported, false);
    assert.equal(s1.monitors[0].brightnessPct, null);
    assert.equal(s1.monitors[0].liveWatts, 28); // 100% brightness fallback

    // Force DDC poll time window without topology refresh -> skips unsupported monitor
    mgr['lastDdcPollAt'] = 0;
    await mgr.sample();
    assert.equal(ddcCallCount, 1); // Skipped calling ddcProvider because all monitors marked unsupported

    // Display off state zeroes live monitor watts
    mgr.setDisplayState('off');
    const sOff = await mgr.sample();
    assert.equal(sOff.totalMonitorWatts, 0);
    assert.equal(sOff.overallDisplayState, 'off');

    // Topology refresh clears cached unsupported flag
    mgr.setDisplayState('on');
    await mgr.refreshMonitors(true);
    assert.equal(ddcCallCount, 2);
    assert.equal(skipCountObserved, 0);
    mgr.dispose();
  });

  it('normalizes Windows DisplayConfig paths, excludes inactive WMI monitors and dummy plugs without synthetic fallback', async () => {
    const qdcPath = '\\\\?\\DISPLAY#XMI27A1#7&224dc68&1&UID264#{e6f07b5f-ee97-4a90-b076-33f57bf4eaa7}';
    const wmiPath = 'DISPLAY\\XMI27A1\\7&224dc68&1&UID264_0';
    assert.equal(normalizeDisplayDevicePath(qdcPath), normalizeDisplayDevicePath(wmiPath));
    assert.equal(normalizeDisplayDevicePath(wmiPath), 'display\\xmi27a1\\7&224dc68&1&uid264');

    assert.equal(
      isDummyOrVirtualMonitor({
        instanceName: 'DISPLAY\\BBC0104\\7&224dc68&1&UID265_0',
        manufacturer: 'BBC',
        productCode: '0104',
        friendlyName: 'HDP-V104',
      }),
      true,
    );
    assert.equal(
      isDummyOrVirtualMonitor({
        instanceName: wmiPath,
        manufacturer: 'XMI',
        productCode: '27A1',
        friendlyName: 'Mi Monitor',
      }),
      false,
    );

    const xmiRecord = {
      instanceName: wmiPath,
      manufacturer: 'XMI',
      productCode: '27A1',
      friendlyName: 'Mi Monitor',
      serialNumber: '6305910043869',
      diagonalInches: 27,
      isLaptopInternal: false,
      wmiBrightnessPct: null,
    };
    const dummyRecord = {
      instanceName: 'DISPLAY\\BBC0104\\7&224dc68&1&UID265_0',
      manufacturer: 'BBC',
      productCode: '0104',
      friendlyName: 'HDP-V104',
      serialNumber: '2576980377',
      diagonalInches: null,
      isLaptopInternal: false,
      wmiBrightnessPct: null,
    };
    const secondRealRecord = {
      instanceName: 'DISPLAY\\DEL41C6\\7&224dc68&1&UID266_0',
      manufacturer: 'DEL',
      productCode: '41C6',
      friendlyName: 'DELL U2723QE',
      serialNumber: 'SN2',
      diagonalInches: 27,
      isLaptopInternal: false,
      wmiBrightnessPct: null,
    };

    // 1. "PC screen only": QueryDisplayConfig returns only XMI27A1, and even if BBC0104 is in activePaths it's excluded as dummy
    const mgrPcOnly = new MonitorPowerManager({
      db,
      wmiProvider: async () => [xmiRecord, dummyRecord, secondRealRecord],
      screenProvider: () => [
        { id: 1, label: 'Mi Monitor', bounds: { x: 0, y: 0, width: 2560, height: 1440 }, size: { width: 2560, height: 1440 }, displayFrequency: 100, internal: false },
      ],
      activePathsProvider: () => new Set([normalizeDisplayDevicePath(qdcPath), normalizeDisplayDevicePath(dummyRecord.instanceName)]),
      ddcProvider: () => [],
    });
    const snapPcOnly = await mgrPcOnly.sample();
    assert.equal(snapPcOnly.monitors.length, 1);
    assert.equal(snapPcOnly.monitors[0].monitorKey, 'XMI27A1');
    assert.equal(snapPcOnly.monitors[0].source, 'preset');
    assert.equal(snapPcOnly.totalMonitorWatts, 28);
    mgrPcOnly.dispose();

    // 2. Fallback when activePathsProvider returns null: unmatched WMI monitor is skipped when screenProvider has fewer active displays
    const mgrFallback = new MonitorPowerManager({
      db,
      wmiProvider: async () => [xmiRecord, secondRealRecord],
      screenProvider: () => [
        { id: 1, label: 'Mi Monitor', bounds: { x: 0, y: 0, width: 2560, height: 1440 }, size: { width: 2560, height: 1440 }, displayFrequency: 100, internal: false },
      ],
      activePathsProvider: () => null,
      ddcProvider: () => [],
    });
    const snapFallback = await mgrFallback.sample();
    assert.equal(snapFallback.monitors.length, 1);
    assert.equal(snapFallback.monitors[0].monitorKey, 'XMI27A1');
    mgrFallback.dispose();

    // 3. When WMI returns only dummy plugs, totalMonitorWatts stays 0 without spawning synthetic 20W Default Display
    const mgrDummyOnly = new MonitorPowerManager({
      db,
      wmiProvider: async () => [dummyRecord],
      screenProvider: () => [],
      activePathsProvider: () => new Set([normalizeDisplayDevicePath(dummyRecord.instanceName)]),
      ddcProvider: () => [],
    });
    const snapDummyOnly = await mgrDummyOnly.sample();
    assert.equal(snapDummyOnly.monitors.length, 0);
    assert.equal(snapDummyOnly.totalMonitorWatts, 0);
    mgrDummyOnly.dispose();
  });
});

describe('Hardware Sensor Parsers & PowerService 24/7 Loop', () => {
  let db;
  let tempDir;

  beforeEach(() => {
    closeDb();
    db = initDb(':memory:');
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv_power_m3_'));
  });

  afterEach(() => {
    closeDb();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('parses HWiNFO shared memory buffers and nvidia-smi CSV output safely', () => {
    const buf = buildHwinfoBuffer(
      ['CPU [#0]: AMD Ryzen 7 7800X3D', 'GPU [#0]: NVIDIA GeForce RTX 4070'],
      [
        { type: 5, sensorIndex: 0, label: 'CPU Package Power', unit: 'W', value: 78.4 },
        { type: 7, sensorIndex: 0, label: 'Total CPU Usage', unit: '%', value: 42.5 },
        { type: 5, sensorIndex: 1, label: 'GPU Power', unit: 'W', value: 185.2 },
      ],
    );
    const parsed = parseHwinfoSharedMemoryBuffer(buf);
    assert.ok(parsed);
    assert.equal(parsed.readings.length, 3);
    assert.equal(parsed.readings[0].value, 78.4);
    assert.equal(parsed.readings[2].label, 'GPU Power');

    const smi = parseNvidiaSmiOutput('192.4, 88, 67, NVIDIA GeForce RTX 4070\r\n');
    assert.ok(smi);
    assert.equal(smi.source, 'nvidia_smi');
    assert.equal(smi.watts, 192.4);
    assert.equal(smi.loadPct, 88);
    assert.equal(smi.tempC, 67);
  });

  it('parses AMD ADL PMLog sensors using official ADL_PMLOG_SENSORS indices (RDNA3 & RDNA2)', () => {
    // RDNA3 RX 7800 XT live sensor pattern: idx 1 (GFXCLK)=1338, idx 8 (Edge Temp)=52, idx 19 (GFX Activity)=21, idx 27 (Hotspot)=60, idx 48 (SSAPU)=0, idx 73 (Board Power)=57
    const rdna3Sensors = Array.from({ length: 256 }, () => ({ supported: 0, value: 0 }));
    rdna3Sensors[1] = { supported: 1, value: 1338 };
    rdna3Sensors[8] = { supported: 1, value: 52 };
    rdna3Sensors[19] = { supported: 1, value: 21 };
    rdna3Sensors[27] = { supported: 1, value: 60 };
    rdna3Sensors[48] = { supported: 1, value: 0 };
    rdna3Sensors[ADL_PMLOG_SENSOR.BOARD_POWER] = { supported: 1, value: 57 };

    const rdna3 = parseAdlPmLogSensors(rdna3Sensors, 'AMD Radeon RX 7800 XT');
    assert.ok(rdna3);
    assert.equal(rdna3.source, 'adlx');
    assert.equal(rdna3.watts, 57);
    assert.equal(rdna3.tempC, 52);
    assert.equal(rdna3.loadPct, 21);

    // RDNA2 fallback when BOARD_POWER (73) is unsupported -> ASIC_POWER (23)
    const rdna2Sensors = Array.from({ length: 256 }, () => ({ supported: 0, value: 0 }));
    rdna2Sensors[ADL_PMLOG_SENSOR.ASIC_POWER] = { supported: 1, value: 145 };
    rdna2Sensors[ADL_PMLOG_SENSOR.TEMPERATURE_EDGE] = { supported: 1, value: 68 };
    rdna2Sensors[ADL_PMLOG_SENSOR.INFO_ACTIVITY_GFX] = { supported: 1, value: 95 };

    const rdna2 = parseAdlPmLogSensors(rdna2Sensors, 'AMD Radeon RX 6800');
    assert.ok(rdna2);
    assert.equal(rdna2.watts, 145);
    assert.equal(rdna2.tempC, 68);
    assert.equal(rdna2.loadPct, 95);
  });

  it('estimates GPU power via Windows PDH / TDP fallback when vendor DLLs are unavailable (e.g. AMD PRO Edition RX 9070 XT)', async () => {
    const gpu = new GpuPowerMonitor('AMD Radeon RX 9070 XT');
    gpu['adlxChecked'] = true;
    gpu['adlChecked'] = true;
    gpu['igclChecked'] = true;
    gpu['nvmlChecked'] = true;
    gpu['pdhGpuChecked'] = true;
    gpu['sampleNvidiaSmi'] = async () => null;
    gpu['sampleHwinfoGpu'] = () => null;
    gpu['samplePdhGpuLoad'] = () => 50;

    const reading = await gpu.sample();
    assert.equal(reading.source, 'estimated');
    assert.equal(reading.loadPct, 50);
    assert.equal(reading.name, 'AMD Radeon RX 9070 XT');
    // 300W TBP: idle 24W + (300 - 24) * 0.5 = 162W
    assert.equal(reading.watts, 162);
    gpu.dispose();
  });

  it('FpsMonitor.getLiveMetrics tails PresentMon CSV incrementally, handles partial lines, and never locks file', () => {
    const fps = new FpsMonitor();
    const csvPath = path.join(tempDir, 'live.csv');
    assert.deepEqual(fps.getLiveMetrics(), { fpsCurrent: null, fps1PctLow: null, frametimeMs: null });

    fps['activeCapture'] = {
      sessionId: 77,
      csvPath,
      stopPath: path.join(tempDir, 'live.stop'),
      donePath: path.join(tempDir, 'live.done'),
      startedAt: new Date(),
      exeName: 'Cyberpunk2077.exe',
      processId: 4242,
    };

    // Header + 3 rows (< 5 min samples) + incomplete trailing line
    const part1 =
      'Application,ProcessID,FrameTime\r\n' +
      'Cyberpunk2077.exe,4242,16.6667\r\n' +
      'msedge.exe,999,8.3333\r\n' +
      'Cyberpunk2077.exe,4242,16.6667\r\n' +
      'Cyberpunk2077.exe,4242,16.6667\r\n' +
      'Cyberpunk2077.exe,4242,16.';
    fs.writeFileSync(csvPath, part1, 'utf8');

    const m1 = fps.getLiveMetrics(1000);
    assert.equal(m1.fpsCurrent, null); // only 3 valid game samples so far

    // Finish partial line + append 3 more frames (> 500ms later)
    const part2 =
      '6667\r\n' +
      'Cyberpunk2077.exe,4242,16.6667\r\n' +
      'Cyberpunk2077.exe,4242,20.0000\r\n' +
      'Cyberpunk2077.exe,4242,16.6667\r\n';
    fs.appendFileSync(csvPath, part2, 'utf8');

    // Throttled within 500ms
    const throttled = fps.getLiveMetrics(1200);
    assert.equal(throttled.fpsCurrent, null);

    // After 500ms throttle window
    const m2 = fps.getLiveMetrics(1600);
    assert.ok(m2.fpsCurrent !== null && m2.fpsCurrent > 55 && m2.fpsCurrent < 61);
    assert.ok(m2.fps1PctLow !== null && Math.abs(m2.fps1PctLow - 50) < 0.5);
    assert.ok(m2.frametimeMs !== null && m2.frametimeMs > 16 && m2.frametimeMs < 18);
    assert.deepEqual(m2.frametimeSamplesMs, [16.6667, 16.6667, 16.6667, 16.6667, 16.6667, 20, 16.6667]);

    const frames = Array.from({ length: 250 }, (_, index) => index === 249 ? 80 : 15 + index / 100);
    fs.appendFileSync(csvPath, frames.map((ms) => `Cyberpunk2077.exe,4242,${ms}\r\n`).join(''), 'utf8');
    assert.deepEqual(fps.getLiveMetrics(2200).frametimeSamplesMs, frames.slice(-240));
    assert.equal(m2.frametimeSamplesMs.length, 7);

    fps['activeCapture'] = null;
    assert.equal(fps.getLiveMetrics(2800).frametimeSamplesMs, undefined);

    // Descriptor must NOT be held open — deleting CSV must succeed with zero EBUSY
    assert.doesNotThrow(() => fs.unlinkSync(csvPath));
  });

  it('PowerService clamps sleep gaps, attributes single active game, flushes to SQLite, and syncs pricing', async () => {
    const game = createGame({ title: 'Elden Ring', exe_name: 'eldenring.exe' });
    const session = createSession({
      game_id: game.id,
      start_time: '2026-12-08T14:00:00Z',
      is_running: 1,
      source: 'tracker',
    });

    const mockGpu = {
      setGpuHint() {},
      async sample() {
        return { watts: 200, source: 'nvml', loadPct: 95, tempC: 70, name: 'RTX 4070' };
      },
      dispose() {},
    };
    const mockCpu = {
      setCpuHint() {},
      setTdpOverride() {},
      async sample() {
        return { watts: 80, source: 'estimated', loadPct: 50, freqRatio: 1, tdpWatts: 105, name: 'Ryzen', onBattery: false, acpiBatteryWatts: null };
      },
      dispose() {},
    };
    const mockMon = new MonitorPowerManager({
      db,
      wmiProvider: async () => [],
      screenProvider: () => [],
      ddcProvider: () => [],
    });

    let activeCtx = { gameId: game.id, gameTitle: game.title, sessionId: session.id };
    const service = new PowerService({
      db,
      gpuMonitor: mockGpu,
      cpuMonitor: mockCpu,
      monitorManager: mockMon,
      getActiveGame: () => activeCtx,
      getLiveFps: () => ({
        fpsCurrent: 60,
        fps1PctLow: 55,
        frametimeMs: 16.7,
        frametimeSamplesMs: [15, 15, 18, 16, 33],
      }),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            defaultRateVndPerKwh: 3500,
            sourceLabel: 'EVN Test',
            lastRefreshedAt: '2026-12-08T02:00:00Z',
          }),
          { status: 200 },
        ),
      getWorkerBaseUrl: () => 'https://worker.test',
      skipHardwareHint: true,
    });
    service.updatePowerConfig({ psuEfficiencyEnabled: false, fanLedEnabled: false });
    await service.setMonitorManualWatts('VIRTUAL_DISPLAY', 40);

    await service.syncServerPricing(true);
    const pricing = service.getPricingConfig();
    assert.equal(pricing.effectiveRateVndPerKwh, 3500);
    assert.equal(pricing.activeLayer, 'server_default');

    // Initialize tick at t=0, then simulate a 120s sleep jump -> must clamp dtSeconds to 15s!
    const t0 = new Date(2026, 11, 8, 14, 0, 0).getTime();
    await service.sampleOnce(t0);
    const snap = await service.sampleOnce(t0 + 120_000);
    assert.ok(snap);
    assert.equal(snap.totalWatts, 320); // 200 + 80 + 40
    assert.equal(snap.activeGameId, game.id);
    assert.equal(snap.activeSessionId, session.id);
    assert.deepEqual(snap.frametimeSamplesMs, [15, 15, 18, 16, 33]);

    // 15s clamped @ 320W = 320 * 15 / 3600 = 1.333333 Wh = 0.001333... kWh
    assert.ok(Math.abs(snap.sessionKwh - (320 * 15) / 3600 / 1000) < 1e-6);

    service.flushNow();
    const updatedSession = getSessionById(session.id);
    assert.ok(updatedSession);
    assert.ok(Math.abs((updatedSession.energy_wh ?? 0) - (320 * 15) / 3600) < 1e-4);
    assert.ok(Math.abs((updatedSession.avg_watts ?? 0) - 320) < 0.1);

    // Clean offline fallback on CpuPowerMonitor & GpuPowerMonitor
    const cpuReal = new CpuPowerMonitor('AMD Ryzen 5 5600', null);
    const cpuSample = await cpuReal.sample();
    assert.ok(cpuSample.watts >= 5);
    cpuReal.dispose();

    const gpuReal = new GpuPowerMonitor();
    const gpuSample = await gpuReal.sample();
    assert.ok(gpuSample.watts >= 0);
    gpuReal.dispose();

    service.dispose();
  });

  it('PowerService preserves 24/7 energy cleanly without FK failure when a buffered session is deleted before flushNow()', async () => {
    const game = createGame({ title: 'Fleeting Power Game', exe_name: 'fleet.exe' });
    const session = createSession({
      game_id: game.id,
      start_time: '2026-12-08T15:00:00Z',
      is_running: 1,
      source: 'tracker',
    });

    const mockMon = new MonitorPowerManager({
      db,
      wmiProvider: async () => [],
      screenProvider: () => [],
      ddcProvider: () => [],
    });

    let activeCtx = { gameId: game.id, gameTitle: game.title, sessionId: session.id };
    const service = new PowerService({
      db,
      gpuMonitor: {
        setGpuHint() {},
        async sample() {
          return { watts: 150, source: 'nvml', loadPct: 60, tempC: 60, name: 'Test GPU' };
        },
        dispose() {},
      },
      cpuMonitor: {
        setCpuHint() {},
        setTdpOverride() {},
        async sample() {
          return { watts: 50, source: 'estimated', loadPct: 25, freqRatio: 1, tdpWatts: 65, name: 'CPU', onBattery: false, acpiBatteryWatts: null };
        },
        dispose() {},
      },
      monitorManager: mockMon,
      getActiveGame: () => activeCtx,
      getLiveFps: () => ({ fpsCurrent: null, fps1PctLow: null, frametimeMs: null }),
      skipHardwareHint: true,
    });
    service.updatePowerConfig({ psuEfficiencyEnabled: false, fanLedEnabled: false });
    await service.setMonitorManualWatts('VIRTUAL_DISPLAY', 20);

    // Sample 5 seconds (buffered in memory, not yet flushed to SQLite since < 15s)
    const t0 = new Date(2026, 11, 8, 15, 0, 0).getTime();
    await service.sampleOnce(t0);
    await service.sampleOnce(t0 + 5000);

    // Delete fleeting session BEFORE PowerService flushes to SQLite
    assert.equal(deleteSession(session.id), true);
    activeCtx = { gameId: null, gameTitle: null, sessionId: null };

    assert.doesNotThrow(() => service.flushNow());

    // 5s @ 220W (150 + 50 + 20) = 220 * 5 / 3600 Wh
    const totals = getPowerTodayTotals('2026-12-08', db);
    const expectedKwh = (220 * 5) / 3600 / 1000;
    assert.ok(Math.abs(totals.todayKwh - expectedKwh) < 1e-8);

    const row = db.prepare('SELECT session_id, game_id, total_wh FROM power_buckets LIMIT 1').get();
    assert.ok(row);
    assert.equal(row.session_id, null);
    assert.equal(row.game_id, game.id);

    // Also verify clearing monitor overrides via setMonitorOverrides({}) clears stale manualWatts
    mockMon.setMonitorOverrides({});
    const refreshed = mockMon.getMonitorsSnapshot();
    assert.equal(refreshed[0].manualWatts, null);
    assert.equal(refreshed[0].source, 'heuristic');

    service.dispose();
  });

  it('PowerService applies 80 Plus Silver (0.88) + 5W Fan LED on verified desktop and 0W Fan LED on laptop', async () => {
    const makeMockMon = (isLaptopInternal) =>
      new MonitorPowerManager({
        db,
        wmiProvider: async () => [
          {
            instanceName: isLaptopInternal ? 'DISPLAY\\AUO1234\\1' : 'DISPLAY\\DELA1B2\\1',
            manufacturer: isLaptopInternal ? 'AUO' : 'DEL',
            productCode: isLaptopInternal ? '1234' : 'A1B2',
            friendlyName: isLaptopInternal ? 'Internal eDP' : 'DELL U2723QE',
            serialNumber: 'S1',
            diagonalInches: isLaptopInternal ? 15.6 : 27,
            isLaptopInternal,
            wmiBrightnessPct: isLaptopInternal ? 100 : null,
          },
        ],
        screenProvider: () => [],
        ddcProvider: () => [],
      });

    // 1. Verified Desktop: GPU 176W + CPU 83W + Fan LED 5W = 264W DC / 0.88 = 300W AC + 28W Monitor = 328W total
    const desktopDetector = new DeviceCoolingDetector({
      platform: 'win32',
      wmiProbe: async () => ({ chassisTypes: [3], pcSystemType: 1, batteries: [] }),
      readSystemPowerStatus: () => ({ onBattery: false, hasBattery: false }),
      readHwinfoFanStats: () => ({ count: null, activeCount: null }),
      readLhmFanStats: () => ({ count: null, activeCount: null }),
    });
    const desktopSvc = new PowerService({
      db,
      gpuMonitor: {
        setGpuHint() {},
        async sample() {
          return { watts: 176, source: 'nvml', loadPct: 90, tempC: 68, name: 'RTX 4070' };
        },
        dispose() {},
      },
      cpuMonitor: {
        setCpuHint() {},
        setTdpOverride() {},
        async sample() {
          return {
            watts: 83,
            source: 'estimated',
            loadPct: 60,
            freqRatio: 1,
            tdpWatts: 65,
            name: 'Intel(R) Core(TM) i5-14400',
            onBattery: false,
            acpiBatteryWatts: null,
          };
        },
        dispose() {},
      },
      monitorManager: makeMockMon(false),
      coolingDetector: desktopDetector,
      getActiveGame: () => ({ gameId: null, gameTitle: null, sessionId: null }),
      getLiveFps: () => ({ fpsCurrent: null, fps1PctLow: null, frametimeMs: null }),
      skipHardwareHint: true,
    });
    await desktopSvc.setMonitorManualWatts('DELA1B2', 28);

    const t0 = new Date(2026, 11, 9, 10, 0, 0).getTime();
    await desktopSvc.sampleOnce(t0);
    const deskSnap = await desktopSvc.sampleOnce(t0 + 10_000);
    assert.ok(deskSnap);
    assert.equal(deskSnap.deviceFormFactor, 'desktop');
    assert.equal(deskSnap.hasDiscreteFans, true);
    assert.equal(deskSnap.fanLedWatts, 5);
    assert.equal(deskSnap.fanLedSource, 'estimated');
    assert.equal(deskSnap.psuEfficiencyApplied, 0.88);
    assert.equal(deskSnap.psuLossWatts, 36);
    assert.equal(deskSnap.totalWatts, 328);

    desktopSvc.flushNow();
    const bucket = db.prepare('SELECT fan_led_wh, avg_fan_led_w, total_wh FROM power_buckets LIMIT 1').get();
    assert.ok(Math.abs(bucket.fan_led_wh - (5 * 10) / 3600) < 1e-6);
    assert.ok(Math.abs(bucket.avg_fan_led_w - 5) < 1e-6);
    desktopSvc.dispose();

    // 2. Laptop (internal eDP + mobile chassis + battery): GPU 60W + CPU 28W + Fan LED 0W = 88W DC / 0.88 = 100W AC + 10W Monitor = 110W
    const laptopDetector = new DeviceCoolingDetector({
      platform: 'win32',
      wmiProbe: async () => ({ chassisTypes: [10], pcSystemType: 2, batteries: [{ Name: 'Laptop Battery' }] }),
      readSystemPowerStatus: () => ({ onBattery: false, hasBattery: true }),
      readHwinfoFanStats: () => ({ count: null, activeCount: null }),
      readLhmFanStats: () => ({ count: null, activeCount: null }),
    });
    const laptopSvc = new PowerService({
      db,
      gpuMonitor: {
        setGpuHint() {},
        async sample() {
          return { watts: 60, source: 'nvml', loadPct: 75, tempC: 72, name: 'RTX 4060 Laptop' };
        },
        dispose() {},
      },
      cpuMonitor: {
        setCpuHint() {},
        setTdpOverride() {},
        async sample() {
          return {
            watts: 28,
            source: 'estimated',
            loadPct: 40,
            freqRatio: 1,
            tdpWatts: 45,
            name: 'Intel(R) Core(TM) i7-13700H',
            onBattery: false,
            acpiBatteryWatts: null,
          };
        },
        dispose() {},
      },
      monitorManager: makeMockMon(true),
      coolingDetector: laptopDetector,
      getActiveGame: () => ({ gameId: null, gameTitle: null, sessionId: null }),
      getLiveFps: () => ({ fpsCurrent: null, fps1PctLow: null, frametimeMs: null }),
      skipHardwareHint: true,
    });
    await laptopSvc.setMonitorManualWatts('AUO1234', 10);
    // Even if user somehow passed a manual fanLedWattsOverride, laptop blocks it to 0 W
    laptopSvc.updatePowerConfig({ fanLedWattsOverride: 15 });

    const lapSnap = await laptopSvc.sampleOnce(t0 + 20_000);
    assert.ok(lapSnap);
    assert.equal(lapSnap.deviceFormFactor, 'laptop');
    assert.equal(lapSnap.hasDiscreteFans, false);
    assert.equal(lapSnap.fanLedWatts, 0);
    assert.equal(lapSnap.fanLedSource, 'unavailable');
    assert.equal(lapSnap.psuEfficiencyApplied, 0.88);
    assert.equal(lapSnap.psuLossWatts, 12);
    assert.equal(lapSnap.totalWatts, 110);
    laptopSvc.dispose();
  });
});
