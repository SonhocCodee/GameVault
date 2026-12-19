import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.ts';
import { CommunityLive } from '../worker/src/community-live.ts';
import {
  createTestWorkerEnv,
  createTestSessionToken,
  authHeader,
} from './test-helpers-cloudflare.js';

const origin = 'https://example.com';

function createLiveDoHarness() {
  const storageMap = new Map();
  const sockets = [];
  const state = {
    storage: {
      async get(key) { return storageMap.get(key); },
      async put(key, value) { storageMap.set(key, value); },
      async setAlarm() {},
      async deleteAlarm() {},
    },
    acceptWebSocket(socket) { sockets.push(socket); },
    getWebSockets() { return sockets; },
    async blockConcurrencyWhile(callback) { return callback(); },
  };
  const live = new CommunityLive(state);
  return { live };
}

function attachCommunityLiveBinding(env, live) {
  return {
    ...env,
    COMMUNITY_LIVE: {
      idFromName(name) { return { toString: () => name }; },
      get() {
        return { fetch(request) { return live.fetch(request); } };
      },
    },
  };
}

function getCookies(res) {
  return res.headers.getSetCookie();
}

test('POST /api/auth/google sets HttpOnly gv_session cookie and shorter admin cookie for admin emails', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ADMIN_EMAILS = 'admin@gamevault.test';

  const userRes = await worker.fetch(new Request(`${origin}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: 'mock:{"uid":"u_regular","email":"player@gamevault.test","displayName":"Player"}' }),
  }), env);
  assert.equal(userRes.status, 200);
  const userCookies = getCookies(userRes);
  assert.equal(userCookies.length, 1);
  assert.match(userCookies[0], /^gv_session=/);
  assert.match(userCookies[0], /;\s*Path=\//);
  assert.match(userCookies[0], /;\s*HttpOnly/);
  assert.match(userCookies[0], /;\s*SameSite=Lax/);
  assert.match(userCookies[0], /;\s*Max-Age=2592000/);
  assert.equal(userCookies.some((c) => c.startsWith('gv_admin_session=')), false);
  const userData = await userRes.json();
  assert.ok(userData.token);
  assert.equal(userData.user.uid, 'u_regular');

  const adminRes = await worker.fetch(new Request(`${origin}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: 'mock:{"uid":"u_admin","email":"admin@gamevault.test","displayName":"Admin"}' }),
  }), env);
  assert.equal(adminRes.status, 200);
  const adminCookies = getCookies(adminRes);
  assert.equal(adminCookies.length, 2);
  const sessionCookie = adminCookies.find((c) => c.startsWith('gv_session='));
  const adminCookie = adminCookies.find((c) => c.startsWith('gv_admin_session='));
  assert.ok(sessionCookie);
  assert.ok(adminCookie);
  assert.match(sessionCookie, /HttpOnly/);
  assert.match(sessionCookie, /SameSite=Lax/);
  assert.match(sessionCookie, /Max-Age=2592000/);
  assert.match(adminCookie, /HttpOnly/);
  assert.match(adminCookie, /SameSite=Lax/);
  assert.match(adminCookie, /Max-Age=14400/);
});

