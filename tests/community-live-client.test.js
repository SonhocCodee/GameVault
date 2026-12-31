import { test } from "node:test";
import assert from "node:assert/strict";
import { createRankingCache } from "../src/renderer/community/ranking-cache.ts";
import { createTabCache } from "../src/renderer/community/tab-cache.ts";
import {
  applyLiveCommentCreatedToPage,
  applyLiveCommentDeletedFromPage,
  createLivePostBus,
  mergeCommentPages,
  mergeFeedPosts,
  patchPostWithLiveEvent,
  subscribeToFeed,
} from "../src/renderer/community/live-feed.ts";
import { findGameSuggestions } from "../src/renderer/community/game-suggestions.ts";
import { createDesktopAdapter } from "../src/renderer/community/desktop-adapter.ts";
import {
  groupNowPlayingByGame,
  groupRecentPlayingByGame,
  RECENT_PLAYING_TTL_MS,
} from "../src/shared/community-live.ts";
import {
  isLandscapeGameArtUrl,
  resolveNowPlayingArtwork,
} from "../src/renderer/community/now-playing-media.ts";

test("typing and correcting a title uses one suggestion request per viewer and TTL", async (t) => {
  let now = 10;
  t.mock.method(Date, "now", () => now);
  const paths = [];
  const api = { async request(path) {
    paths.push(path);
    return { items: [{ title: "Sekiro" }, { title: "Stardew Valley" }, { title: "PUBG", steamId: 578080 }] };
  } };
  const cache = createTabCache();
  assert.deepEqual(await findGameSuggestions(api, cache, "s"), []);
  assert.equal(paths.length, 0);
  const matches = await Promise.all(["se", "sek", "seki", "sekir", "SEKIRO", "st", "bupg"]
    .map(q => findGameSuggestions(api, cache, q)));
  assert.deepEqual(matches.map(list => list[0]?.title), [
    "Sekiro", "Sekiro", "Sekiro", "Sekiro", "Sekiro", "Stardew Valley", "PUBG",
  ]);
  assert.deepEqual(paths, ["/game-suggestions"]);
  await findGameSuggestions(api, createTabCache(), "se");
  now += 180_001;
  await findGameSuggestions(api, cache, "se");
  assert.equal(paths.length, 3);
});

test("reading the desktop community profile does not trigger library sync", async t => {
  const old = globalThis.window;
  t.after(() => { if (old === undefined) delete globalThis.window; else globalThis.window = old; });
  let syncs = 0;
  globalThis.window = { electronAPI: {
    async syncLibrary() { ++syncs; },
    async communityRequest(path) { return path; },
  } };
  assert.equal(await createDesktopAdapter("https://example.test").request("/me"), "/api/community/me");
  assert.equal(syncs, 0);
});

test("ranking cache reuses in-flight results and expires by filter and page after 60 seconds", async (t) => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  const api = { request: async () => ({ request: ++calls }) };
  const cache = createRankingCache(api);
  const first = cache.read("/rankings?sort=players&offset=0");
  assert.equal(cache.read("/rankings?sort=players&offset=0"), first);
  assert.equal((await first).request, 1);
  now += 59_999;
  assert.equal((await cache.read("/rankings?sort=players&offset=0")).request, 1);
  assert.equal((await cache.read("/rankings?sort=players&offset=20")).request, 2);
  now += 1;
  assert.equal((await cache.read("/rankings?sort=players&offset=0")).request, 3);
  assert.equal((await cache.read("/rankings?sort=players&offset=0", true)).request, 4);
  cache.clear();
  assert.equal((await cache.read("/rankings?sort=players&offset=0")).request, 5);
  assert.equal((await createRankingCache(api).read("/rankings?sort=players&offset=0")).request, 6);
});

test("failed ranking requests can retry immediately", async () => {
  let calls = 0;
  const cache = createRankingCache({ async request() {
    if (++calls === 1) throw new Error("temporary failure");
    return { items: [] };
  } });
  await assert.rejects(cache.read("/rankings"), /temporary failure/);
  assert.deepEqual(await cache.read("/rankings"), { items: [] });
});

