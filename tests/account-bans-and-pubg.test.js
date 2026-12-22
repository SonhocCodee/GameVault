import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isBannedPubgGame, isBannedPubgProcess } from '../src/shared/banned-games.ts';
import worker from '../worker/src/index.ts';
import { createTestWorkerEnv, createTestSessionToken } from './test-helpers-cloudflare.js';

test('isBannedPubgProcess and isBannedPubgGame match PUBG exes, Steam IDs, keys, and titles', () => {
  assert.equal(isBannedPubgProcess('TslGame.exe'), true);
  assert.equal(isBannedPubgProcess('tslgame_be.exe'), true);
  assert.equal(isBannedPubgProcess('ExecPubg.exe'), true);
  assert.equal(isBannedPubgProcess('Game.exe', 'D:\\SteamLibrary\\steamapps\\common\\PUBG\\TslGame\\Binaries\\Win64\\Game.exe'), true);
  assert.equal(isBannedPubgProcess('cs2.exe', 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe'), false);

  assert.equal(isBannedPubgGame({ steamId: 578080 }), true);
  assert.equal(isBannedPubgGame({ gameKey: 's_578080' }), true);
  assert.equal(isBannedPubgGame({ gameKey: 't_pubg' }), true);
  assert.equal(isBannedPubgGame({ title: 'PUBG: BATTLEGROUNDS' }), true);
  assert.equal(isBannedPubgGame({ gameKey: '730', title: 'Counter-Strike 2', steamId: 730 }), false);
});

test('account ban lifecycle: report PUBG -> blocks PoE2 & sync -> appeal -> admin unban', async () => {
  const { env, d1 } = await createTestWorkerEnv();
  const migrationSql = fs.readFileSync(
    path.resolve('worker/migrations/0047_fix_cs2_metadata_and_pubg_ban.sql'),
    'utf8',
  );
  d1.sqlite.exec(migrationSql);
  const aliceToken = await createTestSessionToken({
    uid: 'alice',
    email: 'alice@example.com',
    displayName: 'Alice',
  });
  const adminToken = await createTestSessionToken({
    uid: 'admin',
    email: 'son62320@gmail.com',
    displayName: 'Admin',
  });
  d1.sqlite
    .prepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)')
    .run('alice', 'alice@example.com', 'Alice');
  d1.sqlite
    .prepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)')
    .run('admin', 'son62320@gmail.com', 'Admin');

  const req = (path, method = 'GET', body, token = aliceToken) =>
    worker.fetch(
      new Request(`https://example.com${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );

  // Initially not banned
  let res = await req('/api/account/ban-status');
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.equal(data.banned, false);

  // Report PUBG detected (1st offense)
  res = await req('/api/account/ban/pubg', 'POST', { exeName: 'TslGame.exe' });
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.banned, true);
  assert.equal(data.reason, 'pubg_detected');
  assert.equal(data.offenseCount, 1);
  assert.equal(data.permanent, false);

  // PoE2 catalog is blocked with 403 while banned
  res = await req('/api/patches/poe2/catalog');
  assert.equal(res.status, 403);

  // Library sync is blocked with 403 while banned
  res = await req('/api/library/sync', 'POST', { items: [] });
  assert.equal(res.status, 403);

  // Submit unban appeal
  res = await req('/api/account/unban-appeal', 'POST', { message: 'Tôi đã xóa hoàn toàn PUBG khỏi máy.' });
  assert.equal(res.status, 201);
  data = await res.json();
  assert.equal(data.appeal.status, 'pending');

  // Duplicate pending appeal returns 409
  res = await req('/api/account/unban-appeal', 'POST', { message: 'Gửi lại yêu cầu mở khóa lần nữa.' });
  assert.equal(res.status, 409);

  // Admin lists bans
  res = await req('/api/admin/bans', 'GET', undefined, adminToken);
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.bans.length, 1);
  assert.equal(data.bans[0].uid, 'alice');
  assert.equal(data.bans[0].offenseCount, 1);
  assert.equal(Boolean(data.bans[0].permanent), false);

  // Admin unbans user
  res = await req('/api/admin/bans/alice/unban', 'POST', { adminNote: 'OK đã mở lại' }, adminToken);
  assert.equal(res.status, 200);

  // User is unbanned and can access PoE2 catalog again
  res = await req('/api/account/ban-status');
  data = await res.json();
  assert.equal(data.banned, false);
  assert.equal(data.appeal.status, 'approved');

  res = await req('/api/patches/poe2/catalog');
  assert.equal(res.status, 200);

  // Repeat offense (2nd PUBG detection after unban) -> permanent ban
  res = await req('/api/account/ban/pubg', 'POST', { exeName: 'TslGame.exe' });
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.banned, true);
  assert.equal(data.offenseCount, 2);
  assert.equal(data.permanent, true);

  // Cannot submit appeal on permanent ban
  res = await req('/api/account/unban-appeal', 'POST', { message: 'Xin mở lại lần nữa sau khi tái phạm.' });
  assert.equal(res.status, 403);

  // Admin cannot unban permanent ban
  res = await req('/api/admin/bans/alice/unban', 'POST', { adminNote: 'Try unban' }, adminToken);
  assert.equal(res.status, 403);

  // PoE2 catalog remains blocked with 403
  res = await req('/api/patches/poe2/catalog');
  assert.equal(res.status, 403);

  // PUBG discovery search returns empty
  res = await req('/api/community/search?q=pubg');
  assert.equal(res.status, 200);
  data = await res.json();
  assert.deepEqual(data.items, []);
});
