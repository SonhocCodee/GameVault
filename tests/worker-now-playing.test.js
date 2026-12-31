import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.ts';
import { CommunityLive } from '../worker/src/community-live.ts';
import {
  NOW_PLAYING_TTL_MS,
  RECENT_PLAYING_TTL_MS,
} from '../src/shared/community-live.ts';
import { createTestWorkerEnv, createTestSessionToken, authHeader } from './test-helpers-cloudflare.js';

const origin = 'https://example.com';

function createLiveDoHarness() {
  const storageMap = new Map();
  const sockets = [];
  let alarmAt = null;
  const state = {
    storage: {
      async get(key) {
        return storageMap.get(key);
      },
      async put(key, value) {
        storageMap.set(key, value);
      },
      async setAlarm(time) {
        alarmAt = typeof time === 'number' ? time : time.getTime();
      },
      async deleteAlarm() {
        alarmAt = null;
      },
    },
    acceptWebSocket(socket) {
      sockets.push(socket);
    },
    getWebSockets() {
      return sockets;
    },
    async blockConcurrencyWhile(callback) {
      return callback();
    },
  };
  const live = new CommunityLive(state);
  return {
    live,
    storageMap,
    sockets,
    getAlarm: () => alarmAt,
  };
}

function attachCommunityLiveBinding(env, live) {
  return {
    ...env,
    COMMUNITY_LIVE: {
      idFromName(name) {
        return { toString: () => name };
      },
      get() {
        return {
          fetch(request) {
            return live.fetch(request);
          },
        };
      },
    },
  };
}