test("incoming posts merge in feed order without duplicating loaded cards", () => {
  const old = { id: "c", createdAt: "2026-12-01 10:00:00", body: "old" };
  const newPost = { id: "b", createdAt: "2026-12-01 10:00:01" };
  const another = { id: "a", createdAt: newPost.createdAt };
  assert.deepEqual(mergeFeedPosts([old], [another, newPost], [newPost, { ...old, body: "updated" }]), [
    newPost, another, { ...old, body: "updated" },
  ]);
});

test("groupNowPlayingByGame groups players by game and sorts most popular games first", () => {
  const groups = groupNowPlayingByGame([
    {
      uid: "u1",
      nickname: "Alice",
      avatarUrl: null,
      gameKey: "1091500",
      title: "Cyberpunk 2077",
      steamId: 1091500,
      coverUrl: null,
      startedAt: "2026-12-08T02:00:00.000Z",
      updatedAt: 1000,
    },
    {
      uid: "u2",
      nickname: "Bob",
      avatarUrl: null,
      gameKey: "t_valorant",
      title: "VALORANT",
      coverUrl: "https://example.com/val.jpg",
      bannerUrl: "https://example.com/val-banner.jpg",
      startedAt: "2026-12-08T02:30:00.000Z",
      updatedAt: 2000,
    },
    {
      uid: "u3",
      nickname: "Charlie",
      avatarUrl: null,
      gameKey: "1091500",
      title: "Cyberpunk 2077",
      coverUrl: "https://example.com/cp.jpg",
      startedAt: "2026-12-08T02:45:00.000Z",
      updatedAt: 3000,
    },
  ]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0].gameKey, "1091500");
  assert.equal(groups[0].coverUrl, "https://example.com/cp.jpg");
  assert.deepEqual(
    groups[0].players.map((p) => p.uid),
    ["u3", "u1"],
  );
  assert.equal(groups[1].gameKey, "t_valorant");
  assert.equal(groups[1].bannerUrl, "https://example.com/val-banner.jpg");
});

