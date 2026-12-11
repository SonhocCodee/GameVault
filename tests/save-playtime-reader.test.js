import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDb, createGame } from '../src/main/db.ts';
import { openAccountLibrary } from '../src/main/account-library.ts';
import { detectSteamAppIdFromExe } from '../src/main/covers.ts';
import {
  extractPlaytimeFromGvasBuffer,
  extractPlaytimeFromIniText,
  extractPlaytimeFromJsonText,
  extractPlaytimeFromXmlText,
  inspectSaveProgressForTarget,
  inspectSavedGameProgress,
  parseSteamEmuAchievementsIni,
  parseSteamEmuAchievementsJson,
} from '../src/main/save-playtime-reader.ts';

function buildGvasFloatProperty(propName, floatSeconds) {
  const header = Buffer.from('GVAS\x02\x00\x00\x00', 'binary');
  const nameBuf = Buffer.from(`${propName}\0`, 'ascii');
  const nameLen = Buffer.alloc(4);
  nameLen.writeUInt32LE(nameBuf.length, 0);
  const typeBuf = Buffer.from('FloatProperty\0', 'ascii');
  const typeLen = Buffer.alloc(4);
  typeLen.writeUInt32LE(typeBuf.length, 0);
  const meta = Buffer.alloc(13);
  meta.writeUInt32LE(4, 0); // size
  meta.writeUInt32LE(0, 4);
  meta.writeUInt8(0, 8); // guid flag
  meta.writeFloatLE(floatSeconds, 9);
  return Buffer.concat([header, nameLen, nameBuf, typeLen, typeBuf, meta]);
}

