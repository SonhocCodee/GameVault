import { parsePoe2Catalog } from './poe2-catalog.ts';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  getGameById,
  getGames,
  getGameByTitle,
  createGame,
  updateGame,
  getDeletedGames,
  getDb,
  getSetting,
  setSetting,
  getDefaultDbPath,
  recalculatePlaytime,
} from './db.ts';
import { normalizeForMatch } from './media.ts';
import { canonicalNonSteamGameKeyFromTitle, findNonSteamIdentityByTitle } from '../shared/game-identity.ts';
import { isTransientRequestError, retryTransientRead } from '../shared/http-retry.ts';
import { autoEnrichAllGameCovers } from './covers.ts';
import { NON_GAME_TITLE_REGEX } from './tracker.ts';
import { getValidSessionToken, getAuthStatus, getCurrentSession, getCloudConfig, type FetchLike } from './auth.ts';
import { assertLibraryAccount, canImportDeviceHistory } from './account-library.ts';
import { syncAmdGameReportFps } from './importer.ts';
import { buildAutoCommunityPerformanceReport } from './performance-context.ts';
import { discoverGameConfigsAsync } from './game-settings.ts';
import { loadAppSettings } from './settings.ts';
import { getHardwareInfo } from './hardware.ts';
import { getStableMachineIdentity } from './machine-identity.ts';
import type {
  CloudReview,
  CloudSessionItem,
  CommunityPick,
  Game,
  GameClassification,
  HardwareProfile,
  LeaderboardEntry,
  LibrarySyncOptions,
  LibrarySyncResponse,
  LibrarySyncResult,
  UserLibraryItem,
  AdminCoverItem,
  AdminCoversResponse,
  AdminUpdateCoverPayload,
  ReviewSyncResult,
  Poe2PatchManifest,
  Poe2PatchProgress,
  Poe2PatchVersion,
} from '../shared/types.js';

function toUtcIso(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return new Date().toISOString();
  const trimmed = raw.trim();
  if (!trimmed) return new Date().toISOString();
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const ms = new Date(normalized).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : new Date().toISOString();
}

function parseTimestampMs(raw?: string | null): number {
  if (!raw || typeof raw !== 'string') return NaN;
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  return new Date(normalized).getTime();
}

let cloudOverrides: { fetchImpl?: FetchLike; workerApiUrl?: string; projectId?: string; userDataDir?: string } = {};

/** Test/advanced hook: override the HTTP layer, worker API URL, and cache dir. */
export function configureCloudDb(
  options: { fetchImpl?: FetchLike; workerApiUrl?: string; projectId?: string; userDataDir?: string } = {}
): void {
  cloudOverrides = { ...cloudOverrides, ...options };
}

function getWorkerBaseUrl(): string {
  if (cloudOverrides.workerApiUrl) return cloudOverrides.workerApiUrl.replace(/\/+$/, '');
  if (cloudOverrides.projectId) return 'http://localhost'; // backward-compatibility with tests
  const config = getCloudConfig();
  if (config?.workerApiUrl) return config.workerApiUrl.replace(/\/+$/, '');
  return 'http://127.0.0.1:8787';
}

function defaultFetch(): FetchLike {
  const electron = require('electron');
  const netFetch = electron?.net?.fetch;
  if (typeof netFetch === 'function') {
    return netFetch.bind(electron.net);
  }
  return fetch;
}

async function fetchImpl(): Promise<FetchLike> {
  return cloudOverrides.fetchImpl || defaultFetch();
}

async function apiFetch(
  path: string,
  init: RequestInit = {},
  requiresAuth = false,
  retryRead = false,
): Promise<Response> {
  const uid = getCurrentSession()?.user.uid || '';
  const db = requiresAuth ? getDb() : null;
  if (requiresAuth) assertLibraryAccount(uid, db!);
  const baseUrl = getWorkerBaseUrl();
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = new Headers(init.headers || {});
  if (path === '/api/community/shop/referrals') {
    headers.set('X-GameVault-Device', getMachineIdentity().machineKey);
  }
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  let token: string | null = null;
  try {
    token = await getValidSessionToken();
  } catch (err) {
    if (requiresAuth || (retryRead && uid && isTransientRequestError(err))) throw err;
  }

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  } else if (requiresAuth) {
    throw new Error('Chưa đăng nhập');
  }

  const doFetch = await fetchImpl();
  if ((getCurrentSession()?.user.uid || '') !== uid) throw new Error('Account changed during request');
  if (requiresAuth) assertLibraryAccount(uid, db!);
  let response = await doFetch(url, { ...init, headers });
  if (
    response.status === 401 &&
    token &&
    !(typeof ReadableStream !== 'undefined' && init.body instanceof ReadableStream)
  ) {
    if ((getCurrentSession()?.user.uid || '') !== uid) throw new Error('Account changed during request');
    let refreshedToken: string | null = null;
    try {
      refreshedToken = await getValidSessionToken({ rejectedToken: token });
    } catch (err) {
      if (retryRead && isTransientRequestError(err)) throw err;
    }
    if (refreshedToken && refreshedToken !== token) {
      if ((getCurrentSession()?.user.uid || '') !== uid) throw new Error('Account changed during request');
      if (requiresAuth) assertLibraryAccount(uid, db!);
      const retryHeaders = new Headers(headers);
      retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
      response = await doFetch(url, { ...init, headers: retryHeaders });
    }
  }
  if ((getCurrentSession()?.user.uid || '') !== uid) throw new Error('Account changed during request');
  if (requiresAuth) assertLibraryAccount(uid, db!);
  return response;
}

/** Bounded bridge for the public community API; tokens stay in the main process. */
export async function communityRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const db = getDb();
  const uid = getCurrentSession()?.user.uid || '';
  if (!/^\/api\/community\//.test(path) || path.includes('..') || path.length > 1000 || !['GET','POST','PUT','DELETE'].includes(method)) {
    throw new Error('Invalid community request');
  }
  if (/^\/api\/community\/shop\/play(?:[/?#]|$)/i.test(decodeURIComponent(path))) {
    throw new Error('Playtime rewards are synchronized by the tracker');
  }
  const init = { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) };
  const response = method === 'GET'
    ? await retryTransientRead(() => {
        if ((getCurrentSession()?.user.uid || '') !== uid) throw new Error('Account changed during community request');
        return apiFetch(path, init, false, true);
      })
    : await apiFetch(path, init, true);
  const result = await response.json();
  if (method !== 'GET') {
    assertLibraryAccount(uid, db);
    if (getCurrentSession()?.user.uid !== uid) throw new Error('Account changed during community request');
  }
  if (!response.ok) throw new Error(result.error || `Community request failed (${response.status})`);
  const reviewPath = /^\/api\/community\/games\/([^/]+)\/reviews$/.exec(path);
  if (reviewPath && (method === 'POST' || method === 'DELETE')) {
    const gameKey = decodeURIComponent(reviewPath[1]);
    const local = getGames().find(game => computeGameKey(game) === gameKey);
    if (local) {
      if (method === 'DELETE') updateGame(local.id, { user_rating: null });
      else {
        const review = body as { score: number; review: string };
        updateGame(local.id, { user_rating: review.score, notes: review.review });
      }
    }
  }
  return result as T;
}

export async function uploadShopPlay(windows: import('../shared/shop.ts').ShopWindow[]): Promise<string[] | null> {
  const response = await apiFetch('/api/community/shop/play', { method: 'POST', body: JSON.stringify({ windows }) }, true);
  if (response.status === 403 || response.status === 404) return null;
  if (!response.ok) throw new Error(`GameVault Shop play sync failed (${response.status})`);
  const result = await response.json() as { fullDays?: string[] };
  return result.fullDays ?? [];
}
export async function communityUploadImage(bytes: ArrayBuffer, mime: string): Promise<{ key: string }> {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 1024 * 1024 || !['image/jpeg','image/png','image/webp'].includes(mime)) throw new Error('Invalid community image');
  const response = await apiFetch('/api/community/uploads', { method: 'POST', body: bytes, headers: { 'Content-Type': mime } }, true);
  const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Image upload failed'); return data;
}

export function computeGameKey(game: Game): string {
  const nonSteam = findNonSteamIdentityByTitle(game.title);
  if (nonSteam) return nonSteam.gameKey;
  const sid = Number(game.steam_id);
  if (Number.isInteger(sid) && sid > 0 && sid < 2147483647) return String(sid);
  return canonicalNonSteamGameKeyFromTitle(game.title);
}

export interface CloudCoverResult {
  found: boolean;
  gameKey: string;
  title?: string;
  steamId?: number | null;
  coverUrl?: string | null;
  bannerUrl?: string | null;
  fromCache?: boolean;
}

export function qualifyCloudUrl(url?: string | null): string | null {
  if (!url) return null;
  if (url.startsWith('/api/images/')) {
    const baseUrl = getWorkerBaseUrl();
    return `${baseUrl}${url}`;
  }
  return url;
}

