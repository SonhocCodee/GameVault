import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../worker/src/index.ts';
import { authHeader, createTestSessionToken, createTestWorkerEnv } from './test-helpers-cloudflare.js';

const DEVICE_HOME = `device-${'a'.repeat(48)}`;
const DEVICE_OFFICE = `device-${'b'.repeat(48)}`;
const SPECS = { gpu: 'AMD Radeon RX 7800 XT', cpu: 'Intel Core i5-13400F', ramGb: 32 };
const DEDUPE_MIGRATION = fs.readFileSync(new URL('../worker/migrations/0018_dedupe_user_hardware_profiles.sql', import.meta.url), 'utf8');

describe('Worker hardware machine identity regressions', () => {
  let env;
  let d1;
  const uid = 'machine-owner';

  beforeEach(async () => {
    ({ env, d1 } = await createTestWorkerEnv());
    await d1.prepare('INSERT INTO users (uid, email, display_name) VALUES (?, ?, ?)')
      .bind(uid, 'owner@gamevault.test', 'Machine Owner').run();
  });

  afterEach(() => d1?.sqlite.close());

  async function putHardware(profile, owner = uid) {
    const token = await createTestSessionToken({ uid: owner, email: `${owner}@gamevault.test` }, env.SESSION_SECRET);
    const response = await worker.fetch(new Request('http://localhost/api/users/me/hardware', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeader(token) },
      body: JSON.stringify(profile),
    }), env);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  }

  async function rows(owner = uid) {
    return (await d1.prepare('SELECT * FROM user_hardware_profiles WHERE uid = ? ORDER BY machine_key')
      .bind(owner).all()).results;
  }

  async function seed(machineKey, machineName, options = {}) {
    await d1.prepare(`INSERT INTO user_hardware_profiles
      (uid, machine_key, machine_name, gpu, cpu, ram_gb, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(options.uid || uid, machineKey, machineName, options.gpu || SPECS.gpu,
        options.cpu || SPECS.cpu, options.ramGb ?? SPECS.ramGb,
        options.firstSeenAt || '2026-11-20 09:00:00', options.lastSeenAt || '2026-11-25 10:00:00').run();
  }

  test('repeated Google login and upload from the same machine keep one profile', async () => {
    for (let i = 0; i < 3; i++) {
      const login = await worker.fetch(new Request('http://localhost/api/auth/google', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: `mock:${JSON.stringify({ uid, email: 'owner@gamevault.test', displayName: 'Machine Owner' })}` }),
      }), env);
      assert.equal(login.status, 200);
      await putHardware({ ...SPECS, machineKey: DEVICE_HOME, machineName: 'HOME-PC' });
    }
    const profiles = await rows();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].machine_key, DEVICE_HOME);
  });

  test('a stable device key updates changed hardware and hostname in place', async () => {
    await seed(DEVICE_HOME, 'HOME-PC', { firstSeenAt: '2026-01-03 12:00:00' });
    const changed = { gpu: 'NVIDIA GeForce RTX 5090', cpu: 'AMD Ryzen 9 9950X', ramGb: 64 };
    await putHardware({ ...changed, machineKey: DEVICE_HOME, machineName: 'RENAMED-PC' });
    const profiles = await rows();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].machine_key, DEVICE_HOME);
    assert.equal(profiles[0].machine_name, 'RENAMED-PC');
    assert.equal(profiles[0].gpu, changed.gpu);
    assert.equal(profiles[0].cpu, changed.cpu);
    assert.equal(profiles[0].ram_gb, changed.ramGb);
    assert.equal(profiles[0].first_seen_at, '2026-01-03 12:00:00');
    assert.ok(profiles[0].last_seen_at > '2026-11-25 10:00:00');
  });

  test('a stable machine adopts unambiguous legacy aliases and preserves its first-seen date', async () => {
    await seed('legacy-default', 'PC', { firstSeenAt: '2025-03-01 08:00:00' });
    await seed('hw-1234abcd', '', { firstSeenAt: '2026-10-01 08:00:00' });
    await seed('pc-0123456789abcdef', 'HOME-PC');
    await putHardware({ ...SPECS, machineKey: DEVICE_HOME, machineName: 'HOME-PC' });
    const profiles = await rows();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].machine_key, DEVICE_HOME);
    assert.equal(profiles[0].machine_name, 'HOME-PC');
    assert.equal(profiles[0].first_seen_at, '2025-03-01 08:00:00');
    assert.ok(profiles[0].last_seen_at > '2026-11-25 10:00:00');
  });

  test('two stable device IDs with identical names and hardware remain separate machines', async () => {
    await putHardware({ ...SPECS, machineKey: DEVICE_HOME, machineName: 'DESKTOP' });
    await putHardware({ ...SPECS, machineKey: DEVICE_OFFICE, machineName: 'DESKTOP' });
    await putHardware({ ...SPECS, machineKey: DEVICE_HOME, machineName: 'DESKTOP' });
    assert.deepEqual((await rows()).map(row => row.machine_key), [DEVICE_HOME, DEVICE_OFFICE]);
  });

  test('legacy profiles with distinct explicit machine names are not merged by hardware alone', async () => {
    await seed('pc-0123456789abcdef', 'HOME-PC');
    await seed('pc-fedcba9876543210', 'OFFICE-PC');
    await putHardware({ ...SPECS, machineKey: DEVICE_HOME, machineName: 'HOME-PC' });
    const profiles = await rows();
    assert.equal(profiles.length, 2);
    assert.ok(profiles.some(row => row.machine_key === DEVICE_HOME && row.machine_name === 'HOME-PC'));
    assert.ok(profiles.some(row => row.machine_key === 'pc-fedcba9876543210' && row.machine_name === 'OFFICE-PC'));
  });

  test('an old client without a machine key reuses a uniquely matching stable profile', async () => {
    await seed(DEVICE_HOME, 'HOME-PC', { firstSeenAt: '2026-01-03 12:00:00' });
    await putHardware(SPECS);
    await putHardware(SPECS);
    const profiles = await rows();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].machine_key, DEVICE_HOME);
    assert.equal(profiles[0].machine_name, 'HOME-PC');
    assert.equal(profiles[0].first_seen_at, '2026-01-03 12:00:00');
  });

  test('an old client with a regenerated installation key reuses the same named machine', async () => {
    await seed('pc-0123456789abcdef', 'HOME-PC', { firstSeenAt: '2026-01-03 12:00:00' });
    await putHardware({ ...SPECS, machineKey: 'pc-fedcba9876543210', machineName: 'HOME-PC' });
    const profiles = await rows();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].machine_name, 'HOME-PC');
    assert.equal(profiles[0].first_seen_at, '2026-01-03 12:00:00');
  });

  test('legacy alias reconciliation never changes another user with matching hardware', async () => {
    const otherUid = 'another-machine-owner';
    await d1.prepare('INSERT INTO users (uid, email, display_name) VALUES (?, ?, ?)')
      .bind(otherUid, 'other@gamevault.test', 'Other Owner').run();
    await seed('legacy-default', 'PC');
    await seed('legacy-default', 'PC', { uid: otherUid });
    await seed(DEVICE_HOME, 'HOME-PC', { uid: otherUid });
    const before = await rows(otherUid);
    await putHardware({ ...SPECS, machineKey: DEVICE_HOME, machineName: 'HOME-PC' });
    assert.equal((await rows()).length, 1);
    assert.deepEqual(await rows(otherUid), before);
  });

  test('only the owner and administrators receive device identities and activity dates after alias reconciliation', async () => {
    await seed('legacy-default', 'PC', { firstSeenAt: '2025-03-01 08:00:00' });
    await seed('hw-1234abcd', '');
    await seed('pc-0123456789abcdef', 'HOME-PC');
    env.ADMIN_EMAILS = 'admin@gamevault.test';
    const token = await createTestSessionToken({ uid: 'admin', email: 'admin@gamevault.test' }, env.SESSION_SECRET);
    const adminResponse = await worker.fetch(new Request('http://localhost/api/admin/users', {
      headers: authHeader(token),
    }), env);
    assert.equal(adminResponse.status, 200);
    const adminData = await adminResponse.json();
    const adminProfiles = adminData.users.find(user => user.uid === uid).hardwareProfiles;
    assert.equal(adminProfiles.length, 1);
    assert.equal(adminProfiles[0].machineName, 'HOME-PC');
    assert.equal(adminProfiles[0].firstSeenAt, '2025-03-01 08:00:00');

    const ownerToken = await createTestSessionToken({ uid, email: 'owner@gamevault.test' }, env.SESSION_SECRET);
    const otherToken = await createTestSessionToken({ uid: 'other', email: 'other@gamevault.test' }, env.SESSION_SECRET);
    for (const session of [ownerToken, token, undefined, otherToken]) {
      const response = await worker.fetch(new Request(`http://localhost/api/users/${uid}`, {
        headers: session ? authHeader(session) : {},
      }), env);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
      assert.match(response.headers.get('Vary'), /Authorization/i);
      const data = await response.json();
      if (session === ownerToken || session === token) {
        assert.equal(data.email, 'owner@gamevault.test');
        assert.ok(data.createdAt && data.updatedAt);
        assert.deepEqual(data.hardwareProfiles, adminProfiles);
      } else {
        assert.equal(data.email, '');
        assert.equal(Object.hasOwn(data, 'createdAt'), false);
        assert.equal(Object.hasOwn(data, 'updatedAt'), false);
        assert.deepEqual(data.hardwareProfiles, [SPECS]);
      }
    }
  });

  test('migration merges unambiguous aliases and preserves earliest and latest timestamps', async () => {
    await seed('legacy-default', 'PC', { firstSeenAt: '2025-01-01 08:00:00', lastSeenAt: '2026-11-28 10:00:00' });
    await seed('hw-1234abcd', '', { lastSeenAt: '2026-11-29 10:00:00' });
    await seed('pc-0123456789abcdef', 'HOME-PC');
    await d1.exec(DEDUPE_MIGRATION);
    const profiles = await rows();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].machine_key, 'pc-0123456789abcdef');
    assert.equal(profiles[0].machine_name, 'HOME-PC');
    assert.equal(profiles[0].first_seen_at, '2025-01-01 08:00:00');
    assert.equal(profiles[0].last_seen_at, '2026-11-29 10:00:00');
    await d1.exec(DEDUPE_MIGRATION);
    assert.deepEqual(await rows(), profiles);
  });

  test('migration gives stable device IDs priority and recovers a meaningful hostname', async () => {
    await seed(DEVICE_HOME, '', { firstSeenAt: '2026-11-22 09:00:00' });
    await seed('pc-0123456789abcdef', 'HOME-PC', { firstSeenAt: '2025-01-01 08:00:00' });
    await seed('hw-1234abcd', '', { lastSeenAt: '2026-11-29 10:00:00' });
    await d1.exec(DEDUPE_MIGRATION);
    const profiles = await rows();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].machine_key, DEVICE_HOME);
    assert.equal(profiles[0].machine_name, 'HOME-PC');
    assert.equal(profiles[0].first_seen_at, '2025-01-01 08:00:00');
    assert.equal(profiles[0].last_seen_at, '2026-11-29 10:00:00');
  });

  test('migration preserves separate stable IDs even when both hostname and hardware match', async () => {
    await seed(DEVICE_HOME, 'DESKTOP');
    await seed(DEVICE_OFFICE, 'DESKTOP');
    await seed('legacy-default', 'PC');
    const before = await rows();
    await d1.exec(DEDUPE_MIGRATION);
    assert.deepEqual(await rows(), before);
  });

  test('migration preserves different concrete hostnames and does not guess generic ownership', async () => {
    await seed('pc-0123456789abcdef', 'HOME-PC');
    await seed('pc-fedcba9876543210', 'OFFICE-PC');
    await seed('hw-1234abcd', '');
    const before = await rows();
    await d1.exec(DEDUPE_MIGRATION);
    assert.deepEqual(await rows(), before);
  });

  test('migration compares hardware and hostnames without casing or surrounding whitespace', async () => {
    await seed('pc-0123456789abcdef', 'HOME-PC');
    await seed('pc-fedcba9876543210', ' home-pc ', {
      cpu: ` ${SPECS.cpu.toUpperCase()} `, gpu: ` ${SPECS.gpu.toLowerCase()} `,
      firstSeenAt: '2025-01-01 08:00:00', lastSeenAt: '2026-11-29 10:00:00',
    });
    await d1.exec(DEDUPE_MIGRATION);
    const profiles = await rows();
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].first_seen_at, '2025-01-01 08:00:00');
    assert.equal(profiles[0].last_seen_at, '2026-11-29 10:00:00');
  });

  test('migration groups hardware per user and keeps distinct hardware configurations', async () => {
    const otherUid = 'another-machine-owner';
    await d1.prepare('INSERT INTO users (uid, email, display_name) VALUES (?, ?, ?)')
      .bind(otherUid, 'other@gamevault.test', 'Other Owner').run();
    await seed('legacy-default', 'PC');
    await seed('pc-0123456789abcdef', 'HOME-PC');
    await seed('legacy-default', 'PC', { uid: otherUid });
    await seed('pc-5555555555555555', 'WORK-PC', { gpu: 'Intel UHD Graphics 730', cpu: 'Intel Core i5-14400' });
    await d1.exec(DEDUPE_MIGRATION);
    assert.equal((await rows()).length, 2);
    assert.equal((await rows(otherUid)).length, 1);
    assert.equal((await rows(otherUid))[0].machine_key, 'legacy-default');
  });
});