describe('Save Playtime & SteamEmu Achievement Reader', () => {
  let rootDir;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-save-reader-'));
  });

  afterEach(() => {
    closeDb();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  test('detectSteamAppIdFromExe reads SteamEmu configs (rune.ini / steam_emu.ini) for cracked games', () => {
    const gameDir = path.join(rootDir, 'Sekiro');
    fs.mkdirSync(gameDir, { recursive: true });
    const exePath = path.join(gameDir, 'sekiro.exe');
    fs.writeFileSync(exePath, 'MZ');
    fs.writeFileSync(path.join(gameDir, 'rune.ini'), '[Settings]\nAppId = 814380\n');

    assert.equal(detectSteamAppIdFromExe(exePath), 814380);
  });

  test('extracts playtime accurately from JSON, XML, INI, and Unreal GVAS .sav formats', () => {
    assert.equal(extractPlaytimeFromJsonText(JSON.stringify({ Data: { playTime: 5400 } })), 90);
    assert.equal(extractPlaytimeFromJsonText(JSON.stringify({ stats: { playtimeMinutes: 145 } })), 145);
    assert.equal(extractPlaytimeFromJsonText(JSON.stringify({ save: { timePlayed: '12:30:00' } })), 750);
    assert.equal(extractPlaytimeFromXmlText('<Save><TimePlayed>7200</TimePlayed></Save>'), 120);
    assert.equal(extractPlaytimeFromIniText('[Save]\nPlayTime=03:15:00\n'), 195);

    const gvasBuf = buildGvasFloatProperty('PlayTime', 18000); // 5 hours
    assert.equal(extractPlaytimeFromGvasBuffer(gvasBuf), 300);
  });

  test('parses CODEX/RUNE achievements.ini and Goldberg achievements.json with completion hint', () => {
    const iniRes = parseSteamEmuAchievementsIni(`
      [ACH_TUTORIAL]
      Achieved=1
      UnlockTime=1760000000
      [ACH_FINAL_BOSS]
      Achieved=1
      UnlockTime=1760050000
      [ACH_OPTIONAL]
      Achieved=0
    `);
    assert.equal(iniRes.unlocked, 2);
    assert.equal(iniRes.total, 3);
    assert.equal(iniRes.completionHint, true);

    const jsonRes = parseSteamEmuAchievementsJson(
      JSON.stringify({
        FIRST_KILL: { earned: true, earned_time: 1760000000 },
        TRUE_ENDING: { earned: true, earned_time: 1760100000 },
        NO_HIT: { earned: false, earned_time: 0 },
      })
    );
    assert.ok(jsonRes);
    assert.equal(jsonRes.unlocked, 2);
    assert.equal(jsonRes.total, 3);
    assert.equal(jsonRes.completionHint, true);
  });

  test('inspectSaveProgressForTarget & inspectSavedGameProgress recover save playtime and SteamEmu achievements for cracked games', () => {
    const dbDir = path.join(rootDir, 'UserData');
    const db = openAccountLibrary('crack-user', dbDir);

    const installDir = path.join(rootDir, 'Games', 'Cyberpunk 2077');
    const saveDir = path.join(rootDir, 'SavedGames', 'CD Projekt Red', 'Cyberpunk 2077', 'ManualSave-0');
    const roamingDir = path.join(rootDir, 'Roaming');
    const goldbergDir = path.join(roamingDir, 'Goldberg SteamEmu Saves', '1091500');
    fs.mkdirSync(path.join(installDir, 'bin', 'x64'), { recursive: true });
    fs.mkdirSync(path.join(installDir, 'bin', 'x64', 'steam_settings'), { recursive: true });
    fs.mkdirSync(saveDir, { recursive: true });
    fs.mkdirSync(goldbergDir, { recursive: true });

    const exePath = path.join(installDir, 'bin', 'x64', 'Cyberpunk2077.exe');
    fs.writeFileSync(exePath, 'MZ');
    fs.writeFileSync(path.join(installDir, 'bin', 'x64', 'steam_emu.ini'), '[Settings]\nAppId=1091500\n');
    fs.writeFileSync(
      path.join(installDir, 'bin', 'x64', 'steam_settings', 'achievements.json'),
      JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ name: `ACH_${i}` })))
    );
    fs.writeFileSync(
      path.join(saveDir, 'metadata.9.json'),
      JSON.stringify({ Data: { metadata: { playTime: 86400 } } }) // 24 hours
    );
    fs.writeFileSync(
      path.join(goldbergDir, 'achievements.json'),
      JSON.stringify({
        ACH_0: { earned: true, earned_time: 1760000000 },
        ACH_MAIN_STORY_COMPLETE: { earned: true, earned_time: 1760100000 },
      })
    );

    const targetRes = inspectSaveProgressForTarget({
      title: 'Cyberpunk 2077',
      exePath,
      savePath: saveDir,
      detectOptions: {
        roamingDir,
        savedGamesDir: path.join(rootDir, 'SavedGames'),
        documentsDir: path.join(rootDir, 'Documents'),
        localDir: path.join(rootDir, 'Local'),
        localLowDir: path.join(rootDir, 'LocalLow'),
      },
    });

    assert.equal(targetRes.saveDetected, true);
    assert.equal(targetRes.playtimeMinutes, 1440);
    assert.equal(targetRes.playtimeSource, 'save_json');
    assert.equal(targetRes.achievementsUnlocked, 2);
    assert.equal(targetRes.achievementsTotal, 10);
    assert.equal(targetRes.completionHint, true);

    // Also test on an existing paused 0-minute game in SQLite
    const game = createGame({
      title: 'Cyberpunk 2077',
      exe_name: 'Cyberpunk2077.exe',
      exe_path: exePath,
      steam_id: 1091500,
      status: 'paused',
      playtime_minutes: 0,
    });
    db.prepare('INSERT INTO save_paths (game_id, source_path, label, enabled) VALUES (?, ?, ?, 1)').run(
      game.id,
      saveDir,
      'ManualSave-0'
    );

    const existingRes = inspectSavedGameProgress(game.id, db);
    assert.equal(existingRes.saveDetected, true);
    assert.equal(existingRes.playtimeMinutes, 1440);
  });
});
