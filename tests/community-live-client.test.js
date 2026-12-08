import { test } from "node:test";
import assert from "node:assert/strict";
import { createRankingCache } from "../src/renderer/community/ranking-cache.ts";
import { mergeFeedPosts, subscribeToFeed } from "../src/renderer/community/live-feed.ts";
import { groupNowPlayingByGame } from "../src/shared/community-live.ts";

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
  const snapshots = [];
  const unsubscribe = subscribeToFeed("https://example.com", {
    onPost: (id) => posts.push(id),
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

  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].totalPlayers, 1);
  assert.deepEqual(posts, ["11111111-1111-4111-8111-111111111111"]);

  unsubscribe();
  assert.equal(sockets[0].closed, true);
});
