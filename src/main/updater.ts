import electronModule from 'electron';
import type { BrowserWindow } from 'electron';
import { createRequire } from 'node:module';
import { getSetting, setSetting } from './db.ts';
import {
  BACKGROUND_UPDATE_POLL_MS,
  MIN_HIDDEN_GRACE_MS,
  canWriteInstallDirWithoutElevation,
  clearSilentUpdateRestart,
  evaluateBackgroundAutoInstall,
  markSilentUpdateRestart,
} from './background-updater.ts';
import { compareSemver, normalizeAppVersion } from '../shared/community-live.ts';
import type { AppUpdateStatus, PostUpdateInfo, RemoteReleaseNote } from '../shared/types.js';

export const ANNOUNCED_UPDATE_RETRY_DELAYS_MS = [15_000, 30_000, 45_000, 60_000] as const;

export interface UpdaterTestOverrides {
  autoUpdater?: any;
  isPackaged?: boolean;
  currentVersion?: string;
  retryDelaysMs?: readonly number[];
  jitterMs?: number;
}

const electron = (
  typeof electronModule === 'object' && electronModule !== null
    ? electronModule
    : {}
) as any;
const app = electron.app || {
  isPackaged: false,
  getVersion: () => '0.0.0',
  getPath: (_name: string) => '.',
};

export interface BackgroundAutoUpdaterHooks {
  isEnabled: () => boolean;
  shouldDeferAutoCheck?: () => boolean;
  getRuntimeState: () => {
    windowVisible: boolean;
    activeGamesCount: number;
    hasActiveFpsCapture: boolean;
    hasActiveDriveSync: boolean;
    hasPendingPostSessionWork: boolean;
    changingAccount: boolean;
    lastWindowHiddenAt: number | null;
    lastSessionEndedAt: number | null;
  };
}

const require = createRequire(import.meta.url);
let cachedAutoUpdater: (typeof import('electron-updater'))['autoUpdater'] | null = null;
let testOverrides: UpdaterTestOverrides | null = null;

function isPackagedApp(): boolean {
  return testOverrides?.isPackaged !== undefined
    ? testOverrides.isPackaged
    : Boolean(app.isPackaged);
}

function getCurrentVersion(): string {
  return testOverrides?.currentVersion ?? app.getVersion();
}

function getAutoUpdater(): (typeof import('electron-updater'))['autoUpdater'] {
  if (testOverrides?.autoUpdater) {
    return testOverrides.autoUpdater;
  }
  if (!cachedAutoUpdater) {
    const mod = require('electron-updater') as typeof import('electron-updater');
    cachedAutoUpdater = mod.autoUpdater;
  }
  return cachedAutoUpdater;
}

let currentStatus: AppUpdateStatus = {
  state: 'idle',
  currentVersion: getCurrentVersion(),
};

let getWindowRef: (() => BrowserWindow | null) | null = null;
let onBeforeInstallRef: (() => void) | null = null;
let onUpdateDownloadedRef: ((version: string) => void) | null = null;
let backgroundHooksRef: BackgroundAutoUpdaterHooks | null = null;
let initialized = false;
let checkTimer: NodeJS.Timeout | null = null;
let backgroundInstallTimer: NodeJS.Timeout | null = null;
let updateDownloadedAt: number | null = null;
let installInProgress = false;
let cachedInstallDirWritable: boolean | null = null;
let deferredAutoCheck = false;
let pendingAnnouncedVersion: string | null = null;
let announcedRetryAttempt = 0;
let announcedRetryTimer: NodeJS.Timeout | null = null;
let announcedJitterTimer: NodeJS.Timeout | null = null;
let retryHandledInEvent = false;

function clearAnnouncedTimers(): void {
  if (announcedJitterTimer) {
    clearTimeout(announcedJitterTimer);
    announcedJitterTimer = null;
  }
  if (announcedRetryTimer) {
    clearTimeout(announcedRetryTimer);
    announcedRetryTimer = null;
  }
}

function clearPendingAnnouncedUpdate(): void {
  pendingAnnouncedVersion = null;
  announcedRetryAttempt = 0;
  clearAnnouncedTimers();
}

