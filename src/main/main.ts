import { managePatch, patchDiagnostic } from './poe2-patch.js';
import { loadPoe2Patch, fetchAccountBanStatus, reportPubgViolation, submitUnbanAppeal } from './cloud-db.js';
import { PUBG_BAN_WARNING_MESSAGE } from '../shared/banned-games.js';
import {
  detectPoe2PatchStatus,
  forgetPoe2Dir,
  rememberPoe2Dir,
  removeSavedPoe2Translations,
  resolveTargetManifest,
  revokePoe2TranslationForBannedAccount,
  runPoe2AutoUpgrade,
} from './poe2-auto-upgrade.js';
import { protocol, app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, powerMonitor, nativeImage, screen, Notification } from 'electron';
import { createNoticeMonitor } from './admin-notice-monitor.ts';
import type { NoticeResponse } from '../shared/admin-notice.ts';
import { getCurrentSession } from './auth.js';
import path from 'node:path';
import fs from 'node:fs';
import { streamThemeVideo } from './theme-video.ts';
import { pathToFileURL } from 'node:url';
import { getRendererEntryUrl, isRendererDocument, trustedRendererIpc, trustedOverlayIpc } from './renderer-security.ts';
import {
  closeDb,
  getGames,
  getGameById,
  getGameByTitle,
  findMatchingGame,
  mergeGameMetadata,
  createGame,
  updateGame,
  deleteGame,
  getSessions,
  setPlaytime,
  getFpsLeaderboard,
  recalculatePlaytime,
  mergeFragmentedSessions,
  autoPauseInactiveGames,
  getPowerStatsDashboard,
  getDb,
  getSetting,
  setSetting,
} from './db.js';
import { syncScreenshots } from './sync-screenshots.js';
import { getTracker, manualEditPlaytime, cleanupNonGameEntries } from './tracker.js';
import { initDiscordDetectable, getDiscordDetectableStats, syncDiscordDetectableCache } from './discord-detectable.js';
import { communityRequest, communityUploadImage } from './cloud-db.js';
import {
  consumePendingCommunityNotifyContext,
  consumePendingCommunityNotifyOpen,
  startCommunityNotifications,
  stopCommunityNotifications,
  syncCommunityNotificationConnection,
  updateCommunityNotificationsConfig,
} from './community-notifications.js';
import {
  clearActiveChatPeer,
  consumePendingChatOpen,
  notifyChatMessage,
  setActiveChatPeer,
  startChatNotifications,
  stopChatNotifications,
  syncChatNotificationConnection,
} from './chat-notifications.js';
import { disposeChatSound } from './chat-sound.js';
import {
  beginHighlightSession,
  consumeLatestHighlightPrompt,
  finishHighlightSession,
  readHighlightImagesAsBase64,
  recordHighlightF6Screenshot,
  startHighlightCapture,
  updateHighlightCaptureConfig,
} from './highlight-capture.ts';
import { capturePerformanceContext, getPerformancePreview, prepareMeasuredReport, saveGameGraphics } from './performance-context.js';
import { getRtssFrameLimit, setRtssFrameLimit } from './rtss-frame-limit.ts';
import {
  detectGameConfigs,
  discoverGameConfigsAsync,
  exportGameSettings,
  importSharedConfigFile,
  openConfigFolderHint,
  registerManualConfig,
} from './game-settings.js';
import { getFpsMonitor } from './fps-monitor.js';
import { getHardwareInfo } from './hardware.js';
import {
  registerMediaProtocolScheme,
  registerMediaProtocolHandler,
  resolveAllowedMediaPath,
} from './protocol.js';
import {
  openMediaFolder,
  getGameMedia,
  getGameFolderPath,
  findGameFolder,
  sanitizeTitleForFolder,
  usableStorageFolder,
  ensureUsableStorageFolder,
  resolveMediaRoot,
  setMediaBaseDir,
  normalizeForMatch,
} from './media.js';
import { getPlaytimeWatchImporter } from './ptwatch.js';
import {
  searchSteamCovers,
  uploadCustomCover,
  setCoverFromScreenshot,
  autoEnrichAllGameCovers,
  recoverGameCard,
  warmUpAppCatalog,
  searchWebImages,
  getGoogleConfig,
  setGoogleConfig,
  getIgdbConfig,
  setIgdbConfig,
  detectSteamAppIdCached,
} from './covers.js';
import { extractTitleFromExe } from './importer.js';
import {
  scanAndImportLocalGames,
  previewLocalGames,
  importScannedCandidates,
} from './local-game-scanner.js';
import {
  searchWishlistGames,
  searchNonSteamGames,
  addWishlistGame,
} from './wishlist.js';
import { getF6CaptureManager } from './f6-capture.js';
import { getAMDWatcher } from './amd-watcher.js';
import { getAuthStatus, login, logout, getValidSessionToken, maybeRefreshSessionInBackground, getCloudConfig, getWorkerBaseUrl } from './auth.js';
import { openAccountLibrary, persistDevicePreferences, assertLibraryAccount } from './account-library.ts';
import {
  detectGoogleDriveDesktop,
  applyGoogleDriveDesktopStorage,
  getGoogleDriveDesktopMediaDir,
} from './google-drive-desktop.js';
import {
  uploadBackupToDrive,
  syncUnsyncedSaveBackupsToDrive,
  uploadMediaToDrive,
  downloadMediaFromDrive,
  getDriveMediaStats,
  listDriveMediaGames,
  cancelDriveMediaSync,
  getDriveGameMedia,
  downloadSingleDriveFile,
  deleteMediaFiles,
  openDriveDesktopGameFolder,
  listDriveGameBackups,
  getDriveStorageQuota,
  getActiveMediaSyncStatus,
} from './drive.js';
import { getNowPlayingPublisher, pickPrimaryNowPlayingGame } from './now-playing.ts';
import {
  submitReview,
  syncLocalReviews,
  updateGameAndSyncReview,
  deleteMyReview,
  getGameReviews,
  getLeaderboard,
  getMyHardwareProfile,
  setMyHardwareProfile,
  syncCurrentMachineHardwareProfile,
  sendPresenceHeartbeat,
  fetchBlockedExecutables,
  getCurrentPick,
  votePick,
  unvotePick,
  syncLibraryWithCloud,
  syncLocalPerformanceToCommunity,
  syncSingleGamePerformanceToCommunity,
  getCloudLibrary,
  adminGetCloudCovers,
  adminUpdateCloudCover,
  adminDeleteCloudCover,
  adminUploadCloudCover,
} from './cloud-db.js';
import { persistShopPlay, recordShopPlay, shopPlayPending, synchronizeShopPlay } from './shop-play.js';
import {
  getSavesList,
  detectSaveLocations,
  addSavePath,
  removeSavePath,
  setSavePathEnabled,
  backupSavesNow,
  restoreSaveBackup,
  deleteSaveBackup,
  openSaveBackupFolder,
  getVaultInfo,
  setVaultRoot,
  initSaveVault,
  getSaveProfileInfo,
  setSaveProfileInfo,
  switchToMySave,
  revertToHostSave,
  applySaveBackup,
  updateSaveBackupMetadata,
  downloadAndAdoptDriveBackup,
  isGameRunning,
  autoBackupAfterSession,
  scanAndBackupAllGames,
} from './save-manager.js';
import { searchSaveLocationsWeb } from './save-lookup-web.js';
import { inspectSavedGameProgress } from './save-playtime-reader.js';
import {
  loadAppSettings,
  saveAppSettings,
  maskSettingsSecrets,
  MASK_SECRET,
  testStorageConnection,
  applyDefaultFpsPublicSharing,
  applyDefaultPsuSilver,
  repairWindowsAppShortcuts,
  getPlaytimeWatchStatus,
  togglePlaytimeWatch,
  ensurePlaytimeWatch,
} from './settings.js';
import {
  initAutoUpdater,
  getUpdateStatus,
  checkForUpdates,
  installUpdate,
  getPostUpdateInfo,
  acknowledgePostUpdate,
  fetchGitHubReleases,
  notifyBackgroundUpdateStateChanged,
  notifyQuietModeChanged,
  handleRemoteUpdateAnnouncement,
  retryPendingAnnouncedUpdateIfNeeded,
} from './updater.js';
import { consumeSilentUpdateRestart } from './background-updater.ts';
import { initLogger, getLogFilePath, sendDiagnosticLogToServer } from './logger.js';
import { submitBugReport, getBugReports } from './bugs.js';
import {
  getPowerService,
  DEFAULT_SAMPLE_INTERVAL_MS,
  BACKGROUND_SAMPLE_INTERVAL_MS,
} from './power/power-service.ts';
import {
  startPowerDailySyncScheduler,
  stopPowerDailySyncScheduler,
  flushPowerDailySyncOnQuit,
} from './power/power-sync.ts';
import { getPowerHardwareInventory } from './power/hardware-inventory.ts';
import { OverlayManager } from './overlay-window.ts';
import { DEFAULT_OVERLAY_CONFIG, DEFAULT_SERVER_RATE_VND_PER_KWH } from '../shared/power.ts';
import { createMainWindowLifecycle, shouldStartHidden } from './window-lifecycle.ts';
import { inviteFromArgs } from './invite-link.ts';
import { createGamingQuietModeController, createDefaultPriorityAdapter } from './gaming-quiet-mode.ts';
import type { GameFilter, Game, Session, AddWishlistPayload, AppSettings, AppSettingsPatch, OverlayConfig, LivePowerSnapshot } from '../shared/types.js';

// Register privileged scheme before app ready
registerMediaProtocolScheme();

let overlayManager: OverlayManager | null = null;
const rendererEntryUrl = getRendererEntryUrl(
  path.join(__dirname, '../dist/index.html'), app.isPackaged, process.env.VITE_DEV_SERVER_URL
);
let changingAccount = false;
let noticeMonitor: ReturnType<typeof createNoticeMonitor> | undefined;

const quietMode = createGamingQuietModeController({
  priorityAdapter: createDefaultPriorityAdapter({
    getAppMetrics: app.getAppMetrics.bind(app),
    isOverlayVisible: () => overlayManager?.isOverlayVisible() ?? false,
  }),
  setF6QuietMode: (active) => getF6CaptureManager().setQuietMode(active),
  setPlaytimeWatchPaused: (paused) => getPlaytimeWatchImporter().setPaused(paused),
  setAmdWatcherPaused: (paused) => getAMDWatcher().setPaused(paused),
  setOverlayQuietMode: (active) => overlayManager?.setQuietMode(active),
  setPowerQuietMode: (active) => getPowerService().setQuietMode(active),
  notifyUpdaterQuietModeChanged: (active) => notifyQuietModeChanged(active),
  deferredTaskHandlers: {
    coverEnrich: () => {
      if (changingAccount) return;
      try {
        void Promise.resolve(
          autoEnrichAllGameCovers(undefined, {
            shouldPause: () => quietMode.isActive(),
            onPaused: () => quietMode.markDeferred('coverEnrich'),
          }),
        ).catch(() => {});
      } catch {}
    },
    warmUpCatalog: () => {
      try {
        warmUpAppCatalog();
      } catch {}
    },
    shopPlaySync: () => {
      if (!changingAccount) {
        void synchronizeShopPlay();
      }
    },
    sessionRefresh: () => {
      if (!changingAccount && getAuthStatus().loggedIn) {
        maybeRefreshSessionInBackground().catch(() => {});
      }
    },
  },
});

const lifecycle = createMainWindowLifecycle({
  createWindow: () => createWindow(false),
  detachWindowPowerHook: () => {
    try {
      getPowerService().getMonitorManager().detachWindowPowerHook();
    } catch {}
  },
  destroyOverlay: () => {
    overlayManager?.destroy();
  },
  notifyBackgroundUpdateStateChanged: () => {
    notifyBackgroundUpdateStateChanged();
  },
  focusApp: () => {
    app.focus({ steal: true });
  },
  reapplyQuietModePriority: () => {
    quietMode.reapplyPriorityIfActive();
  },
  onWindowCreated: () => {
    syncPowerSamplingCadence();
  },
  onWindowRevealed: () => {
    syncPowerSamplingCadence();
    retryPendingAnnouncedUpdateIfNeeded();
  },
  initialCloseToTrayEnabled: true,
  initialHasTray: false,
});

function resolvePowerSampleIntervalMs(): number {
  return lifecycle.isWindowVisible() || Boolean(overlayManager?.isOverlayVisible())
    ? DEFAULT_SAMPLE_INTERVAL_MS
    : BACKGROUND_SAMPLE_INTERVAL_MS;
}

function syncPowerSamplingCadence(): void {
  try {
    getPowerService().setSampleInterval(resolvePowerSampleIntervalMs());
  } catch {}
}

