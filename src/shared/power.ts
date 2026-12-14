export type PowerSensorSource =
  | 'nvml'
  | 'nvidia_smi'
  | 'adlx'
  | 'igcl'
  | 'hwinfo'
  | 'lhm_wmi'
  | 'acpi_battery'
  | 'estimated'
  | 'manual'
  | 'cloud_cache'
  | 'preset'
  | 'heuristic'
  | 'unavailable';

export type OverlayPosition =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'top-center';

export type OverlayLayout = 'compact' | 'detailed' | 'horizontal';

export interface OverlayMetricsConfig {
  showActiveGameTitle: boolean;
  showFps: boolean;
  showFps1PctLow: boolean;
  showFrametime: boolean;
  showGpuWatts: boolean;
  showGpuLoad: boolean;
  showGpuTemp: boolean;
  showCpuWatts: boolean;
  showCpuLoad: boolean;
  showMonitorWatts: boolean;
  showMonitorBrightness: boolean;
  showTotalWatts: boolean;
  showHourlyCost: boolean;
  showSessionKwh: boolean;
  showSessionCost: boolean;
  showTodayKwh: boolean;
  showTodayCost: boolean;
  showPowerSourceBadge: boolean;
}

export interface OverlayConfig {
  enabled: boolean;
  toggleHotkey: string;
  toggleHotkeyVk: number;
  position: OverlayPosition;
  offsetX: number; // 0..400 px
  offsetY: number; // 0..400 px
  opacity: number; // 0.00..1.00
  scale: number; // 0.75..1.50
  layout: OverlayLayout;
  onlyShowWhenPlaying: boolean;
  clickThrough: boolean; // default true
  metrics: OverlayMetricsConfig;
}

export interface MonitorProfile {
  instanceId: string; // per-physical-display identifier (handles identical dual monitors)
  monitorKey: string; // sanitized EDID key /^[A-Z0-9_-]{3,32}$/, e.g. 'DELA1B2'
  friendlyName: string;
  manufacturer: string;
  productCode: string;
  diagonalInches: number | null;
  widthPx: number | null;
  heightPx: number | null;
  refreshHz: number | null;
  estimatedWatts: number;
  manualWatts: number | null; // user override if set
  effectiveRatedWatts: number; // manualWatts ?? estimatedWatts
  source: 'manual' | 'cloud_cache' | 'preset' | 'heuristic';
  brightnessPct: number | null; // 0..100 or null if unsupported
  ddcSupported: boolean | null;
  displayState: 'on' | 'off' | 'standby' | 'dimmed';
  liveWatts: number;
  isLaptopInternal?: boolean;
  isSynthetic?: boolean; // true for virtual/non-EDID fallback; skips Worker cloud cache sync
  updatedAt: string;
}

export interface ElectricityPricingConfig {
  serverRateVndPerKwh: number; // fallback 3000
  serverSourceLabel: string;
  serverUpdatedAt: string | null;
  customRateEnabled: boolean;
  customRateVndPerKwh: number | null;
  effectiveRateVndPerKwh: number;
  activeLayer: 'user_override' | 'server_default' | 'offline_fallback';
}

export type DeviceFormFactor = 'desktop' | 'laptop' | 'mini_pc' | 'handheld' | 'unknown';

export type SystemBaseDiskKind =
  | 'nvme_gen5'
  | 'nvme_gen4'
  | 'nvme_gen3'
  | 'nvme'
  | 'sata_ssd'
  | 'hdd_35'
  | 'hdd_25'
  | 'ssd';

export interface SystemBaseDiskInfo {
  name: string;
  kind: SystemBaseDiskKind;
  pcieGen: number | null;
  watts: number;
}

export type SystemBaseMotherboardTier =
  | 'dual_chipset'
  | 'high_end'
  | 'mid_range'
  | 'entry'
  | 'desktop_default'
  | 'mini_pc'
  | 'laptop'
  | 'handheld'
  | 'unknown';

export interface SystemBaseBreakdown {
  motherboardName: string | null;
  chipset: string | null;
  motherboardTier: SystemBaseMotherboardTier;
  motherboardWatts: number;
  ramCount: number;
  ramTotalGb: number;
  ramTypeLabel: string | null;
  ramWatts: number;
  diskCount: number;
  diskSummary: string | null;
  diskWatts: number;
  disks: SystemBaseDiskInfo[];
  estimatedTotalWatts: number;
}

