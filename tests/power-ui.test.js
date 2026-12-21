import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { DEFAULT_OVERLAY_METRICS_CONFIG, DEFAULT_POWER_CONFIG } from '../src/shared/power.ts';
import {
  POWER_CHART_COLORS,
  computeDonutSegments,
  computeNiceYAxisTicks,
  pickXAxisLabelIndices,
  computeGameChartItems,
  computeSessionChartItems,
  appendLiveWattsSample,
  computeSparklineGeometry,
} from '../src/renderer/components/power/power-chart-utils.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function loadTsxModule(filePath) {
  const fullPath = path.resolve(projectRoot, filePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
      allowImportingTsExtensions: true,
    },
  });

  const mod = new Module(fullPath);
  mod.filename = fullPath;
  mod.paths = Module._nodeModulePaths(path.dirname(fullPath));
  const baseRequire = Module.createRequire(fullPath);
  mod.require = (specifier) => {
    if (specifier.startsWith('.') && specifier.endsWith('.tsx')) {
      return loadTsxModule(path.resolve(path.dirname(fullPath), specifier));
    }
    if (specifier.startsWith('.') && specifier.endsWith('.js')) {
      const candidateJs = path.resolve(path.dirname(fullPath), specifier);
      if (!fs.existsSync(candidateJs)) {
        const candidateTs = candidateJs.replace(/\.js$/, '.ts');
        if (fs.existsSync(candidateTs)) {
          return baseRequire(candidateTs);
        }
      }
    }
    return baseRequire(specifier);
  };
  mod._compile(transpiled.outputText, fullPath);
  return mod.exports;
}

let powerStatsMod;
let settingsModalMod;

