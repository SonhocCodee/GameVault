import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  fetchWebAuthSession,
  getHomeBaseUrl,
  signOutWebAuth,
} from '../community-web/src/webAuth.ts';

function makeMockFetch(status, payload) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
    };
  };
  fn.calls = calls;
  return fn;
}

async function withFakeBroadcastChannel(run) {
  const prev = globalThis.BroadcastChannel;
  const posted = [];
  globalThis.BroadcastChannel = class FakeBroadcastChannel {
    constructor(name) {
      this.name = name;
    }
    postMessage(message) {
      posted.push({ name: this.name, message });
    }
    addEventListener() {}
    close() {}
  };
  try {
    await run(posted);
  } finally {
    if (prev === undefined) delete globalThis.BroadcastChannel;
    else globalThis.BroadcastChannel = prev;
  }
}

test('fetchWebAuthSession calls /api/auth/session with cookies and maps authenticated user', async () => {
  const fakeFetch = makeMockFetch(200, {
    authenticated: true,
    isAdmin: false,
    user: { email: 'gamer@example.com', displayName: 'Nguyễn Sơn' },
  });

  const user = await fetchWebAuthSession(fakeFetch);

  assert.equal(fakeFetch.calls.length, 1);
  assert.equal(fakeFetch.calls[0].url, '/api/auth/session');
  assert.equal(fakeFetch.calls[0].init.credentials, 'include');
  assert.equal(fakeFetch.calls[0].init.method, 'GET');
  assert.deepEqual(user, {
    uid: '',
    email: 'gamer@example.com',
    displayName: 'Nguyễn Sơn',
    avatarUrl: '',
    isAdmin: false,
  });
});

test('fetchWebAuthSession propagates admin flag and falls back to email for display name', async () => {
  const fakeFetch = makeMockFetch(200, {
    authenticated: true,
    isAdmin: true,
    user: { email: 'admin@example.com' },
  });

  const user = await fetchWebAuthSession(fakeFetch);

  assert.deepEqual(user, {
    uid: '',
    email: 'admin@example.com',
    displayName: 'admin@example.com',
    avatarUrl: '',
    isAdmin: true,
  });
});

test('fetchWebAuthSession returns null for unauthenticated 200 and 401 responses', async () => {
  const unauth = makeMockFetch(200, { authenticated: false });
  assert.equal(await fetchWebAuthSession(unauth), null);
  assert.equal(unauth.calls[0].init.credentials, 'include');

  const unauthorized = makeMockFetch(401, { error: 'Unauthorized' });
  assert.equal(await fetchWebAuthSession(unauthorized), null);
  assert.equal(unauthorized.calls[0].init.credentials, 'include');
});

test('signOutWebAuth POSTs /api/auth/logout with cookies and notifies gv_auth_sync', async () => {
  await withFakeBroadcastChannel(async (posted) => {
    const fakeFetch = makeMockFetch(200, { ok: true });

    await signOutWebAuth(fakeFetch);

    assert.equal(fakeFetch.calls.length, 1);
    assert.equal(fakeFetch.calls[0].url, '/api/auth/logout');
    assert.equal(fakeFetch.calls[0].init.method, 'POST');
    assert.equal(fakeFetch.calls[0].init.credentials, 'include');
    assert.equal(posted.length, 1);
    assert.equal(posted[0].name, 'gv_auth_sync');
  });
});

test('getHomeBaseUrl uses relative links on gametracking.id.vn and absolute fallback elsewhere', () => {
  assert.equal(getHomeBaseUrl('gametracking.id.vn'), '');
  assert.equal(getHomeBaseUrl('game-vault-worker.gamevault-son.workers.dev'), 'https://gametracking.id.vn');
});

const LEGACY_KEYS = [
  'gv_admin_session_token',
  'gv_dash_session_token',
  'gv_web_user_cache',
  'gv_admin_cf_token',
  'gv_dash_cf_token',
];

