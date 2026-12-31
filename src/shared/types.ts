import type {
  OverlayConfig,
  PowerConfig,
  LivePowerSnapshot,
  PowerStatsDashboardData,
  MonitorProfile,
  ElectricityPricingConfig,
} from './power.ts';
import type { FrameLimitRequest, FrameLimitResult, FrameLimitStatus } from './frame-limit.ts';
import type { PowerHardwareInventory } from './hardware-power-specs.ts';

export type * from './power.ts';

export type GameStatus = 'playing' | 'completed' | 'paused' | 'dropped' | 'backlog';

export type GameClassification = 'online' | 'hybrid' | 'offline' | 'unknown';

export type SessionSource = 'amd_import' | 'tracker' | 'manual';

export type LocalGameScanSource = 'steam' | 'epic' | 'gog' | 'riot' | 'xbox' | 'amd' | 'windows' | 'saves';

export interface LocalGameScanSummary {
  scannedSources: LocalGameScanSource[];
  detectedCount: number;
  importedGames: number;
  updatedGames: number;
  skippedGames: number;
  gamesWithPlaytime: number;
  totalPlaytimeMinutes: number;
  importedTitles: string[];
}

export interface ScannedGameCandidate {
  title: string;
  exeName?: string | null;
  exePath?: string | null;
  savePath?: string | null;
  savePaths?: string[];
  uninstalled?: boolean;
  steamId?: number | null;
  playtimeMinutes: number;
  playtimeSource?: 'steam' | 'gog' | 'amd' | 'save' | null;
  saveDetected?: boolean;
  achievementsUnlocked?: number;
  achievementsTotal?: number | null;
  completionHint?: boolean;
  suggestedStatus?: 'playing' | 'paused' | 'completed';
  lastPlayedAt?: string | null;
  lastPlayedPriority?: number;
  sources: LocalGameScanSource[];
}

export interface SaveProgressInspection {
  saveDetected: boolean;
  saveFolders: string[];
  playtimeMinutes: number;
  playtimeSource: 'save_json' | 'save_xml' | 'save_gvas' | 'save_ini' | null;
  achievementsUnlocked: number;
  achievementsTotal: number | null;
  latestActivityAt: string | null;
  completionHint: boolean;
}

export interface LocalGameScanPreview {
  scannedSources: LocalGameScanSource[];
  detectedCount: number;
  existingMatchedCount: number;
  skippedDeletedCount: number;
  candidates: ScannedGameCandidate[];
  deletedCandidates?: ScannedGameCandidate[];
}

export interface Game {
  id: number;
  title: string;
  exe_name?: string | null;
  exe_path?: string | null;
  playtime_minutes: number;
  /** App-recorded time, including the accepted pre-upgrade historical baseline. */
  recorded_playtime_minutes?: number;
  /** Post-upgrade manual additions; excluded from public playtime rankings. */
  manual_playtime_minutes?: number;
  user_rating?: number | null; // Rating from 1 to 10
  status: GameStatus;
  cover_url?: string | null;
  banner_url?: string | null;
  media_folder?: string | null;
  completed_at?: string | null;
  notes?: string | null;
  steam_id?: number;
  uplay_id?: number;
  origin_id?: number;
  amd_game_id?: number | null;
  last_played_at?: string | null;
  classification?: GameClassification | null;
  manual_status_at?: string | null;
  fps_avg?: number | null;
  fps_1pct_low?: number | null;
  created_at: string;
  updated_at: string;
  reviewSync?: ReviewSyncResult;
}

export interface ReviewSyncResult {
  state: 'synced' | 'pending' | 'signed_out';
  synced: number;
  pending: number;
  migrated?: number;
  error?: string;
}

export interface Session {
  id: number;
  game_id: number;
  pid?: number | null;
  start_time: string; // ISO-8601 string 'YYYY-MM-DDTHH:MM:SS'
  end_time?: string | null; // ISO-8601 string 'YYYY-MM-DDTHH:MM:SS'
  duration_minutes: number;
  is_running: number; // 0 or 1
  last_poll?: string | null; // Last poll timestamp while is_running (orphan recovery)
  source: SessionSource;
  created_at: string;
  game_title?: string; // Joined title when querying sessions
  // FPS metrics measured by PresentMon during this session (null = chưa đo)
  fps_avg?: number | null; // FPS trung bình cả phiên
  fps_samples?: number | null; // Số frame đã sample (để weighted-average giữa các phiên)
  fps_1pct_low?: number | null; // 1% low FPS (độ mượt)
  // Power & electricity metrics accumulated during this session
  energy_wh?: number | null;
  vga_wh?: number | null;
  cpu_wh?: number | null;
  monitor_wh?: number | null;
  system_base_wh?: number | null;
  fan_led_wh?: number | null;
  psu_loss_wh?: number | null;
  cost_vnd?: number | null;
  avg_watts?: number | null;
}

// ==========================================
// Hardware Info & FPS Leaderboard (bảng xếp hạng hiệu năng)
// ==========================================

export interface HardwareGpu {
  name: string;
  driver: string;
  vram_mb: number;
}

export interface HardwareInfo {
  collected_at: string;
  os_name: string;
  os_build: string;
  cpu_name: string;
  cpu_cores: number;
  cpu_threads: number;
  ram_gb: number;
  gpus: HardwareGpu[];
  display: { width: number; height: number; refresh_hz: number } | null;
  presentmon_path: string | null;
}