test('gv_session cookie cannot authenticate admin routes while gv_admin_session succeeds', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ADMIN_EMAILS = 'admin@gamevault.test';

  const userCookieToken = await createTestSessionToken(
    { uid: 'u_admin', email: 'admin@gamevault.test', displayName: 'Admin', scope: 'user' },
    env.SESSION_SECRET
  );
  const adminCookieToken = await createTestSessionToken(
    { uid: 'u_admin', email: 'admin@gamevault.test', displayName: 'Admin', scope: 'admin' },
    env.SESSION_SECRET,
    14400
  );

  for (const path of ['/api/admin/me', '/api/admin/server-status']) {
    const withSession = await worker.fetch(new Request(`${origin}${path}`, {
      headers: { Cookie: `gv_session=${encodeURIComponent(userCookieToken)}` },
    }), env);
    assert.equal(withSession.status, 401, `${path} must reject gv_session cookie`);

    const withAdmin = await worker.fetch(new Request(`${origin}${path}`, {
      headers: { Cookie: `gv_admin_session=${encodeURIComponent(adminCookieToken)}` },
    }), env);
    assert.equal(withAdmin.status, 200, `${path} must accept gv_admin_session cookie`);
  }

  // Admin-scoped token must not work as a normal user session cookie
  const adminAsUser = await worker.fetch(new Request(`${origin}/api/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `gv_session=${encodeURIComponent(adminCookieToken)}`, 'Sec-Fetch-Site': 'same-origin' },
  }), env);
  assert.equal(adminAsUser.status, 401);
});

test('GET /api/auth/session reports auth state and POST /api/auth/logout clears both cookies', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ADMIN_EMAILS = 'admin@gamevault.test';

  const sessionToken = await createTestSessionToken(
    { uid: 'u_admin', email: 'admin@gamevault.test', displayName: 'Admin', scope: 'user' },
    env.SESSION_SECRET
  );
  const adminToken = await createTestSessionToken(
    { uid: 'u_admin', email: 'admin@gamevault.test', displayName: 'Admin', scope: 'admin' },
    env.SESSION_SECRET,
    14400
  );
  const cookieHeader = `gv_session=${encodeURIComponent(sessionToken)}; gv_admin_session=${encodeURIComponent(adminToken)}`;

  const sessionRes = await worker.fetch(new Request(`${origin}/api/auth/session`, {
    headers: { Cookie: cookieHeader },
  }), env);
  assert.equal(sessionRes.status, 200);
  assert.equal(sessionRes.headers.get('Cache-Control'), 'private, no-store');
  const session = await sessionRes.json();
  assert.equal(session.authenticated, true);
  assert.equal(session.isAdmin, true);
  assert.deepEqual(session.user, { displayName: 'Admin', email: 'admin@gamevault.test' });

  const anonRes = await worker.fetch(new Request(`${origin}/api/auth/session`), env);
  const anon = await anonRes.json();
  assert.deepEqual(anon, { authenticated: false, user: null, isAdmin: false });

  const logoutRes = await worker.fetch(new Request(`${origin}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: cookieHeader, 'Sec-Fetch-Site': 'same-origin' },
  }), env);
  assert.equal(logoutRes.status, 200);
  assert.equal(logoutRes.headers.get('Cache-Control'), 'no-store');
  const cleared = getCookies(logoutRes);
  const clearSession = cleared.find((c) => c.startsWith('gv_session='));
  const clearAdmin = cleared.find((c) => c.startsWith('gv_admin_session='));
  assert.ok(clearSession && clearAdmin);
  assert.match(clearSession, /Max-Age=0/);
  assert.match(clearAdmin, /Max-Age=0/);
});