export async function lookupCloudIgdbCover(
  title: string,
  steamId?: number | null,
  opts?: { fetchImpl?: FetchLike }
): Promise<{ found: boolean; posterUrl: string | null; bannerUrl: string | null } | null> {
  const cleanTitle = (title || '').trim();
  const validSteamId =
    typeof steamId === 'number' && Number.isFinite(steamId) && steamId > 0 && steamId < 2147483647
      ? Math.trunc(steamId)
      : null;
  if (!cleanTitle && !validSteamId) return null;

  const params = new URLSearchParams();
  if (cleanTitle) params.set('title', cleanTitle);
  if (validSteamId) params.set('steamId', String(validSteamId));
  const reqPath = `/api/covers/igdb-fallback?${params.toString()}`;

  try {
    let resp: Response;
    if (opts?.fetchImpl) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      try {
        resp = (await opts.fetchImpl(`${getWorkerBaseUrl()}${reqPath}`, {
          method: 'GET',
          signal: ctrl.signal,
        })) as Response;
      } finally {
        clearTimeout(timer);
      }
    } else {
      resp = await apiFetch(reqPath, { method: 'GET' }, false);
    }
    if (!resp || !resp.ok) return null;
    const data = await resp.json();
    return {
      found: Boolean(data?.found),
      posterUrl: typeof data?.posterUrl === 'string' ? data.posterUrl : null,
      bannerUrl: typeof data?.bannerUrl === 'string' ? data.bannerUrl : null,
    };
  } catch {
    return null;
  }
}

export interface NonSteamCatalogItem {
  igdbId: number;
  name: string;
  headerUrl: string;
  posterUrl: string | null;
  bannerUrl: string | null;
  releaseYear: number | null;
  platformLabel: string | null;
}

export async function searchCloudNonSteamCatalog(
  query: string,
  opts?: { limit?: number; fetchImpl?: FetchLike }
): Promise<NonSteamCatalogItem[]> {
  const cleanQuery = (query || '').trim().replace(/\s+/g, ' ');
  if (cleanQuery.length < 2) return [];

  const limit = Number.isFinite(opts?.limit) ? Math.min(12, Math.max(1, Math.trunc(opts!.limit!))) : 8;
  const params = new URLSearchParams({
    q: cleanQuery.slice(0, 100),
    limit: String(limit),
  });
  const reqPath = `/api/catalog/non-steam-search?${params.toString()}`;

  try {
    let resp: Response;
    if (opts?.fetchImpl) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      try {
        resp = (await opts.fetchImpl(`${getWorkerBaseUrl()}${reqPath}`, {
          method: 'GET',
          signal: ctrl.signal,
        })) as Response;
      } finally {
        clearTimeout(timer);
      }
    } else {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      try {
        resp = await apiFetch(reqPath, { method: 'GET', signal: ctrl.signal }, false);
      } finally {
        clearTimeout(timer);
      }
    }
    if (!resp || !resp.ok) return [];
    const data = await resp.json();
    if (!Array.isArray(data?.results)) return [];
    const items: NonSteamCatalogItem[] = [];
    for (const row of data.results) {
      const igdbId = Number(row?.igdbId);
      const name = typeof row?.name === 'string' ? row.name.trim() : '';
      if (!Number.isInteger(igdbId) || igdbId <= 0 || !name) continue;
      items.push({
        igdbId,
        name,
        headerUrl: typeof row?.headerUrl === 'string' ? row.headerUrl : '',
        posterUrl: typeof row?.posterUrl === 'string' ? row.posterUrl : null,
        bannerUrl: typeof row?.bannerUrl === 'string' ? row.bannerUrl : null,
        releaseYear: typeof row?.releaseYear === 'number' && Number.isFinite(row.releaseYear) ? row.releaseYear : null,
        platformLabel: typeof row?.platformLabel === 'string' ? row.platformLabel : null,
      });
    }
    return items;
  } catch {
    return [];
  }
}

export async function getCloudGameCover(gameKey: string): Promise<CloudCoverResult | null> {
  try {
    const resp = await apiFetch(`/api/covers/${encodeURIComponent(gameKey)}`, { method: 'GET' }, false);
    if (resp.status === 404) return { found: false, gameKey };
    if (!resp.ok) return null;
    const data = await resp.json();
    return {
      found: Boolean(data.found),
      gameKey: data.gameKey || gameKey,
      title: data.title,
      steamId: data.steamId,
      coverUrl: qualifyCloudUrl(data.coverUrl),
      bannerUrl: qualifyCloudUrl(data.bannerUrl),
    };
  } catch {
    return null;
  }
}

export async function cacheCloudGameCover(payload: {
  gameKey: string;
  title: string;
  steamId?: number | null;
  sourcePosterUrl?: string | null;
  sourceBannerUrl?: string | null;
}): Promise<CloudCoverResult | null> {
  if (!getCurrentSession()) {
    return null;
  }
  try {
    const resp = await apiFetch(
      '/api/covers/cache',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      true
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    return {
      found: Boolean(data.coverUrl || data.bannerUrl),
      gameKey: data.gameKey || payload.gameKey,
      title: data.title || payload.title,
      steamId: data.steamId ?? payload.steamId,
      coverUrl: qualifyCloudUrl(data.coverUrl),
      bannerUrl: qualifyCloudUrl(data.bannerUrl),
      fromCache: Boolean(data.fromCache),
    };
  } catch {
    return null;
  }
}

export async function uploadCloudGameCover(
  gameKey: string,
  type: 'poster' | 'banner',
  imageBuffer: Buffer | Uint8Array,
  mimeType: string,
  meta?: { title?: string; steamId?: number }
): Promise<string | null> {
  if (!getCurrentSession()) {
    return null;
  }
  try {
    const q = new URLSearchParams({
      gameKey,
      type,
      title: meta?.title || '',
    });
    if (meta?.steamId) q.set('steamId', String(meta.steamId));
    const resp = await apiFetch(
      `/api/covers/upload?${q.toString()}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': mimeType,
          'X-Game-Key': gameKey,
          'X-Cover-Type': type,
          'X-Game-Title': meta?.title || '',
        },
        body: imageBuffer as any,
      },
      true
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    return qualifyCloudUrl(data.url);
  } catch {
    return null;
  }
}

export async function adminGetCloudCovers(params: {
  query?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<AdminCoversResponse> {
  const q = new URLSearchParams();
  if (params.query) q.set('query', params.query);
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.offset !== undefined) q.set('offset', String(params.offset));

  q.set('stats', '0');
  const resp = await apiFetch(`/api/admin/covers?${q.toString()}`, { method: 'GET' }, true);
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Lỗi tải danh sách bìa: ${resp.status}`);
  }
  const data = await resp.json();
  return {
    covers: (data.covers || []).map((c: any) => ({
      ...c,
      cover_url: qualifyCloudUrl(c.cover_url),
      banner_url: qualifyCloudUrl(c.banner_url),
    })),
    total: data.total || 0,
    limit: data.limit || params.limit || 50,
    offset: data.offset || params.offset || 0,
  };
}

export async function adminUpdateCloudCover(
  gameKey: string,
  payload: AdminUpdateCoverPayload
): Promise<{ success: boolean; gameKey: string; cover?: AdminCoverItem }> {
  const resp = await apiFetch(
    `/api/admin/covers/${encodeURIComponent(gameKey)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
    true
  );
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Lỗi cập nhật bìa game: ${resp.status}`);
  }
  const data = await resp.json();
  if (data.cover) {
    data.cover.cover_url = qualifyCloudUrl(data.cover.cover_url);
    data.cover.banner_url = qualifyCloudUrl(data.cover.banner_url);
  }
  return data;
}

