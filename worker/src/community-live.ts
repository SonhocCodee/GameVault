import {
  COMMUNITY_LIVE_PATH,
  COMMUNITY_LIVE_REPLAY_LIMIT,
  COMMUNITY_POST_ID,
  NOW_PLAYING_MAX_ENTRIES,
  NOW_PLAYING_TTL_MS,
  RECENT_PLAYING_MAX_ENTRIES,
  RECENT_PLAYING_TTL_MS,
  compareSemver,
  normalizeAppVersion,
  type CommunityAppUpdateAnnouncement,
  type CommunityBroadcastEvent,
  type CommunityNotifyPing,
  type CommunityNowPlayingSnapshot,
  type CommunityPostCreated,
  type NowPlayingPlayer,
  type RecentPlayingPlayer,
} from "../../src/shared/community-live.ts";
import type { CommunityComment } from "../../src/shared/community.ts";
import type { ShopLook } from "../../src/shared/shop.ts";
import { normalizeGameClassification } from "../../src/shared/game-classification.ts";
import type { Env, RouteHandler } from "./types.ts";
import { authenticate, base64UrlEncode, isAdminUser } from "./auth.ts";
import { trackerExe } from "../../src/shared/tracker-exe.ts";

type StoredPlayer = NowPlayingPlayer & {
  diagnostics?: { exeName: string | null; appVersion: string | null };
};
import { errorResponse, getClientIp, jsonResponse, PayloadTooLargeError, readJsonBody, timingSafeEqualStrings } from "./utils.ts";

declare const WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };

const MAX_LIVE_CONNECTIONS = 4096;
const MAX_LIVE_CONNECTIONS_PER_VISITOR = 12;

interface LiveState {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
    setAlarm?(scheduledTime: number | Date): Promise<void>;
    deleteAlarm?(): Promise<void>;
  };
  acceptWebSocket(socket: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

function send(socket: WebSocket, message: string) {
  try {
    socket.send(message);
  } catch {
    // A disconnected subscriber must not interrupt delivery to other clients.
  }
}

function emptyNowPlayingSnapshot(): CommunityNowPlayingSnapshot {
  return {
    type: "now-playing",
    players: [],
    recentPlayers: [],
    totalPlayers: 0,
    totalGames: 0,
  };
}

function isSameShopLook(a?: NowPlayingPlayer["shopLook"], b?: NowPlayingPlayer["shopLook"]): boolean {
  return (
    (a?.frame ?? null) === (b?.frame ?? null) &&
    (a?.name ?? null) === (b?.name ?? null) &&
    (a?.avatar ?? null) === (b?.avatar ?? null) &&
    (a?.banner ?? null) === (b?.banner ?? null)
  );
}

const MAX_BROADCAST_BATCH = 6;

function normalizeNonNegInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function normalizeTrimmedText(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

function normalizeBroadcastShopLook(raw: unknown): ShopLook | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const look: ShopLook = {};
  for (const slot of ["avatar", "frame", "banner", "name"] as const) {
    const val = src[slot];
    if (typeof val === "string" && val.trim() && val.trim().length <= 120) {
      look[slot] = val.trim();
    }
  }
  return Object.keys(look).length > 0 ? look : undefined;
}

function normalizeBroadcastComment(raw: unknown, expectedPostId: string): CommunityComment | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const id = normalizeTrimmedText(c.id, 100);
  const postId = normalizeTrimmedText(c.postId, 100);
  const uid = normalizeTrimmedText(c.uid, 160);
  const nickname = normalizeTrimmedText(c.nickname, 80);
  const body = typeof c.body === "string" && c.body.trim().length > 0 && c.body.length <= 2000 ? c.body : null;
  const createdAt = normalizeTrimmedText(c.createdAt, 64);
  if (!id || !postId || postId !== expectedPostId || !uid || !nickname || !body || !createdAt) {
    return null;
  }
  let parentId: string | null | undefined;
  if (c.parentId === null) parentId = null;
  else if (c.parentId !== undefined) {
    const cleanParent = normalizeTrimmedText(c.parentId, 100);
    if (!cleanParent) return null;
    parentId = cleanParent;
  }
  let avatarUrl: string | null | undefined;
  if (c.avatarUrl === null) avatarUrl = null;
  else if (c.avatarUrl !== undefined) {
    if (typeof c.avatarUrl !== "string" || c.avatarUrl.length > 512) return null;
    avatarUrl = c.avatarUrl;
  }
  const shopLook = normalizeBroadcastShopLook(c.shopLook);
  const vipTier =
    c.vipTier === null
      ? null
      : typeof c.vipTier === "number" && Number.isSafeInteger(c.vipTier) && c.vipTier >= 0
        ? c.vipTier
        : undefined;
  return {
    id,
    postId,
    ...(parentId !== undefined ? { parentId } : {}),
    uid,
    nickname,
    ...(avatarUrl !== undefined ? { avatarUrl } : {}),
    ...(shopLook ? { shopLook } : {}),
    ...(vipTier !== undefined ? { vipTier } : {}),
    body,
    createdAt,
  };
}

