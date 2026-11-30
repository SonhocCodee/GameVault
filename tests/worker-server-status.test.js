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
    assert.equal(data.cloudflare.tokenSource, 'none');
  });

  test('Redirects /status to /admin/?tab=status', async () => {
    env.ASSETS = {
      fetch: async () => new Response('ok'),
    };
    const res = await worker.fetch(new Request('https://example.com/status'), env);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('Location'), 'https://example.com/admin/?tab=status');
  });

  test('fetchCloudflareMetrics aggregates D1 REST, Worker 24h, and 7-day daily series without leaking token', async () => {
    const fixedNow = new Date('2026-11-30T12:00:00Z');
    const secretToken = 'cf_super_secret_token_do_not_leak';

    const mockFetch = async (url) => {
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
              read_queries_24h: 3500,
              write_queries_24h: 600,
              rows_read_24h: 850_000,
              rows_written_24h: 1500,
            },
          }),
          { status: 200 }
        );
      }

      return new Response(
        JSON.stringify({
          data: {
            viewer: {
              accounts: [
                {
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
    assert.equal(metrics.worker?.requests24h, 1200);
    assert.equal(metrics.worker?.errors24h, 3);
    assert.equal(metrics.worker?.cpuTimeP50Ms, 1.5);
    assert.equal(metrics.worker?.cpuTimeP99Ms, 4.2);
    assert.equal(metrics.daily7d.length, 7);
    assert.equal(metrics.daily7d[5].date, '2026-11-29');
    assert.equal(metrics.daily7d[5].rowsRead, 420_000);
    assert.equal(metrics.daily7d[6].date, '2026-11-30');
    assert.equal(metrics.daily7d[6].requests, 1200);
    assert.equal(JSON.stringify(metrics).includes(secretToken), false);
  });
});
