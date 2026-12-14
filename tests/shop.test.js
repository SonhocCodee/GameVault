import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import worker from '../worker/src/index.ts';
import { SHOP_GAME_ITEMS, SHOP_REWARDS } from '../src/shared/shop.ts';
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
  d1.sqlite.exec(readFileSync(new URL('../worker/migrations/0033_shop_keep_earning_when_closed.sql', import.meta.url), 'utf8'));
  for (const migration of ['0034_shop_missions.sql', '0035_shop_referrals.sql']) {
    d1.sqlite.exec(readFileSync(new URL(`../worker/migrations/${migration}`, import.meta.url), 'utf8'));
  }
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

test('the shop is closed by default and lists only published game sets', async () => {
  const f = await fixture();
  assert.deepEqual(await (await f.call('/shop/catalog')).json(), { enabled: false, items: [] });
  assert.equal((await f.call('/shop/me', 'alice')).status, 403);
  assert.equal((await f.call('/shop/admin/config', 'alice', 'PUT', { enabled: true })).status, 403);
  assert.equal((await f.enable()).status, 200);
  const { enabled, items } = await (await f.call('/shop/catalog')).json();
  assert.equal(enabled, true);
  assert.deepEqual(items, SHOP_GAME_ITEMS);
  assert.equal(new Set(items.map(({ id }) => id)).size, items.length);
  for (const id of ['ff7-rebirth', 'ghost-of-tsushima']) {
    assert.deepEqual(items.filter(({ gameSetId }) => gameSetId === id).map(({ category }) => category), ['avatar', 'frame', 'banner', 'theme']);
  }
  assert.deepEqual(
    items.filter(({ gameSetId }) => gameSetId === 'phantom-blade-zero').map(({ category }) => category),
    ['avatar', 'frame', 'banner', 'theme', 'avatar', 'avatar'],
  );
  for (const id of ['elden-ring', 'cyberpunk-2077', 'black-myth-wukong', 'persona-5-royal', 'hollow-knight']) {
    const setItems = items.filter(({ gameSetId }) => gameSetId === id);
    assert.deepEqual(setItems.map(({ category }) => category), ['theme']);
    assert.equal(setItems[0].image, undefined);
    assert.equal(setItems[0].video, undefined);
    assert.ok(setItems[0].pattern && setItems[0].pattern.length > 0);
    assert.equal(setItems[0].price, 400);
  }
  for (const item of items) {
    if (item.image) assert.ok(existsSync(new URL(`../public/${item.image}`, import.meta.url)));
    if (item.video) assert.ok(existsSync(new URL(`../public/${item.video}`, import.meta.url)));
  }
  assert.equal((await f.call('/shop/me')).status, 401);
});

test('posts and comments share one reward per day and likes no longer pay', async () => {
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
  const unpaidComment = await comment(second, 'Bài hay!');
  assert.equal((await f.call(`/comments/${unpaidComment}`, 'alice', 'DELETE')).status, 200);
  await comment(second, 'Another reply');
  await comment(third, 'BÀI  HAY!');
  assert.equal((await f.state('alice')).comments, 0);
  await comment(third, 'Distinct reply');
  await comment(fourth, 'Over the limit');
  for (const actor of ['alice', 'new-player', 'bob', 'carol', 'dave']) await f.call(`/posts/${first}/like`, actor, 'PUT');
  await f.call(`/posts/${first}/like`, 'bob', 'DELETE');
  await f.call(`/posts/${first}/like`, 'bob', 'PUT');
  await f.call(`/posts/${before}/like`, 'alice', 'DELETE');
  await f.call(`/posts/${before}/like`, 'alice', 'PUT');
  const alice = await f.state('alice');
  assert.equal(alice.posts, 1);
  assert.equal(alice.comments, 0);
  assert.equal(alice.received, 0);
  assert.equal(alice.given, 0);
  assert.equal(alice.balance, SHOP_REWARDS.communityCoins + SHOP_REWARDS.onboarding.community);
  assert.equal((await f.state('bob')).given, 0);
  assert.equal((await f.state('new-player')).balance, 0);
  const reversed = await (await f.call('/shop/admin/reverse', 'admin', 'POST', { kind: 'post', targetId: first })).json();
  assert.equal(reversed.reversed, 1);
  const repeated = await (await f.call('/shop/admin/reverse', 'admin', 'POST', { kind: 'post', targetId: first })).json();
  assert.equal(repeated.reversed, 0);
  assert.equal((await f.state('alice')).balance, alice.balance - SHOP_REWARDS.communityCoins);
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
  assert.equal(state.playMinutes, 128);
  assert.equal(state.balance, 20 + 30 + SHOP_REWARDS.onboarding.play);
  assert.deepEqual(state.missions, { weeklyDays: 2, totalMinutes: 159, activeDays: 2, onboarding: ['play'] });
  assert.deepEqual(f.db.prepare("SELECT day,count(*) AS count FROM shop_ledger WHERE reason='play' GROUP BY day ORDER BY day").all().map((r) => ({ ...r })), [
    { day: '2026-12-02', count: 2 }, { day: '2026-12-03', count: 4 },
  ]);
});

