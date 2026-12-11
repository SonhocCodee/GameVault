import { currentRankingMonth } from '../../../src/shared/monthly.ts';
import {
  calendarGameIdentity,
  isReleaseMonth,
  isReleaseYear,
  type AdminReleaseCalendarResponse,
  type CalendarGame,
  type ReleaseCalendarPeriod,
  type ReleaseCandidate,
  type ReleaseDate,
  type ReleaseInterest,
  type ReleaseVisibility,
} from '../../../src/shared/release-calendar.ts';
import { authenticate } from '../auth.ts';
import { CommunityError, communityFailure, jsonBody, requireAdmin, requireUser } from '../community-common.ts';
import { broadcastCommunityNotify } from '../community-live.ts';
import { getTwitchAccessToken, IGDB_API_URL } from '../igdb.ts';
import type { Router } from '../router.ts';
import type { Env } from '../types.ts';
import { jsonResponse } from '../utils.ts';

const PRIVATE_RESPONSE = { 'Cache-Control': 'no-store' };
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const PLATFORMS = new Map([
  [6, 'PC'], [48, 'PS4'], [49, 'Xbox One'], [130, 'Switch'],
  [167, 'PS5'], [169, 'Xbox Series X|S'], [508, 'Switch 2'],
]);
const GAME_TYPES = [0, 8, 9]; // Main game, remake, remaster
const PUBLISHERS = new Set([
  '2k', '2k games', '505 games', 'activision', 'amazon games',
  'atlus', 'bandai namco entertainment', 'bethesda softworks', 'blizzard entertainment',
  'capcom', 'cd projekt red', 'deep silver', 'ea sports', 'electronic arts', 'epic games',
  'focus entertainment', 'focus home interactive', 'frontier developments', 'io interactive',
  'koei tecmo games', 'konami', 'krafton', 'level infinite', 'microsoft studios',
  'netease games', 'nexon', 'nintendo', 'playstation publishing llc', 'playstation studios',
  'prime matter', 'riot games', 'rockstar games', 'sega', 'sony interactive entertainment',
  'square enix', 'techland', 'thq nordic', 'ubisoft', 'valve', 'warner bros games',
  'warner bros interactive entertainment', 'xbox game studios', 'zenimax online studios',
]);

type Named = { name?: string };
type IgdbRelease = {
  y?: number;
  m?: number;
  d?: number;
  date?: number;
  platform?: number;
  date_format?: { format?: string };
  category?: number;
  release_region?: { region?: string };
  region?: number;
  status?: Named;
};
type IgdbGame = {
  id: number;
  name?: string;
  slug?: string;
  summary?: string;
  cover?: { image_id?: string };
  artworks?: Array<{ image_id?: string }>;
  screenshots?: Array<{ image_id?: string }>;
  game_type?: number;
  category?: number;
  status?: number;
  game_status?: { status?: string };
  version_parent?: number;
  hypes?: number;
  franchises?: number[];
  collections?: number[];
  external_games?: Array<{ external_game_source?: number; category?: number; uid?: string }>;
  genres?: Named[];
  involved_companies?: Array<{ publisher?: boolean; developer?: boolean; company?: Named }>;
  release_dates?: IgdbRelease[];
};
type Suggestion = {
  game: CalendarGame;
  hypes: number;
  steamRank: number | null;
  suggestedBy: ReleaseCandidate['suggestedBy'];
};
type StoredGame = {
  igdb_id: number;
  review_month: string;
  game_json: string;
  hypes: number;
  steam_rank: number | null;
  suggested_by: Suggestion['suggestedBy'];
  visibility: ReleaseVisibility;
  released_at: string | null;
};

const IGDB_FIELDS = [
  'name', 'slug', 'summary', 'cover.image_id', 'artworks.image_id', 'screenshots.image_id', 'genres.name', 'game_type', 'category', 'version_parent',
  'game_status.status', 'status', 'hypes', 'franchises', 'collections', 'external_games.uid',
  'external_games.external_game_source', 'external_games.category', 'involved_companies.company.name',
  'involved_companies.publisher', 'involved_companies.developer', 'release_dates.platform',
  'release_dates.date', 'release_dates.y', 'release_dates.m', 'release_dates.d', 'release_dates.date_format.format',
  'release_dates.category', 'release_dates.release_region.region', 'release_dates.region', 'release_dates.status.name',
].join(',');