test("subscribeToFeed dispatches now-playing snapshots and post-created events over one WebSocket", (t) => {
  const sockets = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = String(url);
      this.closed = false;
      sockets.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  const prev = {
    WebSocket: globalThis.WebSocket,
    document: globalThis.document,
    window: globalThis.window,
    navigatorDesc: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
  };
  globalThis.WebSocket = FakeWebSocket;
  globalThis.document = {
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(globalThis, "navigator", {
    value: { onLine: true },
    configurable: true,
  });
  t.after(() => {
    globalThis.WebSocket = prev.WebSocket;
    globalThis.document = prev.document;
    globalThis.window = prev.window;
    if (prev.navigatorDesc) {
      Object.defineProperty(globalThis, "navigator", prev.navigatorDesc);
    } else {
      delete globalThis.navigator;
    }
  });

  const posts = [];
  const deletedPosts = [];
  const postLikes = [];
  const commentsCreated = [];
  const commentsDeleted = [];
  const notifyUids = [];
  const snapshots = [];
  const unsubscribe = subscribeToFeed("https://example.com", {
    onPost: (id) => posts.push(id),
    onPostDeleted: (id) => deletedPosts.push(id),
    onPostLike: (evt) => postLikes.push(evt),
    onCommentCreated: (evt) => commentsCreated.push(evt),
    onCommentDeleted: (evt) => commentsDeleted.push(evt),
    onNotify: (uid) => notifyUids.push(uid),
    onNowPlaying: (snap) => snapshots.push(snap),
  });

  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, "wss://example.com/api/community/live");

  sockets[0].onmessage({ data: JSON.stringify({ type: "ready", sequence: 5 }) });
  sockets[0].onmessage({
    data: JSON.stringify({
      type: "now-playing",
      players: [{ uid: "u1", nickname: "Alice", avatarUrl: null, gameKey: "1091500", title: "Cyberpunk 2077", coverUrl: null, startedAt: "2026-12-08T03:00:00.000Z", updatedAt: 1 }],
      totalPlayers: 1,
      totalGames: 1,
    }),
  });
  sockets[0].onmessage({
    data: JSON.stringify({
      type: "post-created",
      postId: "11111111-1111-4111-8111-111111111111",
      sequence: 6,
    }),
  });
  sockets[0].onmessage({
    data: JSON.stringify({
      type: "post-deleted",
      postId: "22222222-2222-4222-8222-222222222222",
    }),
  });
  sockets[0].onmessage({
    data: JSON.stringify({
      type: "post-like",
      postId: "11111111-1111-4111-8111-111111111111",
      likes: 7,
      actorUid: "bob",
      liked: true,
    }),
  });
  sockets[0].onmessage({
    data: JSON.stringify({
      type: "comment-created",
      postId: "11111111-1111-4111-8111-111111111111",
      commentsCount: 3,
      comment: {
        id: "c-1",
        postId: "11111111-1111-4111-8111-111111111111",
        parentId: null,
        uid: "bob",
        nickname: "Bob",
        body: "Nice!",
        createdAt: "2026-12-16 15:00:00",
      },
    }),
  });
  sockets[0].onmessage({
    data: JSON.stringify({
      type: "comment-deleted",
      postId: "11111111-1111-4111-8111-111111111111",
      commentId: "c-1",
      deletedCount: 1,
      commentsCount: 2,
    }),
  });
  // Malformed post-like should be ignored safely
  sockets[0].onmessage({
    data: JSON.stringify({
      type: "post-like",
      postId: "not-a-uuid",
      likes: -1,
      actorUid: "",
      liked: true,
    }),
  });
  sockets[0].onmessage({
    data: JSON.stringify({
      type: "notify",
      uid: "u-target",
    }),
  });

  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].totalPlayers, 1);
  assert.deepEqual(posts, ["11111111-1111-4111-8111-111111111111"]);
  assert.deepEqual(deletedPosts, ["22222222-2222-4222-8222-222222222222"]);
  assert.deepEqual(postLikes, [
    {
      type: "post-like",
      postId: "11111111-1111-4111-8111-111111111111",
      likes: 7,
      actorUid: "bob",
      liked: true,
    },
  ]);
  assert.equal(commentsCreated.length, 1);
  assert.equal(commentsCreated[0].comment.id, "c-1");
  assert.equal(commentsCreated[0].commentsCount, 3);
  assert.deepEqual(commentsDeleted, [
    {
      type: "comment-deleted",
      postId: "11111111-1111-4111-8111-111111111111",
      commentId: "c-1",
      deletedCount: 1,
      commentsCount: 2,
    },
  ]);
  assert.deepEqual(notifyUids, ["u-target"]);

  unsubscribe();
  assert.equal(sockets[0].closed, true);
});

test("createTabCache supports peek, in-flight dedupe, TTL expiry, prefix invalidation, and error eviction", async (t) => {
  let now = 10_000;
  t.mock.method(Date, "now", () => now);
  const cache = createTabCache(60_000);
  let calls = 0;

  assert.equal(cache.peek("monthly:2026-12"), undefined);
  const first = cache.read("monthly:2026-12", async () => ({ count: ++calls }));
  assert.equal(cache.read("monthly:2026-12", async () => ({ count: ++calls })), first);
  assert.deepEqual(await first, { count: 1 });
  assert.deepEqual(cache.peek("monthly:2026-12"), { count: 1 });

  now += 59_999;
  assert.deepEqual(await cache.read("monthly:2026-12", async () => ({ count: ++calls })), { count: 1 });

  now += 1;
  assert.equal(cache.peek("monthly:2026-12"), undefined);
  assert.deepEqual(await cache.read("monthly:2026-12", async () => ({ count: ++calls })), { count: 2 });

  assert.deepEqual(await cache.read("monthly:2026-12", async () => ({ count: ++calls }), { refresh: true }), { count: 3 });

  cache.set("shop:me:u1", { balance: 100 }, 30_000);
  cache.set("shop:catalog", { items: [] }, 30_000);
  cache.invalidate("shop:me");
  assert.equal(cache.peek("shop:me:u1"), undefined);
  assert.deepEqual(cache.peek("shop:catalog"), { items: [] });

  await assert.rejects(
    cache.read("fail:1", async () => {
      throw new Error("boom");
    }),
    /boom/,
  );
  assert.deepEqual(await cache.read("fail:1", async () => ({ ok: true })), { ok: true });
});