export interface PsuEfficiencyPreset {
  id: string;
  label: string;
  efficiency: number;
}

export interface PowerConfig {
  psuEfficiencyEnabled: boolean;
  psuEfficiency: number; // 0.60..1.00 (default 0.88 for 80 Plus Silver)
  cpuTdpOverrideWatts: number | null; // null = auto from preset/heuristic
  systemBaseEnabled: boolean; // default true (Mainboard + RAM + SSD/HDD on DC rail)
  systemBaseWattsOverride: number | null; // null = auto from detected hardware
  fanLedEnabled: boolean; // default true (only adds watts when desktop discrete fans are verified)
  fanLedWattsOverride: number | null; // null = auto (DEFAULT_FAN_LED_WATTS = 5W on verified desktop, 0W otherwise)
  monitorOverrides: Record<string, number>; // monitorKey -> manual rated watts
  pricing: {
    serverRateVndPerKwh: number;
    serverSourceLabel: string;
    serverUpdatedAt: string | null;
    customRateEnabled: boolean;
    customRateVndPerKwh: number | null;
  };
}

export interface LiveFpsMetrics {
  // FPS (from live PresentMon CSV tail, null if unavailable/idle)
  fpsCurrent: number | null;
  fps1PctLow: number | null;
  frametimeMs: number | null;
  // Individual frames in capture order, oldest first.
  frametimeSamplesMs?: readonly number[];
}

export interface LivePowerSnapshot extends LiveFpsMetrics {
  timestamp: string;
  // Component wattage (VGA + CPU + System Base + Fan LED + Monitor)
  gpuWatts: number;
  gpuSource: PowerSensorSource;
  gpuLoadPct: number | null;
  gpuTempC: number | null;
  gpuName: string | null;
  cpuWatts: number;
  cpuSource: PowerSensorSource;
  cpuLoadPct: number | null;
  cpuName: string | null;
  systemBaseWatts?: number;
  systemBaseSource?: PowerSensorSource;
  systemBaseDetail?: SystemBaseBreakdown | null;
  fanLedWatts?: number;
  fanLedSource?: PowerSensorSource;
  deviceFormFactor?: DeviceFormFactor;
  hasDiscreteFans?: boolean;
  coolingDetectionReason?: string;
  onBattery?: boolean;
  monitorWatts: number;
  monitorSource: PowerSensorSource;
  monitorBrightnessPct: number | null;
  monitorDisplayState: 'on' | 'off' | 'standby' | 'dimmed';
  monitors: MonitorProfile[];
  // Totals
  rawComponentWatts: number; // gpuWatts + cpuWatts + systemBaseWatts + fanLedWatts + monitorWatts
  psuEfficiencyApplied: number; // 1.0 when disabled
  psuLossWatts: number; // max(0, totalWatts - rawComponentWatts)
  totalWatts: number; // (gpuWatts + cpuWatts + systemBaseWatts + fanLedWatts) / psuEfficiencyApplied + monitorWatts
  // Pricing & accumulations
  rateVndPerKwh: number;
  pricingLayer: 'user_override' | 'server_default' | 'offline_fallback';
  hourlyCostVnd: number;
  // Active game/session
  activeGameId: number | null;
  activeGameTitle: string | null;
  activeSessionId: number | null;
  sessionKwh: number;
  sessionCostVnd: number;
  // 24/7 Today
  todayKwh: number;
  todayCostVnd: number;
}

export interface PowerPeriodSummary {
  totalKwh: number;
  totalCostVnd: number;
  vgaKwh: number;
  cpuKwh: number;
  monitorKwh: number;
  systemBaseKwh?: number;
  fanLedKwh?: number;
  psuLossKwh: number;
  vgaCostVnd: number;
  cpuCostVnd: number;
  monitorCostVnd: number;
  systemBaseCostVnd?: number;
  fanLedCostVnd?: number;
  psuLossCostVnd: number;
  avgWatts: number;
  trackedHours: number;
  gamingKwh: number;
  idleKwh: number;
}

