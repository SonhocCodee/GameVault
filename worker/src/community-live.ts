import {
  COMMUNITY_LIVE_PATH,
  COMMUNITY_LIVE_REPLAY_LIMIT,
  COMMUNITY_POST_ID,
  NOW_PLAYING_MAX_ENTRIES,
  NOW_PLAYING_TTL_MS,
  type CommunityNowPlayingSnapshot,
  type CommunityPostCreated,
  type NowPlayingPlayer,
} from "../../src/shared/community-live.ts";
import type { Env, RouteHandler } from "./types.ts";
import { base64UrlEncode } from "./auth.ts";
import { errorResponse, getClientIp, jsonResponse } from "./utils.ts";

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

export class CommunityLive {
  private readonly state: LiveState;
  private recent: CommunityPostCreated[] = [];
  private nowPlaying = new Map<string, NowPlayingPlayer>();

  constructor(state: LiveState) {
    this.state = state;
    void state.blockConcurrencyWhile(async () => {
      const [recent, savedPlaying] = await Promise.all([
        state.storage.get<CommunityPostCreated[]>("recent"),
        state.storage.get<NowPlayingPlayer[]>("nowPlaying"),
      ]);
      this.recent = recent ?? [];
      if (Array.isArray(savedPlaying)) {
        const now = Date.now();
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
    });
  }

  private pruneExpired(now = Date.now()): boolean {
    let pruned = false;
    for (const [uid, entry] of this.nowPlaying.entries()) {
      if (!Number.isFinite(entry.updatedAt) || now - entry.updatedAt > NOW_PLAYING_TTL_MS) {
        this.nowPlaying.delete(uid);
        pruned = true;
      }
    }
    return pruned;
  }

  private buildNowPlayingSnapshot(now = Date.now()): CommunityNowPlayingSnapshot {
    this.pruneExpired(now);
    const players = Array.from(this.nowPlaying.values()).sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return a.uid.localeCompare(b.uid);
    });
    const distinctGames = new Set(players.map((player) => player.gameKey.toLowerCase()));
    return {
      type: "now-playing",
      players,
      totalPlayers: players.length,
      totalGames: distinctGames.size,
    };
  }

  private async syncAlarm(now = Date.now()): Promise<void> {
    if (this.nowPlaying.size === 0) {
      await this.state.storage.deleteAlarm?.();
      return;
    }
    let earliest = Infinity;
    for (const entry of this.nowPlaying.values()) {
      if (entry.updatedAt < earliest) earliest = entry.updatedAt;
    }
    const nextAt = Math.max(now + 1000, earliest + NOW_PLAYING_TTL_MS + 1000);
    await this.state.storage.setAlarm?.(nextAt);
  }

  private async persistAndBroadcastNowPlaying(broadcast: boolean, now = Date.now()): Promise<void> {
    const snapshot = this.buildNowPlayingSnapshot(now);
    await this.state.storage.put("nowPlaying", snapshot.players);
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

    if (request.method === "PUT" && url.pathname === "/now-playing") {
      let incoming: NowPlayingPlayer;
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
        const entry: NowPlayingPlayer = {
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
          startedAt: sameGame && prev?.startedAt ? prev.startedAt : incoming.startedAt || new Date(now).toISOString(),
          updatedAt: Number.isFinite(incoming.updatedAt) ? incoming.updatedAt : now,
        };
        const changed =
          !prev ||
          prev.gameKey !== entry.gameKey ||
          prev.title !== entry.title ||
          prev.coverUrl !== entry.coverUrl ||
          prev.nickname !== entry.nickname ||
          prev.avatarUrl !== entry.avatarUrl ||
          prev.steamId !== entry.steamId ||
          !isSameShopLook(prev.shopLook, entry.shopLook);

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
        await this.persistAndBroadcastNowPlaying(changed || pruned, now);
        return new Response(null, { status: 204 });
      });
    }

    if (request.method === "DELETE" && url.pathname === "/now-playing") {
      const uid = (await request.text()).trim();
      if (!uid) return errorResponse("Invalid user ID", 400);
      return this.state.blockConcurrencyWhile(async () => {
        const now = Date.now();
        const pruned = this.pruneExpired(now);
        const removed = this.nowPlaying.delete(uid);
        if (removed || pruned) {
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
          await this.state.storage.put("nowPlaying", snapshot.players);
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

export async function updateCommunityNowPlaying(env: Env, player: NowPlayingPlayer): Promise<void> {
  const hub = liveHub(env);
  if (!hub) return;
  try {
    const response = await hub.fetch(new Request("https://community-live.internal/now-playing", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(player),
    }));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.warn("[community-live] Could not update now-playing state", error);
  }
}

export async function clearCommunityNowPlaying(env: Env, uid: string): Promise<void> {
  const hub = liveHub(env);
  if (!hub || !uid) return;
  try {
    const response = await hub.fetch(new Request("https://community-live.internal/now-playing", {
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
