import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  initDb,
  closeDb,
  createGame,
  deleteGame,
  createSession,
  deleteSession,
  getSessionById,
  flushPowerBuckets,
  getPowerTodayTotals,
  getSessionPowerTotals,
  getPowerStatsDashboard,
  mergeFragmentedSessions,
  upsertMonitorProfile,
  getStoredMonitorProfile,
  getAllStoredMonitorProfiles,
  setMonitorManualWattsDb,
} from '../src/main/db.ts';
import { loadAppSettings, saveAppSettings } from '../src/main/settings.ts';
import { openAccountLibrary, persistDevicePreferences } from '../src/main/account-library.ts';

describe('Power SQLite Persistence, Rollups & Merge Suite', () => {
  let db;

  beforeEach(() => {
    closeDb();
    db = initDb(':memory:');
  });

  afterEach(() => {
    closeDb();
  });

  it('persists 24/7 idle and active-game buckets and updates session power rollups', () => {
    const game = createGame({ title: 'Cyberpunk 2077', exe_name: 'Cyberpunk2077.exe' });
    const session = createSession({
      game_id: game.id,
      start_time: '2026-12-08T10:00:00',
      end_time: '2026-12-08T10:30:00',
      duration_minutes: 30,
      source: 'tracker',
    });

    // 1) Idle bucket (gameId = null, sessionId = null)
    // 60s at 100W total (20W GPU + 40W CPU + 30W Monitor + 10W PSU loss) -> 100/60 Wh
    flushPowerBuckets([
      {
        bucketStart: '2026-12-08T09:59:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: null,
        sessionId: null,
        durationSeconds: 60,
        vgaWh: 20 / 60,
        cpuWh: 40 / 60,
        monitorWh: 30 / 60,
        psuLossWh: 10 / 60,
        totalWh: 100 / 60,
        costVnd: (100 / 60 / 1000) * 3000,
        rateVndPerKwh: 3000,
      },
      // 2) Gaming bucket slice 1 (30s at 300W total: 180 GPU + 70 CPU + 30 Mon + 20 PSU loss)
      {
        bucketStart: '2026-12-08T10:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: game.id,
        sessionId: session.id,
        durationSeconds: 30,
        vgaWh: (180 * 30) / 3600,
        cpuWh: (70 * 30) / 3600,
        monitorWh: (30 * 30) / 3600,
        psuLossWh: (20 * 30) / 3600,
        totalWh: (300 * 30) / 3600,
        costVnd: ((300 * 30) / 3600 / 1000) * 3000,
        rateVndPerKwh: 3000,
      },
    ], db);

    // 3) Accumulate another 30s into the SAME gaming minute slot_key at 340W total
    flushPowerBuckets([
      {
        bucketStart: '2026-12-08T10:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: game.id,
        sessionId: session.id,
        durationSeconds: 30,
        vgaWh: (220 * 30) / 3600,
        cpuWh: (70 * 30) / 3600,
        monitorWh: (30 * 30) / 3600,
        psuLossWh: (20 * 30) / 3600,
        totalWh: (340 * 30) / 3600,
        costVnd: ((340 * 30) / 3600 / 1000) * 3000,
        rateVndPerKwh: 3000,
      },
    ], db);

    const updatedSession = getSessionById(session.id);
    assert.ok(updatedSession !== null);
    // 30s @ 300W + 30s @ 340W = 60s @ 320W avg = 320/60 Wh = 5.3333... Wh
    assert.ok(Math.abs((updatedSession.energy_wh ?? 0) - 320 / 60) < 1e-6);
    assert.ok(Math.abs((updatedSession.avg_watts ?? 0) - 320) < 1e-6);
    assert.ok(Math.abs((updatedSession.vga_wh ?? 0) - 200 / 60) < 1e-6);
    assert.ok(Math.abs((updatedSession.cost_vnd ?? 0) - ((320 / 60) / 1000) * 3000) < 1e-6);

    const sessionTotals = getSessionPowerTotals(session.id, db);
    assert.ok(Math.abs(sessionTotals.sessionKwh - (320 / 60) / 1000) < 1e-9);

    const todayTotals = getPowerTodayTotals('2026-12-08', db);
    // Total = (100/60 + 320/60) Wh = 420/60 Wh = 7 Wh = 0.007 kWh
    assert.ok(Math.abs(todayTotals.todayKwh - 0.007) < 1e-9);
    assert.ok(Math.abs(todayTotals.todayCostVnd - 21) < 1e-6);

    const dash = getPowerStatsDashboard({ referenceDate: new Date(2026, 11, 8, 12, 0, 0) }, db);
    assert.ok(Math.abs(dash.today.totalKwh - 0.007) < 1e-9);
    assert.ok(Math.abs(dash.today.gamingKwh - (320 / 60) / 1000) < 1e-9);
    assert.ok(Math.abs(dash.today.idleKwh - (100 / 60) / 1000) < 1e-9);
    assert.ok(
      Math.abs(
        dash.today.vgaCostVnd +
          dash.today.cpuCostVnd +
          dash.today.monitorCostVnd +
          dash.today.psuLossCostVnd -
          dash.today.totalCostVnd,
      ) < 1e-9,
    );
    assert.equal(dash.dailySeries.length, 1);
    assert.equal(dash.monthlySeries.length, 1);
    assert.equal(dash.topGames.length, 1);
    assert.equal(dash.topGames[0].gameId, game.id);
    assert.equal(dash.recentSessions.length, 1);
    assert.equal(dash.recentSessions[0].sessionId, session.id);
  });

  it('preserves 24/7 power_buckets energy via ON DELETE SET NULL when a fleeting session is deleted', () => {
    const game = createGame({ title: 'Fleeting Game', exe_name: 'fleeting.exe' });
    const session = createSession({
      game_id: game.id,
      start_time: '2026-12-08T11:00:00',
      end_time: '2026-12-08T11:00:05',
      duration_minutes: 0,
      source: 'tracker',
    });

    flushPowerBuckets([
      {
        bucketStart: '2026-12-08T11:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: game.id,
        sessionId: session.id,
        durationSeconds: 5,
        vgaWh: 0.25,
        cpuWh: 0.10,
        monitorWh: 0.05,
        psuLossWh: 0,
        totalWh: 0.40,
        costVnd: 1.2,
        rateVndPerKwh: 3000,
      },
    ], db);

    assert.equal(deleteSession(session.id), true);

    const row = db.prepare('SELECT session_id, total_wh, cost_vnd FROM power_buckets').get();
    assert.equal(row.session_id, null);
    assert.ok(Math.abs(row.total_wh - 0.40) < 1e-9);
    assert.ok(Math.abs(row.cost_vnd - 1.2) < 1e-9);

    const todayTotals = getPowerTodayTotals('2026-12-08', db);
    assert.ok(Math.abs(todayTotals.todayKwh - 0.0004) < 1e-9);
  });

  it('reassigns and merges colliding power_buckets during mergeFragmentedSessions and updates rollup', () => {
    const game = createGame({ title: 'Fragmented Game', exe_name: 'frag.exe' });
    const s1 = createSession({
      game_id: game.id,
      start_time: '2026-12-08T12:00:00Z',
      end_time: '2026-12-08T12:00:30Z',
      duration_minutes: 1,
      source: 'tracker',
    });
    const s2 = createSession({
      game_id: game.id,
      start_time: '2026-12-08T12:00:45Z',
      end_time: '2026-12-08T12:01:30Z',
      duration_minutes: 1,
      source: 'tracker',
    });

    flushPowerBuckets([
      // s1 has 12:00 bucket (colliding with s2 at 12:00)
      {
        bucketStart: '2026-12-08T12:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: game.id,
        sessionId: s1.id,
        durationSeconds: 30,
        vgaWh: 1.5,
        cpuWh: 0.5,
        monitorWh: 0.25,
        psuLossWh: 0.25,
        totalWh: 2.5,
        costVnd: 7.5,
        rateVndPerKwh: 3000,
      },
      // s2 also has 12:00 bucket (collision) AND 12:01 bucket (non-collision)
      {
        bucketStart: '2026-12-08T12:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: game.id,
        sessionId: s2.id,
        durationSeconds: 15,
        vgaWh: 0.75,
        cpuWh: 0.25,
        monitorWh: 0.125,
        psuLossWh: 0.125,
        totalWh: 1.25,
        costVnd: 3.75,
        rateVndPerKwh: 3000,
      },
      {
        bucketStart: '2026-12-08T12:01:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: game.id,
        sessionId: s2.id,
        durationSeconds: 30,
        vgaWh: 1.5,
        cpuWh: 0.5,
        monitorWh: 0.25,
        psuLossWh: 0.25,
        totalWh: 2.5,
        costVnd: 7.5,
        rateVndPerKwh: 3000,
      },
    ], db);

    const mergeResult = mergeFragmentedSessions(db, 120_000);
    assert.equal(mergeResult.mergedGroups, 1);
    assert.equal(mergeResult.removedRows, 1);
    assert.equal(getSessionById(s2.id), null);

    const merged = getSessionById(s1.id);
    assert.ok(merged !== null);
    // Total Wh = 2.5 + 1.25 + 2.5 = 6.25 Wh; Total duration = 75s -> avgWatts = (6.25 * 3600) / 75 = 300W
    assert.ok(Math.abs((merged.energy_wh ?? 0) - 6.25) < 1e-6);
    assert.ok(Math.abs((merged.avg_watts ?? 0) - 300) < 1e-6);
    assert.ok(Math.abs((merged.cost_vnd ?? 0) - 18.75) < 1e-6);

    const buckets = db
      .prepare('SELECT slot_key, session_id, duration_seconds, total_wh FROM power_buckets ORDER BY bucket_start')
      .all();
    assert.equal(buckets.length, 2);
    assert.equal(buckets[0].session_id, s1.id);
    assert.equal(buckets[0].duration_seconds, 45);
    assert.ok(Math.abs(buckets[0].total_wh - 3.75) < 1e-6);
    assert.equal(buckets[1].session_id, s1.id);
    assert.equal(buckets[1].slot_key, `2026-12-08T12:01:00|${game.id}|${s1.id}`);
  });

  it('supports monitor_profiles CRUD and manual wattage overrides', () => {
    const inserted = upsertMonitorProfile({
      monitorKey: 'dela1b2',
      friendlyName: 'Dell U2723QE',
      manufacturer: 'DEL',
      productCode: 'A1B2',
      diagonalInches: 27,
      widthPx: 3840,
      heightPx: 2160,
      refreshHz: 60,
      estimatedWatts: 28,
      source: 'preset',
      ddcSupported: true,
    }, db);

    assert.equal(inserted.monitor_key, 'DELA1B2');
    assert.equal(inserted.estimated_watts, 28);
    assert.equal(inserted.manual_watts, null);
    assert.equal(inserted.ddc_supported, 1);

    const updated = setMonitorManualWattsDb('DELA1B2', 35, db);
    assert.ok(updated !== null);
    assert.equal(updated.manual_watts, 35);

    const fetched = getStoredMonitorProfile('DELA1B2', db);
    assert.equal(fetched?.manual_watts, 35);
    assert.equal(getAllStoredMonitorProfiles(db).length, 1);
  });

  it('migrates legacy SQLite database without power columns cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-power-migrate-'));
    const legacyPath = path.join(tmpDir, 'legacy.db');
    try {
      const legacy = new DatabaseSync(legacyPath);
      legacy.exec(`
        CREATE TABLE games (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          exe_name TEXT,
          exe_path TEXT,
          playtime_minutes INTEGER NOT NULL DEFAULT 0,
          user_rating REAL DEFAULT NULL,
          status TEXT NOT NULL DEFAULT 'playing',
          cover_url TEXT DEFAULT NULL,
          banner_url TEXT DEFAULT NULL,
          media_folder TEXT DEFAULT NULL,
          completed_at TEXT DEFAULT NULL,
          notes TEXT DEFAULT NULL,
          steam_id INTEGER DEFAULT -1,
          uplay_id INTEGER DEFAULT -1,
          origin_id INTEGER DEFAULT -1,
          amd_game_id INTEGER DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          pid INTEGER DEFAULT NULL,
          start_time TEXT NOT NULL,
          end_time TEXT,
          duration_minutes INTEGER NOT NULL DEFAULT 0,
          is_running INTEGER NOT NULL DEFAULT 0,
          source TEXT NOT NULL DEFAULT 'tracker',
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
      `);
      legacy.close();

      closeDb();
      const migrated = initDb(legacyPath);
      const sessionCols = migrated.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
      for (const col of ['energy_wh', 'vga_wh', 'cpu_wh', 'monitor_wh', 'psu_loss_wh', 'cost_vnd', 'avg_watts']) {
        assert.ok(sessionCols.includes(col), `missing migrated column ${col}`);
      }
      const tables = migrated
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => r.name);
      assert.ok(tables.includes('power_buckets'));
      assert.ok(tables.includes('monitor_profiles'));
    } finally {
      closeDb();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists overlay & power preferences across account switches via DEVICE_SETTINGS', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-power-account-'));
    try {
      const dbA = openAccountLibrary('acc-power-1', tmpDir);
      saveAppSettings({
        overlayConfig: {
          enabled: true,
          position: 'bottom-right',
          opacity: 0.75,
          metrics: { showGpuLoad: true },
        },
        powerConfig: {
          psuEfficiencyEnabled: true,
          psuEfficiency: 0.88,
          cpuTdpOverrideWatts: 105,
          monitorOverrides: { DELA1B2: 32 },
          pricing: {
            customRateEnabled: true,
            customRateVndPerKwh: 3800,
          },
        },
      }, dbA);
      persistDevicePreferences(tmpDir);

      const dbB = openAccountLibrary('acc-power-2', tmpDir);
      const loadedB = loadAppSettings(dbB);
      assert.equal(loadedB.overlayConfig?.enabled, true);
      assert.equal(loadedB.overlayConfig?.position, 'bottom-right');
      assert.equal(loadedB.overlayConfig?.opacity, 0.75);
      assert.equal(loadedB.overlayConfig?.metrics.showGpuLoad, true);
      assert.equal(loadedB.powerConfig?.psuEfficiencyEnabled, true);
      assert.equal(loadedB.powerConfig?.psuEfficiency, 0.88);
      assert.equal(loadedB.powerConfig?.cpuTdpOverrideWatts, 105);
      assert.deepEqual(loadedB.powerConfig?.monitorOverrides, { DELA1B2: 32 });
      assert.equal(loadedB.powerConfig?.pricing.customRateEnabled, true);
      assert.equal(loadedB.powerConfig?.pricing.customRateVndPerKwh, 3800);
    } finally {
      closeDb();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('gracefully downgrades deleted session_id and game_id to NULL in flushPowerBuckets and merges colliding slot_keys', () => {
    const gameKeep = createGame({ title: 'Keep Game', exe_name: 'keep.exe' });
    const sessionDeleted = createSession({
      game_id: gameKeep.id,
      start_time: '2026-12-08T13:00:00',
      end_time: '2026-12-08T13:00:05',
      duration_minutes: 0,
      source: 'tracker',
    });
    const deletedSessionId = sessionDeleted.id;
    assert.equal(deleteSession(deletedSessionId), true);

    const gameDeleted = createGame({ title: 'Deleted Game', exe_name: 'delgame.exe' });
    const sessionOfDeletedGame = createSession({
      game_id: gameDeleted.id,
      start_time: '2026-12-08T13:01:00',
      end_time: '2026-12-08T13:01:08',
      duration_minutes: 0,
      source: 'tracker',
    });
    const deletedGameId = gameDeleted.id;
    const deletedGameSessionId = sessionOfDeletedGame.id;
    assert.equal(deleteGame(deletedGameId), true);

    // Flush a batch containing:
    // 1) A deleted session on an existing game + an already-null-session bucket in the SAME minute (colliding slot_key `${bucket}|${gameKeep.id}|0`)
    // 2) A deleted game + deleted session (both downgraded to null -> `${bucket}|0|0`)
    flushPowerBuckets([
      {
        bucketStart: '2026-12-08T13:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: gameKeep.id,
        sessionId: null,
        durationSeconds: 10,
        vgaWh: 0.5,
        cpuWh: 0.2,
        monitorWh: 0.1,
        psuLossWh: 0.1,
        totalWh: 0.9,
        costVnd: 2.7,
        rateVndPerKwh: 3000,
      },
      {
        bucketStart: '2026-12-08T13:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: gameKeep.id,
        sessionId: deletedSessionId,
        durationSeconds: 5,
        vgaWh: 0.25,
        cpuWh: 0.1,
        monitorWh: 0.05,
        psuLossWh: 0.05,
        totalWh: 0.45,
        costVnd: 1.35,
        rateVndPerKwh: 3000,
      },
      {
        bucketStart: '2026-12-08T13:01:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: deletedGameId,
        sessionId: deletedGameSessionId,
        durationSeconds: 8,
        vgaWh: 0.4,
        cpuWh: 0.2,
        monitorWh: 0.1,
        psuLossWh: 0.1,
        totalWh: 0.8,
        costVnd: 2.4,
        rateVndPerKwh: 3000,
      },
    ], db);

    const rows = db
      .prepare('SELECT slot_key, game_id, session_id, duration_seconds, total_wh, cost_vnd FROM power_buckets ORDER BY bucket_start')
      .all();
    assert.equal(rows.length, 2);

    assert.equal(rows[0].slot_key, `2026-12-08T13:00:00|${gameKeep.id}|0`);
    assert.equal(rows[0].game_id, gameKeep.id);
    assert.equal(rows[0].session_id, null);
    assert.equal(rows[0].duration_seconds, 15);
    assert.ok(Math.abs(rows[0].total_wh - 1.35) < 1e-9);
    assert.ok(Math.abs(rows[0].cost_vnd - 4.05) < 1e-9);

    assert.equal(rows[1].slot_key, '2026-12-08T13:01:00|0|0');
    assert.equal(rows[1].game_id, null);
    assert.equal(rows[1].session_id, null);
    assert.equal(rows[1].duration_seconds, 8);
    assert.ok(Math.abs(rows[1].total_wh - 0.8) < 1e-9);

    const todayTotals = getPowerTodayTotals('2026-12-08', db);
    assert.ok(Math.abs(todayTotals.todayKwh - (2.15 / 1000)) < 1e-9);
  });

  it('attributes concurrent multi-game ticks to a single focused game without double-counting PC totals', () => {
    const g1 = createGame({ title: 'Concurrent Game A', exe_name: 'conca.exe' });
    const g2 = createGame({ title: 'Concurrent Game B', exe_name: 'concb.exe' });
    const s1 = createSession({
      game_id: g1.id,
      start_time: '2026-12-08T14:00:00',
      is_running: 1,
      source: 'tracker',
    });
    const s2 = createSession({
      game_id: g2.id,
      start_time: '2026-12-08T14:00:00',
      is_running: 1,
      source: 'tracker',
    });

    // Simulate single-attribution across 2 concurrent games inside the same minute:
    // first 10s focused on g1/s1, next 15s focused on g2/s2, both at 360W (0.1 Wh/s).
    flushPowerBuckets([
      {
        bucketStart: '2026-12-08T14:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: g1.id,
        sessionId: s1.id,
        durationSeconds: 10,
        vgaWh: (200 * 10) / 3600,
        cpuWh: (90 * 10) / 3600,
        monitorWh: (40 * 10) / 3600,
        psuLossWh: (30 * 10) / 3600,
        totalWh: (360 * 10) / 3600,
        costVnd: ((360 * 10) / 3600 / 1000) * 3000,
        rateVndPerKwh: 3000,
      },
      {
        bucketStart: '2026-12-08T14:00:00',
        localDate: '2026-12-08',
        localMonth: '2026-12',
        gameId: g2.id,
        sessionId: s2.id,
        durationSeconds: 15,
        vgaWh: (200 * 15) / 3600,
        cpuWh: (90 * 15) / 3600,
        monitorWh: (40 * 15) / 3600,
        psuLossWh: (30 * 15) / 3600,
        totalWh: (360 * 15) / 3600,
        costVnd: ((360 * 15) / 3600 / 1000) * 3000,
        rateVndPerKwh: 3000,
      },
    ], db);

    const todayTotals = getPowerTodayTotals('2026-12-08', db);
    // Total PC energy is strictly 25s @ 360W = 2.5 Wh = 0.0025 kWh (never doubled to 5.0 Wh)
    assert.ok(Math.abs(todayTotals.todayKwh - 0.0025) < 1e-9);

    const updated1 = getSessionById(s1.id);
    const updated2 = getSessionById(s2.id);
    assert.ok(Math.abs((updated1?.energy_wh ?? 0) - 1.0) < 1e-9);
    assert.ok(Math.abs((updated2?.energy_wh ?? 0) - 1.5) < 1e-9);

    const dash = getPowerStatsDashboard({ referenceDate: new Date(2026, 11, 8, 14, 5, 0) }, db);
    assert.equal(dash.topGames.length, 2);
    assert.equal(dash.topGames[0].gameId, g2.id);
    assert.equal(dash.topGames[1].gameId, g1.id);
    assert.ok(Math.abs(dash.today.totalKwh - 0.0025) < 1e-9);
  });
});
