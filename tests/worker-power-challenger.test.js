import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.ts';
import {
  CANONICAL_PRICING_CACHE_URL,
  canonicalMonitorCacheUrl,
  isAllowedTariffSourceUrl,
} from '../worker/src/routes/power.ts';
import {
  authHeader,
  createTestSessionToken,
  createTestWorkerEnv,
} from './test-helpers-cloudflare.js';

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

function createMockExecutionCtx() {
  const pending = [];
  return {
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    async flush() {
      await Promise.allSettled(pending);
    },
  };
}

test('SSRF bypass attempts on PUT /api/admin/power/pricing and POST /api/admin/power/pricing/refresh are rejected or safely fall back', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ADMIN_EMAILS = 'admin@example.com';
  installMockEdgeCache(t);

  const adminToken = await createTestSessionToken(
    { uid: 'admin-ssrf', email: 'admin@example.com' },
    env.SESSION_SECRET
  );

  // Seed valid sourceUrl first so refresh fallback assertions verify the prior rate is preserved
  const seedRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
      body: JSON.stringify({
        defaultRateVndPerKwh: 3150,
        sourceLabel: 'EVN Baseline',
        sourceUrl: 'https://tariff.example.com/baseline.json',
        autoRefreshEnabled: false,
      }),
    }),
    env
  );
  assert.equal(seedRes.status, 200);

  const ssrfUrls = [
    'http://tariff.example.com/rate.json',
    'https://127.0.0.1/rate.json',
    'https://127.0.0.1./rate.json',
    'https://127.1/rate.json',
    'https://0177.0.0.1/rate.json',
    'https://0x7f000001/rate.json',
    'https://2130706433/rate.json',
    'https://0.0.0.0/rate.json',
    'https://10.0.0.1/rate.json',
    'https://172.16.0.1/rate.json',
    'https://192.168.1.1/rate.json',
    'https://100.64.0.1/rate.json',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/rate.json',
    'https://[0:0:0:0:0:0:0:1]/rate.json',
    'https://[::]/rate.json',
    'https://[::ffff:127.0.0.1]/rate.json',
    'https://[::ffff:0:127.0.0.1]/rate.json',
    'https://[0:0:0:0:0:ffff:127.0.0.1]/rate.json',
    'https://[::ffff:169.254.169.254]/latest/meta-data',
    'https://[fe80::1]/rate.json',
    'https://[fd00::1]/rate.json',
    'https://localhost/rate.json',
    'https://sub.localhost/rate.json',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://printer.local/rate.json',
    'https://user:pass@example.com/rate.json',
    'https://user@example.com/rate.json',
    'https://example.com:8443/rate.json',
    'https://example.com:80/rate.json',
    'ftp://example.com/rate.json',
    'file:///etc/passwd',
  ];

  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('fetch should never be called for disallowed SSRF URLs');
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  for (const url of ssrfUrls) {
    assert.equal(isAllowedTariffSourceUrl(url), false, `Expected SSRF URL to be rejected: ${url}`);

    const putRes = await worker.fetch(
      new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
        body: JSON.stringify({ defaultRateVndPerKwh: 3500, sourceUrl: url }),
      }),
      env
    );
    assert.equal(putRes.status, 400, `Expected PUT 400 for SSRF URL: ${url}`);

    const refreshRes = await worker.fetch(
      new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
        body: JSON.stringify({ sourceUrl: url }),
      }),
      env
    );
    assert.equal(refreshRes.status, 200, `Expected POST refresh safe fallback 200 for ${url}`);
    const refreshJson = await refreshRes.json();
    assert.equal(refreshJson.refreshed, false);
    assert.equal(refreshJson.fallbackUsed, true);
    assert.equal(refreshJson.pricing.defaultRateVndPerKwh, 3150);
  }
  assert.equal(fetchCalled, false);

  // Verify default HTTPS :443 is permitted by validator
  assert.equal(isAllowedTariffSourceUrl('https://example.com:443/rate.json'), true);

  // Verify 302 redirect to 127.0.0.1 is rejected and falls back cleanly
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.redirect, 'manual');
    return new Response('', {
      status: 302,
      headers: { Location: 'https://127.0.0.1/internal-tariff' },
    });
  };
  const redirectRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
      method: 'POST',
      headers: authHeader(adminToken),
    }),
    env
  );
  assert.equal(redirectRes.status, 200);
  const redirectJson = await redirectRes.json();
  assert.equal(redirectJson.refreshed, false);
  assert.equal(redirectJson.fallbackUsed, true);
  assert.equal(redirectJson.pricing.defaultRateVndPerKwh, 3150);

  // Verify oversized (>64KB) streaming response WITHOUT Content-Length header aborts & falls back
  globalThis.fetch = async () => {
    const stream = new ReadableStream({
      start(controller) {
        const chunk = new Uint8Array(16 * 1024).fill(0x78);
        for (let i = 0; i < 5; i++) {
          controller.enqueue(chunk); // 80KB total
        }
        controller.close();
      },
    });
    return new Response(stream, { status: 200 });
  };
  const streamBigRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
      method: 'POST',
      headers: authHeader(adminToken),
    }),
    env
  );
  assert.equal(streamBigRes.status, 200);
  const streamBigJson = await streamBigRes.json();
  assert.equal(streamBigJson.refreshed, false);
  assert.equal(streamBigJson.fallbackUsed, true);
  assert.equal(streamBigJson.pricing.defaultRateVndPerKwh, 3150);

  // Verify spoofed small Content-Length with >64KB actual stream still aborts & falls back
  globalThis.fetch = async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(65 * 1024).fill(0x31));
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Length': '10' },
    });
  };
  const spoofedRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
      method: 'POST',
      headers: authHeader(adminToken),
    }),
    env
  );
  assert.equal((await spoofedRes.json()).fallbackUsed, true);

  // Verify malformed, invalid-UTF8, and out-of-range JSON tariffs fall back safely
  const badPayloads = [
    new TextEncoder().encode('{invalid-json'),
    new TextEncoder().encode(''),
    new TextEncoder().encode('[]'),
    new TextEncoder().encode('{}'),
    new TextEncoder().encode(JSON.stringify({ rate: 99 })),
    new TextEncoder().encode(JSON.stringify({ rate: 50001 })),
    new TextEncoder().encode(JSON.stringify({ rate: -3000 })),
    new TextEncoder().encode(JSON.stringify({ rate: 'NaN' })),
    new TextEncoder().encode(JSON.stringify({ rate: null })),
    new TextEncoder().encode(JSON.stringify({ defaultRateVndPerKwh: 'not-a-number' })),
    new Uint8Array([0xff, 0xfe, 0xfd]), // Invalid UTF-8
  ];

  for (const payload of badPayloads) {
    globalThis.fetch = async () => new Response(payload, { status: 200 });
    const badRes = await worker.fetch(
      new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
        method: 'POST',
        headers: authHeader(adminToken),
      }),
      env
    );
    assert.equal(badRes.status, 200);
    const badJson = await badRes.json();
    assert.equal(badJson.refreshed, false);
    assert.equal(badJson.fallbackUsed, true);
    assert.equal(badJson.pricing.defaultRateVndPerKwh, 3150);
  }

  // Verify >4KB request body on PUT /api/admin/power/pricing is rejected with 413
  const hugePutRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
      body: JSON.stringify({ defaultRateVndPerKwh: 3200, sourceLabel: 'A'.repeat(5000) }),
    }),
    env
  );
  assert.equal(hugePutRes.status, 413);
});

