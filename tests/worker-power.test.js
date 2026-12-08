import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/src/index.ts';
import { CANONICAL_PRICING_CACHE_URL, canonicalMonitorCacheUrl } from '../worker/src/routes/power.ts';
import { createMockD1, createTestWorkerEnv, createTestSessionToken, authHeader } from './test-helpers-cloudflare.js';

const API_ORIGIN = 'https://api.gametracking.id.vn';
const ADMIN_ORIGIN = 'https://gametracking.id.vn';

function installMockEdgeCache(t) {
  const store = new Map();
  const originalCaches = globalThis.caches;
  const mockCache = {
    store,
    async match(req) {
      const url = typeof req === 'string' ? req : req.url;
      const entry = store.get(url);
      return entry ? entry.clone() : undefined;
    },
    async put(req, res) {
      const url = typeof req === 'string' ? req : req.url;
      store.set(url, res.clone());
    },
    async delete(req) {
      const url = typeof req === 'string' ? req : req.url;
      return store.delete(url);
    },
  };
  globalThis.caches = { default: mockCache };
  t.after(() => {
    if (originalCaches === undefined) {
      delete globalThis.caches;
    } else {
      globalThis.caches = originalCaches;
    }
  });
  return mockCache;
}

function makeAdminEnv(env, adminEmail = 'admin@example.com') {
  env.ADMIN_EMAILS = adminEmail;
  return env;
}

test('migration 0029 creates app_config seed and monitor_wattage_cache cleanly', async (t) => {
  const d1 = createMockD1(':memory:');
  t.after(() => d1.sqlite.close());
  const sql = readFileSync(new URL('../worker/migrations/0029_power_pricing_and_monitors.sql', import.meta.url), 'utf8');
  await d1.exec(sql);

  const row = await d1.prepare('SELECT value_json, updated_by FROM app_config WHERE key = ? LIMIT 1')
    .bind('electricity_pricing')
    .first();
  assert.ok(row);
  assert.equal(row.updated_by, 'system');
  const parsed = JSON.parse(row.value_json);
  assert.equal(parsed.defaultRateVndPerKwh, 3000);
  assert.equal(parsed.currency, 'VND');

  const idx = d1.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_monitor_cache_updated'").get();
  assert.ok(idx);
});

