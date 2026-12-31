import type { NoticeResponse } from '../../src/shared/admin-notice.ts';
import type { CommentStickerPack } from '../../src/shared/comment-stickers.ts';
import type { AdminReleaseCalendarResponse, ReleaseCalendarPeriod, ReleaseVisibility } from '../../src/shared/release-calendar.ts';
import {
  COMMUNITY_LIVE_PATH,
  COMMUNITY_NOW_PLAYING_PATH,
  type CommunityNowPlayingSnapshot,
  type NowPlayingPlayer,
} from '../../src/shared/community-live.ts';

export type { CommunityNowPlayingSnapshot, NowPlayingPlayer };

export interface AdminUserInfo {
  uid: string;
  email: string;
  displayName?: string;
}

export interface AdminStats {
  totalCovers: number;
  missingCovers: number;
  externalCovers: number;
  cloudCovers: number;
  libraryGamesCount: number;
  reviewsCount: number;
  storedImagesCount: number;
  usersCount: number;
  onlineUsersCount?: number;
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

export interface PropagationStats {
  userLibraryUpdated: number;
  ratingsUpdated: number;
  picksUpdated: number;
  votesUpdated: number;
}

export interface HealthCheckImageStatus {
  status: 'ok' | 'broken' | 'missing' | 'external_ok';
  httpStatus?: number;
  reason?: string;
}

export interface HealthCheckItem {
  gameKey: string;
  title: string;
  overall: 'healthy' | 'broken' | 'missing' | 'external';
  poster: HealthCheckImageStatus;
  banner: HealthCheckImageStatus;
}

export type CoverFilter = 'all' | 'missing' | 'external' | 'cloud' | 'broken';

const API_BASE_STORAGE_KEY = 'gv_admin_api_base';

const LEGACY_WEB_STORAGE_KEYS = [
  'gv_admin_session_token',
  'gv_dash_session_token',
  'gv_web_user_cache',
  'gv_admin_cf_token',
  'gv_dash_cf_token',
] as const;

/**
 * Removes legacy localStorage values that used to hold bearer tokens, cached user info
 * or Cloudflare API tokens. Sessions are now cookie-based (HttpOnly) only.
 */
export function cleanupLegacyWebStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    for (const key of LEGACY_WEB_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

cleanupLegacyWebStorage();

/**
 * @deprecated Sessions are cookie-based now. Kept as a no-op (plus legacy cleanup)
 * only so the existing LoginView bundle keeps building; nothing is persisted.
 */
export function setStoredToken(_token: string | null): void {
  cleanupLegacyWebStorage();
}

/**
 * @deprecated The web session user is no longer cached in localStorage.
 */
export function saveWebUserCache(_user: AdminUserInfo, _isAdmin: boolean): void {
  cleanupLegacyWebStorage();
}

export function getApiBase(): string {
  const saved = localStorage.getItem(API_BASE_STORAGE_KEY);
  if (saved && saved.trim()) {
    return saved.trim().replace(/\/+$/, '');
  }
  return '';
}

export function setApiBase(url: string): void {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) {
    localStorage.removeItem(API_BASE_STORAGE_KEY);
  } else {
    localStorage.setItem(API_BASE_STORAGE_KEY, trimmed);
  }
}

export function qualifyImageUrl(url?: string | null): string {
  if (!url) return '';
  if (url.startsWith('/api/images/') || url.startsWith('/community/')) {
    const base = getApiBase();
    return base ? `${base}${url}` : url;
  }
  return url;
}

export interface AdminStickerUpload {
  id: string;
  label: string;
  width: number;
  height: number;
  imageDataUrl: string;
}

export async function getAdminStickerPacks(): Promise<CommentStickerPack[]> {
  const result = await apiRequest<{ packs: CommentStickerPack[] }>(
    '/api/admin/comment-stickers',
    { method: 'GET' },
    true,
  );
  return Array.isArray(result.packs) ? result.packs : [];
}

export async function saveAdminStickerPack(pack: {
  id: string;
  label: string;
  aliases: string[];
  stickers: AdminStickerUpload[];
}): Promise<{ packs: CommentStickerPack[] }> {
  return apiRequest('/api/admin/comment-stickers', {
    method: 'POST',
    body: JSON.stringify({ pack }),
  }, true);
}

export function qualifyAdminStickerUrl(
  packId: string,
  stickerId: string,
  asset?: string | null,
): string {
  const path = asset?.startsWith('/api/community/comment-stickers/')
    ? asset
    : asset?.startsWith('comment-stickers/')
      ? `/community/${asset}`
      : `/api/community/comment-stickers/${encodeURIComponent(packId)}/${encodeURIComponent(stickerId)}`;
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

export type TelegramOptions = { bugs: boolean; images: boolean; api: boolean; daily: boolean; hour: number };
export function fetchNotice() {
  return apiRequest<NoticeResponse>('/api/community/notice');
}
export function publishNotice(draft: {title: string; body: string; days: number}) {
  return apiRequest<NoticeResponse>('/api/community/admin/notice', { method: 'PUT', body: JSON.stringify(draft) });
}
export function withdrawNotice(id: string) {
  return apiRequest('/api/community/admin/notice/' + encodeURIComponent(id), { method: 'DELETE' });
}

export function telegramRequest(body?: TelegramOptions | {test: true}) {
  return apiRequest<{ [K in keyof TelegramOptions]: number } & {
    heartbeat: number; completed: number | null; last_error: string; test: number; result: string;
  }>('/api/admin/telegram', body ? { method: 'POST', body: JSON.stringify(body) } : {});
}

async function apiRequest<T>(path: string, init: RequestInit = {}, _auth = true): Promise<T> {
  const base = getApiBase();
  const headers = new Headers(init.headers || {});
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(`${base}${path}`, { ...init, headers, credentials: 'include' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error || `HTTP ${resp.status}`) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }
  return data as T;
}

export async function getAdminConfig(): Promise<{ webGoogleClientId: string; hasSeparateWebClientId: boolean }> {
  return apiRequest('/api/admin/config', { method: 'GET' }, false);
}

function releaseCalendarQuery(period: ReleaseCalendarPeriod): URLSearchParams {
  return new URLSearchParams('year' in period ? { year: period.year } : { month: period.month });
}

export function fetchReleaseCandidates(period: ReleaseCalendarPeriod, signal?: AbortSignal) {
  return apiRequest<AdminReleaseCalendarResponse>(`/api/admin/release-calendar?${releaseCalendarQuery(period)}`, { signal });
}

export function refreshReleaseCandidates(period: ReleaseCalendarPeriod, options: { ifStale?: boolean; signal?: AbortSignal } = {}) {
  const query = releaseCalendarQuery(period);
  if (options.ifStale) query.set('ifStale', '1');
  return apiRequest<AdminReleaseCalendarResponse>(`/api/admin/release-calendar/refresh?${query}`, { method: 'POST', signal: options.signal });
}

export function updateReleaseVisibility(id: number, visibility: Exclude<ReleaseVisibility, 'pending'>) {
  return apiRequest<{ visibility: ReleaseVisibility }>(`/api/admin/release-calendar/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ visibility }),
  });
}

export async function exchangeGoogleIdToken(idToken: string): Promise<{ token: string; expiresAt: number; user: AdminUserInfo }> {
  return apiRequest('/api/auth/google', {
    method: 'POST',
    body: JSON.stringify({ idToken }),
  }, false);
}

const AUTH_SYNC_CHANNEL = 'gv_auth_sync';

function notifyAuthSync(): void {
  try {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
    channel.postMessage({ type: 'auth-changed' });
    channel.close();
  } catch {
    // ignore broadcast errors
  }
}

export async function logoutAdminSession(): Promise<void> {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' }, false);
  } catch {
    // ignore logout errors so the UI can still reset
  }
  notifyAuthSync();
}

export interface AdminSummary {
  user: AdminUserInfo;
  isAdmin: boolean;
  usersCount?: number;
  growth?: { day: string; added: number; removed: number }[];
  dailyActive?: { day: string; active: number }[];
  today?: string;
}

let pendingRefresh: Promise<void> | undefined;

export async function getAdminMe(authOnly = false): Promise<AdminSummary> {
  const path = authOnly ? '/api/admin/me?summary=auth' : '/api/admin/me?summary=1';
  try {
    return await apiRequest<AdminSummary>(path);
  } catch (error) {
    if (!authOnly || (error as { status?: number })?.status !== 401) throw error;
    // The shorter admin cookie can expire while the web session is still valid.
    pendingRefresh ??= apiRequest<void>('/api/auth/refresh', { method: 'POST' }, false)
      .finally(() => { pendingRefresh = undefined; });
    await pendingRefresh;
    return apiRequest<AdminSummary>(path);
  }
}

export async function fetchAdminCovers(params: {
  query?: string;
  filter?: Exclude<CoverFilter, 'broken'>;
  stats?: boolean;
  limit?: number;
  offset?: number;
} = {}): Promise<{
  covers: AdminCoverItem[];
  total: number;
  limit: number;
  offset: number;
  stats?: AdminStats;
}> {
  const q = new URLSearchParams();
  if (params.stats === false) q.set('stats', '0');
  if (params.query) q.set('query', params.query);
  if (params.filter && params.filter !== 'all') q.set('filter', params.filter);
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  return apiRequest(`/api/admin/covers?${q.toString()}`, { method: 'GET' }, true);
}

export async function updateAdminCover(
  gameKey: string,
  payload: {
    title?: string;
    steamId?: number | null;
    coverUrl?: string | null;
    bannerUrl?: string | null;
    sourcePosterUrl?: string | null;
    sourceBannerUrl?: string | null;
  }
): Promise<{
  success: boolean;
  gameKey: string;
  cover: AdminCoverItem;
  syncStats?: PropagationStats;
}> {
  return apiRequest(`/api/admin/covers/${encodeURIComponent(gameKey)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  }, true);
}

export async function uploadAdminCoverFile(
  gameKey: string,
  type: 'poster' | 'banner',
  file: File,
  meta?: { title?: string; steamId?: number | null }
): Promise<{
  success: boolean;
  gameKey: string;
  type: string;
  url: string;
  cover: AdminCoverItem;
  syncStats?: PropagationStats;
}> {
  const q = new URLSearchParams({ type });
  if (meta?.title) q.set('title', meta.title);
  if (meta?.steamId) q.set('steamId', String(meta.steamId));

  const buf = await file.arrayBuffer();
  return apiRequest(
    `/api/admin/covers/${encodeURIComponent(gameKey)}/upload?${q.toString()}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'image/jpeg',
        'X-Cover-Type': type,
      },
      body: buf,
    },
    true
  );
}

export async function deleteAdminCover(gameKey: string): Promise<{ success: boolean; gameKey: string }> {
  return apiRequest(`/api/admin/covers/${encodeURIComponent(gameKey)}`, { method: 'DELETE' }, true);
}

export interface ServerDedupeStats {
  coversMerged: number;
  libraryMerged: number;
  sessionsMerged: number;
  otherTablesUpdated: number;
}

export async function discoverGamesFromDb(): Promise<{
  success: boolean;
  discovered: number;
  totalCovers: number;
  merged?: ServerDedupeStats;
}> {
  return apiRequest('/api/admin/covers/discover', { method: 'POST', body: '{}' }, true);
}

export async function healthCheckCovers(params: {
  gameKeys?: string[];
  limit?: number;
  offset?: number;
} = {}): Promise<{ checked: number; results: HealthCheckItem[] }> {
  return apiRequest('/api/admin/covers/health-check', {
    method: 'POST',
    body: JSON.stringify(params),
  }, true);
}

export async function batchIngestCovers(params: {
  gameKeys?: string[];
  limit?: number;
  afterKey?: string;
  forceRefresh?: boolean;
} = {}): Promise<{
  success: boolean;
  processed: number;
  fixed: number;
  failed: number;
  nextAfterKey?: string | null;
  hasMore?: boolean;
  details?: Array<{
    gameKey: string;
    fixed: boolean;
    coverUrl: string | null;
    bannerUrl: string | null;
  }>;
}> {
  return apiRequest('/api/admin/covers/batch-ingest', {
    method: 'POST',
    body: JSON.stringify(params),
  }, true);
}

export async function syncAllCovers(gameKey?: string): Promise<{
  success: boolean;
  gamesSynced: number;
  syncStats: PropagationStats;
  merged?: ServerDedupeStats;
}> {
  return apiRequest('/api/admin/covers/sync-all', {
    method: 'POST',
    body: JSON.stringify(gameKey ? { gameKey } : {}),
  }, true);
}

export interface IgdbCandidate {
  id: number;
  name: string;
  posterUrl: string | null;
  bannerUrl: string | null;
}

export async function searchIgdbCovers(query: string, steamId?: number | null): Promise<{
  configured: boolean;
  results: IgdbCandidate[];
  message?: string;
}> {
  return apiRequest('/api/admin/covers/igdb-search', {
    method: 'POST',
    body: JSON.stringify({ query, steamId }),
  }, true);
}

export interface AdminBugReportItem {
  id: number;
  uid: string;
  email: string;
  display_name: string;
  title: string;
  category: string;
  severity: string;
  description: string;
  app_version: string;
  platform: string;
  gpu_summary: string;
  log_length?: number;
  log_text?: string;
  screenshots_json?: string;
  status: 'open' | 'in_progress' | 'fixed' | 'wontfix';
  fixed_in_version: string;
  admin_note: string;
  created_at: string;
  updated_at: string;
}

export async function fetchAdminBugs(status: string = ''): Promise<{ bugs: AdminBugReportItem[] }> {
  const q = status ? `?status=${encodeURIComponent(status)}&limit=60` : '?limit=60';
  return apiRequest(`/api/admin/bugs${q}`, { method: 'GET' }, true);
}

export async function fetchAdminBugDetail(id: number): Promise<{ bug: AdminBugReportItem }> {
  return apiRequest(`/api/admin/bugs/${id}`, { method: 'GET' }, true);
}

export async function updateAdminBug(
  id: number,
  payload: { status: AdminBugReportItem['status']; fixed_in_version: string; admin_note: string }
): Promise<{ ok: boolean; bug: AdminBugReportItem }> {
  return apiRequest(`/api/admin/bugs/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  }, true);
}

export interface AdminCommunityReport {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  status: string;
  createdAt: string;
  targetBody?: string;
  targetUid?: string;
  targetAuthor?: string;
  targetCreatedAt?: string | null;
  targetHidden?: boolean;
  reporterUid?: string;
  reporter?: string;
  openReports?: number;
  reportCount?: number;
}

export interface AdminCommunityPost {
  id: string;
  uid: string;
  nickname: string;
  avatarUrl?: string | null;
  gameKey: string;
  title: string;
  kind: string;
  body: string;
  hidden: boolean;
  createdAt: string;
  updatedAt?: string;
  likes: number;
  comments: number;
  openReports: number;
  images: string[];
}

export interface AdminCommunityComment {
  id: string;
  uid: string;
  nickname: string;
  parentId?: string | null;
  body: string;
  hidden: boolean;
  createdAt: string;
}

export interface AdminCommunityPostDetail {
  post: AdminCommunityPost;
  reports: AdminCommunityReport[];
  comments: AdminCommunityComment[];
}

export type ModerationReportAction =
  | 'dismiss'
  | 'hide'
  | 'suspend'
  | 'delete';

interface AdminPaged<T> {
  items: T[];
  hasMore: boolean;
  nextOffset: number;
}

export async function fetchAdminCommunityReports(
  params: { status?: string; limit?: number; offset?: number } = {}
): Promise<AdminPaged<AdminCommunityReport>> {
  const q = new URLSearchParams();
  if (params.status) q.set('status', params.status);
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  return apiRequest(
    `/api/community/admin/reports?${q.toString()}`,
    { method: 'GET' },
    true
  );
}

export async function moderateAdminCommunityReport(
  id: string,
  action: ModerationReportAction
): Promise<{ success: boolean }> {
  return apiRequest(
    `/api/community/admin/reports/${encodeURIComponent(id)}`,
    { method: 'PUT', body: JSON.stringify({ action }) },
    true
  );
}

export async function fetchAdminCommunityPostDetail(
  id: string
): Promise<AdminCommunityPostDetail> {
  return apiRequest(
    `/api/community/admin/posts/${encodeURIComponent(id)}`,
    { method: 'GET' },
    true
  );
}

export function qualifyCommunityImage(path?: string | null): string {
  if (!path || !path.startsWith('/api/')) return path || '';
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

export interface AdminUserHardwareProfile {
  machineKey: string;
  machineName: string;
  gpu: string;
  cpu: string;
  ramGb: number;
  firstSeenAt?: string;
  lastSeenAt?: string;
}

export interface AdminUserListItem {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
  gpu: string;
  cpu: string;
  ramGb: number;
  isOnline?: boolean;
  lastActiveAt?: string;
  activeGame?: string;
  activeMachine?: string;
  hardwareProfiles?: AdminUserHardwareProfile[];
  libraryCount: number;
  reviewsCount: number;
  totalPlaytimeMinutes: number;
  createdAt: string;
  updatedAt: string;
}

export type AdminUserSummary = Omit<AdminUserListItem,
  'gpu' | 'cpu' | 'ramGb' | 'hardwareProfiles' | 'libraryCount' | 'reviewsCount' | 'totalPlaytimeMinutes'>;

export function fetchAdminUserDetail(uid: string): Promise<AdminUserListItem> {
  return apiRequest(`/api/admin/users?detail=${encodeURIComponent(uid)}`, { method: 'GET' }, true);
}

export async function fetchAdminUsers(params: {
  playingUids?: string[];
  query?: string;
  onlineOnly?: boolean;
  sort?: 'recent' | 'inactive';
  inactiveDays?: number;
  limit?: number;
  offset?: number;
} = {}): Promise<{
  users: AdminUserSummary[];
  total: number;
  onlineCount?: number;
  limit: number;
  offset: number;
}> {
  const q = new URLSearchParams();
  if (params.query) q.set('query', params.query);
  q.set('summary', '1');
  if (params.playingUids) {
    q.set('playing', '1');
    for (const uid of params.playingUids) q.append('live', uid);
  }
  if (params.onlineOnly) q.set('onlineOnly', '1');
  if (params.sort === 'inactive') q.set('sort', 'inactive');
  if (params.inactiveDays && params.inactiveDays > 0) q.set('inactiveDays', String(params.inactiveDays));
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  return apiRequest(`/api/admin/users?${q.toString()}`, { method: 'GET' }, true);
}

export interface ServerStatusDailyPoint {
  date: string;
  rowsRead: number;
  rowsWritten: number;
  readQueries: number;
  writeQueries: number;
  requests: number;
  errors: number;
  subrequests: number;
  cpuTimeP50Ms: number;
  cpuTimeP99Ms: number;
}

export interface ServerStatusTableInfo {
  name: string;
  label: string;
  rows: number;
  totalRows?: number;
  bytes?: number;
  extra?: string;
}

export interface ServerStatusDatabaseInfo {
  binding: string;
  name: string;
  role: 'primary' | 'chat' | 'image_shard';
  shardIndex?: number;
  ok: boolean;
  pingMs: number;
  region: string;
  colo: string;
  sizeBytes: number;
  limitBytes: number;
  softLimitBytes?: number;
  blobBytes: number;
  imageCount: number;
  activeForWrites: boolean;
}

export interface ServerStatusResponse {
  metricsAt: string;
  online: number | null;
  checkedAt: string;
  environment: string;
  workerName: string;
  limits: {
    d1RowsReadDaily: number;
    d1RowsWrittenDaily: number;
    d1StoragePerDbBytes: number;
    d1StorageAccountBytes: number;
    d1MaxDatabasesFree?: number;
    d1ShardSoftLimitBytes?: number;
    workerRequestsDaily: number;
    workerCpuMs: number;
  };
  health: {
    ok: boolean;
    pingMs: number;
    sqlDurationMs: number | null;
    servedByRegion: string;
    servedByColo: string;
    databaseSizeBytes: number;
    totalDatabaseSizeBytes?: number;
    accountStorage?: { count: number; bytes: number } | null;
    maxDatabaseSizeBytes?: number;
    totalBlobBytes?: number;
    totalShardImagesCount?: number;
    imageShardCount?: number;
    storageMode?: 'r2' | 'd1_sharded' | 'd1_single';
    r2Enabled: boolean;
    queryRowsRead: number;
  };
  databases?: ServerStatusDatabaseInfo[];
  activity24h: {
    usersTotal: number;
    usersOnlineNow: number;
    usersActive24h: number;
    libraryUpdated24h: number;
    sessions24h: number;
    posts24h: number;
    openBugs: number;
  };
  tables: ServerStatusTableInfo[];
  cloudflare: {
    recent?: { requests: number; errors: number; p50: number; p99: number } | null;
    configured: boolean;
    tokenSource: 'secret' | 'header' | 'none';
    quotaToday: {
      dateUtc: string;
      resetsAt: string;
      d1: {
        readQueries: number;
        writeQueries: number;
        rowsRead: number;
        rowsWritten: number;
      } | null;
      workerRequests: number | null;
      d1Error: string | null;
      workerError: string | null;
    } | null;
    d1: {
      name: string;
      uuid: string;
      numTables: number;
      region: string;
      databaseSizeBytes: number;
      readQueries24h: number;
      writeQueries24h: number;
      rowsRead24h: number;
      rowsWritten24h: number;
    } | null;
    d1Error: string | null;
    worker: {
      requests24h: number;
      errors24h: number;
      subrequests24h: number;
      cpuTimeP50Ms: number;
      cpuTimeP99Ms: number;
    } | null;
    workerError: string | null;
    daily7d: ServerStatusDailyPoint[];
    analyticsError: string | null;
  };
}

export type ServerOverview = Omit<ServerStatusResponse, 'tables' | 'activity24h' | 'databases'>;
type StatusSection = Pick<ServerStatusResponse, 'tables' | 'checkedAt' | 'health'> & { cached: boolean };
export type ServerDetails = StatusSection & Pick<ServerStatusResponse, 'activity24h'>;
export type ServerStorage = StatusSection & Pick<ServerStatusResponse, 'databases'>;
type StatusScopes = {
  overview: ServerOverview;
  details: ServerDetails;
  storage: ServerStorage;
  ping: { checkedAt: string; health: Pick<ServerOverview['health'], 'ok' | 'pingMs' | 'queryRowsRead' | 'servedByColo' | 'servedByRegion' | 'sqlDurationMs'> };
};
export function fetchAdminServerStatus<K extends keyof StatusScopes>(scope: K, signal: AbortSignal): Promise<StatusScopes[K]> {
  return apiRequest('/api/admin/server-status?scope=' + scope, {
    method: 'GET', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  }, true);
}

export interface TrackerAdminData {
  blocked: string[];
  players: Array<{
    uid: string;
    gameKey: string;
    startedAt: string;
    exeName: string | null;
    appVersion: string | null;
  }>;
}

export function trackerAdmin(rule?: { exeName: string; blocked: boolean }) {
  return apiRequest<TrackerAdminData>('/api/admin/tracker',
    rule ? { method: 'PUT', body: JSON.stringify(rule) } : { method: 'GET' });
}

export async function fetchNowPlaying(): Promise<CommunityNowPlayingSnapshot> {
  return apiRequest<CommunityNowPlayingSnapshot>(COMMUNITY_NOW_PLAYING_PATH, { method: 'GET' }, false);
}

export type NowPlayingWsStatus = 'connecting' | 'live' | 'reconnecting';

export function subscribeAdminNowPlaying(
  onSnapshot: (snapshot: CommunityNowPlayingSnapshot) => void,
  onStatus?: (status: NowPlayingWsStatus) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const base = getApiBase() || window.location.origin;
  let url: URL;
  try {
    url = new URL(COMMUNITY_LIVE_PATH, base);
  } catch {
    return () => {};
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return () => {};
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';

  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = 1000;
  let closed = false;

  const connect = () => {
    if (closed || document.hidden || navigator.onLine === false || socket) return;
    onStatus?.(retryDelay > 1000 ? 'reconnecting' : 'connecting');
    let next: WebSocket;
    try {
      next = new WebSocket(url);
    } catch {
      return;
    }
    socket = next;
    next.onmessage = ({ data }) => {
      if (socket !== next || typeof data !== 'string') return;
      let event: any;
      try {
        event = JSON.parse(data);
      } catch {
        return;
      }
      if (event?.type === 'ready') {
        retryDelay = 1000;
        onStatus?.('live');
        return;
      }
      if (event?.type === 'now-playing' && Array.isArray(event.players)) {
        retryDelay = 1000;
        onStatus?.('live');
        onSnapshot({
          type: 'now-playing',
          players: event.players,
          totalPlayers: typeof event.totalPlayers === 'number' ? event.totalPlayers : event.players.length,
          totalGames: typeof event.totalGames === 'number' ? event.totalGames : 0,
        });
      }
    };
    next.onclose = () => {
      if (socket !== next) return;
      socket = undefined;
      if (closed || document.hidden || navigator.onLine === false) return;
      onStatus?.('reconnecting');
      timer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(30_000, retryDelay * 2);
    };
  };

  const disconnect = () => {
    clearTimeout(timer);
    const current = socket;
    socket = undefined;
    current?.close();
  };

  const updateConnection = () => {
    if (document.hidden || navigator.onLine === false) disconnect();
    else {
      clearTimeout(timer);
      connect();
    }
  };

  document.addEventListener('visibilitychange', updateConnection);
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);
  connect();

  return () => {
    closed = true;
    disconnect();
    document.removeEventListener('visibilitychange', updateConnection);
    window.removeEventListener('online', updateConnection);
    window.removeEventListener('offline', updateConnection);
  };
}

export interface AdminPowerPricingConfig {
  defaultRateVndPerKwh: number;
  currency: 'VND';
  sourceLabel: string;
  sourceUrl: string | null;
  autoRefreshEnabled: boolean;
  lastRefreshedAt: string | null;
  updatedAt?: string | null;
  updatedBy?: string;
}

export interface AdminMonitorCacheItem {
  monitorKey: string;
  manufacturer: string;
  modelName: string;
  diagonalInches: number | null;
  widthPx: number | null;
  heightPx: number | null;
  refreshHz: number | null;
  ratedWatts: number;
  source: 'admin' | 'preset' | 'heuristic' | 'community';
  sampleCount: number;
  updatedAt: string;
}

export async function fetchAdminPowerPricing(): Promise<{ pricing: AdminPowerPricingConfig }> {
  return apiRequest('/api/admin/power/pricing', { method: 'GET' }, true);
}

export async function updateAdminPowerPricing(payload: {
  defaultRateVndPerKwh: number;
  sourceLabel: string;
  sourceUrl: string | null;
  autoRefreshEnabled: boolean;
}): Promise<{ success: boolean; pricing: AdminPowerPricingConfig }> {
  return apiRequest(
    '/api/admin/power/pricing',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
    true
  );
}

export async function refreshAdminPowerPricing(): Promise<{
  refreshed: boolean;
  fallbackUsed: boolean;
  pricing: AdminPowerPricingConfig;
}> {
  return apiRequest(
    '/api/admin/power/pricing/refresh',
    {
      method: 'POST',
      body: '{}',
    },
    true
  );
}

export async function fetchAdminMonitors(params: {
  query?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<{
  monitors: AdminMonitorCacheItem[];
  total: number;
  limit: number;
  offset: number;
}> {
  const q = new URLSearchParams();
  if (params.query) q.set('query', params.query);
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  return apiRequest(`/api/admin/monitors?${q.toString()}`, { method: 'GET' }, true);
}

export async function updateAdminMonitor(
  monitorKey: string,
  payload: {
    ratedWatts: number;
    manufacturer?: string;
    modelName?: string;
    diagonalInches?: number | null;
    widthPx?: number | null;
    heightPx?: number | null;
    refreshHz?: number | null;
  }
): Promise<{ success: boolean; monitor: AdminMonitorCacheItem | null }> {
  return apiRequest(
    `/api/admin/monitors/${encodeURIComponent(monitorKey)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
    true
  );
}

export interface AdminBanItem {
  uid: string;
  reason: string;
  detectedExe: string | null;
  detectedTitle: string | null;
  bannedAt: string;
  active: number;
  offenseCount: number;
  permanent: number;
  unbannedAt: string | null;
  unbannedBy: string | null;
  email: string | null;
  displayName: string | null;
  photoUrl: string | null;
  appealId: number | null;
  appealStatus: 'pending' | 'approved' | 'rejected' | null;
  appealMessage: string | null;
  appealAdminNote: string | null;
  appealCreatedAt: string | null;
  appealReviewedAt: string | null;
}

export async function fetchAdminBans(): Promise<{ bans: AdminBanItem[] }> {
  return apiRequest('/api/admin/bans', { method: 'GET' }, true);
}

export async function unbanAdminUser(
  uid: string,
  adminNote?: string
): Promise<{ success: boolean; uid: string }> {
  return apiRequest(
    `/api/admin/bans/${encodeURIComponent(uid)}/unban`,
    { method: 'POST', body: JSON.stringify({ adminNote }) },
    true
  );
}

export async function rejectAdminBanAppeal(
  uid: string,
  adminNote?: string
): Promise<{ success: boolean; uid: string }> {
  return apiRequest(
    `/api/admin/bans/${encodeURIComponent(uid)}/reject`,
    { method: 'POST', body: JSON.stringify({ adminNote }) },
    true
  );
}