test('Monitor cache integrity, privilege escalation prevention, key sanitization, and numeric bounds', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ADMIN_EMAILS = 'admin@example.com';
  installMockEdgeCache(t);

  const user1Token = await createTestSessionToken({ uid: 'u1', email: 'u1@example.com' }, env.SESSION_SECRET);
  const user2Token = await createTestSessionToken({ uid: 'u2', email: 'u2@example.com' }, env.SESSION_SECRET);

  // 1. Regular user attempting source: 'admin' is downgraded to 'heuristic'
  const escalateRes = await worker.fetch(
    new Request(`${API_ORIGIN}/api/monitors/cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(user1Token) },
      body: JSON.stringify({
        monitorKey: 'DELA1B2',
        manufacturer: 'DEL',
        modelName: 'Dell U2723QE',
        ratedWatts: 34.5,
        source: 'admin',
      }),
    }),
    env
  );
  assert.equal(escalateRes.status, 201);
  const escalateJson = await escalateRes.json();
  assert.equal(escalateJson.source, 'heuristic');

  const storedRow = await d1
    .prepare('SELECT rated_watts, source FROM monitor_wattage_cache WHERE monitor_key = ?')
    .bind('DELA1B2')
    .first();
  assert.equal(storedRow.source, 'heuristic');
  assert.equal(storedRow.rated_watts, 34.5);

  // 2. Attempting to overwrite existing monitor_key (exact or lowercase variant) fails to overwrite
  for (const attemptKey of ['DELA1B2', 'dela1b2', '  dela1b2  ']) {
    const overwriteRes = await worker.fetch(
      new Request(`${API_ORIGIN}/api/monitors/cache`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(user2Token) },
        body: JSON.stringify({
          monitorKey: attemptKey,
          ratedWatts: 250,
          source: 'preset',
        }),
      }),
      env
    );
    assert.equal(overwriteRes.status, 200);
    const overwriteJson = await overwriteRes.json();
    assert.equal(overwriteJson.cached, false);
    assert.equal(overwriteJson.alreadyExists, true);
    assert.equal(overwriteJson.monitorKey, 'DELA1B2');
  }

  const afterOverwriteRow = await d1
    .prepare('SELECT rated_watts, source FROM monitor_wattage_cache WHERE monitor_key = ?')
    .bind('DELA1B2')
    .first();
  assert.equal(afterOverwriteRow.rated_watts, 34.5);
  assert.equal(afterOverwriteRow.source, 'heuristic');

  // 3. Path traversal / SQLi / invalid monitorKey rejected on POST & GET
  const badMonitorKeys = [
    '../etc/passwd',
    '..\\windows\\win.ini',
    "DELA1B2'; DROP TABLE monitor_wattage_cache;--",
    'DEL A1B2',
    'DEL/A1B2',
    'AB',
    'A'.repeat(33),
    '',
    'DELA1B2\x00',
  ];
  for (const badKey of badMonitorKeys) {
    const postBadKey = await worker.fetch(
      new Request(`${API_ORIGIN}/api/monitors/cache`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(user1Token) },
        body: JSON.stringify({ monitorKey: badKey, ratedWatts: 25 }),
      }),
      env
    );
    assert.equal(postBadKey.status, 400, `Expected POST 400 for key: ${JSON.stringify(badKey)}`);

    if (badKey.length > 0) {
      const getBadKey = await worker.fetch(
        new Request(`${API_ORIGIN}/api/monitors/${encodeURIComponent(badKey)}`),
        env
      );
      assert.equal(getBadKey.status, 400, `Expected GET 400 for key: ${JSON.stringify(badKey)}`);
    }
  }

  // Verify table still intact after SQLi attempts
  const tableCheck = await d1.prepare('SELECT COUNT(*) AS cnt FROM monitor_wattage_cache').first();
  assert.equal(tableCheck.cnt, 1);

  // 4. Out-of-bounds ratedWatts (2.9, 501, NaN -> null in JSON, -1, 'NaN')
  const badRatedPayloads = [
    JSON.stringify({ monitorKey: 'TEST001', ratedWatts: 2.9 }),
    JSON.stringify({ monitorKey: 'TEST001', ratedWatts: 501 }),
    JSON.stringify({ monitorKey: 'TEST001', ratedWatts: NaN }),
    '{"monitorKey":"TEST001","ratedWatts":"NaN"}',
    JSON.stringify({ monitorKey: 'TEST001', ratedWatts: -5 }),
    JSON.stringify({ monitorKey: 'TEST001', ratedWatts: '30' }),
  ];
  for (const rawPayload of badRatedPayloads) {
    const res = await worker.fetch(
      new Request(`${API_ORIGIN}/api/monitors/cache`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(user1Token) },
        body: rawPayload,
      }),
      env
    );
    assert.equal(res.status, 400, `Expected 400 for ratedWatts payload: ${rawPayload}`);
  }

  // Verify exact min (3) and max (500) ratedWatts boundaries succeed
  const minBoundary = await worker.fetch(
    new Request(`${API_ORIGIN}/api/monitors/cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(user1Token) },
      body: JSON.stringify({ monitorKey: 'MINW003', ratedWatts: 3 }),
    }),
    env
  );
  assert.equal(minBoundary.status, 201);

  const maxBoundary = await worker.fetch(
    new Request(`${API_ORIGIN}/api/monitors/cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(user1Token) },
      body: JSON.stringify({ monitorKey: 'MAXW500', ratedWatts: 500 }),
    }),
    env
  );
  assert.equal(maxBoundary.status, 201);

  // Verify SQLite CHECK constraint enforces bounds at DB layer too
  await assert.rejects(
    () =>
      d1
        .prepare(
          `INSERT INTO monitor_wattage_cache (monitor_key, rated_watts, source) VALUES ('BADDB01', 2.9, 'heuristic')`
        )
        .run(),
    /CHECK constraint failed/
  );
  await assert.rejects(
    () =>
      d1
        .prepare(
          `INSERT INTO monitor_wattage_cache (monitor_key, rated_watts, source) VALUES ('BADDB02', 25, 'superuser')`
        )
        .run(),
    /CHECK constraint failed/
  );
});

test('Cross-origin Edge Cache coherence with executionCtx.waitUntil between api.gametracking.id.vn and gametracking.id.vn', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ADMIN_EMAILS = 'admin@example.com';
  const cache = installMockEdgeCache(t);

  const adminToken = await createTestSessionToken(
    { uid: 'admin-cache', email: 'admin@example.com' },
    env.SESSION_SECRET
  );

  // 1. Prime cache via GET on api.gametracking.id.vn with executionCtx.waitUntil
  const ctx1 = createMockExecutionCtx();
  const primeRes = await worker.fetch(
    new Request(`${API_ORIGIN}/api/power/pricing`, {
      headers: { Origin: API_ORIGIN },
    }),
    env,
    ctx1
  );
  await ctx1.flush();
  assert.equal(primeRes.status, 200);
  assert.equal((await primeRes.json()).defaultRateVndPerKwh, 3000);
  assert.equal(primeRes.headers.get('Access-Control-Allow-Origin'), API_ORIGIN);
  assert.ok(cache.store.has(CANONICAL_PRICING_CACHE_URL));

  // Verify cache hit on api.gametracking.id.vn avoids D1
  const origPrepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = () => assert.fail('Expected Edge Cache hit before admin update');
  const hitRes = await worker.fetch(new Request(`${API_ORIGIN}/api/power/pricing`), env);
  assert.equal(hitRes.status, 200);
  assert.equal((await hitRes.json()).defaultRateVndPerKwh, 3000);
  env.DB.prepare = origPrepare;

  // 2. Admin updates rate on gametracking.id.vn (different origin!)
  const ctx2 = createMockExecutionCtx();
  const putRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Origin: ADMIN_ORIGIN,
        ...authHeader(adminToken),
      },
      body: JSON.stringify({
        defaultRateVndPerKwh: 4250,
        sourceLabel: 'EVN Updated',
      }),
    }),
    env,
    ctx2
  );
  await ctx2.flush();
  assert.equal(putRes.status, 200);
  assert.equal(putRes.headers.get('Access-Control-Allow-Origin'), ADMIN_ORIGIN);
  assert.equal(putRes.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(cache.store.has(CANONICAL_PRICING_CACHE_URL), false);

  // 3. Next GET on api.gametracking.id.vn immediately returns 4250
  const ctx3 = createMockExecutionCtx();
  const updatedGetRes = await worker.fetch(
    new Request(`${API_ORIGIN}/api/power/pricing`),
    env,
    ctx3
  );
  await ctx3.flush();
  assert.equal(updatedGetRes.status, 200);
  const updatedJson = await updatedGetRes.json();
  assert.equal(updatedJson.defaultRateVndPerKwh, 4250);
  assert.equal(updatedJson.sourceLabel, 'EVN Updated');
  assert.ok(cache.store.has(CANONICAL_PRICING_CACHE_URL));

  // 4. Monitor cache cross-origin coherence: miss -> POST cache -> GET hit -> Admin PUT -> GET updated
  const monitorKey = 'SAM9876';
  const ctx4 = createMockExecutionCtx();
  const missRes = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/${monitorKey}`), env, ctx4);
  await ctx4.flush();
  assert.equal((await missRes.json()).found, false);
  assert.ok(cache.store.has(canonicalMonitorCacheUrl(monitorKey)));

  const userToken = await createTestSessionToken({ uid: 'u-coh', email: 'u@example.com' }, env.SESSION_SECRET);
  const postRes = await worker.fetch(
    new Request(`${API_ORIGIN}/api/monitors/cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(userToken) },
      body: JSON.stringify({ monitorKey, ratedWatts: 33 }),
    }),
    env
  );
  assert.equal(postRes.status, 201);
  assert.equal(cache.store.has(canonicalMonitorCacheUrl(monitorKey)), false);

  const ctx5 = createMockExecutionCtx();
  const hitMonRes = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/${monitorKey}`), env, ctx5);
  await ctx5.flush();
  assert.equal((await hitMonRes.json()).monitor.ratedWatts, 33);

  const adminPutMon = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/monitors/${monitorKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
      body: JSON.stringify({ ratedWatts: 41 }),
    }),
    env
  );
  assert.equal(adminPutMon.status, 200);
  assert.equal(cache.store.has(canonicalMonitorCacheUrl(monitorKey)), false);

  const finalMonRes = await worker.fetch(new Request(`${API_ORIGIN}/api/monitors/${monitorKey}`), env);
  const finalMonJson = await finalMonRes.json();
  assert.equal(finalMonJson.monitor.ratedWatts, 41);
  assert.equal(finalMonJson.monitor.source, 'admin');
});