export async function adminDeleteCloudCover(gameKey: string): Promise<{ success: boolean; gameKey: string }> {
  const resp = await apiFetch(
    `/api/admin/covers/${encodeURIComponent(gameKey)}`,
    { method: 'DELETE' },
    true
  );
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Lỗi xóa bìa game: ${resp.status}`);
  }
  return resp.json();
}

export async function adminUploadCloudCover(
  gameKey: string,
  type: 'poster' | 'banner',
  imageBuffer: Buffer | Uint8Array,
  mimeType: string,
  meta?: { title?: string; steamId?: number }
): Promise<{ success: boolean; url: string | null; cover?: AdminCoverItem }> {
  const q = new URLSearchParams({ type });
  if (meta?.title) q.set('title', meta.title);
  if (meta?.steamId) q.set('steamId', String(meta.steamId));

  const resp = await apiFetch(
    `/api/admin/covers/${encodeURIComponent(gameKey)}/upload?${q.toString()}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': mimeType,
        'X-Cover-Type': type,
      },
      body: imageBuffer as any,
    },
    true
  );
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Lỗi tải ảnh bìa lên Cloud: ${resp.status}`);
  }
  const data = await resp.json();
  if (data.cover) {
    data.cover.cover_url = qualifyCloudUrl(data.cover.cover_url);
    data.cover.banner_url = qualifyCloudUrl(data.cover.banner_url);
  }
  return {
    success: Boolean(data.success),
    url: qualifyCloudUrl(data.url),
    cover: data.cover,
  };
}

export function computeGuMatch(
  myScores: Map<string, number>,
  theirScores: Map<string, number>,
  minCoRated = 3
): number | null {
  const shared: string[] = [];
  for (const key of myScores.keys()) {
    if (theirScores.has(key)) shared.push(key);
  }
  if (shared.length < minCoRated) return null;
  const xs = shared.map((k) => myScores.get(k)!);
  const ys = shared.map((k) => theirScores.get(k)!);
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let cov = 0, varX = 0, varY = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  if (varX === 0 || varY === 0) return null;
  const r = cov / Math.sqrt(varX * varY);
  return Math.round(((r + 1) / 2) * 100);
}

export async function getLeaderboard(options: { sortByGuMatch?: boolean } = {}): Promise<LeaderboardEntry[]> {
  const resp = await apiFetch('/api/leaderboard?limit=100&offset=0', { method: 'GET' }, false);
  if (!resp.ok) throw new Error(`Không tải được bảng xếp hạng: ${resp.status}`);
  const data = await resp.json();
  const entries: LeaderboardEntry[] = data.entries || [];
  if (options.sortByGuMatch) {
    entries.sort((a, b) => {
      const ga = a.guMatchScore ?? -1;
      const gb = b.guMatchScore ?? -1;
      if (ga !== gb) return gb - ga;
      return b.avgScore - a.avgScore;
    });
  }
  return entries;
}

export async function getGameReviews(gameKey: string): Promise<CloudReview[]> {
  const resp = await apiFetch(`/api/games/${encodeURIComponent(gameKey)}/reviews?limit=200`, { method: 'GET' });
  if (!resp.ok) throw new Error(`Không tải được review: ${resp.status}`);
  const data = await resp.json();
  return data.reviews || [];
}

export async function submitReview(
  gameId: number,
  payload: { score: number; review: string; dropped: boolean; dropReason?: string; fps?: number }
): Promise<CloudReview> {
  const db = getDb();
  const uid = getCurrentSession()?.user.uid || '';
  const game = getGameById(gameId);
  if (!game) throw new Error(`Game with id ${gameId} not found`);
  const gameKey = computeGameKey(game);

  const body = {
    gameTitle: game.title,
    coverUrl: game.cover_url || null,
    score: Math.max(1, Math.min(10, Number(payload.score) || 0)),
    review: String(payload.review || '').slice(0, 4000),
    dropped: Boolean(payload.dropped),
    dropReason: payload.dropped ? String(payload.dropReason || '').slice(0, 300) : null,
    playtimeMinutes: game.playtime_minutes || 0,
    fps:
      game.fps_avg && game.fps_avg > 0
        ? Math.round(game.fps_avg)
        : payload.fps && payload.fps > 0
          ? Math.round(payload.fps)
          : null,
  };

  const resp = await apiFetch(
    `/api/games/${encodeURIComponent(gameKey)}/reviews`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
    true
  );

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Không đăng được review: ${resp.status} ${errText.slice(0, 200)}`);
  }
  assertLibraryAccount(uid, db);
  if (getCurrentSession()?.user.uid !== uid) throw new Error('Account changed during review submission');
  updateGame(gameId, { user_rating: body.score, notes: body.review });
  return resp.json();
}

export async function deleteMyReview(gameId: number): Promise<boolean> {
  const db = getDb();
  const uid = getCurrentSession()?.user.uid || '';
  const game = getGameById(gameId);
  if (!game) return false;
  const gameKey = computeGameKey(game);
  const resp = await apiFetch(
    `/api/games/${encodeURIComponent(gameKey)}/reviews`,
    {
      method: 'DELETE',
    },
    true
  );
  if (resp.ok || resp.status === 404) {
    assertLibraryAccount(uid, db);
    if (getCurrentSession()?.user.uid !== uid) throw new Error('Account changed during review deletion');
    updateGame(gameId, { user_rating: null });
    return true;
  }
  return false;
}

let reviewSyncRun: Promise<ReviewSyncResult> | null = null;

/** Acknowledged signatures survive restarts; unsent local edits are retried. */
export async function syncLocalReviews(): Promise<ReviewSyncResult> {
  const uid = getCurrentSession()?.user.uid;
  const db = getDb();
  if (reviewSyncRun) {
    await reviewSyncRun;
    if (uid) assertLibraryAccount(uid, db);
    if (getCurrentSession()?.user.uid !== uid) throw new Error('Account changed during review sync');
    return syncLocalReviews();
  }
  reviewSyncRun = flushLocalReviews();
  try { return await reviewSyncRun; }
  finally { reviewSyncRun = null; }
}

async function flushLocalReviews(): Promise<ReviewSyncResult> {
  const session = getCurrentSession();
  if (!session?.user?.uid) return { state: 'signed_out', synced: 0, pending: 0 };
  const uid = session.user.uid;
  const db = getDb();
  const assertContext = () => {
    assertLibraryAccount(uid, db);
    if (getCurrentSession()?.user.uid !== uid) throw new Error('Account changed during review sync');
  };
  assertContext();
  const migrationKey = `review_scores_migrated:${uid}`;
  const migrationDone = getSetting(migrationKey) === '1';
  db.exec(`CREATE TABLE IF NOT EXISTS local_review_sync (
    uid TEXT NOT NULL, game_id INTEGER NOT NULL, signature TEXT NOT NULL,
    PRIMARY KEY(uid,game_id))`);
  const pending = getGames().filter(g => !NON_GAME_TITLE_REGEX.test(g.title)).map(game => {
    const stored = db.prepare('SELECT signature FROM local_review_sync WHERE uid=? AND game_id=?').get(uid, game.id) as { signature: string } | undefined;
    const score = game.user_rating != null && game.user_rating >= 1 && game.user_rating <= 10 ? game.user_rating : null;
    const data = score == null ? null : {
      gameKey: computeGameKey(game), title: game.title, coverUrl: game.cover_url || null,
      score, review: game.notes || '', dropped: game.status === 'dropped',
      playtimeMinutes: game.playtime_minutes || 0,
    };
    const signature = JSON.stringify(data);
    return { game, data, signature, changed: signature !== stored?.signature && (data != null || stored != null) };
  }).filter(item => item.changed);
  if (pending.length === 0 && migrationDone) {
    return { state: 'synced', synced: 0, pending: 0, migrated: 0 };
  }
  let synced = 0;
  let migrated = 0;
  const acknowledge = (item: typeof pending[number]) => {
    db.prepare('INSERT INTO local_review_sync(uid,game_id,signature) VALUES (?,?,?) ON CONFLICT(uid,game_id) DO UPDATE SET signature=excluded.signature')
      .run(uid, item.game.id, item.signature);
    synced++;
  };
  try {
    const rated = pending.filter(item => item.data != null);
    if (rated.length > 0 || !migrationDone) {
      for (let offset = 0; offset < Math.max(rated.length, 1); offset += 50) {
        assertContext();
        const chunk = rated.slice(offset, offset + 50);
        const includeStoredScores = offset === 0 && !migrationDone;
        const result = await communityRequest<{ success: boolean; synced: number; migrated?: number }>('/api/community/me/reviews/sync', 'POST', {
          items: chunk.map(item => ({ ...item.data, updatedAt: new Date(item.game.updated_at.replace(' ', 'T')).toISOString() })),
          ...(includeStoredScores ? { includeStoredScores: true } : {}),
        });
        assertContext();
        if (!result.success || result.synced < chunk.length) throw new Error('Server did not acknowledge all reviews');
        if (includeStoredScores) {
          setSetting(migrationKey, '1');
        }
        chunk.forEach(acknowledge);
        migrated += result.migrated || 0;
      }
    }
    for (const item of pending.filter(item => item.data == null)) {
      assertContext();
      if (!await deleteMyReview(item.game.id)) throw new Error('Could not remove the cloud rating');
      acknowledge(item);
    }
    return { state: 'synced', synced, pending: 0, migrated };
  } catch (error) {
    console.warn('[reviews] Cloud sync pending:', error);
    return { state: 'pending', synced, pending: pending.length - synced, error: String((error as Error).message || error) };
  }
}

export async function updateGameAndSyncReview(id: number, data: Partial<Game>): Promise<Game> {
  const db = getDb();
  const uid = getCurrentSession()?.user.uid;
  const assertContext = () => {
    if (getDb() !== db || getCurrentSession()?.user.uid !== uid) throw new Error('Account changed during game update');
    if (uid) assertLibraryAccount(uid, db);
  };
  assertContext();
  // Renderer edits cannot mint app-recorded time or spoof classification/manual markers.
  data = { ...data };
  delete data.recorded_playtime_minutes;
  delete data.manual_playtime_minutes;
  delete data.classification;
  delete data.manual_status_at;
  if ('status' in data) {
    const existing = getGameById(id);
    if (existing && (data.status !== existing.status || data.status === 'playing')) {
      data.manual_status_at = new Date().toISOString();
    }
  }
  const game = updateGame(id, data);
  if (!('user_rating' in data || 'notes' in data || 'status' in data)) return game;
  let reviewSync = await syncLocalReviews();
  assertContext();
  if (reviewSync.state !== 'signed_out') {
    try {
      const response = await apiFetch('/api/library/sync', {
        method: 'POST', body: JSON.stringify({ items: [libraryItem(getGameById(id) || game)] }),
      }, true);
      if (!response.ok) throw new Error(`Library save failed (${response.status})`);
    } catch (error) {
      reviewSync = { ...reviewSync, state: 'pending', error: String((error as Error).message || error) };
    }
  }
  assertContext();
  return { ...(getGameById(id) || game), reviewSync };
}

function libraryItem(g: Game): UserLibraryItem {
  const remoteUrl = (url?: string | null) => url && /^https?:\/\//.test(url) ? url : null;
  return {
    gameKey: computeGameKey(g), title: g.title,
    steamId: g.steam_id && g.steam_id > 0 ? g.steam_id : null,
    coverUrl: remoteUrl(g.cover_url), bannerUrl: remoteUrl(g.banner_url),
    status: g.status, playtimeMinutes: g.playtime_minutes || 0,
    recordedPlaytimeMinutes: g.recorded_playtime_minutes ?? g.playtime_minutes ?? 0,
    lastPlayed: g.last_played_at || null, completedAt: g.completed_at || null,
    userScore: g.user_rating ?? null, userNotes: g.notes || null,
    isDeleted: false, clientUpdatedAt: toUtcIso(g.updated_at),
  };
}

