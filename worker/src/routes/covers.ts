import { adminUserCount } from './users.ts';
import type { RouteHandler, Env, CoverCachePayload, AuthUser } from '../types.ts';
import { jsonResponse, errorResponse, getPublicOrigin, PayloadTooLargeError, readBoundedBody, readJsonBody, readOptionalJsonBody } from '../utils.ts';
import {
  saveImageToCloud,
  getImageFromCloud,
  headImageInCloud,
  stripImageShardPrefix,
  countStoredImagesAcrossD1,
  ALLOWED_CONTENT_TYPES,
  maxImageBytes,
  hasValidImageSignature,
  uploadUserImage,
} from './images.ts';
import { authenticate, isAdminUser } from '../auth.ts';
import { rateLimit, CommunityError } from '../community-common.ts';
import { getTwitchAccessToken, IGDB_API_URL } from '../igdb.ts';
import {
  canonicalGameKey,
  canonicalNonSteamGameKey,
  findNonSteamIdentityByTitle,
  isValidSteamId,
  normalizeTitleForDedup,
} from '../../../src/shared/game-identity.ts';
import { isNonGameEntry } from '../../../src/shared/non-game-filter.ts';
import { isBlockedGameKey } from '../blocked-games.ts';

const STEAM_STATIC_CDN_BASE = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps';
const IGDB_IMAGE_CDN = 'https://images.igdb.com/igdb/image/upload';

