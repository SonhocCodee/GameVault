import { test } from "node:test";
import assert from "node:assert/strict";
import { createRankingCache } from "../src/renderer/community/ranking-cache.ts";
import { mergeFeedPosts } from "../src/renderer/community/live-feed.ts";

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