test('Admin pagination clamp, LIKE escaping, auth 401/403, rate limit 429, and 500 redaction', async (t) => {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ADMIN_EMAILS = 'admin@example.com';

  const userToken = await createTestSessionToken({ uid: 'u-norm', email: 'user@example.com' }, env.SESSION_SECRET);
  const adminToken = await createTestSessionToken({ uid: 'admin-1', email: 'admin@example.com' }, env.SESSION_SECRET);

  // Insert 105 monitor entries directly into D1
  const stmts = [];
  for (let i = 1; i <= 105; i++) {
    const key = `MON${String(i).padStart(4, '0')}`;
    stmts.push(
      d1
        .prepare(
          `INSERT INTO monitor_wattage_cache (monitor_key, manufacturer, model_name, rated_watts, source)
           VALUES (?, 'TST', ?, ?, 'heuristic')`
        )
        .bind(key, i === 105 ? 'Special 100% Model' : `Model ${i}`, 25)
    );
  }
  await d1.batch(stmts);

  // 1. Unauthenticated 401 & non-admin 403 across all admin power/monitor routes
  const adminRoutes = [
    { method: 'GET', path: '/api/admin/monitors' },
    { method: 'PUT', path: '/api/admin/monitors/MON0001', body: { ratedWatts: 30 } },
    { method: 'GET', path: '/api/admin/power/pricing' },
    { method: 'PUT', path: '/api/admin/power/pricing', body: { defaultRateVndPerKwh: 3200 } },
    { method: 'POST', path: '/api/admin/power/pricing/refresh' },
  ];

  for (const route of adminRoutes) {
    const unauth = await worker.fetch(
      new Request(`${ADMIN_ORIGIN}${route.path}`, {
        method: route.method,
        headers: route.body ? { 'Content-Type': 'application/json' } : undefined,
        body: route.body ? JSON.stringify(route.body) : undefined,
      }),
      env
    );
    assert.equal(unauth.status, 401, `Expected 401 on ${route.method} ${route.path}`);

    const nonAdmin = await worker.fetch(
      new Request(`${ADMIN_ORIGIN}${route.path}`, {
        method: route.method,
        headers: {
          ...(route.body ? { 'Content-Type': 'application/json' } : {}),
          ...authHeader(userToken),
        },
        body: route.body ? JSON.stringify(route.body) : undefined,
      }),
      env
    );
    assert.equal(nonAdmin.status, 403, `Expected 403 on ${route.method} ${route.path}`);
  }

  // 2. GET /api/admin/monitors?limit=99999 clamps to 100
  const maxPageRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/monitors?limit=99999&offset=0`, {
      headers: authHeader(adminToken),
    }),
    env
  );
  assert.equal(maxPageRes.status, 200);
  const maxPageJson = await maxPageRes.json();
  assert.equal(maxPageJson.limit, 100);
  assert.equal(maxPageJson.offset, 0);
  assert.equal(maxPageJson.total, 105);
  assert.equal(maxPageJson.monitors.length, 100);

  // Clamps limit=0 and negative limit/offset safely
  const minPageRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/monitors?limit=0&offset=-50`, {
      headers: authHeader(adminToken),
    }),
    env
  );
  assert.equal(minPageRes.status, 200);
  const minPageJson = await minPageRes.json();
  assert.equal(minPageJson.limit, 1);
  assert.equal(minPageJson.offset, 0);
  assert.equal(minPageJson.monitors.length, 1);

  // LIKE wildcard '%' in query is escaped and matches only literal '%'
  const wildRes = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/monitors?query=${encodeURIComponent('%')}`, {
      headers: authHeader(adminToken),
    }),
    env
  );
  assert.equal(wildRes.status, 200);
  const wildJson = await wildRes.json();
  assert.equal(wildJson.total, 1);
  assert.equal(wildJson.monitors[0].monitorKey, 'MON0105');

  // 3. Rate limit 429 enforcement across API, ACCOUNT_WRITE, and EXPENSIVE limiters
  const apiLimitedEnv = {
    ...env,
    API_RATE_LIMITER: { limit: async () => ({ success: false }) },
  };
  const api429 = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/monitors`, { headers: authHeader(adminToken) }),
    apiLimitedEnv
  );
  assert.equal(api429.status, 429);
  assert.equal(api429.headers.get('Retry-After'), '60');

  const writeLimitedEnv = {
    ...env,
    ACCOUNT_WRITE_RATE_LIMITER: { limit: async () => ({ success: false }) },
  };
  const refresh429 = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/power/pricing/refresh`, {
      method: 'POST',
      headers: authHeader(adminToken),
    }),
    writeLimitedEnv
  );
  assert.equal(refresh429.status, 429);

  const monitorPut429 = await worker.fetch(
    new Request(`${ADMIN_ORIGIN}/api/admin/monitors/MON0001`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
      body: JSON.stringify({ ratedWatts: 30 }),
    }),
    writeLimitedEnv
  );
  assert.equal(monitorPut429.status, 429);

  const expensiveLimitedEnv = {
    ...env,
    EXPENSIVE_RATE_LIMITER: { limit: async () => ({ success: false }) },
  };
  const monitorCache429 = await worker.fetch(
    new Request(`${API_ORIGIN}/api/monitors/cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader(userToken) },
      body: JSON.stringify({ monitorKey: 'NEWM001', ratedWatts: 25 }),
    }),
    expensiveLimitedEnv
  );
  assert.equal(monitorCache429.status, 429);

  // 4. Verify HTTP 500 never exposes internal D1 error message
  const brokenEnv = {
    ...env,
    DB: {
      prepare() {
        throw new Error('SECRET_INTERNAL_SQLITE_DIAGNOSTIC');
      },
    },
  };
  const err500 = await worker.fetch(new Request(`${API_ORIGIN}/api/power/pricing`), brokenEnv);
  assert.equal(err500.status, 500);
  const errText = await err500.text();
  assert.equal(errText.includes('SECRET_INTERNAL_SQLITE_DIAGNOSTIC'), false);
  assert.deepEqual(JSON.parse(errText), { error: 'Internal Server Error' });
});
