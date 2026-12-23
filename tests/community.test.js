import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/src/index.ts";
import { snapshotLifetime } from "../worker/src/ranking-snapshots.ts";
import {
  createTestWorkerEnv,
  createTestSessionToken,
} from "./test-helpers-cloudflare.js";
import {
  configureSteamDiscovery,
  stripSteamHtml,
} from "../worker/src/routes/discovery.ts";
import { buildGameHubCoverCandidates } from "../src/renderer/community/client.ts";

async function fixture() {
  const { env, d1, r2 } = await createTestWorkerEnv();
  const tokens = {};
  for (const uid of ["alice", "bob", "carol", "admin"]) {
    tokens[uid] = await createTestSessionToken({
      uid,
      email: uid === "admin" ? "son62320@gmail.com" : `${uid}@example.com`,
      displayName: `${uid}@example.com`,
    });
    d1.sqlite
      .prepare("INSERT INTO users(uid,email,display_name) VALUES (?,?,?)")
      .run(uid, `${uid}@example.com`, `${uid}@example.com`);
  }
  const call = async (path, method = "GET", body, uid) =>
    worker.fetch(
      new Request(`https://example.com/api/community${path}`, {
        method,
        headers: { ...(uid ? { Authorization: `Bearer ${tokens[uid]}` } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );
  return { env, d1, r2, tokens, call };
}
test("rank refresh intervals adapt to measured reads and are bounded", () => {
  assert.equal(snapshotLifetime("games", NaN), 300);
  assert.equal(snapshotLifetime("games", 300), 300);
  assert.equal(snapshotLifetime("games", 100_000), 7200);
  assert.equal(snapshotLifetime("games", 1_000_000), 86400);
  assert.equal(snapshotLifetime("players", 200_000), 43200);
});

test("shared ranking snapshots preserve search, paging and block visibility, including suggestions", async () => {
  const f = await fixture();
  const db = f.d1.sqlite;
  db.exec(`
    INSERT INTO community_profiles(uid,nickname) VALUES ('alice','Alice'),('bob','Bob'),('carol','Carol');
    INSERT INTO community_library(uid,game_key,title,status) VALUES ('alice','10','Library only','playing');
    INSERT INTO game_covers(game_key,title,steam_id) VALUES ('20','Game twenty',20),('30','Catalog only',30);
    INSERT INTO ratings(id,uid,game_key,game_title,score) VALUES
      ('1','bob','s_20','Game twenty',9),('2','alice','20','Game twenty',7),
      ('3','bob','40','Hidden',10),('4','carol','50','Suspended',10);
    INSERT INTO community_review_meta(uid,game_key,hidden) VALUES ('bob','40',1);
    UPDATE community_profiles SET suspended=1 WHERE uid='carol';
  `);
  const fetch = async (path, uid) => {
    const result = await worker.fetch(new Request("https://example.com/api/community" + path, {
      headers: uid ? { Authorization: "Bearer " + f.tokens[uid] } : {},
    }), f.env, { waitUntil() {} });
    assert.equal(result.status, 200, path);
    return result.json();
  };
  const quick = await fetch("/game-suggestions");
  assert.deepEqual(quick.items.map(g => [g.gameKey,g.averageScore]), [["20",8]]);
  assert.ok((await fetch("/game-suggestions?catalog=1")).items.some(g => g.gameKey === "30"));
  for (const path of ["/rankings", "/rankings?sort=score&q=twenty", "/rankings?classification=unknown&limit=1&offset=1",
    "/rankings?sort=completed", "/rankings?sort=hours"]) {
    assert.deepEqual(await fetch(path, "alice"), await (await f.call(path)).json());
  }
  assert.deepEqual(await fetch("/game-suggestions"), quick);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM community_rank_snapshots").get().n, 1);
  db.exec("INSERT INTO community_blocks VALUES ('alice','bob')");
  for (const [uid, score] of [["alice",7],["bob",9]]) {
    assert.equal((await fetch("/game-suggestions",uid)).items[0].averageScore, score);
    assert.equal((await fetch("/rankings?q=twenty",uid)).items[0].averageScore, score);
  }
  assert.equal((await fetch("/rankings?q=twenty")).items[0].averageScore, 8);
  db.exec("UPDATE community_profiles SET share_library=0 WHERE uid='alice'");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM community_rank_snapshots").get().n, 0);
  assert.equal((await fetch("/rankings?q=Library")).items.length, 0);
  db.exec("INSERT INTO community_review_meta(uid,game_key,hidden) VALUES ('bob','s_20',1)");
  assert.equal((await fetch("/rankings?sort=score")).items[0].averageScore, 7);
  db.exec("UPDATE community_rank_snapshots SET expires_at=0");
  assert.equal((await fetch("/rankings?sort=score")).items.length, 1);
  db.exec("DROP TABLE community_rank_snapshots");
  assert.equal((await fetch("/rankings?sort=score")).items.length, 1);
});

test("admin user list paginates before loading any individual stats", async () => {
  const f = await fixture();
  const db = f.d1.sqlite;
  for (let i = 0; i < 24; i++) db.prepare("INSERT INTO users(uid) VALUES (?)").run("z"+i);
  db.exec("INSERT INTO user_library(uid,game_key,title,playtime_minutes) VALUES ('alice','10','Test',45)");
  const sql = [];
  const prepare = f.env.DB.prepare.bind(f.env.DB);
  f.env.DB.prepare = query => { sql.push(query); return prepare(query); };
  const get = (query, uid = "admin") => worker.fetch(new Request("https://example.com/api/admin/users?" + query, {
    headers: { Authorization: "Bearer " + f.tokens[uid] },
  }), f.env);
  db.exec("UPDATE users SET is_online=1,last_active_at=datetime('now') WHERE uid='z9'");
  db.exec("UPDATE users SET is_online=1,last_active_at=datetime('now','-2 days') WHERE uid='z8'");
  const page = await (await get("summary=1&limit=200")).json();
  assert.equal(page.total,28);
  assert.equal(page.onlineCount,1);
  assert.equal(page.users[0].uid,"z9");
  const next = await (await get("summary=1&offset=20")).json();
  assert.equal(page.users.length, 20);
  assert.equal(new Set([...page.users,...next.users].map(u => u.uid)).size, 28);
  assert.equal(page.users[0].libraryCount, undefined);
  assert.equal(page.users[0].hardwareProfiles, undefined);
  assert.equal(sql.some(q => /user_library|ratings|user_hardware_profiles/.test(q)), false);
  const playing = await (await get("summary=1&playing=1&live=z9")).json();
  assert.deepEqual(playing.users.map(u => u.uid), ["z9"]);
  assert.equal((await get("detail=alice", "bob")).status, 403);
  assert.equal((await get("detail=ali")).status, 404);
  const detail = await (await get("detail=alice")).json();
  assert.equal(detail.uid, "alice");
  assert.equal(detail.libraryCount, 1);
  assert.equal(detail.totalPlaytimeMinutes, 45);
  db.exec("DELETE FROM users WHERE uid='z8'");
  assert.equal((await (await get("summary=1")).json()).total,27);
});

test("admin growth seeds Vietnam dates once and tracks only account changes", async () => {
  const { d1: { sqlite } } = await fixture();
  sqlite.exec(`DROP TRIGGER admin_growth_insert;
    DROP TRIGGER admin_growth_delete;
    DROP TABLE admin_user_growth;
    UPDATE users SET created_at='2025-01-01 17:00:00';`);
  const migration = readFileSync("worker/migrations/0044_admin_user_growth.sql", "utf8");
  sqlite.exec(migration);
  sqlite.exec("UPDATE users SET is_online=1; DELETE FROM users WHERE uid='bob'; INSERT INTO users(uid) VALUES ('new')");
  sqlite.exec(migration);
  assert.equal(sqlite.prepare("SELECT added FROM admin_user_growth WHERE day='2025-01-02'").get().added, 4);
  const sums = sqlite.prepare("SELECT SUM(added) AS a, SUM(removed) AS r FROM admin_user_growth").get();
  assert.equal(sums.a, 5);
  assert.equal(sums.r, 1);
});

test("admin search does not discover games or recount unrelated tables", async () => {
  const f = await fixture();
  f.d1.sqlite.exec("INSERT INTO user_library(uid,game_key,title) VALUES ('alice','11','Library only')");
  const api = path => worker.fetch(new Request("https://example.com/api/admin/" + path, {
    headers: { Authorization: "Bearer " + f.tokens.admin },
  }), f.env);
  const me = await (await api("me?summary=1")).json();
  assert.equal(me.usersCount, 4);
  assert.deepEqual(me.growth, [{ day: me.today, added: 4, removed: 0 }]);
  assert.equal(me.stats, undefined);
  const list = await (await api("covers?query=Library&stats=0")).json();
  assert.equal(list.stats, undefined);
  assert.equal(list.total, 0);
  assert.equal(f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM game_covers").get().n, 0);
  f.d1.sqlite.exec(`INSERT INTO game_covers(game_key,title,cover_url,banner_url)
    VALUES ('1','Complete','poster','banner'),('2','No poster',NULL,'banner'),('3','No banner','poster','')`);
  const sql = [];
  const prepare = f.env.DB.prepare.bind(f.env.DB);
  f.env.DB.prepare = query => { sql.push(query); return prepare(query); };
  const missing = await (await api("covers?filter=missing&stats=0&limit=20")).json();
  assert.deepEqual(missing.covers.map(row => row.game_key).sort(), ["2","3"]);
  assert.equal(missing.total, 2);
  assert.equal(sql.filter(q => /FROM game_covers/i.test(q)).length, 1);
  assert.equal((await (await api("covers?filter=missing&stats=0&limit=1")).json()).total, 2);
});

test("player cache respects blocks in both directions and limits eligible games per player", async (t) => {
  const f = await fixture();
  const db = f.d1.sqlite;
  for (const uid of ["alice", "bob"]) {
    db.prepare("INSERT INTO community_profiles(uid,nickname) VALUES (?,?)").run(uid, uid);
    for (const key of ["1", "2", "3", "4", "431960"]) {
      db.prepare("INSERT INTO community_library(uid,game_key,title,status,playtime_minutes) VALUES (?,?,?,'playing',?)")
        .run(uid, key, key, Number(key));
    }
  }
  const entries = new Map();
  const previous = globalThis.caches;
  t.after(() => {
    if (previous === undefined) delete globalThis.caches;
    else globalThis.caches = previous;
  });
  globalThis.caches = { default: {
    async match(key) { return entries.get(key.url)?.clone(); },
    async put(key, response) { entries.set(key.url, response); },
  } };
  const players = async (uid) => {
    const response = await worker.fetch(new Request("https://example.com/api/community/players?includeTopGames=1", {
      headers: { Authorization: `Bearer ${f.tokens[uid]}` },
    }), f.env, { waitUntil() {} });
    assert.equal(response.status, 200);
    return (await response.json()).items;
  };
  const first = await players("alice");
  assert.deepEqual(first.map(p => p.topGames.map(g => g.gameKey)), [["4","3","2"], ["4","3","2"]]);
  assert.equal(entries.size, 1);
  db.exec("UPDATE community_profiles SET nickname='changed' WHERE uid='alice'");
  assert.deepEqual(await players("carol"), first);
  db.exec("INSERT INTO community_blocks(uid,blocked_uid) VALUES ('alice','bob')");
  assert.deepEqual((await players("alice")).map(p => p.uid), ["alice"]);
  assert.deepEqual((await players("bob")).map(p => p.uid), ["bob"]);
  assert.deepEqual(await players("carol"), first);
});

const post = {
  gameKey: "814380",
  title: "Sekiro",
  steamId: 814380,
  kind: "thought",
  body: "Great combat",
  spoiler: false,
};

test("new posts announce only the saved ID and detail honors the active feed filters", async () => {
  const f = await fixture();
  const announcements = [];
  f.env.COMMUNITY_LIVE = {
    idFromName: (name) => name,
    get: () => ({
      async fetch(request) {
        assert.equal(new URL(request.url).pathname, "/publish");
        assert.equal(request.method, "POST");
        announcements.push(await request.text());
        return new Response(null, { status: 204 });
      },
    }),
  };
  assert.equal((await f.call("/live")).status, 426);
  assert.equal((await f.call("/live", "POST", { postId: "not-a-post" })).status, 404);
  assert.equal((await f.call("/posts", "POST", { ...post, kind: "invalid" }, "alice")).status, 400);
  const created = await f.call("/posts", "POST", post, "alice");
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.deepEqual(announcements, [id]);
  const fetched = await f.call(`/posts/${id}?kind=thought&q=Sekiro`, "GET", undefined, "bob");
  assert.equal((await fetched.json()).id, id);
  assert.equal((await f.call(`/posts/${id}?kind=photo`)).status, 404);
  assert.equal((await f.call(`/posts/${id}?following=true`, "GET", undefined, "bob")).status, 404);
  await f.call("/blocks/alice", "PUT", undefined, "bob");
  assert.equal((await f.call(`/posts/${id}`, "GET", undefined, "bob")).status, 404);
});

test("feed cursor picks up after the last loaded post when a new post arrives above it", async () => {
  const f = await fixture();
  const insert = f.d1.sqlite.prepare(
    "INSERT INTO community_posts(id,uid,game_key,game_title,kind,body,created_at) VALUES (?,'alice','814380','Sekiro','thought','Post',?)",
  );
  const time = "2026-12-01 12:00:00";
  insert.run("a", time);
  insert.run("b", time);
  insert.run("c", time);
  const first = await (await f.call("/posts?limit=2")).json();
  assert.deepEqual(first.items.map((p) => p.id), ["c", "b"]);
  assert.equal(first.hasMore, true);

  insert.run("d", time);
  const last = first.items.at(-1);
  const query = new URLSearchParams({ limit: "2", beforeAt: last.createdAt, beforeId: last.id });
  const more = await (await f.call(`/posts?${query}`)).json();
  assert.deepEqual(more.items.map((p) => p.id), ["a"]);
  assert.equal(more.hasMore, false);
  assert.equal((await f.call("/posts?beforeId=b")).status, 400);
});

test("follow is authenticated, idempotent, searchable and filters the feed", async () => {
  const f = await fixture();
  for (const uid of ["alice", "bob", "carol"]) {
    await f.call("/me", "GET", undefined, uid);
    await f.call("/me", "PUT", { nickname: uid === "bob" ? "Bob Player" : uid, bio: "" }, uid);
  }
  assert.equal((await f.call("/follows/bob", "PUT")).status, 401);
  assert.equal((await f.call("/follows/alice", "PUT", undefined, "alice")).status, 400);
  assert.equal((await f.call("/follows/missing", "PUT", undefined, "alice")).status, 404);
  for (let i = 0; i < 2; i++) {
    const r = await f.call("/follows/bob", "PUT", undefined, "alice");
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { isFollowing: true, followersCount: 1, followingCount: 0 });
  }
  const search = await (await f.call("/profiles?q=Bob", "GET", undefined, "alice")).json();
  assert.equal(search.items.length, 1);
  assert.equal(search.items[0].uid, "bob");
  assert.equal(search.items[0].isFollowing, true);
  assert.equal(JSON.stringify(search).includes("@example.com"), false);
  assert.equal((await (await f.call("/profiles?q=%25")).json()).items.length, 0);
  assert.equal((await (await f.call("/me", "GET", undefined, "alice")).json()).followingCount, 1);
  assert.equal((await (await f.call("/profiles/bob", "GET", undefined, "alice")).json()).followersCount, 1);
  assert.deepEqual((await (await f.call("/profiles?following=true", "GET", undefined, "alice")).json()).items.map(p => p.uid), ["bob"]);
  assert.equal((await f.call("/profiles?following=true")).status, 401);
  for (const uid of ["bob", "carol"]) await f.call("/posts", "POST", post, uid);
  const feed = await (await f.call("/posts?following=true&q=Sekiro", "GET", undefined, "alice")).json();
  assert.deepEqual(feed.items.map(p => p.uid), ["bob"]);
  assert.equal((await (await f.call("/posts?q=Other")).json()).items.length, 0);
  assert.equal((await f.call("/posts?following=true")).status, 401);
  for (let i = 0; i < 2; i++) {
    const r = await (await f.call("/follows/bob", "DELETE", undefined, "alice")).json();
    assert.equal(r.isFollowing, false);
    assert.equal(r.followersCount, 0);
  }
});

test("blocks remove both follow directions and profile deletion cleans up follows", async () => {
  const f = await fixture();
  for (const uid of ["alice", "bob", "carol"]) await f.call("/me", "GET", undefined, uid);
  await f.call("/follows/bob", "PUT", undefined, "alice");
  await f.call("/follows/alice", "PUT", undefined, "bob");
  await f.call("/blocks/bob", "PUT", undefined, "alice");
  assert.equal(f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM community_follows").get().n, 0);
  assert.equal((await f.call("/follows/bob", "PUT", undefined, "alice")).status, 404);
  assert.equal((await f.call("/follows/alice", "PUT", undefined, "bob")).status, 404);
  assert.equal((await (await f.call("/profiles?q=Player", "GET", undefined, "alice")).json()).items.some(p => p.uid === "bob"), false);
  await f.call("/follows/carol", "PUT", undefined, "alice");
  await f.call("/follows/alice", "PUT", undefined, "carol");
  await f.call("/me", "DELETE", undefined, "alice");
  assert.equal(f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM community_follows").get().n, 0);
  f.d1.sqlite.prepare("UPDATE community_profiles SET suspended=1 WHERE uid='bob'").run();
  assert.equal((await f.call("/follows/bob", "PUT", undefined, "carol")).status, 404);
});
const performance = {
  gameKey: "814380",
  title: "Sekiro",
  completionStatus: "completed",
  cpu: "CPU",
  gpu: "GPU",
  ramGb: 16,
  fpsAverage: 60,
  fpsLow: 40,
  samples: 1000,
  source: "presentmon",
  measuredAt: "2026-11-24T10:00:00Z",
  graphics: {
    width: 1920,
    height: 1080,
    preset: "High",
    upscaling: "Off",
    frameGeneration: "Off",
    rayTracing: "Off",
    source: "manual",
  },
};

test("public feed does not require login, and anonymous mutations fail", async () => {
  const f = await fixture();
  assert.equal((await f.call("/posts")).status, 200);
  assert.equal((await f.call("/posts", "POST", post)).status, 401);
});

test("all post kinds show the author's current game total and update after library sync", async () => {
  const f = await fixture();
  const insert = f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,steam_id,status,playtime_minutes) VALUES (?,?,?,?,?,?)");
  insert.run("alice", "s_814380", "Sekiro", 814380, "playing", 120);
  insert.run("alice", "292030", "The Witcher 3", 292030, "playing", 9000);
  insert.run("bob", "814380", "Sekiro", 814380, "playing", 6000);
  for (const uid of ["alice", "bob"]) {
    assert.equal((await f.call("/me", "PUT", { nickname: uid, bio: "" }, uid)).status, 200);
  }
  const ids = [];
  for (const kind of ["photo", "thought", "question", "completed"]) {
    const response = await f.call("/posts", "POST", { ...post, kind }, "alice");
    assert.equal(response.status, 201);
    ids.push((await response.json()).id);
  }
  assert.equal((await f.call("/games/814380/reviews", "POST", {
    title: "Sekiro", score: 9, review: "Great combat", playtimeMinutes: 30,
  }, "alice")).status, 200);
  const readFeed = async () => (await (await f.call("/posts?uid=alice&gameKey=814380")).json()).items;
  const first = await readFeed();
  assert.equal(first.length, 5);
  assert.ok(first.every(p => p.playtimeMinutes === 120));
  assert.equal(first.find(p => p.kind === "review").reviewScore, 9);
  assert.equal((await (await f.call(`/posts/${ids[0]}`)).json()).playtimeMinutes, 120);

  f.d1.sqlite.prepare("UPDATE user_library SET playtime_minutes=185 WHERE uid='alice' AND game_key='s_814380'").run();
  await f.call("/me", "PUT", { nickname: "alice", bio: "" }, "alice");
  assert.ok((await readFeed()).every(p => p.playtimeMinutes === 185));
  assert.equal((await (await f.call(`/posts/${ids[0]}`)).json()).playtimeMinutes, 185);
  assert.equal(f.d1.sqlite.prepare("SELECT playtime_minutes FROM ratings WHERE uid='alice'").get().playtime_minutes, 30);
  assert.equal((await f.call(`/posts/${ids[0]}/save`, "PUT", undefined, "bob")).status, 200);
  const saved = await (await f.call("/posts?saved=true", "GET", undefined, "bob")).json();
  assert.equal(saved.items[0].playtimeMinutes, 185);
});

test("post playtime distinguishes zero from unavailable data without using review snapshots", async () => {
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  const readPost = async () => (await f.call(`/posts/${id}`)).json();
  assert.equal((await readPost()).playtimeMinutes, undefined);
  f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES ('alice','814380','Sekiro','backlog',0)").run();
  await f.call("/me", "PUT", { nickname: "alice", bio: "" }, "alice");
  assert.equal((await readPost()).playtimeMinutes, 0);

  await f.call("/games/814380/reviews", "POST", {
    title: "Sekiro", score: 8, review: "Review with an old total", playtimeMinutes: 90,
  }, "alice");
  f.d1.sqlite.prepare("UPDATE community_profiles SET share_library=0 WHERE uid='alice'").run();
  let feed = await (await f.call("/posts?uid=alice")).json();
  assert.equal(feed.items.length, 2);
  assert.ok(feed.items.every(p => p.playtimeMinutes === undefined));

  f.d1.sqlite.prepare("UPDATE user_library SET is_deleted=1 WHERE uid='alice'").run();
  await f.call("/me", "PUT", { nickname: "alice", bio: "" }, "alice");
  feed = await (await f.call("/posts?uid=alice")).json();
  assert.ok(feed.items.every(p => p.playtimeMinutes === undefined));
});

test("profile totals include idle apps, zero-hour completed games and games beyond the display limit", async () => {
  const f = await fixture();
  const insert = f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes,is_deleted) VALUES ('alice',?,?,?,?,?)");
  for (let i = 0; i < 205; i++) insert.run(`game-${i}`, `Game ${i}`, "playing", 60, 0);
  insert.run("431960", "Wallpaper Engine", "playing", 6000, 0);
  insert.run("zero-completed", "Completed offline", "completed", 0, 0);
  insert.run("backlog", "Unplayed", "backlog", 0, 0);
  insert.run("deleted", "Deleted", "completed", 9999, 1);
  const me = await (await f.call("/me", "GET", undefined, "alice")).json();
  const profile = await (await f.call("/profiles/alice")).json();
  for (const result of [me, profile]) {
    assert.equal(result.shareLibrary, true);
    assert.equal(result.totalGames, 208);
    assert.equal(result.playedGames, 207);
    assert.equal(result.completedGames, 1);
    assert.equal(result.totalMinutes, 18300);
  }
  assert.equal(profile.games.length, 200);
  assert.equal((await (await f.call("/players?sort=hours")).json()).items[0].totalMinutes, 18300);
});

test("profile presets store only catalogue IDs and propagate across public surfaces", async () => {
  const f = await fixture();
  f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES ('alice','814380','Sekiro','completed',120)").run();
  const before = f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM community_images").get().n;
  for (const [avatar, banner] of [["gamepad", "aurora"], ["dice", "velocity"]]) {
    assert.equal((await f.call("/me", "PUT", { nickname: "Alice", bio: "Hello", avatarPreset: avatar, bannerPreset: banner }, "alice")).status, 200);
    const me = await (await f.call("/me", "GET", undefined, "alice")).json();
    const profile = await (await f.call("/profiles/alice")).json();
    assert.equal(me.avatarPreset, avatar);
    assert.equal(me.bannerPreset, banner);
    assert.equal(me.avatarUrl, `https://example.com/community/profile-presets/avatars/${avatar}.svg`);
    assert.equal(profile.avatarUrl, me.avatarUrl);
    assert.equal(profile.bannerUrl, `/community/profile-presets/banners/${banner}.svg`);
    assert.equal((await (await f.call("/players")).json()).items[0].avatarUrl, me.avatarUrl);
    assert.equal((await (await f.call("/games/814380/players")).json()).items[0].avatarUrl, me.avatarUrl);
  }
  await f.call("/posts", "POST", post, "alice");
  assert.equal((await (await f.call("/posts")).json()).items[0].avatarUrl, "https://example.com/community/profile-presets/avatars/dice.svg");
  await f.call("/uploads", "DELETE", undefined, "alice");
  assert.equal(f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM community_images").get().n, before);
  const saved = f.d1.sqlite.prepare("SELECT avatar_preset,banner_preset FROM community_profiles WHERE uid='alice'").get();
  assert.equal(saved.avatar_preset, "dice");
  assert.equal(saved.banner_preset, "velocity");
  await f.call("/me", "PUT", { nickname: "Alice", bio: "Updated" }, "alice");
  assert.equal((await (await f.call("/me", "GET", undefined, "alice")).json()).avatarPreset, "dice");
  await f.call("/me", "PUT", { nickname: "Alice", avatarPreset: null, bannerPreset: null }, "alice");
  const reset = await (await f.call("/me", "GET", undefined, "alice")).json();
  assert.equal(reset.avatarPreset, null);
  assert.equal(reset.bannerPreset, null);
  assert.equal(reset.avatarUrl, null);
});

test("profile background follows the game a player picks and is server validated", async () => {
  const f = await fixture();
  const clearLimits = () => f.d1.sqlite.prepare("DELETE FROM community_rate_limits").run();
  f.d1.sqlite.prepare("INSERT INTO game_covers(game_key,title,steam_id,cover_url,banner_url) VALUES ('814380','Sekiro',814380,'https://example.com/sekiro-cover.jpg','https://example.com/sekiro-banner.jpg')").run();
  f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,steam_id,status,playtime_minutes) VALUES ('alice','814380','Sekiro',814380,'completed',120)").run();
  assert.equal((await f.call("/me", "PUT", { nickname: "Alice", bannerGameKey: "814380" }, "alice")).status, 200);
  const me = await (await f.call("/me", "GET", undefined, "alice")).json();
  assert.equal(me.bannerGameKey, "814380");
  assert.equal(me.bannerUrl, "https://example.com/sekiro-banner.jpg");
  const profile = await (await f.call("/profiles/alice")).json();
  assert.equal(profile.bannerGameKey, "814380");
  assert.equal(profile.bannerUrl, "https://example.com/sekiro-banner.jpg");
  const players = (await (await f.call("/players?sort=hours&includeTopGames=1")).json()).items;
  assert.equal(players[0].bannerUrl, "https://example.com/sekiro-banner.jpg");

  clearLimits();
  assert.equal((await f.call("/me", "PUT", { nickname: "Alice", bannerGameKey: "2026" }, "alice")).status, 400);
  clearLimits();
  await f.call("/me", "PUT", { nickname: "Alice", bio: "Updated" }, "alice");
  assert.equal((await (await f.call("/me", "GET", undefined, "alice")).json()).bannerGameKey, "814380");
  clearLimits();
  await f.call("/me", "PUT", { nickname: "Alice", bannerGameKey: null }, "alice");
  const cleared = await (await f.call("/me", "GET", undefined, "alice")).json();
  assert.equal(cleared.bannerGameKey, null);
});

test("profile API rejects arbitrary images, upload keys and invalid preset IDs", async () => {
  const f = await fixture();
  for (const invalid of [
    { avatarPreset: "unknown" }, { bannerPreset: "gamepad" }, { avatarPreset: "aurora" },
    { avatarPreset: "https://example.com/image.png" }, { bannerPreset: "data:image/png;base64,AA" },
    { avatarPreset: "../gamepad" }, { avatarPreset: {} }, { bannerPreset: 1 },
    { avatarKey: "owned-image" }, { bannerKey: "owned-image" },
    { avatarUrl: "https://example.com/image.png" }, { bannerUrl: "https://example.com/image.png" },
  ]) {
    assert.equal((await f.call("/me", "PUT", { nickname: "Alice", ...invalid }, "alice")).status, 400);
    // Keep this validation test independent of the per-minute profile rate limit.
    f.d1.sqlite.prepare("DELETE FROM community_rate_limits WHERE actor='alice'").run();
  }
  assert.equal(f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM community_images").get().n, 0);
});

test("game review artwork belongs to the author for guests, owners and other accounts", async () => {
  const f = await fixture();
  f.d1.sqlite.prepare("UPDATE users SET photo_url='https://example.com/alice.jpg' WHERE uid='alice'").run();
  f.d1.sqlite.prepare("INSERT INTO game_covers(game_key,title,steam_id,cover_url,banner_url) VALUES ('814380','Sekiro',814380,'/api/images/sekiro-cover.jpg','/api/images/sekiro-banner.jpg')").run();
  f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,steam_id,status,playtime_minutes) VALUES ('alice','814380','Sekiro',814380,'completed',120)").run();
  await f.call("/me", "GET", undefined, "alice");
  await f.call("/me", "PUT", { nickname: "Bob", avatarPreset: "dice", bannerPreset: "velocity" }, "bob");
  assert.equal((await f.call("/games/814380/reviews", "POST", { title: "Sekiro", score: 9, review: "Public review" }, "alice")).status, 200);

  for (const [avatarPreset, bannerPreset] of [[null, null], ["gamepad", "aurora"]]) {
    await f.call("/me", "PUT", { nickname: "Alice", avatarPreset, bannerPreset }, "alice");
    const author = await (await f.call("/profiles/alice")).json();
    for (const viewer of [undefined, "alice", "bob"]) {
      const response = await f.call("/games/814380/reviews", "GET", undefined, viewer);
      assert.equal(response.status, 200);
      const { items } = await response.json();
      assert.equal(items.length, 1);
      assert.equal(items[0].uid, "alice");
      assert.equal(items[0].avatarUrl, author.avatarUrl);
      assert.equal(items[0].bannerUrl, new URL(author.bannerUrl, "https://example.com").href);
      assert.ok(!JSON.stringify(items).includes("@example.com"));
    }
  }
  assert.equal((await f.call("/games/814380/reviews", "POST", { title: "Sekiro", score: 1, review: "Anonymous edit" })).status, 401);
  assert.equal((await f.call("/games/814380/reviews", "DELETE")).status, 401);
});

test("review default banners use public library artwork and keep visibility filters", async () => {
  const f = await fixture();
  await f.call("/games/814380/reviews", "POST", { title: "Sekiro", score: 9, review: "Public review" }, "alice");
  f.d1.sqlite.prepare("INSERT INTO game_covers(game_key,title,cover_url,banner_url) VALUES ('t_private','Private','/api/images/private-cover.jpg','/api/images/private-banner.jpg'),('431960','Wallpaper Engine',NULL,'/api/images/idle-banner.jpg'),('814380','Sekiro','/api/images/public-cover.jpg',NULL)").run();
  f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES ('alice','t_private','Private','completed',9999)").run();
  f.d1.sqlite.prepare("INSERT INTO community_library(uid,game_key,title,status,playtime_minutes) VALUES ('alice','431960','Wallpaper Engine','playing',9999),('alice','814380','Sekiro','completed',120)").run();
  const reviews = async (viewer) => (await (await f.call("/games/814380/reviews", "GET", undefined, viewer)).json()).items;
  assert.equal((await reviews())[0].bannerUrl, "https://example.com/api/images/public-cover.jpg");
  f.d1.sqlite.prepare("UPDATE community_profiles SET share_library=0 WHERE uid='alice'").run();
  assert.equal((await reviews())[0].bannerUrl, null);
  f.d1.sqlite.prepare("UPDATE community_profiles SET share_library=1 WHERE uid='alice'").run();
  await f.call("/blocks/alice", "PUT", undefined, "bob");
  assert.equal((await reviews("bob")).length, 0);
  assert.equal((await reviews()).length, 1);
  f.d1.sqlite.prepare("UPDATE community_review_meta SET hidden=1 WHERE uid='alice' AND game_key='814380'").run();
  assert.equal((await reviews()).length, 0);
  f.d1.sqlite.prepare("UPDATE community_review_meta SET hidden=0 WHERE uid='alice'").run();
  f.d1.sqlite.prepare("UPDATE community_profiles SET suspended=1 WHERE uid='alice'").run();
  assert.equal((await reviews()).length, 0);
});

test("player rankings include all metrics, sort, paginate and stay public", async () => {
  const f = await fixture();
  for (const [uid, game, status, minutes] of [
    ["alice", "814380", "completed", 120], ["alice", "292030", "completed", 60],
    ["bob", "814380", "playing", 1000], ["carol", "814380", "completed", 9999],
  ]) f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes,recorded_playtime_minutes) VALUES (?,?,?,?,?,?)").run(uid, game, "Game", status, minutes, minutes);
  for (const uid of ["alice", "bob"]) {
    assert.equal((await f.call("/me", "PUT", { nickname: uid, bio: "", shareLibrary: true }, uid)).status, 200);
  }
  const completed = await (await f.call("/players")).json();
  assert.deepEqual(completed.items.map(p => p.uid), ["alice", "bob"]);
  assert.deepEqual(completed.items[0], { uid: "alice", nickname: "alice", totalGames: 2, completedGames: 2, totalMinutes: 180, recordedMinutes: 180 });
  const hours = await (await f.call("/players?sort=hours&limit=1")).json();
  assert.equal(hours.items[0].uid, "bob");
  assert.equal(hours.hasMore, true);
  assert.equal((await (await f.call("/players?sort=hours&limit=1&offset=1")).json()).items[0].uid, "alice");
  assert.equal((await f.call("/players?sort=__proto__")).status, 400);
  assert.equal((await f.call("/players?sort=invalid")).status, 400);
  await f.call("/me", "PUT", { nickname: "alice", bio: "", shareLibrary: false }, "alice");
  assert.deepEqual((await (await f.call("/players")).json()).items.map(p => p.uid), ["alice", "bob"]);
  assert.equal((await (await f.call("/me", "GET", undefined, "alice")).json()).shareLibrary, true);
});

test("game top players include public libraries without FPS and keep hours public", async () => {
  const f = await fixture();
  for (const [uid, status, minutes] of [["alice", "completed", 120], ["bob", "playing", 240], ["carol", "completed", 9999]]) {
    f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes,recorded_playtime_minutes) VALUES (?,'814380','Sekiro',?,?,?)").run(uid, status, minutes, minutes);
  }
  for (const uid of ["alice", "bob"]) await f.call("/me", "PUT", { nickname: uid, bio: "", shareLibrary: true }, uid);
  await f.call("/games/814380/performance", "POST", performance, "alice");
  await f.call("/games/814380/performance", "POST", performance, "carol");
  const all = await (await f.call("/games/814380/players")).json();
  assert.deepEqual(all.items.map(p => p.uid), ["carol", "bob", "alice"]);
  assert.equal(all.items[1].performance, null);
  assert.equal(all.items[2].performance.fpsAverage, 60);
  assert.equal(all.items[0].playtimeMinutes, 9999);
  assert.equal(JSON.stringify(all).includes("@example.com"), false);
  const completed = await (await f.call("/games/814380/players?status=completed")).json();
  assert.deepEqual(completed.items.map(p => p.uid), ["carol", "alice"]);
  assert.equal((await f.call("/games/814380/players?status=wrong")).status, 400);
  f.d1.sqlite.prepare("UPDATE community_performance SET hidden=1 WHERE uid='carol'").run();
  assert.deepEqual((await (await f.call("/games/814380/players?status=completed")).json()).items.map(p => p.uid), ["carol", "alice"]);
  await f.call("/me", "PUT", { nickname: "alice", bio: "", shareLibrary: false }, "alice");
  const stillPublic = (await (await f.call("/games/814380/players?status=completed")).json()).items.find(p => p.uid === "alice");
  assert.equal(stillPublic.playtimeMinutes, 120);
  await f.call("/games/814380/performance", "DELETE", undefined, "alice");
  assert.equal((await (await f.call("/games/814380/players?status=completed")).json()).items.length, 2);
});

test("global and per-game player boards exclude blocked and suspended users", async () => {
  const f = await fixture();
  for (const uid of ["alice", "bob", "carol"]) {
    f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES (?,'814380','Sekiro','completed',100)").run(uid);
    await f.call("/me", "PUT", { nickname: uid, bio: "", shareLibrary: true }, uid);
  }
  await f.call("/blocks/bob", "PUT", undefined, "alice");
  f.d1.sqlite.prepare("UPDATE community_profiles SET suspended=1 WHERE uid='carol'").run();
  for (const path of ["/players", "/games/814380/players"]) {
    const board = await (await f.call(path, "GET", undefined, "alice")).json();
    assert.deepEqual(board.items.map(p => p.uid), ["alice"]);
    assert.equal((await (await f.call(path)).json()).items.length, 2);
  }
});

test("completed games with zero tracked hours still appear in game rankings and player lists", async () => {
  const f = await fixture();
  for (const [game, status] of [["814380", "completed"], ["292030", "backlog"]]) {
    f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES ('alice',?,'Game',?,0)").run(game, status);
  }
  await f.call("/me", "PUT", { nickname: "Alice", bio: "", shareLibrary: true }, "alice");
  const games = await (await f.call("/rankings?sort=completed")).json();
  assert.equal(games.items.length, 2);
  assert.equal(games.items[0].gameKey, "814380");
  assert.equal(games.items[0].players, 1);
  assert.equal(games.items[0].completedPlayers, 1);
  assert.equal(games.items[0].totalMinutes, 0);
  assert.equal((await (await f.call("/games/814380/players?status=completed")).json()).items.length, 1);
  assert.equal((await (await f.call("/games/292030/players")).json()).items.length, 0);
});
test("game catalog includes unplayed games and sorts, searches and paginates database results", async () => {
  const f = await fixture();
  for (const [key, title, steam] of [["814380", "Sekiro", 814380], ["292030", "The Witcher 3", 292030], ["t_test", "100%_Game", null], ["s_814380", "Sekiro", 814380]]) {
    f.d1.sqlite.prepare("INSERT INTO game_covers(game_key,title,steam_id) VALUES (?,?,?)").run(key, title, steam);
  }
  assert.equal((await (await f.call("/rankings?sort=score")).json()).items.length, 0);
  f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES ('alice','814380','Sekiro','completed',600)").run();
  f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES ('bob','t_private','Private title','playing',9999)").run();
  await f.call("/me", "PUT", { nickname: "Alice", bio: "", shareLibrary: true }, "alice");
  await f.call("/games/292030/reviews", "POST", { title: "The Witcher 3", score: 9, review: "Great" }, "alice");
  const hours = await (await f.call("/rankings?sort=hours")).json();
  assert.equal(hours.items.length, 3);
  assert.equal(hours.items[0].gameKey, "814380");
  assert.equal(hours.items[0].totalMinutes, 600);
  assert.ok(!JSON.stringify(hours).includes("Private"));
  const scores = await (await f.call("/rankings?sort=score")).json();
  assert.equal(scores.items[0].gameKey, "292030");
  assert.equal(scores.items[0].averageScore, 9);
  assert.equal(scores.items.length, 1);
  const first = await (await f.call("/rankings?sort=hours&limit=1")).json();
  assert.equal(first.hasMore, true);
  const second = await (await f.call(`/rankings?sort=hours&limit=1&offset=${first.nextOffset}`)).json();
  assert.notEqual(second.items[0].gameKey, first.items[0].gameKey);
  assert.equal((await (await f.call("/rankings?q=witcher")).json()).items[0].gameKey, "292030");
  assert.equal((await (await f.call("/rankings?q=%25_")).json()).items[0].gameKey, "t_test");
  assert.equal((await (await f.call("/rankings?q=missing")).json()).items.length, 0);
  assert.equal((await f.call("/rankings?sort=invalid")).status, 400);
});

test("comment history is personal, paginated and excludes unavailable parent posts and comments", async () => {
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "bob")).json();
  const { id: otherPost } = await (await f.call("/posts", "POST", { ...post, spoiler: true }, "carol")).json();
  const { id: firstComment } = await (await f.call(`/posts/${id}/comments`, "POST", { body: "Alice first" }, "alice")).json();
  await f.call(`/posts/${id}/comments`, "POST", { body: "Bob comment" }, "bob");
  const { id: latestComment } = await (await f.call(`/posts/${otherPost}/comments`, "POST", { body: "Alice latest" }, "alice")).json();
  f.d1.sqlite.prepare("UPDATE community_comments SET created_at='2026-11-25 00:00:00' WHERE id=?").run(firstComment);
  f.d1.sqlite.prepare("UPDATE community_comments SET created_at='2026-11-26 00:00:00' WHERE id=?").run(latestComment);
  assert.equal((await f.call("/me/comments")).status, 401);
  const history = await (await f.call("/me/comments?limit=1&uid=bob", "GET", undefined, "alice")).json();
  assert.equal(history.hasMore, true);
  assert.equal(history.items[0].body, "Alice latest");
  assert.equal(history.items[0].gameTitle, "Sekiro");
  assert.equal(history.items[0].spoiler, true);
  const next = await (await f.call(`/me/comments?limit=1&offset=${history.nextOffset}`, "GET", undefined, "alice")).json();
  assert.equal(next.items[0].id, firstComment);
  assert.equal(next.hasMore, false);
  await f.call("/blocks/bob", "PUT", undefined, "alice");
  assert.equal((await (await f.call("/me/comments", "GET", undefined, "alice")).json()).items.length, 1);
  f.d1.sqlite.prepare("UPDATE community_posts SET hidden=1 WHERE id=?").run(otherPost);
  assert.equal((await (await f.call("/me/comments", "GET", undefined, "alice")).json()).items.length, 0);
  await f.call("/blocks/bob", "DELETE", undefined, "alice");
  f.d1.sqlite.prepare("UPDATE community_comments SET hidden=1 WHERE id=?").run(firstComment);
  assert.equal((await (await f.call("/me/comments", "GET", undefined, "alice")).json()).items.length, 0);
});