test('GET /api/power/pricing caches under canonical key and admin PUT purges cross-origin cache', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  makeAdminEnv(env);
  const cache = installMockEdgeCache(t);

  const adminToken = await createTestSessionToken({ uid: 'admin-1', email: 'admin@example.com' }, env.SESSION_SECRET);
  const userToken = await createTestSessionToken({ uid: 'user-1', email: 'user@example.com' }, env.SESSION_SECRET);

  // 1. Public GET populates canonical Edge Cache
  const firstRes = await worker.fetch(new Request(`${API_ORIGIN}/api/power/pricing`), env);
  assert.equal(firstRes.status, 200);
  assert.equal(firstRes.headers.get('Cache-Control'), 'public, max-age=300');
  const firstJson = await firstRes.json();
  assert.equal(firstJson.defaultRateVndPerKwh, 3000);
  assert.ok(cache.store.has(CANONICAL_PRICING_CACHE_URL));

  // 2. Subsequent GET serves from Edge Cache even if DB throws
  const originalPrepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = () => assert.fail('Expected Edge Cache hit without querying D1');
  const cachedRes = await worker.fetch(new Request(`${API_ORIGIN}/api/power/pricing`), env);
  assert.equal(cachedRes.status, 200);
  assert.equal((await cachedRes.json()).defaultRateVndPerKwh, 3000);
  env.DB.prepare = originalPrepare;

  // 3. Auth / Admin checks on PUT /api/admin/power/pricing
  const unauthPut = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ defaultRateVndPerKwh: 3500 }),
  }), env);
  assert.equal(unauthPut.status, 401);

  const nonAdminPut = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader(userToken) },
    body: JSON.stringify({ defaultRateVndPerKwh: 3500 }),
  }), env);
  assert.equal(nonAdminPut.status, 403);

  // 4. Rate limit check on admin PUT
  const limitedEnv = {
    ...env,
    ACCOUNT_WRITE_RATE_LIMITER: { limit: async ({ key }) => ({ success: key !== 'admin-1' }) },
  };
  const rateLimitedPut = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
    body: JSON.stringify({ defaultRateVndPerKwh: 3500 }),
  }), limitedEnv);
  assert.equal(rateLimitedPut.status, 429);

  // 5. Validation bounds and SSRF rejection on PUT
  for (const badBody of [
    { defaultRateVndPerKwh: 99 },
    { defaultRateVndPerKwh: 50001 },
    { defaultRateVndPerKwh: '3500' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'http://example.com/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://127.0.0.1/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://169.254.169.254/latest/meta-data' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://localhost/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://10.0.0.5/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://user:pass@example.com/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://example.com:8443/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://[::1]/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://[64:ff9b::127.0.0.1]/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://[64:ff9b:1::1]/rate.json' },
    { defaultRateVndPerKwh: 3500, sourceUrl: 'https://[100::1]/rate.json' },
  ]) {
    const badRes = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
      body: JSON.stringify(badBody),
    }), env);
    assert.equal(badRes.status, 400);
  }

  // 6. Valid admin PUT on gametracking.id.vn purges cache read by api.gametracking.id.vn
  const validPut = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
    body: JSON.stringify({
      defaultRateVndPerKwh: 3650,
      sourceLabel: 'EVN Bậc 5',
      sourceUrl: 'https://tariff.example.com/vnd.json',
      autoRefreshEnabled: true,
    }),
  }), env);
  assert.equal(validPut.status, 200);
  assert.equal(validPut.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(cache.store.has(CANONICAL_PRICING_CACHE_URL), false);

  const afterRes = await worker.fetch(new Request(`${API_ORIGIN}/api/power/pricing`), env);
  assert.equal(afterRes.status, 200);
  const afterJson = await afterRes.json();
  assert.equal(afterJson.defaultRateVndPerKwh, 3650);
  assert.equal(afterJson.sourceLabel, 'EVN Bậc 5');
  assert.equal(afterJson.autoRefreshEnabled, true);
});