const REGIONS: Record<number, string> = {
  1: 'Europe', 2: 'North America', 3: 'Australia', 4: 'New Zealand', 5: 'Japan',
  6: 'China', 7: 'Asia', 8: 'Worldwide', 9: 'Korea', 10: 'Brazil',
};

function compareRelease(a: ReleaseDate, b: ReleaseDate): number {
  return (a.day ?? `${a.month}-99`).localeCompare(b.day ?? `${b.month}-99`);
}

function toReleaseDate(row: IgdbRelease): ReleaseDate | null {
  const platform = PLATFORMS.get(row.platform ?? 0);
  if (!platform || /cancel|early.access|rumou?r|tbd/i.test(row.status?.name ?? '')) return null;
  const format = row.date_format?.format?.toUpperCase().replace(/[^A-Z]/g, '');
  const exact = format ? /^YYYY(?:MM|MMMM)DD$/.test(format) : row.category === 0;
  const monthOnly = format ? /^YYYY(?:MM|MMMM)$/.test(format) : row.category === 1;
  if (!exact && !monthOnly) return null;
  const timestamp = new Date((row.date ?? NaN) * 1000);
  const year = row.y || timestamp.getUTCFullYear();
  const number = row.m || timestamp.getUTCMonth() + 1;
  const month = `${year}-${String(number).padStart(2, '0')}`;
  if (!isReleaseMonth(month)) return null;
  const dayNumber = row.d || timestamp.getUTCDate();
  const daysInMonth = new Date(Date.UTC(year, number, 0)).getUTCDate();
  if (exact && !(dayNumber >= 1 && dayNumber <= daysInMonth)) return null;
  const day = exact ? `${month}-${String(dayNumber).padStart(2, '0')}` : null;
  const regionName = row.release_region?.region || REGIONS[row.region ?? 0];
  const region = regionName && !/^worldwide$/i.test(regionName) ? regionName : null;
  return { month, day, platform, region };
}

function names(rows: Array<Named | undefined>): string[] {
  return [...new Set(rows.map(row => row?.name?.trim().slice(0, 150)).filter((name): name is string => Boolean(name)))].slice(0, 8);
}

function calendarImage(id: string | undefined, size: 't_cover_big_2x' | 't_1080p'): string | null {
  return id && /^[a-z0-9_]{4,32}$/i.test(id) ? `/api/community/igdb-image/${size}/${id}.jpg` : null;
}

function normalizeGame(raw: IgdbGame, ranks: Map<string, number>): Suggestion | null {
  const title = raw.name?.trim().slice(0, 200);
  if (!Number.isSafeInteger(raw.id) || raw.id <= 0 || !title) return null;
  const eligibleType = GAME_TYPES.includes(raw.game_type ?? raw.category ?? -1) && !raw.version_parent;
  const unsupportedStatus = [6, 7, 8].includes(raw.status ?? -1) || /cancel|rumou?r|delist/i.test(raw.game_status?.status ?? '');
  const platformDates = new Map<string, ReleaseDate>();
  if (eligibleType && !unsupportedStatus) {
    for (const row of raw.release_dates ?? []) {
      const date = toReleaseDate(row);
      if (!date) continue;
      const previous = platformDates.get(date.platform);
      const regionPriority = (entry: ReleaseDate) => entry.region === null ? 0 : /^asia$/i.test(entry.region) ? 1 : 2;
      if (!previous || (regionPriority(date) - regionPriority(previous) || compareRelease(date, previous)) < 0) {
        platformDates.set(date.platform, date);
      }
    }
  }
  const dates = [...platformDates.values()].sort(compareRelease);
  const steamIds = (raw.external_games ?? [])
    .filter(entry => (entry.external_game_source ?? entry.category) === 1 && /^\d{1,10}$/.test(entry.uid ?? ''))
    .map(entry => entry.uid as string)
    .sort((a, b) => (ranks.get(a) ?? Infinity) - (ranks.get(b) ?? Infinity));
  const steamId = steamIds[0];
  const steamRank = ranks.get(steamId) ?? null;
  const companies = raw.involved_companies ?? [];
  const publishers = names(companies.filter(company => company.publisher).map(company => company.company));
  const knownPublisher = publishers.some(publisher => PUBLISHERS.has(publisher.toLowerCase().replace(/[^a-z0-9 ]/g, '')));
  const interest = raw.hypes ?? 0;
  const hypes = Number.isSafeInteger(interest) && interest > 0 ? interest : 0;
  const hasSeries = Boolean(raw.franchises?.length || raw.collections?.length);
  const suggestedBy = knownPublisher ? 'publisher' : steamRank && steamRank <= 100 ? 'steam' :
    hypes >= 100 && hasSeries && dates.length >= 2 ? 'interest' : null;
  const screenshots = [...new Set((raw.screenshots ?? [])
    .map(image => calendarImage(image.image_id, 't_1080p'))
    .filter((url): url is string => Boolean(url)))].slice(0, 4);
  return {
    hypes, steamRank, suggestedBy,
    game: {
      igdbId: raw.id,
      title,
      summary: raw.summary?.trim().slice(0, 1800) || null,
      coverUrl: calendarImage(raw.cover?.image_id, 't_cover_big_2x'),
      artworkUrl: raw.artworks?.map(image => calendarImage(image.image_id, 't_1080p')).find(Boolean) ?? screenshots[0] ?? null,
      screenshotUrls: screenshots,
      sourceUrl: raw.slug && /^[a-z0-9-]+$/.test(raw.slug) ? `https://www.igdb.com/games/${raw.slug}` : null,
      steamUrl: steamId ? `https://store.steampowered.com/app/${steamId}/` : null,
      genres: names(raw.genres ?? []),
      developers: names(companies.filter(company => company.developer).map(company => company.company)),
      publishers,
      release: dates[0] ?? null,
      platformDates: dates,
    },
  };
}

