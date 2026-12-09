import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  computePowerAggregate,
  computeMonitorBrightnessWatts,
  computeElectricityCostVnd,
  resolveEffectivePricing,
  computeEstimatedCpuWatts,
  sanitizePowerConfig,
  DEFAULT_SERVER_RATE_VND_PER_KWH,
  DEFAULT_PSU_EFFICIENCY,
  DEFAULT_OVERLAY_CONFIG,
} from '../src/shared/power.ts';
import {
  initDb,
  closeDb,
  createGame,
  createSession,
  getSessionById,
  flushPowerBuckets,
  getPowerTodayTotals,
  getPowerStatsDashboard,
  mergeFragmentedSessions,
} from '../src/main/db.ts';
import { openAccountLibrary } from '../src/main/account-library.ts';
import { PowerService } from '../src/main/power/power-service.ts';
import { DeviceCoolingDetector } from '../src/main/power/device-cooling.ts';
import { MonitorPowerManager } from '../src/main/power/monitor-power.ts';
import { FpsMonitor } from '../src/main/fps-monitor.ts';
import { trustedOverlayIpc } from '../src/main/renderer-security.ts';
import {
  OverlayManager,
  clampOverlaySize,
  buildOverlayEntryUrl,
} from '../src/main/overlay-window.ts';

function createMockOverlayWindow(entryUrl) {
  const calls = {
    showInactive: 0,
    show: 0,
    hide: 0,
    destroy: 0,
    setIgnoreMouseEvents: [],
    setBounds: [],
    sent: [],
  };
  let destroyed = false;
  const winListeners = new Map();
  const wcListeners = new Map();
  const mainFrame = { url: buildOverlayEntryUrl(entryUrl) };

  const webContents = {
    mainFrame,
    isDestroyed: () => destroyed,
    send: (channel, ...args) => calls.sent.push({ channel, args }),
    setWindowOpenHandler: () => {},
    on: (ev, fn) => wcListeners.set(ev, fn),
  };

  const win = {
    webContents,
    isDestroyed: () => destroyed,
    setAlwaysOnTop: () => {},
    setVisibleOnAllWorkspaces: () => {},
    setIgnoreMouseEvents: (ignore, opts) => calls.setIgnoreMouseEvents.push([ignore, opts]),
    setBounds: (b) => calls.setBounds.push(b),
    showInactive: () => { calls.showInactive++; },
    show: () => { calls.show++; },
    hide: () => { calls.hide++; },
    destroy: () => {
      calls.destroy++;
      destroyed = true;
      const closed = winListeners.get('closed');
      if (closed) closed();
    },
    loadURL: () => {},
    on: (ev, fn) => winListeners.set(ev, fn),
  };

  return { win, calls };
}