async function showOpenDialogWithOptionalParent(
  options: Electron.OpenDialogOptions,
): Promise<Electron.OpenDialogReturnValue> {
  const win = lifecycle.getWindow() as BrowserWindow | null;
  if (win && !win.isDestroyed()) {
    return dialog.showOpenDialog(win, options);
  }
  return dialog.showOpenDialog(options);
}

function resolvePreloadPath(): string {
  return fs.existsSync(path.join(__dirname, 'preload.cjs'))
    ? path.join(__dirname, 'preload.cjs')
    : path.join(__dirname, 'preload.js');
}

function broadcastOverlayConfig(config: OverlayConfig): void {
  lifecycle.safeSend('overlay:configChanged', config);
}

async function resolveLiveSnapshot(): Promise<LivePowerSnapshot> {
  const powerService = getPowerService();
  let snapshot = powerService.getLatestSnapshot() ?? (await powerService.sampleOnce());
  if (!snapshot) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    snapshot = powerService.getLatestSnapshot() ?? (await powerService.sampleOnce());
  }
  if (snapshot) return snapshot;
  const pricing = powerService.getPricingConfig();
  return {
    timestamp: new Date().toISOString(),
    fpsCurrent: null,
    fps1PctLow: null,
    frametimeMs: null,
    gpuWatts: 0,
    gpuSource: 'unavailable',
    gpuLoadPct: null,
    gpuTempC: null,
    gpuName: null,
    cpuWatts: 0,
    cpuSource: 'unavailable',
    cpuLoadPct: null,
    cpuName: null,
    systemBaseWatts: 0,
    systemBaseSource: 'unavailable',
    systemBaseDetail: null,
    fanLedWatts: 0,
    fanLedSource: 'unavailable',
    deviceFormFactor: 'unknown',
    hasDiscreteFans: false,
    monitorWatts: 0,
    monitorSource: 'unavailable',
    monitorBrightnessPct: null,
    monitorDisplayState: 'on',
    monitors: [],
    rawComponentWatts: 0,
    psuEfficiencyApplied: 1,
    psuLossWatts: 0,
    totalWatts: 0,
    rateVndPerKwh: pricing.effectiveRateVndPerKwh || DEFAULT_SERVER_RATE_VND_PER_KWH,
    pricingLayer: pricing.activeLayer,
    hourlyCostVnd: 0,
    activeGameId: null,
    activeGameTitle: null,
    activeSessionId: null,
    sessionKwh: 0,
    sessionCostVnd: 0,
    todayKwh: 0,
    todayCostVnd: 0,
  };
}

function ensureOverlayManager(): OverlayManager {
  if (!overlayManager) {
    overlayManager = new OverlayManager({
      rendererEntryUrl,
      preloadPath: resolvePreloadPath(),
      getConfig: () => loadAppSettings().overlayConfig ?? DEFAULT_OVERLAY_CONFIG,
      saveConfig: (patch) => {
        const updated = saveAppSettings({ overlayConfig: patch as OverlayConfig });
        persistDevicePreferences(app.getPath('userData'));
        return updated.overlayConfig ?? DEFAULT_OVERLAY_CONFIG;
      },
      onConfigChanged: (config) => {
        broadcastOverlayConfig(config);
      },
      onVisibilityChanged: () => {
        syncPowerSamplingCadence();
        quietMode.reapplyPriorityIfActive();
      },
    });
  }
  return overlayManager;
}

function syncNowPlayingState(options?: {
  immediate?: boolean;
  status?: import('../shared/types.js').TrackerStatus;
}): void {
  if (changingAccount || !getAuthStatus().loggedIn) return;
  try {
    const status = options?.status ?? getTracker().getStatus();
    const picked = pickPrimaryNowPlayingGame(status, getGameById);
    getNowPlayingPublisher().syncActiveGame(picked?.game ?? null, picked?.startedAt, {
      immediate: options?.immediate,
      processName: status.activeGames?.[0]?.processName,
      appVersion: app.getVersion(),
    });
  } catch {}
}

function runAutoPauseInactiveGames(): void {
  try {
    const activeGameIds = new Set(
      (getTracker().getStatus().activeGames || [])
        .map((g) => g.gameId)
        .filter((id) => Number.isFinite(id) && id > 0),
    );
    const pausedGames = autoPauseInactiveGames(getDb(), { activeGameIds });
    if (pausedGames.length > 0) {
      console.log(`[tracker] Auto-paused ${pausedGames.length} inactive game(s) (>= 14 days idle)`);
      for (const g of pausedGames) {
        lifecycle.safeSend('game:updated', g);
      }
    }
  } catch (error) {
    console.warn('[tracker] Auto-pause inactive games failed:', error);
  }
}

function stopAccountServices(): void {
  getAMDWatcher().stop();
  getF6CaptureManager().stop();
  getPlaytimeWatchImporter().stop();
  getTracker().stop();
  getPowerService().pauseAndFlush();
}

const BLOCKED_EXES_SETTING = 'tracker_blocked_exes';
async function refreshBlockedExecutables(): Promise<void> {
  const uid = getAuthStatus().profile?.uid;
  if (changingAccount || !uid) return;
  const names = await fetchBlockedExecutables();
  if (!names || changingAccount || getAuthStatus().profile?.uid !== uid) return;
  getTracker().setBlockedExecutables(names);
  try {
    const value = JSON.stringify(names);
    if (getSetting(BLOCKED_EXES_SETTING) !== value) setSetting(BLOCKED_EXES_SETTING, value);
  } catch { /* In-memory rules still apply. */ }
}

function initializeTrackerRules(): void {
  const tracker = getTracker();
  try {
    const names = JSON.parse(getSetting(BLOCKED_EXES_SETTING) || '[]');
    tracker.setBlockedExecutables(Array.isArray(names) ? names : []);
  } catch {
    tracker.setBlockedExecutables([]);
  }
  getPlaytimeWatchImporter().ignoreProcess = name => tracker.isSystemProcess(name);
  void refreshBlockedExecutables();
}

function startAccountServices(): void {
  const uid = getAuthStatus().profile?.uid;
  if (!uid) return;
  try { assertLibraryAccount(uid); } catch { return; }
  const settings = loadAppSettings();
  const tracker = getTracker();
  initializeTrackerRules();
  tracker.autoDetectNewGames = settings.autoDetectGames;
  tracker.start((settings.pollIntervalSeconds || 5) * 1000);
  const ptWatch = getPlaytimeWatchImporter();
  ptWatch.autoRegisterGames = settings.autoDetectGames;
  ptWatch.start(5000);
  if (settings.amdWatcherEnabled) getAMDWatcher().start(5000);
  const f6 = getF6CaptureManager();
  f6.setHotkey(settings.screenshotHotkey, settings.screenshotHotkeyVk);
  f6.setEnabled(settings.screenshotEnabled);
  f6.setPaths(settings.screenshotsDir, settings.mediaBaseDir);
  f6.setHddMode(settings.hddMode);
  f6.setDriveSyncEnabled(settings.autoDriveSyncEnabled === true);
  f6.start(50);
}

async function changeAccount<T>(operation: () => Promise<T>): Promise<T> {
  if (changingAccount) throw new Error('Account change already in progress');
  if (getActiveMediaSyncStatus().isRunning) throw new Error('Chờ đồng bộ ảnh hoàn tất trước khi đổi tài khoản');
  changingAccount = true;
  try {
    if (getAuthStatus().loggedIn) {
      await Promise.race([
        Promise.allSettled([
          sendPresenceHeartbeat({ offline: true }),
          getNowPlayingPublisher().clearNow(),
        ]),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    }
    stopAccountServices();
    const result = await operation();
    persistDevicePreferences(app.getPath('userData'));
    const uid = getAuthStatus().profile?.uid || null;
    const db = openAccountLibrary(uid, app.getPath('userData'));
    applyDefaultFpsPublicSharing(db);
    applyDefaultPsuSilver(db);
    getTracker().useDatabase(db);
    runAutoPauseInactiveGames();
    getPowerService().useDatabase(db);
    overlayManager?.updateConfig(loadAppSettings().overlayConfig ?? DEFAULT_OVERLAY_CONFIG);
    setMediaBaseDir(loadAppSettings().mediaBaseDir);
    if (uid) {
      syncCurrentMachineHardwareProfile(false).catch(() => {});
      sendPresenceHeartbeat({ offline: false }).catch(() => {});
    }
    // Recreate renderer state, pending selections and account-specific caches.
    setTimeout(() => lifecycle.reloadIfAlive(), 0);
    return result;
  } finally {
    changingAccount = false;
    startAccountServices();
    getPowerService().start(resolvePowerSampleIntervalMs());
    startPowerDailySyncScheduler();
    quietMode.syncFromTrackerStatus(getTracker().getStatus());
  }
}

// Tray / background state: closing the window destroys it to free RAM/VRAM while
// playtime tracking, AMD sync and screenshot sync keep running out of sight
let tray: Tray | null = null;
let didSendOfflinePresence = false;
let lastSessionEndedAt: number | null = null;
let pendingPostSessionWorkCount = 0;

// Isolate dev userData so Dev (`npm run dev`) and Prod (`.exe`) can run side-by-side
// with separate single-instance locks, databases, and auth sessions.
if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), `${app.getName()}-dev`));
}

const WINDOWS_APP_USER_MODEL_ID = 'com.gamevault.app';

if (process.platform === 'win32' && app.isPackaged) {
  app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
}

// Single instance: a second launch (double-clicking the exe while the app
// sits in the tray) must focus the running window, never spawn a duplicate
// tracker/watcher pair
const uninstallCleanup = app.isPackaged && process.platform === 'win32'
  && process.argv[1] === '--gamevault-uninstall-poe2';
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  if (uninstallCleanup) app.exit(1);
  if (!app.isPackaged) {
    console.log('[dev] GameVault [DEV] đã chạy. Chọn Thoát hoàn toàn ở biểu tượng [DEV] dưới khay hệ thống rồi chạy lại npm run dev để nạp mã mới.');
  }
  app.quit();
}

// Keep the code until the main renderer has mounted, including tray restores.
let pendingInviteCode = inviteFromArgs(process.argv);
app.on('second-instance', (_event, args) => {
  const code = inviteFromArgs(args);
  if (code) pendingInviteCode = code;
  lifecycle.showMainWindow();
  const win = lifecycle.getWindow() as BrowserWindow | null;
  if (code && win && !win.isDestroyed()) win.webContents.send('shop:invite-ready');
});

function refreshTrayMenu(readyUpdateVersion?: string): void {
  if (!tray) return;
  const devSuffix = app.isPackaged ? '' : ' [DEV]';
  const items: Electron.MenuItemConstructorOptions[] = [
    { label: `Mở GameVault${devSuffix}`, click: () => lifecycle.showMainWindow() },
  ];
  if (readyUpdateVersion) {
    items.push({
      label: `Cập nhật v${readyUpdateVersion} && Khởi động lại`,
      click: () => installUpdate(),
    });
  }
  items.push(
    { type: 'separator' },
    {
      label: 'Thoát hoàn toàn',
      click: () => {
        lifecycle.setForceQuit(true);
        app.quit();
      },
    }
  );
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function resolveAppIcon(): Electron.NativeImage | undefined {
  const candidates =
    process.platform === 'win32'
      ? [path.join(__dirname, '../assets/icon.ico'), path.join(__dirname, '../assets/icon.png')]
      : [path.join(__dirname, '../assets/icon.png')];
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    } catch {}
  }
  return undefined;
}

function repairPackagedWindowsShortcuts(appStartupEnabled: boolean): void {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  // electron-builder extracts portable apps to a temporary directory.
  const exePath = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe');
  repairWindowsAppShortcuts({
    appDataDir: app.getPath('appData'),
    exePath,
    appUserModelId: WINDOWS_APP_USER_MODEL_ID,
    appStartupEnabled,
    readShortcutLink: (shortcutPath) => shell.readShortcutLink(shortcutPath),
    writeShortcutLink: (shortcutPath, operation, options) =>
      shell.writeShortcutLink(shortcutPath, operation, options),
  });
}

function createTray(): void {
  if (tray) {
    lifecycle.setHasTray(true);
    return;
  }
  if (process.platform !== 'win32') {
    lifecycle.setHasTray(false);
    return;
  }
  const appIcon = resolveAppIcon();
  const iconPath = path.join(__dirname, '../assets/icon.ico');
  if (!appIcon && !fs.existsSync(iconPath)) {
    lifecycle.setHasTray(false);
    return;
  }

  const devSuffix = app.isPackaged ? '' : ' [DEV]';
  tray = new Tray(appIcon ?? iconPath);
  tray.setToolTip(
    `GameVault${devSuffix} — đang chạy ngầm, theo dõi giờ chơi`
  );
  refreshTrayMenu();
  tray.on('click', () => lifecycle.showMainWindow());
  lifecycle.setHasTray(true);
}