test("bulk review sync validates ownership, conflicts and moderation while creating one feed entry", async () => {
  const f = await fixture();
  const item = { gameKey: '814380', title: 'Sekiro', score: 8, review: 'Old local review', playtimeMinutes: 30, updatedAt: '2026-11-01T00:00:00Z' };
  assert.equal((await f.call('/me/reviews/sync', 'POST', { items: [item] })).status, 401);
  assert.equal((await f.call('/me/reviews/sync', 'POST', { items: [{ ...item, score: 0 }] }, 'alice')).status, 400);
  assert.equal((await f.call('/me/reviews/sync', 'POST', { items: Array(51).fill(item) }, 'alice')).status, 400);
  assert.equal((await f.call('/me/reviews/sync', 'POST', { items: [item], uid: 'bob' }, 'alice')).status, 200);
  await f.call('/games/814380/reviews', 'POST', { title: 'Sekiro', score: 9, review: 'New web review', spoiler: true }, 'alice');
  await f.call('/me/reviews/sync', 'POST', { items: [item] }, 'alice');
  const reviews = await (await f.call('/games/814380/reviews')).json();
  assert.equal(reviews.items.length, 1);
  assert.equal(reviews.items[0].score, 9);
  assert.equal(reviews.items[0].review, 'New web review');
  const posts = await (await f.call('/posts?uid=alice')).json();
  assert.equal(posts.items.length, 1);
  assert.equal(posts.items[0].spoiler, true);
  assert.equal((await (await f.call('/posts?uid=bob')).json()).items.length, 0);
  f.d1.sqlite.prepare("UPDATE community_review_meta SET hidden=1 WHERE uid='alice'").run();
  await f.call('/me/reviews/sync', 'POST', { items: [{ ...item, updatedAt: '2099-01-01T00:00:00Z' }] }, 'alice');
  assert.equal((await (await f.call('/rankings?sort=score')).json()).items.length, 0);
});

