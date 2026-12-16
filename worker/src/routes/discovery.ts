import type { Router } from "../router.ts";
import type { Env, RouteHandler } from "../types.ts";
import { authenticate } from "../auth.ts";
import { getClientIp, jsonResponse } from "../utils.ts";
import {
  boundedBody,
  communityFailure,
  CommunityError,
  ensureProfile,
  communityAvatar,
  jsonBody,
  key,
  number,
  page,
  paging,
  publicUrl,
  rateLimit,
  requireUser,
  resolveCanonicalGameIdentity,
  safeName,
  text,
  visibleTo,
} from "../community-common.ts";
import type {
  PerformanceReport,
  SteamRequirements,
  SteamTopGame,
  SteamTopResponse,
  PublicGame,
} from "../../../src/shared/community.ts";
import { findNonSteamIdentityByTitle } from "../../../src/shared/game-identity.ts";
import { clampPlaytimeMinutes } from "../../../src/shared/playtime.ts";
import { shopLooks } from "./shop.ts";
let steamFetch: typeof fetch | undefined;
export function configureSteamDiscovery(fetcher?: typeof fetch) {
  steamFetch = fetcher;
}
export function stripSteamHtml(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return (
    value
      .slice(0, 20000)
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?\s*>|<\/li>|<\/p>|<\/div>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&apos;/gi, "'")
      .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n) => {
        const c =
          n[0].toLowerCase() === "x" ? parseInt(n.slice(1), 16) : Number(n);
        return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : "";
      })
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n/g, "\n")
      .trim()
      .slice(0, 8000) || null
  );
}
function hasVietnameseDiacritics(value: string): boolean {
  return /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(
    value,
  );
}

