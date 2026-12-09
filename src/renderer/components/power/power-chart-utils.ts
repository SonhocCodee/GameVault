import type {
  GamePowerRankingEntry,
  LivePowerSnapshot,
  SessionPowerEntry,
} from '../../../shared/power.ts';

export const POWER_CHART_COLORS = {
  vga: '#f43f5e',
  cpu: '#22d3ee',
  monitor: '#818cf8',
  systemBase: '#14b8a6',
  fanLed: '#a855f7',
  psuLoss: '#fbbf24',
  total: '#10b981',
} as const;

export type SessionSortMode = 'recent' | 'energy';
export type GameSortMetric = 'kwh' | 'watts';

export interface ComponentBreakdownSliceInput {
  id: string;
  label: string;
  kwh: number;
  costVnd: number;
  percent: number;
}

export interface DonutSegment {
  id: string;
  label: string;
  kwh: number;
  costVnd: number;
  percent: number;
  color: string;
  startPct: number;
  endPct: number;
  radius: number;
  circumference: number;
  arcLength: number;
  strokeDasharray: string;
  strokeDashoffset: number;
  isFullCircle: boolean;
}

export interface NiceYAxisResult {
  niceMax: number;
  ticks: number[];
}

export interface GameChartBarItem {
  entry: GamePowerRankingEntry;
  rank: number;
  metricValue: number;
  barWidthPct: number;
  vgaPct: number;
  cpuPct: number;
  monitorPct: number;
  systemBasePct: number;
  fanLedPct: number;
  psuLossPct: number;
}

export interface SessionChartBarItem {
  session: SessionPowerEntry;
  rank: number;
  barWidthPct: number;
  vgaPct: number;
  cpuPct: number;
  monitorPct: number;
  systemBasePct: number;
  fanLedPct: number;
  psuLossPct: number;
  isActive: boolean;
}

export interface LiveWattsSample {
  timestamp: string;
  totalWatts: number;
  gpuWatts: number;
  cpuWatts: number;
  monitorWatts: number;
  systemBaseWatts: number;
  fanLedWatts: number;
  psuLossWatts: number;
  activeGameTitle: string | null;
  activeSessionId: number | null;
  sessionKwh: number;
  sessionCostVnd: number;
}

export interface SparklinePoint {
  index: number;
  x: number;
  y: number;
  sample: LiveWattsSample;
}

export interface SparklineGeometry {
  width: number;
  height: number;
  padding: number;
  minWatts: number;
  maxWatts: number;
  avgWatts: number;
  avgY: number;
  baselineY: number;
  points: SparklinePoint[];
  linePath: string;
  areaPath: string;
}

function nonNegFinite(value: unknown): number {
  if (typeof value !== 'number') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 100) return 100;
  return value;
}

function getComponentSliceColor(id: string): string {
  switch (id) {
    case 'vga':
      return POWER_CHART_COLORS.vga;
    case 'cpu':
      return POWER_CHART_COLORS.cpu;
    case 'monitor':
      return POWER_CHART_COLORS.monitor;
    case 'systemBase':
      return POWER_CHART_COLORS.systemBase;
    case 'fanLed':
      return POWER_CHART_COLORS.fanLed;
    case 'psuLoss':
      return POWER_CHART_COLORS.psuLoss;
    default:
      return POWER_CHART_COLORS.total;
  }
}

function computeStackedComponentPercents(
  vgaKwh: number,
  cpuKwh: number,
  monitorKwh: number,
  psuLossKwh: number,
  fanLedKwh: number = 0,
  systemBaseKwh: number = 0,
): {
  vgaPct: number;
  cpuPct: number;
  monitorPct: number;
  systemBasePct: number;
  fanLedPct: number;
  psuLossPct: number;
} {
  const safeVga = nonNegFinite(vgaKwh);
  const safeCpu = nonNegFinite(cpuKwh);
  const safeMon = nonNegFinite(monitorKwh);
  const safeSysBase = nonNegFinite(systemBaseKwh);
  const safeFanLed = nonNegFinite(fanLedKwh);
  const safePsu = nonNegFinite(psuLossKwh);
  const sum = safeVga + safeCpu + safeMon + safeSysBase + safeFanLed + safePsu;
  if (sum <= 0) {
    return { vgaPct: 0, cpuPct: 0, monitorPct: 0, systemBasePct: 0, fanLedPct: 0, psuLossPct: 0 };
  }
  return {
    vgaPct: (safeVga / sum) * 100,
    cpuPct: (safeCpu / sum) * 100,
    monitorPct: (safeMon / sum) * 100,
    systemBasePct: (safeSysBase / sum) * 100,
    fanLedPct: (safeFanLed / sum) * 100,
    psuLossPct: (safePsu / sum) * 100,
  };
}