test('purchases debit once, equipment requires ownership, and theme selection stays private', async () => {
  const f = await fixture();
  await f.enable();
  const purchase = (itemId) => f.call('/shop/purchase', 'alice', 'POST', { itemId });
  assert.equal((await purchase('avatar-orbit')).status, 404);
  assert.equal((await purchase('theme-elden-ring')).status, 409);
  f.db.prepare("INSERT INTO shop_ledger(event_id,uid,day,reason,amount) VALUES ('test','alice',date('now'),'test',490)").run();
  const results = await Promise.all([purchase('theme-elden-ring'), purchase('theme-elden-ring')]);
  assert.ok(results.every((response) => response.status === 200));
  assert.equal((await f.state('alice')).balance, 90);
  assert.equal((await purchase('avatar-ff7-rebirth')).status, 200);
  assert.equal((await f.state('alice')).balance, 90);
  assert.equal((await purchase('theme-neon')).status, 404);
  const equip = (slot, itemId) => f.call('/shop/equip', 'alice', 'PUT', { slot, itemId });
  assert.equal((await equip('theme', 'theme-neon')).status, 400);
  assert.equal((await equip('avatar', 'avatar-ember')).status, 400);
  assert.equal((await equip('avatar', 'avatar-ghost-of-tsushima')).status, 200);
  assert.equal((await equip('avatar', 'avatar-ff7-rebirth')).status, 200);
  const id = await f.addPost('alice');
  const post = await (await f.call(`/posts/${id}`)).json();
  assert.deepEqual(post.shopLook, { avatar: 'avatar-ff7-rebirth' });
  const profile = await (await f.call('/profiles/alice')).json();
  assert.deepEqual(profile.shopLook, { avatar: 'avatar-ff7-rebirth' });
  assert.equal(profile.owned, undefined);
  assert.equal((await equip('avatar', null)).status, 200);
  assert.deepEqual((await f.state('alice')).look, {});
  // Free Neon theme stays available with 0 balance; retired legacy Arcade/icon/frame items are removed and auto-reset to default.
  const newbie = await f.state('new-player');
  assert.equal(newbie.balance, 0);
  assert.ok(newbie.owned.includes('theme-neon'));
  for (const retiredId of ['avatar-arcade', 'frame-arcade', 'banner-arcade', 'name-arcade']) {
    assert.ok(!newbie.owned.includes(retiredId));
  }
  f.db.prepare("INSERT INTO shop_equipped(uid,slot,item_id) VALUES ('new-player','frame','frame-arcade'),('new-player','avatar','avatar-arcade')").run();
  assert.deepEqual((await f.state('new-player')).look, {});
  const newbieProfile = await (await f.call('/profiles/new-player')).json();
  assert.equal(newbieProfile.shopLook, undefined);
  assert.equal((await f.call('/shop/equip', 'new-player', 'PUT', { slot: 'avatar', itemId: 'avatar-arcade' })).status, 400);
  const stats = await (await f.call('/shop/admin/stats', 'admin')).json();
  assert.deepEqual(stats, { daysToFirstPurchase: 0, weeklyContributors: 1, publicPurchases: 0, publicEquipped: 0,
    coinsIssued: 514, coinsSpent: 400, referralsPaid: 0, referralsReturning: 0 });
  assert.equal((await f.call('/shop/admin/stats', 'bob')).status, 403);
});

test('bundle checkout respects the quote, funds and previous ownership', async () => {
  const f = await fixture();
  await f.enable();
  const buy = (maxPrice) => f.call('/shop/purchase', 'alice', 'POST',
    { setId: 'elden-ring', includeTheme: true, maxPrice });
  assert.equal((await buy(400)).status, 409);
  f.db.prepare("INSERT INTO shop_ledger(event_id,uid,day,reason,amount) VALUES ('test','alice',date('now'),'test',800)").run();
  assert.equal((await buy(399)).status, 409);
  for (let i = 0; i < 2; i++) {
    const result = await (await buy(400)).json();
    assert.equal(result.balance, 400);
    assert.ok(result.owned.includes('theme-elden-ring'));
  }
});