export function normalizeBroadcastEvent(raw: unknown): CommunityBroadcastEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const incoming = raw as Record<string, unknown>;
  if (incoming.type === "admin-notice-changed") return { type: "admin-notice-changed" };
  if (
    incoming.type === "post-deleted" &&
    typeof incoming.postId === "string" &&
    COMMUNITY_POST_ID.test(incoming.postId)
  ) {
    return { type: "post-deleted", postId: incoming.postId };
  }
  if (incoming.type === "notify") {
    const uid = normalizeTrimmedText(incoming.uid, 160);
    if (!uid) return null;
    const kind = typeof incoming.kind === "string" ? incoming.kind.trim().slice(0, 40) : "";
    const gameKey = typeof incoming.gameKey === "string" ? incoming.gameKey.trim().slice(0, 100) : "";
    const gameTitle = typeof incoming.gameTitle === "string" ? incoming.gameTitle.trim().slice(0, 160) : "";
    return {
      type: "notify",
      uid,
      ...(kind ? { kind } : {}),
      ...(gameKey ? { gameKey } : {}),
      ...(gameTitle ? { gameTitle } : {}),
    };
  }
  if (
    incoming.type === "post-like" &&
    typeof incoming.postId === "string" &&
    COMMUNITY_POST_ID.test(incoming.postId) &&
    typeof incoming.liked === "boolean"
  ) {
    const likes = normalizeNonNegInt(incoming.likes);
    const actorUid = normalizeTrimmedText(incoming.actorUid, 160);
    if (likes === undefined || !actorUid) return null;
    return {
      type: "post-like",
      postId: incoming.postId,
      likes,
      actorUid,
      liked: incoming.liked,
    };
  }
  if (
    incoming.type === "comment-created" &&
    typeof incoming.postId === "string" &&
    COMMUNITY_POST_ID.test(incoming.postId)
  ) {
    const comment = normalizeBroadcastComment(incoming.comment, incoming.postId);
    if (!comment) return null;
    const commentsCount = normalizeNonNegInt(incoming.commentsCount);
    if (incoming.commentsCount !== undefined && commentsCount === undefined) return null;
    return {
      type: "comment-created",
      postId: incoming.postId,
      comment,
      ...(commentsCount !== undefined ? { commentsCount } : {}),
    };
  }
  if (
    incoming.type === "comment-deleted" &&
    typeof incoming.postId === "string" &&
    COMMUNITY_POST_ID.test(incoming.postId)
  ) {
    const commentId = normalizeTrimmedText(incoming.commentId, 100);
    if (!commentId) return null;
    const deletedCount = normalizeNonNegInt(incoming.deletedCount);
    if (incoming.deletedCount !== undefined && deletedCount === undefined) return null;
    const commentsCount = normalizeNonNegInt(incoming.commentsCount);
    if (incoming.commentsCount !== undefined && commentsCount === undefined) return null;
    return {
      type: "comment-deleted",
      postId: incoming.postId,
      commentId,
      ...(deletedCount !== undefined ? { deletedCount } : {}),
      ...(commentsCount !== undefined ? { commentsCount } : {}),
    };
  }
  return null;
}

export class CommunityLive {
  private readonly state: LiveState;
  private recent: CommunityPostCreated[] = [];
  private nowPlaying = new Map<string, StoredPlayer>();
  private recentPlaying = new Map<string, RecentPlayingPlayer>();
  private latestAppRelease: { version: string; publishedAt: string } | null = null;