export async function getCurrentPick(): Promise<CommunityPick | null> {
  const resp = await apiFetch('/api/picks/current', { method: 'GET' });
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`Không tải được pick tháng này: ${resp.status}`);
  const data = await resp.json();
  if (!data?.gameKey && Object.keys(data?.votes || {}).length === 0) return null;
  return data;
}

export async function votePick(game: Game): Promise<CommunityPick> {
  const gameKey = computeGameKey(game);
  const resp = await apiFetch(
    '/api/picks/vote',
    {
      method: 'POST',
      body: JSON.stringify({
        gameKey,
        gameTitle: game.title,
        coverUrl: game.cover_url || null,
      }),
    },
    true
  );
  if (!resp.ok) throw new Error(`Không vote được: ${resp.status}`);
  return resp.json();
}

export async function unvotePick(): Promise<CommunityPick> {
  const resp = await apiFetch('/api/picks/vote', { method: 'DELETE' }, true);
  if (!resp.ok) throw new Error(`Không bỏ vote được: ${resp.status}`);
  return resp.json();
}

const LAST_HW_SYNC_SIG_KEY = 'last_hw_sync_signature';

function getMachineIdentity(): { machineKey: string; machineName: string } {
  return getStableMachineIdentity(cloudOverrides.userDataDir || path.dirname(getDefaultDbPath()));
}

export async function setMyHardwareProfile(
  profile: HardwareProfile & { machineKey?: string; machineName?: string }
): Promise<HardwareProfile> {
  const identity = getMachineIdentity();
  const clean = {
    gpu: String(profile.gpu || '').slice(0, 80).trim(),
    cpu: String(profile.cpu || '').slice(0, 80).trim(),
    ramGb: Math.max(0, Math.min(512, Math.round(Number(profile.ramGb) || 0))),
    machineKey: String(profile.machineKey || identity.machineKey).slice(0, 64).trim(),
    machineName: String(profile.machineName || identity.machineName).slice(0, 64).trim(),
  };
  const resp = await apiFetch(
    '/api/users/me/hardware',
    {
      method: 'PUT',
      body: JSON.stringify(clean),
    },
    true
  );
  if (!resp.ok) throw new Error(`Không lưu được cấu hình máy: ${resp.status}`);
  return resp.json();
}

export async function getMyHardwareProfile(): Promise<HardwareProfile | null> {
  const status = getAuthStatus();
  if (!status.loggedIn || !status.profile?.uid) return null;
  const resp = await apiFetch(`/api/users/${encodeURIComponent(status.profile.uid)}`, { method: 'GET' });
  if (resp.status === 404) return null;
  if (!resp.ok) return null;
  const user = await resp.json();
  if (!user.gpu && !user.cpu && !user.ramGb) return null;
  return { gpu: user.gpu || '', cpu: user.cpu || '', ramGb: Number(user.ramGb) || 0 };
}

/**
 * Auto-detects the current machine's actual hardware (primary GPU, CPU, RAM)
 * and syncs it to the logged-in user's cloud profile under a per-machine key
 * so switching machines preserves each PC's specs instead of overwriting them.
 */
export async function syncCurrentMachineHardwareProfile(force = false): Promise<HardwareProfile | null> {
  const status = getAuthStatus();
  if (!status.loggedIn || !status.profile?.uid) return null;

  const info = await getHardwareInfo(force);
  const sortedGpus = [...(info.gpus || [])].sort((a, b) => (b.vram_mb || 0) - (a.vram_mb || 0));
  const gpu = sortedGpus[0]?.name || '';
  const cpu = info.cpu_name || '';
  const ramGb = info.ram_gb ? Math.round(info.ram_gb) : 0;
  if (!gpu && !cpu && !ramGb) return null;

  const { machineKey, machineName } = getMachineIdentity();
  const signature = JSON.stringify({ uid: status.profile.uid, machineKey, machineName, gpu, cpu, ramGb });
  if (!force) {
    try {
      const prev = getSetting(LAST_HW_SYNC_SIG_KEY);
      if (prev === signature) {
        return { gpu, cpu, ramGb };
      }
    } catch {}
  }

  const saved = await setMyHardwareProfile({ gpu, cpu, ramGb, machineKey, machineName });
  try {
    setSetting(LAST_HW_SYNC_SIG_KEY, signature);
  } catch {}
  return saved;
}

/**
 * Sends a lightweight presence signal (only on app startup/login and app quit,
 * no continuous polling) so the Admin dashboard can see who currently has the app open.
 */
export async function sendPresenceHeartbeat(options?: {
  activeGame?: string;
  offline?: boolean;
}): Promise<void> {
  const status = getAuthStatus();
  if (!status.loggedIn || !status.profile?.uid) return;
  try {
    // Presence and daily activity share a single lifecycle request.
    const signal = options?.offline
      ? { offline: true }
      : { machineName: getMachineIdentity().machineName, activeGame: options?.activeGame?.slice(0, 120) || undefined };
    await apiFetch(
      '/api/users/me/heartbeat',
      {
        method: 'POST',
        body: JSON.stringify(signal),
      },
      true
    );
  } catch {
    // Presence is best-effort and must never interrupt app lifecycle
  }
}

export async function fetchBlockedExecutables(): Promise<string[] | null> {
  try {
    const response = await apiFetch('/api/tracker/blocked-exes', { method: 'GET' }, true);
    if (!response.ok) return null;
    const data = await response.json() as { blocked?: string[] };
    return Array.isArray(data.blocked) ? data.blocked : null;
  } catch {
    return null; // Keep the last successful list when offline.
  }
}

export async function sendCommunityNowPlaying(
  payload:
    | { playing: false }
    | {
        playing: true;
        exeName?: string;
        appVersion?: string;
        gameKey: string;
        title: string;
        steamId?: number | null;
        coverUrl?: string | null;
        bannerUrl?: string | null;
        classification?: GameClassification | null;
        startedAt?: string;
      },
): Promise<void> {
  const status = getAuthStatus();
  if (!status.loggedIn || !status.profile?.uid) return;
  try {
    await apiFetch(
      '/api/community/now-playing',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
      true
    );
  } catch {
    // Live now-playing signal is best-effort and must never interrupt gameplay
  }
}

export async function getUserDoc(uid: string): Promise<Record<string, any> | null> {
  const resp = await apiFetch(`/api/users/${encodeURIComponent(uid)}`, { method: 'GET' });
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`Không đọc được profile: ${resp.status}`);
  const user = await resp.json();
  return {
    ...user,
    hw: { gpu: user.gpu || '', cpu: user.cpu || '', ramGb: Number(user.ramGb) || 0 },
  };
}

export async function getCloudLibrary(options?: {
  since?: string;
  clientSyncEpoch?: number;
}): Promise<LibrarySyncResponse> {
  const params = new URLSearchParams();
  if (options?.since) params.set('since', options.since);
  if (options?.clientSyncEpoch !== undefined) params.set('clientSyncEpoch', String(options.clientSyncEpoch));
  const qs = params.toString();
  const resp = await apiFetch(qs ? `/api/library?${qs}` : '/api/library', { method: 'GET' }, true);
  if (!resp.ok) {
    throw new Error(`Lấy danh sách thư viện từ cloud thất bại: HTTP ${resp.status}`);
  }
  const data: LibrarySyncResponse = await resp.json();
  data.games = (data.games || []).map((g) => ({
    ...g,
    coverUrl: qualifyCloudUrl(g.coverUrl),
    bannerUrl: qualifyCloudUrl(g.bannerUrl),
  }));
  return data;
}

const SYNC_EPOCH_SETTING_KEY = 'library_sync_epoch';
const SYNC_HASH_SETTING_KEY = 'library_sync_hash';
const SYNC_LAST_AT_SETTING_KEY = 'library_last_synced_at';
const SYNC_LAST_SCOPE_SETTING_KEY = 'library_last_sync_scope';
const SYNC_ITEM_HASHES_KEY = 'library_synced_item_hashes';
const SYNC_SESSION_HASHES_KEY = 'library_synced_session_hashes';

function shortHash(value: unknown): string {
  return crypto.createHash('sha1').update(JSON.stringify(value)).digest('base64url').slice(0, 12);
}

