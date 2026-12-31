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
  normalizeBaseTitleKey,
  normalizeTitleKey,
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
      discordModalOpen: false,
      scanPreviewOpen: false,
      pendingPostUpdateScan: pending,
      completedVersionForUid: null,
    };
    assert.equal(shouldPromptScanPostUpdate(base), true);
    assert.equal(shouldPromptScanPostUpdate({ ...base, firstRunOpen: true }), false);
    assert.equal(shouldPromptScanPostUpdate({ ...base, bugModalOpen: true }), false);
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

  test('normalizeBaseTitleKey strips underscore edition suffixes like GTA5_Enhanced without stripping non-edition tokens like Project_Plague', () => {
    assert.equal(normalizeTitleKey('GTA5_Enhanced'), 'gta5enhanced');
    assert.equal(normalizeBaseTitleKey('GTA5_Enhanced'), 'gta5');
    assert.equal(normalizeBaseTitleKey('GTA5_Enhanced Edition'), 'gta5');
    assert.equal(normalizeBaseTitleKey('Grand Theft Auto V_Enhanced'), 'grandtheftautov');
    assert.equal(normalizeBaseTitleKey('ELDEN RING_Tarnished Edition'), 'eldenring');
    assert.equal(normalizeBaseTitleKey("Cyberpunk 2077_Director's Cut"), 'cyberpunk2077');
    assert.equal(normalizeBaseTitleKey('Project_Plague'), 'projectplague');
  });

  test('deduplicates GTA5_Enhanced (3240220) and Grand Theft Auto V (271590) across merge, preview, import, and deleted_games', async () => {
    // Merge in both directions converges to Grand Theft Auto V
    const mergedAmdFirst = mergeScannedCandidates([
      {
        title: 'GTA5_Enhanced',
        steamId: 3240220,
        exeName: 'GTA5_Enhanced.exe',
        playtimeMinutes: 45,
        sources: ['amd'],
      },
      {
        title: 'Grand Theft Auto V',
        steamId: 271590,
        exeName: 'GTA5.exe',
        playtimeMinutes: 120,
        sources: ['steam'],
      },
    ]);
    assert.equal(mergedAmdFirst.length, 1);
    assert.equal(mergedAmdFirst[0].title, 'Grand Theft Auto V');
    assert.equal(mergedAmdFirst[0].playtimeMinutes, 120);
    assert.deepEqual(mergedAmdFirst[0].sources.sort(), ['amd', 'steam']);

    const mergedSteamFirst = mergeScannedCandidates([
      {
        title: 'Grand Theft Auto V',
        steamId: 271590,
        exeName: 'GTA5.exe',
        playtimeMinutes: 120,
        sources: ['steam'],
      },
      {
        title: 'GTA5_Enhanced',
        steamId: 3240220,
        exeName: 'GTA5_Enhanced.exe',
        playtimeMinutes: 45,
        sources: ['amd'],
      },
    ]);
    assert.equal(mergedSteamFirst.length, 1);
    assert.equal(mergedSteamFirst[0].title, 'Grand Theft Auto V');

    // Case 1: DB already has Grand Theft Auto V (271590); scanning GTA5_Enhanced (3240220) must match existing
    const dbDir1 = path.join(rootDir, 'GtaDedup1');
    const db1 = openAccountLibrary('user-gta-1', dbDir1);
    createGame({ title: 'Grand Theft Auto V', steam_id: 271590, playtime_minutes: 300, status: 'playing' });

    const steamRoot1 = path.join(rootDir, 'GtaSteam1');
    fs.mkdirSync(path.join(steamRoot1, 'steamapps', 'common', 'Grand Theft Auto V Enhanced'), { recursive: true });
    fs.writeFileSync(
      path.join(steamRoot1, 'steamapps', 'common', 'Grand Theft Auto V Enhanced', 'GTA5_Enhanced.exe'),
      'MZ'
    );
    fs.writeFileSync(
      path.join(steamRoot1, 'steamapps', 'appmanifest_3240220.acf'),
      `"AppState" { "appid" "3240220" "name" "GTA5_Enhanced" "installdir" "Grand Theft Auto V Enhanced" }`
    );

    const preview1 = await previewLocalGames({
      targetDb: db1,
      steamRoot: steamRoot1,
      epicManifestsDir: path.join(rootDir, 'no-epic'),
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath: path.join(rootDir, 'no-amd.db'),
      includeWindowsGameConfigStore: false,
      includeSaveFolders: false,
      enrichCovers: false,
    });
    assert.equal(preview1.existingMatchedCount, 1);
    assert.deepEqual(preview1.candidates, []);

    // Case 1b: DB has manual/non-Steam Grand Theft Auto V (steam_id=-1); scanning GTA5_Enhanced (3240220) still matches existing
    const dbDir1b = path.join(rootDir, 'GtaDedup1b');
    const db1b = openAccountLibrary('user-gta-1b', dbDir1b);
    createGame({ title: 'Grand Theft Auto V', steam_id: -1, playtime_minutes: 100, status: 'playing' });
    const preview1b = await previewLocalGames({
      targetDb: db1b,
      steamRoot: steamRoot1,
      epicManifestsDir: path.join(rootDir, 'no-epic'),
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath: path.join(rootDir, 'no-amd.db'),
      includeWindowsGameConfigStore: false,
      includeSaveFolders: false,
      enrichCovers: false,
    });
    assert.equal(preview1b.existingMatchedCount, 1);
    assert.deepEqual(preview1b.candidates, []);

    // Case 1c: DB has GTA5_Enhanced (3240220); scanning Grand Theft Auto V (271590 save) matches existing
    const dbDir1c = path.join(rootDir, 'GtaDedup1c');
    const db1c = openAccountLibrary('user-gta-1c', dbDir1c);
    createGame({ title: 'GTA5_Enhanced', steam_id: 3240220, playtime_minutes: 50, status: 'playing' });
    const docs1c = path.join(rootDir, 'GtaDocs1c');
    fs.mkdirSync(path.join(docs1c, 'Rockstar Games', 'GTA V', 'Profiles', 'DFE3B7FD'), { recursive: true });
    fs.writeFileSync(path.join(docs1c, 'Rockstar Games', 'GTA V', 'Profiles', 'DFE3B7FD', 'SGTA50000'), 'save');
    const preview1c = await previewLocalGames({
      targetDb: db1c,
      steamRoot: path.join(rootDir, 'no-steam'),
      epicManifestsDir: path.join(rootDir, 'no-epic'),
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath: path.join(rootDir, 'no-amd.db'),
      includeWindowsGameConfigStore: false,
      saveScanRoots: { documentsDir: docs1c },
      enrichCovers: false,
    });
    assert.equal(preview1c.existingMatchedCount, 1);
    assert.deepEqual(preview1c.candidates, []);

    // Case 2: deleted_games has Grand Theft Auto V; GTA5_Enhanced must stay skipped
    const db1Reopened = openAccountLibrary('user-gta-1', dbDir1);
    const existingGta = getGames().find((g) => g.title === 'Grand Theft Auto V');
    assert.ok(existingGta);
    deleteGame(existingGta.id);
    const previewDeleted = await previewLocalGames({
      targetDb: db1Reopened,
      steamRoot: steamRoot1,
      epicManifestsDir: path.join(rootDir, 'no-epic'),
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath: path.join(rootDir, 'no-amd.db'),
      includeWindowsGameConfigStore: false,
      includeSaveFolders: false,
      enrichCovers: false,
    });
    assert.equal(previewDeleted.skippedDeletedCount, 1);
    assert.deepEqual(previewDeleted.candidates, []);

    // Case 3: Fresh DB with both GTA5_Enhanced (3240220) and Grand Theft Auto V (271590 save) yields a single game
    const dbDir2 = path.join(rootDir, 'GtaDedup2');
    const db2 = openAccountLibrary('user-gta-2', dbDir2);
    const docs2 = path.join(rootDir, 'GtaDocs2');
    fs.mkdirSync(path.join(docs2, 'Rockstar Games', 'GTA V', 'Profiles', 'DFE3B7FD'), { recursive: true });
    fs.writeFileSync(path.join(docs2, 'Rockstar Games', 'GTA V', 'Profiles', 'DFE3B7FD', 'SGTA50000'), 'save');

    const previewBoth = await previewLocalGames({
      targetDb: db2,
      steamRoot: steamRoot1,
      epicManifestsDir: path.join(rootDir, 'no-epic'),
      gogDbPath: path.join(rootDir, 'no-gog.db'),
      riotInstallsPath: path.join(rootDir, 'no-riot.json'),
      xboxDirs: [],
      amdDbPath: path.join(rootDir, 'no-amd.db'),
      includeWindowsGameConfigStore: false,
      saveScanRoots: { documentsDir: docs2 },
      enrichCovers: false,
    });
    assert.equal(previewBoth.candidates.length, 1);
    assert.equal(previewBoth.candidates[0].title, 'Grand Theft Auto V');
    const importedBoth = await importScannedCandidates(previewBoth.candidates, {
      targetDb: db2,
      enrichCovers: false,
    });
    assert.equal(importedBoth.importedGames, 1);
    assert.equal(getGames().length, 1);
  });

  test('scanSaveFolderGames filters OpenIV, .txt-only noisy roots, and Rockstar folders without Profiles while preserving valid saves', async () => {
    setDiscordDetectableEntries([
      { id: 'd-elden', name: 'ELDEN RING', steamId: 1245620, exes: ['eldenring.exe'] },
      { id: 'd-subnautica', name: 'Subnautica', steamId: 264710, exes: ['subnautica.exe'] },
      { id: 'd-hk', name: 'Hollow Knight', steamId: 367520, exes: ['hollow_knight.exe'] },
      { id: 'd-cp', name: 'Cyberpunk 2077', steamId: 1091500, exes: ['cyberpunk2077.exe'] },
    ]);

    const roamingDir = path.join(rootDir, 'NoisyFilter', 'Roaming');
    const localDir = path.join(rootDir, 'NoisyFilter', 'Local');
    const documentsDir = path.join(rootDir, 'NoisyFilter', 'Documents');
    const publicDocsDir = path.join(rootDir, 'NoisyFilter', 'PublicDocs');

    // 1. OpenIV directory with .txt files matching SAVE_NAME_RE -> MUST be rejected
    fs.mkdirSync(path.join(documentsDir, 'OpenIV', 'GTA V', 'Strings'), { recursive: true });
    fs.writeFileSync(path.join(documentsDir, 'OpenIV', 'GTA V', 'Strings', 'user_strings.txt'), 'text');
    fs.mkdirSync(path.join(publicDocsDir, 'OpenIV', 'GTA V', 'Strings'), { recursive: true });
    fs.writeFileSync(path.join(publicDocsDir, 'OpenIV', 'GTA V', 'Strings', 'user_strings.txt'), 'text');

    // 2. Multi-file .txt-only folders matching SAVE_NAME_RE in noisy roots -> MUST be rejected
    fs.mkdirSync(path.join(documentsDir, 'Subnautica'), { recursive: true });
    fs.writeFileSync(path.join(documentsDir, 'Subnautica', 'user_notes.txt'), 'notes');
    fs.writeFileSync(path.join(documentsDir, 'Subnautica', 'save_readme.txt'), 'readme');

    fs.mkdirSync(path.join(roamingDir, 'Hollow Knight'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'Hollow Knight', 'profile_guide.txt'), 'guide');
    fs.writeFileSync(path.join(roamingDir, 'Hollow Knight', 'save_info.txt'), 'info');

    // 3. Single config-file folder in noisy root -> MUST be rejected
    fs.mkdirSync(path.join(localDir, 'Cyberpunk 2077'), { recursive: true });
    fs.writeFileSync(path.join(localDir, 'Cyberpunk 2077', 'settings.json'), '{}');

    // 4. Rockstar Games\GTA V with settings.xml only (no Profiles) or empty Profiles -> MUST be rejected
    const rockstarNoProfiles = path.join(documentsDir, 'Rockstar Games', 'GTA V');
    fs.mkdirSync(rockstarNoProfiles, { recursive: true });
    fs.writeFileSync(path.join(rockstarNoProfiles, 'settings.xml'), '<Settings/>');

    const rockstarEmptyProfiles = path.join(localDir, 'Rockstar Games', 'GTA V', 'Profiles');
    fs.mkdirSync(rockstarEmptyProfiles, { recursive: true });
    fs.writeFileSync(path.join(localDir, 'Rockstar Games', 'GTA V', 'settings.xml'), '<Settings/>');

    // 5. Valid Rockstar save with Profiles -> MUST be detected
    const oneDriveDocsDir = path.join(rootDir, 'NoisyFilter', 'OneDriveDocs');
    fs.mkdirSync(path.join(oneDriveDocsDir, 'Rockstar Games', 'GTA V', 'Profiles', 'DFE3B7FD'), { recursive: true });
    fs.writeFileSync(
      path.join(oneDriveDocsDir, 'Rockstar Games', 'GTA V', 'Profiles', 'DFE3B7FD', 'SGTA50000'),
      'save'
    );

    // 6. Valid single binary save in noisy Roaming -> MUST still be detected
    fs.mkdirSync(path.join(roamingDir, 'EldenRing', '76561198'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'EldenRing', '76561198', 'ER0000.sl2'), 'save');

    const detected = await scanSaveFolderGames({
      steamRoot: path.join(rootDir, 'no-steam'),
      steamUserdataDir: path.join(rootDir, 'no-userdata'),
      saveScanRoots: {
        roamingDir,
        localDir,
        documentsDir,
        oneDriveDocsDir,
        publicDocsDir,
      },
    });

    const titles = detected.map((d) => d.title).sort();
    assert.deepEqual(titles, ['ELDEN RING', 'Grand Theft Auto V']);
    const gta = detected.find((d) => d.title === 'Grand Theft Auto V');
    assert.ok(gta);
    assert.equal(gta.steamId, 271590);
    assert.ok(gta.savePath && gta.savePath.includes('OneDriveDocs'));
  });

  test('mergeScannedCandidates upgrades AMD shortcut/exe-stem titles without downgrading clean or canonical titles', () => {
    setDiscordDetectableEntries([
      { id: 'd-sekiro', name: 'Sekiro: Shadows Die Twice', steamId: 814380, exes: ['sekiro.exe'] },
      { id: 'd-tlou', name: 'The Last of Us Part I', steamId: 1888930, exes: ['tlou-i.exe'] },
      { id: 'd-pbz', name: 'Phantom Blade Zero', exes: ['pbz.exe'] },
    ]);

    // sekiro - Shortcut (amd) -> Sekiro: Shadows Die Twice (windows Discord-verified)
    const sekiroMerged = mergeScannedCandidates([
      { title: 'sekiro - Shortcut', exeName: 'sekiro.exe', playtimeMinutes: 600, sources: ['amd'] },
      { title: 'Sekiro: Shadows Die Twice', steamId: 814380, exeName: 'sekiro.exe', playtimeMinutes: 0, sources: ['windows'] },
    ]);
    assert.equal(sekiroMerged.length, 1);
    assert.equal(sekiroMerged[0].title, 'Sekiro: Shadows Die Twice');
    assert.equal(sekiroMerged[0].playtimeMinutes, 600);

    // tlou-i (amd) -> The Last of Us Part I (saves)
    const tlouMerged = mergeScannedCandidates([
      { title: 'tlou-i', exeName: 'tlou-i.exe', playtimeMinutes: 180, sources: ['amd'] },
      { title: 'The Last of Us Part I', steamId: 1888930, playtimeMinutes: 0, sources: ['saves'] },
    ]);
    assert.equal(tlouMerged.length, 1);
    assert.equal(tlouMerged[0].title, 'The Last of Us Part I');

    // metro (amd) -> Metro 2033 Redux (steam), while keeping Metro: Last Light and Metro Exodus distinct
    const metroMerged = mergeScannedCandidates([
      { title: 'metro', exeName: 'metro.exe', playtimeMinutes: 90, sources: ['amd'] },
      { title: 'Metro 2033 Redux', steamId: 286690, exeName: 'metro.exe', playtimeMinutes: 100, sources: ['steam'] },
      { title: 'Metro: Last Light', steamId: 43160, playtimeMinutes: 50, sources: ['steam'] },
      { title: 'Metro Exodus', steamId: 412020, playtimeMinutes: 75, sources: ['steam'] },
    ]);
    assert.equal(metroMerged.length, 3);
    assert.deepEqual(
      metroMerged.map((m) => m.title).sort(),
      ['Metro 2033 Redux', 'Metro Exodus', 'Metro: Last Light']
    );

    // metro (amd) without Metro 2033 Redux still must NOT merge into Metro: Last Light or Metro Exodus
    const metroNoRedux = mergeScannedCandidates([
      { title: 'metro', exeName: 'metro.exe', playtimeMinutes: 90, sources: ['amd'] },
      { title: 'Metro: Last Light', steamId: 43160, playtimeMinutes: 50, sources: ['steam'] },
      { title: 'Metro Exodus', steamId: 412020, playtimeMinutes: 75, sources: ['steam'] },
    ]);
    assert.equal(metroNoRedux.length, 3);

    // GTA5_Enhanced (amd) -> Grand Theft Auto V (saves)
    const gtaMerged = mergeScannedCandidates([
      { title: 'GTA5_Enhanced', steamId: 3240220, exeName: 'GTA5_Enhanced.exe', playtimeMinutes: 60, sources: ['amd'] },
      { title: 'Grand Theft Auto V', steamId: 271590, playtimeMinutes: 0, sources: ['saves'] },
    ]);
    assert.equal(gtaMerged.length, 1);
    assert.equal(gtaMerged[0].title, 'Grand Theft Auto V');

    // GTA5_Enhanced (steam, no exeName) vs Grand Theft Auto V (saves)
    const gtaSteamSaves = mergeScannedCandidates([
      { title: 'GTA5_Enhanced', steamId: 3240220, playtimeMinutes: 0, sources: ['steam'] },
      { title: 'Grand Theft Auto V', steamId: 271590, playtimeMinutes: 0, sources: ['saves'] },
    ]);
    assert.equal(gtaSteamSaves.length, 1);
    assert.equal(gtaSteamSaves[0].title, 'Grand Theft Auto V');

    // Order-independent prefix merge: AMD shortcut with witcher3.exe + Saves full title (both orders),
    // and sekiro - Shortcut (amd, exeName: null) + Sekiro: Shadows Die Twice (steam)
    const witcherAmdFirst = mergeScannedCandidates([
      { title: 'The Witcher 3 - Shortcut', exeName: 'witcher3.exe', playtimeMinutes: 100, sources: ['amd'] },
      { title: 'The Witcher 3: Wild Hunt', steamId: 292030, playtimeMinutes: 0, sources: ['saves'] },
    ]);
    assert.equal(witcherAmdFirst.length, 1);
    assert.equal(witcherAmdFirst[0].title, 'The Witcher 3: Wild Hunt');
    assert.equal(witcherAmdFirst[0].playtimeMinutes, 100);

    const witcherSavesFirst = mergeScannedCandidates([
      { title: 'The Witcher 3: Wild Hunt', steamId: 292030, playtimeMinutes: 0, sources: ['saves'] },
      { title: 'The Witcher 3 - Shortcut', exeName: 'witcher3.exe', playtimeMinutes: 100, sources: ['amd'] },
    ]);
    assert.equal(witcherSavesFirst.length, 1);
    assert.equal(witcherSavesFirst[0].title, 'The Witcher 3: Wild Hunt');
    assert.equal(witcherSavesFirst[0].playtimeMinutes, 100);

    const sekiroNoExe = mergeScannedCandidates([
      { title: 'sekiro - Shortcut', exeName: null, playtimeMinutes: 120, sources: ['amd'] },
      { title: 'Sekiro: Shadows Die Twice', steamId: 814380, playtimeMinutes: 0, sources: ['steam'] },
    ]);
    assert.equal(sekiroNoExe.length, 1);
    assert.equal(sekiroNoExe[0].title, 'Sekiro: Shadows Die Twice');

    // Distinct valid SteamIDs must NEVER merge via prefix match in either order
    const falloutBoth1 = mergeScannedCandidates([
      { title: 'Fallout: New Vegas', steamId: 22380, playtimeMinutes: 0, sources: ['steam'] },
      { title: 'Fallout', steamId: 38400, playtimeMinutes: 0, sources: ['steam'] },
    ]);
    assert.equal(falloutBoth1.length, 2);

    const falloutBoth2 = mergeScannedCandidates([
      { title: 'Fallout', steamId: 38400, playtimeMinutes: 0, sources: ['steam'] },
      { title: 'Fallout: New Vegas', steamId: 22380, playtimeMinutes: 0, sources: ['steam'] },
    ]);
    assert.equal(falloutBoth2.length, 2);

    // Clean Steam title must NEVER be downgraded by a later AMD edition/shortcut candidate
    const eldenMerged = mergeScannedCandidates([
      { title: 'ELDEN RING', steamId: 1245620, exeName: 'eldenring.exe', playtimeMinutes: 200, sources: ['steam'] },
      { title: 'ELDEN RING Tarnished Edition', exeName: 'eldenring.exe', playtimeMinutes: 210, sources: ['amd'] },
    ]);
    assert.equal(eldenMerged.length, 1);
    assert.equal(eldenMerged[0].title, 'ELDEN RING');

    // Canonical titles in bidirectional FOLDER_ALIASES must beat shorthand aliases regardless of order
    const pbzMerged = mergeScannedCandidates([
      { title: 'PBZ', exeName: 'pbz.exe', playtimeMinutes: 30, sources: ['amd'] },
      { title: 'Phantom Blade Zero', exeName: 'pbz.exe', playtimeMinutes: 0, sources: ['windows'] },
    ]);
    assert.equal(pbzMerged.length, 1);
    assert.equal(pbzMerged[0].title, 'Phantom Blade Zero');

    const ds2Merged = mergeScannedCandidates([
      { title: 'Dead Space 2', steamId: 47780, playtimeMinutes: 150, sources: ['saves'] },
      { title: 'DS2', exeName: 'deadspace2.exe', playtimeMinutes: 160, sources: ['amd'] },
    ]);
    assert.equal(ds2Merged.length, 1);
    assert.equal(ds2Merged[0].title, 'Dead Space 2');
  });

  test('filters out Spacewar (Steam AppID 480) across all scanner sources and mergeScannedCandidates', async () => {
    setDiscordDetectableEntries([
      { id: 'd-spacewar', name: 'Spacewar', steamId: 480, exes: ['spacewar.exe'] },
    ]);

    // 1. Steam
    const steamRoot = path.join(rootDir, 'SpacewarSteam');
    fs.mkdirSync(path.join(steamRoot, 'steamapps', 'common', 'Spacewar'), { recursive: true });
    fs.writeFileSync(path.join(steamRoot, 'steamapps', 'common', 'Spacewar', 'Spacewar.exe'), 'MZ');
    fs.writeFileSync(
      path.join(steamRoot, 'steamapps', 'appmanifest_480.acf'),
      `"AppState" { "appid" "480" "name" "Spacewar" "installdir" "Spacewar" }`
    );
    assert.deepEqual(await scanSteamGames({ steamRoot }), []);

    // 2. AMD
    const amdDbPath = path.join(rootDir, 'SpacewarAmd.db');
    const amdExe = path.join(rootDir, 'SpacewarGame', 'Spacewar.exe');
    fs.mkdirSync(path.dirname(amdExe), { recursive: true });
    fs.writeFileSync(amdExe, 'MZ');
    const amdDb = new DatabaseSync(amdDbPath);
    amdDb.exec(`
      CREATE TABLE InstalledGames(GameID INTEGER, Title TEXT, ExePath TEXT, SteamID INTEGER, PlayTotal INTEGER);
      INSERT INTO InstalledGames VALUES
        (1, 'Spacewar', '${amdExe.replace(/\\/g, '\\\\')}', 480, 120),
        (2, 'Some Online Fix Wrapper', '${amdExe.replace(/\\/g, '\\\\')}', 480, 90);
    `);
    amdDb.close();
    assert.deepEqual(scanAmdInstalledGames({ amdDbPath }), []);

    // 3. Windows GameConfigStore (both steam_appid.txt=480 and uninstalled Discord Spacewar)
    const winDir = path.join(rootDir, 'Games', 'SpacewarWin');
    fs.mkdirSync(winDir, { recursive: true });
    const winExe = path.join(winDir, 'spacewar.exe');
    fs.writeFileSync(winExe, 'MZ');
    fs.writeFileSync(path.join(winDir, 'steam_appid.txt'), '480');
    assert.deepEqual(
      await scanWindowsGameConfigStore({
        windowsExeCandidates: [winExe, 'D:\\DeletedGames\\Spacewar\\spacewar.exe'],
      }),
      []
    );

    // 4. Save folders (userdata, SteamEmu, and folder name)
    const userdata480 = path.join(rootDir, 'SpacewarSaves', 'userdata', '12345', '480', 'remote');
    const roamingDir = path.join(rootDir, 'SpacewarSaves', 'Roaming');
    fs.mkdirSync(userdata480, { recursive: true });
    fs.writeFileSync(path.join(userdata480, 'save.bin'), 'save');
    fs.mkdirSync(path.join(roamingDir, 'Goldberg SteamEmu Saves', '480'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'Goldberg SteamEmu Saves', '480', 'save.dat'), 'save');
    fs.mkdirSync(path.join(roamingDir, 'Spacewar'), { recursive: true });
    fs.writeFileSync(path.join(roamingDir, 'Spacewar', 'save.dat'), 'save');

    const saveDetected = await scanSaveFolderGames({
      steamRoot: path.join(rootDir, 'no-steam'),
      steamUserdataDir: path.join(rootDir, 'SpacewarSaves', 'userdata'),
      saveScanRoots: { roamingDir },
    });
    assert.deepEqual(saveDetected, []);

    // 5. mergeScannedCandidates
    const merged = mergeScannedCandidates([
      { title: 'Spacewar', steamId: 480, playtimeMinutes: 100, sources: ['steam'] },
      { title: 'Spacewar', steamId: null, playtimeMinutes: 50, sources: ['amd'] },
    ]);
    assert.deepEqual(merged, []);
  });

  test('normalizes fake AMD SteamID 2147483647 (INT32_MAX) to null and allows valid SteamIDs to overwrite on merge and import', async () => {
    const INT32_MAX = 2147483647;

    // 1. scanAmdInstalledGames strips 2147483647 to null
    const amdDbPath = path.join(rootDir, 'FakeSteamIdAmd.db');
    const amdDb = new DatabaseSync(amdDbPath);
    amdDb.exec(`
      CREATE TABLE InstalledGames(GameID INTEGER, Title TEXT, ExePath TEXT, SteamID INTEGER, PlayTotal INTEGER);
      INSERT INTO InstalledGames VALUES
        (1, 'FINAL FANTASY VII REBIRTH', 'D:\\Games\\FF7R\\ff7rebirth.exe', ${INT32_MAX}, 240),
        (2, 'Unrelated Indie Game', 'D:\\Games\\Unrelated\\game.exe', ${INT32_MAX}, 60);
    `);
    amdDb.close();

    const amdGames = scanAmdInstalledGames({ amdDbPath });
    assert.equal(amdGames.length, 2);
    for (const g of amdGames) {
      assert.equal(g.steamId, null);
    }

    // 2. mergeScannedCandidates does not falsely merge unrelated games sharing 2147483647,
    // and preserves valid SteamID 2909400 when merged after 2147483647
    const merged = mergeScannedCandidates([
      { title: 'FINAL FANTASY VII REBIRTH', steamId: INT32_MAX, playtimeMinutes: 240, sources: ['amd'] },
      { title: 'Unrelated Indie Game', steamId: INT32_MAX, playtimeMinutes: 60, sources: ['amd'] },
      { title: 'FINAL FANTASY VII REBIRTH', steamId: 2909400, playtimeMinutes: 0, sources: ['steam'] },
    ]);
    assert.equal(merged.length, 2);
    const ff7 = merged.find((m) => m.title === 'FINAL FANTASY VII REBIRTH');
    const unrelated = merged.find((m) => m.title === 'Unrelated Indie Game');
    assert.ok(ff7 && unrelated);
    assert.equal(ff7.steamId, 2909400);
    assert.equal(unrelated.steamId, null);

    // 3. DB import updates legacy 2147483647 row to 2909400 and never stores 2147483647 for new rows
    const dbDir = path.join(rootDir, 'FakeSteamIdDb');
    const db = openAccountLibrary('user-fake-steamid', dbDir);
    createGame({ title: 'FINAL FANTASY VII REBIRTH', steam_id: INT32_MAX, playtime_minutes: 100, status: 'playing' });

    const importRes = await importScannedCandidates(
      [
        { title: 'FINAL FANTASY VII REBIRTH', steamId: 2909400, playtimeMinutes: 240, sources: ['steam'] },
        { title: 'Unrelated Indie Game', steamId: INT32_MAX, playtimeMinutes: 60, sources: ['amd'] },
      ],
      { targetDb: db, enrichCovers: false }
    );
    assert.equal(importRes.updatedGames, 1);
    assert.equal(importRes.importedGames, 1);

    const games = getGames();
    const dbFf7 = games.find((g) => g.title === 'FINAL FANTASY VII REBIRTH');
    const dbUnrelated = games.find((g) => g.title === 'Unrelated Indie Game');
    assert.ok(dbFf7 && dbUnrelated);
    assert.equal(dbFf7.steam_id, 2909400);
    assert.equal(dbUnrelated.steam_id, -1);
  });

  test('previewLocalGames exposes previously deleted Steam games in deletedCandidates and allows explicit re-import', async () => {
    const steamRoot = path.join(rootDir, 'SteamReimport');
    const steamApps = path.join(steamRoot, 'steamapps');
    const gameDir = path.join(steamApps, 'common', 'TaskbarHero');
    const cfgDir = path.join(steamRoot, 'userdata', '1597844163', 'config');
    fs.mkdirSync(gameDir, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(gameDir, 'TaskBarHero.exe'), '');
    fs.writeFileSync(
      path.join(steamApps, 'appmanifest_3678970.acf'),
      `"AppState"\n{\n\t"appid"\t\t"3678970"\n\t"name"\t\t"TBH: Task Bar Hero"\n\t"installdir"\t\t"TaskbarHero"\n}\n`
    );
    fs.writeFileSync(
      path.join(cfgDir, 'localconfig.vdf'),
      `"UserLocalConfigStore"\n{\n\t"Software"\n\t{\n\t\t"Valve"\n\t\t{\n\t\t\t"Steam"\n\t\t\t{\n\t\t\t\t"apps"\n\t\t\t\t{\n\t\t\t\t\t"3678970"\n\t\t\t\t\t{\n\t\t\t\t\t\t"Playtime"\t\t"118329"\n\t\t\t\t\t\t"LastPlayed"\t\t"1798188544"\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n`
    );

    const dbDir = path.join(rootDir, 'ReimportDb');
    const db = openAccountLibrary('user-reimport', dbDir);
    db.prepare(`
      INSERT INTO deleted_games (title, exe_name, steam_id, game_key)
      VALUES ('TBH: Task Bar Hero', 'TaskBarHero.exe', 3678970, '3678970')
    `).run();

    const scanOpts = {
      targetDb: db,
      steamRoot,
      epicManifestDir: null,
      gogRoots: [],
      riotInstallsPath: null,
      xboxRoots: [],
      amdDbPath: null,
      skipWindowsRegistry: true,
      skipSaveFolders: true,
      enrichCovers: false,
    };

    const preview = await previewLocalGames(scanOpts);
    assert.deepEqual(preview.candidates, []);
    assert.equal(preview.skippedDeletedCount, 1);
    assert.equal(preview.deletedCandidates?.length, 1);
    assert.equal(preview.deletedCandidates[0].title, 'TBH: Task Bar Hero');
    assert.equal(preview.deletedCandidates[0].playtimeMinutes, 118329);

    const reimported = await importScannedCandidates(preview.deletedCandidates, {
      ...scanOpts,
      allowPreviouslyDeleted: true,
    });
    assert.equal(reimported.importedGames, 1);
    assert.equal(reimported.totalPlaytimeMinutes, 118329);

    const restored = getGames().find((g) => g.steam_id === 3678970);
    assert.ok(restored);
    assert.equal(restored.playtime_minutes, 118329);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM deleted_games WHERE steam_id = 3678970').get().c, 0);
  });
});
