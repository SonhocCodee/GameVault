import {
  COMMUNITY_LIVE_PATH,
  COMMUNITY_POST_ID,
  type CommunityNowPlayingSnapshot,
  type NowPlayingPlayer,
} from "../../shared/community-live.ts";
import type { CommunityPost } from "../../shared/community.ts";
import type { CommunityLiveNotifyEvent } from "../../shared/types.ts";

export interface LiveFeedHandlers {
  onPost?: (postId: string) => void;
  onPostDeleted?: (postId: string) => void;
  onNotify?: (uid: string, event?: CommunityLiveNotifyEvent) => void;
  onNowPlaying?: (snapshot: CommunityNowPlayingSnapshot) => void;
}

export function mergeFeedPosts(...lists: CommunityPost[][]): CommunityPost[] {
  const posts = new Map<string, CommunityPost>();
  for (const list of lists) for (const post of list) posts.set(post.id, post);
  return Array.from(posts.values()).sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.id === b.id ? 0 : a.id < b.id ? 1 : -1;
  });
}

export function subscribeToFeed(
  base: string,
  target: ((postId: string) => void) | LiveFeedHandlers,
): () => void {
  const handlers: LiveFeedHandlers =
    typeof target === "function" ? { onPost: target } : target;
  let url: URL;
  try {
    url = new URL(COMMUNITY_LIVE_PATH, base);
  } catch {
    return () => {};
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return () => {};
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sequence: number | undefined;
  let retryDelay = 1000;
  let closed = false;

  const connect = () => {
    if (closed || document.hidden || navigator.onLine === false || socket) return;
    if (sequence !== undefined) url.searchParams.set("after", String(sequence));
    let next: WebSocket;
    try {
      next = new WebSocket(url);
    } catch {
      return;
    }
    socket = next;
    next.onmessage = ({ data }) => {
      if (socket !== next || typeof data !== "string") return;
      let event;
      try {
        event = JSON.parse(data);
      } catch {
        return;
      }
      if (event?.type === "now-playing" && Array.isArray(event.players)) {
        retryDelay = 1000;
        const players: NowPlayingPlayer[] = event.players.map((p: NowPlayingPlayer) => ({
          ...p,
          ...(p.classification !== undefined ? { classification: p.classification } : {}),
          ...(p.playMode === "online" || p.playMode === "offline" ? { playMode: p.playMode } : {}),
          ...(p.discordLinked !== undefined ? { discordLinked: Boolean(p.discordLinked) } : {}),
        }));
        handlers.onNowPlaying?.({
          type: "now-playing",
          players,
          recentPlayers: Array.isArray(event.recentPlayers)
            ? event.recentPlayers
            : [],
          totalPlayers:
            typeof event.totalPlayers === "number"
              ? event.totalPlayers
              : players.length,
          totalGames:
            typeof event.totalGames === "number" ? event.totalGames : 0,
        });
        return;
      }
      if (event?.type === "post-deleted" && typeof event.postId === "string" && COMMUNITY_POST_ID.test(event.postId)) {
        retryDelay = 1000;
        handlers.onPostDeleted?.(event.postId);
        return;
      }
      if (event?.type === "notify" && typeof event.uid === "string" && event.uid.trim()) {
        retryDelay = 1000;
        const notifyMeta: CommunityLiveNotifyEvent = {
          ...(typeof event.kind === "string" && event.kind.trim() ? { kind: event.kind.trim() } : {}),
          ...(typeof event.gameKey === "string" && event.gameKey.trim() ? { gameKey: event.gameKey.trim() } : {}),
          ...(typeof event.gameTitle === "string" && event.gameTitle.trim() ? { gameTitle: event.gameTitle.trim() } : {}),
        };
        handlers.onNotify?.(event.uid.trim(), notifyMeta);
        return;
      }
      if (!Number.isSafeInteger(event?.sequence) || event.sequence < 0) return;
      if (event.type === "ready") {
        sequence = event.sequence;
        retryDelay = 1000;
      } else if (event.type === "post-created" && typeof event.postId === "string" &&
                 COMMUNITY_POST_ID.test(event.postId) &&
                 (sequence === undefined || event.sequence > sequence)) {
        sequence = event.sequence;
        handlers.onPost?.(event.postId);
      }
    };
    next.onclose = () => {
      if (socket !== next) return;
      socket = undefined;
      if (closed || document.hidden || navigator.onLine === false) return;
      timer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(30_000, retryDelay * 2);
    };
  };

  const disconnect = () => {
    clearTimeout(timer);
    const current = socket;
    socket = undefined;
    current?.close();
  };
  const updateConnection = () => {
    if (document.hidden || navigator.onLine === false) disconnect();
    else {
      clearTimeout(timer);
      connect();
    }
  };
  document.addEventListener("visibilitychange", updateConnection);
  window.addEventListener("online", updateConnection);
  window.addEventListener("offline", updateConnection);
  connect();
  return () => {
    closed = true;
    disconnect();
    document.removeEventListener("visibilitychange", updateConnection);
    window.removeEventListener("online", updateConnection);
    window.removeEventListener("offline", updateConnection);
  };
}