test("authenticated review sync can publish legacy cloud scores without exposing private notes", async () => {
  const f = await fixture();
  f.d1.sqlite.prepare("INSERT INTO user_library(uid,game_key,title,steam_id,user_score,user_notes,status,playtime_minutes) VALUES ('alice','s_2147483647','FFVII Rebirth',2147483647,10,'Private local note','playing',999)").run();
  await f.call('/me/reviews/sync', 'POST', { items: [], includeStoredScores: true }, 'alice');
  const ratings = f.d1.sqlite.prepare("SELECT game_key,score,review,playtime_minutes FROM ratings WHERE uid='alice'").all();
  assert.equal(ratings.length, 1);
  assert.equal(ratings[0].game_key, '2147483647');
  assert.equal(ratings[0].score, 10);
  assert.equal(ratings[0].review, '');
  assert.equal(ratings[0].playtime_minutes, 0);
  assert.equal(JSON.stringify(await (await f.call('/posts?uid=alice')).json()).includes('Private local note'), false);
  assert.equal((await (await f.call('/rankings?sort=score')).json()).items.length, 1);
  assert.equal(f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM ratings WHERE uid='alice'").get().n, 1);
});

test("public names and profiles do not leak email or private library notes", async () => {
  const f = await fixture();
  await f.call("/posts", "POST", post, "alice");
  const feed = await (await f.call("/posts")).json();
  assert.equal(feed.items[0].nickname, "Player");
  assert.ok(!JSON.stringify(feed).includes("@example.com"));
  f.d1.sqlite
    .prepare(
      "INSERT INTO user_library(uid,game_key,title,status,playtime_minutes,user_notes) VALUES ('alice','814380','Sekiro','completed',80,'PRIVATE')",
    )
    .run();
  const profile = await (await f.call("/profiles/alice")).json();
  assert.deepEqual(profile.games, []);
  assert.ok(!JSON.stringify(profile).includes("PRIVATE"));
});
test("legacy sharing withdrawal cannot remove library statistics from rankings", async () => {
  const f = await fixture();
  for (const uid of ["alice", "bob"])
    f.d1.sqlite
      .prepare(
        "INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES (?,?,?,?,?)",
      )
      .run(uid, "814380", "Sekiro", "completed", 100);
  assert.equal((await (await f.call("/rankings")).json()).items.length, 0);
  await f.call(
    "/me",
    "PUT",
    { nickname: "Alice", bio: "", shareLibrary: true },
    "alice",
  );
  await f.call(
    "/me",
    "PUT",
    { nickname: "Bob", bio: "", shareLibrary: true },
    "bob",
  );
  let board = await (await f.call("/rankings")).json();
  assert.equal(board.items[0].players, 2);
  assert.equal(board.items[0].totalMinutes, 200);
  await f.call(
    "/me",
    "PUT",
    { nickname: "Alice", bio: "", shareLibrary: false },
    "alice",
  );
  board = await (await f.call("/rankings")).json();
  assert.equal(board.items[0].players, 2);
});
test("post ownership, numeric limits and duplicate likes are enforced", async () => {
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  assert.equal(
    (await f.call(`/posts/${id}`, "DELETE", undefined, "bob")).status,
    403,
  );
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await f.call(`/posts/${id}/like`, "PUT", undefined, "bob")).status,
      200,
    );
  let p = await (await f.call(`/posts/${id}`)).json();
  assert.equal(p.likes, 1);
  await f.call(`/posts/${id}/like`, "DELETE", undefined, "bob");
  p = await (await f.call(`/posts/${id}`)).json();
  assert.equal(p.likes, 0);
  assert.equal(
    (await f.call("/posts", "POST", { ...post, steamId: -2 }, "alice")).status,
    400,
  );
});
test("both admins reach every eligible reader beyond 500 without notifying blocked or suspended users", async () => {
  for (const email of ["son62320@gmail.com", "dlhoangsonw@gmail.com"]) {
    const { d1, tokens, call } = await fixture();
    tokens.admin = await createTestSessionToken({ uid: "admin", email, displayName: "Admin" });
    d1.sqlite.exec(`INSERT INTO community_blocks(uid,blocked_uid) VALUES ('bob','admin'),('admin','carol');
      INSERT INTO community_profiles(uid,nickname,suspended) VALUES ('alice','alice',1);
      WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<502)
      INSERT INTO users(uid) SELECT 'reader_' || i FROM n;`);
    const response = await call("/posts", "POST", post, "admin");
    assert.equal(response.status, 201);
    const { id } = await response.json();
    const rows = d1.sqlite.prepare("SELECT uid FROM community_notifications WHERE post_id=? AND kind='new_post'").all(id);
    assert.equal(rows.length, 502);
    assert.equal(new Set(rows.map(r => r.uid)).size, 502);
    assert.ok(rows.every(r => r.uid.startsWith("reader_")));
  }
});