  constructor(state: LiveState) {
    this.state = state;
    void state.blockConcurrencyWhile(async () => {
      const [recent, savedPlaying, savedRecent, savedLatestRelease] = await Promise.all([
        state.storage.get<CommunityPostCreated[]>("recent"),
        state.storage.get<NowPlayingPlayer[]>("nowPlaying"),
        state.storage.get<RecentPlayingPlayer[]>("recentPlaying"),
        state.storage.get<{ version?: unknown; publishedAt?: unknown }>("latestAppRelease"),
      ]);
      this.recent = recent ?? [];
      if (savedLatestRelease && typeof savedLatestRelease === "object") {
        const normalizedVersion = normalizeAppVersion(savedLatestRelease.version);
        if (normalizedVersion) {
          this.latestAppRelease = {
            version: normalizedVersion,
            publishedAt:
              typeof savedLatestRelease.publishedAt === "string" &&
              savedLatestRelease.publishedAt.trim()
                ? savedLatestRelease.publishedAt
                : new Date(0).toISOString(),
          };
        }
      }
      const now = Date.now();
      if (Array.isArray(savedPlaying)) {
        for (const entry of savedPlaying) {
          if (
            entry &&
            typeof entry.uid === "string" &&
            entry.uid &&
            typeof entry.gameKey === "string" &&
            entry.gameKey &&
            typeof entry.title === "string" &&
            entry.title &&
            Number.isFinite(entry.updatedAt) &&
            now - entry.updatedAt <= NOW_PLAYING_TTL_MS
          ) {
            this.nowPlaying.set(entry.uid, entry);
          }
        }
      }
      if (Array.isArray(savedRecent)) {
        for (const entry of savedRecent) {
          if (
            entry &&
            typeof entry.uid === "string" &&
            entry.uid &&
            typeof entry.gameKey === "string" &&
            entry.gameKey &&
            typeof entry.title === "string" &&
            entry.title &&
            Number.isFinite(entry.endedAtMs) &&
            now - entry.endedAtMs <= RECENT_PLAYING_TTL_MS
          ) {
            this.recentPlaying.set(
              `${entry.uid}|${entry.gameKey.toLowerCase()}`,
              entry,
            );
          }
        }
      }
    });
  }

  private archiveToRecent(
    entry: NowPlayingPlayer,
    endedAtMs: number,
    now = Date.now(),
  ): boolean {
    if (!Number.isFinite(endedAtMs) || now - endedAtMs > RECENT_PLAYING_TTL_MS) {
      return false;
    }
    const key = `${entry.uid}|${entry.gameKey.toLowerCase()}`;
    this.recentPlaying.set(key, {
      uid: entry.uid,
      nickname: entry.nickname,
      avatarUrl: entry.avatarUrl ?? null,
      ...(entry.shopLook ? { shopLook: entry.shopLook } : {}),
      gameKey: entry.gameKey,
      title: entry.title,
      steamId: entry.steamId ?? null,
      coverUrl: entry.coverUrl ?? null,
      bannerUrl: entry.bannerUrl ?? null,
      startedAt: entry.startedAt,
      endedAt: new Date(endedAtMs).toISOString(),
      endedAtMs,
    });
    if (this.recentPlaying.size > RECENT_PLAYING_MAX_ENTRIES) {
      const ordered = Array.from(this.recentPlaying.entries()).sort(
        (a, b) => a[1].endedAtMs - b[1].endedAtMs,
      );
      const overflow = this.recentPlaying.size - RECENT_PLAYING_MAX_ENTRIES;
      for (let i = 0; i < overflow; i += 1) {
        this.recentPlaying.delete(ordered[i][0]);
      }
    }
    return true;
  }

  private pruneExpired(now = Date.now()): boolean {
    let pruned = false;
    for (const [uid, entry] of this.nowPlaying.entries()) {
      if (!Number.isFinite(entry.updatedAt) || now - entry.updatedAt > NOW_PLAYING_TTL_MS) {
        this.nowPlaying.delete(uid);
        if (Number.isFinite(entry.updatedAt)) {
          this.archiveToRecent(entry, Math.min(now, entry.updatedAt), now);
        }
        pruned = true;
      }
    }
    for (const [key, entry] of this.recentPlaying.entries()) {
      if (!Number.isFinite(entry.endedAtMs) || now - entry.endedAtMs > RECENT_PLAYING_TTL_MS) {
        this.recentPlaying.delete(key);
        pruned = true;
      }
    }
    return pruned;
  }

