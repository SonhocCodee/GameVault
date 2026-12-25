import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.ts';
import { resetTranslationCacheForTests } from '../worker/src/translation.ts';
import { createTestSessionToken, createTestWorkerEnv } from './test-helpers-cloudflare.js';

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  resetTranslationCacheForTests();
});

async function makeFixture({ withSecrets = true, limited = false } = {}) {
  const { env, d1 } = await createTestWorkerEnv();
  const db = d1.sqlite;
  db.prepare('INSERT INTO users(uid, email) VALUES(?, ?)').run('u1', 'u1@example.com');
  const token = await createTestSessionToken({ uid: 'u1', email: 'u1@example.com' });

  if (withSecrets) {
    env.PATCH_GH_TOKEN = 'ghp_test_secret_token';
    env.PATCH_GH_REPO = 'SonhocCodee/game-vault-patches';
  }
  if (limited) {
    env.EXPENSIVE_RATE_LIMITER = {
      async limit() {
        return { success: false };
      },
    };
  }

  return { env, token };
}

test('PoE2 patch route returns 401 when unauthenticated', async () => {
  const { env } = await makeFixture();
  const res = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403'),
    env,
  );
  assert.equal(res.status, 401);
});

test('PoE2 patch route returns 503 when GitHub secrets are missing', async () => {
  const { env, token } = await makeFixture({ withSecrets: false });
  const res = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(res.status, 503);
});

test('PoE2 patch route returns 429 when rate limited', async () => {
  const { env, token } = await makeFixture({ limited: true });
  const res = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(res.status, 429);
});