function assertLegacyKeysOnlyForCleanup(src, label) {
  const lines = src.split(/\r?\n/);
  for (const key of LEGACY_KEYS) {
    const hits = lines.filter((line) => line.includes(key));
    assert.equal(hits.length, 1, `${label}: ${key} should only appear once (cleanup list)`);
    assert.ok(!/getItem|setItem/.test(hits[0]), `${label}: ${key} must not be read/written`);
  }
  assert.ok(src.includes('removeItem'), `${label}: cleanup must call removeItem`);
}

test('source assertions: cookie-only auth, no bearer tokens, no CF token headers or storage', () => {
  const apiSrc = fs.readFileSync(path.resolve('admin-web/src/api.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('admin-web/src/App.tsx'), 'utf8');
  const panelSrc = fs.readFileSync(path.resolve('admin-web/src/components/ServerStatusPanel.tsx'), 'utf8');
  const webAuthSrc = fs.readFileSync(path.resolve('community-web/src/webAuth.ts'), 'utf8');

  // Cookie credentials are always sent.
  assert.ok(apiSrc.includes("credentials: 'include'"), 'api.ts sends credentials: include');
  assert.ok(webAuthSrc.includes('credentials: "include"'), 'webAuth.ts sends credentials: include');
  assert.ok(apiSrc.includes('cleanupLegacyWebStorage'), 'api.ts exports cleanupLegacyWebStorage');
  assert.ok(apiSrc.includes('logoutAdminSession'), 'api.ts exports logoutAdminSession');
  assert.ok(appSrc.includes('cleanupLegacyWebStorage()'), 'App.tsx cleans legacy storage on startup');
  assert.ok(appSrc.includes('getAdminMe()'), 'App.tsx checks session via getAdminMe');
  assert.ok(appSrc.includes('logoutAdminSession'), 'App.tsx signs out via logoutAdminSession');
  assert.ok(appSrc.includes('status === 401'), 'App.tsx handles 401');
  assert.ok(appSrc.includes('status === 403'), 'App.tsx handles 403');

  // No bearer token headers or storage-backed tokens anywhere in web clients.
  for (const [label, src] of [
    ['api.ts', apiSrc],
    ['App.tsx', appSrc],
    ['ServerStatusPanel.tsx', panelSrc],
    ['webAuth.ts', webAuthSrc],
  ]) {
    assert.ok(!src.includes('Authorization'), `${label}: no Authorization header`);
    assert.ok(!src.includes('Bearer'), `${label}: no Bearer token usage`);
    assert.ok(!/X-CF-Token/i.test(src), `${label}: no X-CF-Token header`);
    assert.ok(!/Cloudflare API Token.*localStorage/i.test(src), `${label}: no CF token in localStorage`);
  }

  // Server status accepts a fixed scope and abort signal, never a credential.
  assert.ok(!panelSrc.includes('cfTokenInput'), 'ServerStatusPanel has no CF token input state');
  assert.ok(!panelSrc.includes('<form'), 'ServerStatusPanel has no CF token form');
  assert.ok(!panelSrc.includes('getStoredCfToken'), 'ServerStatusPanel does not read stored CF token');
  assert.ok(!panelSrc.includes('setStoredCfToken'), 'ServerStatusPanel does not store CF token');
  assert.deepEqual([...panelSrc.matchAll(/fetchAdminServerStatus\(([^)]*)\)/g)].map(m => m[1]).sort(),
    ["'details', controller.signal", "'overview', controller.signal", "'ping', controller.signal", "'storage', controller.signal"]);
  assert.ok(panelSrc.includes('CF_API_TOKEN'), 'ServerStatusPanel points admins to CF_API_TOKEN Worker secret');

  // Legacy keys may only be referenced in cleanup lists that call removeItem.
  assertLegacyKeysOnlyForCleanup(apiSrc, 'api.ts');
  assertLegacyKeysOnlyForCleanup(webAuthSrc, 'webAuth.ts');
  assert.ok(webAuthSrc.includes('cleanupLegacyWebAuthStorage'), 'webAuth.ts exports cleanupLegacyWebAuthStorage');
  assert.ok(webAuthSrc.includes('fetchWebAuthSession'), 'webAuth.ts exports fetchWebAuthSession');
  assert.ok(webAuthSrc.includes('gv_auth_sync'), 'webAuth.ts syncs on gv_auth_sync');
});