  private buildNowPlayingSnapshot(now = Date.now()): CommunityNowPlayingSnapshot {
    this.pruneExpired(now);
    // Both public HTTP and WebSocket snapshots must exclude admin-only fields.
    const players = Array.from(this.nowPlaying.values(), ({ diagnostics, ...player }) => player).sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return a.uid.localeCompare(b.uid);
    });
    const livePairs = new Set(
      players.map((player) => `${player.uid}|${player.gameKey.toLowerCase()}`),
    );
    const recentPlayers = Array.from(this.recentPlaying.values())
      .filter((entry) => !livePairs.has(`${entry.uid}|${entry.gameKey.toLowerCase()}`))
      .sort((a, b) => {
        if (b.endedAtMs !== a.endedAtMs) return b.endedAtMs - a.endedAtMs;
        return a.uid.localeCompare(b.uid);
      });
    const distinctGames = new Set(players.map((player) => player.gameKey.toLowerCase()));
    return {
      type: "now-playing",
      players,
      recentPlayers,
      totalPlayers: players.length,
      totalGames: distinctGames.size,
    };
  }

  private async syncAlarm(now = Date.now()): Promise<void> {
    if (this.nowPlaying.size === 0 && this.recentPlaying.size === 0) {
      await this.state.storage.deleteAlarm?.();
      return;
    }
    let earliestExpiry = Infinity;
    for (const entry of this.nowPlaying.values()) {
      const candidate = entry.updatedAt + NOW_PLAYING_TTL_MS + 1000;
      if (candidate < earliestExpiry) earliestExpiry = candidate;
    }
    for (const entry of this.recentPlaying.values()) {
      const candidate = entry.endedAtMs + RECENT_PLAYING_TTL_MS + 1000;
      if (candidate < earliestExpiry) earliestExpiry = candidate;
    }
    const nextAt = Math.max(now + 1000, earliestExpiry);
    await this.state.storage.setAlarm?.(nextAt);
  }

  private async persistAndBroadcastNowPlaying(broadcast: boolean, now = Date.now()): Promise<void> {
    const snapshot = this.buildNowPlayingSnapshot(now);
    await Promise.all([
      this.state.storage.put("nowPlaying", Array.from(this.nowPlaying.values())),
      this.state.storage.put("recentPlaying", Array.from(this.recentPlaying.values())),
    ]);
    await this.syncAlarm(now);
    if (broadcast) {
      const message = JSON.stringify(snapshot);
      for (const socket of this.state.getWebSockets()) send(socket, message);
    }
  }

  async alarm(): Promise<void> {
    await this.state.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const pruned = this.pruneExpired(now);
      if (pruned) {
        await this.persistAndBroadcastNowPlaying(true, now);
      } else {
        await this.syncAlarm(now);
      }
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/publish") {
      const postId = await request.text();
      if (!COMMUNITY_POST_ID.test(postId)) return errorResponse("Invalid post ID", 400);
      return this.state.blockConcurrencyWhile(async () => {
        const event: CommunityPostCreated = {
          type: "post-created",
          postId,
          sequence: (this.recent.at(-1)?.sequence ?? 0) + 1,
        };
        const recent = [...this.recent, event].slice(-COMMUNITY_LIVE_REPLAY_LIMIT);
        await this.state.storage.put("recent", recent);
        this.recent = recent;
        const message = JSON.stringify(event);
        for (const socket of this.state.getWebSockets()) send(socket, message);
        return new Response(null, { status: 204 });
      });
    }

    if (request.method === "POST" && url.pathname === "/broadcast") {
      let incoming: unknown;
      try {
        incoming = await request.json();
      } catch {
        return errorResponse("Invalid broadcast payload", 400);
      }
      const events: CommunityBroadcastEvent[] = [];
      if (
        incoming &&
        typeof incoming === "object" &&
        !Array.isArray(incoming) &&
        Array.isArray((incoming as { events?: unknown }).events)
      ) {
        const rawList = (incoming as { events: unknown[] }).events;
        if (rawList.length === 0 || rawList.length > MAX_BROADCAST_BATCH) {
          return errorResponse("Invalid broadcast payload", 400);
        }
        for (const item of rawList) {
          const event = normalizeBroadcastEvent(item);
          if (!event) return errorResponse("Invalid broadcast payload", 400);
          events.push(event);
        }
      } else {
        const event = normalizeBroadcastEvent(incoming);
        if (!event) return errorResponse("Invalid broadcast payload", 400);
        events.push(event);
      }
      const sockets = this.state.getWebSockets();
      for (const event of events) {
        const message = JSON.stringify(event);
        for (const socket of sockets) send(socket, message);
      }
      return new Response(null, { status: 204 });
    }

    if (request.method === "POST" && url.pathname === "/app-update") {
      let incoming: { version?: unknown; publishedAt?: unknown };
      try {
        incoming = (await request.json()) as { version?: unknown; publishedAt?: unknown };
      } catch {
        return errorResponse("Invalid app-update payload", 400);
      }
      const version = normalizeAppVersion(incoming?.version);
      if (!version) return errorResponse("Invalid release version", 400);

      let publishedAt = new Date().toISOString();
      if (typeof incoming?.publishedAt === "string" && incoming.publishedAt.trim()) {
        const parsedMs = Date.parse(incoming.publishedAt.trim());
        if (!Number.isNaN(parsedMs)) {
          publishedAt = new Date(parsedMs).toISOString();
        }
      }

      return this.state.blockConcurrencyWhile(async () => {
        const sockets = this.state.getWebSockets();
        if (this.latestAppRelease && compareSemver(version, this.latestAppRelease.version) < 0) {
          return jsonResponse(
            {
              ok: true,
              ignored: true,
              version: this.latestAppRelease.version,
              publishedAt: this.latestAppRelease.publishedAt,
              clients: sockets.length,
            },
            200,
            { "Cache-Control": "no-store" },
          );
        }

        this.latestAppRelease = { version, publishedAt };
        await this.state.storage.put("latestAppRelease", this.latestAppRelease);

        const event: CommunityAppUpdateAnnouncement = {
          type: "app-update",
          version,
          publishedAt,
        };
        const message = JSON.stringify(event);
        for (const socket of sockets) send(socket, message);
        return jsonResponse(
          { ok: true, version, publishedAt, clients: sockets.length },
          200,
          { "Cache-Control": "no-store" },
        );
      });
    }

    if (url.pathname === "/tracker-admin" || url.pathname === "/tracker-rules") {
      const admin = url.pathname === "/tracker-admin";
      return this.state.blockConcurrencyWhile(async () => {
        const blocked = new Set(await this.state.storage.get<string[]>("blockedExecutables") ?? []);
        if (admin && request.method === "PUT") {
          const body = await request.json() as { exeName?: unknown; blocked?: unknown };
          const name = trackerExe(body?.exeName)?.toLowerCase();
          if (!name || typeof body.blocked !== "boolean") return errorResponse("Invalid executable", 400);
          if (body.blocked) blocked.add(name);
          else blocked.delete(name);
          if (blocked.size > 256) return errorResponse("Block list full", 409);
          await this.state.storage.put("blockedExecutables", [...blocked]);
        }
        const players = admin ? Array.from(this.nowPlaying.values())
          .filter(p => p.diagnostics && Date.now() - p.updatedAt <= NOW_PLAYING_TTL_MS)
          .map(p => ({ uid: p.uid, gameKey: p.gameKey, startedAt: p.startedAt, ...p.diagnostics })) : undefined;
        return jsonResponse({ blocked: [...blocked].sort(), players }, 200, { "Cache-Control": "no-store" });
      });
    }

    if (request.method === "PUT" && url.pathname === "/now-playing") {
      let incoming: StoredPlayer;
      try {
        incoming = (await request.json()) as NowPlayingPlayer;
      } catch {
        return errorResponse("Invalid now-playing payload", 400);
      }
      if (
        !incoming ||
        typeof incoming.uid !== "string" ||
        !incoming.uid.trim() ||
        typeof incoming.gameKey !== "string" ||
        !incoming.gameKey.trim() ||
        typeof incoming.title !== "string" ||
        !incoming.title.trim()
      ) {
        return errorResponse("Invalid now-playing payload", 400);
      }
      return this.state.blockConcurrencyWhile(async () => {
        const now = Date.now();
        const pruned = this.pruneExpired(now);
        const uid = incoming.uid.trim();
        const prev = this.nowPlaying.get(uid);
        const sameGame = Boolean(prev && prev.gameKey === incoming.gameKey);
        const normalizedClassification =
          incoming.classification === null
            ? null
            : normalizeGameClassification(incoming.classification) ?? undefined;
        const normalizedPlayMode =
          incoming.playMode === "online" || incoming.playMode === "offline"
            ? incoming.playMode
            : undefined;
        const normalizedDiscordLinked =
          typeof incoming.discordLinked === "boolean"
            ? incoming.discordLinked
            : undefined;
        const entry: StoredPlayer = {
          diagnostics: incoming.diagnostics,
          uid,
          nickname: String(incoming.nickname || "Player").slice(0, 60),
          avatarUrl: incoming.avatarUrl ?? null,
          shopLook: incoming.shopLook,
          gameKey: incoming.gameKey.trim().slice(0, 100),
          title: incoming.title.trim().slice(0, 160),
          steamId:
            typeof incoming.steamId === "number" &&
            Number.isInteger(incoming.steamId) &&
            incoming.steamId > 0 &&
            incoming.steamId < 2147483647
              ? incoming.steamId
              : null,
          coverUrl: incoming.coverUrl ?? null,
          bannerUrl: incoming.bannerUrl ?? null,
          ...(normalizedClassification !== undefined
            ? { classification: normalizedClassification }
            : {}),
          ...(normalizedPlayMode !== undefined
            ? { playMode: normalizedPlayMode }
            : {}),
          ...(normalizedDiscordLinked !== undefined
            ? { discordLinked: normalizedDiscordLinked }
            : {}),
          startedAt: sameGame && prev?.startedAt ? prev.startedAt : incoming.startedAt || new Date(now).toISOString(),
          updatedAt: Number.isFinite(incoming.updatedAt) ? incoming.updatedAt : now,
        };
        const changed =
          !prev ||
          prev.gameKey !== entry.gameKey ||
          prev.title !== entry.title ||
          prev.coverUrl !== entry.coverUrl ||
          (prev.bannerUrl ?? null) !== (entry.bannerUrl ?? null) ||
          prev.nickname !== entry.nickname ||
          prev.avatarUrl !== entry.avatarUrl ||
          prev.steamId !== entry.steamId ||
          (prev.classification ?? null) !== (entry.classification ?? null) ||
          (prev.playMode ?? null) !== (entry.playMode ?? null) ||
          (prev.discordLinked ?? null) !== (entry.discordLinked ?? null) ||
          !isSameShopLook(prev.shopLook, entry.shopLook);

        if (prev && prev.gameKey.toLowerCase() !== entry.gameKey.toLowerCase()) {
          this.archiveToRecent(prev, now, now);
        }
        const clearedRecent = this.recentPlaying.delete(
          `${uid}|${entry.gameKey.toLowerCase()}`,
        );

        this.nowPlaying.set(uid, entry);
        if (this.nowPlaying.size > NOW_PLAYING_MAX_ENTRIES) {
          const ordered = Array.from(this.nowPlaying.entries()).sort(
            (a, b) => a[1].updatedAt - b[1].updatedAt,
          );
          const overflow = this.nowPlaying.size - NOW_PLAYING_MAX_ENTRIES;
          for (let i = 0; i < overflow; i += 1) {
            this.nowPlaying.delete(ordered[i][0]);
          }
        }
        await this.persistAndBroadcastNowPlaying(
          changed || clearedRecent || pruned,
          now,
        );
        return new Response(null, { status: 204 });
      });
    }

    if (request.method === "DELETE" && url.pathname === "/now-playing") {
      const uid = (await request.text()).trim();
      if (!uid) return errorResponse("Invalid user ID", 400);
      const purgeRecent = url.searchParams.get("purgeRecent") === "1";
      return this.state.blockConcurrencyWhile(async () => {
        const now = Date.now();
        const pruned = this.pruneExpired(now);
        const prev = this.nowPlaying.get(uid);
        const removed = this.nowPlaying.delete(uid);
        let recentChanged = false;
        if (purgeRecent) {
          for (const [key, entry] of this.recentPlaying.entries()) {
            if (entry.uid === uid) {
              this.recentPlaying.delete(key);
              recentChanged = true;
            }
          }
        } else if (prev) {
          recentChanged = this.archiveToRecent(prev, now, now);
        }
        if (removed || recentChanged || pruned) {
          await this.persistAndBroadcastNowPlaying(true, now);
        }
        return new Response(null, { status: 204 });
      });
    }

    if (request.method === "GET" && url.pathname === "/now-playing") {
      return this.state.blockConcurrencyWhile(async () => {
        const now = Date.now();
        const pruned = this.pruneExpired(now);
        const snapshot = this.buildNowPlayingSnapshot(now);
        if (pruned) {
          await Promise.all([
            this.state.storage.put("nowPlaying", Array.from(this.nowPlaying.values())),
            this.state.storage.put("recentPlaying", Array.from(this.recentPlaying.values())),
          ]);
          await this.syncAlarm(now);
        }
        return jsonResponse(snapshot, 200, { "Cache-Control": "no-store" });
      });
    }

    if (request.method !== "GET" || url.pathname !== COMMUNITY_LIVE_PATH ||
        request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return errorResponse("WebSocket upgrade required", 426);
    }

    const ip = request.headers.get("X-Internal-Client-IP") || request.headers.get("CF-Connecting-IP");
    const visitor = ip ? await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip)) : null;
    const visitorTag = visitor ? `visitor:${base64UrlEncode(visitor)}` : null;
    if ((visitorTag && this.state.getWebSockets(visitorTag).length >= MAX_LIVE_CONNECTIONS_PER_VISITOR) ||
        this.state.getWebSockets().length >= MAX_LIVE_CONNECTIONS) {
      return errorResponse("Live feed has too many connections", 429, { "Retry-After": "60" });
    }
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1], visitorTag ? [visitorTag] : undefined);
    const latest = this.recent.at(-1)?.sequence ?? 0;
    const after = Number(url.searchParams.get("after") ?? latest);
    if (Number.isSafeInteger(after) && after >= 0 && after < latest) {
      for (const event of this.recent) {
        if (event.sequence > after) send(pair[1], JSON.stringify(event));
      }
    }
    send(pair[1], JSON.stringify({ type: "ready", sequence: latest }));
    send(pair[1], JSON.stringify(this.buildNowPlayingSnapshot()));
    if (this.latestAppRelease) {
      send(
        pair[1],
        JSON.stringify({
          type: "app-update",
          version: this.latestAppRelease.version,
          publishedAt: this.latestAppRelease.publishedAt,
        } satisfies CommunityAppUpdateAnnouncement),
      );
    }
    const init: ResponseInit & { webSocket: WebSocket } = { status: 101, webSocket: pair[0] };
    return new Response(null, init);
  }

  webSocketMessage(socket: WebSocket) {
    // Subscribers are read-only; only the Worker can publish via the binding.
    socket.close(1008, "Read-only stream");
  }

  webSocketClose(socket: WebSocket, code: number) {
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) socket.close(code);
    else socket.close();
  }
}