test('POST /api/admin/power/pricing/refresh rejects redirects, SSRF, oversized payloads with safe fallback and updates on valid HTTPS JSON', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  makeAdminEnv(env);
  const cache = installMockEdgeCache(t);
  const adminToken = await createTestSessionToken({ uid: 'admin-1', email: 'admin@example.com' }, env.SESSION_SECRET);

  // Save valid sourceUrl first
  await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
    body: JSON.stringify({
      defaultRateVndPerKwh: 3200,
      sourceLabel: 'EVN Test',
      sourceUrl: 'https://tariff.example.com/api.json',
      autoRefreshEnabled: true,
    }),
  }), env);

  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // 1. Reject 3xx redirect and keep fallback 3200
  globalThis.fetch = async () => new Response('', { status: 302, headers: { Location: 'http://127.0.0.1/secret' } });
  const redirectRes = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
    method: 'POST',
    headers: authHeader(adminToken),
  }), env);
  assert.equal(redirectRes.status, 200);
  const redirectJson = await redirectRes.json();
  assert.equal(redirectJson.refreshed, false);
  assert.equal(redirectJson.fallbackUsed, true);
  assert.equal(redirectJson.pricing.defaultRateVndPerKwh, 3200);

  // 2. Reject SSRF override URL cleanly with fallback
  const ssrfRes = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
    body: JSON.stringify({ sourceUrl: 'https://169.254.169.254/latest' }),
  }), env);
  const ssrfJson = await ssrfRes.json();
  assert.equal(ssrfJson.refreshed, false);
  assert.equal(ssrfJson.fallbackUsed, true);
  assert.equal(ssrfJson.pricing.defaultRateVndPerKwh, 3200);

  // 3. Reject oversized (> 64KB) response with safe fallback
  globalThis.fetch = async () => new Response('x'.repeat(70 * 1024), { status: 200 });
  const bigRes = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
    method: 'POST',
    headers: authHeader(adminToken),
  }), env);
  const bigJson = await bigRes.json();
  assert.equal(bigJson.refreshed, false);
  assert.equal(bigJson.fallbackUsed, true);
  assert.equal(bigJson.pricing.defaultRateVndPerKwh, 3200);

  // 4. Reject out-of-range rate with safe fallback
  globalThis.fetch = async () => new Response(JSON.stringify({ rateVndPerKwh: 999999 }), { status: 200 });
  const rangeRes = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
    method: 'POST',
    headers: authHeader(adminToken),
  }), env);
  const rangeJson = await rangeRes.json();
  assert.equal(rangeJson.refreshed, false);
  assert.equal(rangeJson.fallbackUsed, true);
  assert.equal(rangeJson.pricing.defaultRateVndPerKwh, 3200);

  // 5. Prime cache, then valid refresh updates D1 and purges Edge Cache
  await worker.fetch(new Request(`${API_ORIGIN}/api/power/pricing`), env);
  assert.ok(cache.store.has(CANONICAL_PRICING_CACHE_URL));

  globalThis.fetch = async (_url, init) => {
    assert.equal(init.redirect, 'manual');
    return new Response(JSON.stringify({ rateVndPerKwh: 3450 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const okRes = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
    method: 'POST',
    headers: authHeader(adminToken),
  }), env);
  const okJson = await okRes.json();
  assert.equal(okJson.refreshed, true);
  assert.equal(okJson.fallbackUsed, false);
  assert.equal(okJson.pricing.defaultRateVndPerKwh, 3450);
  assert.ok(okJson.pricing.lastRefreshedAt);
  assert.equal(cache.store.has(CANONICAL_PRICING_CACHE_URL), false);

  // 6. Scheduled cron skips when recently refreshed, refreshes when stale > 24h
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls++;
    return new Response(JSON.stringify({ price: 3550 }), { status: 200 });
  };
  await worker.scheduled({}, env, undefined);
  assert.equal(fetchCalls, 0);

  // Make lastRefreshedAt stale (> 25h ago)
  const staleIso = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  await d1.prepare('UPDATE app_config SET value_json = ? WHERE key = ?')
    .bind(
      JSON.stringify({
        defaultRateVndPerKwh: 3450,
        currency: 'VND',
        sourceLabel: 'EVN Test',
        sourceUrl: 'https://tariff.example.com/api.json',
        autoRefreshEnabled: true,
        lastRefreshedAt: staleIso,
      }),
      'electricity_pricing'
    )
    .run();

  await worker.scheduled({}, env, undefined);
  assert.equal(fetchCalls, 1);
  const cronAfter = await worker.fetch(new Request(`${API_ORIGIN}/api/power/pricing`), env);
  assert.equal((await cronAfter.json()).defaultRateVndPerKwh, 3550);
});