/** Trạng thái hệ đo FPS (PresentMon + Scheduled Task elevation). */
export interface FpsStatus {
  platformSupported: boolean;
  presentMonFound: boolean;
  presentMonPath: string | null;
  taskInstalled: boolean;
  /** Task tồn tại nhưng trỏ sai helper/config của thư mục dữ liệu hiện tại. */
  taskStale: boolean;
  ready: boolean; // đủ điều kiện đo FPS (PresentMon + task đúng đường dẫn)
}

export interface FpsLeaderboardEntry {
  game_id: number;
  title: string;
  cover_url: string | null;
  fps_avg: number; // weighted average theo số frame sample
  best_fps: number; // phiên tốt nhất
  worst_fps: number; // phiên kém nhất
  fps_1pct_low: number; // weighted 1% low
  samples: number; // tổng số frame đã đo
  sessions_with_fps: number;
  last_measured: string | null; // end_time của phiên đo gần nhất
}

export interface MediaItem {
  id?: string;
  name: string;
  path: string;
  url: string; // Custom protocol game-media:// or web url
  thumbUrl?: string; // Lightweight thumbnail URL (especially for Drive preview)
  type: 'image' | 'video';
  size: number;
  createdAt: string;
  captureDate?: string;
  source?: 'local' | 'drive';
  driveFileId?: string;
  driveWebViewLink?: string;
  driveFolderName?: string;
  desktopSrcPath?: string;
}

export interface UnmatchedScreenshot {
  file: string;
  path: string;
  timestamp: string;
}

export interface ScreenshotSyncDetail {
  file: string;
  gameTitle: string;
  targetPath?: string;
}

export interface ScreenshotSyncSummary {
  matched: number;
  moved: number;
  details: ScreenshotSyncDetail[];
  unmatched?: UnmatchedScreenshot[];
}

export interface ScreenshotSyncOptions {
  dryRun?: boolean;
  targetGameId?: number;
  unmatchedFiles?: string[];
}

export interface AMDImportSummary {
  importedGames: number;
  importedSessions: number;
  skippedGames?: number;
}

// ==========================================
// Save Vault (backup / restore save game)
// ==========================================

/** Một folder save đã khai báo cho 1 game (game lưu save ở nhiều chỗ là bình thường). */
export interface SavePathConfig {
  id: number;
  game_id: number;
  source_path: string;
  label: string;
  enabled: number; // 0 or 1
  created_at: string;
}

export type SaveBackupTrigger = 'manual' | 'pre_restore' | 'host_snapshot' | 'my_save' | 'auto_session';

export type ActiveSaveProfile = 'host' | 'my_save' | 'custom' | null;

export interface SaveProfileInfo {
  gameId: number;
  activeProfile: ActiveSaveProfile;
  hostBackupId: number | null;
  myBackupId: number | null;
  lastSwappedAt: string | null;
  isGameRunning: boolean;
}

export interface SaveProfileSwapResult {
  success: boolean;
  targetProfile: 'host' | 'my_save';
  restoredBackupId: number;
  safetyBackupId: number | null;
  restored: Array<{ sourcePath: string; files: number }>;
  errors: string[];
}

/** Một bản backup (1 folder timestamp trong vault). */
export interface SaveBackup {
  id: number;
  game_id: number;
  backup_dir: string; // đường dẫn tuyệt đến folder timestamp
  slot_time: string; // 'YYYY-MM-DD_HHMMSS'
  size_bytes: number;
  file_count: number;
  trigger: SaveBackupTrigger;
  note?: string | null;
  created_at: string;
  drive_synced_at?: string | null;
}

/** Folder save nghi vấn tìm thấy khi quét tự động. */
export interface SaveLocationCandidate {
  path: string;
  folderName: string;
  sizeBytes: number;
  fileCount: number;
  matchReason: string; // 'title' | 'exe' | 'install_dir' | ...
  confidence: 'high' | 'medium' | 'low';
}

export interface SaveBackupSourceResult {
  sourcePath: string;
  status: 'copied' | 'skipped_missing' | 'skipped_empty' | 'error';
  files: number;
  bytes: number;
  error?: string;
}

export interface SaveBackupResult {
  backupId: number;
  backupDir: string;
  slotTime: string;
  sources: SaveBackupSourceResult[];
  totalFiles: number;
  totalBytes: number;
}

export interface SaveRestoreResult {
  restored: Array<{ sourcePath: string; files: number }>;
  safetyBackupId: number | null; // backup an toàn của save hiện tại trước khi ghi đè
  errors: string[];
}

export interface VaultInfo {
  root: string;
  configured: boolean; // đã set trong DB hay đang dùng default/pointer
  markerFound: boolean; // folder có gamevault.vault.json
  isDirectory: boolean;
  totalBackups: number;
}

export interface SavesListResult {
  paths: SavePathConfig[];
  backups: SaveBackup[];
  vault: VaultInfo;
  profileInfo: SaveProfileInfo;
}

export interface DriveGameBackup {
  id: string; // drive folder id
  slotTime: string;
  drivePath: string; // 'GameVault/GameName/2026-11-23_110000'
}

/** Folder save tìm thấy trên web (search engine + trang kết quả). */
export interface WebSaveCandidate {
  rawPath: string; // path như trên trang web (đã decode HTML entities)
  resolvedPath: string; // đã mở biến (%APPDATA%, <path-to-game>...) thành đường dẫn thật
  exists: boolean; // folder tồn tại trên máy này
  source: string; // domain nguồn, vd 'pcgamingwiki.com'
  url: string; // trang phát hiện ra path
  confidence: 'high' | 'medium' | 'low';
  selectable: boolean; // false khi path còn placeholder không mở được (<SteamID>...)
}