test("isLandscapeGameArtUrl identifies landscape Steam banners vs portrait covers", () => {
  assert.equal(
    isLandscapeGameArtUrl(
      "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1091500/header.jpg?t=1",
    ),
    true,
  );
  assert.equal(
    isLandscapeGameArtUrl(
      "https://cdn.cloudflare.steamstatic.com/steam/apps/730/capsule_616x353.jpg",
    ),
    true,
  );
  assert.equal(
    isLandscapeGameArtUrl(
      "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1091500/library_600x900.jpg",
    ),
    false,
  );
  assert.equal(isLandscapeGameArtUrl("/api/images/cover-123"), false);
});

test("resolveNowPlayingArtwork resolves hero backdrops, portrait posters, and blur fallbacks", () => {
  const steamPortrait = resolveNowPlayingArtwork(
    {
      steamId: 1091500,
      coverUrl:
        "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1091500/library_600x900.jpg",
    },
    "https://api.gametracking.id.vn",
  );
  assert.equal(
    steamPortrait.bannerUrl,
    "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1091500/header.jpg",
  );
  assert.equal(steamPortrait.backdropUrl, steamPortrait.bannerUrl);
  assert.equal(
    steamPortrait.cardPosterUrl,
    "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1091500/library_600x900.jpg",
  );
  assert.equal(steamPortrait.blurBackdrop, false);

  const steamLandscapeOnly = resolveNowPlayingArtwork(
    {
      steamId: 730,
      coverUrl:
        "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/730/header.jpg",
    },
    "https://api.gametracking.id.vn",
  );
  assert.equal(
    steamLandscapeOnly.backdropUrl,
    "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/730/header.jpg",
  );
  assert.equal(steamLandscapeOnly.cardPosterUrl, "");
  assert.equal(steamLandscapeOnly.blurBackdrop, false);

  const nonSteamPortrait = resolveNowPlayingArtwork(
    {
      steamId: null,
      coverUrl: "/api/images/valorant_cover.jpg",
    },
    "https://api.gametracking.id.vn/",
  );
  assert.equal(nonSteamPortrait.bannerUrl, "");
  assert.equal(
    nonSteamPortrait.posterUrl,
    "https://api.gametracking.id.vn/api/images/valorant_cover.jpg",
  );
  assert.equal(nonSteamPortrait.backdropUrl, nonSteamPortrait.posterUrl);
  assert.equal(nonSteamPortrait.cardPosterUrl, nonSteamPortrait.posterUrl);
  assert.equal(nonSteamPortrait.blurBackdrop, true);

  const nonSteamWithBanner = resolveNowPlayingArtwork(
    {
      steamId: null,
      coverUrl: "/api/images/cover_t_fortnite_poster.jpg",
      bannerUrl: "/api/images/cover_t_fortnite_banner.jpg",
    },
    "https://api.gametracking.id.vn/",
  );
  assert.equal(
    nonSteamWithBanner.bannerUrl,
    "https://api.gametracking.id.vn/api/images/cover_t_fortnite_banner.jpg",
  );
  assert.equal(nonSteamWithBanner.backdropUrl, nonSteamWithBanner.bannerUrl);
  assert.equal(
    nonSteamWithBanner.cardPosterUrl,
    "https://api.gametracking.id.vn/api/images/cover_t_fortnite_poster.jpg",
  );
  assert.equal(nonSteamWithBanner.blurBackdrop, false);

  const missingCover = resolveNowPlayingArtwork(
    {
      steamId: null,
      coverUrl: null,
    },
    "https://api.gametracking.id.vn",
  );
  assert.deepEqual(missingCover, {
    posterUrl: "",
    bannerUrl: "",
    backdropUrl: "",
    cardPosterUrl: "",
    blurBackdrop: false,
  });
});

