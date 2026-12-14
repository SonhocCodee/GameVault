import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { copyDbWithSidecars, discoverGameVaultDbFiles } from '../scripts/dry-run-scan.mjs';

const execFileAsync = promisify(execFile);
const DRY_RUN_SCRIPT_PATH = path.resolve(import.meta.dirname, '..', 'scripts', 'dry-run-scan.mjs');

describe('Dry-Run Scan DB Discovery & Read-Only Isolation', () => {
  let rootDir;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-dryrun-test-'));
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  test('discoverGameVaultDbFiles finds gamevault.db and gamevault.account.<hash>.db directly in game-vault dir while ignoring backups, sidecars, accounts/, and unrelated DBs', () => {
    assert.deepEqual(discoverGameVaultDbFiles(path.join(rootDir, 'missing-dir')), []);

    const gvDir = path.join(rootDir, 'game-vault');
    fs.mkdirSync(gvDir, { recursive: true });
    assert.deepEqual(discoverGameVaultDbFiles(gvDir), []);

    // Valid target DBs
    fs.writeFileSync(path.join(gvDir, 'gamevault.db'), '');
    fs.writeFileSync(path.join(gvDir, 'gamevault.account.abcdef0123456789.db'), '');
    fs.writeFileSync(path.join(gvDir, 'gamevault.account.user_1-hash.db'), '');

    // Sidecars, backups, unrelated Electron/Chromium SQLite files
    fs.writeFileSync(path.join(gvDir, 'gamevault.db-wal'), '');
    fs.writeFileSync(path.join(gvDir, 'gamevault.db-shm'), '');
    fs.writeFileSync(path.join(gvDir, 'gamevault.account.abcdef0123456789.db-wal'), '');
    fs.writeFileSync(path.join(gvDir, 'gamevault.account.abcdef0123456789.db-shm'), '');
    fs.writeFileSync(path.join(gvDir, 'gamevault.db.bak'), '');
    fs.writeFileSync(path.join(gvDir, 'gamevault.account.abcdef0123456789.db.bak-2026'), '');
    fs.writeFileSync(path.join(gvDir, 'gamevault_backup_20260101.db'), '');
    fs.writeFileSync(path.join(gvDir, 'declarative_performance_observer.db'), '');
    fs.writeFileSync(path.join(gvDir, 'Cookies.db'), '');

    // Legacy/unrelated accounts/ directory must be ignored
    fs.mkdirSync(path.join(gvDir, 'accounts'), { recursive: true });
    fs.writeFileSync(path.join(gvDir, 'accounts', 'gamevault.db'), '');
    fs.writeFileSync(path.join(gvDir, 'accounts', 'legacy.db'), '');

    assert.deepEqual(discoverGameVaultDbFiles(gvDir), [
      'gamevault.db',
      'gamevault.account.abcdef0123456789.db',
      'gamevault.account.user_1-hash.db',
    ]);
  });

  test('copyDbWithSidecars copies .db + -wal + -shm sidecars, preserves WAL-committed rows, and leaves source files untouched', () => {
    const srcDir = path.join(rootDir, 'src');
    const destDir = path.join(rootDir, 'dest', 'nested');
    fs.mkdirSync(srcDir, { recursive: true });

    // 1. DB without sidecars
    const plainDbPath = path.join(srcDir, 'gamevault.account.plain123.db');
    const plainDb = new DatabaseSync(plainDbPath);
    plainDb.exec('CREATE TABLE games (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO games (title) VALUES (\'Hades II\');');
    plainDb.close();

    const copiedPlainPath = copyDbWithSidecars(plainDbPath, destDir);
    assert.equal(copiedPlainPath, path.join(destDir, 'gamevault.account.plain123.db'));
    assert.equal(fs.existsSync(copiedPlainPath), true);
    assert.equal(fs.existsSync(`${copiedPlainPath}-wal`), false);
    assert.equal(fs.existsSync(`${copiedPlainPath}-shm`), false);

    // 2. WAL-mode DB with uncheckpointed rows living in -wal
    const walDbPath = path.join(srcDir, 'gamevault.db');
    const walDb = new DatabaseSync(walDbPath);
    walDb.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA wal_autocheckpoint = 0;
      CREATE TABLE games (id INTEGER PRIMARY KEY, title TEXT);
      INSERT INTO games (title) VALUES ('BaseGame');
    `);
    walDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    walDb.exec(`INSERT INTO games (title) VALUES ('WalOnlyGame');`);

    const srcWalPath = `${walDbPath}-wal`;
    const srcShmPath = `${walDbPath}-shm`;
    assert.equal(fs.existsSync(srcWalPath), true);
    assert.ok(fs.statSync(srcWalPath).size > 0, 'WAL sidecar should contain uncommitted checkpoint frames');

    const snapshot = [walDbPath, srcWalPath, srcShmPath]
      .filter((p) => fs.existsSync(p))
      .map((p) => ({
        path: p,
        mtimeMs: fs.statSync(p).mtimeMs,
        size: fs.statSync(p).size,
        bytes: fs.readFileSync(p),
      }));

    const walDestDir = path.join(rootDir, 'wal-dest');
    const copiedWalDbPath = copyDbWithSidecars(walDbPath, walDestDir);
    assert.equal(fs.existsSync(copiedWalDbPath), true);
    assert.equal(fs.existsSync(`${copiedWalDbPath}-wal`), true);

    // Source files must remain byte-for-byte and mtime/size untouched
    for (const item of snapshot) {
      const afterStat = fs.statSync(item.path);
      assert.equal(afterStat.size, item.size);
      assert.equal(afterStat.mtimeMs, item.mtimeMs);
      assert.deepEqual(fs.readFileSync(item.path), item.bytes);
    }

    walDb.close();

    // Opening the isolated copy must recover the WAL-only row
    const copiedConn = new DatabaseSync(copiedWalDbPath);
    try {
      const titles = copiedConn.prepare('SELECT title FROM games ORDER BY id').all().map((r) => r.title);
      assert.deepEqual(titles, ['BaseGame', 'WalOnlyGame']);
    } finally {
      copiedConn.close();
    }
  });

  test('CLI handles empty/no-games-table DBs cleanly without crashing, modifying source DBs, or reporting missing accounts dir', async () => {
    const fakeProfile = path.join(rootDir, 'Profile');
    const fakeAppData = path.join(fakeProfile, 'AppData', 'Roaming');
    const fakeLocalAppData = path.join(fakeProfile, 'AppData', 'Local');
    const gvDir = path.join(fakeAppData, 'game-vault');
    fs.mkdirSync(fakeLocalAppData, { recursive: true });
    fs.mkdirSync(gvDir, { recursive: true });

    // Pre-populate discord cache so CLI stays completely offline and deterministic
    fs.writeFileSync(
      path.join(gvDir, 'discord-detectable-cache.json'),
      JSON.stringify({ version: 1, updatedAt: Date.now(), entries: [] })
    );

    const cliEnv = {
      ...process.env,
      APPDATA: fakeAppData,
      LOCALAPPDATA: fakeLocalAppData,
      USERPROFILE: fakeProfile,
      HOME: fakeProfile,
      PROGRAMDATA: path.join(rootDir, 'ProgramData'),
      OneDrive: '',
      OneDriveConsumer: '',
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    };

    // 1. Empty game-vault directory (no DB files)
    const emptyRun = await execFileAsync(process.execPath, [DRY_RUN_SCRIPT_PATH], {
      env: cliEnv,
      timeout: 30000,
    });
    const emptyOutput = `${emptyRun.stdout}\n${emptyRun.stderr}`;
    assert.doesNotMatch(emptyOutput, /game-vault[\\/]accounts/i);
    assert.doesNotMatch(emptyOutput, /No existing account DB found/i);
    assert.match(emptyRun.stdout, /No existing GameVault DB found in %APPDATA%\\game-vault/i);

    // 2. DB without a games table + valid empty account DB
    const noGamesDbPath = path.join(gvDir, 'gamevault.db');
    const noGamesDb = new DatabaseSync(noGamesDbPath);
    noGamesDb.exec('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);');
    noGamesDb.close();

    const accountDbPath = path.join(gvDir, 'gamevault.account.deadbeef01.db');
    const accountDb = new DatabaseSync(accountDbPath);
    accountDb.exec(`
      CREATE TABLE games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        exe_name TEXT,
        exe_path TEXT,
        steam_id INTEGER DEFAULT -1,
        playtime_minutes INTEGER DEFAULT 0,
        last_played_at TEXT
      );
      CREATE TABLE deleted_games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT UNIQUE,
        exe_name TEXT,
        steam_id INTEGER,
        game_key TEXT
      );
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO app_settings (key, value) VALUES ('library_account_uid', 'test-uid');
    `);
    accountDb.close();

    const beforeSnapshots = [noGamesDbPath, accountDbPath].map((p) => ({
      path: p,
      size: fs.statSync(p).size,
      mtimeMs: fs.statSync(p).mtimeMs,
      bytes: fs.readFileSync(p),
    }));

    const dbRun = await execFileAsync(process.execPath, [DRY_RUN_SCRIPT_PATH], {
      env: cliEnv,
      timeout: 30000,
    });
    const dbOutput = `${dbRun.stdout}\n${dbRun.stderr}`;
    assert.doesNotMatch(dbOutput, /game-vault[\\/]accounts/i);
    assert.doesNotMatch(dbOutput, /No existing account DB found/i);
    assert.match(dbRun.stdout, /gamevault\.db.*no games table/i);
    assert.match(dbRun.stdout, /gamevault\.account\.deadbeef01\.db/);

    for (const snap of beforeSnapshots) {
      const afterStat = fs.statSync(snap.path);
      assert.equal(afterStat.size, snap.size);
      assert.equal(afterStat.mtimeMs, snap.mtimeMs);
      assert.deepEqual(fs.readFileSync(snap.path), snap.bytes);
    }

    // 3. Partial DB having `games` table WITHOUT `app_settings` table alongside valid `gamevault.account.abc123.db`
    fs.rmSync(noGamesDbPath, { force: true });
    fs.rmSync(accountDbPath, { force: true });

    const partialDbPath = path.join(gvDir, 'gamevault.db');
    const partialDb = new DatabaseSync(partialDbPath);
    partialDb.exec('CREATE TABLE games (id INTEGER PRIMARY KEY, title TEXT);');
    partialDb.close();

    const validAccountDbPath = path.join(gvDir, 'gamevault.account.abc123.db');
    const validAccountDb = new DatabaseSync(validAccountDbPath);
    validAccountDb.exec(`
      CREATE TABLE games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        exe_name TEXT,
        exe_path TEXT,
        steam_id INTEGER DEFAULT -1,
        playtime_minutes INTEGER DEFAULT 0,
        last_played_at TEXT
      );
      CREATE TABLE deleted_games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT UNIQUE,
        exe_name TEXT,
        steam_id INTEGER,
        game_key TEXT
      );
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO app_settings (key, value) VALUES ('library_account_uid', 'abc-uid');
    `);
    validAccountDb.close();

    const partialRun = await execFileAsync(process.execPath, [DRY_RUN_SCRIPT_PATH], {
      env: cliEnv,
      timeout: 30000,
    });
    const partialOutput = `${partialRun.stdout}\n${partialRun.stderr}`;
    assert.doesNotMatch(partialOutput, /game-vault[\\/]accounts/i);
    assert.match(partialRun.stdout, /gamevault\.db.*skipped: no app_settings table/i);
    assert.match(partialRun.stdout, /--- Preview vs DB copy \(gamevault\.account\.abc123\.db, existingGames=0\)/);
  });
});