export interface WebSearchSummary {
  query: string;
  candidates: WebSaveCandidate[];
  cached: boolean;
  errors: string[];
}

// ==========================================
// Cloud / Community (Google login + Firestore)
// ==========================================

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
}

export interface HardwareProfile {
  gpu: string;
  cpu: string;
  ramGb: number;
}

export interface AuthStatus {
  loggedIn: boolean;
  profile: UserProfile | null;
  configPresent: boolean;
}

export interface CloudConfig {
  workerApiUrl?: string;
  oauthClientId: string;
  oauthClientSecret?: string;
  firebaseApiKey?: string;
  firebaseProjectId?: string;
}

/** Một review công khai trên Firestore (collection `ratings`). */
export interface CloudReview {
  uid: string;
  gameKey: string;
  gameTitle: string;
  coverUrl?: string | null;
  score: number; // 1-10
  review: string;
  dropped: boolean;
  dropReason?: string | null;
  playtimeMinutes: number;
  fps?: number | null;
  updatedAt: string;
  // Join data (enrich khi đọc)
  authorName?: string;
  authorPhoto?: string;
  authorHw?: HardwareProfile | null;
}

export interface LeaderboardEntry {
  gameKey: string;
  gameTitle: string;
  coverUrl?: string | null;
  avgScore: number;
  reviewCount: number;
  dropRate: number; // 0-1
  totalPlaytimeMinutes: number;
  guMatchScore?: number | null; // 0-100, tương quan gu với người xem
  myScore?: number | null;
}

export interface CommunityPick {
  month: string; // 'YYYY-MM'
  gameKey: string;
  gameTitle: string;
  coverUrl?: string | null;
  votes: Record<string, string>; // uid → gameKey đã vote
  state: 'voting' | 'playing' | 'done';
}

export interface UserLibraryItem {
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl?: string | null;
  bannerUrl?: string | null;
  status: GameStatus;
  playtimeMinutes: number;
  recordedPlaytimeMinutes?: number;
  lastPlayed?: string | null;
  completedAt?: string | null;
  userScore?: number | null;
  userNotes?: string | null;
  classification?: GameClassification | null;
  isDeleted?: boolean;
  clientUpdatedAt?: string;
  serverUpdatedAt?: string;
}

export interface LibrarySyncStats {
  total: number;
  completed: number;
  playing: number;
  backlog: number;
  paused: number;
  dropped: number;
  totalPlaytimeMinutes: number;
  recordedMinutes?: number;
}

export interface CloudSessionItem {
  gameKey: string;
  source: string;
  startTime: string;
  endTime?: string | null;
  durationMinutes: number;
}

export interface LibrarySyncOptions {
  mode?: 'merge' | 'overwrite';
}

export interface LibrarySyncResponse {
  games: UserLibraryItem[];
  sessions?: CloudSessionItem[];
  syncedAt: string;
  stats: LibrarySyncStats;
  syncEpoch?: number;
  authoritativePull?: boolean;
  delta?: boolean;
}

export interface LibrarySyncResult {
  pushed: number;
  pulled: number;
  updated: number;
  completedCount: number;
  totalCount: number;
  timestamp: string;
  stats?: LibrarySyncStats;
  syncEpoch?: number;
  authoritativePull?: boolean;
}

export interface DriveMediaSyncResult {
  gamesProcessed: number;
  filesUploaded: number;
  bytesUploaded: number;
  errors?: string[];
}

export interface DriveMediaRestoreResult {
  gamesRestored: number;
  filesDownloaded: number;
  localBaseDir: string;
  cancelled?: boolean;
  source?: 'desktop' | 'api' | 'none';
  desktopDriveMissing?: boolean;
}

export interface DriveMediaStats {
  gamesCount: number;
  filesCount: number;
}

export interface DriveMediaGameEntry {
  folderName: string;
  folderId?: string;
  webViewLink?: string;
  source: 'desktop' | 'api';
  filesCount: number;
  totalBytes: number;
  localFilesCount: number;
  missingFilesCount: number;
  missingBytes: number;
}

export interface DriveGameMediaPreviewResult {
  folderName: string | null;
  folderId?: string;
  folderWebViewLink?: string;
  desktopFolderPath?: string;
  source: 'desktop' | 'api' | 'none';
  items: MediaItem[];
}

export interface DeleteMediaFileTarget {
  name: string;
  localPath?: string;
  driveFileId?: string;
  desktopSrcPath?: string;
  deleteLocal?: boolean;
  deleteDrive?: boolean;
}

export interface DeleteMediaFileItemResult {
  name: string;
  localDeleted: boolean;
  driveDeleted: boolean;
  error?: string;
}

export interface DeleteMediaFilesResult {
  ok: boolean;
  deletedLocalCount: number;
  deletedDriveCount: number;
  failedCount: number;
  results: DeleteMediaFileItemResult[];
  error?: string;
}

export interface DriveStorageQuota {
  limitBytes: number;
  usageBytes: number;
  usageInDriveBytes: number;
  percentUsed: number;
  formattedLimit: string;
  formattedUsage: string;
}

export interface DriveMediaProgress {
  type: 'upload' | 'download';
  current: number;
  total: number;
  percent: number;
  currentFile: string;
  currentGame: string;
  bytesTransferred: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  formattedSpeed?: string;
  formattedTransferred?: string;
  formattedTotal?: string;
}

export interface ActiveMediaSyncStatus {
  isRunning: boolean;
  type?: 'upload' | 'download';
  progress?: DriveMediaProgress | null;
  result?: any;
  error?: string | null;
}

