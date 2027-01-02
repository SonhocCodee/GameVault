import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.ts';
import { fetchCloudflareMetrics, FREE_TIER_LIMITS } from '../worker/src/routes/server-status.ts';
import {
  createTestWorkerEnv,
  createTestSessionToken,
  authHeader,
} from './test-helpers-cloudflare.js';
import { MOCK_GOOGLE_CLIENT_ID, MOCK_SESSION_SECRET } from './test-helpers-storage.js';

describe('Worker Admin Server Status Test Suite', () => {
  let env;
  let d1;

  beforeEach(async () => {
    const testEnv = await createTestWorkerEnv({
      sessionSecret: MOCK_SESSION_SECRET,
      googleClientId: MOCK_GOOGLE_CLIENT_ID,
      env: { ADMIN_EMAILS: 'admin@gamevault.test' },
    });
    env = testEnv.env;
    d1 = testEnv.d1;
  });

  test('Rejects unauthenticated requests to /api/admin/server-status with 401', async () => {
    const res = await worker.fetch(new Request('http://localhost/api/admin/server-status'), env);
    assert.equal(res.status, 401);
  });

  test('Rejects non-admin users with 403', async () => {
    const token = await createTestSessionToken(
      { uid: 'user_regular', email: 'player@gamevault.test', displayName: 'Player' },
      env.SESSION_SECRET
    );
    const res = await worker.fetch(
      new Request('http://localhost/api/admin/server-status', {
        headers: authHeader(token),
      }),
      env
    );
    assert.equal(res.status, 403);
  });

  test('Returns live D1 health, limits, activity24h, and table stats for Admin without CF token', async () => {
    await d1
      .prepare(
        `INSERT INTO users (uid, email, display_name, is_online, last_active_at)
         VALUES (?, ?, ?, 1, datetime('now'))`
      )
      .bind('admin_1', 'admin@gamevault.test', 'Admin User')
      .run();
    await d1
      .prepare(
        `INSERT INTO user_library (uid, game_key, title, status, playtime_minutes, is_deleted, server_updated_at)
         VALUES (?, ?, ?, 'playing', 120, 0, datetime('now'))`
      )
      .bind('admin_1', '1245620', 'Elden Ring')
      .run();

    const token = await createTestSessionToken(
      { uid: 'admin_1', email: 'admin@gamevault.test', displayName: 'Admin User' },
      env.SESSION_SECRET
    );

    const res = await worker.fetch(
      new Request('http://localhost/api/admin/server-status', {
        headers: authHeader(token),
      }),
      env
    );

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.health.ok, true);
    assert.equal(data.limits.d1RowsReadDaily, FREE_TIER_LIMITS.d1RowsReadDaily);
    assert.equal(data.limits.d1RowsWrittenDaily, FREE_TIER_LIMITS.d1RowsWrittenDaily);
    assert.equal(data.limits.workerRequestsDaily, FREE_TIER_LIMITS.workerRequestsDaily);
    assert.equal(data.limits.workerCpuMs, FREE_TIER_LIMITS.workerCpuMs);
    assert.equal(data.activity24h.usersTotal, 1);
    assert.equal(data.activity24h.usersOnlineNow, 1);
    assert.equal(data.activity24h.libraryUpdated24h, 1);
    assert.ok(Array.isArray(data.tables) && data.tables.length >= 10);
    const libTable = data.tables.find((t) => t.name === 'user_library');
    assert.equal(libTable?.rows, 1);
    assert.equal(data.cloudflare.configured, false);
    assert.equal(data.health.accountStorage, null);
    assert.equal(data.cloudflare.tokenSource, 'none');
    assert.equal(data.cloudflare.quotaToday, null);
  });

  test('live status avoids scans and protected snapshots avoid repeated reads', async t => {
    const cache = new Map();
    const previous = globalThis.caches;
    globalThis.caches = { open: async () => ({
      match: async k => cache.get(k)?.clone(),
      put: async (k, v) => cache.set(k, v),
    }) };
    t.after(() => { if (previous) globalThis.caches = previous; else delete globalThis.caches; });
    const token = await createTestSessionToken({ uid: 'a', email: 'admin@gamevault.test' }, env.SESSION_SECRET);
    const url = 'https://example.com/api/admin/server-status?scope=';
    const call = async scope => {
      const res = await worker.fetch(new Request(url + scope, { headers: authHeader(token) }), env);
      assert.equal(res.status, 200);
      return res.json();
    };
    const sql = [];
    const prepare = env.DB.prepare.bind(env.DB);
    env.DB.prepare = q => { sql.push(q); return prepare(q); };
    const session = await worker.fetch(new Request('https://example.com/api/admin/me?summary=auth', {
      headers: authHeader(token),
    }), env);
    assert.equal(session.status, 200);
    assert.equal((await session.json()).isAdmin, true);
    assert.ok(!sql.some(q => /admin_daily_active_stats|admin_user_growth|game_covers/.test(q)));
    const overview = await call('overview');
    assert.equal(overview.tables, undefined);
    assert.equal(overview.online, 0);
    assert.equal(sql.filter(q => /is_online/.test(q)).length, 1);
    assert.ok(!sql.some(q => /user_sessions|user_library|game_covers|image_store/.test(q)));
    sql.length = 0;
    await call('ping');
    await call('overview');
    assert.equal(sql.filter(q => /is_online/.test(q)).length, 0);
    const details = await call('details');
    assert.equal(details.cached, false);
    assert.ok(details.tables.length > 0);
    assert.ok(sql.some(q => /user_sessions/.test(q)));
    assert.ok(!sql.some(q => /image_store|community_images/.test(q)));
    sql.length = 0;
    const cached = await call('details');
    assert.equal(cached.cached, true);
    assert.equal(cached.health.queryRowsRead, 0);
    assert.ok(!sql.some(q => /user_sessions/.test(q)));
    const storage = await call('storage');
    assert.equal(storage.cached, false);
    assert.ok(storage.databases.length > 0);
    assert.equal(storage.activity24h, undefined);
    assert.ok(sql.some(q => /image_store/.test(q)));
    assert.ok(!sql.some(q => /user_sessions|user_library|game_covers/.test(q)));
    assert.equal((await call('storage')).cached, true);
    assert.equal((await worker.fetch(new Request(url + 'details'), env)).status, 401);
  });

  test('Redirects /status to /admin/?tab=status', async () => {
    env.ASSETS = {
      fetch: async () => new Response('ok'),
    };
    const res = await worker.fetch(new Request('https://example.com/status'), env);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('Location'), 'https://example.com/admin/?tab=status');
  });

  test('X-CF-Token header is ignored and only env.CF_API_TOKEN is used', async (t) => {
    env.CF_API_TOKEN = 'existing-server-token';
    env.CHAT_DB = env.DB;
    env.CHAT_IMAGE_DB = env.DB;
    env.CF_D1_ID = 'primary';
    const authorizations = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      authorizations.push(new Headers(init.headers).get('Authorization'));
      if (String(url).includes('/d1/database?')) {
        return Response.json({ success: true, result_info: { total_count: 4 }, result: [
          { uuid: 'primary', file_size: 100 },
          { uuid: 'chat', file_size: 200 },
          { uuid: 'chat-2', file_size: 50 },
          { uuid: 'other-project', file_size: 300 },
        ] });
      }
      return Response.json(String(url).includes('/d1/database/')
        ? { success: true, result: { name: 'db' } }
        : { data: { viewer: { accounts: [{ d124h: [], d1Today: [], workerToday: [], worker24h: [] }] } } });
    });
    const session = await createTestSessionToken(
      { uid: 'admin_1', email: 'admin@gamevault.test', displayName: 'Admin' }, env.SESSION_SECRET);

    // Even when X-CF-Token is supplied, only the server secret is used
    authorizations.length = 0;
    const res = await worker.fetch(new Request('http://localhost/api/admin/server-status', {
      headers: { ...authHeader(session), 'X-CF-Token': 'candidate-read-only-token' },
    }), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.cloudflare.tokenSource, 'secret');
    assert.deepEqual(authorizations, Array(3).fill('Bearer existing-server-token'));
    assert.deepEqual(data.health.accountStorage, { count: 4, bytes: 650 });
    const chatDb = data.databases.find(db => db.binding === 'CHAT_DB');
    assert.equal(chatDb.role, 'chat');
    assert.equal(chatDb.name, 'game-vault-chat');
    assert.equal(chatDb.activeForWrites, true);
    const chatImageDb = data.databases.find(db => db.binding === 'CHAT_IMAGE_DB');
    assert.equal(chatImageDb.role, 'chat');
    assert.equal(chatImageDb.name, 'game-vault-chat-2');
    assert.equal(chatImageDb.activeForWrites, true);
    assert.equal(data.databases.some(db => db.binding === 'CHAT_DB_2' || db.binding === 'CHAT_DB_3'), false);
    assert.equal(JSON.stringify(data).includes('other-project'), false);
    assert.equal(JSON.stringify(data).includes('existing-server-token'), false);
    assert.equal(JSON.stringify(data).includes('candidate-read-only-token'), false);

    // Without env.CF_API_TOKEN, X-CF-Token must not enable Cloudflare metrics
    delete env.CF_API_TOKEN;
    authorizations.length = 0;
    const resNone = await worker.fetch(new Request('http://localhost/api/admin/server-status', {
      headers: { ...authHeader(session), 'X-CF-Token': 'candidate-read-only-token' },
    }), env);
    assert.equal(resNone.status, 200);
    const dataNone = await resNone.json();
    assert.equal(dataNone.cloudflare.tokenSource, 'none');
    assert.equal(dataNone.cloudflare.configured, false);
    assert.deepEqual(authorizations, []);
  });

  test('fetchCloudflareMetrics uses Analytics for D1 and account-wide UTC daily quotas without leaking token', async () => {
    const fixedNow = new Date('2026-11-30T12:00:00Z');
    const secretToken = 'cf_super_secret_token_do_not_leak';

    let analyticsRequest;
    const mockFetch = async (url, init) => {
      if (String(url).includes('/d1/database/')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: {
              name: 'game-vault-d1',
              uuid: 'db-uuid',
              num_tables: 30,
              running_in_region: 'APAC',
              file_size: 35_000_000,
            },
          }),
          { status: 200 }
        );
      }

      analyticsRequest = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          data: {
            viewer: {
              accounts: [
                {
                  d124h: [
                    { sum: { readQueries: 3500, writeQueries: 600, rowsRead: 850_000, rowsWritten: 1500 } },
                  ],
                  d1Today: [
                    { sum: { readQueries: 4000, writeQueries: 700, rowsRead: 900_000, rowsWritten: 2000 } },
                    { sum: { readQueries: 1000, writeQueries: 100, rowsRead: 100_000, rowsWritten: 500 } },
                  ],
                  workerToday: [{ sum: { requests: 2000 } }],
                  recent: [{ sum: { requests: 50, errors: 1 }, quantiles: { cpuTimeP50: 2050, cpuTimeP99: 12340 } }],
                  worker24h: [
                    { sum: { requests: 1200, errors: 3, subrequests: 40 }, quantiles: { cpuTimeP50: 1500, cpuTimeP99: 4200 } },
                  ],
                  worker7d: [
                    { dimensions: { date: '2026-11-29' }, sum: { requests: 900, errors: 1, subrequests: 20 }, quantiles: { cpuTimeP50: 1200, cpuTimeP99: 3800 } },
                    { dimensions: { date: '2026-11-30' }, sum: { requests: 1200, errors: 3, subrequests: 40 }, quantiles: { cpuTimeP50: 1500, cpuTimeP99: 4200 } },
                  ],
                  d17d: [
                    { dimensions: { date: '2026-11-29' }, sum: { readQueries: 2000, writeQueries: 400, rowsRead: 420_000, rowsWritten: 950 } },
                    { dimensions: { date: '2026-11-30' }, sum: { readQueries: 3500, writeQueries: 600, rowsRead: 850_000, rowsWritten: 1500 } },
                  ],
                },
              ],
            },
          },
        }),
        { status: 200 }
      );
    };

    const metrics = await fetchCloudflareMetrics(
      secretToken,
      'secret',
      'acc-123',
      'db-uuid',
      'game-vault-worker',
      mockFetch,
      fixedNow
    );

    assert.equal(metrics.configured, true);
    assert.equal(metrics.tokenSource, 'secret');
    assert.equal(metrics.d1?.rowsRead24h, 850_000);
    assert.equal(metrics.d1?.rowsWritten24h, 1500);
    assert.equal(metrics.d1?.databaseSizeBytes, 35_000_000);
    assert.deepEqual(metrics.quotaToday, {
      dateUtc: '2026-11-30',
      resetsAt: '2026-12-01T00:00:00.000Z',
      d1: { readQueries: 5000, writeQueries: 800, rowsRead: 1_000_000, rowsWritten: 2500 },
      workerRequests: 2000,
      d1Error: null,
      workerError: null,
    });
    assert.equal(analyticsRequest.variables.sinceToday, '2026-11-30T00:00:00Z');
    assert.equal(analyticsRequest.variables.since24h, '2026-11-29T12:00:00.000Z');
    for (const [alias, since] of [
      ['d1Today', 'sinceToday'], ['workerToday', 'sinceToday'],
      ['worker24h', 'since24h'], ['worker7d', 'since7d'],
    ]) {
      const queryPart = analyticsRequest.query.split(`${alias}:`)[1].split('sum {')[0];
      assert.ok(queryPart.includes(`datetime_geq: $${since}`), alias);
      assert.doesNotMatch(queryPart, /databaseId|scriptName/);
    }
    assert.match(analyticsRequest.query.split('recent: workersInvocationsAdaptive')[1].split('sum {')[0], /scriptName: \$scriptName/);
    assert.equal(metrics.worker?.requests24h, 1200);
    assert.equal(metrics.worker?.errors24h, 3);
    assert.equal(metrics.worker?.cpuTimeP50Ms, 1.5);
    assert.equal(metrics.worker?.cpuTimeP99Ms, 4.2);
    assert.deepEqual(metrics.recent, { requests: 50, errors: 1, p50: 2.05, p99: 12.34 });
    assert.equal(metrics.daily7d.length, 7);
    assert.equal(metrics.daily7d[5].date, '2026-11-29');
    assert.equal(metrics.daily7d[5].rowsRead, 420_000);
    assert.equal(metrics.daily7d[6].date, '2026-11-30');
    assert.equal(metrics.daily7d[6].requests, 1200);
    assert.equal(JSON.stringify(metrics).includes(secretToken), false);
  });

  test('Empty Analytics arrays mean zero usage, while missing datasets remain unavailable', async () => {
    for (const [account, expectedD1, expectedRequests] of [
      [{ d1Today: [], workerToday: [] }, { readQueries: 0, writeQueries: 0, rowsRead: 0, rowsWritten: 0 }, 0],
      [{}, null, null],
      [{ d1Today: [{ sum: { rowsRead: null } }], workerToday: [{ sum: {} }] }, null, null],
    ]) {
      const metrics = await fetchCloudflareMetrics('test-token', 'secret', 'acc', 'db', 'worker', async (url) =>
        new Response(JSON.stringify(String(url).includes('/d1/database/')
          ? { success: true, result: { name: 'db' } }
          : { data: { viewer: { accounts: [account] } } }), { status: 200 }),
        new Date('2026-12-01T00:00:01Z'));
      assert.deepEqual(metrics.quotaToday.d1, expectedD1);
      assert.equal(metrics.quotaToday.workerRequests, expectedRequests);
      assert.equal(Boolean(metrics.quotaToday.d1Error), expectedD1 === null);
      assert.equal(Boolean(metrics.quotaToday.workerError), expectedRequests === null);
      assert.equal(metrics.d1, null);
    }
  });

  test('Rejected Cloudflare credentials report an error instead of zero usage', async () => {
    const metrics = await fetchCloudflareMetrics('invalid-token', 'secret', 'acc', 'db', 'worker', async () =>
      new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), { status: 401 }));
    assert.equal(metrics.d1, null);
    assert.equal(metrics.worker, null);
    assert.equal(metrics.quotaToday.d1, null);
    assert.equal(metrics.quotaToday.workerRequests, null);
    assert.match(metrics.d1Error, /Authentication error/);
    assert.match(metrics.quotaToday.d1Error, /Authentication error/);
    assert.equal(JSON.stringify(metrics).includes('invalid-token'), false);
  });

  test('Partial Analytics results preserve available quota counts and show the other error', async () => {
    const metrics = await fetchCloudflareMetrics('test-token', 'secret', 'acc', 'db', 'worker', async (url) =>
      new Response(JSON.stringify(String(url).includes('/d1/database/')
        ? { success: false, errors: [{ message: 'D1 metadata unavailable' }] }
        : { data: { viewer: { accounts: [{ workerToday: [{ sum: { requests: 123 } }] }] } }, errors: [{ message: 'D1 Analytics denied' }] }), { status: 200 }));
    assert.equal(metrics.d1, null);
    assert.equal(metrics.quotaToday.d1, null);
    assert.equal(metrics.quotaToday.workerRequests, 123);
    assert.equal(metrics.quotaToday.workerError, null);
    assert.match(metrics.quotaToday.d1Error, /D1 Analytics denied/);
  });
});