async function loadSteamWishlist(): Promise<Map<string, number>> {
  const pages = await Promise.all([0, 100, 200].map(async start => {
    const url = new URL('https://store.steampowered.com/search/results/');
    url.search = new URLSearchParams({
      filter: 'popularwishlist', start: String(start), count: '100', infinite: '1',
      ignore_preferences: '1', l: 'english', cc: 'us',
    }).toString();
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error('Steam wishlist unavailable');
    const result = await response.json() as { success?: number | boolean; results_html?: string; total_count?: number };
    if (!result.success || typeof result.results_html !== 'string') throw new Error('Invalid Steam wishlist response');
    const rows = [...result.results_html.matchAll(/<a\b[^>]*\bsearch_result_row\b[^>]*>/gi)];
    if (!rows.length && (result.total_count ?? 0) > start) throw new Error('Steam wishlist rows unavailable');
    return rows.flatMap(([tag], index) => {
      const id = /\bdata-ds-appid="(\d{1,10})"/i.exec(tag)?.[1];
      return id ? [{ id, rank: start + index + 1 }] : [];
    });
  }));
  const ranks = new Map<string, number>();
  for (const { id, rank } of pages.flat()) {
    if (!ranks.has(id)) ranks.set(id, rank);
  }
  if (!ranks.size) throw new Error('Steam wishlist app IDs unavailable');
  return ranks;
}

async function igdbGames(auth: { clientId: string; token: string }, query: string): Promise<IgdbGame[]> {
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(IGDB_API_URL, {
        method: 'POST',
        headers: { 'Client-ID': auth.clientId, Authorization: `Bearer ${auth.token}`, Accept: 'application/json' },
        body: `fields ${IGDB_FIELDS}; ${query}`,
        signal: AbortSignal.timeout(12_000),
      });
      if (response.ok) {
        const rows: unknown = await response.json();
        if (Array.isArray(rows)) return rows;
      }
      if (response.status !== 429 || attempt !== 0) break;
      await new Promise(resolve => setTimeout(resolve, 1_100));
    }
  } catch {
    // Return a retryable upstream failure without exposing credentials or query details.
  }
  throw new CommunityError('Chưa tải được dữ liệu IGDB. Hãy thử lại.', 502);
}

async function getStoredGames(env: Env, period: ReleaseCalendarPeriod): Promise<StoredGame[]> {
  const [start, end] = 'year' in period ? [`${period.year}-01`, `${period.year}-12`] : [period.month, period.month];
  const { results = [] } = await env.DB.prepare(`
    SELECT igdb_id, review_month, game_json, hypes, steam_rank, suggested_by, visibility
    FROM release_calendar WHERE review_month BETWEEN ? AND ?
    ORDER BY steam_rank IS NULL, steam_rank, hypes DESC, igdb_id
  `).bind(start, end).all<StoredGame>();
  return results;
}

