import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatUserError } from '../utils/error-messages.ts';
import {
  Settings,
  Camera,
  FolderOpen,
  Clock,
  Check,
  X,
  AlertTriangle,
  Info,
  RefreshCw,
  Sliders,
  Keyboard,
  Power,
  Layers,
  Activity,
  CheckCircle2,
  Loader2,
  Cloud,
  HardDrive,
  ShieldCheck,
  Zap,
  UploadCloud,
  DownloadCloud,
  ExternalLink,
  ChevronDown,
  Monitor,
  Gauge,
  Cpu,
  Eye,
  Fan,
  Sparkles,
} from 'lucide-react';
import type {
  AppSettings,
  FpsStatus,
  HardwareInfo,
  GoogleDriveDesktopStatus,
  DriveStorageQuota,
} from '../../shared/types.js';
import {
  DEFAULT_FAN_LED_WATTS,
  DEFAULT_OVERLAY_CONFIG,
  DEFAULT_OVERLAY_METRICS_CONFIG,
  DEFAULT_POWER_CONFIG,
  DEFAULT_PSU_EFFICIENCY,
  DEFAULT_SYSTEM_BASE_DESKTOP_WATTS,
  MAX_CPU_TDP_WATTS,
  MAX_ELECTRICITY_RATE_VND,
  MAX_FAN_LED_WATTS,
  MAX_MONITOR_WATTS,
  MAX_SYSTEM_BASE_WATTS,
  MIN_CPU_TDP_WATTS,
  MIN_ELECTRICITY_RATE_VND,
  MIN_FAN_LED_WATTS,
  MIN_MONITOR_WATTS,
  MIN_SYSTEM_BASE_WATTS,
  OVERLAY_LAYOUTS,
  OVERLAY_POSITIONS,
  PSU_EFFICIENCY_PRESETS,
  clampNumber,
  resolveEffectivePricing,
  sanitizeOverlayConfig,
  sanitizePowerConfig,
  type LivePowerSnapshot,
  type MonitorProfile,
  type OverlayConfig,
  type OverlayLayout,
  type OverlayMetricsConfig,
  type OverlayPosition,
  type PowerConfig,
} from '../../shared/power.ts';
import { setupFpsCapture } from '../fps-setup.js';
import { useThemeMotionPaused } from '../use-theme-motion.ts';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
  onOpenSyncCenter?: () => void;
  initialTab?: SettingsTab;
}

export type SettingsTab = 'hotkey' | 'paths' | 'tracker' | 'performance' | 'overlay' | 'storage';
type Tone = 'red' | 'emerald' | 'amber' | 'blue' | 'sky' | 'zinc';

const POPULAR_KEYS = [
  { key: 'F6', vk: 0x75, label: 'F6' },
  { key: 'F12', vk: 0x7b, label: 'F12' },
  { key: 'F10', vk: 0x79, label: 'F10' },
  { key: 'F9', vk: 0x78, label: 'F9' },
  { key: 'F8', vk: 0x77, label: 'F8' },
  { key: 'F7', vk: 0x76, label: 'F7' },
  { key: 'PrintScreen', vk: 0x2c, label: 'PrtScn' },
];

export const OVERLAY_HOTKEY_OPTIONS: ReadonlyArray<{ key: string; vk: number; label: string }> = [
  { key: 'F7', vk: 0x76, label: 'F7' },
  { key: 'F8', vk: 0x77, label: 'F8' },
  { key: 'F9', vk: 0x78, label: 'F9' },
  { key: 'F10', vk: 0x79, label: 'F10' },
  { key: 'F11', vk: 0x7a, label: 'F11' },
  { key: 'ScrollLock', vk: 0x91, label: 'ScrollLock' },
  { key: 'Pause', vk: 0x13, label: 'Pause' },
];

export const OVERLAY_POSITION_LABELS: Record<OverlayPosition, string> = {
  'top-left': 'Trên · Trái',
  'top-right': 'Trên · Phải',
  'bottom-left': 'Dưới · Trái',
  'bottom-right': 'Dưới · Phải',
  'top-center': 'Trên · Giữa',
};

export const OVERLAY_LAYOUT_LABELS: Record<OverlayLayout, { label: string; hint: string }> = {
  compact: { label: 'Gọn (Compact)', hint: 'Khối dọc nhỏ gọn' },
  detailed: { label: 'Chi tiết (Detailed)', hint: 'Hiện tên GPU & thông số đầy đủ' },
  horizontal: { label: 'Thanh ngang (Horizontal)', hint: 'Một hàng ngang sát cạnh màn hình' },
};

export const OVERLAY_METRIC_ITEMS: ReadonlyArray<{
  key: keyof OverlayMetricsConfig;
  label: string;
  description: string;
}> = [
  { key: 'showFps', label: 'FPS hiện tại', description: 'Khung hình/giây trực tiếp (PresentMon ETW)' },
  { key: 'showFps1PctLow', label: '1% Low FPS', description: 'Độ mượt 1% khung hình thấp nhất' },
  { key: 'showFrametime', label: 'Frametime (ms)', description: 'Thời gian giữa các khung hình và biểu đồ trực tiếp' },
  { key: 'showGpuWatts', label: 'Công suất VGA (W)', description: 'Điện năng tiêu thụ thực tế của card đồ họa' },
  { key: 'showGpuLoad', label: 'Tải VGA (%)', description: 'Phần trăm sử dụng GPU' },
  { key: 'showGpuTemp', label: 'Nhiệt độ VGA (°C)', description: 'Nhiệt độ lõi GPU hiện tại' },
  { key: 'showCpuWatts', label: 'Công suất CPU (W)', description: 'Điện năng CPU (HWiNFO/LHM hoặc ước tính TDP)' },
  { key: 'showCpuLoad', label: 'Tải CPU (%)', description: 'Phần trăm sử dụng CPU hệ thống' },
  { key: 'showMonitorWatts', label: 'Công suất Màn hình (W)', description: 'Ước tính theo model EDID & độ sáng' },
  { key: 'showMonitorBrightness', label: 'Độ sáng Màn hình (%)', description: 'Độ sáng DDC/CI hiện tại của màn hình' },
  { key: 'showTotalWatts', label: 'Tổng công suất PC (W)', description: 'VGA + CPU (+ PSU) + Màn hình' },
  { key: 'showHourlyCost', label: 'Chi phí mỗi giờ (đ/h)', description: 'Tiền điện ước tính mỗi giờ ở mức tải hiện tại' },
  { key: 'showSessionKwh', label: 'Điện năng phiên (kWh)', description: 'Tổng kWh đã tiêu thụ trong phiên game hiện tại' },
  { key: 'showSessionCost', label: 'Tiền điện phiên (đ)', description: 'Chi phí VND tích lũy trong phiên game đang chạy' },
  { key: 'showTodayKwh', label: 'Điện năng hôm nay (kWh)', description: 'Tổng kWh 24/7 trong ngày hôm nay' },
  { key: 'showTodayCost', label: 'Tiền điện hôm nay (đ)', description: 'Tổng chi phí VND 24/7 trong ngày hôm nay' },
  { key: 'showActiveGameTitle', label: 'Tên game đang chơi', description: 'Hiển thị tiêu đề game hoặc Desktop / Idle' },
  { key: 'showPowerSourceBadge', label: 'Nguồn cảm biến', description: 'Hiển thị nguồn đo VGA/CPU/Màn hình (NVML/TDP...)' },
];

export function hasOverlayScreenshotHotkeyConflict(
  overlayHotkey: string,
  overlayVk: number,
  screenshotHotkey: string,
  screenshotVk: number,
): boolean {
  if (overlayVk > 0 && screenshotVk > 0 && overlayVk === screenshotVk) return true;
  const a = (overlayHotkey || '').trim().toLowerCase();
  const b = (screenshotHotkey || '').trim().toLowerCase();
  return Boolean(a && b && a === b);
}

export function applyAllOverlayMetricsPreset(): OverlayMetricsConfig {
  const next = { ...DEFAULT_OVERLAY_METRICS_CONFIG };
  for (const key of Object.keys(next) as Array<keyof OverlayMetricsConfig>) {
    next[key] = true;
  }
  return next;
}

export function applyBasicOverlayMetricsPreset(): OverlayMetricsConfig {
  return { ...DEFAULT_OVERLAY_METRICS_CONFIG };
}

export function mergeMonitorOverridesFromProfiles(
  currentOverrides: Record<string, number>,
  profiles: MonitorProfile[],
): Record<string, number> {
  const next: Record<string, number> = { ...currentOverrides };
  for (const m of profiles) {
    if (!m.monitorKey) continue;
    if (m.manualWatts != null && Number.isFinite(m.manualWatts)) {
      next[m.monitorKey] = m.manualWatts;
    } else {
      delete next[m.monitorKey];
    }
  }
  return next;
}

export function buildPowerConfigForSave(
  formPower: PowerConfig,
  latestServerPricing?: Partial<PowerConfig['pricing']> | null,
): PowerConfig {
  const merged: PowerConfig = {
    ...formPower,
    monitorOverrides: { ...formPower.monitorOverrides },
    pricing: {
      ...formPower.pricing,
      ...(latestServerPricing?.serverRateVndPerKwh != null
        ? { serverRateVndPerKwh: latestServerPricing.serverRateVndPerKwh }
        : {}),
      ...(latestServerPricing?.serverSourceLabel
        ? { serverSourceLabel: latestServerPricing.serverSourceLabel }
        : {}),
      ...(latestServerPricing && 'serverUpdatedAt' in latestServerPricing
        ? { serverUpdatedAt: latestServerPricing.serverUpdatedAt ?? null }
        : {}),
    },
  };
  return sanitizePowerConfig(merged, formPower);
}

const LAST_TAB_KEY = 'gv.settings.lastTab';

function deriveSiblingSaveVaultPath(mediaDir: string): string {
  const cleaned = mediaDir.trim().replace(/[\\/]+$/, '');
  if (!cleaned) return '';
  if (/^[A-Za-z]:$/.test(cleaned)) return `${cleaned}\\SaveVault`;
  const sepIdx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  if (sepIdx <= 0) return `${cleaned}\\SaveVault`;
  const parent = cleaned.slice(0, sepIdx);
  const finalParent = /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
  return finalParent.endsWith('\\') || finalParent.endsWith('/')
    ? `${finalParent}SaveVault`
    : `${finalParent}\\SaveVault`;
}

/* ------------------------------------------------------------------ *
 * Shared layout primitives (keeps every tab on the same visual grid)
 * ------------------------------------------------------------------ */

const BADGE_TONE: Record<Tone, string> = {
  red: 'border-amd-red/40 bg-amd-red/15 text-amd-red',
  emerald: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400',
  amber: 'border-amber-500/40 bg-amber-500/15 text-amber-400',
  blue: 'border-blue-500/40 bg-blue-500/15 text-blue-400',
  sky: 'border-sky-500/40 bg-sky-500/15 text-sky-400',
  zinc: 'border-zinc-600/60 bg-zinc-700/30 text-zinc-400',
};

const ICON_TONE: Record<Tone, string> = {
  red: 'border-amd-red/30 bg-amd-red/15 text-amd-red',
  emerald: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
  amber: 'border-amber-500/30 bg-amber-500/15 text-amber-400',
  blue: 'border-blue-500/30 bg-blue-500/15 text-blue-400',
  sky: 'border-sky-500/30 bg-sky-500/15 text-sky-400',
  zinc: 'border-zinc-600/50 bg-zinc-700/30 text-zinc-400',
};

const INPUT_CLASS =
  'w-full rounded-lg border border-amd-border bg-amd-dark px-3 py-2 font-mono text-[11px] text-white outline-none transition-colors focus:border-amd-red';
const SELECT_CLASS =
  'rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-amd-red disabled:cursor-not-allowed disabled:opacity-40';

const Badge: React.FC<{ tone?: Tone; icon?: React.ReactNode; children: React.ReactNode }> = ({
  tone = 'zinc',
  icon,
  children,
}) => (
  <span
    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold leading-4 ${BADGE_TONE[tone]}`}
  >
    {icon}
    {children}
  </span>
);

const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  tone?: 'emerald' | 'red';
}> = ({ checked, onChange, disabled, label, tone = 'emerald' }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    title={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amd-red/60 ${
      checked ? (tone === 'red' ? 'bg-amd-red' : 'bg-emerald-500') : 'bg-zinc-700'
    } ${disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}
  >
    <span
      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-150 ${
        checked ? 'translate-x-5' : 'translate-x-0'
      }`}
    />
  </button>
);

