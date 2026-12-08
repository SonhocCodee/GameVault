import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { initDb, closeDb } from '../src/main/db.ts';
import {
  DEFAULT_OVERLAY_CONFIG,
} from '../src/shared/power.ts';
import {
  maybeRefreshLhmSensors,
  setLhmProbeQuietMode,
  configureLhmProbeForTests,
  resetLhmProbeStateForTests,
  CpuPowerMonitor,
} from '../src/main/power/cpu-power.ts';
import { GpuPowerMonitor } from '../src/main/power/gpu-power.ts';
import { MonitorPowerManager } from '../src/main/power/monitor-power.ts';
import {
  PowerService,
  DEFAULT_SAMPLE_INTERVAL_MS,
  BACKGROUND_SAMPLE_INTERVAL_MS,
} from '../src/main/power/power-service.ts';
import {
  OverlayManager,
  OVERLAY_QUIET_HOTKEY_POLL_MS,
  buildOverlayEntryUrl,
} from '../src/main/overlay-window.ts';
import { createGamingQuietModeController } from '../src/main/gaming-quiet-mode.ts';

function createMockOverlayWindow(entryUrl) {
  const calls = {
    showInactive: 0,
    hide: 0,
    destroy: 0,
    loadURL: 0,
    sent: [],
  };
  let destroyed = false;
  const winListeners = new Map();
  const mainFrame = { url: buildOverlayEntryUrl(entryUrl) };

  const webContents = {
    mainFrame,
    isDestroyed: () => destroyed,
    send: (channel, ...args) => calls.sent.push({ channel, args }),
    setWindowOpenHandler: () => {},
    on: () => {},
  };

  const win = {
    webContents,
    isDestroyed: () => destroyed,
    setAlwaysOnTop: () => {},
    setVisibleOnAllWorkspaces: () => {},
    setIgnoreMouseEvents: () => {},
    setBounds: () => {},
    showInactive: () => {
      calls.showInactive++;
    },
    hide: () => {
      calls.hide++;
    },
    destroy: () => {
      calls.destroy++;
      destroyed = true;
      const closed = winListeners.get('closed');
      if (closed) closed();
    },
    loadURL: () => {
      calls.loadURL++;
    },
    on: (ev, fn) => winListeners.set(ev, fn),
  };

  return { win, calls };
}

