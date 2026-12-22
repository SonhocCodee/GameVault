import type {
  RouteHandler,
  Env,
  UserLibraryItem,
  CloudSessionItem,
  GameLibraryStatus,
  LibrarySyncStats,
  LibrarySyncResponse,
} from '../types.ts';
import { authenticate } from '../auth.ts';
import { jsonResponse, errorResponse, PayloadTooLargeError, readJsonBody } from '../utils.ts';
import { ensureProfile, refreshSharedLibrary } from '../community-common.ts';
import { checkRateLimit } from '../request-limits.ts';
import {
  clampPlaytimeMinutes,
  normalizePlaytimeTotal,
} from '../../../src/shared/playtime.ts';
import { isNonGameEntry, isNonGameKey } from '../../../src/shared/non-game-filter.ts';
import { isBannedPubgGame } from '../../../src/shared/banned-games.ts';
import { isAccountBanned } from '../account-bans.ts';
import { getBlockedGameKeysForList } from '../blocked-games.ts';
import {
  canonicalGameKey,
  canonicalNonSteamGameKey,
  canonicalNonSteamGameKeySql,
  canonicalNonSteamGameTitle,
  isValidSteamId,
  normalizeTitleForDedup,
} from '../../../src/shared/game-identity.ts';

const VALID_STATUSES = new Set<GameLibraryStatus>([
  'playing',
  'completed',
  'paused',
  'dropped',
  'backlog',
]);

const VALID_CLASSIFICATIONS = new Set<'online' | 'hybrid' | 'offline' | 'unknown'>([
  'online',
  'hybrid',
  'offline',
  'unknown',
]);

function mapRowToItem(row: any): UserLibraryItem {
  return {
    gameKey: row.game_key,
    title: row.title,
    steamId: row.steam_id != null ? Number(row.steam_id) : null,
    coverUrl: row.cover_url || null,
    bannerUrl: row.banner_url || null,
    status: VALID_STATUSES.has(row.status) ? row.status : 'backlog',
    playtimeMinutes: Number(row.playtime_minutes) || 0,
    recordedPlaytimeMinutes: Number(row.recorded_playtime_minutes) || 0,
    lastPlayed: row.last_played || null,
    completedAt: row.completed_at || null,
    userScore: row.user_score != null ? Number(row.user_score) : null,
    userNotes: row.user_notes || null,
    classification: VALID_CLASSIFICATIONS.has(row.classification) ? row.classification : null,
    isDeleted: Boolean(row.is_deleted),
    clientUpdatedAt: row.client_updated_at,
    serverUpdatedAt: row.server_updated_at,
    masterCoverUpdatedAt: row.master_cover_updated_at || null,
  };
}

function computeStats(items: UserLibraryItem[]): LibrarySyncStats {
  let completed = 0;
  let playing = 0;
  let backlog = 0;
  let paused = 0;
  let dropped = 0;
  let totalPlaytimeMinutes = 0;
  let recordedMinutes = 0;

  for (const item of items) {
    totalPlaytimeMinutes += item.playtimeMinutes;
    recordedMinutes += item.recordedPlaytimeMinutes;
    switch (item.status) {
      case 'completed':
        completed++;
        break;
      case 'playing':
        playing++;
        break;
      case 'paused':
        paused++;
        break;
      case 'dropped':
        dropped++;
        break;
      case 'backlog':
      default:
        backlog++;
        break;
    }
  }

  return {
    total: items.length,
    completed,
    playing,
    backlog,
    paused,
    dropped,
    totalPlaytimeMinutes,
    recordedMinutes,
  };
}

function isValidStoredCoverUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('/api/images/');
}

function normalizeSinceTimestamp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().replace('T', ' ').slice(0, 19);
}

async function getUserSyncState(
  env: Env,
  uid: string
): Promise<{ syncEpoch: number; updatedAt: string | null }> {
  try {
    const row = await env.DB.prepare('SELECT sync_epoch, updated_at FROM user_sync_state WHERE uid = ?')
      .bind(uid)
      .first<any>();
    return {
      syncEpoch: Number(row?.sync_epoch) || 0,
      updatedAt: typeof row?.updated_at === 'string' && row.updated_at.trim() ? row.updated_at.trim() : null,
    };
  } catch {
    return { syncEpoch: 0, updatedAt: null };
  }
}

async function getUserSyncEpoch(env: Env, uid: string): Promise<number> {
  const state = await getUserSyncState(env, uid);
  return state.syncEpoch;
}

async function touchUserSyncState(env: Env, uid: string): Promise<void> {
  try {
    await env.DB.prepare(`
      INSERT INTO user_sync_state (uid, sync_epoch, updated_at)
      VALUES (?, 0, datetime('now'))
      ON CONFLICT(uid) DO UPDATE SET
        updated_at = datetime('now')
    `).bind(uid).run();
  } catch {
    // Graceful fallback if user_sync_state is not yet migrated in an isolated test DB
  }
}

