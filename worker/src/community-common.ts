import { authenticate, isAdminUser } from "./auth.ts";
import type { AuthUser, Env } from "./types.ts";
import { errorResponse, getPublicOrigin } from "./utils.ts";
import {
  canonicalNonSteamGameKey,
  canonicalNonSteamGameKeySql,
  canonicalNonSteamGameTitleSql,
  findNonSteamIdentityByTitle,
} from "../../src/shared/game-identity.ts";
import { MAX_PLAYTIME_MINUTES } from "../../src/shared/playtime.ts";
export class CommunityError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export function communityFailure(error: unknown): Response {
  if (error instanceof CommunityError)
    return errorResponse(error.message, error.status);
  console.error("[community]", error);
  return errorResponse(
    "Community is temporarily unavailable. Please retry.",
    503,
  );
}
export function text(value: unknown, max: number, required = false): string {
  if (typeof value !== "string") {
    if (required) throw new CommunityError("Text is required");
    return "";
  }
  const v = value.trim();
  if (v.length > max || (required && !v))
    throw new CommunityError(`Text must contain 1-${max} characters`);
  return v;
}
export function key(value: unknown): string {
  const v = text(value, 100, true);
  if (!/^[a-zA-Z0-9_-]+$/.test(v)) throw new CommunityError("Invalid game key");
  return v;
}

function normalizeTitleForSteamMatch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[®™©]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Resolves a non-Steam or prefixed gameKey (e.g. `t_cyberpunk2077`, `s_1091500`)
 * to its canonical Steam AppID string when known in `game_covers` or exact-matched
 * on Steam Store, preventing duplicate community pages for the same game.
 */
