import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createTestDb,
  createTempDirectory,
  cleanupTempDirectory,
  SCHEMA_SQL,
} from './test-helpers.js';
import {
  PRIORITY_NORMAL,
  PRIORITY_BELOW_NORMAL,
  isGamingActiveFromStatus,
  createDefaultPriorityAdapter,
  createGamingQuietModeController,
} from '../src/main/gaming-quiet-mode.ts';
import {
  F6CaptureManager,
  DEFAULT_F6_POLL_MS,
  QUIET_F6_POLL_MS,
} from '../src/main/f6-capture.ts';
import { PlaytimeWatchImporter } from '../src/main/ptwatch.ts';
import { AMDWatcher } from '../src/main/amd-watcher.ts';
import { autoEnrichAllGameCovers } from '../src/main/covers.ts';
import {
  initAutoUpdater,
  runScheduledUpdateCheck,
  notifyQuietModeChanged,
  isAutoUpdateCheckDeferred,
  checkForUpdates,
} from '../src/main/updater.ts';
import { initDb, closeDb } from '../src/main/db.ts';
import { getTracker } from '../src/main/tracker.ts';

describe('R3: Gaming Quiet Mode Suite', () => {
  describe('isGamingActiveFromStatus', () => {
    it('matches hasActiveRunningGame and ignores lobby-only trackingPlaytime: false', () => {
      assert.equal(isGamingActiveFromStatus(null), false);
      assert.equal(isGamingActiveFromStatus(undefined), false);
      assert.equal(isGamingActiveFromStatus({ isTracking: false, activeGames: [] }), false);

      // Lobby client only (e.g. LeagueClientUx.exe) must NOT activate quiet mode
      assert.equal(
        isGamingActiveFromStatus({
          isTracking: false,
          activeGames: [
            { gameId: 1, title: 'League of Legends', exeName: 'LeagueClientUx.exe', trackingPlaytime: false },
          ],
        }),
        false,
      );

      assert.equal(isGamingActiveFromStatus({ isTracking: true, activeGames: [] }), true);
      assert.equal(
        isGamingActiveFromStatus({
          isTracking: false,
          activeGames: [
            { gameId: 1, title: 'League of Legends', exeName: 'LeagueClientUx.exe', trackingPlaytime: false },
            { gameId: 2, title: 'Elden Ring', exeName: 'eldenring.exe', trackingPlaytime: true },
          ],
        }),
        true,
      );
      assert.equal(
        isGamingActiveFromStatus({
          isTracking: false,
          activeGames: [{ gameId: 3, title: 'Sekiro', exeName: 'sekiro.exe' }],
        }),
        true,
      );
    });
  });

  describe('GamingQuietModeController & DefaultPriorityAdapter', () => {
    it('selects Browser/Tab/Utility + process.pid, and includes GPU only when overlay is hidden', () => {
      const sampleMetrics = [
        { pid: process.pid, type: 'Browser' },
        { pid: 1001, type: 'Browser' },
        { pid: 1002, type: 'Tab' },
        { pid: 1003, type: 'Utility' },
        { pid: 1004, type: 'GPU' },
        { pid: 1005, type: 'Zygote' },
        { pid: 1002, type: 'Tab' }, // duplicate
      ];

      let overlayVisible = true;
      const adapter = createDefaultPriorityAdapter({
        platform: 'win32',
        isOverlayVisible: () => overlayVisible,
        getAppMetrics: () => sampleMetrics,
      });

      const pidsWithOverlay = adapter.getTargetPids();
      assert.equal(pidsWithOverlay.includes(process.pid), true);
      assert.equal(pidsWithOverlay.includes(1001), true);
      assert.equal(pidsWithOverlay.includes(1002), true);
      assert.equal(pidsWithOverlay.includes(1003), true);
      assert.equal(pidsWithOverlay.includes(1004), false, 'GPU must be skipped while overlay is visible');
      assert.equal(pidsWithOverlay.includes(1005), false);
      assert.equal(new Set(pidsWithOverlay).size, pidsWithOverlay.length, 'PIDs must be deduplicated');

      overlayVisible = false;
      const pidsWithoutOverlay = adapter.getTargetPids();
      assert.equal(pidsWithoutOverlay.includes(1004), true, 'GPU should be included when overlay is hidden');
    });

    it('enters quiet mode, pauses services, lowers valid PIDs (skipping ESRCH/EACCES), reapplies for new PIDs, exits cleanly & flushes deferred tasks once', async () => {
      const callbacks = {
        f6: [],
        community: [],
        ptWatch: [],
        amd: [],
        updater: [],
        changed: [],
      };
      const priorityCalls = [];
      const flushedTasks = [];
      const handlerCounts = {
        coverEnrich: 0,
        shopPlaySync: 0,
        sessionRefresh: 0,
        updateCheck: 0,
        warmUpCatalog: 0,
      };

      let targetPids = [process.pid, 2001, 2002, 2003]; // 2002 throws ESRCH, 2003 throws EACCES
      const controller = createGamingQuietModeController({
        priorityAdapter: {
          getTargetPids: () => targetPids,
          setPriority: (pid, prio) => {
            if (pid === 2002) {
              const err = new Error('ESRCH');
              err.code = 'ESRCH';
              throw err;
            }
            if (pid === 2003) {
              const err = new Error('EACCES');
              err.code = 'EACCES';
              throw err;
            }
            priorityCalls.push({ pid, prio });
          },
        },
        setF6QuietMode: (v) => callbacks.f6.push(v),
        setCommunityNotificationsPaused: (v) => callbacks.community.push(v),
        setPlaytimeWatchPaused: (v) => callbacks.ptWatch.push(v),
        setAmdWatcherPaused: (v) => callbacks.amd.push(v),
        notifyUpdaterQuietModeChanged: (v) => callbacks.updater.push(v),
        onQuietModeChanged: (v) => callbacks.changed.push(v),
        onFlushDeferredTask: (task) => {
          flushedTasks.push(task);
        },
        deferredTaskHandlers: {
          coverEnrich: () => { handlerCounts.coverEnrich++; },
          shopPlaySync: () => { handlerCounts.shopPlaySync++; },
          sessionRefresh: () => { handlerCounts.sessionRefresh++; },
          updateCheck: () => { handlerCounts.updateCheck++; },
          warmUpCatalog: () => { handlerCounts.warmUpCatalog++; },
        },
      });

      assert.equal(controller.isActive(), false);

      // markDeferred while inactive must be ignored
      controller.markDeferred('coverEnrich');

      // Lobby-only status must keep quiet mode inactive
      controller.syncFromTrackerStatus({
        isTracking: false,
        activeGames: [{ gameId: 1, title: 'LoL', exeName: 'LeagueClientUx.exe', trackingPlaytime: false }],
      });
      assert.equal(controller.isActive(), false);
      assert.equal(priorityCalls.length, 0);

      // Active game enters quiet mode
      controller.syncFromTrackerStatus({
        isTracking: true,
        activeGames: [{ gameId: 2, title: 'Elden Ring', exeName: 'eldenring.exe', trackingPlaytime: true }],
      });
      assert.equal(controller.isActive(), true);
      assert.deepEqual(callbacks.f6, [true]);
      assert.deepEqual(callbacks.community, [true]);
      assert.deepEqual(callbacks.ptWatch, [true]);
      assert.deepEqual(callbacks.amd, [true]);
      assert.deepEqual(callbacks.updater, [true]);
      assert.deepEqual(callbacks.changed, [true]);

      // Only valid PIDs (process.pid, 2001) lowered to PRIORITY_BELOW_NORMAL (10)
      assert.deepEqual(priorityCalls, [
        { pid: process.pid, prio: PRIORITY_BELOW_NORMAL },
        { pid: 2001, prio: PRIORITY_BELOW_NORMAL },
      ]);
      priorityCalls.length = 0;

      // New renderer PID spawned lazily mid-game -> reapplyPriorityIfActive lowers only new PID
      targetPids = [process.pid, 2001, 2004];
      controller.reapplyPriorityIfActive();
      assert.deepEqual(priorityCalls, [{ pid: 2004, prio: PRIORITY_BELOW_NORMAL }]);
      priorityCalls.length = 0;

      // Mark all deferred tasks (including duplicates)
      controller.markDeferred('coverEnrich');
      controller.markDeferred('coverEnrich');
      controller.markDeferred('shopPlaySync');
      controller.markDeferred('sessionRefresh');
      controller.markDeferred('updateCheck');
      controller.markDeferred('warmUpCatalog');

      // Exit quiet mode
      controller.syncFromTrackerStatus({ isTracking: false, activeGames: [] });
      assert.equal(controller.isActive(), false);
      assert.deepEqual(callbacks.f6, [true, false]);
      assert.deepEqual(callbacks.community, [true, false]);
      assert.deepEqual(callbacks.ptWatch, [true, false]);
      assert.deepEqual(callbacks.amd, [true, false]);
      assert.deepEqual(callbacks.updater, [true, false]);
      assert.deepEqual(callbacks.changed, [true, false]);

      // PRIORITY_NORMAL (0) restored ONLY for PIDs in loweredPids (process.pid, 2001, 2004)
      assert.deepEqual(priorityCalls, [
        { pid: process.pid, prio: PRIORITY_NORMAL },
        { pid: 2001, prio: PRIORITY_NORMAL },
        { pid: 2004, prio: PRIORITY_NORMAL },
      ]);

      // All 5 deferred tasks flushed exactly once
      assert.deepEqual(flushedTasks.sort(), [
        'coverEnrich',
        'sessionRefresh',
        'shopPlaySync',
        'updateCheck',
        'warmUpCatalog',
      ]);
      assert.deepEqual(handlerCounts, {
        coverEnrich: 1,
        shopPlaySync: 1,
        sessionRefresh: 1,
        updateCheck: 1,
        warmUpCatalog: 1,
      });

      // Re-entering and exiting without new deferred tasks does NOT re-flush old tasks
      flushedTasks.length = 0;
      controller.setQuietMode(true);
      controller.setQuietMode(false);
      assert.deepEqual(flushedTasks, []);
    });

    it('dispose() and restorePriority() restore PRIORITY_NORMAL cleanly even while active', () => {
      const priorityCalls = [];
      const controller = createGamingQuietModeController({
        priorityAdapter: {
          getTargetPids: () => [process.pid, 3001],
          setPriority: (pid, prio) => priorityCalls.push({ pid, prio }),
        },
      });

      controller.setQuietMode(true);
      assert.equal(controller.isActive(), true);
      priorityCalls.length = 0;

      // App quits mid-game -> dispose() must restore PRIORITY_NORMAL for all loweredPids
      controller.dispose();
      assert.equal(controller.isActive(), false);
      assert.deepEqual(priorityCalls, [
        { pid: process.pid, prio: PRIORITY_NORMAL },
        { pid: 3001, prio: PRIORITY_NORMAL },
      ]);

      // Subsequent calls after dispose must be no-ops
      priorityCalls.length = 0;
      assert.equal(controller.setQuietMode(true), false);
      assert.equal(controller.isActive(), false);
      assert.equal(priorityCalls.length, 0);
    });
  });

  describe('F6CaptureManager throttling, startup ordering & key polling', () => {
    let tempDir;
    let screenshotsDir;
    let mediaDir;
    let db;
    let activeF6Managers = [];

    before(() => {
      db = initDb(':memory:');
    });

    after(() => {
      closeDb();
    });

    beforeEach(() => {
      tempDir = createTempDirectory('gv_quiet_f6_');
      screenshotsDir = path.join(tempDir, 'Screenshots');
      mediaDir = path.join(tempDir, 'Media');
      fs.mkdirSync(screenshotsDir, { recursive: true });
      fs.mkdirSync(mediaDir, { recursive: true });
      getTracker().activeSession = null;
    });

    afterEach(() => {
      for (const mgr of activeF6Managers.splice(0)) {
        mgr.stop();
      }
      getTracker().activeSession = null;
      cleanupTempDirectory(tempDir);
    });

    it('switches poll interval between 50ms and 200ms and respects setEnabled(false/true)', () => {
      const f6 = new F6CaptureManager(db, screenshotsDir, mediaDir, null, {
        keyStateProvider: () => 0,
      });
      activeF6Managers.push(f6);

      assert.equal(DEFAULT_F6_POLL_MS, 50);
      assert.equal(QUIET_F6_POLL_MS, 200);
      assert.equal(f6.getPollIntervalMs(), 0);

      f6.start(50);
      assert.equal(f6.getPollIntervalMs(), 50);
      assert.equal(f6.isQuietMode(), false);

      f6.setQuietMode(true);
      assert.equal(f6.isQuietMode(), true);
      assert.equal(f6.getPollIntervalMs(), 200);

      f6.setEnabled(false);
      assert.equal(f6.getPollIntervalMs(), 0);

      // Re-enabling while quietMode is active resumes at 200ms
      f6.setEnabled(true);
      assert.equal(f6.getPollIntervalMs(), 200);

      f6.setQuietMode(false);
      assert.equal(f6.isQuietMode(), false);
      assert.equal(f6.getPollIntervalMs(), 50);
    });

    it('arms at 200ms on start(50) if setQuietMode(true) was called before start()', () => {
      const f6 = new F6CaptureManager(db, screenshotsDir, mediaDir, null, {
        keyStateProvider: () => 0,
      });
      activeF6Managers.push(f6);

      f6.setQuietMode(true);
      assert.equal(f6.getPollIntervalMs(), 0);

      f6.start(50);
      assert.equal(f6.getPollIntervalMs(), 200);
    });

    it('pollKey() primes safely, captures rising edge + 0x0001 quick tap, and never double-triggers on 0x8000 | 0x0001', () => {
      const uniqueTitle = `QuietF6TestGame_${Date.now()}`;
      const res = db
        .prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)')
        .run(uniqueTitle, 'quiettest.exe');
      const gameId = Number(res.lastInsertRowid);

      getTracker().activeSession = {
        gameId,
        gameTitle: uniqueTitle,
        exeName: 'quiettest.exe',
        pid: 9999,
        startTime: new Date(),
        lastPoll: new Date(),
      };

      let simulatedKeyState = 0x8000 | 0x0001; // Already pressed on first poll (must prime only)
      const f6 = new F6CaptureManager(db, screenshotsDir, mediaDir, null, {
        keyStateProvider: () => simulatedKeyState,
      });
      f6.captureToBufferFolder = async () => null;
      f6.captureDirectToGameFolder = async () => null;
      activeF6Managers.push(f6);

      let captureEvents = 0;
      f6.onF6Captured = () => {
        captureEvents++;
      };

      // 1. First poll primes without firing
      f6.pollKey(10_000);
      assert.equal(captureEvents, 0);
      assert.equal(f6.isF6Down, true);

      // 2. Key released
      simulatedKeyState = 0x0000;
      f6.pollKey(10_200);
      assert.equal(captureEvents, 0);
      assert.equal(f6.isF6Down, false);

      // 3. Rising edge with BOTH 0x8000 | 0x0001 -> triggers ONCE (not twice)
      simulatedKeyState = 0x8000 | 0x0001;
      f6.pollKey(10_400);
      assert.equal(captureEvents, 1);

      // Holding key across next poll with 0x8000 | 0x0001 does NOT double-trigger
      f6.pollKey(10_600);
      assert.equal(captureEvents, 1);

      // Release key
      simulatedKeyState = 0x0000;
      f6.pollKey(10_800);
      assert.equal(captureEvents, 1);

      // 4. Quick tap between 200ms ticks (0x0001 without 0x8000): blocked within 300ms cooldown, allowed >= 300ms
      simulatedKeyState = 0x0001;
      f6.pollKey(10_650); // < 300ms since lastCaptureTime (10_400) -> ignored
      assert.equal(captureEvents, 1);

      f6.pollKey(10_900); // >= 300ms since 10_400 -> triggers quick tap once
      assert.equal(captureEvents, 2);

      // 5. setEnabled(false) -> setEnabled(true) resets priming so held key doesn't fire immediately
      f6.setEnabled(false);
      f6.setEnabled(true);
      simulatedKeyState = 0x8000 | 0x0001;
      f6.pollKey(12_000);
      assert.equal(captureEvents, 2);
    });
  });

  describe('PlaytimeWatchImporter & AMDWatcher pause/resume', () => {
    let tempDir;
    let mockVaultDb;
    const stoppers = [];

    beforeEach(() => {
      tempDir = createTempDirectory('gv_quiet_watchers_');
      mockVaultDb = createTestDb(':memory:');
    });

    afterEach(() => {
      for (const stop of stoppers.splice(0)) stop();
      try {
        mockVaultDb.close();
      } catch {}
      cleanupTempDirectory(tempDir);
    });

    it('PlaytimeWatchImporter pauses polling, catches up on unpause, and respects setPaused(true) before start()', () => {
      const imp = new PlaytimeWatchImporter();
      stoppers.push(() => imp.stop());
      let syncCalls = 0;
      imp.checkAndSync = () => {
        syncCalls++;
        return { importedSessions: 0, updated: false };
      };

      // Case A: setPaused(true) BEFORE start() stays paused until unpaused
      imp.setPaused(true);
      assert.equal(imp.isPaused(), true);
      imp.start(5000);
      assert.equal(syncCalls, 0, 'start() while already paused must not run initial checkAndSync');

      // Unpausing triggers catch-up check
      imp.setPaused(false);
      assert.equal(imp.isPaused(), false);
      assert.equal(syncCalls, 1, 'unpausing must trigger catch-up checkAndSync');

      // Pausing again clears interval and prevents unpause double-call when already paused
      imp.setPaused(true);
      imp.setPaused(true);
      assert.equal(syncCalls, 1);

      imp.setPaused(false);
      assert.equal(syncCalls, 2);
    });

    it('AMDWatcher pauses polling, catches up on unpause, respects setPaused(true) before start(), and defers cover enrich', () => {
      const amdPath = path.join(tempDir, 'RGStats.db');
      const amdDb = new DatabaseSync(amdPath);
      amdDb.exec(`
        CREATE TABLE InstalledGames (
          GameID INTEGER PRIMARY KEY,
          ExePath TEXT,
          Title TEXT,
          SteamID INTEGER,
          UplayID INTEGER,
          OriginID INTEGER,
          PlayTotal INTEGER
        );
        CREATE TABLE GameSessions (
          SessionID INTEGER PRIMARY KEY AUTOINCREMENT,
          GameID INTEGER,
          Start TEXT,
          End TEXT,
          IsRunning INTEGER
        );
      `);
      amdDb.prepare(`
        INSERT INTO InstalledGames (GameID, ExePath, Title, SteamID, PlayTotal)
        VALUES (1, 'C:\\Games\\Hades\\Hades.exe', 'Hades', 1145360, 60)
      `).run();
      amdDb.close();

      // Part 1: start() after setPaused(true) stays paused until setPaused(false)
      const watcher = new AMDWatcher(amdPath, mockVaultDb);
      stoppers.push(() => watcher.stop());
      let deferredEnrichCount = 0;
      watcher.shouldDeferCoverEnrich = () => true;
      watcher.onDeferredCoverEnrich = () => {
        deferredEnrichCount++;
      };

      let syncCount = 0;
      const origCheckAndSync = watcher.checkAndSync.bind(watcher);
      watcher.checkAndSync = (...args) => {
        syncCount++;
        return origCheckAndSync(...args);
      };

      watcher.setPaused(true);
      assert.equal(watcher.isPaused(), true);
      watcher.start(5000);
      assert.equal(syncCount, 0, 'start() while paused must stay paused');

      // Unpausing catches up, imports Hades, and defers cover enrichment instead of running mid-game
      watcher.setPaused(false);
      assert.equal(watcher.isPaused(), false);
      assert.equal(syncCount, 1);
      assert.equal(deferredEnrichCount, 1);

      const imported = mockVaultDb.prepare('SELECT title FROM games WHERE title = ?').get('Hades');
      assert.ok(imported);

      watcher.setPaused(true);
      assert.equal(watcher.isPaused(), true);
    });
  });

  describe('autoEnrichAllGameCovers & updater.ts quiet deferral', () => {
    let tempDir;
    let db;
    let origFetch;

    beforeEach(() => {
      tempDir = createTempDirectory('gv_quiet_enrich_');
      db = new DatabaseSync(':memory:');
      db.exec(SCHEMA_SQL);
      origFetch = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: false,
        status: 404,
        json: async () => ({}),
        text: async () => '',
        headers: new Map(),
      });
    });

    afterEach(() => {
      globalThis.fetch = origFetch;
      try {
        db.close();
      } catch {}
      cleanupTempDirectory(tempDir);
    });

    it('autoEnrichAllGameCovers stops cleanly mid-loop when shouldPause becomes true and invokes onPaused', async () => {
      db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Alan Wake 2', 'AlanWake2.exe');
      db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Valorant', 'VALORANT.exe');
      db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('League of Legends', 'LeagueClient.exe');

      let checks = 0;
      let pausedCalls = 0;

      // Allow first game to be enriched, then signal quiet mode mid-loop
      const updated = await autoEnrichAllGameCovers(db, {
        cacheDir: tempDir,
        throttleMs: 0,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          headers: new Map([['content-type', 'image/jpeg'], ['content-length', '50000']]),
          json: async () => ({}),
        }),
        shouldPause: () => {
          checks++;
          return checks > 1;
        },
        onPaused: () => {
          pausedCalls++;
        },
      });

      assert.equal(updated, 1, 'must process only 1 game before pausing mid-loop');
      assert.equal(pausedCalls, 1, 'onPaused must be invoked once');

      const enrichedCount = db
        .prepare("SELECT COUNT(*) AS c FROM games WHERE cover_url IS NOT NULL AND cover_url != ''")
        .get().c;
      assert.equal(enrichedCount, 1);
    });

    it('updater.ts defers automatic check while shouldDeferAutoCheck() is true, runs on exit, and never blocks manual checkForUpdates()', async () => {
      let deferAuto = true;
      const sentStatuses = [];
      const mockWin = {
        isDestroyed: () => false,
        webContents: {
          send: (channel, payload) => {
            sentStatuses.push({ channel, payload });
          },
        },
      };

      initAutoUpdater(
        () => mockWin,
        () => {},
        undefined,
        {
          isEnabled: () => true,
          shouldDeferAutoCheck: () => deferAuto,
          getRuntimeState: () => ({
            windowVisible: false,
            activeGamesCount: deferAuto ? 1 : 0,
            hasActiveFpsCapture: false,
            hasActiveDriveSync: false,
            hasPendingPostSessionWork: false,
            changingAccount: false,
            lastWindowHiddenAt: null,
            lastSessionEndedAt: null,
          }),
        },
      );

      // Scheduled check while quiet mode is active defers without broadcasting
      assert.equal(runScheduledUpdateCheck(), false);
      assert.equal(isAutoUpdateCheckDeferred(), true);
      assert.equal(sentStatuses.length, 0);

      // Entering quiet mode keeps deferred flag intact
      notifyQuietModeChanged(true);
      assert.equal(isAutoUpdateCheckDeferred(), true);
      assert.equal(sentStatuses.length, 0);

      // Exiting quiet mode clears deferred flag and runs checkForUpdates()
      deferAuto = false;
      notifyQuietModeChanged(false);
      assert.equal(isAutoUpdateCheckDeferred(), false);
      await Promise.resolve();
      assert.equal(sentStatuses.length, 1);
      assert.equal(sentStatuses[0].channel, 'updater:status');

      // Manual checkForUpdates() runs immediately even when shouldDeferAutoCheck() is true
      deferAuto = true;
      sentStatuses.length = 0;
      const manualRes = await checkForUpdates();
      assert.equal(sentStatuses.length, 1);
      assert.equal(manualRes.state, 'dev');
    });

    it('updater.ts broadcast() safely skips send when win.webContents.isDestroyed() is true', async () => {
      const teardownWin = {
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => true,
          send: () => {
            throw new Error('Object has been destroyed');
          },
        },
      };

      initAutoUpdater(() => teardownWin, () => {});
      const status = await checkForUpdates();
      assert.equal(status.state, 'dev');
    });
  });
});
