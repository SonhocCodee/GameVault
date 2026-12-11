import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDb, createGame, deleteGame, getDb, getGames, initDb } from '../src/main/db.ts';
import { openAccountLibrary } from '../src/main/account-library.ts';
import {
  importScannedCandidates,
  mergeScannedCandidates,
  parseVdfText,
  previewLocalGames,
  scanAmdInstalledGames,
  scanAndImportLocalGames,
  scanEpicGames,
  scanGogGames,
  scanRiotGames,
  scanSaveFolderGames,
  scanSteamGames,
  scanWindowsGameConfigStore,
  scanXboxGames,
} from '../src/main/local-game-scanner.ts';
import {
  clearDiscordDetectableIndex,
  setDiscordDetectableEntries,
} from '../src/main/discord-detectable.ts';
import {
  capturePostUpdateScanPrompt,
  shouldPromptScanPostUpdate,
} from '../src/renderer/scan-prompt.ts';

describe('Local PC Game & Playtime Scanner', () => {
  let rootDir;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-local-scan-'));
  });

  afterEach(() => {
    clearDiscordDetectableIndex();
    closeDb();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  test('parseVdfText parses nested Steam libraryfolders and localconfig cleanly', () => {
    const sample = `
      // comment
      "libraryfolders"
      {
        "0"
        {
          "path" "C:\\\\Program Files (x86)\\\\Steam"
        }
        "1"
        {
          "path" "D:\\\\SteamLibrary"
        }
      }
    `;
    const parsed = parseVdfText(sample);
    assert.equal(parsed.libraryfolders['0'].path, 'C:\\Program Files (x86)\\Steam');
    assert.equal(parsed.libraryfolders['1'].path, 'D:\\SteamLibrary');
  });

  test('scanSteamGames reads multi-library ACF manifests, skips redistributables, and reads localconfig Playtime', async () => {
    const steamRoot = path.join(rootDir, 'Steam');
    const secondLib = path.join(rootDir, 'SteamLib2');
    fs.mkdirSync(path.join(steamRoot, 'steamapps', 'common', 'Steamworks Shared'), { recursive: true });
    fs.mkdirSync(path.join(secondLib, 'steamapps', 'common', 'Elden Ring', 'Game'), { recursive: true });
    fs.writeFileSync(
      path.join(secondLib, 'steamapps', 'common', 'Elden Ring', 'Game', 'eldenring.exe'),
      'MZ'
    );
    fs.mkdirSync(path.join(steamRoot, 'userdata', '12345', 'config'), { recursive: true });

    fs.writeFileSync(
      path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders" { "0" { "path" "${steamRoot.replace(/\\/g, '\\\\')}" } "1" { "path" "${secondLib.replace(/\\/g, '\\\\')}" } }`
    );
    fs.writeFileSync(
      path.join(steamRoot, 'steamapps', 'appmanifest_228980.acf'),
      `"AppState" { "appid" "228980" "name" "Steamworks Common Redistributables" "installdir" "Steamworks Shared" }`
    );
    fs.writeFileSync(
      path.join(secondLib, 'steamapps', 'appmanifest_1245620.acf'),
      `"AppState" { "appid" "1245620" "name" "ELDEN RING" "installdir" "Elden Ring" }`
    );
    fs.writeFileSync(
      path.join(steamRoot, 'userdata', '12345', 'config', 'localconfig.vdf'),
      `"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" { "1245620" { "Playtime" "320" "LastPlayed" "1764000000" } } } } } }`
    );

    const games = await scanSteamGames({ steamRoot });
    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'ELDEN RING');
    assert.equal(games[0].steamId, 1245620);
    assert.equal(games[0].exeName, 'eldenring.exe');
    assert.equal(games[0].playtimeMinutes, 320);
    assert.ok(games[0].lastPlayedAt && games[0].lastPlayedAt.startsWith('2025-11-'));
  });

  test('scanEpicGames reads completed .item manifests and skips incomplete / UE tools', () => {
    const manifestsDir = path.join(rootDir, 'EpicManifests');
    const gameDir = path.join(rootDir, 'AlanWake2');
    fs.mkdirSync(manifestsDir, { recursive: true });
    fs.mkdirSync(gameDir, { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'AlanWake2.exe'), 'MZ');

    fs.writeFileSync(
      path.join(manifestsDir, 'aw2.item'),
      JSON.stringify({
        DisplayName: 'Alan Wake 2',
        InstallLocation: gameDir,
        LaunchExecutable: 'AlanWake2.exe',
        AppName: 'AlanWake2',
        bIsIncompleteInstall: false,
      })
    );
    fs.writeFileSync(
      path.join(manifestsDir, 'ue5.item'),
      JSON.stringify({
        DisplayName: 'Unreal Engine 5.4',
        InstallLocation: gameDir,
        LaunchExecutable: 'AlanWake2.exe',
        AppName: 'UE_5.4',
        bIsIncompleteInstall: false,
      })
    );
    fs.writeFileSync(
      path.join(manifestsDir, 'partial.item'),
      JSON.stringify({
        DisplayName: 'Incomplete Game',
        InstallLocation: gameDir,
        LaunchExecutable: 'AlanWake2.exe',
        AppName: 'Partial',
        bIsIncompleteInstall: true,
      })
    );

    const games = scanEpicGames({ epicManifestsDir: manifestsDir });
    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'Alan Wake 2');
    assert.equal(games[0].exeName, 'AlanWake2.exe');
  });

  test('scanGogGames reads galaxy-2.0.db installed games and GameTimes', () => {
    const gogDbPath = path.join(rootDir, 'galaxy-2.0.db');
    const gameDir = path.join(rootDir, 'Cyberpunk2077');
    fs.mkdirSync(path.join(gameDir, 'bin', 'x64'), { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'bin', 'x64', 'Cyberpunk2077.exe'), 'MZ');

    const gog = new DatabaseSync(gogDbPath);
    gog.exec(`
      CREATE TABLE InstalledBaseProducts(productId INTEGER, installationPath TEXT);
      CREATE TABLE LimitedDetails(productId INTEGER, title TEXT);
      CREATE TABLE PlayTasks(id INTEGER, gameReleaseKey TEXT, isPrimary INTEGER);
      CREATE TABLE PlayTaskLaunchParameters(playTaskId INTEGER, executablePath TEXT);
      CREATE TABLE GameTimes(releaseKey TEXT, minutesInGame INTEGER);
      INSERT INTO InstalledBaseProducts VALUES (1423049311, '${gameDir.replace(/\\/g, '\\\\')}');
      INSERT INTO LimitedDetails VALUES (1423049311, 'Cyberpunk 2077');
      INSERT INTO PlayTasks VALUES (1, 'gog_1423049311', 1);
      INSERT INTO PlayTaskLaunchParameters VALUES (1, 'bin/x64/Cyberpunk2077.exe');
      INSERT INTO GameTimes VALUES ('gog_1423049311', 540);
    `);
    gog.close();

    const games = scanGogGames({ gogDbPath });
    assert.equal(games.length, 1);
    assert.equal(games[0].title, 'Cyberpunk 2077');
    assert.equal(games[0].exeName, 'Cyberpunk2077.exe');
    assert.equal(games[0].playtimeMinutes, 540);
  });

  test('scanRiotGames, scanXboxGames, and scanAmdInstalledGames detect games accurately', () => {
    const riotDir = path.join(rootDir, 'Riot Games', 'VALORANT', 'live', 'ShooterGame', 'Binaries', 'Win64');
    fs.mkdirSync(riotDir, { recursive: true });
    fs.writeFileSync(path.join(riotDir, 'VALORANT-Win64-Shipping.exe'), 'MZ');
    const riotJson = path.join(rootDir, 'RiotClientInstalls.json');
    fs.writeFileSync(
      riotJson,
      JSON.stringify({
        associated_client: {
          [path.join(rootDir, 'Riot Games', 'VALORANT', 'live')]: 'C:/Riot Games/Riot Client/RiotClientServices.exe',
          'C:/Riot Games/Riot Client/': 'C:/Riot Games/Riot Client/RiotClientServices.exe',
        },
      })
    );
    const riotGames = scanRiotGames({ riotInstallsPath: riotJson });
    assert.equal(riotGames.length, 1);
    assert.equal(riotGames[0].title, 'VALORANT');
    assert.equal(riotGames[0].exeName, 'VALORANT-Win64-Shipping.exe');

    const xboxRoot = path.join(rootDir, 'XboxGames');
    const xboxContent = path.join(xboxRoot, 'Forza Horizon 5', 'Content');
    fs.mkdirSync(xboxContent, { recursive: true });
    fs.writeFileSync(path.join(xboxContent, 'ForzaHorizon5.exe'), 'MZ');
    fs.writeFileSync(
      path.join(xboxContent, 'MicrosoftGame.Config'),
      '<Game><Identity Name="Forza"/><ShellVisuals DefaultDisplayName="ms-resource:Title"/><ExecutableList><Executable Name="ForzaHorizon5.exe"/></ExecutableList></Game>'
    );
    const xboxGames = scanXboxGames({ xboxDirs: [xboxRoot] });
    assert.equal(xboxGames.length, 1);
    assert.equal(xboxGames[0].title, 'Forza Horizon 5');
    assert.equal(xboxGames[0].exeName, 'ForzaHorizon5.exe');

    const amdDir = path.join(rootDir, 'AMD');
    fs.mkdirSync(amdDir, { recursive: true });
    const amdDbPath = path.join(amdDir, 'RGStats.db');
    const amdDb = new DatabaseSync(amdDbPath);
    amdDb.exec(`
      CREATE TABLE InstalledGames(GameID INTEGER, Title TEXT, ExePath TEXT, SteamID INTEGER, PlayTotal INTEGER);
      INSERT INTO InstalledGames VALUES
        (1, 'Hades II', 'D:\\Games\\Hades II\\Hades2.exe', 1145350, 95),
        (2, 'Ollama', 'C:\\Users\\Test\\AppData\\Local\\Programs\\Ollama\\ollama.exe', -1, 400);
    `);
    amdDb.close();
    fs.writeFileSync(
      path.join(amdDir, 'gmdb.blb'),
      JSON.stringify({ games: [{ title: 'Hades II', total_played_mins: 140 }] })
    );
    const amdGames = scanAmdInstalledGames({ amdDbPath });
    assert.equal(amdGames.length, 1);
    assert.equal(amdGames[0].title, 'Hades II');
    assert.equal(amdGames[0].playtimeMinutes, 140);
  });

  test('scanWindowsGameConfigStore filters desktop utilities and accepts verified games', async () => {
    const gameDir = path.join(rootDir, 'Games', 'Hollow Knight');
    const appDir = path.join(rootDir, 'AppData', 'Local', 'Programs', 'Editor');
    fs.mkdirSync(gameDir, { recursive: true });
    fs.mkdirSync(appDir, { recursive: true });
    const gameExe = path.join(gameDir, 'hollow_knight.exe');
    const appExe = path.join(appDir, 'code.exe');
    fs.writeFileSync(gameExe, 'MZ');
    fs.writeFileSync(path.join(gameDir, 'steam_appid.txt'), '367520');
    fs.writeFileSync(appExe, 'MZ');

    const detected = await scanWindowsGameConfigStore({
      windowsExeCandidates: [gameExe, appExe, path.join(rootDir, 'missing.exe')],
    });
    assert.equal(detected.length, 1);
    assert.equal(detected[0].steamId, 367520);
    assert.equal(detected[0].exeName, 'hollow_knight.exe');
  });

  test('scanAndImportLocalGames deduplicates, credits manual playtime only (recorded = 0), and respects deleted_games & guest isolation', async () => {
    const dbDir = path.join(rootDir, 'UserData');
    const db = openAccountLibrary('user-1', dbDir);

    const steamRoot = path.join(rootDir, 'Steam');
    fs.mkdirSync(path.join(steamRoot, 'steamapps', 'common', 'Hades II'), { recursive: true });
    fs.writeFileSync(path.join(steamRoot, 'steamapps', 'common', 'Hades II', 'Hades2.exe'), 'MZ');
    fs.mkdirSync(path.join(steamRoot, 'userdata', '1', 'config'), { recursive: true });
    fs.writeFileSync(
      path.join(steamRoot, 'steamapps', 'appmanifest_1145350.acf'),
      `"AppState" { "appid" "1145350" "name" "Hades II" "installdir" "Hades II" }`
    );
    fs.writeFileSync(
      path.join(steamRoot, 'userdata', '1', 'config', 'localconfig.vdf'),
      `"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" { "1145350" { "Playtime" "120" } } } } } }`
    );

    const epicDir = path.join(rootDir, 'Epic');
    const alanDir = path.join(rootDir, 'AlanWake2');
    fs.mkdirSync(epicDir, { recursive: true });
    fs.mkdirSync(alanDir, { recursive: true });
    fs.writeFileSync(path.join(alanDir, 'AlanWake2.exe'), 'MZ');
    fs.writeFileSync(
      path.join(epicDir, 'aw2.item'),
      JSON.stringify({
        DisplayName: 'Alan Wake 2',
        InstallLocation: alanDir,
        LaunchExecutable: 'AlanWake2.exe',
        AppName: 'AW2',
      })
    );

    const amdDbPath = path.join(rootDir, 'RGStats.db');
    const amdDb = new DatabaseSync(amdDbPath);
    amdDb.exec(`
      CREATE TABLE InstalledGames(GameID INTEGER, Title TEXT, ExePath TEXT, SteamID INTEGER, PlayTotal INTEGER);
      INSERT INTO InstalledGames VALUES (1, 'Hades II', 'D:\\Steam\\Hades2.exe', 1145350, 185);
    `);
    amdDb.close();

    const scanOpts = {
      targetDb: db,
      steamRoot,
      epicManifestsDir: epicDir,
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath,
      includeWindowsGameConfigStore: false,
      includeSaveFolders: false,
      enrichCovers: false,
    };

    const summary1 = await scanAndImportLocalGames(scanOpts);
    assert.equal(summary1.importedGames, 2);
    assert.equal(summary1.gamesWithPlaytime, 1);
    assert.equal(summary1.totalPlaytimeMinutes, 185);

    const games = getGames();
    assert.equal(games.length, 2);
    const hades = games.find((g) => g.title === 'Hades II');
    assert.ok(hades);
    assert.equal(hades.playtime_minutes, 185);
    assert.equal(hades.recorded_playtime_minutes, 0);
    assert.equal(hades.manual_playtime_minutes, 185);
    assert.ok(hades.last_played_at && Number(hades.last_played_at.slice(0, 4)) >= 2024);

    // Re-scan is idempotent
    const summary2 = await scanAndImportLocalGames(scanOpts);
    assert.equal(summary2.importedGames, 0);
    assert.equal(getGames().length, 2);

    // Deleting a game prevents resurrection on re-scan
    deleteGame(hades.id);
    const summary3 = await scanAndImportLocalGames(scanOpts);
    assert.equal(summary3.importedGames, 0);
    assert.equal(getGames().length, 1);

    // Guest account cannot import device history
    const guestDb = openAccountLibrary(null, dbDir);
    const guestSummary = await scanAndImportLocalGames({ ...scanOpts, targetDb: guestDb });
    assert.equal(guestSummary.importedGames, 0);
    assert.deepEqual(getGames(), []);
  });

  test('deduplicates canonical aliases (Lien Minh <-> League of Legends), shortcut titles, and supports preview/dismiss review', async () => {
    const dbDir = path.join(rootDir, 'UserDataReview');
    const db = openAccountLibrary('user-review', dbDir);

    // Existing cloud-pulled library without exe_name / exe_path
    createGame({ title: 'Liên Minh Huyền Thoại', steam_id: -1, playtime_minutes: 4722, status: 'playing' });
    createGame({ title: 'Sekiro: Shadows Die Twice', steam_id: 814380, playtime_minutes: 6265, status: 'playing' });
    createGame({ title: 'Outlast 2', steam_id: 414700, playtime_minutes: 0, status: 'backlog' });

    const amdDbPath = path.join(rootDir, 'RGStats_review.db');
    const amdDb = new DatabaseSync(amdDbPath);
    amdDb.exec(`
      CREATE TABLE InstalledGames(GameID INTEGER, Title TEXT, ExePath TEXT, SteamID INTEGER, PlayTotal INTEGER);
      INSERT INTO InstalledGames VALUES (1, 'League of Legends', 'C:\\Riot Games\\League of Legends\\League of Legends.exe', -1, 4567);
      INSERT INTO InstalledGames VALUES (2, 'sekiro - Shortcut', 'D:\\Games\\Sekiro\\sekiro.exe', -1, 6264);
      INSERT INTO InstalledGames VALUES (3, 'Outlast', 'D:\\Games\\Outlast\\OLGame.exe', 238320, 120);
      INSERT INTO InstalledGames VALUES (4, 'Foreign PC Game', 'D:\\Games\\Foreign\\Foreign.exe', 999999, 300);
    `);
    amdDb.close();

    const scanOpts = {
      targetDb: db,
      steamRoot: path.join(rootDir, 'no-steam'),
      epicManifestsDir: path.join(rootDir, 'no-epic'),
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath,
      includeWindowsGameConfigStore: false,
      includeSaveFolders: false,
      enrichCovers: false,
    };

    const preview = await previewLocalGames(scanOpts);
    // 'League of Legends' matched 'Liên Minh Huyền Thoại' and 'sekiro - Shortcut' matched 'Sekiro: Shadows Die Twice'
    // 'Outlast' was NOT conflated with 'Outlast 2'
    assert.equal(preview.existingMatchedCount, 2);
    assert.deepEqual(preview.candidates.map((c) => c.title).sort(), ['Foreign PC Game', 'Outlast']);
    // Preview must not insert into DB
    assert.equal(getGames().length, 3);

    // User chooses to import Outlast and dismiss Foreign PC Game
    const outlast = preview.candidates.find((c) => c.title === 'Outlast');
    const foreign = preview.candidates.find((c) => c.title === 'Foreign PC Game');
    const importRes = await importScannedCandidates([outlast], {
      ...scanOpts,
      dismissed: [foreign],
    });
    assert.equal(importRes.importedGames, 1);
    assert.equal(getGames().length, 4);

    // Dismissed game is remembered in deleted_games and never reappears
    const preview2 = await previewLocalGames(scanOpts);
    assert.deepEqual(preview2.candidates, []);
    assert.equal(preview2.skippedDeletedCount, 1);
  });

  test('scanSaveFolderGames recovers uninstalled games from saves and ignores junk/vendor folders', async () => {
    setDiscordDetectableEntries([
      { id: 'd-elden', name: 'ELDEN RING', steamId: 1245620, exes: ['eldenring.exe'] },
      { id: 'd-sekiro', name: 'Sekiro: Shadows Die Twice', steamId: 814380, exes: ['sekiro.exe'] },
      { id: 'd-ninesols', name: 'Nine Sols', steamId: 1809540, exes: ['ninesols.exe'] },
      { id: 'd-subnautica', name: 'Subnautica', steamId: 264710, exes: ['subnautica.exe'] },
    ]);

    const roamingDir = path.join(rootDir, 'AppData', 'Roaming');
    const localDir = path.join(rootDir, 'AppData', 'Local');
    const localLowDir = path.join(rootDir, 'AppData', 'LocalLow');
    const documentsDir = path.join(rootDir, 'Documents');
    const savedGamesDir = path.join(rootDir, 'Saved Games');
    const steamUserdataDir = path.join(rootDir, 'Steam', 'userdata');

    // Valid save folders for deleted games
    fs.mkdirSync(path.join(roamingDir, 'EldenRing', '76561198000000000'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'EldenRing', '76561198000000000', 'ER0000.sl2'), 'save');

    fs.mkdirSync(path.join(localDir, 'b1', 'Saved', 'SaveGames'), { recursive: true });
    fs.writeFileSync(path.join(localDir, 'b1', 'Saved', 'SaveGames', 'ArchiveSaveFile.1.sav'), 'save');

    fs.mkdirSync(path.join(savedGamesDir, 'CD Projekt Red', 'Cyberpunk 2077', 'ManualSave-0'), { recursive: true });
    fs.writeFileSync(path.join(savedGamesDir, 'CD Projekt Red', 'Cyberpunk 2077', 'ManualSave-0', 'sav.dat'), 'save');

    fs.mkdirSync(path.join(roamingDir, 'shadPS4', 'user', 'savedata', 'CUSA00900'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'shadPS4', 'user', 'savedata', 'CUSA00900', 'userdata0000'), 'save');

    fs.mkdirSync(path.join(steamUserdataDir, '12345', '264710', 'remote'), { recursive: true });
    fs.writeFileSync(path.join(steamUserdataDir, '12345', '264710', 'remote', 'slot0000.bin'), 'save');

    fs.mkdirSync(path.join(localLowDir, 'RedCandleGames', 'NineSols'), { recursive: true });
    fs.writeFileSync(path.join(localLowDir, 'RedCandleGames', 'NineSols', 'save0.dat'), 'save');

    // Non-game / junk / ambiguous folders that MUST be ignored
    fs.mkdirSync(path.join(roamingDir, 'Google', 'Chrome'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'Google', 'Chrome', 'Preferences.json'), '{}');
    fs.mkdirSync(path.join(localDir, 'b1_other'), { recursive: true });
    fs.writeFileSync(path.join(localDir, 'b1_other', 'debug.log'), 'log');
    fs.mkdirSync(path.join(roamingDir, 'Subnautica'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'Subnautica', 'only_crash.log'), 'crash');
    fs.mkdirSync(path.join(steamUserdataDir, '12345', '760', 'remote'), { recursive: true });
    fs.writeFileSync(path.join(steamUserdataDir, '12345', '760', 'remote', 'shot.png'), 'img');
    fs.mkdirSync(path.join(roamingDir, 'SomeDesktopApp', 'Local Storage'), { recursive: true });
    fs.mkdirSync(path.join(roamingDir, 'SomeDesktopApp', 'sentry'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'SomeDesktopApp', 'sentry', 'queue.dat'), 'crash');

    const detected = await scanSaveFolderGames({
      steamRoot: path.join(rootDir, 'no-steam'),
      steamUserdataDir,
      saveScanRoots: {
        roamingDir,
        localDir,
        localLowDir,
        documentsDir,
        savedGamesDir,
      },
    });

    const titles = detected.map((d) => d.title).sort();
    assert.deepEqual(titles, [
      'Black Myth: Wukong',
      'Bloodborne',
      'Cyberpunk 2077',
      'ELDEN RING',
      'Nine Sols',
      'Subnautica',
    ]);
    for (const item of detected) {
      assert.ok(item.sources.includes('saves'));
      assert.equal(item.uninstalled, true);
      assert.ok(item.savePath && fs.existsSync(item.savePath));
    }
  });

  test('scanWindowsGameConfigStore recovers deleted Discord-verified games without accepting missing utilities', async () => {
    setDiscordDetectableEntries([
      { id: 'd-elden', name: 'ELDEN RING', steamId: 1245620, exes: ['game/eldenring.exe', 'eldenring.exe'] },
    ]);

    const detected = await scanWindowsGameConfigStore({
      windowsExeCandidates: [
        'D:\\DeletedGames\\ELDEN RING\\Game\\eldenring.exe',
        'C:\\Users\\Test\\AppData\\Local\\Programs\\SomeTool\\unknown_missing_tool.exe',
      ],
    });

    assert.equal(detected.length, 1);
    assert.equal(detected[0].title, 'ELDEN RING');
    assert.equal(detected[0].steamId, 1245620);
    assert.equal(detected[0].exeName, 'eldenring.exe');
    assert.equal(detected[0].exePath, null);
    assert.equal(detected[0].uninstalled, true);
  });

  test('hardened deduplication prevents x2 Sekiro, x2 Lien Minh, and Roman-Arabic duplicates while keeping sequels distinct', async () => {
    const dbDir = path.join(rootDir, 'UserDataHardDedup');
    const db = openAccountLibrary('user-hard-dedup', dbDir);

    // Existing titles in varied forms (short name, Vietnamese without accents, Arabic numeral, base game)
    createGame({ title: 'Sekiro', steam_id: -1, playtime_minutes: 300, status: 'playing' });
    createGame({ title: 'Lien Minh Huyen Thoai', steam_id: -1, playtime_minutes: 500, status: 'playing' });
    createGame({ title: 'Dark Souls 3', steam_id: -1, playtime_minutes: 200, status: 'completed' });
    createGame({ title: 'Outlast', steam_id: 238320, playtime_minutes: 90, status: 'completed' });
    createGame({ title: 'Fallout', steam_id: 38400, playtime_minutes: 40, status: 'backlog' });
    createGame({ title: 'Portal', steam_id: 400, playtime_minutes: 120, status: 'completed' });

    const roamingDir = path.join(rootDir, 'HardDedupSaves', 'Roaming');
    const savedGamesDir = path.join(rootDir, 'HardDedupSaves', 'SavedGames');
    fs.mkdirSync(path.join(roamingDir, 'Sekiro', '76561198'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'Sekiro', '76561198', 'S0000.sl2'), 'save');
    fs.mkdirSync(path.join(roamingDir, 'DarkSoulsIII', '76561198'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'DarkSoulsIII', '76561198', 'DS30000.sl2'), 'save');
    fs.mkdirSync(path.join(roamingDir, 'EldenRing', '76561198'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'EldenRing', '76561198', 'ER0000.sl2'), 'save');

    setDiscordDetectableEntries([
      { id: 'd-outlast2', name: 'Outlast 2', steamId: 414700, exes: ['outlast2.exe'] },
      { id: 'd-ds2', name: 'Dark Souls II: Scholar of the First Sin', steamId: 335300, exes: ['darksoulsii.exe'] },
      { id: 'd-fnv', name: 'Fallout: New Vegas', steamId: 22380, exes: ['falloutnv.exe'] },
      { id: 'd-pk', name: 'Portal Knights', steamId: 374040, exes: ['portal_knights.exe'] },
    ]);

    const preview = await previewLocalGames({
      targetDb: db,
      steamRoot: path.join(rootDir, 'no-steam'),
      epicManifestsDir: path.join(rootDir, 'no-epic'),
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath: path.join(rootDir, 'no-amd.db'),
      windowsExeCandidates: [
        'C:\\Riot Games\\League of Legends\\League of Legends.exe',
        'D:\\Games\\Outlast 2\\Outlast2.exe',
        'D:\\Games\\Fallout New Vegas\\FalloutNV.exe',
        'D:\\Games\\Portal Knights\\portal_knights.exe',
      ],
      saveScanRoots: { roamingDir, savedGamesDir },
      enrichCovers: false,
    });

    // Sekiro, League of Legends, and DARK SOULS III must all match existing games (not shown as new)
    // Outlast 2, Fallout: New Vegas, and Portal Knights must NOT be conflated with Outlast / Fallout / Portal
    assert.equal(preview.existingMatchedCount, 3);
    assert.deepEqual(
      preview.candidates.map((c) => c.title).sort(),
      ['ELDEN RING', 'Fallout: New Vegas', 'Outlast 2', 'Portal Knights']
    );

    // mergeScannedCandidates merges multi-source detections for the same game
    const merged = mergeScannedCandidates([
      { title: 'Sekiro', playtimeMinutes: 0, exeName: 'sekiro.exe', sources: ['saves'] },
      { title: 'Sekiro: Shadows Die Twice', steamId: 814380, playtimeMinutes: 120, sources: ['steam'] },
    ]);
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0].sources.sort(), ['saves', 'steam']);
  });

  test('post-update scan prompt waits for modals and runs at most once per version', () => {
    assert.equal(capturePostUpdateScanPrompt(null), null);
    assert.equal(capturePostUpdateScanPrompt({ justUpdated: false, currentVersion: '1.0.46' }), null);
    const pending = capturePostUpdateScanPrompt({ justUpdated: true, currentVersion: '1.0.46' });
    assert.deepEqual(pending, { version: '1.0.46' });

    const base = {
      loggedIn: true,
      uid: 'u1',
      onboardingChecked: true,
      loading: false,
      firstRunOpen: false,
      bugModalOpen: false,
      featureTourOpen: false,
      discordModalOpen: false,
      scanPreviewOpen: false,
      pendingPostUpdateScan: pending,
      completedVersionForUid: null,
    };
    assert.equal(shouldPromptScanPostUpdate(base), true);
    assert.equal(shouldPromptScanPostUpdate({ ...base, firstRunOpen: true }), false);
    assert.equal(shouldPromptScanPostUpdate({ ...base, bugModalOpen: true }), false);
    assert.equal(shouldPromptScanPostUpdate({ ...base, featureTourOpen: true }), false);
    assert.equal(shouldPromptScanPostUpdate({ ...base, discordModalOpen: true }), false);
    assert.equal(shouldPromptScanPostUpdate({ ...base, scanPreviewOpen: true }), false);
    assert.equal(shouldPromptScanPostUpdate({ ...base, completedVersionForUid: '1.0.46' }), false);
  });

  test('enriches cracked game save candidates with JSON playtime & SteamEmu achievements and keeps Riot/exe alias dedup airtight', async () => {
    const dbDir = path.join(rootDir, 'UserDataCrackScan');
    const db = openAccountLibrary('user-crack-scan', dbDir);

    // Existing game added manually with short name & LeagueClient.exe (no exe_name column)
    createGame({
      title: 'LMHT',
      exe_path: 'C:\\Riot Games\\League of Legends\\LeagueClient.exe',
      steam_id: -1,
      playtime_minutes: 120,
      status: 'playing',
    });

    const roamingDir = path.join(rootDir, 'CrackRoots', 'Roaming');
    const publicDocsDir = path.join(rootDir, 'CrackRoots', 'PublicDocs');
    const savedGamesDir = path.join(rootDir, 'CrackRoots', 'SavedGames');

    // Cracked Cyberpunk save with JSON playtime + RUNE achievements.ini
    const cpSaveDir = path.join(savedGamesDir, 'CD Projekt Red', 'Cyberpunk 2077');
    const runeDir = path.join(publicDocsDir, 'Steam', 'RUNE', '1091500');
    fs.mkdirSync(cpSaveDir, { recursive: true });
    fs.mkdirSync(runeDir, { recursive: true });
    fs.writeFileSync(
      path.join(cpSaveDir, 'metadata.9.json'),
      JSON.stringify({ Data: { metadata: { playTime: 36000 } } }) // 10 hours
    );
    fs.writeFileSync(
      path.join(runeDir, 'achievements.ini'),
      '[ACH_INTRO]\nAchieved=1\nUnlockTime=1760000000\n[ACH_GAME_COMPLETE]\nAchieved=1\nUnlockTime=1760090000\n'
    );

    const preview = await previewLocalGames({
      targetDb: db,
      steamRoot: path.join(rootDir, 'no-steam'),
      epicManifestsDir: path.join(rootDir, 'no-epic'),
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath: path.join(rootDir, 'no-amd.db'),
      windowsExeCandidates: ['C:\\Riot Games\\League of Legends\\Game\\League of Legends.exe'],
      saveScanRoots: { roamingDir, publicDocsDir, savedGamesDir },
      enrichCovers: false,
    });

    // LMHT must match League of Legends (no duplicate!)
    assert.equal(preview.existingMatchedCount, 1);
    assert.equal(preview.candidates.length, 1);
    const cp = preview.candidates[0];
    assert.equal(cp.title, 'Cyberpunk 2077');
    assert.equal(cp.playtimeMinutes, 600);
    assert.equal(cp.playtimeSource, 'save');
    assert.equal(cp.achievementsUnlocked, 2);
    assert.equal(cp.completionHint, true);
    assert.equal(cp.suggestedStatus, 'completed');

    const summary = await importScannedCandidates([cp], {
      targetDb: db,
      enrichCovers: false,
    });
    assert.equal(summary.importedGames, 1);
    const importedCp = getGames().find((g) => g.title === 'Cyberpunk 2077');
    assert.ok(importedCp);
    assert.equal(importedCp.status, 'completed');
    assert.equal(importedCp.playtime_minutes, 600);
    assert.equal(importedCp.recorded_playtime_minutes, 0);
    assert.equal(importedCp.manual_playtime_minutes, 600);
  });
});