describe('M5 Power UI & Overlay Settings Suite', () => {
  before(() => {
    powerStatsMod = loadTsxModule('src/renderer/components/PowerStatsView.tsx');
    settingsModalMod = loadTsxModule('src/renderer/components/SettingsModal.tsx');
  });

  describe('PowerStatsView pure formatting & chart helpers', () => {
    it('aligns local calendar dates to Monday and includes leap days', () => {
      const feb = powerStatsMod.powerCalendarMonth(2024, 1);
      assert.equal(feb.offset, 3);
      assert.equal(feb.keys.length, 29);
      assert.equal(feb.keys[28], '2024-02-29');
      assert.equal(powerStatsMod.powerCalendarMonth(2024, 0).offset, 0);
      assert.equal(powerStatsMod.powerCalendarMonth(2026, 1).offset, 6);
      assert.equal(powerStatsMod.powerCalendarMonth(2026, 1).keys.length, 28);
    });

    it('builds a per-day period summary with proportional component costs', () => {
      assert.equal(powerStatsMod.formatDayKeyLabel('2026-12-20'), '20/12/2026');
      assert.equal(powerStatsMod.formatDayKeyLabel('invalid'), 'invalid');

      const summary = powerStatsMod.buildDailyPeriodSummary({
        periodKey: '2026-12-20',
        vgaKwh: 1.0,
        cpuKwh: 0.5,
        monitorKwh: 0.5,
        systemBaseKwh: 0.2,
        fanLedKwh: 0.1,
        psuLossKwh: 0.2,
        totalKwh: 2.5,
        totalCostVnd: 7500,
        avgWatts: 125,
        trackedHours: 20,
      }, 3000);

      assert.equal(summary.totalKwh, 2.5);
      assert.equal(summary.totalCostVnd, 7500);
      assert.equal(summary.trackedHours, 20);
      assert.equal(summary.avgWatts, 125);
      assert.ok(Math.abs(summary.vgaCostVnd - 3000) < 1e-9);
      assert.ok(Math.abs(summary.cpuCostVnd - 1500) < 1e-9);
      assert.ok(Math.abs(summary.monitorCostVnd - 1500) < 1e-9);
      assert.ok(Math.abs(summary.systemBaseCostVnd - 600) < 1e-9);
      assert.ok(Math.abs(summary.fanLedCostVnd - 300) < 1e-9);
      assert.ok(Math.abs(summary.psuLossCostVnd - 600) < 1e-9);
      assert.equal(summary.gamingKwh, 0);
      assert.equal(summary.idleKwh, 0);

      const empty = powerStatsMod.buildDailyPeriodSummary(null, 3000);
      assert.equal(empty.totalKwh, 0);
      assert.equal(empty.trackedHours, 0);
    });

    it('formats watts, kWh, VND, and tracked hours cleanly', () => {
      assert.equal(powerStatsMod.formatWatts(0), '0.0 W');
      assert.equal(powerStatsMod.formatWatts(42.34), '42.3 W');
      assert.equal(powerStatsMod.formatWatts(245.7), '246 W');
      assert.equal(powerStatsMod.formatWatts(null), '0.0 W');

      assert.equal(powerStatsMod.formatKwh(1.23456, 3), '1.235 kWh');
      assert.equal(powerStatsMod.formatKwh(undefined, 2), '0.00 kWh');

      assert.match(powerStatsMod.formatVnd(12500.4), /^12[.,]500 đ$/);
      assert.equal(powerStatsMod.formatVnd(-5), '0 đ');

      assert.equal(powerStatsMod.formatTrackedHours(0), '0 phút');
      assert.equal(powerStatsMod.formatTrackedHours(0.5), '30 phút');
      assert.equal(powerStatsMod.formatTrackedHours(2), '2 giờ');
      assert.equal(powerStatsMod.formatTrackedHours(2.25), '2g 15p');
      assert.equal(powerStatsMod.formatSessionDuration(95), '1g 35p');
    });

    it('lists the latest calendar days with their tracked PC hours and keeps gaps visible', () => {
      const today = new Date(2026, 0, 2, 0, 5);
      const series = [
        { periodKey: '2025-12-31', trackedHours: 0 },
        { periodKey: '2025-12-15', trackedHours: 4 },
        { periodKey: '2025-10-05', trackedHours: 7.25 },
        { periodKey: '2026-01-02', trackedHours: 8.5 },
      ];

      const week = powerStatsMod.getDailyPcUsage(series, 7, today);
      assert.equal(week.length, 7);
      assert.deepEqual(week.slice(0, 3), [
        { day: '2026-01-02', hours: 8.5 },
        { day: '2026-01-01', hours: null },
        { day: '2025-12-31', hours: 0 },
      ]);
      assert.equal(week.at(-1).day, '2025-12-27');

      const month = powerStatsMod.getDailyPcUsage(series, 30, today);
      assert.equal(month.length, 30);
      assert.ok(month.some(({ day, hours }) => day === '2025-12-15' && hours === 4));

      const extended = powerStatsMod.getDailyPcUsage(series, 90, today);
      assert.equal(extended.length, 90);
      assert.deepEqual(extended.at(-1), { day: '2025-10-05', hours: 7.25 });

      const summary = powerStatsMod.summarizeDailyRange(
        [
          { periodKey: '2026-01-02', trackedHours: 8.5, totalKwh: 1.0, totalCostVnd: 3000 },
          { periodKey: '2025-12-31', trackedHours: 0, totalKwh: 0, totalCostVnd: 0 },
          { periodKey: '2025-12-15', trackedHours: 4, totalKwh: 0.5, totalCostVnd: 1500 },
          { periodKey: '2025-10-05', trackedHours: 7.25, totalKwh: 0.8, totalCostVnd: 2400 },
        ],
        90,
        today,
      );
      assert.equal(summary.entries.length, 90);
      assert.equal(summary.activeDays, 3);
      assert.ok(Math.abs(summary.totalHours - 19.75) < 1e-9);
      assert.ok(Math.abs(summary.totalKwh - 2.3) < 1e-9);
      assert.equal(summary.totalCostVnd, 6900);
    });

    it('computeComponentBreakdown reconciles percentages cleanly to 100.0% with and without PSU loss', () => {
      const withoutPsu = powerStatsMod.computeComponentBreakdown({
        totalKwh: 3.0,
        totalCostVnd: 9000,
        vgaKwh: 1.5,
        cpuKwh: 1.0,
        monitorKwh: 0.5,
        psuLossKwh: 0,
        vgaCostVnd: 4500,
        cpuCostVnd: 3000,
        monitorCostVnd: 1500,
        psuLossCostVnd: 0,
        avgWatts: 250,
        trackedHours: 12,
        gamingKwh: 2.2,
        idleKwh: 0.8,
      });
      assert.equal(withoutPsu.length, 3);
      const sumWithoutPsu = withoutPsu.reduce((acc, i) => acc + i.percent, 0);
      assert.equal(Math.round(sumWithoutPsu * 10) / 10, 100.0);

      const withPsu = powerStatsMod.computeComponentBreakdown({
        totalKwh: 2.73,
        totalCostVnd: 8190,
        vgaKwh: 1.41,
        cpuKwh: 0.67,
        monitorKwh: 0.35,
        psuLossKwh: 0.3,
        vgaCostVnd: 4230,
        cpuCostVnd: 2010,
        monitorCostVnd: 1050,
        psuLossCostVnd: 900,
        avgWatts: 220,
        trackedHours: 12.4,
        gamingKwh: 2.0,
        idleKwh: 0.73,
      });
      assert.equal(withPsu.length, 4);
      const sumWithPsu = withPsu.reduce((acc, i) => acc + i.percent, 0);
      assert.equal(Math.round(sumWithPsu * 10) / 10, 100.0);

      const zeroSummary = powerStatsMod.computeComponentBreakdown({
        totalKwh: 0,
        totalCostVnd: 0,
        vgaKwh: 0,
        cpuKwh: 0,
        monitorKwh: 0,
        psuLossKwh: 0,
        vgaCostVnd: 0,
        cpuCostVnd: 0,
        monitorCostVnd: 0,
        psuLossCostVnd: 0,
        avgWatts: 0,
        trackedHours: 0,
        gamingKwh: 0,
        idleKwh: 0,
      });
      assert.equal(zeroSummary.every((i) => i.percent === 0), true);
    });

    it('computeChartBars sorts buckets chronologically and computes stacked bar ratios', () => {
      const { maxKwh, bars } = powerStatsMod.computeChartBars(
        [
          {
            periodKey: '2026-12-08',
            vgaKwh: 2.0,
            cpuKwh: 1.0,
            monitorKwh: 0.5,
            psuLossKwh: 0.5,
            totalKwh: 4.0,
            totalCostVnd: 12000,
            avgWatts: 200,
            trackedHours: 20,
          },
          {
            periodKey: '2026-12-07',
            vgaKwh: 1.0,
            cpuKwh: 0.5,
            monitorKwh: 0.5,
            psuLossKwh: 0,
            totalKwh: 2.0,
            totalCostVnd: 6000,
            avgWatts: 150,
            trackedHours: 13.3,
          },
        ],
        'daily',
      );

      assert.equal(maxKwh, 4.0);
      assert.equal(bars.length, 2);
      assert.equal(bars[0].point.periodKey, '2026-12-07');
      assert.equal(bars[0].label, '07/12');
      assert.equal(bars[0].totalHeightPct, 50);
      assert.equal(bars[1].point.periodKey, '2026-12-08');
      assert.equal(bars[1].totalHeightPct, 100);
      assert.equal(bars[1].vgaPct + bars[1].cpuPct + bars[1].monitorPct + bars[1].psuLossPct, 100);
    });

    it('resolves pricing layer badges and sensor source labels', () => {
      assert.equal(powerStatsMod.getPricingLayerMeta('user_override').label, 'Giá tự nhập');
      assert.equal(powerStatsMod.getPricingLayerMeta('server_default').label, 'Giá Server');
      assert.equal(powerStatsMod.getPricingLayerMeta('offline_fallback').label, 'Mặc định Offline');
      assert.equal(powerStatsMod.getPowerSourceLabel('nvml'), 'NVML');
      assert.equal(powerStatsMod.getPowerSourceLabel('estimated'), 'Ước tính TDP/Load');
    });
  });

  describe('SettingsModal Overlay & Power helpers', () => {
    it('covers all 18 granular OverlayMetricsConfig toggles and quick presets', () => {
      const expectedKeys = Object.keys(DEFAULT_OVERLAY_METRICS_CONFIG).sort();
      const uiKeys = settingsModalMod.OVERLAY_METRIC_ITEMS.map((i) => i.key).sort();
      assert.deepEqual(uiKeys, expectedKeys);
      assert.equal(uiKeys.length, 18);

      const allOn = settingsModalMod.applyAllOverlayMetricsPreset();
      assert.equal(Object.values(allOn).every((v) => v === true), true);

      const basic = settingsModalMod.applyBasicOverlayMetricsPreset();
      assert.deepEqual(basic, DEFAULT_OVERLAY_METRICS_CONFIG);
    });

    it('detects hotkey conflicts with screenshotHotkeyVk and key name', () => {
      assert.equal(
        settingsModalMod.hasOverlayScreenshotHotkeyConflict('F9', 0x78, 'F9', 0x78),
        true,
      );
      assert.equal(
        settingsModalMod.hasOverlayScreenshotHotkeyConflict('f9', 0, 'F9', 0x78),
        true,
      );
      assert.equal(
        settingsModalMod.hasOverlayScreenshotHotkeyConflict('F9', 0x78, 'F6', 0x75),
        false,
      );

      const hotkeyKeys = settingsModalMod.OVERLAY_HOTKEY_OPTIONS.map((o) => o.key);
      assert.deepEqual(hotkeyKeys, ['F7', 'F8', 'F9', 'F10', 'F11', 'ScrollLock', 'Pause']);
    });

    it('merges monitor manual overrides and preserves server-synced pricing fields on save', () => {
      const mergedOverrides = settingsModalMod.mergeMonitorOverridesFromProfiles(
        { OLD1234: 30, DELA1B2: 25 },
        [
          { monitorKey: 'DELA1B2', manualWatts: 42 },
          { monitorKey: 'OLD1234', manualWatts: null },
        ],
      );
      assert.deepEqual(mergedOverrides, { DELA1B2: 42 });

      const formPower = {
        ...DEFAULT_POWER_CONFIG,
        psuEfficiencyEnabled: true,
        psuEfficiency: 0.88,
        cpuTdpOverrideWatts: 105,
        monitorOverrides: mergedOverrides,
        pricing: {
          serverRateVndPerKwh: 3000, // stale form value before refreshServerPricing
          serverSourceLabel: 'Old Label',
          serverUpdatedAt: null,
          customRateEnabled: true,
          customRateVndPerKwh: 4000,
        },
      };

      const saved = settingsModalMod.buildPowerConfigForSave(formPower, {
        serverRateVndPerKwh: 3250,
        serverSourceLabel: 'EVN Updated',
        serverUpdatedAt: '2026-12-08T07:00:00Z',
      });

      assert.equal(saved.psuEfficiencyEnabled, true);
      assert.equal(saved.psuEfficiency, 0.88);
      assert.equal(saved.cpuTdpOverrideWatts, 105);
      assert.deepEqual(saved.monitorOverrides, { DELA1B2: 42 });
      assert.equal(saved.pricing.customRateEnabled, true);
      assert.equal(saved.pricing.customRateVndPerKwh, 4000);
      assert.equal(saved.pricing.serverRateVndPerKwh, 3250);
      assert.equal(saved.pricing.serverSourceLabel, 'EVN Updated');
      assert.equal(saved.pricing.serverUpdatedAt, '2026-12-08T07:00:00Z');
    });
  });

  describe('M5 Navigation, Routing & UI Integration Structure', () => {
    it('wires PowerStatsView tab in Navbar.tsx and lazy route in App.tsx', () => {
      const navbarSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/Navbar.tsx'), 'utf8');
      const appSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/App.tsx'), 'utf8');
      const settingsSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/SettingsModal.tsx'), 'utf8');

      assert.ok(navbarSrc.includes("'power'"));
      assert.ok(navbarSrc.includes('onOpenPower'));
      assert.ok(navbarSrc.includes('Điện năng'));

      assert.ok(appSrc.includes('PowerStatsView'));
      assert.ok(appSrc.includes("view === 'power'"));
      assert.ok(appSrc.includes("setSettingsInitialTab('overlay')"));

      assert.ok(settingsSrc.includes("id: 'overlay'"));
      assert.ok(settingsSrc.includes('onOverlayConfigChanged'));
      assert.ok(settingsSrc.includes('setMonitorManualWatts'));
      assert.ok(settingsSrc.includes('refreshServerPricing'));
      assert.ok(settingsSrc.includes('Borderless Windowed'));
      assert.ok(settingsSrc.includes('LED'));
      assert.ok(settingsSrc.includes('80 Plus Silver'));
      assert.ok(settingsSrc.includes('PSU_EFFICIENCY_PRESETS'));
      assert.ok(settingsSrc.includes('fanLedEnabled'));
      assert.ok(settingsSrc.includes('fanLedWattsOverride'));
      assert.ok(settingsSrc.includes('deviceFormFactor'));
      assert.ok(settingsSrc.includes('hasDiscreteFans'));

      const powerStatsSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/PowerStatsView.tsx'), 'utf8');
      assert.ok(powerStatsSrc.includes('fanLedPct'));
      assert.ok(powerStatsSrc.includes('LED quạt tản'));
      assert.ok(powerStatsSrc.includes('POWER_CHART_COLORS.fanLed'));
      assert.ok(powerStatsSrc.includes('deviceFormFactor'));
      assert.ok(powerStatsSrc.includes('hasDiscreteFans'));
    });

    it('preserves fanLedEnabled and fanLedWattsOverride in buildPowerConfigForSave', () => {
      const saved = settingsModalMod.buildPowerConfigForSave(
        {
          ...DEFAULT_POWER_CONFIG,
          fanLedEnabled: true,
          fanLedWattsOverride: 7.5,
        },
        {
          serverRateVndPerKwh: 3250,
          serverSourceLabel: 'EVN',
          serverUpdatedAt: '2026-12-09T00:00:00Z',
        },
      );
      assert.equal(saved.fanLedEnabled, true);
      assert.equal(saved.fanLedWattsOverride, 7.5);
      assert.equal(saved.psuEfficiencyEnabled, true);
      assert.equal(saved.psuEfficiency, 0.88);
    });

    it('keeps Band 3/Band 4 hover containers gap-safe and locks Game/Session Inspector heights against layout jitter', () => {
      const powerStatsSrc = fs.readFileSync(
        path.join(projectRoot, 'src/renderer/components/PowerStatsView.tsx'),
        'utf8',
      );

      // Band 3/4 hover clearing must happen on the parent list/bar container, never per-row/per-bar
      assert.equal((powerStatsSrc.match(/onMouseLeave=\{\(\) => setHoveredGameId\(null\)\}/g) || []).length, 1);
      assert.equal((powerStatsSrc.match(/onMouseLeave=\{\(\) => setHoveredSessionId\(null\)\}/g) || []).length, 1);
      assert.equal((powerStatsSrc.match(/onMouseLeave=\{\(\) => setHoveredBarKey\(null\)\}/g) || []).length, 1);

      assert.equal(powerStatsSrc.includes('onBlur={() => setHoveredGameId(null)}'), false);
      assert.equal(powerStatsSrc.includes('onBlur={() => setHoveredSessionId(null)}'), false);
      assert.equal(powerStatsSrc.includes('onBlur={() => setHoveredBarKey(null)}'), false);

      assert.ok(
        powerStatsSrc.includes('if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {\r\n                      setHoveredGameId(null);') ||
        powerStatsSrc.includes('if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {\n                      setHoveredGameId(null);'),
      );
      assert.ok(
        powerStatsSrc.includes('if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {\r\n                    setHoveredSessionId(null);') ||
        powerStatsSrc.includes('if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {\n                    setHoveredSessionId(null);'),
      );
      assert.ok(
        powerStatsSrc.includes('if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {\r\n                        setHoveredBarKey(null);') ||
        powerStatsSrc.includes('if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {\n                        setHoveredBarKey(null);'),
      );

      // Both Right Detail Inspectors must lock height to prevent scrollHeight oscillation on hover
      assert.equal(
        (powerStatsSrc.match(/flex h-\[528px\] flex-col overflow-hidden p-4 lg:col-span-5 lg:sticky lg:top-20 self-start/g) || []).length,
        2,
      );
      assert.equal(
        (powerStatsSrc.match(/flex h-7 shrink-0 items-center justify-between gap-2/g) || []).length,
        2,
      );
      assert.equal(
        (powerStatsSrc.match(/min-h-0 flex-1 space-y-2 overflow-y-auto pr-1/g) || []).length,
        2,
      );
    });
  });

  describe('M3 Power Chart Utils (power-chart-utils.ts) & Contracts', () => {
    it('exports all backwards-compatible PowerStatsView.tsx symbols', () => {
      const requiredFns = [
        'formatWatts',
        'formatKwh',
        'formatVnd',
        'formatTrackedHours',
        'formatSessionDuration',
        'getPricingLayerMeta',
        'getPowerSourceLabel',
        'computeComponentBreakdown',
        'formatChartPeriodLabel',
        'computeChartBars',
        'PowerStatsView',
      ];
      for (const name of requiredFns) {
        assert.equal(typeof powerStatsMod[name], 'function', `Expected ${name} export on PowerStatsView`);
      }
      assert.equal(powerStatsMod.formatChartPeriodLabel('2026-12-08', 'daily'), '08/12');
      assert.equal(powerStatsMod.formatChartPeriodLabel('2026-12', 'monthly'), 'T12/26');
    });

    describe('computeDonutSegments', () => {
      it('returns [] for empty input or all-zero slices', () => {
        assert.deepEqual(computeDonutSegments([]), []);
        assert.deepEqual(
          computeDonutSegments([
            { id: 'vga', label: 'VGA', kwh: 0, costVnd: 0, percent: 0 },
            { id: 'cpu', label: 'CPU', kwh: -1, costVnd: 0, percent: Number.NaN },
          ]),
          [],
        );
      });

      it('emits a single full-circle segment with no zero-gap seam when only one component is active', () => {
        const segs = computeDonutSegments([
          { id: 'vga', label: 'VGA', kwh: 1.25, costVnd: 3750, percent: 100 },
          { id: 'cpu', label: 'CPU', kwh: 0, costVnd: 0, percent: 0 },
          { id: 'monitor', label: 'Màn hình', kwh: Number.NaN, costVnd: 0, percent: 0 },
        ]);

        assert.equal(segs.length, 1);
        assert.equal(segs[0].id, 'vga');
        assert.equal(segs[0].percent, 100);
        assert.equal(segs[0].isFullCircle, true);
        assert.equal(segs[0].startPct, 0);
        assert.equal(segs[0].endPct, 100);
        assert.equal(segs[0].strokeDashoffset, 0);
        assert.ok(segs[0].strokeDasharray.endsWith(' 0'));
        assert.equal(segs[0].color, POWER_CHART_COLORS.vga);
        assert.equal(Number.isFinite(segs[0].arcLength), true);
      });

      it('reconciles multi-component percentages cleanly to 100.0% with expected colors', () => {
        const segs = computeDonutSegments([
          { id: 'vga', label: 'VGA', kwh: 1, costVnd: 3000, percent: 33.3 },
          { id: 'cpu', label: 'CPU', kwh: 1, costVnd: 3000, percent: 33.3 },
          { id: 'monitor', label: 'Màn hình', kwh: 1, costVnd: 3000, percent: 33.3 },
        ]);

        assert.equal(segs.length, 3);
        const totalPct = Math.round(segs.reduce((acc, s) => acc + s.percent, 0) * 10) / 10;
        assert.equal(totalPct, 100.0);
        assert.equal(segs[0].startPct, 0);
        assert.equal(segs[segs.length - 1].endPct, 100);
        for (let i = 1; i < segs.length; i += 1) {
          assert.equal(segs[i].startPct, segs[i - 1].endPct);
        }
        assert.equal(segs.every((s) => s.isFullCircle === false), true);
        assert.deepEqual(
          segs.map((s) => s.color),
          [POWER_CHART_COLORS.vga, POWER_CHART_COLORS.cpu, POWER_CHART_COLORS.monitor],
        );

        const withPsu = computeDonutSegments([
          { id: 'vga', label: 'VGA', kwh: 2.0, costVnd: 6000, percent: 50 },
          { id: 'cpu', label: 'CPU', kwh: 1.0, costVnd: 3000, percent: 25 },
          { id: 'monitor', label: 'Màn hình', kwh: 0.6, costVnd: 1800, percent: 15 },
          { id: 'psuLoss', label: 'Hao hụt PSU', kwh: 0.4, costVnd: 1200, percent: 10 },
        ]);
        assert.equal(withPsu.length, 4);
        assert.equal(withPsu[3].color, POWER_CHART_COLORS.psuLoss);
        assert.equal(Math.round(withPsu.reduce((acc, s) => acc + s.percent, 0) * 10) / 10, 100.0);
      });

      it('falls back to percent weights when kwh are 0 but percent > 0', () => {
        const segs = computeDonutSegments([
          { id: 'cpu', label: 'CPU', kwh: 0, costVnd: 0, percent: 60 },
          { id: 'monitor', label: 'Màn hình', kwh: 0, costVnd: 0, percent: 40 },
        ]);
        assert.equal(segs.length, 2);
        assert.equal(segs[0].percent, 60);
        assert.equal(segs[1].percent, 40);
      });
    });

    describe('computeNiceYAxisTicks', () => {
      it('returns deterministic non-zero fallback for 0, negative, NaN, and Infinity', () => {
        const expected = { niceMax: 0.004, ticks: [0, 0.001, 0.002, 0.003, 0.004] };
        assert.deepEqual(computeNiceYAxisTicks(0), expected);
        assert.deepEqual(computeNiceYAxisTicks(-3.5), expected);
        assert.deepEqual(computeNiceYAxisTicks(Number.NaN), expected);
        assert.deepEqual(computeNiceYAxisTicks(Number.POSITIVE_INFINITY), expected);
        assert.deepEqual(computeNiceYAxisTicks(Number.NEGATIVE_INFINITY), expected);
      });

      it('computes clean non-duplicate ticks for sparse 0.002 kWh and large 6.5 kWh series', () => {
        const sparse = computeNiceYAxisTicks(0.002);
        assert.equal(sparse.ticks.length, 5);
        assert.equal(sparse.ticks[0], 0);
        assert.ok(sparse.niceMax >= 0.002);
        assert.deepEqual(sparse.ticks, [0, 0.001, 0.002, 0.003, 0.004]);
        assert.equal(new Set(sparse.ticks).size, sparse.ticks.length);

        const large = computeNiceYAxisTicks(6.5);
        assert.deepEqual(large, { niceMax: 8, ticks: [0, 2, 4, 6, 8] });

        const customTicks = computeNiceYAxisTicks(3.0, 4);
        assert.equal(customTicks.ticks.length, 4);
        assert.deepEqual(customTicks, { niceMax: 3, ticks: [0, 1, 2, 3] });
      });
    });

    describe('pickXAxisLabelIndices', () => {
      it('handles 0, 1, <= maxLabels, and 30-day series without duplicates or out-of-bounds', () => {
        assert.deepEqual(pickXAxisLabelIndices(0, 6), []);
        assert.deepEqual(pickXAxisLabelIndices(-5, 6), []);
        assert.deepEqual(pickXAxisLabelIndices(Number.NaN, 6), []);
        assert.deepEqual(pickXAxisLabelIndices(1, 6), [0]);
        assert.deepEqual(pickXAxisLabelIndices(5, 6), [0, 1, 2, 3, 4]);
        assert.deepEqual(pickXAxisLabelIndices(6, 6), [0, 1, 2, 3, 4, 5]);
        assert.deepEqual(pickXAxisLabelIndices(30, 1), [0]);
        assert.deepEqual(pickXAxisLabelIndices(30, 0), []);

        const thirty = pickXAxisLabelIndices(30, 6);
        assert.equal(thirty.length <= 6, true);
        assert.equal(thirty[0], 0);
        assert.equal(thirty[thirty.length - 1], 29);
        assert.equal(new Set(thirty).size, thirty.length);
        for (let i = 1; i < thirty.length; i += 1) {
          assert.ok(thirty[i] > thirty[i - 1], 'indices must be strictly increasing');
        }
      });
    });

    describe('computeGameChartItems & computeSessionChartItems', () => {
      const sampleGames = [
        {
          gameId: 10,
          title: 'Cyberpunk 2077',
          coverUrl: null,
          sessionCount: 4,
          trackedHours: 8,
          avgWatts: 340,
          vgaKwh: 1.6,
          cpuKwh: 0.6,
          monitorKwh: 0.3,
          psuLossKwh: 0.22,
          totalKwh: 2.72,
          totalCostVnd: 8160,
          lastPlayedAt: '2026-12-08T09:00:00Z',
        },
        {
          gameId: 20,
          title: 'Hollow Knight',
          coverUrl: null,
          sessionCount: 20,
          trackedHours: 30,
          avgWatts: 110,
          vgaKwh: 1.5,
          cpuKwh: 1.0,
          monitorKwh: 0.8,
          psuLossKwh: 0,
          totalKwh: 3.3,
          totalCostVnd: 9900,
          lastPlayedAt: '2026-12-07T18:00:00Z',
        },
        {
          gameId: 30,
          title: 'Zero Data Game',
          coverUrl: null,
          sessionCount: 1,
          trackedHours: 0,
          avgWatts: Number.NaN,
          vgaKwh: 0,
          cpuKwh: 0,
          monitorKwh: 0,
          psuLossKwh: 0,
          totalKwh: 0,
          totalCostVnd: 0,
          lastPlayedAt: null,
        },
      ];

      it('sorts games by kwh vs watts and normalizes bar widths and stacked percents', () => {
        assert.deepEqual(computeGameChartItems([]), []);

        const byKwh = computeGameChartItems(sampleGames, 'kwh');
        assert.equal(byKwh.length, 3);
        assert.deepEqual(
          byKwh.map((i) => i.entry.gameId),
          [20, 10, 30],
        );
        assert.deepEqual(
          byKwh.map((i) => i.rank),
          [1, 2, 3],
        );
        assert.equal(byKwh[0].barWidthPct, 100);
        assert.ok(byKwh[1].barWidthPct > 80 && byKwh[1].barWidthPct < 85);
        assert.equal(byKwh[2].barWidthPct, 0);

        const sum0 = byKwh[0].vgaPct + byKwh[0].cpuPct + byKwh[0].monitorPct + byKwh[0].psuLossPct;
        assert.ok(Math.abs(sum0 - 100) < 1e-6);
        assert.equal(byKwh[2].vgaPct + byKwh[2].cpuPct + byKwh[2].monitorPct + byKwh[2].psuLossPct, 0);

        const byWatts = computeGameChartItems(sampleGames, 'watts');
        assert.deepEqual(
          byWatts.map((i) => i.entry.gameId),
          [10, 20, 30],
        );
        assert.equal(byWatts[0].barWidthPct, 100);
        assert.ok(Math.abs(byWatts[1].barWidthPct - (110 / 340) * 100) < 1e-6);
      });

      const sampleSessions = [
        {
          sessionId: 101,
          gameId: 1,
          gameTitle: 'Elden Ring',
          coverUrl: null,
          startTime: '2026-12-07T10:00:00Z',
          endTime: '2026-12-07T13:00:00Z',
          durationMinutes: 180,
          avgWatts: 300,
          vgaKwh: 0.6,
          cpuKwh: 0.2,
          monitorKwh: 0.1,
          psuLossKwh: 0.1,
          totalKwh: 1.0,
          totalCostVnd: 3000,
        },
        {
          sessionId: 102,
          gameId: 2,
          gameTitle: 'Balatro',
          coverUrl: null,
          startTime: '2026-12-08T09:30:00Z',
          endTime: null,
          durationMinutes: 30,
          avgWatts: 100,
          vgaKwh: 0.02,
          cpuKwh: 0.02,
          monitorKwh: 0.01,
          psuLossKwh: 0,
          totalKwh: 0.05,
          totalCostVnd: 150,
        },
      ];

      it('sorts sessions by recent vs energy, flags active sessions, and handles empty input', () => {
        assert.deepEqual(computeSessionChartItems([], 'recent'), []);

        const byRecent = computeSessionChartItems(sampleSessions, 'recent');
        assert.deepEqual(
          byRecent.map((s) => s.session.sessionId),
          [102, 101],
        );
        assert.equal(byRecent[0].isActive, true);
        assert.equal(byRecent[1].isActive, false);
        assert.equal(byRecent[0].barWidthPct, 5);
        assert.equal(byRecent[1].barWidthPct, 100);

        const byEnergy = computeSessionChartItems(sampleSessions, 'energy');
        assert.deepEqual(
          byEnergy.map((s) => s.session.sessionId),
          [101, 102],
        );
        assert.equal(byEnergy[0].rank, 1);
        assert.equal(byEnergy[0].barWidthPct, 100);
        const pctSum = byEnergy[0].vgaPct + byEnergy[0].cpuPct + byEnergy[0].monitorPct + byEnergy[0].psuLossPct;
        assert.ok(Math.abs(pctSum - 100) < 1e-6);
      });
    });

    describe('appendLiveWattsSample & computeSparklineGeometry', () => {
      const makeSnap = (timestamp, totalWatts, extra = {}) => ({
        timestamp,
        fpsCurrent: 60,
        fps1PctLow: 55,
        frametimeMs: 16.6,
        gpuWatts: totalWatts * 0.6,
        gpuSource: 'nvml',
        gpuLoadPct: 75,
        gpuTempC: 65,
        gpuName: 'RTX 4070',
        cpuWatts: totalWatts * 0.25,
        cpuSource: 'lhm_wmi',
        cpuLoadPct: 40,
        cpuName: 'Ryzen 7',
        monitorWatts: totalWatts * 0.15,
        monitorSource: 'preset',
        monitorBrightnessPct: 80,
        monitorDisplayState: 'on',
        monitors: [],
        rawComponentWatts: totalWatts,
        psuEfficiencyApplied: 1,
        psuLossWatts: 0,
        totalWatts,
        rateVndPerKwh: 3000,
        pricingLayer: 'server_default',
        hourlyCostVnd: 500,
        activeGameId: null,
        activeGameTitle: null,
        activeSessionId: null,
        sessionKwh: 0,
        sessionCostVnd: 0,
        todayKwh: 0.1,
        todayCostVnd: 300,
        ...extra,
      });

      it('maintains bounded rolling buffer without mutating input, deduplicates timestamps, and sanitizes non-finite values', () => {
        const initial = [];
        let buf = initial;
        for (let i = 0; i < 65; i += 1) {
          buf = appendLiveWattsSample(buf, makeSnap(`2026-12-08T10:00:${String(i).padStart(2, '0')}Z`, 100 + i));
        }
        assert.equal(initial.length, 0);
        assert.equal(buf.length, 60);
        assert.equal(buf[0].totalWatts, 105);
        assert.equal(buf[buf.length - 1].totalWatts, 164);

        const beforeDedup = [...buf];
        const deduped = appendLiveWattsSample(
          buf,
          makeSnap('2026-12-08T10:00:64Z', Number.NaN, {
            gpuWatts: Number.POSITIVE_INFINITY,
            cpuWatts: -20,
            sessionKwh: Number.NaN,
          }),
        );
        assert.equal(buf.length, beforeDedup.length);
        assert.equal(buf[buf.length - 1].totalWatts, 164);
        assert.equal(deduped.length, 60);
        assert.equal(deduped[deduped.length - 1].totalWatts, 0);
        assert.equal(deduped[deduped.length - 1].gpuWatts, 0);
        assert.equal(deduped[deduped.length - 1].cpuWatts, 0);
        assert.equal(deduped[deduped.length - 1].sessionKwh, 0);

        assert.deepEqual(appendLiveWattsSample(buf, makeSnap('2026-12-08T10:01:00Z', 120), 0), []);
      });

      it('computes finite sparkline geometry for 0, 1, constant, and N points', () => {
        const empty = computeSparklineGeometry([], 360, 64);
        assert.deepEqual(empty.points, []);
        assert.equal(empty.linePath, '');
        assert.equal(empty.areaPath, '');
        assert.equal(Number.isFinite(empty.baselineY), true);

        const oneSample = appendLiveWattsSample([], makeSnap('2026-12-08T10:00:00Z', 180));
        const oneGeom = computeSparklineGeometry(oneSample, 360, 64);
        assert.equal(oneGeom.points.length, 1);
        assert.equal(Number.isFinite(oneGeom.points[0].x), true);
        assert.equal(Number.isFinite(oneGeom.points[0].y), true);
        assert.equal(oneGeom.linePath.includes('NaN'), false);
        assert.equal(oneGeom.linePath.includes('Infinity'), false);
        assert.ok(oneGeom.linePath.startsWith('M '));
        assert.ok(oneGeom.areaPath.endsWith(' Z'));

        const oneZero = appendLiveWattsSample([], makeSnap('2026-12-08T10:00:00Z', 0));
        const oneZeroGeom = computeSparklineGeometry(oneZero, 360, 64);
        assert.equal(oneZeroGeom.points[0].y, oneZeroGeom.baselineY);

        let series = [];
        series = appendLiveWattsSample(series, makeSnap('2026-12-08T10:00:01Z', 90));
        series = appendLiveWattsSample(series, makeSnap('2026-12-08T10:00:02Z', 240));
        series = appendLiveWattsSample(series, makeSnap('2026-12-08T10:00:03Z', 150));
        const multiGeom = computeSparklineGeometry(series, 400, 80);
        assert.equal(multiGeom.points.length, 3);
        assert.equal(multiGeom.minWatts, 90);
        assert.equal(multiGeom.maxWatts, 240);
        assert.equal(multiGeom.avgWatts, 160);
        assert.equal(multiGeom.linePath.includes('NaN'), false);
        assert.equal(multiGeom.areaPath.includes('NaN'), false);
        for (const pt of multiGeom.points) {
          assert.equal(Number.isFinite(pt.x), true);
          assert.equal(Number.isFinite(pt.y), true);
          assert.ok(pt.y >= multiGeom.padding && pt.y <= multiGeom.baselineY);
        }

        let flatSeries = [];
        flatSeries = appendLiveWattsSample(flatSeries, makeSnap('2026-12-08T10:00:01Z', 100));
        flatSeries = appendLiveWattsSample(flatSeries, makeSnap('2026-12-08T10:00:02Z', 100));
        const flatGeom = computeSparklineGeometry(flatSeries, 360, 64);
        assert.equal(flatGeom.points.length, 2);
        assert.equal(flatGeom.points[0].y, flatGeom.points[1].y);
        assert.equal(flatGeom.linePath.includes('NaN'), false);
      });
    });

    describe('PowerStatsView regression guards', () => {
      it('returns original periodKey for invalid or out-of-range monthly keys without producing TNaN', () => {
        assert.equal(powerStatsMod.formatChartPeriodLabel('bad-key', 'monthly'), 'bad-key');
        assert.equal(powerStatsMod.formatChartPeriodLabel('2026-00', 'monthly'), '2026-00');
        assert.equal(powerStatsMod.formatChartPeriodLabel('2026-13', 'monthly'), '2026-13');
        assert.equal(powerStatsMod.formatChartPeriodLabel('2026-1.5', 'monthly'), '2026-1.5');
        assert.equal(powerStatsMod.formatChartPeriodLabel('2026-abc', 'monthly'), '2026-abc');
        assert.equal(powerStatsMod.formatChartPeriodLabel('', 'monthly'), '');
        assert.equal(powerStatsMod.formatChartPeriodLabel('2026-01', 'monthly'), 'T1/26');
        assert.equal(powerStatsMod.formatChartPeriodLabel('2026-12', 'monthly'), 'T12/26');
      });

      it('sanitizes Infinity, -Infinity, and NaN in computeComponentBreakdown and computeChartBars', () => {
        const breakdown = powerStatsMod.computeComponentBreakdown({
          totalKwh: Number.POSITIVE_INFINITY,
          totalCostVnd: Number.POSITIVE_INFINITY,
          vgaKwh: Number.POSITIVE_INFINITY,
          cpuKwh: Number.NEGATIVE_INFINITY,
          monitorKwh: Number.NaN,
          psuLossKwh: Number.POSITIVE_INFINITY,
          vgaCostVnd: Number.NaN,
          cpuCostVnd: -50,
          monitorCostVnd: Number.POSITIVE_INFINITY,
          psuLossCostVnd: 0,
          avgWatts: Number.NaN,
          trackedHours: 0,
          gamingKwh: 0,
          idleKwh: 0,
        });
        assert.equal(breakdown.length, 3);
        for (const item of breakdown) {
          assert.equal(Number.isFinite(item.kwh), true);
          assert.equal(Number.isFinite(item.costVnd), true);
          assert.equal(Number.isFinite(item.percent), true);
          assert.equal(item.kwh, 0);
          assert.equal(item.percent, 0);
        }

        const chart = powerStatsMod.computeChartBars(
          [
            {
              periodKey: '2026-12-08',
              vgaKwh: Number.POSITIVE_INFINITY,
              cpuKwh: Number.NEGATIVE_INFINITY,
              monitorKwh: Number.NaN,
              psuLossKwh: 0.5,
              totalKwh: Number.POSITIVE_INFINITY,
              totalCostVnd: 0,
              avgWatts: 0,
              trackedHours: 0,
            },
            {
              periodKey: '2026-12-07',
              vgaKwh: 1.5,
              cpuKwh: 0.5,
              monitorKwh: 0.5,
              psuLossKwh: 0,
              totalKwh: 2.5,
              totalCostVnd: 7500,
              avgWatts: 120,
              trackedHours: 10,
            },
          ],
          'daily',
        );
        assert.equal(Number.isFinite(chart.maxKwh), true);
        assert.equal(chart.maxKwh, 2.5);
        for (const bar of chart.bars) {
          assert.equal(Number.isFinite(bar.vgaPct), true);
          assert.equal(Number.isFinite(bar.cpuPct), true);
          assert.equal(Number.isFinite(bar.monitorPct), true);
          assert.equal(Number.isFinite(bar.fanLedPct), true);
          assert.equal(Number.isFinite(bar.psuLossPct), true);
          assert.equal(Number.isFinite(bar.totalHeightPct), true);
        }
      });

      it('includes fanLedKwh and fanLedWatts across breakdown, charts, donut, games, sessions, and sparkline samples', () => {
        assert.equal(POWER_CHART_COLORS.fanLed, '#a855f7');

        const withFanLed = powerStatsMod.computeComponentBreakdown({
          totalKwh: 2.0,
          totalCostVnd: 6000,
          vgaKwh: 1.0,
          cpuKwh: 0.5,
          monitorKwh: 0.2,
          fanLedKwh: 0.1,
          psuLossKwh: 0.2,
          vgaCostVnd: 3000,
          cpuCostVnd: 1500,
          monitorCostVnd: 600,
          fanLedCostVnd: 300,
          psuLossCostVnd: 600,
          avgWatts: 200,
          trackedHours: 10,
          gamingKwh: 1.6,
          idleKwh: 0.4,
        });
        assert.equal(withFanLed.length, 5);
        const fanItem = withFanLed.find((i) => i.id === 'fanLed');
        assert.ok(fanItem);
        assert.equal(fanItem.label, 'LED quạt tản');
        assert.equal(fanItem.percent, 5.0);
        assert.equal(Math.round(withFanLed.reduce((acc, i) => acc + i.percent, 0) * 10) / 10, 100.0);

        const donut = computeDonutSegments(withFanLed);
        const fanSeg = donut.find((s) => s.id === 'fanLed');
        assert.ok(fanSeg);
        assert.equal(fanSeg.color, POWER_CHART_COLORS.fanLed);
        assert.equal(Math.round(donut.reduce((acc, s) => acc + s.percent, 0) * 10) / 10, 100.0);

        const bars = powerStatsMod.computeChartBars(
          [
            {
              periodKey: '2026-12-09',
              vgaKwh: 1.0,
              cpuKwh: 0.5,
              monitorKwh: 0.2,
              fanLedKwh: 0.1,
              psuLossKwh: 0.2,
              totalKwh: 2.0,
              totalCostVnd: 6000,
              avgWatts: 200,
              trackedHours: 10,
            },
          ],
          'daily',
        );
        assert.ok(Math.abs(bars.bars[0].fanLedPct - 5) < 1e-6);
        const barPctSum =
          bars.bars[0].vgaPct +
          bars.bars[0].cpuPct +
          bars.bars[0].monitorPct +
          bars.bars[0].fanLedPct +
          bars.bars[0].psuLossPct;
        assert.ok(Math.abs(barPctSum - 100) < 1e-6);

        const gameItems = computeGameChartItems([
          {
            gameId: 1,
            title: 'Fan LED Game',
            coverUrl: null,
            sessionCount: 1,
            trackedHours: 2,
            avgWatts: 200,
            vgaKwh: 0.5,
            cpuKwh: 0.2,
            monitorKwh: 0.1,
            fanLedKwh: 0.1,
            psuLossKwh: 0.1,
            totalKwh: 1.0,
            totalCostVnd: 3000,
            lastPlayedAt: '2026-12-09T10:00:00Z',
          },
          {
            gameId: 2,
            title: 'Legacy No Fan LED Field',
            coverUrl: null,
            sessionCount: 1,
            trackedHours: 1,
            avgWatts: 100,
            vgaKwh: 0.3,
            cpuKwh: 0.1,
            monitorKwh: 0.1,
            psuLossKwh: 0,
            totalKwh: 0.5,
            totalCostVnd: 1500,
            lastPlayedAt: '2026-12-09T08:00:00Z',
          },
        ]);
        assert.ok(Math.abs(gameItems[0].fanLedPct - 10) < 1e-6);
        assert.equal(gameItems[1].fanLedPct, 0);

        const sessionItems = computeSessionChartItems(
          [
            {
              sessionId: 501,
              gameId: 1,
              gameTitle: 'Fan LED Session',
              coverUrl: null,
              startTime: '2026-12-09T10:00:00Z',
              endTime: null,
              durationMinutes: 60,
              avgWatts: 200,
              vgaKwh: 0.5,
              cpuKwh: 0.2,
              monitorKwh: 0.1,
              fanLedKwh: 0.1,
              psuLossKwh: 0.1,
              totalKwh: 1.0,
              totalCostVnd: 3000,
            },
          ],
          'recent',
        );
        assert.ok(Math.abs(sessionItems[0].fanLedPct - 10) < 1e-6);

        const sparkSamples = appendLiveWattsSample([], {
          timestamp: '2026-12-09T10:00:00Z',
          fpsCurrent: 60,
          fps1PctLow: 55,
          frametimeMs: 16.6,
          gpuWatts: 176,
          gpuSource: 'nvml',
          gpuLoadPct: 90,
          gpuTempC: 68,
          gpuName: 'RTX 4070',
          cpuWatts: 83,
          cpuSource: 'estimated',
          cpuLoadPct: 50,
          cpuName: 'i5-14400',
          fanLedWatts: 5,
          fanLedSource: 'estimated',
          monitorWatts: 30,
          monitorSource: 'heuristic',
          monitorBrightnessPct: 100,
          monitorDisplayState: 'on',
          monitors: [],
          rawComponentWatts: 294,
          psuEfficiencyApplied: 0.88,
          psuLossWatts: 36,
          totalWatts: 330,
          rateVndPerKwh: 3000,
          pricingLayer: 'server_default',
          hourlyCostVnd: 990,
          activeGameId: null,
          activeGameTitle: null,
          activeSessionId: null,
          sessionKwh: 0,
          sessionCostVnd: 0,
          todayKwh: 0,
          todayCostVnd: 0,
        });
        assert.equal(sparkSamples[0].fanLedWatts, 5);

        const invalidSpark = appendLiveWattsSample([], {
          ...sparkSamples[0],
          timestamp: '2026-12-09T10:00:01Z',
          fanLedWatts: Number.NaN,
        });
        assert.equal(invalidSpark[0].fanLedWatts, 0);
      });

      it('includes systemBaseKwh and systemBaseWatts across breakdown, donut, charts, games, sessions, sparkline, and SettingsModal', () => {
        assert.equal(POWER_CHART_COLORS.systemBase, '#14b8a6');

        const withSysBase = powerStatsMod.computeComponentBreakdown({
          totalKwh: 2.0,
          totalCostVnd: 6000,
          vgaKwh: 0.8,
          cpuKwh: 0.4,
          monitorKwh: 0.2,
          systemBaseKwh: 0.3,
          fanLedKwh: 0.1,
          psuLossKwh: 0.2,
          vgaCostVnd: 2400,
          cpuCostVnd: 1200,
          monitorCostVnd: 600,
          systemBaseCostVnd: 900,
          fanLedCostVnd: 300,
          psuLossCostVnd: 600,
          avgWatts: 200,
          trackedHours: 10,
          gamingKwh: 1.5,
          idleKwh: 0.5,
        });
        assert.equal(withSysBase.length, 6);
        const sysItem = withSysBase.find((i) => i.id === 'systemBase');
        assert.ok(sysItem);
        assert.equal(sysItem.percent, 15.0);
        assert.equal(Math.round(withSysBase.reduce((acc, i) => acc + i.percent, 0) * 10) / 10, 100.0);

        const donut = computeDonutSegments(withSysBase);
        const sysSeg = donut.find((s) => s.id === 'systemBase');
        assert.ok(sysSeg);
        assert.equal(sysSeg.color, POWER_CHART_COLORS.systemBase);

        const bars = powerStatsMod.computeChartBars(
          [
            {
              periodKey: '2026-12-09',
              vgaKwh: 0.8,
              cpuKwh: 0.4,
              monitorKwh: 0.2,
              systemBaseKwh: 0.3,
              fanLedKwh: 0.1,
              psuLossKwh: 0.2,
              totalKwh: 2.0,
              totalCostVnd: 6000,
              avgWatts: 200,
              trackedHours: 10,
            },
          ],
          'daily',
        );
        assert.ok(Math.abs(bars.bars[0].systemBasePct - 15) < 1e-6);

        const sparkSamples = appendLiveWattsSample([], {
          timestamp: '2026-12-09T10:00:00Z',
          fpsCurrent: 60,
          fps1PctLow: 55,
          frametimeMs: 16.6,
          gpuWatts: 100,
          gpuSource: 'nvml',
          gpuLoadPct: 50,
          gpuTempC: 60,
          gpuName: 'RTX 4070',
          cpuWatts: 40,
          cpuSource: 'estimated',
          cpuLoadPct: 30,
          cpuName: 'i5-14400',
          systemBaseWatts: 25,
          systemBaseSource: 'estimated',
          fanLedWatts: 5,
          fanLedSource: 'estimated',
          monitorWatts: 30,
          monitorSource: 'preset',
          monitorBrightnessPct: 100,
          monitorDisplayState: 'on',
          monitors: [],
          rawComponentWatts: 200,
          psuEfficiencyApplied: 0.88,
          psuLossWatts: 23.2,
          totalWatts: 223.2,
          rateVndPerKwh: 3000,
          pricingLayer: 'server_default',
          hourlyCostVnd: 670,
          activeGameId: null,
          activeGameTitle: null,
          activeSessionId: null,
          sessionKwh: 0,
          sessionCostVnd: 0,
          todayKwh: 0,
          todayCostVnd: 0,
        });
        assert.equal(sparkSamples[0].systemBaseWatts, 25);

        const savedPower = settingsModalMod.buildPowerConfigForSave({
          ...DEFAULT_POWER_CONFIG,
          systemBaseEnabled: false,
          systemBaseWattsOverride: 28.5,
        });
        assert.equal(savedPower.systemBaseEnabled, false);
        assert.equal(savedPower.systemBaseWattsOverride, 28.5);
      });

      it('selectGameRankingsForPeriod selects today, thisMonth, or allTime without falling back when todayGames is empty', () => {
        const makeGame = (gameId, title) => ({
          gameId,
          title,
          coverUrl: null,
          sessionCount: 1,
          trackedHours: 1,
          avgWatts: 200,
          vgaKwh: 0.1,
          cpuKwh: 0.05,
          monitorKwh: 0.03,
          psuLossKwh: 0.02,
          totalKwh: 0.2,
          totalCostVnd: 600,
          lastPlayedAt: null,
        });
        const allTimeGame = makeGame(1, 'All Time');
        const monthGame = makeGame(2, 'This Month');

        const emptyTodayDash = {
          topGames: [allTimeGame],
          todayGames: [],
          thisMonthGames: [monthGame],
        };
        assert.deepEqual(powerStatsMod.selectGameRankingsForPeriod(emptyTodayDash, 'today'), []);
        assert.deepEqual(powerStatsMod.selectGameRankingsForPeriod(emptyTodayDash, 'thisMonth'), [monthGame]);
        assert.deepEqual(powerStatsMod.selectGameRankingsForPeriod(emptyTodayDash, 'allTime'), [allTimeGame]);

        const legacyDash = { topGames: [allTimeGame] };
        assert.deepEqual(powerStatsMod.selectGameRankingsForPeriod(legacyDash, 'today'), [allTimeGame]);
      });
    });
  });
});
