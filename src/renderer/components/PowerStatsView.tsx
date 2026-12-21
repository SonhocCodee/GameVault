import { loadPower, POWER_DASHBOARD_OPTIONS } from '../page-data.ts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coins,
  Component,
  Cpu,
  Fan,
  Flame,
  Gamepad2,
  Gauge,
  HardDrive,
  LayoutDashboard,
  Loader2,
  Monitor,
  Pin,
  RefreshCw,
  Settings,
  X,
  Zap,
} from 'lucide-react';
import type {
  DeviceFormFactor,
  ElectricityPricingConfig,
  GamePowerRankingEntry,
  LivePowerSnapshot,
  PowerPeriodSummary,
  PowerSensorSource,
  PowerStatsDashboardData,
  PowerTimeBucketPoint,
  SessionPowerEntry,
} from '../../shared/power.ts';
import { proxyIgdbImageUrl } from '../community/client.ts';
import { PowerComponentsView } from './power/PowerComponentsView.tsx';
import {
  POWER_CHART_COLORS,
  appendLiveWattsSample,
  computeDonutSegments,
  computeGameChartItems,
  computeNiceYAxisTicks,
  computeSessionChartItems,
  computeSparklineGeometry,
  pickXAxisLabelIndices,
  type DonutSegment,
  type GameChartBarItem,
  type GameSortMetric,
  type LiveWattsSample,
  type NiceYAxisResult,
  type SessionChartBarItem,
  type SparklineGeometry,
  type SparklinePoint,
} from './power/power-chart-utils.ts';

export {
  POWER_CHART_COLORS,
  appendLiveWattsSample,
  computeDonutSegments,
  computeGameChartItems,
  computeNiceYAxisTicks,
  computeSessionChartItems,
  computeSparklineGeometry,
  pickXAxisLabelIndices,
};
export type {
  DonutSegment,
  GameChartBarItem,
  GameSortMetric,
  LiveWattsSample,
  NiceYAxisResult,
  SessionChartBarItem,
  SparklineGeometry,
  SparklinePoint,
};

export interface PowerStatsViewProps {
  initialData: ReturnType<typeof loadPower>;
  onSelectGame?: (gameId: number) => void;
  onOpenOverlaySettings?: () => void;
}

export type BreakdownPeriodKey = 'today' | 'thisMonth' | 'allTime';
export type ChartGranularity = 'daily' | 'monthly';
export type SessionSortMode = 'recent' | 'energy';
export type ComponentId = 'vga' | 'cpu' | 'monitor' | 'systemBase' | 'fanLed' | 'psuLoss';
export type AnalyticsTabMode = 'games' | 'sessions';

export interface ComponentBreakdownItem {
  id: ComponentId;
  label: string;
  kwh: number;
  costVnd: number;
  percent: number;
  barClass: string;
  textClass: string;
  dotClass: string;
}

export interface ChartBarPoint {
  point: PowerTimeBucketPoint;
  label: string;
  vgaPct: number;
  cpuPct: number;
  monitorPct: number;
  systemBasePct: number;
  fanLedPct: number;
  psuLossPct: number;
  totalHeightPct: number;
}

export function selectGameRankingsForPeriod(
  dashboard:
    | Pick<PowerStatsDashboardData, 'topGames' | 'todayGames' | 'thisMonthGames'>
    | null
    | undefined,
  period: BreakdownPeriodKey,
): GamePowerRankingEntry[] {
  if (!dashboard) return [];
  if (period === 'today') return dashboard.todayGames ?? dashboard.topGames ?? [];
  if (period === 'thisMonth') return dashboard.thisMonthGames ?? dashboard.topGames ?? [];
  return dashboard.topGames ?? [];
}

const EMPTY_PERIOD_SUMMARY: PowerPeriodSummary = {
  totalKwh: 0,
  totalCostVnd: 0,
  vgaKwh: 0,
  cpuKwh: 0,
  monitorKwh: 0,
  systemBaseKwh: 0,
  fanLedKwh: 0,
  psuLossKwh: 0,
  vgaCostVnd: 0,
  cpuCostVnd: 0,
  monitorCostVnd: 0,
  systemBaseCostVnd: 0,
  fanLedCostVnd: 0,
  psuLossCostVnd: 0,
  avgWatts: 0,
  trackedHours: 0,
  gamingKwh: 0,
  idleKwh: 0,
};

const PERIOD_OPTIONS: ReadonlyArray<{ id: BreakdownPeriodKey; label: string }> = [
  { id: 'today', label: 'Hôm nay' },
  { id: 'thisMonth', label: 'Tháng này' },
  { id: 'allTime', label: 'Tất cả' },
];

const INITIAL_ROW_CAP = 8;

export function formatWatts(watts: number | null | undefined): string {
  if (watts == null || !Number.isFinite(watts) || watts < 0) return '0.0 W';
  return watts >= 100 ? `${Math.round(watts)} W` : `${watts.toFixed(1)} W`;
}

export function formatKwh(kwh: number | null | undefined, digits: number = 3): string {
  if (kwh == null || !Number.isFinite(kwh) || kwh < 0) {
    return `${(0).toFixed(digits)} kWh`;
  }
  return `${kwh.toFixed(digits)} kWh`;
}

export function formatVnd(vnd: number | null | undefined): string {
  if (vnd == null || !Number.isFinite(vnd) || vnd < 0) return '0 đ';
  return `${Math.round(vnd).toLocaleString('vi-VN')} đ`;
}

export function formatTrackedHours(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours) || hours <= 0) return '0 phút';
  const totalMinutes = Math.round(hours * 60);
  if (totalMinutes < 60) return `${totalMinutes} phút`;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m === 0 ? `${h} giờ` : `${h}g ${m}p`;
}

const PC_USAGE_PERIODS = [7, 30, 90] as const;
const DAILY_ENERGY_CHART_DAYS = 30;
const PC_USAGE_DAY_KEY = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getDailyPcUsage(
  series: readonly Pick<PowerTimeBucketPoint, 'periodKey' | 'trackedHours'>[],
  days: number,
  today = new Date(),
) {
  const hoursByDay = new Map(series.map(({ periodKey, trackedHours }) => [periodKey, trackedHours]));
  const date = new Date(today);
  date.setHours(12, 0, 0, 0);

  return Array.from({ length: days }, () => {
    const day = PC_USAGE_DAY_KEY.format(date);
    const hours = hoursByDay.get(day) ?? null;
    date.setDate(date.getDate() - 1);
    return { day, hours };
  });
}

export function summarizeDailyRange(
  series: readonly Pick<PowerTimeBucketPoint, 'periodKey' | 'trackedHours' | 'totalKwh' | 'totalCostVnd'>[],
  days: number,
  today = new Date(),
) {
  const byDay = new Map(series.map((point) => [point.periodKey, point]));
  const date = new Date(today);
  date.setHours(12, 0, 0, 0);

  let totalHours = 0;
  let totalKwh = 0;
  let totalCostVnd = 0;
  let activeDays = 0;

  const entries = Array.from({ length: days }, () => {
    const day = PC_USAGE_DAY_KEY.format(date);
    const point = byDay.get(day);
    date.setDate(date.getDate() - 1);
    if (!point) return { day, hours: null, kwh: null, costVnd: null };
    const hours = Number.isFinite(point.trackedHours) && point.trackedHours >= 0 ? point.trackedHours : 0;
    const kwh = Number.isFinite(point.totalKwh) && point.totalKwh >= 0 ? point.totalKwh : 0;
    const costVnd = Number.isFinite(point.totalCostVnd) && point.totalCostVnd >= 0 ? point.totalCostVnd : 0;
    totalHours += hours;
    totalKwh += kwh;
    totalCostVnd += costVnd;
    if (hours > 0 || kwh > 0) activeDays += 1;
    return { day, hours, kwh, costVnd };
  });

  return { entries, totalHours, totalKwh, totalCostVnd, activeDays };
}

function formatPcUsageHours(hours: number | null): string {
  if (hours === null) return 'Chưa có dữ liệu';
  if (hours > 0 && hours < 1 / 60) return 'Dưới 1 phút';
  return formatTrackedHours(hours);
}

export function powerCalendarMonth(year: number, month: number) {
  const first = new Date(year, month, 1, 12);
  const count = new Date(year, month + 1, 0).getDate();
  return {
    offset: (first.getDay() + 6) % 7,
    keys: Array.from({ length: count }, (_, i) =>
      PC_USAGE_DAY_KEY.format(new Date(year, month, i + 1, 12))),
  };
}

export function formatDayKeyLabel(dayKey: string): string {
  const parts = dayKey.split('-');
  if (parts.length !== 3) return dayKey;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function buildDailyPeriodSummary(
  point: PowerTimeBucketPoint | null | undefined,
  rateVndPerKwh: number = 3000,
): PowerPeriodSummary {
  if (!point) return EMPTY_PERIOD_SUMMARY;
  const vgaKwh = Math.max(0, Number.isFinite(point.vgaKwh) ? point.vgaKwh : 0);
  const cpuKwh = Math.max(0, Number.isFinite(point.cpuKwh) ? point.cpuKwh : 0);
  const monitorKwh = Math.max(0, Number.isFinite(point.monitorKwh) ? point.monitorKwh : 0);
  const systemBaseKwh = Math.max(0, Number.isFinite(point.systemBaseKwh ?? 0) ? (point.systemBaseKwh ?? 0) : 0);
  const fanLedKwh = Math.max(0, Number.isFinite(point.fanLedKwh ?? 0) ? (point.fanLedKwh ?? 0) : 0);
  const psuLossKwh = Math.max(0, Number.isFinite(point.psuLossKwh) ? point.psuLossKwh : 0);
  const totalKwh = Math.max(0, Number.isFinite(point.totalKwh) ? point.totalKwh : 0);
  const totalCostVnd = Math.max(0, Number.isFinite(point.totalCostVnd) ? point.totalCostVnd : 0);
  const sumCompKwh = vgaKwh + cpuKwh + monitorKwh + systemBaseKwh + fanLedKwh + psuLossKwh;
  const safeRate = Number.isFinite(rateVndPerKwh) && rateVndPerKwh > 0 ? rateVndPerKwh : 3000;
  const costFor = (kwh: number) =>
    totalCostVnd > 0 && sumCompKwh > 0
      ? (totalCostVnd * kwh) / sumCompKwh
      : kwh * safeRate;

  return {
    totalKwh,
    totalCostVnd,
    vgaKwh,
    cpuKwh,
    monitorKwh,
    systemBaseKwh,
    fanLedKwh,
    psuLossKwh,
    vgaCostVnd: costFor(vgaKwh),
    cpuCostVnd: costFor(cpuKwh),
    monitorCostVnd: costFor(monitorKwh),
    systemBaseCostVnd: costFor(systemBaseKwh),
    fanLedCostVnd: costFor(fanLedKwh),
    psuLossCostVnd: costFor(psuLossKwh),
    avgWatts: Math.max(0, Number.isFinite(point.avgWatts) ? point.avgWatts : 0),
    trackedHours: Math.max(0, Number.isFinite(point.trackedHours) ? point.trackedHours : 0),
    gamingKwh: 0,
    idleKwh: 0,
  };
}

function PowerCalendar({
  series,
  selectedDayKey,
  onSelectDay,
}: {
  series: readonly PowerTimeBucketPoint[];
  selectedDayKey: string | null;
  onSelectDay: (dayKey: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [month, setMonth] = useState<Date | null>(null);
  const [preview, setPreview] = useState('');
  const open = month !== null;
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setMonth(null);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function panel(date: Date) {
    const year = date.getFullYear();
    const index = date.getMonth();
    const { keys, offset } = powerCalendarMonth(year, index);
    const today = PC_USAGE_DAY_KEY.format(new Date());
    const byDay = new Map(series.map(point => [point.periodKey, point]));
    const selected = preview || (selectedDayKey && keys.includes(selectedDayKey) ? selectedDayKey : (keys.includes(today) ? today : [...keys].reverse().find(key => byDay.has(key)) || keys[0]));
    const point = byDay.get(selected);
    function move(delta: number) {
      setPreview('');
      setMonth(new Date(year, index + delta, 1));
    }
    const arrow = 'rounded-md p-2 hover:bg-amd-dark disabled:opacity-30';
    return (
      <section aria-label="Điện năng theo ngày" className="absolute right-0 top-full z-50 mt-2 w-80 rounded-xl border border-amd-border bg-amd-card p-3 text-xs text-amd-text shadow-2xl">
        <div className="mb-2 flex items-center justify-between">
          <button type="button" className={arrow} aria-label="Tháng trước" disabled={!series.length || keys[0] <= series[0].periodKey} onClick={() => move(-1)}><ChevronLeft size={16} /></button>
          <strong>Tháng {index + 1} / {year}</strong>
          <button type="button" className={arrow} aria-label="Tháng sau" disabled={keys[keys.length - 1] >= today} onClick={() => move(1)}><ChevronRight size={16} /></button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center tabular-nums">
          {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(label =>
            <span key={label} className="pb-1 text-amd-muted">{label}</span>)}
          {keys.map((key, i) => (
            <button key={key} type="button" disabled={key > today}
              style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
              aria-label={key.split('-').reverse().join('/')}
              aria-current={key === today ? 'date' : undefined}
              onMouseEnter={() => setPreview(key)} onFocus={() => setPreview(key)}
              onClick={() => {
                onSelectDay(key);
                setPreview('');
                setMonth(null);
              }}
              className={`h-8 rounded-md focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-25 ${
                selected === key ? 'bg-emerald-600 font-bold text-white'
                  : selectedDayKey === key ? 'bg-emerald-500/40 font-bold text-white ring-1 ring-emerald-400'
                  : byDay.has(key) ? 'bg-emerald-500/15 font-bold' : 'text-amd-muted'
              }`}
            >{i + 1}</button>
          ))}
        </div>
        <div aria-live="polite" className="mt-3 rounded-lg bg-amd-dark p-3 tabular-nums">
          <div className="flex justify-between text-amd-muted">
            <span>{selected.split('-').reverse().join('/')}</span>
            {point && <span>Đã đo {formatPcUsageHours(point.trackedHours)}</span>}
          </div>
          <div className="mt-1 flex justify-between text-sm font-bold">
            {point ? <><span>{formatKwh(point.totalKwh)}</span><span>{formatVnd(point.totalCostVnd)}</span></> : 'Chưa có dữ liệu'}
          </div>
        </div>
      </section>
    );
  }

  return (
    <div ref={root} className="relative" onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMonth(null);
    }} onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.stopPropagation();
        setMonth(null);
        trigger.current?.focus();
      }
    }}>
      <button ref={trigger} type="button" aria-expanded={open} title={selectedDayKey ? `Đang xem ${formatDayKeyLabel(selectedDayKey)}` : 'Lịch điện năng theo ngày'}
        aria-label="Lịch điện năng theo ngày"
        className={`flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-semibold transition-colors aria-expanded:bg-emerald-600 aria-expanded:text-white ${
          selectedDayKey
            ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300 [[data-gamevault-theme=\'theme-retro\']_&]:text-emerald-700'
            : 'border-amd-border bg-amd-card text-amd-text hover:border-emerald-500'
        }`}
        onClick={() => {
          setPreview('');
          if (open) {
            setMonth(null);
            return;
          }
          if (selectedDayKey) {
            const [y, m] = selectedDayKey.split('-').map(Number);
            if (Number.isFinite(y) && Number.isFinite(m)) {
              setMonth(new Date(y, m - 1, 1, 12));
              return;
            }
          }
          setMonth(new Date());
        }}>
        <Calendar size={16} />
        {selectedDayKey && <span className="tabular-nums">{formatDayKeyLabel(selectedDayKey)}</span>}
      </button>
      {month && panel(month)}
    </div>
  );
}

