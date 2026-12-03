import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/src/index.ts';
import { CommunityLive } from '../worker/src/community-live.ts';
import { publicRankingCacheKey } from '../worker/src/public-cache.ts';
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