test("publishing notifies up to 500 eligible users in one statement and read markers are idempotent", async () => {
  const f = await fixture();
  const db = f.d1.sqlite;
  db.exec(`INSERT INTO community_blocks(uid, blocked_uid) VALUES ('bob','alice'),('alice','carol');
    INSERT INTO community_profiles(uid, nickname, suspended) VALUES ('admin','admin',1);
    WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<502)
    INSERT INTO users(uid) SELECT 'reader_' || i FROM n;`);
  let notificationInserts = 0;
  const prepare = f.env.DB.prepare.bind(f.env.DB);
  f.env.DB.prepare = (sql) => {
    if (/INSERT INTO community_notifications/i.test(sql)) notificationInserts++;
    return prepare(sql);
  };

  const result = await f.call("/posts", "POST", post, "alice");
  assert.equal(result.status, 201);
  const { id } = await result.json();
  const recipients = db.prepare("SELECT id,uid FROM community_notifications WHERE post_id=? AND kind='new_post'").all(id);
  assert.equal(notificationInserts, 1);
  assert.equal(recipients.length, 500);
  assert.equal(new Set(recipients.map(row => row.id)).size, 500);
  assert.ok(recipients.every(row => row.uid.startsWith("reader_")));

  db.prepare("INSERT INTO community_notifications(id,uid,actor_uid,post_id,kind) VALUES ('existing','bob','alice',?,'like')").run(id);
  assert.equal((await f.call("/notifications/read", "PUT", undefined, "bob")).status, 200);
  const changes = () => db.prepare("SELECT total_changes() AS count").get().count;
  const afterRead = changes();
  assert.equal(db.prepare("SELECT is_read FROM community_notifications WHERE id='existing'").get().is_read, 1);
  assert.equal((await f.call("/notifications/read", "PUT", undefined, "bob")).status, 200);
  assert.equal(changes(), afterRead);
});

