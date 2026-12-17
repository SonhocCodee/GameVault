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

export const TOKEN_STORAGE_KEY = 'gv_admin_session_token';
export const DASH_TOKEN_STORAGE_KEY = 'gv_dash_session_token';
export const WEB_USER_CACHE_KEY = 'gv_web_user_cache';
const API_BASE_STORAGE_KEY = 'gv_admin_api_base';

export function decodeJwtPayload(token: string): { uid: string; email?: string; displayName?: string; exp: number } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (!payload || typeof payload.uid !== 'string' || !payload.uid.trim()) return null;
    if (!Number.isSafeInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function saveWebUserCache(user: AdminUserInfo, isAdmin: boolean): void {
  try {
    let prev: Record<string, unknown> | null = null;
    let existingAvatar = '';
    const raw = localStorage.getItem(WEB_USER_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        prev = parsed as Record<string, unknown>;
        if ((!prev.uid || prev.uid === user.uid) && typeof prev.avatarUrl === 'string') {
          existingAvatar = prev.avatarUrl;
        }
      }
    }
    const nextUid = user.uid || '';
    const nextEmail = user.email || '';
    const nextDisplayName = user.displayName || user.email || 'GameVault User';
    const nextIsAdmin = Boolean(isAdmin);

    if (
      prev &&
      prev.uid === nextUid &&
      prev.email === nextEmail &&
      prev.displayName === nextDisplayName &&
      (prev.avatarUrl || '') === existingAvatar &&
      Boolean(prev.isAdmin) === nextIsAdmin
    ) {
      return;
    }

    localStorage.setItem(
      WEB_USER_CACHE_KEY,
      JSON.stringify({
        uid: nextUid,
        email: nextEmail,
        displayName: nextDisplayName,
        avatarUrl: existingAvatar,
        isAdmin: nextIsAdmin,
        updatedAt: Date.now(),
      }),
    );
  } catch {
    // ignore storage errors
  }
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

export function consumeTokenFromUrlHash(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  if (!hash.includes('token=')) return null;
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const token = params.get('token');
  if (token && token.trim() && decodeJwtPayload(token.trim())) {
    setStoredToken(token.trim());
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, '', cleanUrl);
    return token.trim();
  }
  return null;
}

export function getStoredToken(): string | null {
  const adminToken = localStorage.getItem(TOKEN_STORAGE_KEY);
  const dashToken = localStorage.getItem(DASH_TOKEN_STORAGE_KEY);
  const raw = adminToken || dashToken;
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!decodeJwtPayload(trimmed)) {
    setStoredToken(null);
    return null;
  }
  if (!adminToken) localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
  if (!dashToken) localStorage.setItem(DASH_TOKEN_STORAGE_KEY, trimmed);
  return trimmed;
}

export function setStoredToken(token: string | null): void {
  if (!token || !token.trim()) {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(DASH_TOKEN_STORAGE_KEY);
    localStorage.removeItem(WEB_USER_CACHE_KEY);
  } else {
    const clean = token.trim();
    localStorage.setItem(TOKEN_STORAGE_KEY, clean);
    localStorage.setItem(DASH_TOKEN_STORAGE_KEY, clean);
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

async function apiRequest<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const base = getApiBase();
  const headers = new Headers(init.headers || {});
  if (auth) {
    const token = getStoredToken();
    if (!token) {
      throw new Error('Chưa đăng nhập Admin');
    }
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(`${base}${path}`, { ...init, headers });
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

export interface AdminSummary {
  user: AdminUserInfo;
  isAdmin: boolean;
  usersCount?: number;
  growth?: { day: string; added: number; removed: number }[];
  today?: string;
}

export async function getAdminMe(): Promise<AdminSummary> {
  return apiRequest('/api/admin/me?summary=1', { method: 'GET' }, true);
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

export async function discoverGamesFromDb(): Promise<{ success: boolean; discovered: number; totalCovers: number }> {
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
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));
  return apiRequest(`/api/admin/users?${q.toString()}`, { method: 'GET' }, true);
}

const CF_TOKEN_STORAGE_KEY = 'gv_admin_cf_token';

export function getStoredCfToken(): string {
  return localStorage.getItem(CF_TOKEN_STORAGE_KEY) || '';
}

export function setStoredCfToken(token: string | null): void {
  if (!token || !token.trim()) {
    localStorage.removeItem(CF_TOKEN_STORAGE_KEY);
  } else {
    localStorage.setItem(CF_TOKEN_STORAGE_KEY, token.trim());
  }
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
  role: 'primary' | 'image_shard';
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

export async function fetchAdminServerStatus(cfToken = getStoredCfToken()): Promise<ServerStatusResponse> {
  const headers: Record<string, string> = {};
  if (cfToken) {
    headers['X-CF-Token'] = cfToken;
  }
  return apiRequest('/api/admin/server-status', { method: 'GET', headers, signal: AbortSignal.timeout(20_000) }, true);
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