/**
 * Computes SVG stroke-dasharray / stroke-dashoffset segments for the component donut chart.
 * Returns [] for zero-total input, and emits a closed seamless ring (`isFullCircle: true`)
 * when only a single component has non-zero energy/share.
 */
export function computeDonutSegments(
  items: ReadonlyArray<ComponentBreakdownSliceInput>,
  radius: number = 52,
): DonutSegment[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 52;
  const circumference = 2 * Math.PI * safeRadius;

  const sanitized = items.map((item) => ({
    id: item.id,
    label: item.label,
    kwh: nonNegFinite(item.kwh),
    costVnd: nonNegFinite(item.costVnd),
    inputPercent: nonNegFinite(item.percent),
  }));

  const totalKwh = sanitized.reduce((acc, it) => acc + it.kwh, 0);
  const totalInputPct = sanitized.reduce((acc, it) => acc + it.inputPercent, 0);

  if (totalKwh <= 0 && totalInputPct <= 0) {
    return [];
  }

  const useKwhWeights = totalKwh > 0;
  const totalWeight = useKwhWeights ? totalKwh : totalInputPct;

  const active = sanitized
    .map((it) => ({
      ...it,
      weight: useKwhWeights ? it.kwh : it.inputPercent,
    }))
    .filter((it) => it.weight > 0);

  if (active.length === 0) {
    return [];
  }

  if (active.length === 1) {
    const only = active[0];
    return [
      {
        id: only.id,
        label: only.label,
        kwh: only.kwh,
        costVnd: only.costVnd,
        percent: 100,
        color: getComponentSliceColor(only.id),
        startPct: 0,
        endPct: 100,
        radius: safeRadius,
        circumference,
        arcLength: circumference,
        strokeDasharray: `${circumference.toFixed(3)} 0`,
        strokeDashoffset: 0,
        isFullCircle: true,
      },
    ];
  }

  // Reconcile rounded tenths of a percent to sum strictly to 100.0% (1000 tenths)
  const scaled = active.map((it, index) => {
    const exactTenths = (it.weight / totalWeight) * 1000;
    const floored = Math.floor(exactTenths);
    return { index, floored, remainder: exactTenths - floored };
  });
  let remainingTenths = 1000 - scaled.reduce((acc, s) => acc + s.floored, 0);
  const byRemainder = [...scaled].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < byRemainder.length && remainingTenths > 0; i += 1) {
    byRemainder[i].floored += 1;
    remainingTenths -= 1;
  }

  let cursorPct = 0;
  return active.map((it, idx) => {
    const pct = (scaled[idx]?.floored ?? 0) / 10;
    const startPct = cursorPct;
    const isLast = idx === active.length - 1;
    const endPct = isLast ? 100 : Math.min(100, Math.round((startPct + pct) * 10) / 10);
    cursorPct = endPct;

    const spanPct = Math.max(0, endPct - startPct);
    const arcLength = (spanPct / 100) * circumference;
    const gapLength = Math.max(0, circumference - arcLength);
    const dashOffset = startPct === 0 ? 0 : -((startPct / 100) * circumference);

    return {
      id: it.id,
      label: it.label,
      kwh: it.kwh,
      costVnd: it.costVnd,
      percent: pct,
      color: getComponentSliceColor(it.id),
      startPct,
      endPct,
      radius: safeRadius,
      circumference,
      arcLength,
      strokeDasharray: `${arcLength.toFixed(3)} ${gapLength.toFixed(3)}`,
      strokeDashoffset: dashOffset,
      isFullCircle: false,
    };
  });
}

/**
 * Computes human-readable Y-axis ticks (supporting both tiny mWh/Wh values like 0.002 kWh
 * and multi-kWh totals like 6.5 kWh), with deterministic non-zero fallback when maxVal <= 0.
 */
