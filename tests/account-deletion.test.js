import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/src/index.ts';
import { createTestWorkerEnv, createTestSessionToken, authHeader } from './test-helpers-cloudflare.js';

const origin = 'https://example.com';

test('DELETE /api/users/me rejects unauthenticated and unconfirmed requests and enforces rate limit', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());

  const unauthRes = await worker.fetch(new Request(`${origin}/api/users/me`, { method: 'DELETE' }), env);
  assert.equal(unauthRes.status, 401);

  const token = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);

  const emptyBodyRes = await worker.fetch(
    new Request(`${origin}/api/users/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeader(token) },
      body: JSON.stringify({}),
    }),
    env
  );
  assert.equal(emptyBodyRes.status, 400);

  const wrongConfirmRes = await worker.fetch(
    new Request(`${origin}/api/users/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeader(token) },
      body: JSON.stringify({ confirm: 'yes' }),
    }),
    env
  );
  assert.equal(wrongConfirmRes.status, 400);

  const limitedEnv = {
    ...env,
    ACCOUNT_WRITE_RATE_LIMITER: {
      limit: async ({ key }) => ({ success: key !== 'delete-account:alice' }),
    },
  };
  const rateLimitedRes = await worker.fetch(
    new Request(`${origin}/api/users/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeader(token) },
      body: JSON.stringify({ confirm: 'DELETE' }),
    }),
    limitedEnv
  );
  assert.equal(rateLimitedRes.status, 429);
  assert.equal(rateLimitedRes.headers.get('Retry-After'), '60');
});

test('DELETE /api/users/me permanently deletes all user data across D1, optional migration tables, and R2 without affecting other users', async (t) => {
  const { env, d1, r2 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());

  await d1.exec(readFileSync(new URL('../worker/migrations/0010_client_logs.sql', import.meta.url), 'utf8'));
  await d1.exec(readFileSync(new URL('../worker/migrations/0012_bug_reports.sql', import.meta.url), 'utf8'));
  await d1.exec(readFileSync(new URL('../worker/migrations/0021_gamevault_shop.sql', import.meta.url), 'utf8'));

  for (const [uid, email, name] of [
    ['alice', 'alice@example.com', 'Alice'],
    ['bob', 'bob@example.com', 'Bob'],
  ]) {
    await d1.prepare('INSERT INTO users(uid,email,display_name,gpu,cpu,ram_gb) VALUES (?,?,?,?,?,?)')
      .bind(uid, email, name, 'RTX 4070', 'Ryzen 7', 32).run();
    await d1.prepare('INSERT INTO user_library(uid,game_key,title,status,playtime_minutes) VALUES (?,?,?,?,?)')
      .bind(uid, 'steam:1091500', 'Cyberpunk 2077', 'playing', 120).run();
    await d1.prepare('INSERT INTO user_sessions(uid,game_key,source,start_time,end_time,duration_minutes) VALUES (?,?,?,?,?,?)')
      .bind(uid, 'steam:1091500', 'tracker', '2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z', 120).run();
    await d1.prepare('INSERT INTO user_sync_state(uid,sync_epoch) VALUES (?,?)').bind(uid, 3).run();
    await d1.prepare('INSERT INTO user_hardware_profiles(uid,machine_key,machine_name,gpu,cpu,ram_gb) VALUES (?,?,?,?,?,?)')
      .bind(uid, `device-${uid}`, `${uid}-PC`, 'RTX 4070', 'Ryzen 7', 32).run();
    await d1.prepare('INSERT INTO ratings(id,uid,game_key,game_title,score,review) VALUES (?,?,?,?,?,?)')
      .bind(`r-${uid}`, uid, 'steam:1091500', 'Cyberpunk 2077', 9, 'Great').run();
    await d1.prepare('INSERT INTO community_votes(id,month,uid,game_key,game_title) VALUES (?,?,?,?,?)')
      .bind(`v-${uid}`, '2026-12', uid, 'steam:1091500', 'Cyberpunk 2077').run();
    await d1.prepare('INSERT INTO community_profiles(uid,nickname,bio) VALUES (?,?,?)')
      .bind(uid, name, 'Gamer').run();
    await d1.prepare('INSERT INTO community_library(uid,game_key,title,status,playtime_minutes) VALUES (?,?,?,?,?)')
      .bind(uid, 'steam:1091500', 'Cyberpunk 2077', 'playing', 120).run();
    await d1.prepare('INSERT INTO community_posts(id,uid,game_key,game_title,kind,body) VALUES (?,?,?,?,?,?)')
      .bind(`post-${uid}`, uid, 'steam:1091500', 'Cyberpunk 2077', 'moment', 'Nice screenshot').run();
    await d1.prepare('INSERT INTO community_images(key,uid,post_id,mime,size) VALUES (?,?,?,?,?)')
      .bind(`img-${uid}.png`, uid, `post-${uid}`, 'image/png', 8).run();
    await r2.put(`community/img-${uid}.png`, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    await d1.prepare('INSERT INTO community_review_meta(uid,game_key,spoiler,hidden) VALUES (?,?,?,?)')
      .bind(uid, 'steam:1091500', 0, 0).run();
    await d1.prepare('INSERT INTO community_performance(id,uid,game_key,game_title,data_json) VALUES (?,?,?,?,?)')
      .bind(`perf-${uid}`, uid, 'steam:1091500', 'Cyberpunk 2077', '{"fpsAvg":90}').run();
    await d1.prepare('INSERT INTO community_rate_limits(actor,action,window,count) VALUES (?,?,?,?)')
      .bind(uid, 'post', 1, 1).run();
    await d1.prepare('INSERT INTO client_logs(uid,email,app_version,log_text) VALUES (?,?,?,?)')
      .bind(uid, email, '1.0.33', 'log line').run();
    await d1.prepare('INSERT INTO bug_reports(uid,email,display_name,title,description) VALUES (?,?,?,?,?)')
      .bind(uid, email, name, 'Test bug', 'Details here').run();
    await d1.prepare('INSERT INTO shop_ledger(event_id,uid,day,reason,amount) VALUES (?,?,?,?,?)')
      .bind(`ev-${uid}`, uid, '2026-12-05', 'play', 10).run();
    await d1.prepare('INSERT INTO shop_owned(uid,item_id) VALUES (?,?)').bind(uid, 'avatar-1').run();
    await d1.prepare('INSERT INTO shop_equipped(uid,slot,item_id) VALUES (?,?,?)').bind(uid, 'avatar', 'avatar-1').run();
    await d1.prepare('INSERT INTO shop_play_windows(uid,day,starts,ends) VALUES (?,?,?,?)')
      .bind(uid, '2026-12-05', 100, 700).run();
  }

  // Cross-user social rows (alice <-> bob)
  await d1.prepare('INSERT INTO community_likes(uid,post_id) VALUES (?,?)').bind('alice', 'post-bob').run();
  await d1.prepare('INSERT INTO community_likes(uid,post_id) VALUES (?,?)').bind('bob', 'post-alice').run();
  await d1.prepare('INSERT INTO community_saved(uid,post_id) VALUES (?,?)').bind('alice', 'post-bob').run();
  await d1.prepare('INSERT INTO community_comments(id,uid,post_id,body) VALUES (?,?,?,?)')
    .bind('c-alice', 'alice', 'post-bob', 'Nice!').run();
  await d1.prepare('INSERT INTO community_comments(id,uid,post_id,body) VALUES (?,?,?,?)')
    .bind('c-bob', 'bob', 'post-alice', 'Cool!').run();
  await d1.prepare('INSERT INTO community_notifications(id,uid,actor_uid,post_id,kind) VALUES (?,?,?,?,?)')
    .bind('n-1', 'bob', 'alice', 'post-bob', 'like').run();
  await d1.prepare('INSERT INTO community_blocks(uid,blocked_uid) VALUES (?,?)').bind('alice', 'bob').run();
  await d1.prepare('INSERT INTO community_follows(uid,followed_uid) VALUES (?,?)').bind('alice', 'bob').run();
  await d1.prepare('INSERT INTO community_reports(id,reporter_uid,target_type,target_id,reason) VALUES (?,?,?,?,?)')
    .bind('rep-1', 'alice', 'post', 'post-bob', 'spam').run();
  await d1.prepare('INSERT OR IGNORE INTO shop_seen_likes(actor_uid,post_id) VALUES (?,?)').bind('alice', 'post-bob').run();

  const aliceToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);
  const res = await worker.fetch(
    new Request(`${origin}/api/users/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
      body: JSON.stringify({ confirm: 'DELETE' }),
    }),
    env
  );
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.success, true);
  assert.equal(payload.deletedUid, 'alice');

  const uidTables = [
    ['users', 'uid'],
    ['user_library', 'uid'],
    ['user_sessions', 'uid'],
    ['user_sync_state', 'uid'],
    ['user_hardware_profiles', 'uid'],
    ['ratings', 'uid'],
    ['community_rating_history', 'uid'],
    ['community_votes', 'uid'],
    ['community_profiles', 'uid'],
    ['community_library', 'uid'],
    ['community_posts', 'uid'],
    ['community_images', 'uid'],
    ['community_likes', 'uid'],
    ['community_saved', 'uid'],
    ['community_comments', 'uid'],
    ['community_review_meta', 'uid'],
    ['community_performance', 'uid'],
    ['community_notifications', 'uid'],
    ['community_notifications', 'actor_uid'],
    ['community_blocks', 'uid'],
    ['community_blocks', 'blocked_uid'],
    ['community_follows', 'uid'],
    ['community_follows', 'followed_uid'],
    ['community_reports', 'reporter_uid'],
    ['community_rate_limits', 'actor'],
    ['client_logs', 'uid'],
    ['bug_reports', 'uid'],
    ['shop_ledger', 'uid'],
    ['shop_owned', 'uid'],
    ['shop_equipped', 'uid'],
    ['shop_play_windows', 'uid'],
    ['shop_seen_likes', 'actor_uid'],
  ];

  for (const [table, col] of uidTables) {
    const row = await d1.prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${col} = ?`).bind('alice').first();
    assert.equal(row.cnt, 0, `Expected 0 rows for alice in ${table}.${col}`);
  }

  assert.equal(await r2.get('community/img-alice.png'), null);
  assert.ok(await r2.get('community/img-bob.png'));

  // Bob's core data remains untouched
  assert.equal((await d1.prepare('SELECT COUNT(*) AS cnt FROM users WHERE uid = ?').bind('bob').first()).cnt, 1);
  assert.equal((await d1.prepare('SELECT COUNT(*) AS cnt FROM user_library WHERE uid = ?').bind('bob').first()).cnt, 1);
  assert.equal((await d1.prepare('SELECT COUNT(*) AS cnt FROM community_posts WHERE uid = ?').bind('bob').first()).cnt, 1);
  assert.equal((await d1.prepare('SELECT COUNT(*) AS cnt FROM community_rating_history WHERE uid = ?').bind('bob').first()).cnt, 1);
});

test('DELETE /api/users/me works cleanly on minimal schema-only database without optional migration tables', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());

  await d1.prepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)')
    .bind('minimal-user', 'min@example.com', 'Minimal').run();

  const token = await createTestSessionToken({ uid: 'minimal-user', email: 'min@example.com' }, env.SESSION_SECRET);
  const res = await worker.fetch(
    new Request(`${origin}/api/users/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeader(token) },
      body: JSON.stringify({ confirm: 'DELETE' }),
    }),
    env
  );
  assert.equal(res.status, 200);
  const row = await d1.prepare('SELECT COUNT(*) AS cnt FROM users WHERE uid = ?').bind('minimal-user').first();
  assert.equal(row.cnt, 0);
});