test("groupRecentPlayingByGame enforces 24h cutoff, omits live pairs, and sorts newest first", () => {
  const now = 1_800_000_000_000;
  const groups = groupRecentPlayingByGame(
    [
      {
        uid: "u1",
        nickname: "Alice",
        avatarUrl: null,
        gameKey: "t_fortnite",
        title: "Fortnite",
        coverUrl: "/api/images/fn-poster.jpg",
        bannerUrl: "/api/images/fn-banner.jpg",
        startedAt: new Date(now - 3_600_000).toISOString(),
        endedAt: new Date(now - 600_000).toISOString(),
        endedAtMs: now - 600_000,
      },
      {
        uid: "u2",
        nickname: "Bob",
        avatarUrl: null,
        gameKey: "1091500",
        title: "Cyberpunk 2077",
        steamId: 1091500,
        coverUrl: null,
        startedAt: new Date(now - 7_200_000).toISOString(),
        endedAt: new Date(now - 1_800_000).toISOString(),
        endedAtMs: now - 1_800_000,
      },
      {
        // Expired (> 24h ago) -> excluded
        uid: "u3",
        nickname: "OldPlayer",
        avatarUrl: null,
        gameKey: "t_old",
        title: "Old Game",
        coverUrl: null,
        startedAt: new Date(now - RECENT_PLAYING_TTL_MS - 120_000).toISOString(),
        endedAt: new Date(now - RECENT_PLAYING_TTL_MS - 60_000).toISOString(),
        endedAtMs: now - RECENT_PLAYING_TTL_MS - 60_000,
      },
      {
        // Bob is currently live in Cyberpunk 2077 -> excluded from recent
        uid: "u4",
        nickname: "Charlie",
        avatarUrl: null,
        gameKey: "730",
        title: "CS2",
        steamId: 730,
        coverUrl: null,
        startedAt: new Date(now - 300_000).toISOString(),
        endedAt: new Date(now - 100_000).toISOString(),
        endedAtMs: now - 100_000,
      },
    ],
    [
      {
        uid: "u4",
        nickname: "Charlie",
        avatarUrl: null,
        gameKey: "730",
        title: "CS2",
        steamId: 730,
        coverUrl: null,
        startedAt: new Date(now - 60_000).toISOString(),
        updatedAt: now,
      },
    ],
    now,
  );

  assert.equal(groups.length, 2);
  assert.equal(groups[0].gameKey, "t_fortnite");
  assert.equal(groups[0].bannerUrl, "/api/images/fn-banner.jpg");
  assert.equal(groups[1].gameKey, "1091500");
});

