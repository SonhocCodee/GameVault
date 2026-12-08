import React, { useCallback, useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import type {
  AppSettings,
  FpsStatus,
  HardwareInfo,
  GoogleDriveDesktopStatus,
  DriveStorageQuota,
} from '../../shared/types.js';
import { setupFpsCapture } from '../fps-setup.js';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
  onOpenSyncCenter?: () => void;
}

type SettingsTab = 'hotkey' | 'paths' | 'tracker' | 'performance' | 'storage';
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

const LAST_TAB_KEY = 'gv.settings.lastTab';

function deriveSiblingSaveVaultPath(mediaDir: string): string {
  const cleaned = mediaDir.trim().replace(/[\\/]+$/, '');
  if (!cleaned) return 'E:\\SaveVault';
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
  <section className="overflow-hidden rounded-xl border border-amd-border bg-[#161822]">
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
  <div className={`flex items-center justify-between gap-4 ${bare ? '' : 'px-4 py-3'}`}>
    <div className="min-w-0">
      <div className="text-xs font-semibold text-white">{title}</div>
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
  const [appStartupEnabled, setAppStartupEnabled] = useState<boolean>(false);
  const [playtimeWatchEnabled, setPlaytimeWatchEnabled] = useState<boolean>(true);
  const [communityNotifyEnabled, setCommunityNotifyEnabled] = useState<boolean>(true);
  const [communityNotifyIntervalMinutes, setCommunityNotifyIntervalMinutes] = useState<number>(10);
  const [shareNowPlayingEnabled, setShareNowPlayingEnabled] = useState<boolean>(true);
  const [highlightCaptureEnabled, setHighlightCaptureEnabled] = useState<boolean>(true);
  const [autoBackupSaves, setAutoBackupSaves] = useState<boolean>(true);
  const [fpsAutoCaptureEnabled, setFpsAutoCaptureEnabled] = useState<boolean>(true);
  const [fpsAutoShareEnabled, setFpsAutoShareEnabled] = useState<boolean>(false);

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

  useEffect(() => {
    const onTourTab = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: SettingsTab }>).detail?.tab;
      if (tab) setActiveTab(tab);
    };
    window.addEventListener('gv-tour-settings-tab', onTourTab);
    return () => window.removeEventListener('gv-tour-settings-tab', onTourTab);
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('gv-tour-hotkey-changed', { detail: { hotkey: screenshotHotkey } }));
  }, [screenshotHotkey]);

  // Load settings on open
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
        setAppStartupEnabled(data.appStartupEnabled);
        setPlaytimeWatchEnabled(data.playtimeWatchEnabled);
        setCommunityNotifyEnabled(data.communityNotifyEnabled !== undefined ? data.communityNotifyEnabled : true);
        setCommunityNotifyIntervalMinutes(data.communityNotifyIntervalMinutes || 10);
        setShareNowPlayingEnabled(data.shareNowPlayingEnabled !== undefined ? data.shareNowPlayingEnabled : true);
        setHighlightCaptureEnabled(data.highlightCaptureEnabled !== undefined ? data.highlightCaptureEnabled : true);
        setAutoBackupSaves(data.autoBackupSaves !== undefined ? data.autoBackupSaves : true);
        setFpsAutoCaptureEnabled(data.fpsAutoCaptureEnabled);
        setFpsAutoShareEnabled(data.fpsAutoShareEnabled);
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
          text: result.error || 'Không thể tạo Scheduled Task đo FPS.',
        });
      }
      if (window.electronAPI?.getFpsStatus) {
        setFpsStatus(await window.electronAPI.getFpsStatus());
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Lỗi khi thiết lập đo FPS' });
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
      loadData();
      loadGdriveStatus();
      loadDriveQuota();
    } else {
      setIsListeningKey(false);
      setStatusMsg(null);
    }
  }, [isOpen, loadData, loadGdriveStatus, loadDriveQuota]);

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

  // Save changes
  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      if (window.electronAPI?.saveSettings) {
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
          appStartupEnabled,
          playtimeWatchEnabled,
          communityNotifyEnabled,
          communityNotifyIntervalMinutes,
          shareNowPlayingEnabled,
          highlightCaptureEnabled,
          autoBackupSaves,
          fpsAutoCaptureEnabled,
          fpsAutoShareEnabled: fpsAutoCaptureEnabled && fpsAutoShareEnabled,
          imageStorageProvider: 'google_drive',
        });
        setSettings(updated);
        setStatusMsg({ type: 'success', text: 'Đã lưu cài đặt thành công!' });
        if (onSaved) onSaved();
      }
    } catch (err: any) {
      console.error('Failed to save settings:', err);
      setStatusMsg({ type: 'error', text: `Lỗi lưu cài đặt: ${err.message || 'Không xác định'}` });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRef = useRef<() => Promise<void>>(async () => {});
  handleSaveRef.current = handleSave;

  useEffect(() => {
    const onTourSave = () => {
      void handleSaveRef.current();
    };
    window.addEventListener('gv-tour-save-settings', onTourSave);
    return () => window.removeEventListener('gv-tour-save-settings', onTourSave);
  }, []);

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
        setStorageTestResult({ ok: false, text: `Lỗi kết nối: ${res.error || 'Thất bại'}` });
      }
    } catch (err: any) {
      setStorageTestResult({ ok: false, text: `Lỗi: ${err.message || 'Không thể kiểm tra'}` });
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
      setActionResultMsg({ ok: false, text: err.message || 'Lỗi khi đồng bộ thư viện.' });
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
      setActionResultMsg({ ok: false, text: err.message || 'Lỗi khi tải ảnh lên Google Drive.' });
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
      setActionResultMsg({ ok: false, text: err.message || 'Lỗi khi kéo ảnh từ Google Drive.' });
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
        setStatusMsg({ type: 'error', text: res.error || 'Không thể áp dụng ổ Google Drive' });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err.message || 'Lỗi áp dụng ổ Google Drive' });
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
      <div className="relative flex h-[min(88vh,720px)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-amd-border bg-[#12141c] text-amd-text shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 border-b border-amd-border bg-[#161822] px-5 py-3.5">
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
            <div className="flex items-center gap-2.5 border-b border-amd-border/60 bg-[#12141c]/95 px-5 py-2.5">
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

                    <div data-tour="settings-hotkey-area" className="space-y-3">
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
                            <div className="truncate font-mono text-[11px] text-zinc-200" title={mediaBaseDir || 'E:\\Game'}>
                              {mediaBaseDir || 'E:\\Game'}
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
                      tone="red"
                      title="Thư mục ảnh & video"
                      description="Nơi GameVault tự phân loại ảnh/video theo từng thư mục game."
                    >
                      <Field
                        label="Thư mục Media Game"
                        hint={<>Mặc định <code className="font-mono text-white">E:\Game</code>.</>}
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
                    </SettingsCard>

                    {hddMode && (
                      <SettingsCard
                        icon={<Camera />}
                        tone="amber"
                        title="Thư mục ảnh tạm"
                        description="Nơi sinh ra file chụp tạm trước khi chuyển vào ổ lưu trữ."
                        badge={<Badge tone="amber">HDD Mode</Badge>}
                      >
                        <Field
                          label="Thư mục Chụp màn hình nguồn"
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
                      </SettingsCard>
                    )}

                    <SettingsCard
                      icon={<Layers />}
                      tone="emerald"
                      title="Save Vault"
                      description="Mỗi game có một thư mục save riêng bên trong thư mục gốc này."
                      flush
                    >
                      <div className="px-4 py-3">
                        <Field
                          label="Thư mục Save Vault Root"
                          hint={
                            <>
                              Mặc định nằm cạnh thư mục Media (vd:{' '}
                              <code className="font-mono text-white">{deriveSiblingSaveVaultPath(mediaBaseDir || 'E:\\Game')}</code>).
                            </>
                          }
                          extra={
                            <>
                              <button
                                type="button"
                                onClick={() => setVaultRoot(deriveSiblingSaveVaultPath(mediaBaseDir || 'E:\\Game'))}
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
                      tone={hddMode ? 'amber' : 'emerald'}
                      title="Chế độ HDD (lưu tạm rồi đồng bộ)"
                      description={
                        hddMode
                          ? 'Ảnh lưu tạm vào ổ nhanh rồi mới chuyển sang ổ lưu trữ, giúp HDD không bị quay liên tục khi chơi game.'
                          : 'Ảnh lưu thẳng vào thư mục đích, không qua bước trung gian — phù hợp khi ổ đích là SSD.'
                      }
                      badge={<Badge tone={hddMode ? 'amber' : 'emerald'}>{hddMode ? 'ĐANG BẬT' : 'ĐANG TẮT'}</Badge>}
                      action={
                        <ToggleSwitch
                          checked={hddMode}
                          onChange={setHddMode}
                          tone="red"
                          label="Chế độ HDD"
                        />
                      }
                    >
                      <Tip title="Khi nào nên bật chế độ này?" tone={hddMode ? 'amber' : 'emerald'}>
                        <p>
                          Ổ đích là <strong>HDD</strong>: bật để ổ được ngủ yên (spin down) khi chơi game.
                        </p>
                        <p>
                          Ổ đích là <strong>SSD</strong>: tắt để tránh ghi tạm rồi copy, làm hao mòn tuổi thọ (TBW) vô ích.
                        </p>
                      </Tip>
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
                                  onClick={() => handleApplyGdrive('E:\\Game')}
                                  disabled={applyingGdrive}
                                  className="rounded-md border border-amd-border bg-[#1a1d28] px-2 py-1 text-[11px] text-amd-muted transition-colors hover:bg-[#202433] hover:text-white disabled:opacity-50"
                                >
                                  Chuyển về ổ E:\Game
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
                          {updateStatus?.state === 'downloading' && typeof updateStatus.percent === 'number' && (
                            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#242838]">
                              <div
                                className="h-full bg-emerald-500 transition-all duration-300"
                                style={{ width: `${updateStatus.percent}%` }}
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
                            disabled={updateStatus?.state === 'checking' || updateStatus?.state === 'downloading'}
                            className="rounded-lg border border-[#2e3446] bg-[#1f2433] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#2a3044] disabled:opacity-50"
                          >
                            {updateStatus?.state === 'checking' ? 'Đang kiểm tra…' : 'Kiểm tra cập nhật'}
                          </button>
                        )}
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
                        <Tip title="Tác vụ đo FPS đang trỏ sai thư mục dữ liệu" tone="amber">
                          <p>
                            Máy từng chạy bản dev hoặc đổi thư mục dữ liệu nên tác vụ nền vẫn đọc cấu hình cũ.
                            Mọi phiên chơi sẽ không ghi được FPS cho tới khi đăng ký lại.
                          </p>
                          <p>Bấm “Bật đo FPS” và xác nhận UAC một lần để sửa.</p>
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
                        <div className="truncate font-mono text-[11px] text-zinc-200" title={mediaBaseDir || 'E:\\Game'}>
                          {mediaBaseDir || 'E:\\Game'}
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
                      badge={driveAccountEmail ? <Badge tone="zinc">{driveAccountEmail}</Badge> : undefined}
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
                      <div className="space-y-1.5">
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amd-border bg-[#161822] px-5 py-2.5">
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
                    setLogSendMsg({ ok: false, text: res.error || 'Gửi log thất bại' });
                  }
                } catch (err: any) {
                  setLogSendMsg({ ok: false, text: err?.message || 'Lỗi gửi log' });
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