export interface ActiveTrackedGame {
  gameId: number;
  title: string;
  processName?: string | null;
  pid?: number | null;
  sessionStartTime: string;
  isFocused?: boolean;
  /** 'playing' when tracking real playtime; 'lobby' when only companion/lobby client is open. */
  state?: 'playing' | 'lobby';
  /** True for real playtime sessions, false for presence-only lobby clients. */
  trackingPlaytime?: boolean;
}

export interface TrackerStatus {
  isTracking: boolean;
  activeGameTitle: string | null;
  activeProcessName?: string | null;
  sessionStartTime?: string | null;
  activeGames?: ActiveTrackedGame[];
}

export interface SteamCoversResult {
  posterUrl?: string;
  bannerUrl?: string;
  poster?: string;
  banner?: string;
  /** Steam AppID the result was resolved from (undefined when nothing matched). */
  appId?: number;
}

export interface WebImageCandidate {
  url: string;
  width?: number;
  height?: number;
  snippet?: string;
}

export interface GoogleConfig {
  apiKey?: string;
  cseId?: string;
}

export interface IgdbConfig {
  clientId?: string;
  clientSecret?: string;
}

export type ImageStorageProvider = 'cloudflare_r2' | 'google_drive' | 'google_photos';

export interface CustomS3Config {
  enabled: boolean;
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  publicUrlBase?: string;
  hasSecretKey?: boolean;
}

export interface HighlightPromptPayload {
  gameId: number;
  gameTitle: string;
  steamId?: number;
  durationMinutes: number;
  imagePaths: string[];
}

export interface AppSettings {
  screenshotEnabled: boolean;
  screenshotHotkey: string;
  screenshotHotkeyVk: number;
  screenshotsDir: string;
  mediaBaseDir: string;
  vaultRoot: string;
  autoDetectGames: boolean;
  pollIntervalSeconds: number;
  amdWatcherEnabled: boolean;
  autoEnrichCovers: boolean;
  /** Closing the window hides to tray instead of quitting — playtime tracking keeps running. */
  closeToTray: boolean;
  /** Automatically install downloaded updates and restart hidden in tray when idle and not gaming (default ON). */
  autoUpdateInBackground: boolean;
  /** Launch GameVault itself at Windows startup (starts hidden in tray). */
  appStartupEnabled: boolean;
  /** One-time setup wizard (choose media/screenshots/vault drives) has been completed. */
  setupCompleted: boolean;
  /** Capture local PresentMon metrics for tracked game sessions. */
  fpsAutoCaptureEnabled: boolean;
  /** Publish measured FPS and hardware/game settings to the community. */
  fpsAutoShareEnabled: boolean;
  /** Independent background watchdog counts playtime even while GameVault is closed. */
  playtimeWatchEnabled: boolean;
  /** HDD Mode: buffer screenshots on fast drive before syncing to avoid spinning up HDD during gameplay. If disabled (SSD mode), saves directly to game media folder. */
  hddMode: boolean;
  communityNotifyEnabled: boolean;
  communityNotifyIntervalMinutes: number;
  /** Share currently played game to Community "Đang chơi" in real time (default ON). */
  shareNowPlayingEnabled: boolean;
  /** Auto-capture periodic in-game highlights and prompt to share after closing a game. */
  highlightCaptureEnabled: boolean;
  /** Automatically backup configured/detected save folders when a play session ends. */
  autoBackupSaves?: boolean;
  /** Automatically sync save backups, F6 screenshots and media to Google Drive (default OFF). */
  autoDriveSyncEnabled?: boolean;
  googleApiKey: string;
  googleCseId: string;
  /** Image Storage Provider: 'cloudflare_r2' (default) or 'google_photos' */
  imageStorageProvider?: ImageStorageProvider;
  /** Custom Cloudflare R2 / S3 config if user configures their own credentials */
  customS3Config?: CustomS3Config;
  /** Optional Google Photos album ID */
  googlePhotosAlbumId?: string;
  /** Live FPS & hardware overlay configuration */
  overlayConfig?: OverlayConfig;
  /** 24/7 PC electricity & hardware power configuration */
  powerConfig?: PowerConfig;
}

export type AppSettingsPatch = Partial<Omit<AppSettings, 'powerConfig'>> & {
  powerConfig?: Partial<Omit<PowerConfig, 'pricing'>> & {
    pricing?: Partial<PowerConfig['pricing']>;
  };
};

export interface GoogleDriveDesktopStatus {
  installed: boolean;
  running: boolean;
  mountedDrive: string | null;
  myDrivePath: string | null;
  suggestedMediaDir: string | null;
  isCurrentlyUsed: boolean;
}

export interface PlaytimeWatchStatus {
  installed: boolean;
  isRunning: boolean;
  scriptPath: string;
  logPath: string;
  logExists: boolean;
  lastLogActivity: string | null;
}

export type CatalogSearchSource = 'steam' | 'igdb';

export interface WishlistSearchResult {
  appId: number;
  name: string;
  /** 16:9 header capsule preview from the Steam CDN (or IGDB artwork/cover proxy). */
  headerUrl: string;
  source?: CatalogSearchSource;
  resultKey?: string;
  igdbId?: number;
  releaseYear?: number | null;
  platformLabel?: string | null;
  posterUrl?: string | null;
  bannerUrl?: string | null;
}