function scheduleAnnouncedRetry(reason: string): void {
  if (!isPackagedApp() || !pendingAnnouncedVersion) {
    clearPendingAnnouncedUpdate();
    return;
  }
  const currentVer = getCurrentVersion();
  if (compareSemver(pendingAnnouncedVersion, currentVer) <= 0) {
    clearPendingAnnouncedUpdate();
    return;
  }

  const delays = testOverrides?.retryDelaysMs ?? ANNOUNCED_UPDATE_RETRY_DELAYS_MS;
  if (announcedRetryAttempt >= delays.length) {
    clearAnnouncedTimers();
    console.log(
      `[updater] Announced v${pendingAnnouncedVersion} still not visible after ${announcedRetryAttempt} retries (${reason}); waiting for window reveal or periodic check`
    );
    return;
  }

  const delay = Math.max(10, delays[announcedRetryAttempt]);
  announcedRetryAttempt += 1;
  clearAnnouncedTimers();
  retryHandledInEvent = true;
  console.log(
    `[updater] Announced v${pendingAnnouncedVersion} not visible yet (${reason}); retrying in ${delay}ms (attempt ${announcedRetryAttempt}/${delays.length})`
  );
  announcedRetryTimer = setTimeout(() => {
    announcedRetryTimer = null;
    if (!pendingAnnouncedVersion || compareSemver(pendingAnnouncedVersion, getCurrentVersion()) <= 0) {
      clearPendingAnnouncedUpdate();
      return;
    }
    if (backgroundHooksRef?.shouldDeferAutoCheck?.()) {
      deferredAutoCheck = true;
      return;
    }
    void checkForUpdates();
  }, delay);
  announcedRetryTimer.unref?.();
}

export function configureUpdaterForTests(options: UpdaterTestOverrides | null): void {
  testOverrides = options;
  currentStatus = {
    state: 'idle',
    currentVersion: getCurrentVersion(),
  };
}

export function resetUpdaterStateForTests(): void {
  if (checkTimer) {
    clearInterval(checkTimer);
    checkTimer = null;
  }
  clearBackgroundInstallTimer();
  clearPendingAnnouncedUpdate();
  initialized = false;
  cachedAutoUpdater = null;
  testOverrides = null;
  getWindowRef = null;
  onBeforeInstallRef = null;
  onUpdateDownloadedRef = null;
  backgroundHooksRef = null;
  updateDownloadedAt = null;
  installInProgress = false;
  cachedInstallDirWritable = null;
  deferredAutoCheck = false;
  retryHandledInEvent = false;
  currentStatus = {
    state: 'idle',
    currentVersion: app.getVersion(),
  };
}

function isInstallDirWritableCached(): boolean {
  if (cachedInstallDirWritable === null) {
    cachedInstallDirWritable = canWriteInstallDirWithoutElevation(app.getPath('exe'));
  }
  return cachedInstallDirWritable;
}

function clearBackgroundInstallTimer(): void {
  if (backgroundInstallTimer) {
    clearTimeout(backgroundInstallTimer);
    backgroundInstallTimer = null;
  }
}

function scheduleBackgroundInstallCheck(delayMs: number): void {
  clearBackgroundInstallTimer();
  if (!isPackagedApp() || currentStatus.state !== 'downloaded' || installInProgress) return;
  const clampedDelay = Math.max(1000, delayMs);
  backgroundInstallTimer = setTimeout(() => {
    backgroundInstallTimer = null;
    evaluateAndMaybeAutoInstall();
  }, clampedDelay);
  backgroundInstallTimer.unref?.();
}

function evaluateAndMaybeAutoInstall(): void {
  if (!isPackagedApp() || currentStatus.state !== 'downloaded' || installInProgress) {
    clearBackgroundInstallTimer();
    return;
  }
  if (!backgroundHooksRef) return;

  const runtime = backgroundHooksRef.getRuntimeState();
  const decision = evaluateBackgroundAutoInstall({
    isPackaged: isPackagedApp(),
    enabled: backgroundHooksRef.isEnabled(),
    updateDownloaded: currentStatus.state === 'downloaded',
    installTriggered: installInProgress,
    canWriteInstallDir: isInstallDirWritableCached(),
    windowVisible: runtime.windowVisible,
    activeGamesCount: runtime.activeGamesCount,
    hasActiveFpsCapture: runtime.hasActiveFpsCapture,
    hasActiveDriveSync: runtime.hasActiveDriveSync,
    hasPendingPostSessionWork: runtime.hasPendingPostSessionWork,
    changingAccount: runtime.changingAccount,
    lastWindowHiddenAt: runtime.lastWindowHiddenAt,
    lastSessionEndedAt: runtime.lastSessionEndedAt,
    updateDownloadedAt,
  });

  if (decision.shouldInstall) {
    console.log(
      `[updater] Auto-installing downloaded update v${currentStatus.latestVersion || '?'} in background (silent restart to tray)`
    );
    installUpdate({ silentRestart: true });
    return;
  }

  if (
    decision.reason === 'disabled' ||
    decision.reason === 'requires_elevation' ||
    decision.reason === 'already_installing'
  ) {
    clearBackgroundInstallTimer();
    return;
  }

  const nextDelay =
    typeof decision.retryAfterMs === 'number'
      ? decision.retryAfterMs + 500
      : BACKGROUND_UPDATE_POLL_MS;
  scheduleBackgroundInstallCheck(nextDelay);
}