async function translateToVietnamese(
  raw: string | null | undefined,
): Promise<string | null> {
  if (!raw || !raw.trim()) return null;
  const clean = raw.trim().slice(0, 1400);
  if (hasVietnameseDiacritics(clean)) return clean;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=vi&dt=t&q=${encodeURIComponent(clean)}`;
    const res = await (steamFetch || fetch)(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "GameVault/1.0" },
    });
    if (!res.ok) return clean;
    const data = (await res.json()) as any;
    if (!Array.isArray(data?.[0])) return clean;
    const translated = data[0]
      .map((seg: any) => (typeof seg?.[0] === "string" ? seg[0] : ""))
      .join("")
      .trim();
    return translated || clean;
  } catch {
    return clean;
  } finally {
    clearTimeout(timeout);
  }
}

const IGDB_API_URL = "https://api.igdb.com/v4/games";
let cachedIgdbToken: { clientId: string; token: string; expiresAt: number } | null = null;

async function getIgdbAuth(
  env: Env,
): Promise<{ clientId: string; token: string } | null> {
  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) return null;
  if (
    cachedIgdbToken &&
    cachedIgdbToken.clientId === env.TWITCH_CLIENT_ID &&
    cachedIgdbToken.expiresAt > Date.now()
  ) {
    return { clientId: cachedIgdbToken.clientId, token: cachedIgdbToken.token };
  }
  try {
    const url =
      `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(env.TWITCH_CLIENT_ID)}` +
      `&client_secret=${encodeURIComponent(env.TWITCH_CLIENT_SECRET)}&grant_type=client_credentials`;
    const res = await (steamFetch || fetch)(url, { method: "POST" });
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    if (!data?.access_token) return null;
    cachedIgdbToken = {
      clientId: env.TWITCH_CLIENT_ID,
      token: data.access_token,
      expiresAt:
        Date.now() + Math.max(60, Number(data.expires_in || 3600) - 300) * 1000,
    };
    return { clientId: cachedIgdbToken.clientId, token: cachedIgdbToken.token };
  } catch {
    return null;
  }
}

function normalizeGameSearchTitle(raw: string): string {
  return raw
    .replace(/^(epic|riot|gog|uplay|ubisoft|ea|origin|bnet|custom)_/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/[®™©]/g, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/"/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeMatchKey(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

async function fetchIgdbDetails(
  env: Env,
  gameKey: string,
  title: string,
  coverUrl?: string | null,
): Promise<SteamRequirements | null> {
  const auth = await getIgdbAuth(env);
  const cleanTitle = normalizeGameSearchTitle(title);
  if (!auth || !cleanTitle) return null;

  const fields =
    "fields name,summary,genres.name,involved_companies.company.name,involved_companies.developer,first_release_date,cover.image_id,artworks.image_id,screenshots.image_id,url;";
  try {
    const res = await (steamFetch || fetch)(IGDB_API_URL, {
      method: "POST",
      headers: {
        "Client-ID": auth.clientId,
        Authorization: `Bearer ${auth.token}`,
        Accept: "application/json",
      },
      body: `search "${cleanTitle}"; ${fields} limit 6;`,
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as any[];
    if (!Array.isArray(rows) || rows.length === 0) return null;

    const wanted = normalizeMatchKey(cleanTitle);
    const matched =
      rows.find(
        (r) => typeof r?.name === "string" && normalizeMatchKey(r.name) === wanted,
      ) || rows[0];
    if (!matched) return null;

    const imageIds: string[] = [];
    const seen = new Set<string>();
    for (const item of [
      ...(Array.isArray(matched.screenshots) ? matched.screenshots : []),
      ...(Array.isArray(matched.artworks) ? matched.artworks : []),
    ]) {
      const id = typeof item?.image_id === "string" ? item.image_id.trim() : "";
      if (id && /^[a-z0-9_]{4,32}$/i.test(id) && !seen.has(id)) {
        seen.add(id);
        imageIds.push(id);
        if (imageIds.length >= 12) break;
      }
    }

    const screenshots = imageIds.map((id) => ({
      thumbnail: `/api/community/igdb-image/t_720p/${id}.jpg`,
      full: `/api/community/igdb-image/t_1080p/${id}.jpg`,
    }));

    const companies = Array.isArray(matched.involved_companies)
      ? matched.involved_companies
      : [];
    const devCompanies = companies.filter((c: any) => c?.developer && c?.company?.name);
    const developers = (devCompanies.length > 0 ? devCompanies : companies)
      .map((c: any) => text(c?.company?.name, 160))
      .filter(Boolean)
      .slice(0, 8);

    const releaseDate =
      typeof matched.first_release_date === "number" &&
      matched.first_release_date > 0
        ? new Date(matched.first_release_date * 1000).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })
        : null;

    const coverId =
      typeof matched.cover?.image_id === "string" &&
      /^[a-z0-9_]{4,32}$/i.test(matched.cover.image_id)
        ? matched.cover.image_id
        : null;

    return {
      gameKey,
      title: text(matched.name, 160, true),
      coverUrl:
        publicUrl(coverUrl) ||
        (coverId ? `/api/community/igdb-image/t_cover_big_2x/${coverId}.jpg` : null),
      description:
        typeof matched.summary === "string" && matched.summary.trim()
          ? await translateToVietnamese(text(matched.summary, 1500))
          : null,
      genres: Array.isArray(matched.genres)
        ? matched.genres
            .slice(0, 12)
            .map((g: any) => text(g?.name, 100))
            .filter(Boolean)
        : [],
      developers,
      releaseDate,
      screenshots,
      source: "igdb",
      minimum: null,
      recommended: null,
      sourceUrl: publicUrl(matched.url) || null,
      fetchedAt: new Date().toISOString(),
      available: true,
    };
  } catch {
    return null;
  }
}

function mapSteamScreenshots(
  raw: unknown,
): Array<{ thumbnail: string; full: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ thumbnail: string; full: string }> = [];
  for (const item of raw) {
    const full = publicUrl((item as any)?.path_full);
    const thumbnail = publicUrl((item as any)?.path_thumbnail) || full;
    if (thumbnail && full) {
      out.push({ thumbnail, full });
      if (out.length >= 12) break;
    }
  }
  return out;
}

async function cached<T>(
  env: Env,
  cacheKey: string,
  loader: () => Promise<T>,
  ttlFor: (value: T) => number = () => 21600,
): Promise<T> {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    "SELECT value, expires_at FROM community_steam_cache WHERE key=?",
  )
    .bind(cacheKey)
    .first<{ value: string; expires_at: number }>();
  let stale: T | undefined;
  if (row) {
    try {
      stale = JSON.parse(row.value) as T;
      if (row.expires_at > now) return stale;
    } catch {}
  }
  let data: T;
  try {
    data = await loader();
  } catch (error) {
    if (stale !== undefined) return stale;
    throw error;
  }
  const ttl = ttlFor(data);
  if (ttl > 0) {
    await env.DB.prepare(
      "INSERT INTO community_steam_cache(key,value,expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,expires_at=excluded.expires_at",
    )
      .bind(cacheKey, JSON.stringify(data), now + ttl)
      .run();
  }
  if (Math.random() < 0.05) {
    await env.DB.prepare("DELETE FROM community_steam_cache WHERE expires_at<?")
      .bind(now - 86400)
      .run();
  }
  return data;
}
async function steamJson(url: string): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await (steamFetch || fetch)(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "GameVault/1.0",
      },
    });
    if (!response.ok)
      throw new CommunityError("Steam is unavailable. Please retry.", 502);
    const data = new TextDecoder("utf-8", {
      fatal: true,
    }).decode(await boundedBody(response as unknown as Request, 1500000));
    return JSON.parse(data);
  } catch (e) {
    if (e instanceof CommunityError) throw e;
    throw new CommunityError("Cannot load Steam data. Please retry.", 502);
  } finally {
    clearTimeout(timeout);
  }
}
async function discoveryRate(request: Request, env: Env) {
  const auth = await authenticate(request, env);
  const actor =
    auth?.uid ||
    `visitor_${Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(
            getClientIp(request, env),
          ),
        ),
      ),
    )
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")}`;
  await rateLimit(env, actor, "discovery", 60);
}
export function validatePerformanceReport(input: any): PerformanceReport {
  if (!["played", "completed"].includes(input.completionStatus))
    throw new CommunityError(
      "Choose whether the game was played or completed",
    );
  const graphics = input.graphics || {};
  const width = graphics.width == null ? null : number(graphics.width, 320, 16384, true),
    height = graphics.height == null ? null : number(graphics.height, 200, 16384, true);
  if ((width === null) !== (height === null))
    throw new CommunityError("Provide both game resolution dimensions or leave both unknown");
  if (!["presentmon", "manual"].includes(input.source))
    throw new CommunityError("Choose the measurement source");
  const measuredAt = text(input.measuredAt, 50, true);
  if (
    !Number.isFinite(Date.parse(measuredAt)) ||
    Date.parse(measuredAt) > Date.now() + 300000
  )
    throw new CommunityError("Invalid measurement date");
  const samples = number(input.samples ?? 0, 0, 10000000000, true);
  if (input.source === "presentmon" && samples < 10)
    throw new CommunityError(
      "PresentMon reports need at least ten measured frames",
    );
  if (!["manual", "config", "display", "unknown"].includes(graphics.source))
    throw new CommunityError("Confirm the graphics context");
  return {
    gameKey: key(input.gameKey),
    title: text(input.title, 160, true),
    steamId: input.steamId ? number(input.steamId, 1, 2147483646, true) : null,
    coverUrl: publicUrl(input.coverUrl),
    completionStatus: input.completionStatus,
    cpu: text(input.cpu, 160, true),
    gpu: text(input.gpu, 160, true),
    ramGb: number(input.ramGb, 0.1, 4096),
    fpsAverage: number(input.fpsAverage, 0.1, 2000),
    fpsLow: input.fpsLow == null ? null : number(input.fpsLow, 0.1, 2000),
    samples,
    graphics: {
      width,
      height,
      preset: text(graphics.preset, 60),
      upscaling: text(graphics.upscaling, 80),
      frameGeneration: text(graphics.frameGeneration, 80),
      rayTracing: text(graphics.rayTracing, 80),
      source: graphics.source,
      ...(graphics.gameVersion ? { gameVersion: text(graphics.gameVersion, 40) } : {}),
      ...(graphics.details && typeof graphics.details === "object" && !Array.isArray(graphics.details)
        ? {
            details: Object.fromEntries(
              Object.entries(graphics.details)
                .slice(0, 80)
                .map(([k, v]) => [text(k, 50), text(String(v ?? ""), 80)])
                .filter(([k, v]) => k.length > 0 && v.length > 0),
            ),
          }
        : {}),
      ...(Array.isArray(graphics.configFiles)
        ? {
            configFiles: graphics.configFiles
              .slice(0, 2)
              .filter(
                (f: any) =>
                  f &&
                  typeof f.fileName === "string" &&
                  typeof f.folderHint === "string" &&
                  typeof f.content === "string" &&
                  f.content.length > 0 &&
                  f.content.length <= 65536,
              )
              .map((f: any) => ({
                fileName: text(f.fileName, 80, true),
                folderHint: text(f.folderHint, 240, true),
                adapter: text(f.adapter || "config", 40),
                content: f.content.slice(0, 65536),
                size: number(f.size ?? f.content.length, 1, 65536, true),
              })),
          }
        : {}),
    },
    source: input.source,
    measuredAt,
    notes: text(input.notes, 800),
  };
}
const STEAM_TOP_FORCE_ONLINE_APP_IDS = new Set<number>([
  1938090, // Call of Duty® (HQ / Warzone)
]);
const STEAM_TOP_FORCE_ONLINE_TITLE_RE = /\bcall\s+of\s+duty\b/i;