export interface AddWishlistPayload {
  title: string;
  steamId?: number;
  source?: CatalogSearchSource;
  posterUrl?: string | null;
  bannerUrl?: string | null;
  /** 'backlog' (mặc định) = Chờ chơi (Wishlist); 'completed' = Đã phá đảo (đã chơi ở máy khác, không có giờ chơi tại đây). */
  status?: 'backlog' | 'completed';
  /** Điểm cá nhân 1-10 (không bắt buộc — null = chưa chấm). */
  user_rating?: number | null;
  /** Review cá nhân (không bắt buộc). */
  notes?: string | null;
}

export interface GameFilter {
  status?: string; // 'all' or specific GameStatus
  search?: string;
  sort?: 'playtime_desc' | 'playtime_asc' | 'rating_desc' | 'title_asc' | 'recent_played' | 'created_desc' | string;
}

export interface BrowseGameExeResult {
  exePath: string;
  exeName: string;
  detectedTitle: string;
  detectedSteamId: number | null;
}

export interface AdminCoverItem {
  game_key: string;
  title: string;
  steam_id?: number | null;
  cover_url?: string | null;
  banner_url?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AdminCoversResponse {
  covers: AdminCoverItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminUpdateCoverPayload {
  title?: string;
  steamId?: number | null;
  coverUrl?: string | null;
  bannerUrl?: string | null;
  sourcePosterUrl?: string | null;
  sourceBannerUrl?: string | null;
}

export const ADMIN_EMAILS = ['son62320@gmail.com', 'dlhoangsonw@gmail.com'];

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return ADMIN_EMAILS.includes(email.toLowerCase().trim());
}

export interface PendingCommunityNotifyContext {
  id?: string;
  kind: 'game_invite' | 'stream_request';
  gameKey: string | null;
  gameTitle: string | null;
  actorNickname?: string | null;
  createdAt?: string | null;
}

export interface CommunityLiveNotifyEvent {
  kind?: string;
  gameKey?: string;
  gameTitle?: string;
}

export interface Poe2PatchProgress {
  stage: 'downloading' | 'verifying' | 'patching';
  loaded: number;
  total: number;
  percent: number;
}

export interface Poe2PatchVersion {
  build?: string;
  original?: string;
  id: string;
  patched: string;
  patchedSize: number;
  bundle: string;
  delta: string;
  deltaSize: number;
  payloadSize: number;
  endpoint?: string;
}

export interface Poe2PatchManifest {
  versions: Poe2PatchVersion[];
  latest: Poe2PatchVersion;
  knownPatched: string[];
  knownBundles: string[];
}

export type Poe2PatchState = 'clean' | 'current' | 'outdated';

export interface ElectronAPI {
  consumeShopInvite?(): Promise<string | null>;
  onShopInviteReady?(listener: () => void): () => void;
  shopPlayPending?: () => Promise<boolean>;
  shopResolveVideo?: (videoPath: string) => Promise<string | null>;
  communityRequest?<T>(path: string, method?: string, body?: unknown): Promise<T>;
  communityUploadImage?(bytes: ArrayBuffer, mime: string): Promise<{ key: string }>;
  getCommunityBaseUrl?(): Promise<string>;
  notifyChat?(uid: string, peer: string, name: string): Promise<void>;
  setActiveChatPeer?(uid: string, peer: string | null): Promise<void>;
  consumePendingChatOpen?(uid: string): Promise<string | null>;
  onChatOpen?(callback: (uid: string, peer: string) => void): () => void;
  getPerformancePreview?(gameId: number): Promise<import('./community.ts').PerformancePreview>;
  saveGameGraphics?(gameId: number, graphics: Partial<import('./community.ts').GraphicsContext>): Promise<import('./community.ts').GraphicsContext>;
  getFrameLimit?(gameId: number): Promise<FrameLimitStatus>;
  setFrameLimit?(gameId: number, request: FrameLimitRequest): Promise<FrameLimitResult>;
  prepareMeasuredReport?(gameId: number, sessionId: number): Promise<import('./community.ts').PerformanceReport>;
  syncGamePerformance?(gameId: number): Promise<{ synced: number; skipped?: boolean }>;
  syncAllPerformance?(): Promise<{ synced: number }>;
  discoverGameConfigs?(gameId: number, forceRefresh?: boolean): Promise<import('./community.ts').ConfigCandidate[]>;
  chooseGameConfig?(gameId: number): Promise<import('./community.ts').ConfigCandidate[]>;
  openConfigFolder?(folderHint: string, gameId?: number): Promise<{ opened: boolean; resolvedPath: string }>;
  importSharedConfig?(folderHint: string, fileName: string, content: string, gameId?: number): Promise<{ importedPath: string; backupPath?: string }>;
  exportGameSettings?(gameId: number, selectedPaths: string[]): Promise<{ files: number; destination: string } | null>;
  // Database Operations
  getGames(filter?: GameFilter): Promise<Game[]>;
  getGameById(id: number): Promise<Game | null>;
  createGame(game: Partial<Game>): Promise<Game>;
  updateGame(id: number, data: Partial<Game>): Promise<Game>;
  deleteGame(id: number): Promise<boolean>;
  getSessions(gameId?: number): Promise<Session[]>;
  
  // Screenshot Sync
  syncScreenshots(options?: ScreenshotSyncOptions): Promise<ScreenshotSyncSummary>;
  
  // Media & Explorer
  openMediaFolder(gameTitle: string): Promise<boolean>;
  getMediaFolderPath?(gameTitle: string): Promise<{ fullPath: string; folderName: string }>;
  getGameMedia(gameTitle: string): Promise<MediaItem[]>;
  
