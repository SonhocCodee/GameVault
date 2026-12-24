import { contextBridge, ipcRenderer } from 'electron';
import type {
  ElectronAPI,
  HighlightPromptPayload,
  Game,
  Session,
  GameFilter,
  MediaItem,
  ScreenshotSyncSummary,
  ScreenshotSyncOptions,
  TrackerStatus,
  SteamCoversResult,
  WebImageCandidate,
  GoogleConfig,
  IgdbConfig,
  WishlistSearchResult,
  AddWishlistPayload,
  BrowseGameExeResult,
  SaveLocationCandidate,
  SavePathConfig,
  SavesListResult,
  SaveBackup,
  SaveBackupResult,
  SaveRestoreResult,
  SaveProfileInfo,
  SaveProfileSwapResult,
  ActiveSaveProfile,
  SaveBackupTrigger,
  DriveGameBackup,
  VaultInfo,
  WebSearchSummary,
  AppSettings,
  AppSettingsPatch,
  PlaytimeWatchStatus,
  HardwareInfo,
  FpsStatus,
  FpsLeaderboardEntry,
  AuthStatus,
  UserProfile,
  HardwareProfile,
  CloudReview,
  LeaderboardEntry,
  CommunityPick,
  LibrarySyncResult,
  LibrarySyncResponse,
  DriveMediaSyncResult,
  DriveMediaRestoreResult,
  DriveMediaStats,
  DriveMediaGameEntry,
  DriveGameMediaPreviewResult,
  DeleteMediaFileTarget,
  DeleteMediaFilesResult,
  DriveStorageQuota,
  DriveMediaProgress,
  ActiveMediaSyncStatus,
  GoogleDriveDesktopStatus,
  AdminCoverItem,
  AdminCoversResponse,
  AdminUpdateCoverPayload,
  AppUpdateStatus,
  LocalGameScanSummary,
  LivePowerSnapshot,
  PowerStatsDashboardData,
  MonitorProfile,
  ElectricityPricingConfig,
  OverlayConfig,
  PendingCommunityNotifyContext,
  CommunityLiveNotifyEvent,
} from '../shared/types.js';

