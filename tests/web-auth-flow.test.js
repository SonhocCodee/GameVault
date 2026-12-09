import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ADMIN_TOKEN_KEY,
  DASH_TOKEN_KEY,
  WEB_USER_CACHE_KEY,
  decodeJwtPayload,
  getHomeBaseUrl,
  readWebAuthUser,
  signOutWebAuth,
} from '../community-web/src/webAuth.ts';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

function makeFakeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.fakesig`;
}

test('webAuth reads and mirrors token between dashboard and admin storage keys', () => {
  const nowSec = 1_800_000_000;
  const token = makeFakeJwt({
    uid: 'user-123',
    email: 'gamer@example.com',
    displayName: 'Nguyễn Sơn',
    exp: nowSec + 3600,
  });

  const storage = createMemoryStorage({
    [DASH_TOKEN_KEY]: token,
    [WEB_USER_CACHE_KEY]: JSON.stringify({
      uid: 'user-123',
      email: 'gamer@example.com',
      displayName: 'Sơn Custom',
      avatarUrl: 'https://example.com/avatar.png',
      isAdmin: true,
    }),
  });

  const user = readWebAuthUser(storage, nowSec);
  assert.deepEqual(user, {
    uid: 'user-123',
    email: 'gamer@example.com',
    displayName: 'Sơn Custom',
    avatarUrl: 'https://example.com/avatar.png',
    isAdmin: true,
  });
  assert.equal(storage.getItem(ADMIN_TOKEN_KEY), token);

  signOutWebAuth(storage);
  assert.deepEqual(storage.dump(), {});
});

test('webAuth clears expired tokens and ignores mismatched user cache', () => {
  const nowSec = 1_800_000_000;
  const expiredToken = makeFakeJwt({
    uid: 'user-123',
    exp: nowSec - 10,
  });

  const expiredStorage = createMemoryStorage({
    [ADMIN_TOKEN_KEY]: expiredToken,
    [WEB_USER_CACHE_KEY]: JSON.stringify({ uid: 'user-123', displayName: 'Old' }),
  });
  assert.equal(readWebAuthUser(expiredStorage, nowSec), null);
  assert.deepEqual(expiredStorage.dump(), {});

  const validToken = makeFakeJwt({
    uid: 'user-999',
    email: 'new@example.com',
    displayName: 'New User',
    exp: nowSec + 3600,
  });
  const mismatchedStorage = createMemoryStorage({
    [ADMIN_TOKEN_KEY]: validToken,
    [WEB_USER_CACHE_KEY]: JSON.stringify({ uid: 'user-123', displayName: 'Wrong User', isAdmin: true }),
  });
  const user = readWebAuthUser(mismatchedStorage, nowSec);
  assert.equal(user?.uid, 'user-999');
  assert.equal(user?.displayName, 'New User');
  assert.equal(user?.isAdmin, false);
  assert.equal(mismatchedStorage.getItem(DASH_TOKEN_KEY), validToken);
});

test('decodeJwtPayload handles non-ASCII UTF-8 display names cleanly', () => {
  const nowSec = 1_800_000_000;
  const token = makeFakeJwt({
    uid: 'u-utf8',
    displayName: 'Đạt Vũ 🎮',
    exp: nowSec + 120,
  });
  const payload = decodeJwtPayload(token, nowSec);
  assert.equal(payload?.displayName, 'Đạt Vũ 🎮');
});

test('getHomeBaseUrl uses relative links on gametracking.id.vn and absolute fallback elsewhere', () => {
  assert.equal(getHomeBaseUrl('gametracking.id.vn'), '');
  assert.equal(getHomeBaseUrl('game-vault-worker.gamevault-son.workers.dev'), 'https://gametracking.id.vn');
});

test('admin-web keeps shared session on 403/5xx and only clears tokens on 401', () => {
  const apiSrc = fs.readFileSync(path.resolve('admin-web/src/api.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('admin-web/src/App.tsx'), 'utf8');

  assert.ok(apiSrc.includes('gv_dash_session_token'));
  assert.ok(apiSrc.includes('gv_admin_session_token'));
  assert.ok(apiSrc.includes('gv_web_user_cache'));
  assert.ok(appSrc.includes('status === 401'));
  assert.ok(appSrc.includes('status === 403'));
  assert.ok(appSrc.includes('void loadCovers'));
});