export function isSteamTopForceOnline(appid: number, title: string): boolean {
  return (
    STEAM_TOP_FORCE_ONLINE_APP_IDS.has(appid) ||
    STEAM_TOP_FORCE_ONLINE_TITLE_RE.test(title)
  );
}

export function registerDiscoveryRoutes(router: Router) {
  const add = (method: string, path: string, handler: RouteHandler) =>
    router.add(method as any, `/api/community${path}`, async (r, e, c) => {
      try {
        return await handler(r, e, c);
      } catch (error) {
        return communityFailure(error);
      }
    });
  const PUBG_STEAM_ID = 578080;
  const PUBG_QUERY_RE = /^(pubg|bubg|bupg|bugb)(\s+.*)?$/i;
  const isPubgTitle = (name: string) => /\bpubg\b/i.test(name);
  const isJunkPubgClone = (name: string) => /\b(bubg|bupg|bugb)\b/i.test(name);

  add("GET", "/search", async (request, env, ctx) => {
    const rawQ = text(ctx.url.searchParams.get("q"), 80, true);
    if (rawQ.length < 2)
      return jsonResponse({
        items: [],
        upstreamAvailable: true,
      });
    await discoveryRate(request, env);
    const isPubgQuery = PUBG_QUERY_RE.test(rawQ);
    if (isPubgQuery) {
      const pubgRow = await env.DB.prepare(
        "SELECT game_key,title,steam_id,cover_url FROM game_covers WHERE game_key=? OR steam_id=? LIMIT 1",
      )
        .bind(String(PUBG_STEAM_ID), PUBG_STEAM_ID)
        .first<any>();
      return jsonResponse({
        items: [
          {
            gameKey: String(PUBG_STEAM_ID),
            title: "Game Chó Rách",
            steamId: PUBG_STEAM_ID,
            coverUrl:
              publicUrl(pubgRow?.cover_url) ||
              `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${PUBG_STEAM_ID}/header.jpg`,
          },
        ],
        upstreamAvailable: true,
      });
    }
    const q = rawQ;
    const escaped = q.replace(/[\\%_]/g, "\\$&");
    const rows =
      (
        await env.DB.prepare(
          `SELECT game_key,title,steam_id,cover_url FROM game_covers WHERE title LIKE ? ESCAPE '\\' ORDER BY title LIMIT 20`,
        )
          .bind(`%${escaped}%`)
          .all<any>()
      ).results || [];
    const local: PublicGame[] = rows
      .filter((r) => !isJunkPubgClone(String(r.title || "")))
      .map((r) => {
        const steamId = r.steam_id && r.steam_id > 0 ? r.steam_id : null;
        const title =
          steamId === PUBG_STEAM_ID || isPubgTitle(String(r.title || ""))
            ? "Game Chó Rách"
            : r.title;
        return {
          gameKey: r.game_key,
          title,
          steamId,
          coverUrl: publicUrl(r.cover_url),
        };
      });
    try {
      const hits = await cached<any[]>(
        env,
        `search:${q.toLowerCase()}`,
        async () => {
          const result = await steamJson(
            `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&l=english&cc=us`,
          );
          return Array.isArray(result.items)
            ? result.items
                .filter(
                  (r: any) =>
                    r.type === "app" && Number.isInteger(r.id) && r.id > 0,
                )
                .slice(0, 20)
            : [];
        },
      );
      const map = new Map(local.map((g) => [g.gameKey, g]));
      for (const h of hits) {
        const id = String(h.id);
        const rawTitle = String(h.name).slice(0, 160);
        if (isJunkPubgClone(rawTitle)) continue;
        const title =
          Number(h.id) === PUBG_STEAM_ID || isPubgTitle(rawTitle)
            ? "Game Chó Rách"
            : rawTitle;
        if (!map.has(id))
          map.set(id, {
            gameKey: id,
            title,
            steamId: h.id,
            coverUrl: publicUrl(h.tiny_image),
          });
      }
      return jsonResponse({
        items: Array.from(map.values()).slice(0, 30),
        upstreamAvailable: true,
      });
    } catch (error) {
      if (local.length)
        return jsonResponse({
          items: local,
          upstreamAvailable: false,
        });
      throw error;
    }
  });
  add("GET", "/steam-top", async (request, env) => {
    await discoveryRate(request, env);
    const data = await cached<SteamTopResponse>(
      env,
      "steam-top-modes:v5",
      async () => {
        let rawRanks: any[] = [];
        try {
          const concurrent = await steamJson(
            "https://api.steampowered.com/ISteamChartsService/GetGamesByConcurrentPlayers/v1/",
          );
          if (Array.isArray(concurrent?.response?.ranks)) {
            rawRanks = concurrent.response.ranks;
          }
        } catch {}
        if (!rawRanks.length) {
          const charts = await steamJson(
            "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/",
          );
          if (Array.isArray(charts?.response?.ranks)) {
            rawRanks = charts.response.ranks;
          }
        }
        const ranks: Array<{
          rank: number;
          appid: number;
          concurrent_in_game: number;
          peak_in_game: number;
        }> = rawRanks
          .filter((r: any) => Number.isInteger(r?.appid) && r.appid > 0)
          .slice(0, 100)
          .map((r: any, idx: number) => ({
            rank: Number(r.rank) || idx + 1,
            appid: Number(r.appid),
            concurrent_in_game: Number(r.concurrent_in_game) || 0,
            peak_in_game: Number(r.peak_in_game) || 0,
          }));
        if (!ranks.length) {
          return {
            items: [],
            offline: [],
            online: [],
            updatedAt: Math.floor(Date.now() / 1000),
          };
        }
        const now = Math.floor(Date.now() / 1000);
        const metaKeys = ranks.map((r) => `steam-app-meta:${r.appid}`);
        const placeholders = metaKeys.map(() => "?").join(",");
        const cachedRows =
          (
            await env.DB.prepare(
              `SELECT key, value, expires_at FROM community_steam_cache WHERE key IN (${placeholders})`,
            )
              .bind(...metaKeys)
              .all<{ key: string; value: string; expires_at: number }>()
          ).results || [];
        type SteamAppMeta = {
          title: string;
          isOffline: boolean;
          isGame?: boolean;
          coverUrl: string | null;
        };
        const metaByAppId = new Map<number, SteamAppMeta>();
        const freshIds = new Set<number>();
        for (const row of cachedRows) {
          const appId = Number(row.key.replace("steam-app-meta:", ""));
          try {
            const parsed = JSON.parse(row.value) as SteamAppMeta;
            metaByAppId.set(appId, parsed);
            if (row.expires_at > now) freshIds.add(appId);
          } catch {}
        }
        const missingIds = ranks
          .map((r) => r.appid)
          .filter((id) => !freshIds.has(id))
          .slice(0, 30);
        if (missingIds.length) {
          const fetched = await Promise.allSettled(
            missingIds.map(async (appid) => {
              const res = await steamJson(
                `https://store.steampowered.com/api/appdetails?appids=${appid}&l=english&cc=us&filters=basic,categories`,
              );
              const entry = res?.[String(appid)];
              if (!entry?.success || !entry.data) {
                return {
                  appid,
                  ttl: 86400,
                  meta: {
                    title: String(appid),
                    isOffline: false,
                    isGame: false,
                    coverUrl: null,
                  } as SteamAppMeta,
                };
              }
              const d = entry.data;
              const catIds = new Set<number>(
                Array.isArray(d.categories)
                  ? d.categories.map((c: any) => Number(c?.id))
                  : [],
              );
              const isGame = d.type === "game";
              const title =
                typeof d.name === "string" && d.name.trim()
                  ? d.name.trim().slice(0, 160)
                  : String(appid);
              const isOffline =
                isGame &&
                catIds.has(2) &&
                !catIds.has(20) &&
                !(
                  d.is_free === true &&
                  (catIds.has(1) || catIds.has(36) || catIds.has(38))
                ) &&
                !isSteamTopForceOnline(appid, title);
              const coverUrl =
                publicUrl(d.header_image) ||
                `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`;
              return {
                appid,
                ttl: 1209600,
                meta: { title, isOffline, isGame, coverUrl } as SteamAppMeta,
              };
            }),
          );
          const batchStmts: Array<ReturnType<typeof env.DB.prepare>> = [];
          for (const item of fetched) {
            if (item.status !== "fulfilled") continue;
            const { appid, ttl, meta } = item.value;
            metaByAppId.set(appid, meta);
            batchStmts.push(
              env.DB.prepare(
                "INSERT INTO community_steam_cache(key,value,expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,expires_at=excluded.expires_at",
              ).bind(
                `steam-app-meta:${appid}`,
                JSON.stringify(meta),
                now + ttl,
              ),
            );
          }
          if (batchStmts.length) await env.DB.batch(batchStmts);
        }
        const STEAM_TOP_MAX = 30;
        const offline: SteamTopGame[] = [];
        const online: SteamTopGame[] = [];
        for (const r of ranks) {
          if (r.appid === PUBG_STEAM_ID) continue;
          const meta = metaByAppId.get(r.appid);
          if (!meta) continue;
          if (isPubgTitle(meta.title) || isJunkPubgClone(meta.title)) continue;
          const isValidGame =
            typeof meta.isGame === "boolean"
              ? meta.isGame
              : Boolean(meta.coverUrl && meta.title !== String(r.appid));
          if (!isValidGame) continue;
          const isOffline =
            meta.isOffline && !isSteamTopForceOnline(r.appid, meta.title);
          const target = isOffline ? offline : online;
          if (target.length >= STEAM_TOP_MAX) continue;
          target.push({
            rank: target.length + 1,
            steamRank: Number(r.rank) || target.length + 1,
            steamId: r.appid,
            gameKey: String(r.appid),
            title: meta.title,
            coverUrl: meta.coverUrl,
            currentPlayers: Number(r.concurrent_in_game || r.peak_in_game) || 0,
            peakPlayers: Number(r.peak_in_game) || 0,
          });
          if (offline.length >= STEAM_TOP_MAX && online.length >= STEAM_TOP_MAX) {
            break;
          }
        }
        return {
          items: offline.slice(0, 10),
          offline,
          online,
          updatedAt: now,
        };
      },
      (v) =>
        (v.offline?.length ?? v.items.length) >= 10 &&
        (v.online?.length ?? 0) >= 10
          ? 1800
          : 120,
    );
    const allItems = [
      ...(data.offline?.length ? data.offline : data.items),
      ...(data.online || []),
    ];
    if (allItems.length > 0) {
      try {
        const steamIds = Array.from(
          new Set(allItems.map((i) => i.steamId).filter((id) => id > 0)),
        );
        const lowerTitles = Array.from(
          new Set(
            allItems
              .map((i) => i.title.trim().toLowerCase())
              .filter(Boolean),
          ),
        );
        const titlePlaceholders = lowerTitles.map(() => "?").join(",");
        const idPlaceholders = steamIds.map(() => "?").join(",");
        const resolvedByTitle = new Map<string, string>();
        const resolvedBySteamId = new Map<number, string>();

        if (lowerTitles.length > 0) {
          const postRows =
            (
              await env.DB.prepare(
                `SELECT game_key, LOWER(game_title) AS ltitle, COUNT(*) AS cnt
                 FROM community_posts
                 WHERE hidden=0 AND LOWER(game_title) IN (${titlePlaceholders})
                 GROUP BY game_key, LOWER(game_title)
                 ORDER BY cnt DESC
                 LIMIT 100`,
              )
                .bind(...lowerTitles)
                .all<{ game_key: string; ltitle: string; cnt: number }>()
            ).results || [];
          for (const row of postRows) {
            if (!resolvedByTitle.has(row.ltitle)) {
              resolvedByTitle.set(row.ltitle, row.game_key);
            }
          }
          const libRows =
            (
              await env.DB.prepare(
                `SELECT game_key, steam_id, LOWER(title) AS ltitle
                 FROM community_library
                 WHERE LOWER(title) IN (${titlePlaceholders})
                 LIMIT 100`,
              )
                .bind(...lowerTitles)
                .all<{ game_key: string; steam_id: number | null; ltitle: string }>()
            ).results || [];
          for (const row of libRows) {
            if (row.steam_id && !resolvedBySteamId.has(row.steam_id)) {
              resolvedBySteamId.set(row.steam_id, row.game_key);
            }
            if (row.ltitle && !resolvedByTitle.has(row.ltitle)) {
              resolvedByTitle.set(row.ltitle, row.game_key);
            }
          }
        }

        if (steamIds.length > 0 && lowerTitles.length > 0) {
          const coverRows =
            (
              await env.DB.prepare(
                `SELECT game_key, steam_id, LOWER(title) AS ltitle
                 FROM game_covers
                 WHERE steam_id IN (${idPlaceholders}) OR LOWER(title) IN (${titlePlaceholders})
                 LIMIT 100`,
              )
                .bind(...steamIds, ...lowerTitles)
                .all<{ game_key: string; steam_id: number | null; ltitle: string }>()
            ).results || [];
          for (const row of coverRows) {
            if (row.steam_id && !resolvedBySteamId.has(row.steam_id)) {
              resolvedBySteamId.set(row.steam_id, row.game_key);
            }
            if (row.ltitle && !resolvedByTitle.has(row.ltitle)) {
              resolvedByTitle.set(row.ltitle, row.game_key);
            }
          }
        }

        for (const item of allItems) {
          const matchedKey =
            resolvedByTitle.get(item.title.trim().toLowerCase()) ||
            resolvedBySteamId.get(item.steamId);
          if (matchedKey) {
            item.gameKey = matchedKey;
          }
        }
      } catch {
        // Keep Steam AppID fallback if community mapping lookup fails.
      }
    }
    return jsonResponse(data, 200, {
      "Cache-Control": "public, max-age=300",
    });
  });
  add("GET", "/games/:gameKey/requirements", async (request, env, ctx) => {
    const gameKey = key(ctx.params?.gameKey);
    const titleHint = text(ctx.url.searchParams.get("title") || "", 160);
    await discoveryRate(request, env);

    const loadSteamDetails = async (id: number, cacheKeyOverride?: string): Promise<SteamRequirements> => {
      const steamPortraitUrl = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900_2x.jpg`;
      const buildFallbackRequirements = async (): Promise<SteamRequirements> => {
        const row = await env.DB.prepare(
          "SELECT title,steam_id,cover_url FROM game_covers WHERE game_key=? OR steam_id=? LIMIT 1",
        )
          .bind(String(id), id)
          .first<any>();
        return {
          gameKey: cacheKeyOverride ? gameKey : String(id),
          title: row?.title || titleHint || String(id),
          steamId: id,
          coverUrl: publicUrl(row?.cover_url) || steamPortraitUrl,
          screenshots: [],
          source: "steam",
          minimum: null,
          recommended: null,
          sourceUrl: `https://store.steampowered.com/app/${id}/`,
          fetchedAt: new Date().toISOString(),
          available: false,
        };
      };

      try {
        return await cached<SteamRequirements>(
          env,
          cacheKeyOverride || `details-v5:${id}`,
          async () => {
            const urls = [
              `https://store.steampowered.com/api/appdetails?appids=${id}&l=vietnamese&cc=us`,
              `https://store.steampowered.com/api/appdetails?appids=${id}&l=vietnamese`,
              `https://store.steampowered.com/api/appdetails?appids=${id}&l=vietnamese&cc=jp`,
            ];
            let hadTransientError = false;
            let matchedData: any = null;
            for (const url of urls) {
              try {
                const result = await steamJson(url);
                const game = result?.[String(id)];
                if (game?.success && game.data) {
                  matchedData = game.data;
                  break;
                }
              } catch {
                hadTransientError = true;
              }
            }
            if (!matchedData) {
              if (hadTransientError) {
                throw new CommunityError("Cannot load Steam data. Please retry.", 502);
              }
              return buildFallbackRequirements();
            }
            const d = matchedData;
            const coverRow = await env.DB.prepare(
              "SELECT cover_url FROM game_covers WHERE game_key=? OR steam_id=? LIMIT 1",
            )
              .bind(cacheKeyOverride ? gameKey : String(id), id)
              .first<{ cover_url: string | null }>();
            const steamHeaderUrl =
              publicUrl(d.header_image) || publicUrl(d.capsule_image) || null;
            const rawDesc = stripSteamHtml(d.short_description);
            const description = await translateToVietnamese(rawDesc);
            return {
              gameKey: cacheKeyOverride ? gameKey : String(id),
              title: text(d.name, 160, true),
              steamId: id,
              coverUrl: publicUrl(coverRow?.cover_url) || steamPortraitUrl,
              fallbackCoverUrl: steamHeaderUrl,
              description,
              genres: Array.isArray(d.genres) ? d.genres.slice(0, 12).map((g: any) => text(g.description, 100)) : [],
              developers: Array.isArray(d.developers) ? d.developers.slice(0, 8).map((s: any) => text(s, 160)) : [],
              releaseDate: typeof d.release_date?.date === "string" ? text(d.release_date.date, 80) : null,
              comingSoon: typeof d.release_date?.coming_soon === "boolean" ? d.release_date.coming_soon : undefined,
              screenshots: mapSteamScreenshots(d.screenshots),
              source: "steam",
              minimum: stripSteamHtml(d.pc_requirements?.minimum),
              recommended: stripSteamHtml(d.pc_requirements?.recommended),
              sourceUrl: `https://store.steampowered.com/app/${id}/`,
              fetchedAt: new Date().toISOString(),
              available: true,
            };
          },
          (value) => (value.available ? 21600 : 1800),
        );
      } catch {
        return buildFallbackRequirements();
      }
    };

    const loadIgdbRequirements = async (
      targetKey: string,
      lookupTitle: string,
      coverUrl?: string | null,
    ): Promise<SteamRequirements> =>
      cached<SteamRequirements>(
        env,
        `details-v4:igdb:${targetKey}:${normalizeMatchKey(lookupTitle) || "none"}`,
        async () => {
          const igdb = await fetchIgdbDetails(env, targetKey, lookupTitle, coverUrl);
          if (igdb) return igdb;
          return {
            gameKey: targetKey,
            title: lookupTitle || targetKey,
            coverUrl: publicUrl(coverUrl) || null,
            screenshots: [],
            source: null,
            minimum: null,
            recommended: null,
            sourceUrl: null,
            fetchedAt: new Date().toISOString(),
            available: false,
          };
        },
        (value) => (value.available ? 43200 : 1800),
      );

    if (!/^\d+$/.test(gameKey)) {
      const row = await env.DB.prepare(
        "SELECT title,steam_id,cover_url FROM game_covers WHERE game_key=?",
      )
        .bind(gameKey)
        .first<any>();
      const knownNonSteam = findNonSteamIdentityByTitle(titleHint || row?.title || "");
      const linkedSteamId = knownNonSteam ? 0 : Number(row?.steam_id || 0);
      if (Number.isInteger(linkedSteamId) && linkedSteamId > 0 && linkedSteamId < 2147483647) {
        return jsonResponse(await loadSteamDetails(linkedSteamId, `details-v5:${gameKey}`));
      }

      const lookupTitle = titleHint || row?.title || gameKey;
      const details = await loadIgdbRequirements(
        knownNonSteam?.gameKey || gameKey,
        lookupTitle,
        row?.cover_url,
      );
      return jsonResponse(details);
    }

    const id = number(Number(gameKey), 1, 2147483646, true);
    let knownNonSteam = titleHint ? findNonSteamIdentityByTitle(titleHint) : null;
    if (!knownNonSteam) {
      const coverRow = await env.DB.prepare(
        "SELECT title FROM game_covers WHERE game_key=? OR steam_id=? LIMIT 1",
      )
        .bind(gameKey, id)
        .first<{ title: string | null }>();
      if (coverRow?.title) {
        knownNonSteam = findNonSteamIdentityByTitle(coverRow.title);
      }
    }
    if (knownNonSteam) {
      return jsonResponse(
        await loadIgdbRequirements(knownNonSteam.gameKey, knownNonSteam.title, null),
      );
    }
    return jsonResponse(await loadSteamDetails(id));
  });
  add("GET", "/games/:gameKey/players", async (request, env, ctx) => {
    const gameKey = key(ctx.params?.gameKey);
    const uid = (await authenticate(request, env))?.uid || "";
    const { limit, offset } = paging(ctx.url);
    const status = ctx.url.searchParams.get("status") || "";
    if (status && status !== "completed") throw new CommunityError("Invalid player status");
    // A report is an independent opt-in. Never read a non-consenting private library.
    const rows = (await env.DB.prepare(`
      WITH participants AS (
        SELECT l.uid,l.status,l.playtime_minutes,l.recorded_playtime_minutes FROM community_library l
        JOIN community_profiles p ON p.uid=l.uid
        WHERE l.game_key=? AND p.share_library=1 AND p.suspended=0
          AND (l.playtime_minutes>0 OR l.status IN ('completed','playing','paused','dropped'))
        UNION ALL
        SELECT f.uid,'completed',NULL,NULL FROM community_performance f
        JOIN community_profiles p ON p.uid=f.uid
        WHERE f.game_key=? AND f.hidden=0 AND p.suspended=0
        AND NOT EXISTS(SELECT 1 FROM community_library l WHERE l.uid=f.uid AND l.game_key=f.game_key AND p.share_library=1 AND (l.playtime_minutes>0 OR l.status IN ('completed','playing','paused','dropped')))
      )
      SELECT x.uid,p.nickname,COALESCE('/community/profile-presets/avatars/'||p.avatar_preset||'.svg',u.photo_url) AS avatar_url,x.status,x.playtime_minutes,x.recorded_playtime_minutes,f.data_json,f.id AS report_id
      FROM participants x JOIN community_profiles p ON p.uid=x.uid
      LEFT JOIN users u ON u.uid=x.uid
      LEFT JOIN community_performance f ON f.uid=x.uid AND f.game_key=? AND f.hidden=0
      WHERE ${visibleTo("x")} ${status ? "AND x.status='completed'" : ""}
      ORDER BY x.recorded_playtime_minutes DESC,x.uid ASC LIMIT ? OFFSET ?
    `).bind(gameKey, gameKey, gameKey, uid, uid, limit + 1, offset).all<any>()).results || [];
    const looks = await shopLooks(
      env,
      rows.map((r) => r.uid),
      true,
    );
    return jsonResponse(page(rows.map(r => {
      const avatar = communityAvatar(request, r.avatar_url, env);
      return {
        uid: r.uid, nickname: safeName(r.nickname),
        ...(avatar ? { avatarUrl: avatar } : {}),
        ...(looks.has(r.uid) ? { shopLook: looks.get(r.uid) } : {}),
        status: r.status,
        playtimeMinutes: r.playtime_minutes == null
          ? null
          : clampPlaytimeMinutes(Number(r.playtime_minutes)),
        recordedPlaytimeMinutes: r.recorded_playtime_minutes == null
          ? null
          : clampPlaytimeMinutes(Number(r.recorded_playtime_minutes)),
        performance: r.data_json ? { ...JSON.parse(r.data_json), id: r.report_id, uid: r.uid, nickname: safeName(r.nickname) } : null,
      };
    }), limit, offset));
  });
  add("GET", "/games/:gameKey/performance", async (request, env, ctx) => {
    const gameKey = key(ctx.params?.gameKey),
      uid = (await authenticate(request, env))?.uid || "",
      { limit, offset } = paging(ctx.url);
    const filters = [
      "f.game_key=?",
      "f.hidden=0",
      "COALESCE(p.suspended,0)=0",
      visibleTo("f"),
    ];
    const args: any[] = [gameKey, uid, uid];
    const gpu = ctx.url.searchParams.get("gpu");
    if (gpu) {
      filters.push(
        "LOWER(json_extract(f.data_json,'$.gpu')) LIKE ? ESCAPE '\\'",
      );
      args.push(
        `%${text(gpu, 100)
          .toLowerCase()
          .replace(/[\\%_]/g, "\\$&")}%`,
      );
    }
    for (const [param, field] of [
      ["width", "width"],
      ["height", "height"],
    ]) {
      const value = ctx.url.searchParams.get(param);
      if (value) {
        filters.push(`json_extract(f.data_json,'$.graphics.${field}')=?`);
        args.push(number(Number(value), 200, 16384, true));
      }
    }
    const preset = ctx.url.searchParams.get("preset");
    if (preset) {
      filters.push("LOWER(json_extract(f.data_json,'$.graphics.preset'))=?");
      args.push(text(preset, 60).toLowerCase());
    }
    const rows =
      (
        await env.DB.prepare(
          `SELECT f.id,f.uid,f.data_json,p.nickname,
            COALESCE('/community/profile-presets/avatars/'||p.avatar_preset||'.svg',u.photo_url) AS avatar_url
      FROM community_performance f
      LEFT JOIN community_profiles p ON p.uid=f.uid
      LEFT JOIN users u ON u.uid=f.uid
      WHERE ${filters.join(" AND ")} ORDER BY f.updated_at DESC,f.id DESC LIMIT ? OFFSET ?`,
        )
          .bind(...args, limit + 1, offset)
          .all<any>()
      ).results || [];
    const looks = await shopLooks(
      env,
      rows.map((r) => r.uid),
      true,
    );
    return jsonResponse(
      page(
        rows.map((r) => ({
          ...JSON.parse(r.data_json),
          id: r.id,
          uid: r.uid,
          nickname: safeName(r.nickname),
          avatarUrl: communityAvatar(request, r.avatar_url, env),
          ...(looks.has(r.uid) ? { shopLook: looks.get(r.uid) } : {}),
        })),
        limit,
        offset,
      ),
    );
  });
  add("POST", "/games/:gameKey/performance", async (request, env, ctx) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "performance", 50, 300);
    await ensureProfile(env, user);
    const input = await jsonBody(request, 200000),
      rawGameKey = key(ctx.params?.gameKey);
    if (input.gameKey !== rawGameKey)
      throw new CommunityError("Game key does not match");
    const report = validatePerformanceReport(input);
    const resolved = await resolveCanonicalGameIdentity(
      env,
      rawGameKey,
      report.title,
      report.steamId,
    );
    const gameKey = resolved.gameKey;
    // PresentMon uploads describe a real play session; completion remains user-reported.
    await env.DB.prepare(
      `INSERT INTO community_performance(id,uid,game_key,game_title,data_json) VALUES (?,?,?,?,?)
      ON CONFLICT(uid,game_key) DO UPDATE SET game_title=excluded.game_title,data_json=excluded.data_json,updated_at=datetime('now')`,
    )
      .bind(
        crypto.randomUUID(),
        user.uid,
        gameKey,
        report.title,
        JSON.stringify(report),
      )
      .run();
    return jsonResponse({
      success: true,
    });
  });
  add("DELETE", "/games/:gameKey/performance", async (request, env, ctx) => {
    const user = await requireUser(request, env, true);
    await env.DB.prepare(
      "DELETE FROM community_performance WHERE uid=? AND game_key=?",
    )
      .bind(user.uid, key(ctx.params?.gameKey))
      .run();
    return jsonResponse({
      success: true,
    });
  });
}