describe('Challenger Shard 1: Power Math Edge Cases', () => {
  it('handles NaN, Infinity, -Infinity, negative inputs, and PSU efficiency extremes with exact psuLoss reconciliation', () => {
    const infRes = computePowerAggregate({
      gpuWatts: Number.POSITIVE_INFINITY,
      cpuWatts: Number.NEGATIVE_INFINITY,
      monitorWatts: Number.NaN,
      psuEfficiencyEnabled: true,
      psuEfficiency: Number.NaN,
    });
    assert.equal(infRes.gpuWatts, 0);
    assert.equal(infRes.cpuWatts, 0);
    assert.equal(infRes.monitorWatts, 0);
    assert.equal(infRes.psuEfficiencyApplied, DEFAULT_PSU_EFFICIENCY);
    assert.equal(infRes.psuLossWatts, 0);
    assert.equal(infRes.totalWatts, 0);

    // Extreme low efficiency 0.60 and below-min -5
    const lowEff = computePowerAggregate({
      gpuWatts: 180,
      cpuWatts: 60,
      monitorWatts: 30,
      psuEfficiencyEnabled: true,
      psuEfficiency: -5,
    });
    assert.equal(lowEff.psuEfficiencyApplied, 0.6);
    assert.ok(Math.abs(lowEff.totalWatts - (240 / 0.6 + 30)) < 1e-9);
    assert.ok(Math.abs(lowEff.psuLossWatts - 160) < 1e-9);
    assert.ok(
      Math.abs(
        lowEff.gpuWatts + lowEff.cpuWatts + lowEff.monitorWatts + lowEff.psuLossWatts - lowEff.totalWatts,
      ) < 1e-9,
    );

    // Efficiency 1.00 and above-max 2.5
    const unityEff = computePowerAggregate({
      gpuWatts: 180,
      cpuWatts: 60,
      monitorWatts: 30,
      psuEfficiencyEnabled: true,
      psuEfficiency: 2.5,
    });
    assert.equal(unityEff.psuEfficiencyApplied, 1.0);
    assert.equal(unityEff.psuLossWatts, 0);
    assert.equal(unityEff.totalWatts, 270);

    // Disabled PSU efficiency ignores invalid efficiency value
    const disabledEff = computePowerAggregate({
      gpuWatts: 180,
      cpuWatts: 60,
      monitorWatts: 30,
      psuEfficiencyEnabled: false,
      psuEfficiency: 0.6,
    });
    assert.equal(disabledEff.psuEfficiencyApplied, 1.0);
    assert.equal(disabledEff.psuLossWatts, 0);
    assert.equal(disabledEff.totalWatts, 270);
  });

  it('BUG PROBE: clampNumber coerces JSON null to 0 (clamping to min) instead of fallback in pricing & PSU efficiency', () => {
    const pricingWithNull = resolveEffectivePricing({
      serverRateVndPerKwh: null,
      serverSourceLabel: 'EVN',
      serverUpdatedAt: null,
      customRateEnabled: false,
      customRateVndPerKwh: null,
    });
    // Expected fallback is 3000, NOT 100!
    assert.equal(pricingWithNull.serverRateVndPerKwh, DEFAULT_SERVER_RATE_VND_PER_KWH);

    const aggWithNullEff = computePowerAggregate({
      gpuWatts: 100,
      cpuWatts: 50,
      monitorWatts: 20,
      psuEfficiencyEnabled: true,
      psuEfficiency: null,
    });
    assert.equal(aggWithNullEff.psuEfficiencyApplied, DEFAULT_PSU_EFFICIENCY);
  });

  it('handles brightness 0%, 100%, dimmed, off, standby, and VND/kWh 0/negative/disabled overrides', () => {
    assert.ok(Math.abs(computeMonitorBrightnessWatts(50, 0, 'on') - 15) < 1e-9);
    assert.equal(computeMonitorBrightnessWatts(50, 100, 'on'), 50);
    assert.equal(computeMonitorBrightnessWatts(50, 100, 'dimmed'), 50);
    assert.ok(Math.abs(computeMonitorBrightnessWatts(50, 20, 'dimmed') - 22) < 1e-9);
    assert.equal(computeMonitorBrightnessWatts(50, 100, 'off'), 0);
    assert.equal(computeMonitorBrightnessWatts(50, 100, 'standby'), 0);
    assert.equal(computeMonitorBrightnessWatts(Number.NaN, 100, 'on'), 0);
    assert.equal(computeMonitorBrightnessWatts(-30, 100, 'on'), 0);

    assert.equal(computeElectricityCostVnd(1000, 0), 0);
    assert.equal(computeElectricityCostVnd(1000, -3000), 0);
    assert.equal(computeElectricityCostVnd(1000, Number.NaN), 0);
    assert.equal(computeElectricityCostVnd(Number.POSITIVE_INFINITY, 3000), 0);

    // Override = 0 vs negative vs disabled
    const zeroOverride = resolveEffectivePricing({
      serverRateVndPerKwh: 3200,
      serverSourceLabel: 'EVN',
      serverUpdatedAt: '2026-12-08T00:00:00Z',
      customRateEnabled: true,
      customRateVndPerKwh: 0,
    });
    assert.equal(zeroOverride.activeLayer, 'user_override');
    assert.equal(zeroOverride.effectiveRateVndPerKwh, 100); // clamped to MIN_ELECTRICITY_RATE_VND

    const negOverride = resolveEffectivePricing({
      serverRateVndPerKwh: 3200,
      serverSourceLabel: 'EVN',
      serverUpdatedAt: '2026-12-08T00:00:00Z',
      customRateEnabled: true,
      customRateVndPerKwh: -500,
    });
    assert.equal(negOverride.effectiveRateVndPerKwh, 100);

    const disabledOverride = resolveEffectivePricing({
      serverRateVndPerKwh: 3200,
      serverSourceLabel: 'EVN',
      serverUpdatedAt: '2026-12-08T00:00:00Z',
      customRateEnabled: false,
      customRateVndPerKwh: 5000,
    });
    assert.equal(disabledOverride.activeLayer, 'server_default');
    assert.equal(disabledOverride.effectiveRateVndPerKwh, 3200);

    // CPU estimation extremes
    assert.ok(computeEstimatedCpuWatts({ tdpWatts: Number.NaN, loadPct: Number.NaN, freqRatio: Number.NaN }) >= 5);
    assert.ok(computeEstimatedCpuWatts({ tdpWatts: 65, loadPct: 500, freqRatio: 5 }) <= 65 * 1.25);

    // sanitizePowerConfig invalid overrides
    const sanitized = sanitizePowerConfig({
      psuEfficiencyEnabled: true,
      psuEfficiency: Number.POSITIVE_INFINITY,
      cpuTdpOverrideWatts: -10,
      pricing: { serverRateVndPerKwh: -999, customRateEnabled: true, customRateVndPerKwh: 0 },
    });
    assert.equal(sanitized.psuEfficiency, DEFAULT_PSU_EFFICIENCY);
    assert.equal(sanitized.cpuTdpOverrideWatts, 5);
    assert.equal(sanitized.pricing.serverRateVndPerKwh, 100);
    assert.equal(sanitized.pricing.customRateVndPerKwh, 100);
  });
});