test('monitor wattage cache enforces auth, rate limits, INSERT OR IGNORE, Edge Cache purge, and admin overrides', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  makeAdminEnv(env);
  const cache = installMockEdgeCache(t);

  const user1Token = await createTestSessionToken({ uid: 'user-1', email: 'u1@example.com' }, env.SESSION_SECRET);
  const user2Token = await createTestSessionToken({ uid: 'user-2', email: 'u2@example.com' }, env.SESSION_SECRET);
  const adminToken = await createTestSessionToken({ uid: 'admin-1', email: 'admin@example.com' }, env.SESSION_SECRET);

  // 1. Invalid monitorKey -> 400
  const invalidGet = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/ab`), env);
  assert.equal(invalidGet.status, 400);

  // 2. Miss on GET /api/monitors/DELA1B2 -> 200 { found: false } with max-age=3600 cached
  const missGet = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/DELA1B2`), env);
  assert.equal(missGet.status, 200);
  assert.equal(missGet.headers.get('Cache-Control'), 'public, max-age=3600');
  assert.deepEqual(await missGet.json(), { found: false, monitorKey: 'DELA1B2' });
  assert.ok(cache.store.has(canonicalMonitorCacheUrl('DELA1B2')));

  // 3. Unauthenticated POST /api/monitors/cache -> 401
  const unauthPost = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/cache`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ monitorKey: 'DELA1B2', ratedWatts: 28 }),
  }), env);
  assert.equal(unauthPost.status, 401);

  // 4. Rate limit on POST /api/monitors/cache -> 429
  const limitedEnv = {
    ...env,
    EXPENSIVE_RATE_LIMITER: { limit: async ({ key }) => ({ success: key !== 'monitors-cache:user-1' }) },
  };
  const rateRes = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/cache`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(user1Token) },
    body: JSON.stringify({ monitorKey: 'DELA1B2', ratedWatts: 28 }),
  }), limitedEnv);
  assert.equal(rateRes.status, 429);

  // 5. Bounds check -> 400
  for (const badPayload of [
    { monitorKey: 'DELA1B2', ratedWatts: 2 },
    { monitorKey: 'DELA1B2', ratedWatts: 501 },
    { monitorKey: 'DELA1B2', ratedWatts: 28, diagonalInches: 4 },
    { monitorKey: 'DELA1B2', ratedWatts: 28, diagonalInches: 121 },
    { monitorKey: 'X', ratedWatts: 28 },
  ]) {
    const badRes = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(user1Token) },
      body: JSON.stringify(badPayload),
    }), env);
    assert.equal(badRes.status, 400);
  }

  // 6. First user insert succeeds (201), strips 'admin' source to 'heuristic', purges negative cache
  const createRes = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/cache`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(user1Token) },
    body: JSON.stringify({
      monitorKey: 'DELA1B2',
      manufacturer: 'DEL',
      modelName: 'Dell U2723QE',
      diagonalInches: 27,
      widthPx: 3840,
      heightPx: 2160,
      refreshHz: 60,
      ratedWatts: 34.5,
      source: 'admin', // attempted privilege escalation must be forced to heuristic
    }),
  }), env);
  assert.equal(createRes.status, 201);
  const createJson = await createRes.json();
  assert.equal(createJson.cached, true);
  assert.equal(createJson.source, 'heuristic');
  assert.equal(cache.store.has(canonicalMonitorCacheUrl('DELA1B2')), false);

  // 7. Second user cannot overwrite existing row (INSERT OR IGNORE -> 200 alreadyExists: true)
  const overwriteAttempt = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/cache`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(user2Token) },
    body: JSON.stringify({
      monitorKey: 'DELA1B2',
      ratedWatts: 199,
      source: 'preset',
    }),
  }), env);
  assert.equal(overwriteAttempt.status, 200);
  assert.deepEqual(await overwriteAttempt.json(), {
    cached: false,
    alreadyExists: true,
    monitorKey: 'DELA1B2',
  });

  // 8. GET /api/monitors/DELA1B2 returns original 34.5W with max-age=86400
  const hitGet = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/DELA1B2`), env);
  assert.equal(hitGet.status, 200);
  assert.equal(hitGet.headers.get('Cache-Control'), 'public, max-age=86400');
  const hitJson = await hitGet.json();
  assert.equal(hitJson.found, true);
  assert.equal(hitJson.monitor.ratedWatts, 34.5);
  assert.equal(hitJson.monitor.source, 'heuristic');
  assert.ok(cache.store.has(canonicalMonitorCacheUrl('DELA1B2')));

  // 9. Admin GET /api/admin/monitors enforces auth and bounds LIMIT <= 100
  const nonAdminList = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/monitors`, {
    headers: authHeader(user1Token),
  }), env);
  assert.equal(nonAdminList.status, 403);

  const adminList = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/monitors?limit=999&offset=0`, {
    headers: authHeader(adminToken),
  }), env);
  assert.equal(adminList.status, 200);
  const adminListJson = await adminList.json();
  assert.equal(adminListJson.limit, 100);
  assert.equal(adminListJson.total, 1);
  assert.equal(adminListJson.monitors[0].monitorKey, 'DELA1B2');

  // 10. Admin PUT /api/admin/monitors/DELA1B2 overwrites with source='admin' and purges Edge Cache
  const adminPut = await worker.fetch(new Request(`${ADMIN_ORIGIN}/api/admin/monitors/DELA1B2`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
    body: JSON.stringify({ ratedWatts: 29.5 }),
  }), env);
  assert.equal(adminPut.status, 200);
  const adminPutJson = await adminPut.json();
  assert.equal(adminPutJson.monitor.ratedWatts, 29.5);
  assert.equal(adminPutJson.monitor.source, 'admin');
  assert.equal(cache.store.has(canonicalMonitorCacheUrl('DELA1B2')), false);

  const afterAdminGet = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/DELA1B2`), env);
  assert.equal((await afterAdminGet.json()).monitor.ratedWatts, 29.5);
});
