import test, { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createTestDb, createTempDirectory, cleanupTempDirectory } from './test-helpers.js';
import { PlaytimeTracker, recoverStaleSessions, isLikelyGame, cleanupNonGameEntries, KNOWN_LAUNCHER_OR_CLIENT_REGEX } from '../src/main/tracker.ts';
import { initDb, closeDb, autoPauseInactiveGames, createGame } from '../src/main/db.ts';
import { detectSteamAppIdFromExe, detectSteamAppManifestFromExe } from '../src/main/covers.ts';
import { extractTitleFromExe } from '../src/main/importer.ts';
import {
  compactDiscordApplications,
  setDiscordDetectableEntries,
  clearDiscordDetectableIndex,
  matchDiscordDetectableGame,
  configureDiscordDetectable,
  syncDiscordDetectableCache,
} from '../src/main/discord-detectable.ts';

describe('Zero-Impact Playtime Tracker Suite (R2)', () => {
  let db;
  let tempDir;

  beforeEach(() => {
    tempDir = createTempDirectory('gv_tracker_test_');
    db = createTestDb(':memory:');
  });

  afterEach(() => {
    clearDiscordDetectableIndex();
    configureDiscordDetectable({ cachePath: null, fetchImpl: null });
    if (db) {
      try { db.close(); } catch {}
    }
    cleanupTempDirectory(tempDir);
  });

  // Zero-Impact Playtime Tracker Reference Engine
  class MockTrackerEngine {
    constructor(database) {
      this.db = database;
      this.activeSession = null;
      this.ignoreList = new Set([
        'explorer.exe',
        'chrome.exe',
        'msedge.exe',
        'taskmgr.exe',
        'svchost.exe',
        'cmd.exe',
        'powershell.exe',
        'code.exe',
        'electron.exe'
      ]);
    }

    isSystemProcess(exeName) {
      if (!exeName) return true;
      return this.ignoreList.has(exeName.toLowerCase());
    }

    findGameByProcess(exeName) {
      if (this.isSystemProcess(exeName)) return null;
      return this.db.prepare(`
        SELECT * FROM games WHERE exe_name = ? COLLATE NOCASE
      `).get(exeName);
    }

    getStatus() {
      return {
        isTracking: this.activeSession !== null,
        activeGameTitle: this.activeSession ? this.activeSession.gameTitle : null,
        activePid: this.activeSession ? this.activeSession.pid : null
      };
    }

    handleProcessPoll(foregroundExe, pid, timestamp = new Date()) {
      const activeGame = this.findGameByProcess(foregroundExe);

      if (activeGame) {
        // If already tracking the same game, maintain session
        if (this.activeSession && this.activeSession.gameId === activeGame.id) {
          return { action: 'continue', session: this.activeSession };
        }

        // If tracking another game, close it first
        if (this.activeSession) {
          this.closeActiveSession(timestamp);
        }

        // Start new session
        const insertRes = this.db.prepare(`
          INSERT INTO sessions (game_id, pid, start_time, is_running, source)
          VALUES (?, ?, ?, 1, 'tracker')
        `).run(activeGame.id, pid, timestamp.toISOString());

        this.activeSession = {
          sessionId: Number(insertRes.lastInsertRowid),
          gameId: activeGame.id,
          gameTitle: activeGame.title,
          pid,
          startTime: timestamp
        };

        return { action: 'started', session: this.activeSession };
      } else {
        // Foreground window is not a registered game or is a system process
        // Note: in a zero-impact tracker, temporary focus switches (alt-tab)
        // should have a grace period before ending the session.
        return { action: 'idle' };
      }
    }

    closeActiveSession(timestamp = new Date(), minDurationSeconds = 10) {
      if (!this.activeSession) return null;

      const elapsedMs = timestamp.getTime() - this.activeSession.startTime.getTime();
      const elapsedSec = Math.floor(elapsedMs / 1000);

      const sessionInfo = { ...this.activeSession };
      const sessionId = this.activeSession.sessionId;
      const gameId = this.activeSession.gameId;
      this.activeSession = null;

      // Noise threshold check (< 10 seconds considered fleeting launcher launch)
      if (elapsedSec < minDurationSeconds) {
        this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
        return { discarded: true, reason: 'fleeting_launch' };
      }

      const durationMinutes = Math.max(1, Math.round(elapsedSec / 60));

      this.db.prepare(`
        UPDATE sessions
        SET end_time = ?, duration_minutes = ?, is_running = 0
        WHERE id = ?
      `).run(timestamp.toISOString(), durationMinutes, sessionId);

      this.db.prepare(`
        UPDATE games
        SET playtime_minutes = playtime_minutes + ?,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(durationMinutes, gameId);

      return {
        discarded: false,
        sessionId,
        gameId,
        durationMinutes
      };
    }

    updatePlaytimeManual(gameId, newMinutes) {
      if (typeof newMinutes !== 'number' || newMinutes < 0 || !Number.isFinite(newMinutes)) {
        throw new Error('Invalid playtime minutes: must be a non-negative number');
      }

      const targetGame = this.db.prepare('SELECT id, playtime_minutes FROM games WHERE id = ?').get(gameId);
      if (!targetGame) {
        throw new Error(`Game with ID ${gameId} not found`);
      }

      const diff = newMinutes - targetGame.playtime_minutes;

      this.db.prepare(`
        UPDATE games
        SET playtime_minutes = ?, updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(newMinutes, gameId);

      // Log manual adjustment session for audit trail
      this.db.prepare(`
        INSERT INTO sessions (game_id, start_time, end_time, duration_minutes, is_running, source)
        VALUES (?, datetime('now', 'localtime'), datetime('now', 'localtime'), ?, 0, 'manual')
      `).run(gameId, diff);

      return true;
    }
  }

  // TIER 1: FEATURE COVERAGE (R2)
  describe('Tier 1: Feature Coverage (R2 Playtime Tracker)', () => {
    it('R2-1: filters system and background processes while matching registered games', () => {
      const tracker = new MockTrackerEngine(db);

      // Register test games
      db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Phantom Blade Zero', 'PBZ.exe');
      db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Crimson Desert', 'CrimsonDesert.exe');

      // Verify system process ignored
      assert.equal(tracker.findGameByProcess('explorer.exe'), null);
      assert.equal(tracker.findGameByProcess('chrome.exe'), null);
      assert.equal(tracker.findGameByProcess('cmd.exe'), null);

      // Verify case-insensitive match on game processes
      const match1 = tracker.findGameByProcess('pbz.exe');
      assert.ok(match1);
      assert.equal(match1.title, 'Phantom Blade Zero');

      const match2 = tracker.findGameByProcess('CRIMSONDESERT.EXE');
      assert.ok(match2);
      assert.equal(match2.title, 'Crimson Desert');
    });

    it('R2-2: tracks active session lifecycle and accumulates total game playtime on exit', () => {
      const tracker = new MockTrackerEngine(db);
      const gameRes = db.prepare('INSERT INTO games (title, exe_name, playtime_minutes) VALUES (?, ?, 0)')
        .run('God of War', 'GoW.exe');
      const gameId = Number(gameRes.lastInsertRowid);

      const startTime = new Date(2026, 10, 20, 14, 0, 0);
      const pollStart = tracker.handleProcessPoll('GoW.exe', 4321, startTime);
      assert.equal(pollStart.action, 'started');

      const statusActive = tracker.getStatus();
      assert.equal(statusActive.isTracking, true);
      assert.equal(statusActive.activeGameTitle, 'God of War');

      // Process continues running 45 minutes later
      const continueTime = new Date(2026, 10, 20, 14, 45, 0);
      const pollContinue = tracker.handleProcessPoll('GoW.exe', 4321, continueTime);
      assert.equal(pollContinue.action, 'continue');

      // Game closes 60 minutes after start
      const exitTime = new Date(2026, 10, 20, 15, 0, 0);
      const exitResult = tracker.closeActiveSession(exitTime);
      assert.equal(exitResult.discarded, false);
      assert.equal(exitResult.durationMinutes, 60);

      // Check DB values
      const updatedGame = db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(gameId);
      assert.equal(updatedGame.playtime_minutes, 60, 'Playtime must accumulate by 60 minutes');

      const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(exitResult.sessionId);
      assert.equal(session.is_running, 0);
      assert.equal(session.duration_minutes, 60);
      assert.equal(session.source, 'tracker');
    });

    it('R2-3: discards fleeting processes (<10 seconds) to prevent session clutter', () => {
      const tracker = new MockTrackerEngine(db);
      db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Quick Launcher', 'launcher.exe');

      const start = new Date(2026, 10, 20, 14, 0, 0);
      tracker.handleProcessPoll('launcher.exe', 9999, start);

      // Process exits 5 seconds later
      const earlyExit = new Date(2026, 10, 20, 14, 0, 5);
      const result = tracker.closeActiveSession(earlyExit, 10);
      assert.equal(result.discarded, true);
      assert.equal(result.reason, 'fleeting_launch');

      // Verify no dangling session in DB
      const sessionCount = db.prepare('SELECT COUNT(*) as c FROM sessions').get().c;
      assert.equal(sessionCount, 0);
    });

    it('R2-4: supports manual playtime editing and logs audit trail', () => {
      const tracker = new MockTrackerEngine(db);
      const gameRes = db.prepare('INSERT INTO games (title, playtime_minutes) VALUES (?, ?)')
        .run('Detroit Become Human', 120);
      const gameId = Number(gameRes.lastInsertRowid);

      // Update to 720 minutes (~12 hours)
      tracker.updatePlaytimeManual(gameId, 720);

      const game = db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(gameId);
      assert.equal(game.playtime_minutes, 720);

      // Audit session logged
      const manualSession = db.prepare('SELECT * FROM sessions WHERE game_id = ? AND source = ?').get(gameId, 'manual');
      assert.ok(manualSession);
      assert.equal(manualSession.duration_minutes, 600); // 720 - 120 = 600 difference
    });

    it('R2-5: seamlessly switches tracking when user transitions directly to another game', () => {
      const tracker = new MockTrackerEngine(db);
      db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Game A', 'GameA.exe');
      db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Game B', 'GameB.exe');

      const t1 = new Date(2026, 10, 20, 10, 0, 0);
      tracker.handleProcessPoll('GameA.exe', 1001, t1);
      assert.equal(tracker.getStatus().activeGameTitle, 'Game A');

      // User switches to Game B after 30 minutes
      const t2 = new Date(2026, 10, 20, 10, 30, 0);
      const switchRes = tracker.handleProcessPoll('GameB.exe', 1002, t2);
      assert.equal(switchRes.action, 'started');
      assert.equal(tracker.getStatus().activeGameTitle, 'Game B');

      // Game A should have accumulated 30 minutes
      const gameA = db.prepare('SELECT playtime_minutes FROM games WHERE title = ?').get('Game A');
      assert.equal(gameA.playtime_minutes, 30);
    });
  });

  // TIER 2: BOUNDARY & CORNER CASES
  describe('Tier 2: Boundary & Corner Cases', () => {
    it('T2-1: rejects negative playtime updates or invalid types', () => {
      const tracker = new MockTrackerEngine(db);
      const gameRes = db.prepare('INSERT INTO games (title) VALUES (?)').run('Test Game');
      const gameId = Number(gameRes.lastInsertRowid);

      assert.throws(() => tracker.updatePlaytimeManual(gameId, -50), /non-negative/i);
      assert.throws(() => tracker.updatePlaytimeManual(gameId, 'one hundred'), /non-negative/i);
      assert.throws(() => tracker.updatePlaytimeManual(gameId, NaN), /non-negative/i);
    });

    it('T2-2: handles manual playtime updates for non-existent game ID gracefully', () => {
      const tracker = new MockTrackerEngine(db);
      assert.throws(() => tracker.updatePlaytimeManual(99999, 100), /not found/i);
    });

    it('T2-3: handles closeActiveSession when no session is active', () => {
      const tracker = new MockTrackerEngine(db);
      const result = tracker.closeActiveSession();
      assert.equal(result, null);
    });
  });

  // ORPHAN SESSION RECOVERY (abnormal exit: crash / kill / power loss)
  describe('Stale Session Recovery (BUG1)', () => {
    const NOW = new Date(2026, 10, 21, 16, 0, 0); // 2026-11-21 16:00 local

    function insertStaleSession(gameId, startTime, lastPoll) {
      const res = db
        .prepare(
          `INSERT INTO sessions (game_id, pid, start_time, is_running, source, last_poll)
           VALUES (?, ?, ?, 1, 'tracker', ?)`
        )
        .run(gameId, 4321, startTime.toISOString(), lastPoll ? lastPoll.toISOString() : null);
      return Number(res.lastInsertRowid);
    }

    it('R-ORPHAN-1: credits playtime up to last_poll + grace window', () => {
      const gameRes = db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Crash Game', 'crash.exe');
      const gameId = Number(gameRes.lastInsertRowid);

      const startTime = new Date(NOW.getTime() - 60 * 60 * 1000); // started 60 min before NOW
      const lastPoll = new Date(NOW.getTime() - 2 * 60 * 1000);   // last poll 2 min before NOW
      insertStaleSession(gameId, startTime, lastPoll);

      const summary = recoverStaleSessions(db, { now: NOW });

      assert.equal(summary.recovered, 1);
      assert.equal(summary.creditedMinutes, 59); // elapsed = 58min30s -> rounds to 59
      assert.equal(summary.discarded, 0);

      const game = db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(gameId);
      assert.equal(game.playtime_minutes, 59);

      const session = db.prepare('SELECT * FROM sessions WHERE game_id = ?').get(gameId);
      assert.equal(session.is_running, 0);
      assert.ok(session.end_time, 'end_time must be set');
      assert.equal(new Date(session.end_time).getTime(), lastPoll.getTime() + 30 * 1000);
    });

    it('R-ORPHAN-2: discards legacy sessions without last_poll (no fabricated playtime)', () => {
      const gameRes = db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Legacy Game', 'legacy.exe');
      const gameId = Number(gameRes.lastInsertRowid);

      const startTime = new Date(NOW.getTime() - 5 * 60 * 60 * 1000); // 5h ago, unknown end
      insertStaleSession(gameId, startTime, null);

      const summary = recoverStaleSessions(db, { now: NOW });

      assert.equal(summary.recovered, 0);
      assert.equal(summary.discarded, 1);
      assert.equal(summary.creditedMinutes, 0);

      const game = db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(gameId);
      assert.equal(game.playtime_minutes, 0);
      const count = db.prepare('SELECT COUNT(*) as c FROM sessions').get().c;
      assert.equal(count, 0);
    });

    it('R-ORPHAN-3: drops stale sessions shorter than 10 seconds', () => {
      const gameRes = db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Brief Game', 'brief.exe');
      const gameId = Number(gameRes.lastInsertRowid);

      const startTime = new Date(NOW.getTime() - 5 * 1000);
      const lastPoll = new Date(NOW.getTime() - 3 * 1000);
      insertStaleSession(gameId, startTime, lastPoll);

      const summary = recoverStaleSessions(db, { now: NOW });

      assert.equal(summary.recovered, 0);
      assert.equal(summary.discarded, 1);
      const count = db.prepare('SELECT COUNT(*) as c FROM sessions').get().c;
      assert.equal(count, 0);
    });

    it('R-ORPHAN-4: only touches tracker sessions, never amd_import ones', () => {
      const gameRes = db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('AMD Game', 'amd.exe');
      const gameId = Number(gameRes.lastInsertRowid);

      const startTime = new Date(NOW.getTime() - 60 * 60 * 1000);
      db.prepare(
        `INSERT INTO sessions (game_id, pid, start_time, is_running, source)
         VALUES (?, ?, ?, 1, 'amd_import')`
      ).run(gameId, 777, startTime.toISOString());

      const summary = recoverStaleSessions(db, { now: NOW });

      assert.equal(summary.recovered, 0);
      const session = db.prepare('SELECT * FROM sessions WHERE game_id = ?').get(gameId);
      assert.equal(session.is_running, 1, 'AMD session must stay untouched');
    });

    it('R-ORPHAN-5: PlaytimeTracker.start() runs recovery before polling', () => {
      const gameRes = db.prepare('INSERT INTO games (title, exe_name) VALUES (?, ?)').run('Startup Game', 'startup.exe');
      const gameId = Number(gameRes.lastInsertRowid);

      // Relative to the real clock so recovery's internal now() always lands after last_poll
      const startTime = new Date(Date.now() - 30 * 60 * 1000);
      const lastPoll = new Date(Date.now() - 1 * 60 * 1000);
      insertStaleSession(gameId, startTime, lastPoll);

      const tracker = new PlaytimeTracker(db, { autoDetectNewGames: false });
      tracker.start(3600000); // recovery runs synchronously inside start()

      const game = db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(gameId);
      assert.equal(game.playtime_minutes, 30); // elapsed = 29min30s -> rounds to 30

      const session = db.prepare('SELECT is_running FROM sessions WHERE game_id = ?').get(gameId);
      assert.equal(session.is_running, 0);

      tracker.stop();
    });
  });

  // INTELLIGENT GAME VERIFICATION (NON-HARDCODED)
  describe('Intelligent Game Verification (Non-Hardcoded)', () => {
    it('rejects general desktop utilities without game markers (PuTTY, mRemoteNG, VS Code)', () => {
      // PuTTY and mRemoteNG in Program Files
      assert.equal(isLikelyGame('PuTTYNG.exe', 'C:\\Program Files (x86)\\mRemoteNG\\PuTTYNG.exe', db), false);
      assert.equal(isLikelyGame('mRemoteNG.exe', 'C:\\Program Files (x86)\\mRemoteNG\\mRemoteNG.exe', db), false);
      assert.equal(isLikelyGame('putty.exe', 'C:\\Users\\User\\Downloads\\putty.exe', db), false);
      assert.equal(isLikelyGame('Code.exe', 'C:\\Users\\User\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe', db), false);
      assert.equal(isLikelyGame('notepad++.exe', 'C:\\Program Files\\Notepad++\\notepad++.exe', db), false);
    });

    it('rejects launchers, store clients, updaters and cloud tools (LeagueClientUx, Riot Client, GoogleDriveFS, Setup)', () => {
      assert.equal(isLikelyGame('LeagueClientUx.exe', 'C:\\Riot Games\\League of Legends\\LeagueClientUx.exe', db), false);
      assert.equal(isLikelyGame('Riot Client.exe', 'C:\\Riot Games\\Riot Client\\Riot Client.exe', db), false);
      assert.equal(isLikelyGame('RiotClientServices.exe', 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe', db), false);
      assert.equal(isLikelyGame('GoogleDriveFS.exe', 'C:\\Program Files\\Google\\Drive File Stream\\GoogleDriveFS.exe', db), false);
      assert.equal(isLikelyGame('GoogleDriveSetup.exe', 'C:\\Users\\User\\Downloads\\GoogleDriveSetup.exe', db), false);
    });

    it('positively identifies games in standard gaming platforms & folders', () => {
      // Steam
      assert.equal(isLikelyGame('sekiro.exe', 'D:\\SteamLibrary\\steamapps\\common\\Sekiro\\sekiro.exe', db), true);
      // Epic Games
      assert.equal(isLikelyGame('AlanWake2.exe', 'E:\\Epic Games\\AlanWake2\\AlanWake2.exe', db), true);
      // GOG Games
      assert.equal(isLikelyGame('Witcher3.exe', 'C:\\GOG Games\\The Witcher 3\\bin\\x64\\witcher3.exe', db), true);
      // User Games directory (D:\Games, E:\Game)
      assert.equal(isLikelyGame('EldenRing.exe', 'D:\\Games\\Elden Ring\\Game\\eldenring.exe', db), true);
      assert.equal(isLikelyGame('game.exe', 'E:\\Game\\BlackMythWukong\\game.exe', db), true);
    });

    it('positively identifies Unreal Engine game binaries by convention', () => {
      assert.equal(isLikelyGame('Shooter-Win64-Shipping.exe', 'F:\\MyProject\\Binaries\\Win64\\Shooter-Win64-Shipping.exe', db), true);
    });

    it('positively identifies games by SDK runtime presence (UnityPlayer.dll, steam_api64.dll)', () => {
      const gameFolder = path.join(tempDir, 'IndieUnityGame');
      fs.mkdirSync(gameFolder, { recursive: true });
      fs.writeFileSync(path.join(gameFolder, 'UnityPlayer.dll'), '');
      const gameExe = path.join(gameFolder, 'mygame.exe');
      fs.writeFileSync(gameExe, '');

      assert.equal(isLikelyGame('mygame.exe', gameExe, db), true);

      const steamFolder = path.join(tempDir, 'CustomSteamGame');
      fs.mkdirSync(steamFolder, { recursive: true });
      fs.writeFileSync(path.join(steamFolder, 'steam_api64.dll'), '');
      const steamExe = path.join(steamFolder, 'custom.exe');
      fs.writeFileSync(steamExe, '');

      assert.equal(isLikelyGame('custom.exe', steamExe, db), true);
    });

    it('honors deleted_games tombstone to prevent resurrection', () => {
      db.prepare('INSERT INTO deleted_games (title, exe_name) VALUES (?, ?)').run('Test Game', 'testgame.exe');

      assert.equal(isLikelyGame('testgame.exe', 'D:\\Games\\Test Game\\testgame.exe', db), false);
    });

    it('prevents PlaytimeTracker from auto-registering non-game apps when focused', () => {
      const tracker = new PlaytimeTracker(db, { autoDetectNewGames: true });

      const pollRes = tracker.handleProcessPoll(
        'PuTTYNG.exe',
        54321,
        new Date(),
        'C:\\Program Files (x86)\\mRemoteNG\\PuTTYNG.exe'
      );

      assert.equal(pollRes.action, 'idle');
      assert.equal(tracker.activeSession, null);

      const registered = db.prepare("SELECT * FROM games WHERE exe_name = 'PuTTYNG.exe'").get();
      assert.equal(registered, undefined);
    });

    it('rejects IDEs and Electron desktop apps such as Antigravity-x64, Cursor, and Windsurf', () => {
      assert.equal(isLikelyGame('Antigravity-x64.exe', 'C:\\Users\\MacPro\\AppData\\Local\\Programs\\Antigravity\\Antigravity-x64.exe', db), false);
      assert.equal(isLikelyGame('Cursor.exe', 'C:\\Users\\MacPro\\AppData\\Local\\Programs\\cursor\\Cursor.exe', db), false);

      // Even in a generic folder, an Electron app with resources/app.asar and no game SDK must be rejected
      const electronAppDir = path.join(tempDir, 'SomeDesktopTool');
      fs.mkdirSync(path.join(electronAppDir, 'resources'), { recursive: true });
      const previousNoAsar = process.noAsar;
      try {
        process.noAsar = true;
        fs.writeFileSync(path.join(electronAppDir, 'resources', 'app.asar'), '');
      } finally {
        process.noAsar = previousNoAsar;
      }
      const toolExe = path.join(electronAppDir, 'SomeDesktopTool.exe');
      fs.writeFileSync(toolExe, '');
      assert.equal(isLikelyGame('SomeDesktopTool.exe', toolExe, db), false);
    });

    it('closes active session at lastPollTime + grace when pollOnce wakes from sleep/hibernate', () => {
      const tracker = new PlaytimeTracker(db, { autoDetectNewGames: false });
      const created = db
        .prepare("INSERT INTO games (title, exe_name, playtime_minutes) VALUES ('Sleep Test Game', 'sleeptest.exe', 0)")
        .run();
      const gameId = Number(created.lastInsertRowid);

      const t0 = new Date('2026-11-26T10:00:00.000Z');
      const startRes = tracker.handleProcessPoll('sleeptest.exe', 9999, t0);
      assert.equal(startRes.action, 'started');

      // Simulate last poll at +5 minutes
      const t5 = new Date('2026-11-26T10:05:00.000Z');
      tracker.activeSession.lastPollTime = t5;

      // Simulate PC waking up 4 hours later: pollOnce must cap session at t5 + 30s (not 4 hours!)
      const tWake = new Date('2026-11-26T14:05:00.000Z');
      tracker.pollOnce(tWake);

      const row = db
        .prepare("SELECT duration_minutes, is_running FROM sessions WHERE game_id = ? AND source = 'tracker'")
        .get(gameId);
      assert.equal(row.is_running, 0);
      assert.equal(row.duration_minutes, 6); // ~5.5 min rounded -> 6 min, NOT 245 min!
    });
  });

  describe('Discord Detectable Game Matcher', () => {
    it('compacts Windows non-launcher games and skips non-game apps', () => {
      const compacted = compactDiscordApplications([
        {
          id: '1',
          name: 'Overwatch',
          executables: [
            { os: 'win32', is_launcher: false, name: 'overwatch.exe' },
            { os: 'win32', is_launcher: true, name: 'Overwatch Launcher.exe' },
            { os: 'darwin', is_launcher: false, name: 'overwatch.app' },
          ],
          third_party_skus: [{ distributor: 'steam', id: '2357570' }],
        },
        {
          id: '2',
          name: 'Spotify',
          executables: [{ os: 'win32', is_launcher: false, name: 'spotify.exe' }],
        },
        {
          id: '3',
          name: 'Launcher Only App',
          executables: [{ os: 'win32', is_launcher: true, name: 'launcher.exe' }],
        },
      ]);

      assert.equal(compacted.length, 1);
      assert.equal(compacted[0].name, 'Overwatch');
      assert.equal(compacted[0].steamId, 2357570);
      assert.deepEqual(compacted[0].exes, ['overwatch.exe']);
    });

    it('matches unique and subpath executables in arbitrary folders', () => {
      setDiscordDetectableEntries([
        { id: '1', name: 'Overwatch', steamId: 2357570, exes: ['overwatch.exe'] },
        { id: '2', name: 'World of Warcraft', exes: ['_retail_/wow-64.exe'] },
      ]);

      assert.equal(isLikelyGame('overwatch.exe', 'F:\\RandomFolder\\OW\\overwatch.exe', db), true);
      const owMatch = matchDiscordDetectableGame('overwatch.exe', 'F:\\RandomFolder\\OW\\overwatch.exe');
      assert.equal(owMatch?.title, 'Overwatch');
      assert.equal(owMatch?.steamId, 2357570);

      assert.equal(isLikelyGame('wow-64.exe', 'D:\\Blizzard\\WoW\\_retail_\\wow-64.exe', db), true);
      assert.equal(isLikelyGame('wow-64.exe', 'D:\\Other\\wow-64.exe', db), false);
    });

    it('requires parent folder or title disambiguation for generic exe names like game.exe', () => {
      setDiscordDetectableEntries([
        { id: '10', name: 'Awesome Indie RPG', exes: ['game.exe'] },
        { id: '11', name: 'Another Puzzle', exes: ['game.exe'] },
      ]);

      // Unrelated folder must NOT match generic game.exe
      assert.equal(isLikelyGame('game.exe', 'F:\\Misc\\SomeUtility\\game.exe', db), false);
      // Matching parent folder disambiguates cleanly
      assert.equal(isLikelyGame('game.exe', 'F:\\Misc\\Awesome Indie RPG\\game.exe', db), true);
      const match = matchDiscordDetectableGame('game.exe', 'F:\\Misc\\Awesome Indie RPG\\game.exe');
      assert.equal(match?.title, 'Awesome Indie RPG');
      assert.equal(match?.confidence, 'disambiguated');
    });

    it('still blocks IDE and system/non-game directories even if present in Discord list', () => {
      setDiscordDetectableEntries([
        { id: '99', name: 'Cursor', exes: ['cursor.exe'] },
      ]);

      assert.equal(
        isLikelyGame('Cursor.exe', 'C:\\Users\\User\\AppData\\Local\\Programs\\cursor\\Cursor.exe', db),
        false
      );
    });

    it('syncs and persists compacted cache from Discord API to disk', async () => {
      const cacheFile = path.join(tempDir, 'discord-cache.json');
      configureDiscordDetectable({
        cachePath: cacheFile,
        fetchImpl: async () =>
          new Response(
            JSON.stringify([
              {
                id: '555',
                name: 'Balatro',
                executables: [{ os: 'win32', is_launcher: false, name: 'balatro.exe' }],
                third_party_skus: [{ distributor: 'steam', id: '2379780' }],
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      });

      const ok = await syncDiscordDetectableCache({ force: true });
      assert.equal(ok, true);
      assert.equal(fs.existsSync(cacheFile), true);
      assert.equal(isLikelyGame('balatro.exe', 'D:\\Portable\\Balatro\\balatro.exe', db), true);
    });

    it('detects curated non-Steam games (FC Online, League of Legends) even when exePath is null or Discord cache is empty', () => {
      clearDiscordDetectableIndex();

      // Anti-cheat / elevated processes may return exePath = null
      assert.equal(isLikelyGame('fconline.exe', null, db), true);
      assert.equal(isLikelyGame('fifazf.exe', null, db), true);
      assert.equal(isLikelyGame('League of Legends.exe', null, db), true);
      assert.equal(isLikelyGame('VALORANT-Win64-Shipping.exe', null, db), true);

      // Launchers must still be rejected
      assert.equal(isLikelyGame('fconline_launcher.exe', null, db), false);
      assert.equal(isLikelyGame('LeagueClientUx.exe', null, db), false);

      const tracker = new PlaytimeTracker(db);
      const res = tracker.handleProcessPoll('fconline.exe', 4321, new Date(), null);
      assert.equal(res.action, 'started');
      assert.equal(res.session?.gameTitle, 'FC Online');
      tracker.closeActiveSession();
    });
  });

  describe('Legacy Non-Game DB Cleanup', () => {
    it('purges previously stored non-game utilities and writes tombstones without touching real games', () => {
      db.prepare(`
        INSERT INTO games (title, exe_name, exe_path, status, playtime_minutes)
        VALUES
          ('m Remote NG', 'mRemoteNG.exe', 'C:\\Program Files (x86)\\mRemoteNG\\mRemoteNG.exe', 'playing', 847),
          ('Antigravity-x64', 'Antigravity.exe', 'C:\\Users\\User\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe', 'playing', 120),
          ('VALORANT', 'VALORANT-Win64-Shipping.exe', 'C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe', 'playing', 2652)
      `).run();

      const removed = cleanupNonGameEntries(db);
      assert.equal(removed, 2);

      const remaining = db.prepare('SELECT title FROM games').all();
      assert.deepEqual(remaining.map((r) => r.title), ['VALORANT']);

      const tombstones = db.prepare('SELECT title, exe_name FROM deleted_games ORDER BY title').all();
      assert.equal(tombstones.length, 2);
      assert.equal(tombstones[0].title, 'Antigravity-x64');
      assert.equal(tombstones[0].exe_name, 'Antigravity.exe');
      assert.equal(tombstones[1].title, 'm Remote NG');
      assert.equal(tombstones[1].exe_name, 'mRemoteNG.exe');
    });

    it('rejects anti-cheat bootstrappers, crash reporters, crack launchers, and nwjs stubs while allowing real games', () => {
      assert.equal(isLikelyGame('FortniteClient-Win64-Shipping_EAC_EOS.exe', 'E:\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping_EAC_EOS.exe', db), false);
      assert.equal(isLikelyGame('start_protected_game.exe', 'D:\\Games\\Elden Ring\\Game\\start_protected_game.exe', db), false);
      assert.equal(isLikelyGame('BsSndRpt.exe', 'D:\\Games\\SomeGame\\BsSndRpt.exe', db), false);
      assert.equal(isLikelyGame('BsSndRpt64.exe', 'D:\\Games\\SomeGame\\BsSndRpt64.exe', db), false);
      assert.equal(isLikelyGame('CrashReportClient-Win64-Shipping.exe', 'D:\\Games\\SomeGame\\Engine\\Binaries\\Win64\\CrashReportClient-Win64-Shipping.exe', db), false);
      assert.equal(isLikelyGame('LinkNeverDie.Com Launcher.exe', 'D:\\Games\\SomeGame\\LinkNeverDie.Com Launcher.exe', db), false);
      assert.equal(isLikelyGame('__Start game + create shortcut.exe', 'D:\\Games\\SomeGame\\__Start game + create shortcut.exe', db), false);
      assert.equal(isLikelyGame('BootstrapPackagedGame.exe', 'D:\\Games\\VALORANT\\VALORANT.exe', db), false);
      assert.equal(isLikelyGame('Easy Anti-Cheat Bootstrapper (EOS).exe', null, db), false);
      assert.equal(isLikelyGame('nwjs.exe', null, db), false);

      assert.equal(isLikelyGame('FortniteClient-Win64-Shipping.exe', 'E:\\Epic Games\\Fortnite\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping.exe', db), true);
      assert.equal(isLikelyGame('VALORANT-Win64-Shipping.exe', 'C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe', db), true);
      assert.equal(isLikelyGame('CrashBandicoot4.exe', 'D:\\SteamLibrary\\steamapps\\common\\Crash Bandicoot 4\\CrashBandicoot4.exe', db), true);
      assert.equal(isLikelyGame('Crashlands.exe', 'D:\\SteamLibrary\\steamapps\\common\\Crashlands\\Crashlands.exe', db), true);
      assert.equal(isLikelyGame('DeltaForceClient-Win64-Shipping.exe', 'D:\\SteamLibrary\\steamapps\\common\\Delta Force\\DeltaForceClient-Win64-Shipping.exe', db), true);
      assert.equal(isLikelyGame('eldenring.exe', 'D:\\SteamLibrary\\steamapps\\common\\ELDEN RING\\Game\\eldenring.exe', db), true);

      const omoriExe = 'D:\\Games\\Omori\\nw.exe';
      assert.equal(extractTitleFromExe(omoriExe), 'Omori');
      assert.equal(isLikelyGame('nw.exe', omoriExe, db), true);

      const tracker = new PlaytimeTracker(db);
      assert.equal(tracker.isSystemProcess('BsSndRpt.exe'), true);
      assert.equal(tracker.isSystemProcess('start_protected_game.exe'), true);
      assert.equal(tracker.isSystemProcess('FortniteClient-Win64-Shipping_EAC_EOS.exe'), true);
      assert.equal(tracker.isSystemProcess('FortniteClient-Win64-Shipping.exe'), false);
    });

    it('purges newly blocked non-game titles without blacklisting nw.exe for real NW.js games', () => {
      db.prepare(`
        INSERT INTO games (title, exe_name, exe_path, steam_id, status, playtime_minutes)
        VALUES
          ('Easy Anti-Cheat Bootstrapper (EOS)', 'FortniteClient-Win64-Shipping_EAC_EOS.exe', 'E:\\Epic Games\\Fortnite\\FortniteClient-Win64-Shipping_EAC_EOS.exe', NULL, 'playing', 130),
          ('BootstrapPackagedGame', 'VALORANT.exe', 'C:\\Riot Games\\VALORANT\\VALORANT.exe', NULL, 'playing', 315),
          ('Crash reporting Send Utility, BsSndRpt.exe', 'BsSndRpt.exe', 'D:\\Games\\BsSndRpt.exe', NULL, 'playing', 1),
          ('LinkNeverDie.Com Launcher', 'LinkNeverDie.Com Launcher.exe', 'D:\\Games\\LinkNeverDie.Com Launcher.exe', NULL, 'playing', 1),
          ('nwjs', 'nw.exe', 'D:\\Games\\SomeNwGame\\nw.exe', NULL, 'playing', 2),
          ('VALORANT', 'VALORANT-Win64-Shipping.exe', 'C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe', NULL, 'playing', 1029),
          ('Fortnite', 'FortniteClient-Win64-Shipping.exe', 'E:\\Epic Games\\Fortnite\\FortniteClient-Win64-Shipping.exe', NULL, 'playing', 129),
          ('Crash Bandicoot', 'CrashBandicoot.exe', 'D:\\Steam\\CrashBandicoot.exe', 731490, 'playing', 60),
          ('Delta Force Client', 'DeltaForceClient-Win64-Shipping.exe', 'D:\\Steam\\DeltaForceClient-Win64-Shipping.exe', 2507950, 'playing', 563)
      `).run();

      const removed = cleanupNonGameEntries(db);
      assert.equal(removed, 5);

      const remaining = db.prepare('SELECT title FROM games ORDER BY title').all();
      assert.deepEqual(
        remaining.map((r) => r.title),
        ['Crash Bandicoot', 'Delta Force Client', 'Fortnite', 'VALORANT']
      );

      const nwjsTombstone = db.prepare('SELECT title, exe_name FROM deleted_games WHERE title = ?').get('nwjs');
      assert.ok(nwjsTombstone);
      assert.equal(nwjsTombstone.exe_name, null, 'Title-only purge must not blacklist shared nw.exe');
      assert.equal(isLikelyGame('nw.exe', 'D:\\Games\\Omori\\nw.exe', db), true);
    });
  });

  describe('Auto-Register Deduplication', () => {
    it('links exe_name to existing manually-added game matched by steam_id or normalized title without creating duplicates', () => {
      setDiscordDetectableEntries([
        { id: '201', name: 'Cyberpunk 2077', steamId: 1091500, exes: ['cyberpunk2077.exe'] },
      ]);

      // User added game via AddGameModal without picking .exe
      db.prepare(`
        INSERT INTO games (title, steam_id, status, playtime_minutes)
        VALUES ('Cyberpunk 2077™', 1091500, 'playing', 0)
      `).run();

      const tracker = new PlaytimeTracker(db);
      const matched = tracker.autoRegisterNewGame(
        'Cyberpunk2077.exe',
        'D:\\Games\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe'
      );

      assert.ok(matched, 'Should match the existing game');
      assert.equal(matched.exe_name, 'Cyberpunk2077.exe');

      const allRows = db.prepare('SELECT id, title, exe_name, steam_id FROM games').all();
      assert.equal(allRows.length, 1, 'Must not create a duplicate row in DB');
      assert.equal(allRows[0].exe_name, 'Cyberpunk2077.exe');
      assert.equal(allRows[0].steam_id, 1091500);
    });
  });

  describe('Concurrent Multi-Game Parallel Tracking', () => {
    it('tracks multiple open games in parallel across focus switches and accrues independent playtime', () => {
      const g1 = db
        .prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('Game Alpha', 'GameAlpha.exe', 'playing', 0)")
        .run();
      const g2 = db
        .prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('Game Beta', 'GameBeta.exe', 'playing', 0)")
        .run();
      const gameAId = Number(g1.lastInsertRowid);
      const gameBId = Number(g2.lastInsertRowid);

      let fg = { exeName: 'GameAlpha.exe', pid: 1001, exePath: 'D:\\Games\\Alpha\\GameAlpha.exe' };
      let running = [
        { exeName: 'GameAlpha.exe', pid: 1001 },
        { exeName: 'GameBeta.exe', pid: 2002 },
      ];

      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        maxMissingPollsBeforeClose: 2,
        getForegroundProcess: () => fg,
        getRunningProcesses: () => running,
      });

      const stepPolls = (fromIso, minutes, stepSec = 60) => {
        const startMs = new Date(fromIso).getTime();
        const totalSteps = Math.floor((minutes * 60) / stepSec);
        for (let i = 1; i <= totalSteps; i++) {
          tracker.pollOnce(new Date(startMs + i * stepSec * 1000));
        }
      };

      const t0 = new Date('2026-11-20T10:00:00.000Z');
      tracker.pollOnce(t0);
      assert.equal(tracker.activeSessions.size, 2);
      assert.equal(tracker.isGameTracking(gameAId), true);
      assert.equal(tracker.isGameTracking(gameBId), true);

      // Alt-tab to Game Beta for 10 min (polled every 60s < SLEEP_GAP_MS): Game Alpha must stay active
      fg = { exeName: 'GameBeta.exe', pid: 2002, exePath: 'D:\\Games\\Beta\\GameBeta.exe' };
      stepPolls('2026-11-20T10:00:00.000Z', 10);
      assert.equal(tracker.activeSessions.size, 2);

      // Alt-tab to Chrome for 10 min (10:10 -> 10:20): both games stay active while running in background
      fg = { exeName: 'chrome.exe', pid: 3003, exePath: 'C:\\Program Files\\Google\\Chrome\\chrome.exe' };
      stepPolls('2026-11-20T10:10:00.000Z', 10);
      assert.equal(tracker.activeSessions.size, 2);

      // Game Alpha closes at 10:20:05 (missing from running processes for 2 polls)
      running = [{ exeName: 'GameBeta.exe', pid: 2002 }];
      tracker.pollOnce(new Date('2026-11-20T10:20:05.000Z'));
      assert.equal(tracker.activeSessions.size, 2, '1st missing poll keeps Alpha in grace');
      tracker.pollOnce(new Date('2026-11-20T10:20:10.000Z'));
      assert.equal(tracker.isGameTracking(gameAId), false, 'Alpha must close after 2 missing polls');
      assert.equal(tracker.isGameTracking(gameBId), true, 'Beta must continue uninterrupted');

      // Game Beta continues until 10:30:00, then closes
      stepPolls('2026-11-20T10:20:00.000Z', 10);
      running = [];
      tracker.pollOnce(new Date('2026-11-20T10:30:05.000Z'));
      tracker.pollOnce(new Date('2026-11-20T10:30:10.000Z'));
      assert.equal(tracker.activeSessions.size, 0);

      const alphaRow = db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(gameAId);
      const betaRow = db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(gameBId);
      assert.equal(alphaRow.playtime_minutes, 20, 'Alpha ended at its lastPollTime (10:20) -> 20 min');
      assert.equal(betaRow.playtime_minutes, 30, 'Beta ended at its lastPollTime (10:30) -> 30 min');
    });

    it('deduplicates multiple OS processes sharing the same exe name into a single session', () => {
      const g = db
        .prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('MultiProc Game', 'multiproc.exe', 'playing', 0)")
        .run();
      const gameId = Number(g.lastInsertRowid);

      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        getForegroundProcess: () => ({ exeName: 'multiproc.exe', pid: 4001, exePath: null }),
        getRunningProcesses: () => [
          { exeName: 'multiproc.exe', pid: 4001 },
          { exeName: 'multiproc.exe', pid: 4002 },
          { exeName: 'multiproc.exe', pid: 4003 },
        ],
      });

      tracker.pollOnce(new Date('2026-11-20T11:00:00.000Z'));
      assert.equal(tracker.activeSessions.size, 1);
      const rows = db.prepare('SELECT * FROM sessions WHERE game_id = ?').all(gameId);
      assert.equal(rows.length, 1);
    });

    it('orders getStatus().activeGames with the focused game first and lists all concurrent games', () => {
      db.prepare("INSERT INTO games (title, exe_name, status) VALUES ('First Game', 'first.exe', 'playing')").run();
      db.prepare("INSERT INTO games (title, exe_name, status) VALUES ('Second Game', 'second.exe', 'playing')").run();

      let fg = { exeName: 'second.exe', pid: 5002, exePath: null };
      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        getForegroundProcess: () => fg,
        getRunningProcesses: () => [
          { exeName: 'first.exe', pid: 5001 },
          { exeName: 'second.exe', pid: 5002 },
        ],
      });

      tracker.pollOnce(new Date('2026-11-20T12:00:00.000Z'));
      let status = tracker.getStatus();
      assert.equal(status.isTracking, true);
      assert.equal(status.activeGameTitle, 'Second Game');
      assert.equal(status.activeGames.length, 2);
      assert.equal(status.activeGames[0].title, 'Second Game');
      assert.equal(status.activeGames[0].isFocused, true);
      assert.equal(status.activeGames[1].title, 'First Game');
      assert.equal(status.activeGames[1].isFocused, false);

      // Focus shifts to First Game
      fg = { exeName: 'first.exe', pid: 5001, exePath: null };
      tracker.pollOnce(new Date('2026-11-20T12:01:00.000Z'));
      status = tracker.getStatus();
      assert.equal(status.activeGameTitle, 'First Game');
      assert.equal(status.activeGames[0].title, 'First Game');
      assert.equal(status.activeGames[0].isFocused, true);
      assert.equal(status.activeGames[1].title, 'Second Game');
      assert.equal(status.activeGames[1].isFocused, false);
    });

    it('fires onConfirmedPlay at most 1x wall-clock time when multiple games are open simultaneously', () => {
      db.prepare("INSERT INTO games (title, exe_name, status) VALUES ('Shop A', 'shopA.exe', 'playing')").run();
      db.prepare("INSERT INTO games (title, exe_name, status) VALUES ('Shop B', 'shopB.exe', 'playing')").run();

      const confirmedIntervals = [];
      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        getForegroundProcess: () => ({ exeName: 'shopA.exe', pid: 6001, exePath: null }),
        getRunningProcesses: () => [
          { exeName: 'shopA.exe', pid: 6001 },
          { exeName: 'shopB.exe', pid: 6002 },
        ],
      });
      tracker.onConfirmedPlay = (start, end) => confirmedIntervals.push([start, end]);

      const t0 = new Date('2026-11-20T13:00:00.000Z');
      const t1 = new Date('2026-11-20T13:00:05.000Z');
      tracker.pollOnce(t0);
      tracker.pollOnce(t1);

      assert.equal(confirmedIntervals.length, 1, 'Must credit 1x wall-clock interval, not 2x');
      assert.deepEqual(confirmedIntervals[0], [t0.getTime(), t1.getTime()]);
    });

    it('caps and closes all concurrent active sessions at lastPollTime + 30s on sleep wake', () => {
      const r1 = db.prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('Sleep A', 'sleepA.exe', 'playing', 0)").run();
      const r2 = db.prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('Sleep B', 'sleepB.exe', 'playing', 0)").run();
      const idA = Number(r1.lastInsertRowid);
      const idB = Number(r2.lastInsertRowid);

      let running = [
        { exeName: 'sleepA.exe', pid: 7001 },
        { exeName: 'sleepB.exe', pid: 7002 },
      ];
      let fg = { exeName: 'sleepA.exe', pid: 7001, exePath: null };

      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        getForegroundProcess: () => fg,
        getRunningProcesses: () => running,
      });

      for (let m = 0; m <= 5; m++) {
        tracker.pollOnce(new Date(Date.UTC(2026, 10, 20, 14, m, 0)));
      }
      assert.equal(tracker.activeSessions.size, 2);

      // Wake 3 hours later with neither game running
      running = [];
      fg = { exeName: 'explorer.exe', pid: 100, exePath: null };
      tracker.pollOnce(new Date('2026-11-20T17:05:00.000Z'));

      assert.equal(tracker.activeSessions.size, 0);
      assert.equal(db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(idA).playtime_minutes, 6);
      assert.equal(db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(idB).playtime_minutes, 6);
    });

    it('stop() closes all concurrent active sessions and persists playtime for every game', () => {
      const r1 = db.prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('Stop A', 'stopA.exe', 'playing', 0)").run();
      const r2 = db.prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('Stop B', 'stopB.exe', 'playing', 0)").run();
      const idA = Number(r1.lastInsertRowid);
      const idB = Number(r2.lastInsertRowid);

      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        getForegroundProcess: () => ({ exeName: 'stopA.exe', pid: 8001, exePath: null }),
        getRunningProcesses: () => [
          { exeName: 'stopA.exe', pid: 8001 },
          { exeName: 'stopB.exe', pid: 8002 },
        ],
      });

      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
      tracker.pollOnce(tenMinutesAgo);
      assert.equal(tracker.activeSessions.size, 2);

      tracker.stop();
      assert.equal(tracker.activeSessions.size, 0);
      assert.equal(db.prepare('SELECT is_running FROM sessions WHERE game_id = ?').get(idA).is_running, 0);
      assert.equal(db.prepare('SELECT is_running FROM sessions WHERE game_id = ?').get(idB).is_running, 0);
      assert.equal(db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(idA).playtime_minutes, 10);
      assert.equal(db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(idB).playtime_minutes, 10);
    });
  });

  describe('Lobby Client Presence (League of Legends)', () => {
    it('shows League of Legends in getStatus() when LoL is in local DB and only LeagueClientUx.exe runs, without counting playtime', () => {
      const inserted = db
        .prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('League of Legends', 'League of Legends.exe', 'playing', 0)")
        .run();
      const lolId = Number(inserted.lastInsertRowid);

      let startedCount = 0;
      let confirmedCount = 0;
      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        getForegroundProcess: () => ({ exeName: 'LeagueClientUx.exe', pid: 9001, exePath: 'C:\\Riot Games\\League of Legends\\LeagueClientUx.exe' }),
        getRunningProcesses: () => [
          { exeName: 'LeagueClient.exe', pid: 9000 },
          { exeName: 'LeagueClientUx.exe', pid: 9001 },
        ],
      });
      tracker.onSessionStarted = () => { startedCount++; };
      tracker.onConfirmedPlay = () => { confirmedCount++; };

      tracker.pollOnce(new Date('2026-11-20T10:00:00.000Z'));
      tracker.pollOnce(new Date('2026-11-20T10:05:00.000Z'));

      const status = tracker.getStatus();
      assert.equal(status.isTracking, false);
      assert.equal(status.activeGameTitle, 'League of Legends');
      assert.equal(status.activeGames.length, 1);
      assert.equal(status.activeGames[0].gameId, lolId);
      assert.equal(status.activeGames[0].title, 'League of Legends');
      assert.equal(status.activeGames[0].state, 'lobby');
      assert.equal(status.activeGames[0].trackingPlaytime, false);
      assert.equal(tracker.activeSessions.size, 0);
      assert.equal(startedCount, 0);
      assert.equal(confirmedCount, 0);
      assert.equal(db.prepare('SELECT COUNT(*) as c FROM sessions').get().c, 0);
      assert.equal(db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(lolId).playtime_minutes, 0);
    });

    it('reports League of Legends lobby presence (gameId: 0) even when LoL is not in local DB yet, without auto-inserting into games', () => {
      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'LeagueClientUx.exe', pid: 9101, exePath: 'C:\\Riot Games\\League of Legends\\LeagueClientUx.exe' }),
        getRunningProcesses: () => [{ exeName: 'LeagueClientUx.exe', pid: 9101 }],
      });

      tracker.pollOnce(new Date('2026-11-20T10:10:00.000Z'));

      const status = tracker.getStatus();
      assert.equal(status.isTracking, false);
      assert.equal(status.activeGameTitle, 'League of Legends');
      assert.equal(status.activeGames.length, 1);
      assert.equal(status.activeGames[0].gameId, 0);
      assert.equal(status.activeGames[0].title, 'League of Legends');
      assert.equal(status.activeGames[0].state, 'lobby');
      assert.equal(status.activeGames[0].trackingPlaytime, false);
      assert.equal(db.prepare('SELECT COUNT(*) as c FROM games').get().c, 0);
    });

    it('suppresses lobby presence if League of Legends was deleted (in deleted_games)', () => {
      db.prepare("INSERT INTO deleted_games (title, exe_name) VALUES ('League of Legends', 'League of Legends.exe')").run();

      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        getForegroundProcess: () => ({ exeName: 'LeagueClientUx.exe', pid: 9201, exePath: null }),
        getRunningProcesses: () => [{ exeName: 'LeagueClientUx.exe', pid: 9201 }],
      });

      tracker.pollOnce(new Date('2026-11-20T10:20:00.000Z'));

      const status = tracker.getStatus();
      assert.equal(status.isTracking, false);
      assert.equal(status.activeGameTitle, null);
      assert.equal(status.activeGames.length, 0);
    });

    it('transitions cleanly Lobby -> Match (15 min) -> Lobby (0 extra min) -> Empty and fires onActiveGamesChanged once per transition', () => {
      const inserted = db
        .prepare("INSERT INTO games (title, exe_name, status, playtime_minutes) VALUES ('League of Legends', 'League of Legends.exe', 'playing', 0)")
        .run();
      const lolId = Number(inserted.lastInsertRowid);

      let fg = { exeName: 'LeagueClientUx.exe', pid: 9301, exePath: 'C:\\Riot Games\\League of Legends\\LeagueClientUx.exe' };
      let running = [{ exeName: 'LeagueClientUx.exe', pid: 9301 }];

      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        maxMissingPollsBeforeClose: 2,
        getForegroundProcess: () => fg,
        getRunningProcesses: () => running,
      });

      const transitions = [];
      tracker.onActiveGamesChanged = (s) => {
        transitions.push({
          isTracking: s.isTracking,
          activeGames: (s.activeGames || []).map((g) => ({
            gameId: g.gameId,
            title: g.title,
            state: g.state,
            trackingPlaytime: g.trackingPlaytime,
          })),
        });
      };

      // 1) Lobby polls (plus focus toggle to explorer.exe — must NOT fire extra transition)
      tracker.pollOnce(new Date('2026-11-20T11:00:00.000Z'));
      let status = tracker.getStatus();
      assert.equal(status.isTracking, false);
      assert.equal(status.activeGames.length, 1);
      assert.equal(status.activeGames[0].state, 'lobby');
      assert.equal(status.activeGames[0].trackingPlaytime, false);

      fg = { exeName: 'explorer.exe', pid: 100, exePath: null };
      tracker.pollOnce(new Date('2026-11-20T11:01:00.000Z'));
      assert.equal(transitions.length, 1);

      // 2) Match starts: both LeagueClientUx.exe and League of Legends.exe run simultaneously for 15 min
      fg = { exeName: 'League of Legends.exe', pid: 9302, exePath: 'C:\\Riot Games\\League of Legends\\Game\\League of Legends.exe' };
      running = [
        { exeName: 'LeagueClientUx.exe', pid: 9301 },
        { exeName: 'League of Legends.exe', pid: 9302 },
      ];
      for (let m = 0; m <= 15; m++) {
        tracker.pollOnce(new Date(Date.UTC(2026, 10, 20, 11, 5 + m, 0)));
      }
      status = tracker.getStatus();
      assert.equal(status.isTracking, true);
      assert.equal(status.activeGames.length, 1, 'Must deduplicate lobby + match into single entry');
      assert.equal(status.activeGames[0].gameId, lolId);
      assert.equal(status.activeGames[0].state, 'playing');
      assert.equal(status.activeGames[0].trackingPlaytime, true);
      assert.equal(transitions.length, 2);

      // 3) Match ends: League of Legends.exe closes, LeagueClientUx.exe remains
      fg = { exeName: 'LeagueClientUx.exe', pid: 9301, exePath: 'C:\\Riot Games\\League of Legends\\LeagueClientUx.exe' };
      running = [{ exeName: 'LeagueClientUx.exe', pid: 9301 }];
      tracker.pollOnce(new Date('2026-11-20T11:20:05.000Z')); // missing poll 1 (grace)
      assert.equal(tracker.activeSessions.size, 1);
      tracker.pollOnce(new Date('2026-11-20T11:20:10.000Z')); // missing poll 2 -> closes session, reverts to lobby

      status = tracker.getStatus();
      assert.equal(tracker.activeSessions.size, 0);
      assert.equal(status.isTracking, false);
      assert.equal(status.activeGames.length, 1);
      assert.equal(status.activeGames[0].state, 'lobby');
      assert.equal(status.activeGames[0].trackingPlaytime, false);
      assert.equal(db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(lolId).playtime_minutes, 15);
      assert.equal(transitions.length, 3);

      // Stay 10 more minutes in lobby -> playtime must stay 15 min
      tracker.pollOnce(new Date('2026-11-20T11:30:00.000Z'));
      assert.equal(db.prepare('SELECT playtime_minutes FROM games WHERE id = ?').get(lolId).playtime_minutes, 15);
      assert.equal(transitions.length, 3);

      // 4) Client closes completely -> empty
      fg = { exeName: 'explorer.exe', pid: 100, exePath: null };
      running = [];
      tracker.pollOnce(new Date('2026-11-20T11:31:00.000Z'));
      status = tracker.getStatus();
      assert.equal(status.isTracking, false);
      assert.equal(status.activeGameTitle, null);
      assert.equal(status.activeGames.length, 0);
      assert.equal(transitions.length, 4);

      assert.equal(transitions[0].activeGames[0].state, 'lobby');
      assert.equal(transitions[1].activeGames[0].state, 'playing');
      assert.equal(transitions[2].activeGames[0].state, 'lobby');
      assert.deepEqual(transitions[3].activeGames, []);
    });

    it('does NOT trigger League of Legends lobby presence when only RiotClientServices.exe or RiotClientUx.exe is running', () => {
      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: false,
        getForegroundProcess: () => ({ exeName: 'RiotClientUx.exe', pid: 9401, exePath: null }),
        getRunningProcesses: () => [
          { exeName: 'RiotClientServices.exe', pid: 9400 },
          { exeName: 'RiotClientUx.exe', pid: 9401 },
        ],
      });

      tracker.pollOnce(new Date('2026-11-20T12:00:00.000Z'));
      const status = tracker.getStatus();
      assert.equal(status.isTracking, false);
      assert.equal(status.activeGameTitle, null);
      assert.equal(status.activeGames.length, 0);
      assert.equal(tracker.isSystemProcess('LeagueClientUx.exe'), true);
      assert.equal(isLikelyGame('LeagueClientUx.exe', 'C:\\Riot Games\\League of Legends\\LeagueClientUx.exe', db), false);
    });

    it('auto-detects unique Discord Detectable games running in background while ignoring launchers and generic executables', () => {
      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'chrome.exe', pid: 100, exePath: null }),
        getRunningProcesses: () => [
          { exeName: 'chrome.exe', pid: 100 },
          { exeName: 'RiotClientUx.exe', pid: 200 },
          { exeName: 'client.exe', pid: 300 },
          { exeName: 'VALORANT-Win64-Shipping.exe', pid: 400 },
        ],
      });

      tracker.pollOnce(new Date('2026-12-08T06:00:00.000Z'));

      const games = db.prepare('SELECT title, exe_name FROM games').all();
      assert.equal(games.length, 1);
      assert.equal(games[0].title, 'VALORANT');
      assert.equal(games[0].exe_name, 'VALORANT-Win64-Shipping.exe');
      assert.equal(tracker.activeSessions.size, 1);
      assert.equal(tracker.getStatus().activeGameTitle, 'VALORANT');
    });

    it('blocks generic runtimes (java.exe, javaw.exe, node.exe, python.exe) from matching Discord Detectable entries like Illarion', () => {
      setDiscordDetectableEntries([
        { id: '12345', name: 'Illarion', exes: ['java.exe', 'javaw.exe'] },
      ]);

      assert.equal(matchDiscordDetectableGame('java.exe', null, 'Java'), null);
      assert.equal(matchDiscordDetectableGame('javaw.exe', null, 'Javaw'), null);

      for (const exe of [
        'java.exe',
        'javaw.exe',
        'node.exe',
        'python.exe',
        'pythonw.exe',
        'dotnet.exe',
        'wscript.exe',
        'cscript.exe',
      ]) {
        assert.equal(KNOWN_LAUNCHER_OR_CLIENT_REGEX.test(exe), true, `${exe} must match KNOWN_LAUNCHER_OR_CLIENT_REGEX`);
      }

      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'java.exe', pid: 500, exePath: 'C:\\Program Files\\Java\\bin\\java.exe' }),
        getRunningProcesses: () => [
          { exeName: 'java.exe', pid: 500 },
          { exeName: 'javaw.exe', pid: 501 },
          { exeName: 'node.exe', pid: 502 },
          { exeName: 'python.exe', pid: 503 },
        ],
      });

      tracker.pollOnce(new Date('2026-12-08T09:30:00.000Z'));

      assert.equal(db.prepare('SELECT COUNT(*) as c FROM games').get().c, 0);
      assert.equal(tracker.activeSessions.size, 0);
      assert.equal(tracker.getStatus().isTracking, false);
    });

    it('blocks background shell/build tools (sh.exe, ninja.exe, git.exe) from false-matching SUPERHOT/Mini Ninjas while still allowing genuine game folder launches', () => {
      setDiscordDetectableEntries([
        { id: 'superhot-id', name: 'SUPERHOT', steamId: 322500, exes: ['sh.exe'] },
        { id: 'mini-ninjas-id', name: 'Mini Ninjas', steamId: 35000, exes: ['ninja.exe'] },
      ]);

      // Background / bare exe name must NOT match
      assert.equal(matchDiscordDetectableGame('sh.exe', null, 'Sh'), null);
      assert.equal(matchDiscordDetectableGame('ninja.exe', null, 'Ninja'), null);
      assert.equal(matchDiscordDetectableGame('sh.exe', 'C:\\Program Files\\Git\\usr\\bin\\sh.exe', 'Sh'), null);
      assert.equal(matchDiscordDetectableGame('ninja.exe', 'C:\\Tools\\cmake\\ninja.exe', 'Ninja'), null);

      // Genuine game folder launch SHOULD still match via folder context disambiguation
      const realSuperhot = matchDiscordDetectableGame(
        'SH.exe',
        'C:\\SteamLibrary\\steamapps\\common\\SUPERHOT\\SH.exe',
        'Sh',
      );
      assert.equal(realSuperhot?.title, 'SUPERHOT');
      assert.equal(realSuperhot?.confidence, 'disambiguated');

      const realMiniNinjas = matchDiscordDetectableGame(
        'ninja.exe',
        'C:\\Games\\Mini Ninjas\\ninja.exe',
        'Ninja',
      );
      assert.equal(realMiniNinjas?.title, 'Mini Ninjas');
      assert.equal(realMiniNinjas?.confidence, 'disambiguated');

      // Background pollOnce with sh.exe, ninja.exe, git.exe, bash.exe must NOT auto-register
      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'chrome.exe', pid: 100, exePath: null }),
        getRunningProcesses: () => [
          { exeName: 'chrome.exe', pid: 100 },
          { exeName: 'sh.exe', pid: 601 },
          { exeName: 'ninja.exe', pid: 602 },
          { exeName: 'git.exe', pid: 603 },
          { exeName: 'bash.exe', pid: 604 },
        ],
      });

      tracker.pollOnce(new Date('2026-12-08T10:00:00.000Z'));

      assert.equal(db.prepare('SELECT COUNT(*) as c FROM games').get().c, 0);
      assert.equal(tracker.activeSessions.size, 0);
      assert.equal(tracker.getStatus().isTracking, false);
    });

    it('applies and removes admin executable blocks without changing built-in exclusions', () => {
      db.prepare("INSERT INTO games (title, exe_name, status) VALUES ('Tracker Test', 'FooTest.exe', 'playing')").run();
      const proc = { exeName: 'FooTest.exe', pid: 1200, exePath: null };
      const tracker = new PlaytimeTracker(db, {
        getForegroundProcess: () => proc,
        getRunningProcesses: () => [proc],
      });
      tracker.pollOnce();
      assert.equal(tracker.activeSessions.size, 1);
      tracker.setBlockedExecutables(['footest.exe']);
      tracker.pollOnce();
      assert.equal(tracker.activeSessions.size, 0);
      tracker.setBlockedExecutables([]);
      tracker.pollOnce();
      assert.equal(tracker.activeSessions.size, 1);
      assert.equal(tracker.isSystemProcess('chrome.exe'), true);
    });

    it('blocks Intel Local Management Service (LMS.exe) from false-matching Last Man Standing', () => {
      setDiscordDetectableEntries([
        { id: '363411421553360896', name: 'Last Man Standing', steamId: 506540, exes: ['lms.exe'] },
      ]);

      // Bare or system/Intel paths must NOT match
      assert.equal(matchDiscordDetectableGame('LMS.exe', null, 'Lms'), null);
      assert.equal(matchDiscordDetectableGame('LMS.exe', 'C:\\Program Files (x86)\\Intel\\Intel(R) Management Engine Components\\LMS\\LMS.exe', 'Lms'), null);
      assert.equal(matchDiscordDetectableGame('LMS.exe', 'C:\\Windows\\System32\\DriverStore\\FileRepository\\lms.exe', 'Lms'), null);

      // Genuine game folder launch SHOULD still disambiguate
      const genuine = matchDiscordDetectableGame(
        'LMS.exe',
        'C:\\SteamLibrary\\steamapps\\common\\Last Man Standing\\LMS.exe',
        'Lms',
      );
      assert.equal(genuine?.title, 'Last Man Standing');
      assert.equal(genuine?.confidence, 'disambiguated');

      // Tracker treats LMS.exe as ignored system process even if a stale DB row exists
      db.prepare(`
        INSERT INTO games (title, exe_name, exe_path, steam_id, status, playtime_minutes)
        VALUES ('Last Man Standing', 'LMS.exe', NULL, 506540, 'playing', 120)
      `).run();

      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'chrome.exe', pid: 100, exePath: null }),
        getRunningProcesses: () => [
          { exeName: 'chrome.exe', pid: 100 },
          { exeName: 'LMS.exe', pid: 701 },
        ],
      });
      assert.equal(tracker.isSystemProcess('LMS.exe'), true);

      tracker.pollOnce(new Date('2026-12-21T04:00:00.000Z'));
      assert.equal(tracker.activeSessions.size, 0);
      assert.equal(tracker.getStatus().isTracking, false);
    });

    it('skips background Discord Detectable auto-registration when process path is in an ignored directory', () => {
      setDiscordDetectableEntries([
        { id: 'fake-svc', name: 'Some Random Game', steamId: 999999, exes: ['helpertool.exe'] },
      ]);

      const paths = new Map([
        [801, 'C:\\Windows\\System32\\helpertool.exe'],
        [802, 'C:\\Program Files (x86)\\Intel\\SomeDriver\\helpertool.exe'],
      ]);
      const tracker = new PlaytimeTracker(db, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'chrome.exe', pid: 100, exePath: null }),
        getRunningProcesses: () => [
          { exeName: 'chrome.exe', pid: 100 },
          { exeName: 'helpertool.exe', pid: 801 },
          { exeName: 'helpertool.exe', pid: 802 },
        ],
        getProcessPathByPid: (pid) => paths.get(pid) || null,
      });

      tracker.pollOnce(new Date('2026-12-21T04:05:00.000Z'));
      assert.equal(db.prepare('SELECT COUNT(*) as c FROM games').get().c, 0);
      assert.equal(tracker.activeSessions.size, 0);
    });

    it('purges misdetected Last Man Standing (LMS.exe) with empty or ignored path while preserving genuine game path', () => {
      db.prepare(`
        INSERT INTO games (title, exe_name, exe_path, steam_id, status, playtime_minutes)
        VALUES
          ('Last Man Standing', 'LMS.exe', NULL, 506540, 'playing', 400),
          ('Last Man Standing Intel', 'LMS.exe', 'C:\\Program Files (x86)\\Intel\\Intel(R) Management Engine Components\\LMS\\LMS.exe', 506540, 'playing', 200),
          ('Last Man Standing Real', 'LMS.exe', 'D:\\SteamLibrary\\steamapps\\common\\Last Man Standing\\LMS.exe', 506540, 'playing', 50)
      `).run();

      const removed = cleanupNonGameEntries(db);
      assert.equal(removed, 2);

      const remaining = db.prepare('SELECT title FROM games').all();
      assert.deepEqual(remaining.map((r) => r.title), ['Last Man Standing Real']);

      const tombstone = db.prepare('SELECT title, exe_name FROM deleted_games WHERE title = ?').get('Last Man Standing');
      assert.ok(tombstone);
      assert.equal(tombstone.exe_name, 'LMS.exe');
    });
  });

  describe('Auto-Pause (>=14 days idle) & Auto-Resume on Play', () => {
    let realDb;

    beforeEach(() => {
      realDb = initDb(':memory:');
    });

    afterEach(() => {
      closeDb();
    });

    it('autoPauseInactiveGames transitions idle >=14d playing games to paused while respecting active, recent manual, and non-playing games', () => {
      const nowMs = Date.parse('2026-12-08T10:00:00Z');
      // 1) Idle 20 days -> should auto-pause
      realDb.prepare(`
        INSERT INTO games (title, exe_name, status, playtime_minutes, last_played_at)
        VALUES ('Idle Online Game', 'valorant.exe', 'playing', 1500, '2026-11-18T10:00:00Z')
      `).run();
      // 2) Idle 10 days (<14d) -> stays playing
      realDb.prepare(`
        INSERT INTO games (title, exe_name, status, playtime_minutes, last_played_at)
        VALUES ('Recent Game', 'recent.exe', 'playing', 900, '2026-11-28T10:00:00Z')
      `).run();
      // 3) Idle 20 days but currently active -> stays playing
      const activeRes = realDb.prepare(`
        INSERT INTO games (title, exe_name, status, playtime_minutes, last_played_at)
        VALUES ('Running Idle Game', 'running.exe', 'playing', 900, '2026-11-18T10:00:00Z')
      `).run();
      // 4) Idle 20 days but manually set to playing 2 days ago -> stays playing
      realDb.prepare(`
        INSERT INTO games (title, exe_name, status, playtime_minutes, last_played_at, manual_status_at)
        VALUES ('Manual Playing Game', 'manual.exe', 'playing', 900, '2026-11-18T10:00:00Z', '2026-12-06T10:00:00Z')
      `).run();
      // 5) Completed / no date -> untouched
      realDb.prepare(`
        INSERT INTO games (title, exe_name, status, playtime_minutes, last_played_at)
        VALUES ('Completed Game', 'done.exe', 'completed', 2000, '2026-10-01T10:00:00Z'),
               ('No Date Playing', 'nodate.exe', 'playing', 100, NULL)
      `).run();

      const paused = autoPauseInactiveGames(realDb, {
        nowMs,
        activeGameIds: new Set([Number(activeRes.lastInsertRowid)]),
      });

      assert.deepEqual(paused.map((g) => g.title), ['Idle Online Game']);
      const rows = Object.fromEntries(
        realDb.prepare('SELECT title, status FROM games').all().map((r) => [r.title, r.status]),
      );
      assert.equal(rows['Idle Online Game'], 'paused');
      assert.equal(rows['Recent Game'], 'playing');
      assert.equal(rows['Running Idle Game'], 'playing');
      assert.equal(rows['Manual Playing Game'], 'playing');
      assert.equal(rows['Completed Game'], 'completed');
      assert.equal(rows['No Date Playing'], 'playing');
    });

    it('PlaytimeTracker auto-resumes paused and dropped games to playing on launch, while keeping completed games completed', () => {
      realDb.prepare(`
        INSERT INTO games (title, exe_name, status, playtime_minutes, manual_status_at)
        VALUES ('Paused Shooter', 'paused_shooter.exe', 'paused', 500, '2026-12-01T00:00:00Z'),
               ('Dropped RPG', 'dropped_rpg.exe', 'dropped', 300, '2026-12-01T00:00:00Z'),
               ('Completed Story', 'completed_story.exe', 'completed', 1200, '2026-12-01T00:00:00Z')
      `).run();

      let currentExe = 'paused_shooter.exe';
      let currentPid = 1001;
      const tracker = new PlaytimeTracker(realDb, {
        autoDetectNewGames: false,
        getForegroundProcess: () => ({ exeName: currentExe, pid: currentPid, exePath: null }),
        getRunningProcesses: () => [{ exeName: currentExe, pid: currentPid }],
      });

      tracker.pollOnce(new Date('2026-12-08T10:00:00Z'));

      currentExe = 'dropped_rpg.exe';
      currentPid = 1002;
      tracker.pollOnce(new Date('2026-12-08T10:01:00Z'));

      currentExe = 'completed_story.exe';
      currentPid = 1003;
      tracker.pollOnce(new Date('2026-12-08T10:02:00Z'));

      const byTitle = Object.fromEntries(
        realDb.prepare('SELECT title, status, manual_status_at FROM games').all().map((r) => [r.title, r]),
      );
      assert.equal(byTitle['Paused Shooter'].status, 'playing');
      assert.equal(byTitle['Paused Shooter'].manual_status_at, null);
      assert.equal(byTitle['Dropped RPG'].status, 'playing');
      assert.equal(byTitle['Dropped RPG'].manual_status_at, null);
      assert.equal(byTitle['Completed Story'].status, 'completed');
    });

    it('ignores browser.exe and coccoc.exe even if bound to an existing game', () => {
      realDb.prepare(`
        INSERT INTO games (title, exe_name, status, playtime_minutes)
        VALUES ('LEGO Batman', 'browser.exe', 'playing', 100)
      `).run();

      const tracker = new PlaytimeTracker(realDb, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({
          exeName: 'browser.exe',
          pid: 4242,
          exePath: 'C:\\Program Files\\CocCoc\\Browser\\Application\\browser.exe',
        }),
        getRunningProcesses: () => [
          { exeName: 'browser.exe', pid: 4242 },
          { exeName: 'coccoc.exe', pid: 4243 },
        ],
      });

      assert.equal(tracker.isSystemProcess('browser.exe'), true);
      assert.equal(tracker.isSystemProcess('coccoc.exe'), true);
      tracker.pollOnce(new Date('2026-12-11T10:00:00Z'));
      assert.equal(tracker.getStatus().activeGames.length, 0);
    });

    it('does not match subpath-scoped Discord Detectable rules when exePath is null', () => {
      setDiscordDetectableEntries([
        { id: '1124354919646900418', name: 'Assemble With Care', steamId: 1202900, exes: ['assemble with care/awc.exe'] },
      ]);

      assert.equal(matchDiscordDetectableGame('awc.exe', null), null);
      assert.equal(
        matchDiscordDetectableGame('awc.exe', 'C:\\Games\\Assemble With Care\\awc.exe')?.title,
        'Assemble With Care'
      );
    });

    it('detectSteamAppManifestFromExe and detectSteamAppIdFromExe read steamapps/appmanifest_*.acf', () => {
      const steamAppsDir = path.join(tempDir, 'steamapps');
      const gameDir = path.join(steamAppsDir, 'common', 'TaskbarHero');
      fs.mkdirSync(gameDir, { recursive: true });
      const exePath = path.join(gameDir, 'TaskBarHero.exe');
      fs.writeFileSync(exePath, '');
      fs.writeFileSync(
        path.join(steamAppsDir, 'appmanifest_3678970.acf'),
        `"AppState"\n{\n\t"appid"\t\t"3678970"\n\t"name"\t\t"TBH: Task Bar Hero"\n\t"installdir"\t\t"TaskbarHero"\n}\n`
      );

      const manifest = detectSteamAppManifestFromExe(exePath);
      assert.deepEqual(manifest, { appId: 3678970, name: 'TBH: Task Bar Hero' });
      assert.equal(detectSteamAppIdFromExe(exePath), 3678970);
    });

    it('links background Steam game via appmanifest_*.acf to existing row without splitting playtime', () => {
      const steamAppsDir = path.join(tempDir, 'steamapps');
      const gameDir = path.join(steamAppsDir, 'common', 'TaskbarHero');
      fs.mkdirSync(gameDir, { recursive: true });
      const exePath = path.join(gameDir, 'TaskBarHero.exe');
      fs.writeFileSync(exePath, '');
      fs.writeFileSync(
        path.join(steamAppsDir, 'appmanifest_3678970.acf'),
        `"AppState"\n{\n\t"appid"\t\t"3678970"\n\t"name"\t\t"TBH: Task Bar Hero"\n\t"installdir"\t\t"TaskbarHero"\n}\n`
      );

      realDb.prepare(`
        INSERT INTO games (title, exe_name, steam_id, status, playtime_minutes)
        VALUES ('TBH: Task Bar Hero', NULL, 3678970, 'dropped', 117996)
      `).run();

      const tracker = new PlaytimeTracker(realDb, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'notepad.exe', pid: 100, exePath: null }),
        getRunningProcesses: () => [{ exeName: 'TaskBarHero.exe', pid: 21720 }],
        getProcessPathByPid: (pid) => (pid === 21720 ? exePath : null),
      });

      tracker.pollOnce(new Date('2026-12-25T10:00:00Z'));

      const rows = realDb.prepare('SELECT title, exe_name, steam_id, status, playtime_minutes FROM games').all();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].title, 'TBH: Task Bar Hero');
      assert.equal(rows[0].exe_name, 'TaskBarHero.exe');
      assert.equal(rows[0].steam_id, 3678970);
      assert.equal(rows[0].status, 'playing');
      assert.equal(rows[0].playtime_minutes, 117996);
      assert.equal(tracker.getStatus().isTracking, true);
      assert.equal(tracker.getStatus().activeGameTitle, 'TBH: Task Bar Hero');
    });

    it('links re-added game and clears stale deleted_games tombstone', () => {
      const steamAppsDir = path.join(tempDir, 'steamapps');
      const gameDir = path.join(steamAppsDir, 'common', 'TaskbarHero');
      fs.mkdirSync(gameDir, { recursive: true });
      const exePath = path.join(gameDir, 'TaskBarHero.exe');
      fs.writeFileSync(exePath, '');
      fs.writeFileSync(
        path.join(steamAppsDir, 'appmanifest_3678970.acf'),
        `"AppState"\n{\n\t"appid"\t\t"3678970"\n\t"name"\t\t"TBH: Task Bar Hero"\n\t"installdir"\t\t"TaskbarHero"\n}\n`
      );

      realDb.prepare(`
        INSERT INTO games (title, exe_name, steam_id, status, playtime_minutes)
        VALUES ('TBH: Task Bar Hero', NULL, 3678970, 'playing', 0)
      `).run();
      realDb.prepare(`
        INSERT INTO deleted_games (title, exe_name, steam_id, game_key)
        VALUES ('TBH: Task Bar Hero', 'TaskBarHero.exe', 3678970, '3678970')
      `).run();

      const tracker = new PlaytimeTracker(realDb, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'notepad.exe', pid: 100, exePath: null }),
        getRunningProcesses: () => [{ exeName: 'TaskBarHero.exe', pid: 21720 }],
        getProcessPathByPid: (pid) => (pid === 21720 ? exePath : null),
      });

      tracker.pollOnce(new Date('2026-12-25T10:00:00Z'));

      const game = realDb.prepare('SELECT exe_name, steam_id FROM games WHERE title = ?').get('TBH: Task Bar Hero');
      assert.equal(game.exe_name, 'TaskBarHero.exe');
      assert.equal(game.steam_id, 3678970);
      assert.equal(realDb.prepare('SELECT COUNT(*) AS c FROM deleted_games').get().c, 0);
      assert.equal(tracker.getStatus().isTracking, true);
    });

    it('still blocks auto-registering a Steam game that is only in deleted_games', () => {
      const steamAppsDir = path.join(tempDir, 'steamapps');
      const gameDir = path.join(steamAppsDir, 'common', 'TaskbarHero');
      fs.mkdirSync(gameDir, { recursive: true });
      const exePath = path.join(gameDir, 'TaskBarHero.exe');
      fs.writeFileSync(exePath, '');
      fs.writeFileSync(
        path.join(steamAppsDir, 'appmanifest_3678970.acf'),
        `"AppState"\n{\n\t"appid"\t\t"3678970"\n\t"name"\t\t"TBH: Task Bar Hero"\n\t"installdir"\t\t"TaskbarHero"\n}\n`
      );

      realDb.prepare(`
        INSERT INTO deleted_games (title, exe_name, steam_id, game_key)
        VALUES ('TBH: Task Bar Hero', 'TaskBarHero.exe', 3678970, '3678970')
      `).run();

      const tracker = new PlaytimeTracker(realDb, {
        autoDetectNewGames: true,
        getForegroundProcess: () => ({ exeName: 'TaskBarHero.exe', pid: 21720, exePath }),
        getRunningProcesses: () => [{ exeName: 'TaskBarHero.exe', pid: 21720 }],
        getProcessPathByPid: (pid) => (pid === 21720 ? exePath : null),
      });

      tracker.pollOnce(new Date('2026-12-25T10:00:00Z'));

      assert.equal(realDb.prepare('SELECT COUNT(*) AS c FROM games').get().c, 0);
      assert.equal(realDb.prepare('SELECT COUNT(*) AS c FROM deleted_games').get().c, 1);
      assert.equal(tracker.getStatus().isTracking, false);
    });

    it('createGame clears matching deleted_games tombstone', () => {
      realDb.prepare(`
        INSERT INTO deleted_games (title, exe_name, steam_id, game_key)
        VALUES ('TBH: Task Bar Hero', 'TaskBarHero.exe', 3678970, '3678970')
      `).run();

      const created = createGame({
        title: 'TBH: Task Bar Hero',
        steam_id: 3678970,
        status: 'playing',
      });

      assert.equal(created.title, 'TBH: Task Bar Hero');
      assert.equal(realDb.prepare('SELECT COUNT(*) AS c FROM deleted_games').get().c, 0);
    });
  });
});