export function notifyBackgroundUpdateStateChanged(): void {
  if (!isPackagedApp() || currentStatus.state !== 'downloaded' || installInProgress) return;
  evaluateAndMaybeAutoInstall();
}

export function isAutoUpdateCheckDeferred(): boolean {
  return deferredAutoCheck;
}

export function runScheduledUpdateCheck(): boolean {
  if (backgroundHooksRef?.shouldDeferAutoCheck?.()) {
    deferredAutoCheck = true;
    return false;
  }
  deferredAutoCheck = false;
  void checkForUpdates();
  return true;
}

export function notifyQuietModeChanged(active: boolean): void {
  if (active) return;
  if (!deferredAutoCheck) return;
  if (backgroundHooksRef?.shouldDeferAutoCheck?.()) return;
  deferredAutoCheck = false;
  void checkForUpdates();
}

function broadcast(next: AppUpdateStatus): void {
  currentStatus = next;
  const win = getWindowRef?.();
  if (
    win &&
    !win.isDestroyed() &&
    win.webContents &&
    !win.webContents.isDestroyed?.()
  ) {
    win.webContents.send('updater:status', currentStatus);
  }
}

function formatUpdateError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (lower.includes('latest.yml') && (lower.includes('404') || lower.includes('cannot find'))) {
    return 'Bản cập nhật mới đang được phát hành trên máy chủ. Vui lòng thử lại sau vài phút.';
  }
  if (
    lower.includes('err_internet_disconnected') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('econnrefused') ||
    lower.includes('net::')
  ) {
    return 'Không thể kết nối tới máy chủ cập nhật. Vui lòng kiểm tra kết nối mạng.';
  }

  const firstLine = raw.split(/\r?\n/)[0]?.trim();
  if (!firstLine) return 'Không thể kiểm tra cập nhật.';
  return firstLine.length > 160 ? `${firstLine.slice(0, 157)}...` : firstLine;
}

function extractReleaseNotes(notes: unknown): string | undefined {
  if (!notes) return undefined;
  if (typeof notes === 'string') {
    const cleaned = notes.replace(/<[^>]+>/g, '').trim();
    return cleaned || undefined;
  }
  if (Array.isArray(notes)) {
    const joined = notes
      .map((item: any) => {
        const noteStr = typeof item?.note === 'string' ? item.note.replace(/<[^>]+>/g, '').trim() : '';
        return item?.version && noteStr ? `v${item.version}: ${noteStr}` : noteStr;
      })
      .filter(Boolean)
      .join('\n\n');
    return joined || undefined;
  }
  return undefined;
}

export function getPostUpdateInfo(): PostUpdateInfo {
  const currentVersion = app.getVersion();
  const lastSeen = getSetting('last_seen_version');
  if (lastSeen === null) {
    setSetting('last_seen_version', currentVersion);
    return {
      justUpdated: false,
      previousVersion: null,
      currentVersion,
    };
  }
  if (lastSeen !== currentVersion) {
    return {
      justUpdated: true,
      previousVersion: lastSeen,
      currentVersion,
    };
  }
  return {
    justUpdated: false,
    previousVersion: lastSeen,
    currentVersion,
  };
}

export function acknowledgePostUpdate(version?: string): boolean {
  const target = (version || app.getVersion()).replace(/^v/i, '').trim() || app.getVersion();
  setSetting('last_seen_version', target);
  return true;
}