async function getAdminGames(env: Env, period: ReleaseCalendarPeriod): Promise<ReleaseCandidate[]> {
  const stored = await getStoredGames(env, period);
  const games = stored.map(row => ({
    ...JSON.parse(row.game_json) as CalendarGame,
    hypes: row.hypes,
    steamRank: row.steam_rank,
    suggestedBy: row.suggested_by,
    visibility: row.visibility,
  }));
  return 'year' in period ? games.filter(game => game.release?.day) : games;
}

function refreshKey(period: ReleaseCalendarPeriod): string {
  return `release_calendar_refresh:${'year' in period ? period.year : period.month}`;
}

async function getRefreshState(env: Env, period: ReleaseCalendarPeriod) {
  const row = await env.DB.prepare(`
    SELECT json_extract(value_json, '$.lastRefreshedAt') AS refreshed_at,
           json_extract(value_json, '$.steamAvailable') AS steam_available
    FROM app_config WHERE key = ?
  `).bind(refreshKey(period)).first<{ refreshed_at: number | null; steam_available: number | null }>();
  const lastRefreshedAt = row?.refreshed_at ?? null;
  return {
    lastRefreshedAt,
    needsRefresh: lastRefreshedAt === null || Date.now() - lastRefreshedAt >= REFRESH_INTERVAL_MS,
    steamAvailable: row?.steam_available == null ? null : row.steam_available === 1,
  };
}

async function adminCalendarResponse(env: Env, period: ReleaseCalendarPeriod): Promise<Response> {
  const [games, refresh] = await Promise.all([getAdminGames(env, period), getRefreshState(env, period)]);
  const result: AdminReleaseCalendarResponse = { ...period, games, ...refresh };
  return jsonResponse(result, 200, PRIVATE_RESPONSE);
}

function readMonth(url: URL): string {
  const month = url.searchParams.get('month') ?? currentRankingMonth();
  if (!isReleaseMonth(month)) throw new CommunityError('Tháng phát hành không hợp lệ.');
  return month;
}

function readAdminPeriod(url: URL): ReleaseCalendarPeriod {
  const year = url.searchParams.get('year');
  if (year === null) return { month: readMonth(url) };
  if (!isReleaseYear(year) || url.searchParams.has('month')) throw new CommunityError('Năm phát hành không hợp lệ.');
  return { year };
}

function getGamesForPeriod(auth: { clientId: string; token: string }, period: ReleaseCalendarPeriod): Promise<IgdbGame[]> {
  const [year, month] = 'year' in period ? [period.year, null] : period.month.split('-').map(Number);
  const platforms = [...PLATFORMS.keys()].join(',');
  const query = `where game_type = (${GAME_TYPES.join(',')}) & version_parent = null ` +
    `& platforms = (${platforms}) & release_dates.y = ${year}`;
  if (month !== null) return igdbGames(auth, `${query} & release_dates.m = ${month}; sort hypes desc; limit 500;`);

  // Search each quarter so games in later months can make the shortlist even in a busy year.
  const quarters = ['1,2,3', '4,5,6', '7,8,9', '10,11,12'];
  return Promise.all(quarters.map(months => igdbGames(auth,
    `${query} & release_dates.m = (${months}); sort hypes desc; limit 500;`,
  ))).then(results => results.flat());
}

type LaunchRow = Pick<StoredGame, 'igdb_id' | 'game_json'>;

async function steamLaunchConfirmed(steamId: number): Promise<boolean> {
  try {
    const url = `https://store.steampowered.com/api/appdetails?appids=${steamId}&filters=release_date&l=english&cc=us`;
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(7_000) });
    if (!response.ok) return false;
    const result = await response.json() as Record<string, { success?: boolean; data?: { release_date?: { coming_soon?: boolean } } }>;
    const app = result[steamId];
    return app?.success === true && app.data?.release_date?.coming_soon === false;
  } catch {
    return false;
  }
}