test("comments, notifications and blocking work together", async () => {
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  assert.equal(
    (await f.call(`/posts/${id}/comments`, "POST", { body: "Nice!" }, "bob"))
      .status,
    201,
  );
  const notes = await (
    await f.call("/notifications", "GET", undefined, "alice")
  ).json();
  assert.equal(notes.items.length, 1);
  assert.equal(notes.items[0].kind, "comment");
  const desktop = await (await f.call("/notifications?view=desktop", "GET", undefined, "alice")).json();
  const { avatarUrl, shopLook, ...expected } = notes.items[0];
  assert.deepEqual(desktop.items, [expected]);
  await f.call("/blocks/bob", "PUT", undefined, "alice");
  assert.equal((await (await f.call("/notifications?view=desktop", "GET", undefined, "alice")).json()).items.length, 0);
  assert.equal(
    (await (await f.call("/notifications", "GET", undefined, "alice")).json())
      .items.length,
    0,
  );
  assert.equal(
    (
      await (
        await f.call(`/posts/${id}/comments`, "GET", undefined, "alice")
      ).json()
    ).items.length,
    0,
  );
  assert.equal(
    (await f.call(`/posts/${id}/comments`, "POST", { body: "Again" }, "bob"))
      .status,
    404,
  );
});
test("sticker-only and mixed Vietnamese comments survive public reads and personal history", async () => {
  const packs = JSON.parse(readFileSync(new URL("../src/shared/comment-sticker-packs.json", import.meta.url), "utf8"));
  const sticker = `[sticker:${packs[0].id}/${packs[0].stickers[0].id}]`;
  const otherSticker = `[sticker:${packs[1].id}/${packs[1].stickers[0].id}]`;
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  const expected = new Map();
  for (const body of [
    sticker,
    `Đánh boss khó quá! ${sticker} Cố thêm lần nữa ${otherSticker}`,
    "Bình luận tiếng Việt không có icon vẫn giữ nguyên.",
  ]) {
    const response = await f.call(`/posts/${id}/comments`, "POST", { body }, "bob");
    assert.equal(response.status, 201);
    const { id: commentId } = await response.json();
    expected.set(commentId, body);
    assert.equal(f.d1.sqlite.prepare("SELECT body FROM community_comments WHERE id=?").get(commentId).body, body);
  }
  for (const viewer of [undefined, "alice", "carol"]) {
    const response = await f.call(`/posts/${id}/comments`, "GET", undefined, viewer);
    assert.equal(response.status, 200);
    const { items } = await response.json();
    assert.equal(items.length, expected.size);
    for (const comment of items) {
      assert.equal(comment.body, expected.get(comment.id));
      assert.equal(comment.uid, "bob");
    }
  }
  const history = await (await f.call("/me/comments", "GET", undefined, "bob")).json();
  assert.equal(history.items.length, expected.size);
  for (const comment of history.items) {
    assert.equal(comment.body, expected.get(comment.id));
    assert.equal(comment.postId, id);
    assert.equal(comment.gameTitle, post.title);
  }
  assert.equal((await (await f.call("/me/comments", "GET", undefined, "alice")).json()).items.length, 0);
});

test("sticker comments retain authentication and the complete 1500-character body limit", async () => {
  const [pack] = JSON.parse(readFileSync(new URL("../src/shared/comment-sticker-packs.json", import.meta.url), "utf8"));
  const sticker = `[sticker:${pack.id}/${pack.stickers[0].id}]`;
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  assert.equal((await f.call(`/posts/${id}/comments`, "POST", { body: sticker })).status, 401);
  const body = "x".repeat(1500 - sticker.length) + sticker;
  assert.equal((await f.call(`/posts/${id}/comments`, "POST", { body }, "bob")).status, 201);
  assert.equal((await f.call(`/posts/${id}/comments`, "POST", { body: body + "x" }, "bob")).status, 400);
  const comments = await (await f.call(`/posts/${id}/comments`)).json();
  assert.equal(comments.items.length, 1);
  assert.equal(comments.items[0].body, body);
  assert.equal(f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM community_comments WHERE post_id=?").get(id).n, 1);
});

test("review updates keep one review and one feed entry; score ranking includes early reviews", async () => {
  const f = await fixture();
  for (const uid of ["alice", "bob", "carol"]) {
    assert.equal(
      (
        await f.call(
          "/games/814380/reviews",
          "POST",
          { title: "Sekiro", score: 9, review: "Recommended", spoiler: true },
          uid,
        )
      ).status,
      200,
    );
    const board = await (await f.call("/rankings?sort=score")).json();
    assert.equal(board.items.length, 1);
    assert.equal(board.items[0].reviewCount, ["alice", "bob", "carol"].indexOf(uid) + 1);
  }
  await f.call(
    "/games/814380/reviews",
    "POST",
    { title: "Sekiro", score: 8, review: "Updated review" },
    "alice",
  );
  const reviews = await (await f.call("/games/814380/reviews")).json();
  assert.equal(reviews.items.length, 3);
  const posts = await (await f.call("/posts")).json();
  assert.equal(posts.items.length, 3);
  assert.equal(
    (await (await f.call("/rankings?sort=score")).json()).items[0].reviewCount,
    3,
  );
});
test("malformed bodies and oversized comments do not create content", async () => {
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  assert.equal(
    (
      await f.call(
        `/posts/${id}/comments`,
        "POST",
        { body: "x".repeat(1501) },
        "bob",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await f.call(
        "/posts",
        "POST",
        { ...post, body: "x".repeat(17000) },
        "bob",
      )
    ).status,
    413,
  );
  const response = await worker.fetch(
    new Request("https://example.com/api/community/posts", {
      method: "POST",
      headers: { Authorization: `Bearer ${f.tokens.alice}` },
      body: "{broken",
    }),
    f.env,
  );
  assert.equal(response.status, 400);
});
test("community images require ownership, become visible only on a live post, and disappear on deletion", async () => {
  const f = await fixture();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
    "base64",
  );
  const upload = await worker.fetch(
    new Request("https://example.com/api/community/uploads", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${f.tokens.alice}`,
        "Content-Type": "image/png",
      },
      body: png,
    }),
    f.env,
  );
  const { key } = await upload.json();
  assert.equal(upload.status, 201);
  assert.equal((await f.call(`/images/${key}`)).status, 404);
  assert.equal(
    (await f.call("/posts", "POST", { ...post, imageKeys: [key] }, "bob"))
      .status,
    403,
  );
  const { id } = await (
    await f.call("/posts", "POST", { ...post, imageKeys: [key] }, "alice")
  ).json();
  const image = await f.call(`/images/${key}`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Content-Type"), "image/png");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  // Private storage keys cannot be reached through the legacy generic image route.
  assert.equal(
    (
      await worker.fetch(
        new Request(`https://example.com/api/images/community%2F${key}`),
        f.env,
      )
    ).status,
    400,
  );
  await f.call(`/posts/${id}`, "DELETE", undefined, "alice");
  assert.equal((await f.call(`/images/${key}`)).status, 404);
  assert.equal(f.r2._store.size, 0);
});
test("POST /posts succeeds when D1 counts trigger writes in meta.changes and still rejects 0-row inserts with 409", async () => {
  const f = await fixture();
  await f.call("/me", "GET", undefined, "alice");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
    "base64",
  );
  const upload = await worker.fetch(
    new Request("https://example.com/api/community/uploads", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${f.tokens.alice}`,
        "Content-Type": "image/png",
      },
      body: png,
    }),
    f.env,
  );
  assert.equal(upload.status, 201);
  const { key } = await upload.json();

  const originalBatch = f.env.DB.batch.bind(f.env.DB);
  let mode = "trigger-count";
  f.env.DB.batch = async (stmts) => {
    if (mode === "zero-insert") {
      return stmts.map(() => ({
        results: [],
        success: true,
        meta: { changes: 0, last_row_id: 0 },
      }));
    }
    const res = await originalBatch(stmts);
    if (res[0]?.meta?.changes === 1) {
      res[0] = { ...res[0], meta: { ...res[0].meta, changes: 2 } };
    }
    return res;
  };

  const created = await f.call("/posts", "POST", { ...post, imageKeys: [key] }, "alice");
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const postCount = f.d1.sqlite
    .prepare("SELECT COUNT(*) AS n FROM community_posts WHERE uid='alice'")
    .get().n;
  assert.equal(postCount, 1);
  const imageRow = f.d1.sqlite
    .prepare("SELECT post_id FROM community_images WHERE key=?")
    .get(key);
  assert.equal(imageRow.post_id, id);

  mode = "zero-insert";
  const conflict = await f.call("/posts", "POST", post, "alice");
  assert.equal(conflict.status, 409);
});
test("community images stored in D1 are served as original bytes, not a comma-separated array", async () => {
  const f = await fixture();
  delete f.env.IMAGES_BUCKET;
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
    "base64",
  );
  const upload = await worker.fetch(
    new Request("https://example.com/api/community/uploads", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${f.tokens.alice}`,
        "Content-Type": "image/png",
      },
      body: png,
    }),
    f.env,
  );
  assert.equal(upload.status, 201);
  const { key } = await upload.json();
  const created = await f.call("/posts", "POST", { ...post, imageKeys: [key] }, "alice");
  assert.equal(created.status, 201);

  // Production D1 serializes BLOBs as number[], unlike node:sqlite's Uint8Array.
  const db = f.env.DB;
  f.env.DB = {
    ...db,
    prepare(query) {
      const statement = db.prepare(query);
      if (!query.includes("SELECT i.* FROM community_images")) return statement;
      return {
        bind: (...values) => ({
          async first() {
            const row = await statement.bind(...values).first();
            return row ? { ...row, data: Array.from(row.data) } : null;
          },
        }),
      };
    },
  };

  const image = await f.call(`/images/${key}`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Content-Type"), "image/png");
  assert.equal(image.headers.get("Cache-Control"), "private, max-age=604800, immutable");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
});