export interface PowerTimeBucketPoint {
  periodKey: string; // 'YYYY-MM-DD' or 'YYYY-MM'
  vgaKwh: number;
  cpuKwh: number;
  monitorKwh: number;
  systemBaseKwh?: number;
  fanLedKwh?: number;
  psuLossKwh: number;
  totalKwh: number;
  totalCostVnd: number;
  avgWatts: number;
  trackedHours: number;
}

export interface GamePowerRankingEntry {
  gameId: number;
  title: string;
  coverUrl: string | null;
  sessionCount: number;
  trackedHours: number;
  avgWatts: number;
  vgaKwh: number;
  cpuKwh: number;
  monitorKwh: number;
  systemBaseKwh?: number;
  fanLedKwh?: number;
  psuLossKwh: number;
  totalKwh: number;
  totalCostVnd: number;
  lastPlayedAt: string | null;
}

export interface SessionPowerEntry {
  sessionId: number;
  gameId: number;
  gameTitle: string;
  coverUrl: string | null;
  startTime: string;
  endTime: string | null;
  durationMinutes: number;
  avgWatts: number;
  vgaKwh: number;
  cpuKwh: number;
  monitorKwh: number;
  systemBaseKwh?: number;
  fanLedKwh?: number;
  psuLossKwh: number;
  totalKwh: number;
  totalCostVnd: number;
}

export interface PowerStatsDashboardData {
  today: PowerPeriodSummary;
  thisMonth: PowerPeriodSummary;
  allTime: PowerPeriodSummary;
  dailySeries: PowerTimeBucketPoint[]; // up to the requested number of days
  monthlySeries: PowerTimeBucketPoint[]; // up to 12 months
  topGames: GamePowerRankingEntry[]; // LIMIT 50 (all-time)
  todayGames?: GamePowerRankingEntry[]; // LIMIT 50 (today)
  thisMonthGames?: GamePowerRankingEntry[]; // LIMIT 50 (this month)
  recentSessions: SessionPowerEntry[]; // LIMIT 50
}

export const DEFAULT_SERVER_RATE_VND_PER_KWH = 3000;
export const DEFAULT_SERVER_SOURCE_LABEL = 'EVN Default (Mặc định hệ thống)';
export const MIN_ELECTRICITY_RATE_VND = 100;
export const MAX_ELECTRICITY_RATE_VND = 50000;
export const MIN_PSU_EFFICIENCY = 0.60;
export const MAX_PSU_EFFICIENCY = 1.00;
export const DEFAULT_PSU_EFFICIENCY = 0.88;
export const PSU_EFFICIENCY_PRESETS: readonly PsuEfficiencyPreset[] = [
  { id: 'white', label: '80 Plus White', efficiency: 0.80 },
  { id: 'bronze', label: '80 Plus Bronze', efficiency: 0.85 },
  { id: 'silver', label: '80 Plus Silver', efficiency: 0.88 },
  { id: 'gold', label: '80 Plus Gold', efficiency: 0.90 },
  { id: 'platinum', label: '80 Plus Platinum', efficiency: 0.92 },
  { id: 'titanium', label: '80 Plus Titanium', efficiency: 0.94 },
];
export const DEFAULT_SYSTEM_BASE_DESKTOP_WATTS = 15;
export const MIN_SYSTEM_BASE_WATTS = 0;
export const MAX_SYSTEM_BASE_WATTS = 150;
export const DEFAULT_FAN_LED_WATTS = 5;
export const MIN_FAN_LED_WATTS = 0;
export const MAX_FAN_LED_WATTS = 50;
export const MIN_CPU_TDP_WATTS = 5;
export const MAX_CPU_TDP_WATTS = 500;
export const MIN_MONITOR_WATTS = 3;
export const MAX_MONITOR_WATTS = 500;

export const OVERLAY_POSITIONS: readonly OverlayPosition[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'top-center',
];

export const OVERLAY_LAYOUTS: readonly OverlayLayout[] = [
  'compact',
  'detailed',
  'horizontal',
];