const electronAPI: ElectronAPI = {
  consumeShopInvite: () => ipcRenderer.invoke('shop:consume-invite'),
  onShopInviteReady: (listener) => {
    const notify = () => listener();
    ipcRenderer.on('shop:invite-ready', notify);
    return () => { ipcRenderer.removeListener('shop:invite-ready', notify); };
  },
  communityRequest: (path, method, body) => ipcRenderer.invoke('community:request', path, method, body),
  notifyChat: (uid, peer, name) => ipcRenderer.invoke('chat:notify', uid, peer, name),
  setActiveChatPeer: (uid, peer) => ipcRenderer.invoke('chat:setActivePeer', uid, peer),
  consumePendingChatOpen: (uid) => ipcRenderer.invoke('chat:consumePendingOpen', uid),
  onChatOpen: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, uid: string, peer: string) => callback(uid, peer);
    ipcRenderer.on('chat:open', handler);
    return () => ipcRenderer.removeListener('chat:open', handler);
  },
  shopPlayPending: () => ipcRenderer.invoke('shop:pending-play') as Promise<boolean>,
  shopResolveVideo: (videoPath) => ipcRenderer.invoke('shop:resolveVideo', videoPath) as Promise<string | null>,
  communityUploadImage: (bytes, mime) => ipcRenderer.invoke('community:uploadImage', bytes, mime),
  getCommunityBaseUrl: () => ipcRenderer.invoke('community:baseUrl'),
  getPerformancePreview: (gameId) => ipcRenderer.invoke('performance:preview', gameId),
  saveGameGraphics: (gameId, graphics) => ipcRenderer.invoke('performance:saveGraphics', gameId, graphics),
  getFrameLimit: (gameId) => ipcRenderer.invoke('rtss:getFrameLimit', gameId),
  setFrameLimit: (gameId, request) => ipcRenderer.invoke('rtss:setFrameLimit', gameId, request),
  prepareMeasuredReport: (gameId, sessionId) => ipcRenderer.invoke('performance:prepareReport', gameId, sessionId),
  syncGamePerformance: (gameId) => ipcRenderer.invoke('performance:syncGame', gameId),
  syncAllPerformance: () => ipcRenderer.invoke('performance:syncAll'),
  discoverGameConfigs: (gameId, forceRefresh) => ipcRenderer.invoke('gameSettings:discover', gameId, forceRefresh),
  openConfigFolder: (folderHint, gameId) => ipcRenderer.invoke('gameSettings:openFolder', folderHint, gameId),
  importSharedConfig: (folderHint, fileName, content, gameId) => ipcRenderer.invoke('gameSettings:importShared', folderHint, fileName, content, gameId),
  chooseGameConfig: (gameId) => ipcRenderer.invoke('gameSettings:choose', gameId),
  exportGameSettings: (gameId, selectedPaths) => ipcRenderer.invoke('gameSettings:export', gameId, selectedPaths),
  // Database Operations
  getGames: (filter?: GameFilter): Promise<Game[]> => {
    return ipcRenderer.invoke('db:getGames', filter);
  },
  getGameById: (id: number): Promise<Game | null> => {
    return ipcRenderer.invoke('db:getGameById', id);
  },
  createGame: (game: Partial<Game>): Promise<Game> => {
    return ipcRenderer.invoke('db:createGame', game);
  },
  updateGame: (id: number, data: Partial<Game>): Promise<Game> => {
    return ipcRenderer.invoke('db:updateGame', id, data);
  },
  deleteGame: (id: number): Promise<boolean> => {
    return ipcRenderer.invoke('db:deleteGame', id);
  },
  getSessions: (gameId?: number): Promise<Session[]> => {
    return ipcRenderer.invoke('db:getSessions', gameId);
  },

  // Screenshot Sync
  syncScreenshots: (options?: ScreenshotSyncOptions): Promise<ScreenshotSyncSummary> => {
    return ipcRenderer.invoke('sync:screenshots', options);
  },

  // Media & Explorer
  openMediaFolder: (gameTitle: string): Promise<boolean> => {
    return ipcRenderer.invoke('media:openFolder', gameTitle);
  },
  getMediaFolderPath: (gameTitle: string): Promise<{ fullPath: string; folderName: string }> => {
    return ipcRenderer.invoke('media:getFolderPath', gameTitle);
  },
  getGameMedia: (gameTitle: string): Promise<MediaItem[]> => {
    return ipcRenderer.invoke('media:getMedia', gameTitle);
  },

  // Covers
  searchSteamCovers: (
    gameTitle: string,
    steamId?: number,
    hints?: { source?: 'steam' | 'igdb'; posterUrl?: string | null; bannerUrl?: string | null }
  ): Promise<SteamCoversResult> => {
    return ipcRenderer.invoke('covers:searchSteam', gameTitle, steamId, hints);
  },
  uploadCustomCover: (gameId: number, type: 'poster' | 'banner'): Promise<string | null> => {
    return ipcRenderer.invoke('covers:uploadCustom', gameId, type);
  },
  setCoverFromScreenshot: (gameId: number, type: 'poster' | 'banner', screenshotPath: string): Promise<string> => {
    return ipcRenderer.invoke('covers:setFromScreenshot', gameId, type, screenshotPath);
  },
  recoverCover: (id: number, failedUrl: string | null): Promise<void> =>
    ipcRenderer.invoke('covers:recover', id, failedUrl),
  enrichCovers: (failedUrls?: string[]): Promise<number> => {
    return ipcRenderer.invoke('covers:enrich', failedUrls);
  },
  searchWebImages: (gameTitle: string, kind: 'poster' | 'banner'): Promise<WebImageCandidate[]> => {
    return ipcRenderer.invoke('covers:searchWebImages', gameTitle, kind);
  },
  getGoogleConfig: (): Promise<GoogleConfig> => {
    return ipcRenderer.invoke('covers:getGoogleConfig');
  },
  setGoogleConfig: (apiKey: string, cseId: string): Promise<GoogleConfig> => {
    return ipcRenderer.invoke('covers:setGoogleConfig', apiKey, cseId);
  },
  getIgdbConfig: (): Promise<IgdbConfig> => {
    return ipcRenderer.invoke('covers:getIgdbConfig');
  },
  setIgdbConfig: (clientId: string, clientSecret: string): Promise<IgdbConfig> => {
    return ipcRenderer.invoke('covers:setIgdbConfig', clientId, clientSecret);
  },

  // Wishlist ('Chờ chơi')
  searchWishlistGames: (query: string): Promise<WishlistSearchResult[]> => {
    return ipcRenderer.invoke('wishlist:search', query);
  },
  searchNonSteamGames: (query: string, excludeTitles?: string[]): Promise<WishlistSearchResult[]> => {
    return ipcRenderer.invoke('wishlist:searchNonSteam', query, excludeTitles);
  },
  addWishlistGame: (payload: AddWishlistPayload): Promise<Game> => {
    return ipcRenderer.invoke('wishlist:add', payload);
  },
  browseGameExe: (): Promise<BrowseGameExeResult | null> => {
    return ipcRenderer.invoke('game:browseExe');
  },

  // Playtime Tracker
  getTrackerStatus: (): Promise<TrackerStatus> => {
    return ipcRenderer.invoke('tracker:getStatus');
  },
  updatePlaytimeManual: (gameId: number, totalMinutes: number): Promise<boolean> => {
    return ipcRenderer.invoke('tracker:updateManual', gameId, totalMinutes);
  },
  scanRunningGames: (): Promise<Game | null> => {
    return ipcRenderer.invoke('tracker:scanRunning');
  },

  // Hardware Info & FPS Monitor (PresentMon)
  getHardwareInfo: (force?: boolean): Promise<HardwareInfo> => {
    return ipcRenderer.invoke('hw:getInfo', force);
  },
  getFpsStatus: (): Promise<FpsStatus> => {
    return ipcRenderer.invoke('fps:getStatus');
  },
  setupFpsElevation: (): Promise<{ ok: boolean; taskCreated: boolean; error?: string }> => {
    return ipcRenderer.invoke('fps:setupElevation');
  },
  downloadPresentMon: (force?: boolean): Promise<string | null> => {
    return ipcRenderer.invoke('fps:downloadPresentMon', force);
  },
  getFpsLeaderboard: (): Promise<FpsLeaderboardEntry[]> => {
    return ipcRenderer.invoke('fps:getLeaderboard');
  },

  // Diagnostic Logs
  sendDiagnosticLog: (note?: string): Promise<{ ok: boolean; id?: number; error?: string }> => {
    return ipcRenderer.invoke('logs:sendToServer', note);
  },
  openLogFolder: (): Promise<string> => {
    return ipcRenderer.invoke('logs:openFolder');
  },

  // F6 Hotkey & Real-time Auto-Sync
  getF6Status: () => {
    return ipcRenderer.invoke('f6:getStatus');
  },
  syncF6Now: () => {
    return ipcRenderer.invoke('f6:syncNow');
  },
  testCaptureScreenshot: () => {
    return ipcRenderer.invoke('f6:testCapture');
  },

  // Save Vault (backup / restore save game)
  getSavesList: (gameId: number): Promise<SavesListResult> => {
    return ipcRenderer.invoke('saves:getList', gameId);
  },
  detectSaveLocations: (gameId: number): Promise<SaveLocationCandidate[]> => {
    return ipcRenderer.invoke('saves:detect', gameId);
  },
  inspectSaveProgress: (gameId: number): Promise<any> => {
    return ipcRenderer.invoke('saves:inspectProgress', gameId);
  },
  searchSaveLocationsWeb: (gameId: number, forceRefresh?: boolean): Promise<WebSearchSummary> => {
    return ipcRenderer.invoke('saves:searchWeb', gameId, forceRefresh);
  },
  addSavePath: (gameId: number, sourcePath: string, label?: string): Promise<SavePathConfig> => {
    return ipcRenderer.invoke('saves:addPath', gameId, sourcePath, label);
  },
  removeSavePath: (pathId: number): Promise<boolean> => {
    return ipcRenderer.invoke('saves:removePath', pathId);
  },
  toggleSavePath: (pathId: number, enabled: boolean): Promise<SavePathConfig> => {
    return ipcRenderer.invoke('saves:togglePath', pathId, enabled);
  },
  browseSaveFolder: (): Promise<string | null> => {
    return ipcRenderer.invoke('saves:browseFolder');
  },
  backupSavesNow: (gameId: number, note?: string): Promise<SaveBackupResult> => {
    return ipcRenderer.invoke('saves:backupNow', gameId, note);
  },
  restoreSaveBackup: (backupId: number): Promise<SaveRestoreResult> => {
    return ipcRenderer.invoke('saves:restore', backupId);
  },
  deleteSaveBackup: (backupId: number): Promise<boolean> => {
    return ipcRenderer.invoke('saves:deleteBackup', backupId);
  },
  openSaveBackupFolder: (backupId: number): Promise<boolean> => {
    return ipcRenderer.invoke('saves:openBackupFolder', backupId);
  },
  getVaultInfo: (): Promise<VaultInfo> => {
    return ipcRenderer.invoke('saves:getVaultInfo');
  },
  setVaultRoot: (rootPath: string): Promise<VaultInfo> => {
    return ipcRenderer.invoke('saves:setVaultRoot', rootPath);
  },
  uploadBackupToDrive: (backupId: number): Promise<{ drivePath: string; filesUploaded: number; bytesUploaded: number }> => {
    return ipcRenderer.invoke('drive:uploadBackup', backupId);
  },
  syncUnsyncedSaveBackupsToDrive: (): Promise<{ backupsUploaded: number; filesUploaded: number; bytesUploaded: number; errors: string[] }> => {
    return ipcRenderer.invoke('drive:syncUnsyncedBackups');
  },
  scanAndBackupAllSaves: (): Promise<any> => {
    return ipcRenderer.invoke('saves:scanAndBackupAll');
  },
  listDriveGameBackups: (gameTitle: string): Promise<DriveGameBackup[]> => {
    return ipcRenderer.invoke('drive:listGameBackups', gameTitle);
  },
  downloadCloudBackup: (gameId: number, drivePath: string): Promise<SaveBackup> => {
    return ipcRenderer.invoke('drive:downloadCloudBackup', gameId, drivePath);
  },
  switchToMySave: (gameId: number, options?: { targetBackupId?: number }): Promise<SaveProfileSwapResult> => {
    return ipcRenderer.invoke('saves:switchToMySave', gameId, options);
  },
  revertToHostSave: (gameId: number): Promise<SaveProfileSwapResult> => {
    return ipcRenderer.invoke('saves:revertToHostSave', gameId);
  },
  applySaveBackup: (gameId: number, backupId: number, asProfile?: ActiveSaveProfile): Promise<SaveProfileSwapResult> => {
    return ipcRenderer.invoke('saves:applyBackup', gameId, backupId, asProfile);
  },
  updateSaveBackupMetadata: (backupId: number, patch: { note?: string | null; trigger?: SaveBackupTrigger }): Promise<SaveBackup> => {
    return ipcRenderer.invoke('saves:updateMetadata', backupId, patch);
  },
  getSaveProfileInfo: (gameId: number): Promise<SaveProfileInfo> => {
    return ipcRenderer.invoke('saves:getProfileInfo', gameId);
  },
  setSaveProfileInfo: (gameId: number, patch: Partial<SaveProfileInfo>): Promise<SaveProfileInfo> => {
    return ipcRenderer.invoke('saves:setProfileInfo', gameId, patch);
  },
  isGameRunning: (gameId: number): Promise<boolean> => {
    return ipcRenderer.invoke('saves:isGameRunning', gameId);
  },

  // Cloud auth (Google login)
  getAuthStatus: (): Promise<AuthStatus> => {
    return ipcRenderer.invoke('auth:getStatus');
  },
  login: (): Promise<UserProfile> => {
    return ipcRenderer.invoke('auth:login');
  },
  logout: (): Promise<void> => {
    return ipcRenderer.invoke('auth:logout');
  },

  // Community (cloud leaderboard / reviews / picks)
  getLeaderboard: (options?: { sortByGuMatch?: boolean }): Promise<LeaderboardEntry[]> => {
    return ipcRenderer.invoke('community:getLeaderboard', options);
  },
  getGameReviews: (gameKey: string): Promise<CloudReview[]> => {
    return ipcRenderer.invoke('community:getGameReviews', gameKey);
  },
  submitReview: (gameId: number, payload: { score: number; review: string; dropped: boolean; dropReason?: string; fps?: number }): Promise<CloudReview> => {
    return ipcRenderer.invoke('community:submitReview', gameId, payload);
  },
  deleteMyReview: (gameId: number): Promise<boolean> => {
    return ipcRenderer.invoke('community:deleteMyReview', gameId);
  },
  getMyHardwareProfile: (): Promise<HardwareProfile | null> => {
    return ipcRenderer.invoke('community:getMyHardwareProfile');
  },
  setMyHardwareProfile: (profile: HardwareProfile): Promise<HardwareProfile> => {
    return ipcRenderer.invoke('community:setMyHardwareProfile', profile);
  },
  syncMyHardwareProfile: (force?: boolean): Promise<HardwareProfile | null> => {
    return ipcRenderer.invoke('community:syncMyHardwareProfile', Boolean(force));
  },
  getCurrentPick: (): Promise<CommunityPick | null> => {
    return ipcRenderer.invoke('community:getCurrentPick');
  },
  votePick: (gameId: number): Promise<CommunityPick> => {
    return ipcRenderer.invoke('community:votePick', gameId);
  },
  unvotePick: (): Promise<CommunityPick> => {
    return ipcRenderer.invoke('community:unvotePick');
  },
  syncReviews: () => ipcRenderer.invoke('community:syncReviews'),
  syncLibrary: (options?: import('../shared/types.js').LibrarySyncOptions): Promise<LibrarySyncResult> => {
    return ipcRenderer.invoke('community:syncLibrary', options);
  },
  getCloudLibrary: (): Promise<LibrarySyncResponse> => {
    return ipcRenderer.invoke('community:getCloudLibrary');
  },

  // Media Sync via Google Drive
  uploadMediaToDrive: (options?: { gameTitle?: string; localMediaBaseDir?: string; forceApi?: boolean }): Promise<DriveMediaSyncResult> => {
    return ipcRenderer.invoke('drive:uploadMedia', options);
  },
  downloadMediaFromDrive: (options?: { gameTitle?: string; gameTitles?: string[]; localMediaBaseDir?: string }): Promise<DriveMediaRestoreResult> => {
    return ipcRenderer.invoke('drive:downloadMedia', options);
  },
  getDriveMediaStats: (): Promise<DriveMediaStats> => {
    return ipcRenderer.invoke('drive:getMediaStats');
  },
  listDriveMediaGames: (): Promise<DriveMediaGameEntry[]> => {
    return ipcRenderer.invoke('drive:listMediaGames');
  },
  cancelDriveMediaSync: (): Promise<boolean> => {
    return ipcRenderer.invoke('drive:cancelMediaSync');
  },
  getDriveGameMedia: (gameTitle: string): Promise<DriveGameMediaPreviewResult> => {
    return ipcRenderer.invoke('drive:getGameMedia', gameTitle);
  },
  downloadSingleDriveFile: (payload: {
    fileId?: string;
    desktopSrcPath?: string;
    gameFolderName: string;
    fileName: string;
  }): Promise<{ ok: boolean; localPath?: string; error?: string }> => {
    return ipcRenderer.invoke('drive:downloadSingleFile', payload);
  },
  deleteMediaFiles: (payload: { items: DeleteMediaFileTarget[] }): Promise<DeleteMediaFilesResult> => {
    return ipcRenderer.invoke('media:deleteFiles', payload);
  },
  openDriveDesktopFolder: (gameTitle: string): Promise<boolean> => {
    return ipcRenderer.invoke('drive:openDesktopFolder', gameTitle);
  },
  getDriveStorageQuota: (): Promise<DriveStorageQuota> => {
    return ipcRenderer.invoke('drive:getStorageQuota');
  },
  getActiveMediaSyncStatus: (): Promise<ActiveMediaSyncStatus> => {
    return ipcRenderer.invoke('drive:getActiveMediaSync');
  },

  // Settings & System Controls
  getSettings: (): Promise<AppSettings> => {
    return ipcRenderer.invoke('settings:get');
  },
  saveSettings: (settings: AppSettingsPatch): Promise<AppSettings> => {
    return ipcRenderer.invoke('settings:save', settings);
  },
  testStorageConnection: (settings?: Partial<AppSettings>): Promise<{ ok: boolean; error?: string }> => {
    return ipcRenderer.invoke('settings:testStorageConnection', settings);
  },
  browseFolder: (defaultPath?: string): Promise<string | null> => {
    return ipcRenderer.invoke('settings:browseFolder', defaultPath);
  },
  toggleAppStartup: (enable: boolean): Promise<boolean> => {
    return ipcRenderer.invoke('settings:toggleAppStartup', enable);
  },
  getPlaytimeWatchStatus: (): Promise<PlaytimeWatchStatus> => {
    return ipcRenderer.invoke('ptwatch:getStatus');
  },
  togglePlaytimeWatch: (enable: boolean): Promise<boolean> => {
    return ipcRenderer.invoke('settings:togglePlaytimeWatch', enable);
  },

  // Google Drive for Desktop (Virtual Disk G:)
  detectGoogleDriveDesktop: (): Promise<GoogleDriveDesktopStatus> => {
    return ipcRenderer.invoke('gdriveDesktop:detect');
  },
  applyGoogleDriveDesktop: (customPath?: string): Promise<{ ok: boolean; settings: AppSettings; error?: string }> => {
    return ipcRenderer.invoke('gdriveDesktop:apply', customPath);
  },
  poe2Patch: (action, dir) => ipcRenderer.invoke('poe2:patch', action, dir),
  onPoe2PatchProgress: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: any) => cb(progress);
    ipcRenderer.on('poe2:patch-progress', listener);
    return () => ipcRenderer.removeListener('poe2:patch-progress', listener);
  },
  onPoe2PatchUpdated: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: any) => cb(payload);
    ipcRenderer.on('poe2:patch-updated', listener);
    return () => ipcRenderer.removeListener('poe2:patch-updated', listener);
  },
  getAccountBanStatus: () => ipcRenderer.invoke('account:getBanStatus'),
  submitUnbanAppeal: (message: string) => ipcRenderer.invoke('account:submitUnbanAppeal', message),
  onAccountBanStatusChanged: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, status: any) => cb(status);
    ipcRenderer.on('account:ban-status-changed', listener);
    return () => ipcRenderer.removeListener('account:ban-status-changed', listener);
  },
  openExternalUrl: (url: string): Promise<boolean> => {
    return ipcRenderer.invoke('shell:openExternal', url);
  },

  // Admin Covers Management
  adminGetCovers: (params?: { query?: string; limit?: number; offset?: number }): Promise<AdminCoversResponse> => {
    return ipcRenderer.invoke('admin:getCovers', params);
  },
  adminUpdateCover: (
    gameKey: string,
    payload: AdminUpdateCoverPayload
  ): Promise<{ success: boolean; gameKey: string; cover?: AdminCoverItem }> => {
    return ipcRenderer.invoke('admin:updateCover', gameKey, payload);
  },
  adminDeleteCover: (gameKey: string): Promise<{ success: boolean; gameKey: string }> => {
    return ipcRenderer.invoke('admin:deleteCover', gameKey);
  },
  adminUploadCover: (
    gameKey: string,
    type: 'poster' | 'banner',
    filePath?: string,
    meta?: { title?: string; steamId?: number }
  ): Promise<string | null> => {
    return ipcRenderer.invoke('admin:uploadCover', gameKey, type, filePath, meta);
  },
  openAdminWebPortal: (): Promise<boolean> => {
    return ipcRenderer.invoke('admin:openWebPortal');
  },

  // Real-time Event Subscriptions
  onGameAdded: (callback: (game: Game) => void) => {
    const handler = (_event: any, game: Game) => callback(game);
    ipcRenderer.on('game:added', handler);
    return () => {
      ipcRenderer.removeListener('game:added', handler);
    };
  },
  onGameUpdated: (callback: (game: Game) => void) => {
    const handler = (_event: any, game: Game) => callback(game);
    ipcRenderer.on('game:updated', handler);
    return () => {
      ipcRenderer.removeListener('game:updated', handler);
    };
  },
  onSaveAutoBackedUp: (callback: (info: { gameId: number; backupId: number; slotTime: string; totalFiles: number }) => void) => {
    const handler = (_event: any, info: { gameId: number; backupId: number; slotTime: string; totalFiles: number }) =>
      callback(info);
    ipcRenderer.on('saves:autoBackedUp', handler);
    return () => {
      ipcRenderer.removeListener('saves:autoBackedUp', handler);
    };
  },
  onScreenshotSynced: (callback: (info: any) => void) => {
    const handler = (_event: any, info: any) => callback(info);
    ipcRenderer.on('screenshot:synced', handler);
    return () => {
      ipcRenderer.removeListener('screenshot:synced', handler);
    };
  },
  onDriveMediaProgress: (callback: (progress: DriveMediaProgress) => void) => {
    const handler = (_event: any, progress: DriveMediaProgress) => callback(progress);
    ipcRenderer.on('drive:mediaProgress', handler);
    return () => {
      ipcRenderer.removeListener('drive:mediaProgress', handler);
    };
  },
  onTrackerStatusChanged: (callback: (status: TrackerStatus) => void) => {
    const handler = (_event: any, status: TrackerStatus) => callback(status);
    ipcRenderer.on('tracker:statusChanged', handler);
    return () => {
      ipcRenderer.removeListener('tracker:statusChanged', handler);
    };
  },
  onCommunityNotifyOpen: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('community:notify-open', handler);
    return () => {
      ipcRenderer.removeListener('community:notify-open', handler);
    };
  },
  consumeCommunityNotifyOpen: (): Promise<boolean> => {
    return ipcRenderer.invoke('community:consumeNotifyOpen');
  },
  consumeCommunityNotifyContext: (): Promise<PendingCommunityNotifyContext | null> => {
    return ipcRenderer.invoke('community:consumeNotifyContext');
  },
  onAdminNotice: (callback) => {
    const handler = (_event: unknown, notice: import('../shared/admin-notice.ts').AdminNotice | null) => callback(notice);
    ipcRenderer.on('admin:notice', handler);
    return () => ipcRenderer.removeListener('admin:notice', handler);
  },
  onCommunityLiveNotify: (callback: (event: CommunityLiveNotifyEvent) => void) => {
    const handler = (_event: any, payload: CommunityLiveNotifyEvent) => callback(payload);
    ipcRenderer.on('community:live-notify', handler);
    return () => {
      ipcRenderer.removeListener('community:live-notify', handler);
    };
  },
  onHighlightPrompt: (callback: (payload: HighlightPromptPayload) => void) => {
    const handler = (_event: any, payload: HighlightPromptPayload) => callback(payload);
    ipcRenderer.on('community:highlight-prompt', handler);
    return () => {
      ipcRenderer.removeListener('community:highlight-prompt', handler);
    };
  },
  consumeHighlightPrompt: (): Promise<HighlightPromptPayload | null> => {
    return ipcRenderer.invoke('community:consumeHighlightPrompt');
  },
  readHighlightImages: (imagePaths: string[]) => {
    return ipcRenderer.invoke('community:readHighlightImages', imagePaths);
  },
  pickPostImages: (gameTitle?: string, maxCount?: number) => {
    return ipcRenderer.invoke('community:pickPostImages', gameTitle, maxCount);
  },

  // In-app Auto Updater
  getUpdateStatus: (): Promise<AppUpdateStatus> => {
    return ipcRenderer.invoke('updater:getStatus');
  },
  checkForUpdates: (): Promise<AppUpdateStatus> => {
    return ipcRenderer.invoke('updater:check');
  },
  installUpdate: (): Promise<boolean> => {
    return ipcRenderer.invoke('updater:install');
  },
  onUpdateStatus: (callback: (status: AppUpdateStatus) => void) => {
    const handler = (_event: any, status: AppUpdateStatus) => callback(status);
    ipcRenderer.on('updater:status', handler);
    return () => {
      ipcRenderer.removeListener('updater:status', handler);
    };
  },
  getPostUpdateInfo: () => {
    return ipcRenderer.invoke('updater:getPostUpdateInfo');
  },
  acknowledgePostUpdate: (version: string): Promise<boolean> => {
    return ipcRenderer.invoke('updater:acknowledgePostUpdate', version);
  },
  fetchRemoteReleases: () => {
    return ipcRenderer.invoke('updater:fetchRemoteReleases');
  },

  // Bug Reports
  submitBugReport: (payload: any) => {
    return ipcRenderer.invoke('bugs:submit', payload);
  },
  getBugReports: (scope?: 'mine' | 'all') => {
    return ipcRenderer.invoke('bugs:list', scope);
  },
  scanLocalGames: (): Promise<LocalGameScanSummary> => {
    return ipcRenderer.invoke('games:scanLocal');
  },
  previewLocalGames: (): Promise<any> => {
    return ipcRenderer.invoke('games:previewLocalScan');
  },
  importScannedGames: (payload: any): Promise<LocalGameScanSummary> => {
    return ipcRenderer.invoke('games:importScanned', payload);
  },

  // Live Power, Overlay & Electricity Statistics
  getLivePowerSnapshot: (): Promise<LivePowerSnapshot> => {
    return ipcRenderer.invoke('power:getLiveSnapshot');
  },
  getPowerStats: (options?: { days?: number; months?: number }): Promise<PowerStatsDashboardData> => {
    return ipcRenderer.invoke('power:getStats', options);
  },
  getPowerHardwareInventory: () => ipcRenderer.invoke('power:getHardwareInventory'),
  getMonitors: (forceRefresh?: boolean): Promise<MonitorProfile[]> => {
    return ipcRenderer.invoke('power:getMonitors', forceRefresh);
  },
  setMonitorManualWatts: (monitorKey: string, watts: number | null): Promise<MonitorProfile[]> => {
    return ipcRenderer.invoke('power:setMonitorManualWatts', monitorKey, watts);
  },
  getPricingConfig: (): Promise<ElectricityPricingConfig> => {
    return ipcRenderer.invoke('power:getPricingConfig');
  },
  refreshServerPricing: (): Promise<ElectricityPricingConfig> => {
    return ipcRenderer.invoke('power:refreshServerPricing');
  },
  getOverlayConfig: (): Promise<OverlayConfig> => {
    return ipcRenderer.invoke('overlay:getConfig');
  },
  saveOverlayConfig: (patch: Partial<OverlayConfig>): Promise<OverlayConfig> => {
    return ipcRenderer.invoke('overlay:saveConfig', patch);
  },
  toggleOverlay: (): Promise<boolean> => {
    return ipcRenderer.invoke('overlay:toggle');
  },
  getOverlayBootstrap: (): Promise<{ config: OverlayConfig; snapshot: LivePowerSnapshot }> => {
    return ipcRenderer.invoke('overlay:getBootstrap');
  },
  resizeOverlay: (width: number, height: number): Promise<void> => {
    return ipcRenderer.invoke('overlay:resize', width, height);
  },
  onPowerSnapshot: (callback: (snapshot: LivePowerSnapshot) => void) => {
    const handler = (_event: any, snapshot: LivePowerSnapshot) => callback(snapshot);
    ipcRenderer.on('power:snapshot', handler);
    return () => {
      ipcRenderer.removeListener('power:snapshot', handler);
    };
  },
  onOverlayConfigChanged: (callback: (config: OverlayConfig) => void) => {
    const handler = (_event: any, config: OverlayConfig) => callback(config);
    ipcRenderer.on('overlay:configChanged', handler);
    return () => {
      ipcRenderer.removeListener('overlay:configChanged', handler);
    };
  },
};

ipcRenderer.on('storage:changed', () => window.dispatchEvent(new Event('gamevault:storage-changed')));

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