test("reports are admin-only and hidden content is unavailable", async () => {
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  await f.call(
    "/reports",
    "POST",
    { targetType: "post", targetId: id, reason: "Spam" },
    "bob",
  );
  assert.equal(
    (await f.call("/admin/reports", "GET", undefined, "bob")).status,
    403,
  );
  const reports = await (
    await f.call("/admin/reports", "GET", undefined, "admin")
  ).json();
  assert.equal(reports.items[0].targetBody, post.body);
  await f.call(
    `/admin/reports/${reports.items[0].id}`,
    "PUT",
    { action: "hide" },
    "admin",
  );
  assert.equal((await f.call(`/posts/${id}`)).status, 404);
});
test("admins review reported posts and delete them", async () => {
  const f = await fixture();
  await f.call("/me", "GET", undefined, "alice");
  await f.call("/me", "PUT", { nickname: "Alice", bio: "" }, "alice");
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  const comment = await (
    await f.call(`/posts/${id}/comments`, "POST", { body: "Spam link" }, "bob")
  ).json();
  await f.call(
    "/reports",
    "POST",
    { targetType: "post", targetId: id, reason: "Spam" },
    "bob",
  );
  await f.call(
    "/reports",
    "POST",
    { targetType: "comment", targetId: comment.id, reason: "Spam" },
    "bob",
  );

  assert.equal(
    (await f.call("/admin/reports", "GET", undefined, "bob")).status,
    403,
  );
  assert.equal(
    (await f.call(`/admin/posts/${id}`, "GET", undefined, "bob")).status,
    403,
  );
  assert.equal(
    (await f.call("/admin/posts", "GET", undefined, "admin")).status,
    404,
  );

  const inbox = await (
    await f.call("/admin/reports", "GET", undefined, "admin")
  ).json();
  assert.equal(inbox.items.length, 2);
  const postReport = inbox.items.find((r) => r.targetType === "post");
  const commentReport = inbox.items.find((r) => r.targetType === "comment");
  assert.equal(postReport.targetAuthor, "Alice");
  assert.equal(postReport.targetBody, post.body);
  assert.equal(postReport.openReports, 1);
  assert.equal(commentReport.targetBody, "Spam link");

  const detail = await (
    await f.call(`/admin/posts/${id}`, "GET", undefined, "admin")
  ).json();
  assert.equal(detail.post.id, id);
  assert.equal(detail.post.nickname, "Alice");
  assert.equal(detail.comments.length, 1);
  assert.equal(detail.reports.length, 1);
  assert.equal(detail.reports[0].reason, "Spam");

  const done = await f.call(
    `/admin/reports/${postReport.id}`,
    "PUT",
    { action: "delete" },
    "admin",
  );
  assert.equal(done.status, 200);
  assert.equal((await f.call(`/posts/${id}`)).status, 404);
  const leftover = f.d1.sqlite
    .prepare("SELECT COUNT(*) AS n FROM community_comments WHERE post_id=?")
    .get(id);
  assert.equal(leftover.n, 0);
  const handled = await (
    await f.call("/admin/reports?status=handled", "GET", undefined, "admin")
  ).json();
  assert.equal(handled.items.length, 2);
  assert.ok(handled.items.every((report) => report.status === "deleted"));
});

test("one queue card covers every report on the same content", async () => {
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  for (const uid of ["bob", "carol", "admin"]) {
    await f.call(
      "/reports",
      "POST",
      { targetType: "post", targetId: id, reason: `Spam ${uid}` },
      uid,
    );
  }
  const inbox = await (
    await f.call("/admin/reports", "GET", undefined, "admin")
  ).json();
  assert.equal(inbox.items.length, 1);
  assert.equal(inbox.items[0].openReports, 3);
  assert.equal(inbox.items[0].reportCount, 3);
  await f.call(
    `/admin/reports/${inbox.items[0].id}`,
    "PUT",
    { action: "hide" },
    "admin",
  );
  const after = await (
    await f.call("/admin/reports", "GET", undefined, "admin")
  ).json();
  assert.equal(after.items.length, 0);
  assert.equal((await f.call(`/posts/${id}`)).status, 404);
  const handled = await (
    await f.call("/admin/reports?status=handled", "GET", undefined, "admin")
  ).json();
  assert.equal(handled.items.length, 3);
  assert.ok(handled.items.every((report) => report.status === "hide"));
});
test("performance reports accept played sessions and preserve unknown graphics context", async () => {
  const f = await fixture();
  assert.equal(
    (
      await f.call(
        "/games/814380/performance",
        "POST",
        { ...performance, completionStatus: "playing" },
        "alice",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await f.call(
        "/games/814380/performance",
        "POST",
        { ...performance, graphics: { ...performance.graphics, width: null } },
        "alice",
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await f.call(
        "/games/814380/performance",
        "POST",
        { ...performance, fpsAverage: null },
        "alice",
      )
    ).status,
    400,
  );
  assert.equal(
    (await f.call("/games/814380/performance", "POST", performance, "alice"))
      .status,
    200,
  );
  const report = (
    await (await f.call("/games/814380/performance?width=1920&gpu=GPU")).json()
  ).items[0];
  assert.equal(report.graphics.height, 1080);
  assert.equal(report.source, "presentmon");
  assert.ok(!("email" in report));
  assert.equal(
    (await f.call(
      "/games/814380/performance",
      "POST",
      {
        ...performance,
        completionStatus: "played",
        graphics: {
          ...performance.graphics,
          width: null,
          height: null,
          preset: "",
          source: "unknown",
        },
      },
      "alice",
    )).status,
    200,
  );
  const automaticReport = JSON.parse(
    f.d1.sqlite.prepare("SELECT data_json FROM community_performance WHERE uid='alice' AND game_key='814380'").get().data_json,
  );
  assert.equal(automaticReport.completionStatus, "played");
  assert.equal(automaticReport.graphics.width, null);
  assert.equal(automaticReport.graphics.preset, "");
  assert.equal(automaticReport.graphics.source, "unknown");
  assert.equal(
    (await (await f.call("/games/814380/performance?width=2560")).json()).items
      .length,
    0,
  );
  // Reports carrying >16 KB of auto-discovered game config files should succeed
  const largeConfigContent = "quality=ultra\n" + "setting=value\n".repeat(2200);
  assert.ok(largeConfigContent.length > 25000);
  const largeResp = await f.call(
    "/games/814380/performance",
    "POST",
    {
      ...performance,
      graphics: {
        ...performance.graphics,
        configFiles: [
          {
            fileName: "GameUserSettings.ini",
            folderHint: "%LOCALAPPDATA%\\Game\\Saved\\Config\\WindowsNoEditor",
            adapter: "unreal",
            content: largeConfigContent,
            size: largeConfigContent.length,
          },
        ],
      },
    },
    "alice",
  );
  assert.equal(largeResp.status, 200);
});
test("Steam requirements are safe text, retain source, and handle missing recommended data", async () => {
  const f = await fixture();
  configureSteamDiscovery(
    async () =>
      new Response(
        JSON.stringify({
          814380: {
            success: true,
            data: {
              name: "Sekiro",
              pc_requirements: {
                minimum:
                  "<b>OS:</b> Windows<br><script>bad()</script>&amp; RAM",
              },
            },
          },
        }),
      ),
  );
  try {
    const result = await (await f.call("/games/814380/requirements")).json();
    assert.equal(result.minimum, "OS: Windows\n& RAM");
    assert.equal(result.recommended, null);
    assert.ok(result.sourceUrl.includes("/814380/"));
  } finally {
    configureSteamDiscovery();
  }
  assert.equal(stripSteamHtml("<li>GPU &lt;test&gt;</li>"), "GPU <test>");
});
test("Steam requirements fall back across regions and never return 404 when unavailable", async () => {
  const f = await fixture();
  configureSteamDiscovery(async (url) => {
    const target = String(url);
    if (target.includes("cc=us")) {
      return new Response(JSON.stringify({ 2909400: { success: false } }));
    }
    return new Response(
      JSON.stringify({
        2909400: {
          success: true,
          data: {
            name: "FINAL FANTASY VII REBIRTH",
            pc_requirements: {
              minimum: "<b>OS:</b> Windows 10 64-bit",
            },
          },
        },
      }),
    );
  });
  try {
    const res = await f.call("/games/2909400/requirements");
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.available, true);
    assert.equal(data.title, "FINAL FANTASY VII REBIRTH");
    assert.equal(data.minimum, "OS: Windows 10 64-bit");
  } finally {
    configureSteamDiscovery();
  }

  configureSteamDiscovery(
    async () =>
      new Response(JSON.stringify({ 9999999: { success: false } })),
  );
  try {
    const res = await f.call("/games/9999999/requirements");
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.available, false);
    assert.equal(data.minimum, null);
    assert.equal(data.recommended, null);
    assert.ok(data.sourceUrl.includes("/9999999/"));
  } finally {
    configureSteamDiscovery();
  }
});
test("Steam requirements include screenshots and non-Steam games fall back to IGDB", async () => {
  const f = await fixture();
  f.env.TWITCH_CLIENT_ID = "twitch-id";
  f.env.TWITCH_CLIENT_SECRET = "twitch-secret";
  let requestedSteamUrl = "";
  configureSteamDiscovery(async (url) => {
    const target = String(url);
    if (target.includes("store.steampowered.com")) {
      requestedSteamUrl = target;
      return new Response(
        JSON.stringify({
          570: {
            success: true,
            data: {
              name: "Dota 2",
              short_description: "Mo ta Dota 2",
              screenshots: [
                {
                  path_thumbnail: "https://shared.fastly.steamstatic.com/shot1_thumb.jpg",
                  path_full: "https://shared.fastly.steamstatic.com/shot1_full.jpg",
                },
              ],
            },
          },
        }),
      );
    }
    if (target.includes("id.twitch.tv/oauth2/token")) {
      return new Response(
        JSON.stringify({ access_token: "mock-token", expires_in: 3600 }),
      );
    }
    if (target.includes("api.igdb.com/v4/games")) {
      return new Response(
        JSON.stringify([
          {
            id: 123,
            name: "Valorant",
            summary: "5v5 tactical shooter by Riot Games.",
            genres: [{ name: "Shooter" }],
            involved_companies: [{ developer: true, company: { name: "Riot Games" } }],
            first_release_date: 1591056000,
            screenshots: [{ image_id: "sc8abc" }],
            artworks: [{ image_id: "ar9xyz" }],
            url: "https://www.igdb.com/games/valorant",
          },
        ]),
      );
    }
    return new Response("{}", { status: 404 });
  });
  try {
    const steamRes = await (await f.call("/games/570/requirements")).json();
    assert.ok(requestedSteamUrl.includes("l=vietnamese"));
    assert.equal(steamRes.source, "steam");
    assert.equal(steamRes.screenshots.length, 1);
    assert.equal(
      steamRes.screenshots[0].full,
      "https://shared.fastly.steamstatic.com/shot1_full.jpg",
    );

    const igdbRes = await (
      await f.call("/games/riot_valorant/requirements?title=Valorant")
    ).json();
    assert.equal(igdbRes.available, true);
    assert.equal(igdbRes.source, "igdb");
    assert.equal(igdbRes.title, "Valorant");
    assert.equal(igdbRes.description, "5v5 tactical shooter by Riot Games.");
    assert.deepEqual(igdbRes.developers, ["Riot Games"]);
    assert.equal(igdbRes.screenshots.length, 2);
    assert.equal(
      igdbRes.screenshots[0].thumbnail,
      "/api/community/igdb-image/t_720p/sc8abc.jpg",
    );

    const fcRes = await (
      await f.call("/games/1361330/requirements?title=FC%20ONLINE")
    ).json();
    assert.equal(fcRes.source, "igdb");
    assert.equal(fcRes.gameKey, "t_fconline");
  } finally {
    configureSteamDiscovery();
  }
});
test("Steam search validates IDs and does not search private library data", async () => {
  const f = await fixture();
  f.d1.sqlite
    .prepare(
      "INSERT INTO user_library(uid,game_key,title,status) VALUES ('alice','t_private','Secret title','backlog')",
    )
    .run();
  configureSteamDiscovery(
    async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              type: "app",
              id: 814380,
              name: "Sekiro",
              tiny_image: "https://example.com/image.jpg",
            },
          ],
        }),
      ),
  );
  try {
    const response = await f.call("/search?q=Sekiro");
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.items[0].steamId, 814380);
    assert.ok(!JSON.stringify(result).includes("Secret"));
  } finally {
    configureSteamDiscovery();
  }
});
test("post rate limit is enforced on the server", async () => {
  const f = await fixture();
  for (let i = 0; i < 5; i++)
    assert.equal((await f.call("/posts", "POST", post, "alice")).status, 201);
  assert.equal((await f.call("/posts", "POST", post, "alice")).status, 429);
});
test("public data removal leaves the private cloud library intact", async () => {
  const f = await fixture();
  await f.call("/posts", "POST", post, "alice");
  f.d1.sqlite
    .prepare(
      "INSERT INTO user_library(uid,game_key,title,status) VALUES ('alice','814380','Sekiro','completed')",
    )
    .run();
  await f.call("/me", "DELETE", undefined, "alice");
  assert.equal((await (await f.call("/posts")).json()).items.length, 0);
  assert.equal(
    f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM user_library").get().n,
    1,
  );
});

