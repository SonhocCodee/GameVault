import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/src/index.ts';
import { SHOP_ITEMS, SHOP_REWARDS } from '../src/shared/shop.ts';
import { createTestSessionToken, createTestWorkerEnv } from './test-helpers-cloudflare.js';

async function fixture() {
  const { env, d1 } = await createTestWorkerEnv();
  const tokens = {};
  const users = ['alice', 'bob', 'carol', 'dave', 'new-player', 'admin'];
  for (const uid of users) {
    const email = uid === 'admin' ? 'son6232000@gmail.com' : `${uid}@example.com`;
    tokens[uid] = await createTestSessionToken({ uid, email });
    d1.sqlite.prepare(`INSERT INTO users(uid,email,display_name,created_at)
      VALUES (?,?,?,CASE WHEN ?='new-player' THEN datetime('now') ELSE datetime('now','-2 days') END)`)
      .run(uid, email, uid, uid);
  }
  d1.sqlite.exec(readFileSync(new URL('../worker/migrations/0021_gamevault_shop.sql', import.meta.url), 'utf8'));
  const call = (path, uid, method = 'GET', body) => worker.fetch(new Request(`https://example.com/api/community${path}`, {
    method, headers: uid ? { Authorization: `Bearer ${tokens[uid]}` } : {},
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env);
  const state = async (uid) => {
    const response = await call('/shop/me', uid);
    assert.equal(response.status, 200);
    return response.json();
  };
  const enable = () => call('/shop/admin/config', 'admin', 'PUT', { enabled: true });
  const addPost = async (uid, body = 'A good game to try') => {
    const response = await call('/posts', uid, 'POST', { gameKey: '814380', title: 'Sekiro', kind: 'thought', body });
    assert.equal(response.status, 201);
    return (await response.json()).id;
  };
  return { call, state, enable, addPost, db: d1.sqlite };
}

test('the shop is closed by default, with 45 items at launch and gated admin access', async () => {
  const f = await fixture();
  assert.deepEqual(await (await f.call('/shop/catalog')).json(), { enabled: false, items: [] });
  assert.equal((await f.call('/shop/me', 'alice')).status, 403);
  assert.equal((await f.call('/shop/admin/config', 'alice', 'PUT', { enabled: true })).status, 403);
  assert.equal((await f.enable()).status, 200);
  const { enabled, items } = await (await f.call('/shop/catalog')).json();
  assert.equal(enabled, true);
  assert.deepEqual(items, SHOP_ITEMS);
  assert.equal(new Set(items.map(({ id }) => id)).size, 45);
  for (const category of ['avatar', 'frame', 'banner', 'name']) assert.equal(items.filter((item) => item.category === category).length, 10);
  assert.deepEqual(items.filter((item) => item.category === 'theme').map(({ price }) => price), [0, 360, 400, 460, 520]);
  assert.equal((await f.call('/shop/me')).status, 401);
});

test('posts and distinct comments are capped, while a like rewards each side only once', async () => {
  const f = await fixture();
  const before = await f.addPost('bob');
  await f.call(`/posts/${before}/like`, 'alice', 'PUT');
  await f.enable();
  f.db.prepare(`INSERT INTO community_posts(id,uid,game_key,game_title,kind,body) VALUES
    ('synced-review','alice','814380','Sekiro','review','Previously authored')`).run();
  assert.equal((await f.state('alice')).posts, 0);
  const first = await f.addPost('alice');
  const second = await f.addPost('bob');
  const third = await f.addPost('carol');
  const fourth = await f.addPost('dave');
  await f.addPost('alice', 'A separate post');
  const comment = async (id, body) => {
    const response = await f.call(`/posts/${id}/comments`, 'alice', 'POST', { body });
    assert.equal(response.status, 201);
    return (await response.json()).id;
  };
  await comment(first, 'Own post');
  const paidComment = await comment(second, 'Bài hay!');
  assert.equal((await f.call(`/comments/${paidComment}`, 'alice', 'DELETE')).status, 200);
  await comment(second, 'Another reply');
  await comment(third, 'BÀI  HAY!');
  assert.equal((await f.state('alice')).comments, 1);
  await comment(third, 'Distinct reply');
  await comment(fourth, 'Over the limit');
  for (const actor of ['alice', 'new-player', 'bob', 'carol', 'dave']) await f.call(`/posts/${first}/like`, actor, 'PUT');
  await f.call(`/posts/${first}/like`, 'bob', 'DELETE');
  await f.call(`/posts/${first}/like`, 'bob', 'PUT');
  await f.call(`/posts/${before}/like`, 'alice', 'DELETE');
  await f.call(`/posts/${before}/like`, 'alice', 'PUT');
  const alice = await f.state('alice');
  assert.equal(alice.posts, SHOP_REWARDS.postLimit);
  assert.equal(alice.comments, SHOP_REWARDS.commentLimit);
  assert.equal(alice.received, 3);
  assert.equal(alice.given, 0);
  assert.equal(alice.balance, SHOP_REWARDS.postCoins + 2 * SHOP_REWARDS.commentCoins + 3 * SHOP_REWARDS.likeReceived);
  assert.equal((await f.state('bob')).given, 1);
  assert.equal((await f.state('new-player')).balance, 0);
  const reversed = await (await f.call('/shop/admin/reverse', 'admin', 'POST', { kind: 'like', actorUid: 'bob', targetId: first })).json();
  assert.equal(reversed.reversed, 2);
  const repeated = await (await f.call('/shop/admin/reverse', 'admin', 'POST', { kind: 'like', actorUid: 'bob', targetId: first })).json();
  assert.equal(repeated.reversed, 0);
  assert.equal((await f.state('alice')).balance, alice.balance - SHOP_REWARDS.likeReceived);
});

test('offline play splits at Vietnam midnight, merges overlaps across devices and caps each day', async (t) => {
  const f = await fixture();
  await f.enable();
  const now = Date.parse('2026-12-02T21:00:00Z');
  t.mock.method(Date, 'now', () => now);
  f.db.prepare('UPDATE shop_config SET launched_at=?').run('2026-12-01T00:00:00Z');
  const midnight = Date.parse('2026-12-02T17:00:00Z') / 1000;
  const windows = Array.from({ length: 159 }, (_, i) => {
    const start = midnight + (i - 30) * 60 - 30;
    return { start, end: start + 60 };
  });
  const submit = (windows) => f.call('/shop/play', 'alice', 'POST', { windows });
  assert.equal((await submit(windows)).status, 200);
  assert.equal((await submit(windows)).status, 200);
  assert.equal((await submit(windows.slice(30, 60).map(({ start, end }) => ({ start: start + 10, end: end + 10 })))).status, 200);
  assert.equal((await submit([{ start: midnight - 5 * 86400, end: midnight - 5 * 86400 + 60 }, { start: midnight, end: midnight + 9999 }])).status, 200);
  const state = await f.state('alice');
  assert.equal(state.day, '2026-12-03');
  assert.equal(state.playMinutes, 120);
  assert.equal(state.balance, 5 * SHOP_REWARDS.playCoins);
  assert.deepEqual(f.db.prepare("SELECT day,count(*) AS count FROM shop_ledger WHERE reason='play' GROUP BY day ORDER BY day").all().map((r) => ({ ...r })), [
    { day: '2026-12-02', count: 1 }, { day: '2026-12-03', count: 4 },
  ]);
});

test('purchases debit once, equipment requires ownership, and theme selection stays private', async () => {
  const f = await fixture();
  await f.enable();
  const purchase = (itemId) => f.call('/shop/purchase', 'alice', 'POST', { itemId });
  assert.equal((await purchase('avatar-orbit')).status, 409);
  f.db.prepare("INSERT INTO shop_ledger(event_id,uid,day,reason,amount) VALUES ('test','alice',date('now'),'test',380)").run();
  const results = await Promise.all([purchase('avatar-orbit'), purchase('avatar-orbit')]);
  assert.ok(results.every((response) => response.status === 200));
  assert.equal((await f.state('alice')).balance, 320);
  assert.equal((await purchase('theme-neon')).status, 200);
  const equip = (slot, itemId) => f.call('/shop/equip', 'alice', 'PUT', { slot, itemId });
  assert.equal((await equip('theme', 'theme-neon')).status, 400);
  assert.equal((await equip('avatar', 'avatar-ember')).status, 403);
  assert.equal((await equip('avatar', 'avatar-orbit')).status, 200);
  const id = await f.addPost('alice');
  const post = await (await f.call(`/posts/${id}`)).json();
  assert.deepEqual(post.shopLook, { avatar: 'avatar-orbit' });
  const profile = await (await f.call('/profiles/alice')).json();
  assert.deepEqual(profile.shopLook, { avatar: 'avatar-orbit' });
  assert.equal(profile.owned, undefined);
  assert.equal((await equip('avatar', null)).status, 200);
  assert.deepEqual((await f.state('alice')).look, {});
  // Free starter set (Arcade + Neon theme) is available to newcomers with 0 balance.
  const newbie = await f.state('new-player');
  assert.equal(newbie.balance, 0);
  for (const freeId of ['avatar-arcade', 'frame-arcade', 'banner-arcade', 'name-arcade', 'theme-neon']) {
    assert.ok(newbie.owned.includes(freeId));
  }
  assert.equal((await f.call('/shop/equip', 'new-player', 'PUT', { slot: 'avatar', itemId: 'avatar-arcade' })).status, 200);
  const stats = await (await f.call('/shop/admin/stats', 'admin')).json();
  assert.deepEqual(stats, { daysToFirstPurchase: 0, weeklyContributors: 1, publicPurchases: 1, publicEquipped: 1 });
  assert.equal((await f.call('/shop/admin/stats', 'bob')).status, 403);
});

test('comments and reviews include the public banner for profile previews', async () => {
  const f = await fixture();
  await f.enable();
  f.db.prepare("INSERT INTO shop_owned(uid,item_id) VALUES ('bob','banner-rain')").run();
  const equipped = await f.call('/shop/equip', 'bob', 'PUT', { slot: 'banner', itemId: 'banner-rain' });
  assert.equal(equipped.status, 200);
  const id = await f.addPost('alice');
  await f.call(`/posts/${id}/comments`, 'bob', 'POST', { body: 'Good tip' });
  const comments = await (await f.call(`/posts/${id}/comments`)).json();
  assert.deepEqual(comments.items[0].shopLook, { banner: 'banner-rain' });
  f.db.prepare(`INSERT INTO ratings(id,uid,game_key,game_title,score,review)
    VALUES ('bob-review','bob','814380','Sekiro',9,'A good game')`).run();
  const reviews = await (await f.call('/games/814380/reviews')).json();
  assert.deepEqual(reviews.items[0].shopLook, { banner: 'banner-rain' });
  const profiles = await (await f.call('/profiles?q=Player', 'alice')).json();
  const bobProfile = profiles.items.find((p) => p.uid === 'bob');
  assert.deepEqual(bobProfile.shopLook, { banner: 'banner-rain' });
  const notifications = await (await f.call('/notifications', 'alice')).json();
  const actor = notifications.items.find((n) => n.uid === 'bob');
  assert.deepEqual(actor.shopLook, { banner: 'banner-rain' });
});
