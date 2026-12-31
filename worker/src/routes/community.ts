import { isProfilePreset, profilePresetPath } from "../../../src/shared/profile-presets.ts";
import type { Env, RouteHandler } from "../types.ts";
import { refreshCatalogMetadata } from "../game-metadata.ts";
import { canUsePublicRanks, ensureRankingSnapshot, monthlyGameSnapshot, snapshotReady, snapshotSql } from "../ranking-snapshots.ts";
import { getMonthlyPlayerRankings, getMonthlyRankings } from "../monthly-rankings.ts";
import { IDLE_APP_KEYS, IDLE_APP_TITLES } from "../ranking-eligibility.ts";
import { currentRankingMonth } from "../../../src/shared/monthly.ts";
import {
  clampPlaytimeMinutes,
  MAX_PLAYTIME_MINUTES,
} from "../../../src/shared/playtime.ts";
import {
  canonicalNonSteamGameKey,
  canonicalNonSteamGameKeyFromTitle,
  canonicalNonSteamGameKeySql,
  canonicalNonSteamGameTitle,
  canonicalNonSteamGameTitleSql,
} from "../../../src/shared/game-identity.ts";
import { isNonGameEntry } from "../../../src/shared/non-game-filter.ts";
import {
  COMMUNITY_POST_ID,
  type CommunityBroadcastEvent,
  type NowPlayingPlayer,
} from "../../../src/shared/community-live.ts";
import { isBlockedGameKey } from "../blocked-games.ts";
import type { GameClassification } from "../../../src/shared/types.ts";
import {
  buildDiscordDirectMessagePayload,
  buildDiscordInviteWebhookPayload,
  buildDiscordStreamRequestWebhookPayload,
  isAllowedDiscordInviteUrl,
  isAllowedDiscordWebhookUrl,
  normalizeDiscordId,
  type DiscordActivityWebhookInput,
} from "../../../src/shared/discord.ts";
import {
  normalizeGameClassification,
  resolveNowPlayingPlayMode,
} from "../../../src/shared/game-classification.ts";
import { normalizeNowPlayingSnapshotEntries } from "../../../src/shared/community-live.ts";
import {
  isDiscordBotConfigured,
  sendDiscordDirectMessages,
  sendDiscordWebhook,
  type DiscordWebhookSendResult,
} from "../discord-webhook.ts";
import {
  authenticate,
  base64UrlDecode,
  base64UrlEncode,
  getHmacKey,
  isAdminUser,
  isValidSessionSecret,
} from "../auth.ts";
import { checkRateLimit } from "../request-limits.ts";
import { getPublicOrigin, jsonResponse, StorageCapacityError } from "../utils.ts";
import type { Router } from "../router.ts";
import { handleSubmitReview } from "./reviews.ts";
import {
  MAX_D1_IMAGE_STORAGE_BYTES,
  getImageShards,
  saveCommunityImageBinary,
  getCommunityImageBinary,
  deleteCommunityImagesFromCloud,
} from "./images.ts";
import {
  broadcastCommunityLiveEvents,
  broadcastCommunityNotify,
  broadcastCommunityPost,
  broadcastCommunityPostDeleted,
  clearCommunityNowPlaying,
  getCommunityNowPlaying,
  handleCommunityLive,
  updateCommunityNowPlaying,
} from "../community-live.ts";
import { followStats, registerFollowRoutes } from "./follows.ts";
import { grantShopPostReward, insertShopComment, shopLooks } from "./shop.ts";
import {
  boundedBody,
  communityFailure,
  communityAvatar,
  CommunityError,
  ensureProfile,
  jsonBody,
  key,
  number,
  page,
  paging,
  publicUrl,
  rateLimit,
  refreshSharedLibrary,
  requireAdmin,
  requireUser,
  resolveCanonicalGameIdentity,
  safeName,
  text,
  visibleTo,
} from "../community-common.ts";

async function discordSender(env: Env, uid: string) {
  return Promise.all([
    env.DB.prepare(
      "SELECT nickname, discord_id FROM community_profiles WHERE uid=? LIMIT 1",
    )
      .bind(uid)
      .first<{ nickname?: string | null; discord_id?: string | null }>(),
    env.DB.prepare("SELECT display_name, photo_url FROM users WHERE uid=? LIMIT 1")
      .bind(uid)
      .first<{ display_name?: string | null; photo_url?: string | null }>(),
  ]);
}

async function deliverDiscordActivity(
  env: Env,
  mode: "invite" | "stream_request",
  webhookInput: DiscordActivityWebhookInput,
  options?: { broadcastAll?: boolean },
): Promise<DiscordWebhookSendResult> {
  const isBroadcastAll = mode === "invite" && options?.broadcastAll === true;
  if (isBroadcastAll || !isDiscordBotConfigured(env)) {
    const payload =
      mode === "invite"
        ? buildDiscordInviteWebhookPayload({
            ...webhookInput,
            ...(isBroadcastAll ? { broadcastAll: true } : {}),
          })
        : buildDiscordStreamRequestWebhookPayload(webhookInput);
    return sendDiscordWebhook(env, payload);
  }

  const dmPayload = buildDiscordDirectMessagePayload(mode, webhookInput);
  const dmTargets = (webhookInput.recipients || [])
    .map((recipient) => normalizeDiscordId(recipient.discordId))
    .filter((id): id is string => Boolean(id))
    .map((discordId) => ({ discordId, payload: dmPayload }));

  if (dmTargets.length === 0) {
    return { ok: false, status: "not_configured" };
  }

  const dmResult = await sendDiscordDirectMessages(env, dmTargets);
  return { ok: dmResult.ok, status: dmResult.status };
}

async function publicUserId(uid: string, env: Env): Promise<string> {
  const encoder = new TextEncoder();
  let digest: ArrayBuffer;
  if (isValidSessionSecret(env.SESSION_SECRET)) {
    const key = await getHmacKey(env.SESSION_SECRET);
    digest = await crypto.subtle.sign('HMAC', key, encoder.encode(uid));
  } else {
    digest = await crypto.subtle.digest('SHA-256', encoder.encode('gv-pub:' + uid));
  }
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return 'pub_' + hex.slice(0, 16);
}

async function viewer(request: Request, env: Env) {
  return (await authenticate(request, env))?.uid || "";
}
async function gameBannerUrl(env: Env, uid: string, gameKey: string) {
  const shared = await env.DB.prepare(
    `SELECT COALESCE(gc.banner_url, gc.cover_url, l.cover_url) AS banner_url
    FROM community_library l
    LEFT JOIN game_covers gc ON gc.game_key = LOWER(l.game_key)
    WHERE l.uid=? AND LOWER(l.game_key)=LOWER(?) LIMIT 1`,
  )
    .bind(uid, gameKey)
    .first<any>();
  const direct = shared
    ? null
    : await env.DB.prepare(
        `SELECT COALESCE(banner_url, cover_url) AS banner_url FROM game_covers
        WHERE LOWER(game_key)=LOWER(?) OR CAST(steam_id AS TEXT)=LOWER(?) LIMIT 1`,
      )
        .bind(gameKey, gameKey)
        .first<any>();
  const url = publicUrl(shared?.banner_url) || publicUrl(direct?.banner_url);
  if (!url)
    throw new CommunityError(
      "That game has no banner art. Pick another game for your background.",
    );
  return url;
}
async function postFor(env: Env, id: string, uid: string) {
  const post = await env.DB.prepare(
    `SELECT p.* FROM community_posts p LEFT JOIN community_profiles cp ON cp.uid=p.uid
    WHERE p.id=? AND p.hidden=0 AND COALESCE(cp.suspended,0)=0 AND ${visibleTo("p")}`,
  )
    .bind(id, uid, uid)
    .first<any>();
  if (!post) throw new CommunityError("Post not found", 404);
  return post;
}
async function notify(
  env: Env,
  uid: string,
  actor: string,
  postId: string,
  kind: string,
  executionCtx?: any,
  options?: { deferBroadcast?: boolean },
): Promise<boolean> {
  if (uid === actor) return false;
  const blocked = await env.DB.prepare(
    "SELECT 1 FROM community_blocks WHERE (uid=? AND blocked_uid=?) OR (uid=? AND blocked_uid=?)",
  )
    .bind(uid, actor, actor, uid)
    .first();
  if (blocked) return false;
  await env.DB.prepare(
    `INSERT INTO community_notifications(id,uid,actor_uid,post_id,kind) VALUES (?,?,?,?,?)
    ON CONFLICT(uid,actor_uid,post_id,kind) DO UPDATE SET is_read=0,created_at=datetime('now')`,
  )
    .bind(crypto.randomUUID(), uid, actor, postId, kind)
    .run();
  if (env.COMMUNITY_LIVE && !options?.deferBroadcast) {
    const ping = broadcastCommunityNotify(env, uid);
    if (executionCtx?.waitUntil) executionCtx.waitUntil(ping);
    else await ping;
  }
  return true;
}
async function deletePost(env: Env, id: string) {
  const images =
    (
      await env.DB.prepare("SELECT key FROM community_images WHERE post_id=?")
        .bind(id)
        .all<any>()
    ).results || [];
  await env.DB.batch(
    [
      "community_likes",
      "community_saved",
      "community_comments",
      "community_notifications",
      "community_images",
    ]
      .map((table) =>
        env.DB.prepare(`DELETE FROM ${table} WHERE post_id=?`).bind(id),
      )
      .concat([
        env.DB.prepare("DELETE FROM community_posts WHERE id=?").bind(id),
      ]),
  );
  if (images.length) {
    await deleteCommunityImagesFromCloud(images.map((i) => i.key), env);
  }
}
const MAX_POST_IMAGE_BYTES = 600 * 1024;

const MODERATION_TABLES: Record<string, string> = {
  post: "community_posts",
  comment: "community_comments",
  review: "ratings",
  performance: "community_performance",
};
const POST_MODERATION_SELECT = `p.id,p.uid,cp.nickname,
  u.photo_url AS default_avatar,p.game_key AS game_key,
  p.game_title AS title,p.kind,p.body,p.hidden AS hidden,
  p.created_at AS created_at,p.updated_at AS updated_at,
  (SELECT COUNT(*) FROM community_likes l WHERE l.post_id=p.id) AS likes,
  (SELECT COUNT(*) FROM community_comments c WHERE c.post_id=p.id)
    AS comments`;
async function profileNames(env: Env, uids: Array<string | null>) {
  const ids = [...new Set(uids.filter((uid): uid is string => !!uid))];
  if (!ids.length) return new Map<string, string>();
  const rows =
    (
      await env.DB.prepare(
        `SELECT uid,nickname FROM community_profiles
        WHERE uid IN (${ids.map(() => "?").join(",")})`,
      )
        .bind(...ids)
        .all<any>()
    ).results || [];
  return new Map(
    rows.map((row) => [String(row.uid), safeName(row.nickname)] as const),
  );
}
async function openPostReportCounts(env: Env, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const rows =
    (
      await env.DB.prepare(
        `SELECT target_id AS id,COUNT(*) AS total FROM community_reports
        WHERE target_type='post' AND status='open'
          AND target_id IN (${ids.map(() => "?").join(",")})
        GROUP BY target_id`,
      )
        .bind(...ids)
        .all<any>()
    ).results || [];
  return new Map(
    rows.map((row) => [String(row.id), Number(row.total)] as const),
  );
}
function moderationPost(
  request: Request,
  env: Env,
  row: any,
  images: Array<{ post_id: string; key: string }>,
  reports: Map<string, number>,
) {
  const avatar = communityAvatar(request, row.default_avatar, env);
  return {
    id: row.id,
    uid: row.uid,
    nickname: safeName(row.nickname),
    ...(avatar ? { avatarUrl: avatar } : {}),
    gameKey: row.game_key,
    title: row.title,
    kind: row.kind,
    body: row.body,
    hidden: !!row.hidden,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    likes: Number(row.likes),
    comments: Number(row.comments),
    openReports: reports.get(row.id) || 0,
    images: images
      .filter((image) => image.post_id === row.id)
      .map((image) => `/api/community/images/${image.key}`),
  };
}
async function deleteModeratedPost(env: Env, post: any, executionCtx?: any) {
  if (!post) return;
  if (post.kind === "review")
    await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM ratings WHERE uid=? AND game_key=?",
      ).bind(post.uid, post.game_key),
      env.DB.prepare(
        "DELETE FROM community_review_meta WHERE uid=? AND game_key=?",
      ).bind(post.uid, post.game_key),
    ]);
  await env.DB.prepare(
    `UPDATE community_reports SET status='deleted'
    WHERE target_type='comment' AND target_id IN (
      SELECT id FROM community_comments WHERE post_id=?
    )`,
  )
    .bind(post.id)
    .run();
  await deletePost(env, post.id);
  if (env.COMMUNITY_LIVE) {
    const announce = broadcastCommunityPostDeleted(env, post.id);
    if (executionCtx?.waitUntil) executionCtx.waitUntil(announce);
    else await announce;
  }
  await env.DB.prepare(
    `UPDATE community_reports SET status='deleted'
    WHERE target_type='post' AND target_id=?`,
  )
    .bind(post.id)
    .run();
}
async function deleteReportedContent(
  env: Env,
  targetType: string,
  target: any,
  executionCtx?: any,
) {
  if (targetType === "post") {
    await deleteModeratedPost(env, target, executionCtx);
    return;
  }
  if (targetType === "comment") {
    if (!target) return;
    await env.DB.prepare(
      `UPDATE community_reports SET status='deleted'
      WHERE target_type='comment' AND target_id IN (
        SELECT id FROM community_comments WHERE id=? OR parent_id=?
      )`,
    )
      .bind(target.id, target.id)
      .run();
    const countBeforeRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM community_comments WHERE id=? OR parent_id=?",
    )
      .bind(target.id, target.id)
      .first<{ n: number }>();
    const delRes = await env.DB.prepare(
      "DELETE FROM community_comments WHERE id=? OR parent_id=?",
    )
      .bind(target.id, target.id)
      .run();
    const deletedCount = Math.max(
      Number(delRes.meta?.changes || 0),
      Number(countBeforeRow?.n || 0),
    );
    if (
      env.COMMUNITY_LIVE &&
      deletedCount > 0 &&
      typeof target.post_id === "string" &&
      COMMUNITY_POST_ID.test(target.post_id)
    ) {
      const countRow = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM community_comments WHERE post_id=? AND hidden=0",
      )
        .bind(target.post_id)
        .first<{ n: number }>();
      const commentsCount = Number(countRow?.n || 0);
      const announce = broadcastCommunityLiveEvents(
        env,
        [
          {
            type: "comment-deleted",
            postId: target.post_id,
            commentId: target.id,
            deletedCount,
            commentsCount,
          },
        ],
        "deleted comment",
      );
      if (executionCtx?.waitUntil) executionCtx.waitUntil(announce);
      else await announce;
    }
    return;
  }
  if (targetType === "review") {
    if (!target) return;
    await env.DB.batch([
      env.DB.prepare("DELETE FROM ratings WHERE id=?").bind(target.id),
      env.DB.prepare(
        "DELETE FROM community_review_meta WHERE uid=? AND game_key=?",
      ).bind(target.uid, target.game_key),
    ]);
    const reviewPost = await env.DB.prepare(
      `SELECT id FROM community_posts
      WHERE uid=? AND game_key=? AND kind='review'`,
    )
      .bind(target.uid, target.game_key)
      .first<any>();
    if (reviewPost)
      await deleteModeratedPost(env, {
        id: reviewPost.id,
        kind: "review",
        uid: target.uid,
        game_key: target.game_key,
      }, executionCtx);
    return;
  }
  if (targetType === "performance" && target)
    await env.DB.prepare(
      "DELETE FROM community_performance WHERE id=?",
    )
      .bind(target.id)
      .run();
}
async function listPosts(request: Request, env: Env, url: URL, id?: string) {
  const uid = await viewer(request, env);
  const { limit, offset } = paging(url);
  const where = [
    "p.hidden=0",
    "COALESCE(cp.suspended,0)=0",
    "NOT (p.kind='review' AND TRIM(p.body)='')",
    visibleTo("p"),
  ];
  const binds: any[] = [uid, uid, uid, uid];
  if (id) {
    where.push("p.id=?");
    binds.push(id);
  }
  for (const [param, column] of [
    ["gameKey", "game_key"],
    ["uid", "uid"],
    ["kind", "kind"],
  ]) {
    const value = url.searchParams.get(param);
    if (value) {
      where.push(`p.${column}=?`);
      binds.push(text(value, 160));
    }
  }
  const excludeKind = url.searchParams.get("excludeKind");
  const beforeAt = url.searchParams.get("beforeAt");
  const beforeId = url.searchParams.get("beforeId");
  if (!id && (beforeAt !== null || beforeId !== null)) {
    if (!beforeAt || !beforeId || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?$/.test(beforeAt)) {
      throw new CommunityError("Invalid feed cursor");
    }
    where.push("(p.created_at,p.id) < (?,?)");
    binds.push(beforeAt, text(beforeId, 100, true));
  }
  const query = text(url.searchParams.get("q"), 100);
  if (query) {
    where.push("p.game_title LIKE ? ESCAPE '\\'");
    binds.push(`%${query.replace(/[\\%_]/g, "\\$&")}%`);
  }
  if (url.searchParams.get("following") === "true") {
    if (!uid) throw new CommunityError("Sign in to view following", 401);
    where.push("EXISTS(SELECT 1 FROM community_follows f WHERE f.uid=? AND f.followed_uid=p.uid)");
    binds.push(uid);
  }
  if (excludeKind) {
    where.push("p.kind!=?");
    binds.push(text(excludeKind, 40));
  }
  if (url.searchParams.get("saved") === "true") {
    if (!uid) throw new CommunityError("Sign in to view saved posts", 401);
    where.push(
      "EXISTS(SELECT 1 FROM community_saved s WHERE s.post_id=p.id AND s.uid=?)",
    );
    binds.push(uid);
  }
  const rows =
    (
      await env.DB.prepare(
        `SELECT p.*,cp.nickname,COALESCE('/community/profile-presets/avatars/'||cp.avatar_preset||'.svg',u.photo_url) AS avatar_url,
    rt.score AS review_score,rt.dropped AS review_dropped,cl.playtime_minutes AS current_playtime,
    (SELECT COUNT(*) FROM community_likes l WHERE l.post_id=p.id) AS likes,
    (SELECT COUNT(*) FROM community_comments c WHERE c.post_id=p.id AND c.hidden=0 AND ${visibleTo("c")}) AS comments,
    EXISTS(SELECT 1 FROM community_likes l WHERE l.post_id=p.id AND l.uid=?) AS liked,
    EXISTS(SELECT 1 FROM community_saved s WHERE s.post_id=p.id AND s.uid=?) AS saved
    FROM community_posts p
    LEFT JOIN community_profiles cp ON cp.uid=p.uid
    LEFT JOIN users u ON u.uid=p.uid
    LEFT JOIN community_library cl ON cl.uid=p.uid AND cl.game_key=p.game_key AND cp.share_library=1
    LEFT JOIN ratings rt ON rt.uid=p.uid AND rt.game_key=p.game_key AND p.kind='review'
    WHERE ${where.join(" AND ")}
    ORDER BY p.created_at DESC,p.id DESC LIMIT ? OFFSET ?`,
      )
        .bind(uid, uid, ...binds, limit + 1, offset)
        .all<any>()
    ).results || [];
  // Each page is bounded to at most 51 posts and five images per post.
  const images = rows.length
    ? (
        await env.DB.prepare(
          `SELECT post_id,key FROM community_images WHERE post_id IN (${rows.map(() => "?").join(",")}) ORDER BY key`,
        )
          .bind(...rows.map((r) => r.id))
          .all<any>()
      ).results || []
    : [];
  const looks = await shopLooks(
    env,
    rows.map((r) => r.uid),
    true,
  );
  const publicIds = new Map<string, string>();
  if (!uid) {
    for (const r of rows) {
      if (!publicIds.has(r.uid)) publicIds.set(r.uid, await publicUserId(r.uid, env));
    }
  }
  const items = rows.map((r) => {
    const avatar = communityAvatar(request, r.avatar_url, env);
    return {
      id: r.id,
      ...(uid ? { uid: r.uid } : { publicId: publicIds.get(r.uid) }),
      nickname: safeName(r.nickname),
      ...(avatar ? { avatarUrl: avatar } : {}),
      ...(looks.has(r.uid) ? { shopLook: looks.get(r.uid) } : {}),
      gameKey: r.game_key,
      title: r.game_title,
      steamId: r.steam_id,
      coverUrl: publicUrl(r.cover_url),
      kind: r.kind,
      body: r.body,
      spoiler: !!r.spoiler,
      edited: !!r.edited,
      createdAt: r.created_at,
      likes: Number(r.likes),
      comments: Number(r.comments),
      liked: !!r.liked,
      saved: !!r.saved,
      ...(r.review_score != null ? { reviewScore: Number(r.review_score) } : {}),
      ...(r.review_dropped != null ? { reviewDropped: !!r.review_dropped } : {}),
      ...(r.current_playtime != null ? { playtimeMinutes: Number(r.current_playtime) } : {}),
      images: images
        .filter((i) => i.post_id === r.id)
        .map((i) => `/api/community/images/${i.key}`),
    };
  });
  if (id) {
    if (!items.length) throw new CommunityError("Post not found", 404);
    return jsonResponse(items[0]);
  }
  return jsonResponse(page(items, limit, offset));
}

