import type {
  MonthlyGameRanking,
  MonthlyPlayerRankings,
  MonthlyRankings,
  PlayerRanking,
  SharedLibraryGame,
} from "../../src/shared/community.ts";
import {
  currentRankingMonth, FIRST_PLAYER_RANKING_MONTH, FIRST_RANKING_MONTH, MONTHLY_TIMEZONE,
  monthlyRatingScore, rankingMonthBounds, RATING_PRIOR_SCORE, RATING_PRIOR_WEIGHT,
} from "../../src/shared/monthly.ts";
import { communityAvatar, CommunityError, publicUrl, safeName, visibleTo } from "./community-common.ts";
import { shopLooks } from "./routes/shop.ts";
import type { Env } from "./types.ts";
import { IDLE_APP_KEYS, IDLE_APP_TITLES } from "./ranking-eligibility.ts";
import {
  canonicalNonSteamGameKey,
  canonicalNonSteamGameKeySql,
  canonicalNonSteamGameTitle,
  isValidSteamId,
  normalizeTitleForDedup,
} from "../../src/shared/game-identity.ts";

type GameData = {
  uid: string; gameKey: string; title: string; steamId: number | null;
  coverUrl: string | null; bannerUrl: string | null;
  classification: MonthlyGameRanking["classification"];
};
type SessionRow = GameData & { startTime: string; endTime: string | null; durationMinutes: number };
type ReviewRow = { gameKey: string; scoreTotal: number; reviewCount: number };
type Interval = [number, number];