function liveHub(env: Env) {
  const namespace = env.COMMUNITY_LIVE;
  return namespace?.get(namespace.idFromName("public-feed"));
}

export const handleCommunityLive: RouteHandler = (request, env) => {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return errorResponse("WebSocket upgrade required", 426);
  }
  const hub = liveHub(env);
  if (!hub) return errorResponse("Live feed unavailable", 503);
  const headers = new Headers(request.headers);
  headers.delete("X-Internal-Client-IP");
  headers.set("X-Internal-Client-IP", getClientIp(request, env));
  const forwarded = new Request(request.url, {
    method: request.method,
    headers,
  });
  return hub.fetch(forwarded);
};

export async function broadcastCommunityPost(env: Env, postId: string) {
  const hub = liveHub(env);
  if (!hub) return;
  try {
    const response = await hub.fetch(new Request("https://community-live.internal/publish", {
      method: "POST",
      body: postId,
    }));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.warn("[community-live] Could not announce saved post", error);
  }
}

export async function broadcastCommunityLiveEvents(
  env: Env,
  events: readonly CommunityBroadcastEvent[],
  label = "live events",
): Promise<void> {
  const hub = liveHub(env);
  if (!hub || events.length === 0) return;
  try {
    const body = events.length === 1 ? events[0] : { events };
    const response = await hub.fetch(new Request("https://community-live.internal/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.warn(`[community-live] Could not broadcast ${label}`, error);
  }
}

async function broadcastLiveEvent(
  env: Env,
  payload: CommunityBroadcastEvent,
  label: string,
): Promise<void> {
  await broadcastCommunityLiveEvents(env, [payload], label);
}

export async function broadcastCommunityPostDeleted(env: Env, postId: string): Promise<void> {
  if (!COMMUNITY_POST_ID.test(postId)) return;
  await broadcastLiveEvent(env, { type: "post-deleted", postId }, "deleted post");
}

export async function broadcastCommunityNotify(
  env: Env,
  uid: string,
  options?: { kind?: string; gameKey?: string; gameTitle?: string },
): Promise<void> {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) return;
  const kind = typeof options?.kind === "string" ? options.kind.trim().slice(0, 40) : "";
  const gameKey = typeof options?.gameKey === "string" ? options.gameKey.trim().slice(0, 100) : "";
  const gameTitle = typeof options?.gameTitle === "string" ? options.gameTitle.trim().slice(0, 160) : "";
  await broadcastLiveEvent(
    env,
    {
      type: "notify",
      uid: cleanUid,
      ...(kind ? { kind } : {}),
      ...(gameKey ? { gameKey } : {}),
      ...(gameTitle ? { gameTitle } : {}),
    },
    "notification ping",
  );
}

// Only the shared block list is cached, never admin diagnostics or credentials.
const TRACKER_RULES_CACHE_KEY = "https://tracker-rules.cache.internal/v1";
function getDefaultCache(): Cache | null {
  return typeof caches !== "undefined" && caches && "default" in caches
    ? (caches as CacheStorage & { default: Cache }).default
    : null;
}

export const handleTrackerRules: RouteHandler = async (request, env) => {
  if (!await authenticate(request, env)) return errorResponse("Unauthorized", 401);
  const cache = getDefaultCache();
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, max-age=86400" };
  const cached = await cache?.match(TRACKER_RULES_CACHE_KEY).catch(() => undefined);
  if (cached) return new Response(cached.body, { headers });

  const hub = liveHub(env);
  if (!hub) return errorResponse("Live feed unavailable", 503);
  const res = await hub.fetch(new Request("https://community-live.internal/tracker-rules"));
  if (!res.ok) return res;
  const bodyText = await res.text();
  if (cache) {
    await cache.put(TRACKER_RULES_CACHE_KEY, new Response(bodyText, {
      headers: { ...headers, "Cache-Control": "public, max-age=86400" },
    })).catch(() => {});
  }
  return new Response(bodyText, { headers });
};

export const handleTrackerAdmin: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) return errorResponse("Unauthorized", 401);
  if (!isAdminUser(user, env)) return errorResponse("Forbidden", 403);
  const hub = liveHub(env);
  if (!hub) return errorResponse("Live feed unavailable", 503);
  let body: string | undefined;
  if (request.method === "PUT") {
    try {
      body = JSON.stringify(await readJsonBody(request, 1024));
    } catch {
      return errorResponse("Invalid tracker rule", 400);
    }
  }
  const res = await hub.fetch(new Request("https://community-live.internal/tracker-admin", { method: request.method, body }));
  if (request.method === "PUT" && res.ok) {
    // Cache API deletion is local; other data centers expire within 24 hours.
    await getDefaultCache()?.delete(TRACKER_RULES_CACHE_KEY).catch(() => {});
  }
  return res;
};

