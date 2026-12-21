import {
  COMMUNITY_LIVE_PATH,
  COMMUNITY_POST_ID,
  type CommunityCommentCreated,
  type CommunityCommentDeleted,
  type CommunityLivePostEvent,
  type CommunityNowPlayingSnapshot,
  type CommunityPostLikeUpdated,
  type NowPlayingPlayer,
} from "../../shared/community-live.ts";
import type { CommunityComment, CommunityPost, Page } from "../../shared/community.ts";
import type { CommunityLiveNotifyEvent } from "../../shared/types.ts";

export interface LiveFeedHandlers {
  onPost?: (postId: string) => void;
  onPostDeleted?: (postId: string) => void;
  onPostLike?: (event: CommunityPostLikeUpdated) => void;
  onCommentCreated?: (event: CommunityCommentCreated) => void;
  onCommentDeleted?: (event: CommunityCommentDeleted) => void;
  onNotify?: (uid: string, event?: CommunityLiveNotifyEvent) => void;
  onNowPlaying?: (snapshot: CommunityNowPlayingSnapshot) => void;
  onReconnect?: () => void;
}

export interface LivePostBus {
  emit: (event: CommunityLivePostEvent) => void;
  subscribe: (postId: string, fn: (event: CommunityLivePostEvent) => void) => () => void;
  subscribeAll: (fn: (event: CommunityLivePostEvent) => void) => () => void;
  emitReconnect: () => void;
  subscribeReconnect: (fn: () => void) => () => void;
}

export function createLivePostBus(): LivePostBus {
  const byPost = new Map<string, Set<(event: CommunityLivePostEvent) => void>>();
  const allListeners = new Set<(event: CommunityLivePostEvent) => void>();
  const reconnectListeners = new Set<() => void>();

  return {
    emit(event) {
      for (const listener of allListeners) {
        listener(event);
      }
      const postListeners = byPost.get(event.postId);
      if (postListeners) {
        for (const listener of postListeners) {
          listener(event);
        }
      }
    },
    subscribe(postId, fn) {
      let set = byPost.get(postId);
      if (!set) {
        set = new Set();
        byPost.set(postId, set);
      }
      set.add(fn);
      return () => {
        set.delete(fn);
        if (set.size === 0) {
          byPost.delete(postId);
        }
      };
    },
    subscribeAll(fn) {
      allListeners.add(fn);
      return () => {
        allListeners.delete(fn);
      };
    },
    emitReconnect() {
      for (const listener of reconnectListeners) {
        listener();
      }
    },
    subscribeReconnect(fn) {
      reconnectListeners.add(fn);
      return () => {
        reconnectListeners.delete(fn);
      };
    },
  };
}

export function patchPostWithLiveEvent(
  post: CommunityPost,
  event: CommunityLivePostEvent,
  viewerUid?: string | null,
): CommunityPost {
  if (post.id !== event.postId) return post;
  if (event.type === "post-like") {
    const nextLiked =
      viewerUid && event.actorUid === viewerUid ? event.liked : post.liked;
    if (post.likes === event.likes && post.liked === nextLiked) return post;
    return {
      ...post,
      likes: event.likes,
      liked: nextLiked,
    };
  }
  if (event.type === "comment-created") {
    const nextComments =
      typeof event.commentsCount === "number"
        ? event.commentsCount
        : post.comments + 1;
    if (post.comments === nextComments) return post;
    return {
      ...post,
      comments: nextComments,
    };
  }
  if (event.type === "comment-deleted") {
    const nextComments =
      typeof event.commentsCount === "number"
        ? event.commentsCount
        : Math.max(0, post.comments - (event.deletedCount ?? 1));
    if (post.comments === nextComments) return post;
    return {
      ...post,
      comments: nextComments,
    };
  }
  return post;
}