describe('Phase 2: Power & Overlay Resource Optimizations', () => {
  let db;

  beforeEach(() => {
    resetLhmProbeStateForTests();
    closeDb();
    db = initDb(':memory:');
  });

  afterEach(() => {
    resetLhmProbeStateForTests();
    try {
      closeDb();
    } catch {}
  });

  describe('1. cpu-power.ts LHM/Battery PowerShell spike elimination', () => {
    it('backs off to 15m on desktop when LHM is unavailable, keeps 60s when LHM is present, and suppresses in quiet mode', async () => {
      let nowMs = 1_000_000;
      const probeCalls = [];

      configureLhmProbeForTests({
        nowFn: () => nowMs,
        runner: async ({ includeBattery }) => {
          probeCalls.push({ nowMs, includeBattery });
          return { sensors: [], batteryDischargeWatts: null };
        },
      });

      // Initial desktop probe (hasBattery: false) -> runs once and skips BatteryStatus WMI
      await maybeRefreshLhmSensors(false, { onBattery: false, hasBattery: false });
      assert.equal(probeCalls.length, 1);
      assert.equal(probeCalls[0].includeBattery, false);

      // 90s later (< 15m) -> backed off, no spawn
      nowMs += 90_000;
      await maybeRefreshLhmSensors(false, { onBattery: false, hasBattery: false });
      assert.equal(probeCalls.length, 1);

      // 14 minutes total (< 15m) -> still backed off
      nowMs += 13 * 60_000;
      await maybeRefreshLhmSensors(false, { onBattery: false, hasBattery: false });
      assert.equal(probeCalls.length, 1);

      // Quiet mode suppresses even after 20 minutes when LHM is unavailable and !onBattery
      nowMs += 6 * 60_000;
      setLhmProbeQuietMode(true);
      await maybeRefreshLhmSensors(false, { onBattery: false, hasBattery: false });
      assert.equal(probeCalls.length, 1);

      // Exiting quiet mode after >= 15m allows probe
      setLhmProbeQuietMode(false);
      await maybeRefreshLhmSensors(false, { onBattery: false, hasBattery: false });
      assert.equal(probeCalls.length, 2);

      // Laptop onBattery: true bypasses quiet suppression & 15m backoff (uses 60s cadence)
      setLhmProbeQuietMode(true);
      nowMs += 65_000;
      await maybeRefreshLhmSensors(false, { onBattery: true, hasBattery: true });
      assert.equal(probeCalls.length, 3);
      assert.equal(probeCalls[2].includeBattery, true);

      // force: true always bypasses quiet suppression and backoff
      await maybeRefreshLhmSensors(true, { onBattery: false, hasBattery: false });
      assert.equal(probeCalls.length, 4);

      // When LHM sensors ARE present, 60s cadence is retained even in quiet mode
      configureLhmProbeForTests({
        runner: async ({ includeBattery }) => {
          probeCalls.push({ nowMs, includeBattery });
          return {
            sensors: [{ Name: 'CPU Package', Parent: '/amdcpu/0', SensorType: 'Power', Value: 54.2 }],
            batteryDischargeWatts: null,
          };
        },
      });
      await maybeRefreshLhmSensors(true, { onBattery: false, hasBattery: false });
      assert.equal(probeCalls.length, 5);

      nowMs += 65_000;
      const lhmSnap = await maybeRefreshLhmSensors(false, { onBattery: false, hasBattery: false });
      assert.equal(probeCalls.length, 6);
      assert.equal(lhmSnap?.cpuPackageWatts, 54.2);
    });
  });

  describe('2. monitor-power.ts quiet-mode WMI & DDC throttling', () => {
    it('throttles DDC to 30s and WMI laptop brightness PowerShell calls to 120s in quiet mode, restoring 12s when exited', async () => {
      let nowMs = 1_000_000;
      let ddcCalls = 0;
      let wmiBrightnessCalls = 0;

      const mgr = new MonitorPowerManager({
        db,
        nowFn: () => nowMs,
        wmiProvider: async () => [
          {
            InstanceName: 'DISPLAY\\LGP0001\\4&1111&0&UID1',
            ManufacturerName: [76, 71, 80],
            ProductCodeID: [48, 48, 48, 49],
            UserFriendlyName: [76, 97, 112, 116, 111, 112],
            SerialNumberID: [],
            manufacturer: 'LGP',
            productCode: '0001',
            friendlyName: 'Internal Display',
            serialNumber: '123',
            instanceName: 'DISPLAY\\LGP0001\\4&1111&0&UID1',
            diagonalInches: 15.6,
            isLaptopInternal: true,
            wmiBrightnessPct: 80,
          },
        ],
        wmiBrightnessProvider: async () => {
          wmiBrightnessCalls++;
          return new Map([['display\\lgp0001\\4&1111&0&uid1', 75]]);
        },
        ddcProvider: () => {
          ddcCalls++;
          return [];
        },
        screenProvider: () => [
          {
            id: 1,
            bounds: { x: 0, y: 0, width: 1920, height: 1080 },
            size: { width: 1920, height: 1080 },
            displayFrequency: 144,
            internal: true,
          },
        ],
      });

      await mgr.refreshMonitors(false);
      assert.equal(wmiBrightnessCalls, 1);

      // Quiet mode active: +20s does NOT trigger (DDC interval is 30s, WMI is 120s)
      mgr.setQuietMode(true);
      assert.equal(mgr.isQuietMode(), true);
      nowMs += 20_000;
      await mgr.sample();
      assert.equal(wmiBrightnessCalls, 1);

      // +35s total -> DDC poll window opens (30s), but WMI brightness still suppressed (< 120s)
      nowMs += 15_000;
      await mgr.sample();
      assert.equal(wmiBrightnessCalls, 1);

      // +125s total -> WMI brightness runs once
      nowMs += 90_000;
      await mgr.sample();
      assert.equal(wmiBrightnessCalls, 2);

      // Exiting quiet mode restores 12s cadence
      mgr.setQuietMode(false);
      nowMs += 13_000;
      await mgr.sample();
      assert.equal(wmiBrightnessCalls, 3);

      // Note: internal display skips DDC, ensure ddcCalls stays 0
      assert.equal(ddcCalls, 0);
      mgr.dispose();
    });

    it('throttles external DDC polling from 12s to 30s in quiet mode', async () => {
      let nowMs = 2_000_000;
      let ddcCalls = 0;

      const mgr = new MonitorPowerManager({
        db,
        nowFn: () => nowMs,
        wmiProvider: async () => [],
        wmiBrightnessProvider: async () => new Map(),
        ddcProvider: () => {
          ddcCalls++;
          return [
            {
              index: 0,
              deviceName: '\\\\.\\DISPLAY1',
              bounds: { left: 0, top: 0, right: 2560, bottom: 1440 },
              ddcSupported: true,
              brightnessPct: 70,
              vcpDisplayState: 'on',
            },
          ];
        },
        screenProvider: () => [
          {
            id: 1,
            label: 'External 27',
            bounds: { x: 0, y: 0, width: 2560, height: 1440 },
            size: { width: 2560, height: 1440 },
            displayFrequency: 165,
            internal: false,
          },
        ],
      });

      await mgr.refreshMonitors(false);
      assert.equal(ddcCalls, 1);

      mgr.setQuietMode(true);
      nowMs += 15_000; // < 30s
      await mgr.sample();
      assert.equal(ddcCalls, 1);

      nowMs += 20_000; // >= 30s
      await mgr.sample();
      assert.equal(ddcCalls, 2);

      mgr.setQuietMode(false);
      nowMs += 13_000; // >= 12s
      await mgr.sample();
      assert.equal(ddcCalls, 3);
      mgr.dispose();
    });
  });

  describe('3. power-service.ts adaptive cadence & quiet-mode pricing deferral', () => {
    it('switches between 1000ms and 3000ms continuously without Wh gaps and defers 12h pricing sync while gaming', async () => {
      let pricingFetchCount = 0;
      const gpuMonitor = new GpuPowerMonitor('Test GPU');
      gpuMonitor.sample = async () => ({
        watts: 120,
        source: 'nvml',
        loadPct: 50,
        tempC: 60,
        name: 'Test GPU',
      });
      const cpuMonitor = new CpuPowerMonitor('AMD Ryzen 5 5600X', 65);
      cpuMonitor.sample = async () => ({
        watts: 60,
        source: 'estimated',
        loadPct: 40,
        freqRatio: 1,
        tdpWatts: 65,
        name: 'AMD Ryzen 5 5600X',
        onBattery: false,
        acpiBatteryWatts: null,
      });
      const monitorManager = new MonitorPowerManager({
        db,
        wmiProvider: async () => [],
        wmiBrightnessProvider: async () => new Map(),
        ddcProvider: () => [],
        screenProvider: () => [],
      });

      let nowMs = 1_000_000;
      const service = new PowerService({
        db,
        gpuMonitor,
        cpuMonitor,
        monitorManager,
        skipHardwareHint: true,
        nowFn: () => nowMs,
        getActiveGame: () => ({ gameId: null, gameTitle: null, sessionId: null }),
        getLiveFps: () => ({ fpsCurrent: null, fps1PctLow: null, frametimeMs: null }),
        getWorkerBaseUrl: () => 'https://api.gametracking.id.vn',
        fetchImpl: async () => {
          pricingFetchCount++;
          return {
            ok: true,
            json: async () => ({
              defaultRateVndPerKwh: 3000,
              sourceLabel: 'EVN',
              lastRefreshedAt: '2026-12-08T00:00:00.000Z',
            }),
          };
        },
      });

      service.start(BACKGROUND_SAMPLE_INTERVAL_MS);
      assert.equal(service.getSampleIntervalMs(), 3000);

      // Let startup pricing fetch settle if triggered
      await new Promise((r) => setTimeout(r, 20));
      const initialFetchCount = pricingFetchCount;

      const s1 = await service.sampleOnce(nowMs + 10_000);
      assert.ok(s1);
      service.setSampleInterval(DEFAULT_SAMPLE_INTERVAL_MS);
      assert.equal(service.getSampleIntervalMs(), 1000);

      // Next sample after interval switch integrates full elapsed dt (3s) seamlessly
      const s2 = await service.sampleOnce(nowMs + 13_000);
      assert.ok(s2);
      assert.ok(s2.todayKwh > s1.todayKwh);

      // Quiet mode defers 12h pricing sync even if TTL elapsed
      service.setQuietMode(true);
      assert.equal(service.isQuietMode(), true);
      nowMs += 13 * 60 * 60 * 1000;
      await service.sampleOnce(nowMs);
      assert.equal(pricingFetchCount, initialFetchCount);

      // Exiting quiet mode lets next sample perform the deferred pricing sync
      service.setQuietMode(false);
      nowMs += 1000;
      await service.sampleOnce(nowMs);
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(pricingFetchCount, initialFetchCount + 1);

      service.dispose();
    });
  });

  describe('4. overlay-window.ts auto-destroy on hide & adaptive hotkey polling', () => {
    it('hides synchronously, destroys window after grace delay, cancels destroy if re-shown in time, and recreates cleanly', async () => {
      const entryUrl = 'http://localhost:5173/';
      const createdWindows = [];
      const visibilityEvents = [];
      let cfg = { ...DEFAULT_OVERLAY_CONFIG, enabled: true, onlyShowWhenPlaying: false };

      const manager = new OverlayManager({
        rendererEntryUrl: entryUrl,
        preloadPath: path.resolve('dist-electron/preload.cjs'),
        destroyOnHideDelayMs: 40,
        getConfig: () => cfg,
        saveConfig: (patch) => {
          cfg = { ...cfg, ...patch };
          return cfg;
        },
        onVisibilityChanged: (visible) => visibilityEvents.push(visible),
        screenProvider: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
        keyStateProvider: () => 0,
        windowFactory: () => {
          const mock = createMockOverlayWindow(entryUrl);
          createdWindows.push(mock);
          return mock.win;
        },
      });

      manager.start(50);
      assert.equal(createdWindows.length, 1);
      assert.equal(manager.isOverlayVisible(), true);
      assert.deepEqual(visibilityEvents, [true]);

      // Hide before grace expires, then re-show before 40ms -> must reuse window and NOT destroy
      cfg = { ...cfg, enabled: false };
      manager.updateConfig(cfg);
      assert.equal(createdWindows[0].calls.hide, 1);
      assert.equal(createdWindows[0].calls.destroy, 0);
      assert.deepEqual(visibilityEvents, [true, false]);

      await new Promise((r) => setTimeout(r, 15));
      cfg = { ...cfg, enabled: true };
      manager.updateConfig(cfg);
      assert.equal(createdWindows.length, 1);
      assert.equal(createdWindows[0].calls.destroy, 0);
      assert.deepEqual(visibilityEvents, [true, false, true]);

      // Hide and wait past grace delay -> window destroyed, VRAM/RAM freed
      cfg = { ...cfg, enabled: false };
      manager.updateConfig(cfg);
      assert.equal(createdWindows[0].calls.hide, 2);
      await new Promise((r) => setTimeout(r, 70));
      assert.equal(createdWindows[0].calls.destroy, 1);
      assert.equal(manager.getWindow(), null);

      // Re-enabling after destroy creates a fresh window cleanly
      cfg = { ...cfg, enabled: true };
      manager.updateConfig(cfg);
      assert.equal(createdWindows.length, 2);
      assert.equal(manager.isOverlayVisible(), true);
      assert.equal(createdWindows[1].calls.showInactive, 1);

      manager.destroy();
      assert.equal(createdWindows[1].calls.destroy, 1);
    });

    it('supports 0x0001 quick-tap detection, throttles hotkey polling to 150ms in quiet mode, and stops timer when hotkey disabled', () => {
      const entryUrl = 'http://localhost:5173/';
      let cfg = { ...DEFAULT_OVERLAY_CONFIG, enabled: false, toggleHotkeyVk: 0x78 };
      let keyState = 0;

      const manager = new OverlayManager({
        rendererEntryUrl: entryUrl,
        preloadPath: path.resolve('dist-electron/preload.cjs'),
        destroyOnHideDelayMs: 0,
        getConfig: () => cfg,
        saveConfig: (patch) => {
          cfg = { ...cfg, ...patch };
          return cfg;
        },
        screenProvider: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
        keyStateProvider: () => keyState,
        windowFactory: () => createMockOverlayWindow(entryUrl).win,
      });

      manager.start(50);
      assert.equal(manager.getHotkeyPollIntervalMs(), 50);

      manager.setQuietMode(true);
      assert.equal(manager.isQuietMode(), true);
      assert.equal(manager.getHotkeyPollIntervalMs(), OVERLAY_QUIET_HOTKEY_POLL_MS);

      // Quick tap between 150ms polls (only 0x0001 bit set, 0x8000 clear)
      keyState = 0x0001;
      assert.equal(manager.pollHotkey(2000), true);
      assert.equal(manager.getConfig().enabled, true);

      // Disabling hotkey (toggleHotkeyVk <= 0) keeps manager valid without throwing
      cfg = { ...cfg, toggleHotkeyVk: 0 };
      manager.updateConfig(cfg);
      assert.equal(manager.pollHotkey(2500), false);

      manager.setQuietMode(false);
      assert.equal(manager.getHotkeyPollIntervalMs(), 50);

      manager.destroy();
    });
  });

  describe('5. gaming-quiet-mode.ts propagates overlay and power quiet mode', () => {
    it('calls setOverlayQuietMode and setPowerQuietMode symmetrically on enter and exit', () => {
      const calls = [];
      const controller = createGamingQuietModeController({
        platform: 'linux', // skip OS process priority calls
        setOverlayQuietMode: (active) => calls.push(['overlay', active]),
        setPowerQuietMode: (active) => calls.push(['power', active]),
      });

      controller.syncFromTrackerStatus({
        isTracking: true,
        activeGames: [{ gameId: 1, title: 'Elden Ring', exeName: 'eldenring.exe', trackingPlaytime: true }],
      });
      assert.deepEqual(calls, [
        ['overlay', true],
        ['power', true],
      ]);

      controller.syncFromTrackerStatus({
        isTracking: false,
        activeGames: [],
      });
      assert.deepEqual(calls, [
        ['overlay', true],
        ['power', true],
        ['overlay', false],
        ['power', false],
      ]);

      controller.dispose();
    });
  });
});
