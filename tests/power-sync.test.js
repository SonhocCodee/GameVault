import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker from '../worker/src/index.ts';
import { createTestWorkerEnv, createTestSessionToken, authHeader } from './test-helpers-cloudflare.js';
import {
  initDb,
  closeDb,
  createGame,
  flushPowerBuckets,
  getPowerStatsDashboard,
} from '../src/main/db.ts';
import {
  buildLocalDailyPowerPayloads,
  mergeCloudDailyPowerIntoDb,
  syncPowerDailyNow,
} from '../src/main/power/power-sync.ts';

describe('Daily Power Cloud Sync — Worker API', () => {
  it('rejects unauthenticated GET and POST requests', async () => {
    const { env } = await createTestWorkerEnv();
    const getResp = await worker.fetch(new Request('https://api.example.com/api/power/daily'), env);
    assert.equal(getResp.status, 401);

    const postResp = await worker.fetch(
      new Request('https://api.example.com/api/power/daily', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ machineKey: 'dev-1', days: [] }),
      }),
      env
    );
    assert.equal(postResp.status, 401);
  });

  it('rejects invalid payloads with 400', async () => {
    const { env } = await createTestWorkerEnv();
    const token = await createTestSessionToken({ uid: 'u1', email: 'u1@example.com' }, env.SESSION_SECRET);

    const badMachine = await worker.fetch(
      new Request('https://api.example.com/api/power/daily', {
        method: 'POST',
        headers: { ...authHeader(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ machineKey: '', days: [{ localDate: '2026-12-18', durationSeconds: 60 }] }),
      }),
      env
    );
    assert.equal(badMachine.status, 400);

    const badDate = await worker.fetch(
      new Request('https://api.example.com/api/power/daily', {
        method: 'POST',
        headers: { ...authHeader(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ machineKey: 'dev-1', days: [{ localDate: '2026/12/18', durationSeconds: 60 }] }),
      }),
      env
    );
    assert.equal(badDate.status, 400);
  });

  it('sends a single statement for 90 days and skips identical updates', async () => {
    const { env, d1 } = await createTestWorkerEnv();
    const token = await createTestSessionToken({ uid: 'u1', email: 'u1@example.com' }, env.SESSION_SECRET);
    const days = Array.from({ length: 90 }, (_, i) => ({
      localDate: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      durationSeconds: 60 + i, totalWh: 2.5 + i,
    }));
    const send = async batch => {
      const res = await worker.fetch(new Request('https://api.example.com/api/power/daily', {
        method: 'POST', headers: authHeader(token),
        body: JSON.stringify({ machineKey: 'abc', days: batch }),
      }), env);
      assert.equal(res.status, 200);
    };
    const prepare = d1.prepare.bind(d1);
    let inserts = 0;
    d1.prepare = sql => {
      if (sql.includes('INSERT INTO user_power_daily')) inserts++;
      return prepare(sql);
    };
    await send(days);
    assert.equal(inserts, 1);
    assert.equal(d1.sqlite.prepare('SELECT COUNT(*) AS n FROM user_power_daily').get().n, 90);
    await send(days);
    assert.equal(d1.sqlite.prepare('SELECT changes() AS n').get().n, 0);
    await send([{ ...days[0], durationSeconds: 77 }]);
    assert.equal(d1.sqlite.prepare('SELECT duration_seconds AS n FROM user_power_daily ORDER BY local_date LIMIT 1').get().n, 77);
  });

  it('upserts daily summaries and returns them sorted desc', async () => {
    const { env } = await createTestWorkerEnv();
    const token = await createTestSessionToken({ uid: 'u1', email: 'u1@example.com' }, env.SESSION_SECRET);

    const upsertResp = await worker.fetch(
      new Request('https://api.example.com/api/power/daily', {
        method: 'POST',
        headers: { ...authHeader(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          machineKey: 'device-abc',
          machineName: 'MainPC',
          days: [
            {
              localDate: '2026-12-17',
              durationSeconds: 3600,
              gamingSeconds: 1800,
              idleSeconds: 1800,
              vgaWh: 150,
              cpuWh: 60,
              monitorWh: 30,
              systemBaseWh: 40,
              fanLedWh: 10,
              psuLossWh: 20,
              totalWh: 310,
              gamingWh: 220,
              idleWh: 90,
              costVnd: 930,
              rateVndPerKwh: 3000,
            },
            {
              localDate: '2026-12-18',
              durationSeconds: 7200,
              gamingSeconds: 0,
              idleSeconds: 7200,
              vgaWh: 60,
              cpuWh: 40,
              monitorWh: 60,
              systemBaseWh: 80,
              fanLedWh: 20,
              psuLossWh: 15,
              totalWh: 275,
              gamingWh: 0,
              idleWh: 275,
              costVnd: 825,
              rateVndPerKwh: 3000,
            },
          ],
        }),
      }),
      env
    );
    assert.equal(upsertResp.status, 200);
    const upBody = await upsertResp.json();
    assert.equal(upBody.success, true);
    assert.equal(upBody.upserted, 2);

    const getResp = await worker.fetch(
      new Request('https://api.example.com/api/power/daily?since=2026-12-17', {
        headers: authHeader(token),
      }),
      env
    );
    assert.equal(getResp.status, 200);
    const getBody = await getResp.json();
    assert.equal(getBody.days.length, 2);
    assert.equal(getBody.days[0].localDate, '2026-12-18');
    assert.equal(getBody.days[0].machineName, 'MainPC');
    assert.equal(getBody.days[1].localDate, '2026-12-17');
    assert.equal(getBody.days[1].gamingWh, 220);
    assert.equal(getBody.days[1].idleWh, 90);
  });
});