test("a suspended account cannot erase its restriction through public data removal", async () => {
  const f = await fixture();
  const { id } = await (await f.call("/posts", "POST", post, "alice")).json();
  await f.call(
    "/reports",
    "POST",
    { targetType: "post", targetId: id, reason: "Spam" },
    "bob",
  );
  const reports = await (
    await f.call("/admin/reports", "GET", undefined, "admin")
  ).json();
  await f.call(
    `/admin/reports/${reports.items[0].id}`,
    "PUT",
    { action: "suspend" },
    "admin",
  );
  assert.equal((await f.call("/me", "DELETE", undefined, "alice")).status, 200);
  assert.equal((await f.call("/posts", "POST", post, "alice")).status, 403);
  const profile = await (await f.call("/me", "GET", undefined, "alice")).json();
  assert.equal(profile.suspended, true);
});

test("hiding a review feed post also hides its game review and ranking contribution", async () => {
  const f = await fixture();
  for (const uid of ["alice", "bob", "carol"])
    await f.call(
      "/games/814380/reviews",
      "POST",
      { title: "Sekiro", score: 9, review: "A review" },
      uid,
    );
  const posts = await (await f.call("/posts", "GET", undefined, "alice")).json();
  const mine = posts.items.find((p) => p.uid === "alice");
  await f.call(
    "/reports",
    "POST",
    { targetType: "post", targetId: mine.id, reason: "Spam" },
    "bob",
  );
  const reports = await (
    await f.call("/admin/reports", "GET", undefined, "admin")
  ).json();
  await f.call(
    `/admin/reports/${reports.items[0].id}`,
    "PUT",
    { action: "hide" },
    "admin",
  );
  assert.equal(
    (await (await f.call("/games/814380/reviews")).json()).items.length,
    2,
  );
  const board = await (await f.call("/rankings?sort=score")).json();
  assert.equal(board.items.length, 1);
  assert.equal(board.items[0].reviewCount, 2);
  const old = await worker.fetch(
    new Request("https://example.com/api/games/814380/reviews"),
    f.env,
  );
  assert.equal((await old.json()).reviews.length, 2);
});

test("Steam-key aliases do not double count one player in public statistics", async () => {
  const f = await fixture();
  for (const [gameKey, minutes] of [
    ["s_814380", 100],
    ["814380", 120],
  ])
    f.d1.sqlite
      .prepare(
        "INSERT INTO user_library(uid,game_key,title,steam_id,status,playtime_minutes) VALUES (?,?,?,?,?,?)",
      )
      .run("alice", gameKey, "Sekiro", 814380, "completed", minutes);
  await f.call(
    "/me",
    "PUT",
    { nickname: "Alice", bio: "", shareLibrary: true },
    "alice",
  );
  const board = await (await f.call("/rankings")).json();
  assert.equal(board.items.length, 1);
  assert.equal(board.items[0].gameKey, "814380");
  assert.equal(board.items[0].players, 1);
  assert.equal(board.items[0].totalMinutes, 120);
});

test("post uploads reject a single image above the budget and remove only expired pending files", async () => {
  const f = await fixture();
  const db = f.d1.sqlite;
  db.prepare(`INSERT INTO community_images(key,uid,mime,size,created_at) VALUES
    ('expired','alice','image/jpeg',128,datetime('now','-2 days')),
    ('recent','alice','image/jpeg',128,datetime('now')),
    ('other','bob','image/jpeg',128,datetime('now','-2 days'))`).run();
  const upload = (size) => worker.fetch(new Request("https://example.com/api/community/uploads", {
    method: "POST",
    headers: { Authorization: `Bearer ${f.tokens.alice}`, "Content-Type": "image/jpeg" },
    body: Buffer.alloc(size, Buffer.from([255, 216, 255])),
  }), f.env);
  assert.equal((await upload(600 * 1024 + 1)).status, 413);
  const accepted = await upload(600 * 1024);
  assert.equal(accepted.status, 201);
  const { key } = await accepted.json();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM community_images").get().n, 3);
  assert.equal(db.prepare("SELECT key FROM community_images WHERE key='expired'").get(), undefined);
  assert.equal((await f.call(`/uploads/${key}`, "DELETE", undefined, "bob")).status, 404);
  assert.equal((await f.call(`/uploads/${key}`, "DELETE", undefined, "alice")).status, 200);
  await f.call("/uploads", "DELETE", undefined, "alice");
  assert.equal(db.prepare("SELECT key FROM community_images").get().key, "other");
});