test('cookie-authenticated cross-origin POST is rejected with 403', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  const sessionToken = await createTestSessionToken(
    { uid: 'u_csrf', email: 'csrf@gamevault.test', scope: 'user' },
    env.SESSION_SECRET
  );

  const evilOriginRes = await worker.fetch(new Request(`${origin}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: `gv_session=${encodeURIComponent(sessionToken)}`,
      Origin: 'https://evil.example',
    },
  }), env);
  assert.equal(evilOriginRes.status, 403);
  assert.equal(evilOriginRes.headers.get('Access-Control-Allow-Origin'), null);
  const evilBody = await evilOriginRes.json();
  assert.match(evilBody.error, /Forbidden/);

  const noOriginRes = await worker.fetch(new Request(`${origin}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: `gv_admin_session=${encodeURIComponent(sessionToken)}`,
      'Sec-Fetch-Site': 'cross-site',
    },
  }), env);
  assert.equal(noOriginRes.status, 403);
  const noOriginBody = await noOriginRes.json();
  assert.match(noOriginBody.error, /CSRF/);

  const sameOriginRes = await worker.fetch(new Request(`${origin}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: `gv_session=${encodeURIComponent(sessionToken)}`,
      Origin: origin,
    },
  }), env);
  assert.equal(sameOriginRes.status, 200);
});

test('/admin/ and /community/ HTML responses include Content-Security-Policy with object-src none', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ASSETS = {
    fetch: async () => new Response('<html><body>Page</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }),
  };

  const adminRes = await worker.fetch(new Request(`${origin}/admin/`), env);
  assert.equal(adminRes.status, 200);
  const adminCsp = adminRes.headers.get('Content-Security-Policy') || '';
  assert.match(adminCsp, /object-src 'none'/);
  assert.match(adminCsp, /frame-ancestors 'none'/);
  assert.match(adminCsp, /default-src 'self'/);

  const communityRes = await worker.fetch(new Request(`${origin}/community/`), env);
  assert.equal(communityRes.status, 200);
  const communityCsp = communityRes.headers.get('Content-Security-Policy') || '';
  assert.match(communityCsp, /object-src 'none'/);
  assert.match(communityCsp, /frame-ancestors 'self'/);
  assert.match(communityCsp, /default-src 'self'/);
});

test('unauthenticated public community responses redact uid/discordLinked and clamp posts limit', async (t) => {
  const { env: baseEnv, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  const { live } = createLiveDoHarness();
  const env = attachCommunityLiveBinding(baseEnv, live);

  await d1.prepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)')
    .bind('alice', 'alice@example.com', 'AliceDisplay').run();
  await d1.prepare('INSERT INTO community_profiles(uid,nickname,share_library,discord_id) VALUES (?,?,1,?)')
    .bind('alice', 'AliceGamer', '123456789012345678').run();
  await d1.prepare('INSERT INTO game_covers(game_key,title,steam_id,cover_url,banner_url) VALUES (?,?,?,?,?)')
    .bind('1091500', 'Cyberpunk 2077', 1091500, '/api/images/cp77-cover.webp', '/api/images/cp77-banner.webp').run();

  const aliceToken = await createTestSessionToken(
    { uid: 'alice', email: 'alice@example.com', displayName: 'AliceDisplay', scope: 'user' },
    env.SESSION_SECRET
  );
  const bobToken = await createTestSessionToken(
    { uid: 'bob', email: 'bob@example.com', displayName: 'Bob', scope: 'user' },
    env.SESSION_SECRET
  );

  const putRes = await worker.fetch(new Request(`${origin}/api/community/now-playing`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader(aliceToken) },
    body: JSON.stringify({
      playing: true,
      gameKey: 's_1091500',
      title: 'Cyberpunk 2077',
      steamId: 1091500,
    }),
  }), env);
  assert.equal(putRes.status, 200);

  // Anonymous now-playing: no uid, no discordLinked, has publicId
  const anonNpRes = await worker.fetch(new Request(`${origin}/api/community/now-playing`), env);
  assert.equal(anonNpRes.status, 200);
  const anonNp = await anonNpRes.json();
  assert.equal(anonNp.players.length, 1);
  const anonPlayer = anonNp.players[0];
  assert.equal(Object.hasOwn(anonPlayer, 'uid'), false);
  assert.equal(Object.hasOwn(anonPlayer, 'discordLinked'), false);
  assert.match(anonPlayer.publicId, /^pub_[0-9a-f]{16}$/);
  assert.equal(anonNp.recentPlayers.every((p) => !Object.hasOwn(p, 'uid') && !Object.hasOwn(p, 'discordLinked') && /^pub_/.test(p.publicId)), true);

  // Authenticated now-playing keeps uid + discordLinked
  const authNpRes = await worker.fetch(new Request(`${origin}/api/community/now-playing`, {
    headers: authHeader(bobToken),
  }), env);
  const authNp = await authNpRes.json();
  const authPlayer = authNp.players.find((p) => p.uid === 'alice');
  assert.ok(authPlayer, 'Authenticated viewer must still receive uid');
  assert.equal(authPlayer.discordLinked, true);

  // Seed 55 posts to verify limit clamp and uid redaction
  await d1.exec(`
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 55)
    INSERT INTO community_posts(id, uid, game_key, game_title, kind, body)
    SELECT 'post-' || printf('%03d', i), 'alice', '1091500', 'Cyberpunk 2077', 'text', 'Body ' || i FROM n
  `);

  const anonPostsRes = await worker.fetch(new Request(`${origin}/api/community/posts?limit=1000`), env);
  assert.equal(anonPostsRes.status, 200);
  const anonPosts = await anonPostsRes.json();
  assert.ok(anonPosts.items.length <= 50, `Expected <= 50 items, got ${anonPosts.items.length}`);
  assert.equal(anonPosts.items.length, 50);
  for (const item of anonPosts.items) {
    assert.equal(Object.hasOwn(item, 'uid'), false);
    assert.match(item.publicId, /^pub_[0-9a-f]{16}$/);
  }

  const authPostsRes = await worker.fetch(new Request(`${origin}/api/community/posts?limit=1000`, {
    headers: authHeader(bobToken),
  }), env);
  const authPosts = await authPostsRes.json();
  assert.ok(authPosts.items.length <= 50);
  assert.equal(authPosts.items[0].uid, 'alice');
});