export function computeNiceYAxisTicks(
  maxVal: number,
  tickCount: number = 5,
): NiceYAxisResult {
  const safeTickCount =
    Number.isFinite(tickCount) && tickCount >= 2 ? Math.floor(tickCount) : 5;
  const intervals = safeTickCount - 1;

  if (!Number.isFinite(maxVal) || maxVal <= 0) {
    const fallbackStep = 0.001;
    const ticks = Array.from({ length: safeTickCount }, (_, i) =>
      Number((i * fallbackStep).toFixed(3)),
    );
    return {
      niceMax: ticks[ticks.length - 1],
      ticks,
    };
  }

  const rawStep = maxVal / intervals;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;

  let niceMultiplier = 10;
  for (const candidate of [1, 2, 2.5, 5, 10]) {
    if (normalized <= candidate + 1e-9) {
      niceMultiplier = candidate;
      break;
    }
  }

  // Floor step to 0.001 kWh (1 Wh) so 3-decimal kWh axis labels never duplicate
  const niceStep = Math.max(0.001, niceMultiplier * magnitude);
  const stepDecimals = Math.min(6, Math.max(0, -Math.floor(Math.log10(niceStep)) + 1));

  const ticks = Array.from({ length: safeTickCount }, (_, i) =>
    Number((i * niceStep).toFixed(stepDecimals)),
  );

  return {
    niceMax: ticks[ticks.length - 1],
    ticks,
  };
}

/**
 * Selects evenly spaced X-axis label indices, always including first (0) and last (length - 1)
 * when length > 1, so 30-day chart labels never collide on narrow desktop widths.
 */
export function pickXAxisLabelIndices(length: number, maxLabels: number = 6): number[] {
  if (!Number.isFinite(length) || length <= 0) return [];
  const n = Math.floor(length);
  const safeMax = Number.isFinite(maxLabels) ? Math.floor(maxLabels) : 6;
  if (safeMax <= 0) return [];
  if (n === 1 || safeMax === 1) return [0];
  if (n <= safeMax) {
    return Array.from({ length: n }, (_, i) => i);
  }

  const indices: number[] = [];
  for (let i = 0; i < safeMax; i += 1) {
    const idx = Math.round((i * (n - 1)) / (safeMax - 1));
    if (indices.length === 0 || indices[indices.length - 1] !== idx) {
      indices.push(idx);
    }
  }
  if (indices[0] !== 0) indices[0] = 0;
  if (indices[indices.length - 1] !== n - 1) {
    indices[indices.length - 1] = n - 1;
  }
  return indices;
}

/**
 * Sorts games by total kWh (default) or average watts and computes max-scaled
 * horizontal stacked bar segments (`barWidthPct` in [0..100]).
 */
export function computeGameChartItems(
  games: ReadonlyArray<GamePowerRankingEntry>,
  sortMetric: GameSortMetric = 'kwh',
): GameChartBarItem[] {
  if (!Array.isArray(games) || games.length === 0) return [];

  const getMetric = (entry: GamePowerRankingEntry): number =>
    sortMetric === 'watts'
      ? nonNegFinite(entry.avgWatts)
      : nonNegFinite(entry.totalKwh);

  const sorted = [...games].sort((a, b) => {
    const diff = getMetric(b) - getMetric(a);
    if (diff !== 0) return diff;
    const secondary =
      sortMetric === 'watts'
        ? nonNegFinite(b.totalKwh) - nonNegFinite(a.totalKwh)
        : nonNegFinite(b.avgWatts) - nonNegFinite(a.avgWatts);
    if (secondary !== 0) return secondary;
    return (a.gameId ?? 0) - (b.gameId ?? 0);
  });

  const maxMetric = sorted.reduce((m, entry) => Math.max(m, getMetric(entry)), 0);

  return sorted.map((entry, idx) => {
    const metricValue = getMetric(entry);
    const barWidthPct =
      maxMetric > 0 && metricValue > 0
        ? clampPct((metricValue / maxMetric) * 100)
        : 0;
    const pcts = computeStackedComponentPercents(
      entry.vgaKwh,
      entry.cpuKwh,
      entry.monitorKwh,
      entry.psuLossKwh,
      entry.fanLedKwh ?? 0,
      entry.systemBaseKwh ?? 0,
    );

    return {
      entry,
      rank: idx + 1,
      metricValue,
      barWidthPct,
      ...pcts,
    };
  });
}