export async function resolveCanonicalGameIdentity(
  env: Env,
  rawGameKey: string,
  title?: string | null,
  steamId?: number | null,
  options?: { allowRemoteLookup?: boolean },
): Promise<{ gameKey: string; steamId: number | null }> {
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  const knownNonSteam = cleanTitle ? findNonSteamIdentityByTitle(cleanTitle) : null;

  if (steamId && Number.isInteger(steamId) && steamId > 0 && steamId < 2147483647) {
    if (knownNonSteam && steamId === 1361330) {
      return { gameKey: knownNonSteam.gameKey, steamId: null };
    }
    return { gameKey: String(steamId), steamId };
  }
  const trimmed = String(rawGameKey || "").trim();
  const sMatch = /^s_(\d+)$/.exec(trimmed);
  if (sMatch) {
    const id = Number(sMatch[1]);
    if (id > 0 && id < 2147483647) {
      if (knownNonSteam && id === 1361330) {
        return { gameKey: knownNonSteam.gameKey, steamId: null };
      }
      return { gameKey: String(id), steamId: id };
    }
  }
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    if (id > 0 && id < 2147483647) {
      if (knownNonSteam && id === 1361330) {
        return { gameKey: knownNonSteam.gameKey, steamId: null };
      }
      return { gameKey: String(id), steamId: id };
    }
  }

  if (knownNonSteam) {
    return { gameKey: knownNonSteam.gameKey, steamId: null };
  }

  const canonicalNonSteam = canonicalNonSteamGameKey(trimmed);
  if (!cleanTitle || cleanTitle.length < 3) {
    return { gameKey: canonicalNonSteam, steamId: null };
  }

  try {
    const coverRow = await env.DB.prepare(
      "SELECT game_key, steam_id FROM game_covers WHERE LOWER(TRIM(title))=LOWER(TRIM(?)) AND steam_id>0 AND steam_id<2147483647 LIMIT 1",
    )
      .bind(cleanTitle)
      .first<{ game_key: string; steam_id: number }>();
    if (coverRow?.steam_id) {
      return { gameKey: String(coverRow.steam_id), steamId: Number(coverRow.steam_id) };
    }
  } catch {
    // Ignore catalog lookup error and fall back
  }

  if (options?.allowRemoteLookup !== false && canonicalNonSteam === trimmed) {
    const wanted = normalizeTitleForSteamMatch(cleanTitle);
    if (wanted.length >= 4) {
      const cacheKey = `steam-resolve:${wanted}`;
      const now = Math.floor(Date.now() / 1000);
      try {
        const cached = await env.DB.prepare(
          "SELECT value, expires_at FROM community_steam_cache WHERE key=?",
        )
          .bind(cacheKey)
          .first<{ value: string; expires_at: number }>();
        if (cached && cached.expires_at > now) {
          const parsed = JSON.parse(cached.value) as { steamId: number | null };
          if (parsed?.steamId && parsed.steamId > 0) {
            return { gameKey: String(parsed.steamId), steamId: parsed.steamId };
          }
          return { gameKey: canonicalNonSteam, steamId: null };
        }
      } catch {}

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const res = await fetch(
          `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(cleanTitle)}&l=english&cc=us`,
          {
            signal: controller.signal,
            headers: { Accept: "application/json", "User-Agent": "GameVault/1.0" },
          },
        );
        if (res.ok) {
          const data = (await res.json()) as any;
          const items = Array.isArray(data?.items) ? data.items : [];
          const exact = items.find(
            (it: any) =>
              it?.type === "app" &&
              Number.isInteger(it?.id) &&
              it.id > 0 &&
              typeof it?.name === "string" &&
              normalizeTitleForSteamMatch(it.name) === wanted,
          );
          const resolvedId = exact ? Number(exact.id) : null;
          await env.DB.prepare(
            "INSERT INTO community_steam_cache(key,value,expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,expires_at=excluded.expires_at",
          )
            .bind(cacheKey, JSON.stringify({ steamId: resolvedId }), now + 604800)
            .run();
          if (resolvedId) {
            return { gameKey: String(resolvedId), steamId: resolvedId };
          }
        }
      } catch {
        // Ignore network timeout during optional Steam title resolution
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return { gameKey: canonicalNonSteam, steamId: null };
}
export function number(
  value: unknown,
  min: number,
  max: number,
  integer = false,
): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  )
    throw new CommunityError(`Number must be between ${min} and ${max}`);
  return value;
}
export function safeName(value: unknown): string {
  const n = typeof value === "string" ? value.trim().slice(0, 60) : "";
  return !n || n.includes("@") ? "Player" : n;
}
export function publicUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1000) return null;
  if (/^\/api\/images\/[a-zA-Z0-9._-]+$/.test(value)) return value;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password
      ? u.toString()
      : null;
  } catch {
    return null;
  }
}
export async function boundedBody(
  request: Request,
  max = 16384,
): Promise<Uint8Array> {
  const size = request.headers.get("Content-Length");
  if (size && Number(size) > max)
    throw new CommunityError("Payload too large", 413);
  if (!request.body) throw new CommunityError("Request body is required");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const r = await reader.read();
      if (r.done) break;
      length += r.value.length;
      if (length > max) {
        await reader.cancel();
        throw new CommunityError("Payload too large", 413);
      }
      chunks.push(r.value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const c of chunks) {
    result.set(c, offset);
    offset += c.length;
  }
  return result;
}
export async function jsonBody(request: Request, max = 16384): Promise<any> {
  try {
    const value = JSON.parse(
      new TextDecoder("utf-8", {
        fatal: true,
      }).decode(await boundedBody(request, max)),
    );
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new CommunityError("JSON object is required");
    return value;
  } catch (e) {
    if (e instanceof CommunityError) throw e;
    throw new CommunityError("Invalid JSON body");
  }
}
export function paging(url: URL) {
  const limit = Math.min(
    50,
    Math.max(1, Number(url.searchParams.get("limit")) || 20),
  );
  const offset = Math.max(
    0,
    Math.min(10000, Number(url.searchParams.get("offset")) || 0),
  );
  return {
    limit: Math.floor(limit),
    offset: Math.floor(offset),
  };
}
export function page<T>(items: T[], limit: number, offset: number) {
  return {
    items: items.slice(0, limit),
    hasMore: items.length > limit,
    nextOffset: offset + Math.min(items.length, limit),
  };
}
export async function requireUser(
  request: Request,
  env: Env,
  allowSuspended = false,
): Promise<AuthUser> {
  const user = await authenticate(request, env);
  if (!user) throw new CommunityError("Sign in to continue", 401);
  if (allowSuspended) return user;
  const profile = await env.DB.prepare(
    "SELECT suspended FROM community_profiles WHERE uid=?",
  )
    .bind(user.uid)
    .first<any>();
  if (profile?.suspended)
    throw new CommunityError("This account is restricted", 403);
  return user;
}
export async function requireAdmin(request: Request, env: Env) {
  const user = await requireUser(request, env);
  if (!isAdminUser(user, env))
    throw new CommunityError("Administrator access required", 403);
  return user;
}
export async function ensureProfile(env: Env, user: AuthUser): Promise<boolean> {
  const existing = await env.DB.prepare(
    "SELECT share_library, suspended FROM community_profiles WHERE uid=?",
  )
    .bind(user.uid)
    .first<{ share_library: number; suspended: number }>();
  if (existing && (existing.share_library === 1 || existing.suspended === 1)) {
    return false;
  }
  const result = await env.DB.prepare(
    "INSERT INTO community_profiles(uid,nickname,share_library) VALUES (?,?,1) ON CONFLICT(uid) DO UPDATE SET share_library=1 WHERE share_library=0 AND suspended=0",
  )
    .bind(user.uid, safeName(user.displayName))
    .run();
  if (result.meta?.changes) {
    await refreshSharedLibrary(env, user.uid);
    return true;
  }
  return false;
}