  // Covers
  searchSteamCovers(
    gameTitle: string,
    steamId?: number,
    hints?: { source?: CatalogSearchSource; posterUrl?: string | null; bannerUrl?: string | null }
  ): Promise<SteamCoversResult>;
  uploadCustomCover(gameId: number, type: 'poster' | 'banner'): Promise<string | null>;
  setCoverFromScreenshot?(gameId: number, type: 'poster' | 'banner', screenshotPath: string): Promise<string>;
  enrichCovers?(failedUrls?: string[]): Promise<number>;
  recoverCover?(id: number, failedUrl: string | null): Promise<void>;
  searchWebImages?(gameTitle: string, kind: 'poster' | 'banner'): Promise<WebImageCandidate[]>;
  getGoogleConfig?(): Promise<GoogleConfig>;
  setGoogleConfig?(apiKey: string, cseId: string): Promise<GoogleConfig>;
  getIgdbConfig?(): Promise<IgdbConfig>;
  setIgdbConfig?(clientId: string, clientSecret: string): Promise<IgdbConfig>;

  // Wishlist & external catalog ('Chờ chơi' / 'Đã phá đảo' — search Steam, add with cover/banner only)
  searchWishlistGames?(query: string): Promise<WishlistSearchResult[]>;
  searchNonSteamGames?(query: string, excludeTitles?: string[]): Promise<WishlistSearchResult[]>;
  addWishlistGame?(payload: AddWishlistPayload): Promise<Game>;
  browseGameExe?(): Promise<BrowseGameExeResult | null>;
  
  // Playtime Tracker
  getTrackerStatus(): Promise<TrackerStatus>;
  updatePlaytimeManual(gameId: number, totalMinutes: number): Promise<boolean>;
  scanRunningGames?(): Promise<Game | null>;

  // Hardware Info & FPS Monitor (PresentMon)
  getHardwareInfo?(force?: boolean): Promise<HardwareInfo>;
  getFpsStatus?(): Promise<FpsStatus>;
  setupFpsElevation?(): Promise<{ ok: boolean; taskCreated: boolean; error?: string }>;
  /** Tải PresentMon chính thức (dành cho máy NVIDIA / máy không có bản AMD bundle). */
  downloadPresentMon?(force?: boolean): Promise<string | null>;
  getFpsLeaderboard?(): Promise<FpsLeaderboardEntry[]>;

  // Diagnostic Logs
  sendDiagnosticLog?(note?: string): Promise<{ ok: boolean; id?: number; error?: string }>;
  openLogFolder?(): Promise<string>;

  // F6 Hotkey & Real-time Auto-Sync
  getF6Status?(): Promise<any>;
  syncF6Now?(): Promise<any>;
  testCaptureScreenshot?(): Promise<{ dataUrl: string; hotkey: string; targetDir: string }>;

  // Settings & System Controls
  getSettings?(): Promise<AppSettings>;
  saveSettings?(settings: AppSettingsPatch): Promise<AppSettings>;
  testStorageConnection?(settings?: Partial<AppSettings>): Promise<{ ok: boolean; error?: string }>;
  poe2Patch(
    action: 'restore' | 'recheck' | 'detect' | 'inspect' | 'install' | 'remove' | 'upgrade',
    dir: string,
  ): Promise<
    | null
    | { error: string; dir?: string; diagnostic?: string; canRestore?: boolean }
    | { dir: string; installed: boolean; outdated?: boolean; versionId?: string; payloadSize?: number }
  >;
  onPoe2PatchProgress?(cb: (progress: Poe2PatchProgress) => void): () => void;
  onPoe2PatchUpdated?(cb: (payload: { dir: string }) => void): () => void;
  getAccountBanStatus?(): Promise<AccountBanStatus>;
  submitUnbanAppeal?(message: string): Promise<{ ok: boolean; status?: AccountBanStatus; error?: string }>;
  onAccountBanStatusChanged?(cb: (status: AccountBanStatus) => void): () => void;
  browseFolder?(defaultPath?: string): Promise<string | null>;
  toggleAppStartup?(enable: boolean): Promise<boolean>;
  getPlaytimeWatchStatus?(): Promise<PlaytimeWatchStatus>;
  togglePlaytimeWatch?(enable: boolean): Promise<boolean>;