function parseHashMap(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

let inFlightLibrarySync: Promise<LibrarySyncResult> | null = null;
let inFlightLibraryDb: ReturnType<typeof getDb> | null = null;
let inFlightLibraryUid = '';

export async function syncLibraryWithCloud(options?: LibrarySyncOptions): Promise<LibrarySyncResult> {
  const syncMode = options?.mode === 'overwrite' ? 'overwrite' : 'merge';
  if (syncMode !== 'overwrite' && inFlightLibrarySync && inFlightLibraryDb === getDb() && inFlightLibraryUid === getCurrentSession()?.user.uid) {
    return inFlightLibrarySync;
  }
  const run = runSyncLibraryWithCloud(options);
  if (syncMode !== 'overwrite') {
    inFlightLibrarySync = run;
    inFlightLibraryDb = getDb();
    inFlightLibraryUid = getCurrentSession()?.user.uid || '';
  }
  try {
    return await run;
  } finally {
    if (inFlightLibrarySync === run) {
      inFlightLibrarySync = null;
      inFlightLibraryDb = null;
      inFlightLibraryUid = '';
    }
  }
}

async function runSyncLibraryWithCloud(options?: LibrarySyncOptions): Promise<LibrarySyncResult> {
  const db = getDb();
  const sessionUid = getCurrentSession()?.user.uid || '';
  const assertContext = () => {
    assertLibraryAccount(sessionUid, db);
    if (getCurrentSession()?.user.uid !== sessionUid) throw new Error('Account changed during library sync');
  };
  assertContext();
  const syncMode = options?.mode === 'overwrite' ? 'overwrite' : 'merge';
  const localSyncEpoch = Number(getSetting(SYNC_EPOCH_SETTING_KEY) || '0') || 0;

  // 0. Scan AMD GameReport frametime logs so newly measured/imported sessions have FPS before sync
  if (canImportDeviceHistory(db)) {
    try {
      syncAmdGameReportFps(db);
    } catch {}
  }

  // 1. Sanitize local paths in DB (reset local/non-HTTP paths to NULL so canonical web covers are enriched)
  try {
    const allGames = db.prepare('SELECT id, cover_url, banner_url FROM games').all() as any[];
    for (const g of allGames) {
      let changed = false;
      let newCover = g.cover_url;
      let newBanner = g.banner_url;
      if (g.cover_url && !g.cover_url.startsWith('http://') && !g.cover_url.startsWith('https://')) {
        newCover = null;
        changed = true;
      }
      if (g.banner_url && !g.banner_url.startsWith('http://') && !g.banner_url.startsWith('https://')) {
        newBanner = null;
        changed = true;
      }
      if (changed) {
        db.prepare("UPDATE games SET cover_url = ?, banner_url = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(newCover, newBanner, g.id);
      }
    }
  } catch (err) {
    console.warn('Pre-sync local path sanitization warning:', err);
  }

  // 2. Pre-sync auto-enrichment: resolve covers for games lacking artwork before upload
  try {
    await autoEnrichAllGameCovers(db);
  } catch (err) {
    console.warn('Pre-sync autoEnrich warning:', err);
  }
  assertContext();

  const localGames = getGames();
  const deleted = getDeletedGames();

  const items: UserLibraryItem[] = [];

  for (const g of localGames) {
    if (NON_GAME_TITLE_REGEX.test((g.title || '').trim())) continue;
    // Only upload valid HTTP/HTTPS URLs to the cloud. Never upload local machine file paths!
    const isCoverHttp = g.cover_url && (g.cover_url.startsWith('http://') || g.cover_url.startsWith('https://'));
    const isBannerHttp = g.banner_url && (g.banner_url.startsWith('http://') || g.banner_url.startsWith('https://'));

    items.push({
      gameKey: computeGameKey(g),
      title: g.title,
      steamId: g.steam_id && g.steam_id > 0 ? g.steam_id : null,
      coverUrl: isCoverHttp ? g.cover_url : null,
      bannerUrl: isBannerHttp ? g.banner_url : null,
      status: g.status,
      playtimeMinutes: g.playtime_minutes || 0,
      recordedPlaytimeMinutes: g.recorded_playtime_minutes ?? g.playtime_minutes ?? 0,
      lastPlayed: g.last_played_at || null,
      completedAt: g.completed_at || null,
      userScore: g.user_rating != null ? g.user_rating : null,
      userNotes: g.notes || null,
      isDeleted: false,
      clientUpdatedAt: toUtcIso(g.updated_at),
    });
  }

  // Collect real play sessions (exclude 'manual' audit rows and active/zero-duration rows)
  const sessionsPayload: CloudSessionItem[] = [];
  const gameKeyById = new Map<number, string>();
  for (const g of localGames) {
    if (NON_GAME_TITLE_REGEX.test((g.title || '').trim())) continue;
    gameKeyById.set(g.id, computeGameKey(g));
  }
  try {
    const localSessions = db
      .prepare(`
        SELECT game_id, source, start_time, end_time, duration_minutes
        FROM sessions
        WHERE is_running = 0
          AND duration_minutes > 0
          AND COALESCE(source, '') != 'manual'
          AND start_time IS NOT NULL
        ORDER BY start_time DESC
        LIMIT 5000
      `)
      .all() as any[];
    for (const s of localSessions) {
      const gKey = gameKeyById.get(Number(s.game_id));
      if (!gKey) continue;
      sessionsPayload.push({
        gameKey: gKey,
        source: String(s.source || 'tracker'),
        startTime: String(s.start_time),
        endTime: s.end_time ? String(s.end_time) : null,
        durationMinutes: Math.max(0, Number(s.duration_minutes) || 0),
      });
    }
  } catch (err) {
    console.warn('Session export warning:', err);
  }

  const deletedTitles = new Set<string>();
  const deletedKeys = new Set<string>();
  const deletedSteamIds = new Set<number>();

  for (const d of deleted) {
    if (d.title) {
      const normT = d.title.toLowerCase().trim();
      deletedTitles.add(normT);
      const titleKey = `t_${normalizeForMatch(d.title)}`;
      deletedKeys.add(titleKey);

      const deletedIso = toUtcIso(d.deleted_at) || new Date().toISOString();
      items.push({
        gameKey: titleKey,
        title: d.title,
        status: 'backlog',
        playtimeMinutes: 0,
        isDeleted: true,
        clientUpdatedAt: deletedIso,
      });
    }

    if (d.steam_id && d.steam_id > 0) {
      const steamKey = String(d.steam_id);
      const deletedIso = toUtcIso(d.deleted_at) || new Date().toISOString();
      deletedSteamIds.add(d.steam_id);
      deletedKeys.add(steamKey);
      deletedKeys.add(`s_${d.steam_id}`);
      items.push({
        gameKey: steamKey,
        title: d.title,
        steamId: d.steam_id,
        status: 'backlog',
        playtimeMinutes: 0,
        isDeleted: true,
        clientUpdatedAt: deletedIso,
      });
    }

    if (d.game_key && !deletedKeys.has(d.game_key)) {
      const deletedIso = toUtcIso(d.deleted_at) || new Date().toISOString();
      deletedKeys.add(d.game_key);
      items.push({
        gameKey: d.game_key,
        title: d.title,
        steamId: d.steam_id && d.steam_id > 0 ? d.steam_id : null,
        status: 'backlog',
        playtimeMinutes: 0,
        isDeleted: true,
        clientUpdatedAt: deletedIso,
      });
    }
  }

  const workerBase = getWorkerBaseUrl();
  const hashItems = items.map((it) => ({
    ...it,
    clientUpdatedAt: it.isDeleted ? '' : it.clientUpdatedAt,
  }));
  const payloadFingerprint = sessionUid
    ? crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            uid: sessionUid,
            workerBase,
            localSyncEpoch,
            items: hashItems,
            sessions: sessionsPayload,
          })
        )
        .digest('hex')
    : '';
  const skipPostUpload =
    syncMode !== 'overwrite' &&
    Boolean(payloadFingerprint) &&
    payloadFingerprint === (getSetting(SYNC_HASH_SETTING_KEY) || '');

  const currentSyncScope = `${sessionUid}|${workerBase}`;
  const lastSyncScope = getSetting(SYNC_LAST_SCOPE_SETTING_KEY) || '';
  const sameScope = lastSyncScope === currentSyncScope;
  const rawLastSyncedAt = sameScope ? (getSetting(SYNC_LAST_AT_SETTING_KEY) || '') : '';
  const prevItemHashes = sameScope ? parseHashMap(getSetting(SYNC_ITEM_HASHES_KEY)) : {};
  const prevSessionHashes = sameScope ? parseHashMap(getSetting(SYNC_SESSION_HASHES_KEY)) : {};
  const hasPrevSnapshot = sameScope && Boolean(rawLastSyncedAt) && Object.keys(prevItemHashes).length > 0;
  const canDelta = syncMode !== 'overwrite' && hasPrevSnapshot;

  const nextItemHashes: Record<string, string> = {};
  for (const it of items) {
    nextItemHashes[it.gameKey] = shortHash({
      ...it,
      clientUpdatedAt: it.isDeleted ? '' : it.clientUpdatedAt,
    });
  }
  const nextSessionHashes: Record<string, string> = {};
  for (const s of sessionsPayload) {
    const sKey = `${s.gameKey}\0${s.source}\0${s.startTime}`;
    nextSessionHashes[sKey] = `${s.endTime || ''}|${s.durationMinutes}`;
  }

  let itemsToPush = items;
  let sessionsToPush = sessionsPayload;
  if (canDelta) {
    itemsToPush = items.filter((it) => prevItemHashes[it.gameKey] !== nextItemHashes[it.gameKey]);
    sessionsToPush = sessionsPayload.filter((s) => {
      const sKey = `${s.gameKey}\0${s.source}\0${s.startTime}`;
      return prevSessionHashes[sKey] !== nextSessionHashes[sKey];
    });
  }

  let result: LibrarySyncResponse;
  let pushedCount = 0;

  if (skipPostUpload) {
    result = await getCloudLibrary(
      canDelta ? { since: rawLastSyncedAt, clientSyncEpoch: localSyncEpoch } : undefined
    );
  } else {
    const resp = await apiFetch(
      '/api/library/sync',
      {
        method: 'POST',
        body: JSON.stringify({
          mode: syncMode,
          delta: canDelta,
          ...(canDelta ? { since: rawLastSyncedAt } : {}),
          clientSyncEpoch: localSyncEpoch,
          items: itemsToPush,
          sessions: sessionsToPush,
        }),
      },
      true
    );

    if (!resp.ok) {
      throw new Error(`Đồng bộ thư viện game thất bại: HTTP ${resp.status}`);
    }

    result = await resp.json();
    pushedCount = itemsToPush.length;
  }

  assertContext();
  const serverSyncEpoch = Number(result.syncEpoch) || 0;
  const isAuthoritativePull =
    Boolean(result.authoritativePull) ||
    (syncMode !== 'overwrite' && serverSyncEpoch > localSyncEpoch);

  let pulled = 0;
  let updated = 0;
  const matchedLocalGameIds = new Set<number>();

  for (const remote of result.games) {
    if (remote.isDeleted) {
      const rTitle = String(remote.title || '').trim();
      const rSteamId = remote.steamId && remote.steamId > 0 ? remote.steamId : null;
      const rKey = remote.gameKey || (rSteamId ? String(rSteamId) : (rTitle ? `t_${normalizeForMatch(rTitle)}` : null));
      const row = rSteamId
        ? (db.prepare('SELECT id, steam_id, updated_at FROM games WHERE steam_id = ?').get(rSteamId) as any)
        : (rTitle ? getGameByTitle(rTitle) : null);
      const isNonSteamTombstoneForSteamGame =
        (!remote.steamId || remote.steamId <= 0) &&
        row?.steam_id != null &&
        Number(row.steam_id) > 0;
      const remoteMs = parseTimestampMs(remote.clientUpdatedAt);
      const localMs = row ? parseTimestampMs(row.updated_at) : NaN;
      const remoteSupersedesLocal =
        !row || !Number.isFinite(remoteMs) || !Number.isFinite(localMs) || remoteMs >= localMs;

      if (result.delta && row && !isNonSteamTombstoneForSteamGame && remoteSupersedesLocal) {
        db.prepare('DELETE FROM games WHERE id = ?').run(row.id);
        updated++;
      }

      // Persist Cloud tombstones locally on both full and delta pulls so local
      // scanners / AMD importer never resurrect games deleted on Cloud.
      if (rTitle && !isNonSteamTombstoneForSteamGame && remoteSupersedesLocal) {
        try {
          db.prepare(
            `INSERT INTO deleted_games (title, steam_id, game_key, deleted_at)
             VALUES (?, ?, ?, COALESCE(?, datetime('now', 'localtime')))
             ON CONFLICT(title) DO UPDATE SET
               steam_id = COALESCE(excluded.steam_id, deleted_games.steam_id),
               game_key = COALESCE(excluded.game_key, deleted_games.game_key)`
          ).run(rTitle, rSteamId, rKey, remote.clientUpdatedAt || null);
        } catch {}
      }
      continue;
    }
    if (NON_GAME_TITLE_REGEX.test((remote.title || '').trim())) continue;

    const rTitleNorm = (remote.title || '').toLowerCase().trim();
    const rKey = remote.gameKey || (remote.steamId ? `s_${remote.steamId}` : `t_${normalizeForMatch(remote.title)}`);
    const isLocallyDeleted =
      deletedTitles.has(rTitleNorm) ||
      deletedKeys.has(rKey) ||
      (remote.steamId != null && remote.steamId > 0 && deletedSteamIds.has(remote.steamId));

    if (isLocallyDeleted) {
      // User explicitly deleted this game locally! NEVER pull or recreate it!
      const row = remote.steamId && remote.steamId > 0
        ? (db.prepare('SELECT id FROM games WHERE steam_id = ?').get(remote.steamId) as any)
        : (getGameByTitle(remote.title));
      if (row) {
        db.prepare('DELETE FROM games WHERE id = ?').run(row.id);
      }
      continue;
    }

    // Validate remote cover/banner: qualify relative /api/images/... paths first
    const qualifiedRemoteCover = qualifyCloudUrl(remote.coverUrl);
    const isRemoteCoverValid = qualifiedRemoteCover && (
      qualifiedRemoteCover.startsWith('http://') ||
      qualifiedRemoteCover.startsWith('https://')
    );
    const validRemoteCover = isRemoteCoverValid ? qualifiedRemoteCover : null;

    const qualifiedRemoteBanner = qualifyCloudUrl(remote.bannerUrl);
    const isRemoteBannerValid = qualifiedRemoteBanner && (
      qualifiedRemoteBanner.startsWith('http://') ||
      qualifiedRemoteBanner.startsWith('https://')
    );
    const validRemoteBanner = isRemoteBannerValid ? qualifiedRemoteBanner : null;

    const isKnownNonSteam = Boolean(findNonSteamIdentityByTitle(remote.title || ''));
    const remoteBadSid = remote.steamId && remote.steamId > 0 ? String(remote.steamId) : '';
    const isStaleSteamCover = (url: string | null) =>
      Boolean(
        isKnownNonSteam &&
        url &&
        remoteBadSid &&
        (url.includes(`cover_${remoteBadSid}_`) || url.includes(`/apps/${remoteBadSid}/`))
      );
    const effectiveRemoteCover = isStaleSteamCover(validRemoteCover) ? null : validRemoteCover;
    const effectiveRemoteBanner = isStaleSteamCover(validRemoteBanner) ? null : validRemoteBanner;

    // Check if game exists locally by steam_id or title
    let existing: Game | null = null;
    if (!isKnownNonSteam && remote.steamId && remote.steamId > 0) {
      const row = db.prepare('SELECT * FROM games WHERE steam_id = ?').get(remote.steamId) as any;
      if (row) existing = row;
    }
    if (!existing) {
      existing = getGameByTitle(remote.title);
    }

    const remoteClassification =
      remote.classification === 'online' ||
      remote.classification === 'hybrid' ||
      remote.classification === 'offline' ||
      remote.classification === 'unknown'
        ? remote.classification
        : null;

    if (!existing) {
      // Game exists on cloud (from another machine) but not locally
      const created = createGame({
        title: remote.title,
        status: remote.status,
        playtime_minutes: remote.playtimeMinutes,
        recorded_playtime_minutes: remote.recordedPlaytimeMinutes ?? remote.playtimeMinutes,
        cover_url: effectiveRemoteCover,
        banner_url: effectiveRemoteBanner,
        steam_id: isKnownNonSteam ? -1 : remote.steamId || -1,
        user_rating: remote.userScore,
        notes: remote.userNotes,
        completed_at: remote.completedAt || null,
        classification: remoteClassification,
        media_folder: remote.title.replace(/[<>:"/\\|?*]/g, '').trim() || 'Unknown_Game',
      });
      matchedLocalGameIds.add(created.id);
      pulled++;
    } else {
      matchedLocalGameIds.add(existing.id);
      // Game exists locally: reconcile status, playtime, covers
      const patch: Partial<Game> = {};
      let needsUpdate = false;
      const existingNonSteam = isKnownNonSteam || Boolean(findNonSteamIdentityByTitle(existing.title || ''));
      if (existingNonSteam && existing.steam_id && existing.steam_id > 0) {
        patch.steam_id = -1;
        needsUpdate = true;
      }
      if (remoteClassification && remoteClassification !== (existing.classification || null)) {
        patch.classification = remoteClassification;
        needsUpdate = true;
      }
      const remoteMs = parseTimestampMs(remote.clientUpdatedAt);
      const localMs = parseTimestampMs(existing.updated_at);
      const remoteIsNewer = Number.isFinite(remoteMs) && Number.isFinite(localMs) && remoteMs > localMs;
      const localRecorded = existing.recorded_playtime_minutes ?? existing.playtime_minutes ?? 0;
      const remoteRecorded = Math.max(0, Math.min(remote.playtimeMinutes || 0,
        remote.recordedPlaytimeMinutes ?? localRecorded));

      if (isAuthoritativePull) {
        if (remote.status !== existing.status) {
          patch.status = remote.status;
          needsUpdate = true;
        }
        if ((remote.playtimeMinutes || 0) !== (existing.playtime_minutes || 0)) {
          patch.playtime_minutes = remote.playtimeMinutes || 0;
          patch.recorded_playtime_minutes = remoteRecorded;
          needsUpdate = true;
        }
        if (remoteRecorded !== localRecorded) {
          patch.recorded_playtime_minutes = remoteRecorded;
          needsUpdate = true;
        }
        if (effectiveRemoteCover && effectiveRemoteCover !== existing.cover_url) {
          patch.cover_url = effectiveRemoteCover;
          needsUpdate = true;
        }
        if (effectiveRemoteBanner && effectiveRemoteBanner !== existing.banner_url) {
          patch.banner_url = effectiveRemoteBanner;
          needsUpdate = true;
        }
        if ((remote.userScore ?? null) !== (existing.user_rating ?? null)) {
          patch.user_rating = remote.userScore ?? null;
          needsUpdate = true;
        }
        if ((remote.userNotes ?? null) !== (existing.notes ?? null)) {
          patch.notes = remote.userNotes ?? null;
          needsUpdate = true;
        }
        if (!existingNonSteam && remote.steamId && remote.steamId > 0 && remote.steamId !== existing.steam_id) {
          patch.steam_id = remote.steamId;
          needsUpdate = true;
        }
        if ((remote.completedAt ?? null) !== (existing.completed_at ?? null)) {
          patch.completed_at = remote.completedAt ?? null;
          needsUpdate = true;
        }
      } else {
        // Completed status rule: if remote or local is completed, it stays completed!
        if (remote.status === 'completed' && existing.status !== 'completed') {
          patch.status = 'completed';
          needsUpdate = true;
        } else if (remote.status !== existing.status && remoteIsNewer) {
          patch.status = remote.status;
          needsUpdate = true;
        }

        // Recorded progress is monotonic. Manual time is a separate component
        // chosen by the latest edit, so removing manual hours survives sync.
        const mergedRecorded = Math.max(localRecorded, remoteRecorded);
        const localManual = Math.max(0, existing.playtime_minutes - localRecorded);
        const remoteManual = Math.max(0, remote.playtimeMinutes - remoteRecorded);
        const mergedTotal = remote.recordedPlaytimeMinutes === undefined
          ? Math.max(existing.playtime_minutes, remote.playtimeMinutes)
          : mergedRecorded + (remoteIsNewer ? remoteManual : localManual);
        if (mergedTotal !== existing.playtime_minutes || mergedRecorded !== localRecorded) {
          patch.playtime_minutes = mergedTotal;
          patch.recorded_playtime_minutes = mergedRecorded;
          needsUpdate = true;
        }

        // Covers & metadata enrichment from cloud:
        // Master catalog (game_covers) or permanent /api/images/ URLs override stale/broken local covers
        const hasMasterCover = Boolean((remote as any).masterCoverUpdatedAt);
        const isCloudHostedCover = Boolean(effectiveRemoteCover && effectiveRemoteCover.includes('/api/images/'));
        if (
          effectiveRemoteCover &&
          effectiveRemoteCover !== existing.cover_url &&
          (!existing.cover_url || hasMasterCover || isCloudHostedCover)
        ) {
          patch.cover_url = effectiveRemoteCover;
          needsUpdate = true;
        }
        const isCloudHostedBanner = Boolean(effectiveRemoteBanner && effectiveRemoteBanner.includes('/api/images/'));
        if (
          effectiveRemoteBanner &&
          effectiveRemoteBanner !== existing.banner_url &&
          (!existing.banner_url || hasMasterCover || isCloudHostedBanner)
        ) {
          patch.banner_url = effectiveRemoteBanner;
          needsUpdate = true;
        }
        if (existing.user_rating == null && remote.userScore != null) {
          patch.user_rating = remote.userScore;
          needsUpdate = true;
        }
        if (!existing.notes && remote.userNotes) {
          patch.notes = remote.userNotes;
          needsUpdate = true;
        }
        if (!existingNonSteam && (!existing.steam_id || existing.steam_id <= 0) && remote.steamId && remote.steamId > 0) {
          patch.steam_id = remote.steamId;
          needsUpdate = true;
        }
        if (remote.completedAt && remote.completedAt !== existing.completed_at) {
          if (!existing.completed_at || remoteIsNewer) {
            patch.completed_at = remote.completedAt;
            needsUpdate = true;
          }
        }
      }

      if (needsUpdate) {
        updateGame(existing.id, patch);
        updated++;
      }
    }
  }

  // In authoritative pull mode, remove stale local games that do not exist in Cloud snapshot
  if (isAuthoritativePull) {
    try {
      const currentLocal = getGames();
      for (const g of currentLocal) {
        if (!matchedLocalGameIds.has(g.id)) {
          db.prepare('DELETE FROM games WHERE id = ?').run(g.id);
        }
      }
    } catch (err) {
      console.warn('Authoritative pull stale game cleanup warning:', err);
    }
  }

  // 2.5 Pull & merge remote play sessions (so monthly Timeline & playtime stay 100% synced across machines)
  if (Array.isArray(result.sessions) && (result.sessions.length > 0 || isAuthoritativePull)) {
    try {
      if (isAuthoritativePull) {
        db.prepare('DELETE FROM sessions').run();
        // Cloud intentionally excludes manual audit rows. Recreate the local
        // offset after replacing sessions so the next real session continues
        // counting with exactly the restored total/recorded split.
        db.prepare(`INSERT INTO sessions
          (game_id, start_time, end_time, duration_minutes, is_running, source)
          SELECT id, datetime('now', 'localtime'), datetime('now', 'localtime'),
            manual_playtime_minutes, 0, 'manual'
          FROM games WHERE manual_playtime_minutes > 0`).run();
      }
      const refreshedGames = getGames();
      const idByKey = new Map<string, number>();
      for (const g of refreshedGames) {
        idByKey.set(computeGameKey(g), g.id);
        idByKey.set(canonicalNonSteamGameKeyFromTitle(g.title), g.id);
        if (g.steam_id && g.steam_id > 0) {
          idByKey.set(String(g.steam_id), g.id);
          idByKey.set(`s_${g.steam_id}`, g.id);
        }
        idByKey.set(`t_${normalizeForMatch(g.title)}`, g.id);
      }

      const existsStmt = db.prepare(
        'SELECT 1 FROM sessions WHERE game_id = ? AND source = ? AND start_time = ?'
      );
      const insertSessionStmt = db.prepare(`
        INSERT INTO sessions (game_id, start_time, end_time, duration_minutes, is_running, source)
        VALUES (?, ?, ?, ?, 0, ?)
      `);
      const touchedIds = new Set<number>();

      for (const rs of result.sessions) {
        if (!rs || rs.source === 'manual' || !rs.startTime || (rs.durationMinutes || 0) <= 0) continue;
        const localGameId = idByKey.get(rs.gameKey);
        if (!localGameId) continue;
        const source = rs.source || 'tracker';
        const found = existsStmt.get(localGameId, source, rs.startTime);
        if (!found) {
          insertSessionStmt.run(
            localGameId,
            rs.startTime,
            rs.endTime || rs.startTime,
            Math.max(1, Math.floor(rs.durationMinutes)),
            source
          );
          touchedIds.add(localGameId);
        }
      }

      if (touchedIds.size > 0 && !isAuthoritativePull) {
        recalculatePlaytime(db, [...touchedIds]);
      }
    } catch (err) {
      console.warn('Remote session merge warning:', err);
    }
  }

  // 3. Post-sync auto-enrichment: only needed if we pulled new games missing covers
  if (pulled > 0 && result.games.some((g) => !g.isDeleted && !g.coverUrl)) {
    try {
      await autoEnrichAllGameCovers(db);
    } catch (err) {
      console.warn('Post-sync autoEnrich warning:', err);
    }
  }

  assertContext();
  await syncLocalReviews();
  assertContext();
  try {
    await syncLocalPerformanceToCommunity({ maxUploads: 15 });
  } catch (err) {
    console.warn('Auto performance sync warning:', err);
  }
  assertContext();

  if (serverSyncEpoch > 0) {
    setSetting(SYNC_EPOCH_SETTING_KEY, String(serverSyncEpoch));
  }
  if (result.syncedAt) {
    setSetting(SYNC_LAST_AT_SETTING_KEY, result.syncedAt);
    setSetting(SYNC_LAST_SCOPE_SETTING_KEY, currentSyncScope);
    setSetting(SYNC_ITEM_HASHES_KEY, JSON.stringify(nextItemHashes));
    setSetting(SYNC_SESSION_HASHES_KEY, JSON.stringify(nextSessionHashes));
  }
  if (!skipPostUpload && !isAuthoritativePull && pulled === 0 && updated === 0 && payloadFingerprint) {
    setSetting(SYNC_HASH_SETTING_KEY, payloadFingerprint);
  }

  let completedCount = result.stats.completed;
  let totalCount = result.stats.total;
  if (result.delta) {
    const localSnapshot = getGames();
    totalCount = localSnapshot.length;
    completedCount = localSnapshot.filter((g) => g.status === 'completed').length;
  }

  return {
    pushed: pushedCount,
    pulled,
    updated,
    completedCount,
    totalCount,
    timestamp: result.syncedAt,
    stats: result.stats,
    syncEpoch: serverSyncEpoch,
    authoritativePull: isAuthoritativePull,
  };
}

const PERF_SYNC_HASHES_KEY = 'perf_sync_hashes';

function computePerformanceSignature(report: {
  gameKey: string;
  completionStatus: string;
  fpsAverage: number;
  fpsLow?: number | null;
  samples: number;
  measuredAt: string;
  cpu: string;
  gpu: string;
  ramGb: number;
  graphics: {
    width: number | null;
    height: number | null;
    preset: string;
    upscaling?: string;
    frameGeneration?: string;
    rayTracing?: string;
    gameVersion?: string;
    details?: Record<string, string>;
    configFiles?: Array<{ fileName: string; size: number }>;
  };
}): string {
  const detailsKey = report.graphics.details
    ? Object.entries(report.graphics.details)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join(';')
    : '';
  const filesKey = report.graphics.configFiles
    ? report.graphics.configFiles.map((f) => `${f.fileName}:${f.size}`).join(',')
    : '';
  return [
    'v3',
    report.gameKey,
    report.completionStatus,
    report.fpsAverage,
    report.fpsLow ?? '',
    report.samples,
    report.measuredAt,
    report.cpu,
    report.gpu,
    report.ramGb,
    report.graphics.width ?? '',
    report.graphics.height ?? '',
    report.graphics.preset || '',
    report.graphics.upscaling || '',
    report.graphics.frameGeneration || '',
    report.graphics.rayTracing || '',
    report.graphics.gameVersion || '',
    detailsKey,
    filesKey,
  ].join('|');
}

/**
 * Automatically selects the best measured FPS session for local games and
 * syncs changed reports to the Community Hub without manual user entry.
 */
export async function syncLocalPerformanceToCommunity(options?: {
  gameIds?: number[];
  preferredSessionId?: number;
  maxUploads?: number;
  force?: boolean;
}): Promise<{ synced: number; skipped?: boolean }> {
  const uid = getCurrentSession()?.user.uid;
  if (!uid) return { synced: 0, skipped: true };
  const db = getDb();
  assertLibraryAccount(uid, db);

  if (!options?.force && !loadAppSettings(db).fpsAutoShareEnabled) {
    return { synced: 0, skipped: true };
  }

  let targetGameIds = options?.gameIds;
  if (!targetGameIds || targetGameIds.length === 0) {
    const rows = db
      .prepare(`
        SELECT s.game_id
        FROM sessions s
        WHERE s.is_running = 0 AND s.fps_avg > 0 AND s.fps_samples >= 10
        GROUP BY s.game_id
        ORDER BY MAX(s.start_time) DESC
        LIMIT 100
      `)
      .all() as Array<{ game_id: number }>;
    targetGameIds = rows.map((r) => Number(r.game_id)).filter((id) => Number.isFinite(id) && id > 0);
  }

  if (targetGameIds.length === 0) return { synced: 0 };

  let hashes: Record<string, string> = {};
  try {
    const raw = getSetting(PERF_SYNC_HASHES_KEY, db);
    if (raw) hashes = JSON.parse(raw) || {};
  } catch {
    hashes = {};
  }

  const maxUploads = Math.max(1, options?.maxUploads ?? 15);
  let synced = 0;

  for (const gameId of targetGameIds) {
    if (synced >= maxUploads) break;
    if (getCurrentSession()?.user.uid !== uid || getDb() !== db) break;

    await discoverGameConfigsAsync(gameId).catch(() => null);
    const built = await buildAutoCommunityPerformanceReport(gameId, options?.preferredSessionId);
    if (!built) continue;

    const { sessionId: _sid, ...report } = built;
    const signature = computePerformanceSignature(report);
    if (!options?.force && hashes[report.gameKey] === signature) continue;

    const resp = await apiFetch(
      `/api/community/games/${encodeURIComponent(report.gameKey)}/performance`,
      {
        method: 'POST',
        body: JSON.stringify(report),
      },
      true,
    );

    if (resp.status === 429) {
      // Rate-limited by Worker (5 reports / 300s) — stop gracefully and retry on next sync
      break;
    }
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      console.warn(`[performance] Sync failed for ${report.gameKey}: ${resp.status} ${errText.slice(0, 160)}`);
      continue;
    }

    hashes[report.gameKey] = signature;
    synced++;
    try {
      setSetting(PERF_SYNC_HASHES_KEY, JSON.stringify(hashes), db);
    } catch {}
  }

  return { synced };
}