function createWindow(startHidden: boolean = false): BrowserWindow {
  const existing = lifecycle.getWindow() as BrowserWindow | null;
  if (existing && !existing.isDestroyed()) {
    return existing;
  }

  const preloadPath = resolvePreloadPath();
  const appIcon = resolveAppIcon();

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: app.isPackaged ? 'GameVault' : 'GameVault [DEV]',
    icon: appIcon,
    backgroundColor: '#0e1015',
    autoHideMenuBar: true,
    show: !startHidden,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform === 'win32' && appIcon) {
    win.setIcon(appIcon);
  }

  // Remove default classic menu bar (File / Edit / View / Window)
  win.removeMenu();

  // Security: prevent renderer from navigating away or opening arbitrary in-app windows
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  const guardNavigation = (event: { url: string; isMainFrame: boolean; preventDefault(): void }) => {
    if (!event.isMainFrame || !isRendererDocument(event.url, rendererEntryUrl)) event.preventDefault();
  };
  win.webContents.on('will-frame-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);

  // In development, keep F12 / Ctrl+Shift+I for DevTools, F5 / Ctrl+R for reload,
  // and tag the window title with [DEV] so it's easy to tell apart from Prod.
  if (!app.isPackaged) {
    win.on('page-title-updated', (event, title) => {
      if (!title.includes('[DEV]')) {
        event.preventDefault();
        if (!win.isDestroyed()) {
          win.setTitle(`${title} [DEV]`);
        }
      }
    });
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.toggleDevTools();
        }
        event.preventDefault();
      } else if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.reload();
        }
        event.preventDefault();
      }
    });
  }

  win.webContents.on('did-finish-load', () => {
    console.log('[main] Window finished loading');
    quietMode.reapplyPriorityIfActive();
  });

  win.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error('[main] Window failed to load:', code, desc);
  });

  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    console.error(`[Renderer Log ${level}] ${message} (${sourceId}:${line})`);
  });

  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[main] Renderer process gone:', details.reason, 'exitCode=', details.exitCode);
  });

  win.loadURL(rendererEntryUrl);
  getPowerService().getMonitorManager().attachWindowPowerHook(win);
  quietMode.reapplyPriorityIfActive();

  win.on('show', () => {
    syncPowerSamplingCadence();
  });

  win.on('hide', () => {
    syncPowerSamplingCadence();
  });

  win.on('minimize', () => {
    syncPowerSamplingCadence();
  });

  win.on('restore', () => {
    syncPowerSamplingCadence();
  });

  // Close = destroy to tray (configurable) so renderer/GPU memory is released.
  // A real quit only happens through the tray menu or app.quit(), which sets forceQuit first.
  win.on('close', (event) => {
    lifecycle.handleWindowClose(win, event);
  });

  win.on('closed', () => {
    clearActiveChatPeer();
    lifecycle.handleWindowClosed(win);
    syncPowerSamplingCadence();
  });

  return win;
}

function resolvePostImagesDefaultDir(gameTitle?: string): string | undefined {
  const mediaRoot = resolveMediaRoot();
  const title = typeof gameTitle === 'string' ? gameTitle.trim() : '';
  if (title) {
    const game = getGameByTitle(title);
    if (game?.media_folder) {
      const candidate = path.isAbsolute(game.media_folder)
        ? game.media_folder
        : path.join(mediaRoot, game.media_folder);
      if (fs.existsSync(candidate)) return candidate;
    }
    const existingFolder = findGameFolder(title, mediaRoot);
    if (existingFolder && fs.existsSync(existingFolder)) return existingFolder;
    if (game && game.status !== 'backlog') {
      const { fullPath } = getGameFolderPath(title, mediaRoot);
      if (fullPath && fs.existsSync(fullPath)) return fullPath;
    }
  }
  return fs.existsSync(mediaRoot) ? mediaRoot : undefined;
}

const SHOP_VIDEO_PATH_RE = /^shop\/sets\/([a-z0-9-]+)\/wallpaper\.webm$/;
async function resolveShopThemeVideo(videoPath: string): Promise<string | null> {
  if (typeof videoPath !== 'string') return null;
  const match = SHOP_VIDEO_PATH_RE.exec(videoPath.trim());
  if (!match) return null;

  const setId = match[1];
  const cacheDir = path.join(app.getPath('userData'), 'shop-cache', 'sets', setId);
  const targetFile = path.join(cacheDir, 'wallpaper.webm');

  try {
    const stat = await fs.promises.stat(targetFile);
    if (stat.isFile() && stat.size > 0) {
      return pathToFileURL(targetFile).href;
    }
  } catch {
    // Not cached yet; fall through to download.
  }

  return `theme-video://local/${setId}`;
}

// Register all IPC handlers
type StorageKind = 'mediaBaseDir' | 'screenshotsDir' | 'vaultRoot';
const storageLabels = {
  mediaBaseDir: 'Chọn thư mục lưu ảnh và video trên máy này',
  screenshotsDir: 'Chọn thư mục ảnh chụp F6 trên máy này',
  vaultRoot: 'Chọn thư mục lưu bản sao save trên máy này',
};
const pendingFolders = new Map<StorageKind, Promise<string>>();

function notifyStorageChanged(): void {
  persistDevicePreferences(app.getPath('userData'));
  const settings = loadAppSettings();
  setMediaBaseDir(settings.mediaBaseDir);
  getF6CaptureManager().setPaths(settings.screenshotsDir, settings.mediaBaseDir);
  lifecycle.safeSend('storage:changed');
}