  // Save Vault (backup / restore save game)
  getSavesList(gameId: number): Promise<SavesListResult>;
  detectSaveLocations(gameId: number): Promise<SaveLocationCandidate[]>;
  inspectSaveProgress?(gameId: number): Promise<SaveProgressInspection>;
  searchSaveLocationsWeb?(gameId: number, forceRefresh?: boolean): Promise<WebSearchSummary>;
  addSavePath(gameId: number, sourcePath: string, label?: string): Promise<SavePathConfig>;
  removeSavePath(pathId: number): Promise<boolean>;
  toggleSavePath(pathId: number, enabled: boolean): Promise<SavePathConfig>;
  browseSaveFolder(): Promise<string | null>;
  backupSavesNow(gameId: number, note?: string): Promise<SaveBackupResult>;
  restoreSaveBackup(backupId: number): Promise<SaveRestoreResult>;
  deleteSaveBackup(backupId: number): Promise<boolean>;
  openSaveBackupFolder(backupId: number): Promise<boolean>;
  getVaultInfo(): Promise<VaultInfo>;
  setVaultRoot(rootPath: string): Promise<VaultInfo>;
  uploadBackupToDrive?(backupId: number): Promise<{ drivePath: string; filesUploaded: number; bytesUploaded: number }>;
  syncUnsyncedSaveBackupsToDrive?(): Promise<{ backupsUploaded: number; filesUploaded: number; bytesUploaded: number; errors: string[] }>;
  listDriveGameBackups?(gameTitle: string): Promise<DriveGameBackup[]>;
  downloadCloudBackup?(gameId: number, drivePath: string): Promise<SaveBackup>;
  switchToMySave?(gameId: number, options?: { targetBackupId?: number }): Promise<SaveProfileSwapResult>;
  revertToHostSave?(gameId: number): Promise<SaveProfileSwapResult>;
  applySaveBackup?(gameId: number, backupId: number, asProfile?: ActiveSaveProfile): Promise<SaveProfileSwapResult>;
  updateSaveBackupMetadata?(backupId: number, patch: { note?: string | null; trigger?: SaveBackupTrigger }): Promise<SaveBackup>;
  getSaveProfileInfo?(gameId: number): Promise<SaveProfileInfo>;
  setSaveProfileInfo?(gameId: number, patch: Partial<SaveProfileInfo>): Promise<SaveProfileInfo>;
  isGameRunning?(gameId: number): Promise<boolean>;
  uploadMediaToDrive?(options?: { gameTitle?: string; localMediaBaseDir?: string; forceApi?: boolean }): Promise<DriveMediaSyncResult>;
  downloadMediaFromDrive?(options?: { gameTitle?: string; gameTitles?: string[]; localMediaBaseDir?: string }): Promise<DriveMediaRestoreResult>;
  getDriveMediaStats?(): Promise<DriveMediaStats>;
  listDriveMediaGames?(): Promise<DriveMediaGameEntry[]>;
  cancelDriveMediaSync?(): Promise<boolean>;
  getDriveGameMedia?(gameTitle: string): Promise<DriveGameMediaPreviewResult>;
  downloadSingleDriveFile?(payload: {
    fileId?: string;
    desktopSrcPath?: string;
    gameFolderName: string;
    fileName: string;
  }): Promise<{ ok: boolean; localPath?: string; error?: string }>;
  deleteMediaFiles?(payload: { items: DeleteMediaFileTarget[] }): Promise<DeleteMediaFilesResult>;
  openDriveDesktopFolder?(gameTitle: string): Promise<boolean>;
  getDriveStorageQuota?(): Promise<DriveStorageQuota>;
  getActiveMediaSyncStatus?(): Promise<ActiveMediaSyncStatus>;

  // Cloud auth (Google login)
  getAuthStatus(): Promise<AuthStatus>;
  login(): Promise<UserProfile>;
  logout(): Promise<void>;

  // Community (cloud leaderboard / reviews / picks)
  getLeaderboard?(options?: { sortByGuMatch?: boolean }): Promise<LeaderboardEntry[]>;
  getGameReviews?(gameKey: string): Promise<CloudReview[]>;
  submitReview?(gameId: number, payload: { score: number; review: string; dropped: boolean; dropReason?: string; fps?: number }): Promise<CloudReview>;
  deleteMyReview?(gameId: number): Promise<boolean>;
  getMyHardwareProfile?(): Promise<HardwareProfile | null>;
  setMyHardwareProfile?(profile: HardwareProfile): Promise<HardwareProfile>;
  syncMyHardwareProfile?(force?: boolean): Promise<HardwareProfile | null>;
  getCurrentPick?(): Promise<CommunityPick | null>;
  votePick?(gameId: number): Promise<CommunityPick>;
  unvotePick?(): Promise<CommunityPick>;
  syncLibrary?(options?: LibrarySyncOptions): Promise<LibrarySyncResult>;
  syncReviews?(): Promise<ReviewSyncResult>;
  getCloudLibrary?(): Promise<LibrarySyncResponse>;

  // Google Drive for Desktop (Virtual Disk G:)
  detectGoogleDriveDesktop?(): Promise<GoogleDriveDesktopStatus>;
  applyGoogleDriveDesktop?(customPath?: string): Promise<{ ok: boolean; settings: AppSettings; error?: string }>;
  openExternalUrl?(url: string): Promise<boolean>;

  // Admin Covers Management
  adminGetCovers?(params?: { query?: string; limit?: number; offset?: number }): Promise<AdminCoversResponse>;
  adminUpdateCover?(gameKey: string, payload: AdminUpdateCoverPayload): Promise<{ success: boolean; gameKey: string; cover?: AdminCoverItem }>;
  adminDeleteCover?(gameKey: string): Promise<{ success: boolean; gameKey: string }>;
  adminUploadCover?(gameKey: string, type: 'poster' | 'banner', filePath?: string, meta?: { title?: string; steamId?: number }): Promise<string | null>;
  openAdminWebPortal?(): Promise<boolean>;

  // Real-time Event Subscriptions
  onGameAdded?(callback: (game: Game) => void): () => void;
  onGameUpdated?(callback: (game: Game) => void): () => void;
  onSaveAutoBackedUp?(callback: (info: { gameId: number; backupId: number; slotTime: string; totalFiles: number }) => void): () => void;
  onScreenshotSynced?(callback: (info: { gameTitle: string; file: string; targetPath: string }) => void): () => void;
  onDriveMediaProgress?(callback: (progress: DriveMediaProgress) => void): () => void;
  onTrackerStatusChanged?: (callback: (status: TrackerStatus) => void) => () => void;
  onCommunityNotifyOpen?(callback: () => void): () => void;
  consumeCommunityNotifyOpen?: () => Promise<boolean>;
  consumeCommunityNotifyContext?: () => Promise<PendingCommunityNotifyContext | null>;
  onAdminNotice?(callback: (notice: import('./admin-notice.ts').AdminNotice | null) => void): () => void;
  onCommunityLiveNotify?(callback: (event: CommunityLiveNotifyEvent) => void): () => void;
  onHighlightPrompt?(callback: (payload: HighlightPromptPayload) => void): () => void;
  consumeHighlightPrompt?(): Promise<HighlightPromptPayload | null>;
  readHighlightImages?(imagePaths: string[]): Promise<Array<{ name: string; mimeType: string; dataBase64: string }>>;
  pickPostImages?(gameTitle?: string, maxCount?: number): Promise<Array<{ name: string; mimeType: string; dataBase64: string }>>;