test("new posts enforce 600 KiB across five stored images and legacy posts remain editable", async () => {
  const f = await fixture();
  const db = f.d1.sqlite;
  const imageKeys = ["one", "two", "three", "four", "five"];
  for (const key of imageKeys) {
    db.prepare("INSERT INTO community_images(key,uid,mime,size) VALUES (?, 'alice', 'image/webp', ?)")
      .run(key, 120 * 1024);
  }
  const create = () => f.call("/posts", "POST", { ...post, imageKeys, size: 1 }, "alice");
  db.prepare("UPDATE community_images SET size=size+1 WHERE key='one'").run();
  assert.equal((await create()).status, 413);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM community_posts").get().n, 0);
  db.prepare("UPDATE community_images SET size=size-1 WHERE key='one'").run();
  const created = await create();
  assert.equal(created.status, 201);
  const { id } = await created.json();
  db.prepare("UPDATE community_images SET size=size+1 WHERE key='one'").run();
  const edited = await f.call(`/posts/${id}`, "PUT", { body: "Updated" }, "alice");
  assert.equal(edited.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM community_images WHERE post_id=?").get(id).n, 5);
});

test("concurrent attachment of an upload fails atomically instead of creating an image-less success", async () => {
  const f = await fixture();
  await f.call("/me", "GET", undefined, "alice");
  f.d1.sqlite
    .prepare(
      "INSERT INTO community_images(key,uid,mime,size) VALUES ('owned-image','alice','image/png',100)",
    )
    .run();
  const originalBatch = f.env.DB.batch;
  f.env.DB.batch = async (statements) => {
    f.d1.sqlite
      .prepare(
        "INSERT INTO community_posts(id,uid,game_key,game_title,kind,body) VALUES ('other-post','alice','814380','Sekiro','thought','Other post')",
      )
      .run();
    f.d1.sqlite
      .prepare(
        "UPDATE community_images SET post_id='other-post' WHERE key='owned-image'",
      )
      .run();
    return originalBatch(statements);
  };
  const response = await f.call(
    "/posts",
    "POST",
    { ...post, imageKeys: ["owned-image"] },
    "alice",
  );
  assert.equal(response.status, 409);
  assert.equal(
    f.d1.sqlite.prepare("SELECT COUNT(*) AS n FROM community_posts").get().n,
    1,
  );
  assert.equal(
    f.d1.sqlite
      .prepare("SELECT post_id FROM community_images WHERE key='owned-image'")
      .get().post_id,
    "other-post",
  );
});

test("feed excludeKind=review hides review posts while keeping social posts, and rankings deduplicates legacy t_ covers", async () => {
  const f = await fixture();
  await f.call("/posts", "POST", post, "alice");
  await f.call("/games/814380/reviews", "POST", { title: "Sekiro", score: 9, review: "Great combat" }, "alice");

  const socialFeed = await (await f.call("/posts?excludeKind=review")).json();
  assert.equal(socialFeed.items.length, 1);
  assert.equal(socialFeed.items[0].kind, "thought");

  f.d1.sqlite
    .prepare("INSERT INTO game_covers(game_key,title,steam_id,cover_url) VALUES ('108710','Alan Wake 2',108710,'/api/images/a.jpg'),('t_alanwake2','Alan Wake 2',NULL,'/api/images/b.jpg')")
    .run();
  const board = await (await f.call("/rankings?q=Alan+Wake+2")).json();
  assert.equal(board.items.length, 1);
  assert.equal(board.items[0].gameKey, "108710");
});

test("PUBG and BUBG searches filter out junk clones and exclude BUBG from rankings", async () => {
  const f = await fixture();
  f.d1.sqlite
    .prepare(
      "INSERT INTO game_covers(game_key,title,steam_id,cover_url) VALUES ('578080','PUBG: BATTLEGROUNDS',578080,'/api/images/pubg.jpg'),('999001','BUBG',999001,'/api/images/bubg.jpg'),('999002','PUBG: BLINDSPOT',999002,'/api/images/blindspot.jpg')",
    )
    .run();

  for (const term of ["pubg", "bubg", "bupg", "bugb"]) {
    const searchRes = await (await f.call(`/search?q=${encodeURIComponent(term)}`)).json();
    assert.equal(searchRes.items.length, 1);
    assert.equal(searchRes.items[0].gameKey, "578080");
    assert.equal(searchRes.items[0].steamId, 578080);
    assert.equal(searchRes.items[0].title, "Game Chó Rách");
  }

  const rankingsAll = await (await f.call("/rankings")).json();
  assert.ok(!rankingsAll.items.some((item) => item.title === "BUBG"));

  const rankingsBubg = await (await f.call("/rankings?q=bubg")).json();
  assert.ok(!rankingsBubg.items.some((item) => item.title === "BUBG"));
  assert.ok(rankingsBubg.items.some((item) => item.gameKey === "578080"));
});

test("Steam requirements expose hashed fallbackCoverUrl and GameHub cover candidates recover from failed initial cover", async () => {
  const f = await fixture();
  const hashedHeader =
    "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/4115450/7f882f889630270d3d3fb93825ac6f55b55e7a6c/header.jpg";
  configureSteamDiscovery(async (url) => {
    if (String(url).includes("store.steampowered.com/api/appdetails")) {
      return new Response(
        JSON.stringify({
          4115450: {
            success: true,
            data: {
              name: "Phantom Blade Zero",
              short_description: "Hành động kiếm hiệp",
              header_image: hashedHeader,
              screenshots: [],
            },
          },
        }),
      );
    }
    return new Response("{}", { status: 404 });
  });

  try {
    const req = await (await f.call("/games/4115450/requirements")).json();
    assert.equal(req.available, true);
    assert.equal(req.fallbackCoverUrl, hashedHeader);

    const brokenInitialUrl =
      "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4115450/header.jpg";
    const base = "https://game-vault-worker.gamevault-son.workers.dev";

    // Before /requirements returns: broken initial URL fails
    const initialCandidates = buildGameHubCoverCandidates(base, {
      gameCoverUrl: brokenInitialUrl,
      steamId: 4115450,
    });
    assert.deepEqual(initialCandidates, [brokenInitialUrl]);
    const failed = [brokenInitialUrl];
    assert.equal(
      initialCandidates.find((u) => !failed.includes(u)) || "",
      "",
    );

    // Once /requirements returns a Cloud cover + hashed fallbackCoverUrl, failed initial URL does not block recovery
    const upgradedCandidates = buildGameHubCoverCandidates(base, {
      gameCoverUrl: brokenInitialUrl,
      requirementsCoverUrl: "/api/images/cover_4115450_poster.jpg",
      fallbackCoverUrl: req.fallbackCoverUrl,
      steamId: 4115450,
    });
    assert.equal(
      upgradedCandidates[0],
      `${base}/api/images/cover_4115450_poster.jpg`,
    );
    assert.equal(
      upgradedCandidates.find((u) => !failed.includes(u)),
      `${base}/api/images/cover_4115450_poster.jpg`,
    );

    // Without Cloud cover, hashed fallbackCoverUrl is selected after unhashed portrait/header URLs fail
    const fallbackOnlyCandidates = buildGameHubCoverCandidates(base, {
      gameCoverUrl: brokenInitialUrl,
      requirementsCoverUrl:
        "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4115450/library_600x900_2x.jpg",
      fallbackCoverUrl: req.fallbackCoverUrl,
      steamId: 4115450,
    });
    const failedBothUnhashed = [
      brokenInitialUrl,
      "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4115450/library_600x900_2x.jpg",
    ];
    assert.equal(
      fallbackOnlyCandidates.find((u) => !failedBothUnhashed.includes(u)),
      hashedHeader,
    );
  } finally {
    configureSteamDiscovery();
  }
});

test("steam-top places Call of Duty titles in online even when cached as single-player", async () => {
  const f = await fixture();
  const now = Math.floor(Date.now() / 1000);
  f.d1.sqlite
    .prepare(
      "INSERT INTO community_steam_cache(key,value,expires_at) VALUES (?,?,?)",
    )
    .run(
      "steam-app-meta:1938090",
      JSON.stringify({
        title: "Call of Duty®",
        isOffline: true,
        isGame: true,
        coverUrl:
          "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1938090/header.jpg",
      }),
      now + 86400,
    );

  configureSteamDiscovery(async (url) => {
    const target = String(url);
    if (target.includes("GetGamesByConcurrentPlayers")) {
      return new Response(
        JSON.stringify({
          response: {
            ranks: [
              { rank: 1, appid: 1938090, concurrent_in_game: 66600, peak_in_game: 80000 },
              { rank: 2, appid: 311210, concurrent_in_game: 12000, peak_in_game: 15000 },
              { rank: 3, appid: 1245620, concurrent_in_game: 45000, peak_in_game: 55000 },
            ],
          },
        }),
      );
    }
    if (target.includes("appids=311210")) {
      return new Response(
        JSON.stringify({
          311210: {
            success: true,
            data: {
              type: "game",
              name: "Call of Duty®: Black Ops III",
              is_free: false,
              categories: [{ id: 2 }, { id: 1 }, { id: 36 }],
              header_image:
                "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/311210/header.jpg",
            },
          },
        }),
      );
    }
    if (target.includes("appids=1245620")) {
      return new Response(
        JSON.stringify({
          1245620: {
            success: true,
            data: {
              type: "game",
              name: "ELDEN RING",
              is_free: false,
              categories: [{ id: 2 }, { id: 36 }, { id: 38 }],
              header_image:
                "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1245620/header.jpg",
            },
          },
        }),
      );
    }
    throw new Error(`Unexpected Steam URL: ${target}`);
  });

  try {
    const res = await f.call("/steam-top");
    assert.equal(res.status, 200);
    const data = await res.json();
    const onlineIds = (data.online || []).map((g) => g.steamId);
    const offlineIds = (data.offline || []).map((g) => g.steamId);

    assert.ok(onlineIds.includes(1938090), "Call of Duty® must be in online");
    assert.ok(onlineIds.includes(311210), "Call of Duty®: Black Ops III must be in online");
    assert.ok(!offlineIds.includes(1938090), "Call of Duty® must not be in offline");
    assert.ok(!offlineIds.includes(311210), "Call of Duty®: Black Ops III must not be in offline");
    assert.ok(offlineIds.includes(1245620), "ELDEN RING must remain in offline");
  } finally {
    configureSteamDiscovery();
  }
});

test("likes and comments emit batched push-payload live events and return inline state", async () => {
  const f = await fixture();
  const broadcasts = [];
  f.env.COMMUNITY_LIVE = {
    idFromName: (name) => name,
    get: () => ({
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/publish") {
          await request.text();
          return new Response(null, { status: 204 });
        }
        assert.equal(path, "/broadcast");
        assert.equal(request.method, "POST");
        broadcasts.push(await request.json());
        return new Response(null, { status: 204 });
      },
    }),
  };

  const created = await f.call("/posts", "POST", post, "alice");
  assert.equal(created.status, 201);
  const { id: postId } = await created.json();

  // First like by bob -> 1 batched /broadcast with post-like + notify
  const likeRes = await f.call(`/posts/${postId}/like`, "PUT", undefined, "bob");
  assert.equal(likeRes.status, 200);
  assert.deepEqual(await likeRes.json(), { success: true, likes: 1, liked: true });
  assert.equal(broadcasts.length, 1);
  assert.deepEqual(broadcasts[0], {
    events: [
      { type: "post-like", postId, likes: 1, actorUid: "bob", liked: true },
      { type: "notify", uid: "alice" },
    ],
  });

  // Duplicate like by bob -> no new broadcast
  const dupLikeRes = await f.call(`/posts/${postId}/like`, "PUT", undefined, "bob");
  assert.equal(dupLikeRes.status, 200);
  assert.deepEqual(await dupLikeRes.json(), { success: true, likes: 1, liked: true });
  assert.equal(broadcasts.length, 1);

  // Save is private -> no broadcast
  const saveRes = await f.call(`/posts/${postId}/save`, "PUT", undefined, "bob");
  assert.equal(saveRes.status, 200);
  assert.deepEqual(await saveRes.json(), { success: true });
  assert.equal(broadcasts.length, 1);

  // Unlike by bob -> 1 broadcast with liked: false
  const unlikeRes = await f.call(`/posts/${postId}/like`, "DELETE", undefined, "bob");
  assert.equal(unlikeRes.status, 200);
  assert.deepEqual(await unlikeRes.json(), { success: true, likes: 0, liked: false });
  assert.equal(broadcasts.length, 2);
  assert.deepEqual(broadcasts[1], {
    type: "post-like",
    postId,
    likes: 0,
    actorUid: "bob",
    liked: false,
  });

  // Root comment by bob -> returns full comment + commentsCount and batches comment-created + notify
  const c1Res = await f.call(
    `/posts/${postId}/comments`,
    "POST",
    { body: "First comment" },
    "bob",
  );
  assert.equal(c1Res.status, 201);
  const c1Json = await c1Res.json();
  assert.equal(c1Json.commentsCount, 1);
  assert.equal(c1Json.comment.id, c1Json.id);
  assert.equal(c1Json.comment.postId, postId);
  assert.equal(c1Json.comment.parentId, null);
  assert.equal(c1Json.comment.uid, "bob");
  assert.equal(c1Json.comment.body, "First comment");
  assert.equal(broadcasts.length, 3);
  assert.equal(broadcasts[2].events.length, 2);
  assert.deepEqual(broadcasts[2].events[0], {
    type: "comment-created",
    postId,
    comment: c1Json.comment,
    commentsCount: 1,
  });
  assert.deepEqual(broadcasts[2].events[1], { type: "notify", uid: "alice" });

  // Reply by alice to bob's comment -> notifies bob and increments commentsCount to 2
  const c2Res = await f.call(
    `/posts/${postId}/comments`,
    "POST",
    { body: "Reply from author", parentId: c1Json.id },
    "alice",
  );
  assert.equal(c2Res.status, 201);
  const c2Json = await c2Res.json();
  assert.equal(c2Json.commentsCount, 2);
  assert.equal(c2Json.comment.parentId, c1Json.id);
  assert.equal(broadcasts.length, 4);
  assert.deepEqual(broadcasts[3], {
    events: [
      {
        type: "comment-created",
        postId,
        comment: c2Json.comment,
        commentsCount: 2,
      },
      { type: "notify", uid: "bob" },
    ],
  });

  // Deleting bob's root comment cascades reply -> deletedCount: 2, commentsCount: 0
  const delRes = await f.call(`/comments/${c1Json.id}`, "DELETE", undefined, "bob");
  assert.equal(delRes.status, 200);
  assert.deepEqual(await delRes.json(), {
    success: true,
    postId,
    deletedCount: 2,
    commentsCount: 0,
  });
  assert.equal(broadcasts.length, 5);
  assert.deepEqual(broadcasts[4], {
    type: "comment-deleted",
    postId,
    commentId: c1Json.id,
    deletedCount: 2,
    commentsCount: 0,
  });
});