test("live post bus and state helpers patch likes and comments idempotently without refetching", () => {
  const bus = createLivePostBus();
  const postEvents = [];
  const allEvents = [];
  const unsubPost = bus.subscribe("p1", (e) => postEvents.push(e));
  const unsubAll = bus.subscribeAll((e) => allEvents.push(e));

  const likeEvt = { type: "post-like", postId: "p1", likes: 5, actorUid: "me", liked: true };
  bus.emit(likeEvt);
  bus.emit({ type: "post-like", postId: "p2", likes: 1, actorUid: "other", liked: true });
  assert.equal(postEvents.length, 1);
  assert.equal(allEvents.length, 2);
  unsubPost();
  unsubAll();

  const basePost = {
    id: "p1",
    uid: "alice",
    nickname: "Alice",
    gameKey: "814380",
    title: "Sekiro",
    kind: "thought",
    body: "hi",
    spoiler: false,
    edited: false,
    createdAt: "2026-12-16 12:00:00",
    images: [],
    likes: 4,
    comments: 1,
    liked: false,
    saved: false,
  };

  // Other viewer gets updated likes count without changing their own liked state
  const afterOtherLike = patchPostWithLiveEvent(basePost, likeEvt, "alice");
  assert.equal(afterOtherLike.likes, 5);
  assert.equal(afterOtherLike.liked, false);

  // Actor viewer gets both likes and liked updated
  const afterSelfLike = patchPostWithLiveEvent(basePost, likeEvt, "me");
  assert.equal(afterSelfLike.likes, 5);
  assert.equal(afterSelfLike.liked, true);
  assert.equal(patchPostWithLiveEvent(afterSelfLike, likeEvt, "me"), afterSelfLike);

  // Comment created & deleted counters
  const c1 = { id: "c1", postId: "p1", parentId: null, uid: "bob", nickname: "Bob", body: "One", createdAt: "2026-12-16 12:01:00" };
  const c2 = { id: "c2", postId: "p1", parentId: "c1", uid: "alice", nickname: "Alice", body: "Reply", createdAt: "2026-12-16 12:02:00" };
  const afterComment = patchPostWithLiveEvent(afterSelfLike, {
    type: "comment-created",
    postId: "p1",
    comment: c1,
    commentsCount: 2,
  });
  assert.equal(afterComment.comments, 2);
  const afterDelete = patchPostWithLiveEvent(afterComment, {
    type: "comment-deleted",
    postId: "p1",
    commentId: "c1",
    deletedCount: 2,
    commentsCount: 0,
  });
  assert.equal(afterDelete.comments, 0);

  // Page comment insertion + dedupe + cascade deletion + pagination merge
  let page = { items: [c1], hasMore: false, nextOffset: 1 };
  assert.equal(applyLiveCommentCreatedToPage(page, c1), page);
  page = applyLiveCommentCreatedToPage(page, c2);
  assert.deepEqual(page.items.map((c) => c.id), ["c1", "c2"]);
  assert.equal(page.nextOffset, 2);

  // When hasMore=true, top-level comments wait for pagination, replies to loaded parents insert immediately
  const paged = { items: [c1], hasMore: true, nextOffset: 1 };
  const c3 = { id: "c3", postId: "p1", parentId: null, uid: "bob", nickname: "Bob", body: "Later", createdAt: "2026-12-16 12:03:00" };
  assert.equal(applyLiveCommentCreatedToPage(paged, c3), paged);
  assert.equal(applyLiveCommentCreatedToPage(paged, c2).items.length, 2);

  const afterDelPage = applyLiveCommentDeletedFromPage(page, "c1");
  assert.deepEqual(afterDelPage.items, []);
  assert.equal(afterDelPage.nextOffset, 0);

  assert.deepEqual(
    mergeCommentPages([c1], [c1, c2]).map((c) => c.id),
    ["c1", "c2"],
  );
});

test("groupNowPlayingByGame merges legacy t_* entry into matching canonical Steam game", () => {
  const groups = groupNowPlayingByGame([
    {
      uid: "u1",
      nickname: "Vinh Tuong Q...",
      avatarUrl: null,
      gameKey: "t_taskbarhero",
      title: "Task Bar Hero",
      steamId: null,
      coverUrl: "/api/images/cover_3678970_poster.jpg",
      startedAt: "2026-12-25T06:00:00Z",
      updatedAt: 2000,
    },
    {
      uid: "u2",
      nickname: "PawPaw",
      avatarUrl: null,
      gameKey: "3678970",
      title: "TBH: Task Bar Hero",
      steamId: 3678970,
      coverUrl: "/api/images/cover_3678970_poster.jpg",
      startedAt: "2026-12-25T05:00:00Z",
      updatedAt: 1000,
    },
  ]);

  assert.equal(groups.length, 1);
  assert.equal(groups[0].gameKey, "3678970");
  assert.equal(groups[0].steamId, 3678970);
  assert.equal(groups[0].title, "TBH: Task Bar Hero");
  assert.equal(groups[0].players.length, 2);
});