test('CommunityLive DO tracks now-playing state, avoids redundant refresh broadcasts, and expires via alarm', async (t) => {
  let now = 1_700_000_000_000;
  t.mock.method(Date, 'now', () => now);

  const { live, sockets, getAlarm } = createLiveDoHarness();
  const sentFrames = [];
  sockets.push({
    send(msg) {
      sentFrames.push(JSON.parse(msg));
    },
  });

  const putEntry = (payload) =>
    live.fetch(
      new Request('https://community-live.internal/now-playing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    );

  // Initial game start broadcasts snapshot and schedules alarm
  const res1 = await putEntry({
    uid: 'u1',
    nickname: 'Alice',
    diagnostics: { exeName: 'private.exe', appVersion: '1.0.71' },
    avatarUrl: null,
    gameKey: '1091500',
    title: 'Cyberpunk 2077',
    steamId: 1091500,
    coverUrl: 'https://example.com/cp77.jpg',
    startedAt: '2026-12-08T03:00:00.000Z',
    updatedAt: now,
  });
  assert.equal(res1.status, 204);
  assert.equal(sentFrames.length, 1);
  assert.equal(sentFrames[0].type, 'now-playing');
  assert.equal(JSON.stringify(sentFrames[0]).includes('diagnostics'), false);
  assert.equal(sentFrames[0].totalPlayers, 1);
  assert.equal(sentFrames[0].totalGames, 1);
  assert.equal(sentFrames[0].players[0].startedAt, '2026-12-08T03:00:00.000Z');
  assert.ok(getAlarm() > now);

  // Refresh for the same game updates TTL without resetting startedAt or rebroadcasting
  now += 10 * 60 * 1000;
  const res2 = await putEntry({
    uid: 'u1',
    nickname: 'Alice',
    avatarUrl: null,
    gameKey: '1091500',
    title: 'Cyberpunk 2077',
    steamId: 1091500,
    coverUrl: 'https://example.com/cp77.jpg',
    startedAt: '2026-12-08T03:10:00.000Z',
    updatedAt: now,
  });
  assert.equal(res2.status, 204);
  assert.equal(sentFrames.length, 1);

  const snapshotRes = await live.fetch(new Request('https://community-live.internal/now-playing'));
  const snapshot = await snapshotRes.json();
  assert.equal(snapshot.players[0].startedAt, '2026-12-08T03:00:00.000Z');
  assert.equal(snapshot.players[0].updatedAt, now);

  // Alarm fires after live TTL expiry -> moves stale user to 24h recent list and schedules 24h expiry
  now += NOW_PLAYING_TTL_MS + 5_000;
  await live.alarm();
  assert.equal(sentFrames.length, 2);
  assert.equal(sentFrames[1].totalPlayers, 0);
  assert.equal(sentFrames[1].players.length, 0);
  assert.equal(sentFrames[1].recentPlayers.length, 1);
  assert.equal(sentFrames[1].recentPlayers[0].uid, 'u1');
  assert.ok(getAlarm() > now);

  // Alarm fires after 24h recent TTL expiry -> purges recent history and clears alarm
  now += RECENT_PLAYING_TTL_MS + 5_000;
  await live.alarm();
  assert.equal(sentFrames.length, 3);
  assert.equal(sentFrames[2].recentPlayers.length, 0);
  assert.equal(getAlarm(), null);

  // Explicit DELETE removes active user, archives to recent, and ?purgeRecent=1 wipes recent
  await putEntry({
    uid: 'u2',
    nickname: 'Bob',
    avatarUrl: null,
    gameKey: 't_valorant',
    title: 'VALORANT',
    coverUrl: null,
    startedAt: new Date(now).toISOString(),
    updatedAt: now,
  });
  assert.equal(sentFrames.length, 4);
  const delRes = await live.fetch(
    new Request('https://community-live.internal/now-playing', {
      method: 'DELETE',
      body: 'u2',
    }),
  );
  assert.equal(delRes.status, 204);
  assert.equal(sentFrames.length, 5);
  assert.equal(sentFrames[4].totalPlayers, 0);
  assert.equal(sentFrames[4].recentPlayers.length, 1);
  assert.equal(sentFrames[4].recentPlayers[0].gameKey, 't_valorant');

  const purgeRes = await live.fetch(
    new Request('https://community-live.internal/now-playing?purgeRecent=1', {
      method: 'DELETE',
      body: 'u2',
    }),
  );
  assert.equal(purgeRes.status, 204);
  assert.equal(sentFrames.length, 6);
  assert.equal(sentFrames[5].recentPlayers.length, 0);
});

test('Worker /api/community/now-playing requires auth, filters non-games, respects blocks, uses 0 D1 writes, and cleans up on account delete', async (t) => {
  const { env: baseEnv, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  const { live } = createLiveDoHarness();
  const env = attachCommunityLiveBinding(baseEnv, live);

  // Track D1 write calls to guarantee 0 D1 writes on now-playing endpoints
  let d1Writes = 0;
  const origPrepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    const stmt = origPrepare(sql);
    const wrapStmt = (inner) => ({
      ...inner,
      bind(...args) {
        return wrapStmt(inner.bind(...args));
      },
      async run() {
        d1Writes += 1;
        return inner.run();
      },
    });
    return wrapStmt(stmt);
  };

  // Seed users/profiles without counting setup
  await origPrepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)')
    .bind('alice', 'alice@example.com', 'AliceDisplay')
    .run();
  await origPrepare('INSERT INTO community_profiles(uid,nickname,share_library) VALUES (?,?,1)')
    .bind('alice', 'AliceGamer')
    .run();
  await origPrepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)')
    .bind('bob', 'bob@example.com', 'BobDisplay')
    .run();
  await origPrepare('INSERT INTO community_blocks(uid,blocked_uid) VALUES (?,?)')
    .bind('bob', 'alice')
    .run();
  await origPrepare('INSERT INTO game_covers(game_key,title,steam_id,cover_url,banner_url) VALUES (?,?,?,?,?)')
    .bind('1091500', 'Cyberpunk 2077', 1091500, '/api/images/cp77-cover.webp', '/api/images/cp77-banner.webp')
    .run();
  await origPrepare('INSERT INTO game_covers(game_key,title,steam_id,cover_url,banner_url) VALUES (?,?,?,?,?)')
    .bind('t_fortnite', 'Fortnite', null, '/api/images/fortnite-poster.jpg', '/api/images/fortnite-banner.jpg')
    .run();

  const aliceToken = await createTestSessionToken({ uid: 'alice', email: 'alice@example.com' }, env.SESSION_SECRET);
  const bobToken = await createTestSessionToken({ uid: 'bob', email: 'bob@example.com' }, env.SESSION_SECRET);

  // Unauthenticated PUT is rejected
  const unauthRes = await worker.fetch(
    new Request(`${origin}/api/community/now-playing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playing: true, title: 'Elden Ring', steamId: 1245620 }),
    }),
    env,
  );
  assert.equal(unauthRes.status, 401);

  // Non-game entry is filtered out safely
  const nonGameRes = await worker.fetch(
    new Request(`${origin}/api/community/now-playing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
      body: JSON.stringify({ playing: true, title: 'Easy Anti-Cheat Bootstrapper' }),
    }),
    env,
  );
  assert.equal(nonGameRes.status, 200);
  assert.deepEqual(await nonGameRes.json(), { ok: true, playing: false, filtered: true });

  // Valid game updates DO with canonical key and cover from game_covers
  const validRes = await worker.fetch(
    new Request(`${origin}/api/community/now-playing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
      body: JSON.stringify({
        playing: true,
        gameKey: 's_1091500',
        exeName: 'TestGame.EXE',
        appVersion: '1.0.71',
        title: 'Cyberpunk 2077',
        steamId: 1091500,
      }),
    }),
    env,
  );
  assert.equal(validRes.status, 200);
  assert.deepEqual(await validRes.json(), { ok: true, playing: true, gameKey: '1091500' });

  // Anonymous GET sees Alice playing Cyberpunk 2077
  const anonGet = await worker.fetch(new Request(`${origin}/api/community/now-playing`), env);
  assert.equal(anonGet.status, 200);
  const anonData = await anonGet.json();
  assert.equal(anonData.totalPlayers, 1);
  assert.equal(anonData.players[0].nickname, 'AliceGamer');
  assert.equal(anonData.players[0].coverUrl, '/api/images/cp77-cover.webp');
  assert.equal(anonData.players[0].bannerUrl, '/api/images/cp77-banner.webp');
  assert.equal(Object.hasOwn(anonData.players[0], 'email'), false);
  assert.doesNotMatch(JSON.stringify(anonData), /TestGame|1\.0\.71|diagnostics/);
  env.ADMIN_EMAILS = 'bob@example.com';
  const trackerRequest = (token, rule, path = '/api/admin/tracker') =>
    worker.fetch(new Request(origin + path, {
      method: rule ? 'PUT' : 'GET',
      headers: { 'Content-Type': 'application/json', ...authHeader(token) },
      body: JSON.stringify(rule),
    }), env);
  assert.equal((await trackerRequest(aliceToken)).status, 403);
  const rule = { exeName: 'TestGame.EXE', blocked: true };
  assert.equal((await trackerRequest(aliceToken, rule)).status, 403);
  const details = await (await trackerRequest(bobToken)).json();
  assert.equal(details.players[0].exeName, rule.exeName);
  assert.equal(details.players[0].appVersion, '1.0.71');
  assert.equal((await trackerRequest(bobToken, { ...rule, exeName: 'C:\\TestGame.exe' })).status, 400);
  assert.equal((await trackerRequest(bobToken, rule)).status, 200);
  const rules = await trackerRequest(aliceToken, undefined, '/api/tracker/blocked-exes');
  assert.deepEqual(await rules.json(), { blocked: ['testgame.exe'] });
  const removed = await trackerRequest(bobToken, { ...rule, blocked: false });
  assert.deepEqual((await removed.json()).blocked, []);

  // Bob blocked Alice -> Bob's GET filters Alice out
  const bobGet = await worker.fetch(
    new Request(`${origin}/api/community/now-playing`, { headers: authHeader(bobToken) }),
    env,
  );
  assert.equal(bobGet.status, 200);
  const bobData = await bobGet.json();
  assert.equal(bobData.totalPlayers, 0);

  // Stopping Alice's game moves her into recentPlayers while still respecting Bob's block
  const stopRes = await worker.fetch(
    new Request(`${origin}/api/community/now-playing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
      body: JSON.stringify({ playing: false }),
    }),
    env,
  );
  assert.equal(stopRes.status, 200);

  const recentAnonGet = await worker.fetch(new Request(`${origin}/api/community/now-playing`), env);
  const recentAnonData = await recentAnonGet.json();
  assert.equal(recentAnonData.totalPlayers, 0);
  assert.equal(recentAnonData.recentPlayers.length, 1);
  assert.equal(recentAnonData.recentPlayers[0].gameKey, '1091500');
  assert.equal(recentAnonData.recentPlayers[0].bannerUrl, '/api/images/cp77-banner.webp');

  const recentBobGet = await worker.fetch(
    new Request(`${origin}/api/community/now-playing`, { headers: authHeader(bobToken) }),
    env,
  );
  const recentBobData = await recentBobGet.json();
  assert.equal(recentBobData.recentPlayers.length, 0);

  // Verify zero D1 writes occurred across all now-playing calls
  assert.equal(d1Writes, 0);

  // Deleting Alice's account also clears her live and recent now-playing state
  const delAccountRes = await worker.fetch(
    new Request(`${origin}/api/users/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
      body: JSON.stringify({ confirm: 'DELETE' }),
    }),
    env,
  );
  assert.equal(delAccountRes.status, 200);

  const afterDelGet = await worker.fetch(new Request(`${origin}/api/community/now-playing`), env);
  const afterDelData = await afterDelGet.json();
  assert.equal(afterDelData.totalPlayers, 0);
  assert.equal(afterDelData.recentPlayers.length, 0);

  // Legacy DO entry lacking bannerUrl is enriched on GET /now-playing from game_covers with 0 D1 writes
  await live.fetch(
    new Request('https://community-live.internal/now-playing', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid: 'bob',
        nickname: 'BobDisplay',
        avatarUrl: null,
        gameKey: 't_fortnite',
        title: 'Fortnite',
        steamId: null,
        coverUrl: '/api/images/fortnite-poster.jpg',
        startedAt: new Date().toISOString(),
        updatedAt: Date.now(),
      }),
    }),
  );
  const writesBeforeEnrich = d1Writes;
  const enrichedGet = await worker.fetch(new Request(`${origin}/api/community/now-playing`), env);
  assert.equal(enrichedGet.status, 200);
  const enrichedData = await enrichedGet.json();
  assert.equal(enrichedData.totalPlayers, 1);
  assert.equal(enrichedData.players[0].bannerUrl, '/api/images/fortnite-banner.jpg');
  assert.equal(d1Writes, writesBeforeEnrich);
});

test('CommunityLive DO /broadcast delivers post-deleted and notify events with zero storage writes', async () => {
  const { live, storageMap, sockets } = createLiveDoHarness();
  const frames = [];
  sockets.push({
    send(msg) {
      frames.push(JSON.parse(msg));
    },
  });

  const initialWrites = storageMap.size;
  const delRes = await live.fetch(
    new Request('https://community-live.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'post-deleted',
        postId: '11111111-1111-4111-8111-111111111111',
      }),
    }),
  );
  assert.equal(delRes.status, 204);

  const notifyRes = await live.fetch(
    new Request('https://community-live.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'notify',
        uid: 'alice',
      }),
    }),
  );
  assert.equal(notifyRes.status, 204);

  assert.equal(storageMap.size, initialWrites);
  assert.deepEqual(frames, [
    { type: 'post-deleted', postId: '11111111-1111-4111-8111-111111111111' },
    { type: 'notify', uid: 'alice' },
  ]);
});

test('CommunityLive DO /broadcast delivers post-like, comment-created, comment-deleted, and batches with zero storage writes', async () => {
  const { live, storageMap, sockets } = createLiveDoHarness();
  const frames = [];
  sockets.push({
    send(msg) {
      frames.push(JSON.parse(msg));
    },
  });

  const initialWrites = storageMap.size;
  const postId = '33333333-3333-4333-8333-333333333333';

  const batchRes = await live.fetch(
    new Request('https://community-live.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          { type: 'post-like', postId, likes: 4, actorUid: 'bob', liked: true },
          { type: 'notify', uid: 'alice' },
        ],
      }),
    }),
  );
  assert.equal(batchRes.status, 204);

  const commentRes = await live.fetch(
    new Request('https://community-live.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'comment-created',
        postId,
        commentsCount: 1,
        comment: {
          id: 'cmt-1',
          postId,
          parentId: null,
          uid: 'bob',
          nickname: 'Bob',
          avatarUrl: null,
          shopLook: { frame: 'frame-neon', name: 'name-gold' },
          body: 'Hay quá!',
          createdAt: '2026-12-16 15:00:00',
        },
      }),
    }),
  );
  assert.equal(commentRes.status, 204);

  const delRes = await live.fetch(
    new Request('https://community-live.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'comment-deleted',
        postId,
        commentId: 'cmt-1',
        deletedCount: 2,
        commentsCount: 0,
      }),
    }),
  );
  assert.equal(delRes.status, 204);

  const badRes = await live.fetch(
    new Request('https://community-live.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'post-like', postId: 'bad', likes: -1 }),
    }),
  );
  assert.equal(badRes.status, 400);

  const emptyBatchRes = await live.fetch(
    new Request('https://community-live.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [] }),
    }),
  );
  assert.equal(emptyBatchRes.status, 400);

  assert.equal(storageMap.size, initialWrites);
  assert.deepEqual(frames, [
    { type: 'post-like', postId, likes: 4, actorUid: 'bob', liked: true },
    { type: 'notify', uid: 'alice' },
    {
      type: 'comment-created',
      postId,
      commentsCount: 1,
      comment: {
        id: 'cmt-1',
        postId,
        parentId: null,
        uid: 'bob',
        nickname: 'Bob',
        avatarUrl: null,
        shopLook: { frame: 'frame-neon', name: 'name-gold' },
        body: 'Hay quá!',
        createdAt: '2026-12-16 15:00:00',
      },
    },
    {
      type: 'comment-deleted',
      postId,
      commentId: 'cmt-1',
      deletedCount: 2,
      commentsCount: 0,
    },
  ]);
});