export async function updateCommunityNowPlaying(
  env: Env, player: NowPlayingPlayer, info?: { exeName: unknown; appVersion: unknown },
): Promise<void> {
  const hub = liveHub(env);
  if (!hub) return;
  try {
    const response = await hub.fetch(new Request("https://community-live.internal/now-playing", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...player,
        diagnostics: { exeName: trackerExe(info?.exeName), appVersion: normalizeAppVersion(info?.appVersion) },
      }),
    }));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.warn("[community-live] Could not update now-playing state", error);
  }
}

export async function clearCommunityNowPlaying(
  env: Env,
  uid: string,
  options?: { purgeRecent?: boolean },
): Promise<void> {
  const hub = liveHub(env);
  if (!hub || !uid) return;
  try {
    const qs = options?.purgeRecent ? "?purgeRecent=1" : "";
    const response = await hub.fetch(new Request(`https://community-live.internal/now-playing${qs}`, {
      method: "DELETE",
      body: uid,
    }));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.warn("[community-live] Could not clear now-playing state", error);
  }
}

export async function getCommunityNowPlaying(env: Env): Promise<CommunityNowPlayingSnapshot> {
  const hub = liveHub(env);
  if (!hub) return emptyNowPlayingSnapshot();
  try {
    const response = await hub.fetch(new Request("https://community-live.internal/now-playing", {
      method: "GET",
    }));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as CommunityNowPlayingSnapshot;
    if (!data || !Array.isArray(data.players)) return emptyNowPlayingSnapshot();
    return data;
  } catch (error) {
    console.warn("[community-live] Could not load now-playing snapshot", error);
    return emptyNowPlayingSnapshot();
  }
}

