import {
  COMMUNITY_LIVE_PATH,
  COMMUNITY_LIVE_REPLAY_LIMIT,
  COMMUNITY_POST_ID,
  type CommunityPostCreated,
} from "../../src/shared/community-live.ts";
import type { Env, RouteHandler } from "./types.ts";
import { base64UrlEncode } from "./auth.ts";
import { errorResponse } from "./utils.ts";

declare const WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };

const MAX_LIVE_CONNECTIONS = 4096;
const MAX_LIVE_CONNECTIONS_PER_VISITOR = 12;

interface LiveState {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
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

export class CommunityLive {
  private readonly state: LiveState;
  private recent: CommunityPostCreated[] = [];

  constructor(state: LiveState) {
    this.state = state;
    void state.blockConcurrencyWhile(async () => {
      this.recent = await state.storage.get<CommunityPostCreated[]>("recent") ?? [];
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

    if (request.method !== "GET" || url.pathname !== COMMUNITY_LIVE_PATH ||
        request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return errorResponse("WebSocket upgrade required", 426);
    }

    const ip = request.headers.get("CF-Connecting-IP");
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
  return liveHub(env)?.fetch(request) ?? errorResponse("Live feed unavailable", 503);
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