function notIdleSql(alias: string): string {
  const k = alias ? `${alias}.game_key` : "game_key";
  const t = alias ? `${alias}.title` : "title";
  return `(LOWER(${k}) NOT IN ${IDLE_APP_KEYS} AND LOWER(TRIM(COALESCE(${t},''))) NOT IN ${IDLE_APP_TITLES})`;
}

const DISCORD_OAUTH_STATE_TTL_SECONDS = 600;
const DISCORD_OAUTH_FETCH_TIMEOUT_MS = 8000;

function isDiscordOAuthConfigured(env: Env): boolean {
  if (env.DISCORD_ENABLED !== "true") return false;
  return Boolean(
    env.DISCORD_CLIENT_ID?.trim() && env.DISCORD_CLIENT_SECRET?.trim(),
  );
}

function getDiscordOAuthRedirectUri(request: Request, env: Env): string {
  return `${getPublicOrigin(request, env)}/api/community/discord/oauth/callback`;
}

async function createDiscordOAuthState(
  uid: string,
  secret: string,
): Promise<{ state: string; expiresAt: number }> {
  if (!isValidSessionSecret(secret)) {
    throw new CommunityError("Máy chủ chưa sẵn sàng cho Discord OAuth.", 503);
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + DISCORD_OAUTH_STATE_TTL_SECONDS;
  const payload = {
    purpose: "discord_link",
    uid,
    nonce: crypto.randomUUID(),
    iat: nowSec,
    exp: expSec,
  };
  const encodedPayload = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  const key = await getHmacKey(secret);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(encodedPayload),
  );
  return {
    state: `${encodedPayload}.${base64UrlEncode(signature)}`,
    expiresAt: expSec * 1000,
  };
}