test('game set items can be bought independently and retired equipped items fall back to default', async () => {
  const f = await fixture();
  await f.enable();
  f.db.prepare("INSERT INTO shop_equipped(uid,slot,item_id) VALUES ('alice','avatar','avatar-orbit')").run();
  for (const itemId of ['frame-ff7-rebirth', 'banner-ff7-rebirth', 'theme-ff7-rebirth']) {
    assert.equal((await f.call('/shop/purchase', 'alice', 'POST', { itemId })).status, 200);
  }
  for (const [slot, itemId] of [['frame', 'frame-ff7-rebirth'], ['banner', 'banner-ff7-rebirth']]) {
    assert.equal((await f.call('/shop/equip', 'alice', 'PUT', { slot, itemId })).status, 200);
  }
  const state = await f.state('alice');
  assert.equal(state.balance, SHOP_REWARDS.onboarding.equip);
  assert.ok(state.owned.includes('theme-ff7-rebirth'));
  assert.deepEqual(state.look, { frame: 'frame-ff7-rebirth', banner: 'banner-ff7-rebirth' });
});

test('comments and reviews include the public banner for profile previews', async () => {
  const f = await fixture();
  await f.enable();
  f.db.prepare("INSERT INTO shop_owned(uid,item_id) VALUES ('bob','banner-ff7-rebirth')").run();
  const equipped = await f.call('/shop/equip', 'bob', 'PUT', { slot: 'banner', itemId: 'banner-ff7-rebirth' });
  assert.equal(equipped.status, 200);
  const id = await f.addPost('alice');
  await f.call(`/posts/${id}/comments`, 'bob', 'POST', { body: 'Good tip' });
  const comments = await (await f.call(`/posts/${id}/comments`)).json();
  assert.deepEqual(comments.items[0].shopLook, { banner: 'banner-ff7-rebirth' });
  f.db.prepare(`INSERT INTO ratings(id,uid,game_key,game_title,score,review)
    VALUES ('bob-review','bob','814380','Sekiro',9,'A good game')`).run();
  const reviews = await (await f.call('/games/814380/reviews')).json();
  assert.deepEqual(reviews.items[0].shopLook, { banner: 'banner-ff7-rebirth' });
  const profiles = await (await f.call('/profiles?q=Player', 'alice')).json();
  const bobProfile = profiles.items.find((p) => p.uid === 'bob');
  assert.deepEqual(bobProfile.shopLook, { banner: 'banner-ff7-rebirth' });
  const notifications = await (await f.call('/notifications', 'alice')).json();
  const actor = notifications.items.find((n) => n.uid === 'bob');
  assert.deepEqual(actor.shopLook, { banner: 'banner-ff7-rebirth' });
});

test('closing the shop locks catalog, purchases, and equips while keeping coin earning active', async (t) => {
  const f = await fixture();
  await f.enable();
  const now = Date.parse('2026-12-02T21:00:00Z');
  t.mock.method(Date, 'now', () => now);
  f.db.prepare('UPDATE shop_config SET launched_at=?').run('2026-12-01T00:00:00Z');
  assert.equal((await f.call('/shop/admin/config', 'admin', 'PUT', { enabled: false })).status, 200);

  assert.deepEqual(await (await f.call('/shop/catalog')).json(), { enabled: false, items: [] });
  assert.equal((await f.call('/shop/me', 'alice')).status, 403);
  assert.equal((await f.call('/shop/purchase', 'alice', 'POST', { itemId: 'avatar-ff7-rebirth' })).status, 403);
  assert.equal((await f.call('/shop/equip', 'alice', 'PUT', { slot: 'avatar', itemId: 'avatar-ff7-rebirth' })).status, 403);

  const postId = await f.addPost('alice');
  assert.equal((await f.call(`/posts/${postId}/comments`, 'bob', 'POST', { body: 'Still earning' })).status, 201);
  assert.equal((await f.call(`/posts/${postId}/like`, 'bob', 'PUT')).status, 200);
  const start = Math.floor(now / 1000) - 1800;
  const windows = Array.from({ length: 30 }, (_, i) => ({ start: start + i * 60, end: start + (i + 1) * 60 }));
  assert.equal((await f.call('/shop/play', 'alice', 'POST', { windows })).status, 200);

  const aliceBalance = f.db.prepare('SELECT coalesce(sum(amount),0) AS balance FROM shop_ledger WHERE uid=?').get('alice').balance;
  const bobBalance = f.db.prepare('SELECT coalesce(sum(amount),0) AS balance FROM shop_ledger WHERE uid=?').get('bob').balance;
  assert.equal(aliceBalance, 4 + 10 + 20 + 15);
  assert.equal(bobBalance, 4 + 10);
});

