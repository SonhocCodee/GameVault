import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.ts';
import { saveImageToCloud } from '../worker/src/routes/images.ts';
import { createTestWorkerEnv, createTestSessionToken, authHeader } from './test-helpers-cloudflare.js';

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==', 'base64');
const oldPoster = '/api/images/old-poster.png';
const oldBanner = '/api/images/old-banner.png';
const sourcePoster = 'https://art.test/poster.png';
const sourceBanner = 'https://art.test/banner.png';

describe('Cloud cover persistence failures', () => {
  let env;
  let d1;
  let r2;
  let token;

  beforeEach(async () => {
    ({ env, d1, r2 } = await createTestWorkerEnv({ env: { ADMIN_EMAILS: 'admin@gamevault.test' } }));
    token = await createTestSessionToken({ uid: 'admin', email: 'admin@gamevault.test' }, env.SESSION_SECRET);
    await d1.exec(`
      INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url)
      VALUES ('test-game', 'Original Title', 123, '${oldPoster}', '${oldBanner}');
      INSERT INTO user_library (uid, game_key, title, cover_url, banner_url)
      VALUES ('user', 'test-game', 'Original Title', '${oldPoster}', '${oldBanner}');
      INSERT INTO ratings (id, uid, game_key, game_title, score, cover_url)
      VALUES ('review', 'user', 'test-game', 'Original Title', 8, '${oldPoster}');
      INSERT INTO community_picks (month, game_key, game_title, cover_url)
      VALUES ('2026-11', 'test-game', 'Original Title', '${oldPoster}');
    `);
    for (const key of ['old-poster.png', 'old-banner.png']) {
      await r2.put(key, image, { httpMetadata: { contentType: 'image/png' } });
      await d1.prepare('INSERT INTO image_store (key, mime_type, data) VALUES (?, ?, ?)').bind(key, 'image/png', image).run();
    }
  });

  afterEach(() => d1.sqlite.close());

  async function snapshot() {
    return Promise.all(['game_covers', 'user_library', 'ratings', 'community_picks'].map(async (table) => (
      await d1.prepare(`SELECT * FROM ${table}`).all()
    ).results));
  }

  function update(payload, gameKey = 'test-game') {
    return worker.fetch(new Request(`http://localhost/api/admin/covers/${gameKey}`, {
      method: 'PUT',
      headers: { ...authHeader(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }), env);
  }

  async function assertFailedUpdate(payload, status = 502) {
    const before = await snapshot();
    const response = await update({ title: 'Changed Title', steamId: 456, ...payload });
    assert.equal(response.status, status);
    const result = await response.json();
    assert.ok(result.error);
    assert.notEqual(result.success, true);
    assert.deepEqual(await snapshot(), before, 'failed image saves must preserve catalog and propagated covers');
  }

  function failD1ImageWrite(t, result) {
    const prepare = d1.prepare.bind(d1);
    t.mock.method(d1, 'prepare', (sql) => {
      if (!sql.includes('INSERT OR REPLACE INTO image_store')) return prepare(sql);
      return {
        bind() { return this; },
        async run() {
          if (result) return result;
          throw new Error('Simulated D1 write failure');
        },
      };
    });
  }

  for (const field of ['coverUrl', 'bannerUrl', 'sourcePosterUrl', 'sourceBannerUrl']) {
    test(`${field}: broken source fails without replacing old covers`, async (t) => {
      t.mock.method(globalThis, 'fetch', async () => new Response('Not found', { status: 404 }));
      await assertFailedUpdate({ [field]: sourcePoster });
    });
    test(`${field}: missing cloud image fails instead of accepting a nonexistent URL`, async (t) => {
      t.mock.method(globalThis, 'fetch', async () => { throw new Error('Cloud images must not use external fetch'); });
      await assertFailedUpdate({ [field]: 'http://localhost/api/images/missing.png' });
    });
  }

  test('network timeout fails without saving the external URL', async (t) => {
    t.mock.method(console, 'warn', () => {});
    t.mock.method(globalThis, 'fetch', async () => { throw new DOMException('Timed out', 'AbortError'); });
    await assertFailedUpdate({ coverUrl: sourcePoster });
  });

  test('successful poster plus broken banner preserves both old cover references', async (t) => {
    t.mock.method(globalThis, 'fetch', async (url) => String(url) === sourcePoster
      ? new Response(image, { headers: { 'Content-Type': 'image/png' } })
      : new Response('Not found', { status: 404 }));
    await assertFailedUpdate({ coverUrl: sourcePoster, bannerUrl: sourceBanner });
  });

  test('failed source does not create a new catalog entry', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response('Not found', { status: 404 }));
    const response = await update({ coverUrl: sourcePoster }, 'new-game');
    assert.equal(response.status, 502);
    assert.equal(await d1.prepare("SELECT * FROM game_covers WHERE game_key = 'new-game'").first(), null);
  });

  test('HTTP 200 with HTML is rejected instead of being saved as a JPEG', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response('<html>Error page</html>', { headers: { 'Content-Type': 'text/html' } }));
    await assertFailedUpdate({ coverUrl: sourcePoster });
  });

  test('D1 write exception rejects imported covers', async (t) => {
    env.IMAGES_BUCKET = undefined;
    t.mock.method(console, 'warn', () => {});
    t.mock.method(globalThis, 'fetch', async () => new Response(image, { headers: { 'Content-Type': 'image/png' } }));
    failD1ImageWrite(t);
    await assertFailedUpdate({ coverUrl: sourcePoster });
  });

  test('D1 unsuccessful write result rejects imported covers', async (t) => {
    env.IMAGES_BUCKET = undefined;
    t.mock.method(console, 'warn', () => {});
    t.mock.method(globalThis, 'fetch', async () => new Response(image, { headers: { 'Content-Type': 'image/png' } }));
    failD1ImageWrite(t, { success: false, error: 'Simulated quota exceeded' });
    await assertFailedUpdate({ bannerUrl: sourceBanner });
  });

  test('R2 write failure rejects imported covers', async (t) => {
    t.mock.method(console, 'warn', () => {});
    t.mock.method(globalThis, 'fetch', async () => new Response(image, { headers: { 'Content-Type': 'image/png' } }));
    t.mock.method(r2, 'put', async () => { throw new Error('Simulated R2 failure'); });
    await assertFailedUpdate({ coverUrl: sourcePoster });
  });

  test('D1 write failure rejects binary uploads without updating the catalog', async (t) => {
    env.IMAGES_BUCKET = undefined;
    t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'warn', () => {});
    failD1ImageWrite(t);
    const before = await snapshot();
    const response = await worker.fetch(new Request('http://localhost/api/admin/covers/test-game/upload?type=poster', {
      method: 'POST', headers: { ...authHeader(token), 'Content-Type': 'image/png' }, body: image,
    }), env);
    assert.equal(response.status, 500);
    assert.ok((await response.json()).error);
    assert.deepEqual(await snapshot(), before);
  });

  test('image storage helper rejects missing storage configuration', async () => {
    await assert.rejects(saveImageToCloud('missing.png', image, 'image/png', {}));
  });

  for (const storage of ['R2', 'D1']) {
    test(`${storage}: saved covers remain accessible when the source stops working`, async (t) => {
      if (storage === 'D1') env.IMAGES_BUCKET = undefined;
      t.mock.method(globalThis, 'fetch', async () => new Response(image, { headers: { 'Content-Type': 'image/png' } }));
      const response = await update({ coverUrl: sourcePoster, bannerUrl: sourceBanner });
      assert.equal(response.status, 200);
      const { success, cover } = await response.json();
      assert.equal(success, true);
      t.mock.method(globalThis, 'fetch', async () => { throw new Error('Source is no longer available'); });
      for (const url of [cover.cover_url, cover.banner_url]) {
        assert.match(url, /^\/api\/images\//);
        const saved = await worker.fetch(new Request(`http://localhost${url}`), env);
        assert.equal(saved.status, 200);
        assert.equal(saved.headers.get('Content-Type'), 'image/png');
        assert.deepEqual(Buffer.from(await saved.arrayBuffer()), image);
      }
      const library = await d1.prepare("SELECT cover_url, banner_url FROM user_library WHERE game_key = 'test-game'").first();
      assert.equal(library.cover_url, cover.cover_url);
      assert.equal(library.banner_url, cover.banner_url);
    });
  }

  test('existing cloud URLs can be retained and explicitly cleared', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('Existing cloud images must not be downloaded'); });
    const response = await update({ coverUrl: `http://localhost${oldPoster}`, bannerUrl: oldBanner });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).cover.cover_url, oldPoster);
    const cleared = await update({ coverUrl: null, bannerUrl: '' });
    assert.equal(cleared.status, 200);
    const { cover } = await cleared.json();
    assert.equal(cover.cover_url, null);
    assert.equal(cover.banner_url, null);
  });

  test('admin delete purges sessions and blocks re-sync, cover cache, and now-playing', async () => {
    const junkKey = 't_customjunkapp';
    const userToken = await createTestSessionToken({ uid: 'user', email: 'user@gamevault.test' }, env.SESSION_SECRET);
    await d1.exec(`
      INSERT INTO game_covers (game_key, title) VALUES ('${junkKey}', 'Custom Junk App');
      INSERT INTO user_library (uid, game_key, title, status, playtime_minutes) VALUES ('user', '${junkKey}', 'Custom Junk App', 'playing', 60);
      INSERT INTO user_sessions (uid, game_key, source, start_time, end_time, duration_minutes)
      VALUES ('user', '${junkKey}', 'tracker', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 60);
    `);

    const delRes = await worker.fetch(new Request(`http://localhost/api/admin/covers/${junkKey}`, {
      method: 'DELETE',
      headers: authHeader(token),
    }), env);
    assert.equal(delRes.status, 200);

    assert.equal(await d1.prepare('SELECT * FROM game_covers WHERE game_key = ?').bind(junkKey).first(), null);
    assert.equal(await d1.prepare('SELECT * FROM user_sessions WHERE game_key = ?').bind(junkKey).first(), null);
    assert.ok(await d1.prepare('SELECT * FROM blocked_game_keys WHERE game_key = ?').bind(junkKey).first());

    const syncRes = await worker.fetch(new Request('http://localhost/api/library/sync', {
      method: 'POST',
      headers: { ...authHeader(userToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        delta: true,
        items: [{ gameKey: junkKey, title: 'Custom Junk App', status: 'playing', playtimeMinutes: 120 }],
        sessions: [{ gameKey: junkKey, source: 'tracker', startTime: '2026-12-02T10:00:00Z', endTime: '2026-12-02T11:00:00Z', durationMinutes: 60 }],
      }),
    }), env);
    assert.equal(syncRes.status, 200);
    const libRow = await d1.prepare('SELECT is_deleted FROM user_library WHERE uid = ? AND game_key = ?').bind('user', junkKey).first();
    assert.equal(libRow.is_deleted, 1);
    assert.equal(await d1.prepare('SELECT * FROM user_sessions WHERE game_key = ?').bind(junkKey).first(), null);

    const cacheRes = await worker.fetch(new Request('http://localhost/api/covers/cache', {
      method: 'POST',
      headers: { ...authHeader(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameKey: junkKey, title: 'Custom Junk App' }),
    }), env);
    assert.equal(cacheRes.status, 200);
    assert.equal(await d1.prepare('SELECT * FROM game_covers WHERE game_key = ?').bind(junkKey).first(), null);

    const npRes = await worker.fetch(new Request('http://localhost/api/community/now-playing', {
      method: 'PUT',
      headers: { ...authHeader(userToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({ playing: true, gameKey: junkKey, title: 'Custom Junk App' }),
    }), env);
    assert.equal(npRes.status, 200);
    const npJson = await npRes.json();
    assert.equal(npJson.playing, false);
    assert.equal(npJson.filtered, true);
  });

  test('admin discover merges s_<id> and title-matching t_* duplicates across all tables while preserving cloud artwork', async () => {
    await d1.exec(`
      INSERT INTO game_covers (game_key, title, steam_id, cover_url, banner_url) VALUES
        ('t_residentevilrequiem', 'Resident Evil Requiem', NULL, '/api/images/re9_cloud_poster.jpg', '/api/images/re9_cloud_banner.jpg'),
        ('s_3764200', 'Resident Evil Requiem', 3764200, 'https://shared.fastly.steamstatic.com/ext_poster.jpg', 'https://shared.fastly.steamstatic.com/ext_banner.jpg'),
        ('418370', 'Resident Evil 7: Biohazard', 418370, '/api/images/re7_poster.jpg', '/api/images/re7_banner.jpg'),
        ('t_residentevil7biohazardgoldedition', 'Resident Evil 7 Biohazard Gold Edition', NULL, '/api/images/re7_gold_poster.jpg', '/api/images/re7_gold_banner.jpg');
      INSERT INTO user_library (uid, game_key, title, steam_id, status, playtime_minutes, recorded_playtime_minutes) VALUES
        ('u1', 't_residentevilrequiem', 'Resident Evil Requiem', NULL, 'playing', 60, 60),
        ('u1', 's_3764200', 'Resident Evil Requiem', 3764200, 'playing', 150, 150),
        ('u2', 't_residentevil7biohazardgoldedition', 'Resident Evil 7 Biohazard Gold Edition', NULL, 'completed', 400, 400);
      INSERT INTO community_library (uid, game_key, title, steam_id, status, playtime_minutes, recorded_playtime_minutes) VALUES
        ('u1', 't_residentevilrequiem', 'Resident Evil Requiem', NULL, 'playing', 60, 60),
        ('u1', 's_3764200', 'Resident Evil Requiem', 3764200, 'playing', 150, 150);
      INSERT INTO user_sessions (uid, game_key, source, start_time, end_time, duration_minutes) VALUES
        ('u1', 't_residentevilrequiem', 'tracker', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 60),
        ('u1', 's_3764200', 'tracker', '2026-12-02T10:00:00Z', '2026-12-02T11:30:00Z', 90);
      INSERT INTO ratings (id, uid, game_key, game_title, score, review, playtime_minutes) VALUES
        ('r1', 'u1', 's_3764200', 'Resident Evil Requiem', 9, 'Great', 150);
      INSERT INTO community_rank_snapshots (kind, part, expires_at, items) VALUES
        ('games', 0, unixepoch() + 3600, '[]');
    `);

    const res = await worker.fetch(new Request('http://localhost/api/admin/covers/discover', {
      method: 'POST',
      headers: { ...authHeader(token), 'Content-Type': 'application/json' },
      body: '{}',
    }), env);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.ok(json.merged.coversMerged >= 2);

    const coverRows = (await d1.prepare('SELECT game_key, steam_id, cover_url, banner_url FROM game_covers ORDER BY game_key').all()).results;
    assert.deepEqual(coverRows.map((r) => r.game_key), ['3764200', '418370', 'test-game']);
    assert.equal(coverRows[0].cover_url, '/api/images/re9_cloud_poster.jpg');
    assert.equal(coverRows[0].banner_url, '/api/images/re9_cloud_banner.jpg');

    const libRows = (await d1.prepare('SELECT uid, game_key, playtime_minutes FROM user_library ORDER BY uid, game_key').all()).results;
    assert.deepEqual(
      libRows.map((r) => [r.uid, r.game_key, r.playtime_minutes]),
      [['u1', '3764200', 150], ['u2', '418370', 400], ['user', 'test-game', 0]]
    );

    const sessionRows = (await d1.prepare('SELECT DISTINCT game_key FROM user_sessions').all()).results;
    assert.deepEqual(sessionRows.map((r) => r.game_key), ['3764200']);

    const ratingRow = await d1.prepare('SELECT game_key FROM ratings WHERE id = ?').bind('r1').first();
    assert.equal(ratingRow.game_key, '3764200');

    const snapRow = await d1.prepare('SELECT * FROM community_rank_snapshots').first();
    assert.equal(snapRow, null);
  });
});