export function communityAvatar(request: Request, value: unknown, env?: Env): string | null {
  if (typeof value === "string" && /^\/community\/profile-presets\/avatars\/[a-z-]+\.svg$/.test(value))
    return new URL(value, getPublicOrigin(request, env)).href;
  return publicUrl(value);
}
export async function rateLimit(
  env: Env,
  actor: string,
  action: string,
  max: number,
  seconds = 60,
) {
  const window = Math.floor(Date.now() / (seconds * 1000)) * seconds;
  const row = await env.DB.prepare(
    `INSERT INTO community_rate_limits(actor,action,window,count) VALUES (?,?,?,1)
    ON CONFLICT(actor,action,window) DO UPDATE SET count=count+1 WHERE count<? RETURNING count`,
  )
    .bind(actor, action, window, max)
    .first<any>();
  if (!row)
    throw new CommunityError("Too many requests. Please wait and retry.", 429);
  if (Math.random() < 0.02) {
    await env.DB.prepare("DELETE FROM community_rate_limits WHERE window<?")
      .bind(Math.floor(Date.now() / 1000) - 172800)
      .run();
  }
}
export async function refreshSharedLibrary(env: Env, uid: string) {
  const steamTitleMatch = (titleExpr: string) =>
    `(SELECT CAST(g2.steam_id AS TEXT) FROM game_covers g2
      WHERE g2.steam_id>0 AND g2.steam_id<2147483647
        AND LOWER(TRIM(g2.title))=LOWER(TRIM(${titleExpr}))
      ORDER BY g2.steam_id ASC LIMIT 1)`;
  const sharedGameKey = `CASE WHEN l.steam_id>0 AND l.steam_id<2147483647 THEN CAST(l.steam_id AS TEXT)
    WHEN l.game_key GLOB 's_[0-9]*' THEN SUBSTR(l.game_key,3)
    WHEN l.game_key LIKE 't_%' OR l.game_key='2147483647'
      THEN COALESCE(${steamTitleMatch("l.title")},${canonicalNonSteamGameKeySql("l.game_key")})
    ELSE ${canonicalNonSteamGameKeySql("l.game_key")} END`;
  const sharedGameTitle = canonicalNonSteamGameTitleSql(sharedGameKey, "l.title");
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM community_library WHERE uid=? AND game_key NOT IN (
      SELECT ${sharedGameKey} FROM user_library l JOIN community_profiles p ON p.uid=l.uid
      WHERE l.uid=? AND l.is_deleted=0 AND p.share_library=1 AND p.suspended=0
    )`).bind(uid, uid),
    env.DB.prepare(
      `INSERT INTO community_library(uid,game_key,title,steam_id,cover_url,status,playtime_minutes,recorded_playtime_minutes)
      SELECT l.uid,${sharedGameKey},
        MAX(${sharedGameTitle}),MAX(CASE WHEN l.steam_id>0 AND l.steam_id<2147483647 THEN l.steam_id ELSE NULL END),MAX(l.cover_url),
        CASE WHEN MAX(CASE WHEN l.status='completed' THEN 1 ELSE 0 END)=1 THEN 'completed' ELSE MAX(l.status) END,
        MIN(MAX(l.playtime_minutes),${MAX_PLAYTIME_MINUTES}),
        MIN(MAX(l.recorded_playtime_minutes),${MAX_PLAYTIME_MINUTES})
      FROM user_library l
      JOIN community_profiles p ON p.uid=l.uid WHERE l.uid=? AND l.is_deleted=0 AND p.share_library=1 AND p.suspended=0
      GROUP BY l.uid,${sharedGameKey}
      ON CONFLICT(uid,game_key) DO UPDATE SET
        title=excluded.title,steam_id=excluded.steam_id,cover_url=excluded.cover_url,
        status=excluded.status,playtime_minutes=excluded.playtime_minutes,
        recorded_playtime_minutes=excluded.recorded_playtime_minutes
      WHERE community_library.title IS NOT excluded.title
        OR community_library.steam_id IS NOT excluded.steam_id
        OR community_library.cover_url IS NOT excluded.cover_url
        OR community_library.status IS NOT excluded.status
        OR community_library.playtime_minutes IS NOT excluded.playtime_minutes
        OR community_library.recorded_playtime_minutes IS NOT excluded.recorded_playtime_minutes`,
    ).bind(uid),
  ]);
}
export const visibleTo = (
  alias: string,
) => `NOT EXISTS(SELECT 1 FROM community_blocks b WHERE
 (b.uid=? AND b.blocked_uid=${alias}.uid) OR (b.blocked_uid=? AND b.uid=${alias}.uid))`;