function DailyPcUsage({
  series,
  selectedDayKey,
  onSelectDay,
}: {
  series: readonly PowerTimeBucketPoint[];
  selectedDayKey?: string | null;
  onSelectDay?: (dayKey: string) => void;
}) {
  const [days, setDays] = useState<(typeof PC_USAGE_PERIODS)[number]>(30);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const rangeSummary = useMemo(() => summarizeDailyRange(series, days), [series, days]);
  const usage = useMemo(() => [...rangeSummary.entries].reverse(), [rangeSummary.entries]);
  const hasUsage = usage.some(({ hours }) => hours !== null);
  const latestIndex = usage.length - 1;
  const activeDayKey = selectedDayKey ?? selectedDay;
  const selectedDayIndex = usage.findIndex(({ day }) => day === activeDayKey);
  const selectedIndex = selectedDayIndex < 0 ? latestIndex : selectedDayIndex;
  const activeIndex = hoveredIndex ?? selectedIndex;
  const active = usage[activeIndex];
  const axisHours = usage.some(({ hours }) => hours !== null && hours > 24) ? 30 : 24;

  function handleChartKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const targets: Record<string, number> = {
      ArrowLeft: selectedIndex - 1,
      ArrowRight: selectedIndex + 1,
      Home: 0,
      End: latestIndex,
    };
    const target = targets[event.key];
    if (!Number.isInteger(target)) return;

    event.preventDefault();
    const index = Math.min(latestIndex, Math.max(0, target));
    setHoveredIndex(null);
    setSelectedDay(usage[index].day);
    const column = event.currentTarget.children[index] as HTMLButtonElement;
    column.focus();
  }

  return (
    <section aria-labelledby="daily-pc-usage" className="rounded-2xl border border-amd-border bg-amd-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="daily-pc-usage" className="flex items-center gap-2 text-sm font-bold text-amd-text">
            <Clock aria-hidden="true" className="h-4 w-4 text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700" />
            Thời gian dùng PC theo ngày
          </h2>
          <p className="mt-1 text-xs text-amd-muted">
            Thời gian GameVault ghi nhận máy đang bật, kể cả khi để máy rảnh.
          </p>
        </div>
        <div role="group" aria-label="Khoảng thời gian" className="inline-flex rounded-lg border border-amd-border bg-amd-dark p-0.5 text-[11px]">
          {PC_USAGE_PERIODS.map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={days === period}
              onClick={() => {
                setDays(period);
                setHoveredIndex(null);
              }}
              className={`rounded-md px-3 py-1.5 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                days === period ? 'bg-emerald-700 text-white' : 'text-amd-muted hover:text-amd-text'
              }`}
            >
              {period} ngày
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-amd-border/60 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {hasUsage && (
            <>
              <time dateTime={active.day} className="tabular-nums text-amd-muted">
                {activeIndex === latestIndex ? 'Hôm nay' : formatChartPeriodLabel(active.day, 'daily')}
              </time>
              <span className="font-semibold tabular-nums text-amd-text">{formatPcUsageHours(active.hours)}</span>
              {active.kwh !== null && (
                <>
                  <span className="text-amd-muted/60">·</span>
                  <span className="font-mono tabular-nums text-amd-text">{formatKwh(active.kwh, 3)}</span>
                </>
              )}
              {active.costVnd !== null && (
                <>
                  <span className="text-amd-muted/60">·</span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                    {formatVnd(active.costVnd)}
                  </span>
                </>
              )}
            </>
          )}
        </div>
        {hasUsage && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums text-amd-muted">
            <span>Tổng {days} ngày ({rangeSummary.activeDays} ngày đo):</span>
            <span className="font-semibold text-amd-text">{formatTrackedHours(rangeSummary.totalHours)}</span>
            <span className="text-amd-muted/60">·</span>
            <span className="font-mono text-amd-text">{formatKwh(rangeSummary.totalKwh, 3)}</span>
            <span className="text-amd-muted/60">·</span>
            <span className="font-mono font-bold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
              {formatVnd(rangeSummary.totalCostVnd)}
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-y-2">
        <div aria-hidden="true" className="flex h-32 flex-col justify-between pr-2 text-right text-[10px] leading-none tabular-nums text-amd-muted">
          <span>{axisHours}h</span>
          <span>{axisHours / 2}h</span>
          <span>0h</span>
        </div>
        <div className="relative h-32 min-w-0">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex flex-col justify-between">
            <div className="border-t border-amd-border/70" />
            <div className="border-t border-dashed border-amd-border/70" />
            <div className="border-t border-amd-border" />
          </div>
          {hasUsage ? (
            <div
              role="group"
              aria-label="Biểu đồ giờ dùng PC. Dùng phím mũi tên trái và phải để chọn ngày."
              className="absolute inset-0 flex"
              onPointerLeave={() => setHoveredIndex(null)}
              onKeyDown={handleChartKeyDown}
            >
              {usage.map(({ day, hours, kwh, costVnd }, index) => (
                <button
                  key={day}
                  type="button"
                  tabIndex={index === selectedIndex ? 0 : -1}
                  aria-label={
                    kwh !== null && costVnd !== null
                      ? `${day}, ${formatPcUsageHours(hours)}, ${formatKwh(kwh, 3)}, ${formatVnd(costVnd)}`
                      : `${day}, ${formatPcUsageHours(hours)}`
                  }
                  aria-pressed={index === selectedIndex}
                  onPointerEnter={(event) => {
                    if (event.pointerType === 'mouse') setHoveredIndex(index);
                  }}
                  onClick={() => {
                    setSelectedDay(day);
                    onSelectDay?.(day);
                  }}
                  className={`flex h-full min-w-0 flex-1 cursor-pointer items-end justify-center focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-emerald-400 ${index === activeIndex ? 'bg-amd-text/8' : ''}`}
                >
                  {hours !== null && (
                    <span
                      aria-hidden="true"
                      className={`w-[75%] min-w-px max-w-8 rounded-t-sm ${index === activeIndex
                        ? "bg-emerald-400 [[data-gamevault-theme='theme-retro']_&]:bg-emerald-700"
                        : "bg-emerald-500/70 [[data-gamevault-theme='theme-retro']_&]:bg-emerald-700/70"
                      }`}
                      style={{ height: `max(2px, ${(nonNegFinite(hours) / axisHours) * 100}%)` }}
                    />
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p className="absolute inset-0 grid place-items-center px-2 text-center text-xs text-amd-muted">
              Chưa có dữ liệu trong {days} ngày gần đây.
            </p>
          )}
        </div>
        <div aria-hidden="true" className="col-start-2 relative h-4 text-[10px] tabular-nums text-amd-muted">
          {pickXAxisLabelIndices(usage.length, 5).map((index) => (
            <span
              key={usage[index].day}
              className="absolute whitespace-nowrap"
              style={
                index === 0 ? { left: 0 }
                  : index === latestIndex ? { right: 0 }
                    : { left: `${((index + 0.5) / usage.length) * 100}%`, transform: 'translateX(-50%)' }
              }
            >
              {formatChartPeriodLabel(usage[index].day, 'daily')}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

export function formatSessionDuration(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return '< 1 phút';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} phút`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return m === 0 ? `${h}g` : `${h}g ${m}p`;
}

export function getPricingLayerMeta(
  layer: ElectricityPricingConfig['activeLayer'] | LivePowerSnapshot['pricingLayer'] | undefined,
): { label: string; badgeClass: string } {
  switch (layer) {
    case 'user_override':
      return {
        label: 'Giá tự nhập',
        badgeClass:
          "border-amber-500/40 bg-amber-500/15 text-amber-300 [[data-gamevault-theme='theme-retro']_&]:text-amber-700",
      };
    case 'server_default':
      return {
        label: 'Giá Server',
        badgeClass:
          "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700",
      };
    case 'offline_fallback':
    default:
      return {
        label: 'Mặc định Offline',
        badgeClass:
          "border-amd-border bg-amd-dark/70 text-amd-muted [[data-gamevault-theme='theme-retro']_&]:text-zinc-700",
      };
  }
}

export function getPowerSourceLabel(source: PowerSensorSource | undefined): string {
  switch (source) {
    case 'nvml':
      return 'NVML';
    case 'nvidia_smi':
      return 'nvidia-smi';
    case 'adlx':
      return 'AMD ADL/ADLX';
    case 'igcl':
      return 'Intel IGCL';
    case 'hwinfo':
      return 'HWiNFO SHM';
    case 'lhm_wmi':
      return 'LHM WMI';
    case 'acpi_battery':
      return 'ACPI Battery';
    case 'estimated':
      return 'Ước tính TDP/Load';
    case 'manual':
      return 'Nhập tay';
    case 'cloud_cache':
      return 'Cloud Cache';
    case 'preset':
      return 'Preset';
    case 'heuristic':
      return 'Ước tính kích thước';
    case 'unavailable':
    default:
      return 'Chưa có cảm biến';
  }
}

function nonNegFinite(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Computes component breakdown items with rounded percentages that sum cleanly
 * to 100.0% when `totalKwh > 0` (using largest-remainder reconciliation).
 */
export function computeComponentBreakdown(summary: PowerPeriodSummary): ComponentBreakdownItem[] {
  const safeVga = nonNegFinite(summary.vgaKwh);
  const safeCpu = nonNegFinite(summary.cpuKwh);
  const safeMon = nonNegFinite(summary.monitorKwh);
  const safeSysBase = nonNegFinite(summary.systemBaseKwh);
  const safeFanLed = nonNegFinite(summary.fanLedKwh);
  const safePsu = nonNegFinite(summary.psuLossKwh);
  const componentSum = safeVga + safeCpu + safeMon + safeSysBase + safeFanLed + safePsu;
  const total = Math.max(componentSum, nonNegFinite(summary.totalKwh));

  const rawItems: Array<Omit<ComponentBreakdownItem, 'percent'>> = [
    {
      id: 'vga',
      label: 'VGA (Card đồ họa)',
      kwh: safeVga,
      costVnd: nonNegFinite(summary.vgaCostVnd),
      barClass: 'bg-rose-500',
      textClass: "text-rose-400 [[data-gamevault-theme='theme-retro']_&]:text-rose-700",
      dotClass: 'bg-rose-500',
    },
    {
      id: 'cpu',
      label: 'CPU (Vi xử lý)',
      kwh: safeCpu,
      costVnd: nonNegFinite(summary.cpuCostVnd),
      barClass: 'bg-cyan-400',
      textClass: "text-cyan-300 [[data-gamevault-theme='theme-retro']_&]:text-cyan-700",
      dotClass: 'bg-cyan-400',
    },
    {
      id: 'monitor',
      label: 'Màn hình (AC)',
      kwh: safeMon,
      costVnd: nonNegFinite(summary.monitorCostVnd),
      barClass: 'bg-indigo-400',
      textClass: "text-indigo-300 [[data-gamevault-theme='theme-retro']_&]:text-indigo-700",
      dotClass: 'bg-indigo-400',
    },
  ];

  if (safeSysBase > 0.000001) {
    rawItems.push({
      id: 'systemBase',
      label: 'Nền hệ thống (Main/RAM/SSD)',
      kwh: safeSysBase,
      costVnd: nonNegFinite(summary.systemBaseCostVnd),
      barClass: 'bg-teal-500',
      textClass: "text-teal-300 [[data-gamevault-theme='theme-retro']_&]:text-teal-700",
      dotClass: 'bg-teal-500',
    });
  }

  if (safeFanLed > 0.000001) {
    rawItems.push({
      id: 'fanLed',
      label: 'LED quạt tản',
      kwh: safeFanLed,
      costVnd: nonNegFinite(summary.fanLedCostVnd),
      barClass: 'bg-purple-500',
      textClass: "text-purple-300 [[data-gamevault-theme='theme-retro']_&]:text-purple-700",
      dotClass: 'bg-purple-500',
    });
  }

  if (safePsu > 0.000001) {
    rawItems.push({
      id: 'psuLoss',
      label: 'Hao hụt PSU',
      kwh: safePsu,
      costVnd: nonNegFinite(summary.psuLossCostVnd),
      barClass: 'bg-amber-400',
      textClass: "text-amber-300 [[data-gamevault-theme='theme-retro']_&]:text-amber-700",
      dotClass: 'bg-amber-400',
    });
  }

  if (total <= 0) {
    return rawItems.map((item) => ({ ...item, percent: 0 }));
  }

  // Largest-remainder rounding to 0.1% precision so percentages sum cleanly to 100.0%
  const scaled = rawItems.map((item, index) => {
    const exactTenths = (item.kwh / total) * 1000;
    const floored = Math.floor(exactTenths);
    return { index, floored, remainder: exactTenths - floored };
  });
  let remainingTenths = 1000 - scaled.reduce((acc, s) => acc + s.floored, 0);
  const byRemainder = [...scaled].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < byRemainder.length && remainingTenths > 0; i++) {
    byRemainder[i].floored += 1;
    remainingTenths -= 1;
  }

  return rawItems.map((item, idx) => ({
    ...item,
    percent: (scaled[idx]?.floored ?? 0) / 10,
  }));
}

export function formatChartPeriodLabel(periodKey: string, granularity: ChartGranularity): string {
  if (!periodKey) return '';
  if (granularity === 'monthly') {
    const [year, month] = periodKey.split('-');
    const monthNum = Number(month);
    if (
      year &&
      month &&
      Number.isInteger(monthNum) &&
      monthNum >= 1 &&
      monthNum <= 12
    ) {
      return `T${monthNum}/${year.slice(2)}`;
    }
    return periodKey;
  }
  const parts = periodKey.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}`;
  }
  return periodKey;
}

export function computeChartBars(
  series: PowerTimeBucketPoint[],
  granularity: ChartGranularity,
): { maxKwh: number; bars: ChartBarPoint[] } {
  const ordered = [...series].sort((a, b) => a.periodKey.localeCompare(b.periodKey));
  const maxKwh = ordered.reduce((max, p) => Math.max(max, nonNegFinite(p.totalKwh)), 0);

  const bars: ChartBarPoint[] = ordered.map((point) => {
    const total = nonNegFinite(point.totalKwh);
    const vga = nonNegFinite(point.vgaKwh);
    const cpu = nonNegFinite(point.cpuKwh);
    const monitor = nonNegFinite(point.monitorKwh);
    const systemBase = nonNegFinite(point.systemBaseKwh);
    const fanLed = nonNegFinite(point.fanLedKwh);
    const psuLoss = nonNegFinite(point.psuLossKwh);
    const denom = Math.max(total, vga + cpu + monitor + systemBase + psuLoss + fanLed);

    return {
      point,
      label: formatChartPeriodLabel(point.periodKey, granularity),
      vgaPct: denom > 0 ? (vga / denom) * 100 : 0,
      cpuPct: denom > 0 ? (cpu / denom) * 100 : 0,
      monitorPct: denom > 0 ? (monitor / denom) * 100 : 0,
      systemBasePct: denom > 0 ? (systemBase / denom) * 100 : 0,
      fanLedPct: denom > 0 ? (fanLed / denom) * 100 : 0,
      psuLossPct: denom > 0 ? (psuLoss / denom) * 100 : 0,
      totalHeightPct: maxKwh > 0 ? Math.max(total > 0 ? 4 : 0, (total / maxKwh) * 100) : 0,
    };
  });

  return { maxKwh, bars };
}

function formatDateTimeShort(iso: string | null): string {
  if (!iso) return 'Đang chạy';
  try {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  } catch {}
  return iso.slice(0, 16).replace('T', ' ');
}

function formatTimeHms(iso: string | null): string {
  if (!iso) return '--:--:--';
  try {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }
  } catch {}
  return iso.slice(11, 19) || iso;
}

function formatNiceAxisTick(val: number, niceMax: number): string {
  if (niceMax < 0.1) return val.toFixed(3);
  if (niceMax < 1) return val.toFixed(2);
  if (niceMax < 10) return Number.isInteger(val) ? val.toFixed(0) : val.toFixed(1);
  return Math.round(val).toString();
}

function getShortComponentName(id: ComponentId): string {
  switch (id) {
    case 'vga':
      return 'VGA';
    case 'cpu':
      return 'CPU';
    case 'monitor':
      return 'Màn hình';
    case 'systemBase':
      return 'Hệ thống';
    case 'fanLed':
      return 'LED quạt';
    case 'psuLoss':
      return 'PSU';
  }
}

function getDeviceFormFactorLabel(formFactor: DeviceFormFactor | undefined): string {
  switch (formFactor) {
    case 'desktop':
      return 'Desktop';
    case 'laptop':
      return 'Laptop';
    case 'mini_pc':
      return 'Mini-PC / AIO';
    case 'handheld':
      return 'Handheld';
    case 'unknown':
    default:
      return 'Chưa rõ';
  }
}

function getDisplayStateLabel(state: LivePowerSnapshot['monitorDisplayState'] | undefined): string {
  if (state === 'off' || state === 'standby') return 'Đang tắt (0W)';
  if (state === 'dimmed') return 'Giảm sáng';
  return 'Đang bật';
}

export const PowerStatsView: React.FC<PowerStatsViewProps> = ({
  initialData,
  onSelectGame,
  onOpenOverlaySettings,
}) => {
  const [snapshot, stats] = React.use(initialData);
  const [live, setLive] = useState<LivePowerSnapshot | null>(snapshot ?? null);
  const [liveHistory, setLiveHistory] = useState<LiveWattsSample[]>(() =>
    snapshot ? appendLiveWattsSample([], snapshot, 60) : []);
  const [dashboard, setDashboard] = useState<PowerStatsDashboardData | null>(stats ?? null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [powerTab, setPowerTab] = useState<'overview' | 'components'>('overview');
  const [hardwareRefreshVersion, setHardwareRefreshVersion] = useState(0);

  const [breakdownPeriod, setBreakdownPeriod] = useState<BreakdownPeriodKey>('today');
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);
  const [chartGranularity, setChartGranularity] = useState<ChartGranularity>('daily');

  // Sparkline interaction & measurement
  const sparkContainerRef = useRef<HTMLDivElement | null>(null);
  const [sparkWidth, setSparkWidth] = useState<number>(360);
  const [hoveredSparkIdx, setHoveredSparkIdx] = useState<number | null>(null);

  // Component donut + rows interaction
  const [hoveredComponentId, setHoveredComponentId] = useState<ComponentId | null>(null);
  const [pinnedComponentId, setPinnedComponentId] = useState<ComponentId | null>(null);

  // 24/7 Trend bar chart interaction & measurement
  const barChartContainerRef = useRef<HTMLDivElement | null>(null);
  const [barPlotWidth, setBarPlotWidth] = useState<number>(560);
  const [hoveredBarKey, setHoveredBarKey] = useState<string | null>(null);
  const [pinnedBarKey, setPinnedBarKey] = useState<string | null>(null);

  // Band 4: Unified Games & Sessions analytics
  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTabMode>('games');
  const [sessionSort, setSessionSort] = useState<SessionSortMode>('recent');
  const [showAllRows, setShowAllRows] = useState<boolean>(false);
  const [hoveredGameId, setHoveredGameId] = useState<number | null>(null);
  const [pinnedGameId, setPinnedGameId] = useState<number | null>(null);
  const [hoveredSessionId, setHoveredSessionId] = useState<number | null>(null);
  const [pinnedSessionId, setPinnedSessionId] = useState<number | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const fetchAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [snap, stats] = await loadPower(window.electronAPI);
      if (snap) {
        setLive(snap);
        setLiveHistory((prev) => appendLiveWattsSample(prev, snap, 60));
      }
      if (stats) setDashboard(stats);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const unsub = window.electronAPI?.onPowerSnapshot?.((snap) => {
      setLive(snap);
      setLiveHistory((prev) => appendLiveWattsSample(prev, snap, 60));
    });
    const statsTimer = window.setInterval(() => {
      void window.electronAPI
        ?.getPowerStats?.(POWER_DASHBOARD_OPTIONS)
        .then((stats) => {
          if (stats) setDashboard(stats);
        })
        .catch(() => {});
    }, 15_000);

    return () => {
      unsub?.();
      window.clearInterval(statsTimer);
    };
  }, []);

  const hasRenderableData = Boolean(live || dashboard);
  const trendSeriesLength =
    chartGranularity === 'monthly'
      ? dashboard?.monthlySeries?.length ?? 0
      : dashboard?.dailySeries?.length ?? 0;
  const hasTrendBars = trendSeriesLength > 0;

  // Measure SVG container widths via ResizeObserver for crisp unstretched graphics
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observers: ResizeObserver[] = [];

    if (sparkContainerRef.current) {
      const el = sparkContainerRef.current;
      const update = () => {
        const w = Math.floor(el.getBoundingClientRect().width);
        if (w > 60) setSparkWidth(w);
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      observers.push(ro);
    }

    if (barChartContainerRef.current) {
      const el = barChartContainerRef.current;
      const update = () => {
        const w = Math.floor(el.getBoundingClientRect().width);
        if (w > 100) setBarPlotWidth(w);
      };
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      observers.push(ro);
    }

    return () => {
      observers.forEach((ro) => ro.disconnect());
    };
  }, [hasRenderableData, chartGranularity, hasTrendBars, powerTab]);

  const markImageFailed = useCallback((url: string) => {
    setFailedImages((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  }, []);

  const effectiveRate = live?.rateVndPerKwh ?? 3000;

  const handleSelectDay = useCallback((dayKey: string | null) => {
    const todayKey = PC_USAGE_DAY_KEY.format(new Date());
    if (!dayKey || dayKey === todayKey) {
      setSelectedDayKey(null);
      setBreakdownPeriod('today');
      return;
    }
    setSelectedDayKey(dayKey);
  }, []);

  const periodLabel = useMemo(
    () =>
      selectedDayKey
        ? formatDayKeyLabel(selectedDayKey)
        : (PERIOD_OPTIONS.find((p) => p.id === breakdownPeriod)?.label ?? 'Hôm nay'),
    [selectedDayKey, breakdownPeriod],
  );

  const todaySummary = dashboard?.today ?? EMPTY_PERIOD_SUMMARY;
  const monthSummary = dashboard?.thisMonth ?? EMPTY_PERIOD_SUMMARY;
  const allTimeSummary = dashboard?.allTime ?? EMPTY_PERIOD_SUMMARY;

  const selectedDayPoint = useMemo(
    () =>
      selectedDayKey
        ? dashboard?.dailySeries?.find((point) => point.periodKey === selectedDayKey) ?? null
        : null,
    [dashboard?.dailySeries, selectedDayKey],
  );

  const selectedSummary = useMemo(() => {
    if (selectedDayKey) {
      return buildDailyPeriodSummary(selectedDayPoint, effectiveRate);
    }
    if (breakdownPeriod === 'thisMonth') return monthSummary;
    if (breakdownPeriod === 'allTime') return allTimeSummary;
    return todaySummary;
  }, [selectedDayKey, selectedDayPoint, effectiveRate, breakdownPeriod, todaySummary, monthSummary, allTimeSummary]);

  const breakdownItems = useMemo(
    () => computeComponentBreakdown(selectedSummary),
    [selectedSummary],
  );

  const systemBaseActive = Boolean(live && (live.systemBaseWatts ?? 0) > 0.05);
  const showSystemBaseRow = systemBaseActive || (selectedSummary.systemBaseKwh ?? 0) > 0.000001;
  const fanLedActive = Boolean(live && (live.fanLedWatts ?? 0) > 0.05);
  const showFanLedRow = fanLedActive || (selectedSummary.fanLedKwh ?? 0) > 0.000001;
  const psuLossActive = Boolean(live && live.psuEfficiencyApplied < 0.999);
  const showPsuRow = psuLossActive || selectedSummary.psuLossKwh > 0.000001;

  const displayComponentRows = useMemo<ComponentBreakdownItem[]>(() => {
    const rows = [...breakdownItems];
    if (showSystemBaseRow && !rows.some((item) => item.id === 'systemBase')) {
      const sysBaseFallback: ComponentBreakdownItem = {
        id: 'systemBase',
        label: 'Nền hệ thống (Main/RAM/SSD)',
        kwh: 0,
        costVnd: 0,
        percent: 0,
        barClass: 'bg-teal-500',
        textClass: "text-teal-300 [[data-gamevault-theme='theme-retro']_&]:text-teal-700",
        dotClass: 'bg-teal-500',
      };
      const insertIdx = rows.findIndex((item) => item.id === 'fanLed' || item.id === 'psuLoss');
      if (insertIdx >= 0) {
        rows.splice(insertIdx, 0, sysBaseFallback);
      } else {
        rows.push(sysBaseFallback);
      }
    }
    if (showFanLedRow && !rows.some((item) => item.id === 'fanLed')) {
      const fanLedFallback: ComponentBreakdownItem = {
        id: 'fanLed',
        label: 'LED quạt tản',
        kwh: 0,
        costVnd: 0,
        percent: 0,
        barClass: 'bg-purple-500',
        textClass: "text-purple-300 [[data-gamevault-theme='theme-retro']_&]:text-purple-700",
        dotClass: 'bg-purple-500',
      };
      const psuIdx = rows.findIndex((item) => item.id === 'psuLoss');
      if (psuIdx >= 0) {
        rows.splice(psuIdx, 0, fanLedFallback);
      } else {
        rows.push(fanLedFallback);
      }
    }
    if (showPsuRow && !rows.some((item) => item.id === 'psuLoss')) {
      rows.push({
        id: 'psuLoss',
        label: 'Hao hụt PSU',
        kwh: 0,
        costVnd: 0,
        percent: 0,
        barClass: 'bg-amber-400',
        textClass: "text-amber-300 [[data-gamevault-theme='theme-retro']_&]:text-amber-700",
        dotClass: 'bg-amber-400',
      });
    }
    return rows;
  }, [breakdownItems, showSystemBaseRow, showFanLedRow, showPsuRow]);

  const donutSegments = useMemo(
    () => computeDonutSegments(breakdownItems, 52),
    [breakdownItems],
  );

  const validComponentIds = useMemo(
    () => new Set(displayComponentRows.map((r) => r.id)),
    [displayComponentRows],
  );

  const resolvedPinnedComponentId =
    pinnedComponentId && validComponentIds.has(pinnedComponentId) ? pinnedComponentId : null;
  const resolvedHoveredComponentId =
    hoveredComponentId && validComponentIds.has(hoveredComponentId) ? hoveredComponentId : null;
  const activeComponentId: ComponentId =
    resolvedPinnedComponentId ?? resolvedHoveredComponentId ?? 'vga';
  const activeComponentItem =
    displayComponentRows.find((r) => r.id === activeComponentId) ?? displayComponentRows[0];

  const hasExplicitComponentFocus =
    resolvedPinnedComponentId !== null || resolvedHoveredComponentId !== null;

  const sparkGeo = useMemo(
    () => computeSparklineGeometry(liveHistory, sparkWidth, 64, 6),
    [liveHistory, sparkWidth],
  );

  const activeSparkPoint = useMemo(() => {
    if (hoveredSparkIdx === null || sparkGeo.points.length === 0) return null;
    const clampedIdx = Math.max(0, Math.min(sparkGeo.points.length - 1, hoveredSparkIdx));
    return sparkGeo.points[clampedIdx] ?? null;
  }, [hoveredSparkIdx, sparkGeo.points]);

  const chartData = useMemo(() => {
    const series =
      chartGranularity === 'monthly'
        ? dashboard?.monthlySeries ?? []
        : dashboard?.dailySeries?.slice(-DAILY_ENERGY_CHART_DAYS) ?? [];
    return computeChartBars(series, chartGranularity);
  }, [dashboard, chartGranularity]);

  const niceY = useMemo(
    () => computeNiceYAxisTicks(chartData.maxKwh, 5),
    [chartData.maxKwh],
  );

  const hoveredBarIndex = useMemo(
    () =>
      hoveredBarKey
        ? chartData.bars.findIndex((b) => b.point.periodKey === hoveredBarKey)
        : -1,
    [chartData.bars, hoveredBarKey],
  );
  const hoveredBar = hoveredBarIndex >= 0 ? chartData.bars[hoveredBarIndex] : null;

  const pinnedBar = useMemo(
    () =>
      pinnedBarKey
        ? chartData.bars.find((b) => b.point.periodKey === pinnedBarKey) ?? null
        : null,
    [chartData.bars, pinnedBarKey],
  );
  const inspectorBar = pinnedBar ?? hoveredBar;

  const visibleXIndices = useMemo(
    () =>
      new Set(
        pickXAxisLabelIndices(chartData.bars.length, barPlotWidth < 440 ? 5 : 7),
      ),
    [chartData.bars.length, barPlotWidth],
  );

  const hasAnySystemBaseInTrend = useMemo(
    () => chartData.bars.some((b) => b.systemBasePct > 0) || systemBaseActive,
    [chartData.bars, systemBaseActive],
  );

  const hasAnyFanLedInTrend = useMemo(
    () => chartData.bars.some((b) => b.fanLedPct > 0) || fanLedActive,
    [chartData.bars, fanLedActive],
  );

  const hasAnyPsuInTrend = useMemo(
    () => chartData.bars.some((b) => b.psuLossPct > 0) || psuLossActive,
    [chartData.bars, psuLossActive],
  );

  const periodGameRankings = useMemo(
    () => selectGameRankingsForPeriod(dashboard, breakdownPeriod),
    [dashboard, breakdownPeriod],
  );

  const gameChartItems = useMemo(
    () => computeGameChartItems(periodGameRankings, 'kwh'),
    [periodGameRankings],
  );

  const sessionChartItems = useMemo(
    () => computeSessionChartItems(dashboard?.recentSessions ?? [], sessionSort),
    [dashboard?.recentSessions, sessionSort],
  );

  const visibleGameItems = showAllRows
    ? gameChartItems
    : gameChartItems.slice(0, INITIAL_ROW_CAP);
  const visibleSessionItems = showAllRows
    ? sessionChartItems
    : sessionChartItems.slice(0, INITIAL_ROW_CAP);

  const pinnedGameItem = useMemo(
    () =>
      pinnedGameId !== null
        ? gameChartItems.find((item) => item.entry.gameId === pinnedGameId) ?? null
        : null,
    [gameChartItems, pinnedGameId],
  );
  const hoveredGameItem = useMemo(
    () =>
      hoveredGameId !== null
        ? gameChartItems.find((item) => item.entry.gameId === hoveredGameId) ?? null
        : null,
    [gameChartItems, hoveredGameId],
  );
  const activeGameItem = pinnedGameItem ?? hoveredGameItem ?? gameChartItems[0] ?? null;

  const pinnedSessionItem = useMemo(
    () =>
      pinnedSessionId !== null
        ? sessionChartItems.find((item) => item.session.sessionId === pinnedSessionId) ?? null
        : null,
    [sessionChartItems, pinnedSessionId],
  );
  const hoveredSessionItem = useMemo(
    () =>
      hoveredSessionId !== null
        ? sessionChartItems.find((item) => item.session.sessionId === hoveredSessionId) ?? null
        : null,
    [sessionChartItems, hoveredSessionId],
  );
  const activeSessionItem =
    pinnedSessionItem ?? hoveredSessionItem ?? sessionChartItems[0] ?? null;

  const pricingMeta = getPricingLayerMeta(live?.pricingLayer);

  // Gaming vs Idle split bar math
  const gamingKwh = Math.max(0, selectedSummary.gamingKwh || 0);
  const idleKwh = Math.max(0, selectedSummary.idleKwh || 0);
  const activitySplitTotal = gamingKwh + idleKwh;
  const gamingSplitPct =
    activitySplitTotal > 0 ? Math.min(100, Math.max(0, (gamingKwh / activitySplitTotal) * 100)) : 0;
  const idleSplitPct = activitySplitTotal > 0 ? Math.max(0, 100 - gamingSplitPct) : 0;

  // Sparkline mouse/keyboard handlers
  const handleSparkPointerMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (sparkGeo.points.length === 0) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const relX = ((e.clientX - rect.left) / rect.width) * sparkGeo.width;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < sparkGeo.points.length; i += 1) {
        const dist = Math.abs(sparkGeo.points[i].x - relX);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      setHoveredSparkIdx(bestIdx);
    },
    [sparkGeo.points, sparkGeo.width],
  );

  const handleSparkKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (sparkGeo.points.length === 0) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setHoveredSparkIdx((prev) => {
          const cur = prev ?? sparkGeo.points.length - 1;
          return Math.max(0, cur - 1);
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setHoveredSparkIdx((prev) => {
          const cur = prev ?? sparkGeo.points.length - 1;
          return Math.min(sparkGeo.points.length - 1, cur + 1);
        });
      }
    },
    [sparkGeo.points.length],
  );

  const canNavigateActiveGame = Boolean(
    live?.activeGameId && live.activeGameId > 0 && onSelectGame,
  );

  // Trend chart SVG geometry
  const barSvgHeight = 234;
  const barPlotTopPad = 24;
  const barPlotBottomPad = 10;
  const barPlotHeight = barSvgHeight - barPlotTopPad - barPlotBottomPad;
  const barCount = chartData.bars.length;
  const barSlotWidth = barCount > 0 ? barPlotWidth / barCount : barPlotWidth;
  const barWidth = Math.max(6, Math.min(34, barSlotWidth * 0.62));
  const reversedNiceTicks = [...niceY.ticks].reverse();
  const hasComponentHistory = dashboard !== null && selectedSummary.trackedHours > 0;
  const componentPower = {
    vga: { watts: live?.gpuWatts, source: live?.gpuSource },
    cpu: { watts: live?.cpuWatts, source: live?.cpuSource },
    monitor: { watts: live?.monitorWatts, source: live?.monitorSource },
    systemBase: { watts: live?.systemBaseWatts, source: live?.systemBaseSource },
    fanLed: { watts: live?.fanLedWatts, source: live?.fanLedSource },
    psuLoss: {
      watts: psuLossActive ? live?.psuLossWatts : undefined,
      source: psuLossActive ? 'estimated' as const : undefined,
    },
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
      {/* BAND 1: Compact Header & Unified Controls */}
      <header className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base font-bold tracking-tight text-amd-text sm:text-lg">
              ĐIỆN NĂNG &amp; CÔNG SUẤT 24/7
            </h1>

            {canNavigateActiveGame && live?.activeGameTitle ? (
              <button
                type="button"
                onClick={() => onSelectGame?.(live.activeGameId!)}
                title={`Mở trang game: ${live.activeGameTitle}`}
                className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                <span className="truncate">Đang chơi: {live.activeGameTitle}</span>
              </button>
            ) : live?.activeGameTitle ? (
              <span
                title={live.activeGameTitle}
                className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                <span className="truncate">Đang chơi: {live.activeGameTitle}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amd-border bg-amd-card px-2.5 py-0.5 text-[11px] font-medium text-amd-muted">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amd-muted/60" />
                <span>Desktop / Idle</span>
              </span>
            )}

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${pricingMeta.badgeClass}`}
              title="Hệ thống giá 2 lớp: Giá tự nhập > Giá Server > Mặc định Offline"
            >
              <span>{pricingMeta.label}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">
                {effectiveRate.toLocaleString('vi-VN')} đ/kWh
              </span>
            </span>
          </div>

          <p className="text-xs text-amd-muted">
            Đo liên tục VGA + CPU + Màn hình
            {systemBaseActive ? ' + Nền hệ thống (Main/RAM/SSD)' : ''}
            {fanLedActive ? ' + LED quạt tản Desktop' : ''}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            className="inline-flex items-center rounded-lg border border-amd-border bg-amd-card p-0.5 text-xs"
            role="group"
            aria-label="Chọn khoảng thời gian thống kê"
          >
            {PERIOD_OPTIONS.map((opt) => {
              const active = !selectedDayKey && breakdownPeriod === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedDayKey(null);
                    setBreakdownPeriod(opt.id);
                    if (chartGranularity === 'daily') setPinnedBarKey(null);
                  }}
                  className={`rounded-md px-2.5 py-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    active
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-amd-muted hover:text-amd-text'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <PowerCalendar
            series={dashboard?.dailySeries ?? []}
            selectedDayKey={selectedDayKey}
            onSelectDay={(key) => {
              handleSelectDay(key);
              if (chartGranularity === 'daily') {
                setPinnedBarKey(key === PC_USAGE_DAY_KEY.format(new Date()) ? null : key);
              }
            }}
          />

          <button
            type="button"
            onClick={() => {
              if (powerTab === 'components') setHardwareRefreshVersion((value) => value + 1);
              void fetchAll();
            }}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-3 py-2 text-xs font-semibold text-amd-text transition-colors hover:bg-amd-card-hover/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${
                refreshing
                  ? "animate-spin text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700"
                  : ''
              }`}
            />
            <span>Làm mới</span>
          </button>

          {onOpenOverlaySettings && (
            <button
              type="button"
              onClick={onOpenOverlaySettings}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-bold text-emerald-300 transition-colors hover:bg-emerald-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>Cài đặt Overlay &amp; Giá điện</span>
            </button>
          )}
        </div>
      </header>

      <div role="group" aria-label="Chế độ xem điện năng" className="flex items-end gap-4 border-b border-amd-border">
        {([
          { id: 'overview', label: 'Tổng quan', Icon: LayoutDashboard },
          { id: 'components', label: 'Linh kiện', Icon: Component },
        ] as const).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={powerTab === id}
            onClick={() => setPowerTab(id)}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-1.5 pb-2.5 pt-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 ${
              powerTab === id
                ? "border-emerald-400 text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700"
                : 'border-transparent text-amd-muted hover:text-amd-text'
            }`}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {powerTab === 'components' ? (
        <PowerComponentsView
          period={periodLabel}
          refreshVersion={hardwareRefreshVersion}
          selectedDayKey={selectedDayKey}
          onClearDay={() => handleSelectDay(null)}
          hasHistory={hasComponentHistory}
          rows={displayComponentRows.map((item) => {
            const { watts, source } = componentPower[item.id];
            const hasReading = watts != null && source != null && source !== 'unavailable';
            let sourceLabel = null;
            if (hasReading) {
              if (item.id === 'psuLoss') sourceLabel = 'Theo hiệu suất PSU';
              else if (source === 'estimated') sourceLabel = 'Ước tính';
              else if (source === 'preset') sourceLabel = 'Theo mẫu';
              else sourceLabel = getPowerSourceLabel(source);
            }
            return {
              id: item.id,
              label: item.label,
              dotClass: item.dotClass,
              liveWatts: hasReading ? formatWatts(watts) : null,
              sourceLabel,
              energy: hasComponentHistory ? formatKwh(item.kwh, 4) : null,
              cost: hasComponentHistory ? formatVnd(item.costVnd) : null,
              percent: item.percent,
            };
          })}
        />
      ) : !hasRenderableData ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-amd-border bg-amd-card px-6 py-12 text-center">
          <Zap className="h-8 w-8 text-amd-muted" aria-hidden="true" />
          <h2 className="text-sm font-bold text-amd-text">Không thể tải dữ liệu điện năng</h2>
          <p className="text-xs text-amd-muted">Chưa nhận được phản hồi từ bộ đo công suất. Dùng nút Làm mới để thử lại.</p>
        </div>
      ) : (
      <div className="space-y-5">
      {/* BAND 2: Core KPI Summary Strip (1 Unified Card, 4 Metrics) */}
      <section className="gv-power-summary rounded-2xl border border-amd-border bg-amd-card">
        <div className="grid grid-cols-2 lg:grid-cols-4">
          {/* KPI 1: Live Power */}
          <div className="min-w-0 p-4">
            <div className="text-[11px] font-semibold text-amd-muted">
              <Zap aria-hidden="true" className="gv-power-icon hidden" />Công suất trực tiếp
            </div>
            <div className="mt-1 font-mono text-2xl font-black tabular-nums text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
              {formatWatts(live?.totalWatts)}
            </div>
            <div className="mt-1 truncate text-[11px] text-amd-muted" title={live?.activeSessionId != null ? `Phiên: ${formatKwh(live.sessionKwh, 4)} · ${formatVnd(live.sessionCostVnd)}` : `Hôm nay: ${formatVnd(live?.todayCostVnd)}`}>
              <span className="font-mono tabular-nums text-amd-text">
                {formatVnd(live?.hourlyCostVnd)}/h
              </span>
              <span className="mx-1.5">·</span>
              {live?.activeSessionId != null ? (
                <span>
                  Phiên:{' '}
                  <span className="font-mono tabular-nums text-amd-text">
                    {formatKwh(live.sessionKwh, 4)}
                  </span>{' '}
                  ·{' '}
                  <span className="font-mono tabular-nums text-amd-text">
                    {formatVnd(live.sessionCostVnd)}
                  </span>
                </span>
              ) : (
                <span>
                  Hôm nay:{' '}
                  <span className="font-mono tabular-nums text-amd-text">
                    {formatVnd(live?.todayCostVnd)}
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* KPI 2: Period Total kWh */}
          <div className="min-w-0 border-l border-amd-border/60 p-4">
            <div className="text-[11px] font-semibold text-amd-muted">
              <Activity aria-hidden="true" className="gv-power-icon hidden" />Tổng tiêu thụ ({periodLabel})
            </div>
            <div className="mt-1 font-mono text-2xl font-black tabular-nums text-amd-text">
              {formatKwh(selectedSummary.totalKwh, 3)}
            </div>
            <div className="mt-1 truncate text-[11px] text-amd-muted">
              TB{' '}
              <span className="font-mono tabular-nums text-amd-text">
                {formatWatts(selectedSummary.avgWatts)}
              </span>
              <span className="mx-1.5">·</span>
              <span className="font-mono tabular-nums text-amd-text">
                {formatTrackedHours(selectedSummary.trackedHours)}
              </span>
            </div>
          </div>

          {/* KPI 3: Period Cost */}
          <div className="min-w-0 border-t border-amd-border/60 p-4 lg:border-l lg:border-t-0">
            <div className="text-[11px] font-semibold text-amd-muted">
              <Coins aria-hidden="true" className="gv-power-icon hidden" />Chi phí điện ({periodLabel})
            </div>
            <div className="mt-1 font-mono text-2xl font-black tabular-nums text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
              {formatVnd(selectedSummary.totalCostVnd)}
            </div>
            <div className="mt-1 truncate text-[11px] text-amd-muted">
              {!selectedDayKey && breakdownPeriod === 'today' ? (
                <span>
                  Hôm nay live:{' '}
                  <span className="font-mono tabular-nums text-amd-text">
                    {formatKwh(live?.todayKwh, 3)}
                  </span>
                </span>
              ) : (
                <span>
                  Đơn giá:{' '}
                  <span className="font-mono tabular-nums text-amd-text">
                    {effectiveRate.toLocaleString('vi-VN')} đ/kWh
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* KPI 4: Gaming vs Idle Split */}
          <div className="min-w-0 border-l border-t border-amd-border/60 p-4 lg:border-t-0">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-amd-muted">
              <span><Gamepad2 aria-hidden="true" className="gv-power-icon hidden" />Gaming vs Idle ({periodLabel})</span>
              {activitySplitTotal > 0 && (
                <span className="font-mono tabular-nums text-amd-text">
                  {Math.round(gamingSplitPct)}% / {Math.round(idleSplitPct)}%
                </span>
              )}
            </div>
            <div className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-amd-dark">
              {activitySplitTotal > 0 ? (
                <>
                  {gamingSplitPct > 0 && (
                    <div
                      className="h-full bg-rose-500 transition-all duration-300"
                      style={{ width: `${gamingSplitPct}%` }}
                    />
                  )}
                  {idleSplitPct > 0 && (
                    <div
                      className="h-full bg-sky-400 transition-all duration-300"
                      style={{ width: `${idleSplitPct}%` }}
                    />
                  )}
                </>
              ) : (
                <div className="h-full w-full bg-amd-border/40" />
              )}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-amd-muted">
              {selectedDayKey && activitySplitTotal <= 0 ? (
                <span>Chưa lưu tách Gaming / Idle cho từng ngày.</span>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-rose-500" />
                    Chơi game{' '}
                    <span className="font-mono font-semibold tabular-nums text-rose-400 [[data-gamevault-theme='theme-retro']_&]:text-rose-700">
                      {formatKwh(gamingKwh, 3)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-sky-400" />
                    Idle{' '}
                    <span className="font-mono font-semibold tabular-nums text-sky-400 [[data-gamevault-theme='theme-retro']_&]:text-sky-700">
                      {formatKwh(idleKwh, 3)}
                    </span>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      <DailyPcUsage
        series={dashboard?.dailySeries ?? []}
        selectedDayKey={selectedDayKey}
        onSelectDay={(day) => {
          handleSelectDay(day);
          if (chartGranularity === 'daily') {
            setPinnedBarKey(day === PC_USAGE_DAY_KEY.format(new Date()) ? null : day);
          }
        }}
      />

      {/* BAND 3: Primary Interactive Charts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left (lg:col-span-5): Live Waveform + Interactive Component Donut + Component Inspector */}
        <section className="flex flex-col justify-between gap-4 rounded-2xl border border-amd-border bg-amd-card p-4 lg:col-span-5">
          {/* Sub-zone 1: Live Power Waveform Sparkline */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <h2 className="text-xs font-bold uppercase tracking-wider text-amd-text">
                  Nhịp công suất trực tiếp
                </h2>
              </div>
              <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                <span className="font-bold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                  {formatWatts(live?.totalWatts)}
                </span>
                <span className="text-amd-muted">·</span>
                <span className="text-amd-muted">{formatVnd(live?.hourlyCostVnd)}/h</span>
              </div>
            </div>

            <div
              ref={sparkContainerRef}
              tabIndex={0}
              role="region"
              aria-label={
                activeSparkPoint
                  ? `Mẫu công suất lúc ${formatTimeHms(activeSparkPoint.sample.timestamp)}: ${formatWatts(activeSparkPoint.sample.totalWatts)}`
                  : `Biểu đồ sóng công suất trực tiếp, hiện tại ${formatWatts(live?.totalWatts)}`
              }
              onMouseMove={handleSparkPointerMove}
              onMouseLeave={() => setHoveredSparkIdx(null)}
              onFocus={() => {
                if (sparkGeo.points.length > 0 && hoveredSparkIdx === null) {
                  setHoveredSparkIdx(sparkGeo.points.length - 1);
                }
              }}
              onBlur={() => setHoveredSparkIdx(null)}
              onKeyDown={handleSparkKeyDown}
              className="relative h-16 w-full rounded-xl border border-amd-border/60 bg-amd-dark/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <svg
                width={sparkGeo.width}
                height={sparkGeo.height}
                viewBox={`0 0 ${sparkGeo.width} ${sparkGeo.height}`}
                className="block h-16 w-full"
              >
                <defs>
                  <linearGradient id="gv-power-spark-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={POWER_CHART_COLORS.total} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={POWER_CHART_COLORS.total} stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {/* Baseline */}
                <line
                  x1={sparkGeo.padding}
                  y1={sparkGeo.baselineY}
                  x2={sparkGeo.width - sparkGeo.padding}
                  y2={sparkGeo.baselineY}
                  stroke="currentColor"
                  strokeOpacity="0.35"
                  strokeWidth="1"
                  className="text-amd-border"
                />

                {sparkGeo.points.length > 0 && (
                  <>
                    {/* Average dashed reference */}
                    <line
                      x1={sparkGeo.padding}
                      y1={sparkGeo.avgY}
                      x2={sparkGeo.width - sparkGeo.padding}
                      y2={sparkGeo.avgY}
                      stroke={POWER_CHART_COLORS.total}
                      strokeOpacity="0.35"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                    <path d={sparkGeo.areaPath} fill="url(#gv-power-spark-fill)" />
                    <path
                      d={sparkGeo.linePath}
                      fill="none"
                      stroke={POWER_CHART_COLORS.total}
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />

                    {/* Single-point or latest point dot */}
                    {sparkGeo.points.length === 1 && (
                      <circle
                        cx={sparkGeo.points[0].x}
                        cy={sparkGeo.points[0].y}
                        r={3.5}
                        fill={POWER_CHART_COLORS.total}
                      />
                    )}

                    {/* Active hovered/focused marker */}
                    {activeSparkPoint ? (
                      <>
                        <line
                          x1={activeSparkPoint.x}
                          y1={sparkGeo.padding}
                          x2={activeSparkPoint.x}
                          y2={sparkGeo.baselineY}
                          stroke={POWER_CHART_COLORS.total}
                          strokeOpacity="0.55"
                          strokeDasharray="2 2"
                          strokeWidth="1"
                        />
                        <circle
                          cx={activeSparkPoint.x}
                          cy={activeSparkPoint.y}
                          r={4}
                          fill={POWER_CHART_COLORS.total}
                          stroke="var(--gv-app-surface, #161821)"
                          strokeWidth="1.5"
                        />
                      </>
                    ) : (
                      sparkGeo.points.length > 1 && (
                        <circle
                          cx={sparkGeo.points[sparkGeo.points.length - 1].x}
                          cy={sparkGeo.points[sparkGeo.points.length - 1].y}
                          r={3}
                          fill={POWER_CHART_COLORS.total}
                        />
                      )
                    )}
                  </>
                )}
              </svg>

              {sparkGeo.points.length === 0 && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-amd-muted">
                  Đang chờ mẫu trực tiếp...
                </div>
              )}
            </div>

            {/* Sparkline sample readout */}
            <div className="h-[46px] text-[11px] text-amd-muted">
              {activeSparkPoint ? (
                <div className="flex h-full flex-col justify-center gap-0.5 rounded-lg border border-amd-border/60 bg-amd-dark/60 px-2.5 py-1">
                  <div className="flex flex-nowrap items-center justify-between gap-2 overflow-hidden">
                    <span className="shrink-0 font-mono tabular-nums text-amd-text">
                      {formatTimeHms(activeSparkPoint.sample.timestamp)} ·{' '}
                      <strong className="text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                        {formatWatts(activeSparkPoint.sample.totalWatts)}
                      </strong>
                    </span>
                    <span className="min-w-0 truncate font-mono tabular-nums text-[10px]">
                      VGA {formatWatts(activeSparkPoint.sample.gpuWatts)} · CPU{' '}
                      {formatWatts(activeSparkPoint.sample.cpuWatts)} · Màn{' '}
                      {formatWatts(activeSparkPoint.sample.monitorWatts)}
                      {activeSparkPoint.sample.systemBaseWatts > 0.05
                        ? ` · Hệ thống ${formatWatts(activeSparkPoint.sample.systemBaseWatts)}`
                        : ''}
                      {activeSparkPoint.sample.fanLedWatts > 0.05
                        ? ` · LED ${formatWatts(activeSparkPoint.sample.fanLedWatts)}`
                        : ''}
                      {activeSparkPoint.sample.psuLossWatts > 0.05
                        ? ` · PSU ${formatWatts(activeSparkPoint.sample.psuLossWatts)}`
                        : ''}
                    </span>
                  </div>
                  <span className="w-full truncate text-[10px] text-amd-muted">
                    {activeSparkPoint.sample.activeGameTitle ?? 'Desktop / Idle'}
                    {activeSparkPoint.sample.activeSessionId != null && (
                      <>
                        {' · Phiên: '}
                        <span className="font-mono tabular-nums text-amd-text">
                          {formatKwh(activeSparkPoint.sample.sessionKwh, 4)} ·{' '}
                          {formatVnd(activeSparkPoint.sample.sessionCostVnd)}
                        </span>
                      </>
                    )}
                  </span>
                </div>
              ) : (
                <div className="flex h-full items-center justify-between gap-2 rounded-lg border border-amd-border/40 bg-amd-dark/30 px-2.5 text-[10px]">
                  <span className="font-mono tabular-nums">
                    Min {formatWatts(sparkGeo.minWatts)} · TB {formatWatts(sparkGeo.avgWatts)} · Max{' '}
                    {formatWatts(sparkGeo.maxWatts)}
                  </span>
                  <span>Di chuột lên sóng để soi mẫu</span>
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-amd-border/60" />

          {/* Sub-zone 2: Interactive Component Donut + Rows */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-amd-text">
                Cơ cấu linh kiện ({periodLabel})
              </h2>
              {resolvedPinnedComponentId ? (
                <button
                  type="button"
                  onClick={() => setPinnedComponentId(null)}
                  className="inline-flex items-center gap-1 rounded-md border border-amd-border bg-amd-dark px-2 py-0.5 text-[10px] font-semibold text-amd-muted transition-colors hover:text-amd-text"
                >
                  <X className="h-3 w-3" />
                  <span>Bỏ ghim</span>
                </button>
              ) : (
                <span className="text-[10px] text-amd-muted">
                  Di chuột hoặc chọn linh kiện để xem cảm biến
                </span>
              )}
            </div>

            <div className="flex flex-col gap-4 xl:flex-row xl:items-center">
              {/* SVG Donut Chart */}
              <div className="relative h-36 w-36 shrink-0 self-center">
                <svg
                  width={144}
                  height={144}
                  viewBox="0 0 144 144"
                  className="block h-36 w-36"
                  role="img"
                  aria-label={`Biểu đồ tròn cơ cấu linh kiện ${periodLabel}`}
                >
                  {/* Track Ring */}
                  <circle
                    cx={72}
                    cy={72}
                    r={52}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={16}
                    className="text-amd-border/40"
                  />

                  <g
                    transform="rotate(-90 72 72)"
                    onMouseLeave={() => setHoveredComponentId(null)}
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setHoveredComponentId(null);
                      }
                    }}
                  >
                    {donutSegments.map((seg) => {
                      const compId = seg.id as ComponentId;
                      const isSelected = activeComponentId === compId && hasExplicitComponentFocus;
                      const isDimmed = hasExplicitComponentFocus && activeComponentId !== compId;
                      return (
                        <circle
                          key={seg.id}
                          cx={72}
                          cy={72}
                          r={seg.radius}
                          fill="none"
                          stroke={seg.color}
                          strokeWidth={isSelected ? 19 : 16}
                          strokeDasharray={seg.strokeDasharray}
                          strokeDashoffset={seg.strokeDashoffset}
                          opacity={isDimmed ? 0.38 : 1}
                          tabIndex={0}
                          role="button"
                          aria-pressed={resolvedPinnedComponentId === compId}
                          aria-label={`${seg.label}: ${seg.percent.toFixed(1)}%, ${formatKwh(seg.kwh, 3)}`}
                          onMouseEnter={() => setHoveredComponentId(compId)}
                          onFocus={() => setHoveredComponentId(compId)}
                          onClick={() =>
                            setPinnedComponentId((prev) => (prev === compId ? null : compId))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setPinnedComponentId((prev) => (prev === compId ? null : compId));
                            }
                          }}
                          className="cursor-pointer transition-[opacity,stroke-width] duration-150 focus:outline-none"
                        />
                      );
                    })}
                  </g>
                </svg>

                {/* Donut Center Readout */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
                  {hasExplicitComponentFocus && activeComponentItem ? (
                    <>
                      <span className="text-[10px] font-semibold text-amd-muted">
                        {getShortComponentName(activeComponentItem.id)}
                      </span>
                      <span className="font-mono text-base font-black tabular-nums text-amd-text">
                        {activeComponentItem.percent.toFixed(1)}%
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-amd-muted">
                        {formatKwh(activeComponentItem.kwh, 3)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[10px] font-semibold text-amd-muted">
                        {selectedSummary.totalKwh > 0 ? '100%' : '0%'}
                      </span>
                      <span className="font-mono text-xs font-black tabular-nums text-amd-text">
                        {formatKwh(selectedSummary.totalKwh, 3)}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                        {formatVnd(selectedSummary.totalCostVnd)}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Interactive Component Rows */}
              <div
                className="min-w-0 flex-1 space-y-1.5"
                onMouseLeave={() => setHoveredComponentId(null)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setHoveredComponentId(null);
                  }
                }}
              >
                {displayComponentRows.map((item) => {
                  const isActive = activeComponentId === item.id;
                  const isPinned = resolvedPinnedComponentId === item.id;
                  const liveW =
                    item.id === 'vga'
                      ? live?.gpuWatts
                      : item.id === 'cpu'
                        ? live?.cpuWatts
                        : item.id === 'monitor'
                          ? live?.monitorWatts
                          : item.id === 'systemBase'
                            ? (live?.systemBaseWatts ?? 0)
                            : item.id === 'fanLed'
                              ? (live?.fanLedWatts ?? 0)
                              : live?.psuLossWatts;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={isPinned}
                      onMouseEnter={() => setHoveredComponentId(item.id)}
                      onFocus={() => setHoveredComponentId(item.id)}
                      onClick={() =>
                        setPinnedComponentId((prev) => (prev === item.id ? null : item.id))
                      }
                      className={`w-full rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                        isActive
                          ? 'bg-amd-dark/75 ring-1 ring-amd-border'
                          : 'hover:bg-amd-dark/45'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${item.dotClass}`} />
                          <span className="truncate font-semibold text-amd-text">
                            {getShortComponentName(item.id)}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2 font-mono tabular-nums text-[11px]">
                          <span className="font-semibold text-amd-text">
                            {formatWatts(liveW)}
                          </span>
                          <span className={`w-11 text-right font-bold ${item.textClass}`}>
                            {item.percent.toFixed(1)}%
                          </span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-amd-dark">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${item.barClass}`}
                          style={{ width: `${Math.min(100, Math.max(0, item.percent))}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Sub-zone 3: Deterministic Component Inspector */}
          {activeComponentItem && (
            <div className="flex h-[148px] flex-col overflow-hidden rounded-xl border border-amd-border/70 bg-amd-dark/50 p-3 text-xs">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amd-border/50 pb-2">
                <div className="flex items-center gap-2 min-w-0">
                  {activeComponentItem.id === 'vga' && (
                    <Activity className="h-3.5 w-3.5 shrink-0 text-rose-400 [[data-gamevault-theme='theme-retro']_&]:text-rose-700" />
                  )}
                  {activeComponentItem.id === 'cpu' && (
                    <Cpu className="h-3.5 w-3.5 shrink-0 text-cyan-400 [[data-gamevault-theme='theme-retro']_&]:text-cyan-700" />
                  )}
                  {activeComponentItem.id === 'monitor' && (
                    <Monitor className="h-3.5 w-3.5 shrink-0 text-indigo-400 [[data-gamevault-theme='theme-retro']_&]:text-indigo-700" />
                  )}
                  {activeComponentItem.id === 'systemBase' && (
                    <HardDrive className="h-3.5 w-3.5 shrink-0 text-teal-400 [[data-gamevault-theme='theme-retro']_&]:text-teal-700" />
                  )}
                  {activeComponentItem.id === 'fanLed' && (
                    <Fan className="h-3.5 w-3.5 shrink-0 text-purple-400 [[data-gamevault-theme='theme-retro']_&]:text-purple-700" />
                  )}
                  {activeComponentItem.id === 'psuLoss' && (
                    <Gauge className="h-3.5 w-3.5 shrink-0 text-amber-400 [[data-gamevault-theme='theme-retro']_&]:text-amber-700" />
                  )}
                  <span className="truncate font-bold text-amd-text">
                    {activeComponentItem.id === 'monitor'
                      ? `Màn hình (${live?.monitors?.length ?? 0})`
                      : activeComponentItem.label}
                  </span>
                  {resolvedPinnedComponentId === activeComponentItem.id && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amd-card px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                      <Pin className="h-2.5 w-2.5" />
                      Đã ghim
                    </span>
                  )}
                </div>

                <div className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-amd-text">
                  {formatKwh(activeComponentItem.kwh, 3)} ·{' '}
                  <span className="text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                    {formatVnd(activeComponentItem.costVnd)}
                  </span>{' '}
                  <span className={`font-bold ${activeComponentItem.textClass}`}>
                    ({activeComponentItem.percent.toFixed(1)}%)
                  </span>
                </div>
              </div>

              {activeComponentItem.id === 'vga' && (
                <div className="mt-2 flex min-h-0 flex-1 flex-col space-y-1 text-[11px] text-amd-muted">
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2">
                    <span className="shrink-0">
                      Trực tiếp:{' '}
                      <strong className="font-mono tabular-nums text-amd-text">
                        {formatWatts(live?.gpuWatts)}
                      </strong>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">
                      {live?.gpuLoadPct != null ? `Load ${Math.round(live.gpuLoadPct)}%` : 'Load --'}
                      {' · '}
                      {live?.gpuTempC != null ? `${Math.round(live.gpuTempC)}°C` : '--°C'}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2">
                    <span className="min-w-0 truncate" title={live?.gpuName ?? undefined}>
                      {live?.gpuName ?? 'GPU chưa nhận diện'}
                    </span>
                    <span className="shrink-0 font-mono text-[10px]">
                      Cảm biến: {getPowerSourceLabel(live?.gpuSource)}
                    </span>
                  </div>
                </div>
              )}

              {activeComponentItem.id === 'cpu' && (
                <div className="mt-2 flex min-h-0 flex-1 flex-col space-y-1 text-[11px] text-amd-muted">
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2">
                    <span className="shrink-0">
                      Trực tiếp:{' '}
                      <strong className="font-mono tabular-nums text-amd-text">
                        {formatWatts(live?.cpuWatts)}
                      </strong>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">
                      {live?.cpuLoadPct != null ? `Load ${Math.round(live.cpuLoadPct)}%` : 'Load --'}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2">
                    <span className="min-w-0 truncate" title={live?.cpuName ?? undefined}>
                      {live?.cpuName ?? 'CPU chưa nhận diện'}
                    </span>
                    <span className="shrink-0 font-mono text-[10px]">
                      Cảm biến: {getPowerSourceLabel(live?.cpuSource)}
                    </span>
                  </div>
                </div>
              )}

              {activeComponentItem.id === 'monitor' && (
                <div className="mt-2 flex min-h-0 flex-1 flex-col space-y-1.5 text-[11px] text-amd-muted">
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2">
                    <span className="shrink-0">
                      Trực tiếp:{' '}
                      <strong className="font-mono tabular-nums text-amd-text">
                        {formatWatts(live?.monitorWatts)}
                      </strong>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">
                      {live?.monitorBrightnessPct != null
                        ? `Độ sáng ${Math.round(live.monitorBrightnessPct)}%`
                        : 'Độ sáng --'}
                      {' · '}
                      {getDisplayStateLabel(live?.monitorDisplayState)}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 text-[10px]">
                    <span className="shrink-0">Số lượng: {live?.monitors?.length ?? 0} màn hình</span>
                    <span className="min-w-0 truncate font-mono">
                      Cảm biến: {getPowerSourceLabel(live?.monitorSource)}
                    </span>
                  </div>
                  {(live?.monitors?.length ?? 0) > 0 && (
                    <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto border-t border-amd-border/40 pt-1.5 pr-0.5">
                      {live!.monitors.map((mon) => (
                        <div
                          key={mon.instanceId || mon.monitorKey}
                          className="flex items-center justify-between gap-2 text-[10px]"
                        >
                          <span className="min-w-0 truncate text-amd-text" title={mon.friendlyName}>
                            {mon.friendlyName || mon.monitorKey}
                          </span>
                          <span className="shrink-0 font-mono tabular-nums text-amd-muted">
                            {formatWatts(mon.liveWatts)}
                            {mon.brightnessPct != null ? ` · ${Math.round(mon.brightnessPct)}%` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeComponentItem.id === 'systemBase' && (
                <div className="mt-2 flex min-h-0 flex-1 flex-col space-y-1 text-[11px] text-amd-muted">
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2">
                    <span className="shrink-0">
                      Trực tiếp:{' '}
                      <strong className="font-mono tabular-nums text-amd-text">
                        {formatWatts(live?.systemBaseWatts ?? 0)}
                      </strong>
                    </span>
                    <span className="shrink-0 font-mono text-[10px]">
                      Cảm biến: {getPowerSourceLabel(live?.systemBaseSource)}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 text-[10px]">
                    <span
                      className="min-w-0 truncate text-amd-text"
                      title={live?.systemBaseDetail?.motherboardName ?? undefined}
                    >
                      Main:{' '}
                      {live?.systemBaseDetail?.motherboardName ??
                        getDeviceFormFactorLabel(live?.deviceFormFactor)}
                      {live?.systemBaseDetail?.chipset
                        ? ` (${live.systemBaseDetail.chipset})`
                        : ''}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">
                      {live?.systemBaseDetail
                        ? `${formatWatts(live.systemBaseDetail.motherboardWatts)}`
                        : '--'}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 text-[10px]">
                    <span className="min-w-0 truncate">
                      {live?.systemBaseDetail
                        ? `RAM ${live.systemBaseDetail.ramCount}×${live.systemBaseDetail.ramTypeLabel ?? 'RAM'} (${live.systemBaseDetail.ramTotalGb}GB · ${formatWatts(live.systemBaseDetail.ramWatts)}) · Ổ: ${live.systemBaseDetail.diskSummary ?? '0'} (${formatWatts(live.systemBaseDetail.diskWatts)})`
                        : 'Ước tính Mainboard + RAM + Ổ cứng trên đường DC'}
                    </span>
                  </div>
                </div>
              )}

              {activeComponentItem.id === 'fanLed' && (
                <div className="mt-2 flex min-h-0 flex-1 flex-col space-y-1 text-[11px] text-amd-muted">
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2">
                    <span className="shrink-0">
                      Trực tiếp:{' '}
                      <strong className="font-mono tabular-nums text-amd-text">
                        {formatWatts(live?.fanLedWatts ?? 0)}
                      </strong>
                    </span>
                    <span className="min-w-0 truncate font-mono tabular-nums">
                      {getDeviceFormFactorLabel(live?.deviceFormFactor)} ·{' '}
                      {live?.hasDiscreteFans ? 'Có quạt tản rời' : 'Không có quạt rời (0 W)'}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 text-[10px]">
                    <span className="min-w-0 truncate">Ước tính LED 5V ARGB quạt tản gió trên đường DC</span>
                    <span className="shrink-0 font-mono">
                      Nguồn: {getPowerSourceLabel(live?.fanLedSource)}
                    </span>
                  </div>
                </div>
              )}

              {activeComponentItem.id === 'psuLoss' && (
                <div className="mt-2 flex min-h-0 flex-1 flex-col space-y-1 text-[11px] text-amd-muted">
                  <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2">
                    <span className="shrink-0">
                      Hao hụt trực tiếp:{' '}
                      <strong className="font-mono tabular-nums text-amd-text">
                        {formatWatts(live?.psuLossWatts)}
                      </strong>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">
                      Hiệu suất PSU:{' '}
                      {live ? `${Math.round(live.psuEfficiencyApplied * 100)}%` : '--'}
                    </span>
                  </div>
                  <div className="shrink-0 truncate text-[10px]">
                    Chỉ tính trên đường DC (CPU + VGA
                    {(live?.systemBaseWatts ?? 0) > 0.05 ? ' + Hệ thống' : ''}
                    {(live?.fanLedWatts ?? 0) > 0.05 ? ' + LED quạt' : ''})
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right (lg:col-span-7): Interactive 24/7 Consumption & Cost Trend Chart */}
        <section className="flex flex-col justify-between gap-3 rounded-2xl border border-amd-border bg-amd-card p-4 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-amd-text">
                  Xu hướng tiêu thụ 24/7
                </h2>
              </div>
              <p className="mt-0.5 text-[11px] text-amd-muted">
                {chartGranularity === 'daily' ? '30 ngày gần nhất' : '12 tháng gần nhất'} · Bấm vào cột để ghim đối soát
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Inline Legend */}
              <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-amd-muted">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-rose-500" /> VGA
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-cyan-400" /> CPU
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-indigo-400" /> Màn hình
                </span>
                {hasAnySystemBaseInTrend && (
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-teal-500" /> Hệ thống
                  </span>
                )}
                {hasAnyFanLedInTrend && (
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-purple-500" /> LED quạt
                  </span>
                )}
                {hasAnyPsuInTrend && (
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-amber-400" /> PSU
                  </span>
                )}
              </div>

              {/* Granularity Switcher */}
              <div
                className="inline-flex items-center rounded-lg border border-amd-border bg-amd-dark p-0.5 text-[11px]"
                role="group"
                aria-label="Độ chi tiết biểu đồ"
              >
                <button
                  type="button"
                  aria-pressed={chartGranularity === 'daily'}
                  onClick={() => {
                    setChartGranularity('daily');
                    setPinnedBarKey(null);
                    setHoveredBarKey(null);
                  }}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    chartGranularity === 'daily'
                      ? 'bg-emerald-600 text-white'
                      : 'text-amd-muted hover:text-amd-text'
                  }`}
                >
                  Theo ngày
                </button>
                <button
                  type="button"
                  aria-pressed={chartGranularity === 'monthly'}
                  onClick={() => {
                    setChartGranularity('monthly');
                    setPinnedBarKey(null);
                    setHoveredBarKey(null);
                  }}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    chartGranularity === 'monthly'
                      ? 'bg-emerald-600 text-white'
                      : 'text-amd-muted hover:text-amd-text'
                  }`}
                >
                  Theo tháng
                </button>
              </div>
            </div>
          </div>

          {/* Chart Plot Area */}
          {chartData.bars.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-amd-border bg-amd-dark/40 px-4 text-center">
              <Zap className="mb-2 h-6 w-6 text-amd-muted/60" />
              <p className="text-xs font-semibold text-amd-text">
                Chưa có dữ liệu biểu đồ theo {chartGranularity === 'daily' ? 'ngày' : 'tháng'}.
              </p>
              <p className="mt-1 text-[11px] text-amd-muted">
                GameVault đang đo ngầm mỗi 15 giây và sẽ tự động tổng hợp tại đây.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-stretch">
                {/* HTML Y-axis labels */}
                <div className="relative h-[234px] w-14 shrink-0 select-none pr-2 text-right font-mono text-[10px] tabular-nums text-amd-muted">
                  <span className="absolute right-2 top-0 text-[9px] font-semibold uppercase leading-none text-amd-muted/80">
                    kWh
                  </span>
                  {reversedNiceTicks.map((tick) => {
                    const topPx =
                      barPlotTopPad + (1 - tick / niceY.niceMax) * barPlotHeight;
                    return (
                      <span
                        key={tick}
                        className="absolute right-2 -translate-y-1/2 leading-none"
                        style={{ top: `${topPx}px` }}
                      >
                        {formatNiceAxisTick(tick, niceY.niceMax)}
                      </span>
                    );
                  })}
                </div>

                {/* SVG Plot + Full-Height Interactive Overlay Columns + Floating Tooltip */}
                <div
                  ref={barChartContainerRef}
                  className="relative h-[234px] min-w-0 flex-1"
                >
                  <svg
                    width={barPlotWidth}
                    height={barSvgHeight}
                    viewBox={`0 0 ${barPlotWidth} ${barSvgHeight}`}
                    className="block h-[234px] w-full"
                  >
                    <defs>
                      {chartData.bars.map((bar, idx) => {
                        const total = Math.max(0, bar.point.totalKwh || 0);
                        const barH =
                          total > 0
                            ? Math.max(3, (total / niceY.niceMax) * barPlotHeight)
                            : 0;
                        const barY = barPlotTopPad + barPlotHeight - barH;
                        const centerX = (idx + 0.5) * barSlotWidth;
                        const barX = centerX - barWidth / 2;
                        const rx = Math.min(4, barWidth / 2, barH / 2);
                        return (
                          <clipPath
                            key={`clip-${bar.point.periodKey}`}
                            id={`gv-bar-clip-${idx}`}
                          >
                            <rect
                              x={barX}
                              y={barY}
                              width={barWidth}
                              height={Math.max(0, barH + rx)}
                              rx={rx}
                              ry={rx}
                            />
                          </clipPath>
                        );
                      })}
                    </defs>

                    {/* Horizontal Gridlines */}
                    {niceY.ticks.map((tick) => {
                      const y = barPlotTopPad + (1 - tick / niceY.niceMax) * barPlotHeight;
                      const isZero = tick === 0;
                      return (
                        <line
                          key={`grid-${tick}`}
                          x1={0}
                          y1={y}
                          x2={barPlotWidth}
                          y2={y}
                          stroke="currentColor"
                          strokeOpacity={isZero ? 0.8 : 0.35}
                          strokeDasharray={isZero ? undefined : '3 3'}
                          strokeWidth={1}
                          className="text-amd-border"
                        />
                      );
                    })}

                    {/* Stacked Bars */}
                    {chartData.bars.map((bar, idx) => {
                      const key = bar.point.periodKey;
                      const isHovered = hoveredBarKey === key;
                      const isPinned = pinnedBarKey === key;
                      const isSelected = isHovered || isPinned;

                      const total = Math.max(0, bar.point.totalKwh || 0);
                      const barH =
                        total > 0
                          ? Math.max(3, (total / niceY.niceMax) * barPlotHeight)
                          : 0;
                      const barTopY = barPlotTopPad + barPlotHeight - barH;
                      const slotX = idx * barSlotWidth;
                      const centerX = (idx + 0.5) * barSlotWidth;
                      const barX = centerX - barWidth / 2;

                      const vgaH = (bar.vgaPct / 100) * barH;
                      const cpuH = (bar.cpuPct / 100) * barH;
                      const monH = (bar.monitorPct / 100) * barH;
                      const sysBaseH = (bar.systemBasePct / 100) * barH;
                      const fanLedH = (bar.fanLedPct / 100) * barH;
                      const psuH = (bar.psuLossPct / 100) * barH;

                      const yBase = barPlotTopPad + barPlotHeight;
                      const vgaY = yBase - vgaH;
                      const cpuY = vgaY - cpuH;
                      const monY = cpuY - monH;
                      const sysBaseY = monY - sysBaseH;
                      const fanLedY = sysBaseY - fanLedH;
                      const psuY = fanLedY - psuH;

                      return (
                        <g key={key}>
                          {isSelected && (
                            <rect
                              x={slotX}
                              y={barPlotTopPad}
                              width={barSlotWidth}
                              height={barPlotHeight}
                              rx={4}
                              fill="currentColor"
                              fillOpacity={isPinned ? 0.09 : 0.05}
                              className="text-amd-text"
                            />
                          )}

                          {barH > 0 && (
                            <g clipPath={`url(#gv-bar-clip-${idx})`}>
                              {vgaH > 0 && (
                                <rect
                                  x={barX}
                                  y={vgaY}
                                  width={barWidth}
                                  height={vgaH + 0.5}
                                  fill={POWER_CHART_COLORS.vga}
                                />
                              )}
                              {cpuH > 0 && (
                                <rect
                                  x={barX}
                                  y={cpuY}
                                  width={barWidth}
                                  height={cpuH + 0.5}
                                  fill={POWER_CHART_COLORS.cpu}
                                />
                              )}
                              {monH > 0 && (
                                <rect
                                  x={barX}
                                  y={monY}
                                  width={barWidth}
                                  height={monH + 0.5}
                                  fill={POWER_CHART_COLORS.monitor}
                                />
                              )}
                              {sysBaseH > 0 && (
                                <rect
                                  x={barX}
                                  y={sysBaseY}
                                  width={barWidth}
                                  height={sysBaseH + 0.5}
                                  fill={POWER_CHART_COLORS.systemBase}
                                />
                              )}
                              {fanLedH > 0 && (
                                <rect
                                  x={barX}
                                  y={fanLedY}
                                  width={barWidth}
                                  height={fanLedH + 0.5}
                                  fill={POWER_CHART_COLORS.fanLed}
                                />
                              )}
                              {psuH > 0 && (
                                <rect
                                  x={barX}
                                  y={psuY}
                                  width={barWidth}
                                  height={psuH + 0.5}
                                  fill={POWER_CHART_COLORS.psuLoss}
                                />
                              )}
                            </g>
                          )}

                          {isSelected && barH > 0 && (
                            <rect
                              x={barX - 1}
                              y={barTopY - 1}
                              width={barWidth + 2}
                              height={barH + 2}
                              rx={4}
                              fill="none"
                              stroke={isPinned ? POWER_CHART_COLORS.total : 'currentColor'}
                              strokeWidth={1.5}
                              className={isPinned ? undefined : 'text-amd-text'}
                            />
                          )}
                        </g>
                      );
                    })}
                  </svg>

                  {/* Full-height interactive column buttons */}
                  <div
                    className="absolute inset-0 flex"
                    onMouseLeave={() => setHoveredBarKey(null)}
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setHoveredBarKey(null);
                      }
                    }}
                  >
                    {chartData.bars.map((bar) => {
                      const key = bar.point.periodKey;
                      const isPinned = pinnedBarKey === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={isPinned}
                          aria-label={`${key}: ${formatKwh(bar.point.totalKwh, 3)}, ${formatVnd(bar.point.totalCostVnd)}, ${formatTrackedHours(bar.point.trackedHours)}`}
                          onMouseEnter={() => setHoveredBarKey(key)}
                          onFocus={() => setHoveredBarKey(key)}
                          onClick={() => {
                            const nextKey = pinnedBarKey === key ? null : key;
                            setPinnedBarKey(nextKey);
                            if (chartGranularity === 'daily') {
                              handleSelectDay(nextKey);
                            }
                          }}
                          className="h-full flex-1 cursor-pointer bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
                        />
                      );
                    })}
                  </div>

                  {/* Floating Hover Tooltip (bounded inside plot area, opaque bg-amd-card) */}
                  {hoveredBar && hoveredBarIndex >= 0 && (
                    <div
                      className="pointer-events-none absolute top-2 z-20 w-56 rounded-xl border border-amd-border bg-amd-card p-2.5 text-[11px] shadow-xl"
                      style={(() => {
                        const pct = ((hoveredBarIndex + 0.5) / Math.max(1, barCount)) * 100;
                        if (pct > 62) {
                          return { right: `${Math.max(4, 100 - pct + 2)}%` };
                        }
                        if (pct < 38) {
                          return { left: `${Math.max(4, pct + 2)}%` };
                        }
                        return { left: `${pct}%`, transform: 'translateX(-50%)' };
                      })()}
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-amd-border/60 pb-1.5">
                        <span className="font-mono font-bold text-amd-text">
                          {hoveredBar.point.periodKey}
                        </span>
                        <span className="font-mono font-bold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                          {formatVnd(hoveredBar.point.totalCostVnd)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-mono tabular-nums text-amd-text">
                        <span>{formatKwh(hoveredBar.point.totalKwh, 3)}</span>
                        <span className="text-amd-muted">
                          TB {formatWatts(hoveredBar.point.avgWatts)} ·{' '}
                          {formatTrackedHours(hoveredBar.point.trackedHours)}
                        </span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 border-t border-amd-border/50 pt-1.5 font-mono text-[10px] tabular-nums text-amd-muted">
                        <span className="flex items-center justify-between">
                          <span className="flex items-center gap-1">
                            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                            VGA
                          </span>
                          <span className="text-amd-text">
                            {formatKwh(hoveredBar.point.vgaKwh, 3)}
                          </span>
                        </span>
                        <span className="flex items-center justify-between">
                          <span className="flex items-center gap-1">
                            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                            CPU
                          </span>
                          <span className="text-amd-text">
                            {formatKwh(hoveredBar.point.cpuKwh, 3)}
                          </span>
                        </span>
                        <span className="flex items-center justify-between">
                          <span className="flex items-center gap-1">
                            <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
                            Màn
                          </span>
                          <span className="text-amd-text">
                            {formatKwh(hoveredBar.point.monitorKwh, 3)}
                          </span>
                        </span>
                        {(hoveredBar.point.systemBaseKwh ?? 0) > 0 && (
                          <span className="flex items-center justify-between">
                            <span className="flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full bg-teal-500" />
                              Hệ thống
                            </span>
                            <span className="text-amd-text">
                              {formatKwh(hoveredBar.point.systemBaseKwh, 3)}
                            </span>
                          </span>
                        )}
                        {(hoveredBar.point.fanLedKwh ?? 0) > 0 && (
                          <span className="flex items-center justify-between">
                            <span className="flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full bg-purple-500" />
                              LED quạt
                            </span>
                            <span className="text-amd-text">
                              {formatKwh(hoveredBar.point.fanLedKwh, 3)}
                            </span>
                          </span>
                        )}
                        {hoveredBar.point.psuLossKwh > 0 && (
                          <span className="flex items-center justify-between">
                            <span className="flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                              PSU
                            </span>
                            <span className="text-amd-text">
                              {formatKwh(hoveredBar.point.psuLossKwh, 3)}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* X-Axis Labels */}
              <div className="pl-14">
                <div className="relative h-4 w-full">
                  {chartData.bars.map((bar, idx) => {
                    if (!visibleXIndices.has(idx)) return null;
                    const pct = ((idx + 0.5) / Math.max(1, barCount)) * 100;
                    const isFirst = idx === 0 && barCount > 6;
                    const isLast = idx === barCount - 1 && barCount > 6;
                    const isSelected =
                      hoveredBarKey === bar.point.periodKey ||
                      pinnedBarKey === bar.point.periodKey;

                    return (
                      <span
                        key={`xlab-${bar.point.periodKey}`}
                        className={`absolute top-0 whitespace-nowrap font-mono text-[10px] tabular-nums ${
                          isSelected
                            ? "font-bold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700"
                            : 'text-amd-muted'
                        } ${
                          isFirst
                            ? 'translate-x-0'
                            : isLast
                              ? '-translate-x-full'
                              : '-translate-x-1/2'
                        }`}
                        style={{
                          left: isFirst ? '0%' : isLast ? '100%' : `${pct}%`,
                        }}
                      >
                        {bar.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Pinned / Active Bar Summary Strip below Chart */}
          <div className="flex min-h-[38px] flex-wrap items-center justify-between gap-2 rounded-xl border border-amd-border/70 bg-amd-dark/50 px-3 py-2 text-[11px]">
            {inspectorBar ? (
              <>
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  {pinnedBar && (
                    <span className="inline-flex items-center gap-1 rounded bg-amd-card px-1.5 py-0.5 font-sans text-[10px] font-semibold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                      <Pin className="h-2.5 w-2.5" />
                      Đã ghim
                    </span>
                  )}
                  <span className="font-bold text-amd-text">
                    {inspectorBar.point.periodKey}
                  </span>
                  <span className="text-amd-muted">·</span>
                  <span className="text-amd-text">
                    {formatKwh(inspectorBar.point.totalKwh, 3)}
                  </span>
                  <span className="text-amd-muted">·</span>
                  <span className="font-bold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                    {formatVnd(inspectorBar.point.totalCostVnd)}
                  </span>
                  <span className="text-amd-muted">·</span>
                  <span className="text-amd-muted">
                    TB {formatWatts(inspectorBar.point.avgWatts)} ·{' '}
                    {formatTrackedHours(inspectorBar.point.trackedHours)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 font-mono text-[10px] tabular-nums text-amd-muted">
                  <span>
                    VGA <strong className="text-amd-text">{formatKwh(inspectorBar.point.vgaKwh, 3)}</strong>
                  </span>
                  <span>
                    CPU <strong className="text-amd-text">{formatKwh(inspectorBar.point.cpuKwh, 3)}</strong>
                  </span>
                  <span>
                    Màn <strong className="text-amd-text">{formatKwh(inspectorBar.point.monitorKwh, 3)}</strong>
                  </span>
                  {(inspectorBar.point.systemBaseKwh ?? 0) > 0 && (
                    <span>
                      Hệ thống{' '}
                      <strong className="text-amd-text">
                        {formatKwh(inspectorBar.point.systemBaseKwh, 3)}
                      </strong>
                    </span>
                  )}
                  {(inspectorBar.point.fanLedKwh ?? 0) > 0 && (
                    <span>
                      LED quạt{' '}
                      <strong className="text-amd-text">
                        {formatKwh(inspectorBar.point.fanLedKwh, 3)}
                      </strong>
                    </span>
                  )}
                  {inspectorBar.point.psuLossKwh > 0 && (
                    <span>
                      PSU <strong className="text-amd-text">{formatKwh(inspectorBar.point.psuLossKwh, 3)}</strong>
                    </span>
                  )}
                  {pinnedBar && (
                    <button
                      type="button"
                      onClick={() => {
                        setPinnedBarKey(null);
                        if (chartGranularity === 'daily') {
                          handleSelectDay(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded border border-amd-border bg-amd-card px-1.5 py-0.5 font-sans text-[10px] font-semibold text-amd-muted hover:text-amd-text"
                    >
                      <X className="h-2.5 w-2.5" />
                      Bỏ ghim
                    </button>
                  )}
                </div>
              </>
            ) : (
              <span className="text-amd-muted">
                Di chuột hoặc bấm vào một cột để xem &amp; ghim chi tiết kWh, tiền điện và cơ cấu linh kiện.
              </span>
            )}
          </div>
        </section>
      </div>

      {/* BAND 4: Unified Per-Game & Per-Session Interactive Analytics */}
      <section className="overflow-hidden rounded-2xl border border-amd-border bg-amd-card">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amd-border/60 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div
              className="inline-flex items-center rounded-lg border border-amd-border bg-amd-dark p-0.5 text-xs"
              role="group"
              aria-label="Chế độ xem chi tiết điện năng"
            >
              <button
                type="button"
                aria-pressed={analyticsTab === 'games'}
                onClick={() => {
                  setAnalyticsTab('games');
                  setShowAllRows(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  analyticsTab === 'games'
                    ? 'bg-emerald-600 text-white'
                    : 'text-amd-muted hover:text-amd-text'
                }`}
              >
                <Flame className="h-3.5 w-3.5" />
                <span>Theo tựa game ({gameChartItems.length})</span>
              </button>
              <button
                type="button"
                aria-pressed={analyticsTab === 'sessions'}
                onClick={() => {
                  setAnalyticsTab('sessions');
                  setShowAllRows(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  analyticsTab === 'sessions'
                    ? 'bg-emerald-600 text-white'
                    : 'text-amd-muted hover:text-amd-text'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Theo phiên chơi ({sessionChartItems.length})</span>
              </button>
            </div>
            {analyticsTab === 'games' && (
              <span className="rounded-md border border-amd-border bg-amd-dark px-2 py-1 text-[11px] font-semibold text-amd-muted">
                Kỳ: <span className="text-amd-text">{periodLabel}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden sm:flex items-center gap-2.5 text-[11px] text-amd-muted">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-rose-500" /> VGA
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-cyan-400" /> CPU
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm bg-indigo-400" /> Màn hình
              </span>
              {showSystemBaseRow && (
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-teal-500" /> Hệ thống
                </span>
              )}
              {showFanLedRow && (
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-purple-500" /> LED quạt
                </span>
              )}
              {showPsuRow && (
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-amber-400" /> PSU
                </span>
              )}
            </div>

            {analyticsTab === 'sessions' && (
              <div
                className="inline-flex items-center rounded-lg border border-amd-border bg-amd-dark p-0.5 text-[11px]"
                role="group"
                aria-label="Sắp xếp phiên chơi"
              >
                <button
                  type="button"
                  aria-pressed={sessionSort === 'recent'}
                  onClick={() => setSessionSort('recent')}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    sessionSort === 'recent'
                      ? 'bg-emerald-600 text-white'
                      : 'text-amd-muted hover:text-amd-text'
                  }`}
                >
                  Mới nhất
                </button>
                <button
                  type="button"
                  aria-pressed={sessionSort === 'energy'}
                  onClick={() => setSessionSort('energy')}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    sessionSort === 'energy'
                      ? 'bg-emerald-600 text-white'
                      : 'text-amd-muted hover:text-amd-text'
                  }`}
                >
                  Tốn điện nhất
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Split Content */}
        {analyticsTab === 'games' ? (
          gameChartItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-amd-muted">
              {breakdownPeriod === 'today'
                ? 'Hôm nay chưa có tựa game nào được ghi nhận dữ liệu điện năng. Hãy mở một tựa game bất kỳ để bắt đầu đo tự động.'
                : breakdownPeriod === 'thisMonth'
                  ? 'Tháng này chưa có tựa game nào được ghi nhận dữ liệu điện năng. Hãy mở một tựa game bất kỳ để bắt đầu đo tự động.'
                  : 'Chưa có game nào được ghi nhận dữ liệu điện năng. Hãy mở một tựa game bất kỳ để bắt đầu đo tự động.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 divide-y divide-amd-border/60 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
              {/* Left: Horizontal Stacked Bar Chart (Games) */}
              <div className="p-4 lg:col-span-7">
                <div
                  className="space-y-1.5"
                  onMouseLeave={() => setHoveredGameId(null)}
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setHoveredGameId(null);
                    }
                  }}
                >
                  {visibleGameItems.map((item) => {
                    const { entry, rank } = item;
                    const isPinned = pinnedGameId === entry.gameId;
                    const isActive = activeGameItem?.entry.gameId === entry.gameId;
                    const rawThumb = entry.coverUrl
                      ? proxyIgdbImageUrl(entry.coverUrl) || entry.coverUrl
                      : null;
                    const showThumb = Boolean(rawThumb && !failedImages[rawThumb]);

                    return (
                      <button
                        key={entry.gameId}
                        type="button"
                        aria-pressed={isPinned}
                        onMouseEnter={() => setHoveredGameId(entry.gameId)}
                        onFocus={() => setHoveredGameId(entry.gameId)}
                        onClick={() =>
                          setPinnedGameId((prev) =>
                            prev === entry.gameId ? null : entry.gameId,
                          )
                        }
                        className={`w-full rounded-xl px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                          isActive
                            ? 'bg-amd-dark/75 ring-1 ring-amd-border'
                            : 'hover:bg-amd-dark/45'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="w-5 shrink-0 font-mono text-[11px] font-bold tabular-nums text-amd-muted">
                              #{rank}
                            </span>
                            {showThumb ? (
                              <img
                                src={rawThumb!}
                                alt={entry.title}
                                onError={() => markImageFailed(rawThumb!)}
                                className="h-8 w-6 shrink-0 rounded border border-amd-border bg-amd-dark object-cover"
                                loading="lazy"
                              />
                            ) : (
                              <div className="flex h-8 w-6 shrink-0 items-center justify-center rounded border border-amd-border bg-amd-dark text-amd-muted">
                                <Gamepad2 className="h-3.5 w-3.5" />
                              </div>
                            )}
                            <span
                              className="min-w-0 truncate text-xs font-bold text-amd-text"
                              title={entry.title}
                            >
                              {entry.title}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                            <span className="font-bold text-amd-text">
                              {formatKwh(entry.totalKwh, 3)}
                            </span>
                            <span className="font-semibold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                              {formatVnd(entry.totalCostVnd)}
                            </span>
                          </div>
                        </div>

                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-amd-dark">
                          <div
                            className="flex h-full overflow-hidden rounded-full transition-all duration-300"
                            style={{
                              width: `${
                                item.barWidthPct > 0 ? Math.max(2, item.barWidthPct) : 0
                              }%`,
                            }}
                          >
                            {item.vgaPct > 0 && (
                              <div
                                className="h-full bg-rose-500"
                                style={{ width: `${item.vgaPct}%` }}
                              />
                            )}
                            {item.cpuPct > 0 && (
                              <div
                                className="h-full bg-cyan-400"
                                style={{ width: `${item.cpuPct}%` }}
                              />
                            )}
                            {item.monitorPct > 0 && (
                              <div
                                className="h-full bg-indigo-400"
                                style={{ width: `${item.monitorPct}%` }}
                              />
                            )}
                            {item.systemBasePct > 0 && (
                              <div
                                className="h-full bg-teal-500"
                                style={{ width: `${item.systemBasePct}%` }}
                              />
                            )}
                            {item.fanLedPct > 0 && (
                              <div
                                className="h-full bg-purple-500"
                                style={{ width: `${item.fanLedPct}%` }}
                              />
                            )}
                            {item.psuLossPct > 0 && (
                              <div
                                className="h-full bg-amber-400"
                                style={{ width: `${item.psuLossPct}%` }}
                              />
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {gameChartItems.length > INITIAL_ROW_CAP && (
                  <div className="mt-1.5 pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllRows((prev) => !prev)}
                      className="rounded-lg border border-amd-border bg-amd-dark/60 px-3 py-1.5 text-xs font-semibold text-amd-text transition-colors hover:bg-amd-card-hover/60"
                    >
                      {showAllRows
                        ? 'Thu gọn'
                        : `Xem tất cả (${gameChartItems.length})`}
                    </button>
                  </div>
                )}
              </div>

              {/* Right: Game Detail Inspector */}
              <div className="flex h-[528px] flex-col overflow-hidden p-4 lg:col-span-5 lg:sticky lg:top-20 self-start">
                {activeGameItem && (
                  <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex h-7 shrink-0 items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-amd-muted">
                        Chi tiết tựa game · #{activeGameItem.rank}
                      </span>
                      {pinnedGameItem && (
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded bg-amd-dark px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                            <Pin className="h-2.5 w-2.5" />
                            Đã ghim
                          </span>
                          <button
                            type="button"
                            onClick={() => setPinnedGameId(null)}
                            className="inline-flex items-center gap-1 rounded border border-amd-border bg-amd-dark px-1.5 py-0.5 text-[10px] font-semibold text-amd-muted hover:text-amd-text"
                          >
                            <X className="h-2.5 w-2.5" />
                            Bỏ ghim
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="mt-3 flex shrink-0 items-center gap-3">
                      {(() => {
                        const rawThumb = activeGameItem.entry.coverUrl
                          ? proxyIgdbImageUrl(activeGameItem.entry.coverUrl) ||
                            activeGameItem.entry.coverUrl
                          : null;
                        const showThumb = Boolean(rawThumb && !failedImages[rawThumb]);
                        return showThumb ? (
                          <img
                            src={rawThumb!}
                            alt={activeGameItem.entry.title}
                            onError={() => markImageFailed(rawThumb!)}
                            className="h-14 w-10 shrink-0 rounded-lg border border-amd-border bg-amd-dark object-cover"
                          />
                        ) : (
                          <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-lg border border-amd-border bg-amd-dark text-amd-muted">
                            <Gamepad2 className="h-5 w-5" />
                          </div>
                        );
                      })()}
                      <div className="min-w-0 flex-1">
                        <h3
                          className="truncate text-sm font-bold text-amd-text"
                          title={activeGameItem.entry.title}
                        >
                          {activeGameItem.entry.title}
                        </h3>
                        <p className="mt-0.5 truncate text-[11px] text-amd-muted">
                          {activeGameItem.entry.lastPlayedAt
                            ? `Chơi gần nhất: ${formatDateTimeShort(activeGameItem.entry.lastPlayedAt)}`
                            : 'Chưa có mốc chơi gần nhất'}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 grid shrink-0 grid-cols-2 gap-3 border-y border-amd-border/60 py-3 text-xs">
                      <div>
                        <div className="text-[10px] text-amd-muted">Tổng tiêu thụ</div>
                        <div className="mt-0.5 truncate font-mono font-bold tabular-nums text-amd-text">
                          {formatKwh(activeGameItem.entry.totalKwh, 3)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-amd-muted">Tiền điện ước tính</div>
                        <div className="mt-0.5 truncate font-mono font-bold tabular-nums text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                          {formatVnd(activeGameItem.entry.totalCostVnd)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-amd-muted">Phiên &amp; Giờ đo</div>
                        <div className="mt-0.5 truncate font-mono font-semibold tabular-nums text-amd-text">
                          {activeGameItem.entry.sessionCount} phiên ·{' '}
                          {formatTrackedHours(activeGameItem.entry.trackedHours)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-amd-muted">Công suất TB</div>
                        <div className="mt-0.5 truncate font-mono font-semibold tabular-nums text-amd-text">
                          {formatWatts(activeGameItem.entry.avgWatts)}
                        </div>
                      </div>
                    </div>

                    {/* Component Breakdown */}
                    <div className="mt-3 flex min-h-0 flex-1 flex-col text-[11px]">
                      <div className="mb-2 shrink-0 text-[10px] font-semibold uppercase tracking-wider text-amd-muted">
                        Phân bổ linh kiện
                      </div>
                      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                        {(
                          [
                            {
                              label: 'VGA',
                              kwh: activeGameItem.entry.vgaKwh,
                              pct: activeGameItem.vgaPct,
                              barClass: 'bg-rose-500',
                            },
                            {
                              label: 'CPU',
                              kwh: activeGameItem.entry.cpuKwh,
                              pct: activeGameItem.cpuPct,
                              barClass: 'bg-cyan-400',
                            },
                            {
                              label: 'Màn hình',
                              kwh: activeGameItem.entry.monitorKwh,
                              pct: activeGameItem.monitorPct,
                              barClass: 'bg-indigo-400',
                            },
                            ...((activeGameItem.entry.systemBaseKwh ?? 0) > 0
                              ? [
                                  {
                                    label: 'Nền hệ thống',
                                    kwh: activeGameItem.entry.systemBaseKwh ?? 0,
                                    pct: activeGameItem.systemBasePct,
                                    barClass: 'bg-teal-500',
                                  },
                                ]
                              : []),
                            ...((activeGameItem.entry.fanLedKwh ?? 0) > 0
                              ? [
                                  {
                                    label: 'LED quạt',
                                    kwh: activeGameItem.entry.fanLedKwh ?? 0,
                                    pct: activeGameItem.fanLedPct,
                                    barClass: 'bg-purple-500',
                                  },
                                ]
                              : []),
                            ...(activeGameItem.entry.psuLossKwh > 0
                              ? [
                                  {
                                    label: 'Hao hụt PSU',
                                    kwh: activeGameItem.entry.psuLossKwh,
                                    pct: activeGameItem.psuLossPct,
                                    barClass: 'bg-amber-400',
                                  },
                                ]
                              : []),
                          ] as const
                        ).map((row) => (
                          <div key={row.label} className="space-y-1">
                            <div className="flex items-center justify-between font-mono tabular-nums">
                              <span className="font-sans text-amd-muted">{row.label}</span>
                              <span className="text-amd-text">
                                {formatKwh(row.kwh, 3)}{' '}
                                <span className="text-amd-muted">
                                  ({row.pct.toFixed(1)}%)
                                </span>
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-amd-dark">
                              <div
                                className={`h-full rounded-full ${row.barClass}`}
                                style={{ width: `${Math.min(100, Math.max(0, row.pct))}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {onSelectGame && activeGameItem.entry.gameId > 0 && (
                      <button
                        type="button"
                        onClick={() => onSelectGame(activeGameItem.entry.gameId)}
                        className="mt-3 w-full shrink-0 rounded-lg border border-amd-border bg-amd-dark/70 px-3 py-2 text-xs font-semibold text-amd-text transition-colors hover:border-emerald-500/60 hover:bg-amd-card-hover/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        Xem trang game →
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )
        ) : sessionChartItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-amd-muted">
            Chưa có phiên chơi nào ghi nhận dữ liệu điện năng.
          </div>
        ) : (
          <div className="grid grid-cols-1 divide-y divide-amd-border/60 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left: Horizontal Stacked Bar Chart (Sessions) */}
            <div className="p-4 lg:col-span-7">
              <div
                className="space-y-1.5"
                onMouseLeave={() => setHoveredSessionId(null)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setHoveredSessionId(null);
                  }
                }}
              >
                {visibleSessionItems.map((item) => {
                  const { session } = item;
                  const isPinned = pinnedSessionId === session.sessionId;
                  const isActive = activeSessionItem?.session.sessionId === session.sessionId;
                  return (
                    <button
                      key={session.sessionId}
                      type="button"
                      aria-pressed={isPinned}
                      onMouseEnter={() => setHoveredSessionId(session.sessionId)}
                      onFocus={() => setHoveredSessionId(session.sessionId)}
                      onClick={() =>
                        setPinnedSessionId((prev) =>
                          prev === session.sessionId ? null : session.sessionId,
                        )
                      }
                      className={`w-full rounded-xl px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                        isActive
                          ? 'bg-amd-dark/75 ring-1 ring-amd-border'
                          : 'hover:bg-amd-dark/45'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="min-w-0 truncate text-xs font-bold text-amd-text"
                            title={session.gameTitle}
                          >
                            {session.gameTitle}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-amd-muted">
                            {formatDateTimeShort(session.startTime)}
                          </span>
                          {item.isActive && (
                            <span className="shrink-0 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                              Đang chạy
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                          <span className="font-bold text-amd-text">
                            {formatKwh(session.totalKwh, 4)}
                          </span>
                          <span className="font-semibold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                            {formatVnd(session.totalCostVnd)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-amd-dark">
                        <div
                          className="flex h-full overflow-hidden rounded-full transition-all duration-300"
                          style={{
                            width: `${
                              item.barWidthPct > 0 ? Math.max(2, item.barWidthPct) : 0
                            }%`,
                          }}
                        >
                          {item.vgaPct > 0 && (
                            <div
                              className="h-full bg-rose-500"
                              style={{ width: `${item.vgaPct}%` }}
                            />
                          )}
                          {item.cpuPct > 0 && (
                            <div
                              className="h-full bg-cyan-400"
                              style={{ width: `${item.cpuPct}%` }}
                            />
                          )}
                          {item.monitorPct > 0 && (
                            <div
                              className="h-full bg-indigo-400"
                              style={{ width: `${item.monitorPct}%` }}
                            />
                          )}
                          {item.systemBasePct > 0 && (
                            <div
                              className="h-full bg-teal-500"
                              style={{ width: `${item.systemBasePct}%` }}
                            />
                          )}
                          {item.fanLedPct > 0 && (
                            <div
                              className="h-full bg-purple-500"
                              style={{ width: `${item.fanLedPct}%` }}
                            />
                          )}
                          {item.psuLossPct > 0 && (
                            <div
                              className="h-full bg-amber-400"
                              style={{ width: `${item.psuLossPct}%` }}
                            />
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {sessionChartItems.length > INITIAL_ROW_CAP && (
                <div className="mt-1.5 pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAllRows((prev) => !prev)}
                    className="rounded-lg border border-amd-border bg-amd-dark/60 px-3 py-1.5 text-xs font-semibold text-amd-text transition-colors hover:bg-amd-card-hover/60"
                  >
                    {showAllRows
                      ? 'Thu gọn'
                      : `Xem tất cả (${sessionChartItems.length})`}
                  </button>
                </div>
              )}
            </div>

            {/* Right: Session Detail Inspector */}
            <div className="flex h-[528px] flex-col overflow-hidden p-4 lg:col-span-5 lg:sticky lg:top-20 self-start">
              {activeSessionItem && (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex h-7 shrink-0 items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-amd-muted">
                        Chi tiết phiên chơi
                      </span>
                      {activeSessionItem.isActive && (
                        <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                          Đang chạy
                        </span>
                      )}
                    </div>
                    {pinnedSessionItem && (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded bg-amd-dark px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                          <Pin className="h-2.5 w-2.5" />
                          Đã ghim
                        </span>
                        <button
                          type="button"
                          onClick={() => setPinnedSessionId(null)}
                          className="inline-flex items-center gap-1 rounded border border-amd-border bg-amd-dark px-1.5 py-0.5 text-[10px] font-semibold text-amd-muted hover:text-amd-text"
                        >
                          <X className="h-2.5 w-2.5" />
                          Bỏ ghim
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="mt-3 shrink-0">
                    <h3
                      className="truncate text-sm font-bold text-amd-text"
                      title={activeSessionItem.session.gameTitle}
                    >
                      {activeSessionItem.session.gameTitle}
                    </h3>
                    <div className="mt-1 space-y-0.5 font-mono text-[11px] tabular-nums text-amd-muted">
                      <div className="truncate">
                        Bắt đầu: {formatDateTimeShort(activeSessionItem.session.startTime)}
                      </div>
                      <div className="truncate">
                        Kết thúc:{' '}
                        {activeSessionItem.session.endTime
                          ? formatDateTimeShort(activeSessionItem.session.endTime)
                          : 'Đang chạy'}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 grid shrink-0 grid-cols-2 gap-3 border-y border-amd-border/60 py-3 text-xs">
                    <div>
                      <div className="text-[10px] text-amd-muted">Tiêu thụ</div>
                      <div className="mt-0.5 truncate font-mono font-bold tabular-nums text-amd-text">
                        {formatKwh(activeSessionItem.session.totalKwh, 4)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-amd-muted">Chi phí</div>
                      <div className="mt-0.5 truncate font-mono font-bold tabular-nums text-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700">
                        {formatVnd(activeSessionItem.session.totalCostVnd)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-amd-muted">Thời lượng</div>
                      <div className="mt-0.5 truncate font-mono font-semibold tabular-nums text-amd-text">
                        {formatSessionDuration(activeSessionItem.session.durationMinutes)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-amd-muted">Công suất TB</div>
                      <div className="mt-0.5 truncate font-mono font-semibold tabular-nums text-amd-text">
                        {formatWatts(activeSessionItem.session.avgWatts)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex min-h-0 flex-1 flex-col text-[11px]">
                    <div className="mb-2 shrink-0 text-[10px] font-semibold uppercase tracking-wider text-amd-muted">
                      Phân bổ linh kiện
                    </div>
                    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                      {(
                        [
                          {
                            label: 'VGA',
                            kwh: activeSessionItem.session.vgaKwh,
                            pct: activeSessionItem.vgaPct,
                            barClass: 'bg-rose-500',
                          },
                          {
                            label: 'CPU',
                            kwh: activeSessionItem.session.cpuKwh,
                            pct: activeSessionItem.cpuPct,
                            barClass: 'bg-cyan-400',
                          },
                          {
                            label: 'Màn hình',
                            kwh: activeSessionItem.session.monitorKwh,
                            pct: activeSessionItem.monitorPct,
                            barClass: 'bg-indigo-400',
                          },
                          ...((activeSessionItem.session.systemBaseKwh ?? 0) > 0
                            ? [
                                {
                                  label: 'Nền hệ thống',
                                  kwh: activeSessionItem.session.systemBaseKwh ?? 0,
                                  pct: activeSessionItem.systemBasePct,
                                  barClass: 'bg-teal-500',
                                },
                              ]
                            : []),
                          ...((activeSessionItem.session.fanLedKwh ?? 0) > 0
                            ? [
                                {
                                  label: 'LED quạt',
                                  kwh: activeSessionItem.session.fanLedKwh ?? 0,
                                  pct: activeSessionItem.fanLedPct,
                                  barClass: 'bg-purple-500',
                                },
                              ]
                            : []),
                          ...(activeSessionItem.session.psuLossKwh > 0
                            ? [
                                {
                                  label: 'Hao hụt PSU',
                                  kwh: activeSessionItem.session.psuLossKwh,
                                  pct: activeSessionItem.psuLossPct,
                                  barClass: 'bg-amber-400',
                                },
                              ]
                            : []),
                        ] as const
                      ).map((row) => (
                        <div key={row.label} className="space-y-1">
                          <div className="flex items-center justify-between font-mono tabular-nums">
                            <span className="font-sans text-amd-muted">{row.label}</span>
                            <span className="text-amd-text">
                              {formatKwh(row.kwh, 4)}{' '}
                              <span className="text-amd-muted">({row.pct.toFixed(1)}%)</span>
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-amd-dark">
                            <div
                              className={`h-full rounded-full ${row.barClass}`}
                              style={{ width: `${Math.min(100, Math.max(0, row.pct))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {onSelectGame && activeSessionItem.session.gameId > 0 && (
                    <button
                      type="button"
                      onClick={() => onSelectGame(activeSessionItem.session.gameId)}
                      className="mt-3 w-full shrink-0 rounded-lg border border-amd-border bg-amd-dark/70 px-3 py-2 text-xs font-semibold text-amd-text transition-colors hover:border-emerald-500/60 hover:bg-amd-card-hover/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    >
                      Xem trang game →
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
      </div>
      )}
    </div>
  );
};