export async function broadcastAppUpdate(
  env: Env,
  payload: { version: string; publishedAt?: string },
): Promise<{ ok: boolean; ignored?: boolean; version: string; publishedAt: string; clients: number } | null> {
  const hub = liveHub(env);
  if (!hub) return null;
  const response = await hub.fetch(
    new Request("https://community-live.internal/app-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as {
    ok: boolean;
    ignored?: boolean;
    version: string;
    publishedAt: string;
    clients: number;
  };
}

export const handleInternalReleaseNotify: RouteHandler = async (request, env) => {
  const secret = typeof env.RELEASE_NOTIFY_SECRET === "string" ? env.RELEASE_NOTIFY_SECRET.trim() : "";
  if (secret.length < 32) {
    return errorResponse("Release notify secret not configured", 503, { "Cache-Control": "no-store" });
  }

  const authHeader = request.headers.get("Authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  const provided = match?.[1]?.trim() || "";
  if (!provided || !timingSafeEqualStrings(provided, secret)) {
    return errorResponse("Unauthorized", 401, { "Cache-Control": "no-store" });
  }

  let body: any;
  try {
    body = await readJsonBody(request, 8192);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      throw err;
    }
    return errorResponse("Invalid JSON body", 400, { "Cache-Control": "no-store" });
  }

  const version = normalizeAppVersion(body?.version ?? body?.tag);
  if (!version) {
    return errorResponse("Invalid release version", 400, { "Cache-Control": "no-store" });
  }

  let publishedAt = new Date().toISOString();
  if (typeof body?.publishedAt === "string" && body.publishedAt.trim()) {
    const parsedMs = Date.parse(body.publishedAt.trim());
    if (!Number.isNaN(parsedMs)) {
      publishedAt = new Date(parsedMs).toISOString();
    }
  }

  const result = await broadcastAppUpdate(env, { version, publishedAt });
  if (!result) {
    return errorResponse("Live feed unavailable", 503, { "Cache-Control": "no-store" });
  }

  return jsonResponse(result, 200, { "Cache-Control": "no-store" });
};