describe('Challenger Shard 1: SQLite & PowerService Stress / Edge Cases', () => {
  let db;
  let tempDir;

  beforeEach(() => {
    closeDb();
    db = initDb(':memory:');
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv_challenger_db_'));
  });

  afterEach(() => {
    closeDb();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function makeStaticService(options = {}) {
    const gpuWatts = options.gpuWatts ?? 180;
    const cpuWatts = options.cpuWatts ?? 60;
    const monitorWatts = options.monitorWatts ?? 30;
    return new PowerService({
      db: options.db ?? db,
      gpuMonitor: {
        setGpuHint() {},
        async sample() {
          if (options.sampleDelayMs) await new Promise((r) => setTimeout(r, options.sampleDelayMs));
          return { watts: gpuWatts, source: 'nvml', loadPct: 80, tempC: 65, name: 'Test GPU' };
        },
        dispose() {},
      },
      cpuMonitor: {
        setCpuHint() {},
        setTdpOverride() {},
        async sample() {
          return {
            watts: cpuWatts,
            source: 'estimated',
            loadPct: 40,
            freqRatio: 1.0,
            tdpWatts: 65,
            name: 'Test CPU',
            onBattery: false,
            acpiBatteryWatts: null,
          };
        },
        dispose() {},
      },
      monitorManager: new MonitorPowerManager({
        db: options.db ?? db,
        wmiProvider: async () => [],
        screenProvider: () => [],
        ddcProvider: () => [],
      }),
      getActiveGame: options.getActiveGame ?? (() => ({ gameId: null, gameTitle: null, sessionId: null })),
      getLiveFps: () => ({ fpsCurrent: 60, fps1PctLow: 50, frametimeMs: 16.67 }),
      skipHardwareHint: true,
      ...options.extra,
    });
  }

  it('handles rapid ticks across 23:59 -> 00:00 local date/month/year boundary and clamps +3600s sleep gap to <= 15s', async () => {
    const svc = makeStaticService({ gpuWatts: 120, cpuWatts: 60, monitorWatts: 20 });
    svc.updatePowerConfig({ psuEfficiencyEnabled: false, fanLedEnabled: false });
    await svc.setMonitorManualWatts('VIRTUAL_DISPLAY', 20);
    // Disable default heuristic difference by checking exact total: 120 + 60 + 20 = 200W

    // Tick at 2026-12-31 23:59:58 local
    const tDec31 = new Date(2026, 11, 31, 23, 59, 58, 0).getTime();
    await svc.sampleOnce(tDec31);

    // Rapid consecutive 1s ticks across midnight into 2027-01-01 00:00:02
    // Note: snapshot todayKwh is rounded to 7 decimal places (1e-7)
    const snapDec31 = await svc.sampleOnce(tDec31 + 1000); // 23:59:59 (1s on Dec 31)
    assert.ok(Math.abs(snapDec31.todayKwh - (200 * 1) / 3600 / 1000) < 1e-7);

    const snapJan1a = await svc.sampleOnce(tDec31 + 2000); // 00:00:00 (1s on Jan 1!)
    assert.ok(Math.abs(snapJan1a.todayKwh - (200 * 1) / 3600 / 1000) < 1e-7);

    // Simulate +3600s sleep gap on Jan 1 -> clamped to 15s (total on Jan 1 becomes 1s + 15s = 16s)
    const snapSleep = await svc.sampleOnce(tDec31 + 2000 + 3600_000);
    assert.ok(Math.abs(snapSleep.todayKwh - (200 * 16) / 3600 / 1000) < 1e-7);

    // Negative clock jump (-10s) produces 0 delta (never negative)
    const snapBack = await svc.sampleOnce(tDec31 + 2000 + 3590_000);
    assert.ok(Math.abs(snapBack.todayKwh - (200 * 16) / 3600 / 1000) < 1e-7);

    svc.flushNow();
    const decTotals = getPowerTodayTotals('2026-12-31', db);
    const janTotals = getPowerTodayTotals('2027-01-01', db);
    assert.ok(Math.abs(decTotals.todayKwh - (200 * 1) / 3600 / 1000) < 1e-9);
    assert.ok(Math.abs(janTotals.todayKwh - (200 * 16) / 3600 / 1000) < 1e-9);

    const dashJan = getPowerStatsDashboard({ referenceDate: new Date(2027, 0, 1, 12, 0, 0) }, db);
    assert.equal(dashJan.dailySeries.length, 2);
    assert.equal(dashJan.monthlySeries.length, 2);
    assert.equal(dashJan.dailySeries[0].periodKey, '2026-12-31');
    assert.equal(dashJan.dailySeries[1].periodKey, '2027-01-01');
    assert.equal(dashJan.monthlySeries[0].periodKey, '2026-12');
    assert.equal(dashJan.monthlySeries[1].periodKey, '2027-01');

    svc.dispose();
  });

  it('prevents double-counting when switching between concurrent games inside the same minute', async () => {
    const g1 = createGame({ title: 'Game One', exe_name: 'g1.exe' });
    const g2 = createGame({ title: 'Game Two', exe_name: 'g2.exe' });
    const s1 = createSession({ game_id: g1.id, start_time: '2026-12-08T15:00:00Z', is_running: 1, source: 'tracker' });
    const s2 = createSession({ game_id: g2.id, start_time: '2026-12-08T15:00:00Z', is_running: 1, source: 'tracker' });

    let active = { gameId: g1.id, gameTitle: g1.title, sessionId: s1.id };
    const svc = makeStaticService({ gpuWatts: 200, cpuWatts: 70, monitorWatts: 30, getActiveGame: () => active });
    svc.updatePowerConfig({ psuEfficiencyEnabled: false, fanLedEnabled: false });
    await svc.setMonitorManualWatts('VIRTUAL_DISPLAY', 30);

    const t0 = new Date(2026, 11, 8, 15, 0, 0).getTime();
    await svc.sampleOnce(t0);
    await svc.sampleOnce(t0 + 10_000); // 10s attributed to g1/s1
    active = { gameId: g2.id, gameTitle: g2.title, sessionId: s2.id };
    await svc.sampleOnce(t0 + 20_000); // 10s attributed to g2/s2
    svc.flushNow();

    // Total across the entire PC must equal 20s @ 300W (no double counting)
    const today = getPowerTodayTotals('2026-12-08', db);
    assert.ok(Math.abs(today.todayKwh - (300 * 20) / 3600 / 1000) < 1e-9);
    const updatedS1 = getSessionById(s1.id);
    const updatedS2 = getSessionById(s2.id);
    assert.ok(Math.abs((updatedS1.energy_wh ?? 0) - (300 * 10) / 3600) < 1e-6);
    assert.ok(Math.abs((updatedS2.energy_wh ?? 0) - (300 * 10) / 3600) < 1e-6);

    svc.dispose();
  });

  it('merges 3 fragmented sessions with overlapping slot_key buckets AND NULL-power sessions cleanly', () => {
    const game = createGame({ title: 'Multi Frag', exe_name: 'multifrag.exe' });
    // Group A: 3 fragmented sessions where s1 has NULL power, s2 & s3 overlap at 16:01
    const s1 = createSession({
      game_id: game.id,
      start_time: '2026-12-08T16:00:00Z',
      end_time: '2026-12-08T16:00:40Z',
      duration_minutes: 1,
      source: 'tracker',
    });
    const s2 = createSession({
      game_id: game.id,
      start_time: '2026-12-08T16:01:00Z',
      end_time: '2026-12-08T16:01:20Z',
      duration_minutes: 1,
      source: 'tracker',
    });
    const s3 = createSession({
      game_id: game.id,
      start_time: '2026-12-08T16:01:30Z',
      end_time: '2026-12-08T16:01:55Z',
      duration_minutes: 1,
      source: 'tracker',
    });

    flushPowerBuckets([
      {
        bucketStart: '2026-12-08T16:01:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: game.id,
        sessionId: s2.id,
        durationSeconds: 20,
        vgaWh: 1.0,
        cpuWh: 0.4,
        monitorWh: 0.2,
        psuLossWh: 0.2,
        totalWh: 1.8,
        costVnd: 5.4,
        rateVndPerKwh: 3000,
      },
      {
        bucketStart: '2026-12-08T16:01:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: game.id,
        sessionId: s3.id,
        durationSeconds: 25,
        vgaWh: 1.5,
        cpuWh: 0.5,
        monitorWh: 0.25,
        psuLossWh: 0.25,
        totalWh: 2.5,
        costVnd: 7.5,
        rateVndPerKwh: 3000,
      },
    ], db);

    // Group B: 2 fragmented sessions both with NULL power columns (separated by >2min from Group A)
    const n1 = createSession({
      game_id: game.id,
      start_time: '2026-12-08T18:00:00Z',
      end_time: '2026-12-08T18:00:30Z',
      duration_minutes: 1,
      source: 'tracker',
    });
    const n2 = createSession({
      game_id: game.id,
      start_time: '2026-12-08T18:00:50Z',
      end_time: '2026-12-08T18:01:20Z',
      duration_minutes: 1,
      source: 'tracker',
    });

    const summary = mergeFragmentedSessions(db, 120_000);
    assert.equal(summary.mergedGroups, 2);
    assert.equal(summary.removedRows, 3);

    const mergedA = getSessionById(s1.id);
    assert.ok(mergedA);
    assert.ok(Math.abs((mergedA.energy_wh ?? 0) - 4.3) < 1e-6);
    assert.ok(Math.abs((mergedA.cost_vnd ?? 0) - 12.9) < 1e-6);
    assert.ok(Math.abs((mergedA.avg_watts ?? 0) - (4.3 * 3600) / 45) < 1e-6);

    const mergedB = getSessionById(n1.id);
    assert.ok(mergedB);
    assert.equal(mergedB.energy_wh, null);
    assert.equal(mergedB.avg_watts, null);
    assert.equal(getSessionById(n2.id), null);
  });

  it('BUG PROBE: PowerService.pauseAndFlush() + account DB swap leaks in-flight sampleOnce() into new account DB', async () => {
    openAccountLibrary('acc-leak-a', tempDir);
    const gameA = createGame({ title: 'Account A Game', exe_name: 'acca.exe' });
    const sessionA = createSession({ game_id: gameA.id, start_time: '2026-12-08T10:00:00Z', is_running: 1, source: 'tracker' });

    // Omit `db` override (matches production getPowerService() in main.ts using getDb())
    let activeCtx = { gameId: gameA.id, gameTitle: gameA.title, sessionId: sessionA.id };
    const svc = new PowerService({
      gpuMonitor: {
        setGpuHint() {},
        async sample() {
          await new Promise((r) => setTimeout(r, 60));
          return { watts: 200, source: 'nvml', loadPct: 80, tempC: 65, name: 'Test GPU' };
        },
        dispose() {},
      },
      cpuMonitor: {
        setCpuHint() {},
        setTdpOverride() {},
        async sample() {
          return { watts: 80, source: 'estimated', loadPct: 40, freqRatio: 1, tdpWatts: 65, name: 'CPU', onBattery: false, acpiBatteryWatts: null };
        },
        dispose() {},
      },
      monitorManager: new MonitorPowerManager({
        wmiProvider: async () => [],
        screenProvider: () => [],
        ddcProvider: () => [],
      }),
      getActiveGame: () => activeCtx,
      getLiveFps: () => ({ fpsCurrent: null, fps1PctLow: null, frametimeMs: null }),
      skipHardwareHint: true,
    });
    await svc.setMonitorManualWatts('VIRTUAL_DISPLAY', 20);

    // First tick sets lastTickMs cleanly
    const t0 = new Date(2026, 11, 8, 10, 0, 0).getTime();
    await svc.sampleOnce(t0);

    // Start second tick (slow async sample), then trigger pauseAndFlush() + account switch mid-flight
    const inFlight = svc.sampleOnce(t0 + 5000);
    svc.pauseAndFlush();
    const dbB = openAccountLibrary('acc-leak-b', tempDir);
    // Account B already has its own game #1 & session #1
    const gameB = createGame({ title: 'Account B Game', exe_name: 'accb.exe' });
    const sessionB = createSession({ game_id: gameB.id, start_time: '2026-12-08T08:00:00Z', is_running: 0, source: 'tracker' });
    activeCtx = { gameId: null, gameTitle: null, sessionId: null };

    await inFlight;
    svc.useDatabase(dbB);
    svc.flushNow();

    // Account B's DB must have ZERO Wh leaked from Account A's in-flight tick!
    const bTotals = getPowerTodayTotals('2026-12-08', dbB);
    assert.equal(bTotals.todayKwh, 0);
    assert.equal(getSessionById(sessionB.id)?.energy_wh ?? null, null);

    svc.dispose();
  });

  it('PowerService cooling integration applies desktop +5W fan LED vs laptop 0W under default 0.88 Silver PSU', async () => {
    let laptopDisplayConnected = false;
    const desktopSvc = makeStaticService({
      gpuWatts: 176,
      cpuWatts: 83,
      monitorWatts: 25,
      extra: {
        coolingDetector: new DeviceCoolingDetector({
          platform: 'win32',
          wmiProbe: async () => ({ chassisTypes: [7], pcSystemType: 1, batteries: [] }),
          readSystemPowerStatus: () => ({ onBattery: false, hasBattery: false }),
          readHwinfoFanStats: () => ({ count: null, activeCount: null }),
          readLhmFanStats: () => ({ count: null, activeCount: null }),
        }),
        monitorManager: new MonitorPowerManager({
          db,
          wmiProvider: async () => [
            {
              instanceName: 'DISPLAY\\DELA1B2\\1',
              manufacturer: 'DEL',
              productCode: 'A1B2',
              friendlyName: 'DELL U2723QE',
              serialNumber: 'S1',
              diagonalInches: 27,
              isLaptopInternal: laptopDisplayConnected,
              wmiBrightnessPct: null,
            },
          ],
          screenProvider: () => [],
          ddcProvider: () => [],
        }),
      },
    });
    await desktopSvc.setMonitorManualWatts('DELA1B2', 25);

    const t0 = new Date(2026, 11, 9, 12, 0, 0).getTime();
    // Desktop: (176 + 83 + 5) / 0.88 + 25 = 300 + 25 = 325W (psuLoss = 36W)
    const snapDesk = await desktopSvc.sampleOnce(t0);
    assert.ok(snapDesk);
    assert.equal(snapDesk.deviceFormFactor, 'desktop');
    assert.equal(snapDesk.fanLedWatts, 5);
    assert.equal(snapDesk.psuEfficiencyApplied, 0.88);
    assert.equal(snapDesk.psuLossWatts, 36);
    assert.equal(snapDesk.totalWatts, 325);

    // If an internal display appears dynamically on next refresh, cooling flips to laptop -> 0W fan LED
    laptopDisplayConnected = true;
    await desktopSvc.getMonitors(true);
    // (176 + 83 + 0) / 0.88 + 25 = 294.318... + 25 = 319.3W
    const snapFlipped = await desktopSvc.sampleOnce(t0 + 1000);
    assert.ok(snapFlipped);
    assert.equal(snapFlipped.deviceFormFactor, 'laptop');
    assert.equal(snapFlipped.fanLedWatts, 0);
    assert.equal(snapFlipped.fanLedSource, 'unavailable');
    assert.equal(snapFlipped.psuEfficiencyApplied, 0.88);
    assert.ok(Math.abs(snapFlipped.totalWatts - 319.3) < 0.1);

    desktopSvc.dispose();
  });

  it('PowerService bypasses PSU efficiency loss when laptop runs on battery and restores 0.88 when plugged in', async () => {
    let laptopOnBattery = true;
    const laptopSvc = new PowerService({
      db,
      gpuMonitor: {
        setGpuHint() {},
        async sample() {
          return { watts: 60, source: 'nvml', loadPct: 65, tempC: 68, name: 'RTX 4060 Laptop GPU' };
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
            loadPct: 45,
            freqRatio: 1.0,
            tdpWatts: 45,
            name: 'Intel Core i7-13700H',
            onBattery: laptopOnBattery,
            acpiBatteryWatts: null,
          };
        },
        dispose() {},
      },
      coolingDetector: new DeviceCoolingDetector({
        platform: 'win32',
        wmiProbe: async () => ({ chassisTypes: [10], pcSystemType: 2, batteries: [{ Name: 'Primary Battery' }] }),
        readSystemPowerStatus: () => ({ onBattery: laptopOnBattery, hasBattery: true }),
        readHwinfoFanStats: () => ({ count: null, activeCount: null }),
        readLhmFanStats: () => ({ count: null, activeCount: null }),
      }),
      monitorManager: new MonitorPowerManager({
        db,
        wmiProvider: async () => [
          {
            instanceName: 'DISPLAY\\BOE0975\\1',
            manufacturer: 'BOE',
            productCode: '0975',
            friendlyName: 'Internal Display',
            serialNumber: 'L1',
            diagonalInches: 15.6,
            isLaptopInternal: true,
            wmiBrightnessPct: 100,
          },
        ],
        screenProvider: () => [],
        ddcProvider: () => [],
      }),
      getActiveGame: () => ({ gameId: null, gameTitle: null, sessionId: null }),
      getLiveFps: () => ({ fpsCurrent: 60, fps1PctLow: 50, frametimeMs: 16.67 }),
      skipHardwareHint: true,
    });
    await laptopSvc.setMonitorManualWatts('BOE0975', 7);

    const t0 = new Date(2026, 11, 9, 13, 0, 0).getTime();
    const snapBattery = await laptopSvc.sampleOnce(t0);
    assert.ok(snapBattery);
    assert.equal(snapBattery.deviceFormFactor, 'laptop');
    assert.equal(snapBattery.onBattery, true);
    assert.equal(snapBattery.fanLedWatts, 0);
    assert.equal(snapBattery.psuEfficiencyApplied, 1);
    assert.equal(snapBattery.psuLossWatts, 0);
    assert.equal(snapBattery.totalWatts, 95);

    laptopOnBattery = false;
    const snapAc = await laptopSvc.sampleOnce(t0 + 1000);
    assert.ok(snapAc);
    assert.equal(snapAc.deviceFormFactor, 'laptop');
    assert.equal(snapAc.onBattery, false);
    assert.equal(snapAc.fanLedWatts, 0);
    assert.equal(snapAc.psuEfficiencyApplied, 0.88);
    assert.equal(snapAc.psuLossWatts, 12);
    assert.equal(snapAc.totalWatts, 107);

    laptopSvc.dispose();
  });
});

describe('Challenger Shard 1: FpsMonitor.getLiveMetrics() Stress & Edge Cases', () => {
  let tempDir;

  beforeEach(() => {
    closeDb();
    initDb(':memory:');
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv_challenger_fps_'));
  });

  afterEach(() => {
    closeDb();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('BUG PROBE: splitting a multi-byte UTF-8 Application name across consecutive getLiveMetrics() reads corrupts the name and drops frames', () => {
    const fps = new FpsMonitor();
    const csvPath = path.join(tempDir, 'utf8-split.csv');
    const exeName = 'TròChơi.exe';
    fps['activeCapture'] = {
      sessionId: 101,
      csvPath,
      stopPath: path.join(tempDir, 'utf8.stop'),
      donePath: path.join(tempDir, 'utf8.done'),
      startedAt: new Date(),
      exeName,
      processId: null,
    };

    const header = 'Application,ProcessID,FrameTime\r\n';
    const row = `${exeName},4242,16.6667\r\n`;
    const first4Rows = Buffer.from(header + row.repeat(4), 'utf8');
    // 5th row split right inside the 2-byte UTF-8 sequence for 'ò' (bytes 0xC3 0xB2)
    const row5Buf = Buffer.from(row, 'utf8');
    const splitAt = row5Buf.indexOf(0xc3) + 1;
    assert.ok(splitAt > 0 && splitAt < row5Buf.length);

    fs.writeFileSync(csvPath, Buffer.concat([first4Rows, row5Buf.subarray(0, splitAt)]));
    const m1 = fps.getLiveMetrics(1000);
    assert.equal(m1.fpsCurrent, null); // only 4 complete lines so far

    fs.appendFileSync(csvPath, row5Buf.subarray(splitAt));
    const m2 = fps.getLiveMetrics(1600);
    // Should have 5 valid samples for TròChơi.exe -> ~60 FPS
    assert.ok(m2.fpsCurrent !== null && Math.abs(m2.fpsCurrent - 60) < 0.5);
  });

  it('BUG PROBE: initial CSV > 2MB skips header row and permanently breaks getLiveMetrics()', () => {
    const fps = new FpsMonitor();
    const csvPath = path.join(tempDir, 'huge-initial.csv');
    fps['activeCapture'] = {
      sessionId: 102,
      csvPath,
      stopPath: path.join(tempDir, 'huge.stop'),
      donePath: path.join(tempDir, 'huge.done'),
      startedAt: new Date(),
      exeName: 'MyGame.exe',
      processId: 5050,
    };

    const header = 'Application,ProcessID,FrameTime\r\n';
    const noiseLine = 'dwm.exe,100,8.333333333333333333333333333333\r\n';
    const noiseCount = Math.ceil((2.2 * 1024 * 1024) / noiseLine.length);
    const tailLines = 'MyGame.exe,5050,16.6667\r\n'.repeat(10);
    fs.writeFileSync(csvPath, header + noiseLine.repeat(noiseCount) + tailLines, 'utf8');

    const m = fps.getLiveMetrics(2000);
    assert.ok(m.fpsCurrent !== null && Math.abs(m.fpsCurrent - 60) < 0.5);
  });

  it('filters mixed processes (dwm.exe vs game), ignores corrupt/empty lines, handles zero samples, and cleans up with zero EBUSY/FD leak', async () => {
    const fps = new FpsMonitor();
    const csvPath = path.join(tempDir, 'mixed.csv');
    const stopPath = path.join(tempDir, 'mixed.stop');
    const donePath = path.join(tempDir, 'mixed.done');

    fps['activeCapture'] = {
      sessionId: 103,
      csvPath,
      stopPath,
      donePath,
      startedAt: new Date(),
      exeName: 'eldenring.exe',
      processId: 8888,
    };

    // Zero samples / empty file
    fs.writeFileSync(csvPath, '', 'utf8');
    assert.deepEqual(fps.getLiveMetrics(1000), { fpsCurrent: null, fps1PctLow: null, frametimeMs: null });

    // Mixed dwm.exe + corrupt lines + 4 valid game lines (< 5 min samples)
    fs.writeFileSync(
      csvPath,
      [
        'Application,ProcessID,FrameTime',
        '',
        '   ',
        ',,,',
        'dwm.exe,100,8.33',
        'eldenring.exe,8888,NaN',
        'eldenring.exe,8888,-16.6',
        'eldenring.exe,8888,0',
        'eldenring.exe,8888,15000',
        'eldenring.exe,8888,16.6667',
        'ELDENRING,8888,16.6667',
        'eldenring.exe,8888,16.6667',
        'eldenring.exe,8888,16.6667',
        '',
      ].join('\r\n'),
      'utf8',
    );
    assert.deepEqual(fps.getLiveMetrics(1600), { fpsCurrent: null, fps1PctLow: null, frametimeMs: null });

    // Add 2 more valid lines -> reaches >= 5 samples
    fs.appendFileSync(csvPath, 'eldenring.exe,8888,16.6667\r\neldenring.exe,8888,20.0000\r\n', 'utf8');
    const metrics = fps.getLiveMetrics(2200);
    assert.ok(metrics.fpsCurrent !== null && metrics.fpsCurrent > 55 && metrics.fpsCurrent < 61);
    assert.ok(metrics.fps1PctLow !== null && Math.abs(metrics.fps1PctLow - 50) < 0.5);

    // Rapid finishCapture (discarded) must unlink cleanly with zero EBUSY
    await fps.finishCapture({ sessionId: 103, discarded: true });
    assert.equal(fps.hasActiveCapture(), false);
    assert.equal(fs.existsSync(csvPath), false);
    assert.equal(fs.existsSync(stopPath), false);
    assert.equal(fs.existsSync(donePath), false);
  });
});

describe('Challenger Shard 1: MonitorPowerManager, trustedOverlayIpc & OverlayManager Edge Cases', () => {
  beforeEach(() => {
    closeDb();
    initDb(':memory:');
  });

  afterEach(() => {
    closeDb();
  });

  it('BUG PROBE: MonitorPowerManager.setManualWatts(key, NaN) sets manualWatts to undefined and drops liveWatts to 0', async () => {
    const mgr = new MonitorPowerManager({
      wmiProvider: async () => [
        {
          instanceName: 'DISPLAY\\DELA1B2\\1',
          manufacturer: 'DEL',
          productCode: 'A1B2',
          friendlyName: 'DELL U2723QE',
          serialNumber: 'S1',
          diagonalInches: 27,
          isLaptopInternal: false,
          wmiBrightnessPct: null,
        },
      ],
      screenProvider: () => [],
      ddcProvider: () => [],
    });
    const before = await mgr.refreshMonitors(true);
    assert.equal(before[0].liveWatts, 28);

    const after = mgr.setManualWatts('DELA1B2', Number.NaN);
    // Invalid NaN input should be ignored, keeping effectiveRatedWatts at 28W (and manualWatts === null)
    assert.equal(after[0].manualWatts, null);
    assert.equal(after[0].liveWatts, 28);
    mgr.dispose();
  });

  it('rejects spoofed webContents, subframe, wrong URLs, and clamps overlay:resize extremes/NaN/negatives', () => {
    const entryUrl = 'file:///C:/GameVault/dist/index.html';
    const overlayUrl = buildOverlayEntryUrl(entryUrl);
    const mainFrame = { url: overlayUrl };
    const overlayContents = { mainFrame, isDestroyed: () => false };

    const handlers = new Map();
    const ipc = trustedOverlayIpc(
      { handle: (ch, fn) => handlers.set(ch, fn) },
      () => overlayContents,
      entryUrl,
    );
    ipc.handle('overlay:resize', (_e, w, h) => clampOverlaySize(w, h));
    ipc.handle('overlay:getBootstrap', () => ({ ok: true }));

    const resize = handlers.get('overlay:resize');
    const getBootstrap = handlers.get('overlay:getBootstrap');

    // Spoofed/invalid senders & frames & URLs
    assert.throws(() => getBootstrap({ sender: { mainFrame, isDestroyed: () => false }, senderFrame: mainFrame }), /Untrusted overlay renderer/);
    assert.throws(() => getBootstrap({ sender: overlayContents, senderFrame: { url: overlayUrl } }), /Untrusted overlay renderer/);

    for (const badUrl of [
      'file:///C:/Other/index.html?mode=overlay',
      'http://localhost:5173/?mode=overlay',
      'https://evil.example/?mode=overlay',
      'about:blank',
      'javascript:alert(1)',
      '',
    ]) {
      mainFrame.url = badUrl;
      assert.throws(() => getBootstrap({ sender: overlayContents, senderFrame: mainFrame }), /Untrusted overlay renderer/);
    }
    mainFrame.url = overlayUrl;

    // Resize clamping on extremes, NaN, Infinity, negative
    assert.deepEqual(resize({ sender: overlayContents, senderFrame: mainFrame }, Number.NaN, Number.POSITIVE_INFINITY), {
      width: 320,
      height: 140,
    });
    assert.deepEqual(resize({ sender: overlayContents, senderFrame: mainFrame }, -500, -100), {
      width: 180,
      height: 40,
    });
    assert.deepEqual(resize({ sender: overlayContents, senderFrame: mainFrame }, 10000, 10000), {
      width: 720,
      height: 600,
    });
  });

  it('handles all onlyShowWhenPlaying state transitions cleanly', () => {
    const entryUrl = 'http://localhost:5173/';
    let mockCtrl = null;
    let cfg = { ...DEFAULT_OVERLAY_CONFIG, enabled: true, onlyShowWhenPlaying: true };

    const mgr = new OverlayManager({
      rendererEntryUrl: entryUrl,
      preloadPath: 'preload.cjs',
      getConfig: () => cfg,
      saveConfig: (patch) => {
        cfg = { ...cfg, ...patch, metrics: { ...cfg.metrics, ...(patch.metrics || {}) } };
        return cfg;
      },
      screenProvider: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      keyStateProvider: null,
      windowFactory: () => {
        mockCtrl = createMockOverlayWindow(entryUrl);
        return mockCtrl.win;
      },
    });

    const snap = (activeGameId) => ({
      timestamp: new Date().toISOString(),
      fpsCurrent: 60,
      fps1PctLow: 55,
      frametimeMs: 16.6,
      gpuWatts: 150,
      gpuSource: 'nvml',
      gpuLoadPct: 70,
      gpuTempC: 65,
      gpuName: 'GPU',
      cpuWatts: 50,
      cpuSource: 'estimated',
      cpuLoadPct: 30,
      cpuName: 'CPU',
      monitorWatts: 25,
      monitorSource: 'preset',
      monitorBrightnessPct: 100,
      monitorDisplayState: 'on',
      monitors: [],
      rawComponentWatts: 225,
      psuEfficiencyApplied: 1,
      psuLossWatts: 0,
      totalWatts: 225,
      rateVndPerKwh: 3000,
      pricingLayer: 'server_default',
      hourlyCostVnd: 675,
      activeGameId,
      activeGameTitle: activeGameId ? 'Test' : null,
      activeSessionId: activeGameId ? 1 : null,
      sessionKwh: 0,
      sessionCostVnd: 0,
      todayKwh: 0,
      todayCostVnd: 0,
    });

    // Starts hidden while no game is active
    mgr.start();
    assert.equal(mgr.isOverlayVisible(), false);

    // Invalid gameIds (0, -1) stay hidden
    mgr.onSnapshot(snap(0));
    assert.equal(mgr.isOverlayVisible(), false);
    mgr.onSnapshot(snap(-1));
    assert.equal(mgr.isOverlayVisible(), false);

    // Active game > 0 reveals via showInactive
    mgr.onSnapshot(snap(12));
    assert.equal(mgr.isOverlayVisible(), true);
    assert.equal(mockCtrl.calls.showInactive, 1);

    // Game exits -> hides
    mgr.onSnapshot(snap(null));
    assert.equal(mgr.isOverlayVisible(), false);
    assert.equal(mockCtrl.calls.hide, 1);

    // Disabling onlyShowWhenPlaying reveals even while idle
    cfg = { ...cfg, onlyShowWhenPlaying: false };
    mgr.updateConfig(cfg);
    assert.equal(mgr.isOverlayVisible(), true);

    // Re-enabling onlyShowWhenPlaying hides while idle
    cfg = { ...cfg, onlyShowWhenPlaying: true };
    mgr.updateConfig(cfg);
    assert.equal(mgr.isOverlayVisible(), false);

    mgr.destroy();
  });
});
