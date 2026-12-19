import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/src/index.ts';
import {
  MAX_D1_SHARD_STORAGE_BYTES,
  saveCommunityImageBinary,
  saveImageToCloud,
} from '../worker/src/routes/images.ts';
import {
  createMockD1,
  createTestWorkerEnv,
  createTestSessionToken,
  authHeader,
} from './test-helpers-cloudflare.js';

const SHARD_SCHEMA_SQL = readFileSync(
  new URL('../worker/image-shard-schema.sql', import.meta.url),
  'utf8',
);
const COMMUNITY_MIGRATION_SQL = readFileSync(
  new URL('../worker/migrations/0001_community.sql', import.meta.url),
  'utf8',
);

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==',
  'base64',
);

async function createMockShard() {
  const shardD1 = createMockD1(':memory:');
  await shardD1.exec(SHARD_SCHEMA_SQL);
  return shardD1;
}

describe('Worker D1 Multi-DB Image Sharding Test Suite', () => {
  let env;
  let d1;
  let shards;
  let userToken;
  let adminToken;

  beforeEach(async () => {
    ({ env, d1 } = await createTestWorkerEnv({
      env: { ADMIN_EMAILS: 'admin@gamevault.test' },
    }));
    await d1.exec(COMMUNITY_MIGRATION_SQL);
    delete env.IMAGES_BUCKET;

    shards = [await createMockShard(), await createMockShard(), await createMockShard()];
    env.IMAGE_DB_1 = shards[0];
    env.IMAGE_DB_2 = shards[1];
    env.IMAGE_DB_3 = shards[2];

    await d1
      .prepare('INSERT INTO users (uid, email, display_name) VALUES (?, ?, ?)')
      .bind('user_1', 'player@gamevault.test', 'Player One')
      .run();

    userToken = await createTestSessionToken(
      { uid: 'user_1', email: 'player@gamevault.test', displayName: 'Player One' },
      env.SESSION_SECRET,
    );
    adminToken = await createTestSessionToken(
      { uid: 'admin_1', email: 'admin@gamevault.test', displayName: 'Admin' },
      env.SESSION_SECRET,
    );
  });

  afterEach(() => {
    d1.sqlite.close();
    for (const s of shards) {
      s.sqlite.close();
    }
  });

  test('distributes uploaded images evenly across bound shards and serves them without touching primary DB', async () => {
    const uploaded = [];
    for (let i = 0; i < 3; i++) {
      const res = await worker.fetch(
        new Request('https://example.com/api/images/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'image/png', ...authHeader(userToken) },
          body: VALID_PNG,
        }),
        env,
      );
      assert.equal(res.status, 201);
      uploaded.push(await res.json());
    }

    assert.match(uploaded[0].key, /^s1_/);
    assert.match(uploaded[1].key, /^s2_/);
    assert.match(uploaded[2].key, /^s3_/);

    assert.equal(d1.sqlite.prepare('SELECT COUNT(*) AS n FROM image_store').get().n, 0);

    for (let i = 0; i < 3; i++) {
      const meta = shards[i].sqlite.prepare('SELECT total_bytes, image_count FROM shard_meta WHERE id = 1').get();
      assert.equal(meta.image_count, 1);
      assert.equal(meta.total_bytes, VALID_PNG.byteLength);

      const getRes = await worker.fetch(new Request(`https://example.com${uploaded[i].url}`), env);
      assert.equal(getRes.status, 200);
      assert.deepEqual(Buffer.from(await getRes.arrayBuffer()), VALID_PNG);
    }

    const badKeyRes = await worker.fetch(new Request('https://example.com/api/images/bad:key'), env);
    assert.equal(badKeyRes.status, 400);
  });

  test('probes two healthy shards per upload but can reach every shard in an eight-shard pool', async () => {
    while (shards.length < 8) {
      const shard = await createMockShard();
      shards.push(shard);
      env[`IMAGE_DB_${shards.length}`] = shard;
    }
    let reads = 0;
    for (const shard of shards) {
      const prepare = shard.prepare;
      shard.prepare = (sql) => {
        if (sql.startsWith('SELECT total_bytes')) reads++;
        return prepare(sql);
      };
    }
    await saveImageToCloud('cover_probe.png', VALID_PNG, 'image/png', env);
    assert.equal(reads, 2);
    for (let i = 0; i < shards.length; i++) {
      for (const shard of shards) {
        shard.sqlite.prepare('UPDATE shard_meta SET total_bytes = ?').run(MAX_D1_SHARD_STORAGE_BYTES);
      }
      shards[i].sqlite.exec('UPDATE shard_meta SET total_bytes = 0');
      const saved = await saveCommunityImageBinary(VALID_PNG, 'image/png', env);
      assert.ok(saved.key.startsWith(`s${i + 1}_`));
    }
  });

  test('skips missing metadata and retries confirmed disk-full failures on another shard', async () => {
    shards[0].sqlite.exec('DELETE FROM shard_meta');
    for (const table of ['image_store', 'community_image_blobs']) {
      shards[1].sqlite.exec(`
        CREATE TRIGGER fail_${table} BEFORE INSERT ON ${table}
        BEGIN SELECT RAISE(ABORT, 'database or disk is full: SQLITE_FULL'); END;
      `);
    }
    assert.equal(await saveImageToCloud('test.png', VALID_PNG, 'image/png', env), '/api/images/s3_test.png');
    const saved = await saveCommunityImageBinary(VALID_PNG, 'image/png', env);
    assert.match(saved.key, /^s3_/);
    assert.equal(shards[2].sqlite.prepare('SELECT image_count FROM shard_meta').get().image_count, 2);
    await assert.rejects(saveImageToCloud('s2_test.png', VALID_PNG, 'image/png', env), /storage capacity reached/i);
  });

  test('skips full shards and returns 507 without overflowing into primary DB when all shards are full', async () => {
    shards[0].sqlite
      .prepare('UPDATE shard_meta SET total_bytes = ?, image_count = 500 WHERE id = 1')
      .run(MAX_D1_SHARD_STORAGE_BYTES - 10);

    const url = await saveImageToCloud('cover_test_poster.png', VALID_PNG, 'image/png', env);
    assert.match(url, /^\/api\/images\/s2_cover_test_poster\.png$/);

    // Fill remaining shards to capacity
    for (const s of shards) {
      s.sqlite
        .prepare('UPDATE shard_meta SET total_bytes = ?, image_count = 500 WHERE id = 1')
        .run(MAX_D1_SHARD_STORAGE_BYTES);
    }

    const res = await worker.fetch(
      new Request('https://example.com/api/images/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', ...authHeader(userToken) },
        body: VALID_PNG,
      }),
      env,
    );
    assert.equal(res.status, 507);
    assert.equal(d1.sqlite.prepare('SELECT COUNT(*) AS n FROM image_store').get().n, 0);
  });

  test('supports legacy primary-DB covers, sharded covers, and placeholder JPEG detection in health-check', async () => {
    await d1
      .prepare('INSERT INTO image_store (key, mime_type, data) VALUES (?, ?, ?)')
      .bind('cover_legacy_poster.png', 'image/png', VALID_PNG)
      .run();

    const uploadRes = await worker.fetch(
      new Request('https://example.com/api/admin/covers/sharded-game/upload?type=poster&title=Sharded+Game', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', ...authHeader(adminToken) },
        body: VALID_PNG,
      }),
      env,
    );
    assert.equal(uploadRes.status, 201);
    const uploaded = await uploadRes.json();
    assert.match(uploaded.url, /^\/api\/images\/s[1-3]_cover_sharded-game_poster_/);

    // Store a tiny JPEG (< 6KB) in shard to verify stripImageShardPrefix + isCachedPlaceholderJpeg
    const tinyJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1200, 1)]);
    const tinyUrl = await saveImageToCloud('cover_tiny-game_poster_1.jpg', tinyJpeg, 'image/jpeg', env);

    await d1.exec(`
      INSERT INTO game_covers (game_key, title, cover_url, banner_url)
      VALUES
        ('legacy-game', 'Legacy Game', '/api/images/cover_legacy_poster.png', '/api/images/cover_legacy_poster.png'),
        ('tiny-game', 'Tiny Game', '${tinyUrl}', '${tinyUrl}');
    `);

    const healthRes = await worker.fetch(
      new Request('https://example.com/api/admin/covers/health-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(adminToken) },
        body: JSON.stringify({ gameKeys: ['legacy-game', 'sharded-game', 'tiny-game'] }),
      }),
      env,
    );
    assert.equal(healthRes.status, 200);
    const { results } = await healthRes.json();
    const byKey = Object.fromEntries(results.map((r) => [r.gameKey, r]));

    assert.equal(byKey['legacy-game'].poster.status, 'ok');
    assert.equal(byKey['sharded-game'].poster.status, 'ok');
    assert.equal(byKey['tiny-game'].poster.status, 'broken');
    assert.match(byKey['tiny-game'].poster.reason, /Steam placeholder/i);
  });

  test('isolates community image blobs into shard community_image_blobs and cleans up on post delete', async () => {
    const uploadRes = await worker.fetch(
      new Request('https://example.com/api/community/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', ...authHeader(userToken) },
        body: VALID_PNG,
      }),
      env,
    );
    assert.equal(uploadRes.status, 201);
    const { key: imageKey } = await uploadRes.json();
    assert.match(imageKey, /^s1_/);

    const dbImgRow = d1.sqlite.prepare('SELECT data, size FROM community_images WHERE key = ?').get(imageKey);
    assert.equal(dbImgRow.data, null);
    assert.equal(dbImgRow.size, VALID_PNG.byteLength);

    const shardBlobCount = shards[0].sqlite
      .prepare('SELECT COUNT(*) AS n FROM community_image_blobs WHERE key = ?')
      .get(imageKey).n;
    assert.equal(shardBlobCount, 1);

    // Public /api/images/:key must NOT serve community_image_blobs
    const leakedRes = await worker.fetch(new Request(`https://example.com/api/images/${imageKey}`), env);
    assert.equal(leakedRes.status, 404);

    // Create post referencing uploaded image
    const postRes = await worker.fetch(
      new Request('https://example.com/api/community/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader(userToken) },
        body: JSON.stringify({
          kind: 'photo',
          body: 'Look at this screenshot',
          imageKeys: [imageKey],
        }),
      }),
      env,
    );
    assert.equal(postRes.status, 201);
    const { id: postId } = await postRes.json();

    const commImgRes = await worker.fetch(
      new Request(`https://example.com/api/community/images/${imageKey}`),
      env,
    );
    assert.equal(commImgRes.status, 200);
    assert.deepEqual(Buffer.from(await commImgRes.arrayBuffer()), VALID_PNG);

    // Delete post and verify shard blob + shard_meta cleanup
    const delRes = await worker.fetch(
      new Request(`https://example.com/api/community/posts/${postId}`, {
        method: 'DELETE',
        headers: authHeader(userToken),
      }),
      env,
    );
    assert.equal(delRes.status, 200);

    const remainingBlob = shards[0].sqlite
      .prepare('SELECT COUNT(*) AS n FROM community_image_blobs WHERE key = ?')
      .get(imageKey).n;
    assert.equal(remainingBlob, 0);
    const meta = shards[0].sqlite.prepare('SELECT total_bytes, image_count FROM shard_meta WHERE id = 1').get();
    assert.equal(meta.image_count, 0);
    assert.equal(meta.total_bytes, 0);
  });

  test('DELETE /api/users/me deletes community shard blobs owned by the deleted account', async () => {
    const uploadRes = await worker.fetch(
      new Request('https://example.com/api/community/uploads', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', ...authHeader(userToken) },
        body: VALID_PNG,
      }),
      env,
    );
    assert.equal(uploadRes.status, 201);
    const { key: imageKey } = await uploadRes.json();

    const delAccRes = await worker.fetch(
      new Request('https://example.com/api/users/me', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...authHeader(userToken) },
        body: JSON.stringify({ confirm: 'DELETE' }),
      }),
      env,
    );
    assert.equal(delAccRes.status, 200);
    assert.equal(shards[0].sqlite.prepare('SELECT COUNT(*) AS n FROM community_image_blobs').get().n, 0);
    assert.equal(shards[0].sqlite.prepare('SELECT image_count FROM shard_meta WHERE id = 1').get().image_count, 0);
  });

  test('/api/admin/server-status reports primary DB plus each bound image shard', async () => {
    await saveImageToCloud('cover_status_1.png', VALID_PNG, 'image/png', env);
    await saveImageToCloud('cover_status_2.png', VALID_PNG, 'image/png', env);

    const statusRes = await worker.fetch(
      new Request('https://example.com/api/admin/server-status', {
        headers: authHeader(adminToken),
      }),
      env,
    );
    assert.equal(statusRes.status, 200);
    const data = await statusRes.json();

    assert.equal(data.health.storageMode, 'd1_sharded');
    assert.equal(data.health.imageShardCount, 3);
    assert.equal(data.health.totalShardImagesCount, 2);
    assert.equal(data.health.totalBlobBytes, VALID_PNG.byteLength * 2);
    assert.equal(data.databases.length, 4);
    assert.deepEqual(
      data.databases.map((db) => db.binding),
      ['DB', 'IMAGE_DB_1', 'IMAGE_DB_2', 'IMAGE_DB_3'],
    );
    assert.equal(data.databases[0].role, 'primary');
    assert.equal(data.databases[1].role, 'image_shard');
    assert.equal(data.databases[1].imageCount, 1);
    assert.equal(data.databases[2].imageCount, 1);
    assert.equal(data.databases[3].imageCount, 0);
  });
});