/**
 * Scans AMD GameReport FPS if available and syncs a single game's
 * auto-selected FPS session to its Community Hub page.
 */
export async function syncSingleGamePerformanceToCommunity(
  gameId: number,
  preferredSessionId?: number,
): Promise<{ synced: number; skipped?: boolean }> {
  const db = getDb();
  if (canImportDeviceHistory(db)) {
    try {
      syncAmdGameReportFps(db);
    } catch {}
  }
  return syncLocalPerformanceToCommunity({
    gameIds: [gameId],
    preferredSessionId,
    maxUploads: 1,
  });
}
function isAllowedSignedPatchUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}


export async function fetchPoe2PatchManifest(): Promise<Poe2PatchManifest | null> {
  try {
    const uid = getCurrentSession()?.user.uid;
    if (!uid) return null;

    const res = await apiFetch(
      '/api/patches/poe2/catalog',
      {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      },
      true,
    );
    if (!res.ok) return null;

    const versions = parsePoe2Catalog((await res.json() as { versions?: unknown }).versions);
    if (!versions) return null;
    return {
      versions,
      latest: versions[versions.length - 1],
      knownPatched: versions.map(v => v.patched),
      knownBundles: versions.map(v => v.bundle),
    };
  } catch {
    return null;
  }
}

/** Only the main process receives the authenticated patch bytes. */
export async function loadPoe2Patch(
  ver: Poe2PatchVersion,
  onProgress?: (progress: Poe2PatchProgress) => void,
): Promise<Buffer> {
  const uid = getCurrentSession()?.user.uid;
  if (!uid) throw Error('Đăng nhập GameVault trước khi cài Việt hóa.');

  const endpoint =
    typeof ver.endpoint === 'string' && ver.endpoint.startsWith('/api/patches/poe2/')
      ? ver.endpoint
      : ver.id === 'v1'
        ? '/api/patches/poe2/27404403'
        : '/api/patches/poe2/27404403/v2';
  const expectedSize = ver.payloadSize;

  const res = await apiFetch(endpoint, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  }, true);
  if (res.status === 401 || res.status === 403) throw Error('Vui lòng đăng nhập lại GameVault.');
  if (res.status === 429) throw Error('Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.');
  if (res.status === 503) throw Error('Máy chủ gói Việt hóa đang bảo trì hoặc chưa sẵn sàng. Vui lòng thử lại sau.');
  if (!res.ok) throw Error('Chưa tải được bản dịch. Vui lòng thử lại sau (' + res.status + ').');

  let meta: { url?: unknown; size?: unknown };
  try {
    meta = await res.json();
  } catch {
    throw Error('Phản hồi từ máy chủ bản dịch không hợp lệ.');
  }
  if (meta?.size !== expectedSize || typeof meta?.url !== 'string' || !isAllowedSignedPatchUrl(meta.url)) {
    throw Error('Nguồn tải bản dịch không hợp lệ.');
  }
  if (getCurrentSession()?.user.uid !== uid) throw Error('Tài khoản đã thay đổi.');

  const httpFetch = await fetchImpl();
  const dlRes = await httpFetch(meta.url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(300000),
  });
  if (!dlRes.ok) throw Error('Không tải được dữ liệu bản dịch (' + dlRes.status + '). Hãy thử lại.');

  const contentLengthHeader = dlRes.headers.get('content-length');
  if (contentLengthHeader !== null && Number(contentLengthHeader) !== expectedSize) {
    throw Error('Dung lượng bản dịch không khớp.');
  }

  let buf: Buffer;
  if (dlRes.body && typeof dlRes.body.getReader === 'function') {
    const reader = dlRes.body.getReader();
    const chunks: Buffer[] = [];
    let loaded = 0;
    let lastPercent = -1;
    onProgress?.({ stage: 'downloading', loaded: 0, total: expectedSize, percent: 0 });
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      loaded += value.byteLength;
      if (loaded > expectedSize) {
        await reader.cancel().catch(() => {});
        throw Error('Dung lượng bản dịch vượt mức dự kiến.');
      }
      chunks.push(Buffer.from(value));
      const percent = Math.min(100, Math.floor((loaded / expectedSize) * 100));
      if (percent > lastPercent || loaded === expectedSize) {
        lastPercent = percent;
        onProgress?.({ stage: 'downloading', loaded, total: expectedSize, percent });
      }
    }
    buf = Buffer.concat(chunks);
  } else {
    onProgress?.({ stage: 'downloading', loaded: 0, total: expectedSize, percent: 0 });
    buf = Buffer.from(await dlRes.arrayBuffer());
    onProgress?.({ stage: 'downloading', loaded: buf.length, total: expectedSize, percent: 100 });
  }

  if (buf.length !== expectedSize) throw Error('Tải chưa đủ dữ liệu. Hãy thử lại.');
  if (getCurrentSession()?.user.uid !== uid) throw Error('Tài khoản đã thay đổi.');
  onProgress?.({ stage: 'verifying', loaded: expectedSize, total: expectedSize, percent: 100 });
  return buf;
}

