import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_OVERLAY_CONFIG,
  DEFAULT_POWER_CONFIG,
  DEFAULT_SERVER_RATE_VND_PER_KWH,
  computePowerAggregate,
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
});
