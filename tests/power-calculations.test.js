import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OVERLAY_CONFIG,
  DEFAULT_POWER_CONFIG,
  DEFAULT_PSU_EFFICIENCY,
  DEFAULT_FAN_LED_WATTS,
  PSU_EFFICIENCY_PRESETS,
  DEFAULT_SERVER_RATE_VND_PER_KWH,
  computePowerAggregate,
  shouldBypassPsuEfficiencyOnBattery,
  computeMonitorBrightnessWatts,
  computeElectricityCostVnd,
  resolveEffectivePricing,
  computeEstimatedCpuWatts,
  estimateMonitorWattsHeuristic,
  sanitizeMonitorKey,
  sanitizeOverlayConfig,
  sanitizePowerConfig,
} from '../src/shared/power.ts';
import { lookupMonitorPreset } from '../src/shared/monitor-presets.ts';
import { lookupCpuTdp } from '../src/shared/cpu-tdp-presets.ts';
import {
  classifyDeviceCooling,
  resolveFanLedPower,
  DeviceCoolingDetector,
  isUpsBatteryEntry,
} from '../src/main/power/device-cooling.ts';
import {
  configureLhmProbeForTests,
  maybeRefreshLhmSensors,
  resetLhmProbeStateForTests,
} from '../src/main/power/cpu-power.ts';