export const DEFAULT_OVERLAY_METRICS_CONFIG: OverlayMetricsConfig = {
  showActiveGameTitle: false,
  showFps: true,
  showFps1PctLow: true,
  showFrametime: true,
  showGpuWatts: true,
  showGpuLoad: false,
  showGpuTemp: false,
  showCpuWatts: true,
  showCpuLoad: false,
  showMonitorWatts: true,
  showMonitorBrightness: false,
  showTotalWatts: true,
  showHourlyCost: true,
  showSessionKwh: false,
  showSessionCost: true,
  showTodayKwh: true,
  showTodayCost: true,
  showPowerSourceBadge: false,
};

export const DEFAULT_OVERLAY_CONFIG: OverlayConfig = {
  enabled: false,
  toggleHotkey: 'F9',
  toggleHotkeyVk: 0x78,
  position: 'top-left',
  offsetX: 16,
  offsetY: 16,
  opacity: 0.85,
  scale: 1.0,
  layout: 'compact',
  onlyShowWhenPlaying: false,
  clickThrough: true,
  metrics: { ...DEFAULT_OVERLAY_METRICS_CONFIG },
};

export const DEFAULT_POWER_CONFIG: PowerConfig = {
  psuEfficiencyEnabled: true,
  psuEfficiency: DEFAULT_PSU_EFFICIENCY,
  cpuTdpOverrideWatts: null,
  systemBaseEnabled: true,
  systemBaseWattsOverride: null,
  fanLedEnabled: true,
  fanLedWattsOverride: null,
  monitorOverrides: {},
  pricing: {
    serverRateVndPerKwh: DEFAULT_SERVER_RATE_VND_PER_KWH,
    serverSourceLabel: DEFAULT_SERVER_SOURCE_LABEL,
    serverUpdatedAt: null,
    customRateEnabled: false,
    customRateVndPerKwh: null,
  },
};

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (value === null || value === undefined || typeof value === 'boolean') return fallback;
  if (typeof value === 'string' && value.trim() === '') return fallback;
  if (typeof value !== 'number' && typeof value !== 'string') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function nonNegativeFinite(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num;
}

export interface PowerAggregateInput {
  gpuWatts: number;
  cpuWatts: number;
  monitorWatts: number;
  systemBaseWatts?: number;
  fanLedWatts?: number;
  psuEfficiencyEnabled: boolean;
  psuEfficiency: number;
  onBattery?: boolean;
  deviceFormFactor?: DeviceFormFactor;
}

export interface PowerAggregateResult {
  gpuWatts: number;
  cpuWatts: number;
  systemBaseWatts: number;
  fanLedWatts: number;
  monitorWatts: number;
  rawComponentWatts: number;
  psuEfficiencyApplied: number;
  psuLossWatts: number;
  totalWatts: number;
}

export function shouldBypassPsuEfficiencyOnBattery(
  onBattery: boolean | undefined,
  deviceFormFactor?: DeviceFormFactor,
): boolean {
  return Boolean(onBattery) && deviceFormFactor !== 'desktop';
}

/**
 * Aggregates VGA + CPU + System Base + Fan LED + Monitor wattage.
 * When PSU efficiency is enabled (and not bypassed on laptop/handheld battery), scales only
 * the DC rail (VGA + CPU + System Base + Fan LED) while leaving Monitor AC wall draw unscaled, and
 * reconciles PSU loss explicitly so `gpuWatts + cpuWatts + systemBaseWatts + fanLedWatts + monitorWatts + psuLossWatts === totalWatts`.
 */
export function computePowerAggregate(input: PowerAggregateInput): PowerAggregateResult {
  const gpuWatts = nonNegativeFinite(input.gpuWatts);
  const cpuWatts = nonNegativeFinite(input.cpuWatts);
  const systemBaseWatts = nonNegativeFinite(input.systemBaseWatts);
  const fanLedWatts = nonNegativeFinite(input.fanLedWatts);
  const monitorWatts = nonNegativeFinite(input.monitorWatts);
  const rawComponentWatts = gpuWatts + cpuWatts + systemBaseWatts + fanLedWatts + monitorWatts;

  const effectivePsuEnabled =
    input.psuEfficiencyEnabled &&
    !shouldBypassPsuEfficiencyOnBattery(input.onBattery, input.deviceFormFactor);

  const psuEfficiencyApplied = effectivePsuEnabled
    ? clampNumber(input.psuEfficiency, MIN_PSU_EFFICIENCY, MAX_PSU_EFFICIENCY, DEFAULT_PSU_EFFICIENCY)
    : 1.0;

  const totalWatts = (gpuWatts + cpuWatts + systemBaseWatts + fanLedWatts) / psuEfficiencyApplied + monitorWatts;
  const psuLossWatts = Math.max(0, totalWatts - rawComponentWatts);

  return {
    gpuWatts,
    cpuWatts,
    systemBaseWatts,
    fanLedWatts,
    monitorWatts,
    rawComponentWatts,
    psuEfficiencyApplied,
    psuLossWatts,
    totalWatts,
  };
}

