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
          fanLedEnabled: false,
          fanLedWattsOverride: 11.5,
          monitorOverrides: { DELA1B2: 32 },
          pricing: {
            customRateEnabled: true,
            customRateVndPerKwh: 3800,
          },
        },
      }, dbA);
      persistDevicePreferences(tmpDir);

      const prefsJson = JSON.parse(fs.readFileSync(path.join(tmpDir, 'device-preferences.json'), 'utf8'));
      assert.equal(prefsJson.power_fan_led_enabled, 'false');
      assert.equal(prefsJson.power_fan_led_watts_override, '11.5');

      const dbB = openAccountLibrary('acc-power-2', tmpDir);
      const loadedB = loadAppSettings(dbB);
      assert.equal(loadedB.overlayConfig?.enabled, true);
      assert.equal(loadedB.overlayConfig?.position, 'bottom-right');
      assert.equal(loadedB.overlayConfig?.opacity, 0.75);
      assert.equal(loadedB.overlayConfig?.metrics.showGpuLoad, true);
      assert.equal(loadedB.powerConfig?.psuEfficiencyEnabled, true);
      assert.equal(loadedB.powerConfig?.psuEfficiency, 0.88);
      assert.equal(loadedB.powerConfig?.cpuTdpOverrideWatts, 105);
      assert.equal(loadedB.powerConfig?.fanLedEnabled, false);
      assert.equal(loadedB.powerConfig?.fanLedWattsOverride, 11.5);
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

  it('migrates v1 power_buckets & sessions with pre-existing rows to v2 fan_led_wh and rolls up / merges fanLedWh cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-power-v1-v2-'));
    const v1Path = path.join(tmpDir, 'v1-power.db');
    try {
      const legacy = new DatabaseSync(v1Path);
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
          energy_wh REAL DEFAULT NULL,
          vga_wh REAL DEFAULT NULL,
          cpu_wh REAL DEFAULT NULL,
          monitor_wh REAL DEFAULT NULL,
          psu_loss_wh REAL DEFAULT NULL,
          cost_vnd REAL DEFAULT NULL,
          avg_watts REAL DEFAULT NULL,
          source TEXT NOT NULL DEFAULT 'tracker',
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE power_buckets (
          slot_key TEXT PRIMARY KEY,
          bucket_start TEXT NOT NULL,
          local_date TEXT NOT NULL,
          local_month TEXT NOT NULL,
          game_id INTEGER DEFAULT NULL REFERENCES games(id) ON DELETE SET NULL,
          session_id INTEGER DEFAULT NULL REFERENCES sessions(id) ON DELETE SET NULL,
          duration_seconds REAL NOT NULL DEFAULT 0,
          vga_wh REAL NOT NULL DEFAULT 0,
          cpu_wh REAL NOT NULL DEFAULT 0,
          monitor_wh REAL NOT NULL DEFAULT 0,
          psu_loss_wh REAL NOT NULL DEFAULT 0,
          total_wh REAL NOT NULL DEFAULT 0,
          cost_vnd REAL NOT NULL DEFAULT 0,
          rate_vnd_per_kwh REAL NOT NULL DEFAULT 3000,
          avg_vga_w REAL NOT NULL DEFAULT 0,
          avg_cpu_w REAL NOT NULL DEFAULT 0,
          avg_monitor_w REAL NOT NULL DEFAULT 0,
          avg_total_w REAL NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
      `);
      legacy.prepare("INSERT INTO games (id, title, exe_name) VALUES (1, 'Legacy Game', 'legacy.exe')").run();
      legacy.prepare(`
        INSERT INTO sessions (id, game_id, start_time, end_time, duration_minutes, is_running, energy_wh, vga_wh, cpu_wh, monitor_wh, psu_loss_wh, cost_vnd, avg_watts)
        VALUES (1, 1, '2026-12-08T10:00:00Z', '2026-12-08T10:30:00Z', 30, 0, 100.0, 60.0, 25.0, 15.0, 0.0, 300.0, 200.0)
      `).run();
      legacy.prepare(`
        INSERT INTO power_buckets (
          slot_key, bucket_start, local_date, local_month, game_id, session_id,
          duration_seconds, vga_wh, cpu_wh, monitor_wh, psu_loss_wh, total_wh, cost_vnd,
          rate_vnd_per_kwh, avg_vga_w, avg_cpu_w, avg_monitor_w, avg_total_w
        ) VALUES (
          '2026-12-08T10:00:00|1|1', '2026-12-08T10:00:00', '2026-12-08', '2026-12', 1, 1,
          1800, 60.0, 25.0, 15.0, 0.0, 100.0, 300.0, 3000, 120.0, 50.0, 30.0, 200.0
        )
      `).run();
      legacy.close();

      closeDb();
      const migrated = initDb(v1Path);

      const sessionCols = migrated.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
      assert.ok(sessionCols.includes('fan_led_wh'));
      const bucketCols = migrated.prepare('PRAGMA table_info(power_buckets)').all().map((c) => c.name);
      assert.ok(bucketCols.includes('fan_led_wh'));
      assert.ok(bucketCols.includes('avg_fan_led_w'));

      // Pre-existing v1 historical row must remain intact with 0 fan_led_wh
      const preBucket = migrated.prepare("SELECT total_wh, fan_led_wh, avg_fan_led_w FROM power_buckets WHERE slot_key = '2026-12-08T10:00:00|1|1'").get();
      assert.equal(preBucket.total_wh, 100.0);
      assert.equal(preBucket.fan_led_wh, 0);
      assert.equal(preBucket.avg_fan_led_w, 0);
      const preSession = getSessionById(1);
      assert.equal(preSession?.energy_wh, 100.0);
      assert.equal(preSession?.fan_led_wh, null);

      // Flush new v2 deltas with fanLedWh across two fragmented sessions and merge them
      const s2 = createSession({
        game_id: 1,
        start_time: '2026-12-09T11:00:00Z',
        end_time: '2026-12-09T11:00:30Z',
        duration_minutes: 1,
        source: 'tracker',
      });
      const s3 = createSession({
        game_id: 1,
        start_time: '2026-12-09T11:00:50Z',
        end_time: '2026-12-09T11:01:20Z',
        duration_minutes: 1,
        source: 'tracker',
      });

      flushPowerBuckets([
        {
          bucketStart: '2026-12-09T11:00:00',
          localDate: '2026-12-09',
          localMonth: '2026-12',
          gameId: 1,
          sessionId: s2.id,
          durationSeconds: 360, // 0.1h @ 5W fan LED -> 0.5 Wh
          vgaWh: 10,
          cpuWh: 5,
          monitorWh: 2,
          fanLedWh: 0.5,
          psuLossWh: 2.5,
          totalWh: 20,
          costVnd: 60,
          rateVndPerKwh: 3000,
        },
        {
          bucketStart: '2026-12-09T11:00:00',
          localDate: '2026-12-09',
          localMonth: '2026-12',
          gameId: 1,
          sessionId: s3.id,
          durationSeconds: 360, // colliding slot on s3, 0.1h @ 5W fan LED -> 0.5 Wh
          vgaWh: 10,
          cpuWh: 5,
          monitorWh: 2,
          fanLedWh: 0.5,
          psuLossWh: 2.5,
          totalWh: 20,
          costVnd: 60,
          rateVndPerKwh: 3000,
        },
      ], migrated);

      const s2AfterFlush = getSessionById(s2.id);
      assert.ok(Math.abs((s2AfterFlush?.fan_led_wh ?? 0) - 0.5) < 1e-6);

      const merged = mergeFragmentedSessions(migrated, 120_000);
      assert.equal(merged.mergedGroups, 1);
      const s2Merged = getSessionById(s2.id);
      assert.ok(Math.abs((s2Merged?.fan_led_wh ?? 0) - 1.0) < 1e-6);
      assert.ok(Math.abs((s2Merged?.energy_wh ?? 0) - 40.0) < 1e-6);

      const mergedBucket = migrated.prepare('SELECT fan_led_wh, avg_fan_led_w FROM power_buckets WHERE session_id = ?').get(s2.id);
      assert.ok(Math.abs(mergedBucket.fan_led_wh - 1.0) < 1e-6);
      assert.ok(Math.abs(mergedBucket.avg_fan_led_w - 5.0) < 1e-6);

      const dash = getPowerStatsDashboard({ referenceDate: new Date(2026, 11, 9, 12, 0, 0) }, migrated);
      assert.ok(Math.abs((dash.today.fanLedKwh ?? 0) - 0.001) < 1e-9);
      assert.ok(Math.abs((dash.today.fanLedCostVnd ?? 0) - 3.0) < 1e-6);
      assert.ok(Math.abs((dash.allTime.fanLedKwh ?? 0) - 0.001) < 1e-9);
      assert.ok(Math.abs((dash.topGames[0].fanLedKwh ?? 0) - 0.001) < 1e-9);
      assert.ok(Math.abs((dash.recentSessions[0].fanLedKwh ?? 0) - 0.001) < 1e-9);
    } finally {
      closeDb();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists systemBaseWh, migrates legacy power_buckets/sessions, and reconciles systemBaseKwh across dashboard queries', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-power-sysbase-'));
    const legacyDbPath = path.join(tmpDir, 'legacy-sysbase.db');
    try {
      const legacy = new DatabaseSync(legacyDbPath);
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
          energy_wh REAL DEFAULT NULL,
          vga_wh REAL DEFAULT NULL,
          cpu_wh REAL DEFAULT NULL,
          monitor_wh REAL DEFAULT NULL,
          fan_led_wh REAL DEFAULT NULL,
          psu_loss_wh REAL DEFAULT NULL,
          cost_vnd REAL DEFAULT NULL,
          avg_watts REAL DEFAULT NULL,
          source TEXT NOT NULL DEFAULT 'tracker',
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE power_buckets (
          slot_key TEXT PRIMARY KEY,
          bucket_start TEXT NOT NULL,
          local_date TEXT NOT NULL,
          local_month TEXT NOT NULL,
          game_id INTEGER DEFAULT NULL REFERENCES games(id) ON DELETE SET NULL,
          session_id INTEGER DEFAULT NULL REFERENCES sessions(id) ON DELETE SET NULL,
          duration_seconds REAL NOT NULL DEFAULT 0,
          vga_wh REAL NOT NULL DEFAULT 0,
          cpu_wh REAL NOT NULL DEFAULT 0,
          monitor_wh REAL NOT NULL DEFAULT 0,
          fan_led_wh REAL NOT NULL DEFAULT 0,
          psu_loss_wh REAL NOT NULL DEFAULT 0,
          total_wh REAL NOT NULL DEFAULT 0,
          cost_vnd REAL NOT NULL DEFAULT 0,
          rate_vnd_per_kwh REAL NOT NULL DEFAULT 3000,
          avg_vga_w REAL NOT NULL DEFAULT 0,
          avg_cpu_w REAL NOT NULL DEFAULT 0,
          avg_monitor_w REAL NOT NULL DEFAULT 0,
          avg_fan_led_w REAL NOT NULL DEFAULT 0,
          avg_total_w REAL NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        CREATE TABLE app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
        INSERT INTO games (id, title, exe_name) VALUES (1, 'SysBase Game', 'sysbase.exe');
      `);
      legacy.close();

      closeDb();
      const migrated = initDb(legacyDbPath);
      const sessionCols = migrated.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
      const bucketCols = migrated.prepare('PRAGMA table_info(power_buckets)').all().map((c) => c.name);
      assert.ok(sessionCols.includes('system_base_wh'));
      assert.ok(bucketCols.includes('system_base_wh'));
      assert.ok(bucketCols.includes('avg_system_base_w'));

      const s1 = createSession({
        game_id: 1,
        start_time: '2026-12-09T14:00:00Z',
        end_time: '2026-12-09T14:10:00Z',
        duration_minutes: 10,
        source: 'tracker',
      });

      flushPowerBuckets([
        {
          bucketStart: '2026-12-09T14:00:00',
          localDate: '2026-12-09',
          localMonth: '2026-12',
          gameId: 1,
          sessionId: s1.id,
          durationSeconds: 360, // 0.1h @ 25W = 2.5 Wh
          vgaWh: 10,
          cpuWh: 5,
          monitorWh: 3,
          systemBaseWh: 2.5,
          fanLedWh: 0.5,
          psuLossWh: 4,
          totalWh: 25,
          costVnd: 75,
          rateVndPerKwh: 3000,
        },
      ], migrated);

      const s1Row = getSessionById(s1.id);
      assert.ok(Math.abs((s1Row?.system_base_wh ?? 0) - 2.5) < 1e-6);

      const bRow = migrated.prepare('SELECT system_base_wh, avg_system_base_w FROM power_buckets WHERE session_id = ?').get(s1.id);
      assert.ok(Math.abs(bRow.system_base_wh - 2.5) < 1e-6);
      assert.ok(Math.abs(bRow.avg_system_base_w - 25.0) < 1e-6);

      const dash = getPowerStatsDashboard({ referenceDate: new Date(2026, 11, 9, 14, 30, 0) }, migrated);
      assert.ok(Math.abs((dash.today.systemBaseKwh ?? 0) - 0.0025) < 1e-9);
      assert.ok(Math.abs((dash.today.systemBaseCostVnd ?? 0) - 7.5) < 1e-6);
      assert.ok(Math.abs((dash.topGames[0].systemBaseKwh ?? 0) - 0.0025) < 1e-9);
      assert.ok(Math.abs((dash.recentSessions[0].systemBaseKwh ?? 0) - 0.0025) < 1e-9);
    } finally {
      closeDb();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('filters todayGames and thisMonthGames by local_date and local_month while keeping topGames all-time', () => {
    const gToday = createGame({ title: 'Today Game', exe_name: 'today.exe' });
    const gMonth = createGame({ title: 'Month Game', exe_name: 'month.exe' });
    const gPrev = createGame({ title: 'Prev Month Game', exe_name: 'prev.exe' });

    flushPowerBuckets([
      {
        bucketStart: '2026-12-14T10:00:00',
        localDate: '2026-12-14',
        localMonth: '2026-12',
        gameId: gToday.id,
        sessionId: null,
        durationSeconds: 1800,
        vgaWh: 60,
        cpuWh: 20,
        monitorWh: 12.5,
        systemBaseWh: 10,
        fanLedWh: 2.5,
        psuLossWh: 10,
        totalWh: 115,
        costVnd: 345,
        rateVndPerKwh: 3000,
      },
      {
        bucketStart: '2026-12-05T19:00:00',
        localDate: '2026-12-05',
        localMonth: '2026-12',
        gameId: gMonth.id,
        sessionId: null,
        durationSeconds: 3600,
        vgaWh: 150,
        cpuWh: 50,
        monitorWh: 25,
        systemBaseWh: 20,
        fanLedWh: 5,
        psuLossWh: 25,
        totalWh: 275,
        costVnd: 825,
        rateVndPerKwh: 3000,
      },
      {
        bucketStart: '2026-11-20T21:00:00',
        localDate: '2026-11-20',
        localMonth: '2026-11',
        gameId: gPrev.id,
        sessionId: null,
        durationSeconds: 7200,
        vgaWh: 320,
        cpuWh: 100,
        monitorWh: 50,
        systemBaseWh: 40,
        fanLedWh: 10,
        psuLossWh: 50,
        totalWh: 570,
        costVnd: 1710,
        rateVndPerKwh: 3000,
      },
    ]);

    const dash = getPowerStatsDashboard({ referenceDate: new Date(2026, 11, 14, 11, 30, 0) }, db);
    assert.deepEqual(dash.todayGames?.map((g) => g.gameId), [gToday.id]);
    assert.ok(Math.abs((dash.todayGames?.[0]?.totalCostVnd ?? 0) - 345) < 1e-6);

    assert.deepEqual(dash.thisMonthGames?.map((g) => g.gameId), [gMonth.id, gToday.id]);
    assert.deepEqual(dash.topGames.map((g) => g.gameId), [gPrev.id, gMonth.id, gToday.id]);
  });
});