async function bumpUserSyncEpoch(env: Env, uid: string): Promise<number> {
  try {
    await env.DB.prepare(`
      INSERT INTO user_sync_state (uid, sync_epoch, updated_at)
      VALUES (?, 1, datetime('now'))
      ON CONFLICT(uid) DO UPDATE SET
        sync_epoch = user_sync_state.sync_epoch + 1,
        updated_at = datetime('now')
    `).bind(uid).run();
    return await getUserSyncEpoch(env, uid);
  } catch {
    return 0;
  }
}

async function fetchUserLibraryResponse(
  env: Env,
  uid: string,
  extra?: { authoritativePull?: boolean; since?: string | null }
): Promise<LibrarySyncResponse> {
  const since = !extra?.authoritativePull ? normalizeSinceTimestamp(extra?.since) : null;
  const isDelta = Boolean(since);

  const coverSelect = `
    CASE
      WHEN gc.game_key IS NOT NULL AND (gc_steam.game_key IS NULL OR COALESCE(gc.updated_at, '') >= COALESCE(gc_steam.updated_at, ''))
        THEN COALESCE(gc.cover_url, gc_steam.cover_url, ul.cover_url)
      ELSE COALESCE(gc_steam.cover_url, gc.cover_url, ul.cover_url)
    END AS cover_url,
    CASE
      WHEN gc.game_key IS NOT NULL AND (gc_steam.game_key IS NULL OR COALESCE(gc.updated_at, '') >= COALESCE(gc_steam.updated_at, ''))
        THEN COALESCE(gc.banner_url, gc_steam.banner_url, ul.banner_url)
      ELSE COALESCE(gc_steam.banner_url, gc.banner_url, ul.banner_url)
    END AS banner_url,
    CASE
      WHEN gc_steam.updated_at IS NOT NULL AND (gc.updated_at IS NULL OR gc_steam.updated_at > gc.updated_at)
        THEN gc_steam.updated_at
      ELSE gc.updated_at
    END AS master_cover_updated_at
  `;

  const coverJoins = `
    LEFT JOIN game_covers gc ON gc.game_key = LOWER(ul.game_key)
    LEFT JOIN game_covers gc_steam
      ON ul.steam_id > 0 AND ul.steam_id < 2147483647 AND gc_steam.game_key = ('s_' || ul.steam_id)
    LEFT JOIN game_metadata gm
      ON gm.game_key = CASE
        WHEN ul.steam_id > 0 AND ul.steam_id < 2147483647 THEN CAST(ul.steam_id AS TEXT)
        WHEN LOWER(ul.game_key) GLOB 's_[0-9]*' THEN SUBSTR(ul.game_key, 3)
        ELSE ul.game_key
      END
    LEFT JOIN game_metadata gm_canonical
      ON gm.game_key IS NULL AND gm_canonical.game_key = ${canonicalNonSteamGameKeySql('ul.game_key')}
  `;

  const query = isDelta
    ? `
      SELECT ul.game_key, ul.title, ul.steam_id,
             ${coverSelect},
             COALESCE(gm.classification, gm_canonical.classification) AS classification,
             ul.status, ul.playtime_minutes, ul.recorded_playtime_minutes, ul.last_played, ul.completed_at, ul.user_score, ul.user_notes,
             ul.is_deleted, ul.client_updated_at, ul.server_updated_at
      FROM user_library ul
      ${coverJoins}
      WHERE ul.uid = ? AND (ul.server_updated_at >= ? OR gc.updated_at >= ? OR gc_steam.updated_at >= ? OR gm.updated_at >= ? OR gm_canonical.updated_at >= ?)
      ORDER BY ul.server_updated_at DESC
    `
    : `
      SELECT ul.game_key, ul.title, ul.steam_id,
             ${coverSelect},
             COALESCE(gm.classification, gm_canonical.classification) AS classification,
             ul.status, ul.playtime_minutes, ul.recorded_playtime_minutes, ul.last_played, ul.completed_at, ul.user_score, ul.user_notes,
             ul.is_deleted, ul.client_updated_at, ul.server_updated_at
      FROM user_library ul
      ${coverJoins}
      WHERE ul.uid = ? AND ul.is_deleted = 0
      ORDER BY ul.server_updated_at DESC
    `;

  const stmt = isDelta
    ? env.DB.prepare(query).bind(uid, since, since, since, since, since)
    : env.DB.prepare(query).bind(uid);
  const { results } = await stmt.all<any>();
  const games = (results || []).map(mapRowToItem);
  const stats = computeStats(games.filter((g) => !g.isDeleted));

  let sessions: CloudSessionItem[] = [];
  if (!isDelta || games.length > 0) {
    try {
      let sRes: { results?: any[] };
      if (isDelta && games.length <= 50) {
        const changedKeys = Array.from(new Set(games.map((g) => g.gameKey)));
        const placeholders = changedKeys.map(() => '?').join(', ');
        sRes = await env.DB.prepare(`
          SELECT game_key, source, start_time, end_time, duration_minutes
          FROM user_sessions
          WHERE uid = ? AND game_key IN (${placeholders})
          ORDER BY start_time DESC
          LIMIT 500
        `).bind(uid, ...changedKeys).all<any>();
      } else {
        sRes = await env.DB.prepare(`
          SELECT game_key, source, start_time, end_time, duration_minutes
          FROM user_sessions
          WHERE uid = ?
          ORDER BY start_time DESC
          LIMIT 5000
        `).bind(uid).all<any>();
      }
      sessions = (sRes.results || []).map((r: any) => ({
        gameKey: r.game_key,
        source: r.source,
        startTime: r.start_time,
        endTime: r.end_time || null,
        durationMinutes: Number(r.duration_minutes) || 0,
      }));
    } catch {
      // Graceful fallback if user_sessions table is not yet migrated in an isolated test DB
    }
  }

  const syncEpoch = await getUserSyncEpoch(env, uid);

  return {
    games,
    sessions,
    syncedAt: new Date().toISOString(),
    stats,
    syncEpoch,
    ...(extra?.authoritativePull ? { authoritativePull: true } : {}),
    ...(isDelta ? { delta: true } : {}),
  };
}