function compareIsoDesc(aIso: string | null | undefined, bIso: string | null | undefined): number {
  const aStr = typeof aIso === 'string' ? aIso : '';
  const bStr = typeof bIso === 'string' ? bIso : '';
  const aTime = Date.parse(aStr);
  const bTime = Date.parse(bStr);
  if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
    return bTime - aTime;
  }
  return bStr.localeCompare(aStr);
}

/**
 * Sorts play sessions ('recent' by startTime desc or 'energy' by totalKwh desc)
 * and computes normalized horizontal stacked bar widths and component shares.
 */
export function computeSessionChartItems(
  sessions: ReadonlyArray<SessionPowerEntry>,
  sortMode: SessionSortMode,
): SessionChartBarItem[] {
  if (!Array.isArray(sessions) || sessions.length === 0) return [];

  const sorted = [...sessions].sort((a, b) => {
    if (sortMode === 'energy') {
      const energyDiff = nonNegFinite(b.totalKwh) - nonNegFinite(a.totalKwh);
      if (energyDiff !== 0) return energyDiff;
      const timeDiff = compareIsoDesc(a.startTime, b.startTime);
      if (timeDiff !== 0) return timeDiff;
      return (b.sessionId ?? 0) - (a.sessionId ?? 0);
    }
    const timeDiff = compareIsoDesc(a.startTime, b.startTime);
    if (timeDiff !== 0) return timeDiff;
    const energyDiff = nonNegFinite(b.totalKwh) - nonNegFinite(a.totalKwh);
    if (energyDiff !== 0) return energyDiff;
    return (b.sessionId ?? 0) - (a.sessionId ?? 0);
  });

  const maxKwh = sorted.reduce(
    (m, s) => Math.max(m, nonNegFinite(s.totalKwh)),
    0,
  );

  return sorted.map((session, idx) => {
    const kwh = nonNegFinite(session.totalKwh);
    const barWidthPct =
      maxKwh > 0 && kwh > 0 ? clampPct((kwh / maxKwh) * 100) : 0;
    const pcts = computeStackedComponentPercents(
      session.vgaKwh,
      session.cpuKwh,
      session.monitorKwh,
      session.psuLossKwh,
      session.fanLedKwh ?? 0,
      session.systemBaseKwh ?? 0,
    );

    return {
      session,
      rank: idx + 1,
      barWidthPct,
      ...pcts,
      isActive: session.endTime === null,
    };
  });
}

/**
 * Appends a live telemetry snapshot to a bounded rolling history buffer (default 60)
 * without mutating the input array, sanitizing non-finite values and deduplicating
 * identical consecutive timestamps.
 */
export function appendLiveWattsSample(
  history: ReadonlyArray<LiveWattsSample>,
  snap: LivePowerSnapshot,
  maxPoints: number = 60,
): LiveWattsSample[] {
  if (!Number.isFinite(maxPoints) || maxPoints <= 0) return [];
  const limit = Math.max(1, Math.floor(maxPoints));
  const base = Array.isArray(history) ? history : [];

  const timestamp =
    typeof snap?.timestamp === 'string' && snap.timestamp.trim().length > 0
      ? snap.timestamp.trim()
      : new Date().toISOString();

  const sample: LiveWattsSample = {
    timestamp,
    totalWatts: nonNegFinite(snap?.totalWatts),
    gpuWatts: nonNegFinite(snap?.gpuWatts),
    cpuWatts: nonNegFinite(snap?.cpuWatts),
    monitorWatts: nonNegFinite(snap?.monitorWatts),
    systemBaseWatts: nonNegFinite(snap?.systemBaseWatts),
    fanLedWatts: nonNegFinite(snap?.fanLedWatts),
    psuLossWatts: nonNegFinite(snap?.psuLossWatts),
    activeGameTitle:
      typeof snap?.activeGameTitle === 'string' && snap.activeGameTitle.trim().length > 0
        ? snap.activeGameTitle
        : null,
    activeSessionId:
      typeof snap?.activeSessionId === 'number' && Number.isFinite(snap.activeSessionId)
        ? snap.activeSessionId
        : null,
    sessionKwh: nonNegFinite(snap?.sessionKwh),
    sessionCostVnd: nonNegFinite(snap?.sessionCostVnd),
  };

  let next: LiveWattsSample[];
  if (base.length > 0 && base[base.length - 1]?.timestamp === sample.timestamp) {
    next = [...base.slice(0, -1), sample];
  } else {
    next = [...base, sample];
  }

  return next.length > limit ? next.slice(next.length - limit) : next;
}