/**
 * Scales rated monitor wattage by live brightness (0..100%) and display sleep/off state.
 */
export function computeMonitorBrightnessWatts(
  ratedWatts: number,
  brightnessPct: number | null | undefined,
  displayState: 'on' | 'off' | 'standby' | 'dimmed',
): number {
  if (displayState === 'off' || displayState === 'standby') {
    return 0;
  }
  const safeRated = nonNegativeFinite(ratedWatts);
  if (safeRated === 0) return 0;
  const normalizedBrightness = clampNumber(brightnessPct ?? 100, 0, 100, 100) / 100;
  return safeRated * (0.30 + 0.70 * normalizedBrightness);
}

/**
 * Computes VND cost for a given energy amount in Watt-hours (Wh).
 */
export function computeElectricityCostVnd(wh: number, rateVndPerKwh: number): number {
  const safeWh = nonNegativeFinite(wh);
  const safeRate = nonNegativeFinite(rateVndPerKwh);
  return (safeWh / 1000) * safeRate;
}

/**
 * Resolves the effective VND/kWh rate and active layer from PowerConfig.pricing.
 */
export function resolveEffectivePricing(pricing: PowerConfig['pricing']): ElectricityPricingConfig {
  const serverRate = clampNumber(
    pricing.serverRateVndPerKwh,
    MIN_ELECTRICITY_RATE_VND,
    MAX_ELECTRICITY_RATE_VND,
    DEFAULT_SERVER_RATE_VND_PER_KWH,
  );
  const customRate =
    pricing.customRateVndPerKwh != null && Number.isFinite(Number(pricing.customRateVndPerKwh))
      ? clampNumber(
          pricing.customRateVndPerKwh,
          MIN_ELECTRICITY_RATE_VND,
          MAX_ELECTRICITY_RATE_VND,
          serverRate,
        )
      : null;
  const customEnabled = Boolean(pricing.customRateEnabled) && customRate !== null;
  const serverUpdatedAt =
    typeof pricing.serverUpdatedAt === 'string' && pricing.serverUpdatedAt.trim().length > 0
      ? pricing.serverUpdatedAt.trim()
      : null;

  let activeLayer: ElectricityPricingConfig['activeLayer'];
  let effectiveRateVndPerKwh: number;
  if (customEnabled && customRate !== null) {
    activeLayer = 'user_override';
    effectiveRateVndPerKwh = customRate;
  } else if (serverUpdatedAt !== null) {
    activeLayer = 'server_default';
    effectiveRateVndPerKwh = serverRate;
  } else {
    activeLayer = 'offline_fallback';
    effectiveRateVndPerKwh = serverRate;
  }

  return {
    serverRateVndPerKwh: serverRate,
    serverSourceLabel:
      typeof pricing.serverSourceLabel === 'string' && pricing.serverSourceLabel.trim().length > 0
        ? pricing.serverSourceLabel.trim().slice(0, 120)
        : DEFAULT_SERVER_SOURCE_LABEL,
    serverUpdatedAt,
    customRateEnabled: customEnabled,
    customRateVndPerKwh: customRate,
    effectiveRateVndPerKwh,
    activeLayer,
  };
}

export interface EstimatedCpuWattsInput {
  tdpWatts: number;
  loadPct: number;
  freqRatio?: number | null;
  idleFloorWatts?: number | null;
}

/**
 * Zero-driver CPU wattage estimation from TDP, CPU utilization %, and clock ratio.
 */