test('PoE2 patch route returns 503 when GitHub release returns 404 or untrusted redirect host', async () => {
  const { env, token } = await makeFixture();

  globalThis.fetch = async () => new Response('Not Found', { status: 404 });
  const res404 = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(res404.status, 503);

  resetTranslationCacheForTests();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/releases/tags/poe2-27404403')) {
      return new Response(
        JSON.stringify({
          assets: [{ id: 12345, name: 'poe2-27404403.bin', size: 88198211 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('/releases/assets/12345')) {
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://evil.example.com/poe2-27404403.bin' },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const resBadHost = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(resBadHost.status, 503);
});

test('PoE2 patch route returns signed URL and caches release asset lookup', async () => {
  const { env, token } = await makeFixture();
  let releaseCalls = 0;
  let assetCalls = 0;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/releases/tags/poe2-27404403')) {
      releaseCalls++;
      assert.equal(init?.headers?.Authorization, 'Bearer ghp_test_secret_token');
      return new Response(
        JSON.stringify({
          assets: [{ id: 998877, name: 'poe2-27404403.bin', size: 88198211 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('/releases/assets/998877')) {
      assetCalls++;
      assert.equal(init?.redirect, 'manual');
      return new Response(null, {
        status: 302,
        headers: {
          Location: 'https://release-assets.githubusercontent.com/github-production-release-asset/signed-url?sig=abc',
        },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const first = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('Cache-Control'), 'private, no-store, no-transform');
  const firstBody = await first.json();
  assert.deepEqual(firstBody, {
    url: 'https://release-assets.githubusercontent.com/github-production-release-asset/signed-url?sig=abc',
    size: 88198211,
    build: '27404403',
  });

  const second = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(second.status, 200);
  assert.equal(releaseCalls, 1);
  assert.equal(assetCalls, 2);
});

test('PoE2 v2 patch route returns 401 when unauthenticated', async () => {
  const { env } = await makeFixture();
  const res = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403/v2'),
    env,
  );
  assert.equal(res.status, 401);
});

test('PoE2 v2 patch route returns 503 when asset size mismatches', async () => {
  const { env, token } = await makeFixture();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/releases/tags/poe2-27404403-v2')) {
      return new Response(
        JSON.stringify({
          assets: [{ id: 223344, name: 'poe2-27404403-v2.bin', size: 88198211 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const res = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403/v2', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(res.status, 503);
});

test('PoE2 v2 patch route returns signed URL for v2 tag/asset/size', async () => {
  const { env, token } = await makeFixture();
  let releaseCalls = 0;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/releases/tags/poe2-27404403-v2')) {
      releaseCalls++;
      assert.equal(init?.headers?.Authorization, 'Bearer ghp_test_secret_token');
      return new Response(
        JSON.stringify({
          assets: [{ id: 556677, name: 'poe2-27404403-v2.bin', size: 83444725 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('/releases/assets/556677')) {
      assert.equal(init?.redirect, 'manual');
      return new Response(null, {
        status: 302,
        headers: {
          Location: 'https://release-assets.githubusercontent.com/github-production-release-asset/signed-v2?sig=xyz',
        },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const res = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403/v2', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store, no-transform');
  const body = await res.json();
  assert.deepEqual(body, {
    url: 'https://release-assets.githubusercontent.com/github-production-release-asset/signed-v2?sig=xyz',
    size: 83444725,
    build: '27404403',
    version: 'v2',
  });
  assert.equal(releaseCalls, 1);
});

test('PoE2 manifest route requires auth and returns latest patch metadata', async () => {
  const { env, token } = await makeFixture();
  const unauthRes = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403/manifest'),
    env,
  );
  assert.equal(unauthRes.status, 401);

  const okRes = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403/manifest', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(okRes.status, 200);
  const manifest = await okRes.json();
  assert.equal(manifest.latest?.id, 'v2');
  assert.equal(manifest.latest?.payloadSize, 83444725);
  assert.equal(manifest.latest?.endpoint, '/api/patches/poe2/27404403/latest');
  assert.ok(Array.isArray(manifest.knownPatched) && manifest.knownPatched.length >= 2);
  assert.ok(Array.isArray(manifest.knownBundles) && manifest.knownBundles.length >= 2);
});

test('PoE2 latest route returns signed URL matching v2', async () => {
  const { env, token } = await makeFixture();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/releases/tags/poe2-27404403-v2')) {
      return new Response(
        JSON.stringify({
          assets: [{ id: 556677, name: 'poe2-27404403-v2.bin', size: 83444725 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('/releases/assets/556677')) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: 'https://release-assets.githubusercontent.com/github-production-release-asset/signed-latest?sig=ok',
        },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const res = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27404403/latest', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.size, 83444725);
  assert.equal(body.version, 'v2');
});

test('PoE2 1.0.0c manifest route requires auth and returns latest patch metadata', async () => {
  const { env, token } = await makeFixture();
  const unauthRes = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27434897/manifest'),
    env,
  );
  assert.equal(unauthRes.status, 401);

  const okRes = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/27434897/manifest', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(okRes.status, 200);
  const manifest = await okRes.json();
  assert.equal(manifest.latest?.id, 'v5');
  assert.equal(manifest.latest?.payloadSize, 78430882);
  assert.equal(manifest.latest?.endpoint, '/api/patches/poe2/27434897/latest');
  assert.ok(Array.isArray(manifest.knownPatched) && manifest.knownPatched.length === 3);
  assert.ok(Array.isArray(manifest.knownBundles) && manifest.knownBundles.length === 1);
});

test('PoE2 latest route returns signed URL matching v5', async () => {
  const { env, token } = await makeFixture();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/releases/tags/poe2-27434897-v5')) {
      return new Response(
        JSON.stringify({
          assets: [{ id: 556677, name: 'poe2-27434897-v5.bin', size: 78430882 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('/releases/assets/556677')) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: 'https://release-assets.githubusercontent.com/github-production-release-asset/signed-latest?sig=ok',
        },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const res = await worker.fetch(
    new Request('https://example.com/api/patches/poe2/version/v5', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.size, 78430882);
  assert.equal(body.version, 'v5');
});

test('authenticated catalog isolates game builds and selects compatible packages', async () => {
  const { parsePoe2Catalog, selectPoe2Version } = await import('../src/main/poe2-catalog.ts');
  const { env, token } = await makeFixture();
  const url = 'https://example.com/api/patches/poe2/catalog';
  assert.equal((await worker.fetch(new Request(url), env)).status, 401);
  const res = await worker.fetch(new Request(url, { headers: { Authorization: 'Bearer ' + token } }), env);
  const versions = parsePoe2Catalog((await res.json()).versions);
  const [first, second, third, fourth, fifth, sixth, seventh, eighth] = versions;
  assert.equal(selectPoe2Version(versions, first.patched).target.id, second.id);
  assert.equal(selectPoe2Version(versions, third.original).target.id, 'v5');
  assert.equal(selectPoe2Version(versions, third.patched).target.id, 'v5');
  assert.equal(fourth.id, 'v4');
  assert.equal(fifth.bundle, fourth.bundle);
  assert.notEqual(fifth.patched, fourth.patched);
  assert.equal(selectPoe2Version(versions, fourth.patched).target.id, 'v5');
  assert.equal(sixth.build, '27643583');
  assert.equal(selectPoe2Version(versions, sixth.original).target.id, 'v8');
  assert.equal(selectPoe2Version(versions, sixth.patched).target.id, 'v8');
  assert.equal(seventh.original, sixth.original);
  assert.equal(selectPoe2Version(versions, seventh.patched).target.id, 'v8');
  assert.equal(eighth.original, seventh.original);
  assert.notEqual(eighth.patched, seventh.patched);
  assert.equal(selectPoe2Version(versions, eighth.patched).target.id, 'v8');
  assert.equal(selectPoe2Version(versions, 'unknown'), null);
  assert.equal(parsePoe2Catalog([{ ...third, endpoint: 'https://example.com' }]), null);
  assert.equal(parsePoe2Catalog([{ ...third, build: '../invalid' }]), null);
  assert.equal(parsePoe2Catalog([{ ...third, original: 'unknown' }]), null);
});