export async function fetchAccountBanStatus(): Promise<import('../shared/types.js').AccountBanStatus | null> {
  const session = getCurrentSession();
  if (!session) return null;
  try {
    const res = await apiFetch('/api/account/ban-status', { method: 'GET' }, true);
    if (!res.ok) return null;
    return (await res.json()) as import('../shared/types.js').AccountBanStatus;
  } catch {
    return null;
  }
}

export async function reportPubgViolation(payload: {
  exeName: string;
  title?: string;
}): Promise<import('../shared/types.js').AccountBanStatus | null> {
  const session = getCurrentSession();
  if (!session) return null;
  try {
    const res = await apiFetch(
      '/api/account/ban/pubg',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      true,
    );
    if (!res.ok) return null;
    return (await res.json()) as import('../shared/types.js').AccountBanStatus;
  } catch {
    return null;
  }
}

export async function submitUnbanAppeal(
  message: string,
): Promise<{ ok: boolean; status?: import('../shared/types.js').AccountBanStatus; error?: string }> {
  const session = getCurrentSession();
  if (!session) return { ok: false, error: 'Chưa đăng nhập.' };
  try {
    const res = await apiFetch(
      '/api/account/unban-appeal',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      },
      true,
    );
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) {
      return { ok: false, error: data?.error || `Lỗi máy chủ (${res.status}).` };
    }
    return { ok: true, status: data as import('../shared/types.js').AccountBanStatus };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối.' };
  }
}