async function verifyDiscordOAuthState(
  state: string,
  secret: string,
): Promise<{ uid: string } | null> {
  if (!isValidSessionSecret(secret) || !state || typeof state !== "string") {
    return null;
  }
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;
  try {
    const key = await getHmacKey(secret);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(encodedSig),
      new TextEncoder().encode(encodedPayload),
    );
    if (!ok) return null;
    const raw = new TextDecoder().decode(base64UrlDecode(encodedPayload));
    const parsed = JSON.parse(raw) as {
      purpose?: unknown;
      uid?: unknown;
      exp?: unknown;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      parsed?.purpose !== "discord_link" ||
      typeof parsed.uid !== "string" ||
      !parsed.uid.trim() ||
      !Number.isSafeInteger(parsed.exp) ||
      Number(parsed.exp) <= nowSec
    ) {
      return null;
    }
    return { uid: parsed.uid.trim() };
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderDiscordOAuthHtml(
  opts: {
    ok: boolean;
    title: string;
    message: string;
    discordInviteUrl: string | null;
    username?: string | null;
  },
  status = 200,
): Response {
  const safeTitle = escapeHtml(opts.title);
  const safeMessage = escapeHtml(opts.message);
  const safeUsername = opts.username ? escapeHtml(opts.username) : null;
  const safeInvite = isAllowedDiscordInviteUrl(opts.discordInviteUrl);
  const inviteBtn = safeInvite
    ? `<a class="btn primary" href="${escapeHtml(safeInvite)}" target="_blank" rel="noopener noreferrer">Tham gia nhóm Discord GameVault</a>`
    : "";
  const userBadge = safeUsername
    ? `<div class="pill">Tài khoản Discord: <strong>${safeUsername}</strong></div>`
    : "";
  const notifyScript = opts.ok
    ? `<script>try{if(window.opener){window.opener.postMessage({type:'gamevault-discord-linked'},'*');}}catch(e){}</script>`
    : "";
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle} — GameVault</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0e17;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px}
    .card{max-width:460px;width:100%;background:#131826;border:1px solid #262f47;border-radius:16px;padding:28px;box-shadow:0 20px 50px rgba(0,0,0,.55);text-align:center}
    .icon{width:52px;height:52px;border-radius:14px;display:inline-flex;align-items:center;justify-content:center;font-size:24px;margin-bottom:14px;background:${opts.ok ? "rgba(16,185,129,.15)" : "rgba(244,63,94,.15)"};color:${opts.ok ? "#34d399" : "#fb7185"};border:1px solid ${opts.ok ? "rgba(16,185,129,.35)" : "rgba(244,63,94,.35)"}}
    h1{margin:0 0 10px;font-size:20px;color:#fff}
    p{margin:0 0 18px;font-size:14px;line-height:1.55;color:#cbd5e1}
    .pill{display:inline-block;margin-bottom:18px;padding:6px 12px;border-radius:999px;background:#1b2236;border:1px solid #2d3857;font-size:13px;color:#a5b4fc}
    .actions{display:flex;flex-direction:column;gap:10px}
    .btn{display:inline-block;padding:11px 16px;border-radius:10px;font-size:14px;font-weight:700;text-decoration:none;cursor:pointer;border:1px solid #2d3857;background:#1b2236;color:#e2e8f0}
    .btn.primary{background:#5865F2;border-color:#5865F2;color:#fff}
    .hint{margin-top:16px;font-size:12px;color:#94a3b8}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${opts.ok ? "✓" : "!"}</div>
    <h1>${safeTitle}</h1>
    ${userBadge}
    <p>${safeMessage}</p>
    <div class="actions">${inviteBtn}</div>
    <p class="hint">Bạn có thể đóng tab trình duyệt này và quay lại ứng dụng GameVault.</p>
  </div>
  ${notifyScript}
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    },
  });
}

import { parseNoticeDraft, type AdminNotice } from "../../../src/shared/admin-notice.ts";
import { registerChatRoutes, sendActivityMessages } from "./chat.ts";

export function registerCommunityRoutes(router: Router) {
  const add = (method: string, path: string, handler: RouteHandler) =>
    router.add(method as any, `/api/community${path}`, async (r, e, c) => {
      try {
        if (e.DISCORD_ENABLED !== "true" && path.includes("/discord") && method !== "DELETE")
          throw new CommunityError("Liên kết Discord đang tạm tắt.", 403);
        return await handler(r, e, c);
      } catch (error) {
        return communityFailure(error);
      }
    });
  registerFollowRoutes(add);
  registerChatRoutes(add);

  add("GET", "/notice", async (_request, env) => {
    const row = await env.DB.prepare("SELECT value_json FROM app_config WHERE key = 'admin_notice'").first<{value_json: string}>();
    const notice: AdminNotice | null = row ? JSON.parse(row.value_json) : null;
    return jsonResponse({
      notice: notice?.expiresAt && notice.expiresAt <= Date.now() ? null : notice,
    }, 200, { "Cache-Control": "no-store" });
  });

  const notifyChange = async (env: Parameters<RouteHandler>[1], ctx: Parameters<RouteHandler>[2]) => {
    const task = broadcastCommunityLiveEvents(env, [{ type: "admin-notice-changed" }], "admin notice");
    if (ctx.executionCtx?.waitUntil) ctx.executionCtx.waitUntil(task);
    else await task;
  };

  add("PUT", "/admin/notice", async (request, env, ctx) => {
    const user = await requireAdmin(request, env);
    const draft = parseNoticeDraft(await jsonBody(request, 24576));
    if (!draft) throw new CommunityError("Kiểm tra tiêu đề, nội dung và thời hạn thông báo.");
    const publishedAt = Date.now();
    const notice: AdminNotice = {
      id: crypto.randomUUID(), title: draft.title, body: draft.body, publishedAt,
      expiresAt: draft.days ? publishedAt + draft.days * 86400000 : null,
    };
    await env.DB.prepare(
      `INSERT INTO app_config (key, value_json, updated_by) VALUES ('admin_notice', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_by=excluded.updated_by, updated_at=datetime('now')`
    ).bind(JSON.stringify(notice), user.uid).run();
    await notifyChange(env, ctx);
    return jsonResponse({ notice });
  });

  add("DELETE", "/admin/notice/:id", async (request, env, ctx) => {
    await requireAdmin(request, env);
    await env.DB.prepare("DELETE FROM app_config WHERE key='admin_notice' AND json_extract(value_json, '$.id')=?")
      .bind(ctx.params.id).run();
    await notifyChange(env, ctx);
    return jsonResponse({ success: true });
  });
  add("GET", "/config", async (_request, env) =>
    jsonResponse({
      googleClientId: env.WEB_GOOGLE_CLIENT_ID?.split(",")[0]?.trim() || null,
      discordInviteUrl: env.DISCORD_ENABLED === "true" ? isAllowedDiscordInviteUrl(env.DISCORD_INVITE_URL) : null,
      discordWebhookConfigured: env.DISCORD_ENABLED === "true" && Boolean(isAllowedDiscordWebhookUrl(env.DISCORD_WEBHOOK_URL)),
      discordOAuthEnabled: isDiscordOAuthConfigured(env),
    }),
  );
  add("GET", "/me", async (request, env) => {
    const user = await requireUser(request, env, true);
    await ensureProfile(env, user);
    const p = await env.DB.prepare(
      "SELECT cp.*,u.photo_url AS default_avatar_url,COALESCE('/community/profile-presets/avatars/'||cp.avatar_preset||'.svg',u.photo_url) AS avatar_url FROM community_profiles cp LEFT JOIN users u ON u.uid=cp.uid WHERE cp.uid=?",
    )
      .bind(user.uid)
      .first<any>();
    const statsRow = await env.DB.prepare(
      `SELECT COUNT(*) AS totalGames,
        SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completedGames,
        SUM(CASE WHEN playtime_minutes>0 OR status IN ('playing','completed','paused','dropped') THEN 1 ELSE 0 END) AS playedGames,
        SUM(MIN(playtime_minutes,${MAX_PLAYTIME_MINUTES})) AS totalMinutes,
        SUM(MIN(recorded_playtime_minutes,${MAX_PLAYTIME_MINUTES})) AS recordedMinutes
      FROM user_library WHERE uid=? AND is_deleted=0`,
    )
      .bind(user.uid)
      .first<any>();
    const topBanner = await env.DB.prepare(
      `SELECT COALESCE(gc.banner_url, ul.banner_url, gc.cover_url, ul.cover_url) AS banner_url
      FROM user_library ul
      LEFT JOIN game_covers gc ON gc.game_key = LOWER(CASE WHEN ul.steam_id>0 THEN CAST(ul.steam_id AS TEXT) ELSE ul.game_key END)
      WHERE ul.uid=? AND ul.is_deleted=0 AND ${notIdleSql("ul")}
      ORDER BY ul.playtime_minutes DESC LIMIT 1`,
    )
      .bind(user.uid)
      .first<any>();
    const discordId = normalizeDiscordId(p?.discord_id);
    const discordLinked = Boolean(discordId);
    const discordLinkedAt = discordLinked ? (p?.discord_linked_at || null) : null;
    const discordInviteUrl = env.DISCORD_ENABLED === "true" ? isAllowedDiscordInviteUrl(env.DISCORD_INVITE_URL) : null;
    const pendingInviteRow = !discordLinked
      ? await env.DB.prepare(
          `SELECT n.id, n.kind, n.game_key, n.game_title, n.created_at,
                  COALESCE(cp.nickname, u.display_name) AS nickname
           FROM community_notifications n
           LEFT JOIN community_profiles cp ON cp.uid = n.actor_uid
           LEFT JOIN users u ON u.uid = n.actor_uid
           WHERE n.uid = ?
             AND n.is_read = 0
             AND n.kind IN ('game_invite', 'stream_request')
             AND COALESCE(cp.suspended, 0) = 0
             AND NOT EXISTS (
               SELECT 1 FROM community_blocks b
               WHERE (b.uid = ? AND b.blocked_uid = n.actor_uid)
                  OR (b.blocked_uid = ? AND b.uid = n.actor_uid)
             )
           ORDER BY n.created_at DESC, n.id DESC
           LIMIT 1`,
        )
          .bind(user.uid, user.uid, user.uid)
          .first<any>()
      : null;
    return jsonResponse({
      uid: user.uid,
      nickname: safeName(p.nickname),
      bio: p.bio,
      shopLook: (await shopLooks(env, [user.uid], true)).get(user.uid),
      avatarUrl: communityAvatar(request, p.avatar_url || user.photoUrl, env),
      bannerUrl:
        profilePresetPath("banners", p.banner_preset) ||
        publicUrl(p.banner_game_url) ||
        publicUrl(topBanner?.banner_url),
      avatarPreset: p.avatar_preset || null,
      bannerPreset: p.banner_preset || null,
      bannerGameKey: p.banner_game_key || null,
      defaultAvatarUrl: publicUrl(p.default_avatar_url || user.photoUrl),
      defaultBannerUrl: publicUrl(topBanner?.banner_url),
      shareLibrary: !!p.share_library,
      tutorialCompleted: !!p.tutorial_completed,
      suspended: !!p.suspended,
      isAdmin: isAdminUser(user, env),
      discordId,
      discordLinked,
      discordLinkedAt,
      discordInviteUrl,
      discordOAuthEnabled: isDiscordOAuthConfigured(env),
      pendingInviteNotification: pendingInviteRow
        ? {
            id: String(pendingInviteRow.id),
            kind: pendingInviteRow.kind as "game_invite" | "stream_request",
            gameKey: pendingInviteRow.game_key || null,
            gameTitle: pendingInviteRow.game_title || null,
            nickname: safeName(pendingInviteRow.nickname),
            createdAt: String(pendingInviteRow.created_at),
          }
        : null,
      ...await followStats(env, user.uid, user.uid),
      totalGames: Number(statsRow?.totalGames || 0),
      completedGames: Number(statsRow?.completedGames || 0),
      playedGames: Number(statsRow?.playedGames || 0),
      totalMinutes: Number(statsRow?.totalMinutes || 0),
      recordedMinutes: Number(statsRow?.recordedMinutes || 0),
    });
  });
  add("PUT", "/me/discord", async (request, env) => {
    const user = await requireUser(request, env);
    const limited = await checkRateLimit(
      env.ACCOUNT_WRITE_RATE_LIMITER,
      `discord-link:${user.uid}`,
    );
    if (limited) return limited;
    await rateLimit(env, user.uid, "discord-link", 15, 300);
    const b = await jsonBody(request);
    const discordId = normalizeDiscordId(b.discordId);
    if (!discordId) {
      throw new CommunityError("Discord User ID không hợp lệ (cần 17-20 chữ số).", 400);
    }
    await ensureProfile(env, user);
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE community_profiles
       SET discord_id = ?, discord_linked_at = ?, updated_at = datetime('now')
       WHERE uid = ? AND discord_id IS NOT ?`,
    )
      .bind(discordId, nowIso, user.uid, discordId)
      .run();
    const row = await env.DB.prepare(
      "SELECT discord_id, discord_linked_at FROM community_profiles WHERE uid = ? LIMIT 1",
    )
      .bind(user.uid)
      .first<{ discord_id?: string | null; discord_linked_at?: string | null }>();
    return jsonResponse({
      success: true,
      discordId: normalizeDiscordId(row?.discord_id) || discordId,
      discordLinked: true,
      discordLinkedAt: row?.discord_linked_at || nowIso,
    });
  });
  add("DELETE", "/me/discord", async (request, env) => {
    const user = await requireUser(request, env, true);
    const limited = await checkRateLimit(
      env.ACCOUNT_WRITE_RATE_LIMITER,
      `discord-unlink:${user.uid}`,
    );
    if (limited) return limited;
    await rateLimit(env, user.uid, "discord-link", 15, 300);
    await env.DB.prepare(
      `UPDATE community_profiles
       SET discord_id = NULL, discord_linked_at = NULL, updated_at = datetime('now')
       WHERE uid = ? AND (discord_id IS NOT NULL OR discord_linked_at IS NOT NULL)`,
    )
      .bind(user.uid)
      .run();
    return jsonResponse({
      success: true,
      discordId: null,
      discordLinked: false,
    });
  });
  add("POST", "/me/discord/oauth/start", async (request, env) => {
    const user = await requireUser(request, env);
    const limited = await checkRateLimit(
      env.ACCOUNT_WRITE_RATE_LIMITER,
      `discord-oauth:${user.uid}`,
    );
    if (limited) return limited;
    await rateLimit(env, user.uid, "discord-oauth", 15, 300);
    if (!isDiscordOAuthConfigured(env)) {
      throw new CommunityError(
        "Liên kết Discord 1-click chưa được cấu hình trên máy chủ.",
        503,
      );
    }
    const { state, expiresAt } = await createDiscordOAuthState(
      user.uid,
      env.SESSION_SECRET,
    );
    const authorize = new URL("https://discord.com/oauth2/authorize");
    authorize.searchParams.set("client_id", env.DISCORD_CLIENT_ID!.trim());
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set(
      "redirect_uri",
      getDiscordOAuthRedirectUri(request, env),
    );
    authorize.searchParams.set("scope", "identify");
    authorize.searchParams.set("state", state);
    return jsonResponse(
      { authorizeUrl: authorize.toString(), expiresAt },
      200,
      { "Cache-Control": "no-store" },
    );
  });
  add("GET", "/discord/oauth/callback", async (request, env, ctx) => {
    const discordInviteUrl = env.DISCORD_ENABLED === "true" ? isAllowedDiscordInviteUrl(env.DISCORD_INVITE_URL) : null;
    const oauthError = ctx.url.searchParams.get("error");
    if (oauthError) {
      return renderDiscordOAuthHtml(
        {
          ok: false,
          title: "Đã hủy liên kết Discord",
          message:
            "Bạn đã hủy hoặc từ chối cấp quyền trên Discord. Bạn có thể đóng tab này và thử lại bất cứ lúc nào.",
          discordInviteUrl,
        },
        400,
      );
    }
    const code = (ctx.url.searchParams.get("code") || "").trim();
    const state = (ctx.url.searchParams.get("state") || "").trim();
    if (!code || !state) {
      return renderDiscordOAuthHtml(
        {
          ok: false,
          title: "Thiếu thông tin xác thực",
          message:
            "Liên kết xác thực Discord không đầy đủ. Vui lòng quay lại GameVault và thử lại.",
          discordInviteUrl,
        },
        400,
      );
    }
    if (!isDiscordOAuthConfigured(env)) {
      return renderDiscordOAuthHtml(
        {
          ok: false,
          title: "Chưa cấu hình Discord OAuth",
          message:
            "Máy chủ chưa cấu hình Discord OAuth2. Vui lòng thử lại sau.",
          discordInviteUrl,
        },
        503,
      );
    }
    const verified = await verifyDiscordOAuthState(state, env.SESSION_SECRET);
    if (!verified) {
      return renderDiscordOAuthHtml(
        {
          ok: false,
          title: "Phiên liên kết đã hết hạn",
          message:
            "Liên kết xác thực không hợp lệ hoặc đã quá 10 phút. Vui lòng quay lại GameVault và bấm lại nút liên kết.",
          discordInviteUrl,
        },
        400,
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      DISCORD_OAUTH_FETCH_TIMEOUT_MS,
    );
    try {
      const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "GameVault-Worker/1.0",
        },
        body: new URLSearchParams({
          client_id: env.DISCORD_CLIENT_ID!.trim(),
          client_secret: env.DISCORD_CLIENT_SECRET!.trim(),
          grant_type: "authorization_code",
          code,
          redirect_uri: getDiscordOAuthRedirectUri(request, env),
        }).toString(),
        signal: controller.signal,
      });
      if (!tokenRes.ok) {
        return renderDiscordOAuthHtml(
          {
            ok: false,
            title: "Không thể xác thực với Discord",
            message:
              "Discord từ chối mã xác thực. Vui lòng quay lại GameVault và thử liên kết lại.",
            discordInviteUrl,
          },
          502,
        );
      }
      const tokenJson = (await tokenRes.json()) as { access_token?: unknown };
      const accessToken =
        typeof tokenJson?.access_token === "string"
          ? tokenJson.access_token.trim()
          : "";
      if (!accessToken) {
        return renderDiscordOAuthHtml(
          {
            ok: false,
            title: "Không lấy được token Discord",
            message:
              "Phản hồi từ Discord không hợp lệ. Vui lòng thử lại sau.",
            discordInviteUrl,
          },
          502,
        );
      }

      const meRes = await fetch("https://discord.com/api/v10/users/@me", {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "User-Agent": "GameVault-Worker/1.0",
        },
        signal: controller.signal,
      });
      if (!meRes.ok) {
        return renderDiscordOAuthHtml(
          {
            ok: false,
            title: "Không đọc được tài khoản Discord",
            message:
              "Không thể lấy thông tin tài khoản Discord của bạn. Vui lòng thử lại.",
            discordInviteUrl,
          },
          502,
        );
      }
      const discordUser = (await meRes.json()) as {
        id?: unknown;
        username?: unknown;
        global_name?: unknown;
      };
      const discordId = normalizeDiscordId(
        typeof discordUser?.id === "string" ? discordUser.id : "",
      );
      if (!discordId) {
        return renderDiscordOAuthHtml(
          {
            ok: false,
            title: "ID Discord không hợp lệ",
            message:
              "Không nhận được Discord User ID hợp lệ. Vui lòng thử lại.",
            discordInviteUrl,
          },
          502,
        );
      }

      const userRow = await env.DB.prepare(
        "SELECT uid, email, display_name, photo_url FROM users WHERE uid=? LIMIT 1",
      )
        .bind(verified.uid)
        .first<{
          uid: string;
          email?: string | null;
          display_name?: string | null;
          photo_url?: string | null;
        }>();
      if (!userRow) {
        return renderDiscordOAuthHtml(
          {
            ok: false,
            title: "Không tìm thấy tài khoản GameVault",
            message:
              "Tài khoản GameVault của bạn không còn tồn tại. Vui lòng đăng nhập lại trong ứng dụng.",
            discordInviteUrl,
          },
          404,
        );
      }

      await ensureProfile(env, {
        uid: userRow.uid,
        email: userRow.email || "",
        displayName: userRow.display_name || undefined,
        photoUrl: userRow.photo_url || undefined,
      });
      const nowIso = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE community_profiles
         SET discord_id = ?, discord_linked_at = ?, updated_at = datetime('now')
         WHERE uid = ? AND discord_id IS NOT ?`,
      )
        .bind(discordId, nowIso, userRow.uid, discordId)
        .run();

      const displayDiscordName =
        (typeof discordUser?.global_name === "string" &&
          discordUser.global_name.trim()) ||
        (typeof discordUser?.username === "string" &&
          discordUser.username.trim()) ||
        null;

      return renderDiscordOAuthHtml(
        {
          ok: true,
          title: "Liên kết Discord thành công!",
          message:
            "GameVault đã tự động lưu Discord của bạn để nhận @mention khi có lời mời chơi hoặc yêu cầu stream.",
          discordInviteUrl,
          username: displayDiscordName,
        },
        200,
      );
    } catch {
      return renderDiscordOAuthHtml(
        {
          ok: false,
          title: "Kết nối Discord bị gián đoạn",
          message:
            "Không thể kết nối tới máy chủ Discord lúc này. Vui lòng thử lại sau.",
          discordInviteUrl,
        },
        502,
      );
    } finally {
      clearTimeout(timer);
    }
  });
  add("PUT", "/me", async (request, env) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "profile", 10);
    const b = await jsonBody(request);
    const nickname = text(b.nickname, 60, true);
    if (nickname.includes("@"))
      throw new CommunityError("Use a nickname instead of an email address");
    await ensureProfile(env, user);
    const current = await env.DB.prepare(
      `SELECT avatar_preset,banner_preset,banner_game_key,banner_game_url
      FROM community_profiles WHERE uid=?`,
    )
      .bind(user.uid)
      .first<any>();
    // Only catalogue IDs are accepted. Uploaded image keys/URLs cannot be attached to a profile.
    if (b.avatarKey !== undefined || b.bannerKey !== undefined || b.avatarUrl !== undefined || b.bannerUrl !== undefined)
      throw new CommunityError("Choose a profile image from the preset catalogue");
    const media: Record<string, string | null> = {};
    for (const [field, column, kind] of [["avatarPreset", "avatar_preset", "avatars"], ["bannerPreset", "banner_preset", "banners"]] as const) {
      const value = b[field] === undefined ? current?.[column] || null : b[field];
      if (value !== null && !isProfilePreset(kind, value))
        throw new CommunityError("Invalid profile image preset");
      media[column] = value;
    }
    const currentGameKey = current?.banner_game_key || null;
    const requestedGameKey =
      b.bannerGameKey === undefined
        ? currentGameKey
        : b.bannerGameKey === null || b.bannerGameKey === ""
          ? null
          : key(b.bannerGameKey);
    const gameBanner =
      requestedGameKey === null
        ? null
        : requestedGameKey === currentGameKey && current?.banner_game_url
          ? publicUrl(current.banner_game_url)
          : await gameBannerUrl(env, user.uid, requestedGameKey);
    await env.DB.prepare(
      `UPDATE community_profiles SET nickname=?,bio=?,share_library=1,
      avatar_preset=?,banner_preset=?,banner_game_key=?,banner_game_url=?,
      updated_at=datetime('now') WHERE uid=?`,
    )
      .bind(
        nickname,
        text(b.bio, 300),
        media.avatar_preset,
        media.banner_preset,
        requestedGameKey,
        gameBanner,
        user.uid,
      )
      .run();
    await refreshSharedLibrary(env, user.uid);
    return jsonResponse({
      success: true,
    });
  });
  add("POST", "/me/tutorial", async (request, env) => {
    const user = await requireUser(request, env);
    await ensureProfile(env, user);
    await env.DB.prepare(
      "UPDATE community_profiles SET tutorial_completed = 1, updated_at = datetime('now') WHERE uid = ?",
    )
      .bind(user.uid)
      .run();
    return jsonResponse({ tutorialCompleted: true });
  });
  add("DELETE", "/me", async (request, env) => {
    const user = await requireUser(request, env, true);
    const posts =
      (
        await env.DB.prepare("SELECT id FROM community_posts WHERE uid=?")
          .bind(user.uid)
          .all<any>()
      ).results || [];
    for (const p of posts) await deletePost(env, p.id);
    const pending =
      (
        await env.DB.prepare("SELECT key FROM community_images WHERE uid=?")
          .bind(user.uid)
          .all<any>()
      ).results || [];
    if (pending.length) {
      await deleteCommunityImagesFromCloud(pending.map((i) => i.key), env);
    }
    await env.DB.batch(
      [
        "community_library",
        "community_likes",
        "community_saved",
        "community_comments",
        "community_review_meta",
        "community_performance",
        "community_images",
        "ratings",
        "community_rating_history",
      ]
        .map((t) =>
          env.DB.prepare(`DELETE FROM ${t} WHERE uid=?`).bind(user.uid),
        )
        .concat([
          env.DB.prepare(
            "DELETE FROM community_profiles WHERE uid=? AND suspended=0",
          ).bind(user.uid),
          env.DB.prepare(
            "UPDATE community_profiles SET nickname='Player',bio='',share_library=1,avatar_preset=NULL,banner_preset=NULL,discord_id=NULL,discord_linked_at=NULL WHERE uid=? AND suspended=1",
          ).bind(user.uid),
          env.DB.prepare(
            "DELETE FROM community_notifications WHERE uid=? OR actor_uid=?",
          ).bind(user.uid, user.uid),
          env.DB.prepare(
            "DELETE FROM community_blocks WHERE uid=? OR blocked_uid=?",
          ).bind(user.uid, user.uid),
          env.DB.prepare("DELETE FROM community_follows WHERE uid=? OR followed_uid=?").bind(user.uid, user.uid),
          env.DB.prepare(
            "DELETE FROM community_reports WHERE reporter_uid=?",
          ).bind(user.uid),
        ]),
    );
    return jsonResponse({
      success: true,
    });
  });
  add("GET", "/profiles/:uid", async (request, env, ctx) => {
    const uid = text(ctx.params?.uid, 160, true);
    const who = await viewer(request, env);
    const p = await env.DB.prepare(
      `SELECT p.*,COALESCE('/community/profile-presets/avatars/'||p.avatar_preset||'.svg',u.photo_url) AS avatar_url FROM community_profiles p LEFT JOIN users u ON u.uid=p.uid WHERE p.uid=? AND p.suspended=0 AND ${visibleTo("p")}`,
    )
      .bind(uid, who, who)
      .first<any>();
    if (!p) throw new CommunityError("Profile not found", 404);
    const games = p.share_library
      ? (
          await env.DB.prepare(
            `SELECT l.*, COALESCE(gc.cover_url, l.cover_url) AS resolved_cover, gc.banner_url AS resolved_banner
            FROM community_library l
            LEFT JOIN game_covers gc ON gc.game_key = LOWER(l.game_key)
            WHERE l.uid=? ORDER BY l.playtime_minutes DESC LIMIT 200`,
          )
            .bind(uid)
            .all<any>()
        ).results || []
      : [];
    const libraryDatesByGameKey = new Map<
      string,
      { completedAt: string | null; lastPlayed: string | null; userScore: number | null }
    >();
    if (p.share_library && games.length > 0) {
      const extraRows =
        (
          await env.DB.prepare(
            `SELECT CASE WHEN steam_id>0 AND steam_id<2147483647 THEN CAST(steam_id AS TEXT) ELSE ${canonicalNonSteamGameKeySql("game_key")} END AS shared_key,
              MAX(completed_at) AS completed_at,
              MAX(last_played) AS last_played,
              MAX(user_score) AS user_score
            FROM user_library
            WHERE uid=? AND is_deleted=0
            GROUP BY shared_key`,
          )
            .bind(uid)
            .all<any>()
        ).results || [];
      for (const row of extraRows) {
        if (row.shared_key) {
          libraryDatesByGameKey.set(String(row.shared_key), {
            completedAt: row.completed_at || null,
            lastPlayed: row.last_played || null,
            userScore: row.user_score != null ? Number(row.user_score) : null,
          });
        }
      }
    }
    const stats = await env.DB.prepare(`SELECT COUNT(*) AS totalGames,
      SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completedGames,
      SUM(CASE WHEN playtime_minutes>0 OR status IN ('playing','completed','paused','dropped') THEN 1 ELSE 0 END) AS playedGames,
      SUM(MIN(playtime_minutes,${MAX_PLAYTIME_MINUTES})) AS totalMinutes,
      SUM(MIN(recorded_playtime_minutes,${MAX_PLAYTIME_MINUTES})) AS recordedMinutes
      FROM community_library WHERE uid=?`)
      .bind(uid).first<any>();
    const heroBanner =
      games.find(
        (g: any) =>
          (g.resolved_banner || g.resolved_cover) &&
          !IDLE_APP_KEYS.includes(`'${String(g.game_key || "").toLowerCase()}'`) &&
          !IDLE_APP_TITLES.includes(`'${String(g.title || "").trim().toLowerCase()}'`),
      ) || games.find((g: any) => g.resolved_banner || g.resolved_cover);
    return jsonResponse({
      uid,
      nickname: safeName(p.nickname),
      bio: p.bio,
      shopLook: (await shopLooks(env, [uid], true)).get(uid),
      avatarUrl: communityAvatar(request, p.avatar_url, env),
      bannerUrl:
        profilePresetPath("banners", p.banner_preset) ||
        publicUrl(p.banner_game_url) ||
        publicUrl(heroBanner?.resolved_banner || heroBanner?.resolved_cover),
      avatarPreset: p.avatar_preset || null,
      bannerPreset: p.banner_preset || null,
      bannerGameKey: p.banner_game_key || null,
      shareLibrary: !!p.share_library,
      ...await followStats(env, uid, who),
      totalGames: Number(stats?.totalGames || 0),
      completedGames: Number(stats?.completedGames || 0),
      playedGames: Number(stats?.playedGames || 0),
      totalMinutes: Number(stats?.totalMinutes || 0),
      recordedMinutes: Number(stats?.recordedMinutes || 0),
      games: games.map((g) => {
        const extra = libraryDatesByGameKey.get(String(g.game_key));
        return {
          gameKey: g.game_key,
          title: g.title,
          steamId: g.steam_id,
          coverUrl: publicUrl(g.resolved_cover),
          bannerUrl: publicUrl(g.resolved_banner),
          status: g.status,
          playtimeMinutes: clampPlaytimeMinutes(Number(g.playtime_minutes)),
          recordedPlaytimeMinutes: clampPlaytimeMinutes(
            Number(g.recorded_playtime_minutes),
          ),
          completedAt: extra?.completedAt || null,
          lastPlayed: extra?.lastPlayed || null,
          userScore: extra?.userScore ?? null,
        };
      }),
    });
  });
  add("GET", "/me/comments", async (request, env, ctx) => {
    const user = await requireUser(request, env, true);
    const { limit, offset } = paging(ctx.url);
    const rows = (await env.DB.prepare(
      `SELECT c.id,c.post_id,c.body,c.created_at,p.game_title,p.spoiler
      FROM community_comments c JOIN community_posts p ON p.id=c.post_id
      LEFT JOIN community_profiles cp ON cp.uid=p.uid
      WHERE c.uid=? AND c.hidden=0 AND p.hidden=0 AND COALESCE(cp.suspended,0)=0 AND ${visibleTo("p")}
      ORDER BY c.created_at DESC,c.id DESC LIMIT ? OFFSET ?`,
    ).bind(user.uid, user.uid, user.uid, limit + 1, offset).all<any>()).results || [];
    return jsonResponse(page(rows.map(c => ({
      id: c.id, postId: c.post_id, body: c.body, createdAt: c.created_at,
      gameTitle: c.game_title, spoiler: !!c.spoiler,
    })), limit, offset));
  });
  add("GET", "/profiles/:uid/comments", async (request, env, ctx) => {
    const uid = decodeURIComponent(ctx.params.uid || "");
    const viewer = await authenticate(request, env);
    const who = viewer?.uid || "";
    const { limit, offset } = paging(ctx.url);
    const rows = (await env.DB.prepare(
      `SELECT c.id,c.post_id,c.body,c.created_at,p.game_title,p.spoiler
      FROM community_comments c JOIN community_posts p ON p.id=c.post_id
      LEFT JOIN community_profiles cp ON cp.uid=p.uid
      WHERE c.uid=? AND c.hidden=0 AND p.hidden=0 AND COALESCE(cp.suspended,0)=0 AND ${visibleTo("p")}
      ORDER BY c.created_at DESC,c.id DESC LIMIT ? OFFSET ?`,
    ).bind(uid, who, who, limit + 1, offset).all<any>()).results || [];
    return jsonResponse(page(rows.map(c => ({
      id: c.id, postId: c.post_id, body: c.body, createdAt: c.created_at,
      gameTitle: c.game_title, spoiler: !!c.spoiler,
    })), limit, offset));
  });
  add("POST", "/me/reviews/sync", async (request, env) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "review-sync", 30, 300);
    const bytes = await boundedBody(request, 512 * 1024);
    let body;
    try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch { throw new CommunityError("Invalid JSON body"); }
    if (!Array.isArray(body?.items) || body.items.length > 50)
      throw new CommunityError("Expected at most 50 reviews");
    const items = body.items.map((r: any) => ({
      gameKey: key(r.gameKey), title: text(r.title, 160, true),
      coverUrl: publicUrl(r.coverUrl), score: number(r.score, 1, 10),
      review: text(r.review, 4000), dropped: r.dropped === true ? 1 : 0,
      playtime: number(
        r.playtimeMinutes ?? 0,
        0,
        MAX_PLAYTIME_MINUTES,
        true,
      ),
      updatedAt: text(r.updatedAt, 40, true),
    }));
    if (items.some((r: any) => !Number.isFinite(Date.parse(r.updatedAt))))
      throw new CommunityError("Invalid review timestamp");
    await ensureProfile(env, user);
    const statements = items.flatMap((r: any) => [
      env.DB.prepare(`INSERT INTO ratings(id,uid,game_key,game_title,cover_url,score,review,dropped,playtime_minutes,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(uid,game_key) DO UPDATE SET
        game_title=excluded.game_title,cover_url=COALESCE(excluded.cover_url,ratings.cover_url),
        score=excluded.score,review=excluded.review,dropped=excluded.dropped,
        playtime_minutes=excluded.playtime_minutes,updated_at=excluded.updated_at
        WHERE julianday(excluded.updated_at)>=julianday(ratings.updated_at)`)
        .bind(`${user.uid}_${r.gameKey}`, user.uid, r.gameKey, r.title, r.coverUrl, r.score, r.review, r.dropped, r.playtime, new Date(r.updatedAt).toISOString()),
      env.DB.prepare(`INSERT INTO community_posts(id,uid,game_key,game_title,cover_url,kind,body,created_at,updated_at)
        SELECT ?,uid,game_key,game_title,cover_url,'review',review,created_at,updated_at
        FROM ratings WHERE uid=? AND game_key=?
        ON CONFLICT(uid,game_key) WHERE kind='review' DO UPDATE SET
          game_title=excluded.game_title,cover_url=COALESCE(excluded.cover_url,community_posts.cover_url),
          body=excluded.body,edited=1,updated_at=excluded.updated_at`)
        .bind(crypto.randomUUID(), user.uid, r.gameKey),
    ]);
    let migrated = 0;
    if (body.includeStoredScores === true) {
      const stored = (await env.DB.prepare(`SELECT l.game_key,l.title,l.cover_url,l.steam_id,l.user_score
        FROM user_library l WHERE l.uid=? AND l.is_deleted=0 AND l.user_score BETWEEN 1 AND 10
        AND NOT EXISTS (SELECT 1 FROM ratings r WHERE r.uid=l.uid AND r.game_key=
          CASE WHEN l.steam_id>0 THEN CAST(l.steam_id AS TEXT)
            WHEN l.game_key GLOB 's_[0-9]*' THEN SUBSTR(l.game_key,3) ELSE l.game_key END)`)
        .bind(user.uid).all<any>()).results || [];
      for (const row of stored) {
        const gameKey = key(row.steam_id && row.steam_id > 0 ? String(row.steam_id) : row.game_key);
        statements.push(env.DB.prepare(`INSERT INTO ratings(id,uid,game_key,game_title,cover_url,score,review,dropped,playtime_minutes,updated_at)
          VALUES (?,?,?,?,?,?, '',0,0,datetime('now')) ON CONFLICT(uid,game_key) DO NOTHING`)
          .bind(`${user.uid}_${gameKey}`, user.uid, gameKey, text(row.title,160,true), publicUrl(row.cover_url), Number(row.user_score)));
        statements.push(env.DB.prepare(`INSERT INTO community_posts(id,uid,game_key,game_title,cover_url,kind,body)
          SELECT ?,uid,game_key,game_title,cover_url,'review',review FROM ratings WHERE uid=? AND game_key=?
          ON CONFLICT(uid,game_key) WHERE kind='review' DO NOTHING`)
          .bind(crypto.randomUUID(), user.uid, gameKey));
      }
      migrated = stored.length;
    }
    if (statements.length) await env.DB.batch(statements);
    return jsonResponse({ success: true, synced: items.length, migrated });
  });
  add("GET", "/players", async (request, env, ctx) => {
    const uid = await viewer(request, env);
    const { limit, offset } = paging(ctx.url);
    const sort = ctx.url.searchParams.get("sort") || "completed";
    const includeTopGames = ctx.url.searchParams.get("includeTopGames") === "1";
    const orders: Record<string, string> = {
      completed: "completedGames DESC,recordedMinutes DESC",
      hours: "recordedMinutes DESC,completedGames DESC",
      games: "totalGames DESC,completedGames DESC",
    };
    const order = Object.hasOwn(orders, sort) ? orders[sort] : undefined;
    if (!order) throw new CommunityError("Invalid player sort");
    const totals = `SELECT uid,COUNT(*) AS totalGames,
      SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completedGames,
      SUM(MIN(playtime_minutes,${MAX_PLAYTIME_MINUTES})) AS totalMinutes,
      SUM(MIN(recorded_playtime_minutes,${MAX_PLAYTIME_MINUTES})) AS recordedMinutes
      FROM community_library WHERE uid IN (
        SELECT uid FROM community_profiles WHERE share_library=1 AND suspended=0
      ) GROUP BY uid`;
    const shared = ctx.executionCtx && await ensureRankingSnapshot(env.DB, "players", totals);
    const rows = (await env.DB.prepare(`
      WITH totals AS (${shared ? snapshotSql("players") : totals}),
      leaders AS MATERIALIZED (
        SELECT * FROM totals t WHERE ${visibleTo("t")}
        ORDER BY ${order},t.uid ASC LIMIT ? OFFSET ?
      )
      SELECT p.uid,p.nickname,p.bio,p.banner_game_url,
        COALESCE('/community/profile-presets/avatars/'||p.avatar_preset||'.svg',
          u.photo_url) AS avatar_url,l.totalGames,l.completedGames,l.totalMinutes,l.recordedMinutes
      FROM leaders l JOIN community_profiles p ON l.uid=p.uid
      LEFT JOIN users u ON u.uid=p.uid
      WHERE p.share_library=1 AND p.suspended=0
      ORDER BY ${order},p.uid ASC
    `).bind(uid, uid, limit + 1, offset).all<any>()).results || [];

    const topGamesByUid = new Map<string, any[]>();
    if (includeTopGames && rows.length > 0) {
      const uids = rows.slice(0, limit).map((r: any) => r.uid);
      const gRows = (await env.DB.prepare(`
        SELECT l.uid, l.game_key, l.title, l.steam_id,
          COALESCE(gc.cover_url, l.cover_url) AS cover_url,
          gc.banner_url AS banner_url,
          l.status, l.playtime_minutes, l.recorded_playtime_minutes
        FROM json_each(?) AS player
        CROSS JOIN community_library l ON l.rowid IN (
          SELECT g.rowid FROM community_library g
          WHERE g.uid = player.value AND ${notIdleSql("g")}
          ORDER BY g.playtime_minutes DESC, g.game_key LIMIT 3
        )
        LEFT JOIN game_covers gc ON gc.game_key = LOWER(l.game_key)
        ORDER BY l.playtime_minutes DESC, l.game_key
      `).bind(JSON.stringify(uids)).all<any>()).results || [];
      for (const g of gRows) {
        const list = topGamesByUid.get(g.uid) || [];
        if (list.length < 3) {
          list.push({
            gameKey: g.game_key,
            title: g.title,
            steamId: g.steam_id,
            coverUrl: publicUrl(g.cover_url),
            bannerUrl: publicUrl(g.banner_url),
            status: g.status,
            playtimeMinutes: clampPlaytimeMinutes(Number(g.playtime_minutes)),
            recordedPlaytimeMinutes: clampPlaytimeMinutes(
              Number(g.recorded_playtime_minutes),
            ),
          });
          topGamesByUid.set(g.uid, list);
        }
      }
    }

    const looks = await shopLooks(
      env,
      rows.map((r) => r.uid),
      true,
    );

    return jsonResponse(page(rows.map(r => {
      const avatar = communityAvatar(request, r.avatar_url, env);
      const topGames = includeTopGames ? (topGamesByUid.get(r.uid) || []) : undefined;
      const topBanner = topGames?.find((g) => g.bannerUrl || g.coverUrl);
      return {
        uid: r.uid, nickname: safeName(r.nickname),
        ...(avatar ? { avatarUrl: avatar } : {}),
        ...(looks.has(r.uid) ? { shopLook: looks.get(r.uid) } : {}),
        ...(includeTopGames ? {
          bio: r.bio || "",
          bannerUrl:
            publicUrl(r.banner_game_url) ||
            topBanner?.bannerUrl ||
            topBanner?.coverUrl ||
            null,
          topGames,
        } : {}),
        totalGames: Number(r.totalGames),
        completedGames: Number(r.completedGames), totalMinutes: Number(r.totalMinutes), recordedMinutes: Number(r.recordedMinutes) || 0,
      };
    }), limit, offset));
  });
  add("GET", "/players/monthly", async (request, env, ctx) => {
    const uid = await viewer(request, env);
    const { limit, offset } = paging(ctx.url);
    const month = ctx.url.searchParams.get("month") || currentRankingMonth();
    const includeTopGames = ctx.url.searchParams.get("includeTopGames") === "1";
    const result = await getMonthlyPlayerRankings(env, month, {
      limit,
      offset,
      includeTopGames,
      viewerUid: uid,
      request,
    });
    return jsonResponse(result);
  });
  add("GET", "/posts", async (r, e, c) => listPosts(r, e, c.url));
  add("GET", "/posts/:id", async (r, e, c) =>
    listPosts(r, e, c.url, text(c.params?.id, 100, true)),
  );
  add("GET", "/live", handleCommunityLive);