describe('Daily Power Cloud Sync — Client Aggregation & Merge', () => {
  let tmpDir;
  let db;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-power-sync-'));
    db = initDb(path.join(tmpDir, 'test.db'));
  });

  afterEach(() => {
    closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('aggregates local buckets and ignores synthetic cloud rows', () => {
    const game = createGame({ title: 'Elden Ring' });
    flushPowerBuckets(
      [
        {
          slotKey: '2026-12-18T10:00:00|idle',
          bucketStart: '2026-12-18T10:00:00',
          localDate: '2026-12-18',
          localMonth: '2026-12',
          gameId: null,
          sessionId: null,
          durationSeconds: 1800,
          vgaWh: 20,
          cpuWh: 15,
          monitorWh: 10,
          systemBaseWh: 20,
          fanLedWh: 5,
          psuLossWh: 5,
          totalWh: 75,
          costVnd: 225,
          rateVndPerKwh: 3000,
        },
        {
          slotKey: `2026-12-18T11:00:00|g:${game.id}`,
          bucketStart: '2026-12-18T11:00:00',
          localDate: '2026-12-18',
          localMonth: '2026-12',
          gameId: game.id,
          sessionId: null,
          durationSeconds: 3600,
          vgaWh: 200,
          cpuWh: 80,
          monitorWh: 30,
          systemBaseWh: 40,
          fanLedWh: 10,
          psuLossWh: 40,
          totalWh: 400,
          costVnd: 1200,
          rateVndPerKwh: 3000,
        },
      ],
      db
    );

    // Insert a synthetic cloud row for another date to verify it is NOT re-uploaded
    mergeCloudDailyPowerIntoDb(db, 'device-local', [
      {
        machineKey: 'device-other',
        machineName: 'Laptop',
        localDate: '2026-12-15',
        durationSeconds: 3600,
        gamingSeconds: 0,
        idleSeconds: 3600,
        vgaWh: 30,
        cpuWh: 20,
        monitorWh: 15,
        systemBaseWh: 25,
        fanLedWh: 5,
        psuLossWh: 5,
        totalWh: 100,
        gamingWh: 0,
        idleWh: 100,
        costVnd: 300,
        rateVndPerKwh: 3000,
      },
    ]);

    const payloads = buildLocalDailyPowerPayloads(db, {
      machineKey: 'device-local',
      machineName: 'Desktop',
    });
    assert.equal(payloads.length, 1);
    assert.equal(payloads[0].localDate, '2026-12-18');
    assert.equal(payloads[0].durationSeconds, 5400);
    assert.equal(payloads[0].gamingSeconds, 3600);
    assert.equal(payloads[0].idleSeconds, 1800);
    assert.equal(payloads[0].totalWh, 475);
    assert.equal(payloads[0].gamingWh, 400);
    assert.equal(payloads[0].idleWh, 75);
  });

  it('skips same-machine dates with local data, merges missing & other-machine dates, and preserves dashboard gaming/idle split', () => {
    flushPowerBuckets(
      [
        {
          slotKey: '2026-12-18T10:00:00|idle',
          bucketStart: '2026-12-18T10:00:00',
          localDate: '2026-12-18',
          localMonth: '2026-12',
          gameId: null,
          sessionId: null,
          durationSeconds: 3600,
          vgaWh: 40,
          cpuWh: 20,
          monitorWh: 20,
          systemBaseWh: 30,
          fanLedWh: 5,
          psuLossWh: 10,
          totalWh: 125,
          costVnd: 375,
          rateVndPerKwh: 3000,
        },
      ],
      db
    );

    const merged = mergeCloudDailyPowerIntoDb(db, 'device-local', [
      // Same machine & date already has local data -> MUST skip
      {
        machineKey: 'device-local',
        machineName: 'Desktop',
        localDate: '2026-12-18',
        durationSeconds: 999,
        gamingSeconds: 0,
        idleSeconds: 999,
        vgaWh: 999,
        cpuWh: 0,
        monitorWh: 0,
        systemBaseWh: 0,
        fanLedWh: 0,
        psuLossWh: 0,
        totalWh: 999,
        gamingWh: 0,
        idleWh: 999,
        costVnd: 999,
        rateVndPerKwh: 3000,
      },
      // Same machine missing date -> MUST restore with gaming/idle split
      {
        machineKey: 'device-local',
        machineName: 'Desktop',
        localDate: '2026-12-16',
        durationSeconds: 3600,
        gamingSeconds: 1800,
        idleSeconds: 1800,
        vgaWh: 200,
        cpuWh: 80,
        monitorWh: 40,
        systemBaseWh: 40,
        fanLedWh: 10,
        psuLossWh: 30,
        totalWh: 400,
        gamingWh: 300,
        idleWh: 100,
        costVnd: 1200,
        rateVndPerKwh: 3000,
      },
      // Other machine on same date -> MUST merge
      {
        machineKey: 'device-other',
        machineName: 'Laptop',
        localDate: '2026-12-18',
        durationSeconds: 1800,
        gamingSeconds: 0,
        idleSeconds: 1800,
        vgaWh: 20,
        cpuWh: 15,
        monitorWh: 10,
        systemBaseWh: 20,
        fanLedWh: 0,
        psuLossWh: 10,
        totalWh: 75,
        gamingWh: 0,
        idleWh: 75,
        costVnd: 225,
        rateVndPerKwh: 3000,
      },
    ]);
    assert.equal(merged, 2);

    const dashboard = getPowerStatsDashboard(
      { days: 30, months: 12, referenceDate: new Date(2026, 11, 18, 12, 0, 0) },
      db
    );
    // All-time = 125 (local 18) + 75 (other 18) + 400 (restored 16) = 600 Wh = 0.6 kWh
    assert.ok(Math.abs(dashboard.allTime.totalKwh - 0.6) < 1e-6);
    assert.ok(Math.abs(dashboard.allTime.gamingKwh - 0.3) < 1e-6);
    assert.ok(Math.abs(dashboard.allTime.idleKwh - 0.3) < 1e-6);
    assert.ok(Math.abs(dashboard.today.totalKwh - 0.2) < 1e-6);
  });

  it('syncPowerDailyNow pulls and pushes end-to-end against mocked worker', async () => {
    const { env } = await createTestWorkerEnv();
    const token = await createTestSessionToken({ uid: 'sync-user', email: 'sync@example.com' }, env.SESSION_SECRET);

    flushPowerBuckets(
      [
        {
          slotKey: '2026-12-19T09:00:00|idle',
          bucketStart: '2026-12-19T09:00:00',
          localDate: '2026-12-19',
          localMonth: '2026-12',
          gameId: null,
          sessionId: null,
          durationSeconds: 1800,
          vgaWh: 50,
          cpuWh: 25,
          monitorWh: 20,
          systemBaseWh: 25,
          fanLedWh: 5,
          psuLossWh: 10,
          totalWh: 135,
          costVnd: 405,
          rateVndPerKwh: 3000,
        },
      ],
      db
    );

    const mockFetch = (url, init) => worker.fetch(new Request(url, init), env);
    const result = await syncPowerDailyNow({
      db,
      forcePull: true,
      forcePush: true,
      fetchImpl: mockFetch,
      getWorkerBaseUrl: () => 'https://api.example.com',
      getAuthToken: async () => token,
      machineIdentity: { machineKey: 'device-test', machineName: 'TestPC' },
      nowMs: new Date(2026, 11, 19, 15, 0, 0).getTime(),
    });
    assert.equal(result.error, undefined);
    assert.equal(result.pushed, 1);

    const pullResp = await worker.fetch(
      new Request('https://api.example.com/api/power/daily', { headers: authHeader(token) }),
      env
    );
    const data = await pullResp.json();
    assert.equal(data.days.length, 1);
    assert.equal(data.days[0].localDate, '2026-12-19');
    assert.equal(data.days[0].totalWh, 135);
  });
});