export function computeEstimatedCpuWatts(input: EstimatedCpuWattsInput): number {
  const tdpWatts = Math.max(5, nonNegativeFinite(input.tdpWatts));
  const idle =
    input.idleFloorWatts != null && Number.isFinite(input.idleFloorWatts) && input.idleFloorWatts >= 0
      ? input.idleFloorWatts
      : Math.max(5, Math.min(25, tdpWatts * 0.14));
  const load = clampNumber(input.loadPct, 0, 100, 0) / 100;
  const fRatio = clampNumber(input.freqRatio ?? 1, 0.2, 1.3, 1.0);
  const raw = idle + (tdpWatts - idle) * (0.65 * load + 0.35 * fRatio * Math.sqrt(load));
  return Math.min(tdpWatts * 1.25, Math.max(idle, raw));
}

export interface MonitorHeuristicInput {
  diagonalInches: number | null;
  widthPx: number | null;
  heightPx: number | null;
  refreshHz: number | null;
  isLaptopInternal?: boolean;
}

/**
 * Estimates rated monitor wattage from physical dimensions, resolution, and refresh rate.
 */
export function estimateMonitorWattsHeuristic(input: MonitorHeuristicInput): number {
  const width = nonNegativeFinite(input.widthPx ?? 1920) || 1920;
  const height = nonNegativeFinite(input.heightPx ?? 1080) || 1080;
  const hz = nonNegativeFinite(input.refreshHz ?? 60) || 60;
  const diag = nonNegativeFinite(input.diagonalInches ?? (input.isLaptopInternal ? 15.6 : 24));

  if (input.isLaptopInternal) {
    let watts = 5.5;
    if (diag >= 17) watts += 2.5;
    else if (diag >= 15) watts += 1.2;
    else if (diag > 0 && diag <= 13.5) watts -= 0.8;

    if (width * height >= 3840 * 2160) watts += 2.5;
    else if (width * height >= 2560 * 1440) watts += 1.2;

    if (hz >= 165) watts += 2.0;
    else if (hz >= 120) watts += 1.0;

    return Math.round(clampNumber(watts, 4, 12, 6) * 10) / 10;
  }

  let baseWatts = 20;
  if (diag >= 42) baseWatts = 62;
  else if (diag >= 34) baseWatts = 46;
  else if (diag >= 31.5) baseWatts = 38;
  else if (diag >= 29) baseWatts = 32;
  else if (diag >= 26.5) baseWatts = 28;
  else if (diag >= 23) baseWatts = 20;
  else if (diag > 0) baseWatts = 15;

  const pixels = width * height;
  let resFactor = 1.0;
  if (pixels >= 3840 * 2160 * 0.9) resFactor = 1.25;
  else if (pixels >= 2560 * 1440 * 0.9) resFactor = 1.10;

  let hzFactor = 1.0;
  if (hz >= 240) hzFactor = 1.22;
  else if (hz >= 144) hzFactor = 1.12;
  else if (hz >= 100) hzFactor = 1.06;

  return Math.round(clampNumber(baseWatts * resFactor * hzFactor, 8, 180, 24) * 10) / 10;
}

const MONITOR_KEY_REGEX = /^[A-Z0-9_-]{3,32}$/;

/**
 * Normalizes and validates an EDID monitor key (`^[A-Z0-9_-]{3,32}$`).
 */
export function sanitizeMonitorKey(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  if (!MONITOR_KEY_REGEX.test(normalized)) return null;
  return normalized;
}

export function sanitizeOverlayMetricsConfig(
  raw: unknown,
  base: OverlayMetricsConfig = DEFAULT_OVERLAY_METRICS_CONFIG,
): OverlayMetricsConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: OverlayMetricsConfig = { ...base };
  for (const key of Object.keys(DEFAULT_OVERLAY_METRICS_CONFIG) as Array<keyof OverlayMetricsConfig>) {
    if (typeof src[key] === 'boolean') {
      out[key] = src[key] as boolean;
    }
  }
  return out;
}