async function enrichNowPlayingBanners<
  T extends {
    gameKey: string;
    steamId?: number | null;
    coverUrl: string | null;
    bannerUrl?: string | null;
  },
  U extends {
    gameKey: string;
    steamId?: number | null;
    coverUrl: string | null;
    bannerUrl?: string | null;
  } = T,
>(
  env: Env,
  players: T[],
  recentPlayers: U[],
): Promise<{ players: T[]; recentPlayers: U[] }> {
  const combined: Array<T | U> = [...players, ...recentPlayers];
  if (combined.length === 0) return { players, recentPlayers };
  const missingKeys: string[] = [];
  const seenKeys = new Set<string>();
  for (const item of combined) {
    if (item.bannerUrl) continue;
    const rawKey = String(item.gameKey || "").trim();
    if (!rawKey) continue;
    const lowerKey = rawKey.toLowerCase();
    if (seenKeys.has(lowerKey)) continue;
    seenKeys.add(lowerKey);
    missingKeys.push(rawKey);
    if (missingKeys.length >= 50) break;
  }
  if (missingKeys.length === 0) return { players, recentPlayers };

  const placeholders = missingKeys.map(() => "?").join(",");
  const rows =
    (
      await env.DB.prepare(
        `SELECT game_key, cover_url, banner_url FROM game_covers WHERE game_key IN (${placeholders}) LIMIT 50`,
      )
        .bind(...missingKeys)
        .all<{
          game_key: string;
          cover_url?: string | null;
          banner_url?: string | null;
        }>()
    ).results || [];

  const byKey = new Map<
    string,
    { coverUrl: string | null; bannerUrl: string | null }
  >();
  for (const row of rows) {
    if (!row?.game_key) continue;
    byKey.set(row.game_key.toLowerCase(), {
      coverUrl: publicUrl(row.cover_url),
      bannerUrl: publicUrl(row.banner_url),
    });
  }

  const apply = <Item extends T | U>(list: Item[]): Item[] =>
    list.map((item) => {
      const hit = byKey.get(String(item.gameKey || "").trim().toLowerCase());
      const coverUrl = publicUrl(item.coverUrl) || hit?.coverUrl || null;
      const steamBanner = item.steamId
        ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${item.steamId}/header.jpg`
        : null;
      const bannerUrl =
        publicUrl(item.bannerUrl) || hit?.bannerUrl || steamBanner || null;
      if (
        coverUrl === (item.coverUrl ?? null) &&
        bannerUrl === (item.bannerUrl ?? null)
      ) {
        return item;
      }
      return {
        ...item,
        coverUrl,
        bannerUrl,
      };
    });

  return {
    players: apply(players),
    recentPlayers: apply(recentPlayers),
  };
}

async function enrichNowPlayingPlayersMetadata(
  env: Env,
  players: NowPlayingPlayer[],
): Promise<NowPlayingPlayer[]> {
  if (players.length === 0) return players;

  const gameKeys: string[] = [];
  const seenGameKeys = new Set<string>();
  const uids: string[] = [];
  const seenUids = new Set<string>();

  for (const player of players) {
    const rawKey = String(player.gameKey || "").trim();
    if (rawKey && gameKeys.length < 50) {
      const lowerKey = rawKey.toLowerCase();
      if (!seenGameKeys.has(lowerKey)) {
        seenGameKeys.add(lowerKey);
        gameKeys.push(rawKey);
      }
    }
    const rawUid = String(player.uid || "").trim();
    if (rawUid && uids.length < 200 && !seenUids.has(rawUid)) {
      seenUids.add(rawUid);
      uids.push(rawUid);
    }
  }

  const [metaResult, profileResult] = await Promise.all([
    gameKeys.length > 0
      ? env.DB.prepare(
          `SELECT game_key, classification FROM game_metadata WHERE game_key IN (${gameKeys.map(() => "?").join(",")}) LIMIT 50`,
        )
          .bind(...gameKeys)
          .all<{ game_key: string; classification?: string | null }>()
      : Promise.resolve({ results: [] as Array<{ game_key: string; classification?: string | null }> }),
    uids.length > 0
      ? env.DB.prepare(
          `SELECT uid, discord_id FROM community_profiles WHERE uid IN (SELECT value FROM json_each(?)) LIMIT 200`,
        )
          .bind(JSON.stringify(uids))
          .all<{ uid: string; discord_id?: string | null }>()
      : Promise.resolve({ results: [] as Array<{ uid: string; discord_id?: string | null }> }),
  ]);

  const metaByKey = new Map<string, GameClassification>();
  for (const row of metaResult.results || []) {
    if (!row?.game_key) continue;
    const normalized = normalizeGameClassification(row.classification);
    if (normalized) {
      metaByKey.set(row.game_key.toLowerCase(), normalized);
    }
  }

  const discordLinkedByUid = new Map<string, boolean>();
  for (const row of profileResult.results || []) {
    if (!row?.uid) continue;
    discordLinkedByUid.set(row.uid, Boolean(normalizeDiscordId(row.discord_id)));
  }

  return players.map((player) => {
    const metaClassification =
      metaByKey.get(String(player.gameKey || "").trim().toLowerCase()) ?? null;
    const existingClassification = normalizeGameClassification(
      player.classification,
    );
    const classification: GameClassification | null =
      metaClassification && metaClassification !== "unknown"
        ? metaClassification
        : existingClassification && existingClassification !== "unknown"
          ? existingClassification
          : metaClassification ?? existingClassification;
    const playMode = resolveNowPlayingPlayMode({
      gameKey: player.gameKey,
      title: player.title,
      steamId: player.steamId,
      classification,
    });
    const discordLinked = discordLinkedByUid.get(player.uid) ?? false;
    const {
      discordId: _omitDiscordId,
      discord_id: _omitRawDiscordId,
      ...safePlayer
    } = player as NowPlayingPlayer & { discordId?: unknown; discord_id?: unknown };
    return {
      ...safePlayer,
      ...(classification !== null ? { classification } : {}),
      playMode,
      discordLinked,
    };
  });
}

async function handleNowPlayingActivityAction(
  action: "invite" | "stream_request",
  request: Request,
  env: Env,
  ctx: { executionCtx?: any },
): Promise<Response> {
  const isInvite = action === "invite";
  const user = await requireUser(request, env);
  const limited = await checkRateLimit(
    env.ACCOUNT_WRITE_RATE_LIMITER,
    `now-playing-${action}:${user.uid}`,
  );
  if (limited) return limited;
  await rateLimit(
    env,
    user.uid,
    isInvite ? "now-playing-invite" : "stream-request",
    12,
    300,
  );

  const b = await jsonBody(request);
  const rawGameKey = key(b.gameKey);

  let note = "";
  if (b.note !== undefined && b.note !== null) {
    if (typeof b.note !== "string") {
      throw new CommunityError("Lời nhắn không hợp lệ.");
    }
    note = b.note.trim();
    if (note.length > 200) {
      throw new CommunityError("Lời nhắn tối đa 200 ký tự.");
    }
  }

  if (!Array.isArray(b.targetUids) || b.targetUids.length > 50) {
    throw new CommunityError("Danh sách người chơi không hợp lệ.");
  }
  const targetUids: string[] = [];
  const seenTargets = new Set<string>();
  for (const rawUid of b.targetUids) {
    if (typeof rawUid !== "string") {
      throw new CommunityError("Danh sách người chơi không hợp lệ.");
    }
    const cleanUid = rawUid.trim();
    if (
      !cleanUid ||
      cleanUid.length > 160 ||
      cleanUid === user.uid ||
      seenTargets.has(cleanUid)
    ) {
      continue;
    }
    seenTargets.add(cleanUid);
    targetUids.push(cleanUid);
  }
  if (targetUids.length === 0 || targetUids.length > 15) {
    throw new CommunityError("Chọn từ 1 đến 15 người chơi khác.");
  }

  const requestedTitle =
    typeof b.title === "string" ? text(b.title, 160, false) : "";
  const resolved = await resolveCanonicalGameIdentity(
    env,
    rawGameKey,
    null,
    null,
    { allowRemoteLookup: false },
  );
  const canonicalGameKey = resolved.gameKey;
  const canonicalKeyLower = canonicalGameKey.toLowerCase();
  const rawKeyLower = rawGameKey.toLowerCase();

  const snapshot = await getCommunityNowPlaying(env);
  const targetSet = new Set(targetUids);
  const liveMatches = snapshot.players.filter((player) => {
    if (!targetSet.has(player.uid)) return false;
    const playerKeyLower = String(player.gameKey || "").trim().toLowerCase();
    return (
      playerKeyLower === canonicalKeyLower || playerKeyLower === rawKeyLower
    );
  });

  if (liveMatches.length === 0) {
    throw new CommunityError(
      "Người chơi không còn trong trận hoặc đã thoát game.",
      409,
    );
  }

  const authoritativeGameKey = liveMatches[0].gameKey || canonicalGameKey;
  const gameTitle =
    String(liveMatches[0].title || "").trim() ||
    requestedTitle ||
    canonicalNonSteamGameTitle(canonicalGameKey, canonicalGameKey);
  const steamId =
    liveMatches.find((m) => typeof m.steamId === "number" && m.steamId > 0)
      ?.steamId ??
    resolved.steamId ??
    null;

  const metaRow = await env.DB.prepare(
    "SELECT classification FROM game_metadata WHERE game_key=? LIMIT 1",
  )
    .bind(canonicalGameKey)
    .first<{ classification?: string | null }>();
  const metaClassification = normalizeGameClassification(
    metaRow?.classification,
  );
  const liveClassification =
    liveMatches
      .map((p) => normalizeGameClassification(p.classification))
      .find((c) => c !== null && c !== "unknown") ?? null;
  const effectiveClassification =
    metaClassification && metaClassification !== "unknown"
      ? metaClassification
      : liveClassification ?? metaClassification;
  const playMode = resolveNowPlayingPlayMode({
    gameKey: authoritativeGameKey,
    title: gameTitle,
    steamId,
    classification: effectiveClassification,
  });

  if (isInvite && playMode !== "online") {
    throw new CommunityError(
      "Tính năng mời chơi chỉ áp dụng cho game online.",
      400,
    );
  }
  if (!isInvite && playMode !== "offline") {
    throw new CommunityError(
      "Yêu cầu stream chỉ áp dụng cho game offline.",
      400,
    );
  }

  const liveUids = liveMatches.map((m) => m.uid);
  const placeholders = liveUids.map(() => "?").join(",");
  const [blockResult, profileResult] = await Promise.all([
    env.DB.prepare(
      `SELECT uid, blocked_uid FROM community_blocks
       WHERE (uid=? AND blocked_uid IN (${placeholders}))
          OR (blocked_uid=? AND uid IN (${placeholders}))`,
    )
      .bind(user.uid, ...liveUids, user.uid, ...liveUids)
      .all<{ uid: string; blocked_uid: string }>(),
    env.DB.prepare(
      `SELECT uid, nickname, suspended, discord_id FROM community_profiles
       WHERE uid IN (${placeholders})`,
    )
      .bind(...liveUids)
      .all<{
        uid: string;
        nickname?: string | null;
        suspended?: number | null;
        discord_id?: string | null;
      }>(),
  ]);

  const blockedSet = new Set<string>();
  for (const row of blockResult.results || []) {
    blockedSet.add(row.uid === user.uid ? row.blocked_uid : row.uid);
  }
  const targetProfiles = new Map<
    string,
    { nickname?: string | null; suspended?: number | null; discord_id?: string | null }
  >();
  for (const row of profileResult.results || []) {
    if (row?.uid) targetProfiles.set(row.uid, row);
  }

  const eligibleTargets = liveMatches
    .filter((match) => {
      if (blockedSet.has(match.uid)) return false;
      const profile = targetProfiles.get(match.uid);
      if (profile?.suspended) return false;
      return true;
    })
    .map((match) => {
      const profile = targetProfiles.get(match.uid);
      return {
        uid: match.uid,
        nickname: safeName(profile?.nickname || match.nickname),
        discordId: normalizeDiscordId(profile?.discord_id),
      };
    });

  if (eligibleTargets.length === 0) {
    throw new CommunityError(
      "Không thể gửi thông báo tới người chơi đã chọn.",
      403,
    );
  }

  await rateLimit(
    env,
    `${user.uid}:${canonicalKeyLower}`,
    isInvite ? "now-playing-invite-cd" : "stream-request-cd",
    1,
    30,
  );

  const kind = isInvite ? "game_invite" : "stream_request";
  if (env.DISCORD_ENABLED !== "true")
    return sendActivityMessages(env, user.uid, eligibleTargets, kind, gameTitle, note);
  const postPrefix = isInvite ? "invite:" : "stream:";
  const payloadJson = JSON.stringify({
    ...(steamId ? { steamId } : {}),
    ...(note ? { note } : {}),
  });

  await env.DB.batch(
    eligibleTargets.map((target) => {
      const notifId = crypto.randomUUID();
      return env.DB.prepare(
        `INSERT INTO community_notifications(id, uid, actor_uid, post_id, kind, game_key, game_title, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        notifId,
        target.uid,
        user.uid,
        `${postPrefix}${notifId}`,
        kind,
        canonicalGameKey,
        gameTitle,
        payloadJson,
      );
    }),
  );

  if (env.COMMUNITY_LIVE) {
    const pings = Promise.all(
      eligibleTargets.map((target) =>
        broadcastCommunityNotify(env, target.uid, {
          kind,
          gameKey: canonicalGameKey,
          gameTitle,
        }),
      ),
    );
    if (ctx.executionCtx?.waitUntil) ctx.executionCtx.waitUntil(pings);
    else await pings;
  }

  const [senderProfile, senderUser] = await discordSender(env, user.uid);
  const senderDiscordId = normalizeDiscordId(senderProfile?.discord_id);
  const senderNickname = safeName(
    senderProfile?.nickname || senderUser?.display_name || user.displayName,
  );
  const publicOrigin = getPublicOrigin(request, env).replace(/\/+$/, "");
  const toAbsoluteAssetUrl = (raw: string | null | undefined): string | null => {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("/")) return `${publicOrigin}${trimmed}`;
    return trimmed;
  };
  const primaryMatch = liveMatches[0];
  const enrichedMedia =
    primaryMatch.bannerUrl && primaryMatch.coverUrl
      ? primaryMatch
      : (await enrichNowPlayingBanners(env, [primaryMatch], [])).players[0] ||
        primaryMatch;
  const webhookInput = {
    gameTitle,
    gameKey: canonicalGameKey,
    steamId,
    coverUrl: toAbsoluteAssetUrl(enrichedMedia?.coverUrl),
    bannerUrl: toAbsoluteAssetUrl(enrichedMedia?.bannerUrl),
    brandIconUrl: `${publicOrigin}/community/brand-icon.png`,
    communityUrl: `${publicOrigin}/community/`,
    sender: {
      uid: user.uid,
      nickname: senderNickname,
      discordId: senderDiscordId,
      avatarUrl: toAbsoluteAssetUrl(senderUser?.photo_url),
    },
    recipients: eligibleTargets.map((target) => ({
      uid: target.uid,
      nickname: target.nickname,
      discordId: target.discordId,
    })),
    note: note || null,
  };
  const webhookResult = await deliverDiscordActivity(
    env,
    isInvite ? "invite" : "stream_request",
    webhookInput,
  );

  const targetResultUids = eligibleTargets.map((t) => t.uid);
  if (isInvite) {
    return jsonResponse({
      ok: true,
      invitedCount: targetResultUids.length,
      targetUids: targetResultUids,
      discordSent: webhookResult.ok,
      webhookStatus: webhookResult.status,
    });
  }
  return jsonResponse({
    ok: true,
    requestedCount: targetResultUids.length,
    targetUids: targetResultUids,
    discordSent: webhookResult.ok,
    webhookStatus: webhookResult.status,
  });
}

  add("GET", "/now-playing", async (request, env) => {
    const snapshot = await getCommunityNowPlaying(env);
    const rawRecent = Array.isArray(snapshot.recentPlayers)
      ? snapshot.recentPlayers
      : [];
    if (snapshot.players.length === 0 && rawRecent.length === 0) {
      return jsonResponse(snapshot, 200, { "Cache-Control": "no-store" });
    }
    const uid = await viewer(request, env);
    let visiblePlayers = snapshot.players;
    let visibleRecent = rawRecent;
    if (uid) {
      const blockRows =
        (
          await env.DB.prepare(
            "SELECT uid, blocked_uid FROM community_blocks WHERE uid=? OR blocked_uid=?",
          )
            .bind(uid, uid)
            .all<{ uid: string; blocked_uid: string }>()
        ).results || [];
      if (blockRows.length > 0) {
        const blockedUids = new Set<string>();
        for (const row of blockRows) {
          blockedUids.add(row.uid === uid ? row.blocked_uid : row.uid);
        }
        visiblePlayers = snapshot.players.filter(
          (player) => !blockedUids.has(player.uid),
        );
        visibleRecent = rawRecent.filter(
          (player) => !blockedUids.has(player.uid),
        );
      }
    }
    const enrichedBanners = await enrichNowPlayingBanners(
      env,
      visiblePlayers,
      visibleRecent,
    );
    const enrichedPlayers = await enrichNowPlayingPlayersMetadata(
      env,
      enrichedBanners.players,
    );
    const normalizedSnapshot = normalizeNowPlayingSnapshotEntries(
      enrichedPlayers,
      enrichedBanners.recentPlayers,
    );
    const totalGames = new Set(
      normalizedSnapshot.players.map((player) => player.gameKey.toLowerCase()),
    ).size;
    let responsePlayers: any[] = normalizedSnapshot.players;
    let responseRecent: any[] = normalizedSnapshot.recentPlayers;
    if (!uid) {
      const publicIds = new Map<string, string>();
      const redact = async (player: any) => {
        const { uid: _omitUid, discordLinked: _omitDiscordLinked, ...rest } = player;
        if (!publicIds.has(player.uid)) {
          publicIds.set(player.uid, await publicUserId(player.uid, env));
        }
        return { ...rest, publicId: publicIds.get(player.uid) };
      };
      responsePlayers = await Promise.all(normalizedSnapshot.players.map(redact));
      responseRecent = await Promise.all(normalizedSnapshot.recentPlayers.map(redact));
    }
    return jsonResponse(
      {
        type: "now-playing",
        players: responsePlayers,
        recentPlayers: responseRecent,
        totalPlayers: responsePlayers.length,
        totalGames,
      },
      200,
      { "Cache-Control": "no-store" },
    );
  });
  add("PUT", "/now-playing", async (request, env) => {
    const user = await requireUser(request, env);
    const limited = await checkRateLimit(
      env.ACCOUNT_WRITE_RATE_LIMITER,
      `now-playing:${user.uid}`,
    );
    if (limited) return limited;

    const b = await jsonBody(request, 4096);
    if (b.playing !== true) {
      await clearCommunityNowPlaying(env, user.uid);
      return jsonResponse({ ok: true, playing: false });
    }

    const title = text(b.title, 160, true);
    const rawGameKey =
      b.gameKey != null && String(b.gameKey).trim() !== ""
        ? key(b.gameKey)
        : canonicalNonSteamGameKeyFromTitle(title);
    const steamId =
      typeof b.steamId === "number" &&
      Number.isInteger(b.steamId) &&
      b.steamId > 0 &&
      b.steamId < 2147483647
        ? b.steamId
        : null;

    if (isNonGameEntry({ title, gameKey: rawGameKey, steamId })) {
      await clearCommunityNowPlaying(env, user.uid);
      return jsonResponse({ ok: true, playing: false, filtered: true });
    }

    const resolved = await resolveCanonicalGameIdentity(
      env,
      rawGameKey,
      title,
      steamId,
      { allowRemoteLookup: false },
    );
    if (await isBlockedGameKey(env, rawGameKey, resolved.gameKey)) {
      await clearCommunityNowPlaying(env, user.uid);
      return jsonResponse({ ok: true, playing: false, filtered: true });
    }
    const displayTitle = canonicalNonSteamGameTitle(resolved.gameKey, title);
    const directCover = publicUrl(b.coverUrl);
    const directBanner = publicUrl(b.bannerUrl);
    const clientClassification = normalizeGameClassification(b.classification);

    const [profileRow, userRow, looksMap, coverRow, metadataRow] = await Promise.all([
      env.DB.prepare(
        "SELECT nickname, avatar_preset, discord_id FROM community_profiles WHERE uid=? LIMIT 1",
      )
        .bind(user.uid)
        .first<{ nickname?: string | null; avatar_preset?: string | null; discord_id?: string | null }>(),
      env.DB.prepare(
        "SELECT display_name, photo_url FROM users WHERE uid=? LIMIT 1",
      )
        .bind(user.uid)
        .first<{ display_name?: string | null; photo_url?: string | null }>(),
      shopLooks(env, [user.uid], false),
      directCover && directBanner
        ? Promise.resolve(null)
        : env.DB.prepare(
            "SELECT cover_url, banner_url FROM game_covers WHERE LOWER(game_key)=LOWER(?) OR (? IS NOT NULL AND steam_id=?) LIMIT 1",
          )
            .bind(resolved.gameKey, resolved.steamId, resolved.steamId)
            .first<{ cover_url?: string | null; banner_url?: string | null }>(),
      env.DB.prepare(
        "SELECT classification FROM game_metadata WHERE game_key=? LIMIT 1",
      )
        .bind(resolved.gameKey)
        .first<{ classification?: string | null }>(),
    ]);

    const libRow =
      !directBanner && !publicUrl(coverRow?.banner_url)
        ? await env.DB.prepare(
            "SELECT cover_url, banner_url FROM user_library WHERE uid=? AND game_key=? LIMIT 1",
          )
            .bind(user.uid, resolved.gameKey)
            .first<{ cover_url?: string | null; banner_url?: string | null }>()
        : null;

    let coverUrl =
      directCover || publicUrl(coverRow?.cover_url) || publicUrl(libRow?.cover_url);
    let bannerUrl =
      directBanner || publicUrl(coverRow?.banner_url) || publicUrl(libRow?.banner_url);
    if (!coverUrl && resolved.steamId) {
      coverUrl = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${resolved.steamId}/header.jpg`;
    }
    if (!bannerUrl && resolved.steamId) {
      bannerUrl = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${resolved.steamId}/header.jpg`;
    }

    const nowMs = Date.now();
    let startedAt = new Date(nowMs).toISOString();
    if (typeof b.startedAt === "string") {
      const parsed = Date.parse(b.startedAt);
      if (
        Number.isFinite(parsed) &&
        parsed <= nowMs + 5 * 60 * 1000 &&
        nowMs - parsed <= 24 * 60 * 60 * 1000
      ) {
        startedAt = new Date(parsed).toISOString();
      }
    }

    const metaClassification = normalizeGameClassification(metadataRow?.classification);
    const resolvedClassification: GameClassification | null =
      metaClassification && metaClassification !== "unknown"
        ? metaClassification
        : clientClassification && clientClassification !== "unknown"
          ? clientClassification
          : metaClassification ?? clientClassification;
    const playMode = resolveNowPlayingPlayMode({
      gameKey: resolved.gameKey,
      title: displayTitle,
      steamId: resolved.steamId,
      classification: resolvedClassification,
    });
    const discordLinked = Boolean(normalizeDiscordId(profileRow?.discord_id));

    const shopLook = looksMap.get(user.uid);
    const presetAvatarPath = profileRow?.avatar_preset
      ? `/community/profile-presets/avatars/${profileRow.avatar_preset}.svg`
      : null;
    const player: NowPlayingPlayer = {
      uid: user.uid,
      nickname: safeName(
        profileRow?.nickname || userRow?.display_name || user.displayName,
      ),
      avatarUrl:
        communityAvatar(request, presetAvatarPath, env) ||
        publicUrl(userRow?.photo_url) ||
        null,
      ...(shopLook ? { shopLook } : {}),
      gameKey: resolved.gameKey,
      title: displayTitle,
      steamId: resolved.steamId,
      coverUrl: coverUrl || null,
      bannerUrl: bannerUrl || null,
      ...(resolvedClassification !== null
        ? { classification: resolvedClassification }
        : {}),
      playMode,
      discordLinked,
      startedAt,
      updatedAt: nowMs,
    };

    await updateCommunityNowPlaying(env, player, { exeName: b.exeName, appVersion: b.appVersion });
    return jsonResponse({
      ok: true,
      playing: true,
      gameKey: resolved.gameKey,
    });
  });
  add("POST", "/now-playing/invite", async (request, env, ctx) =>
    handleNowPlayingActivityAction("invite", request, env, ctx),
  );
  add("POST", "/now-playing/stream-request", async (request, env, ctx) =>
    handleNowPlayingActivityAction("stream_request", request, env, ctx),
  );
  add("GET", "/invite/suggestions", async (request, env, ctx) => {
    const user = await requireUser(request, env);
    const rawGameKey = (ctx.url.searchParams.get("gameKey") || "")
      .trim()
      .slice(0, 120);
    const rawQuery = (ctx.url.searchParams.get("q") || "")
      .trim()
      .slice(0, 60)
      .toLowerCase();
    const parsedLimit = Number(ctx.url.searchParams.get("limit") || 20);
    const limit = Number.isFinite(parsedLimit)
      ? Math.max(1, Math.min(30, Math.floor(parsedLimit)))
      : 20;

    const snapshot = await getCommunityNowPlaying(env);
    const liveByUid = new Map<string, NowPlayingPlayer>();
    for (const player of snapshot.players) {
      if (player?.uid) liveByUid.set(player.uid, player);
    }

    const blockRows =
      (
        await env.DB.prepare(
          "SELECT uid, blocked_uid FROM community_blocks WHERE uid=? OR blocked_uid=?",
        )
          .bind(user.uid, user.uid)
          .all<{ uid: string; blocked_uid: string }>()
      ).results || [];
    const blockedSet = new Set<string>();
    for (const row of blockRows) {
      blockedSet.add(row.uid === user.uid ? row.blocked_uid : row.uid);
    }

    let canonicalGameKey: string | null = null;
    if (rawGameKey) {
      const resolved = await resolveCanonicalGameIdentity(
        env,
        rawGameKey,
        null,
        null,
        { allowRemoteLookup: false },
      );
      canonicalGameKey = resolved.gameKey || rawGameKey;
    }

    const toSuggestedPlayer = (
      row: {
        uid: string;
        nickname?: string | null;
        avatar_preset?: string | null;
        discord_id?: string | null;
        default_avatar_url?: string | null;
        playtime_minutes?: number | null;
      },
      includePlaytime = false,
    ) => {
      const presetAvatarPath = row.avatar_preset
        ? `/community/profile-presets/avatars/${row.avatar_preset}.svg`
        : null;
      const live = liveByUid.get(row.uid);
      return {
        uid: String(row.uid),
        nickname: safeName(row.nickname),
        avatarUrl:
          communityAvatar(request, presetAvatarPath, env) ||
          publicUrl(row.default_avatar_url) ||
          null,
        discordLinked: Boolean(normalizeDiscordId(row.discord_id)),
        ...(includePlaytime
          ? { playtimeMinutes: clampPlaytimeMinutes(row.playtime_minutes ?? 0) }
          : {}),
        isPlaying: Boolean(live),
        playingGameTitle: live?.title || null,
      };
    };

    const matchedPlayers: Array<ReturnType<typeof toSuggestedPlayer>> = [];
    const matchedUidSet = new Set<string>();
    const likePattern = rawQuery ? `%${rawQuery}%` : null;

    if (canonicalGameKey) {
      const matchKeys = Array.from(
        new Set([canonicalGameKey, rawGameKey].filter(Boolean)),
      );
      const keyPlaceholders = matchKeys.map(() => "?").join(",");
      const qFilter = likePattern
        ? "AND LOWER(COALESCE(cp.nickname, '')) LIKE ?"
        : "";
      const matchedBinds: unknown[] = [
        ...matchKeys,
        user.uid,
        ...(likePattern ? [likePattern] : []),
        Math.min(50, limit + blockedSet.size + 5),
      ];
      const matchedRows =
        (
          await env.DB.prepare(
            `SELECT cp.uid,
                    cp.nickname,
                    cp.avatar_preset,
                    cp.discord_id,
                    u.photo_url AS default_avatar_url,
                    MAX(cl.playtime_minutes) AS playtime_minutes
             FROM community_library cl
             INNER JOIN community_profiles cp ON cp.uid = cl.uid
             LEFT JOIN users u ON u.uid = cl.uid
             WHERE cl.game_key IN (${keyPlaceholders})
               AND cp.uid <> ?
               AND COALESCE(cp.suspended, 0) = 0
               ${qFilter}
             GROUP BY cp.uid
             ORDER BY playtime_minutes DESC
             LIMIT ?`,
          )
            .bind(...matchedBinds)
            .all<any>()
        ).results || [];

      for (const row of matchedRows) {
        if (!row?.uid || blockedSet.has(row.uid)) continue;
        matchedUidSet.add(row.uid);
        matchedPlayers.push(toSuggestedPlayer(row, true));
        if (matchedPlayers.length >= limit) break;
      }

      matchedPlayers.sort((a, b) => {
        const liveDiff = (b.isPlaying ? 1 : 0) - (a.isPlaying ? 1 : 0);
        if (liveDiff !== 0) return liveDiff;
        return (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0);
      });
    }

    const qOtherFilter = likePattern
      ? "AND LOWER(COALESCE(cp.nickname, '')) LIKE ?"
      : "";
    const otherBinds: unknown[] = [
      user.uid,
      ...(likePattern ? [likePattern] : []),
      Math.min(60, limit + matchedUidSet.size + blockedSet.size + 10),
    ];
    const otherRows =
      (
        await env.DB.prepare(
          `SELECT cp.uid,
                  cp.nickname,
                  cp.avatar_preset,
                  cp.discord_id,
                  u.photo_url AS default_avatar_url
           FROM community_profiles cp
           LEFT JOIN users u ON u.uid = cp.uid
           WHERE cp.uid <> ?
             AND COALESCE(cp.suspended, 0) = 0
             ${qOtherFilter}
           ORDER BY COALESCE(u.is_online, 0) DESC, u.last_active_at DESC, cp.updated_at DESC
           LIMIT ?`,
        )
          .bind(...otherBinds)
          .all<any>()
      ).results || [];

    const otherPlayers: Array<ReturnType<typeof toSuggestedPlayer>> = [];
    for (const row of otherRows) {
      if (!row?.uid || blockedSet.has(row.uid) || matchedUidSet.has(row.uid)) {
        continue;
      }
      otherPlayers.push(toSuggestedPlayer(row, false));
      if (otherPlayers.length >= limit) break;
    }

    return jsonResponse(
      {
        gameKey: canonicalGameKey,
        matchedPlayers,
        otherPlayers,
      },
      200,
      { "Cache-Control": "no-store" },
    );
  });
  add("POST", "/invites/send", async (request, env, ctx) => {
    const user = await requireUser(request, env);
    const limited = await checkRateLimit(
      env.ACCOUNT_WRITE_RATE_LIMITER,
      `community-invite-send:${user.uid}`,
    );
    if (limited) return limited;

    const b = await jsonBody(request);
    const broadcastAll = b.broadcastAll === true;
    if (broadcastAll && env.DISCORD_ENABLED !== "true")
      throw new CommunityError("Hãy chọn người nhận lời mời.", 400);

    let note = "";
    if (b.note !== undefined && b.note !== null) {
      if (typeof b.note !== "string") {
        throw new CommunityError("Lời nhắn không hợp lệ.");
      }
      note = b.note.trim();
      if (note.length > 200) {
        throw new CommunityError("Lời nhắn tối đa 200 ký tự.");
      }
    }

    const requestedTitle =
      typeof b.title === "string" ? text(b.title, 160, false) : "";
    const rawGameKey =
      b.gameKey != null && String(b.gameKey).trim() !== ""
        ? key(b.gameKey)
        : requestedTitle
          ? canonicalNonSteamGameKeyFromTitle(requestedTitle)
          : "";
    if (!rawGameKey) {
      throw new CommunityError("Vui lòng chọn game muốn mời chơi.");
    }

    const inputSteamId =
      typeof b.steamId === "number" &&
      Number.isInteger(b.steamId) &&
      b.steamId > 0 &&
      b.steamId < 2147483647
        ? b.steamId
        : null;

    const resolved = await resolveCanonicalGameIdentity(
      env,
      rawGameKey,
      requestedTitle || null,
      inputSteamId,
      { allowRemoteLookup: false },
    );
    const canonicalGameKey = resolved.gameKey || rawGameKey;
    const canonicalKeyLower = canonicalGameKey.toLowerCase();

    if (broadcastAll) {
      await rateLimit(env, user.uid, "broadcast-invite-cd", 1, 120);
      await rateLimit(env, "global", "broadcast-invite-global", 5, 300);
    } else {
      await rateLimit(env, user.uid, "direct-invite", 12, 300);
      await rateLimit(
        env,
        `${user.uid}:${canonicalKeyLower}`,
        "direct-invite-cd",
        1,
        30,
      );
    }

    const coverRow = await env.DB.prepare(
        `SELECT title, steam_id, cover_url, banner_url
         FROM game_covers
         WHERE game_key IN (?, ?) OR (? IS NOT NULL AND steam_id = ?)
         LIMIT 1`,
      )
        .bind(
          canonicalGameKey,
          rawGameKey,
          inputSteamId ?? resolved.steamId,
          inputSteamId ?? resolved.steamId,
        )
        .first<{
          title?: string | null;
          steam_id?: number | null;
          cover_url?: string | null;
          banner_url?: string | null;
        }>();

    const effectiveSteamId =
      inputSteamId ?? coverRow?.steam_id ?? resolved.steamId ?? null;
    const gameTitle =
      requestedTitle ||
      String(coverRow?.title || "").trim() ||
      canonicalNonSteamGameTitle(canonicalGameKey, canonicalGameKey);
    const coverUrl =
      publicUrl(b.coverUrl) ||
      publicUrl(coverRow?.cover_url) ||
      (effectiveSteamId
        ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${effectiveSteamId}/header.jpg`
        : null);
    const bannerUrl =
      publicUrl(b.bannerUrl) ||
      publicUrl(coverRow?.banner_url) ||
      (effectiveSteamId
        ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${effectiveSteamId}/header.jpg`
        : null);

    let eligibleTargets: Array<{
      uid: string;
      nickname: string;
      discordId: string | null;
    }> = [];

    if (!broadcastAll) {
      if (!Array.isArray(b.targetUids) || b.targetUids.length > 50) {
        throw new CommunityError("Danh sách người chơi không hợp lệ.");
      }
      const targetUids: string[] = [];
      const seenTargets = new Set<string>();
      for (const rawUid of b.targetUids) {
        if (typeof rawUid !== "string") {
          throw new CommunityError("Danh sách người chơi không hợp lệ.");
        }
        const cleanUid = rawUid.trim();
        if (
          !cleanUid ||
          cleanUid.length > 160 ||
          cleanUid === user.uid ||
          seenTargets.has(cleanUid)
        ) {
          continue;
        }
        seenTargets.add(cleanUid);
        targetUids.push(cleanUid);
      }
      if (targetUids.length === 0 || targetUids.length > 15) {
        throw new CommunityError("Chọn từ 1 đến 15 người chơi khác.");
      }

      const placeholders = targetUids.map(() => "?").join(",");
      const [blockResult, profileResult] = await Promise.all([
        env.DB.prepare(
          `SELECT uid, blocked_uid FROM community_blocks
           WHERE (uid=? AND blocked_uid IN (${placeholders}))
              OR (blocked_uid=? AND uid IN (${placeholders}))`,
        )
          .bind(user.uid, ...targetUids, user.uid, ...targetUids)
          .all<{ uid: string; blocked_uid: string }>(),
        env.DB.prepare(
          `SELECT uid, nickname, suspended, discord_id
           FROM community_profiles
           WHERE uid IN (${placeholders})`,
        )
          .bind(...targetUids)
          .all<{
            uid: string;
            nickname?: string | null;
            suspended?: number | null;
            discord_id?: string | null;
          }>(),
      ]);

      const blockedSet = new Set<string>();
      for (const row of blockResult.results || []) {
        blockedSet.add(row.uid === user.uid ? row.blocked_uid : row.uid);
      }
      const targetProfiles = new Map<
        string,
        {
          nickname?: string | null;
          suspended?: number | null;
          discord_id?: string | null;
        }
      >();
      for (const row of profileResult.results || []) {
        if (row?.uid) targetProfiles.set(row.uid, row);
      }

      eligibleTargets = targetUids
        .filter((uid) => {
          if (blockedSet.has(uid)) return false;
          const profile = targetProfiles.get(uid);
          if (!profile || profile.suspended) return false;
          return true;
        })
        .map((uid) => {
          const profile = targetProfiles.get(uid)!;
          return {
            uid,
            nickname: safeName(profile.nickname),
            discordId: normalizeDiscordId(profile.discord_id),
          };
        });

      if (eligibleTargets.length === 0) {
        throw new CommunityError(
          "Không thể gửi lời mời tới người chơi đã chọn.",
          403,
        );
      }
    } else {
      // Mời tổng (@everyone) chỉ gửi lên kênh Discord để tránh làm phiền hàng loạt
      // trong mục Thông báo app và toast Windows khi người dùng không bị tag đích danh.
      eligibleTargets = [];
    }

    if (env.DISCORD_ENABLED !== "true")
      return sendActivityMessages(env, user.uid, eligibleTargets, "game_invite", gameTitle, note);
    const payloadJson = JSON.stringify({
      ...(effectiveSteamId ? { steamId: effectiveSteamId } : {}),
      ...(note ? { note } : {}),
      ...(broadcastAll ? { broadcastAll: true } : {}),
    });

    if (eligibleTargets.length > 0) {
      await env.DB.batch(
        eligibleTargets.map((target) => {
          const notifId = crypto.randomUUID();
          return env.DB.prepare(
            `INSERT INTO community_notifications(id, uid, actor_uid, post_id, kind, game_key, game_title, payload_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            notifId,
            target.uid,
            user.uid,
            `invite:${notifId}`,
            "game_invite",
            canonicalGameKey,
            gameTitle,
            payloadJson,
          );
        }),
      );

      if (env.COMMUNITY_LIVE) {
        const pings = Promise.all(
          eligibleTargets.map((target) =>
            broadcastCommunityNotify(env, target.uid, {
              kind: "game_invite",
              gameKey: canonicalGameKey,
              gameTitle,
            }),
          ),
        );
        if (ctx.executionCtx?.waitUntil) ctx.executionCtx.waitUntil(pings);
        else await pings;
      }
    }

    const [senderProfile, senderUser] = await discordSender(env, user.uid);
    const senderNickname = safeName(
      senderProfile?.nickname || senderUser?.display_name || user.displayName,
    );
    const senderDiscordId = normalizeDiscordId(senderProfile?.discord_id);
    const publicOrigin = getPublicOrigin(request, env).replace(/\/+$/, "");
    const toAbsoluteAssetUrl = (
      raw: string | null | undefined,
    ): string | null => {
      const trimmed = String(raw || "").trim();
      if (!trimmed) return null;
      if (trimmed.startsWith("/")) return `${publicOrigin}${trimmed}`;
      return trimmed;
    };

    const webhookResult = await deliverDiscordActivity(
      env,
      "invite",
      {
        gameTitle,
        gameKey: canonicalGameKey,
        steamId: effectiveSteamId,
        coverUrl: toAbsoluteAssetUrl(coverUrl),
        bannerUrl: toAbsoluteAssetUrl(bannerUrl),
        brandIconUrl: `${publicOrigin}/community/brand-icon.png`,
        communityUrl: `${publicOrigin}/community/`,
        broadcastAll,
        sender: {
          uid: user.uid,
          nickname: senderNickname,
          discordId: senderDiscordId,
          avatarUrl: toAbsoluteAssetUrl(senderUser?.photo_url),
        },
        recipients: eligibleTargets.map((target) => ({
          uid: target.uid,
          nickname: target.nickname,
          discordId: target.discordId,
        })),
        note: note || null,
      },
      { broadcastAll },
    );

    const targetResultUids = eligibleTargets.map((t) => t.uid);
    return jsonResponse({
      ok: true,
      broadcastAll,
      invitedCount: targetResultUids.length,
      targetUids: targetResultUids,
      discordSent: webhookResult.ok,
      webhookStatus: webhookResult.status,
    });
  });
  add("DELETE", "/now-playing", async (request, env) => {
    const user = await authenticate(request, env);
    if (!user) throw new CommunityError("Sign in to continue", 401);
    await clearCommunityNowPlaying(env, user.uid);
    return jsonResponse({ ok: true, playing: false });
  });
  add("POST", "/posts", async (request, env, ctx) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "post", 5, 300);
    await ensureProfile(env, user);
    const b = await jsonBody(request);
    const rawGameKey =
      b.gameKey == null || String(b.gameKey).trim() === ""
        ? ""
        : key(b.gameKey);
    const title = rawGameKey ? text(b.title, 160, true) : "";
    const body = text(b.body, 4000, true);
    const resolved = rawGameKey
      ? await resolveCanonicalGameIdentity(
          env,
          rawGameKey,
          title,
          typeof b.steamId === "number" ? b.steamId : null,
        )
      : { gameKey: "", steamId: null };
    const gameKey = resolved.gameKey;
    if (!["photo", "thought", "question", "completed"].includes(b.kind))
      throw new CommunityError("Invalid post kind");
    if (b.imageKeys != null && !Array.isArray(b.imageKeys))
      throw new CommunityError("Image keys must be an array");
    const imageKeys: string[] = Array.isArray(b.imageKeys)
      ? b.imageKeys.map((value: unknown) => text(value, 100, true))
      : [];
    if (imageKeys.length > 5 || new Set(imageKeys).size !== imageKeys.length)
      throw new CommunityError("Select at most five distinct images");
    const uploadsSql = `SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes
      FROM community_images WHERE uid=? AND post_id IS NULL
      AND key IN (${imageKeys.map(() => "?").join(",") || "NULL"})`;
    if (imageKeys.length) {
      const uploads = await env.DB.prepare(uploadsSql)
        .bind(user.uid, ...imageKeys)
        .first<{ n: number; bytes: number }>();
      if (uploads?.n !== imageKeys.length)
        throw new CommunityError("Image is not an unattached upload owned by you", 403);
      if (uploads.bytes > MAX_POST_IMAGE_BYTES)
        throw new CommunityError("Images must total at most 600 KiB per post", 413);
    }
    const id = crypto.randomUUID();
    // Recheck the same server-side sizes and ownership atomically with attachment.
    const stmts = [
      env.DB.prepare(
        `INSERT INTO community_posts(id,uid,game_key,game_title,steam_id,cover_url,kind,body,spoiler)
         SELECT ?,?,?,?,?,?,?,?,? FROM (${uploadsSql}) WHERE n=? AND bytes<=?`,
      ).bind(
        id,
        user.uid,
        gameKey,
        title,
        rawGameKey && b.steamId != null
          ? number(b.steamId, 1, 2147483646, true)
          : null,
        rawGameKey ? publicUrl(b.coverUrl) : null,
        b.kind,
        body,
        b.spoiler === true ? 1 : 0,
        user.uid,
        ...imageKeys,
        imageKeys.length,
        MAX_POST_IMAGE_BYTES,
      ),
    ];
    for (const imageKey of imageKeys) {
      stmts.push(
        env.DB.prepare(
          `UPDATE community_images SET post_id=? WHERE key=? AND uid=? AND post_id IS NULL AND EXISTS(SELECT 1 FROM community_posts WHERE id=?)`,
        ).bind(id, imageKey, user.uid, id),
      );
    }
    stmts.push(env.DB.prepare(
      `INSERT INTO community_notifications(id,uid,actor_uid,post_id,kind)
       SELECT lower(hex(randomblob(16))),u.uid,p.uid,p.id,'new_post'
       FROM community_posts p JOIN users u ON u.uid!=p.uid
       LEFT JOIN community_profiles cp ON cp.uid=u.uid
       WHERE p.id=? AND COALESCE(cp.suspended,0)=0
         AND NOT EXISTS(SELECT 1 FROM community_blocks b WHERE
           (b.uid=u.uid AND b.blocked_uid=p.uid) OR (b.uid=p.uid AND b.blocked_uid=u.uid))
       LIMIT ?`,
    ).bind(id, isAdminUser(user, env) ? -1 : 500));
    const result = await env.DB.batch(stmts);
    // Cloudflare D1 meta.changes includes rows written by AFTER INSERT triggers
    // (e.g. shop_post_reward on the user's first post of the day), so a single
    // inserted post can report changes >= 1.
    if ((result[0].meta?.changes ?? 0) < 1)
      throw new CommunityError(
        "Selected uploads changed. Please retry the post.",
        409,
      );
    await grantShopPostReward(env, { id, uid: user.uid, gameKey, imageCount: imageKeys.length });
    if (env.COMMUNITY_LIVE) {
      const announce = broadcastCommunityPost(env, id);
      if (ctx.executionCtx) ctx.executionCtx.waitUntil(announce);
      else await announce;
    }
    return jsonResponse(
      {
        id,
      },
      201,
    );
  });
  add("PUT", "/posts/:id", async (request, env, ctx) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "edit", 20);
    const b = await jsonBody(request);
    const p = await postFor(env, text(ctx.params?.id, 100, true), user.uid);
    if (p.uid !== user.uid)
      throw new CommunityError("Only the author can edit this post", 403);
    if (p.kind === "review")
      throw new CommunityError("Edit this review on its game page");
    await env.DB.prepare(
      "UPDATE community_posts SET body=?,spoiler=?,edited=1,updated_at=datetime('now') WHERE id=? AND uid=?",
    )
      .bind(
        text(b.body, 4000, true),
        b.spoiler === true ? 1 : 0,
        p.id,
        user.uid,
      )
      .run();
    return jsonResponse({
      success: true,
    });
  });
  add("DELETE", "/posts/:id", async (request, env, ctx) => {
    const user = await requireUser(request, env, true);
    const id = text(ctx.params?.id, 100, true);
    const p = await env.DB.prepare(
      "SELECT uid,kind,game_key FROM community_posts WHERE id=?",
    )
      .bind(id)
      .first<any>();
    if (!p) throw new CommunityError("Post not found", 404);
    if (p.uid !== user.uid)
      throw new CommunityError("Only the author can delete this post", 403);
    if (p.kind === "review")
      await env.DB.batch([
        env.DB.prepare("DELETE FROM ratings WHERE uid=? AND game_key=?").bind(
          user.uid,
          p.game_key,
        ),
        env.DB.prepare(
          "DELETE FROM community_review_meta WHERE uid=? AND game_key=?",
        ).bind(user.uid, p.game_key),
      ]);
    await deletePost(env, id);
    if (env.COMMUNITY_LIVE) {
      const announce = broadcastCommunityPostDeleted(env, id);
      if (ctx.executionCtx) ctx.executionCtx.waitUntil(announce);
      else await announce;
    }
    return jsonResponse({
      success: true,
    });
  });
  for (const action of ["like", "save"])
    for (const method of ["PUT", "DELETE"])
      add(method, `/posts/:id/${action}`, async (request, env, ctx) => {
        const user = await requireUser(request, env);
        await rateLimit(env, user.uid, "interaction", 60);
        const id = text(ctx.params?.id, 100, true);
        const p = await postFor(env, id, user.uid);
        const table = action === "like" ? "community_likes" : "community_saved";
        const result =
          method === "PUT"
            ? await env.DB.prepare(
                `INSERT OR IGNORE INTO ${table}(uid,post_id) VALUES (?,?)`,
              )
                .bind(user.uid, id)
                .run()
            : await env.DB.prepare(
                `DELETE FROM ${table} WHERE uid=? AND post_id=?`,
              )
                .bind(user.uid, id)
                .run();
        if (action !== "like") {
          return jsonResponse({
            success: true,
          });
        }
        const changed = (result.meta?.changes || 0) > 0;
        const countRow = await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM community_likes WHERE post_id=?",
        )
          .bind(id)
          .first<{ n: number }>();
        const likes = Number(countRow?.n || 0);
        if (changed) {
          const shouldNotify =
            method === "PUT"
              ? await notify(env, p.uid, user.uid, id, "like", ctx.executionCtx, {
                  deferBroadcast: true,
                })
              : false;
          if (env.COMMUNITY_LIVE) {
            const events: CommunityBroadcastEvent[] = [
              {
                type: "post-like",
                postId: id,
                likes,
                actorUid: user.uid,
                liked: method === "PUT",
              },
            ];
            if (shouldNotify) {
              events.push({ type: "notify", uid: p.uid });
            }
            const announce = broadcastCommunityLiveEvents(
              env,
              events,
              "post like update",
            );
            if (ctx.executionCtx) ctx.executionCtx.waitUntil(announce);
            else await announce;
          }
        }
        return jsonResponse({
          success: true,
          likes,
          liked: method === "PUT",
        });
      });
  add("GET", "/posts/:id/comments", async (request, env, ctx) => {
    const uid = await viewer(request, env),
      id = text(ctx.params?.id, 100, true);
    await postFor(env, id, uid);
    const { limit, offset } = paging(ctx.url);
    const rows =
      (
        await env.DB.prepare(
          `SELECT c.*,p.nickname,COALESCE('/community/profile-presets/avatars/'||p.avatar_preset||'.svg',u.photo_url) AS avatar_url FROM community_comments c LEFT JOIN community_profiles p ON p.uid=c.uid LEFT JOIN users u ON u.uid=c.uid
      WHERE c.post_id=? AND c.hidden=0 AND COALESCE(p.suspended,0)=0 AND ${visibleTo("c")}
      ORDER BY c.created_at,c.id LIMIT ? OFFSET ?`,
        )
          .bind(id, uid, uid, limit + 1, offset)
          .all<any>()
      ).results || [];
    const looks = await shopLooks(env, rows.map((row) => row.uid), true);
    return jsonResponse(
      page(
        rows.map((c) => ({
          id: c.id,
          postId: c.post_id,
          parentId: c.parent_id || null,
          uid: c.uid,
          nickname: safeName(c.nickname),
          avatarUrl: communityAvatar(request, c.avatar_url, env),
          ...(looks.has(c.uid) ? { shopLook: looks.get(c.uid) } : {}),
          body: c.body,
          createdAt: c.created_at,
        })),
        limit,
        offset,
      ),
    );
  });
  add("POST", "/posts/:id/comments", async (request, env, ctx) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "comment", 10);
    await ensureProfile(env, user);
    const p = await postFor(env, text(ctx.params?.id, 100, true), user.uid);
    const b = await jsonBody(request),
      id = crypto.randomUUID();
    const body = text(b.body, 1500, true);
    const requestedParentId =
      typeof b.parentId === "string" && b.parentId.trim()
        ? text(b.parentId, 100, true)
        : null;
    let effectiveParentId: string | null = null;
    let parentAuthorUid: string | null = null;
    if (requestedParentId) {
      const parent = await env.DB.prepare(
        "SELECT id,uid,parent_id FROM community_comments WHERE id=? AND post_id=? AND hidden=0",
      )
        .bind(requestedParentId, p.id)
        .first<{ id: string; uid: string; parent_id: string | null }>();
      if (!parent) throw new CommunityError("Parent comment not found", 404);
      effectiveParentId = parent.parent_id || parent.id;
      parentAuthorUid = parent.uid;
    }
    const insert = env.DB.prepare(
      "INSERT INTO community_comments(id,uid,post_id,parent_id,body) VALUES (?,?,?,?,?)",
    ).bind(id, user.uid, p.id, effectiveParentId, body);
    await insertShopComment(env, insert, { id, uid: user.uid, postId: p.id, postAuthor: p.uid, body });
    const [commentMeta, looks, countRow] = await Promise.all([
      env.DB.prepare(
        `SELECT c.created_at,p.nickname,COALESCE('/community/profile-presets/avatars/'||p.avatar_preset||'.svg',u.photo_url) AS avatar_url
        FROM community_comments c LEFT JOIN community_profiles p ON p.uid=c.uid LEFT JOIN users u ON u.uid=c.uid
        WHERE c.id=?`,
      )
        .bind(id)
        .first<{ created_at: string; nickname: string | null; avatar_url: string | null }>(),
      shopLooks(env, [user.uid], true),
      env.DB.prepare(
        "SELECT COUNT(*) AS n FROM community_comments WHERE post_id=? AND hidden=0",
      )
        .bind(p.id)
        .first<{ n: number }>(),
    ]);
    const commentsCount = Number(countRow?.n || 1);
    const comment = {
      id,
      postId: p.id,
      parentId: effectiveParentId,
      uid: user.uid,
      nickname: safeName(commentMeta?.nickname),
      avatarUrl: communityAvatar(request, commentMeta?.avatar_url, env),
      ...(looks.has(user.uid) ? { shopLook: looks.get(user.uid) } : {}),
      body,
      createdAt:
        commentMeta?.created_at ||
        new Date().toISOString().replace("T", " ").slice(0, 19),
    };
    const notifyPostAuthor = await notify(
      env,
      p.uid,
      user.uid,
      p.id,
      "comment",
      ctx.executionCtx,
      { deferBroadcast: true },
    );
    const notifyParentAuthor =
      parentAuthorUid && parentAuthorUid !== p.uid
        ? await notify(
            env,
            parentAuthorUid,
            user.uid,
            p.id,
            "comment",
            ctx.executionCtx,
            { deferBroadcast: true },
          )
        : false;
    if (env.COMMUNITY_LIVE) {
      const events: CommunityBroadcastEvent[] = [
        {
          type: "comment-created",
          postId: p.id,
          comment,
          commentsCount,
        },
      ];
      if (notifyPostAuthor) events.push({ type: "notify", uid: p.uid });
      if (notifyParentAuthor && parentAuthorUid) {
        events.push({ type: "notify", uid: parentAuthorUid });
      }
      const announce = broadcastCommunityLiveEvents(
        env,
        events,
        "comment created",
      );
      if (ctx.executionCtx) ctx.executionCtx.waitUntil(announce);
      else await announce;
    }
    return jsonResponse(
      {
        id,
        comment,
        commentsCount,
      },
      201,
    );
  });
  add("DELETE", "/comments/:id", async (request, env, ctx) => {
    const user = await requireUser(request, env, true);
    const id = text(ctx.params?.id, 100, true);
    const c = await env.DB.prepare(
      `SELECT uid, post_id,
        (SELECT COUNT(*) FROM community_comments r WHERE r.parent_id=community_comments.id) AS reply_count
      FROM community_comments WHERE id=?`,
    )
      .bind(id)
      .first<{ uid: string; post_id: string; reply_count: number }>();
    if (!c) throw new CommunityError("Comment not found", 404);
    if (c.uid !== user.uid)
      throw new CommunityError("Only the author can delete this comment", 403);
    const delRes = await env.DB.prepare(
      "DELETE FROM community_comments WHERE id=? OR parent_id=?",
    )
      .bind(id, id)
      .run();
    const deletedCount =
      (delRes.meta?.changes || 0) > 0
        ? Math.max(Number(delRes.meta?.changes || 0), 1 + Number(c.reply_count || 0))
        : 0;
    const countRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM community_comments WHERE post_id=? AND hidden=0",
    )
      .bind(c.post_id)
      .first<{ n: number }>();
    const commentsCount = Number(countRow?.n || 0);
    if (
      env.COMMUNITY_LIVE &&
      deletedCount > 0 &&
      COMMUNITY_POST_ID.test(c.post_id)
    ) {
      const announce = broadcastCommunityLiveEvents(
        env,
        [
          {
            type: "comment-deleted",
            postId: c.post_id,
            commentId: id,
            deletedCount,
            commentsCount,
          },
        ],
        "comment deleted",
      );
      if (ctx.executionCtx) ctx.executionCtx.waitUntil(announce);
      else await announce;
    }
    return jsonResponse({
      success: true,
      postId: c.post_id,
      deletedCount,
      commentsCount,
    });
  });
  add("POST", "/uploads", async (request, env) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "upload", 20, 86400);
    const expired =
      (
        await env.DB.prepare(
          `DELETE FROM community_images WHERE key IN (
             SELECT key FROM community_images WHERE uid=? AND post_id IS NULL
             AND created_at<datetime('now','-1 day') LIMIT 50
           ) RETURNING key`,
        )
          .bind(user.uid)
          .all<any>()
      ).results || [];
    if (expired.length) {
      await deleteCommunityImagesFromCloud(expired.map((i) => i.key), env);
    }
    const pending = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM community_images WHERE uid=? AND post_id IS NULL`,
    )
      .bind(user.uid)
      .first<any>();
    if (Number(pending?.n) >= 10)
      throw new CommunityError(
        "Remove unused uploads before uploading more images",
      );
    const bytes = await boundedBody(request, MAX_POST_IMAGE_BYTES);
    const mime = (request.headers.get("Content-Type") || "").split(";")[0];
    const ascii = (start: number, end: number) =>
      String.fromCharCode(...bytes.slice(start, end));
    const valid =
      (mime === "image/jpeg" &&
        bytes[0] === 255 &&
        bytes[1] === 216 &&
        bytes[2] === 255) ||
      (mime === "image/png" &&
        bytes[0] === 137 &&
        ascii(1, 4) === "PNG" &&
        bytes[4] === 13 &&
        bytes[5] === 10 &&
        bytes[6] === 26 &&
        bytes[7] === 10) ||
      (mime === "image/webp" &&
        ascii(0, 4) === "RIFF" &&
        ascii(8, 12) === "WEBP");
    if (!valid || bytes.length < 16)
      throw new CommunityError("Upload a valid JPEG, PNG or WebP image", 415);
    const shards = getImageShards(env);
    let imageKey: string = crypto.randomUUID();
    let storedExternal = Boolean(env.IMAGES_BUCKET);
    if (env.IMAGES_BUCKET) {
      await env.IMAGES_BUCKET.put(`community/${imageKey}`, bytes, {
        httpMetadata: {
          contentType: mime,
        },
      });
    } else if (shards.length > 0) {
      try {
        const savedShard = await saveCommunityImageBinary(bytes, mime, env);
        imageKey = savedShard.key;
        storedExternal = true;
      } catch (error) {
        if (error instanceof StorageCapacityError) {
          throw new CommunityError("Image storage capacity reached", 507);
        }
        throw error;
      }
    }
    try {
      const saved = await env.DB.prepare(
        `INSERT INTO community_images(key,uid,mime,data,size)
         SELECT ?,?,?,?,?
         WHERE ? OR (SELECT COALESCE(SUM(length(data)),0) FROM community_images) + ? <= ?`,
      )
        .bind(
          imageKey,
          user.uid,
          mime,
          storedExternal ? null : bytes,
          bytes.length,
          storedExternal ? 1 : 0,
          bytes.length,
          MAX_D1_IMAGE_STORAGE_BYTES,
        )
        .run();
      if (!saved.success) throw new Error(saved.error || "Failed to save the community image");
      if (saved.meta?.changes === 0) throw new CommunityError("Image storage capacity reached", 507);
    } catch (error) {
      if (storedExternal) {
        await deleteCommunityImagesFromCloud([imageKey], env);
      }
      throw error;
    }
    return jsonResponse(
      {
        key: imageKey,
      },
      201,
    );
  });
  add("DELETE", "/uploads/:key", async (request, env, ctx) => {
    const user = await requireUser(request, env, true),
      id = text(ctx.params?.key, 100, true);
    const removed = await env.DB.prepare(
      `DELETE FROM community_images WHERE key=? AND uid=? AND post_id IS NULL`,
    )
      .bind(id, user.uid)
      .run();
    if (!removed.meta?.changes)
      throw new CommunityError("Unattached upload not found", 404);
    await deleteCommunityImagesFromCloud([id], env);
    return jsonResponse({
      success: true,
    });
  });
  add("DELETE", "/uploads", async (request, env) => {
    const user = await requireUser(request, env, true);
    const unused =
      (
        await env.DB.prepare(
          `DELETE FROM community_images WHERE uid=? AND post_id IS NULL RETURNING key`,
        )
          .bind(user.uid)
          .all<any>()
      ).results || [];
    if (unused.length) {
      await deleteCommunityImagesFromCloud(unused.map((i) => i.key), env);
    }
    return jsonResponse({
      success: true,
    });
  });
  add("GET", "/images/:key", async (request, env, ctx) => {
    const uid = await viewer(request, env);
    const image = await env.DB.prepare(
      `SELECT i.* FROM community_images i JOIN community_posts p ON p.id=i.post_id
      LEFT JOIN community_profiles cp ON cp.uid=p.uid WHERE i.key=? AND p.hidden=0 AND COALESCE(cp.suspended,0)=0 AND ${visibleTo("p")}`,
    )
      .bind(text(ctx.params?.key, 100, true), uid, uid)
      .first<any>();
    if (!image) throw new CommunityError("Image not found", 404);
    const object = env.IMAGES_BUCKET
      ? await env.IMAGES_BUCKET.get(`community/${image.key}`)
      : null;
    // D1 returns BLOB columns as number arrays; Response would stringify them.
    const data =
      object?.body ||
      (Array.isArray(image.data) ? new Uint8Array(image.data) : image.data) ||
      (await getCommunityImageBinary(image.key, env));
    if (!data) throw new CommunityError("Image not found", 404);
    return new Response(data, {
      headers: {
        "Content-Type": image.mime,
        "Cache-Control": "private, max-age=604800, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  add("GET", "/games/:gameKey/reviews", async (request, env, ctx) => {
    const gameKey = key(ctx.params?.gameKey),
      uid = await viewer(request, env);
    const { limit, offset } = paging(ctx.url);
    const rows =
      (
        await env.DB.prepare(
          `SELECT r.*,COALESCE(cp.nickname,u.display_name) AS nickname,
      cp.avatar_preset,cp.banner_preset,cp.banner_game_url,
      COALESCE('/community/profile-presets/avatars/'||cp.avatar_preset||'.svg',u.photo_url) AS avatar_url,
      (SELECT COALESCE(gc.banner_url,gc.cover_url,l.cover_url)
        FROM community_library l LEFT JOIN game_covers gc ON gc.game_key=LOWER(l.game_key)
        WHERE l.uid=r.uid AND cp.share_library=1 AND ${notIdleSql("l")}
          AND COALESCE(gc.banner_url,gc.cover_url,l.cover_url) IS NOT NULL
        ORDER BY l.playtime_minutes DESC,l.game_key LIMIT 1) AS default_banner_url,
      COALESCE(m.spoiler,0) AS spoiler FROM ratings r
      LEFT JOIN community_profiles cp ON cp.uid=r.uid LEFT JOIN users u ON u.uid=r.uid LEFT JOIN community_review_meta m ON m.uid=r.uid AND m.game_key=r.game_key
      WHERE r.game_key=? AND COALESCE(cp.suspended,0)=0 AND COALESCE(m.hidden,0)=0 AND ${visibleTo("r")}
      ORDER BY r.updated_at DESC,r.id DESC LIMIT ? OFFSET ?`,
        )
          .bind(gameKey, uid, uid, limit + 1, offset)
          .all<any>()
      ).results || [];
    const looks = await shopLooks(env, rows.map((row) => row.uid), true);
    return jsonResponse(
      page(
        rows.map((r) => {
          const banner =
            profilePresetPath("banners", r.banner_preset) ||
            publicUrl(r.banner_game_url) ||
            publicUrl(r.default_banner_url);
          return {
            id: r.id,
            uid: r.uid,
            nickname: safeName(r.nickname),
            avatarUrl: communityAvatar(request, r.avatar_url, env),
            ...(looks.has(r.uid) ? { shopLook: looks.get(r.uid) } : {}),
            bannerUrl: banner ? new URL(banner, request.url).href : null,
            avatarPreset: r.avatar_preset || null,
            bannerPreset: r.banner_preset || null,
            vipTier: r.vip_tier ? Number(r.vip_tier) : null,
            gameKey: r.game_key,
            score: Number(r.score),
            review: r.review,
            spoiler: !!r.spoiler,
            playtimeMinutes: Number(r.playtime_minutes),
            dropped: !!r.dropped,
            updatedAt: r.updated_at,
          };
        }),
        limit,
        offset,
      ),
    );
  });
  add("POST", "/games/:gameKey/reviews", async (request, env, ctx) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "review", 5, 300);
    await ensureProfile(env, user);
    const rawGameKey = key(ctx.params?.gameKey),
      b = await jsonBody(request);
    const resolved = await resolveCanonicalGameIdentity(
      env,
      rawGameKey,
      typeof b.title === "string" ? b.title : null,
      typeof b.steamId === "number" ? b.steamId : null,
    );
    const gameKey = resolved.gameKey;
    const safe = {
      gameTitle: text(b.title, 160, true),
      coverUrl: publicUrl(b.coverUrl),
      score: number(b.score, 1, 10),
      review: text(b.review, 4000, true),
      dropped: b.dropped === true,
      dropReason: text(b.dropReason, 300),
      playtimeMinutes:
        b.playtimeMinutes == null
          ? 0
          : number(b.playtimeMinutes, 0, 10000000, true),
    };
    const result = await handleSubmitReview(
      new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: JSON.stringify(safe),
      }),
      env,
      { ...ctx, params: { ...ctx.params, gameKey } },
    );
    if (!result.ok) return result;
    await env.DB.prepare(
      `INSERT INTO community_review_meta(uid,game_key,spoiler) VALUES (?,?,?)
      ON CONFLICT(uid,game_key) DO UPDATE SET spoiler=excluded.spoiler`,
    )
      .bind(user.uid, gameKey, b.spoiler === true ? 1 : 0)
      .run();
    // Review edits update their feed entry rather than generating duplicate posts.
    const old = await env.DB.prepare(
      "SELECT id FROM community_posts WHERE uid=? AND game_key=? AND kind='review'",
    )
      .bind(user.uid, gameKey)
      .first<any>();
    if (old)
      await env.DB.prepare(
        "UPDATE community_posts SET body=?,spoiler=?,edited=1,updated_at=datetime('now') WHERE id=?",
      )
        .bind(safe.review, b.spoiler === true ? 1 : 0, old.id)
        .run();
    else
      await env.DB.prepare(
        "INSERT INTO community_posts(id,uid,game_key,game_title,cover_url,kind,body,spoiler) VALUES (?,?,?,?,?,'review',?,?)",
      )
        .bind(
          crypto.randomUUID(),
          user.uid,
          gameKey,
          safe.gameTitle,
          safe.coverUrl,
          safe.review,
          b.spoiler === true ? 1 : 0,
        )
        .run();
    return jsonResponse({
      success: true,
    });
  });
  add("DELETE", "/games/:gameKey/reviews", async (request, env, ctx) => {
    const user = await requireUser(request, env, true),
      gameKey = key(ctx.params?.gameKey);
    const old = await env.DB.prepare(
      "SELECT id FROM community_posts WHERE uid=? AND game_key=? AND kind='review'",
    )
      .bind(user.uid, gameKey)
      .first<any>();
    if (old) await deletePost(env, old.id);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM ratings WHERE uid=? AND game_key=?").bind(
        user.uid,
        gameKey,
      ),
      env.DB.prepare(
        "DELETE FROM community_review_meta WHERE uid=? AND game_key=?",
      ).bind(user.uid, gameKey),
    ]);
    return jsonResponse({
      success: true,
    });
  });
  const steamTitleMatch = (titleExpr: string) =>
    `(SELECT CAST(g2.steam_id AS TEXT) FROM game_covers g2
      WHERE g2.steam_id>0 AND g2.steam_id<2147483647
        AND LOWER(TRIM(g2.title))=LOWER(TRIM(${titleExpr}))
      ORDER BY g2.steam_id ASC LIMIT 1)`;
  const reviewKey = `CASE
    WHEN r.game_key GLOB 's_[0-9]*' THEN SUBSTR(r.game_key,3)
    WHEN r.game_key LIKE 't_%' OR r.game_key='2147483647'
      THEN COALESCE(${steamTitleMatch("r.game_title")},${canonicalNonSteamGameKeySql("r.game_key")})
    ELSE ${canonicalNonSteamGameKeySql("r.game_key")} END`;

  // A bounded, viewer-safe index for local typeahead. Never aggregate player libraries here.
  add("GET", "/game-suggestions", async (request, env, ctx) => {
    const uid = await viewer(request, env);
    const catalog = ctx.url.searchParams.get("catalog") === "1";
    const fromRanking = ctx.executionCtx && await canUsePublicRanks(env.DB, uid) && await snapshotReady(env.DB, "games");
    const sql = fromRanking
      ? `SELECT gameKey,title,coverUrl,steamId,averageScore,reviewCount FROM (${snapshotSql("games")})
         WHERE ${catalog ? "1" : "reviewCount>0"}`
      : `WITH visible AS (
        SELECT ${reviewKey} AS gameKey, r.uid, r.score, r.game_title, r.cover_url
        FROM ratings r
        LEFT JOIN community_profiles p ON p.uid=r.uid
        LEFT JOIN community_review_meta m ON m.uid=r.uid AND m.game_key=r.game_key
        WHERE COALESCE(p.suspended,0)=0 AND COALESCE(m.hidden,0)=0 AND ${visibleTo("r")}
      ), reviews AS (
        SELECT gameKey, MAX(game_title) AS title, MAX(cover_url) AS coverUrl,
          AVG(score) AS averageScore, COUNT(DISTINCT uid) AS reviewCount
        FROM visible GROUP BY gameKey
      ), games AS (
        SELECT r.gameKey, COALESCE(c.title,r.title) AS title,
          COALESCE(c.cover_url,r.coverUrl) AS coverUrl, c.steam_id AS steamId,
          r.averageScore, r.reviewCount
        FROM reviews r LEFT JOIN game_covers c ON c.game_key=r.gameKey
        ${catalog ? `UNION ALL
          SELECT game_key, title, cover_url, steam_id, NULL, 0 FROM game_covers c
          WHERE game_key NOT IN (SELECT gameKey FROM reviews)` : ""}
      )
      SELECT gameKey, ${canonicalNonSteamGameTitleSql("gameKey","title")} AS title,
        coverUrl, steamId, averageScore, reviewCount FROM games
      WHERE LOWER(gameKey) NOT IN ${IDLE_APP_KEYS}
        AND LOWER(TRIM(title)) NOT IN ${IDLE_APP_TITLES}
        AND LOWER(TRIM(title)) NOT IN ('bubg','bupg','bugb')`;
    const rows = await env.DB.prepare(`${sql}
      ORDER BY averageScore DESC, reviewCount DESC, title COLLATE NOCASE, gameKey LIMIT 1000
    `).bind(...(fromRanking ? [] : [uid, uid])).all<{ gameKey: string; title: string; steamId: number | null; coverUrl: string | null }>();
    return jsonResponse({ items: (rows.results || []).map(row => ({
      ...row,
      steamId: row.steamId ?? (/^\d+$/.test(row.gameKey) ? Number(row.gameKey) : null),
      coverUrl: publicUrl(row.coverUrl),
    })) });
  });

  add("GET", "/rankings/monthly", async (_request, env, ctx) => {
    const month = ctx.url.searchParams.get("month") || currentRankingMonth();
    const limit = Number(ctx.url.searchParams.get("limit") || 20);
    const result = ctx.executionCtx
      ? await monthlyGameSnapshot(env, month, limit)
      : await getMonthlyRankings(env, month, limit);
    return jsonResponse(result);
  });
  add("GET", "/rankings", async (request, env, ctx) => {
    const uid = await viewer(request, env),
      sort = ctx.url.searchParams.get("sort") || "players";
    const { limit, offset } = paging(ctx.url);
    const classification = ctx.url.searchParams.get("classification") || "all";
    if (!["all", "online", "hybrid", "offline", "unknown"].includes(classification))
      throw new CommunityError("Invalid game classification");
    const query = text(ctx.url.searchParams.get("q"), 80);
    const search = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    if (!["players", "hours", "completed", "score"].includes(sort))
      throw new CommunityError("Invalid ranking sort");
    const order =
      sort === "hours"
        ? "recordedMinutes DESC,players DESC,COALESCE(averageScore,0) DESC,COALESCE(reviewCount,0) DESC"
        : sort === "completed"
          ? "completedPlayers DESC,recordedMinutes DESC,COALESCE(averageScore,0) DESC"
        : sort === "score"
          ? "averageScore DESC,reviewCount DESC,recordedMinutes DESC"
          : "players DESC,recordedMinutes DESC,COALESCE(averageScore,0) DESC,COALESCE(reviewCount,0) DESC";
    const catalogKey = `CASE WHEN steam_id>0 AND steam_id<2147483647 THEN CAST(steam_id AS TEXT)
      WHEN game_key GLOB 's_[0-9]*' THEN SUBSTR(game_key,3)
      ELSE ${canonicalNonSteamGameKeySql("game_key")} END`;
    const libraryKey = `CASE
      WHEN l.steam_id>0 AND l.steam_id<2147483647 THEN CAST(l.steam_id AS TEXT)
      WHEN l.game_key GLOB 's_[0-9]*' THEN SUBSTR(l.game_key,3)
      WHEN l.game_key LIKE 't_%' OR l.game_key='2147483647' THEN COALESCE(${steamTitleMatch("l.title")},${canonicalNonSteamGameKeySql("l.game_key")})
      ELSE ${canonicalNonSteamGameKeySql("l.game_key")} END`;
    const metadataKey = canonicalNonSteamGameKeySql("gm.game_key");
    const aggregates = `WITH catalog AS (
      SELECT ${catalogKey} AS game_key,
        MAX(${canonicalNonSteamGameTitleSql(catalogKey, "title")}) AS title,
        MAX(CASE WHEN steam_id>0 AND steam_id<2147483647 THEN steam_id ELSE NULL END) AS steamId,
        MAX(cover_url) AS coverUrl,MAX(banner_url) AS bannerUrl
      FROM game_covers
      WHERE NOT (
        (game_key LIKE 't_%' OR game_key = '2147483647')
        AND EXISTS (
          SELECT 1 FROM game_covers g2
          WHERE g2.steam_id > 0 AND g2.steam_id < 2147483647
            AND LOWER(TRIM(g2.title)) = LOWER(TRIM(game_covers.title))
        )
      )
      GROUP BY 1
    ), library_users AS (
      SELECT l.uid,${libraryKey} AS game_key,
        MAX(${canonicalNonSteamGameTitleSql(libraryKey, "l.title")}) AS title,
        MAX(CASE WHEN l.steam_id>0 AND l.steam_id<2147483647 THEN l.steam_id ELSE NULL END) AS steamId,MAX(l.cover_url) AS coverUrl,
        CASE WHEN MAX(CASE WHEN l.status='completed' THEN 1 ELSE 0 END)=1
          THEN 'completed' ELSE MAX(l.status) END AS status,
        MIN(MAX(l.playtime_minutes),${MAX_PLAYTIME_MINUTES}) AS totalMinutes,
        MIN(MAX(l.recorded_playtime_minutes),${MAX_PLAYTIME_MINUTES})
          AS recordedMinutes
      FROM community_library l JOIN community_profiles cp ON cp.uid=l.uid
      WHERE cp.share_library=1 AND cp.suspended=0 AND ${visibleTo("l")}
      GROUP BY l.uid,${libraryKey}
    ), libraries AS (
      SELECT game_key,MAX(title) AS title,MAX(steamId) AS steamId,MAX(coverUrl) AS coverUrl,
        COUNT(*) FILTER (WHERE totalMinutes>0 OR status IN ('completed','playing','paused','dropped')) AS players,
        COUNT(*) FILTER (WHERE status='completed') AS completedPlayers,
        SUM(totalMinutes) AS totalMinutes,SUM(recordedMinutes) AS recordedMinutes
      FROM library_users GROUP BY game_key
    ), reviews AS (
      SELECT ${reviewKey} AS game_key,
        MAX(${canonicalNonSteamGameTitleSql(reviewKey, "r.game_title")}) AS title,
        MAX(r.cover_url) AS coverUrl,AVG(r.score) AS averageScore,COUNT(DISTINCT r.uid) AS reviewCount
      FROM ratings r LEFT JOIN community_profiles cp ON cp.uid=r.uid LEFT JOIN community_review_meta m ON m.uid=r.uid AND m.game_key=r.game_key
      WHERE COALESCE(cp.suspended,0)=0 AND COALESCE(m.hidden,0)=0 AND ${visibleTo("r")} GROUP BY ${reviewKey}
    ), metadata AS (
      SELECT ${metadataKey} AS game_key,
        CASE MAX(CASE classification WHEN 'online' THEN 3 WHEN 'hybrid' THEN 2 WHEN 'offline' THEN 1 ELSE 0 END)
          WHEN 3 THEN 'online' WHEN 2 THEN 'hybrid' WHEN 1 THEN 'offline' ELSE 'unknown' END AS classification,
        MAX(source) AS source,MAX(confidence) AS confidence
      FROM game_metadata gm GROUP BY ${metadataKey}
    ), game_keys AS (SELECT game_key FROM catalog UNION SELECT game_key FROM libraries UNION SELECT game_key FROM reviews)
    SELECT k.game_key AS gameKey,COALESCE(c.title,l.title,r.title) AS title,COALESCE(c.steamId,l.steamId) AS steamId,COALESCE(c.coverUrl,l.coverUrl,r.coverUrl) AS coverUrl,
      c.bannerUrl AS bannerUrl,COALESCE(gm.classification,'unknown') AS classification,
      COALESCE(gm.source,'unknown') AS classificationSource,COALESCE(gm.confidence,0) AS classificationConfidence,
      COALESCE(l.players,0) AS players,COALESCE(l.completedPlayers,0) AS completedPlayers,COALESCE(l.totalMinutes,0) AS totalMinutes,COALESCE(l.recordedMinutes,0) AS recordedMinutes,r.averageScore,COALESCE(r.reviewCount,0) AS reviewCount
    FROM game_keys k LEFT JOIN catalog c ON c.game_key=k.game_key LEFT JOIN libraries l ON l.game_key=k.game_key LEFT JOIN reviews r ON r.game_key=k.game_key
    LEFT JOIN metadata gm ON gm.game_key=k.game_key
    WHERE LOWER(k.game_key) NOT IN ${IDLE_APP_KEYS}
      AND LOWER(TRIM(COALESCE(c.title,l.title,r.title,''))) NOT IN ${IDLE_APP_TITLES}
      AND LOWER(TRIM(COALESCE(c.title,l.title,r.title,''))) NOT IN ('bubg','bupg','bugb')`;

    // Text searches and subsequent pages bypass the edge cache. Check visibility
    // here too before using the same public totals for any sort and classification.
    const shared = ctx.executionCtx && await canUsePublicRanks(env.DB, uid)
      && await ensureRankingSnapshot(env.DB, "games", aggregates);
    const rows = (await env.DB.prepare(`
      SELECT * FROM (${shared ? snapshotSql("games") : aggregates})
      WHERE title LIKE ? ESCAPE '\\'
        AND LOWER(gameKey) NOT IN ('578080','s_578080','622590','s_622590','750170','s_750170','t_pubg','t_pubgbattlegrounds','t_playerunknownsbattlegrounds')
        ${sort === "score" ? "AND reviewCount>=1" : ""}
        ${classification === "offline" ? "AND classification IN ('offline','hybrid')" : classification !== "all" ? "AND classification=?" : ""}
      ORDER BY ${order},title COLLATE NOCASE,gameKey LIMIT ? OFFSET ?`)
      .bind(...(shared ? [] : [uid, uid, uid, uid]), search, ...(classification !== "all" && classification !== "offline" ? [classification] : []), limit + 1, offset)
      .all<any>()).results || [];
    return jsonResponse(
      page(
        rows.map((r) => ({
          ...r,
          coverUrl: publicUrl(r.coverUrl),
          bannerUrl: publicUrl(r.bannerUrl),
        })),
        limit,
        offset,
      ),
    );
  });
  add("POST", "/admin/game-metadata/refresh", async (request, env, ctx) => {
    await requireAdmin(request, env);
    const rawLimit = Number(ctx.url.searchParams.get("limit") || 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(15, Math.max(1, Math.trunc(rawLimit))) : 10;
    return jsonResponse({ refreshed: await refreshCatalogMetadata(env, limit) });
  });
  add("PUT", "/admin/game-metadata/:gameKey", async (request, env, ctx) => {
    await requireAdmin(request, env);
    const rawKey = key(ctx.params?.gameKey);
    const requestedKey = /^s_\d+$/.test(rawKey) ? rawKey.slice(2) : rawKey;
    const body = await jsonBody(request);
    if (!["online", "hybrid", "offline", "unknown"].includes(body.classification))
      throw new CommunityError("Invalid game classification");
    const game =
      (await env.DB.prepare("SELECT title,steam_id FROM game_covers WHERE game_key=? OR game_key=?").bind(requestedKey, `s_${requestedKey}`).first<any>()) ||
      (await env.DB.prepare("SELECT title,steam_id FROM community_library WHERE game_key=? LIMIT 1").bind(requestedKey).first<any>()) ||
      (await env.DB.prepare("SELECT game_title AS title,NULL AS steam_id FROM ratings WHERE game_key=? LIMIT 1").bind(requestedKey).first<any>());
    if (!game) throw new CommunityError("Game not found", 404);
    const gameKey = canonicalNonSteamGameKey(requestedKey);
    await env.DB.prepare(`INSERT INTO game_metadata(game_key,title,steam_id,classification,source,confidence)
      VALUES (?,?,?,?,'manual',1) ON CONFLICT(game_key) DO UPDATE SET
      classification=excluded.classification,source='manual',confidence=1,updated_at=datetime('now')`)
      .bind(gameKey, game.title, game.steam_id ?? (/^\d+$/.test(gameKey) ? Number(gameKey) : null), body.classification).run();
    return jsonResponse({ success: true });
  });
  add("PUT", "/blocks/:uid", async (request, env, ctx) => {
    const user = await requireUser(request, env);
    const id = text(ctx.params?.uid, 160, true);
    if (id === user.uid) throw new CommunityError("Cannot block yourself");
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO community_blocks(uid,blocked_uid) VALUES (?,?)").bind(user.uid, id),
      env.DB.prepare("DELETE FROM community_follows WHERE (uid=? AND followed_uid=?) OR (uid=? AND followed_uid=?)").bind(user.uid, id, id, user.uid),
    ]);
    return jsonResponse({
      success: true,
    });
  });
  add("GET", "/blocks", async (request, env) => {
    const user = await requireUser(request, env, true);
    return jsonResponse({
      items:
        (
          await env.DB.prepare(
            "SELECT b.blocked_uid AS uid,p.nickname FROM community_blocks b LEFT JOIN community_profiles p ON p.uid=b.blocked_uid WHERE b.uid=? LIMIT 200",
          )
            .bind(user.uid)
            .all<any>()
        ).results || [],
    });
  });
  add("DELETE", "/blocks/:uid", async (request, env, ctx) => {
    const user = await requireUser(request, env, true);
    await env.DB.prepare(
      "DELETE FROM community_blocks WHERE uid=? AND blocked_uid=?",
    )
      .bind(user.uid, text(ctx.params?.uid, 160, true))
      .run();
    return jsonResponse({
      success: true,
    });
  });
  add("GET", "/notifications", async (request, env, ctx) => {
    const user = await requireUser(request, env, true);
    const { limit, offset } = paging(ctx.url);
    const desktop = ctx.url.searchParams.get("view") === "desktop";
    const avatarColumn = desktop ? "" : `, COALESCE(
      '/community/profile-presets/avatars/'||cp.avatar_preset||'.svg', u.photo_url
    ) AS avatar_url`;
    const rows =
      (
        await env.DB.prepare(
          `SELECT n.id,n.post_id,n.kind,n.actor_uid,n.game_key,n.game_title,n.payload_json,
        n.is_read,n.created_at,cp.nickname${avatarColumn}
      FROM community_notifications n
      LEFT JOIN community_posts p ON p.id=n.post_id
      LEFT JOIN community_profiles cp ON cp.uid=n.actor_uid
      ${desktop ? "" : "LEFT JOIN users u ON u.uid=n.actor_uid"}
      WHERE n.uid=?
        AND (n.kind IN ('game_invite','stream_request','game_release') OR (p.id IS NOT NULL AND p.hidden=0))
        AND COALESCE(cp.suspended,0)=0
        AND NOT EXISTS(SELECT 1 FROM community_blocks b WHERE (b.uid=? AND b.blocked_uid=n.actor_uid) OR (b.blocked_uid=? AND b.uid=n.actor_uid))
      ORDER BY n.created_at DESC,n.id DESC LIMIT ? OFFSET ?`,
        )
          .bind(user.uid, user.uid, user.uid, limit + 1, offset)
          .all<any>()
      ).results || [];
    const items = rows.slice(0, limit);
    const looks = desktop ? null : await shopLooks(env, items.map(n => n.actor_uid), true);
    const avatars = new Map<string, string | null>();
    return jsonResponse(
      {
        hasMore: rows.length > limit,
        nextOffset: offset + items.length,
        items: items.map((n) => {
          if (!desktop && !avatars.has(n.actor_uid)) {
            avatars.set(n.actor_uid, communityAvatar(request, n.avatar_url, env));
          }
          const avatar = avatars.get(n.actor_uid);
          const isActivity =
            n.kind === "game_invite" || n.kind === "stream_request" || n.kind === "game_release";
          let parsedPayload: { steamId?: unknown; note?: unknown } = {};
          if (n.payload_json) {
            try {
              const parsed = JSON.parse(String(n.payload_json));
              if (parsed && typeof parsed === "object") parsedPayload = parsed;
            } catch {}
          }
          const steamId =
            typeof parsedPayload.steamId === "number" &&
            Number.isInteger(parsedPayload.steamId) &&
            parsedPayload.steamId > 0
              ? parsedPayload.steamId
              : null;
          const note =
            typeof parsedPayload.note === "string" && parsedPayload.note.trim()
              ? parsedPayload.note.trim()
              : null;
          return {
            id: n.id,
            postId: isActivity ? "" : n.post_id,
            kind: n.kind,
            uid: n.actor_uid,
            nickname: safeName(n.nickname),
            ...(avatar ? { avatarUrl: avatar } : {}),
            ...(looks?.has(n.actor_uid)
              ? { shopLook: looks.get(n.actor_uid) }
              : {}),
            gameKey: n.game_key ?? null,
            gameTitle: n.game_title ?? null,
            steamId,
            note,
            read: !!n.is_read,
            createdAt: n.created_at,
          };
        }),
      },
    );
  });
  add("PUT", "/notifications/read", async (request, env) => {
    const user = await requireUser(request, env, true);
    await env.DB.prepare(
      "UPDATE community_notifications SET is_read=1 WHERE uid=? AND is_read=0",
    )
      .bind(user.uid)
      .run();
    return jsonResponse({
      success: true,
    });
  });
  add("POST", "/reports", async (request, env) => {
    const user = await requireUser(request, env);
    await rateLimit(env, user.uid, "report", 10, 3600);
    const b = await jsonBody(request);
    const targetType = text(b.targetType, 20, true),
      targetId = text(b.targetId, 200, true);
    if (!MODERATION_TABLES[targetType])
      throw new CommunityError("Invalid report target");
    const target = await env.DB.prepare(
      `SELECT id FROM ${MODERATION_TABLES[targetType]} WHERE id=?`,
    )
      .bind(targetId)
      .first();
    if (!target) throw new CommunityError("Content not found", 404);
    await env.DB.prepare(
      "INSERT OR IGNORE INTO community_reports(id,reporter_uid,target_type,target_id,reason) VALUES (?,?,?,?,?)",
    )
      .bind(
        crypto.randomUUID(),
        user.uid,
        targetType,
        targetId,
        text(b.reason, 500, true),
      )
      .run();
    return jsonResponse({
      success: true,
    });
  });
  add("GET", "/admin/reports", async (request, env, ctx) => {
    await requireAdmin(request, env);
    const { limit, offset } = paging(ctx.url);
    const status = ctx.url.searchParams.get("status") || "open";
    if (!["open", "handled", "all"].includes(status))
      throw new CommunityError("Invalid report status");
    const grouped = status === "open";
    const cte = grouped
      ? `WITH open_reports AS (
      SELECT cr.*,ROW_NUMBER() OVER (
        PARTITION BY cr.target_type,cr.target_id
        ORDER BY cr.created_at DESC,cr.id DESC
      ) AS rn
      FROM community_reports cr WHERE cr.status='open'
    )
    `
      : "";
    const where = grouped
      ? "r.rn=1"
      : status === "handled"
        ? "r.status<>'open'"
        : "1=1";
    const rows =
      (
        await env.DB.prepare(
          `${cte}SELECT r.id,r.target_type AS targetType,
      r.target_id AS targetId,r.reason,r.status,
      r.created_at AS createdAt,r.reporter_uid AS reporterUid,
      COALESCE(p.body,c.body,v.review,f.game_title,'') AS targetBody,
      COALESCE(p.uid,c.uid,v.uid,f.uid,'') AS targetUid,
      COALESCE(p.created_at,c.created_at,v.updated_at,f.updated_at)
        AS targetCreatedAt,
      COALESCE(p.hidden,c.hidden,m.hidden,f.hidden,0) AS targetHidden,
      (SELECT COUNT(*) FROM community_reports r2
        WHERE r2.target_type=r.target_type
          AND r2.target_id=r.target_id
          AND r2.status='open') AS openReports
      FROM ${grouped ? "open_reports" : "community_reports"} r
      LEFT JOIN community_posts p
        ON r.target_type='post' AND p.id=r.target_id
      LEFT JOIN community_comments c
        ON r.target_type='comment' AND c.id=r.target_id
      LEFT JOIN ratings v ON r.target_type='review' AND v.id=r.target_id
      LEFT JOIN community_review_meta m
        ON r.target_type='review' AND m.uid=v.uid AND m.game_key=v.game_key
      LEFT JOIN community_performance f
        ON r.target_type='performance' AND f.id=r.target_id
      WHERE ${where}
      ORDER BY r.created_at DESC,r.id DESC LIMIT ? OFFSET ?`,
        )
          .bind(limit + 1, offset)
          .all<any>()
      ).results || [];
    const names = await profileNames(
      env,
      rows.flatMap((row) => [row.targetUid, row.reporterUid]),
    );
    return jsonResponse(
      page(
        rows.map((row) => ({
          ...row,
          targetBody: row.targetBody || "Content removed",
          reporter: names.get(row.reporterUid) || "Player",
          targetHidden: !!row.targetHidden,
          openReports: Number(row.openReports),
          reportCount: Number(row.openReports) || 1,
          ...(row.targetUid
            ? { targetAuthor: names.get(row.targetUid) || "Player" }
            : {}),
        })),
        limit,
        offset,
      ),
    );
  });
  add("PUT", "/admin/reports/:id", async (request, env, ctx) => {
    const user = await requireAdmin(request, env);
    await rateLimit(env, user.uid, "moderation", 300, 3600);
    const b = await jsonBody(request),
      id = text(ctx.params?.id, 100, true);
    const report = await env.DB.prepare(
      "SELECT * FROM community_reports WHERE id=?",
    )
      .bind(id)
      .first<any>();
    if (!report) throw new CommunityError("Report not found", 404);
    if (!["dismiss", "hide", "suspend", "delete"].includes(b.action))
      throw new CommunityError("Invalid moderation action");
    const target = await env.DB.prepare(
      `SELECT * FROM ${MODERATION_TABLES[report.target_type]} WHERE id=?`,
    )
      .bind(report.target_id)
      .first<any>();
    if (b.action === "delete") {
      await deleteReportedContent(env, report.target_type, target, ctx.executionCtx);
      await env.DB.prepare(
        `UPDATE community_reports SET status='deleted'
        WHERE target_type=? AND target_id=?`,
      )
        .bind(report.target_type, report.target_id)
        .run();
      return jsonResponse({ success: true });
    }
    const stmts = [
      env.DB.prepare(
        `UPDATE community_reports SET status=?
        WHERE target_type=? AND target_id=? AND status='open'`,
      ).bind(b.action, report.target_type, report.target_id),
    ];
    if (target && b.action !== "dismiss") {
      if (
        report.target_type === "review" ||
        (report.target_type === "post" && target.kind === "review")
      )
        stmts.push(
          env.DB.prepare(
            "INSERT INTO community_review_meta(uid,game_key,hidden) VALUES (?,?,1) ON CONFLICT(uid,game_key) DO UPDATE SET hidden=1",
          ).bind(target.uid, target.game_key),
          env.DB.prepare(
            "UPDATE community_posts SET hidden=1 WHERE uid=? AND game_key=? AND kind='review'",
          ).bind(target.uid, target.game_key),
        );
      else
        stmts.push(
          env.DB.prepare(
            `UPDATE ${MODERATION_TABLES[report.target_type]}
            SET hidden=1 WHERE id=?`,
          ).bind(target.id),
        );
      if (b.action === "suspend")
        stmts.push(
          env.DB.prepare(
            "INSERT INTO community_profiles(uid,nickname,suspended) VALUES (?,'Player',1) ON CONFLICT(uid) DO UPDATE SET suspended=1",
          ).bind(target.uid),
          env.DB.prepare("DELETE FROM community_library WHERE uid=?").bind(
            target.uid,
          ),
        );
    }
    await env.DB.batch(stmts);
    return jsonResponse({
      success: true,
    });
  });
  add("GET", "/admin/posts/:id", async (request, env, ctx) => {
    await requireAdmin(request, env);
    const id = text(ctx.params?.id, 100, true);
    const row = await env.DB.prepare(
      `SELECT ${POST_MODERATION_SELECT}
      FROM community_posts p
      LEFT JOIN community_profiles cp ON cp.uid=p.uid
      LEFT JOIN users u ON u.uid=p.uid
      WHERE p.id=?`,
    )
      .bind(id)
      .first<any>();
    if (!row) throw new CommunityError("Post not found", 404);
    const images =
      (
        await env.DB.prepare(
          `SELECT post_id,key FROM community_images
          WHERE post_id=? ORDER BY key`,
        )
          .bind(id)
          .all<any>()
      ).results || [];
    const reportRows =
      (
        await env.DB.prepare(
          `SELECT id,reporter_uid AS reporterUid,reason,status,
          created_at AS createdAt FROM community_reports
          WHERE target_type='post' AND target_id=?
          ORDER BY created_at DESC,id DESC LIMIT 50`,
        )
          .bind(id)
          .all<any>()
      ).results || [];
    const names = await profileNames(
      env,
      reportRows.map((report) => report.reporterUid),
    );
    const commentRows =
      (
        await env.DB.prepare(
          `SELECT c.id,c.uid,cp.nickname,c.parent_id AS parentId,c.body,
          c.hidden,c.created_at AS createdAt
          FROM community_comments c
          LEFT JOIN community_profiles cp ON cp.uid=c.uid
          WHERE c.post_id=? ORDER BY c.created_at,c.id LIMIT 100`,
        )
          .bind(id)
          .all<any>()
      ).results || [];
    return jsonResponse({
      post: moderationPost(
        request,
        env,
        row,
        images,
        await openPostReportCounts(env, [id]),
      ),
      reports: reportRows.map((report) => ({
        ...report,
        reporter: names.get(report.reporterUid) || "Player",
      })),
      comments: commentRows.map((comment) => ({
        id: comment.id,
        uid: comment.uid,
        nickname: safeName(comment.nickname),
        parentId: comment.parentId || null,
        body: comment.body,
        hidden: !!comment.hidden,
        createdAt: comment.createdAt,
      })),
    });
  });
}