test('profile, cloud library, equipment and first contribution earn once per account', async () => {
  const f = await fixture();
  await f.enable();
  f.db.prepare("INSERT INTO user_library(uid,game_key,title,is_deleted) VALUES ('alice','game','Game',1)").run();
  assert.equal((await f.state('alice')).balance, 0);
  f.db.prepare("UPDATE user_library SET is_deleted=0 WHERE uid='alice'").run();
  f.db.prepare("INSERT INTO community_profiles(uid,nickname,bio) VALUES ('alice','Alice','I like games')").run();
  assert.equal((await f.state('alice')).balance, 20);
  await f.call('/shop/equip', 'alice', 'PUT', { slot: 'avatar', itemId: 'avatar-ff7-rebirth' });
  const id = await f.addPost('bob');
  await f.call(`/posts/${id}/comments`, 'alice', 'POST', { body: 'Good idea' });
  await f.addPost('alice');
  for (let i = 0; i < 2; i++) {
    const state = await f.state('alice');
    assert.equal(state.balance, 39);
    assert.equal(state.comments, 1);
    assert.equal(state.posts, 0);
    assert.deepEqual(state.missions.onboarding.sort(), ['community', 'equip', 'library', 'profile']);
  }
});

test('weekly thresholds reset at Monday in Vietnam and previous weeks still accept offline play', async (t) => {
  const f = await fixture();
  await f.enable();
  f.db.prepare('UPDATE shop_config SET launched_at=?').run('2026-11-01T00:00:00Z');
  const monday = Date.parse('2026-12-06T17:00:00Z') / 1000;
  let now;
  t.mock.method(Date, 'now', () => now * 1000);
  const play = async (day, delay = 0) => {
    const start = monday + day * 86400;
    now = start + 900 + delay;
    const windows = Array.from({ length: 15 }, (_, i) => ({ start: start + i * 60, end: start + (i + 1) * 60 }));
    const result = await f.call('/shop/play', 'alice', 'POST', { windows });
    assert.equal(result.status, 200);
  };
  for (const day of [0, 2, 3, 4]) await play(day);
  const before = await f.state('alice');
  assert.equal(before.missions.weeklyDays, 4);
  assert.equal(before.balance, 4 * 12 + 15 + 30);
  await play(6, 86400);
  await play(6, 86400);
  const after = await f.state('alice');
  assert.equal(after.missions.weeklyDays, 0);
  assert.equal(after.missions.activeDays, 5);
  assert.equal(after.balance, 5 * 12 + 15 + 60);
  await play(7);
  assert.equal((await f.state('alice')).missions.weeklyDays, 1);
});

test('milestones persist after detailed play windows expire and retries do not duplicate credits', async (t) => {
  const f = await fixture();
  await f.enable();
  f.db.prepare('UPDATE shop_config SET launched_at=?').run('2026-11-01T00:00:00Z');
  for (let i = 1; i <= 29; i++) {
    f.db.prepare("INSERT INTO shop_activity(uid,day,seconds) VALUES ('alice',?,1200)").run('2026-11-' + String(i).padStart(2, '0'));
  }
  const now = Date.parse('2026-12-07T02:00:00Z') / 1000;
  t.mock.method(Date, 'now', () => now * 1000);
  const windows = Array.from({ length: 20 }, (_, i) => ({ start: now - (i + 1) * 60, end: now - i * 60 }));
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await f.call('/shop/play', 'alice', 'POST', { windows })).status, 200);
  }
  const state = await f.state('alice');
  assert.equal(state.missions.activeDays, 30);
  assert.equal(state.missions.totalMinutes, 600);
  assert.equal(state.balance, 12 + 15 + 20 + 50);
  assert.equal(state.history.filter(row => row.reason === 'milestone').length, 2);
});

test('playing through the normal upload route credits both wallets alongside daily rewards exactly once', async () => {
  const f = await fixture();
  await f.enable();
  f.db.exec(`
    UPDATE shop_config SET launched_at=datetime('now','-3 days');
    INSERT INTO shop_referrals(inviter,invitee,created) VALUES('alice','bob',unixepoch('now','-2 days'));
    INSERT INTO user_library(uid,game_key,title) VALUES('bob','game','Game');
  `);
  const end = Math.floor(Date.now() / 1000);
  const windows = [end - 86400, end].flatMap(stop =>
    Array.from({ length: 30 }, (_, i) => ({ start: stop - (i + 1) * 60, end: stop - i * 60 })));
  for (let n = 0; n < 2; n++) {
    const response = await f.call('/shop/play', 'bob', 'POST', { windows });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).fullDays, []);
  }
  const paid = f.db.prepare("SELECT amount FROM shop_ledger WHERE reason LIKE 'referral_%' ORDER BY uid").all();
  assert.deepEqual(paid.map(row => row.amount), [400, 200]);
  assert.equal((await f.state('alice')).balance, 400);
  const bob = await f.state('bob');
  assert.equal(bob.missions.totalMinutes, 60);
  assert.ok(bob.balance >= 200 + SHOP_REWARDS.onboarding.library + SHOP_REWARDS.onboarding.play);
});