const SettingsCard: React.FC<{
  icon?: React.ReactNode;
  tone?: Tone;
  title: string;
  description?: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  flush?: boolean;
  children?: React.ReactNode;
}> = ({ icon, tone = 'zinc', title, description, badge, action, flush, children }) => (
  <section className="gv-settings-card overflow-hidden rounded-xl border border-amd-border bg-[#161822]">
    <header className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {icon && (
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${ICON_TONE[tone]} [&>svg]:h-4 [&>svg]:w-4`}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-bold text-white">{title}</h3>
            {badge}
          </div>
          {description && (
            <p className="mt-0.5 text-[11px] leading-relaxed text-amd-muted">{description}</p>
          )}
        </div>
      </div>
      {action}
    </header>
    {children && (
      <div className={flush ? 'border-t border-amd-border/60' : 'space-y-3 border-t border-amd-border/60 px-4 py-3'}>
        {children}
      </div>
    )}
  </section>
);

/** Vertical stack of rows separated by hairlines, used inside `flush` cards. */
const Rows: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="divide-y divide-amd-border/60">{children}</div>
);

const SettingRow: React.FC<{
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  bare?: boolean;
}> = ({ title, description, children, bare }) => (
  <div className={`gv-setting-row flex items-center justify-between gap-4 ${bare ? '' : 'px-4 py-3'}`}>
    <div className="min-w-0">
      <div className="gv-setting-title text-xs font-semibold text-white">{title}</div>
      {description && (
        <p className="mt-0.5 text-[11px] leading-relaxed text-amd-muted">{description}</p>
      )}
    </div>
    {children && <div className="flex shrink-0 items-center gap-2.5">{children}</div>}
  </div>
);

const Field: React.FC<{
  label: React.ReactNode;
  hint?: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
}> = ({ label, hint, extra, children }) => (
  <div className="space-y-1.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-[11px] font-bold uppercase tracking-wider text-amd-muted">{label}</span>
      {extra}
    </div>
    {hint && <p className="text-[11px] leading-relaxed text-amd-muted">{hint}</p>}
    {children}
  </div>
);

const BrowseButton: React.FC<{ onClick: () => void; label?: string }> = ({
  onClick,
  label = 'Duyệt thư mục…',
}) => (
  <button
    type="button"
    onClick={onClick}
    className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:border-amd-red hover:bg-amd-red/10 hover:text-amd-red"
  >
    <FolderOpen className="h-3.5 w-3.5" />
    <span>{label}</span>
  </button>
);

/** Collapsed help / recommendation block: keeps long copy out of the way. */
const Tip: React.FC<{
  title: string;
  tone?: 'amber' | 'blue' | 'emerald';
  children: React.ReactNode;
}> = ({ title, tone = 'blue', children }) => {
  const toneClass = {
    amber: 'border-amber-500/30 bg-amber-500/10 text-amber-200/90',
    blue: 'border-[#2e3446] bg-amd-dark text-amd-muted',
    emerald: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200/90',
  }[tone];
  return (
    <details className={`group rounded-lg border px-3 py-2 ${toneClass}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[11px] font-bold">
        <span className="flex items-center gap-1.5">
          <Info className="h-3.5 w-3.5 shrink-0" />
          {title}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-1.5 pt-2 text-[11px] leading-relaxed">{children}</div>
    </details>
  );
};

const ResultBanner: React.FC<{ ok: boolean; children: React.ReactNode }> = ({ ok, children }) => (
  <div
    className={`rounded-lg border px-3 py-2 text-[11px] font-medium leading-relaxed ${
      ok
        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
        : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
    }`}
  >
    {children}
  </div>
);

const TABS: Array<{
  id: SettingsTab;
  label: string;
  group: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
}> = [
  {
    id: 'hotkey',
    label: 'Chụp màn hình',
    group: 'Chụp & lưu',
    icon: Camera,
    title: 'Chụp màn hình',
    description: 'Phím nóng, nơi lưu ảnh và mẹo gán macro tay cầm.',
  },
  {
    id: 'paths',
    label: 'Thư mục & Lưu trữ',
    group: 'Chụp & lưu',
    icon: FolderOpen,
    title: 'Thư mục & Lưu trữ',
    description: 'Nơi lưu ảnh, video và bản sao lưu save game.',
  },
  {
    id: 'tracker',
    label: 'Theo dõi & Hệ thống',
    group: 'Hệ thống',
    icon: Clock,
    title: 'Theo dõi & Hệ thống',
    description: 'Hành vi chạy ngầm, tự động hóa và cập nhật ứng dụng.',
  },
  {
    id: 'performance',
    label: 'Hiệu năng & FPS',
    group: 'Hệ thống',
    icon: Activity,
    title: 'Hiệu năng & FPS',
    description: 'Đo FPS bằng PresentMon và thông tin phần cứng.',
  },
  {
    id: 'overlay',
    label: 'Overlay & Điện năng',
    group: 'Hệ thống',
    icon: Gauge,
    title: 'Overlay & Điện năng',
    description: 'Overlay FPS/Wattage trực tiếp, đo công suất VGA/CPU/Màn hình và giá điện VND/kWh.',
  },
  {
    id: 'storage',
    label: 'Drive & Đồng bộ',
    group: 'Cloud',
    icon: Cloud,
    title: 'Drive & Đồng bộ',
    description: 'Dung lượng, sao lưu và đồng bộ dữ liệu với Google Drive.',
  },
];

const TAB_GROUPS = TABS.reduce<string[]>((acc, tab) => {
  if (!acc.includes(tab.group)) acc.push(tab.group);
  return acc;
}, []);

function readLastTab(): SettingsTab {
  try {
    const stored = window.localStorage.getItem(LAST_TAB_KEY);
    if (stored && TABS.some((tab) => tab.id === stored)) return stored as SettingsTab;
  } catch {
    /* localStorage may be unavailable — fall back to the first tab */
  }
  return 'hotkey';
}

/* ------------------------------------------------------------------ */

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  onSaved,
  onOpenSyncCenter,
  initialTab,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(readLastTab);
  const [, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // FPS monitor & hardware info (tab Hiệu năng)
  const [fpsStatus, setFpsStatus] = useState<FpsStatus | null>(null);
  const [hardwareInfo, setHardwareInfo] = useState<HardwareInfo | null>(null);
  const [settingUpFps, setSettingUpFps] = useState<boolean>(false);

  // Google Drive Storage & Quota State
  const [testingStorage, setTestingStorage] = useState<boolean>(false);
  const [storageTestResult, setStorageTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [driveLoggedIn, setDriveLoggedIn] = useState<boolean | null>(null);
  const [driveAccountEmail, setDriveAccountEmail] = useState<string | null>(null);
  const [driveQuota, setDriveQuota] = useState<DriveStorageQuota | null>(null);
  const [loadingDriveQuota, setLoadingDriveQuota] = useState<boolean>(false);

  // Google Drive for Desktop State
  const [gdriveStatus, setGdriveStatus] = useState<GoogleDriveDesktopStatus | null>(null);
  const [checkingGdrive, setCheckingGdrive] = useState<boolean>(false);
  const [applyingGdrive, setApplyingGdrive] = useState<boolean>(false);

  // Quick Action States inside Settings
  const [syncingLibrary, setSyncingLibrary] = useState<boolean>(false);
  const [syncingDrive, setSyncingDrive] = useState<boolean>(false);
  const [restoringDrive, setRestoringDrive] = useState<boolean>(false);
  const [actionResultMsg, setActionResultMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendingLog, setSendingLog] = useState<boolean>(false);
  const [logSendMsg, setLogSendMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Hotkey recording mode
  const [isListeningKey, setIsListeningKey] = useState<boolean>(false);

  // Form states
  const [screenshotEnabled, setScreenshotEnabled] = useState<boolean>(true);
  const [screenshotHotkey, setScreenshotHotkey] = useState<string>('F6');
  const [screenshotHotkeyVk, setScreenshotHotkeyVk] = useState<number>(0x75);
  const [screenshotsDir, setScreenshotsDir] = useState<string>('');
  const [mediaBaseDir, setMediaBaseDir] = useState<string>('');
  const [vaultRoot, setVaultRoot] = useState<string>('');
  const [hddMode, setHddMode] = useState<boolean>(true);
  const [autoDetectGames, setAutoDetectGames] = useState<boolean>(true);
  const [pollIntervalSeconds, setPollIntervalSeconds] = useState<number>(5);
  const [amdWatcherEnabled, setAmdWatcherEnabled] = useState<boolean>(true);
  const [closeToTray, setCloseToTray] = useState<boolean>(true);
  const [autoUpdateInBackground, setAutoUpdateInBackground] = useState<boolean>(true);
  const [appStartupEnabled, setAppStartupEnabled] = useState<boolean>(false);
  const [playtimeWatchEnabled, setPlaytimeWatchEnabled] = useState<boolean>(true);
  const [communityNotifyEnabled, setCommunityNotifyEnabled] = useState<boolean>(true);
  const [communityNotifyIntervalMinutes, setCommunityNotifyIntervalMinutes] = useState<number>(10);
  const [shareNowPlayingEnabled, setShareNowPlayingEnabled] = useState<boolean>(true);
  const [highlightCaptureEnabled, setHighlightCaptureEnabled] = useState<boolean>(true);
  const [autoBackupSaves, setAutoBackupSaves] = useState<boolean>(true);
  const [autoDriveSyncEnabled, setAutoDriveSyncEnabled] = useState<boolean>(false);
  const [fpsAutoCaptureEnabled, setFpsAutoCaptureEnabled] = useState<boolean>(true);
  const [fpsAutoShareEnabled, setFpsAutoShareEnabled] = useState<boolean>(false);
  const [themeMotionPaused, updateThemeMotionPaused] = useThemeMotionPaused();

  // Overlay & Power states
  const [overlayConfig, setOverlayConfig] = useState<OverlayConfig>(() => ({
    ...DEFAULT_OVERLAY_CONFIG,
    metrics: { ...DEFAULT_OVERLAY_METRICS_CONFIG },
  }));
  const latestOverlayConfigRef = useRef<OverlayConfig>(overlayConfig);
  latestOverlayConfigRef.current = overlayConfig;
  const overlaySaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overlayPendingSaveRef = useRef<boolean>(false);

  const flushPendingOverlaySave = useCallback(() => {
    if (overlaySaveTimerRef.current) {
      clearTimeout(overlaySaveTimerRef.current);
      overlaySaveTimerRef.current = null;
    }
    if (overlayPendingSaveRef.current) {
      overlayPendingSaveRef.current = false;
      void window.electronAPI?.saveOverlayConfig?.(latestOverlayConfigRef.current)?.catch?.(() => {});
    }
  }, []);

  const updateOverlayLive = useCallback(
    (updater: (prev: OverlayConfig) => OverlayConfig, options?: { debounceMs?: number }) => {
      const next = sanitizeOverlayConfig(
        updater(latestOverlayConfigRef.current),
        undefined,
        DEFAULT_OVERLAY_CONFIG,
      );
      latestOverlayConfigRef.current = next;
      setOverlayConfig(next);

      if (overlaySaveTimerRef.current) {
        clearTimeout(overlaySaveTimerRef.current);
        overlaySaveTimerRef.current = null;
      }

      const debounceMs = options?.debounceMs ?? 0;
      if (debounceMs > 0) {
        overlayPendingSaveRef.current = true;
        overlaySaveTimerRef.current = setTimeout(() => {
          overlaySaveTimerRef.current = null;
          overlayPendingSaveRef.current = false;
          void window.electronAPI?.saveOverlayConfig?.(latestOverlayConfigRef.current)?.catch?.(() => {});
        }, debounceMs);
      } else {
        overlayPendingSaveRef.current = false;
        void window.electronAPI?.saveOverlayConfig?.(next)?.catch?.(() => {});
      }
    },
    [],
  );
  const [powerConfig, setPowerConfig] = useState<PowerConfig>(() => ({
    ...DEFAULT_POWER_CONFIG,
    monitorOverrides: {},
    pricing: { ...DEFAULT_POWER_CONFIG.pricing },
  }));
  const latestServerPricingRef = useRef<PowerConfig['pricing']>({ ...DEFAULT_POWER_CONFIG.pricing });
  const [monitors, setMonitors] = useState<MonitorProfile[]>([]);
  const [livePowerSnapshot, setLivePowerSnapshot] = useState<LivePowerSnapshot | null>(null);
  const [monitorDraftWatts, setMonitorDraftWatts] = useState<Record<string, string>>({});
  const [loadingMonitors, setLoadingMonitors] = useState<boolean>(false);
  const [savingMonitorKey, setSavingMonitorKey] = useState<string | null>(null);
  const [syncingPricing, setSyncingPricing] = useState<boolean>(false);
  const [togglingOverlay, setTogglingOverlay] = useState<boolean>(false);

  const [updateStatus, setUpdateStatus] = useState<import('../../shared/types').AppUpdateStatus | null>(null);

  // Remember which tab the user last worked in.
  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_TAB_KEY, activeTab);
    } catch {
      /* ignore quota / privacy-mode failures */
    }
  }, [activeTab]);

  // Status toast: success messages fade out on their own, errors stay visible.
  useEffect(() => {
    if (!statusMsg) return;
    const timeout = window.setTimeout(
      () => setStatusMsg(null),
      statusMsg.type === 'success' ? 5000 : 12000,
    );
    return () => window.clearTimeout(timeout);
  }, [statusMsg]);

  useEffect(() => {
    if (!isOpen) return;
    window.electronAPI?.getUpdateStatus?.().then((st) => setUpdateStatus(st)).catch(() => {});
    const unsub = window.electronAPI?.onUpdateStatus?.((st) => setUpdateStatus(st));
    return () => {
      unsub?.();
    };
  }, [isOpen]);

  // Load settings on open
  useEffect(() => {
    if (!isOpen) return;
    const refreshPaths = () => {
      window.electronAPI?.getSettings?.().then((settings) => {
        setMediaBaseDir(settings.mediaBaseDir);
        setScreenshotsDir(settings.screenshotsDir);
        setVaultRoot(settings.vaultRoot);
      });
    };
    window.addEventListener('gamevault:storage-changed', refreshPaths);
    return () => window.removeEventListener('gamevault:storage-changed', refreshPaths);
  }, [isOpen]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setStatusMsg(null);
    try {
      if (window.electronAPI?.getSettings) {
        const data = await window.electronAPI.getSettings();
        setSettings(data);
        setScreenshotEnabled(data.screenshotEnabled);
        setScreenshotHotkey(data.screenshotHotkey);
        setScreenshotHotkeyVk(data.screenshotHotkeyVk);
        setScreenshotsDir(data.screenshotsDir);
        setMediaBaseDir(data.mediaBaseDir);
        setVaultRoot(data.vaultRoot);
        setHddMode(data.hddMode !== undefined ? data.hddMode : true);
        setAutoDetectGames(data.autoDetectGames);
        setPollIntervalSeconds(data.pollIntervalSeconds);
        setAmdWatcherEnabled(data.amdWatcherEnabled);
        setCloseToTray(data.closeToTray);
        setAutoUpdateInBackground(
          data.autoUpdateInBackground !== undefined ? data.autoUpdateInBackground : true
        );
        setAppStartupEnabled(data.appStartupEnabled);
        setPlaytimeWatchEnabled(data.playtimeWatchEnabled);
        setCommunityNotifyEnabled(data.communityNotifyEnabled !== undefined ? data.communityNotifyEnabled : true);
        setCommunityNotifyIntervalMinutes(data.communityNotifyIntervalMinutes || 10);
        setShareNowPlayingEnabled(data.shareNowPlayingEnabled !== undefined ? data.shareNowPlayingEnabled : true);
        setHighlightCaptureEnabled(data.highlightCaptureEnabled !== undefined ? data.highlightCaptureEnabled : true);
        setAutoBackupSaves(data.autoBackupSaves !== undefined ? data.autoBackupSaves : true);
        setAutoDriveSyncEnabled(data.autoDriveSyncEnabled === true);
        setFpsAutoCaptureEnabled(data.fpsAutoCaptureEnabled);
        setFpsAutoShareEnabled(data.fpsAutoShareEnabled);
        if (data.overlayConfig) {
          const nextOverlay = sanitizeOverlayConfig(data.overlayConfig, undefined, DEFAULT_OVERLAY_CONFIG);
          latestOverlayConfigRef.current = nextOverlay;
          setOverlayConfig(nextOverlay);
        } else {
          const nextOverlay = {
            ...DEFAULT_OVERLAY_CONFIG,
            metrics: { ...DEFAULT_OVERLAY_METRICS_CONFIG },
          };
          latestOverlayConfigRef.current = nextOverlay;
          setOverlayConfig(nextOverlay);
        }
        if (data.powerConfig) {
          const sanitizedPower = sanitizePowerConfig(data.powerConfig, DEFAULT_POWER_CONFIG);
          setPowerConfig(sanitizedPower);
          latestServerPricingRef.current = { ...sanitizedPower.pricing };
        }
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    } finally {
      setLoading(false);
    }

    // Tab Hiệu năng: trạng thái FPS + snapshot phần cứng (không chặn loading chính)
    if (window.electronAPI?.getFpsStatus) {
      window.electronAPI.getFpsStatus().then(setFpsStatus).catch(() => {});
    }
    if (window.electronAPI?.getHardwareInfo) {
      window.electronAPI.getHardwareInfo().then(setHardwareInfo).catch(() => {});
    }
    if (window.electronAPI?.getMonitors) {
      setLoadingMonitors(true);
      window.electronAPI
        .getMonitors(false)
        .then((list) => {
          setMonitors(list || []);
          const drafts: Record<string, string> = {};
          for (const m of list || []) {
            drafts[m.monitorKey] = m.manualWatts != null ? String(m.manualWatts) : '';
          }
          setMonitorDraftWatts(drafts);
        })
        .catch(() => {})
        .finally(() => setLoadingMonitors(false));
    }
    if (window.electronAPI?.getLivePowerSnapshot) {
      window.electronAPI
        .getLivePowerSnapshot()
        .then((snap) => {
          if (snap) setLivePowerSnapshot(snap);
        })
        .catch(() => {});
    }
    if (window.electronAPI?.getPricingConfig) {
      window.electronAPI
        .getPricingConfig()
        .then((pricing) => {
          if (!pricing) return;
          const nextServer = {
            serverRateVndPerKwh: pricing.serverRateVndPerKwh,
            serverSourceLabel: pricing.serverSourceLabel,
            serverUpdatedAt: pricing.serverUpdatedAt,
          };
          latestServerPricingRef.current = {
            ...latestServerPricingRef.current,
            ...nextServer,
          };
          setPowerConfig((prev) => ({
            ...prev,
            pricing: {
              ...prev.pricing,
              ...nextServer,
            },
          }));
        })
        .catch(() => {});
    }
  }, []);

  // One-time setup: tải PresentMon nếu thiếu (máy NVIDIA) + tạo Scheduled Task (1 UAC)
  const handleSetupFps = async () => {
    if (!window.electronAPI?.setupFpsElevation || !window.electronAPI.saveSettings) return;
    setSettingUpFps(true);
    try {
      const result = await setupFpsCapture();
      if (result.ok) {
        setFpsAutoCaptureEnabled(true);
        const updated = await window.electronAPI.saveSettings({ fpsAutoCaptureEnabled: true });
        setSettings(updated);
        setStatusMsg({
          type: 'success',
          text: 'Đã bật đo FPS! Từ giờ mỗi phiên chơi game sẽ được PresentMon tự động đo FPS (không cần xác nhận thêm).',
        });
      } else {
        setStatusMsg({
          type: 'error',
          text: formatUserError(result.error, 'Không thể tạo Scheduled Task đo FPS.'),
        });
      }
      if (window.electronAPI?.getFpsStatus) {
        setFpsStatus(await window.electronAPI.getFpsStatus());
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: formatUserError(err, 'Lỗi khi thiết lập đo FPS') });
    } finally {
      setSettingUpFps(false);
    }
  };

  const handleRefreshHardware = async () => {
    if (!window.electronAPI?.getHardwareInfo) return;
    try {
      setHardwareInfo(await window.electronAPI.getHardwareInfo(true));
    } catch {}
  };

  // Google Drive Quota Detection
  const loadDriveQuota = useCallback(async () => {
    setLoadingDriveQuota(true);
    try {
      if (window.electronAPI?.getAuthStatus) {
        const auth = await window.electronAPI.getAuthStatus();
        setDriveLoggedIn(Boolean(auth?.loggedIn));
        setDriveAccountEmail(auth?.profile?.email || null);
        if (auth?.loggedIn && window.electronAPI?.getDriveStorageQuota) {
          const q = await window.electronAPI.getDriveStorageQuota();
          setDriveQuota(q);
        } else {
          setDriveQuota(null);
        }
      }
    } catch (e) {
      console.warn('Failed to fetch Google Drive quota in settings:', e);
      setDriveQuota(null);
    } finally {
      setLoadingDriveQuota(false);
    }
  }, []);

  // Google Drive for Desktop Detection & Apply
  const loadGdriveStatus = useCallback(async () => {
    if (window.electronAPI?.detectGoogleDriveDesktop) {
      setCheckingGdrive(true);
      try {
        const res = await window.electronAPI.detectGoogleDriveDesktop();
        setGdriveStatus(res);
      } catch (e) {
        console.error('Failed to detect Google Drive desktop:', e);
      } finally {
        setCheckingGdrive(false);
      }
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      if (initialTab) setActiveTab(initialTab);
      loadData();
      loadGdriveStatus();
      loadDriveQuota();
    } else {
      flushPendingOverlaySave();
      setIsListeningKey(false);
      setStatusMsg(null);
    }
    return () => {
      flushPendingOverlaySave();
    };
  }, [isOpen, initialTab, loadData, loadGdriveStatus, loadDriveQuota, flushPendingOverlaySave]);

  // Keep SettingsModal synced when global hotkey toggles overlayConfig.enabled while open
  useEffect(() => {
    if (!isOpen) return;
    const unsub = window.electronAPI?.onOverlayConfigChanged?.((nextCfg) => {
      setOverlayConfig((prev) => {
        const next = { ...prev, enabled: nextCfg.enabled };
        latestOverlayConfigRef.current = next;
        return next;
      });
    });
    return () => {
      unsub?.();
    };
  }, [isOpen]);

  // Global keydown listener when recording hotkey
  useEffect(() => {
    if (!isListeningKey) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Ignore bare modifiers
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
        return;
      }

      let keyName = e.key;
      // Normalize function keys
      if (/^F\d{1,2}$/i.test(keyName)) {
        keyName = keyName.toUpperCase();
      } else if (e.code === 'PrintScreen' || keyName === 'PrintScreen') {
        keyName = 'PrintScreen';
      } else if (e.code === 'ScrollLock') {
        keyName = 'ScrollLock';
      } else if (e.code === 'Pause') {
        keyName = 'Pause';
      }

      const vk = e.keyCode || 0x75;
      setScreenshotHotkey(keyName);
      setScreenshotHotkeyVk(vk);
      setIsListeningKey(false);

      setStatusMsg({
        type: 'success',
        text: `Đã chọn phím chụp màn hình: [ ${keyName} ]! Nhớ bấm "Lưu cài đặt" bên dưới.`,
      });
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isListeningKey]);

  const handleToggleOverlayEnabled = async (nextEnabled: boolean) => {
    const conflict = hasOverlayScreenshotHotkeyConflict(
      overlayConfig.toggleHotkey,
      overlayConfig.toggleHotkeyVk,
      screenshotHotkey,
      screenshotHotkeyVk,
    );
    if (nextEnabled && conflict) {
      setStatusMsg({
        type: 'error',
        text: `Phím tắt Overlay (${overlayConfig.toggleHotkey}) đang trùng với phím chụp màn hình (${screenshotHotkey}). Hãy đổi phím trước khi bật Overlay.`,
      });
      return;
    }

    const nextLocal = { ...latestOverlayConfigRef.current, enabled: nextEnabled };
    latestOverlayConfigRef.current = nextLocal;
    setOverlayConfig(nextLocal);
    setTogglingOverlay(true);
    try {
      if (window.electronAPI?.saveOverlayConfig) {
        const saved = await window.electronAPI.saveOverlayConfig({ enabled: nextEnabled });
        setOverlayConfig((prev) => {
          const next = { ...prev, enabled: saved.enabled };
          latestOverlayConfigRef.current = next;
          return next;
        });
      } else if (window.electronAPI?.toggleOverlay) {
        const active = await window.electronAPI.toggleOverlay();
        setOverlayConfig((prev) => {
          const next = { ...prev, enabled: active };
          latestOverlayConfigRef.current = next;
          return next;
        });
      }
    } catch (err: any) {
      setOverlayConfig((prev) => {
        const next = { ...prev, enabled: !nextEnabled };
        latestOverlayConfigRef.current = next;
        return next;
      });
      setStatusMsg({ type: 'error', text: formatUserError(err, 'Không thể bật/tắt Overlay.') });
    } finally {
      setTogglingOverlay(false);
    }
  };

  const handleRefreshMonitors = async (forceRefresh: boolean = true) => {
    if (!window.electronAPI?.getMonitors) return;
    setLoadingMonitors(true);
    try {
      const list = await window.electronAPI.getMonitors(forceRefresh);
      setMonitors(list || []);
      const drafts: Record<string, string> = {};
      for (const m of list || []) {
        drafts[m.monitorKey] = m.manualWatts != null ? String(m.manualWatts) : '';
      }
      setMonitorDraftWatts(drafts);
      setPowerConfig((prev) => ({
        ...prev,
        monitorOverrides: mergeMonitorOverridesFromProfiles(prev.monitorOverrides, list || []),
      }));
      if (window.electronAPI?.getLivePowerSnapshot) {
        window.electronAPI
          .getLivePowerSnapshot()
          .then((snap) => {
            if (snap) setLivePowerSnapshot(snap);
          })
          .catch(() => {});
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: formatUserError(err, 'Không thể quét danh sách màn hình.') });
    } finally {
      setLoadingMonitors(false);
    }
  };

  const handleSetMonitorManualWatts = async (monitorKey: string, watts: number | null) => {
    if (!window.electronAPI?.setMonitorManualWatts) return;
    if (watts !== null) {
      if (!Number.isFinite(watts) || watts < MIN_MONITOR_WATTS || watts > MAX_MONITOR_WATTS) {
        setStatusMsg({
          type: 'error',
          text: `Công suất màn hình phải nằm trong khoảng ${MIN_MONITOR_WATTS}–${MAX_MONITOR_WATTS} W.`,
        });
        return;
      }
    }
    setSavingMonitorKey(monitorKey);
    try {
      const updatedList = await window.electronAPI.setMonitorManualWatts(monitorKey, watts);
      setMonitors(updatedList || []);
      setMonitorDraftWatts((prev) => ({
        ...prev,
        [monitorKey]: watts !== null ? String(watts) : '',
      }));
      setPowerConfig((prev) => ({
        ...prev,
        monitorOverrides: mergeMonitorOverridesFromProfiles(prev.monitorOverrides, updatedList || []),
      }));
      setStatusMsg({
        type: 'success',
        text:
          watts !== null
            ? `Đã đặt công suất thủ công ${watts} W cho màn hình ${monitorKey}.`
            : `Đã khôi phục công suất tự động cho màn hình ${monitorKey}.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: formatUserError(err, 'Không thể cập nhật công suất màn hình.') });
    } finally {
      setSavingMonitorKey(null);
    }
  };

  const handleRefreshServerPricing = async () => {
    if (!window.electronAPI?.refreshServerPricing) return;
    setSyncingPricing(true);
    try {
      const pricing = await window.electronAPI.refreshServerPricing();
      const serverPatch = {
        serverRateVndPerKwh: pricing.serverRateVndPerKwh,
        serverSourceLabel: pricing.serverSourceLabel,
        serverUpdatedAt: pricing.serverUpdatedAt,
      };
      latestServerPricingRef.current = {
        ...latestServerPricingRef.current,
        ...serverPatch,
      };
      setPowerConfig((prev) => ({
        ...prev,
        pricing: {
          ...prev.pricing,
          ...serverPatch,
        },
      }));
      setStatusMsg({
        type: 'success',
        text: `Đã đồng bộ giá điện server: ${pricing.serverRateVndPerKwh.toLocaleString('vi-VN')} đ/kWh.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: formatUserError(err, 'Không thể đồng bộ giá điện từ server.') });
    } finally {
      setSyncingPricing(false);
    }
  };

  // Save changes
  const handleSave = async () => {
    const hotkeyConflict = hasOverlayScreenshotHotkeyConflict(
      overlayConfig.toggleHotkey,
      overlayConfig.toggleHotkeyVk,
      screenshotHotkey,
      screenshotHotkeyVk,
    );
    if (overlayConfig.enabled && hotkeyConflict) {
      setStatusMsg({
        type: 'error',
        text: `Phím Overlay (${overlayConfig.toggleHotkey}) đang trùng với phím chụp màn hình (${screenshotHotkey}). Vui lòng chọn phím khác trước khi lưu.`,
      });
      return;
    }

    setSaving(true);
    setStatusMsg(null);
    if (overlaySaveTimerRef.current) {
      clearTimeout(overlaySaveTimerRef.current);
      overlaySaveTimerRef.current = null;
    }
    overlayPendingSaveRef.current = false;
    try {
      if (window.electronAPI?.saveSettings) {
        const powerPayload = buildPowerConfigForSave(powerConfig, latestServerPricingRef.current);
        const updated = await window.electronAPI.saveSettings({
          screenshotEnabled,
          screenshotHotkey,
          screenshotHotkeyVk,
          screenshotsDir,
          mediaBaseDir,
          vaultRoot,
          hddMode,
          autoDetectGames,
          pollIntervalSeconds,
          amdWatcherEnabled,
          closeToTray,
          autoUpdateInBackground,
          appStartupEnabled,
          playtimeWatchEnabled,
          communityNotifyEnabled,
          communityNotifyIntervalMinutes,
          shareNowPlayingEnabled,
          highlightCaptureEnabled,
          autoBackupSaves,
          autoDriveSyncEnabled,
          fpsAutoCaptureEnabled,
          fpsAutoShareEnabled: fpsAutoCaptureEnabled && fpsAutoShareEnabled,
          imageStorageProvider: 'google_drive',
          overlayConfig: latestOverlayConfigRef.current,
          powerConfig: powerPayload,
        });
        setSettings(updated);
        if (updated.overlayConfig) {
          latestOverlayConfigRef.current = updated.overlayConfig;
          setOverlayConfig(updated.overlayConfig);
        }
        if (updated.powerConfig) {
          setPowerConfig(updated.powerConfig);
          latestServerPricingRef.current = { ...updated.powerConfig.pricing };
        }
        if (window.electronAPI?.getLivePowerSnapshot) {
          window.electronAPI
            .getLivePowerSnapshot()
            .then((snap) => {
              if (snap) setLivePowerSnapshot(snap);
            })
            .catch(() => {});
        }
        setStatusMsg({ type: 'success', text: 'Đã lưu cài đặt thành công!' });
        if (onSaved) onSaved();
      }
    } catch (err: any) {
      console.error('Failed to save settings:', err);
      setStatusMsg({ type: 'error', text: `Lỗi lưu cài đặt: ${formatUserError(err, 'Không xác định.')}` });
    } finally {
      setSaving(false);
    }
  };

  const handleTestStorage = async () => {
    if (!window.electronAPI?.testStorageConnection) return;
    setTestingStorage(true);
    setStorageTestResult(null);
    try {
      const res = await window.electronAPI.testStorageConnection({
        imageStorageProvider: 'google_drive',
      });
      if (res.ok) {
        setStorageTestResult({ ok: true, text: 'Kết nối Google Drive thành công!' });
        loadDriveQuota();
      } else {
        setStorageTestResult({ ok: false, text: `Lỗi kết nối: ${formatUserError(res.error, 'Thất bại')}` });
      }
    } catch (err: any) {
      setStorageTestResult({ ok: false, text: `Lỗi: ${formatUserError(err, 'Không thể kiểm tra')}` });
    } finally {
      setTestingStorage(false);
    }
  };

  const handleQuickSyncLibrary = async () => {
    setSyncingLibrary(true);
    setActionResultMsg(null);
    try {
      if (window.electronAPI?.syncLibrary) {
        const res = await window.electronAPI.syncLibrary();
        setActionResultMsg({
          ok: true,
          text: `Đồng bộ thư viện thành công! Đã đẩy ${res.pushed} game, kéo ${res.pulled} game mới (${res.completedCount} game đã phá đảo).`,
        });
        if (onSaved) onSaved();
      }
    } catch (err: any) {
      setActionResultMsg({ ok: false, text: formatUserError(err, 'Lỗi khi đồng bộ thư viện.') });
    } finally {
      setSyncingLibrary(false);
    }
  };

  const handleQuickUploadDrive = async () => {
    setSyncingDrive(true);
    setActionResultMsg(null);
    try {
      if (window.electronAPI?.uploadMediaToDrive) {
        const res = await window.electronAPI.uploadMediaToDrive();
        const mb = (res.bytesUploaded / (1024 * 1024)).toFixed(1);
        setActionResultMsg({
          ok: true,
          text: `Đã sao lưu ${res.filesUploaded} ảnh (${mb} MB) từ ${res.gamesProcessed} game lên Google Drive!`,
        });
      }
    } catch (err: any) {
      setActionResultMsg({ ok: false, text: formatUserError(err, 'Lỗi khi tải ảnh lên Google Drive.') });
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleQuickRestoreDrive = async () => {
    setRestoringDrive(true);
    setActionResultMsg(null);
    try {
      if (window.electronAPI?.downloadMediaFromDrive) {
        const res = await window.electronAPI.downloadMediaFromDrive();
        setActionResultMsg({
          ok: true,
          text: `Đã kéo thành công ${res.filesDownloaded} ảnh từ Drive về thư mục "${res.localBaseDir}"!`,
        });
      }
    } catch (err: any) {
      setActionResultMsg({ ok: false, text: formatUserError(err, 'Lỗi khi kéo ảnh từ Google Drive.') });
    } finally {
      setRestoringDrive(false);
    }
  };

  const handleApplyGdrive = async (customPath?: string) => {
    if (!window.electronAPI?.applyGoogleDriveDesktop) return;
    setApplyingGdrive(true);
    try {
      const res = await window.electronAPI.applyGoogleDriveDesktop(customPath);
      if (res.ok) {
        setMediaBaseDir(res.settings.mediaBaseDir);
        setVaultRoot(res.settings.vaultRoot);
        setHddMode(false);
        setStatusMsg({
          type: 'success',
          text: `Đã kích hoạt lưu trữ Google Drive: "${res.settings.mediaBaseDir}" (Save Vault: "${res.settings.vaultRoot}"). Ảnh chụp và Save sẽ tự động đồng bộ lên cloud!`,
        });
        await loadGdriveStatus();
      } else {
        setStatusMsg({ type: 'error', text: formatUserError(res.error, 'Không thể áp dụng ổ Google Drive') });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: formatUserError(err, 'Lỗi áp dụng ổ Google Drive') });
    } finally {
      setApplyingGdrive(false);
    }
  };

  const handleOpenGdriveDownload = () => {
    if (window.electronAPI?.openExternalUrl) {
      window.electronAPI.openExternalUrl('https://www.google.com/drive/download/');
    } else {
      window.open('https://www.google.com/drive/download/', '_blank');
    }
  };

  // Browse folders
  const handleBrowseFolder = async (field: 'screenshots' | 'media' | 'vault') => {
    if (!window.electronAPI?.browseFolder) return;
    let initialPath = '';
    if (field === 'screenshots') initialPath = screenshotsDir;
    else if (field === 'media') initialPath = mediaBaseDir;
    else if (field === 'vault') initialPath = vaultRoot;

    const chosen = await window.electronAPI.browseFolder(initialPath);
    if (chosen) {
      if (field === 'screenshots') setScreenshotsDir(chosen);
      else if (field === 'media') {
        const prevDerived = deriveSiblingSaveVaultPath(mediaBaseDir);
        const prevNested = `${mediaBaseDir.trim().replace(/[\\/]+$/, '')}\\SaveVault`;
        if (
          !vaultRoot.trim() ||
          vaultRoot.trim().toLowerCase() === prevDerived.toLowerCase() ||
          vaultRoot.trim().toLowerCase() === prevNested.toLowerCase()
        ) {
          setVaultRoot(deriveSiblingSaveVaultPath(chosen));
        }
        setMediaBaseDir(chosen);
      } else if (field === 'vault') setVaultRoot(chosen);
    }
  };

  if (!isOpen) return null;

  const activeMeta = TABS.find((tab) => tab.id === activeTab) || TABS[0];
  const ActiveTabIcon = activeMeta.icon;
  const gdriveActive = Boolean(gdriveStatus?.isCurrentlyUsed);
  const driveRoot =
    gdriveStatus?.myDrivePath ||
    (gdriveStatus?.mountedDrive ? `${gdriveStatus.mountedDrive}\\` : null);
  const driveMediaDir =
    gdriveStatus?.suggestedMediaDir ||
    (gdriveStatus?.mountedDrive ? `${gdriveStatus.mountedDrive}\\GameVault` : null);
  const quotaText = loadingDriveQuota
    ? 'Đang kiểm tra dung lượng…'
    : driveQuota
      ? `${driveQuota.formattedUsage} / ${driveQuota.formattedLimit} (${driveQuota.percentUsed}%)`
      : driveLoggedIn === false
        ? 'Chưa đăng nhập Google'
        : 'Theo dung lượng tài khoản Google';
  const fpsReady = Boolean(fpsStatus?.ready) && fpsAutoCaptureEnabled;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md animate-in fade-in duration-150">
      <div className="gv-settings relative flex h-[min(88vh,720px)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-amd-border bg-[#12141c] text-amd-text shadow-2xl">
        {/* Modal Header */}
        <div className="gv-settings-bar flex items-center justify-between gap-3 border-b border-amd-border bg-[#161822] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amd-red to-[#990018] shadow-md shadow-amd-red/25">
              <Settings className="h-4.5 w-4.5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-bold tracking-wide text-white">
                  CÀI ĐẶT &amp; TÙY CHỈNH
                </h2>
                <span className="rounded border border-amd-red/30 bg-amd-red/20 px-1.5 py-0.5 text-[10px] font-bold text-amd-red">
                  Pro
                </span>
              </div>
              <p className="truncate text-[11px] text-amd-muted">
                Phím nóng · thư mục lưu · theo dõi · ảnh bìa · Drive
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-amd-muted transition-colors hover:bg-[#202433] hover:text-white"
            title="Đóng cửa sổ cài đặt"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body: grouped sidebar + tab content */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <nav className="w-56 shrink-0 space-y-3 overflow-y-auto border-r border-amd-border bg-amd-dark/70 p-2.5">
            {TAB_GROUPS.map((group) => (
              <div key={group} className="space-y-1">
                <div className="px-2.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-amd-muted/60">
                  {group}
                </div>
                {TABS.filter((tab) => tab.group === group).map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[11px] font-semibold transition-colors ${
                        isActive
                          ? 'bg-amd-red text-white shadow-md shadow-amd-red/20'
                          : 'text-amd-muted hover:bg-[#1a1d28] hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="flex min-w-0 flex-1 flex-col">
            {/* Current tab header (stays visible while scrolling) */}
            <div className="gv-settings-bar flex items-center gap-2.5 border-b border-amd-border/60 bg-[#12141c]/95 px-5 py-2.5">
              <ActiveTabIcon className="h-4 w-4 shrink-0 text-amd-red" />
              <div className="min-w-0">
                <h3 className="truncate text-xs font-bold text-white">{activeMeta.title}</h3>
                <p className="truncate text-[10px] text-amd-muted">{activeMeta.description}</p>
              </div>
            </div>

            {loading ? (
              <div className="flex flex-1 items-center justify-center">
                <Loader2 className="h-7 w-7 animate-spin text-amd-red" />
              </div>
            ) : (
              <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
                {/* TAB 1: HOTKEY & SCREENSHOT */}
                {activeTab === 'hotkey' && (
                  <>
                    <SettingsCard
                      icon={<Camera />}
                      tone="red"
                      title="Chụp màn hình bằng phím nóng"
                      description="Tự nhận diện game đang chơi khi bấm phím nóng và phân loại ảnh vào đúng thư mục game."
                      badge={
                        <Badge tone={screenshotEnabled ? 'emerald' : 'zinc'}>
                          {screenshotEnabled ? 'ĐANG BẬT' : 'ĐÃ TẮT'}
                        </Badge>
                      }
                      flush
                    >
                      <SettingRow title="Bật / tắt chụp nhanh" description="Tắt tạm khi cần gán macro tay cầm để tránh chụp ảnh rác.">
                        <ToggleSwitch
                          checked={screenshotEnabled}
                          onChange={setScreenshotEnabled}
                          label="Bật chụp màn hình bằng phím nóng"
                        />
                      </SettingRow>
                    </SettingsCard>

                    <div className="space-y-3">
                      <SettingsCard
                        icon={<Keyboard />}
                        tone="red"
                        title="Phím chụp màn hình"
                        description="Hỗ trợ F1–F12, PrtScn, ScrollLock, Pause hoặc phím bất kỳ trên bàn phím."
                        badge={<Badge tone="zinc">Hiện tại: {screenshotHotkey}</Badge>}
                        flush
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <kbd className="flex h-10 min-w-[64px] items-center justify-center rounded-lg border-2 border-amd-red bg-amd-dark px-3 font-mono text-sm font-black tracking-wider text-white shadow-inner">
                              {screenshotHotkey}
                            </kbd>
                            <button
                              type="button"
                              data-listening-hotkey={isListeningKey ? 'true' : undefined}
                              onClick={() => setIsListeningKey(true)}
                              className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-bold transition-all ${
                                isListeningKey
                                  ? 'animate-pulse bg-amber-500 text-black shadow-lg shadow-amber-500/30'
                                  : 'border border-amd-border bg-[#202433] text-white hover:border-amd-red hover:bg-amd-red/15 hover:text-amd-red'
                              }`}
                            >
                              <Sliders className="h-3.5 w-3.5" />
                              <span>{isListeningKey ? 'Bấm một phím…' : 'Đổi phím nóng'}</span>
                            </button>
                          </div>
                          <p className="text-[10px] text-amd-muted">Nhớ bấm “Lưu cài đặt” sau khi đổi.</p>
                        </div>
                        <div className="border-t border-amd-border/60 px-4 py-3">
                          <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-amd-muted">
                            Chọn nhanh
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {POPULAR_KEYS.map((item) => {
                              const isSelected = screenshotHotkey === item.key;
                              return (
                                <button
                                  key={item.key}
                                  onClick={() => {
                                    setScreenshotHotkey(item.key);
                                    setScreenshotHotkeyVk(item.vk);
                                    setIsListeningKey(false);
                                  }}
                                  className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-bold transition-all ${
                                    isSelected
                                      ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                                      : 'border border-amd-border bg-amd-dark text-amd-muted hover:border-amd-red hover:text-white'
                                  }`}
                                >
                                  {item.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </SettingsCard>

                      <SettingsCard
                        icon={<HardDrive />}
                        tone={gdriveActive ? 'emerald' : 'blue'}
                        title={`Nơi lưu ảnh chụp (${screenshotHotkey})`}
                        badge={
                          <Badge tone={gdriveActive ? 'emerald' : 'zinc'}>
                            {gdriveActive ? 'Google Drive' : 'Ổ máy cục bộ'}
                          </Badge>
                        }
                        action={
                          <button
                            type="button"
                            onClick={() => setActiveTab('paths')}
                            className="shrink-0 rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1.5 text-[11px] font-semibold text-amd-muted transition-colors hover:border-amd-red hover:text-white"
                          >
                            Đổi đích lưu →
                          </button>
                        }
                        flush
                      >
                        <div className="grid gap-2 px-4 py-3 sm:grid-cols-2">
                          <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">
                              Thư mục hiện tại
                            </div>
                            <div className="truncate font-mono text-[11px] text-zinc-200" title={mediaBaseDir || 'Chưa chọn thư mục'}>
                              {mediaBaseDir || 'Chưa chọn thư mục'}
                            </div>
                          </div>
                          <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">
                              Ổ Google Drive
                            </div>
                            <div className={`truncate font-mono text-[11px] ${driveRoot ? 'text-emerald-400' : 'text-amd-muted'}`}>
                              {driveRoot || 'Chưa phát hiện'}
                            </div>
                          </div>
                        </div>
                        <div className="border-t border-amd-border/60 px-4 py-2.5">
                          <p className="text-[11px] leading-relaxed text-amd-muted">
                            {gdriveActive
                              ? `Ảnh chụp bay thẳng vào ổ Google Drive và tự đồng bộ lên cloud, không tốn dung lượng ổ cứng.`
                              : 'Ảnh chụp đang lưu trên ổ máy. Kích hoạt Google Drive for Desktop để ảnh tự đồng bộ lên cloud.'}
                          </p>
                        </div>
                      </SettingsCard>
                    </div>

                    <Tip title="Mẹo: gán nút chụp lên tay cầm (controller macro)" tone="amber">
                      <p>
                        🎮 Với tay cầm Flydigi, 8BitDo, DualSense, Xbox Elite, Gulikit…, bạn có thể gán nút lưng
                        (M1, M2, Back paddle) thành phím chụp <span className="font-mono font-bold text-amber-300">{screenshotHotkey}</span> trong
                        phần mềm điều khiển tay cầm.
                      </p>
                      <p className="rounded-md border border-amber-500/30 bg-black/30 p-2 text-amber-200">
                        <strong className="text-amber-300">Lưu ý:</strong> khi phần mềm tay cầm yêu cầu bấm phím để nhận
                        diện, nếu tính năng chụp đang BẬT máy sẽ chụp ngay và có thể làm phần mềm nhận sai phím.{' '}
                        <strong className="text-emerald-400">Quy trình chuẩn:</strong> TẮT chụp màn hình → gán macro →
                        BẬT lại.
                      </p>
                    </Tip>
                  </>
                )}

                {/* TAB 2: FOLDERS & STORAGE PATHS */}
                {activeTab === 'paths' && (
                  <>
                    <SettingsCard
                      icon={<FolderOpen />}
                      tone={hddMode ? 'amber' : 'red'}
                      title="Ảnh & Video (Media)"
                      description={
                        hddMode
                          ? 'Lưu tạm vào ổ nhanh khi đang chơi, tự gom sang ổ lưu trữ sau khi tắt game.'
                          : 'Lưu thẳng ảnh & video vào thư mục đích theo từng game.'
                      }
                      badge={
                        <Badge tone={hddMode ? 'amber' : 'emerald'}>
                          {hddMode ? 'HDD Mode · 2 bước' : 'Lưu trực tiếp'}
                        </Badge>
                      }
                      flush
                    >
                      <div className="px-4 py-3">
                        <SettingRow
                          bare
                          title="Chế độ HDD (lưu tạm rồi gom)"
                          description="Bật khi ổ lưu trữ chính là HDD để ổ không quay liên tục lúc chơi; tắt khi lưu thẳng lên SSD hoặc Google Drive."
                        >
                          <ToggleSwitch
                            checked={hddMode}
                            onChange={setHddMode}
                            tone="red"
                            label="Chế độ HDD"
                          />
                        </SettingRow>
                      </div>

                      <div className="border-t border-amd-border/60 px-4 py-3 space-y-3">
                        {hddMode ? (
                          <>
                            <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
                              <Field
                                label="Bước 1 · Lưu tạm khi đang chơi (SSD)"
                                hint={<>Mặc định <code className="font-mono text-white">Pictures\Screenshots</code>.</>}
                                extra={<BrowseButton onClick={() => handleBrowseFolder('screenshots')} />}
                              >
                                <input
                                  type="text"
                                  value={screenshotsDir}
                                  onChange={(e) => setScreenshotsDir(e.target.value)}
                                  className={INPUT_CLASS}
                                  spellCheck={false}
                                />
                              </Field>
                            </div>
                            <div className="rounded-lg border border-amd-border/80 bg-amd-dark/60 p-3">
                              <Field
                                label="Bước 2 · Lưu trữ chính sau khi chơi xong (HDD)"
                                hint={<>Chọn thư mục trên máy này rồi bấm “Lưu cài đặt”.</>}
                                extra={<BrowseButton onClick={() => handleBrowseFolder('media')} />}
                              >
                                <input
                                  type="text"
                                  value={mediaBaseDir}
                                  onChange={(e) => setMediaBaseDir(e.target.value)}
                                  className={INPUT_CLASS}
                                  spellCheck={false}
                                />
                              </Field>
                            </div>
                          </>
                        ) : (
                          <Field
                            label="Thư mục lưu ảnh & video"
                            hint={<>Chọn thư mục trên máy này rồi bấm “Lưu cài đặt”.</>}
                            extra={<BrowseButton onClick={() => handleBrowseFolder('media')} />}
                          >
                            <input
                              type="text"
                              value={mediaBaseDir}
                              onChange={(e) => setMediaBaseDir(e.target.value)}
                              className={INPUT_CLASS}
                              spellCheck={false}
                            />
                          </Field>
                        )}
                      </div>
                    </SettingsCard>

                    <SettingsCard
                      icon={<Layers />}
                      tone="emerald"
                      title="Save Game (Save Vault)"
                      description="Sao lưu file save game riêng biệt — không liên quan đến ảnh/video."
                      flush
                    >
                      <div className="px-4 py-3">
                        <Field
                          label="Thư mục Save Vault Root"
                          hint={
                            <>
                              Mặc định nằm cạnh thư mục Media (vd:{' '}
                              <code className="font-mono text-white">{deriveSiblingSaveVaultPath(mediaBaseDir)}</code>).
                            </>
                          }
                          extra={
                            <>
                              <button
                                type="button"
                                onClick={() => setVaultRoot(deriveSiblingSaveVaultPath(mediaBaseDir))}
                                className="rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1.5 text-[11px] font-semibold text-emerald-400 transition-colors hover:border-emerald-500/50 hover:bg-emerald-500/10"
                                title="Đặt Save Vault nằm cùng cấp với thư mục Media Game"
                              >
                                Đặt cạnh Media
                              </button>
                              <BrowseButton onClick={() => handleBrowseFolder('vault')} />
                            </>
                          }
                        >
                          <input
                            type="text"
                            value={vaultRoot}
                            onChange={(e) => setVaultRoot(e.target.value)}
                            className={INPUT_CLASS}
                            spellCheck={false}
                          />
                        </Field>
                      </div>
                      <div className="border-t border-amd-border/60 px-4 py-3">
                        <SettingRow
                          bare
                          title="Tự động backup sau mỗi phiên chơi"
                          description="Khi tắt game, GameVault tự tìm thư mục save, sao lưu bản mới và giữ 10 bản gần nhất."
                        >
                          <ToggleSwitch
                            checked={autoBackupSaves}
                            onChange={setAutoBackupSaves}
                            label="Tự động backup Save Game"
                          />
                        </SettingRow>
                      </div>
                    </SettingsCard>

                    <SettingsCard
                      icon={<HardDrive />}
                      tone="emerald"
                      title="Ổ Google Drive for Desktop"
                      description="Biến Drive thành một ổ đĩa trong PC (thường là G:), ảnh lưu thẳng vào đó và Google tự đồng bộ ngầm."
                      badge={
                        gdriveActive ? (
                          <Badge tone="emerald" icon={<CheckCircle2 className="h-3 w-3" />}>
                            Đang kích hoạt
                          </Badge>
                        ) : gdriveStatus?.mountedDrive ? (
                          <Badge tone="blue">Đã phát hiện ổ {gdriveStatus.mountedDrive}</Badge>
                        ) : (
                          <Badge tone="zinc">Chưa phát hiện</Badge>
                        )
                      }
                      action={
                        <button
                          type="button"
                          onClick={loadGdriveStatus}
                          disabled={checkingGdrive}
                          title="Quét lại ổ đĩa Google Drive"
                          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1.5 text-[11px] text-amd-muted transition-colors hover:border-[#3d445a] hover:text-white disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${checkingGdrive ? 'animate-spin text-amd-red' : ''}`} />
                          <span>Quét lại</span>
                        </button>
                      }
                    >
                      {driveRoot ? (
                        <>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">Ổ Drive</div>
                              <div className="truncate font-mono text-[11px] text-emerald-400">{driveRoot}</div>
                            </div>
                            <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">Thư mục đề xuất</div>
                              <div className="truncate font-mono text-[11px] text-zinc-300">{driveMediaDir}</div>
                            </div>
                          </div>

                          {gdriveActive ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2">
                              <span className="flex items-center gap-2 text-[11px] font-semibold text-emerald-300">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                Ảnh chụp game đang lưu thẳng vào Drive.
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleBrowseFolder('media')}
                                  className="text-[11px] text-emerald-300 underline hover:text-white"
                                >
                                  Đổi thư mục con
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleBrowseFolder('media')}
                                  disabled={applyingGdrive}
                                  className="rounded-md border border-amd-border bg-[#1a1d28] px-2 py-1 text-[11px] text-amd-muted transition-colors hover:bg-[#202433] hover:text-white disabled:opacity-50"
                                >
                                  Chọn thư mục trên máy
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                              <p className="text-[11px] text-amd-muted">
                                Trỏ Thư mục Media vào Drive và tự bật chế độ lưu trực tiếp.
                              </p>
                              <button
                                type="button"
                                onClick={() => handleApplyGdrive()}
                                disabled={applyingGdrive}
                                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:opacity-50"
                              >
                                {applyingGdrive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                                <span>Kích hoạt lưu vào Drive</span>
                              </button>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="space-y-3 rounded-lg border border-dashed border-amd-border bg-amd-dark/60 px-3 py-2.5">
                          <p className="text-[11px] leading-relaxed text-amd-muted">
                            Chưa tìm thấy ổ Google Drive trong máy. Cài <strong className="text-zinc-200">Google Drive for
                            Desktop</strong>, đăng nhập rồi bấm “Quét lại”.
                          </p>
                          <Tip title="Hướng dẫn cài Google Drive for Desktop">
                            <ol className="list-decimal space-y-1 pl-4">
                              <li>Tải và cài ứng dụng chính thức từ Google.</li>
                              <li>Đăng nhập tài khoản Google — Drive sẽ tự tạo một ổ đĩa (thường là G:).</li>
                              <li>Quay lại đây bấm “Quét lại” để kích hoạt.</li>
                            </ol>
                          </Tip>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={handleOpenGdriveDownload}
                              className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-[#202433] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:border-amd-red hover:bg-amd-red/10 hover:text-amd-red"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              <span>Tải Google Drive cho máy tính</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </SettingsCard>
                  </>
                )}

                {/* TAB 3: TRACKER & SYSTEM */}
                {activeTab === 'tracker' && (
                  <>
                    <SettingsCard
                      icon={<Clock />}
                      tone="red"
                      title="Khởi động & chạy ngầm"
                      description="Quyết định GameVault sống ở đâu và đếm giờ chơi như thế nào."
                      flush
                    >
                      <Rows>
                        <SettingRow title="Đóng cửa sổ = ẩn xuống khay" description="Nhấn X chỉ ẩn app, vẫn đếm giờ chơi. Thoát hẳn ở menu chuột phải icon khay.">
                          <ToggleSwitch checked={closeToTray} onChange={setCloseToTray} label="Ẩn xuống khay khi đóng" />
                        </SettingRow>
                        <SettingRow title="Khởi động cùng Windows" description="Tự chạy ngầm trong khay mỗi khi đăng nhập Windows.">
                          <ToggleSwitch
                            checked={appStartupEnabled}
                            onChange={setAppStartupEnabled}
                            label="Khởi động cùng Windows"
                          />
                        </SettingRow>
                        <SettingRow title="Watchdog giờ chơi" description="Đếm giờ chơi kể cả khi app đã tắt, mở app lên tự cộng vào tổng.">
                          <ToggleSwitch
                            checked={playtimeWatchEnabled}
                            onChange={setPlaytimeWatchEnabled}
                            label="Watchdog giờ chơi"
                          />
                        </SettingRow>
                      </Rows>
                    </SettingsCard>

                    <SettingsCard
                      icon={<Zap />}
                      tone="amber"
                      title="Tự động hóa"
                      description="Nhận diện game và đồng bộ dữ liệu mà không cần thao tác tay."
                      flush
                    >
                      <Rows>
                        <SettingRow title="Tự phát hiện game mới" description="Game mở lần đầu sẽ tự vào thư viện và bắt đầu tính giờ.">
                          <ToggleSwitch
                            checked={autoDetectGames}
                            onChange={setAutoDetectGames}
                            label="Tự phát hiện game mới"
                          />
                        </SettingRow>
                        <SettingRow title="Đồng bộ AMD Adrenalin" description="Đọc RGStats.db của card AMD để cập nhật game mới tức thì.">
                          <ToggleSwitch
                            checked={amdWatcherEnabled}
                            onChange={setAmdWatcherEnabled}
                            label="Đồng bộ AMD Adrenalin"
                          />
                        </SettingRow>
                        <SettingRow title="Chu kỳ quét tiến trình" description="Tần suất kiểm tra game đang chạy. 5 giây là mức tối ưu.">
                          <select
                            value={pollIntervalSeconds}
                            onChange={(e) => setPollIntervalSeconds(parseInt(e.target.value, 10))}
                            className={SELECT_CLASS}
                            aria-label="Chu kỳ quét tiến trình"
                          >
                            <option value={2}>2 giây</option>
                            <option value={3}>3 giây</option>
                            <option value={5}>5 giây (khuyên dùng)</option>
                            <option value={10}>10 giây (tiết kiệm)</option>
                          </select>
                        </SettingRow>
                      </Rows>
                    </SettingsCard>

                    <SettingsCard
                      icon={<Cloud />}
                      tone="sky"
                      title="Cộng đồng & Quyền riêng tư"
                      description="Thông báo hoạt động cộng đồng và hiển thị game đang chơi theo thời gian thực."
                      flush
                    >
                      <Rows>
                        <SettingRow
                          title="Chia sẻ game đang chơi trên Cộng đồng"
                          description="Hiển thị game bạn đang mở ở mục Đang chơi trên tab Cộng đồng theo thời gian thực. Tắt đi nếu bạn muốn chơi ẩn danh."
                        >
                          <ToggleSwitch
                            checked={shareNowPlayingEnabled}
                            onChange={setShareNowPlayingEnabled}
                            label="Chia sẻ game đang chơi trên Cộng đồng"
                          />
                        </SettingRow>
                        <SettingRow title="Bật thông báo khi chạy ngầm" description="Bấm vào thông báo Windows sẽ mở thẳng tab Thông báo.">
                          <select
                            value={communityNotifyIntervalMinutes}
                            onChange={(e) => setCommunityNotifyIntervalMinutes(parseInt(e.target.value, 10))}
                            disabled={!communityNotifyEnabled}
                            className={SELECT_CLASS}
                            aria-label="Chu kỳ kiểm tra thông báo"
                          >
                            <option value={5}>5 phút</option>
                            <option value={10}>10 phút (khuyên dùng)</option>
                            <option value={15}>15 phút</option>
                            <option value={30}>30 phút</option>
                            <option value={60}>60 phút</option>
                          </select>
                          <ToggleSwitch
                            checked={communityNotifyEnabled}
                            onChange={setCommunityNotifyEnabled}
                            label="Thông báo cộng đồng khi chạy ngầm"
                          />
                        </SettingRow>
                      </Rows>
                    </SettingsCard>

                    <SettingsCard icon={<DownloadCloud />} tone="zinc" title="Cập nhật ứng dụng">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <Badge tone="zinc">v{updateStatus?.currentVersion || '1.0.0'}</Badge>
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-amd-muted">
                            {updateStatus?.message || 'Tự động kiểm tra và tải bản cập nhật mới từ GitHub Releases.'}
                          </p>
                          {(updateStatus?.state === 'available' || updateStatus?.state === 'downloading') && (
                            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#242838]">
                              <div
                                className="h-full bg-emerald-500 transition-all duration-300"
                                style={{
                                  width: `${Math.max(
                                    5,
                                    updateStatus.state === 'downloading' && typeof updateStatus.percent === 'number'
                                      ? updateStatus.percent
                                      : 5
                                  )}%`,
                                }}
                              />
                            </div>
                          )}
                        </div>
                        {updateStatus?.state === 'downloaded' ? (
                          <button
                            onClick={() => window.electronAPI?.installUpdate?.()}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white transition-colors hover:bg-emerald-500"
                          >
                            Cài đặt &amp; khởi động lại
                          </button>
                        ) : (
                          <button
                            onClick={() => window.electronAPI?.checkForUpdates?.()}
                            disabled={
                              updateStatus?.state === 'checking' ||
                              updateStatus?.state === 'available' ||
                              updateStatus?.state === 'downloading'
                            }
                            className="rounded-lg border border-[#2e3446] bg-[#1f2433] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#2a3044] disabled:opacity-50"
                          >
                            {updateStatus?.state === 'checking'
                              ? 'Đang kiểm tra…'
                              : updateStatus?.state === 'available'
                                ? 'Đang chuẩn bị tải…'
                                : updateStatus?.state === 'downloading'
                                  ? 'Đang tải…'
                                  : 'Kiểm tra cập nhật'}
                          </button>
                        )}
                      </div>
                      <div className="border-t border-amd-border/60 pt-3">
                        <SettingRow
                          bare
                          title="Tự động cập nhật trong nền"
                          description="Tự cài bản mới và khởi động lại vào khay hệ thống khi cửa sổ đang ẩn và không chơi game."
                        >
                          <ToggleSwitch
                            checked={autoUpdateInBackground}
                            onChange={setAutoUpdateInBackground}
                            label="Tự động cập nhật trong nền"
                          />
                        </SettingRow>
                      </div>
                    </SettingsCard>
                  </>
                )}

                {/* TAB 4: PERFORMANCE & HARDWARE */}
                {activeTab === 'performance' && (
                  <>
                    <SettingsCard
                      icon={<Activity />}
                      tone="emerald"
                      title="Đo FPS bằng PresentMon"
                      description="Lưu FPS trung bình, 1% low và cấu hình phần cứng cho mỗi phiên chơi."
                      badge={
                        <Badge
                          tone={
                            fpsStatus?.taskStale
                              ? 'amber'
                              : fpsReady
                                ? 'emerald'
                                : fpsStatus?.ready
                                  ? 'amber'
                                  : 'zinc'
                          }
                        >
                          {fpsStatus?.taskStale
                            ? 'CẦN BẬT LẠI'
                            : fpsReady
                              ? 'SẴN SÀNG'
                              : fpsStatus?.ready
                                ? 'ĐANG TẮT'
                                : 'CHƯA BẬT'}
                        </Badge>
                      }
                      action={
                        (!fpsStatus?.ready || !fpsAutoCaptureEnabled) && (
                          <button
                            onClick={handleSetupFps}
                            disabled={settingUpFps}
                            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-[11px] font-bold text-white shadow-lg shadow-emerald-600/25 transition-all hover:bg-emerald-500 disabled:opacity-50"
                          >
                            {settingUpFps ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
                            <span>{settingUpFps ? 'Đang chờ UAC…' : 'Bật đo FPS'}</span>
                          </button>
                        )
                      }
                    >
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <Badge tone={fpsStatus?.presentMonFound ? 'emerald' : 'zinc'}>
                          PresentMon {fpsStatus?.presentMonFound ? '✓' : '✗'}
                        </Badge>
                        <Badge tone={fpsStatus?.taskInstalled ? 'emerald' : 'zinc'}>
                          Scheduled Task {fpsStatus?.taskInstalled ? '✓' : '✗'}
                        </Badge>
                      </div>
                      {fpsStatus?.taskStale && (
                        <Tip title="Script tác vụ đo FPS cũ không còn tồn tại" tone="amber">
                          <p>
                            Đường dẫn script cũ của tác vụ GameVaultFPS không còn trên ổ đĩa. Bấm “Bật đo FPS” một lần
                            để chuyển sang thư mục dùng chung cố định (dùng được cho cả bản cài đặt, Portable và Dev).
                          </p>
                        </Tip>
                      )}
                      {!fpsStatus?.ready && !fpsStatus?.taskStale && (
                        <Tip title="Chỉ cần xác nhận UAC một lần" tone="amber">
                          <p>PresentMon hỗ trợ mọi GPU (NVIDIA / AMD / Intel).</p>
                          <p>
                            Máy chưa có PresentMon thì app tự tải bản chính thức từ GitHub (~1MB). Chờ hộp thoại Windows
                            hiện lên và xác nhận một lần, sau đó đo FPS chạy tự động ở nền.
                          </p>
                        </Tip>
                      )}
                    </SettingsCard>

                    <SettingsCard icon={<Zap />} tone="amber" title="Tùy chọn ghi FPS" flush>
                      <Rows>
                        <SettingRow title="Tự động ghi FPS khi chơi" description="Lưu số đo theo phiên trên máy này.">
                          <ToggleSwitch
                            checked={fpsAutoCaptureEnabled}
                            onChange={(next) => {
                              setFpsAutoCaptureEnabled(next);
                              if (!next) setFpsAutoShareEnabled(false);
                            }}
                            label="Tự động ghi FPS"
                          />
                        </SettingRow>
                        <SettingRow
                          title="Tự chia sẻ báo cáo lên Cộng đồng"
                          description="Công khai tên hồ sơ, FPS và cấu hình đồ họa sau phiên đo hợp lệ."
                        >
                          <ToggleSwitch
                            checked={fpsAutoShareEnabled}
                            onChange={setFpsAutoShareEnabled}
                            disabled={!fpsAutoCaptureEnabled}
                            label="Tự chia sẻ báo cáo FPS"
                          />
                        </SettingRow>
                      </Rows>
                    </SettingsCard>

                    <SettingsCard
                      icon={<Sparkles />}
                      tone="sky"
                      title="Hiệu ứng nền theme"
                      description="Áp dụng cho mọi theme, kể cả theme ra mắt sau này."
                      badge={
                        <Badge tone={themeMotionPaused ? 'zinc' : 'emerald'}>
                          {themeMotionPaused ? 'ĐANG DỪNG' : 'ĐANG CHẠY'}
                        </Badge>
                      }
                    >
                      <Rows>
                        <SettingRow
                          title="Tạm dừng hiệu ứng nền"
                          description="Dừng video, hạt nền và animation CSS của theme."
                        >
                          <ToggleSwitch
                            checked={themeMotionPaused}
                            onChange={updateThemeMotionPaused}
                            label="Tạm dừng hiệu ứng nền"
                          />
                        </SettingRow>
                      </Rows>
                      <Tip title="Áp dụng chung mọi theme" tone="blue">
                        <p>
                          Cờ này đọc ở lớp nền theme dùng chung, nên theme mới
                          thêm sau này cũng tự dừng và phát lại đúng.
                        </p>
                      </Tip>
                    </SettingsCard>

                    <SettingsCard
                      icon={<Layers />}
                      tone="red"
                      title="Thông tin phần cứng"
                      action={
                        <button
                          onClick={handleRefreshHardware}
                          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1.5 text-[11px] font-bold text-amd-muted transition-all hover:border-amd-red hover:text-white"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Cập nhật</span>
                        </button>
                      }
                    >
                      {hardwareInfo ? (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">CPU</div>
                            <div className="truncate text-[11px] font-semibold text-amd-text" title={hardwareInfo.cpu_name}>
                              {hardwareInfo.cpu_name || '—'}
                            </div>
                            <div className="text-[10px] text-amd-muted">
                              {hardwareInfo.cpu_cores} nhân / {hardwareInfo.cpu_threads} luồng
                            </div>
                          </div>
                          <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">GPU</div>
                            {hardwareInfo.gpus.length > 0 ? (
                              hardwareInfo.gpus.map((g, i) => (
                                <div key={i} className="truncate text-[11px] font-semibold text-amd-text" title={g.name}>
                                  {g.name} {g.vram_mb > 0 ? `· ${(g.vram_mb / 1024).toFixed(1)} GB` : ''}
                                </div>
                              ))
                            ) : (
                              <div className="text-[11px] text-amd-muted">—</div>
                            )}
                          </div>
                          <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">RAM &amp; màn hình</div>
                            <div className="text-[11px] font-semibold text-amd-text">
                              {hardwareInfo.ram_gb ? `${hardwareInfo.ram_gb} GB RAM` : '—'}
                              {hardwareInfo.display?.width
                                ? ` · ${hardwareInfo.display.width}×${hardwareInfo.display.height} @ ${hardwareInfo.display.refresh_hz}Hz`
                                : ''}
                            </div>
                          </div>
                          <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">Hệ điều hành</div>
                            <div className="truncate text-[11px] font-semibold text-amd-text">{hardwareInfo.os_name || '—'}</div>
                            <div className="text-[10px] text-amd-muted">
                              Build {hardwareInfo.os_build || '—'} · {new Date(hardwareInfo.collected_at).toLocaleString('vi-VN')}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-[11px] text-amd-muted">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Đang thu thập thông tin phần cứng…</span>
                        </div>
                      )}
                    </SettingsCard>
                  </>
                )}

                {/* TAB 5: OVERLAY & ELECTRICITY POWER */}
                {activeTab === 'overlay' && (() => {
                  const overlayConflict = hasOverlayScreenshotHotkeyConflict(
                    overlayConfig.toggleHotkey,
                    overlayConfig.toggleHotkeyVk,
                    screenshotHotkey,
                    screenshotHotkeyVk,
                  );
                  const effectivePricing = resolveEffectivePricing(powerConfig.pricing);
                  const enabledMetricCount = Object.values(overlayConfig.metrics).filter(Boolean).length;
                  const detectedFormFactor = livePowerSnapshot?.deviceFormFactor ?? 'unknown';
                  const isNonDesktopBlocked =
                    detectedFormFactor === 'laptop' ||
                    detectedFormFactor === 'handheld' ||
                    detectedFormFactor === 'mini_pc';
                  const isUnknownChassis = detectedFormFactor === 'unknown';
                  const isBatteryPsuBypassed =
                    Boolean(livePowerSnapshot?.onBattery) && detectedFormFactor !== 'desktop';
                  const coolingBadgeTone: Tone =
                    detectedFormFactor === 'desktop' && livePowerSnapshot?.hasDiscreteFans
                      ? 'emerald'
                      : isNonDesktopBlocked
                        ? 'zinc'
                        : 'amber';
                  const coolingBadgeLabel =
                    detectedFormFactor === 'desktop'
                      ? livePowerSnapshot?.hasDiscreteFans
                        ? 'Desktop · Có quạt tản rời'
                        : 'Desktop · Không có quạt rời (0 W)'
                      : detectedFormFactor === 'laptop'
                        ? 'Laptop · Không có quạt tản rời → 0 W'
                        : detectedFormFactor === 'handheld'
                          ? 'Handheld · Không có quạt tản rời → 0 W'
                          : detectedFormFactor === 'mini_pc'
                            ? 'Mini-PC / AIO · Không có quạt tản rời → 0 W'
                            : 'Chưa rõ vỏ máy (BIOS Unknown) → tự động 0 W';
                  const activePsuPreset = PSU_EFFICIENCY_PRESETS.find(
                    (preset) => Math.round(preset.efficiency * 100) === Math.round(powerConfig.psuEfficiency * 100),
                  );
                  return (
                    <>
                      {/* Card 1: Overlay Trực tiếp */}
                      <SettingsCard
                        icon={<Eye />}
                        tone="emerald"
                        title="Overlay Trực tiếp (FPS · Điện năng)"
                        description="Hiển thị cửa sổ trong suốt luôn nổi trên game mà không can thiệp vào tiến trình game. Mọi thay đổi Overlay áp dụng trực tiếp ngay lập tức."
                        badge={
                          <Badge tone={overlayConfig.enabled ? 'emerald' : 'zinc'}>
                            {overlayConfig.enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}
                          </Badge>
                        }
                        action={
                          <ToggleSwitch
                            checked={overlayConfig.enabled}
                            onChange={(next) => void handleToggleOverlayEnabled(next)}
                            disabled={togglingOverlay}
                            label="Bật / tắt Overlay trực tiếp"
                          />
                        }
                      >
                        {overlayConflict && (
                          <ResultBanner ok={false}>
                            <span className="flex items-center gap-1.5">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>
                                Phím nóng Overlay (<strong>{overlayConfig.toggleHotkey}</strong>) đang trùng với phím chụp màn hình (<strong>{screenshotHotkey}</strong>). Hãy đổi sang phím khác để tránh xung đột.
                              </span>
                            </span>
                          </ResultBanner>
                        )}

                        <Field
                          label="Phím nóng bật/tắt Overlay"
                          hint="Nhấn phím này ngay cả khi đang chơi game để hiện/ẩn Overlay tức thì."
                          extra={<Badge tone="zinc">Hiện tại: {overlayConfig.toggleHotkey}</Badge>}
                        >
                          <div className="flex flex-wrap gap-1.5">
                            {OVERLAY_HOTKEY_OPTIONS.map((opt) => {
                              const isSelected = overlayConfig.toggleHotkey === opt.key;
                              const isConflicting = hasOverlayScreenshotHotkeyConflict(
                                opt.key,
                                opt.vk,
                                screenshotHotkey,
                                screenshotHotkeyVk,
                              );
                              return (
                                <button
                                  key={opt.key}
                                  type="button"
                                  disabled={isConflicting && !isSelected}
                                  title={
                                    isConflicting
                                      ? `Đang trùng với phím chụp màn hình (${screenshotHotkey})`
                                      : `Chọn phím ${opt.label}`
                                  }
                                  onClick={() => {
                                    if (isConflicting) {
                                      setStatusMsg({
                                        type: 'error',
                                        text: `Phím ${opt.label} đang được dùng để chụp màn hình.`,
                                      });
                                      return;
                                    }
                                    updateOverlayLive((prev) => ({
                                      ...prev,
                                      toggleHotkey: opt.key,
                                      toggleHotkeyVk: opt.vk,
                                    }));
                                  }}
                                  className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-bold transition-all ${
                                    isSelected
                                      ? isConflicting
                                        ? 'border border-rose-500 bg-rose-500/20 text-rose-300'
                                        : 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                                      : isConflicting
                                        ? 'cursor-not-allowed border border-rose-500/30 bg-rose-500/5 text-rose-400/60 line-through'
                                        : 'border border-amd-border bg-amd-dark text-amd-muted hover:border-emerald-400 hover:text-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </Field>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <Field label="Vị trí trên màn hình">
                            <div className="flex flex-wrap gap-1.5">
                              {OVERLAY_POSITIONS.map((pos) => (
                                <button
                                  key={pos}
                                  type="button"
                                  onClick={() => updateOverlayLive((prev) => ({ ...prev, position: pos }))}
                                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-all ${
                                    overlayConfig.position === pos
                                      ? 'bg-amd-red text-white'
                                      : 'border border-amd-border bg-amd-dark text-amd-muted hover:text-white'
                                  }`}
                                >
                                  {OVERLAY_POSITION_LABELS[pos]}
                                </button>
                              ))}
                            </div>
                          </Field>

                          <Field label="Kiểu bố cục (Layout)">
                            <div className="flex flex-wrap gap-1.5">
                              {OVERLAY_LAYOUTS.map((lay) => (
                                <button
                                  key={lay}
                                  type="button"
                                  title={OVERLAY_LAYOUT_LABELS[lay].hint}
                                  onClick={() => updateOverlayLive((prev) => ({ ...prev, layout: lay }))}
                                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-all ${
                                    overlayConfig.layout === lay
                                      ? 'bg-amd-red text-white'
                                      : 'border border-amd-border bg-amd-dark text-amd-muted hover:text-white'
                                  }`}
                                >
                                  {OVERLAY_LAYOUT_LABELS[lay].label}
                                </button>
                              ))}
                            </div>
                          </Field>
                        </div>

                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                          <Field label="Lề ngang X (px)">
                            <input
                              type="number"
                              min={0}
                              max={400}
                              value={overlayConfig.offsetX}
                              onChange={(e) =>
                                updateOverlayLive(
                                  (prev) => ({
                                    ...prev,
                                    offsetX: Math.round(clampNumber(e.target.value, 0, 400, 16)),
                                  }),
                                  { debounceMs: 60 },
                                )
                              }
                              className={INPUT_CLASS}
                            />
                          </Field>
                          <Field label="Lề dọc Y (px)">
                            <input
                              type="number"
                              min={0}
                              max={400}
                              value={overlayConfig.offsetY}
                              onChange={(e) =>
                                updateOverlayLive(
                                  (prev) => ({
                                    ...prev,
                                    offsetY: Math.round(clampNumber(e.target.value, 0, 400, 16)),
                                  }),
                                  { debounceMs: 60 },
                                )
                              }
                              className={INPUT_CLASS}
                            />
                          </Field>
                          <Field
                            label={<span id="overlay-opacity-label">Độ đậm overlay</span>}
                            extra={
                              <span className="font-mono text-[11px] font-bold text-white">
                                {Math.round(overlayConfig.opacity * 100) === 0
                                  ? '0% (Trong suốt)'
                                  : `${Math.round(overlayConfig.opacity * 100)}%`}
                              </span>
                            }
                          >
                            <div>
                              <input
                                type="range"
                                aria-labelledby="overlay-opacity-label"
                                min={0}
                                max={100}
                                step={5}
                                value={Math.round(overlayConfig.opacity * 100)}
                                onChange={(e) =>
                                  updateOverlayLive(
                                    (prev) => ({
                                      ...prev,
                                      opacity: clampNumber(Number(e.target.value) / 100, 0, 1, 0.85),
                                    }),
                                    { debounceMs: 40 },
                                  )
                                }
                                className="w-full accent-amd-red"
                              />
                              <div className="mt-0.5 flex justify-between text-[9px] text-amd-muted">
                                <span>Ẩn hoàn toàn</span>
                                <span>Đậm</span>
                              </div>
                            </div>
                          </Field>
                          <Field
                            label="Tỉ lệ (Scale)"
                            extra={
                              <span className="font-mono text-[11px] font-bold text-white">
                                {Math.round(overlayConfig.scale * 100)}%
                              </span>
                            }
                          >
                            <input
                              type="range"
                              min={75}
                              max={150}
                              step={5}
                              value={Math.round(overlayConfig.scale * 100)}
                              onChange={(e) =>
                                updateOverlayLive(
                                  (prev) => ({
                                    ...prev,
                                    scale: clampNumber(Number(e.target.value) / 100, 0.75, 1.5, 1),
                                  }),
                                  { debounceMs: 40 },
                                )
                              }
                              className="w-full accent-amd-red"
                            />
                          </Field>
                        </div>

                        <div className="divide-y divide-amd-border/60 rounded-lg border border-amd-border/60 bg-amd-dark/50">
                          <SettingRow
                            title="Chỉ hiện khi đang chơi game"
                            description="Tự ẩn Overlay ở màn hình Desktop; việc đo điện năng 24/7 vẫn chạy ngầm bình thường."
                          >
                            <ToggleSwitch
                              checked={overlayConfig.onlyShowWhenPlaying}
                              onChange={(next) =>
                                updateOverlayLive((prev) => ({ ...prev, onlyShowWhenPlaying: next }))
                              }
                              label="Chỉ hiện khi đang chơi game"
                            />
                          </SettingRow>
                          <SettingRow
                            title="Xuyên chuột (Click-through)"
                            description="Chuột bấm xuyên qua Overlay vào thẳng game, không bao giờ cướp focus."
                          >
                            <ToggleSwitch
                              checked={overlayConfig.clickThrough}
                              onChange={(next) =>
                                updateOverlayLive((prev) => ({ ...prev, clickThrough: next }))
                              }
                              label="Xuyên chuột Overlay"
                            />
                          </SettingRow>
                        </div>

                        {/* PresentMon readiness */}
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amd-border/60 bg-amd-dark px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="font-semibold text-white">Đo FPS (PresentMon / GameVaultFPS):</span>
                            <Badge tone={fpsStatus?.ready ? 'emerald' : fpsStatus?.taskStale ? 'amber' : 'zinc'}>
                              {fpsStatus?.ready
                                ? 'Sẵn sàng'
                                : fpsStatus?.taskStale
                                  ? 'Cần cập nhật lại'
                                  : 'Chưa bật'}
                            </Badge>
                          </div>
                          {!fpsStatus?.ready && (
                            <button
                              type="button"
                              onClick={handleSetupFps}
                              disabled={settingUpFps}
                              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
                            >
                              {settingUpFps ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Power className="h-3.5 w-3.5" />
                              )}
                              <span>{settingUpFps ? 'Đang chờ UAC…' : 'Bật đo FPS'}</span>
                            </button>
                          )}
                        </div>

                        <Tip title="Anti-Cheat & chế độ Borderless Windowed (Không tiêm DLL)" tone="blue">
                          <p>
                            GameVault <strong>KHÔNG inject DLL</strong> và không hook vào bộ nhớ game (an toàn với
                            Vanguard, EAC, BattlEye). Số đo FPS dùng Windows ETW qua PresentMon và hiển thị bằng
                            cửa sổ trong suốt xuyên chuột.
                          </p>
                          <p>
                            Để Overlay nổi trên game có Anti-Cheat nghiêm ngặt hoặc tránh bị ẩn khi chơi toàn màn
                            hình, hãy chọn chế độ đồ họa <strong>Borderless Windowed (Toàn màn hình không viền)</strong>{' '}
                            trong game.
                          </p>
                        </Tip>
                      </SettingsCard>

                      {/* Card 2: Granular Metric Toggles (18 toggles) */}
                      <SettingsCard
                        icon={<Sliders />}
                        tone="sky"
                        title="Tùy chọn từng chỉ số trên Overlay"
                        description={`Chọn bật/tắt riêng lẻ từng thông số hiển thị trên Overlay (${enabledMetricCount}/${OVERLAY_METRIC_ITEMS.length} đang bật).`}
                        action={
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                updateOverlayLive((prev) => ({
                                  ...prev,
                                  metrics: applyBasicOverlayMetricsPreset(),
                                }))
                              }
                              className="rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1 text-[11px] font-semibold text-amd-muted transition-colors hover:border-sky-400 hover:text-white"
                            >
                              Chỉ cơ bản
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateOverlayLive((prev) => ({
                                  ...prev,
                                  metrics: applyAllOverlayMetricsPreset(),
                                }))
                              }
                              className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-300 transition-colors hover:bg-sky-500/25 hover:text-white"
                            >
                              Bật tất cả
                            </button>
                          </div>
                        }
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {OVERLAY_METRIC_ITEMS.map((item) => (
                            <div
                              key={item.key}
                              className="flex items-center justify-between gap-3 rounded-lg border border-amd-border/60 bg-amd-dark/70 px-3 py-2"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-white">{item.label}</div>
                                <div className="truncate text-[10px] text-amd-muted" title={item.description}>
                                  {item.description}
                                </div>
                              </div>
                              <ToggleSwitch
                                checked={Boolean(overlayConfig.metrics[item.key])}
                                onChange={(next) =>
                                  updateOverlayLive((prev) => ({
                                    ...prev,
                                    metrics: {
                                      ...prev.metrics,
                                      [item.key]: next,
                                    },
                                  }))
                                }
                                label={item.label}
                              />
                            </div>
                          ))}
                        </div>
                      </SettingsCard>

                      {/* Card 3: Hardware & Monitor Power Sources */}
                      <SettingsCard
                        icon={<Cpu />}
                        tone="amber"
                        title="Nguồn đo Phần cứng & Màn hình"
                        description="Đo công suất VGA + CPU + Màn hình, kèm tự động ước tính LED quạt tản 5 W trên Desktop có quạt tản rời. RAM và SSD vẫn được loại trừ."
                      >
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/90">
                          Hệ thống tổng hợp công suất từ <strong>VGA + CPU + Màn hình</strong>
                          {' '}và tự động cộng ước tính <strong>LED quạt tản (5 W)</strong> chỉ khi xác nhận là{' '}
                          <strong>Desktop có quạt tản rời</strong> (Laptop/Mini-PC luôn 0 W; RAM, SSD và mainboard vẫn
                          được loại trừ).
                        </div>

                        {/* PSU Efficiency */}
                        <div className="space-y-2.5 rounded-lg border border-amd-border/60 bg-amd-dark/60 p-3">
                          <SettingRow
                            bare
                            title={
                              <span className="flex flex-wrap items-center gap-2">
                                <span>Áp dụng hiệu suất nguồn PSU</span>
                                <Badge tone={Math.round(powerConfig.psuEfficiency * 100) === 88 ? 'emerald' : 'amber'}>
                                  {activePsuPreset
                                    ? `${activePsuPreset.label} (${Math.round(activePsuPreset.efficiency * 100)}%${activePsuPreset.id === 'silver' ? ' · Mặc định' : ''})`
                                    : `Tùy chỉnh (${Math.round(powerConfig.psuEfficiency * 100)}%)`}
                                </Badge>
                                {isBatteryPsuBypassed && (
                                  <Badge tone="sky">Đang dùng pin · Bỏ qua hao hụt (100%)</Badge>
                                )}
                              </span>
                            }
                            description="Quy đổi từ công suất DC sang điện lưới AC cho CPU + VGA + LED quạt: (VGA + CPU + LED quạt) / Hiệu suất + Màn hình. Mặc định: 80 Plus Silver (88%). Màn hình cắm điện AC trực tiếp nên không nhân hệ số PSU. Khi laptop/handheld rút sạc chạy pin, hệ thống tự động bỏ qua hao hụt nguồn (100%)."
                          >
                            <ToggleSwitch
                              checked={powerConfig.psuEfficiencyEnabled}
                              onChange={(next) =>
                                setPowerConfig((prev) => ({ ...prev, psuEfficiencyEnabled: next }))
                              }
                              label="Áp dụng hiệu suất nguồn PSU"
                            />
                          </SettingRow>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {PSU_EFFICIENCY_PRESETS.map((preset) => {
                              const presetPct = Math.round(preset.efficiency * 100);
                              const isSelected = Math.round(powerConfig.psuEfficiency * 100) === presetPct;
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  disabled={!powerConfig.psuEfficiencyEnabled}
                                  onClick={() =>
                                    setPowerConfig((prev) => ({
                                      ...prev,
                                      psuEfficiency: preset.efficiency,
                                    }))
                                  }
                                  className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors disabled:opacity-40 ${
                                    isSelected
                                      ? 'bg-amber-500 text-black font-bold'
                                      : 'border border-amd-border bg-amd-dark text-amd-muted hover:border-amber-400 hover:text-white'
                                  }`}
                                >
                                  {preset.label} {presetPct}%{preset.id === 'silver' ? ' · Mặc định' : ''}
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex flex-wrap items-center gap-3 pt-0.5">
                            <span className="text-[11px] font-semibold text-amd-muted">
                              Hiệu suất PSU (60%–100%):
                            </span>
                            <input
                              type="range"
                              min={60}
                              max={100}
                              step={1}
                              disabled={!powerConfig.psuEfficiencyEnabled}
                              value={Math.round(powerConfig.psuEfficiency * 100)}
                              onChange={(e) =>
                                setPowerConfig((prev) => ({
                                  ...prev,
                                  psuEfficiency: clampNumber(
                                    Number(e.target.value) / 100,
                                    0.6,
                                    1.0,
                                    DEFAULT_PSU_EFFICIENCY,
                                  ),
                                }))
                              }
                              className="min-w-[140px] flex-1 accent-amber-400 disabled:opacity-40"
                            />
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min={60}
                                max={100}
                                disabled={!powerConfig.psuEfficiencyEnabled}
                                value={Math.round(powerConfig.psuEfficiency * 100)}
                                onChange={(e) =>
                                  setPowerConfig((prev) => ({
                                    ...prev,
                                    psuEfficiency: clampNumber(
                                      Number(e.target.value) / 100,
                                      0.6,
                                      1.0,
                                      DEFAULT_PSU_EFFICIENCY,
                                    ),
                                  }))
                                }
                                className="w-16 rounded-lg border border-amd-border bg-amd-dark px-2 py-1 text-right font-mono text-[11px] text-white outline-none focus:border-amber-400 disabled:opacity-40"
                              />
                              <span className="font-mono text-[11px] text-amd-muted">%</span>
                            </div>
                          </div>
                        </div>

                        {/* System Base Estimation (Mainboard + RAM + SSD/HDD) */}
                        <div className="space-y-2.5 rounded-lg border border-amd-border/60 bg-amd-dark/60 p-3">
                          <SettingRow
                            bare
                            title={
                              <span className="flex flex-wrap items-center gap-2">
                                <HardDrive className="h-3.5 w-3.5 text-teal-400" />
                                <span>Nền hệ thống (Mainboard + RAM + SSD/HDD)</span>
                                <Badge tone="emerald">
                                  {livePowerSnapshot?.systemBaseDetail
                                    ? [
                                        livePowerSnapshot.systemBaseDetail.chipset ??
                                          (livePowerSnapshot.deviceFormFactor === 'laptop'
                                            ? 'Laptop'
                                            : livePowerSnapshot.deviceFormFactor === 'mini_pc'
                                              ? 'Mini-PC'
                                              : 'Desktop'),
                                        livePowerSnapshot.systemBaseDetail.ramCount > 0
                                          ? `${livePowerSnapshot.systemBaseDetail.ramCount}×${livePowerSnapshot.systemBaseDetail.ramTypeLabel ?? 'RAM'}`
                                          : null,
                                        livePowerSnapshot.systemBaseDetail.diskSummary,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')
                                    : 'Tự động'}
                                </Badge>
                              </span>
                            }
                            description={
                              livePowerSnapshot?.systemBaseDetail
                                ? `Tự ước tính theo phần cứng: Main ${livePowerSnapshot.systemBaseDetail.motherboardWatts.toFixed(1)} W + RAM ${livePowerSnapshot.systemBaseDetail.ramWatts.toFixed(1)} W + Ổ đĩa ${livePowerSnapshot.systemBaseDetail.diskWatts.toFixed(1)} W = ${livePowerSnapshot.systemBaseDetail.estimatedTotalWatts.toFixed(1)} W trên đường DC.`
                                : 'Tự ước tính công suất nền của Mainboard, RAM (DDR3/4/5) và ổ SSD/HDD trên đường DC.'
                            }
                          >
                            <ToggleSwitch
                              checked={powerConfig.systemBaseEnabled}
                              onChange={(next) =>
                                setPowerConfig((prev) => ({ ...prev, systemBaseEnabled: next }))
                              }
                              label="Nền hệ thống (Mainboard + RAM + SSD/HDD)"
                            />
                          </SettingRow>

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amd-border/50 pt-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-semibold text-amd-muted">
                                Công suất nền hệ thống (0–150 W):
                              </span>
                              <input
                                type="number"
                                min={MIN_SYSTEM_BASE_WATTS}
                                max={MAX_SYSTEM_BASE_WATTS}
                                step={0.5}
                                disabled={!powerConfig.systemBaseEnabled}
                                placeholder={
                                  livePowerSnapshot?.systemBaseDetail
                                    ? `Tự động (${livePowerSnapshot.systemBaseDetail.estimatedTotalWatts.toFixed(1)} W)`
                                    : `Tự động (${DEFAULT_SYSTEM_BASE_DESKTOP_WATTS} W)`
                                }
                                value={powerConfig.systemBaseWattsOverride ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  setPowerConfig((prev) => ({
                                    ...prev,
                                    systemBaseWattsOverride:
                                      raw === ''
                                        ? null
                                        : Math.round(
                                            clampNumber(
                                              raw,
                                              MIN_SYSTEM_BASE_WATTS,
                                              MAX_SYSTEM_BASE_WATTS,
                                              DEFAULT_SYSTEM_BASE_DESKTOP_WATTS,
                                            ) * 10,
                                          ) / 10,
                                  }));
                                }}
                                className="w-36 rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1 font-mono text-[11px] text-white outline-none focus:border-teal-400 disabled:opacity-40"
                              />
                              <span className="text-[11px] text-amd-muted">W</span>
                              {powerConfig.systemBaseWattsOverride !== null && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPowerConfig((prev) => ({ ...prev, systemBaseWattsOverride: null }))
                                  }
                                  className="rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1 text-[11px] font-semibold text-amd-muted hover:text-white"
                                >
                                  Về tự động
                                </button>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-teal-300">
                              Đang áp dụng:{' '}
                              <strong>
                                {livePowerSnapshot ? `${(livePowerSnapshot.systemBaseWatts ?? 0).toFixed(1)} W` : '--'}
                              </strong>
                            </span>
                          </div>
                        </div>

                        {/* Fan LED Estimation (Desktop discrete fans) */}
                        <div className="space-y-2.5 rounded-lg border border-amd-border/60 bg-amd-dark/60 p-3">
                          <SettingRow
                            bare
                            title={
                              <span className="flex flex-wrap items-center gap-2">
                                <Fan className="h-3.5 w-3.5 text-purple-400" />
                                <span>Ước tính LED quạt tản gió (Desktop)</span>
                                <Badge tone={coolingBadgeTone}>{coolingBadgeLabel}</Badge>
                              </span>
                            }
                            description={
                              isNonDesktopBlocked
                                ? 'Thiết bị này được nhận diện là Laptop / Mini-PC / Handheld nên công suất LED quạt tản rời luôn là 0 W.'
                                : 'Tự động cộng 5 W cho LED 5V ARGB quạt tản gió trên Desktop có quạt tản rời. Khi BIOS báo vỏ máy Unknown, chế độ tự động giữ 0 W trừ khi bạn nhập tay bên dưới.'
                            }
                          >
                            <ToggleSwitch
                              checked={powerConfig.fanLedEnabled}
                              onChange={(next) =>
                                setPowerConfig((prev) => ({ ...prev, fanLedEnabled: next }))
                              }
                              label="Ước tính LED quạt tản gió (Desktop)"
                            />
                          </SettingRow>

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amd-border/50 pt-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-semibold text-amd-muted">
                                Công suất LED quạt (0–50 W):
                              </span>
                              <input
                                type="number"
                                min={MIN_FAN_LED_WATTS}
                                max={MAX_FAN_LED_WATTS}
                                step={0.5}
                                disabled={!powerConfig.fanLedEnabled || isNonDesktopBlocked}
                                placeholder={
                                  isNonDesktopBlocked
                                    ? '0 W (Khóa)'
                                    : isUnknownChassis
                                      ? '0 W (Tự động)'
                                      : `Tự động (${DEFAULT_FAN_LED_WATTS} W)`
                                }
                                value={isNonDesktopBlocked ? '0' : powerConfig.fanLedWattsOverride ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  setPowerConfig((prev) => ({
                                    ...prev,
                                    fanLedWattsOverride:
                                      raw === ''
                                        ? null
                                        : Math.round(
                                            clampNumber(
                                              raw,
                                              MIN_FAN_LED_WATTS,
                                              MAX_FAN_LED_WATTS,
                                              DEFAULT_FAN_LED_WATTS,
                                            ) * 10,
                                          ) / 10,
                                  }));
                                }}
                                className="w-36 rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1 font-mono text-[11px] text-white outline-none focus:border-purple-400 disabled:opacity-40"
                              />
                              <span className="text-[11px] text-amd-muted">W</span>
                              {!isNonDesktopBlocked && powerConfig.fanLedWattsOverride !== null && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPowerConfig((prev) => ({ ...prev, fanLedWattsOverride: null }))
                                  }
                                  className="rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1 text-[11px] font-semibold text-amd-muted hover:text-white"
                                >
                                  Về tự động
                                </button>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-purple-300">
                              Đang áp dụng:{' '}
                              <strong>
                                {livePowerSnapshot ? `${(livePowerSnapshot.fanLedWatts ?? 0).toFixed(1)} W` : '--'}
                              </strong>
                            </span>
                          </div>
                        </div>

                        {/* CPU TDP Override */}
                        <Field
                          label="Ghi đè TDP CPU (Tùy chọn)"
                          hint={
                            hardwareInfo?.cpu_name
                              ? `CPU phát hiện: ${hardwareInfo.cpu_name}. Để trống để tự động nhận diện theo preset/ước tính.`
                              : 'Để trống để tự động nhận diện TDP theo dòng CPU.'
                          }
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={MIN_CPU_TDP_WATTS}
                              max={MAX_CPU_TDP_WATTS}
                              placeholder="Tự động (vd: 65, 125)"
                              value={powerConfig.cpuTdpOverrideWatts ?? ''}
                              onChange={(e) => {
                                const raw = e.target.value.trim();
                                setPowerConfig((prev) => ({
                                  ...prev,
                                  cpuTdpOverrideWatts:
                                    raw === ''
                                      ? null
                                      : Math.round(clampNumber(raw, MIN_CPU_TDP_WATTS, MAX_CPU_TDP_WATTS, 65)),
                                }));
                              }}
                              className={`${INPUT_CLASS} max-w-[220px]`}
                            />
                            <span className="text-[11px] text-amd-muted">W</span>
                            {powerConfig.cpuTdpOverrideWatts !== null && (
                              <button
                                type="button"
                                onClick={() => setPowerConfig((prev) => ({ ...prev, cpuTdpOverrideWatts: null }))}
                                className="rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1.5 text-[11px] font-semibold text-amd-muted hover:text-white"
                              >
                                Về tự động
                              </button>
                            )}
                          </div>
                        </Field>

                        {/* Detected Monitors List */}
                        <div className="space-y-2 pt-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-[11px] font-bold uppercase tracking-wider text-amd-muted">
                                Màn hình phát hiện qua EDID ({monitors.length})
                              </div>
                              <p className="text-[10px] text-amd-muted">
                                Công suất trực tiếp tự động nhân theo độ sáng DDC/CI và trạng thái tắt/ngủ màn hình.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleRefreshMonitors(true)}
                              disabled={loadingMonitors}
                              className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:border-amber-400 disabled:opacity-50"
                            >
                              <RefreshCw className={`h-3.5 w-3.5 ${loadingMonitors ? 'animate-spin' : ''}`} />
                              <span>Quét lại màn hình</span>
                            </button>
                          </div>

                          {monitors.length === 0 ? (
                            <div className="rounded-lg border border-dashed border-amd-border bg-amd-dark/50 px-3 py-4 text-center text-[11px] text-amd-muted">
                              {loadingMonitors
                                ? 'Đang đọc thông tin EDID & độ sáng màn hình...'
                                : 'Chưa phát hiện thông tin màn hình. Bấm “Quét lại màn hình” để thử lại.'}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {monitors.map((mon) => {
                                const draftVal =
                                  monitorDraftWatts[mon.monitorKey] ??
                                  (mon.manualWatts != null ? String(mon.manualWatts) : '');
                                const isBusy = savingMonitorKey === mon.monitorKey;
                                return (
                                  <div
                                    key={mon.instanceId}
                                    className="rounded-lg border border-amd-border/70 bg-amd-dark p-3"
                                  >
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                      <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <Monitor className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                                          <span className="truncate text-xs font-bold text-white">
                                            {mon.friendlyName}
                                          </span>
                                          <Badge tone="zinc">{mon.monitorKey}</Badge>
                                          <Badge
                                            tone={
                                              mon.source === 'manual'
                                                ? 'amber'
                                                : mon.source === 'cloud_cache'
                                                  ? 'sky'
                                                  : mon.source === 'preset'
                                                    ? 'emerald'
                                                    : 'zinc'
                                            }
                                          >
                                            {mon.source}
                                          </Badge>
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-amd-muted">
                                          <span>
                                            {mon.diagonalInches != null ? `${mon.diagonalInches}"` : '--"'}
                                          </span>
                                          <span>·</span>
                                          <span>
                                            {mon.widthPx && mon.heightPx
                                              ? `${mon.widthPx}×${mon.heightPx}`
                                              : 'Res --'}
                                            {mon.refreshHz ? ` @ ${mon.refreshHz}Hz` : ''}
                                          </span>
                                          <span>·</span>
                                          <span>
                                            Độ sáng:{' '}
                                            {mon.brightnessPct != null ? `${mon.brightnessPct}%` : 'Không hỗ trợ'}
                                          </span>
                                          <span>·</span>
                                          <span>
                                            Trạng thái:{' '}
                                            <strong className="text-zinc-200">{mon.displayState}</strong>
                                          </span>
                                        </div>
                                      </div>

                                      <div className="text-right font-mono tabular-nums">
                                        <div className="text-xs font-bold text-indigo-300">
                                          Đang tiêu thụ: {mon.liveWatts.toFixed(1)} W
                                        </div>
                                        <div className="text-[10px] text-amd-muted">
                                          Định mức: {mon.effectiveRatedWatts.toFixed(1)} W
                                        </div>
                                      </div>
                                    </div>

                                    <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-amd-border/50 pt-2">
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">
                                        Công suất định mức (W):
                                      </span>
                                      <input
                                        type="number"
                                        min={MIN_MONITOR_WATTS}
                                        max={MAX_MONITOR_WATTS}
                                        step={0.5}
                                        placeholder={`Tự động (${mon.estimatedWatts}W)`}
                                        value={draftVal}
                                        onChange={(e) =>
                                          setMonitorDraftWatts((prev) => ({
                                            ...prev,
                                            [mon.monitorKey]: e.target.value,
                                          }))
                                        }
                                        className="w-36 rounded-md border border-amd-border bg-[#161822] px-2.5 py-1 font-mono text-[11px] text-white outline-none focus:border-amber-400"
                                      />
                                      <button
                                        type="button"
                                        disabled={isBusy || !draftVal.trim()}
                                        onClick={() => {
                                          const num = Number(draftVal);
                                          void handleSetMonitorManualWatts(mon.monitorKey, num);
                                        }}
                                        className="rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-black transition-colors hover:bg-amber-400 disabled:opacity-40"
                                      >
                                        {isBusy ? 'Đang lưu...' : 'Áp dụng'}
                                      </button>
                                      {mon.manualWatts != null && (
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => void handleSetMonitorManualWatts(mon.monitorKey, null)}
                                          className="rounded-md border border-amd-border bg-[#202433] px-2.5 py-1 text-[11px] font-semibold text-amd-muted transition-colors hover:text-white disabled:opacity-40"
                                        >
                                          Về tự động
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </SettingsCard>

                      {/* Card 4: Electricity Pricing (VND/kWh) */}
                      <SettingsCard
                        icon={<Zap />}
                        tone="emerald"
                        title="Giá điện (VND/kWh)"
                        description="Hỗ trợ biểu giá mặc định đồng bộ từ Server và giá tự nhập riêng (vd: giá điện phòng trọ)."
                        badge={
                          <Badge
                            tone={
                              effectivePricing.activeLayer === 'user_override'
                                ? 'amber'
                                : effectivePricing.activeLayer === 'server_default'
                                  ? 'emerald'
                                  : 'zinc'
                            }
                          >
                            Đang áp dụng: {effectivePricing.effectiveRateVndPerKwh.toLocaleString('vi-VN')} đ/kWh
                          </Badge>
                        }
                        action={
                          <button
                            type="button"
                            onClick={() => void handleRefreshServerPricing()}
                            disabled={syncingPricing}
                            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${syncingPricing ? 'animate-spin' : ''}`} />
                            <span>Đồng bộ giá server</span>
                          </button>
                        }
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">
                              Giá mặc định từ Server
                            </div>
                            <div className="mt-0.5 font-mono text-sm font-bold text-emerald-400">
                              {effectivePricing.serverRateVndPerKwh.toLocaleString('vi-VN')} đ/kWh
                            </div>
                            <div className="mt-0.5 truncate text-[10px] text-amd-muted" title={effectivePricing.serverSourceLabel}>
                              {effectivePricing.serverSourceLabel}
                            </div>
                          </div>
                          <div className="rounded-lg border border-amd-border/70 bg-amd-dark px-3 py-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">
                              Trạng thái đồng bộ
                            </div>
                            <div className="mt-0.5 text-xs font-semibold text-white">
                              {effectivePricing.activeLayer === 'user_override'
                                ? 'Đang dùng giá tự nhập'
                                : effectivePricing.activeLayer === 'server_default'
                                  ? 'Đang dùng giá Server'
                                  : 'Mặc định Offline (3.000 đ/kWh)'}
                            </div>
                            <div className="mt-0.5 text-[10px] text-amd-muted">
                              {effectivePricing.serverUpdatedAt
                                ? `Cập nhật: ${new Date(effectivePricing.serverUpdatedAt).toLocaleString('vi-VN')}`
                                : 'Chưa đồng bộ trực tuyến'}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-3 rounded-lg border border-amd-border/60 bg-amd-dark/60 p-3">
                          <SettingRow
                            bare
                            title="Dùng giá điện tự nhập (Ghi đè Server)"
                            description="Bật nếu bạn muốn tính theo đơn giá thực tế tại nơi ở (vd: 3.500 hoặc 4.000 đ/kWh)."
                          >
                            <ToggleSwitch
                              checked={powerConfig.pricing.customRateEnabled}
                              onChange={(next) =>
                                setPowerConfig((prev) => ({
                                  ...prev,
                                  pricing: {
                                    ...prev.pricing,
                                    customRateEnabled: next,
                                    customRateVndPerKwh:
                                      next && prev.pricing.customRateVndPerKwh == null
                                        ? prev.pricing.serverRateVndPerKwh
                                        : prev.pricing.customRateVndPerKwh,
                                  },
                                }))
                              }
                              label="Dùng giá điện tự nhập"
                            />
                          </SettingRow>

                          <Field
                            label="Đơn giá tự nhập (VND / kWh)"
                            hint={`Cho phép từ ${MIN_ELECTRICITY_RATE_VND.toLocaleString('vi-VN')} đến ${MAX_ELECTRICITY_RATE_VND.toLocaleString('vi-VN')} đ/kWh.`}
                          >
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                min={MIN_ELECTRICITY_RATE_VND}
                                max={MAX_ELECTRICITY_RATE_VND}
                                step={50}
                                disabled={!powerConfig.pricing.customRateEnabled}
                                value={powerConfig.pricing.customRateVndPerKwh ?? ''}
                                placeholder="3500"
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  setPowerConfig((prev) => ({
                                    ...prev,
                                    pricing: {
                                      ...prev.pricing,
                                      customRateVndPerKwh: raw === '' ? null : Number(raw),
                                    },
                                  }));
                                }}
                                className={`${INPUT_CLASS} max-w-[200px] disabled:opacity-40`}
                              />
                              <span className="text-[11px] font-semibold text-amd-muted">đ/kWh</span>
                            </div>
                          </Field>
                        </div>
                      </SettingsCard>
                    </>
                  );
                })()}

                {/* TAB 6: GOOGLE DRIVE STORAGE & SYNC */}
                {activeTab === 'storage' && (
                  <>
                    <SettingsCard
                      icon={<HardDrive />}
                      tone="emerald"
                      title="Đích lưu ảnh & save"
                      description="Ảnh chụp và bản sao lưu save đi theo thư mục Media bên dưới."
                      badge={<Badge tone={gdriveActive ? 'emerald' : 'zinc'}>{gdriveActive ? 'Drive' : 'Ổ máy'}</Badge>}
                      action={
                        <button
                          type="button"
                          onClick={() => setActiveTab('paths')}
                          className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25"
                        >
                          Cấu hình →
                        </button>
                      }
                      flush
                    >
                      <div className="px-4 py-3">
                        <div className="truncate font-mono text-[11px] text-zinc-200" title={mediaBaseDir || 'Chưa chọn thư mục'}>
                          {mediaBaseDir || 'Chưa chọn thư mục'}
                        </div>
                      </div>
                    </SettingsCard>

                    <SettingsCard
                      icon={<Cloud />}
                      tone="red"
                      title="Google Drive cá nhân"
                      description={
                        <>
                          Ảnh, ảnh bìa và save game lưu trong <code className="font-mono text-white">Drive của tôi /
                          GameVault</code>. Cloudflare D1 chỉ giữ danh sách game, giờ chơi và dữ liệu cộng đồng.
                        </>
                      }
                      badge={
                        <div className="flex items-center gap-1.5">
                          <Badge tone={autoDriveSyncEnabled ? 'emerald' : 'zinc'}>
                            {autoDriveSyncEnabled ? 'Tự động bật' : 'Tự động tắt'}
                          </Badge>
                          {driveAccountEmail && <Badge tone="zinc">{driveAccountEmail}</Badge>}
                        </div>
                      }
                      action={
                        <button
                          type="button"
                          onClick={loadDriveQuota}
                          disabled={loadingDriveQuota}
                          className="flex shrink-0 items-center gap-1 rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1.5 text-[11px] font-semibold text-amd-muted transition-colors hover:border-emerald-400/50 hover:text-white disabled:opacity-50"
                          title="Làm mới dung lượng Google Drive"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${loadingDriveQuota ? 'animate-spin' : ''}`} />
                          <span>Làm mới</span>
                        </button>
                      }
                    >
                      <SettingRow
                        bare
                        title="Tự động đồng bộ Google Drive"
                        description="Mặc định tắt. Khi bật, app tự đẩy backup save sau khi thoát game, mirror ảnh chụp F6 sang ổ Google Drive (G:) và tự đồng bộ Drive khi đồng bộ thư viện hoặc gom ảnh. Nút sao lưu thủ công bên dưới vẫn hoạt động khi cần."
                      >
                        <ToggleSwitch
                          checked={autoDriveSyncEnabled}
                          onChange={setAutoDriveSyncEnabled}
                          label="Tự động đồng bộ Google Drive"
                        />
                      </SettingRow>
                      <div className="border-t border-amd-border/60 pt-3 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-amd-muted">Dung lượng</span>
                          <span className="font-mono font-bold text-emerald-400">{quotaText}</span>
                        </div>
                        {driveQuota && (
                          <div className="h-2 w-full overflow-hidden rounded-full bg-[#1e2230]">
                            <div
                              className={`h-full transition-all duration-300 ${
                                driveQuota.percentUsed > 90
                                  ? 'bg-rose-500'
                                  : driveQuota.percentUsed > 75
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(1, driveQuota.percentUsed))}%` }}
                            />
                          </div>
                        )}
                      </div>
                    </SettingsCard>

                    <SettingsCard
                      icon={<UploadCloud />}
                      tone="sky"
                      title="Thao tác nhanh"
                      action={
                        <button
                          type="button"
                          onClick={handleTestStorage}
                          disabled={testingStorage}
                          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1.5 text-[11px] font-semibold text-amd-text transition-all hover:border-emerald-400 hover:text-white disabled:opacity-50"
                        >
                          {testingStorage ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                          )}
                          <span>Kiểm tra quyền</span>
                        </button>
                      }
                    >
                      {storageTestResult && <ResultBanner ok={storageTestResult.ok}>{storageTestResult.text}</ResultBanner>}
                      {actionResultMsg && <ResultBanner ok={actionResultMsg.ok}>{actionResultMsg.text}</ResultBanner>}

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <button
                          type="button"
                          onClick={handleQuickSyncLibrary}
                          disabled={syncingLibrary}
                          className="flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 p-2.5 text-[11px] font-bold text-sky-400 transition-all hover:bg-sky-500/20 active:scale-95 disabled:opacity-50"
                        >
                          {syncingLibrary ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                          <span>Đồng bộ thư viện</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleQuickUploadDrive}
                          disabled={syncingDrive}
                          className="flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-[11px] font-bold text-emerald-400 transition-all hover:bg-emerald-500/20 active:scale-95 disabled:opacity-50"
                        >
                          {syncingDrive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                          <span>Sao lưu ảnh lên Drive</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleQuickRestoreDrive}
                          disabled={restoringDrive}
                          className="flex items-center justify-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-500/10 p-2.5 text-[11px] font-bold text-teal-400 transition-all hover:bg-teal-500/20 active:scale-95 disabled:opacity-50"
                        >
                          {restoringDrive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DownloadCloud className="h-3.5 w-3.5" />}
                          <span>Kéo ảnh về máy</span>
                        </button>
                      </div>

                      {onOpenSyncCenter && (
                        <div className="flex justify-end border-t border-amd-border/60 pt-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenSyncCenter();
                            }}
                            className="flex items-center gap-1.5 text-[11px] font-bold text-sky-400 transition-colors hover:text-sky-300"
                          >
                            <span>Mở Trung tâm Đồng bộ toàn diện</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </SettingsCard>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer: diagnostics + save */}
        <div className="gv-settings-bar flex flex-wrap items-center justify-between gap-2 border-t border-amd-border bg-[#161822] px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-amd-muted">
            <button
              type="button"
              disabled={sendingLog}
              onClick={async () => {
                if (!window.electronAPI?.sendDiagnosticLog) return;
                setSendingLog(true);
                setLogSendMsg(null);
                try {
                  const res = await window.electronAPI.sendDiagnosticLog();
                  if (res.ok) {
                    setLogSendMsg({ ok: true, text: `Đã gửi log (#${res.id || 'ok'})` });
                  } else {
                    setLogSendMsg({ ok: false, text: formatUserError(res.error, 'Gửi log thất bại') });
                  }
                } catch (err: any) {
                  setLogSendMsg({ ok: false, text: formatUserError(err, 'Lỗi gửi log') });
                } finally {
                  setSendingLog(false);
                }
              }}
              className="flex items-center gap-1 rounded-md border border-amd-border bg-[#1a1d28] px-2.5 py-1 text-[11px] font-semibold text-[#c4c9d4] transition-colors hover:border-sky-500/50 hover:text-white disabled:opacity-50"
              title="Gửi file log chẩn đoán lên server để kiểm tra lỗi"
            >
              {sendingLog ? <Loader2 className="h-3 w-3 animate-spin" /> : <UploadCloud className="h-3 w-3 text-sky-400" />}
              <span>Gửi log lỗi</span>
            </button>
            <button
              type="button"
              onClick={() => window.electronAPI?.openLogFolder?.()}
              className="rounded-md border border-amd-border bg-[#1a1d28] px-2 py-1 text-[11px] text-amd-muted transition-colors hover:text-white"
              title="Mở thư mục chứa file gamevault.log"
            >
              Mở log
            </button>
            {logSendMsg && (
              <span className={logSendMsg.ok ? 'text-emerald-400' : 'text-rose-400'}>{logSendMsg.text}</span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={onClose}
              className="rounded-lg border border-amd-border bg-[#1a1d28] px-3.5 py-1.5 text-[11px] font-semibold text-amd-muted transition-colors hover:text-white"
            >
              Đóng
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-lg bg-amd-red px-4 py-1.5 text-[11px] font-bold text-white shadow-lg shadow-amd-red/30 transition-all hover:brightness-110 active:scale-95 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              <span>{saving ? 'Đang lưu…' : 'Lưu cài đặt'}</span>
            </button>
          </div>
        </div>

        {/* Status toast */}
        {statusMsg && (
          <div
            className={`pointer-events-none absolute right-4 top-14 z-20 flex max-w-sm items-start gap-2 rounded-xl border px-3 py-2 text-[11px] font-medium leading-relaxed shadow-xl animate-in fade-in slide-in-from-top-1 duration-200 ${
              statusMsg.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-950/95 text-emerald-300'
                : 'border-rose-500/40 bg-rose-950/95 text-rose-300'
            }`}
          >
            {statusMsg.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{statusMsg.text}</span>
          </div>
        )}
      </div>
    </div>
  );
};