function cleanTitleForIgdbSearch(query: string): string {
  const withoutNoise = String(query || '')
    .replace(/[®™©]/g, '')
    .replace(/\.exe\b/gi, '')
    .replace(/\s*[—–-]\s*(?:open\s+beta|beta|demo|playtest|shortcut)\s*$/i, '')
    .replace(/\s*\((?:19|20)\d{2}\)\s*$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2');
  return withoutNoise.replace(/"/g, '').replace(/\s+/g, ' ').trim();
}

function sanitizeIgdbSearchQuery(raw: string): string {
  return cleanTitleForIgdbSearch(raw)
    .replace(/["\\;\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

const EXCLUDED_IGDB_GAME_TYPES = new Set([1, 2, 3, 5, 6, 7, 13, 14]);
const MAIN_IGDB_GAME_TYPES = new Set([0, 8, 9]);

function deriveNonSteamPlatformLabel(row: any): { label: string; hasEpicOrPc: boolean } {
  const labels: string[] = [];
  const addLabel = (val: string) => {
    if (!labels.includes(val)) labels.push(val);
  };

  let hasEpicOrPc = false;
  const externalGames = Array.isArray(row?.external_games) ? row.external_games : [];
  for (const eg of externalGames) {
    const src = Number(eg?.external_game_source ?? eg?.category);
    if (src === 26) {
      addLabel('Epic Games');
      hasEpicOrPc = true;
    } else if (src === 5) {
      addLabel('GOG');
      hasEpicOrPc = true;
    }
  }

  const platforms = Array.isArray(row?.platforms) ? row.platforms : [];
  for (const p of platforms) {
    const raw = `${p?.abbreviation || ''} ${p?.name || ''}`.toLowerCase();
    if (/\b(pc|windows|mac|linux)\b/.test(raw)) {
      addLabel('PC');
      hasEpicOrPc = true;
    } else if (/ps5|playstation 5/.test(raw)) {
      addLabel('PS5');
    } else if (/ps4|playstation 4/.test(raw)) {
      addLabel('PS4');
    } else if (/playstation|\bps[1-3]?\b|\bpsp\b|\bvita\b/.test(raw)) {
      addLabel('PlayStation');
    } else if (/xbox/.test(raw)) {
      addLabel('Xbox');
    } else if (/switch/.test(raw)) {
      addLabel('Switch');
    } else if (/android|ios|iphone|ipad/.test(raw)) {
      addLabel('Mobile');
    }
  }

  const trimmed = labels.slice(0, 3);
  return {
    label: trimmed.length > 0 ? trimmed.join(' • ') : 'Non-Steam',
    hasEpicOrPc,
  };
}

export interface NonSteamCatalogSearchCandidate {
  igdbId: number;
  name: string;
  headerUrl: string;
  posterUrl: string | null;
  bannerUrl: string | null;
  releaseYear: number | null;
  platformLabel: string;
}

export function filterAndRankNonSteamIgdbRows(
  rows: any[],
  query: string,
  _publicOrigin: string,
  limit = 8
): NonSteamCatalogSearchCandidate[] {
  if (!Array.isArray(rows) || limit <= 0) return [];
  const targetClean = sanitizeIgdbSearchQuery(query);
  const targetNorm = normalizeTitleForIgdbRank(targetClean || query);

  const scored = new Map<string, { item: NonSteamCatalogSearchCandidate; score: number }>();

  for (const row of rows) {
    const igdbId = Number(row?.id);
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    if (!Number.isInteger(igdbId) || igdbId <= 0 || !name) continue;

    const rawKind = row?.game_type ?? row?.category;
    const kind = rawKind !== null && rawKind !== undefined ? Number(rawKind) : null;
    if (kind !== null && Number.isFinite(kind) && EXCLUDED_IGDB_GAME_TYPES.has(kind)) {
      continue;
    }

    const externalGames = Array.isArray(row?.external_games) ? row.external_games : [];
    const hasSteamLink = externalGames.some((eg: any) => {
      const src = Number(eg?.external_game_source ?? eg?.category);
      if (src !== 1) return false;
      const uid = Number(eg?.uid);
      return Number.isFinite(uid) && uid > 0;
    });
    if (hasSteamLink) continue;

    const coverId = typeof row?.cover?.image_id === 'string' && row.cover.image_id.trim()
      ? row.cover.image_id.trim()
      : null;
    const landscapeId =
      (typeof row?.artworks?.[0]?.image_id === 'string' && row.artworks[0].image_id.trim()) ||
      (typeof row?.screenshots?.[0]?.image_id === 'string' && row.screenshots[0].image_id.trim()) ||
      null;

    const headerUrl = landscapeId
      ? `${IGDB_IMAGE_CDN}/t_720p/${landscapeId}.jpg`
      : coverId
        ? `${IGDB_IMAGE_CDN}/t_cover_big/${coverId}.jpg`
        : '';
    const posterUrl = coverId ? `${IGDB_IMAGE_CDN}/t_cover_big_2x/${coverId}.jpg` : null;
    const bannerId = landscapeId || coverId;
    const bannerUrl = bannerId ? `${IGDB_IMAGE_CDN}/t_1080p/${bannerId}.jpg` : null;

    let releaseYear: number | null = null;
    const firstRelease = Number(row?.first_release_date);
    if (Number.isFinite(firstRelease) && firstRelease > 0) {
      const year = new Date(firstRelease * 1000).getUTCFullYear();
      if (year >= 1970 && year <= 2100) releaseYear = year;
    }

    const { label: platformLabel, hasEpicOrPc } = deriveNonSteamPlatformLabel(row);

    const candNorm = normalizeTitleForIgdbRank(cleanTitleForIgdbSearch(name) || name);
    let score = 0;
    if (targetNorm && candNorm) {
      if (candNorm === targetNorm) score += 200;
      else if (candNorm.startsWith(targetNorm)) score += 110;
      else if (candNorm.includes(targetNorm)) score += 55;
    }

    const isEdition = Boolean(row?.version_parent || row?.parent_game);
    if (isEdition) {
      score -= 40;
    } else if (kind === null || MAIN_IGDB_GAME_TYPES.has(kind)) {
      score += 45;
    }

    const popSignal = Math.max(0, Number(row?.total_rating_count || 0)) + Math.max(0, Number(row?.follows || 0));
    score += Math.min(60, Math.round(Math.log10(1 + popSignal) * 20));
    if (coverId) score += 20;
    if (landscapeId) score += 10;
    if (hasEpicOrPc) score += 12;

    const dedupeKey = candNorm || `id:${igdbId}`;
    const candidate: NonSteamCatalogSearchCandidate = {
      igdbId,
      name,
      headerUrl,
      posterUrl,
      bannerUrl,
      releaseYear,
      platformLabel,
    };

    const prev = scored.get(dedupeKey);
    if (!prev || score > prev.score) {
      scored.set(dedupeKey, { item: candidate, score });
    }
  }

  return Array.from(scored.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}

function normalizeTitleForIgdbRank(value: string): string {
  const trimmed = String(value || '').trim().toLowerCase();
  const latin = trimmed.replace(/[^a-z0-9]/g, '');
  return latin || trimmed;
}

async function searchIgdbCandidates(
  env: Env,
  query: string,
  steamId?: number | null
): Promise<Array<{ id: number; name: string; posterUrl: string | null; bannerUrl: string | null; matchedBySteamId: boolean }>> {
  const auth = await getTwitchAccessToken(env);
  if (!auth) return [];

  const clean = cleanTitleForIgdbSearch(query);

  const runIgdbPost = async (body: string) => {
    const res = await fetch(IGDB_API_URL, {
      method: 'POST',
      headers: {
        'Client-ID': auth.clientId,
        'Authorization': `Bearer ${auth.token}`,
        'Accept': 'application/json',
      },
      body,
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as any[];
    return Array.isArray(rows) ? rows : [];
  };

  try {
    const mergedRows: any[] = [];
    const seenIds = new Set<number>();
    const steamMatchedIds = new Set<number>();
    const appendRows = (list: any[], fromSteamId = false) => {
      for (const r of list) {
        const id = Number(r?.id);
        if (!id) continue;
        if (fromSteamId) steamMatchedIds.add(id);
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        mergedRows.push(r);
      }
    };

    if (steamId && steamId > 0 && steamId < 2147483647) {
      const bySteam = await runIgdbPost(
        `fields name, cover.image_id, artworks.image_id, screenshots.image_id; where (external_games.external_game_source = 1 | external_games.category = 1) & external_games.uid = "${steamId}"; limit 5;`
      );
      appendRows(bySteam, true);
    }

    const hasCoverRow = () => mergedRows.some((r) => Boolean(r?.cover?.image_id));
    if (!hasCoverRow() && clean) {
      const byTitle = await runIgdbPost(
        `search "${clean}"; fields name, cover.image_id, artworks.image_id, screenshots.image_id; limit 8;`
      );
      appendRows(byTitle);
    }
    if (!hasCoverRow() && clean.includes(':')) {
      const baseTitle = clean.split(':')[0].trim();
      if (baseTitle.length >= 3) {
        const byBase = await runIgdbPost(
          `search "${baseTitle}"; fields name, cover.image_id, artworks.image_id, screenshots.image_id; limit 8;`
        );
        appendRows(byBase);
      }
    }

    const mapped = mergedRows.map((r) => {
      const coverId = r?.cover?.image_id;
      const artId = r?.artworks?.[0]?.image_id || r?.screenshots?.[0]?.image_id || coverId;
      const id = Number(r.id);
      return {
        id,
        name: String(r.name || ''),
        posterUrl: coverId ? `${IGDB_IMAGE_CDN}/t_cover_big_2x/${coverId}.jpg` : null,
        bannerUrl: artId ? `${IGDB_IMAGE_CDN}/t_1080p/${artId}.jpg` : null,
        matchedBySteamId: steamMatchedIds.has(id),
      };
    });

    const targetNorm = normalizeTitleForIgdbRank(clean || query);
    if (!targetNorm) return mapped;

    const scoreCandidate = (cand: { name: string; posterUrl: string | null; bannerUrl: string | null; matchedBySteamId: boolean }) => {
      const candNorm = normalizeTitleForIgdbRank(cand.name);
      const hasArtwork = Boolean(cand.posterUrl || cand.bannerUrl);
      let score = cand.matchedBySteamId && hasArtwork ? 200 : 0;
      if (candNorm === targetNorm) score += 100;
      else if (candNorm.startsWith(targetNorm) || targetNorm.startsWith(candNorm)) score += 60;
      else if (candNorm.includes(targetNorm) || targetNorm.includes(candNorm)) score += 30;
      if (cand.posterUrl) score += 20;
      if (cand.bannerUrl) score += 10;
      return score;
    };

    return mapped
      .map((cand, idx) => ({ cand, idx, score: scoreCandidate(cand) }))
      .sort((a, b) => b.score - a.score || a.idx - b.idx)
      .map((x) => x.cand);
  } catch {
    return [];
  }
}

function extractIgdbNumbers(norm: string): string {
  const normalized = norm
    .replace(/viii$/, '8')
    .replace(/vii$/, '7')
    .replace(/vi$/, '6')
    .replace(/iv$/, '4')
    .replace(/v$/, '5')
    .replace(/iii$/, '3')
    .replace(/ii$/, '2')
    .replace(/ix$/, '9')
    .replace(/x$/, '10');
  return normalized.match(/\d+/g)?.join('') || '';
}

function isStrongIgdbAutoMatch(query: string, candidateName: string): boolean {
  const targetClean = cleanTitleForIgdbSearch(query);
  const candClean = cleanTitleForIgdbSearch(candidateName);
  const targetNorm = normalizeTitleForIgdbRank(targetClean || query);
  const candNorm = normalizeTitleForIgdbRank(candClean || candidateName);
  if (!targetNorm || !candNorm) return false;
  if (candNorm === targetNorm) return true;

  const targetDigits = extractIgdbNumbers(targetNorm);
  const candDigits = extractIgdbNumbers(candNorm);
  if (targetDigits && targetDigits !== candDigits) {
    return false;
  }

  if (targetNorm.length >= 4 && candNorm.includes(targetNorm)) return true;
  if (candNorm.length >= 5 && candNorm.length / targetNorm.length >= 0.6 && targetNorm.includes(candNorm)) {
    return true;
  }
  return false;
}

/**
 * Normalizes gameKey: clean and sanitize key.
 */
function sanitizeGameKey(raw: string): string {
  return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '_');
}

function isCloudImageUrl(url?: string | null): boolean {
  return typeof url === 'string' && url.startsWith('/api/images/');
}

function pickPreferredArtwork(primary?: string | null, fallback?: string | null): string | null {
  if (isCloudImageUrl(primary)) return primary!;
  if (isCloudImageUrl(fallback)) return fallback!;
  return primary || fallback || null;
}

function canonicalCatalogKey(
  rawKey: string,
  title?: string | null,
  steamId?: number | null
): { gameKey: string; steamId: number | null } {
  const sanitized = sanitizeGameKey(rawKey);
  const resolved = canonicalGameKey(sanitized, { title, steamId });
  return {
    gameKey: sanitizeGameKey(resolved.gameKey),
    steamId: resolved.steamId,
  };
}

export interface ServerDedupeStats {
  coversMerged: number;
  libraryMerged: number;
  sessionsMerged: number;
  otherTablesUpdated: number;
}

async function mergeGameKeyAliases(
  env: Env,
  aliasPairs: Array<[string, string]>
): Promise<Omit<ServerDedupeStats, 'coversMerged'>> {
  let libraryMerged = 0;
  let sessionsMerged = 0;
  let otherTablesUpdated = 0;

  const deduped = new Map<string, string>();
  for (const [rawAlias, rawCanon] of aliasPairs) {
    const alias = sanitizeGameKey(rawAlias);
    const canon = sanitizeGameKey(rawCanon);
    if (!alias || !canon || alias === canon) continue;
    deduped.set(alias, canon);
  }
  if (deduped.size === 0) {
    return { libraryMerged, sessionsMerged, otherTablesUpdated };
  }

  for (const [aliasKey, canonKey] of deduped.entries()) {
    const canonSteamId = /^\d+$/.test(canonKey) ? isValidSteamId(canonKey) : null;

    // 1. user_library (merge playtime/status/artwork then delete alias)
    try {
      const res = await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO user_library (
            uid, game_key, title, steam_id, cover_url, banner_url, status,
            playtime_minutes, recorded_playtime_minutes, last_played, completed_at,
            user_score, user_notes, is_deleted, client_updated_at, server_updated_at
          )
          SELECT
            uid, ?, title, COALESCE(steam_id, ?), cover_url, banner_url, status,
            playtime_minutes, recorded_playtime_minutes, last_played, completed_at,
            user_score, user_notes, is_deleted, client_updated_at, datetime('now')
          FROM user_library
          WHERE LOWER(game_key) = ?
          ON CONFLICT(uid, game_key) DO UPDATE SET
            steam_id = COALESCE(user_library.steam_id, excluded.steam_id),
            cover_url = CASE
              WHEN user_library.cover_url LIKE '/api/images/%' THEN user_library.cover_url
              WHEN excluded.cover_url LIKE '/api/images/%' THEN excluded.cover_url
              ELSE COALESCE(user_library.cover_url, excluded.cover_url)
            END,
            banner_url = CASE
              WHEN user_library.banner_url LIKE '/api/images/%' THEN user_library.banner_url
              WHEN excluded.banner_url LIKE '/api/images/%' THEN excluded.banner_url
              ELSE COALESCE(user_library.banner_url, excluded.banner_url)
            END,
            status = CASE
              WHEN excluded.is_deleted = 0 AND (user_library.is_deleted = 1 OR user_library.status = 'completed' OR excluded.status = 'completed')
                THEN CASE WHEN user_library.status = 'completed' OR excluded.status = 'completed' THEN 'completed' ELSE excluded.status END
              ELSE user_library.status
            END,
            playtime_minutes = MAX(user_library.playtime_minutes, excluded.playtime_minutes),
            recorded_playtime_minutes = MAX(user_library.recorded_playtime_minutes, excluded.recorded_playtime_minutes),
            last_played = CASE
              WHEN excluded.last_played IS NOT NULL AND (user_library.last_played IS NULL OR excluded.last_played > user_library.last_played)
                THEN excluded.last_played ELSE user_library.last_played
            END,
            completed_at = COALESCE(user_library.completed_at, excluded.completed_at),
            user_score = COALESCE(user_library.user_score, excluded.user_score),
            user_notes = COALESCE(NULLIF(user_library.user_notes, ''), excluded.user_notes),
            is_deleted = CASE WHEN user_library.is_deleted = 0 OR excluded.is_deleted = 0 THEN 0 ELSE 1 END,
            client_updated_at = MAX(user_library.client_updated_at, excluded.client_updated_at),
            server_updated_at = datetime('now')
        `).bind(canonKey, canonSteamId, aliasKey),
        env.DB.prepare('DELETE FROM user_library WHERE LOWER(game_key) = ?').bind(aliasKey),
      ]);
      libraryMerged += Number(res[1]?.meta?.changes || 0);
    } catch {}

    // 2. community_library
    try {
      await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO community_library (
            uid, game_key, title, steam_id, cover_url, status, playtime_minutes, recorded_playtime_minutes
          )
          SELECT uid, ?, title, COALESCE(steam_id, ?), cover_url, status, playtime_minutes, recorded_playtime_minutes
          FROM community_library
          WHERE LOWER(game_key) = ?
          ON CONFLICT(uid, game_key) DO UPDATE SET
            steam_id = COALESCE(community_library.steam_id, excluded.steam_id),
            cover_url = CASE
              WHEN community_library.cover_url LIKE '/api/images/%' THEN community_library.cover_url
              WHEN excluded.cover_url LIKE '/api/images/%' THEN excluded.cover_url
              ELSE COALESCE(community_library.cover_url, excluded.cover_url)
            END,
            status = CASE
              WHEN community_library.status = 'completed' OR excluded.status = 'completed' THEN 'completed'
              ELSE community_library.status
            END,
            playtime_minutes = MAX(community_library.playtime_minutes, excluded.playtime_minutes),
            recorded_playtime_minutes = MAX(community_library.recorded_playtime_minutes, excluded.recorded_playtime_minutes)
        `).bind(canonKey, canonSteamId, aliasKey),
        env.DB.prepare('DELETE FROM community_library WHERE LOWER(game_key) = ?').bind(aliasKey),
      ]);
    } catch {}

    // 3. user_sessions
    try {
      const res = await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO user_sessions (uid, game_key, source, start_time, end_time, duration_minutes)
          SELECT uid, ?, source, start_time, end_time, duration_minutes
          FROM user_sessions
          WHERE LOWER(game_key) = ?
          ON CONFLICT(uid, game_key, source, start_time) DO UPDATE SET
            end_time = CASE
              WHEN excluded.end_time IS NOT NULL AND (user_sessions.end_time IS NULL OR excluded.end_time > user_sessions.end_time)
                THEN excluded.end_time ELSE user_sessions.end_time
            END,
            duration_minutes = MAX(user_sessions.duration_minutes, excluded.duration_minutes)
        `).bind(canonKey, aliasKey),
        env.DB.prepare('DELETE FROM user_sessions WHERE LOWER(game_key) = ?').bind(aliasKey),
      ]);
      sessionsMerged += Number(res[1]?.meta?.changes || 0);
    } catch {}

    // 4. ratings + community_rating_history (update in-place to preserve PK id)
    try {
      const res = await env.DB.batch([
        env.DB.prepare(`
          DELETE FROM ratings
          WHERE LOWER(game_key) = ?
            AND EXISTS (
              SELECT 1 FROM ratings r2
              WHERE r2.uid = ratings.uid AND r2.game_key = ?
            )
        `).bind(aliasKey, canonKey),
        env.DB.prepare(`
          UPDATE ratings SET game_key = ?, updated_at = datetime('now') WHERE LOWER(game_key) = ?
        `).bind(canonKey, aliasKey),
      ]);
      otherTablesUpdated += Number(res[0]?.meta?.changes || 0) + Number(res[1]?.meta?.changes || 0);
    } catch {}
    try {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM community_rating_history WHERE LOWER(game_key) = ? AND score IS NULL').bind(aliasKey),
        env.DB.prepare('UPDATE community_rating_history SET game_key = ? WHERE LOWER(game_key) = ?').bind(canonKey, aliasKey),
      ]);
    } catch {}

    // 5. community_posts (preserve unique review index per uid+game_key)
    try {
      await env.DB.batch([
        env.DB.prepare(`
          DELETE FROM community_posts
          WHERE LOWER(game_key) = ? AND kind = 'review'
            AND EXISTS (
              SELECT 1 FROM community_posts p2
              WHERE p2.uid = community_posts.uid AND p2.game_key = ? AND p2.kind = 'review'
            )
        `).bind(aliasKey, canonKey),
        env.DB.prepare('UPDATE community_posts SET game_key = ?, steam_id = COALESCE(steam_id, ?) WHERE LOWER(game_key) = ?')
          .bind(canonKey, canonSteamId, aliasKey),
      ]);
    } catch {}

    // 6. community_review_meta
    try {
      await env.DB.batch([
        env.DB.prepare(`
          INSERT OR IGNORE INTO community_review_meta (uid, game_key, spoiler, hidden)
          SELECT uid, ?, spoiler, hidden FROM community_review_meta WHERE LOWER(game_key) = ?
        `).bind(canonKey, aliasKey),
        env.DB.prepare('DELETE FROM community_review_meta WHERE LOWER(game_key) = ?').bind(aliasKey),
      ]);
    } catch {}

    // 7. community_picks, community_votes, game_metadata, community_performance
    try {
      await env.DB.prepare('UPDATE community_picks SET game_key = ? WHERE LOWER(game_key) = ?').bind(canonKey, aliasKey).run();
    } catch {}
    try {
      await env.DB.prepare('UPDATE community_votes SET game_key = ? WHERE LOWER(game_key) = ?').bind(canonKey, aliasKey).run();
    } catch {}
    try {
      await env.DB.batch([
        env.DB.prepare(`
          INSERT OR IGNORE INTO game_metadata (
            game_key, title, steam_id, classification, source, confidence, evidence_json, fetched_at, updated_at
          )
          SELECT ?, title, COALESCE(steam_id, ?), classification, source, confidence, evidence_json, fetched_at, updated_at
          FROM game_metadata WHERE LOWER(game_key) = ?
        `).bind(canonKey, canonSteamId, aliasKey),
        env.DB.prepare('DELETE FROM game_metadata WHERE LOWER(game_key) = ?').bind(aliasKey),
      ]);
    } catch {}
    try {
      await env.DB.batch([
        env.DB.prepare(`
          DELETE FROM community_performance
          WHERE LOWER(game_key) = ?
            AND EXISTS (
              SELECT 1 FROM community_performance p2
              WHERE p2.uid = community_performance.uid AND p2.game_key = ?
            )
        `).bind(aliasKey, canonKey),
        env.DB.prepare(`
          UPDATE community_performance SET game_key = ? WHERE LOWER(game_key) = ?
        `).bind(canonKey, aliasKey),
      ]);
    } catch {}
  }

  return { libraryMerged, sessionsMerged, otherTablesUpdated };
}

/**
 * Merges duplicate `s_<steamId>` and title-equivalent `t_*` entries in `game_covers`
 * into their single canonical Steam AppID key (preserving `/api/images/...` cloud URLs)
 * and propagates the merge across every D1 table.
 */
export async function dedupeServerGameKeys(env: Env): Promise<ServerDedupeStats> {
  const allCovers = (await env.DB.prepare(
    'SELECT game_key, title, steam_id, cover_url, banner_url, updated_at FROM game_covers'
  ).all<{
    game_key: string;
    title: string | null;
    steam_id: number | null;
    cover_url: string | null;
    banner_url: string | null;
    updated_at: string | null;
  }>()).results || [];

  const aliasPairs: Array<[string, string]> = [];
  const byKey = new Map<string, (typeof allCovers)[number]>();
  for (const row of allCovers) {
    byKey.set(row.game_key.toLowerCase(), row);
  }

  let coversMerged = 0;

  const mergeCoverRows = async (aliasRow: (typeof allCovers)[number], canonKey: string, canonSteamId: number | null) => {
    const target = byKey.get(canonKey.toLowerCase());
    const nextCover = pickPreferredArtwork(target?.cover_url, aliasRow.cover_url);
    const nextBanner = pickPreferredArtwork(target?.banner_url, aliasRow.banner_url);
    const nextTitle = (target?.title && target.title.trim() ? target.title : aliasRow.title || canonKey).trim();
    const nextSteamId = isValidSteamId(target?.steam_id) ?? canonSteamId ?? isValidSteamId(aliasRow.steam_id);

    await env.DB.batch([
      env.DB.prepare(`
        INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(game_key) DO UPDATE SET
          title = COALESCE(NULLIF(excluded.title, ''), game_covers.title),
          steam_id = COALESCE(excluded.steam_id, game_covers.steam_id),
          cover_url = excluded.cover_url,
          banner_url = excluded.banner_url,
          updated_at = datetime('now')
      `).bind(canonKey, nextTitle, nextSteamId, nextCover, nextBanner),
      env.DB.prepare('DELETE FROM game_covers WHERE game_key = ?').bind(aliasRow.game_key),
    ]);

    byKey.delete(aliasRow.game_key.toLowerCase());
    byKey.set(canonKey.toLowerCase(), {
      game_key: canonKey,
      title: nextTitle,
      steam_id: nextSteamId,
      cover_url: nextCover,
      banner_url: nextBanner,
      updated_at: new Date().toISOString(),
    });
    aliasPairs.push([aliasRow.game_key, canonKey]);
    coversMerged++;
  };

  // Step A: canonicalize s_<digits> rows in game_covers -> <digits>
  for (const row of allCovers) {
    const m = /^s_(\d+)$/i.exec(row.game_key);
    if (!m) continue;
    const sid = isValidSteamId(m[1]);
    if (!sid) continue;
    await mergeCoverRows(row, String(sid), sid);
  }

  // Build Steam index by normalized title (excluding known non-Steam identities)
  const steamByNormTitle = new Map<string, { gameKey: string; steamId: number }>();
  for (const row of byKey.values()) {
    const sid = isValidSteamId(row.steam_id);
    if (!sid || !row.title) continue;
    if (findNonSteamIdentityByTitle(row.title)) continue;
    const norm = normalizeTitleForDedup(row.title);
    if (norm.length >= 4 && !steamByNormTitle.has(norm)) {
      steamByNormTitle.set(norm, { gameKey: String(sid), steamId: sid });
    }
  }

  // Step B: merge t_* rows matching a Steam game's normalized title -> <steamId>
  for (const row of Array.from(byKey.values())) {
    if (!row.game_key.startsWith('t_')) continue;
    const canonNonSteam = canonicalNonSteamGameKey(row.game_key);
    if (row.title && findNonSteamIdentityByTitle(row.title)) {
      if (canonNonSteam !== row.game_key) {
        await mergeCoverRows(row, canonNonSteam, null);
      }
      continue;
    }
    const rowSid = isValidSteamId(row.steam_id);
    if (rowSid) {
      await mergeCoverRows(row, String(rowSid), rowSid);
      continue;
    }
    if (row.title) {
      const matched = steamByNormTitle.get(normalizeTitleForDedup(row.title));
      if (matched) {
        await mergeCoverRows(row, matched.gameKey, matched.steamId);
        continue;
      }
    }
    if (canonNonSteam !== row.game_key) {
      await mergeCoverRows(row, canonNonSteam, null);
    }
  }

  // Step C: also catch any orphan s_<digits> in user_library / user_sessions / ratings
  try {
    const orphanKeys = (await env.DB.prepare(`
      SELECT DISTINCT game_key FROM (
        SELECT game_key FROM user_library WHERE game_key GLOB 's_[0-9]*'
        UNION
        SELECT game_key FROM user_sessions WHERE game_key GLOB 's_[0-9]*'
        UNION
        SELECT game_key FROM ratings WHERE game_key GLOB 's_[0-9]*'
        UNION
        SELECT game_key FROM community_library WHERE game_key GLOB 's_[0-9]*'
      )
      LIMIT 200
    `).all<{ game_key: string }>()).results || [];
    for (const r of orphanKeys) {
      const m = /^s_(\d+)$/i.exec(r.game_key);
      if (!m) continue;
      const sid = isValidSteamId(m[1]);
      if (sid) aliasPairs.push([r.game_key, String(sid)]);
    }
  } catch {}

  const propagated = await mergeGameKeyAliases(env, aliasPairs);

  // Step D: invalidate cached ranking snapshots when anything changed
  if (coversMerged > 0 || propagated.libraryMerged > 0 || propagated.sessionsMerged > 0 || propagated.otherTablesUpdated > 0) {
    try {
      await env.DB.prepare('DELETE FROM community_rank_snapshots').run();
    } catch {}
  }

  return {
    coversMerged,
    ...propagated,
  };
}

export function normalizeImageKey(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const idx = url.indexOf('/api/images/');
  if (idx === -1) return null;
  const key = url.slice(idx + '/api/images/'.length).split('?')[0].trim();
  return key || null;
}

function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  // Numeric/hex IPv4 obfuscation (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return true;

  // IPv6 loopback, ULA, link-local, mapped IPv4
  if (host.includes(':')) {
    if (
      host === '::' ||
      host === '::1' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.includes('::ffff:')
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Validates external cover URLs against SSRF: HTTPS only, no embedded
 * credentials, standard port only, and no loopback/private/metadata hosts.
 */
export function isAllowedExternalImageUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  return !isPrivateOrLoopbackHost(parsed.hostname);
}

async function checkCoverRateLimit(
  env: Env,
  uid: string,
  action: string,
  max: number,
  seconds: number
): Promise<Response | null> {
  try {
    await rateLimit(env, uid, action, max, seconds);
    return null;
  } catch (err) {
    if (err instanceof CommunityError) {
      return errorResponse(err.message, err.status);
    }
    return null;
  }
}

async function requireAdmin(
  request: Request,
  env: Env
): Promise<{ user: AuthUser; error?: never } | { user?: never; error: Response }> {
  const user = await authenticate(request, env);
  if (!user) {
    return { error: errorResponse('Authentication required', 401) };
  }
  if (!isAdminUser(user, env)) {
    return { error: errorResponse('Admin access required', 403) };
  }
  return { user };
}

export interface CoverPropagationStats {
  userLibraryUpdated: number;
  ratingsUpdated: number;
  picksUpdated: number;
  votesUpdated: number;
}

/**
 * Propagates a master cover update across all D1 tables (`user_library`, `ratings`,
 * `community_picks`, `community_votes`) so every user and view sees the updated artwork.
 */
export async function propagateCoverAcrossTables(
  env: Env,
  params: {
    gameKey: string;
    title?: string | null;
    steamId?: number | null;
    coverUrl?: string | null;
    bannerUrl?: string | null;
  }
): Promise<CoverPropagationStats> {
  const cleanKey = sanitizeGameKey(params.gameKey);
  const title = (params.title || '').trim();
  const steamId = params.steamId && Number(params.steamId) > 0 ? Number(params.steamId) : null;
  const coverUrl = params.coverUrl ?? null;
  const bannerUrl = params.bannerUrl ?? null;

  let userLibraryUpdated = 0;
  let ratingsUpdated = 0;
  let picksUpdated = 0;
  let votesUpdated = 0;

  if (coverUrl || bannerUrl) {
    const steamAliasKey = steamId ? `s_${steamId}` : '';
    const libRes = await env.DB.prepare(`
      UPDATE user_library
      SET cover_url = COALESCE(?, cover_url),
          banner_url = COALESCE(?, banner_url),
          steam_id = COALESCE(?, steam_id),
          server_updated_at = datetime('now')
      WHERE lower(game_key) = ?
         OR (? != '' AND lower(game_key) = ?)
         OR (? IS NOT NULL AND steam_id = ?)
         OR (? != '' AND lower(trim(title)) = lower(?))
    `).bind(
      coverUrl,
      bannerUrl,
      steamId,
      cleanKey,
      steamAliasKey,
      steamAliasKey,
      steamId,
      steamId,
      title,
      title
    ).run();
    userLibraryUpdated = Number(libRes.meta?.changes || 0);
  }

  if (coverUrl) {
    const steamAliasKey = steamId ? `s_${steamId}` : '';
    const ratingsRes = await env.DB.prepare(`
      UPDATE ratings
      SET cover_url = ?,
          updated_at = datetime('now')
      WHERE lower(game_key) = ?
         OR (? != '' AND lower(game_key) = ?)
         OR (? != '' AND lower(trim(game_title)) = lower(?))
    `).bind(coverUrl, cleanKey, steamAliasKey, steamAliasKey, title, title).run();
    ratingsUpdated = Number(ratingsRes.meta?.changes || 0);

    try {
      await env.DB.prepare(`
        UPDATE community_library
        SET cover_url = ?
        WHERE lower(game_key) = ?
           OR (? != '' AND lower(game_key) = ?)
           OR (? IS NOT NULL AND steam_id = ?)
           OR (? != '' AND lower(trim(title)) = lower(?))
      `).bind(coverUrl, cleanKey, steamAliasKey, steamAliasKey, steamId, steamId, title, title).run();
    } catch {}

    const picksRes = await env.DB.prepare(`
      UPDATE community_picks
      SET cover_url = ?,
          updated_at = datetime('now')
      WHERE lower(game_key) = ?
         OR (? != '' AND lower(game_key) = ?)
         OR (? != '' AND lower(trim(game_title)) = lower(?))
    `).bind(coverUrl, cleanKey, steamAliasKey, steamAliasKey, title, title).run();
    picksUpdated = Number(picksRes.meta?.changes || 0);

    const votesRes = await env.DB.prepare(`
      UPDATE community_votes
      SET cover_url = ?
      WHERE lower(game_key) = ?
         OR (? != '' AND lower(game_key) = ?)
         OR (? != '' AND lower(trim(game_title)) = lower(?))
    `).bind(coverUrl, cleanKey, steamAliasKey, steamAliasKey, title, title).run();
    votesUpdated = Number(votesRes.meta?.changes || 0);
  }

  return {
    userLibraryUpdated,
    ratingsUpdated,
    picksUpdated,
    votesUpdated,
  };
}

/**
 * Reads image width/height from PNG, JPEG, or WebP headers without external deps.
 * Returns null if format cannot be parsed.
 */
function getImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  try {
    // PNG: 89 50 4E 47 ... IHDR width(16..19), height(20..23)
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
    }
    // WebP: RIFF....WEBP
    if (
      bytes.length >= 30 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58 && bytes.length >= 30) {
        const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        return { width: w, height: h };
      }
      if (bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x20 && bytes.length >= 30) {
        return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
      }
    }
    // JPEG: FF D8 ... SOF0..SOF3 (C0..C3)
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let i = 2;
      while (i + 8 < bytes.length) {
        if (bytes[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = bytes[i + 1];
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
          i += 2;
          continue;
        }
        if (i + 3 >= bytes.length) break;
        const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
        if (marker >= 0xc0 && marker <= 0xc3 && i + 8 < bytes.length) {
          const height = (bytes[i + 5] << 8) | bytes[i + 6];
          const width = (bytes[i + 7] << 8) | bytes[i + 8];
          return { width, height };
        }
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
  } catch {}
  return null;
}

const STEAM_PLACEHOLDER_MAX_BYTES = 6000;

function isLandscapeBytes(bytes: Uint8Array): boolean {
  const dims = getImageDimensions(bytes);
  return Boolean(dims && dims.width > dims.height);
}

function isSteamPlaceholderJpeg(url: string, mime: string, byteLength: number): boolean {
  return (
    mime === 'image/jpeg' &&
    /steamstatic\.com/i.test(url) &&
    byteLength > 0 &&
    byteLength < STEAM_PLACEHOLDER_MAX_BYTES
  );
}

function isCachedPlaceholderJpeg(imageKey: string, mime: string | null | undefined, byteLength: number): boolean {
  return (
    stripImageShardPrefix(imageKey).startsWith('cover_') &&
    String(mime || '').toLowerCase() === 'image/jpeg' &&
    byteLength > 0 &&
    byteLength < STEAM_PLACEHOLDER_MAX_BYTES
  );
}

/**
 * Downloads an external image from an HTTP/HTTPS URL and stores it in the cloud.
 * Returns the permanent cloud path (/api/images/...) or null if download failed.
 */
async function ingestExternalImage(
  url: string,
  keyPrefix: string,
  env: Env,
  kind: string,
  options?: { rejectLandscape?: boolean; uploadedBy?: string }
): Promise<string | null> {
  if (!url) return null;

  // Reuse cloud URLs only when the stored image actually exists.
  const internalKey = normalizeImageKey(url);
  if (internalKey) {
    if (internalKey.includes('/') || internalKey.includes('\\') || internalKey.includes('..')) return null;
    try {
      const check = await checkSingleImageUrl(url, env);
      return check.status === 'ok' ? `/api/images/${internalKey}` : null;
    } catch {
      return null;
    }
  }

  if (!isAllowedExternalImageUrl(url)) return null;

  if (options?.rejectLandscape && /\/(?:library_hero|header|capsule_616x353)\b/i.test(url)) {
    return null;
  }

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'GameVault/1.0 (Cover Ingestion Worker)' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });

    if (!res || !res.ok) return null;

    const rawMime = res.headers.get('content-type') || '';
    const mime = rawMime.split(';')[0].trim().toLowerCase();
    const ext = ALLOWED_CONTENT_TYPES[mime];
    if (!ext) return null;

    const bytes = await readBoundedBody(res, maxImageBytes(env));
    if (!hasValidImageSignature(bytes, mime)) return null;

    // Reject Steam CDN's tiny solid-grey/black placeholder JPEGs (< 6KB) for both poster & banner
    if (isSteamPlaceholderJpeg(url, mime, bytes.byteLength)) {
      return null;
    }

    if (options?.rejectLandscape && isLandscapeBytes(bytes)) {
      return null;
    }

    const key = `${keyPrefix}_${Date.now()}.${ext}`;
    const cloudUrl = await saveImageToCloud(key, bytes, mime, env, {
      kind,
      uploadedBy: options?.uploadedBy,
    });
    return cloudUrl;
  } catch (err) {
    console.warn(`[covers] Failed to ingest external image ${url}:`, err);
    return null;
  }
}

/**
 * GET /api/covers/:gameKey
 * Retrieves the single cloud source of truth cover metadata for a game.
 */
export const handleGetCover: RouteHandler = async (_request, env, ctx) => {
  const gameKey = ctx.params?.gameKey;
  if (!gameKey) {
    return errorResponse('Game key required', 400);
  }

  const cleanKey = sanitizeGameKey(gameKey);
  const { gameKey: canonKey, steamId } = canonicalCatalogKey(cleanKey);
  let row = await env.DB.prepare(
    'SELECT game_key, title, steam_id, cover_url, banner_url, created_at, updated_at FROM game_covers WHERE game_key = ?'
  ).bind(canonKey).first<any>();
  if (!row && steamId) {
    row = await env.DB.prepare(
      'SELECT game_key, title, steam_id, cover_url, banner_url, created_at, updated_at FROM game_covers WHERE game_key = ?'
    ).bind(`s_${steamId}`).first<any>();
  }

  if (!row) {
    return jsonResponse({
      found: false,
      gameKey: cleanKey,
    }, 404);
  }

  return jsonResponse({
    found: true,
    gameKey: row.game_key,
    title: row.title,
    steamId: row.steam_id,
    coverUrl: row.cover_url,
    bannerUrl: row.banner_url,
    updatedAt: row.updated_at,
  });
};

/**
 * POST /api/covers/cache
 * Central Ingestion: Given a game and optional source URLs, checks if our cloud
 * Reads the shared catalog. Administrators can populate missing artwork.
 */
export const handleCacheCover: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Authentication required', 401);
  }

  const isAdmin = isAdminUser(user, env);
  if (isAdmin) {
    const rateErr = await checkCoverRateLimit(env, user.uid, 'cover_cache', 60, 60);
    if (rateErr) return rateErr;
  }

  let body: CoverCachePayload;
  try {
    body = await readJsonBody(request, 16 * 1024) as CoverCachePayload;
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return errorResponse(error.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  if (!body || !body.gameKey || typeof body.gameKey !== 'string') {
    return errorResponse('gameKey is required', 400);
  }

  for (const candidateUrl of [body.sourcePosterUrl, body.sourceBannerUrl]) {
    if (candidateUrl && !normalizeImageKey(candidateUrl) && !isAllowedExternalImageUrl(candidateUrl)) {
      return errorResponse('Invalid external image URL', 400);
    }
  }

  const title = (typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '') || 'Unknown Game';
  const resolvedKey = canonicalCatalogKey(body.gameKey, title, body.steamId != null ? Number(body.steamId) : null);
  const gameKey = resolvedKey.gameKey;
  const steamId = resolvedKey.steamId;

  if (isNonGameEntry({ gameKey, title, steamId }) || await isBlockedGameKey(env, body.gameKey, gameKey)) {
    return jsonResponse({
      gameKey,
      title,
      steamId: null,
      coverUrl: null,
      bannerUrl: null,
      fromCache: false,
    });
  }

  // 1. Check if already cached in cloud
  const existing = await env.DB.prepare(
    'SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers WHERE game_key = ?'
  ).bind(gameKey).first<any>();

  if (!isAdmin) {
    return jsonResponse({
      gameKey,
      title: existing?.title || title,
      steamId: existing?.steam_id ?? null,
      coverUrl: existing?.cover_url ?? null,
      bannerUrl: existing?.banner_url ?? null,
      fromCache: Boolean(existing),
    });
  }

  const isCoverCached = existing?.cover_url && existing.cover_url.startsWith('/api/images/');
  const isBannerCached = existing?.banner_url && existing.banner_url.startsWith('/api/images/');

  // If both cover and banner are already stored on our cloud, return immediately!
  if (isCoverCached && isBannerCached) {
    return jsonResponse({
      gameKey,
      title: existing.title || title,
      steamId: existing.steam_id || steamId,
      coverUrl: existing.cover_url,
      bannerUrl: existing.banner_url,
      fromCache: true,
    });
  }

  let finalCoverUrl = isCoverCached ? existing.cover_url : null;
  let finalBannerUrl = isBannerCached ? existing.banner_url : null;
  const triedUrls = new Set<string>();
  let igdbPromise: Promise<Array<{ id: number; name: string; posterUrl: string | null; bannerUrl: string | null }>> | null = null;
  const getIgdb = () => {
    if (!igdbPromise) {
      igdbPromise = title ? searchIgdbCandidates(env, title, steamId) : Promise.resolve([]);
    }
    return igdbPromise;
  };
  const tryIngest = async (
    url: string | null | undefined,
    keyPrefix: string,
    kind: string,
    opts?: { rejectLandscape?: boolean; uploadedBy?: string }
  ): Promise<string | null> => {
    if (!url || triedUrls.has(url)) return null;
    triedUrls.add(url);
    return ingestExternalImage(url, keyPrefix, env, kind, opts);
  };

  // 2. Ingest Poster if not yet cached (strictly portrait/square — never landscape banners)
  if (!finalCoverUrl) {
    let sourcePoster = body.sourcePosterUrl;
    if (!sourcePoster && steamId) {
      sourcePoster = `${STEAM_STATIC_CDN_BASE}/${steamId}/library_600x900_2x.jpg`;
    }
    if (sourcePoster) {
      finalCoverUrl = await tryIngest(
        sourcePoster,
        `cover_${gameKey}_poster`,
        'cover_poster',
        { rejectLandscape: true, uploadedBy: user.uid }
      );
    }
    // Fallback: smaller 600x900 if 2x failed
    if (!finalCoverUrl && steamId) {
      finalCoverUrl = await tryIngest(
        `${STEAM_STATIC_CDN_BASE}/${steamId}/library_600x900.jpg`,
        `cover_${gameKey}_poster`,
        'cover_poster',
        { rejectLandscape: true, uploadedBy: user.uid }
      );
    }
    // Fallback: IGDB (Twitch) canonical 2:3 poster if server Twitch credentials are configured
    if (!finalCoverUrl && title) {
      const igdb = await getIgdb();
      for (const cand of igdb) {
        if (!finalCoverUrl && cand.posterUrl) {
          finalCoverUrl = await tryIngest(cand.posterUrl, `cover_${gameKey}_poster`, 'cover_poster', {
            rejectLandscape: true,
            uploadedBy: user.uid,
          });
        }
        if (!finalBannerUrl && cand.bannerUrl) {
          finalBannerUrl = await tryIngest(cand.bannerUrl, `cover_${gameKey}_banner`, 'cover_banner', {
            uploadedBy: user.uid,
          });
        }
        if (finalCoverUrl) break;
      }
    }
  }

  // 3. Ingest Banner if not yet cached
  if (!finalBannerUrl) {
    let sourceBanner = body.sourceBannerUrl;
    if (!sourceBanner && steamId) {
      sourceBanner = `${STEAM_STATIC_CDN_BASE}/${steamId}/library_hero.jpg`;
    }
    if (sourceBanner) {
      finalBannerUrl = await tryIngest(
        sourceBanner,
        `cover_${gameKey}_banner`,
        'cover_banner',
        { uploadedBy: user.uid }
      );
    }
    // Fallback: header.jpg
    if (!finalBannerUrl && steamId) {
      finalBannerUrl = await tryIngest(
        `${STEAM_STATIC_CDN_BASE}/${steamId}/header.jpg`,
        `cover_${gameKey}_banner`,
        'cover_banner',
        { uploadedBy: user.uid }
      );
    }
    // Fallback: IGDB banner if Steam had none
    if (!finalBannerUrl && title) {
      const igdb = await getIgdb();
      for (const cand of igdb) {
        if (!cand.bannerUrl) continue;
        finalBannerUrl = await tryIngest(cand.bannerUrl, `cover_${gameKey}_banner`, 'cover_banner', {
          uploadedBy: user.uid,
        });
        if (finalBannerUrl) break;
      }
    }
  }

  // Only reuse poster as banner fallback; NEVER put a horizontal banner into the vertical poster slot
  if (!finalBannerUrl && finalCoverUrl) finalBannerUrl = finalCoverUrl;

  // 4. Save into game_covers master catalog (never overwrite an already-cached cloud cover)
  if (finalCoverUrl || finalBannerUrl) {
    await env.DB.prepare(`
      INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(game_key) DO UPDATE SET
        title = COALESCE(NULLIF(game_covers.title, ''), excluded.title),
        steam_id = COALESCE(game_covers.steam_id, excluded.steam_id),
        cover_url = CASE
          WHEN game_covers.cover_url LIKE '/api/images/%' THEN game_covers.cover_url
          ELSE COALESCE(excluded.cover_url, game_covers.cover_url)
        END,
        banner_url = CASE
          WHEN game_covers.banner_url LIKE '/api/images/%' THEN game_covers.banner_url
          ELSE COALESCE(excluded.banner_url, game_covers.banner_url)
        END,
        updated_at = datetime('now')
    `).bind(
      gameKey,
      title,
      steamId,
      finalCoverUrl,
      finalBannerUrl
    ).run();

    // Clean up any stale s_<steamId> or t_* duplicate in game_covers when a valid Steam ID exists
    if (steamId && steamId > 0 && steamId < 2147483647 && !gameKey.startsWith('t_')) {
      const dups = (await env.DB.prepare(
        `SELECT game_key, cover_url, banner_url FROM game_covers
         WHERE game_key != ?
           AND (game_key = ? OR (game_key LIKE 't\\_%' ESCAPE '\\' AND (steam_id = ? OR LOWER(TRIM(title)) = LOWER(TRIM(?)))))`
      ).bind(gameKey, `s_${steamId}`, steamId, title).all<{ game_key: string; cover_url: string | null; banner_url: string | null }>()).results || [];
      if (dups.length > 0) {
        let mergedCover = finalCoverUrl;
        let mergedBanner = finalBannerUrl;
        for (const d of dups) {
          mergedCover = pickPreferredArtwork(mergedCover, d.cover_url);
          mergedBanner = pickPreferredArtwork(mergedBanner, d.banner_url);
        }
        await env.DB.prepare(
          `UPDATE game_covers SET cover_url = ?, banner_url = ?, updated_at = datetime('now') WHERE game_key = ?`
        ).bind(mergedCover, mergedBanner, gameKey).run();
        await env.DB.batch(dups.map((d) => env.DB.prepare('DELETE FROM game_covers WHERE game_key = ?').bind(d.game_key)));
        finalCoverUrl = mergedCover;
        finalBannerUrl = mergedBanner;
      }
    }
  }

  return jsonResponse({
    gameKey,
    title,
    steamId,
    coverUrl: finalCoverUrl,
    bannerUrl: finalBannerUrl,
    fromCache: false,
  });
};

/**
 * POST /api/covers/upload
 * Saves personal artwork for desktop users and updates the shared catalog for administrators.
 */
export const handleUploadCover: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Authentication required', 401);
  }

  const url = new URL(request.url);
  const gameKeyParam = url.searchParams.get('gameKey') || request.headers.get('X-Game-Key');
  const typeParam = url.searchParams.get('type') || request.headers.get('X-Cover-Type') || 'poster';
  const titleParam = (url.searchParams.get('title') || request.headers.get('X-Game-Title') || 'Unknown Game').trim().slice(0, 200);
  const steamIdParam = url.searchParams.get('steamId') || request.headers.get('X-Steam-Id');

  if (!gameKeyParam) {
    return errorResponse('gameKey parameter or X-Game-Key header required', 400);
  }

  const type = typeParam === 'banner' ? 'banner' : 'poster';
  const rawSteamId = steamIdParam && Number(steamIdParam) > 0 ? Number(steamIdParam) : null;
  const resolvedUpload = canonicalCatalogKey(gameKeyParam, titleParam, rawSteamId);
  const gameKey = resolvedUpload.gameKey;
  if (!gameKey) {
    return errorResponse('Invalid gameKey', 400);
  }
  const steamId = resolvedUpload.steamId;

  if (!isAdminUser(user, env)) {
    return uploadUserImage(request, env, user, `cover_${type}`, { gameKey, type });
  }
  const rateErr = await checkCoverRateLimit(env, user.uid, 'cover_upload', 20, 300);
  if (rateErr) return rateErr;

  const rawContentType = request.headers.get('Content-Type') || '';
  const mime = rawContentType.split(';')[0].trim().toLowerCase();
  const ext = ALLOWED_CONTENT_TYPES[mime];
  if (!ext) {
    return errorResponse('Unsupported image type. Allowed: image/png, image/jpeg, image/webp, image/gif', 415);
  }

  const buffer = await readBoundedBody(request, maxImageBytes(env));
  if (buffer.byteLength === 0) {
    return errorResponse('Empty image payload', 400);
  }
  if (!hasValidImageSignature(buffer, mime)) {
    return errorResponse('Invalid image file signature', 400);
  }

  const key = `cover_${gameKey}_${type}_${Date.now()}.${ext}`;
  const cloudUrl = await saveImageToCloud(key, buffer, mime, env, {
    uploadedBy: user.uid,
    kind: `cover_${type}`,
  });

  // Update game_covers
  const coverUpdate = type === 'poster' ? cloudUrl : null;
  const bannerUpdate = type === 'banner' ? cloudUrl : null;

  await env.DB.prepare(`
    INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(game_key) DO UPDATE SET
      title = excluded.title,
      steam_id = COALESCE(excluded.steam_id, game_covers.steam_id),
      cover_url = CASE WHEN ? IS NOT NULL THEN ? ELSE game_covers.cover_url END,
      banner_url = CASE WHEN ? IS NOT NULL THEN ? ELSE game_covers.banner_url END,
      updated_at = datetime('now')
  `).bind(
    gameKey,
    titleParam,
    steamId,
    coverUpdate,
    bannerUpdate,
    coverUpdate,
    coverUpdate,
    bannerUpdate,
    bannerUpdate
  ).run();

  return jsonResponse({
    success: true,
    gameKey,
    type,
    url: cloudUrl,
  }, 201);
};

/**
 * GET /api/admin/config
 * Public auth config for the Admin Web Dashboard.
 */
export const handleAdminConfig: RouteHandler = async (_request, env) => {
  return jsonResponse({
    webGoogleClientId: env.WEB_GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_ID || '',
    hasSeparateWebClientId: Boolean(env.WEB_GOOGLE_CLIENT_ID),
  });
};

/**
 * GET /api/admin/me
 * Verifies current session belongs to an administrator and returns overview stats.
 */
export const handleAdminMe: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const summary = new URL(request.url).searchParams.get('summary');
  if (summary === 'auth') return jsonResponse({ user: auth.user, isAdmin: true });
  if (summary === '1') {
    const [users, growth, dailyActive] = await Promise.all([
      adminUserCount(env),
      env.DB.prepare('SELECT day, added, removed FROM admin_user_growth ORDER BY day')
        .all().catch(() => null),
      env.DB.prepare('SELECT day, active_users AS active FROM admin_daily_active_stats ORDER BY day DESC LIMIT 400')
        .all<{ day: string; active: number }>().catch(() => null),
    ]);
    return jsonResponse({
      user: auth.user, isAdmin: true, usersCount: users?.total ?? 0,
      growth: growth?.results, dailyActive: dailyActive?.results ? [...dailyActive.results].reverse() : undefined,
      today: new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10),
    });
  }
  const stats = await collectAdminStats(env);
  return jsonResponse({
    user: auth.user,
    isAdmin: true,
    stats,
  });
};

async function collectAdminStats(env: Env) {
  const [coversRow, libRow, ratingsRow, storedImagesCount, usersRow, onlineUsersRow] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS total,
      COUNT(*) FILTER (WHERE cover_url IS NULL OR cover_url = '' OR banner_url IS NULL OR banner_url = '') AS missing,
      COUNT(*) FILTER (WHERE (cover_url LIKE 'http%' AND cover_url NOT LIKE '%/api/images/%')
        OR (banner_url LIKE 'http%' AND banner_url NOT LIKE '%/api/images/%')) AS external,
      COUNT(*) FILTER (WHERE cover_url LIKE '/api/images/%' AND banner_url LIKE '/api/images/%') AS cloud
      FROM game_covers`).first<any>(),
    env.DB.prepare('SELECT count(*) as total FROM user_library WHERE is_deleted = 0').first<any>(),
    env.DB.prepare('SELECT count(*) as total FROM ratings').first<any>(),
    countStoredImagesAcrossD1(env).catch(() => 0),
    adminUserCount(env),
    env.DB.prepare("SELECT count(*) as total FROM users WHERE is_online = 1 AND last_active_at >= datetime('now', '-12 hours')")
      .first<any>()
      .catch(() => ({ total: 0 })),
  ]);

  return {
    totalCovers: Number(coversRow?.total || 0),
    missingCovers: Number(coversRow?.missing || 0),
    externalCovers: Number(coversRow?.external || 0),
    cloudCovers: Number(coversRow?.cloud || 0),
    libraryGamesCount: Number(libRow?.total || 0),
    reviewsCount: Number(ratingsRow?.total || 0),
    storedImagesCount,
    usersCount: Number(usersRow?.total || 0),
    onlineUsersCount: Number(onlineUsersRow?.total || 0),
  };
}

/**
 * GET /api/admin/covers
 * Lists or searches cloud game covers with filtering and pagination for administrators.
 */
export const handleAdminGetCovers: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const query = (url.searchParams.get('query') || '').trim();
  const filter = (url.searchParams.get('filter') || 'all').trim().toLowerCase();
  const limitParam = parseInt(url.searchParams.get('limit') || '50', 10);
  const limit = Math.max(1, Math.min(isNaN(limitParam) ? 50 : limitParam, 200));
  const offsetParam = parseInt(url.searchParams.get('offset') || '0', 10);
  const offset = Math.max(0, isNaN(offsetParam) ? 0 : offsetParam);

  // Search and pagination are read-only. The admin scan button uses POST /covers/discover.
  const conditions: string[] = [];
  const binds: any[] = [];

  if (query) {
    const term = `%${query.toLowerCase()}%`;
    conditions.push('(lower(game_key) LIKE ? OR lower(title) LIKE ? OR CAST(steam_id AS TEXT) LIKE ?)');
    binds.push(term, term, term);
  }

  if (filter === 'missing') {
    conditions.push("(cover_url IS NULL OR cover_url = '' OR banner_url IS NULL OR banner_url = '')");
  } else if (filter === 'external') {
    conditions.push(
      "((cover_url LIKE 'http%' AND cover_url NOT LIKE '%/api/images/%') OR (banner_url LIKE 'http%' AND banner_url NOT LIKE '%/api/images/%'))"
    );
  } else if (filter === 'cloud') {
    conditions.push("(cover_url LIKE '/api/images/%' AND banner_url LIKE '/api/images/%')");
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const stats = url.searchParams.get('stats') === '0' ? undefined : await collectAdminStats(env);

  const rows = await env.DB.prepare(
    `SELECT game_key, title, steam_id, cover_url, banner_url, created_at, updated_at
     FROM game_covers ${whereClause}
     ORDER BY updated_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...binds, limit, offset)
    .all();

  const pageSize = (rows.results || []).length;
  let total = offset + pageSize;
  if (stats && !whereClause) {
    total = stats.totalCovers;
  } else if (pageSize === limit || (offset > 0 && !pageSize)) {
    total = Number((await env.DB.prepare(`SELECT count(*) as total FROM game_covers ${whereClause}`)
      .bind(...binds).first<{ total: number }>())?.total || 0);
  }

  return jsonResponse({
    covers: rows.results || [],
    total,
    limit,
    offset,
    stats,
  });
};

/**
 * PUT /api/admin/covers/:gameKey
 * Updates or overrides game covers in the cloud master catalog and propagates
 * the updated artwork across all server tables (admin only).
 */
export const handleAdminUpdateCover: RouteHandler = async (request, env, ctx) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const gameKeyParam = ctx.params?.gameKey;
  if (!gameKeyParam) {
    return errorResponse('gameKey parameter is required', 400);
  }
  const rawCleanKey = sanitizeGameKey(gameKeyParam);

  let body: any;
  try {
    body = await readJsonBody(request, 32 * 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  const existing = await env.DB.prepare(
    'SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers WHERE game_key = ?'
  ).bind(rawCleanKey).first<any>();

  const title = body.title !== undefined ? String(body.title).trim() : (existing?.title || rawCleanKey);
  const steamId = body.steamId !== undefined ? (isValidSteamId(body.steamId)) : isValidSteamId(existing?.steam_id);
  const shouldCanonicalizeKey = rawCleanKey.startsWith('s_') || rawCleanKey.startsWith('t_');
  const cleanKey = shouldCanonicalizeKey
    ? canonicalCatalogKey(rawCleanKey, title, steamId).gameKey
    : rawCleanKey;
  const canonicalExisting = cleanKey !== rawCleanKey
    ? await env.DB.prepare(
        'SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers WHERE game_key = ?'
      ).bind(cleanKey).first<any>()
    : existing;

  let coverUrl: string | null = pickPreferredArtwork(canonicalExisting?.cover_url, existing?.cover_url);
  let bannerUrl: string | null = pickPreferredArtwork(canonicalExisting?.banner_url, existing?.banner_url);

  // Process poster/cover URL update
  if (body.sourcePosterUrl) {
    const ingested = await ingestExternalImage(body.sourcePosterUrl, `cover_${cleanKey}_poster`, env, 'cover_poster');
    if (!ingested) return errorResponse('Không thể tải và lưu Poster lên Cloud. Bìa cũ được giữ nguyên.', 502);
    coverUrl = ingested;
  } else if (body.coverUrl !== undefined) {
    if (body.coverUrl === null || body.coverUrl === '') {
      coverUrl = null;
    } else {
      const ingested = await ingestExternalImage(String(body.coverUrl), `cover_${cleanKey}_poster`, env, 'cover_poster');
      if (!ingested) return errorResponse('Không thể tải và lưu Poster lên Cloud. Bìa cũ được giữ nguyên.', 502);
      coverUrl = ingested;
    }
  }

  // Process banner URL update
  if (body.sourceBannerUrl) {
    const ingested = await ingestExternalImage(body.sourceBannerUrl, `cover_${cleanKey}_banner`, env, 'cover_banner');
    if (!ingested) return errorResponse('Không thể tải và lưu Banner lên Cloud. Bìa cũ được giữ nguyên.', 502);
    bannerUrl = ingested;
  } else if (body.bannerUrl !== undefined) {
    if (body.bannerUrl === null || body.bannerUrl === '') {
      bannerUrl = null;
    } else {
      const ingested = await ingestExternalImage(String(body.bannerUrl), `cover_${cleanKey}_banner`, env, 'cover_banner');
      if (!ingested) return errorResponse('Không thể tải và lưu Banner lên Cloud. Bìa cũ được giữ nguyên.', 502);
      bannerUrl = ingested;
    }
  }

  await env.DB.prepare(`
    INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(game_key) DO UPDATE SET
      title = excluded.title,
      steam_id = excluded.steam_id,
      cover_url = excluded.cover_url,
      banner_url = excluded.banner_url,
      updated_at = datetime('now')
  `).bind(cleanKey, title, steamId, coverUrl, bannerUrl).run();

  if (cleanKey !== rawCleanKey) {
    await env.DB.prepare('DELETE FROM game_covers WHERE game_key = ?').bind(rawCleanKey).run();
    await mergeGameKeyAliases(env, [[rawCleanKey, cleanKey]]);
  }

  try {
    await env.DB.prepare('DELETE FROM blocked_game_keys WHERE game_key = ?').bind(cleanKey).run();
  } catch {}

  const syncStats = await propagateCoverAcrossTables(env, {
    gameKey: cleanKey,
    title,
    steamId,
    coverUrl,
    bannerUrl,
  });

  const updated = await env.DB.prepare(
    'SELECT game_key, title, steam_id, cover_url, banner_url, created_at, updated_at FROM game_covers WHERE game_key = ?'
  ).bind(cleanKey).first<any>();

  return jsonResponse({
    success: true,
    gameKey: cleanKey,
    cover: updated,
    syncStats,
  });
};

/**
 * POST /api/admin/covers/:gameKey/upload
 * Admin-authenticated binary image upload that updates game_covers and propagates
 * the new image across all server tables.
 */
export const handleAdminUploadCover: RouteHandler = async (request, env, ctx) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const gameKeyParam = ctx.params?.gameKey;
  if (!gameKeyParam) {
    return errorResponse('gameKey parameter is required', 400);
  }
  const cleanKey = sanitizeGameKey(gameKeyParam);

  const url = new URL(request.url);
  const typeParam = url.searchParams.get('type') || request.headers.get('X-Cover-Type') || 'poster';
  const type = typeParam === 'banner' ? 'banner' : 'poster';

  const existing = await env.DB.prepare(
    'SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers WHERE game_key = ?'
  ).bind(cleanKey).first<any>();

  const titleParam = (url.searchParams.get('title') || request.headers.get('X-Game-Title') || existing?.title || cleanKey).trim();
  const steamIdRaw = url.searchParams.get('steamId') || request.headers.get('X-Steam-Id');
  const steamId = steamIdRaw && Number(steamIdRaw) > 0 ? Number(steamIdRaw) : (existing?.steam_id || null);

  const rawContentType = request.headers.get('Content-Type') || '';
  const mime = rawContentType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_CONTENT_TYPES[mime]) {
    return errorResponse('Unsupported image type. Allowed: png, jpg, webp, gif', 415);
  }
  const ext = ALLOWED_CONTENT_TYPES[mime];

  const buffer = await readBoundedBody(request, maxImageBytes(env));
  if (buffer.byteLength === 0) {
    return errorResponse('Empty image payload', 400);
  }
  if (!hasValidImageSignature(buffer, mime)) {
    return errorResponse('Invalid image file signature', 415);
  }

  const key = `cover_${cleanKey}_${type}_${Date.now()}.${ext}`;
  const cloudUrl = await saveImageToCloud(key, buffer, mime, env, {
    uploadedBy: auth.user.uid,
    kind: `admin_cover_${type}`,
  });

  const nextCoverUrl = type === 'poster' ? cloudUrl : (existing?.cover_url || null);
  const nextBannerUrl = type === 'banner' ? cloudUrl : (existing?.banner_url || null);

  await env.DB.prepare(`
    INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(game_key) DO UPDATE SET
      title = excluded.title,
      steam_id = COALESCE(excluded.steam_id, game_covers.steam_id),
      cover_url = excluded.cover_url,
      banner_url = excluded.banner_url,
      updated_at = datetime('now')
  `).bind(cleanKey, titleParam, steamId, nextCoverUrl, nextBannerUrl).run();

  try {
    await env.DB.prepare('DELETE FROM blocked_game_keys WHERE game_key = ?').bind(cleanKey).run();
  } catch {}

  const syncStats = await propagateCoverAcrossTables(env, {
    gameKey: cleanKey,
    title: titleParam,
    steamId,
    coverUrl: nextCoverUrl,
    bannerUrl: nextBannerUrl,
  });

  const updated = await env.DB.prepare(
    'SELECT game_key, title, steam_id, cover_url, banner_url, created_at, updated_at FROM game_covers WHERE game_key = ?'
  ).bind(cleanKey).first<any>();

  return jsonResponse({
    success: true,
    gameKey: cleanKey,
    type,
    url: cloudUrl,
    cover: updated,
    syncStats,
  }, 201);
};

async function discoverGamesIntoCatalog(
  env: Env
): Promise<{ discovered: number; totalCovers: number; merged: ServerDedupeStats }> {
  // First merge existing s_<id> and title-matching t_* duplicates across all tables
  const merged = await dedupeServerGameKeys(env);

  const discoveredRows = await env.DB.prepare(`
    SELECT lower(game_key) AS game_key,
           MAX(title) AS title,
           MAX(steam_id) AS steam_id,
           MAX(cover_url) AS cover_url,
           MAX(banner_url) AS banner_url
    FROM (
      SELECT game_key, title, steam_id, cover_url, banner_url FROM user_library WHERE is_deleted = 0
      UNION ALL
      SELECT game_key, game_title AS title, NULL AS steam_id, cover_url, NULL AS banner_url FROM ratings
      UNION ALL
      SELECT game_key, game_title AS title, NULL AS steam_id, cover_url, NULL AS banner_url FROM community_picks WHERE game_key IS NOT NULL AND game_key != ''
      UNION ALL
      SELECT game_key, game_title AS title, NULL AS steam_id, cover_url, NULL AS banner_url FROM community_votes
    ) all_games
    WHERE game_key IS NOT NULL AND trim(game_key) != ''
    GROUP BY lower(game_key)
  `).all<any>();

  const blockedSet = new Set<string>();
  try {
    const blockedRows = await env.DB.prepare('SELECT game_key FROM blocked_game_keys').all<{ game_key: string }>();
    for (const b of blockedRows.results || []) {
      if (b.game_key) blockedSet.add(String(b.game_key).toLowerCase());
    }
  } catch {}

  const existingCoverRows = (await env.DB.prepare('SELECT game_key, title, steam_id FROM game_covers')
    .all<{ game_key: string; title: string | null; steam_id: number | null }>()).results || [];
  const existingKeys = new Set(existingCoverRows.map((row) => row.game_key.toLowerCase()));
  const existingSteamNormTitles = new Set<string>();
  for (const row of existingCoverRows) {
    if (isValidSteamId(row.steam_id) && row.title && !findNonSteamIdentityByTitle(row.title)) {
      const norm = normalizeTitleForDedup(row.title);
      if (norm.length >= 4) existingSteamNormTitles.add(norm);
    }
  }

  let inserted = 0;
  for (const row of discoveredRows.results || []) {
    const rawKey = sanitizeGameKey(row.game_key);
    const rawSteamId = isValidSteamId(row.steam_id);
    if (!rawKey || rawKey === '2147483647' || isNonGameEntry({ gameKey: rawKey, title: row.title, steamId: rawSteamId })) {
      continue;
    }
    const resolved = canonicalCatalogKey(rawKey, row.title, rawSteamId);
    const cleanKey = resolved.gameKey;
    const validSteamId = resolved.steamId;
    if (blockedSet.has(rawKey.toLowerCase()) || blockedSet.has(cleanKey.toLowerCase())) {
      continue;
    }
    const cleanTitle = (row.title || cleanKey).trim();

    if (existingKeys.has(cleanKey.toLowerCase())) continue;

    // Skip inserting a t_* row if a valid Steam ID entry already exists for the same normalized title
    if (cleanKey.startsWith('t_') && !findNonSteamIdentityByTitle(cleanTitle)) {
      const norm = normalizeTitleForDedup(cleanTitle);
      if (norm.length >= 4 && existingSteamNormTitles.has(norm)) continue;
    }

    await env.DB.prepare(`
      INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
    `).bind(
      cleanKey,
      cleanTitle,
      validSteamId,
      row.cover_url || null,
      row.banner_url || null
    ).run();
    existingKeys.add(cleanKey.toLowerCase());
    if (validSteamId && !findNonSteamIdentityByTitle(cleanTitle)) {
      const norm = normalizeTitleForDedup(cleanTitle);
      if (norm.length >= 4) existingSteamNormTitles.add(norm);
    }
    inserted++;
  }

  const totalRow = await env.DB.prepare('SELECT count(*) as total FROM game_covers').first<any>();
  return {
    discovered: inserted,
    totalCovers: Number(totalRow?.total || 0),
    merged,
  };
}

/**
 * POST /api/admin/covers/discover
 * Discovers games from user_library, ratings, community_picks, and community_votes
 * that are not yet registered in game_covers.
 */
export const handleAdminDiscoverGames: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const result = await discoverGamesIntoCatalog(env);
  return jsonResponse({
    success: true,
    ...result,
  });
};

const ALLOWED_IGDB_SIZES = new Set(['t_cover_big_2x', 't_cover_big', 't_1080p', 't_720p']);

/**
 * GET /api/admin/igdb-image/:size/:imageId
 * Proxies IGDB cover/artwork JPEGs through Cloudflare Edge so Admin previews
 * work even when images.igdb.com is unreachable from the user's ISP.
 */
export const handleProxyIgdbImage: RouteHandler = async (_request, _env, ctx) => {
  const size = String(ctx.params?.size || '').trim();
  const imageId = String(ctx.params?.imageId || '').trim();
  if (!ALLOWED_IGDB_SIZES.has(size) || !/^[a-z0-9_]{4,32}\.jpg$/i.test(imageId)) {
    return errorResponse('Invalid IGDB image parameters', 400);
  }
  const targetUrl = `${IGDB_IMAGE_CDN}/${size}/${imageId}`;
  try {
    const res = await fetch(targetUrl, {
      headers: { 'User-Agent': 'GameVault/1.0 (Admin IGDB Preview)' },
    });
    if (!res.ok || !res.body) {
      return errorResponse('IGDB image not found', res.status || 404);
    }
    return new Response(res.body, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return errorResponse('Failed to fetch IGDB image', 502);
  }
};

/**
 * POST /api/admin/covers/igdb-search
 * Searches IGDB (Twitch) for canonical 2:3 posters and 16:9 artworks when
 * TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are configured on the Worker.
 */
export const handleAdminIgdbSearch: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
    return jsonResponse({
      configured: false,
      results: [],
      message: 'Chưa cấu hình TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET trên Worker.',
    });
  }

  let body: any = {};
  try {
    body = await readOptionalJsonBody(request, 16 * 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    body = {};
  }

  const query = String(body?.query || '').trim();
  const steamId = body?.steamId ? Number(body.steamId) : null;
  if (!query && !steamId) {
    return errorResponse('query or steamId is required', 400);
  }

  const results = (await searchIgdbCandidates(env, query, steamId)).map(
    ({ id, name, posterUrl, bannerUrl }) => ({ id, name, posterUrl, bannerUrl })
  );
  return jsonResponse({
    configured: true,
    results,
  });
};

/**
 * GET /api/covers/igdb-fallback?title=...&steamId=...
 * Read-only, edge-cached IGDB artwork fallback for the Desktop App when Steam CDN
 * returns 404 or a tiny placeholder JPEG (<6KB). Never mutates the shared catalog.
 */
export const handleIgdbFallback: RouteHandler = async (request, env) => {
  const url = new URL(request.url);
  const title = String(url.searchParams.get('title') || '').trim().slice(0, 150);
  const rawSteamId = Number(url.searchParams.get('steamId') || 0);
  const steamId = Number.isFinite(rawSteamId) && rawSteamId > 0 && rawSteamId < 2147483647
    ? Math.trunc(rawSteamId)
    : null;

  if (!title && !steamId) {
    return errorResponse('title or steamId is required', 400);
  }

  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
    return jsonResponse(
      { found: false, configured: false, posterUrl: null, bannerUrl: null },
      200,
      { 'Cache-Control': 'public, max-age=300' }
    );
  }

  const candidates = await searchIgdbCandidates(env, title, steamId);
  const best = candidates.find(
    (c) => (c.posterUrl || c.bannerUrl) && (c.matchedBySteamId || (title && isStrongIgdbAutoMatch(title, c.name)))
  );

  if (!best) {
    return jsonResponse(
      { found: false, configured: true, posterUrl: null, bannerUrl: null },
      200,
      { 'Cache-Control': 'public, max-age=3600' }
    );
  }

  return jsonResponse(
    {
      found: true,
      configured: true,
      igdbId: best.id,
      name: best.name,
      posterUrl: best.posterUrl,
      bannerUrl: best.bannerUrl,
    },
    200,
    { 'Cache-Control': 'public, max-age=86400' }
  );
};

const NON_STEAM_SEARCH_FIELDS =
  'fields name, first_release_date, game_type, category, version_parent, parent_game, cover.image_id, artworks.image_id, screenshots.image_id, external_games.category, external_games.external_game_source, external_games.uid, platforms.name, platforms.abbreviation, total_rating_count, follows;';

/**
 * GET /api/catalog/non-steam-search?q=...&limit=...
 * Read-only, edge-cached Non-Steam catalog search backed by IGDB (0 D1 reads/writes).
 */
export const handleNonSteamCatalogSearch: RouteHandler = async (request, env, ctx) => {
  const url = new URL(request.url);
  const rawQuery = String(url.searchParams.get('q') || '').trim().replace(/\s+/g, ' ').slice(0, 100);
  const rawLimit = Number(url.searchParams.get('limit') || 8);
  const limit = Number.isFinite(rawLimit) ? Math.min(12, Math.max(1, Math.trunc(rawLimit))) : 8;

  const clean = sanitizeIgdbSearchQuery(rawQuery);
  if (clean.length < 2) {
    return jsonResponse(
      { configured: true, results: [] },
      200,
      { 'Cache-Control': 'public, max-age=300' }
    );
  }

  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
    return jsonResponse(
      { configured: false, results: [] },
      200,
      { 'Cache-Control': 'public, max-age=300' }
    );
  }

  const publicOrigin = getPublicOrigin(request, env);
  const cache = typeof caches !== 'undefined'
    ? (caches as CacheStorage & { default?: Cache }).default
    : undefined;
  let cacheKey: Request | null = null;
  if (cache) {
    const keyUrl = new URL('/api/catalog/non-steam-search', publicOrigin);
    keyUrl.search = new URLSearchParams({
      q: clean.toLowerCase(),
      limit: String(limit),
      cache: 'non-steam-search-v1',
    }).toString();
    cacheKey = new Request(keyUrl.toString());
    const cached = await cache.match(cacheKey).catch(() => undefined);
    if (cached) {
      return new Response(cached.body, cached);
    }
  }

  const auth = await getTwitchAccessToken(env);
  if (!auth) {
    return jsonResponse(
      { configured: true, results: [] },
      200,
      { 'Cache-Control': 'public, max-age=60' }
    );
  }

  const runIgdbPost = async (body: string): Promise<any[]> => {
    try {
      const res = await fetch(IGDB_API_URL, {
        method: 'POST',
        headers: {
          'Client-ID': auth.clientId,
          'Authorization': `Bearer ${auth.token}`,
          'Accept': 'application/json',
        },
        body,
      });
      if (!res.ok) return [];
      const rows = (await res.json()) as any[];
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  };

  const primaryRows = await runIgdbPost(`search "${clean}"; ${NON_STEAM_SEARCH_FIELDS} limit 25;`);
  let results = filterAndRankNonSteamIgdbRows(primaryRows, clean, publicOrigin, limit);

  if (results.length === 0 && clean.length >= 4 && !/\s/.test(clean)) {
    const fallbackRows = await runIgdbPost(
      `where name ~ *"${clean}"*; ${NON_STEAM_SEARCH_FIELDS} sort total_rating_count desc; limit 15;`
    );
    results = filterAndRankNonSteamIgdbRows(fallbackRows, clean, publicOrigin, limit);
  }

  const cacheHeader = results.length > 0
    ? 'public, max-age=1800, s-maxage=3600'
    : 'public, max-age=300, s-maxage=600';

  const response = jsonResponse(
    { configured: true, results },
    200,
    { 'Cache-Control': cacheHeader }
  );

  if (cache && cacheKey) {
    const entry = new Response(response.clone().body, response);
    if (ctx.executionCtx && typeof ctx.executionCtx.waitUntil === 'function') {
      ctx.executionCtx.waitUntil(cache.put(cacheKey, entry).catch(() => {}));
    } else {
      await cache.put(cacheKey, entry).catch(() => {});
    }
  }

  return response;
};

export async function checkSingleImageUrl(
  url: string | null | undefined,
  env: Env,
  metadata?: ReadonlyMap<string, { mime: string; size: number }>
): Promise<{ status: 'ok' | 'broken' | 'missing' | 'external_ok'; httpStatus?: number; reason?: string }> {
  if (!url || !url.trim()) {
    return { status: 'missing', reason: 'Chưa có ảnh' };
  }

  const trimmed = url.trim();
  const internalKey = normalizeImageKey(trimmed);
  if (internalKey) {
    const meta = metadata ? metadata.get(internalKey) : await headImageInCloud(internalKey, env);
    if (!meta || meta.size <= 0) {
      return { status: 'broken', httpStatus: 404, reason: 'Không tìm thấy trong D1 image_store' };
    }
    if (isCachedPlaceholderJpeg(internalKey, meta.mime, meta.size)) {
      return { status: 'broken', httpStatus: 200, reason: 'Ảnh đen/rỗng (Steam placeholder)' };
    }
    return { status: 'ok', httpStatus: 200 };
  }

  if (!isAllowedExternalImageUrl(trimmed)) {
    return { status: 'broken', reason: 'URL không hợp lệ hoặc không được phép' };
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    let res: Response;
    try {
      res = await fetch(trimmed, {
        method: 'HEAD',
        redirect: 'manual',
        headers: { 'User-Agent': 'GameVault/1.0 (Admin Health Check)' },
        signal: ctrl.signal,
      });
      if (res.status === 405) {
        res = await fetch(trimmed, {
          method: 'GET',
          redirect: 'manual',
          headers: { 'User-Agent': 'GameVault/1.0 (Admin Health Check)', Range: 'bytes=0-0' },
          signal: ctrl.signal,
        });
      }
    } finally {
      clearTimeout(timer);
    }

    if (res.ok) {
      const rawMime = res.headers.get('content-type') || '';
      const mime = rawMime.split(';')[0].trim().toLowerCase();
      const cl = Number(res.headers.get('content-length') || 0);
      if (isSteamPlaceholderJpeg(trimmed, mime, cl)) {
        return { status: 'broken', httpStatus: res.status, reason: 'Ảnh đen/rỗng (Steam placeholder)' };
      }
      return { status: 'external_ok', httpStatus: res.status };
    }
    return { status: 'broken', httpStatus: res.status, reason: `HTTP ${res.status}` };
  } catch (err: any) {
    return { status: 'broken', reason: err?.name === 'AbortError' ? 'Timeout' : (err?.message || 'Fetch error') };
  }
}

/**
 * POST /api/admin/covers/health-check
 * Scans covers for missing, broken (404/unreachable), or un-ingested external URLs.
 */
export const handleAdminHealthCheck: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  let body: any = {};
  try {
    body = await readOptionalJsonBody(request, 32 * 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    body = {};
  }

  const requestedKeys = Array.isArray(body?.gameKeys)
    ? body.gameKeys.map((k: any) => sanitizeGameKey(String(k))).filter(Boolean)
    : [];
  // Keep <= 20 games per request (<= 40 outbound HEAD fetches) to stay under Cloudflare's 50-subrequest limit
  const limit = Math.max(1, Math.min(Number(body?.limit) || 15, 20));
  const offset = Math.max(0, Number(body?.offset) || 0);

  let rows: any[] = [];
  if (requestedKeys.length > 0) {
    const placeholders = requestedKeys.slice(0, 20).map(() => '?').join(',');
    const res = await env.DB.prepare(
      `SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers WHERE game_key IN (${placeholders})`
    ).bind(...requestedKeys.slice(0, 20)).all<any>();
    rows = res.results || [];
  } else {
    const res = await env.DB.prepare(
      'SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers ORDER BY updated_at DESC LIMIT ? OFFSET ?'
    ).bind(limit, offset).all<any>();
    rows = res.results || [];
  }

  const results = await Promise.all(
    rows.map(async (row) => {
      const [poster, banner] = await Promise.all([
        checkSingleImageUrl(row.cover_url, env),
        checkSingleImageUrl(row.banner_url, env),
      ]);

      let overall: 'healthy' | 'broken' | 'missing' | 'external' = 'healthy';
      if (poster.status === 'broken' || banner.status === 'broken') {
        overall = 'broken';
      } else if (poster.status === 'missing' || banner.status === 'missing') {
        overall = 'missing';
      } else if (poster.status === 'external_ok' || banner.status === 'external_ok') {
        overall = 'external';
      }

      return {
        gameKey: row.game_key,
        title: row.title,
        overall,
        poster,
        banner,
      };
    })
  );

  return jsonResponse({
    checked: results.length,
    results,
  });
};

async function inspectLocalCloudImage(
  url: string | null | undefined,
  env: Env,
  checkLandscape: boolean
): Promise<boolean> {
  if (!url || !url.startsWith('/api/images/')) return false;
  const imgKey = normalizeImageKey(url);
  if (!imgKey) return false;

  const cloudImg = await getImageFromCloud(imgKey, env);
  if (!cloudImg?.body) return false;

  let bytes: Uint8Array;
  if (cloudImg.body instanceof Uint8Array) {
    bytes = cloudImg.body;
  } else if (typeof (cloudImg.body as ReadableStream).getReader === 'function') {
    bytes = new Uint8Array(await new Response(cloudImg.body).arrayBuffer());
  } else {
    bytes = new Uint8Array(cloudImg.body);
  }
  if (bytes.byteLength === 0) return false;
  if (isCachedPlaceholderJpeg(imgKey, cloudImg.mime, bytes.byteLength)) return false;
  if (checkLandscape && isLandscapeBytes(bytes)) return false;
  return true;
}

/**
 * POST /api/admin/covers/batch-ingest
 * Downloads external / Steam CDN covers into permanent cloud storage (/api/images/...)
 * with automatic IGDB fallback and keyset pagination (`afterKey`), then propagates
 * updates across all server tables.
 */
export const handleAdminBatchIngest: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  let body: any = {};
  try {
    body = await readOptionalJsonBody(request, 32 * 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    body = {};
  }

  // Keep <= 3 games per batch (default 1) to stay safely under Cloudflare Free Tier's
  // 10ms CPU time limit and 50-subrequest limit per request.
  const limit = Math.max(1, Math.min(Number(body?.limit) || 1, 3));
  const requestedKeys = Array.isArray(body?.gameKeys)
    ? body.gameKeys.map((k: any) => sanitizeGameKey(String(k))).filter(Boolean)
    : [];
  const afterKey = typeof body?.afterKey === 'string' ? sanitizeGameKey(body.afterKey) : '';
  const forceRefresh = Boolean(body?.forceRefresh) && requestedKeys.length > 0;

  let rows: any[] = [];
  if (requestedKeys.length > 0) {
    const batchKeys = requestedKeys.slice(0, 3);
    const placeholders = batchKeys.map(() => '?').join(',');
    const res = await env.DB.prepare(
      `SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers WHERE game_key IN (${placeholders})`
    ).bind(...batchKeys).all<any>();
    rows = res.results || [];
  } else {
    const res = await env.DB.prepare(`
      SELECT game_key, title, steam_id, cover_url, banner_url
      FROM game_covers
      WHERE ((cover_url IS NULL OR cover_url = '' OR cover_url NOT LIKE '/api/images/%')
          OR (banner_url IS NULL OR banner_url = '' OR banner_url NOT LIKE '/api/images/%'))
        AND (? = '' OR game_key > ?)
      ORDER BY game_key ASC
      LIMIT ?
    `).bind(afterKey, afterKey, limit).all<any>();
    rows = res.results || [];
  }

  let fixed = 0;
  let failed = 0;
  const details: Array<{ gameKey: string; fixed: boolean; coverUrl: string | null; bannerUrl: string | null }> = [];

  for (const row of rows) {
    const cleanKey = sanitizeGameKey(row.game_key);
    const steamId = row.steam_id && Number(row.steam_id) > 0 && Number(row.steam_id) < 2147483647
      ? Number(row.steam_id)
      : null;

    let nextCover: string | null = row.cover_url || null;
    let nextBanner: string | null = row.banner_url || null;
    let changed = false;

    let posterCloudOk = forceRefresh ? false : await inspectLocalCloudImage(nextCover, env, true);
    let bannerCloudOk = forceRefresh ? false : await inspectLocalCloudImage(nextBanner, env, false);

    const needsPosterFix = forceRefresh || !posterCloudOk;
    const needsBannerFix = forceRefresh || !bannerCloudOk;

    const triedUrls = new Set<string>();
    let igdbCache: Array<{ id: number; name: string; posterUrl: string | null; bannerUrl: string | null }> | null = null;
    const loadIgdb = async () => {
      if (igdbCache === null) {
        igdbCache = row.title ? await searchIgdbCandidates(env, row.title, steamId) : [];
      }
      return igdbCache;
    };
    const tryIngest = async (
      url: string | null | undefined,
      keyPrefix: string,
      kind: string,
      opts?: { rejectLandscape?: boolean }
    ): Promise<string | null> => {
      if (!url || triedUrls.has(url)) return null;
      triedUrls.add(url);
      return ingestExternalImage(url, keyPrefix, env, kind, opts);
    };

    if (needsPosterFix) {
      let ingested: string | null = null;
      if (!forceRefresh && nextCover && !normalizeImageKey(nextCover)) {
        ingested = await tryIngest(nextCover, `cover_${cleanKey}_poster`, 'cover_poster', { rejectLandscape: true });
      }
      if (!ingested && steamId) {
        ingested = await tryIngest(
          `${STEAM_STATIC_CDN_BASE}/${steamId}/library_600x900_2x.jpg`,
          `cover_${cleanKey}_poster`,
          'cover_poster',
          { rejectLandscape: true }
        );
        if (!ingested) {
          ingested = await tryIngest(
            `${STEAM_STATIC_CDN_BASE}/${steamId}/library_600x900.jpg`,
            `cover_${cleanKey}_poster`,
            'cover_poster',
            { rejectLandscape: true }
          );
        }
      }
      if (!ingested && row.title) {
        const igdb = await loadIgdb();
        for (const cand of igdb) {
          if (!cand.posterUrl) continue;
          ingested = await tryIngest(cand.posterUrl, `cover_${cleanKey}_poster`, 'cover_poster', { rejectLandscape: true });
          if (ingested) break;
        }
      }
      if (ingested) {
        nextCover = ingested;
        changed = true;
        posterCloudOk = true;
      }
    }

    if (needsBannerFix) {
      let ingested: string | null = null;
      if (!forceRefresh && nextBanner && !normalizeImageKey(nextBanner)) {
        ingested = await tryIngest(nextBanner, `cover_${cleanKey}_banner`, 'cover_banner');
      }
      if (!ingested && steamId) {
        ingested = await tryIngest(
          `${STEAM_STATIC_CDN_BASE}/${steamId}/library_hero.jpg`,
          `cover_${cleanKey}_banner`,
          'cover_banner'
        );
        if (!ingested) {
          ingested = await tryIngest(
            `${STEAM_STATIC_CDN_BASE}/${steamId}/header.jpg`,
            `cover_${cleanKey}_banner`,
            'cover_banner'
          );
        }
      }
      if (!ingested && row.title) {
        const igdb = await loadIgdb();
        for (const cand of igdb) {
          if (!cand.bannerUrl) continue;
          ingested = await tryIngest(cand.bannerUrl, `cover_${cleanKey}_banner`, 'cover_banner');
          if (ingested) break;
        }
      }
      if (ingested) {
        nextBanner = ingested;
        changed = true;
        bannerCloudOk = true;
      } else if (posterCloudOk && nextCover && nextCover.startsWith('/api/images/') && nextBanner !== nextCover) {
        nextBanner = nextCover;
        changed = true;
        bannerCloudOk = true;
      }
    }

    if (changed) {
      await env.DB.prepare(
        "UPDATE game_covers SET cover_url = ?, banner_url = ?, updated_at = datetime('now') WHERE game_key = ?"
      ).bind(nextCover, nextBanner, cleanKey).run();
      await propagateCoverAcrossTables(env, {
        gameKey: cleanKey,
        title: row.title,
        steamId,
        coverUrl: nextCover,
        bannerUrl: nextBanner,
      });
      fixed++;
      details.push({ gameKey: cleanKey, fixed: true, coverUrl: nextCover, bannerUrl: nextBanner });
    } else {
      failed++;
      details.push({ gameKey: cleanKey, fixed: false, coverUrl: nextCover, bannerUrl: nextBanner });
    }
  }

  const hasMore = requestedKeys.length === 0 && rows.length === limit;
  const nextAfterKey = hasMore ? rows[rows.length - 1].game_key : null;

  return jsonResponse({
    success: true,
    processed: rows.length,
    fixed,
    failed,
    nextAfterKey,
    hasMore,
    details,
  });
};

/**
 * POST /api/admin/covers/sync-all
 * Force-propagates master covers from game_covers to user_library, ratings,
 * community_picks, and community_votes across the server.
 */
export const handleAdminSyncAll: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  let body: any = {};
  try {
    body = await readOptionalJsonBody(request, 16 * 1024);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return errorResponse(err.message, 413);
    body = {};
  }

  const singleKey = body?.gameKey ? sanitizeGameKey(String(body.gameKey)) : null;
  const merged = singleKey ? undefined : await dedupeServerGameKeys(env);
  const rows = singleKey
    ? await env.DB.prepare('SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers WHERE game_key = ?')
        .bind(singleKey)
        .all<any>()
    : await env.DB.prepare('SELECT game_key, title, steam_id, cover_url, banner_url FROM game_covers').all<any>();

  const totals: CoverPropagationStats = {
    userLibraryUpdated: 0,
    ratingsUpdated: 0,
    picksUpdated: 0,
    votesUpdated: 0,
  };

  for (const row of rows.results || []) {
    const stats = await propagateCoverAcrossTables(env, {
      gameKey: row.game_key,
      title: row.title,
      steamId: row.steam_id,
      coverUrl: row.cover_url,
      bannerUrl: row.banner_url,
    });
    totals.userLibraryUpdated += stats.userLibraryUpdated;
    totals.ratingsUpdated += stats.ratingsUpdated;
    totals.picksUpdated += stats.picksUpdated;
    totals.votesUpdated += stats.votesUpdated;
  }

  return jsonResponse({
    success: true,
    gamesSynced: (rows.results || []).length,
    syncStats: totals,
    merged,
  });
};

/**
 * DELETE /api/admin/covers/:gameKey
 * Deletes a game cover entry from the cloud catalog (admin only).
 */
export const handleAdminDeleteCover: RouteHandler = async (request, env, ctx) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const gameKeyParam = ctx.params?.gameKey;
  if (!gameKeyParam) {
    return errorResponse('gameKey parameter is required', 400);
  }
  const cleanKey = sanitizeGameKey(gameKeyParam);
  const lowerKey = cleanKey.toLowerCase();

  await env.DB.batch([
    env.DB.prepare('DELETE FROM game_covers WHERE LOWER(game_key) = ?').bind(lowerKey),
    env.DB.prepare('DELETE FROM community_library WHERE LOWER(game_key) = ?').bind(lowerKey),
    env.DB.prepare('DELETE FROM community_performance WHERE LOWER(game_key) = ?').bind(lowerKey),
    env.DB.prepare('DELETE FROM game_metadata WHERE LOWER(game_key) = ?').bind(lowerKey),
    env.DB.prepare('DELETE FROM community_picks WHERE LOWER(game_key) = ?').bind(lowerKey),
    env.DB.prepare('DELETE FROM community_votes WHERE LOWER(game_key) = ?').bind(lowerKey),
    env.DB.prepare('DELETE FROM ratings WHERE LOWER(game_key) = ?').bind(lowerKey),
    env.DB.prepare('DELETE FROM user_sessions WHERE LOWER(game_key) = ?').bind(lowerKey),
    env.DB.prepare(
      "UPDATE user_library SET is_deleted = 1, server_updated_at = datetime('now') WHERE LOWER(game_key) = ? AND is_deleted = 0"
    ).bind(lowerKey),
  ]);

  try {
    await env.DB.prepare(
      "INSERT OR REPLACE INTO blocked_game_keys (game_key, reason, blocked_at) VALUES (?, 'admin_deleted', datetime('now'))"
    ).bind(lowerKey).run();
  } catch {}

  return jsonResponse({
    success: true,
    gameKey: cleanKey,
  });
};