/**
 * Computes pure pixel-exact SVG sparkline points and path strings for 0, 1, or N >= 2 samples.
 * Never divides by (length - 1) when length === 1.
 */
export function computeSparklineGeometry(
  samples: ReadonlyArray<LiveWattsSample>,
  width: number,
  height: number,
  padding: number = 6,
): SparklineGeometry {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 360;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 64;
  const maxPad = Math.min(safeWidth, safeHeight) / 3;
  const safePadding =
    Number.isFinite(padding) && padding >= 0 ? Math.min(padding, maxPad) : 6;

  const plotWidth = Math.max(1, safeWidth - safePadding * 2);
  const plotHeight = Math.max(1, safeHeight - safePadding * 2);
  const baselineY = safeHeight - safePadding;

  if (!Array.isArray(samples) || samples.length === 0) {
    return {
      width: safeWidth,
      height: safeHeight,
      padding: safePadding,
      minWatts: 0,
      maxWatts: 0,
      avgWatts: 0,
      avgY: baselineY,
      baselineY,
      points: [],
      linePath: '',
      areaPath: '',
    };
  }

  if (samples.length === 1) {
    const sample = samples[0];
    const watts = nonNegFinite(sample.totalWatts);
    const x = safePadding + plotWidth / 2;
    const y = watts === 0 ? baselineY : safePadding + plotHeight / 2;
    const xStart = safePadding.toFixed(2);
    const xEnd = (safeWidth - safePadding).toFixed(2);
    const yFixed = y.toFixed(2);
    const baseFixed = baselineY.toFixed(2);

    return {
      width: safeWidth,
      height: safeHeight,
      padding: safePadding,
      minWatts: watts,
      maxWatts: watts,
      avgWatts: watts,
      avgY: y,
      baselineY,
      points: [{ index: 0, x, y, sample }],
      linePath: `M ${xStart} ${yFixed} L ${xEnd} ${yFixed}`,
      areaPath: `M ${xStart} ${yFixed} L ${xEnd} ${yFixed} L ${xEnd} ${baseFixed} L ${xStart} ${baseFixed} Z`,
    };
  }

  const wattsList = samples.map((s) => nonNegFinite(s.totalWatts));
  const minWatts = Math.min(...wattsList);
  const maxWatts = Math.max(...wattsList);
  const avgWatts = wattsList.reduce((acc, w) => acc + w, 0) / wattsList.length;

  let domainMin = 0;
  let domainMax = 10;
  if (maxWatts === 0) {
    domainMin = 0;
    domainMax = 10;
  } else if (maxWatts === minWatts) {
    domainMin = 0;
    domainMax = maxWatts * 2;
  } else {
    const span = maxWatts - minWatts;
    domainMin = Math.max(0, minWatts - span * 0.15);
    domainMax = maxWatts + span * 0.15;
  }

  const domainSpan = Math.max(1e-6, domainMax - domainMin);
  const toY = (w: number): number => {
    const ratio = (w - domainMin) / domainSpan;
    const rawY = baselineY - ratio * plotHeight;
    return Math.min(baselineY, Math.max(safePadding, rawY));
  };

  const points: SparklinePoint[] = samples.map((sample, index) => {
    const x = safePadding + (index / (samples.length - 1)) * plotWidth;
    const y = toY(wattsList[index]);
    return { index, x, y, sample };
  });

  const linePath = points
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`)
    .join(' ');
  const firstPt = points[0];
  const lastPt = points[points.length - 1];
  const areaPath = `${linePath} L ${lastPt.x.toFixed(2)} ${baselineY.toFixed(2)} L ${firstPt.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;

  return {
    width: safeWidth,
    height: safeHeight,
    padding: safePadding,
    minWatts,
    maxWatts,
    avgWatts,
    avgY: toY(avgWatts),
    baselineY,
    points,
    linePath,
    areaPath,
  };
}