describe('Power Calculations & Presets Suite', () => {
  it('strictly aggregates VGA + CPU + Monitor with no PSU loss when PSU efficiency is disabled', () => {
    const res = computePowerAggregate({
      gpuWatts: 220,
      cpuWatts: 85,
      monitorWatts: 30,
      psuEfficiencyEnabled: false,
      psuEfficiency: 0.85,
    });

    assert.equal(res.gpuWatts, 220);
    assert.equal(res.cpuWatts, 85);
    assert.equal(res.monitorWatts, 30);
    assert.equal(res.rawComponentWatts, 335);
    assert.equal(res.psuEfficiencyApplied, 1.0);
    assert.equal(res.psuLossWatts, 0);
    assert.equal(res.totalWatts, 335);
    assert.equal(res.gpuWatts + res.cpuWatts + res.monitorWatts + res.psuLossWatts, res.totalWatts);
  });

  it('applies PSU efficiency only to DC rail (VGA + CPU) and reconciles PSU loss to totalWatts', () => {
    const res = computePowerAggregate({
      gpuWatts: 200,
      cpuWatts: 100,
      monitorWatts: 40,
      psuEfficiencyEnabled: true,
      psuEfficiency: 0.80,
    });

    // DC rail = 300W / 0.80 = 375W AC, Monitor = 40W AC => 415W total, PSU loss = 75W
    assert.equal(res.rawComponentWatts, 340);
    assert.equal(res.psuEfficiencyApplied, 0.80);
    assert.ok(Math.abs(res.totalWatts - 415) < 1e-9);
    assert.ok(Math.abs(res.psuLossWatts - 75) < 1e-9);
    assert.ok(
      Math.abs(res.gpuWatts + res.cpuWatts + res.monitorWatts + res.psuLossWatts - res.totalWatts) < 1e-9,
    );
  });

  it('clamps invalid/negative component inputs and PSU efficiency bounds [0.60, 1.00]', () => {
    const res = computePowerAggregate({
      gpuWatts: -50,
      cpuWatts: Number.NaN,
      monitorWatts: 25,
      psuEfficiencyEnabled: true,
      psuEfficiency: 0.25, // clamps to 0.60
    });

    assert.equal(res.gpuWatts, 0);
    assert.equal(res.cpuWatts, 0);
    assert.equal(res.monitorWatts, 25);
    assert.equal(res.psuEfficiencyApplied, 0.60);
    assert.equal(res.totalWatts, 25);
    assert.equal(res.psuLossWatts, 0);
  });

  it('computes electricity cost across offline fallback, server default, and user override layers', () => {
    // 500 Wh = 0.5 kWh
    assert.equal(computeElectricityCostVnd(500, 3000), 1500);
    assert.equal(computeElectricityCostVnd(1000, 3500), 3500);
    assert.equal(computeElectricityCostVnd(-100, 3500), 0);

    const offline = resolveEffectivePricing({
      serverRateVndPerKwh: DEFAULT_SERVER_RATE_VND_PER_KWH,
      serverSourceLabel: 'EVN Default',
      serverUpdatedAt: null,
      customRateEnabled: false,
      customRateVndPerKwh: null,
    });
    assert.equal(offline.activeLayer, 'offline_fallback');
    assert.equal(offline.effectiveRateVndPerKwh, 3000);

    const serverDefault = resolveEffectivePricing({
      serverRateVndPerKwh: 3250,
      serverSourceLabel: 'EVN Tier',
      serverUpdatedAt: '2026-12-08T00:00:00Z',
      customRateEnabled: false,
      customRateVndPerKwh: 4000,
    });
    assert.equal(serverDefault.activeLayer, 'server_default');
    assert.equal(serverDefault.effectiveRateVndPerKwh, 3250);

    const userOverride = resolveEffectivePricing({
      serverRateVndPerKwh: 3250,
      serverSourceLabel: 'EVN Tier',
      serverUpdatedAt: '2026-12-08T00:00:00Z',
      customRateEnabled: true,
      customRateVndPerKwh: 4200,
    });
    assert.equal(userOverride.activeLayer, 'user_override');
    assert.equal(userOverride.effectiveRateVndPerKwh, 4200);
  });

  it('scales monitor live wattage by DDC/CI brightness and zeroes out on sleep/standby', () => {
    assert.equal(computeMonitorBrightnessWatts(40, 100, 'on'), 40);
    assert.ok(Math.abs(computeMonitorBrightnessWatts(40, 50, 'on') - 26) < 1e-9);
    assert.ok(Math.abs(computeMonitorBrightnessWatts(40, 0, 'on') - 12) < 1e-9);
    assert.equal(computeMonitorBrightnessWatts(40, null, 'on'), 40);
    assert.equal(computeMonitorBrightnessWatts(40, 80, 'off'), 0);
    assert.equal(computeMonitorBrightnessWatts(40, 80, 'standby'), 0);
  });

  it('estimates CPU wattage from TDP, load %, and clock ratio within safe bounds', () => {
    const idleW = computeEstimatedCpuWatts({ tdpWatts: 65, loadPct: 0, freqRatio: 0.4 });
    const fullW = computeEstimatedCpuWatts({ tdpWatts: 65, loadPct: 100, freqRatio: 1.0 });
    const turboW = computeEstimatedCpuWatts({ tdpWatts: 65, loadPct: 100, freqRatio: 1.3 });

    assert.ok(idleW >= 5 && idleW < 15);
    assert.ok(Math.abs(fullW - 65) < 1e-6);
    assert.ok(turboW > 65 && turboW <= 65 * 1.25);

    const desktopPreset = lookupCpuTdp('AMD Ryzen 7 7800X3D 8-Core Processor');
    assert.equal(desktopPreset.matched, true);
    assert.equal(desktopPreset.tdpWatts, 120);
    assert.equal(desktopPreset.isMobile, false);

    const mobilePreset = lookupCpuTdp('13th Gen Intel(R) Core(TM) i7-13700H');
    assert.equal(mobilePreset.matched, true);
    assert.equal(mobilePreset.tdpWatts, 45);
    assert.equal(mobilePreset.isMobile, true);

    const fallback = lookupCpuTdp('Unknown Future CPU');
    assert.equal(fallback.matched, false);
    assert.equal(fallback.tdpWatts, 65);
  });

  it('resolves monitor presets, heuristics, and sanitizes monitor keys', () => {
    const byKey = lookupMonitorPreset('DELA1B2', 'Unknown');
    assert.ok(byKey !== null);
    assert.equal(byKey.ratedWatts, 28);

    const byName = lookupMonitorPreset('LGD0001', 'LG UltraGear 27GP850');
    assert.ok(byName !== null);
    assert.equal(byName.ratedWatts, 33);

    const xiaomiByKey = lookupMonitorPreset('XMI27A1', 'Mi Monitor');
    assert.ok(xiaomiByKey !== null);
    assert.equal(xiaomiByKey.ratedWatts, 28);
    assert.equal(xiaomiByKey.label, 'Xiaomi 27"');

    const desktop27 = estimateMonitorWattsHeuristic({
      diagonalInches: 27,
      widthPx: 2560,
      heightPx: 1440,
      refreshHz: 144,
    });
    assert.ok(desktop27 >= 30 && desktop27 <= 45);

    const laptopPanel = estimateMonitorWattsHeuristic({
      diagonalInches: 15.6,
      widthPx: 1920,
      heightPx: 1080,
      refreshHz: 144,
      isLaptopInternal: true,
    });
    assert.ok(laptopPanel >= 4 && laptopPanel <= 12);

    assert.equal(sanitizeMonitorKey(' dela1b2 '), 'DELA1B2');
    assert.equal(sanitizeMonitorKey('AUS_PG27-1'), 'AUS_PG27-1');
    assert.equal(sanitizeMonitorKey('ab'), null);
    assert.equal(sanitizeMonitorKey('DEL;DROP TABLE'), null);
  });

  it('sanitizes OverlayConfig and PowerConfig within allowed bounds', () => {
    const overlay = sanitizeOverlayConfig({
      enabled: true,
      position: 'invalid-pos',
      offsetX: 999,
      offsetY: -20,
      opacity: -0.2,
      scale: 3.0,
      layout: 'horizontal',
      metrics: { showGpuLoad: true, showFps: false },
    });
    assert.equal(overlay.enabled, true);
    assert.equal(overlay.position, DEFAULT_OVERLAY_CONFIG.position);
    assert.equal(overlay.offsetX, 400);
    assert.equal(overlay.offsetY, 0);
    assert.equal(overlay.opacity, 0);
    assert.equal(overlay.scale, 1.5);
    assert.equal(overlay.layout, 'horizontal');
    assert.equal(overlay.metrics.showGpuLoad, true);
    assert.equal(overlay.metrics.showFps, false);
    assert.equal(overlay.metrics.showTotalWatts, true);

    const power = sanitizePowerConfig({
      psuEfficiencyEnabled: true,
      psuEfficiency: 0.4,
      cpuTdpOverrideWatts: 999,
      monitorOverrides: { ' dela1b2 ': 35, bad: 1000, x: 25 },
      pricing: {
        serverRateVndPerKwh: 20,
        customRateEnabled: true,
        customRateVndPerKwh: 80000,
      },
    });
    assert.equal(power.psuEfficiencyEnabled, true);
    assert.equal(power.psuEfficiency, 0.6);
    assert.equal(power.cpuTdpOverrideWatts, 500);
    assert.deepEqual(power.monitorOverrides, { DELA1B2: 35, BAD: 500 });
    assert.equal(power.pricing.serverRateVndPerKwh, 100);
    assert.equal(power.pricing.customRateVndPerKwh, 50000);
    assert.equal(DEFAULT_POWER_CONFIG.pricing.serverRateVndPerKwh, 3000);
  });

  it('defaults PSU efficiency to 80 Plus Silver (0.88, enabled) and Fan LED defaults safely', () => {
    assert.equal(DEFAULT_PSU_EFFICIENCY, 0.88);
    assert.equal(DEFAULT_POWER_CONFIG.psuEfficiencyEnabled, true);
    assert.equal(DEFAULT_POWER_CONFIG.psuEfficiency, 0.88);
    assert.equal(DEFAULT_POWER_CONFIG.fanLedEnabled, true);
    assert.equal(DEFAULT_POWER_CONFIG.fanLedWattsOverride, null);
    assert.equal(DEFAULT_FAN_LED_WATTS, 5);

    const silverPreset = PSU_EFFICIENCY_PRESETS.find((p) => p.id === 'silver');
    assert.ok(silverPreset);
    assert.equal(silverPreset.label, '80 Plus Silver');
    assert.equal(silverPreset.efficiency, 0.88);
  });

  it('includes fanLedWatts on the DC rail and reconciles PSU loss at 0.88 efficiency', () => {
    // DC rail = 176 + 83 + 5 = 264W; 264 / 0.88 = 300W AC; + 30W monitor = 330W total; PSU loss = 36W
    const res = computePowerAggregate({
      gpuWatts: 176,
      cpuWatts: 83,
      fanLedWatts: 5,
      monitorWatts: 30,
      psuEfficiencyEnabled: true,
      psuEfficiency: DEFAULT_PSU_EFFICIENCY,
    });

    assert.equal(res.fanLedWatts, 5);
    assert.equal(res.rawComponentWatts, 294);
    assert.equal(res.psuEfficiencyApplied, 0.88);
    assert.ok(Math.abs(res.totalWatts - 330) < 1e-9);
    assert.ok(Math.abs(res.psuLossWatts - 36) < 1e-9);
    assert.ok(
      Math.abs(
        res.gpuWatts + res.cpuWatts + res.fanLedWatts + res.monitorWatts + res.psuLossWatts - res.totalWatts,
      ) < 1e-9,
    );

    // Invalid/negative fanLedWatts sanitizes to 0
    const badFan = computePowerAggregate({
      gpuWatts: 100,
      cpuWatts: 50,
      fanLedWatts: Number.NaN,
      monitorWatts: 20,
      psuEfficiencyEnabled: false,
      psuEfficiency: 0.88,
    });
    assert.equal(badFan.fanLedWatts, 0);
    assert.equal(badFan.totalWatts, 170);
  });

  it('sanitizePowerConfig rejects boolean fanLedWattsOverride, rounds [0, 50] to 0.1 W, and handles fanLedEnabled', () => {
    const baseWithOverride = {
      ...DEFAULT_POWER_CONFIG,
      fanLedEnabled: true,
      fanLedWattsOverride: 8.5,
    };

    // Boolean values must be rejected and preserve base fallback (never coerce true -> 1 or false -> 0)
    const boolTrue = sanitizePowerConfig({ fanLedWattsOverride: true }, baseWithOverride);
    assert.equal(boolTrue.fanLedWattsOverride, 8.5);
    const boolFalse = sanitizePowerConfig({ fanLedWattsOverride: false });
    assert.equal(boolFalse.fanLedWattsOverride, null);
    const invalidObj = sanitizePowerConfig({ fanLedWattsOverride: { watts: 5 } }, baseWithOverride);
    assert.equal(invalidObj.fanLedWattsOverride, 8.5);
    const invalidNan = sanitizePowerConfig({ fanLedWattsOverride: Number.NaN }, baseWithOverride);
    assert.equal(invalidNan.fanLedWattsOverride, 8.5);

    // Empty/null/undefined clears to null
    assert.equal(sanitizePowerConfig({ fanLedWattsOverride: null }, baseWithOverride).fanLedWattsOverride, null);
    assert.equal(sanitizePowerConfig({ fanLedWattsOverride: '' }, baseWithOverride).fanLedWattsOverride, null);
    assert.equal(sanitizePowerConfig({ fanLedWattsOverride: undefined }, baseWithOverride).fanLedWattsOverride, null);

    // Valid [0, 50] clamped and rounded to 0.1 W
    assert.equal(sanitizePowerConfig({ fanLedWattsOverride: 0 }).fanLedWattsOverride, 0);
    assert.equal(sanitizePowerConfig({ fanLedWattsOverride: 12.34 }).fanLedWattsOverride, 12.3);
    assert.equal(sanitizePowerConfig({ fanLedWattsOverride: '7.56' }).fanLedWattsOverride, 7.6);
    assert.equal(sanitizePowerConfig({ fanLedWattsOverride: -4 }).fanLedWattsOverride, 0);
    assert.equal(sanitizePowerConfig({ fanLedWattsOverride: 99 }).fanLedWattsOverride, 50);

    // fanLedEnabled boolean handling
    assert.equal(sanitizePowerConfig({ fanLedEnabled: false }).fanLedEnabled, false);
    assert.equal(sanitizePowerConfig({ fanLedEnabled: 'false' }).fanLedEnabled, true);
  });

  it('classifyDeviceCooling & resolveFanLedPower verify desktops and block laptops/handhelds/mini-PCs/fanless', async () => {
    const baseSignals = {
      platform: 'win32',
      chassisTypes: [3],
      pcSystemType: 1,
      hasBattery: false,
      hasUpsOnlyBattery: false,
      hasInternalDisplay: false,
      isMobileCpu: false,
      hwinfoNonGpuFanCount: null,
      hwinfoNonGpuActiveFanCount: null,
      lhmNonGpuFanCount: null,
      lhmNonGpuActiveFanCount: null,
    };

    // 1. Verified desktop across supported SMBIOS chassis codes (even without fan sensors or with GPU zero-RPM)
    for (const code of [3, 4, 5, 6, 7, 17, 23]) {
      const det = classifyDeviceCooling({ ...baseSignals, chassisTypes: [code] });
      assert.equal(det.deviceFormFactor, 'desktop');
      assert.equal(det.hasDiscreteFans, true);
      assert.deepEqual(resolveFanLedPower(DEFAULT_POWER_CONFIG, det), {
        watts: DEFAULT_FAN_LED_WATTS,
        source: 'estimated',
      });
    }

    // 2. Desktop with USB UPS-only battery stays desktop + 5.0 W
    const upsDesktop = classifyDeviceCooling({
      ...baseSignals,
      chassisTypes: [3],
      hasBattery: true,
      hasUpsOnlyBattery: true,
    });
    assert.equal(upsDesktop.deviceFormFactor, 'desktop');
    assert.equal(upsDesktop.hasDiscreteFans, true);
    assert.equal(resolveFanLedPower(DEFAULT_POWER_CONFIG, upsDesktop).watts, 5);
    assert.equal(isUpsBatteryEntry({ Name: 'APC Back-UPS XS 1500M' }), true);
    assert.equal(isUpsBatteryEntry({ Name: 'Microsoft ACPI-Compliant Control Method Battery' }), false);

    // 3. Laptop / Mobile signals -> 0 W EVEN when fanLedWattsOverride is set
    const configWithManualOverride = {
      ...DEFAULT_POWER_CONFIG,
      fanLedEnabled: true,
      fanLedWattsOverride: 15,
    };
    const laptopVariants = [
      { ...baseSignals, chassisTypes: [9] },
      { ...baseSignals, chassisTypes: [10] },
      { ...baseSignals, chassisTypes: [3], pcSystemType: 2 },
      { ...baseSignals, chassisTypes: [3], hasInternalDisplay: true },
      { ...baseSignals, chassisTypes: [3], hasBattery: true, hasUpsOnlyBattery: false },
      { ...baseSignals, chassisTypes: [3], isMobileCpu: true },
    ];
    for (const sig of laptopVariants) {
      const det = classifyDeviceCooling(sig);
      assert.equal(det.deviceFormFactor, 'laptop');
      assert.equal(det.hasDiscreteFans, false);
      assert.deepEqual(resolveFanLedPower(DEFAULT_POWER_CONFIG, det), { watts: 0, source: 'unavailable' });
      assert.deepEqual(resolveFanLedPower(configWithManualOverride, det), { watts: 0, source: 'unavailable' });
    }

    // 4. Handheld & Mini-PC/AIO -> 0 W EVEN when fanLedWattsOverride is set
    const handheld = classifyDeviceCooling({ ...baseSignals, chassisTypes: [11] });
    assert.equal(handheld.deviceFormFactor, 'handheld');
    assert.equal(handheld.hasDiscreteFans, false);
    assert.deepEqual(resolveFanLedPower(configWithManualOverride, handheld), { watts: 0, source: 'unavailable' });

    for (const miniCode of [13, 15, 24, 35, 36]) {
      const mini = classifyDeviceCooling({ ...baseSignals, chassisTypes: [miniCode] });
      assert.equal(mini.deviceFormFactor, 'mini_pc');
      assert.equal(mini.hasDiscreteFans, false);
      assert.deepEqual(resolveFanLedPower(configWithManualOverride, mini), { watts: 0, source: 'unavailable' });
    }

    // 5. Unknown / non-Windows -> 0 W in auto mode, manual override allowed on unknown chassis
    for (const unkSignals of [
      { ...baseSignals, chassisTypes: [1] },
      { ...baseSignals, chassisTypes: [2] },
      { ...baseSignals, chassisTypes: [] },
      { ...baseSignals, platform: 'linux', chassisTypes: [3] },
    ]) {
      const det = classifyDeviceCooling(unkSignals);
      assert.equal(det.deviceFormFactor, 'unknown');
      assert.equal(det.hasDiscreteFans, false);
      assert.deepEqual(resolveFanLedPower(DEFAULT_POWER_CONFIG, det), { watts: 0, source: 'unavailable' });
    }
    const unknownBios = classifyDeviceCooling({ ...baseSignals, chassisTypes: [2] });
    assert.deepEqual(resolveFanLedPower({ ...DEFAULT_POWER_CONFIG, fanLedWattsOverride: 7.5 }, unknownBios), {
      watts: 7.5,
      source: 'manual',
    });
    assert.deepEqual(resolveFanLedPower({ ...DEFAULT_POWER_CONFIG, fanLedWattsOverride: 0 }, unknownBios), {
      watts: 0,
      source: 'unavailable',
    });
    assert.deepEqual(resolveFanLedPower({ ...DEFAULT_POWER_CONFIG, fanLedEnabled: false, fanLedWattsOverride: 7.5 }, unknownBios), {
      watts: 0,
      source: 'unavailable',
    });

    // 6. Desktop fanless guard (>=2 non-GPU fans all at 0 RPM -> 0 W) and non-GPU LHM filter
    const fanless = classifyDeviceCooling({
      ...baseSignals,
      hwinfoNonGpuFanCount: 3,
      hwinfoNonGpuActiveFanCount: 0,
    });
    assert.equal(fanless.deviceFormFactor, 'desktop');
    assert.equal(fanless.hasDiscreteFans, false);
    assert.equal(fanless.reason, 'all_fans_zero_rpm');
    assert.deepEqual(resolveFanLedPower(DEFAULT_POWER_CONFIG, fanless), { watts: 0, source: 'unavailable' });

    // Non-GPU fan filter in LHM must exclude GPU fans so GPU Zero-RPM never marks desktop as fanless
    resetLhmProbeStateForTests();
    try {
      configureLhmProbeForTests({
        nowFn: () => 10_000,
        runner: async () => ({
          batteryDischargeWatts: null,
          sensors: [
            { Name: 'GPU Fan 1', Parent: '/gpu-nvidia/0', SensorType: 'Fan', Value: 0 },
            { Name: 'GPU Fan 2', Parent: '/gpu-nvidia/0', SensorType: 'Fan', Value: 0 },
            { Name: 'Chassis Fan #1', Parent: '/lpc/nct6798d', SensorType: 'Fan', Value: 950 },
          ],
        }),
      });
      const lhmSnap = await maybeRefreshLhmSensors(true, { onBattery: false, hasBattery: false });
      assert.ok(lhmSnap);
      assert.equal(lhmSnap.nonGpuFanCount, 1);
      assert.equal(lhmSnap.nonGpuActiveFanCount, 1);

      const desktopWithGpuZeroRpm = classifyDeviceCooling({
        ...baseSignals,
        lhmNonGpuFanCount: lhmSnap.nonGpuFanCount,
        lhmNonGpuActiveFanCount: lhmSnap.nonGpuActiveFanCount,
      });
      assert.equal(desktopWithGpuZeroRpm.deviceFormFactor, 'desktop');
      assert.equal(desktopWithGpuZeroRpm.hasDiscreteFans, true);
      assert.equal(desktopWithGpuZeroRpm.reason, 'desktop_chassis_and_fans_verified');
    } finally {
      resetLhmProbeStateForTests();
    }
  });

  it('DeviceCoolingDetector caches one-time WMI probe and flips to 0 W if internal display appears', async () => {
    let wmiCalls = 0;
    const detector = new DeviceCoolingDetector({
      platform: 'win32',
      wmiProbe: async () => {
        wmiCalls++;
        return {
          chassisTypes: [3],
          pcSystemType: 1,
          batteries: [],
        };
      },
      readSystemPowerStatus: () => ({ onBattery: false, hasBattery: false }),
      readHwinfoFanStats: () => ({ count: null, activeCount: null }),
      readLhmFanStats: () => ({ count: null, activeCount: null }),
    });

    const first = await detector.detect({ cpuName: 'Intel(R) Core(TM) i5-14400', hasInternalDisplay: false });
    assert.equal(first.deviceFormFactor, 'desktop');
    assert.equal(first.hasDiscreteFans, true);
    assert.equal(resolveFanLedPower(DEFAULT_POWER_CONFIG, first).watts, 5);
    assert.equal(wmiCalls, 1);

    // Subsequent call uses cached WMI probe; transitioning hasInternalDisplay false -> true immediately flips to laptop 0 W
    const second = await detector.detect({ cpuName: 'Intel(R) Core(TM) i5-14400', hasInternalDisplay: true });
    assert.equal(wmiCalls, 1);
    assert.equal(second.deviceFormFactor, 'laptop');
    assert.equal(second.hasDiscreteFans, false);
    assert.equal(second.reason, 'internal_display');
    assert.equal(resolveFanLedPower(DEFAULT_POWER_CONFIG, second).watts, 0);

    // Non-UPS battery detected via WMI rows blocks desktop classification even on chassis [3]
    const nonUpsDetector = new DeviceCoolingDetector({
      platform: 'win32',
      wmiProbe: async () => ({
        chassisTypes: [3],
        pcSystemType: 1,
        batteries: [{ Name: 'Internal Li-Ion Battery' }],
      }),
      readSystemPowerStatus: () => ({ onBattery: false, hasBattery: true }),
      readHwinfoFanStats: () => ({ count: null, activeCount: null }),
      readLhmFanStats: () => ({ count: null, activeCount: null }),
    });
    const nonUpsRes = await nonUpsDetector.detect({ cpuName: 'Intel(R) Core(TM) i5-14400', hasInternalDisplay: false });
    assert.equal(nonUpsRes.deviceFormFactor, 'laptop');
    assert.equal(nonUpsRes.hasDiscreteFans, false);
    assert.equal(nonUpsRes.reason, 'battery_present');

    // UPS-only battery on desktop chassis stays desktop
    const upsDetector = new DeviceCoolingDetector({
      platform: 'win32',
      wmiProbe: async () => ({
        chassisTypes: [3],
        pcSystemType: 1,
        batteries: [{ Name: 'American Power Conversion Back-UPS' }],
      }),
      readSystemPowerStatus: () => ({ onBattery: false, hasBattery: true }),
      readHwinfoFanStats: () => ({ count: null, activeCount: null }),
      readLhmFanStats: () => ({ count: null, activeCount: null }),
    });
    const upsRes = await upsDetector.detect({ cpuName: 'Intel(R) Core(TM) i5-14400', hasInternalDisplay: false });
    assert.equal(upsRes.deviceFormFactor, 'desktop');
    assert.equal(upsRes.hasDiscreteFans, true);
  });

  it('bypasses PSU efficiency loss (100% / 0 W) when laptop or handheld runs on battery, but keeps it when plugged in or on desktop UPS', () => {
    assert.equal(shouldBypassPsuEfficiencyOnBattery(true, 'laptop'), true);
    assert.equal(shouldBypassPsuEfficiencyOnBattery(true, 'handheld'), true);
    assert.equal(shouldBypassPsuEfficiencyOnBattery(false, 'laptop'), false);
    assert.equal(shouldBypassPsuEfficiencyOnBattery(true, 'desktop'), false);

    const laptopOnBattery = computePowerAggregate({
      gpuWatts: 60,
      cpuWatts: 28,
      fanLedWatts: 0,
      monitorWatts: 7,
      psuEfficiencyEnabled: true,
      psuEfficiency: 0.88,
      onBattery: true,
      deviceFormFactor: 'laptop',
    });
    assert.equal(laptopOnBattery.psuEfficiencyApplied, 1);
    assert.equal(laptopOnBattery.psuLossWatts, 0);
    assert.equal(laptopOnBattery.totalWatts, 95);

    const laptopPluggedIn = computePowerAggregate({
      gpuWatts: 60,
      cpuWatts: 28,
      fanLedWatts: 0,
      monitorWatts: 7,
      psuEfficiencyEnabled: true,
      psuEfficiency: 0.88,
      onBattery: false,
      deviceFormFactor: 'laptop',
    });
    assert.equal(laptopPluggedIn.psuEfficiencyApplied, 0.88);
    assert.equal(laptopPluggedIn.psuLossWatts, 12);
    assert.equal(laptopPluggedIn.totalWatts, 107);

    const handheldOnBattery = computePowerAggregate({
      gpuWatts: 12,
      cpuWatts: 15,
      fanLedWatts: 0,
      monitorWatts: 5,
      psuEfficiencyEnabled: true,
      psuEfficiency: 0.88,
      onBattery: true,
      deviceFormFactor: 'handheld',
    });
    assert.equal(handheldOnBattery.psuEfficiencyApplied, 1);
    assert.equal(handheldOnBattery.psuLossWatts, 0);
    assert.equal(handheldOnBattery.totalWatts, 32);

    const desktopOnUps = computePowerAggregate({
      gpuWatts: 176,
      cpuWatts: 83,
      fanLedWatts: 5,
      monitorWatts: 25,
      psuEfficiencyEnabled: true,
      psuEfficiency: 0.88,
      onBattery: true,
      deviceFormFactor: 'desktop',
    });
    assert.equal(desktopOnUps.psuEfficiencyApplied, 0.88);
    assert.equal(desktopOnUps.psuLossWatts, 36);
    assert.equal(desktopOnUps.totalWatts, 325);
  });
});