// Local SQLite tracker timestamps have no offset; they are Vietnam wall time.
export function sessionTimestamp(value: string | null): number {
  if (!value) return NaN;
  const normalized = value.trim().replace(" ", "T");
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}+07:00`);
}

export function recordedInterval(row: Pick<SessionRow, "startTime" | "endTime" | "durationMinutes">, now: number): Interval | null {
  const start = sessionTimestamp(row.startTime);
  const duration = Number(row.durationMinutes) * 60000;
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) return null;
  const recordedEnd = start + duration;
  const statedEnd = sessionTimestamp(row.endTime);
  const end = Math.min(recordedEnd, Number.isFinite(statedEnd) ? statedEnd : recordedEnd, now);
  return end > start ? [start, end] : null;
}

export function mergedMinutes(intervals: Interval[]): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0, start = 0, end = 0;
  for (const interval of sorted) {
    if (interval[0] > end) {
      total += end - start;
      [start, end] = interval;
    } else end = Math.max(end, interval[1]);
  }
  return Math.round((total + end - start) / 60) / 1000;
}

const steamTitleMatchSql = (titleExpr: string) =>
  `(SELECT CAST(g2.steam_id AS TEXT) FROM game_covers g2
    WHERE g2.steam_id>0 AND g2.steam_id<2147483647
      AND LOWER(TRIM(g2.title))=LOWER(TRIM(${titleExpr}))
    ORDER BY g2.steam_id ASC LIMIT 1)`;

const canonical = (
  key: string,
  userLibraryAlias = "ul",
  gameCoverAlias = "alias",
  titleExpr?: string,
) => `CASE WHEN ${userLibraryAlias}.steam_id>0 AND ${userLibraryAlias}.steam_id<2147483647 THEN CAST(${userLibraryAlias}.steam_id AS TEXT)
  WHEN ${gameCoverAlias}.steam_id>0 AND ${gameCoverAlias}.steam_id<2147483647 THEN CAST(${gameCoverAlias}.steam_id AS TEXT)
  WHEN ${key} GLOB 's_[0-9]*' THEN SUBSTR(${key},3)
  ${titleExpr ? `WHEN ${key} LIKE 't_%' OR ${key}='2147483647' THEN COALESCE(${steamTitleMatchSql(titleExpr)},${canonicalNonSteamGameKeySql(key)})` : ""}
  ELSE ${canonicalNonSteamGameKeySql(key)} END`;

const metadataKey = `CASE WHEN gm.steam_id>0 AND gm.steam_id<2147483647
    THEN CAST(gm.steam_id AS TEXT)
  WHEN gm.game_key GLOB 's_[0-9]*' THEN SUBSTR(gm.game_key,3)
  ELSE ${canonicalNonSteamGameKeySql("gm.game_key")} END`;

// One identity can hold several metadata rows (Steam key, title alias, manual
// override). A manual classification on any alias describes the shared game,
// then online beats hybrid beats offline for provider rows.
const metadataIdentities = `metadata_identities AS (
  SELECT ${metadataKey} AS game_key,
    COALESCE(
      MAX(CASE WHEN gm.source='manual' AND gm.classification!='unknown'
        THEN gm.classification END),
      CASE MAX(CASE gm.classification WHEN 'online' THEN 3
        WHEN 'hybrid' THEN 2 WHEN 'offline' THEN 1 ELSE 0 END)
        WHEN 3 THEN 'online' WHEN 2 THEN 'hybrid'
        WHEN 1 THEN 'offline' ELSE 'unknown' END
    ) AS classification
  FROM game_metadata gm GROUP BY 1
)`;


// Try the exact canonical key first. Only resolve aliases across a user's
// library for games that lacked an exact match.
// Keep the same one-day margin for local times and sessions crossing a boundary.
const libraryCanonical = canonical("l.game_key", "ul_l", "alias_l", "l.title");
const monthlyLibrary = `active_sessions AS MATERIALIZED (
  SELECT s.*, ${canonical("s.game_key", "ul_s", "alias_s", "COALESCE(ul_s.title, alias_s.title)")} AS canonicalKey
  FROM user_sessions s
  LEFT JOIN user_library ul_s ON ul_s.uid=s.uid AND ul_s.game_key=s.game_key
  LEFT JOIN game_covers alias_s ON alias_s.game_key=s.game_key
  WHERE s.source IN ('tracker','amd_import') AND s.duration_minutes>0
    AND julianday(s.start_time)<julianday(?,'+1 day')
    AND julianday(s.start_time,'+' || s.duration_minutes || ' minutes')>julianday(?,'-1 day')
), played AS MATERIALIZED (
  SELECT DISTINCT uid, canonicalKey FROM active_sessions
), direct_matches AS MATERIALIZED (
  SELECT l.*, k.canonicalKey
  FROM played k CROSS JOIN community_library l ON l.uid=k.uid AND l.game_key=k.canonicalKey
  LEFT JOIN user_library ul_l ON ul_l.uid=l.uid AND ul_l.game_key=l.game_key
  LEFT JOIN game_covers alias_l ON alias_l.game_key=l.game_key
  WHERE ${libraryCanonical}=k.canonicalKey
), unresolved AS MATERIALIZED (
  SELECT uid, canonicalKey FROM played EXCEPT SELECT uid, canonicalKey FROM direct_matches
), library_rows AS (
  SELECT *, 1 AS canonicalRank FROM direct_matches
  UNION ALL
  SELECT l.*, ${libraryCanonical} AS canonicalKey,
    ROW_NUMBER() OVER (PARTITION BY l.uid,${libraryCanonical}
      ORDER BY CASE WHEN LOWER(l.game_key)=LOWER(${libraryCanonical}) THEN 0 ELSE 1 END,LOWER(l.title)) AS canonicalRank
  FROM community_library l
  LEFT JOIN user_library ul_l ON ul_l.uid=l.uid AND ul_l.game_key=l.game_key
  LEFT JOIN game_covers alias_l ON alias_l.game_key=l.game_key
  WHERE l.uid IN (SELECT uid FROM unresolved)
    AND (l.uid,${libraryCanonical}) IN (SELECT uid,canonicalKey FROM unresolved)
)`;

export async function getMonthlyRankings(env: Env, month: string, limit = 20, now = new Date()): Promise<MonthlyRankings> {
  const currentMonth = currentRankingMonth(now);
  const bounds = rankingMonthBounds(month);
  if (!bounds || month < FIRST_RANKING_MONTH || month > currentMonth)
    throw new CommunityError("Invalid ranking month; choose November 2026 or a later completed/current month");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new CommunityError("Ranking limit must be between 1 and 50");
  const start = new Date(bounds.start).toISOString(), end = new Date(Math.min(bounds.end, now.getTime() + 1)).toISOString();
  const sessions = await env.DB.prepare(`WITH ${metadataIdentities},${monthlyLibrary}
    SELECT s.uid,l.canonicalKey AS gameKey,l.title,COALESCE(gc.steam_id,l.steam_id,aliasCover.steam_id) AS steamId,
      COALESCE(gc.cover_url,aliasCover.cover_url,l.cover_url) AS coverUrl,
      COALESCE(gc.banner_url,aliasCover.banner_url) AS bannerUrl,
      COALESCE(gm.classification,'unknown') AS classification,
      s.start_time AS startTime,s.end_time AS endTime,s.duration_minutes AS durationMinutes
      FROM active_sessions s
      JOIN library_rows l ON l.uid=s.uid AND l.canonicalKey=s.canonicalKey AND l.canonicalRank=1
      JOIN community_profiles cp ON cp.uid=s.uid
      LEFT JOIN metadata_identities gm ON gm.game_key=l.canonicalKey
      LEFT JOIN game_covers gc ON gc.game_key=l.canonicalKey
      LEFT JOIN game_covers aliasCover ON aliasCover.game_key=l.game_key
      WHERE cp.share_library=1 AND cp.suspended=0 AND LOWER(l.canonicalKey) NOT IN ${IDLE_APP_KEYS}
        AND LOWER(TRIM(l.title)) NOT IN ${IDLE_APP_TITLES}`)
      .bind(end, start).all<SessionRow>();
  const activeKeys = [...new Set((sessions.results || []).map(row => row.gameKey))];
  // Reviews only affect games that have a qualifying session. Reduce history in
  // SQL before sending it across the D1 binding, preserving the latest vote per user.
  const reviews = !activeKeys.length ? { results: [] } : await env.DB.prepare(`WITH mapped AS (
      SELECT h.*,${canonical("h.game_key", "ul", "alias", "COALESCE(ul.title, alias.title, h.game_title)")} AS canonical_key
      FROM community_rating_history h
      LEFT JOIN user_library ul ON ul.uid=h.uid AND ul.game_key=h.game_key
      LEFT JOIN game_covers alias ON alias.game_key=h.game_key
      WHERE julianday(h.effective_at)<julianday(?)
    ), latest AS (
      SELECT *,ROW_NUMBER() OVER(PARTITION BY uid,canonical_key ORDER BY julianday(effective_at) DESC,id DESC) AS position
      FROM mapped WHERE canonical_key IN (SELECT value FROM json_each(?))
    )
    SELECT h.canonical_key AS gameKey, SUM(h.score) AS scoreTotal, COUNT(*) AS reviewCount
    FROM latest h JOIN users u ON u.uid=h.uid
    LEFT JOIN community_profiles cp ON cp.uid=h.uid
    LEFT JOIN game_covers gc ON gc.game_key=h.canonical_key
    WHERE h.position=1 AND h.score BETWEEN 1 AND 10
      AND COALESCE(cp.suspended,0)=0
      AND NOT EXISTS (SELECT 1 FROM community_review_meta m WHERE m.uid=h.uid AND m.hidden=1
        AND (m.game_key=h.game_key OR m.game_key=h.canonical_key OR m.game_key='s_' || h.canonical_key))
      AND LOWER(h.canonical_key) NOT IN ${IDLE_APP_KEYS}
      AND LOWER(TRIM(COALESCE(gc.title,h.game_title))) NOT IN ${IDLE_APP_TITLES}
    GROUP BY h.canonical_key`)
      .bind(end, JSON.stringify(activeKeys)).all<ReviewRow>();

  const sessionRows = sessions.results || [];
  const steamKeyByNormTitle = new Map<string, { gameKey: string; title: string; steamId: number }>();
  for (const r of sessionRows) {
    const sid = isValidSteamId(r.steamId);
    if (!sid || !r.title) continue;
    const norm = normalizeTitleForDedup(r.title);
    if (norm.length >= 4 && !steamKeyByNormTitle.has(norm)) {
      steamKeyByNormTitle.set(norm, { gameKey: String(sid), title: r.title, steamId: sid });
    }
  }
  const resolveMonthlyKey = (rawKey: string, rawTitle: string, rawSteamId?: number | null) => {
    const baseKey = canonicalNonSteamGameKey(rawKey);
    if (baseKey.startsWith("t_") && !isValidSteamId(rawSteamId) && rawTitle) {
      const matched = steamKeyByNormTitle.get(normalizeTitleForDedup(rawTitle));
      if (matched) return matched;
    }
    return {
      gameKey: baseKey,
      title: canonicalNonSteamGameTitle(baseKey, rawTitle),
      steamId: isValidSteamId(rawSteamId),
    };
  };

  const activity = new Map<string, { game: GameData; intervals: Interval[] }>();
  for (const sourceRow of sessionRows) {
    const resolved = resolveMonthlyKey(sourceRow.gameKey, sourceRow.title, sourceRow.steamId);
    const row = {
      ...sourceRow,
      gameKey: resolved.gameKey,
      title: resolved.title,
      steamId: resolved.steamId ?? sourceRow.steamId,
    };
    const interval = recordedInterval(row, now.getTime());
    if (!interval) continue;
    const clipped: Interval = [Math.max(interval[0], bounds.start), Math.min(interval[1], bounds.end)];
    if (clipped[1] <= clipped[0]) continue;
    const id = `${row.uid}\0${row.gameKey}`;
    const item = activity.get(id) || { game: row, intervals: [] };
    item.intervals.push(clipped);
    activity.set(id, item);
  }

  const games = new Map<string, MonthlyGameRanking & { scoreTotal: number; participants: Set<string> }>();
  const gameFor = (row: GameData) => {
    const gameKey = canonicalNonSteamGameKey(row.gameKey);
    let game = games.get(gameKey);
    if (!game) {
      game = {
        gameKey, title: canonicalNonSteamGameTitle(gameKey, row.title), steamId: row.steamId,
        coverUrl: publicUrl(row.coverUrl), bannerUrl: publicUrl(row.bannerUrl),
        classification: row.classification, players: 0, totalMinutes: 0,
        averageScore: null, reviewCount: 0, rankingScore: null,
        scoreTotal: 0, participants: new Set(),
      };
      games.set(gameKey, game);
    } else {
      if (!game.coverUrl && row.coverUrl) game.coverUrl = publicUrl(row.coverUrl);
      if (!game.bannerUrl && row.bannerUrl) game.bannerUrl = publicUrl(row.bannerUrl);
      if (!game.steamId && row.steamId) game.steamId = row.steamId;
      if (game.classification === "unknown" && row.classification !== "unknown") {
        game.classification = row.classification;
      }
    }
    return game;
  };
  for (const { game: row, intervals } of activity.values()) {
    const game = gameFor(row);
    game.totalMinutes += mergedMinutes(intervals);
    game.participants.add(row.uid);
  }
  for (const sourceRow of reviews.results || []) {
    const gameKey = canonicalNonSteamGameKey(sourceRow.gameKey);
    const game = games.get(gameKey);
    // Only games with recorded playtime in the selected month qualify for the board,
    // while their score and review count reflect all-time reviews up to month end.
    if (!game) continue;
    game.scoreTotal += Number(sourceRow.scoreTotal);
    game.reviewCount += Number(sourceRow.reviewCount);
  }
  const candidates = [...games.values()].map(({ scoreTotal, participants, ...game }) => ({
    ...game,
    players: participants.size,
    totalMinutes: Math.round(game.totalMinutes * 1000) / 1000,
    averageScore: game.reviewCount ? scoreTotal / game.reviewCount : null,
    rankingScore: game.reviewCount ? monthlyRatingScore(scoreTotal / game.reviewCount, game.reviewCount) : null,
  }));
  const titleOrder = (a: MonthlyGameRanking, b: MonthlyGameRanking) =>
    a.title.localeCompare(b.title, "vi") || a.gameKey.localeCompare(b.gameKey);
  const online = candidates.filter(g => g.classification === "online" && g.totalMinutes > 0)
    .sort((a, b) => b.totalMinutes - a.totalMinutes || b.players - a.players || titleOrder(a, b));
  const singlePlayer = candidates.filter(g => (g.classification === "offline" || g.classification === "hybrid") && g.totalMinutes > 0)
    .sort((a, b) =>
      b.totalMinutes - a.totalMinutes ||
      b.players - a.players ||
      (b.averageScore ?? -1) - (a.averageScore ?? -1) ||
      titleOrder(a, b),
    );
  return {
    month, currentMonth, firstMonth: FIRST_RANKING_MONTH, timezone: MONTHLY_TIMEZONE,
    state: month === currentMonth ? "live" : "ended", updatedAt: now.toISOString(),
    scoring: { priorScore: RATING_PRIOR_SCORE, priorWeight: RATING_PRIOR_WEIGHT },
    online: online.slice(0, limit), singlePlayer: singlePlayer.slice(0, limit),
    onlineCount: online.length, singlePlayerCount: singlePlayer.length,
    unclassifiedCount: candidates.filter(g => g.classification === "unknown").length,
  };
}

type PlayerSessionRow = {
  uid: string;
  nickname: string | null;
  bio: string | null;
  avatarUrl: string | null;
  gameKey: string;
  title: string;
  steamId: number | null;
  coverUrl: string | null;
  bannerUrl: string | null;
  bannerGameUrl: string | null;
  status: string;
  startTime: string;
  endTime: string | null;
  durationMinutes: number;
};

export async function getMonthlyPlayerRankings(
  env: Env,
  month: string,
  options: {
    limit?: number;
    offset?: number;
    includeTopGames?: boolean;
    viewerUid?: string;
    request?: Request;
  } = {},
  now = new Date(),
): Promise<MonthlyPlayerRankings> {
  const currentMonth = currentRankingMonth(now);
  const bounds = rankingMonthBounds(month);
  if (!bounds || month < FIRST_PLAYER_RANKING_MONTH || month > currentMonth) {
    throw new CommunityError("Invalid monthly player ranking month; choose December 2026 or a later completed/current month");
  }
  const limit = options.limit ?? 20;
  const offset = options.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new CommunityError("Ranking limit must be between 1 and 50");
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new CommunityError("Ranking offset must be 0 or greater");
  }

  const viewerUid = options.viewerUid || "";
  const includeTopGames = !!options.includeTopGames;
  const start = new Date(bounds.start).toISOString();
  const end = new Date(Math.min(bounds.end, now.getTime() + 1)).toISOString();
  const sessions = await env.DB.prepare(`
    WITH ${monthlyLibrary}
    SELECT s.uid, cp.nickname, cp.bio, cp.banner_game_url AS bannerGameUrl,
      COALESCE('/community/profile-presets/avatars/'||cp.avatar_preset||'.svg', u.photo_url) AS avatarUrl,
      l.canonicalKey AS gameKey, l.title, COALESCE(gc.steam_id,l.steam_id,aliasCover.steam_id) AS steamId,
      COALESCE(gc.cover_url,aliasCover.cover_url,l.cover_url) AS coverUrl,
      COALESCE(gc.banner_url,aliasCover.banner_url) AS bannerUrl,
      l.status, s.start_time AS startTime, s.end_time AS endTime, s.duration_minutes AS durationMinutes
    FROM active_sessions s
    JOIN library_rows l ON l.uid=s.uid AND l.canonicalKey=s.canonicalKey AND l.canonicalRank=1
    JOIN community_profiles cp ON cp.uid=s.uid
    LEFT JOIN users u ON u.uid=s.uid
    LEFT JOIN game_covers gc ON gc.game_key=l.canonicalKey
    LEFT JOIN game_covers aliasCover ON aliasCover.game_key=l.game_key
    WHERE cp.share_library=1 AND cp.suspended=0 AND ${visibleTo("cp")}
      AND LOWER(l.canonicalKey) NOT IN ${IDLE_APP_KEYS}
      AND LOWER(TRIM(l.title)) NOT IN ${IDLE_APP_TITLES}
  `).bind(end, start, viewerUid, viewerUid).all<PlayerSessionRow>();

  type PlayerBucket = {
    uid: string;
    nickname: string | null;
    bio: string | null;
    avatarUrl: string | null;
    bannerGameUrl: string | null;
    allIntervals: Interval[];
    games: Map<string, {
      gameKey: string;
      title: string;
      steamId: number | null;
      coverUrl: string | null;
      bannerUrl: string | null;
      status: string;
      intervals: Interval[];
    }>;
  };

  const playerSessionRows = sessions.results || [];
  const playerSteamByNormTitle = new Map<string, { gameKey: string; title: string; steamId: number }>();
  for (const r of playerSessionRows) {
    const sid = isValidSteamId(r.steamId);
    if (!sid || !r.title) continue;
    const norm = normalizeTitleForDedup(r.title);
    if (norm.length >= 4 && !playerSteamByNormTitle.has(norm)) {
      playerSteamByNormTitle.set(norm, { gameKey: String(sid), title: r.title, steamId: sid });
    }
  }
  const byPlayer = new Map<string, PlayerBucket>();
  for (const sourceRow of playerSessionRows) {
    const baseKey = canonicalNonSteamGameKey(sourceRow.gameKey);
    const matched = baseKey.startsWith("t_") && !isValidSteamId(sourceRow.steamId) && sourceRow.title
      ? playerSteamByNormTitle.get(normalizeTitleForDedup(sourceRow.title))
      : undefined;
    const gameKey = matched ? matched.gameKey : baseKey;
    const row = {
      ...sourceRow,
      gameKey,
      title: matched ? matched.title : canonicalNonSteamGameTitle(gameKey, sourceRow.title),
      steamId: matched ? matched.steamId : sourceRow.steamId,
    };
    const interval = recordedInterval(row, now.getTime());
    if (!interval) continue;
    const clipped: Interval = [Math.max(interval[0], bounds.start), Math.min(interval[1], bounds.end)];
    if (clipped[1] <= clipped[0]) continue;

    let bucket = byPlayer.get(row.uid);
    if (!bucket) {
      bucket = {
        uid: row.uid,
        nickname: row.nickname,
        bio: row.bio,
        avatarUrl: row.avatarUrl,
        bannerGameUrl: row.bannerGameUrl || null,
        allIntervals: [],
        games: new Map(),
      };
      byPlayer.set(row.uid, bucket);
    }
    bucket.allIntervals.push(clipped);
    let game = bucket.games.get(row.gameKey);
    if (!game) {
      game = {
        gameKey: row.gameKey,
        title: row.title,
        steamId: row.steamId,
        coverUrl: row.coverUrl,
        bannerUrl: row.bannerUrl,
        status: row.status,
        intervals: [],
      };
      bucket.games.set(row.gameKey, game);
    }
    game.intervals.push(clipped);
  }

  const ranked = [...byPlayer.values()]
    .map((bucket) => {
      const recordedMinutes = Math.round(mergedMinutes(bucket.allIntervals) * 1000) / 1000;
      return { bucket, recordedMinutes };
    })
    .filter((entry) => entry.recordedMinutes > 0)
    .sort((a, b) => b.recordedMinutes - a.recordedMinutes || a.bucket.uid.localeCompare(b.bucket.uid));

  const slice = ranked.slice(offset, offset + limit);
  const looks = await shopLooks(
    env,
    slice.map((s) => s.bucket.uid),
    true,
  );
  const completedByUid = new Map<string, number>();
  if (slice.length > 0) {
    const uids = slice.map((s) => s.bucket.uid);
    const placeholders = uids.map(() => "?").join(",");
    const completedRows = (await env.DB.prepare(`
      SELECT uid, SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completedGames
      FROM community_library
      WHERE uid IN (${placeholders})
      GROUP BY uid
    `).bind(...uids).all<{ uid: string; completedGames: number }>()).results || [];
    for (const r of completedRows) {
      completedByUid.set(r.uid, Number(r.completedGames) || 0);
    }
  }

  const items: PlayerRanking[] = slice.map(({ bucket, recordedMinutes }) => {
    const avatar = options.request
      ? communityAvatar(options.request, bucket.avatarUrl)
      : publicUrl(bucket.avatarUrl);
    let topGames: SharedLibraryGame[] | undefined;
    let bannerUrl: string | null | undefined;
    if (includeTopGames) {
      const sortedGames = [...bucket.games.values()]
        .map((g) => {
          const mins = Math.round(mergedMinutes(g.intervals) * 1000) / 1000;
          return {
            gameKey: g.gameKey,
            title: canonicalNonSteamGameTitle(g.gameKey, g.title),
            steamId: g.steamId,
            coverUrl: publicUrl(g.coverUrl),
            bannerUrl: publicUrl(g.bannerUrl),
            status: g.status,
            playtimeMinutes: mins,
            recordedPlaytimeMinutes: mins,
          };
        })
        .filter((g) => g.playtimeMinutes > 0)
        .sort((a, b) => b.playtimeMinutes - a.playtimeMinutes || a.title.localeCompare(b.title, "vi"))
        .slice(0, 3);
      topGames = sortedGames;
      const topBanner = sortedGames.find((g) => g.bannerUrl || g.coverUrl);
      bannerUrl =
        publicUrl(bucket.bannerGameUrl) ||
        topBanner?.bannerUrl ||
        topBanner?.coverUrl ||
        null;
    }

    return {
      uid: bucket.uid,
      nickname: safeName(bucket.nickname),
      ...(avatar ? { avatarUrl: avatar } : {}),
      ...(looks.has(bucket.uid) ? { shopLook: looks.get(bucket.uid) } : {}),
      ...(includeTopGames ? {
        bio: bucket.bio || "",
        bannerUrl,
        topGames,
      } : {}),
      totalGames: bucket.games.size,
      completedGames: completedByUid.get(bucket.uid) || 0,
      totalMinutes: recordedMinutes,
      recordedMinutes,
    };
  });

  return {
    month,
    currentMonth,
    firstMonth: FIRST_PLAYER_RANKING_MONTH,
    timezone: MONTHLY_TIMEZONE,
    state: month === currentMonth ? "live" : "ended",
    updatedAt: now.toISOString(),
    items,
    hasMore: ranked.length > offset + limit,
    nextOffset: offset + items.length,
  };
}