export const handleGetLibrary: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Unauthorized', 401);
  }

  const url = new URL(request.url);
  const since = normalizeSinceTimestamp(url.searchParams.get('since'));
  const rawEpoch = url.searchParams.get('clientSyncEpoch');
  const clientSyncEpoch = rawEpoch != null && Number.isFinite(Number(rawEpoch))
    ? Math.max(0, Math.floor(Number(rawEpoch)))
    : null;

  if (since) {
    const syncState = await getUserSyncState(env, user.uid);
    if (clientSyncEpoch !== null && syncState.syncEpoch > 0 && clientSyncEpoch < syncState.syncEpoch) {
      return jsonResponse(await fetchUserLibraryResponse(env, user.uid, { authoritativePull: true }));
    }
    if (syncState.updatedAt && syncState.updatedAt < since) {
      let hasCoverUpdates = false;
      try {
        const coverRow = await env.DB.prepare(
          'SELECT 1 AS hit FROM game_covers WHERE updated_at >= ? LIMIT 1'
        )
          .bind(since)
          .first<any>();
        hasCoverUpdates = Boolean(coverRow?.hit);
      } catch {
        hasCoverUpdates = false;
      }
      if (!hasCoverUpdates) {
        return jsonResponse({
          games: [],
          sessions: [],
          syncedAt: new Date().toISOString(),
          stats: computeStats([]),
          syncEpoch: syncState.syncEpoch,
          delta: true,
        });
      }
    }
  }

  return jsonResponse(await fetchUserLibraryResponse(env, user.uid, { since }));
};