async function chooseStorage(kind: StorageKind): Promise<string> {
  const db = getDb();
  const current = loadAppSettings()[kind];
  if (usableStorageFolder(current) && (kind !== 'mediaBaseDir' || getSetting('media_base_dir'))) {
    return current;
  }
  const result = await showOpenDialogWithOptionalParent({
    title: storageLabels[kind],
    buttonLabel: 'Dùng thư mục này',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (getDb() !== db) throw new Error('Tài khoản đã thay đổi.');
  const selected = result.filePaths[0];
  if (result.canceled || !selected) throw new Error('Đã hủy chọn thư mục.');
  if (!usableStorageFolder(selected)) throw new Error('Không thể ghi vào thư mục đã chọn.');
  if (kind === 'vaultRoot') setVaultRoot(selected);
  else saveAppSettings({ [kind]: selected });
  notifyStorageChanged();
  return selected;
}

function requireStorage(kind: StorageKind): Promise<string> {
  const pending = pendingFolders.get(kind);
  if (pending) return pending;
  const selection = chooseStorage(kind).finally(() => pendingFolders.delete(kind));
  pendingFolders.set(kind, selection);
  return selection;
}

let currentBanStatus: import('../shared/types.js').AccountBanStatus | null = null;
let pendingPoe2Revoke = false;

const broadcastBanStatus = (status: import('../shared/types.js').AccountBanStatus) => {
  currentBanStatus = status;
  lifecycle.safeSend('account:ban-status-changed', status);
};

const enforcePoe2Revoke = async () => {
  try {
    const result = await revokePoe2TranslationForBannedAccount();
    pendingPoe2Revoke = result.deferred;
    if (result.removedDirs.length > 0 && currentBanStatus) {
      broadcastBanStatus({ ...currentBanStatus, poe2Revoked: true });
    }
    return result.removedDirs.length > 0;
  } catch {
    return false;
  }
};

const refreshBanStatusAndEnforce = async (): Promise<import('../shared/types.js').AccountBanStatus> => {
  if (!getAuthStatus().loggedIn) {
    return (
      currentBanStatus || {
        banned: false,
        reason: null,
        detectedExe: null,
        bannedAt: null,
        appeal: null,
      }
    );
  }
  const remote = await fetchAccountBanStatus();
  if (remote) {
    const merged: import('../shared/types.js').AccountBanStatus = {
      ...remote,
      message: remote.banned ? PUBG_BAN_WARNING_MESSAGE : undefined,
      poe2Revoked: currentBanStatus?.poe2Revoked,
    };
    broadcastBanStatus(merged);
    if (merged.banned) {
      void enforcePoe2Revoke();
    }
    return merged;
  }
  return (
    currentBanStatus || {
      banned: false,
      reason: null,
      detectedExe: null,
      bannedAt: null,
      appeal: null,
    }
  );
};

const handleBannedPubgDetected = async (info: { exeName: string; exePath?: string | null }) => {
  console.warn(`[security] Banned game detected: ${info.exeName}`);
  const localStatus: import('../shared/types.js').AccountBanStatus = {
    banned: true,
    reason: 'pubg_detected',
    detectedExe: info.exeName,
    bannedAt: currentBanStatus?.bannedAt || new Date().toISOString(),
    message: PUBG_BAN_WARNING_MESSAGE,
    poe2Revoked: currentBanStatus?.poe2Revoked,
    appeal: currentBanStatus?.appeal || null,
  };
  broadcastBanStatus(localStatus);
  try {
    if (Notification.isSupported()) {
      new Notification({
        title: 'GameVault - Cảnh báo vi phạm',
        body: PUBG_BAN_WARNING_MESSAGE,
      }).show();
    }
  } catch {}
  const revokePromise = enforcePoe2Revoke();
  if (getAuthStatus().loggedIn) {
    const serverStatus = await reportPubgViolation({ exeName: info.exeName });
    if (serverStatus) {
      broadcastBanStatus({
        ...serverStatus,
        message: PUBG_BAN_WARNING_MESSAGE,
        poe2Revoked: (await revokePromise) || currentBanStatus?.poe2Revoked,
      });
    }
  }
};

function registerIpcHandlers(ipcMain: Pick<Electron.IpcMain, 'handle'>): void {
  ipcMain.handle('chat:notify', (_event, uid: string, peer: string, name: string) => {
    notifyChatMessage(uid, peer, name);
  });
  ipcMain.handle('chat:setActivePeer', (_event, uid: string, peer: string | null) => {
    setActiveChatPeer(uid, peer);
  });
  ipcMain.handle('chat:consumePendingOpen', (_event, uid: string) => {
    return consumePendingChatOpen(uid);
  });
  ipcMain.handle('community:request', (_event, path, method, body) => communityRequest(path, method, body));
  ipcMain.handle('shop:pending-play', () => shopPlayPending());
  ipcMain.handle('shop:consume-invite', () => {
    const code = pendingInviteCode;
    pendingInviteCode = null;
    return code;
  });
  ipcMain.handle('shop:resolveVideo', (_event, videoPath: string) => resolveShopThemeVideo(videoPath));
  ipcMain.handle('community:uploadImage', (_event, bytes, mime) => communityUploadImage(bytes, mime));
  ipcMain.handle('community:baseUrl', () => getWorkerBaseUrl(getCloudConfig()));
  ipcMain.handle('community:consumeNotifyOpen', () => consumePendingCommunityNotifyOpen());
  ipcMain.handle('community:consumeNotifyContext', () => consumePendingCommunityNotifyContext());
  ipcMain.handle('community:consumeHighlightPrompt', () => consumeLatestHighlightPrompt());
  ipcMain.handle('community:readHighlightImages', async (_event, imagePaths: string[]) => {
    const roots = [resolveMediaRoot(), path.join(app.getPath('userData'), 'highlight-captures')];
    const candidates = Array.isArray(imagePaths) ? imagePaths.slice(0, 5) : [];
    const paths = await Promise.all(candidates.map(file => resolveAllowedMediaPath(file, roots)));
    return readHighlightImagesAsBase64(paths.filter((file): file is string => file !== null));
  });
  ipcMain.handle('community:pickPostImages', async (_event, gameTitle?: string, maxCount = 5) => {
    const limit = Math.max(1, Math.min(5, Number(maxCount) || 5));
    const defaultPath = resolvePostImagesDefaultDir(gameTitle);
    const options: Electron.OpenDialogOptions = {
      title: 'Chọn ảnh đăng bài',
      defaultPath,
      properties: limit > 1 ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [{ name: 'Ảnh (JPG, PNG, WebP)', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    };
    const result = await showOpenDialogWithOptionalParent(options);
    if (result.canceled || !result.filePaths.length) return [];
    return readHighlightImagesAsBase64(result.filePaths.slice(0, limit));
  });
  ipcMain.handle('performance:preview', (_event, gameId) => getPerformancePreview(gameId));
  ipcMain.handle('performance:saveGraphics', (_event, gameId, graphics) => saveGameGraphics(gameId, graphics));
  ipcMain.handle('rtss:getFrameLimit', (_event, gameId) =>
    getRtssFrameLimit(Number.isSafeInteger(gameId) && gameId > 0 ? getGameById(gameId) : null));
  ipcMain.handle('rtss:setFrameLimit', (_event, gameId, request) =>
    setRtssFrameLimit(Number.isSafeInteger(gameId) && gameId > 0 ? getGameById(gameId) : null, request));
  ipcMain.handle('performance:prepareReport', (_event, gameId, sessionId) => prepareMeasuredReport(gameId, sessionId));
  ipcMain.handle('performance:syncGame', (_event, gameId: number) => syncSingleGamePerformanceToCommunity(gameId));
  ipcMain.handle('performance:syncAll', () => syncLocalPerformanceToCommunity({ maxUploads: 15 }));
  ipcMain.handle('gameSettings:discover', (_event, gameId: number, forceRefresh?: boolean) => discoverGameConfigsAsync(gameId, { forceRefresh: !!forceRefresh }));
  ipcMain.handle('gameSettings:openFolder', (_event, folderHint: string, gameId?: number) => openConfigFolderHint(folderHint, gameId));
  ipcMain.handle('gameSettings:importShared', (_event, folderHint: string, fileName: string, content: string, gameId?: number) => importSharedConfigFile(folderHint, fileName, content, gameId));
  ipcMain.handle('gameSettings:choose', async (_event, gameId) => {
    const chosen = await dialog.showOpenDialog({ title: 'Choose a game configuration file', properties: ['openFile'], filters: [{ name: 'Game configuration', extensions: ['ini','cfg','json','xml','settings'] }] });
    if (!chosen.canceled && chosen.filePaths[0]) registerManualConfig(gameId, chosen.filePaths[0]);
    return detectGameConfigs(gameId);
  });
  ipcMain.handle('gameSettings:export', async (_event, gameId, selectedPaths) => {
    const game = getGameById(gameId); if (!game) throw new Error('Game not found');
    const output = await dialog.showSaveDialog({ title: 'Export game settings', defaultPath: `${game.title.replace(/[^a-zA-Z0-9_-]/g,'_')}-settings.zip`, filters: [{ name: 'ZIP archive', extensions: ['zip'] }] });
    if (output.canceled || !output.filePath) return null;
    return exportGameSettings(gameId, selectedPaths, output.filePath);
  });
  // Database Operations
  ipcMain.handle('db:getGames', async (_event, filter?: GameFilter) => {
    return getGames(filter);
  });

  ipcMain.handle('db:getGameById', async (_event, id: number) => {
    return getGameById(id);
  });

  ipcMain.handle('db:createGame', async (_event, game: Partial<Game>) => {
    const existing = findMatchingGame({
      title: game.title,
      exe_name: game.exe_name,
      steam_id: game.steam_id,
    });
    if (existing) {
      return mergeGameMetadata(existing, game);
    }
    // The renderer may provide a personal total, never recorded-time credit.
    return createGame({ ...game, recorded_playtime_minutes: 0 });
  });

  ipcMain.handle('db:updateGame', async (_event, id: number, data: Partial<Game>) => {
    return updateGameAndSyncReview(id, data);
  });

  ipcMain.handle('db:deleteGame', async (_event, id: number) => {
    return deleteGame(id);
  });

  ipcMain.handle('db:getSessions', async (_event, gameId?: number) => {
    return getSessions(gameId);
  });

  // Playtime Tracker Manual Edit
  ipcMain.handle('tracker:updateManual', async (_event, gameId: number, totalMinutes: number) => {
    return manualEditPlaytime(gameId, totalMinutes);
  });

  ipcMain.handle('tracker:getStatus', async () => {
    return getTracker().getStatus();
  });

  // Screenshot Sync
  ipcMain.handle('sync:screenshots', async (_event, options) => {
    const sourceDir = await requireStorage('screenshotsDir');
    const mediaBaseDir = await requireStorage('mediaBaseDir');
    return syncScreenshots({ ...options, sourceDir, mediaBaseDir });
  });

  ipcMain.handle('media:openFolder', async (_event, gameTitle: string) => {
    // Wishlist ('Chờ chơi') games have no media folder on disk — never create one
    const game = getGameByTitle(gameTitle);
    if (game && game.status === 'backlog') {
      return false;
    }
    return openMediaFolder(gameTitle, await requireStorage('mediaBaseDir'));
  });

  ipcMain.handle('media:getFolderPath', async (_event, gameTitle: string) => {
    // Wishlist games: report the future path without creating anything
    const game = getGameByTitle(gameTitle);
    if (game && game.status === 'backlog') {
      return { fullPath: '', folderName: '' };
    }
    const root = getSetting('media_base_dir');
    if (!root || !usableStorageFolder(root)) return { fullPath: '', folderName: '' };
    const fullPath = findGameFolder(gameTitle, root) || path.join(root, sanitizeTitleForFolder(gameTitle));
    return { fullPath, folderName: path.basename(fullPath) };
  });

  ipcMain.handle('media:getMedia', async (_event, gameTitle: string) => {
    return getGameMedia(gameTitle);
  });

  // Wishlist: pure Steam search while typing (0 Worker requests); Non-Steam is on-demand
  ipcMain.handle('wishlist:search', async (_event, query: string) => {
    return searchWishlistGames(query);
  });

  ipcMain.handle('wishlist:searchNonSteam', async (_event, query: string, excludeTitles?: string[]) => {
    return searchNonSteamGames(query, { excludeTitles });
  });

  ipcMain.handle('wishlist:add', async (_event, payload: AddWishlistPayload) => {
    return addWishlistGame(payload);
  });

  ipcMain.handle('game:browseExe', async () => {
    const result = await showOpenDialogWithOptionalParent({
      title: 'Chọn file thực thi của game (.exe)',
      properties: ['openFile'],
      filters: [{ name: 'Game Executable', extensions: ['exe'] }],
    });
    if (result.canceled || !result.filePaths?.[0]) return null;
    const exePath = result.filePaths[0];
    const exeName = path.basename(exePath);
    const detectedTitle = extractTitleFromExe(exePath);
    const detectedSteamId = detectSteamAppIdCached(exePath);
    return {
      exePath,
      exeName,
      detectedTitle,
      detectedSteamId: detectedSteamId && detectedSteamId > 0 ? detectedSteamId : null,
    };
  });

  ipcMain.handle(
    'covers:searchSteam',
    async (
      _event,
      gameTitle: string,
      steamId?: number,
      hints?: { source?: 'steam' | 'igdb'; posterUrl?: string | null; bannerUrl?: string | null }
    ) => {
      return searchSteamCovers(gameTitle, steamId, {}, hints);
    }
  );

  ipcMain.handle('covers:uploadCustom', async (_event, gameId: number, type: 'poster' | 'banner') => {
    return uploadCustomCover(gameId, type);
  });

  ipcMain.handle('covers:setFromScreenshot', async (_event, gameId: number, type: 'poster' | 'banner', screenshotPath: string) => {
    return setCoverFromScreenshot(gameId, type, screenshotPath);
  });

  ipcMain.handle('covers:recover', async (_event, id: number, failedUrl: string | null) => {
    const updated = await recoverGameCard(id, failedUrl);
    if (updated) lifecycle.safeSend('game:updated', updated);
  });

  // Manual re-scan: enrich games missing covers + repair dead Steam CDN URLs
  ipcMain.handle('covers:enrich', async (_event, failedUrls: string[] = []) => {
    return autoEnrichAllGameCovers(undefined, { includeRepaired: true, failedUrls: new Set(failedUrls) });
  });

  // Web image search (Google Custom Search) for the cover picker
  ipcMain.handle('covers:searchWebImages', async (_event, gameTitle: string, kind: 'poster' | 'banner') => {
    return searchWebImages(gameTitle, kind);
  });

  ipcMain.handle('covers:getGoogleConfig', async () => {
    const cfg = getGoogleConfig();
    return {
      apiKey: cfg.apiKey ? MASK_SECRET : undefined,
      cseId: cfg.cseId,
    };
  });

  ipcMain.handle('covers:setGoogleConfig', async (_event, apiKey: string, cseId: string) => {
    const saved = setGoogleConfig(apiKey, cseId);
    return {
      apiKey: saved.apiKey ? MASK_SECRET : undefined,
      cseId: saved.cseId,
    };
  });

  ipcMain.handle('covers:getIgdbConfig', async () => {
    const cfg = getIgdbConfig();
    return {
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret ? MASK_SECRET : undefined,
    };
  });

  ipcMain.handle('covers:setIgdbConfig', async (_event, clientId: string, clientSecret: string) => {
    const saved = setIgdbConfig(clientId, clientSecret);
    return {
      clientId: saved.clientId,
      clientSecret: saved.clientSecret ? MASK_SECRET : undefined,
    };
  });

  // F6 Hotkey & Real-time Screenshot Sync
  ipcMain.handle('f6:getStatus', async () => {
    return getF6CaptureManager().getStatus();
  });

  ipcMain.handle('f6:syncNow', async () => {
    await requireStorage('screenshotsDir');
    await requireStorage('mediaBaseDir');
    return getF6CaptureManager().scanAndSync();
  });

  ipcMain.handle('f6:testCapture', async () => {
    const win = lifecycle.getWindow() as BrowserWindow | null;
    if (!win || win.isDestroyed()) {
      throw new Error('Cửa sổ chính chưa sẵn sàng.');
    }
    const image = await win.webContents.capturePage();
    const s = loadAppSettings();
    return {
      dataUrl: image.toDataURL(),
      hotkey: s.screenshotHotkey || 'F6',
      targetDir: s.mediaBaseDir || '',
    };
  });

  ipcMain.handle('tracker:scanRunning', async () => {
    return getTracker().scanRunningProcesses();
  });

  const enrichUpdatedCoversInBackground = () => {
    const beforeCovers = new Map<number, string>();
    for (const g of getGames({})) {
      beforeCovers.set(g.id, `${g.cover_url || ''}\0${g.banner_url || ''}`);
    }
    void autoEnrichAllGameCovers()
      .then((enriched) => {
        if (enriched > 0 && lifecycle.getWindow()) {
          for (const g of getGames({})) {
            const prev = beforeCovers.get(g.id);
            const next = `${g.cover_url || ''}\0${g.banner_url || ''}`;
            if (prev !== next) {
              lifecycle.safeSend('game:updated', g);
            }
          }
        }
      })
      .catch(() => {});
  };

  ipcMain.handle('games:scanLocal', async () => {
    if (getDiscordDetectableStats().ruleCount === 0) {
      await syncDiscordDetectableCache({ timeoutMs: 3500 }).catch(() => false);
    }
    const summary = await scanAndImportLocalGames({ enrichCovers: false });
    if (summary.importedGames > 0 || summary.updatedGames > 0) {
      enrichUpdatedCoversInBackground();
    }
    return summary;
  });

  ipcMain.handle('games:previewLocalScan', async () => {
    if (getDiscordDetectableStats().ruleCount === 0) {
      await syncDiscordDetectableCache({ timeoutMs: 3500 }).catch(() => false);
    }
    return previewLocalGames();
  });

  ipcMain.handle('games:importScanned', async (_event, payload: {
    selected?: any[];
    dismissed?: any[];
    scannedSources?: any[];
    detectedCount?: number;
    allowPreviouslyDeleted?: boolean;
  }) => {
    const summary = await importScannedCandidates(payload?.selected || [], {
      dismissed: payload?.dismissed || [],
      scannedSources: payload?.scannedSources || [],
      detectedCount: payload?.detectedCount,
      allowPreviouslyDeleted: Boolean(payload?.allowPreviouslyDeleted),
      enrichCovers: false,
    });
    if (summary.importedGames > 0 || summary.updatedGames > 0) {
      enrichUpdatedCoversInBackground();
    }
    return summary;
  });

  // Save Vault (backup / restore save game) — initialized lazily on first
  // use so app startup never stats the (often HDD-hosted) vault root
  let saveVaultDb: ReturnType<typeof getDb> | null = null;
  const ensureSaveVault = (): void => {
    if (saveVaultDb === getDb()) return;
    saveVaultDb = getDb();
    try {
      initSaveVault();
    } catch (err) {
      console.warn('[main] Save Vault init failed:', err);
    }
  };

  ipcMain.handle('saves:getList', async (_event, gameId: number) => {
    ensureSaveVault();
    return getSavesList(gameId);
  });

  ipcMain.handle('saves:detect', async (_event, gameId: number) => {
    ensureSaveVault();
    const game = getGameById(gameId);
    if (!game) {
      throw new Error(`Game with id ${gameId} not found`);
    }
    return detectSaveLocations(game);
  });

  ipcMain.handle('saves:inspectProgress', async (_event, gameId: number) => {
    return inspectSavedGameProgress(gameId);
  });

  ipcMain.handle('saves:searchWeb', async (_event, gameId: number, forceRefresh?: boolean) => {
    return searchSaveLocationsWeb(gameId, { forceRefresh });
  });

  ipcMain.handle('saves:addPath', async (_event, gameId: number, sourcePath: string, label?: string) => {
    ensureSaveVault();
    return addSavePath(gameId, sourcePath, label);
  });

  ipcMain.handle('saves:removePath', async (_event, pathId: number) => {
    ensureSaveVault();
    return removeSavePath(pathId);
  });

  ipcMain.handle('saves:togglePath', async (_event, pathId: number, enabled: boolean) => {
    ensureSaveVault();
    return setSavePathEnabled(pathId, enabled);
  });

  ipcMain.handle('saves:browseFolder', async () => {
    const result = await showOpenDialogWithOptionalParent({
      title: 'Chọn folder save game',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  ipcMain.handle('saves:backupNow', async (_event, gameId: number, note?: string) => {
    ensureSaveVault();
    await requireStorage('vaultRoot');
    return backupSavesNow(gameId, note);
  });

  ipcMain.handle('saves:restore', async (_event, backupId: number) => {
    ensureSaveVault();
    await requireStorage('vaultRoot');
    return restoreSaveBackup(backupId);
  });

  ipcMain.handle('saves:deleteBackup', async (_event, backupId: number) => {
    ensureSaveVault();
    return deleteSaveBackup(backupId);
  });

  ipcMain.handle('saves:openBackupFolder', async (_event, backupId: number) => {
    ensureSaveVault();
    return openSaveBackupFolder(backupId);
  });

  ipcMain.handle('saves:getVaultInfo', async () => {
    ensureSaveVault();
    return getVaultInfo();
  });

  ipcMain.handle('saves:setVaultRoot', async (_event, rootPath: string) => {
    ensureSaveVault();
    const vault = setVaultRoot(rootPath);
    notifyStorageChanged();
    return vault;
  });

  ipcMain.handle('saves:getProfileInfo', async (_event, gameId: number) => {
    ensureSaveVault();
    return getSaveProfileInfo(gameId);
  });

  ipcMain.handle('saves:setProfileInfo', async (_event, gameId: number, patch: any) => {
    ensureSaveVault();
    return setSaveProfileInfo(gameId, patch);
  });

  ipcMain.handle('saves:switchToMySave', async (_event, gameId: number, options?: { targetBackupId?: number }) => {
    ensureSaveVault();
    await requireStorage('vaultRoot');
    return switchToMySave(gameId, options);
  });

  ipcMain.handle('saves:revertToHostSave', async (_event, gameId: number) => {
    ensureSaveVault();
    await requireStorage('vaultRoot');
    return revertToHostSave(gameId);
  });

  ipcMain.handle('saves:applyBackup', async (_event, gameId: number, backupId: number, asProfile?: any) => {
    ensureSaveVault();
    await requireStorage('vaultRoot');
    return applySaveBackup(gameId, backupId, asProfile);
  });

  ipcMain.handle(
    'saves:updateMetadata',
    async (_event, backupId: number, patch: { note?: string | null; trigger?: any }) => {
      ensureSaveVault();
      return updateSaveBackupMetadata(backupId, patch);
    }
  );

  ipcMain.handle('saves:isGameRunning', async (_event, gameId: number) => {
    return isGameRunning(gameId);
  });

  // Hardware Info & FPS Monitor (PresentMon — dữ liệu cho bảng xếp hạng hiệu năng)
  ipcMain.handle('hw:getInfo', async (_event, force?: boolean) => {
    return getHardwareInfo(Boolean(force));
  });

  ipcMain.handle('fps:getStatus', async () => {
    return getFpsMonitor().getStatus();
  });

  ipcMain.handle('fps:setupElevation', async () => {
    return getFpsMonitor().setupElevation();
  });

  // Tải PresentMon chính thức (cần cho máy NVIDIA không có bản AMD bundle)
  ipcMain.handle('fps:downloadPresentMon', async (_event, force?: boolean) => {
    return getFpsMonitor().ensurePresentMon(Boolean(force));
  });

  ipcMain.handle('fps:getLeaderboard', async () => {
    return getFpsLeaderboard();
  });

  // Settings & System Preferences
  ipcMain.handle('settings:get', async () => {
    const settings = maskSettingsSecrets(loadAppSettings());
    // A legacy fallback is not a folder selected on this computer.
    if (!getSetting('media_base_dir')) {
      settings.mediaBaseDir = '';
      if (!getSetting('save_vault_root')) settings.vaultRoot = '';
    }
    return settings;
  });

  ipcMain.handle('settings:save', async (_event, patch: AppSettingsPatch) => {
    const trimmedMedia = patch.mediaBaseDir?.trim();
    if (trimmedMedia) patch.mediaBaseDir = trimmedMedia;
    else delete patch.mediaBaseDir;
    const trimmedVault = patch.vaultRoot?.trim();
    if (trimmedVault) patch.vaultRoot = trimmedVault;
    else delete patch.vaultRoot;
    if (patch.mediaBaseDir && patch.mediaBaseDir !== getSetting('media_base_dir')) {
      patch.mediaBaseDir = ensureUsableStorageFolder(patch.mediaBaseDir, 'thư mục ảnh');
    }
    if (patch.vaultRoot && patch.vaultRoot !== getSetting('save_vault_root')) {
      patch.vaultRoot = ensureUsableStorageFolder(patch.vaultRoot, 'thư mục Save Vault');
    }
    if (patch.appStartupEnabled !== undefined &&
        patch.appStartupEnabled !== loadAppSettings().appStartupEnabled) {
      repairPackagedWindowsShortcuts(patch.appStartupEnabled);
    }
    const updated = saveAppSettings(patch);
    persistDevicePreferences(app.getPath('userData'));
    const f6 = getF6CaptureManager();
    f6.setHotkey(updated.screenshotHotkey, updated.screenshotHotkeyVk);
    f6.setEnabled(updated.screenshotEnabled);
    f6.setPaths(updated.screenshotsDir, updated.mediaBaseDir);
    f6.setHddMode(updated.hddMode);
    f6.setDriveSyncEnabled(updated.autoDriveSyncEnabled === true);

    const tracker = getTracker();
    tracker.autoDetectNewGames = updated.autoDetectGames;

    if (patch.mediaBaseDir !== undefined) setMediaBaseDir(updated.mediaBaseDir);

    // Tray behavior + Windows auto-start + playtime watchdog
    if (patch.closeToTray !== undefined) {
      lifecycle.setCloseToTrayEnabled(updated.closeToTray);
    }
    if (patch.autoUpdateInBackground !== undefined) {
      notifyBackgroundUpdateStateChanged();
    }
    if (
      patch.communityNotifyEnabled !== undefined ||
      patch.communityNotifyIntervalMinutes !== undefined
    ) {
      updateCommunityNotificationsConfig(updated);
    }
    if (patch.shareNowPlayingEnabled !== undefined) {
      if (updated.shareNowPlayingEnabled) {
        syncNowPlayingState({ immediate: true });
      } else {
        void getNowPlayingPublisher().clearNow();
      }
    }
    if (patch.highlightCaptureEnabled !== undefined) {
      updateHighlightCaptureConfig(updated);
    }
    if (patch.playtimeWatchEnabled !== undefined && app.isPackaged) {
      togglePlaytimeWatch(updated.playtimeWatchEnabled).catch(() => {});
    }
    const ptWatch = getPlaytimeWatchImporter();
    ptWatch.autoRegisterGames = updated.autoDetectGames;

    if (patch.powerConfig !== undefined && updated.powerConfig) {
      getPowerService().updatePowerConfig(updated.powerConfig);
    }
    if (patch.overlayConfig !== undefined && updated.overlayConfig) {
      ensureOverlayManager().updateConfig(updated.overlayConfig);
      broadcastOverlayConfig(updated.overlayConfig);
    }

    if (patch.mediaBaseDir !== undefined) lifecycle.safeSend('storage:changed');
    return maskSettingsSecrets(updated);
  });

  // Live Power, Electricity Pricing & Overlay Management
  ipcMain.handle('power:getLiveSnapshot', async () => {
    return resolveLiveSnapshot();
  });

  ipcMain.handle('power:getStats', async (_event, options?: { days?: number; months?: number }) => {
    return getPowerStatsDashboard(options);
  });

  ipcMain.handle('power:getHardwareInventory', () => getPowerHardwareInventory());

  ipcMain.handle('power:getMonitors', async (_event, forceRefresh?: boolean) => {
    return getPowerService().getMonitors(Boolean(forceRefresh));
  });

  ipcMain.handle('power:setMonitorManualWatts', async (_event, monitorKey: string, watts: number | null) => {
    const updated = await getPowerService().setMonitorManualWatts(monitorKey, watts);
    persistDevicePreferences(app.getPath('userData'));
    return updated;
  });

  ipcMain.handle('power:refreshServerPricing', async () => {
    const pricing = await getPowerService().syncServerPricing(true);
    persistDevicePreferences(app.getPath('userData'));
    return pricing;
  });

  ipcMain.handle('power:getPricingConfig', async () => {
    return getPowerService().getPricingConfig();
  });

  ipcMain.handle('overlay:getConfig', async () => {
    return loadAppSettings().overlayConfig ?? DEFAULT_OVERLAY_CONFIG;
  });

  ipcMain.handle('overlay:saveConfig', async (_event, patch: Partial<OverlayConfig>) => {
    const updated = saveAppSettings({ overlayConfig: patch as OverlayConfig });
    persistDevicePreferences(app.getPath('userData'));
    const nextConfig = updated.overlayConfig ?? DEFAULT_OVERLAY_CONFIG;
    ensureOverlayManager().updateConfig(nextConfig);
    broadcastOverlayConfig(nextConfig);
    return nextConfig;
  });

  ipcMain.handle('overlay:toggle', async () => {
    return ensureOverlayManager().toggle();
  });

  ipcMain.handle('settings:testStorageConnection', async (_event, settingsPatch?: Partial<AppSettings>) => {
    const current = loadAppSettings();
    const merged = { ...current, ...(settingsPatch || {}) };
    let googleToken: string | null = null;
    try {
      const { getValidGoogleAccessToken } = await import('./auth.js');
      googleToken = await getValidGoogleAccessToken();
    } catch {}
    return testStorageConnection(merged, fetch, googleToken);
  });

  ipcMain.handle('settings:toggleAppStartup', async (_event, enable: boolean) => {
    if (!app.isPackaged || process.platform !== 'win32') return false;
    try {
      repairPackagedWindowsShortcuts(enable);
      saveAppSettings({ appStartupEnabled: enable });
      persistDevicePreferences(app.getPath('userData'));
      return true;
    } catch (err) {
      console.warn('[main] Startup setting failed:', err);
      return false;
    }
  });

  ipcMain.handle('ptwatch:getStatus', async () => {
    return getPlaytimeWatchStatus();
  });

  ipcMain.handle('settings:togglePlaytimeWatch', async (_event, enable: boolean) => {
    if (!app.isPackaged) return false;
    return togglePlaytimeWatch(enable);
  });

  ipcMain.handle('account:getBanStatus', async () => {
    return refreshBanStatusAndEnforce();
  });
  ipcMain.handle('account:submitUnbanAppeal', async (_event, message: string) => {
    const res = await submitUnbanAppeal(String(message || ''));
    if (res.ok && res.status) {
      broadcastBanStatus({
        ...res.status,
        message: res.status.banned ? PUBG_BAN_WARNING_MESSAGE : undefined,
        poe2Revoked: currentBanStatus?.poe2Revoked,
      });
    }
    return res;
  });

  let selectedPoe2Dir = '';
  ipcMain.handle('poe2:patch', async (event, action, requestedDir) => {
    let dir = '';
    try {
      if ((action === 'install' || action === 'upgrade') && currentBanStatus?.banned) {
        return { error: 'Tài khoản đang bị cấm do phát hiện chơi PUBG. Không được phép cài Việt hóa Path of Exile 2.' };
      }
      if (action === 'detect') {
        const detected = await detectPoe2PatchStatus();
        if (!detected) return null;
        selectedPoe2Dir = detected.dir;
        if ('error' in detected) {
          return detected;
        }
        return {
          dir: detected.dir,
          installed: detected.state !== 'clean',
          outdated: detected.state === 'outdated',
          versionId: detected.targetVer.id,
          payloadSize: detected.targetVer.payloadSize,
        };
      }
      // Empty path opens the picker. A retry may only inspect the previously selected directory.
      if (action === 'inspect' && !requestedDir) {
        const result = await showOpenDialogWithOptionalParent({
          title: 'Chọn thư mục Path of Exile 2 (Steam hoặc Epic Games)',
          properties: ['openDirectory'],
        });
        if (result.canceled || !result.filePaths[0]) return null;
        selectedPoe2Dir = result.filePaths[0];
      } else if (!selectedPoe2Dir || requestedDir !== selectedPoe2Dir || !['inspect','install','remove','upgrade','restore','recheck'].includes(action)) {
        return {error: 'Vui lòng chọn lại thư mục game.'};
      }
      dir = selectedPoe2Dir;
      const emitProgress = (progress: import('../shared/types.js').Poe2PatchProgress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('poe2:patch-progress', progress);
        }
      };
      const { targetVer, extraKnown } = await resolveTargetManifest();
      let selected = targetVer;
      const state = await managePatch(
        dir,
        action === 'recheck' ? 'inspect' : action,
        (ver) => loadPoe2Patch(ver, emitProgress),
        undefined,
        emitProgress,
        targetVer,
        extraKnown,
        ver => { selected = ver; },
      );
      if (state !== 'clean') {
        await rememberPoe2Dir(dir).catch(() => {});
      } else if (action === 'remove') {
        await forgetPoe2Dir(dir).catch(() => {});
      }
      return {
        dir,
        installed: state !== 'clean',
        outdated: state === 'outdated',
        versionId: selected.id,
        payloadSize: selected.payloadSize,
      };
    } catch(e) {
      return {
        dir: selectedPoe2Dir || undefined,
        canRestore: e instanceof Error && 'canRestore' in e && e.canRestore === true,
        diagnostic: patchDiagnostic(e),
        error: e instanceof Error ? e.message : 'Không xử lý được gói Việt hóa.',
      };
    }
  });

  ipcMain.handle('settings:browseFolder', async (_event, defaultPath?: string) => {
    const result = await showOpenDialogWithOptionalParent({
      title: 'Chọn thư mục',
      defaultPath: defaultPath || undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  // Google Drive for Desktop (Virtual Disk G:)
  ipcMain.handle('gdriveDesktop:detect', async () => {
    const settings = loadAppSettings();
    return detectGoogleDriveDesktop(settings.mediaBaseDir);
  });

  ipcMain.handle('gdriveDesktop:apply', async (_event, customPath?: string) => {
    const res = await applyGoogleDriveDesktopStorage(customPath);
    if (res.ok) {
      const f6 = getF6CaptureManager();
      notifyStorageChanged();
      f6.setHddMode(res.settings.hddMode);
      f6.setDriveSyncEnabled(res.settings.autoDriveSyncEnabled === true);
    }
    return res;
  });

  ipcMain.handle('shell:openExternal', async (_event, url: string) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  // Cloud auth (Google login)
  ipcMain.handle('auth:getStatus', async () => {
    return getAuthStatus();
  });

  ipcMain.handle('auth:login', async () => {
    try {
      const profile = await changeAccount(() => login({ onCallbackReceived: () => lifecycle.showMainWindow() }));
      syncCommunityNotificationConnection();
      syncChatNotificationConnection();
      return profile;
    } finally {
      lifecycle.showMainWindow();
    }
  });

  ipcMain.handle('auth:logout', async () => {
    await changeAccount(() => logout());
    syncCommunityNotificationConnection();
    syncChatNotificationConnection();
    return true;
  });

  // Community (cloud leaderboard / reviews / picks)
  ipcMain.handle('community:getLeaderboard', async (_event, options?: { sortByGuMatch?: boolean }) => {
    return getLeaderboard(options || {});
  });

  ipcMain.handle('community:getGameReviews', async (_event, gameKey: string) => {
    return getGameReviews(gameKey);
  });

  ipcMain.handle('community:submitReview', async (
    _event,
    gameId: number,
    payload: { score: number; review: string; dropped: boolean; dropReason?: string; fps?: number }
  ) => {
    return submitReview(gameId, payload);
  });

  ipcMain.handle('community:deleteMyReview', async (_event, gameId: number) => {
    return deleteMyReview(gameId);
  });

  ipcMain.handle('community:getMyHardwareProfile', async () => {
    return getMyHardwareProfile();
  });

  ipcMain.handle('community:setMyHardwareProfile', async (_event, profile: { gpu: string; cpu: string; ramGb: number }) => {
    return setMyHardwareProfile(profile);
  });

  ipcMain.handle('community:syncMyHardwareProfile', async (_event, force?: boolean) => {
    return syncCurrentMachineHardwareProfile(Boolean(force));
  });

  ipcMain.handle('community:getCurrentPick', async () => {
    return getCurrentPick();
  });

  ipcMain.handle('community:votePick', async (_event, gameId: number) => {
    const game = getGameById(gameId);
    if (!game) {
      throw new Error(`Game with id ${gameId} not found`);
    }
    return votePick(game);
  });

  ipcMain.handle('community:unvotePick', async () => {
    return unvotePick();
  });

  // Drive (Save Vault lên Google Drive của người dùng — GameVault/Save Game)
  ipcMain.handle('drive:uploadBackup', async (_event, backupId: number) => {
    return uploadBackupToDrive(backupId);
  });

  ipcMain.handle('drive:syncUnsyncedBackups', async () => {
    ensureSaveVault();
    return syncUnsyncedSaveBackupsToDrive();
  });

  ipcMain.handle('saves:scanAndBackupAll', async () => {
    ensureSaveVault();
    await requireStorage('vaultRoot');
    const res = await scanAndBackupAllGames();
    let driveUploaded = 0;
    if (loadAppSettings().autoDriveSyncEnabled === true && !changingAccount && getAuthStatus().loggedIn) {
      try {
        const driveRes = await syncUnsyncedSaveBackupsToDrive();
        driveUploaded = driveRes.backupsUploaded;
      } catch {}
    }
    return { ...res, driveUploaded };
  });

  ipcMain.handle('drive:listGameBackups', async (_event, gameTitle: string) => {
    return listDriveGameBackups(gameTitle);
  });

  ipcMain.handle('drive:downloadCloudBackup', async (_event, gameId: number, drivePath: string) => {
    ensureSaveVault();
    await requireStorage('vaultRoot');
    return downloadAndAdoptDriveBackup(gameId, drivePath);
  });

  // Multi-device game library sync
  ipcMain.handle('community:syncLibrary', async (_event, options?: { mode?: 'merge' | 'overwrite' }) => {
    if (changingAccount) throw new Error('Account change in progress');
    return syncLibraryWithCloud(options);
  });
  ipcMain.handle('community:syncReviews', async () => {
    if (changingAccount) throw new Error('Account change in progress');
    return syncLocalReviews();
  });
  ipcMain.handle('community:getCloudLibrary', async () => {
    return getCloudLibrary();
  });

  // Admin Covers Management
  const syncAdminCoverToLocalGames = (
    gameKey: string,
    title?: string | null,
    coverUrl?: string | null,
    bannerUrl?: string | null
  ) => {
    try {
      const localGames = getGames();
      const normKey = gameKey.toLowerCase().trim();
      const normTitle = (title || '').toLowerCase().trim();
      for (const g of localGames) {
        const key1 = g.steam_id ? String(g.steam_id) : '';
        const key2 = `t_${normalizeForMatch(g.title)}`;
        if (key1 === normKey || key2 === normKey || (normTitle && g.title.toLowerCase().trim() === normTitle)) {
          const patch: any = {};
          if (coverUrl) patch.cover_url = coverUrl;
          if (bannerUrl) patch.banner_url = bannerUrl;
          if (Object.keys(patch).length > 0) {
            const updated = updateGame(g.id, patch);
            lifecycle.safeSend('game:updated', updated);
          }
        }
      }
    } catch (err) {
      console.warn('[main] Failed to sync admin cover update to local game:', err);
    }
  };

  ipcMain.handle('admin:getCovers', async (_event, params?: { query?: string; limit?: number; offset?: number }) => {
    return adminGetCloudCovers(params);
  });

  ipcMain.handle('admin:updateCover', async (_event, gameKey: string, payload: any) => {
    const result = await adminUpdateCloudCover(gameKey, payload);
    syncAdminCoverToLocalGames(
      gameKey,
      result.cover?.title || payload?.title,
      result.cover?.cover_url,
      result.cover?.banner_url
    );
    return result;
  });

  ipcMain.handle('admin:deleteCover', async (_event, gameKey: string) => {
    return adminDeleteCloudCover(gameKey);
  });

  ipcMain.handle('admin:uploadCover', async (_event, gameKey: string, type: 'poster' | 'banner', filePath?: string, meta?: { title?: string; steamId?: number }) => {
    let targetPath = filePath ? await resolveAllowedMediaPath(filePath, [
      resolveMediaRoot(), path.join(app.getPath('userData'), 'covers'),
    ]) : null;
    if (filePath && !targetPath) throw new Error('Invalid image path');
    if (!filePath) {
      const res = await showOpenDialogWithOptionalParent({
        title: `Chọn ảnh ${type === 'poster' ? 'Poster (2:3)' : 'Banner (16:9)'}`,
        properties: ['openFile'],
        filters: [{ name: 'Hình ảnh', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      targetPath = res.filePaths[0];
    }
    if (!targetPath) return null;
    const ext = path.extname(targetPath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
    };
    const mimeType = mimeMap[ext];
    if (!mimeType) throw new Error('Unsupported image type');
    const stat = await fs.promises.stat(targetPath);
    if (!stat.isFile() || stat.size === 0 || stat.size > 10 * 1024 * 1024) throw new Error('Invalid image size');
    const buf = await fs.promises.readFile(targetPath);
    const uploadRes = await adminUploadCloudCover(gameKey, type, buf, mimeType, meta);
    syncAdminCoverToLocalGames(
      gameKey,
      uploadRes.cover?.title || meta?.title,
      uploadRes.cover?.cover_url || (type === 'poster' ? uploadRes.url : undefined),
      uploadRes.cover?.banner_url || (type === 'banner' ? uploadRes.url : undefined)
    );
    return uploadRes.url;
  });

  ipcMain.handle('admin:openWebPortal', async () => {
    const baseUrl = getWorkerBaseUrl(getCloudConfig());
    const webOrigin = baseUrl === 'https://api.gametracking.id.vn' ? 'https://gametracking.id.vn' : baseUrl;
    let token = '';
    try {
      token = await getValidSessionToken();
    } catch {}
    const portalUrl = token ? `${webOrigin}/admin/#token=${encodeURIComponent(token)}` : `${webOrigin}/admin/`;
    await shell.openExternal(portalUrl);
    return true;
  });

  // Media (Screenshot) sync via Google Drive
  ipcMain.handle('drive:uploadMedia', async (_event, options?: { gameTitle?: string; localMediaBaseDir?: string; forceApi?: boolean }) => {
    try {
      return await uploadMediaToDrive({
        ...options,
        localMediaBaseDir: await requireStorage('mediaBaseDir'),
        onProgress: (prog) => {
          lifecycle.safeSend('drive:mediaProgress', prog);
        },
      });
    } finally {
      lifecycle.safeSend('drive:mediaProgress', {
        type: 'upload',
        current: 0,
        total: 0,
        percent: 100,
        currentFile: '',
        currentGame: '',
        bytesTransferred: 0,
        totalBytes: 0,
        speedBytesPerSec: 0,
        formattedSpeed: '0 KB/s',
        formattedTransferred: '0 MB',
        formattedTotal: '0 MB',
      });
    }
  });

  ipcMain.handle('drive:downloadMedia', async (_event, options?: { gameTitle?: string; gameTitles?: string[]; localMediaBaseDir?: string }) => {
    try {
      const localMediaBaseDir = await requireStorage('mediaBaseDir');
      return await downloadMediaFromDrive({
        ...options,
        localMediaBaseDir,
        onProgress: (prog) => {
          lifecycle.safeSend('drive:mediaProgress', prog);
        },
      });
    } finally {
      lifecycle.safeSend('drive:mediaProgress', {
        type: 'download',
        current: 0,
        total: 0,
        percent: 100,
        currentFile: '',
        currentGame: '',
        bytesTransferred: 0,
        totalBytes: 0,
        speedBytesPerSec: 0,
        formattedSpeed: '0 KB/s',
        formattedTransferred: '0 MB',
        formattedTotal: '0 MB',
      });
    }
  });
  ipcMain.handle('drive:getMediaStats', async () => {
    return getDriveMediaStats();
  });
  ipcMain.handle('drive:listMediaGames', async () => {
    return listDriveMediaGames();
  });
  ipcMain.handle('drive:cancelMediaSync', async () => {
    return cancelDriveMediaSync();
  });
  ipcMain.handle('drive:getGameMedia', async (_event, gameTitle: string) => {
    return getDriveGameMedia(gameTitle);
  });
  ipcMain.handle('drive:downloadSingleFile', async (_event, payload: {
    fileId?: string;
    desktopSrcPath?: string;
    gameFolderName: string;
    fileName: string;
  }) => {
    return downloadSingleDriveFile({ ...payload, localMediaBaseDir: await requireStorage('mediaBaseDir') });
  });
  ipcMain.handle('media:deleteFiles', async (_event, payload: { items: import('../shared/types.js').DeleteMediaFileTarget[] }) => {
    return deleteMediaFiles(payload);
  });
  ipcMain.handle('drive:openDesktopFolder', async (_event, gameTitle: string) => {
    return openDriveDesktopGameFolder(gameTitle);
  });
  ipcMain.handle('drive:getStorageQuota', async () => {
    return getDriveStorageQuota();
  });
  ipcMain.handle('drive:getActiveMediaSync', async () => {
    return getActiveMediaSyncStatus();
  });

  // In-app Auto Updater
  ipcMain.handle('updater:getStatus', () => getUpdateStatus());
  ipcMain.handle('updater:check', () => checkForUpdates());
  ipcMain.handle('updater:install', () => installUpdate());
  ipcMain.handle('updater:getPostUpdateInfo', () => getPostUpdateInfo());
  ipcMain.handle('updater:acknowledgePostUpdate', (_event, version?: string) => acknowledgePostUpdate(version));
  ipcMain.handle('updater:fetchRemoteReleases', () => fetchGitHubReleases());

  // Bug Reports
  ipcMain.handle('bugs:submit', async (_event, payload) => {
    return submitBugReport(payload);
  });
  ipcMain.handle('bugs:list', async (_event, scope?: 'mine' | 'all') => {
    return getBugReports(scope);
  });

  // Diagnostic Logs
  ipcMain.handle('logs:sendToServer', async (_event, note?: string) => {
    return sendDiagnosticLogToServer(note);
  });
  ipcMain.handle('logs:openFolder', async () => {
    const logPath = getLogFilePath();
    shell.showItemInFolder(logPath);
    return logPath;
  });
}

// App lifecycle
app.on('child-process-gone', (_event, details) => {
  console.error('[main] Child process gone:', details.type, details.reason, 'exitCode=', details.exitCode);
});

app.whenReady().then(() => {
  if (uninstallCleanup) {
    void removeSavedPoe2Translations().then(ok => app.exit(ok ? 0 : 1), () => app.exit(1));
    return;
  }
  initLogger();
  let cachedDriveDesktopDir: { path: string | null; at: number } = { path: null, at: 0 };
  protocol.handle('theme-video', request => streamThemeVideo(request, app.getPath('userData')));
  // Register custom game-media:// streaming protocol handler
  registerMediaProtocolHandler(() => {
    const now = Date.now();
    if (now - cachedDriveDesktopDir.at > 30_000) {
      cachedDriveDesktopDir = { path: getGoogleDriveDesktopMediaDir(), at: now };
    }
    const roots = [resolveMediaRoot(), path.join(app.getPath('userData'), 'covers')];
    if (cachedDriveDesktopDir.path) {
      roots.push(cachedDriveDesktopDir.path);
    }
    return roots;
  });

  // Initialize Database
  openAccountLibrary(getAuthStatus().profile?.uid || null, app.getPath('userData'));

  // Purge legacy non-game utilities (e.g. mRemoteNG, Antigravity, Cursor) stored before filters existed
  try {
    const purged = cleanupNonGameEntries();
    if (purged > 0) {
      console.log(`[main] Purged ${purged} legacy non-game entries from local database`);
    }
  } catch (err) {
    console.warn('[main] Legacy non-game cleanup failed:', err);
  }

  // One-time playtime recalculation: the union of session intervals repairs
  // totals frozen by the old MAX(stored, AMD PlayTotal) logic — imported
  // sessions were never credited while a manual edit sat above AMD's counter
  try {
    if (getSetting('playtime_recalc_v1') === null) {
      const recalc = recalculatePlaytime();
      setSetting('playtime_recalc_v1', 'done');
      console.log(`[main] Playtime recalc v1: ${recalc.updated} games updated (+${recalc.creditedMinutes} min)`);
    }
  } catch (err) {
    console.warn('[main] Playtime recalc v1 failed:', err);
  }

  // Adopt an existing Save Vault (fresh install after app reinstall).
  // Lazy: the real init runs on the first saves:* IPC call, so startup
  // never stats the (often HDD-hosted) vault root
  registerIpcHandlers(
    trustedRendererIpc(
      ipcMain,
      () => {
        const win = lifecycle.getWindow();
        return win && !win.isDestroyed() ? (win.webContents as Electron.WebContents) : undefined;
      },
      rendererEntryUrl,
    ),
  );

  const overlayIpc = trustedOverlayIpc(
    ipcMain,
    () => overlayManager?.getWindow()?.webContents as Electron.WebContents | undefined,
    rendererEntryUrl,
  );
  overlayIpc.handle('overlay:getBootstrap', async () => {
    const snapshot = await resolveLiveSnapshot();
    return {
      config: ensureOverlayManager().getConfig(),
      snapshot,
    };
  });
  overlayIpc.handle('overlay:resize', async (_event, width: number, height: number) => {
    ensureOverlayManager().resize(width, height);
  });

  // Settings must be known before the window exists: auto-start launches
  // with --hidden and the window then opens straight into the tray
  const appSettings = loadAppSettings();
  if (applyDefaultFpsPublicSharing()) {
    appSettings.fpsAutoCaptureEnabled = true;
    appSettings.fpsAutoShareEnabled = true;
  }
  if (applyDefaultPsuSilver()) {
    appSettings.powerConfig = loadAppSettings().powerConfig;
    persistDevicePreferences(app.getPath('userData'));
  }
  lifecycle.setCloseToTrayEnabled(appSettings.closeToTray);
  // Route every media resolver through the user's chosen storage drive
  setMediaBaseDir(appSettings.mediaBaseDir);
  const silentRestartHidden = consumeSilentUpdateRestart(app.getPath('userData'));
  const startHidden = !pendingInviteCode && shouldStartHidden(process.argv, silentRestartHidden);

  // Disable default application menu bar globally
  Menu.setApplicationMenu(null);

  // Repair Windows Start Menu / Startup shortcuts before creating the window
  // so taskbar icon resolution never falls back to a stale Electron.lnk
  try {
    repairPackagedWindowsShortcuts(appSettings.appStartupEnabled);
  } catch (err) {
    console.warn('[main] Failed to repair Windows shortcuts:', err);
  }

  createTray();
  lifecycle.initStartup(startHidden);

  const powerService = getPowerService();
  const overlay = ensureOverlayManager();
  powerService.onSnapshot((snapshot) => {
    overlay.onSnapshot(snapshot);
    const win = lifecycle.getWindow();
    if (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) {
      lifecycle.safeSend('power:snapshot', snapshot);
    }
  });
  powerService.start(resolvePowerSampleIntervalMs());
  startPowerDailySyncScheduler();
  overlay.start(50);
  if (quietMode.isActive()) {
    overlay.setQuietMode(true);
    powerService.setQuietMode(true);
  }

  const onDisplayTopologyChanged = () => {
    const win = lifecycle.getWindow() as BrowserWindow | null;
    if (win && !win.isDestroyed()) {
      powerService.getMonitorManager().attachWindowPowerHook(win);
    }
    overlay.reposition();
  };
  screen.on('display-added', onDisplayTopologyChanged);
  screen.on('display-removed', onDisplayTopologyChanged);
  noticeMonitor = createNoticeMonitor({
    fetch: () => communityRequest<NoticeResponse>('/api/community/notice'),
    paused: () => quietMode.isActive() || changingAccount,
    account: () => getCurrentSession()?.user.uid || 'local',
    foreground: () => {
      const win = lifecycle.getWindow() as BrowserWindow | null;
      return !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused();
    },
    enabled: () => loadAppSettings().communityNotifyEnabled && Notification.isSupported(),
    last: getSetting,
    remember: setSetting,
    deliver: notice => lifecycle.safeSend('admin:notice', notice),
    reveal: () => lifecycle.showMainWindow(),
    toast: (notice, click) => {
      const toast = new Notification({ title: notice.title, body: notice.body });
      toast.once('click', click);
      toast.show();
      return () => toast.close();
    },
  });
  void noticeMonitor.refresh();
  startCommunityNotifications(
    () => lifecycle.getWindow() as BrowserWindow | null,
    () => lifecycle.showMainWindow(),
    {
      alwaysConnectForAppUpdates: app.isPackaged,
      onAdminNoticeChange: () => { void noticeMonitor?.refresh(); },
      onAppUpdate: (payload) => {
        handleRemoteUpdateAnnouncement(payload);
      },
    },
  );
  startChatNotifications(
    () => lifecycle.getWindow() as BrowserWindow | null,
    () => lifecycle.showMainWindow(),
  );
  startHighlightCapture(
    () => lifecycle.getWindow() as BrowserWindow | null,
    () => lifecycle.showMainWindow(),
  );
  initAutoUpdater(
    () => lifecycle.getWindow() as BrowserWindow | null,
    () => {
      lifecycle.setForceQuit(true);
      didSendOfflinePresence = true;
      try {
        persistShopPlay();
      } catch {}
    },
    (version) => {
      refreshTrayMenu(version);
    },
    {
      isEnabled: () => loadAppSettings().autoUpdateInBackground !== false,
      shouldDeferAutoCheck: () => quietMode.isActive(),
      getRuntimeState: () => ({
        windowVisible: lifecycle.isWindowVisible(),
        activeGamesCount: getTracker().getStatus().activeGames?.length ?? 0,
        hasActiveFpsCapture: getFpsMonitor().hasActiveCapture(),
        hasActiveDriveSync: getActiveMediaSyncStatus().isRunning,
        hasPendingPostSessionWork: pendingPostSessionWorkCount > 0,
        changingAccount,
        lastWindowHiddenAt: lifecycle.getLastWindowHiddenAt(),
        lastSessionEndedAt,
      }),
    }
  );

  // Playtime watchdog: keep the Startup shortcut fresh and the background
  // counter running (its mutex dedupes instances) — it counts playtime
  // even while GameVault is closed and this importer syncs the log on launch
  if (app.isPackaged && appSettings.playtimeWatchEnabled) {
    ensurePlaytimeWatch();
  }
  const ptWatch = getPlaytimeWatchImporter();
  initializeTrackerRules();
  setInterval(refreshBlockedExecutables, 60_000).unref();
  ptWatch.autoRegisterGames = appSettings.autoDetectGames;
  if (getAuthStatus().loggedIn) ptWatch.start(5000);

  // Auto-enrich covers asynchronously in background without delaying window display
  setTimeout(() => {
    if (quietMode.isActive()) {
      quietMode.markDeferred('coverEnrich');
      quietMode.markDeferred('warmUpCatalog');
      return;
    }
    try {
      void Promise.resolve(
        autoEnrichAllGameCovers(undefined, {
          shouldPause: () => quietMode.isActive(),
          onPaused: () => quietMode.markDeferred('coverEnrich'),
        }),
      ).catch(() => {});
    } catch {}
    // Pre-warm the Steam catalog mirror so wishlist search has instant
    // results even on networks where Valve's endpoints are ISP-blocked
    try {
      warmUpAppCatalog();
    } catch {}
  }, 1000);

  // Periodic re-scan: unreleased games publish art on Steam later — every 6h
  // the backend re-resolves covers that are still empty so "game nào của
  // Steam cũng luôn có ảnh" without any user action.
  setInterval(() => {
    if (quietMode.isActive()) {
      quietMode.markDeferred('coverEnrich');
      return;
    }
    try {
      void Promise.resolve(
        autoEnrichAllGameCovers(undefined, {
          shouldPause: () => quietMode.isActive(),
          onPaused: () => quietMode.markDeferred('coverEnrich'),
        }),
      ).catch(() => {});
    } catch {}
  }, 6 * 60 * 60 * 1000);

  const notifyPoe2Updated = (dir: string) => {
    lifecycle.safeSend('poe2:patch-updated', { dir });
  };
  setTimeout(() => {
    void refreshBanStatusAndEnforce().then((st) => {
      if (st.banned) return;
      void runPoe2AutoUpgrade('startup', notifyPoe2Updated).catch(() => {});
    }).catch(() => {});
  }, 15_000);
  setInterval(() => {
    if (currentBanStatus?.banned) {
      if (pendingPoe2Revoke) void enforcePoe2Revoke();
      return;
    }
    void runPoe2AutoUpgrade('interval', notifyPoe2Updated).catch(() => {});
  }, 30 * 60 * 1000);

  // Start AMD Adrenalin Live Auto-Sync Watcher
  const amdWatcher = getAMDWatcher();
  amdWatcher.shouldDeferCoverEnrich = () => quietMode.isActive();
  amdWatcher.onDeferredCoverEnrich = () => quietMode.markDeferred('coverEnrich');
  amdWatcher.onGameAdded = (game) => {
    lifecycle.safeSend('game:added', game);
  };
  if (appSettings.amdWatcherEnabled && getAuthStatus().loggedIn) {
    amdWatcher.start(5000);
  }

  // Start Zero-Impact Playtime Tracker
  const tracker = getTracker();
  tracker.autoDetectNewGames = appSettings.autoDetectGames;
  tracker.shouldDeferBackgroundWork = () => quietMode.isActive();
  tracker.onDeferredCoverEnrich = () => quietMode.markDeferred('coverEnrich');
  tracker.onBannedGameDetected = (info) => {
    void handleBannedPubgDetected(info);
  };
  tracker.onConfirmedPlay = (start, end) => {
    if (!changingAccount) recordShopPlay(start, end);
  };
  powerMonitor.on('suspend', () => {
    tracker.resetConfirmedPlay();
    try { persistShopPlay(); } catch (error) { console.warn('[shop] Play queue:', error); }
    getPowerService().flushNow();
    sendPresenceHeartbeat({ offline: true }).catch(() => {});
    void getNowPlayingPublisher().clearNow();
  });
  powerMonitor.on('resume', () => {
    tracker.resetConfirmedPlay();
    runAutoPauseInactiveGames();
    if (!changingAccount && getAuthStatus().loggedIn) {
      maybeRefreshSessionInBackground().catch(() => {});
      sendPresenceHeartbeat({ offline: false }).catch(() => {});
      syncNowPlayingState();
    }
    syncCommunityNotificationConnection({ forceReconnect: true });
    syncChatNotificationConnection({ forceReconnect: true });
    notifyBackgroundUpdateStateChanged();
  });
  setInterval(() => {
    if (!changingAccount && getAuthStatus().loggedIn) {
      if (quietMode.isActive()) {
        quietMode.markDeferred('sessionRefresh');
        return;
      }
      maybeRefreshSessionInBackground().catch(() => {});
    }
  }, 12 * 60 * 60 * 1000).unref();
  setInterval(() => {
    if (changingAccount) return;
    if (quietMode.isActive()) {
      quietMode.markDeferred('shopPlaySync');
      return;
    }
    void synchronizeShopPlay();
  }, 180_000).unref();
  void synchronizeShopPlay();
  tracker.onCoversUpdated = (game) => {
    lifecycle.safeSend('game:updated', game);
  };
  tracker.onActiveGamesChanged = (status) => {
    lifecycle.safeSend('tracker:statusChanged', status);
    const wasPlaying = quietMode.isActive();
    quietMode.syncFromTrackerStatus(status);
    if (wasPlaying && !quietMode.isActive()) void noticeMonitor?.refresh();
    syncNowPlayingState({
      status,
      immediate: !(status.activeGames && status.activeGames.length > 0),
    });
  };
  // Dọn các phiên tracker bị vụn (1 phút/phiên do bug foreground detection
  // trước đây) thành phiên liền mạch trước khi tracker start
  try {
    const mergeSummary = mergeFragmentedSessions(getDb());
    if (mergeSummary.removedRows > 0) {
      console.log(
        `[tracker] Merged ${mergeSummary.mergedGroups} fragmented session chains ` +
        `(-${mergeSummary.removedRows} rows)`
      );
    }
  } catch {}
  runAutoPauseInactiveGames();
  setInterval(() => {
    if (!changingAccount && !quietMode.isActive()) {
      runAutoPauseInactiveGames();
    }
  }, 60 * 60 * 1000).unref();
  // FPS capture lifecycle: attach PresentMon khi session bắt đầu, gỡ & lưu
  // metrics vào session row khi session kết thúc (đã setup Scheduled Task)
  const fpsMonitor = getFpsMonitor();
  fpsMonitor.recoverOrphans();
  tracker.onSessionStarted = (info) => {
    try {
      const activeGame = getGameById(info.gameId);
      if (activeGame) {
        lifecycle.safeSend('game:updated', activeGame);
      }
    } catch {}
    capturePerformanceContext(info.sessionId, info.gameId).catch((error) =>
      console.warn('[performance] Snapshot failed:', error)
    );
    fpsMonitor
      .startCapture({
        sessionId: info.sessionId,
        exeName: info.processName,
        processId: info.pid,
      })
      .catch(() => {});
    beginHighlightSession(info);
    syncNowPlayingState();
  };
  tracker.onSessionClosed = (result) => {
    try { persistShopPlay(); } catch (error) { console.warn('[shop] Play queue:', error); }
    if (!changingAccount) void synchronizeShopPlay();
    finishHighlightSession(result);
    syncNowPlayingState({ immediate: true });
    pendingPostSessionWorkCount++;
    void (async () => {
      try {
        try {
          await fpsMonitor.finishCapture(result);
        } catch (error) {
          console.warn('[fps] Session finalization failed:', error);
        }
        if (!fpsMonitor.hasActiveCapture()) {
          const nextSession = tracker.getActiveSessions()[0];
          if (nextSession?.processName) {
            fpsMonitor
              .startCapture({
                sessionId: nextSession.sessionId,
                exeName: nextSession.processName,
                processId: nextSession.pid,
              })
              .catch(() => {});
          }
        }
        if (result.discarded || !result.gameId || !result.sessionId) {
          return;
        }
        try {
          const res = await syncSingleGamePerformanceToCommunity(result.gameId, result.sessionId);
          if (res.synced > 0) {
            console.log(`[performance] Auto-shared session ${result.sessionId} for game ${result.gameId}`);
          }
        } catch (error) {
          console.warn('[performance] Automatic community share failed:', error);
        }
        if (loadAppSettings().autoBackupSaves !== false) {
          try {
            // Brief grace delay so the closing game process finishes flushing save files to disk
            await new Promise((resolve) => setTimeout(resolve, 1500));
            initSaveVault();
            const backupRes = await autoBackupAfterSession(result.gameId, {
              durationMinutes: result.durationMinutes,
            });
            if (backupRes.status === 'backed_up' && backupRes.backupId) {
              console.log(
                `[save-vault] Auto-backed up game ${result.gameId} (${backupRes.totalFiles || 0} files -> ${backupRes.slotTime})`
              );
              try {
                lifecycle.safeSend('saves:autoBackedUp', {
                  gameId: result.gameId,
                  backupId: backupRes.backupId,
                  slotTime: backupRes.slotTime,
                  totalFiles: backupRes.totalFiles || 0,
                });
              } catch {}
              if (loadAppSettings().autoDriveSyncEnabled === true && !changingAccount && getAuthStatus().loggedIn) {
                try {
                  const driveRes = await uploadBackupToDrive(backupRes.backupId);
                  console.log(
                    `[save-vault] Auto-uploaded backup ${backupRes.backupId} to Drive: ${driveRes.drivePath} (${driveRes.filesUploaded} files)`
                  );
                } catch (driveErr: any) {
                  console.warn('[save-vault] Auto-upload backup to Drive failed:', driveErr?.message || driveErr);
                }
              }
            } else if (backupRes.status === 'skipped_error' && backupRes.error) {
              console.warn(`[save-vault] Auto-backup failed for game ${result.gameId}:`, backupRes.error);
            }
          } catch (error) {
            console.warn('[save-vault] Auto-backup after session close failed:', error);
          }
        }
        if (!changingAccount && getAuthStatus().loggedIn) {
          try {
            await syncLibraryWithCloud();
            console.log(`[sync] Auto-synced library & playtime after closing game ${result.gameId}`);
          } catch (error) {
            console.warn('[sync] Automatic library sync after session close failed:', error);
          }
        }
      } finally {
        pendingPostSessionWorkCount = Math.max(0, pendingPostSessionWorkCount - 1);
        lastSessionEndedAt = Date.now();
        notifyBackgroundUpdateStateChanged();
        setTimeout(() => {
          void runPoe2AutoUpgrade('session-end', (dir) => {
            lifecycle.safeSend('poe2:patch-updated', { dir });
          }).catch(() => {});
        }, 60_000);
      }
    })();
    if (!result.discarded && result.gameId) {
      try {
        const updated = getGameById(result.gameId);
        if (updated) {
          lifecycle.safeSend('game:updated', updated);
        }
      } catch {}
    }
  };
  if (getAuthStatus().loggedIn) {
    tracker.start((appSettings.pollIntervalSeconds || 5) * 1000);
    maybeRefreshSessionInBackground().catch(() => {});
    syncCurrentMachineHardwareProfile(false).catch(() => {});
    sendPresenceHeartbeat({ offline: false }).catch(() => {});
  }
  initDiscordDetectable();

  // Máy NVIDIA không có PresentMon bundle như AMD — tự tải bản chính thức
  // (GitHub GameTechDev/PresentMon) một lần nếu chưa có, cache vào bin/
  fpsMonitor.ensurePresentMon().catch(() => {});
  // Giữ tác vụ đo FPS ở thư mục runtime cố định và tự đăng ký ngầm nếu đang chạy quyền Admin
  fpsMonitor.ensureTaskReadySilently().catch(() => {});

  // Start Hotkey Screenshot Capture & Auto-sync Engine
  const f6Manager = getF6CaptureManager();
  f6Manager.prepareCaptureFolder = requireStorage;
  f6Manager.setHotkey(appSettings.screenshotHotkey, appSettings.screenshotHotkeyVk);
  f6Manager.setEnabled(appSettings.screenshotEnabled);
  f6Manager.setPaths(appSettings.screenshotsDir, appSettings.mediaBaseDir);
  f6Manager.setHddMode(appSettings.hddMode);
  f6Manager.setDriveSyncEnabled(appSettings.autoDriveSyncEnabled === true);
  f6Manager.onScreenshotSynced = (info) => {
    recordHighlightF6Screenshot(info.gameTitle, info.targetPath);
    lifecycle.safeSend('screenshot:synced', info);
  };
  if (getAuthStatus().loggedIn) f6Manager.start(50);

  quietMode.syncFromTrackerStatus(tracker.getStatus());

  app.on('activate', () => {
    lifecycle.showMainWindow();
  });
});

app.on('before-quit', (event) => {
  // Allow the close-to-tray interceptor to let the window die for real
  lifecycle.setForceQuit(true);
  quietMode.dispose();
  overlayManager?.destroy();
  stopPowerDailySyncScheduler();
  try {
    getPowerService().getMonitorManager().detachWindowPowerHook();
    getPowerService().dispose();
  } catch {}
  try { persistShopPlay(); } catch (error) { console.warn('[shop] Play queue:', error); }
  if (!didSendOfflinePresence && getAuthStatus().loggedIn) {
    didSendOfflinePresence = true;
    event.preventDefault();
    Promise.race([
      Promise.allSettled([
        sendPresenceHeartbeat({ offline: true }),
        getNowPlayingPublisher().clearNow(),
        flushPowerDailySyncOnQuit(),
      ]),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]).finally(() => {
      app.quit();
    });
  }
});

app.on('will-quit', () => {
  noticeMonitor?.stop();
  lifecycle.setForceQuit(true);
  quietMode.dispose();
  stopCommunityNotifications();
  stopChatNotifications();
  disposeChatSound();
  overlayManager?.destroy();
  try {
    getPowerService().getMonitorManager().detachWindowPowerHook();
    getPowerService().dispose();
  } catch {}
  // Destroy the tray icon so no ghost icon lingers in the system tray
  try {
    tray?.destroy();
    tray = null;
  } catch {}
  lifecycle.setHasTray(false);
});

app.on('window-all-closed', () => {
  if (!lifecycle.shouldQuitOnWindowAllClosed()) {
    return;
  }
  quietMode.dispose();
  overlayManager?.destroy();
  try {
    getPowerService().getMonitorManager().detachWindowPowerHook();
    getPowerService().dispose();
  } catch {}
  getAMDWatcher().stop();
  getF6CaptureManager().stop();
  getTracker().stop();
  getPlaytimeWatchImporter().stop();
  noticeMonitor?.stop();
  stopCommunityNotifications();
  stopChatNotifications();
  disposeChatSound();
  closeDb();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