export function applyLiveCommentCreatedToPage(
  page: Page<CommunityComment>,
  comment: CommunityComment,
): Page<CommunityComment> {
  if (page.items.some((item) => item.id === comment.id)) {
    return page;
  }
  const replyParentLoaded =
    Boolean(comment.parentId) &&
    page.items.some((item) => item.id === comment.parentId);
  if (page.hasMore && !replyParentLoaded) {
    return page;
  }
  return {
    ...page,
    items: [...page.items, comment],
    nextOffset: page.nextOffset + 1,
  };
}

export function applyLiveCommentDeletedFromPage(
  page: Page<CommunityComment>,
  commentId: string,
): Page<CommunityComment> {
  const nextItems = page.items.filter(
    (item) => item.id !== commentId && item.parentId !== commentId,
  );
  const removed = page.items.length - nextItems.length;
  if (removed === 0) return page;
  return {
    ...page,
    items: nextItems,
    nextOffset: Math.max(0, page.nextOffset - removed),
  };
}

export function mergeCommentPages(
  prevItems: CommunityComment[],
  nextItems: CommunityComment[],
): CommunityComment[] {
  const seen = new Set(prevItems.map((item) => item.id));
  const merged = [...prevItems];
  for (const item of nextItems) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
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
  let hadReady = false;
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
      if (
        event?.type === "post-like" &&
        typeof event.postId === "string" &&
        COMMUNITY_POST_ID.test(event.postId) &&
        Number.isSafeInteger(event.likes) &&
        event.likes >= 0 &&
        typeof event.actorUid === "string" &&
        event.actorUid.trim() &&
        typeof event.liked === "boolean"
      ) {
        retryDelay = 1000;
        handlers.onPostLike?.({
          type: "post-like",
          postId: event.postId,
          likes: event.likes,
          actorUid: event.actorUid.trim(),
          liked: event.liked,
        });
        return;
      }
      if (
        event?.type === "comment-created" &&
        typeof event.postId === "string" &&
        COMMUNITY_POST_ID.test(event.postId) &&
        event.comment &&
        typeof event.comment === "object" &&
        typeof event.comment.id === "string" &&
        event.comment.id.trim() &&
        event.comment.postId === event.postId &&
        typeof event.comment.uid === "string" &&
        event.comment.uid.trim() &&
        typeof event.comment.nickname === "string" &&
        typeof event.comment.body === "string" &&
        typeof event.comment.createdAt === "string"
      ) {
        retryDelay = 1000;
        const commentsCount =
          typeof event.commentsCount === "number" &&
          Number.isSafeInteger(event.commentsCount) &&
          event.commentsCount >= 0
            ? event.commentsCount
            : undefined;
        handlers.onCommentCreated?.({
          type: "comment-created",
          postId: event.postId,
          comment: event.comment as CommunityComment,
          ...(commentsCount !== undefined ? { commentsCount } : {}),
        });
        return;
      }
      if (
        event?.type === "comment-deleted" &&
        typeof event.postId === "string" &&
        COMMUNITY_POST_ID.test(event.postId) &&
        typeof event.commentId === "string" &&
        event.commentId.trim()
      ) {
        retryDelay = 1000;
        const deletedCount =
          typeof event.deletedCount === "number" &&
          Number.isSafeInteger(event.deletedCount) &&
          event.deletedCount >= 0
            ? event.deletedCount
            : undefined;
        const commentsCount =
          typeof event.commentsCount === "number" &&
          Number.isSafeInteger(event.commentsCount) &&
          event.commentsCount >= 0
            ? event.commentsCount
            : undefined;
        handlers.onCommentDeleted?.({
          type: "comment-deleted",
          postId: event.postId,
          commentId: event.commentId.trim(),
          ...(deletedCount !== undefined ? { deletedCount } : {}),
          ...(commentsCount !== undefined ? { commentsCount } : {}),
        });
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
        const isReconnect = hadReady;
        hadReady = true;
        sequence = event.sequence;
        retryDelay = 1000;
        if (isReconnect) {
          handlers.onReconnect?.();
        }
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