export function sanitizeOverlayConfig(
  raw: unknown,
  vkMap?: Record<string, number>,
  base: OverlayConfig = DEFAULT_OVERLAY_CONFIG,
): OverlayConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const toggleHotkey =
    typeof src.toggleHotkey === 'string' && src.toggleHotkey.trim().length > 0
      ? src.toggleHotkey.trim()
      : base.toggleHotkey;

  let toggleHotkeyVk = base.toggleHotkeyVk;
  if (vkMap && typeof vkMap[toggleHotkey] === 'number') {
    toggleHotkeyVk = vkMap[toggleHotkey];
  } else if (typeof src.toggleHotkeyVk === 'number' && Number.isFinite(src.toggleHotkeyVk) && src.toggleHotkeyVk > 0) {
    toggleHotkeyVk = Math.round(src.toggleHotkeyVk);
  }

  const position = OVERLAY_POSITIONS.includes(src.position as OverlayPosition)
    ? (src.position as OverlayPosition)
    : base.position;

  const layout = OVERLAY_LAYOUTS.includes(src.layout as OverlayLayout)
    ? (src.layout as OverlayLayout)
    : base.layout;

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : base.enabled,
    toggleHotkey,
    toggleHotkeyVk,
    position,
    offsetX: Math.round(clampNumber(src.offsetX, 0, 400, base.offsetX)),
    offsetY: Math.round(clampNumber(src.offsetY, 0, 400, base.offsetY)),
    opacity: Math.round(clampNumber(src.opacity, 0, 1, base.opacity) * 100) / 100,
    scale: Math.round(clampNumber(src.scale, 0.75, 1.50, base.scale) * 100) / 100,
    layout,
    onlyShowWhenPlaying:
      typeof src.onlyShowWhenPlaying === 'boolean' ? src.onlyShowWhenPlaying : base.onlyShowWhenPlaying,
    clickThrough: typeof src.clickThrough === 'boolean' ? src.clickThrough : base.clickThrough,
    metrics: sanitizeOverlayMetricsConfig(src.metrics, base.metrics),
  };
}

export function sanitizeMonitorOverrides(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = sanitizeMonitorKey(k);
    if (!key || v === null || v === undefined || v === '') continue;
    const num = Number(v);
    if (!Number.isFinite(num)) continue;
    result[key] = Math.round(clampNumber(num, MIN_MONITOR_WATTS, MAX_MONITOR_WATTS, 25) * 10) / 10;
  }
  return result;
}

