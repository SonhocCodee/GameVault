import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/src/index.ts';
import { createTestSessionToken, createTestWorkerEnv } from './test-helpers-cloudflare.js';

test('lifecycle events and admin filters reuse the daily count', async () => {
  const { env, d1 } = await createTestWorkerEnv();
  const db = d1.sqlite;
  for (const name of ['0042_admin_user_list', '0048_admin_daily_active', '0049_admin_activity', '0050_admin_presence']) {
    db.exec(readFileSync(new URL('../worker/migrations/' + name + '.sql', import.meta.url), 'utf8'));
  }
  const token = await createTestSessionToken({ uid: 'admin', email: 'son62320@gmail.com' });
  const call = async (path, body) => {
    const res = await worker.fetch(new Request('https://example.com/api/' + path, {
      headers: { Authorization: 'Bearer ' + token },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    }), env);
    assert.equal(res.status, 200);
    return res.json();
  };
  const ping = body => call('users/me/heartbeat', body);
  db.exec(`CREATE TABLE writes (n INTEGER);
    CREATE TRIGGER track_writes AFTER UPDATE OF last_active_at ON users BEGIN INSERT INTO writes VALUES (1); END;`);
  await ping({ machineName: 'PC' });
  await ping({ machineName: 'PC' });
  assert.equal(db.prepare('SELECT count(*) n FROM writes').get().n, 0);
  const online = await call('admin/users?summary=1&onlineOnly=1');
  assert.equal(online.onlineCount, 1);
  assert.equal(online.total, 1);
  await ping({ offline: true });
  assert.equal((await call('admin/users?summary=1&onlineOnly=1')).total, 0);
  await ping({ machineName: 'PC' });
  assert.equal(db.prepare('SELECT active_users FROM admin_daily_active_stats').get().active_users, 1);
  db.exec("INSERT INTO users(uid,email,last_active_at) VALUES ('old','old@example.com',datetime('now','-60 days'))");
  const inactive = await call('admin/users?summary=1&inactiveDays=30&sort=inactive');
  assert.deepEqual(inactive.users.map(u => u.uid), ['old']);
  db.close();
});

test('historical and live DAU share one account per Vietnam day', () => {
  const db = new DatabaseSync(':memory:');
  const migration = name => db.exec(readFileSync(new URL('../worker/migrations/' + name + '.sql', import.meta.url), 'utf8'));
  db.exec(`
    CREATE TABLE users(uid TEXT PRIMARY KEY, last_active_at TEXT, is_online INTEGER);
    CREATE TABLE user_power_daily(uid TEXT, local_date TEXT, duration_seconds INTEGER);
    CREATE TABLE user_sessions(uid TEXT, source TEXT, start_time TEXT, end_time TEXT, duration_minutes INTEGER);
    INSERT INTO users VALUES ('a','2025-01-01 16:55',1);
    INSERT INTO user_power_daily VALUES ('a','2025-01-01',10),('a','2025-01-01',20),('b','2025-01-01',0);
    INSERT INTO user_sessions VALUES ('a','tracker','2025-01-01T16:55Z','2025-01-01T17:10Z',15),
      ('b','ptwatch','2025-01-01T22:00','2025-01-01T23:00',60),
      ('c','amd_import','2025-01-01',NULL,20);`);
  migration('0048_admin_daily_active');
  const upgrade = () => migration('0049_admin_activity');
  const counts = () => db.prepare('SELECT active_users FROM admin_daily_active_stats ORDER BY day').all().map(r => r.active_users);
  upgrade();
  upgrade();
  assert.deepEqual(counts(), [2,1]);
  db.exec(`
    UPDATE users SET last_active_at='2025-01-01 17:11';
    INSERT INTO user_power_daily VALUES ('a','2025-01-02',40);
    UPDATE user_power_daily SET duration_seconds=30 WHERE uid='b';
    INSERT INTO user_sessions VALUES ('c','tracker','2025-01-01T16:59Z',NULL,1);
    UPDATE user_sessions SET end_time='2025-01-01T17:10Z' WHERE uid='c' AND source='tracker';
    INSERT INTO user_power_daily VALUES ('d','2025-01-02',10);`);
  assert.deepEqual(counts(), [3,3]);
  upgrade();
  assert.deepEqual(counts(), [3,3]);
  db.close();
});
