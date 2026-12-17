import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../worker/src/index.ts';
import { verifySessionToken } from '../worker/src/auth.ts';
import { CommunityLive } from '../worker/src/community-live.ts';
import {
  publicCommunityCacheSpec,
  publicMonthlyRankingCacheKey,
  publicRankingCacheKey,
  publicShopCatalogCacheKey,
} from '../worker/src/public-cache.ts';
import { createTestWorkerEnv, createTestSessionToken, authHeader } from './test-helpers-cloudflare.js';

const origin = 'https://example.com';
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

test('the live feed refuses new connections when a visitor has reached its concurrent limit', async () => {
  const live = new CommunityLive({
    storage: { get: async () => [] },
    blockConcurrencyWhile: (load) => load(),
    getWebSockets: (tag) => tag?.startsWith('visitor:') ? Array(12) : [],
    acceptWebSocket: () => assert.fail('The live feed accepted a connection above the limit'),
  });
  const response = await live.fetch(new Request(`${origin}/api/community/live`, {
    headers: { Upgrade: 'websocket', 'CF-Connecting-IP': '192.0.2.1' },
  }));
  assert.equal(response.status, 429);
});

test('the edge throttle rejects login before checking credentials or using D1', async () => {
  const env = {
    LOGIN_RATE_LIMITER: { limit: async ({ key }) => ({ success: key !== '192.0.2.1' }) },
    DB: { prepare: () => assert.fail('The throttled request reached D1') },
  };
  const response = await worker.fetch(new Request(`${origin}/api/auth/google`, {
    method: 'POST',
    headers: { 'CF-Connecting-IP': '192.0.2.1' },
    body: JSON.stringify({ idToken: 'synthetic-token' }),
  }), env);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '60');
});

test('anonymous aggregate rankings alone use normalized public cache keys', () => {
  const first = new URL('/api/community/rankings?classification=all&limit=20', origin);
  const second = new URL('/api/community/rankings?offset=0&q=&sort=players', origin);
  const firstKey = publicRankingCacheKey(new Request(first), first);
  assert.ok(firstKey);
  assert.equal(firstKey.url, publicRankingCacheKey(new Request(second), second)?.url);
  assert.equal(publicRankingCacheKey(new Request(first, { headers: { Authorization: 'Bearer session' } }), first), null);
  for (const path of ['/api/community/rankings?q=Sekiro', '/api/community/rankings?offset=20', '/api/community/players']) {
    const url = new URL(path, origin);
    assert.equal(publicRankingCacheKey(new Request(url), url), null);
  }
});