export function sanitizePowerConfig(
  raw: unknown,
  base: PowerConfig = DEFAULT_POWER_CONFIG,
): PowerConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pricingSrc =
    src.pricing && typeof src.pricing === 'object' ? (src.pricing as Record<string, unknown>) : {};

  let cpuTdpOverrideWatts: number | null = base.cpuTdpOverrideWatts;
  if ('cpuTdpOverrideWatts' in src) {
    if (src.cpuTdpOverrideWatts === null || src.cpuTdpOverrideWatts === undefined || src.cpuTdpOverrideWatts === '') {
      cpuTdpOverrideWatts = null;
    } else {
      const parsed = Number(src.cpuTdpOverrideWatts);
      cpuTdpOverrideWatts = Number.isFinite(parsed)
        ? Math.round(clampNumber(parsed, MIN_CPU_TDP_WATTS, MAX_CPU_TDP_WATTS, 65))
        : base.cpuTdpOverrideWatts;
    }
  }

  let systemBaseWattsOverride: number | null = base.systemBaseWattsOverride;
  if ('systemBaseWattsOverride' in src) {
    const rawSysBase = src.systemBaseWattsOverride;
    if (
      rawSysBase === null ||
      rawSysBase === undefined ||
      (typeof rawSysBase === 'string' && rawSysBase.trim() === '')
    ) {
      systemBaseWattsOverride = null;
    } else if (
      typeof rawSysBase === 'boolean' ||
      (typeof rawSysBase !== 'number' && typeof rawSysBase !== 'string')
    ) {
      systemBaseWattsOverride = base.systemBaseWattsOverride;
    } else {
      const parsed = Number(rawSysBase);
      systemBaseWattsOverride = Number.isFinite(parsed)
        ? Math.round(
            clampNumber(
              parsed,
              MIN_SYSTEM_BASE_WATTS,
              MAX_SYSTEM_BASE_WATTS,
              DEFAULT_SYSTEM_BASE_DESKTOP_WATTS,
            ) * 10,
          ) / 10
        : base.systemBaseWattsOverride;
    }
  }

  let fanLedWattsOverride: number | null = base.fanLedWattsOverride;
  if ('fanLedWattsOverride' in src) {
    const rawFanLed = src.fanLedWattsOverride;
    if (
      rawFanLed === null ||
      rawFanLed === undefined ||
      (typeof rawFanLed === 'string' && rawFanLed.trim() === '')
    ) {
      fanLedWattsOverride = null;
    } else if (
      typeof rawFanLed === 'boolean' ||
      (typeof rawFanLed !== 'number' && typeof rawFanLed !== 'string')
    ) {
      fanLedWattsOverride = base.fanLedWattsOverride;
    } else {
      const parsed = Number(rawFanLed);
      fanLedWattsOverride = Number.isFinite(parsed)
        ? Math.round(
            clampNumber(parsed, MIN_FAN_LED_WATTS, MAX_FAN_LED_WATTS, DEFAULT_FAN_LED_WATTS) * 10,
          ) / 10
        : base.fanLedWattsOverride;
    }
  }

  let customRateVndPerKwh: number | null = base.pricing.customRateVndPerKwh;
  if ('customRateVndPerKwh' in pricingSrc) {
    if (
      pricingSrc.customRateVndPerKwh === null ||
      pricingSrc.customRateVndPerKwh === undefined ||
      pricingSrc.customRateVndPerKwh === ''
    ) {
      customRateVndPerKwh = null;
    } else {
      const parsed = Number(pricingSrc.customRateVndPerKwh);
      customRateVndPerKwh = Number.isFinite(parsed)
        ? Math.round(clampNumber(parsed, MIN_ELECTRICITY_RATE_VND, MAX_ELECTRICITY_RATE_VND, DEFAULT_SERVER_RATE_VND_PER_KWH))
        : base.pricing.customRateVndPerKwh;
    }
  }

  const serverUpdatedAt =
    'serverUpdatedAt' in pricingSrc
      ? typeof pricingSrc.serverUpdatedAt === 'string' && pricingSrc.serverUpdatedAt.trim().length > 0
        ? pricingSrc.serverUpdatedAt.trim()
        : null
      : base.pricing.serverUpdatedAt;

  const serverSourceLabel =
    typeof pricingSrc.serverSourceLabel === 'string' && pricingSrc.serverSourceLabel.trim().length > 0
      ? pricingSrc.serverSourceLabel.trim().slice(0, 120)
      : base.pricing.serverSourceLabel;

  return {
    psuEfficiencyEnabled:
      typeof src.psuEfficiencyEnabled === 'boolean' ? src.psuEfficiencyEnabled : base.psuEfficiencyEnabled,
    psuEfficiency:
      Math.round(clampNumber(src.psuEfficiency, MIN_PSU_EFFICIENCY, MAX_PSU_EFFICIENCY, base.psuEfficiency) * 100) / 100,
    cpuTdpOverrideWatts,
    systemBaseEnabled:
      typeof src.systemBaseEnabled === 'boolean' ? src.systemBaseEnabled : base.systemBaseEnabled,
    systemBaseWattsOverride,
    fanLedEnabled:
      typeof src.fanLedEnabled === 'boolean' ? src.fanLedEnabled : base.fanLedEnabled,
    fanLedWattsOverride,
    monitorOverrides:
      'monitorOverrides' in src
        ? sanitizeMonitorOverrides(src.monitorOverrides)
        : { ...base.monitorOverrides },
    pricing: {
      serverRateVndPerKwh: Math.round(
        clampNumber(
          pricingSrc.serverRateVndPerKwh,
          MIN_ELECTRICITY_RATE_VND,
          MAX_ELECTRICITY_RATE_VND,
          base.pricing.serverRateVndPerKwh,
        ),
      ),
      serverSourceLabel,
      serverUpdatedAt,
      customRateEnabled:
        typeof pricingSrc.customRateEnabled === 'boolean'
          ? pricingSrc.customRateEnabled
          : base.pricing.customRateEnabled,
      customRateVndPerKwh,
    },
  };
}