export const handleSyncLibrary: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Unauthorized', 401);
  }
  if (await isAccountBanned(env, user.uid)) {
    return errorResponse('ACCOUNT_BANNED: Tài khoản đang bị cấm do phát hiện chơi PUBG.', 403);
  }
  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, `library-sync:${user.uid}`);
  if (limited) return limited;

  let body: any;
  try {
    body = await readJsonBody(request, 8 * 1024 * 1024);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return errorResponse(error.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  const items = Array.isArray(body?.items) ? body.items : null;
  if (!items) {
    return errorResponse('Payload must include an "items" array', 400);
  }
  const rawSessions = Array.isArray(body?.sessions) ? body.sessions : [];
  if (items.length > 5000 || rawSessions.length > 5000) {
    return errorResponse('A sync can contain at most 5000 games and 5000 sessions', 413);
  }

  const syncMode = body?.mode === 'overwrite' ? 'overwrite' : 'merge';
  const isDelta = body?.delta === true && syncMode !== 'overwrite';
  const since = isDelta ? normalizeSinceTimestamp(body?.since) : null;
  const clientSyncEpoch = Number.isFinite(Number(body?.clientSyncEpoch))
    ? Math.max(0, Math.floor(Number(body.clientSyncEpoch)))
    : 0;
  const serverSyncEpoch = await getUserSyncEpoch(env, user.uid);

  // If Cloud has a newer authoritative snapshot than this client, do NOT merge stale/corrupted
  // local data into Cloud. Return the authoritative Cloud snapshot so the client mirrors it.
  if (syncMode !== 'overwrite' && serverSyncEpoch > 0 && clientSyncEpoch < serverSyncEpoch) {
    return jsonResponse(await fetchUserLibraryResponse(env, user.uid, { authoritativePull: true }));
  }

  const overwrittenRecordedByKey = new Map<string, number>();
  if (syncMode === 'overwrite') {
    const previous = await env.DB.prepare(
      'SELECT game_key, recorded_playtime_minutes FROM user_library WHERE uid = ?'
    ).bind(user.uid).all<any>();
    for (const row of previous.results || []) {
      overwrittenRecordedByKey.set(row.game_key, Number(row.recorded_playtime_minutes) || 0);
    }
    await env.DB.prepare('DELETE FROM user_library WHERE uid = ?').bind(user.uid).run();
    try {
      await env.DB.prepare('DELETE FROM user_sessions WHERE uid = ?').bind(user.uid).run();
    } catch {
      // Ignore if user_sessions is not migrated in older test fixtures
    }
  }

  const existingByKey = new Map<string, any>();
  if (syncMode !== 'overwrite') {
    const targetKeys = isDelta
      ? Array.from(
          new Set(
            items
              .map((it: any) => (typeof it?.gameKey === 'string' ? it.gameKey.trim() : ''))
              .filter(Boolean)
          )
        )
      : [];

    if (isDelta && targetKeys.length === 0) {
      // Nothing to look up in user_library
    } else if (isDelta && targetKeys.length <= 50) {
      const placeholders = targetKeys.map(() => '?').join(', ');
      const existingRes = await env.DB.prepare(`
        SELECT game_key, title, steam_id, cover_url, banner_url, status,
               playtime_minutes, recorded_playtime_minutes, last_played, completed_at, user_score, user_notes,
               is_deleted, client_updated_at
        FROM user_library
        WHERE uid = ? AND game_key IN (${placeholders})
      `).bind(user.uid, ...targetKeys).all<any>();
      for (const row of existingRes.results || []) {
        existingByKey.set(row.game_key, row);
      }
    } else {
      const existingRes = await env.DB.prepare(`
        SELECT game_key, title, steam_id, cover_url, banner_url, status,
               playtime_minutes, recorded_playtime_minutes, last_played, completed_at, user_score, user_notes,
               is_deleted, client_updated_at
        FROM user_library
        WHERE uid = ?
      `).bind(user.uid).all<any>();
      for (const row of existingRes.results || []) {
        existingByKey.set(row.game_key, row);
      }
    }
  }

  const upsertStmt = env.DB.prepare(`
    INSERT INTO user_library (
      uid, game_key, title, steam_id, cover_url, banner_url, status,
      playtime_minutes, recorded_playtime_minutes, last_played, completed_at, user_score, user_notes, is_deleted,
      client_updated_at, server_updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(uid, game_key) DO UPDATE SET
      title = excluded.title,
      steam_id = COALESCE(excluded.steam_id, user_library.steam_id),
      cover_url = CASE
        WHEN user_library.cover_url LIKE '/api/images/%' THEN user_library.cover_url
        WHEN excluded.cover_url IS NOT NULL AND (excluded.cover_url LIKE 'http://%' OR excluded.cover_url LIKE 'https://%' OR excluded.cover_url LIKE '/api/images/%') THEN excluded.cover_url
        WHEN user_library.cover_url LIKE 'http://%' OR user_library.cover_url LIKE 'https://%' THEN user_library.cover_url
        ELSE NULL
      END,
      banner_url = CASE
        WHEN user_library.banner_url LIKE '/api/images/%' THEN user_library.banner_url
        WHEN excluded.banner_url IS NOT NULL AND (excluded.banner_url LIKE 'http://%' OR excluded.banner_url LIKE 'https://%' OR excluded.banner_url LIKE '/api/images/%') THEN excluded.banner_url
        WHEN user_library.banner_url LIKE 'http://%' OR user_library.banner_url LIKE 'https://%' THEN user_library.banner_url
        ELSE NULL
      END,
      status = CASE
        WHEN excluded.is_deleted = 1 THEN user_library.status
        WHEN excluded.status = 'completed' OR user_library.status = 'completed' THEN 'completed'
        WHEN excluded.client_updated_at >= user_library.client_updated_at THEN excluded.status
        ELSE user_library.status
      END,
      playtime_minutes = CASE WHEN ? = 1 THEN
        MAX(user_library.recorded_playtime_minutes, excluded.recorded_playtime_minutes) +
        CASE WHEN excluded.client_updated_at >= user_library.client_updated_at
          THEN MAX(0, excluded.playtime_minutes - excluded.recorded_playtime_minutes)
          ELSE MAX(0, user_library.playtime_minutes - user_library.recorded_playtime_minutes)
        END
        ELSE MAX(user_library.playtime_minutes, excluded.playtime_minutes)
      END,
      recorded_playtime_minutes = MAX(user_library.recorded_playtime_minutes, excluded.recorded_playtime_minutes),
      last_played = CASE
        WHEN excluded.last_played IS NOT NULL AND (user_library.last_played IS NULL OR excluded.last_played > user_library.last_played)
        THEN excluded.last_played ELSE user_library.last_played
      END,
      completed_at = CASE
        WHEN excluded.completed_at IS NOT NULL AND (
          user_library.completed_at IS NULL OR excluded.client_updated_at >= user_library.client_updated_at
        ) THEN excluded.completed_at
        ELSE user_library.completed_at
      END,
      user_score = CASE
        WHEN excluded.client_updated_at >= user_library.client_updated_at
        THEN excluded.user_score ELSE COALESCE(user_library.user_score, excluded.user_score)
      END,
      user_notes = CASE
        WHEN excluded.client_updated_at >= user_library.client_updated_at
        THEN excluded.user_notes ELSE COALESCE(user_library.user_notes, excluded.user_notes)
      END,
      is_deleted = excluded.is_deleted,
      client_updated_at = MAX(user_library.client_updated_at, excluded.client_updated_at),
      server_updated_at = datetime('now')
  `);

  const dedupeNonSteamStmt = env.DB.prepare(`
    DELETE FROM user_library
    WHERE uid = ?
      AND is_deleted = 0
      AND game_key != ?
      AND game_key LIKE 't\\_%' ESCAPE '\\'
      AND (steam_id IS NULL OR steam_id <= 0)
      AND LOWER(TRIM(title)) = LOWER(TRIM(?))
  `);

  const dedupeSteamAliasStmt = env.DB.prepare(`
    DELETE FROM user_library
    WHERE uid = ?
      AND game_key = ?
      AND game_key != ?
  `);

  const propagateSteamDeleteStmt = env.DB.prepare(`
    UPDATE user_library
    SET is_deleted = 1,
        server_updated_at = datetime('now')
    WHERE uid = ?
      AND is_deleted = 0
      AND game_key != ?
      AND (
        steam_id = ?
        OR game_key = ?
        OR game_key = ?
      )
  `);

  const propagateTitleDeleteStmt = env.DB.prepare(`
    UPDATE user_library
    SET is_deleted = 1,
        server_updated_at = datetime('now')
    WHERE uid = ?
      AND is_deleted = 0
      AND game_key != ?
      AND LOWER(TRIM(title)) = LOWER(TRIM(?))
  `);

  const steamIdByLowerTitle = new Map<string, number>();
  const steamIdByNormTitle = new Map<string, number>();
  const unresolvedItems = items.filter(
    (it: any) =>
      typeof it?.gameKey === 'string' &&
      it.gameKey.trim().startsWith('t_') &&
      !isValidSteamId(it?.steamId) &&
      typeof it?.title === 'string' &&
      it.title.trim().length >= 3
  );
  const unresolvedTitles: string[] = Array.from(
    new Set<string>(unresolvedItems.map((it: any) => String(it.title).trim().toLowerCase()))
  ).slice(0, 60);
  if (unresolvedTitles.length > 0) {
    try {
      const ph = unresolvedTitles.map(() => '?').join(', ');
      const coverMatches = await env.DB.prepare(
        `SELECT LOWER(TRIM(title)) AS ltitle, steam_id FROM game_covers WHERE steam_id > 0 AND steam_id < 2147483647 AND LOWER(TRIM(title)) IN (${ph})`
      ).bind(...unresolvedTitles).all<{ ltitle: string; steam_id: number }>();
      for (const row of coverMatches.results || []) {
        const sid = isValidSteamId(row.steam_id);
        if (row.ltitle && sid && !steamIdByLowerTitle.has(row.ltitle)) {
          steamIdByLowerTitle.set(row.ltitle, sid);
        }
      }
      const stillUnresolved = unresolvedTitles.filter((t) => !steamIdByLowerTitle.has(t));
      if (stillUnresolved.length > 0) {
        const wantedNorms = new Set(stillUnresolved.map((t) => normalizeTitleForDedup(t)).filter((n) => n.length >= 4));
        if (wantedNorms.size > 0) {
          const allSteamCovers = await env.DB.prepare(
            'SELECT title, steam_id FROM game_covers WHERE steam_id > 0 AND steam_id < 2147483647'
          ).all<{ title: string; steam_id: number }>();
          for (const row of allSteamCovers.results || []) {
            const sid = isValidSteamId(row.steam_id);
            if (!sid || !row.title) continue;
            const norm = normalizeTitleForDedup(row.title);
            if (wantedNorms.has(norm) && !steamIdByNormTitle.has(norm)) {
              steamIdByNormTitle.set(norm, sid);
            }
          }
        }
      }
    } catch {
      // Non-fatal: continue with client-provided keys if lookup fails
    }
  }

  const lookupResolvedSteamId = (rawKey: string, rawTitle: string, rawSteamId: number | null): number | null => {
    const valid = isValidSteamId(rawSteamId);
    if (valid) return valid;
    if (!rawKey.startsWith('t_') || !rawTitle) return null;
    const exact = steamIdByLowerTitle.get(rawTitle.toLowerCase());
    if (exact) return exact;
    const norm = normalizeTitleForDedup(rawTitle);
    return norm ? steamIdByNormTitle.get(norm) ?? null : null;
  };

  const candidateBlockedKeys: string[] = [];
  for (const item of items) {
    if (!item || typeof item.gameKey !== 'string' || !item.gameKey.trim()) continue;
    const rawKey = item.gameKey.trim();
    candidateBlockedKeys.push(rawKey);
    if (rawKey.startsWith('t_')) {
      candidateBlockedKeys.push(canonicalNonSteamGameKey(rawKey));
    }
    const rawTitle = typeof item.title === 'string' ? item.title.trim() : '';
    const mappedSteamId = lookupResolvedSteamId(rawKey, rawTitle, null);
    if (mappedSteamId) {
      candidateBlockedKeys.push(String(mappedSteamId), `s_${mappedSteamId}`);
    }
  }
  for (const s of rawSessions) {
    if (!s || typeof s.gameKey !== 'string' || !s.gameKey.trim()) continue;
    const rawKey = s.gameKey.trim();
    candidateBlockedKeys.push(rawKey);
    const canonicalSession = canonicalGameKey(rawKey);
    candidateBlockedKeys.push(canonicalSession.gameKey);
  }
  const blockedGameKeys = await getBlockedGameKeysForList(env, candidateBlockedKeys);

  const sessionKeyRemap = new Map<string, string>();
  const libStmts: any[] = [];
  for (const item of items) {
    if (!item || typeof item.gameKey !== 'string' || !item.gameKey.trim()) {
      continue;
    }

    const rawGameKey = item.gameKey.trim();
    const rawTitle = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Unknown Game';
    const rawSteamId = item.steamId != null && !isNaN(Number(item.steamId)) ? Number(item.steamId) : null;
    const resolvedCatalogSteamId = lookupResolvedSteamId(rawGameKey, rawTitle, rawSteamId);
    const canonical = canonicalGameKey(rawGameKey, {
      title: rawTitle,
      steamId: resolvedCatalogSteamId,
    });
    const steamId = canonical.steamId;
    const gameKey = canonical.gameKey;
    if (rawGameKey !== gameKey) {
      sessionKeyRemap.set(rawGameKey, gameKey);
      sessionKeyRemap.set(rawGameKey.toLowerCase(), gameKey);
    }
    const title = gameKey.startsWith('t_')
      ? canonicalNonSteamGameTitle(gameKey, rawTitle)
      : rawTitle;
    if (
      isNonGameEntry({ gameKey, title, steamId }) ||
      isBannedPubgGame({ gameKey, title, steamId }) ||
      isBannedPubgGame({ gameKey: rawGameKey, title: rawTitle, steamId: resolvedCatalogSteamId }) ||
      blockedGameKeys.has(rawGameKey.toLowerCase()) ||
      blockedGameKeys.has(gameKey.toLowerCase())
    ) {
      continue;
    }
    const coverUrl = isValidStoredCoverUrl(item.coverUrl) ? item.coverUrl.trim() : null;
    const bannerUrl = isValidStoredCoverUrl(item.bannerUrl) ? item.bannerUrl.trim() : null;
    const status: GameLibraryStatus = VALID_STATUSES.has(item.status) ? item.status : 'backlog';
    const rawPlaytime = Number(item.playtimeMinutes);
    // Legacy clients may increase the display total, but cannot turn that
    // increase into recorded time by omitting its provenance.
    const hasRecordedPlaytime = typeof item.recordedPlaytimeMinutes === 'number' && Number.isFinite(item.recordedPlaytimeMinutes);
    const recordedCandidate = hasRecordedPlaytime
      ? clampPlaytimeMinutes(item.recordedPlaytimeMinutes)
      : overwrittenRecordedByKey.get(gameKey) || 0;
    const playtimeMinutes = normalizePlaytimeTotal(rawPlaytime, recordedCandidate);
    const recordedPlaytimeMinutes = hasRecordedPlaytime
      ? Math.min(playtimeMinutes, recordedCandidate)
      : Math.min(playtimeMinutes, overwrittenRecordedByKey.get(gameKey) || 0);
    const lastPlayed = typeof item.lastPlayed === 'string' && item.lastPlayed.trim() ? item.lastPlayed.trim() : null;
    const completedAt = typeof item.completedAt === 'string' && item.completedAt.trim() ? item.completedAt.trim() : null;
    const userScore = item.userScore != null && !isNaN(Number(item.userScore)) ? Number(item.userScore) : null;
    const userNotes = typeof item.userNotes === 'string' ? item.userNotes : null;
    const isDeleted = item.isDeleted ? 1 : 0;
    const clientUpdatedAt = typeof item.clientUpdatedAt === 'string' && item.clientUpdatedAt.trim()
      ? item.clientUpdatedAt.trim()
      : new Date().toISOString();

    const prev = existingByKey.get(gameKey) || (rawGameKey !== gameKey ? existingByKey.get(rawGameKey) : undefined);
    if (prev) {
      const prevSteamId = prev.steam_id != null ? Number(prev.steam_id) : null;
      const mergedSteamId = steamId ?? prevSteamId;
      const prevCover = prev.cover_url || null;
      const mergedCover = prevCover && prevCover.startsWith('/api/images/')
        ? prevCover
        : (coverUrl ?? (prevCover && (prevCover.startsWith('http://') || prevCover.startsWith('https://')) ? prevCover : null));
      const prevBanner = prev.banner_url || null;
      const mergedBanner = prevBanner && prevBanner.startsWith('/api/images/')
        ? prevBanner
        : (bannerUrl ?? (prevBanner && (prevBanner.startsWith('http://') || prevBanner.startsWith('https://')) ? prevBanner : null));
      const mergedStatus = isDeleted === 1
        ? prev.status
        : (status === 'completed' || prev.status === 'completed')
          ? 'completed'
          : (clientUpdatedAt >= prev.client_updated_at ? status : prev.status);
      const prevRecordedPlaytime = Number(prev.recorded_playtime_minutes) || 0;
      const mergedRecordedPlaytime = Math.max(prevRecordedPlaytime, recordedPlaytimeMinutes);
      const mergedManualPlaytime = clientUpdatedAt >= prev.client_updated_at
        ? Math.max(0, playtimeMinutes - recordedPlaytimeMinutes)
        : Math.max(0, (Number(prev.playtime_minutes) || 0) - prevRecordedPlaytime);
      const mergedPlaytime = hasRecordedPlaytime
        ? mergedRecordedPlaytime + mergedManualPlaytime
        : Math.max(Number(prev.playtime_minutes) || 0, playtimeMinutes);
      const prevLastPlayed = prev.last_played || null;
      const mergedLastPlayed = lastPlayed && (!prevLastPlayed || lastPlayed > prevLastPlayed) ? lastPlayed : prevLastPlayed;
      const prevCompletedAt = prev.completed_at || null;
      const mergedCompletedAt = completedAt && (!prevCompletedAt || clientUpdatedAt >= prev.client_updated_at)
        ? completedAt
        : prevCompletedAt;
      const prevUserScore = prev.user_score != null ? Number(prev.user_score) : null;
      const mergedUserScore = clientUpdatedAt >= prev.client_updated_at ? userScore : (prevUserScore ?? userScore);
      const prevUserNotes = prev.user_notes ?? null;
      const mergedUserNotes = clientUpdatedAt >= prev.client_updated_at ? userNotes : (prevUserNotes ?? userNotes);
      const prevIsDeleted = Number(prev.is_deleted) ? 1 : 0;

      const unchanged =
        title === prev.title &&
        mergedSteamId === prevSteamId &&
        mergedCover === prevCover &&
        mergedBanner === prevBanner &&
        mergedStatus === prev.status &&
        mergedPlaytime === (Number(prev.playtime_minutes) || 0) &&
        mergedRecordedPlaytime === prevRecordedPlaytime &&
        mergedLastPlayed === prevLastPlayed &&
        mergedCompletedAt === prevCompletedAt &&
        mergedUserScore === prevUserScore &&
        mergedUserNotes === prevUserNotes &&
        isDeleted === prevIsDeleted;

      if (unchanged) {
        continue;
      }

      existingByKey.set(gameKey, {
        game_key: gameKey,
        title,
        steam_id: mergedSteamId,
        cover_url: mergedCover,
        banner_url: mergedBanner,
        status: mergedStatus,
        playtime_minutes: mergedPlaytime,
        recorded_playtime_minutes: mergedRecordedPlaytime,
        last_played: mergedLastPlayed,
        completed_at: mergedCompletedAt,
        user_score: mergedUserScore,
        user_notes: mergedUserNotes,
        is_deleted: isDeleted,
        client_updated_at: clientUpdatedAt > prev.client_updated_at ? clientUpdatedAt : prev.client_updated_at,
      });
    } else {
      existingByKey.set(gameKey, {
        game_key: gameKey,
        title,
        steam_id: steamId,
        cover_url: coverUrl,
        banner_url: bannerUrl,
        status,
        playtime_minutes: playtimeMinutes,
        recorded_playtime_minutes: recordedPlaytimeMinutes,
        last_played: lastPlayed,
        completed_at: completedAt,
        user_score: userScore,
        user_notes: userNotes,
        is_deleted: isDeleted,
        client_updated_at: clientUpdatedAt,
      });
    }

    libStmts.push(
      upsertStmt.bind(
        user.uid,
        gameKey,
        title,
        steamId,
        coverUrl,
        bannerUrl,
        status,
        playtimeMinutes,
        recordedPlaytimeMinutes,
        lastPlayed,
        completedAt,
        userScore,
        userNotes,
        isDeleted,
        clientUpdatedAt,
        hasRecordedPlaytime ? 1 : 0
      )
    );
    if (isDeleted === 0 && steamId && steamId > 0) {
      libStmts.push(dedupeSteamAliasStmt.bind(user.uid, `s_${steamId}`, gameKey));
      if (title !== 'Unknown Game') {
        libStmts.push(dedupeNonSteamStmt.bind(user.uid, gameKey, title));
      }
      if (rawGameKey !== gameKey && rawGameKey.startsWith('t_')) {
        libStmts.push(dedupeSteamAliasStmt.bind(user.uid, rawGameKey, gameKey));
      }
    }
    if (isDeleted === 1) {
      if (steamId && steamId > 0) {
        libStmts.push(
          propagateSteamDeleteStmt.bind(
            user.uid,
            gameKey,
            steamId,
            String(steamId),
            `s_${steamId}`
          )
        );
      }
      if (title && title !== 'Unknown Game') {
        libStmts.push(propagateTitleDeleteStmt.bind(user.uid, gameKey, title));
      }
    }
  }

  for (let i = 0; i < libStmts.length; i += 80) {
    await env.DB.batch(libStmts.slice(i, i + 80));
  }

  const profileRefreshed = await ensureProfile(env, user);
  if (!profileRefreshed && (syncMode === 'overwrite' || libStmts.length > 0)) {
    await refreshSharedLibrary(env, user.uid);
  }

  let sessionStmtsCount = 0;
  if (rawSessions.length > 0) {
    try {
      const existingSessions = new Map<string, { endTime: string | null; durationMinutes: number }>();
      const skipSessionPreload = isDelta && rawSessions.length <= 100;
      if (syncMode !== 'overwrite' && !skipSessionPreload) {
        const sRows = await env.DB.prepare(`
          SELECT game_key, source, start_time, end_time, duration_minutes
          FROM user_sessions
          WHERE uid = ?
        `).bind(user.uid).all<any>();
        for (const r of sRows.results || []) {
          existingSessions.set(`${r.game_key}\0${r.source}\0${r.start_time}`, {
            endTime: r.end_time || null,
            durationMinutes: Number(r.duration_minutes) || 0,
          });
        }
      }

      const sessionUpsert = env.DB.prepare(`
        INSERT INTO user_sessions (uid, game_key, source, start_time, end_time, duration_minutes)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(uid, game_key, source, start_time) DO UPDATE SET
          end_time = CASE
            WHEN excluded.end_time IS NOT NULL AND (user_sessions.end_time IS NULL OR excluded.end_time > user_sessions.end_time)
            THEN excluded.end_time ELSE user_sessions.end_time
          END,
          duration_minutes = MAX(user_sessions.duration_minutes, excluded.duration_minutes)
        WHERE (excluded.end_time IS NOT NULL AND (user_sessions.end_time IS NULL OR excluded.end_time > user_sessions.end_time))
           OR excluded.duration_minutes > user_sessions.duration_minutes
      `);
      const stmts: any[] = [];
      for (const s of rawSessions) {
        if (!s || typeof s.gameKey !== 'string' || !s.gameKey.trim()) continue;
        const rawKey = s.gameKey.trim();
        const remapped = sessionKeyRemap.get(rawKey) || sessionKeyRemap.get(rawKey.toLowerCase());
        const gameKey = remapped || canonicalGameKey(rawKey).gameKey;
        if (
          isNonGameKey(rawKey) ||
          isNonGameKey(gameKey) ||
          isBannedPubgGame({ gameKey: rawKey }) ||
          isBannedPubgGame({ gameKey }) ||
          blockedGameKeys.has(rawKey.toLowerCase()) ||
          blockedGameKeys.has(gameKey.toLowerCase())
        ) {
          continue;
        }
        const source = typeof s.source === 'string' && s.source.trim() ? s.source.trim().slice(0, 32) : 'tracker';
        if (source === 'manual') continue;
        const startTime = typeof s.startTime === 'string' && s.startTime.trim() ? s.startTime.trim().slice(0, 48) : '';
        if (!startTime) continue;
        const endTime = typeof s.endTime === 'string' && s.endTime.trim() ? s.endTime.trim().slice(0, 48) : null;
        const durationMinutes = Math.max(0, Math.floor(Number(s.durationMinutes) || 0));
        if (durationMinutes <= 0) continue;

        if (!skipSessionPreload) {
          const sKey = `${gameKey}\0${source}\0${startTime}`;
          const prev = existingSessions.get(sKey);
          if (prev) {
            const endChanged = Boolean(endTime && (!prev.endTime || endTime > prev.endTime));
            const durChanged = durationMinutes > prev.durationMinutes;
            if (!endChanged && !durChanged) continue;
            existingSessions.set(sKey, {
              endTime: endChanged ? endTime : prev.endTime,
              durationMinutes: Math.max(prev.durationMinutes, durationMinutes),
            });
          } else {
            existingSessions.set(sKey, { endTime, durationMinutes });
          }
        }

        stmts.push(sessionUpsert.bind(user.uid, gameKey, source, startTime, endTime, durationMinutes));
      }
      sessionStmtsCount = stmts.length;
      for (let i = 0; i < stmts.length; i += 80) {
        await env.DB.batch(stmts.slice(i, i + 80));
      }
    } catch {
      // Ignore if user_sessions is not migrated in older test fixtures
    }
  }

  if (syncMode === 'overwrite') {
    await bumpUserSyncEpoch(env, user.uid);
  } else if (libStmts.length > 0 || sessionStmtsCount > 0) {
    await touchUserSyncState(env, user.uid);
  }

  return jsonResponse(await fetchUserLibraryResponse(env, user.uid, { since }));
};