export async function fetchGitHubReleases(): Promise<RemoteReleaseNote[]> {
  try {
    const res = await fetch('https://api.github.com/repos/SonhocCodee/GameVault/releases?per_page=8', {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `GameVault/${app.getVersion()}`,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as any[];
    if (!Array.isArray(data)) return [];
    return data
      .filter((r) => !r.draft)
      .map((r) => ({
        version: String(r.tag_name || '').replace(/^v/i, ''),
        name: String(r.name || r.tag_name || ''),
        body: String(r.body || '').trim(),
        publishedAt: String(r.published_at || r.created_at || ''),
        url: String(r.html_url || ''),
      }));
  } catch {
    return [];
  }
}

export function handleRemoteUpdateAnnouncement(
  payload: { version: string; publishedAt?: string },
  options?: { immediate?: boolean }
): boolean {
  if (!isPackagedApp()) return false;
  const target = normalizeAppVersion(payload?.version);
  const currentVer = getCurrentVersion();
  if (!target || compareSemver(target, currentVer) <= 0) {
    return false;
  }

  if (
    (currentStatus.state === 'available' ||
      currentStatus.state === 'downloading' ||
      currentStatus.state === 'downloaded') &&
    currentStatus.latestVersion &&
    compareSemver(currentStatus.latestVersion, target) >= 0
  ) {
    clearPendingAnnouncedUpdate();
    return false;
  }

  if (
    pendingAnnouncedVersion &&
    compareSemver(pendingAnnouncedVersion, target) >= 0 &&
    (currentStatus.state === 'checking' ||
      announcedJitterTimer !== null ||
      announcedRetryTimer !== null)
  ) {
    return false;
  }

  pendingAnnouncedVersion = target;
  announcedRetryAttempt = 0;
  console.log(`[updater] Remote release announced: v${target} (current v${currentVer})`);

  if (backgroundHooksRef?.shouldDeferAutoCheck?.()) {
    deferredAutoCheck = true;
    return false;
  }

  clearAnnouncedTimers();
  const jitter = options?.immediate
    ? 0
    : typeof testOverrides?.jitterMs === 'number'
      ? Math.max(0, testOverrides.jitterMs)
      : 1500 + Math.floor(Math.random() * 3000);

  if (jitter === 0) {
    void checkForUpdates();
  } else {
    announcedJitterTimer = setTimeout(() => {
      announcedJitterTimer = null;
      if (backgroundHooksRef?.shouldDeferAutoCheck?.()) {
        deferredAutoCheck = true;
        return;
      }
      void checkForUpdates();
    }, jitter);
    announcedJitterTimer.unref?.();
  }
  return true;
}

export function retryPendingAnnouncedUpdateIfNeeded(): boolean {
  if (!isPackagedApp() || !pendingAnnouncedVersion) return false;
  if (compareSemver(pendingAnnouncedVersion, getCurrentVersion()) <= 0) {
    clearPendingAnnouncedUpdate();
    return false;
  }
  if (
    currentStatus.state === 'checking' ||
    currentStatus.state === 'available' ||
    currentStatus.state === 'downloading' ||
    currentStatus.state === 'downloaded' ||
    announcedRetryTimer !== null ||
    announcedJitterTimer !== null
  ) {
    return false;
  }
  if (backgroundHooksRef?.shouldDeferAutoCheck?.()) {
    deferredAutoCheck = true;
    return false;
  }
  announcedRetryAttempt = 0;
  console.log(
    `[updater] Window revealed with pending announced v${pendingAnnouncedVersion}; re-checking for updates`
  );
  void checkForUpdates();
  return true;
}

export function getUpdateStatus(): AppUpdateStatus {
  return currentStatus;
}

export async function checkForUpdates(): Promise<AppUpdateStatus> {
  deferredAutoCheck = false;
  if (!isPackagedApp()) {
    broadcast({
      state: 'dev',
      currentVersion: getCurrentVersion(),
      message: 'Đang chạy bản dev — auto-update chỉ hoạt động trên bản cài đặt (.exe).',
    });
    return currentStatus;
  }

  if (
    currentStatus.state === 'checking' ||
    currentStatus.state === 'available' ||
    currentStatus.state === 'downloading' ||
    currentStatus.state === 'downloaded'
  ) {
    return currentStatus;
  }

  clearAnnouncedTimers();
  retryHandledInEvent = false;
  try {
    await getAutoUpdater().checkForUpdates();
  } catch (err: any) {
    broadcast({
      state: 'error',
      currentVersion: getCurrentVersion(),
      message: formatUpdateError(err),
    });
    if (
      !installInProgress &&
      !retryHandledInEvent &&
      pendingAnnouncedVersion &&
      compareSemver(pendingAnnouncedVersion, getCurrentVersion()) > 0
    ) {
      scheduleAnnouncedRetry('error');
    }
  }
  return currentStatus;
}

export function installUpdate(options?: { silentRestart?: boolean }): boolean {
  if (!isPackagedApp() || currentStatus.state !== 'downloaded' || installInProgress) {
    return false;
  }
  installInProgress = true;
  clearBackgroundInstallTimer();
  const userDataDir = app.getPath('userData');
  if (options?.silentRestart) {
    markSilentUpdateRestart(userDataDir, { targetVersion: currentStatus.latestVersion });
  } else {
    clearSilentUpdateRestart(userDataDir);
  }
  onBeforeInstallRef?.();
  try {
    getAutoUpdater().quitAndInstall(true, true);
    return true;
  } catch (err) {
    installInProgress = false;
    clearSilentUpdateRestart(userDataDir);
    throw err;
  }
}

export function initAutoUpdater(
  getWindow: () => BrowserWindow | null,
  onBeforeInstall: () => void,
  onUpdateDownloaded?: (version: string) => void,
  backgroundOptions?: BackgroundAutoUpdaterHooks
): void {
  getWindowRef = getWindow;
  onBeforeInstallRef = onBeforeInstall;
  onUpdateDownloadedRef = onUpdateDownloaded ?? null;
  backgroundHooksRef = backgroundOptions ?? null;

  if (initialized) return;
  initialized = true;

  currentStatus = {
    state: 'idle',
    currentVersion: getCurrentVersion(),
  };

  if (!isPackagedApp()) return;

  const autoUpdater = getAutoUpdater();
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    console.log(`[updater] Checking for updates (current v${getCurrentVersion()})`);
    broadcast({
      state: 'checking',
      currentVersion: getCurrentVersion(),
      message: 'Đang kiểm tra bản cập nhật mới...',
    });
  });

  autoUpdater.on('update-available', (info) => {
    clearPendingAnnouncedUpdate();
    console.log(`[updater] Update available: v${info.version}`);
    broadcast({
      state: 'available',
      currentVersion: getCurrentVersion(),
      latestVersion: info.version,
      releaseNotes: extractReleaseNotes((info as any)?.releaseNotes),
      message: `Có bản mới v${info.version}, đang tải xuống...`,
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    const currentVer = getCurrentVersion();
    console.log(
      `[updater] No update available (reported latest: v${info?.version ?? '?'}, current: v${currentVer})`
    );
    broadcast({
      state: 'not-available',
      currentVersion: currentVer,
      latestVersion: info.version,
      message: `Bạn đang dùng bản mới nhất (v${currentVer}).`,
    });
    if (pendingAnnouncedVersion && compareSemver(pendingAnnouncedVersion, currentVer) > 0) {
      scheduleAnnouncedRetry('not-available');
    }
  });

  autoUpdater.on('download-progress', (progress) => {
    broadcast({
      state: 'downloading',
      currentVersion: getCurrentVersion(),
      latestVersion: currentStatus.latestVersion,
      releaseNotes: currentStatus.releaseNotes,
      percent: Math.round(progress.percent),
      message: `Đang tải bản cập nhật (${Math.round(progress.percent)}%)...`,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    clearPendingAnnouncedUpdate();
    console.log(`[updater] Update downloaded: v${info.version}`);
    updateDownloadedAt = Date.now();
    const willAutoInstallBg = Boolean(
      backgroundHooksRef?.isEnabled() && isInstallDirWritableCached()
    );
    const message = willAutoInstallBg
      ? `Bản v${info.version} đã tải xong. Sẽ tự cập nhật ngầm khi cửa sổ ẩn và không chơi game, hoặc bấm Khởi động lại để cập nhật ngay.`
      : `Bản v${info.version} đã tải xong. Sẽ tự cài ngầm khi thoát hoặc bấm Khởi động lại để cập nhật ngay.`;
    broadcast({
      state: 'downloaded',
      currentVersion: getCurrentVersion(),
      latestVersion: info.version,
      releaseNotes:
        extractReleaseNotes((info as any)?.releaseNotes) ??
        currentStatus.releaseNotes,
      percent: 100,
      message,
    });
    onUpdateDownloadedRef?.(info.version);
    scheduleBackgroundInstallCheck(MIN_HIDDEN_GRACE_MS + 500);
  });

  autoUpdater.on('error', (err) => {
    const formatted = formatUpdateError(err);
    console.warn(`[updater] Error: ${formatted}`);
    if (installInProgress) {
      installInProgress = false;
      clearSilentUpdateRestart(app.getPath('userData'));
    }
    broadcast({
      state: 'error',
      currentVersion: getCurrentVersion(),
      message: formatted,
    });
    if (
      !installInProgress &&
      pendingAnnouncedVersion &&
      compareSemver(pendingAnnouncedVersion, getCurrentVersion()) > 0
    ) {
      scheduleAnnouncedRetry('error');
    }
  });

  // Discord-style background auto-update: check shortly after launch, then every 30 minutes
  setTimeout(() => {
    runScheduledUpdateCheck();
  }, 1500).unref?.();

  if (checkTimer) clearInterval(checkTimer);
  checkTimer = setInterval(() => {
    runScheduledUpdateCheck();
  }, 30 * 60 * 1000);
  checkTimer.unref?.();
}