export async function reconcileCalendarReleases(env: Env, now = new Date()): Promise<void> {
  const today = new Date(now.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const checkedAt = now.toISOString();
  const { results = [] } = await env.DB.prepare(`
    SELECT igdb_id, game_json FROM release_calendar
    WHERE visibility = 'published' AND released_at IS NULL AND release_month IS NOT NULL
    ORDER BY last_launch_check_at, igdb_id LIMIT 12
  `).all<LaunchRow>();
  const candidates = results.map(row => {
    const game = JSON.parse(row.game_json) as CalendarGame;
    return { row, game, identity: calendarGameIdentity(game) };
  });
  const nonSteamIds = candidates.filter(item => !item.identity.steamId && item.game.release?.day && item.game.release.day <= today)
    .map(item => item.row.igdb_id);
  const releasedNonSteam = new Set<number>();
  if (nonSteamIds.length) {
    const auth = await getTwitchAccessToken(env);
    if (auth) {
      const rows = await igdbGames(auth, `where id = (${nonSteamIds.join(',')}); limit ${nonSteamIds.length};`).catch(() => []);
      for (const row of rows) {
        const status = row.game_status?.status?.trim().toLowerCase();
        if (status !== 'released' && (status || row.status !== 0)) continue;
        const day = normalizeGame(row, new Map())?.game.release?.day;
        if (day && day <= today) releasedNonSteam.add(row.id);
      }
    }
  }

  let livePingsLeft = 8;
  for (let index = 0; index < candidates.length; index += 4) {
    const group = candidates.slice(index, index + 4);
    const confirmations = await Promise.all(group.map(({ row, identity }) => identity.steamId
      ? steamLaunchConfirmed(identity.steamId)
      : releasedNonSteam.has(row.igdb_id)));
    for (const [offset, { row, game, identity }] of group.entries()) {
      if (!confirmations[offset]) {
        await env.DB.prepare(`UPDATE release_calendar SET last_launch_check_at = ?
          WHERE igdb_id = ? AND released_at IS NULL`).bind(checkedAt, row.igdb_id).run();
        continue;
      }

      const releaseRef = `release:${row.igdb_id}`;
      const [, inserted] = await env.DB.batch([
        env.DB.prepare(`UPDATE release_calendar SET released_at = ?, last_launch_check_at = ?
          WHERE igdb_id = ? AND released_at IS NULL AND visibility = 'published' AND game_json = ?`)
          .bind(checkedAt, checkedAt, row.igdb_id, row.game_json),
        env.DB.prepare(`INSERT INTO community_notifications (id, uid, actor_uid, post_id, kind, game_key, game_title, payload_json)
          SELECT ? || ':' || i.uid, i.uid, '', ?, 'game_release', ?, ?, ?
          FROM release_calendar_interests i JOIN release_calendar r ON r.igdb_id = i.igdb_id
          LEFT JOIN community_profiles p ON p.uid = i.uid
          WHERE r.igdb_id = ? AND r.released_at = ? AND r.visibility = 'published' AND COALESCE(p.suspended, 0) = 0
          ON CONFLICT DO NOTHING RETURNING uid`)
          .bind(releaseRef, releaseRef, identity.gameKey, game.title, JSON.stringify({ steamId: identity.steamId }), row.igdb_id, checkedAt),
      ]);
      if (env.COMMUNITY_LIVE && livePingsLeft > 0) {
        const recipients = (inserted.results ?? []).slice(0, livePingsLeft) as Array<{ uid: string }>;
        livePingsLeft -= recipients.length;
        await Promise.allSettled(recipients.map(recipient => broadcastCommunityNotify(env, recipient.uid, {
          kind: 'game_release', gameKey: identity.gameKey, gameTitle: game.title,
        })));
      }
    }
  }
}

function readReleaseId(id: string | undefined): number {
  const number = Number(id);
  if (!Number.isSafeInteger(number) || number <= 0) throw new CommunityError('Game không hợp lệ.');
  return number;
}

async function readInterest(env: Env, id: number, uid: string): Promise<ReleaseInterest> {
  const row = await env.DB.prepare(`SELECT r.released_at, (i.uid IS NOT NULL) AS interested
    FROM release_calendar r LEFT JOIN release_calendar_interests i ON i.igdb_id = r.igdb_id AND i.uid = ?
    WHERE r.igdb_id = ? AND r.visibility = 'published'`)
    .bind(uid, id).first<{ released_at: string | null; interested: number }>();
  if (!row) throw new CommunityError('Game không còn trong lịch phát hành.', 404);
  return { interested: Boolean(row.interested), releasedAt: row.released_at };
}

export function registerReleaseCalendarRoutes(router: Router) {
  router.get('/api/community/release-calendar', async (_request, env, ctx) => {
    try {
      const timeline = ctx.url.searchParams.get('view') === 'timeline' && !ctx.url.searchParams.has('month');
      const month = timeline ? null : readMonth(ctx.url);
      const published = "SELECT game_json, released_at FROM release_calendar WHERE visibility = 'published'";
      const query = month === null
        ? env.DB.prepare(`${published} AND release_month IS NOT NULL`)
        : env.DB.prepare(`${published} AND release_month = ?`).bind(month);
      const { results = [] } = await query.all<Pick<StoredGame, 'game_json' | 'released_at'>>();
      const games = results.map(row => ({ ...JSON.parse(row.game_json) as CalendarGame, releasedAt: row.released_at }));
      games.sort((a, b) => compareRelease(a.release!, b.release!) || a.title.localeCompare(b.title));
      return jsonResponse(month === null ? { games } : { month, games }, 200, PRIVATE_RESPONSE);
    } catch (error) {
      return communityFailure(error);
    }
  });

  router.get('/api/community/release-calendar/:id/interest', async (request, env, ctx) => {
    try {
      const user = await authenticate(request, env);
      return jsonResponse(await readInterest(env, readReleaseId(ctx.params?.id), user?.uid ?? ''), 200, PRIVATE_RESPONSE);
    } catch (error) {
      return communityFailure(error);
    }
  });

  router.put('/api/community/release-calendar/:id/interest', async (request, env, ctx) => {
    try {
      const user = await requireUser(request, env);
      const id = readReleaseId(ctx.params?.id);
      await env.DB.prepare(`INSERT INTO release_calendar_interests (igdb_id, uid)
        SELECT igdb_id, ? FROM release_calendar WHERE igdb_id = ? AND visibility = 'published' AND released_at IS NULL
        ON CONFLICT DO NOTHING`).bind(user.uid, id).run();
      return jsonResponse(await readInterest(env, id, user.uid), 200, PRIVATE_RESPONSE);
    } catch (error) {
      return communityFailure(error);
    }
  });

  router.delete('/api/community/release-calendar/:id/interest', async (request, env, ctx) => {
    try {
      const user = await requireUser(request, env);
      const id = readReleaseId(ctx.params?.id);
      await env.DB.prepare('DELETE FROM release_calendar_interests WHERE igdb_id = ? AND uid = ?').bind(id, user.uid).run();
      return jsonResponse(await readInterest(env, id, user.uid), 200, PRIVATE_RESPONSE);
    } catch (error) {
      return communityFailure(error);
    }
  });

  router.get('/api/admin/release-calendar', async (request, env, ctx) => {
    try {
      await requireAdmin(request, env);
      const period = readAdminPeriod(ctx.url);
      return await adminCalendarResponse(env, period);
    } catch (error) {
      return communityFailure(error);
    }
  });

  router.post('/api/admin/release-calendar/refresh', async (request, env, ctx) => {
    try {
      await requireAdmin(request, env);
      const period = readAdminPeriod(ctx.url);
      if (ctx.url.searchParams.get('ifStale') === '1' && !(await getRefreshState(env, period)).needsRefresh) {
        return await adminCalendarResponse(env, period);
      }
      if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
        throw new CommunityError('Worker chưa được cấu hình nguồn IGDB.', 503);
      }

      const syncedAt = Date.now();
      const [auth, steamRanks, stored] = await Promise.all([
        getTwitchAccessToken(env),
        loadSteamWishlist().catch(() => null),
        getStoredGames(env, period),
      ]);
      if (!auth) throw new CommunityError('Chưa kết nối được với IGDB. Hãy thử lại.', 502);

      const raw = await getGamesForPeriod(auth, period);
      const byId = new Map(raw.map(game => [game.id, game]));
      const storedById = new Map(stored.map(row => [row.igdb_id, row]));
      const unchecked = stored.filter(row => !byId.has(row.igdb_id)).map(row => row.igdb_id);
      for (let index = 0; index < unchecked.length; index += 400) {
        const ids = unchecked.slice(index, index + 400);
        for (const game of await igdbGames(auth, `where id = (${ids.join(',')}); limit ${ids.length};`)) {
          byId.set(game.id, game);
        }
      }

      const ranks = steamRanks ?? new Map<string, number>();
      const updates = [];
      for (const rawGame of byId.values()) {
        const candidate = normalizeGame(rawGame, ranks);
        if (!candidate) continue;
        const previous = storedById.get(rawGame.id);
        const releaseMonth = candidate.game.release?.month ?? null;
        const inPeriod = releaseMonth && ('year' in period
          ? releaseMonth.startsWith(`${period.year}-`) && candidate.game.release?.day
          : releaseMonth === period.month);
        if (!previous && (!candidate.suggestedBy || !inPeriod)) continue;
        if (!steamRanks && previous) {
          candidate.steamRank = previous.steam_rank;
          if (!candidate.suggestedBy && previous.suggested_by === 'steam') candidate.suggestedBy = 'steam';
        }
        const reviewMonth = releaseMonth ?? previous?.review_month;
        if (reviewMonth) updates.push({ ...candidate, id: rawGame.id, releaseMonth, reviewMonth });
      }

      const missingIds = unchecked.filter(id => !byId.has(id));
      const statements = [];
      for (let index = 0; index < updates.length; index += 100) {
        statements.push(env.DB.prepare(`
          INSERT INTO release_calendar (igdb_id, release_month, review_month, game_json, hypes, steam_rank, suggested_by, synced_at)
          SELECT json_extract(value, '$.id'), json_extract(value, '$.releaseMonth'), json_extract(value, '$.reviewMonth'),
                 json_extract(value, '$.game'), json_extract(value, '$.hypes'), json_extract(value, '$.steamRank'),
                 json_extract(value, '$.suggestedBy'), ? FROM json_each(?) WHERE 1
          ON CONFLICT(igdb_id) DO UPDATE SET release_month = excluded.release_month, review_month = excluded.review_month,
            game_json = excluded.game_json, hypes = excluded.hypes, steam_rank = excluded.steam_rank,
            suggested_by = excluded.suggested_by, synced_at = excluded.synced_at
          WHERE release_calendar.synced_at <= excluded.synced_at
        `).bind(syncedAt, JSON.stringify(updates.slice(index, index + 100))));
      }
      if (missingIds.length) {
        statements.push(env.DB.prepare(`
          UPDATE release_calendar SET release_month = NULL,
            game_json = json_set(game_json, '$.release', NULL, '$.platformDates', json('[]')), synced_at = ?
          WHERE synced_at <= ? AND igdb_id IN (SELECT value FROM json_each(?))
        `).bind(syncedAt, syncedAt, JSON.stringify(missingIds)));
      }
      statements.push(env.DB.prepare(`
        INSERT INTO app_config (key, value_json, updated_at, updated_by) VALUES (?, ?, datetime('now'), 'release_calendar')
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
        WHERE json_extract(app_config.value_json, '$.lastRefreshedAt') <= json_extract(excluded.value_json, '$.lastRefreshedAt')
      `).bind(refreshKey(period), JSON.stringify({ lastRefreshedAt: syncedAt, steamAvailable: Boolean(steamRanks) })));
      await env.DB.batch(statements);
      return await adminCalendarResponse(env, period);
    } catch (error) {
      return communityFailure(error);
    }
  });

  router.put('/api/admin/release-calendar/:id', async (request, env, ctx) => {
    try {
      await requireAdmin(request, env);
      const id = Number(ctx.params?.id);
      const body = await jsonBody(request, 256) as { visibility?: unknown } | null;
      const visibility = body?.visibility;
      if (!Number.isSafeInteger(id) || id <= 0 || (visibility !== 'published' && visibility !== 'hidden')) {
        throw new CommunityError('Lựa chọn hiển thị không hợp lệ.');
      }
      const { meta } = await env.DB.prepare(`
        UPDATE release_calendar SET visibility = ? WHERE igdb_id = ? AND (? = 'hidden' OR release_month IS NOT NULL)
      `).bind(visibility, id, visibility).run();
      if (!meta?.changes) {
        const row = await env.DB.prepare('SELECT visibility, release_month FROM release_calendar WHERE igdb_id = ?')
          .bind(id).first<{ visibility: ReleaseVisibility; release_month: string | null }>();
        if (!row) throw new CommunityError('Game không còn trong danh sách.', 404);
        if (!row.release_month && visibility === 'published') throw new CommunityError('Game này chưa có tháng phát hành.', 409);
        if (row.visibility !== visibility) throw new CommunityError('Danh sách vừa thay đổi. Hãy tải lại.', 409);
      }
      return jsonResponse({ visibility }, 200, PRIVATE_RESPONSE);
    } catch (error) {
      return communityFailure(error);
    }
  });
}