test('image uploads enforce the D1 storage budget while existing images remain readable', async (t) => {
  const { env, d1, r2 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  delete env.IMAGES_BUCKET;
  const token = await createTestSessionToken({ uid: 'uploader' }, env.SESSION_SECRET);
  const upload = (image) => worker.fetch(new Request(`${origin}/api/images/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', ...authHeader(token) },
    body: image,
  }), env);
  assert.equal((await upload(Buffer.from('invalid image'))).status, 415);
  assert.equal((await upload(Buffer.alloc(1_500_001))).status, 413);
  const accepted = await upload(png);
  assert.equal(accepted.status, 201);
  const { url } = await accepted.json();
  await d1.exec(`
    WITH RECURSIVE entries(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM entries WHERE n < 64)
    INSERT INTO image_store(key, mime_type, data)
    SELECT 'seed-' || n, 'image/png', zeroblob(1048576) FROM entries
  `);
  assert.equal((await upload(png)).status, 507);
  assert.equal(d1.sqlite.prepare('SELECT COUNT(*) AS count FROM image_store').get().count, 65);
  const existing = await worker.fetch(new Request(new URL(url, origin)), env);
  assert.deepEqual(Buffer.from(await existing.arrayBuffer()), png);
  const withR2 = await worker.fetch(new Request(new URL(url, origin)), { ...env, IMAGES_BUCKET: r2 });
  assert.deepEqual(Buffer.from(await withR2.arrayBuffer()), png);
});

test('report descriptions and admin replies are visible to the reporter and admins', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  await d1.exec(readFileSync(new URL('../worker/migrations/0012_bug_reports.sql', import.meta.url), 'utf8'));
  const owner = await createTestSessionToken({ uid: 'owner' }, env.SESSION_SECRET);
  const other = await createTestSessionToken({ uid: 'other' }, env.SESSION_SECRET);
  const admin = await createTestSessionToken({ uid: 'admin', email: 'admin@example.com' }, env.SESSION_SECRET);
  env.ADMIN_EMAILS = 'admin@example.com';
  await d1.prepare(
    'INSERT INTO bug_reports(uid,title,description,admin_note) VALUES (?,?,?,?)'
  ).bind('owner', 'Sync problem', 'Private description', 'Internal note').run();
  const list = async (path, token) => {
    const response = await worker.fetch(new Request(new URL(path, origin), { headers: authHeader(token) }), env);
    assert.equal(response.status, 200);
    return (await response.json()).bugs[0];
  };

  const ownerReport = await list('/api/bugs?scope=all', owner);
  assert.equal(ownerReport.description, 'Private description');
  assert.equal(ownerReport.admin_note, 'Internal note');
  const publicReport = await list('/api/bugs?scope=all', other);
  assert.equal(publicReport.title, 'Sync problem');
  assert.equal(publicReport.description, '');
  assert.equal(Object.hasOwn(publicReport, 'admin_note'), false);
  assert.equal((await list('/api/admin/bugs', admin)).admin_note, 'Internal note');
});

test('CORS allowlist restricts API origins while allowing public asset fetches and non-prod localhost', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ENVIRONMENT = 'production';

  for (const allowedOrigin of ['https://gametracking.id.vn', 'https://api.gametracking.id.vn']) {
    const preflight = await worker.fetch(new Request('https://api.gametracking.id.vn/api/admin/me', {
      method: 'OPTIONS',
      headers: { Origin: allowedOrigin },
    }), env);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), allowedOrigin);
    assert.ok((preflight.headers.get('Vary') || '').includes('Origin'));
  }

  const evilPreflight = await worker.fetch(new Request('https://api.gametracking.id.vn/api/admin/me', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  }), env);
  assert.equal(evilPreflight.status, 403);
  assert.equal(evilPreflight.headers.get('Access-Control-Allow-Origin'), null);

  const evilGet = await worker.fetch(new Request('https://api.gametracking.id.vn/api/health', {
    headers: { Origin: 'https://evil.example' },
  }), env);
  assert.equal(evilGet.status, 200);
  assert.equal(evilGet.headers.get('Access-Control-Allow-Origin'), null);

  const assetGet = await worker.fetch(new Request('https://api.gametracking.id.vn/api/images/missing.png', {
    headers: { Origin: 'https://thirdparty.example' },
  }), env);
  assert.equal(assetGet.headers.get('Access-Control-Allow-Origin'), '*');

  const prodLocalhost = await worker.fetch(new Request('https://api.gametracking.id.vn/api/health', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5173' },
  }), env);
  assert.equal(prodLocalhost.status, 403);

  const devEnv = { ...env, ENVIRONMENT: 'development' };
  const devLocalhost = await worker.fetch(new Request('https://api.gametracking.id.vn/api/health', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5173' },
  }), devEnv);
  assert.equal(devLocalhost.status, 204);
  assert.equal(devLocalhost.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173');
});

test('security headers are applied to API responses and admin HTML assets', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ASSETS = {
    fetch: async () => new Response('<html><body>Admin</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }),
  };

  const adminHtml = await worker.fetch(new Request('https://gametracking.id.vn/admin/'), env);
  assert.equal(adminHtml.status, 200);
  assert.equal(adminHtml.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(adminHtml.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(adminHtml.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains');
  assert.equal(adminHtml.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(adminHtml.headers.get('Cache-Control'), 'no-store');

  const adminApi = await worker.fetch(new Request('https://api.gametracking.id.vn/api/admin/me'), env);
  assert.equal(adminApi.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(adminApi.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(adminApi.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains');
  assert.equal(adminApi.headers.get('Cache-Control'), 'private, no-store');
});

test('logs, hardware, and picks reject oversized JSON payloads with 413', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  const token = await createTestSessionToken({ uid: 'payload_tester', email: 'p@example.com' }, env.SESSION_SECRET);

  const bigLogs = await worker.fetch(new Request(`${origin}/api/logs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(token) },
    body: JSON.stringify({ log_text: 'a'.repeat(260 * 1024) }),
  }), env);
  assert.equal(bigLogs.status, 413);

  const bigHardware = await worker.fetch(new Request(`${origin}/api/users/me/hardware`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader(token) },
    body: JSON.stringify({ gpu: 'x'.repeat(20 * 1024) }),
  }), env);
  assert.equal(bigHardware.status, 413);

  const bigPick = await worker.fetch(new Request(`${origin}/api/picks/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(token) },
    body: JSON.stringify({ gameKey: 'k'.repeat(20 * 1024) }),
  }), env);
  assert.equal(bigPick.status, 413);
});

test('JWT alg header is enforced and /api/auth/refresh rejects deleted or suspended accounts', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  await d1.exec(readFileSync(new URL('../worker/migrations/0001_community.sql', import.meta.url), 'utf8'));

  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    uid: 'alg_none',
    email: 'a@example.com',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url');
  const hmac = crypto.createHmac('sha256', env.SESSION_SECRET).update(`${header}.${payload}`).digest('base64url');
  assert.equal(await verifySessionToken(`${header}.${payload}.${hmac}`, env.SESSION_SECRET), null);

  const deletedToken = await createTestSessionToken({ uid: 'missing_user', email: 'missing@example.com' }, env.SESSION_SECRET);
  const deletedRes = await worker.fetch(new Request(`${origin}/api/auth/refresh`, {
    method: 'POST',
    headers: authHeader(deletedToken),
  }), env);
  assert.equal(deletedRes.status, 401);

  await d1.prepare('INSERT INTO users (uid, email, display_name) VALUES (?, ?, ?)').bind('sus_user', 's@example.com', 'Suspended').run();
  await d1.prepare('INSERT INTO community_profiles (uid, nickname, suspended) VALUES (?, ?, 1)').bind('sus_user', 'Suspended').run();
  const suspendedToken = await createTestSessionToken({ uid: 'sus_user', email: 's@example.com' }, env.SESSION_SECRET);
  const suspendedRes = await worker.fetch(new Request(`${origin}/api/auth/refresh`, {
    method: 'POST',
    headers: authHeader(suspendedToken),
  }), env);
  assert.equal(suspendedRes.status, 403);
});

test('X-GameVault-Client-IP is only trusted when X-GameVault-Proxy-Auth matches PROXY_AUTH_SECRET', async () => {
  const seenKeys = [];
  const env = {
    PROXY_AUTH_SECRET: 'super-secret-proxy-auth-key-at-least-32-chars',
    API_RATE_LIMITER: {
      limit: async ({ key }) => {
        seenKeys.push(key);
        return { success: true };
      },
    },
  };

  await worker.fetch(new Request(`${origin}/api/health`, {
    headers: {
      'CF-Connecting-IP': '198.51.100.10',
      'X-GameVault-Client-IP': '203.0.113.99',
      'X-GameVault-Proxy-Auth': 'wrong-secret',
    },
  }), env);
  assert.equal(seenKeys.at(-1), '198.51.100.10');

  await worker.fetch(new Request(`${origin}/api/health`, {
    headers: {
      'CF-Connecting-IP': '198.51.100.10',
      'X-GameVault-Client-IP': '203.0.113.99',
      'X-GameVault-Proxy-Auth': env.PROXY_AUTH_SECRET,
    },
  }), env);
  assert.equal(seenKeys.at(-1), '203.0.113.99');
});

test('monthly rankings and shop catalog edge cache keys normalize viewer-independent requests', () => {
  const monthlyCurrent = new URL('/api/community/rankings/monthly?month=2099-01&limit=20', origin);
  const monthlySpecCurrent = publicMonthlyRankingCacheKey(monthlyCurrent);
  assert.ok(monthlySpecCurrent);
  assert.equal(monthlySpecCurrent.ttlSeconds, 180);

  const monthlyPast = new URL('/api/community/rankings/monthly?month=2025-01&limit=20', origin);
  const monthlySpecPast = publicMonthlyRankingCacheKey(monthlyPast);
  assert.ok(monthlySpecPast);
  assert.equal(monthlySpecPast.ttlSeconds, 600);

  const authedMonthly = publicCommunityCacheSpec(
    new Request(monthlyPast, { headers: { Authorization: 'Bearer session' } }),
    monthlyPast,
  );
  assert.ok(authedMonthly);
  assert.equal(authedMonthly.ttlSeconds, 600);

  const catalogUrl = new URL('/api/community/shop/catalog', origin);
  const catalogKey = publicShopCatalogCacheKey(catalogUrl);
  assert.ok(catalogKey);
  assert.equal(
    publicCommunityCacheSpec(new Request(catalogUrl, { headers: { Authorization: 'Bearer session' } }), catalogUrl)?.key.url,
    catalogKey.url,
  );

  const playersUrl = new URL('/api/community/players?sort=hours&includeTopGames=1', origin);
  assert.ok(publicCommunityCacheSpec(new Request(playersUrl), playersUrl));
  assert.equal(
    publicCommunityCacheSpec(new Request(playersUrl, { headers: { Authorization: 'Bearer session' } }), playersUrl),
    null,
  );
});