  // In-app Auto Updater
  getUpdateStatus?(): Promise<AppUpdateStatus>;
  checkForUpdates?(): Promise<AppUpdateStatus>;
  installUpdate?(): Promise<boolean>;
  onUpdateStatus?(callback: (status: AppUpdateStatus) => void): () => void;
  getPostUpdateInfo?(): Promise<PostUpdateInfo>;
  acknowledgePostUpdate?(version: string): Promise<boolean>;
  fetchRemoteReleases?(): Promise<RemoteReleaseNote[]>;

  // Bug Reports & Diagnostic Logs
  submitBugReport?(payload: CreateBugReportPayload): Promise<CreateBugReportResult>;
  getBugReports?(scope?: 'mine' | 'all'): Promise<{ ok: boolean; bugs: BugReportItem[]; error?: string }>;
  sendDiagnosticLog?(note?: string): Promise<{ ok: boolean; id?: number; error?: string }>;
  openLogFolder?(): Promise<string>;
  scanLocalGames?(): Promise<LocalGameScanSummary>;
  previewLocalGames?(): Promise<LocalGameScanPreview>;
  importScannedGames?(payload: {
    selected: ScannedGameCandidate[];
    dismissed?: ScannedGameCandidate[];
    scannedSources?: LocalGameScanSource[];
    detectedCount?: number;
    allowPreviouslyDeleted?: boolean;
  }): Promise<LocalGameScanSummary>;
  scanAndBackupAllSaves?(): Promise<{
    scannedGames: number;
    backedUpGames: number;
    alreadyUpToDate: number;
    noPathsFound: number;
    skippedOnlineOrBacklog: number;
    backedUpTitles: string[];
    errors: string[];
    driveUploaded: number;
  }>;

  // Live Power, Overlay & Electricity Statistics
  getLivePowerSnapshot?: () => Promise<LivePowerSnapshot>;
  getPowerStats?: (options?: { days?: number; months?: number }) => Promise<PowerStatsDashboardData>;
  getPowerHardwareInventory?: () => Promise<PowerHardwareInventory>;
  getMonitors?: (forceRefresh?: boolean) => Promise<MonitorProfile[]>;
  setMonitorManualWatts?: (monitorKey: string, watts: number | null) => Promise<MonitorProfile[]>;
  getPricingConfig?: () => Promise<ElectricityPricingConfig>;
  refreshServerPricing?: () => Promise<ElectricityPricingConfig>;
  getOverlayConfig?: () => Promise<OverlayConfig>;
  saveOverlayConfig?: (patch: Partial<OverlayConfig>) => Promise<OverlayConfig>;
  toggleOverlay?: () => Promise<boolean>;
  getOverlayBootstrap?: () => Promise<{ config: OverlayConfig; snapshot: LivePowerSnapshot }>;
  resizeOverlay?: (width: number, height: number) => Promise<void>;
  onPowerSnapshot?: (callback: (snapshot: LivePowerSnapshot) => void) => () => void;
  onOverlayConfigChanged?: (callback: (config: OverlayConfig) => void) => () => void;
}

export interface AppUpdateStatus {
  state: 'idle' | 'dev' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  currentVersion: string;
  latestVersion?: string;
  percent?: number;
  message?: string;
  releaseNotes?: string;
}

export interface PostUpdateInfo {
  justUpdated: boolean;
  previousVersion: string | null;
  currentVersion: string;
}

export interface RemoteReleaseNote {
  version: string;
  name: string;
  body: string;
  publishedAt: string;
  url: string;
}

export type BugCategory = 'ui' | 'tracker' | 'sync' | 'updater' | 'other';
export type BugSeverity = 'low' | 'medium' | 'high';
export type BugStatus = 'open' | 'in_progress' | 'fixed' | 'wontfix';

export interface BugReportItem {
  id: number;
  title: string;
  category: BugCategory;
  severity: BugSeverity;
  description: string;
  app_version: string;
  status: BugStatus;
  fixed_in_version: string;
  admin_note: string;
  created_at: string;
  updated_at: string;
  is_mine?: boolean;
}

export interface CreateBugReportPayload {
  title: string;
  category: BugCategory;
  severity: BugSeverity;
  description: string;
  screenshots?: string[];
  includeLogs?: boolean;
}

export interface CreateBugReportResult {
  ok: boolean;
  bug?: BugReportItem;
  error?: string;
}

export interface AccountUnbanAppealInfo {
  id: number;
  status: 'pending' | 'approved' | 'rejected';
  message: string;
  adminNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface AccountBanStatus {
  banned: boolean;
  reason: string | null;
  detectedExe: string | null;
  bannedAt: string | null;
  offenseCount?: number;
  permanent?: boolean;
  message?: string;
  poe2Revoked?: boolean;
  appeal: AccountUnbanAppealInfo | null;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
