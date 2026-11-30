import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {
  initDb,
  closeDb,
  getGameById,
  getGameByTitle,
  createGame,
  addSavePath,
  getSetting,
  setSetting,
  getSaveBackups,
  getSaveBackupById,
} from '../src/main/db.ts';
import {
  resolveVaultRoot,
  setVaultRoot,
  initSaveVault,
  deriveVaultRootFromMediaDir,
  detectSaveLocations,
  backupSavesNow,
  restoreSaveBackup,
  deleteSaveBackup,
  reindexVault,
  getSaveProfileInfo,
  setSaveProfileInfo,
  switchToMySave,
  revertToHostSave,
  applySaveBackup,
  updateSaveBackupMetadata,
  setGameRunningCheck,
  getSavesList,
  autoBackupAfterSession,
} from '../src/main/save-manager.ts';
import { getSavePaths } from '../src/main/db.ts';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `gamevault-${prefix}-`));
}

function writeSaveFile(dir, relativeName, content) {
  const fullPath = path.join(dir, relativeName);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf-8');
  return fullPath;
}

describe('Save Vault (backup / restore save game)', () => {
  let tmpRoots = [];

  const newTmp = (prefix) => {
    const dir = makeTempDir(prefix);
    tmpRoots.push(dir);
    return dir;
  };

  beforeEach(() => {
    initDb(':memory:');
    tmpRoots = [];
  });

  afterEach(() => {
    closeDb();
    for (const dir of tmpRoots) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  });

  describe('Vault root resolution & marker files', () => {
    test('setVaultRoot creates marker + pointer file and persists the setting', () => {
      const vaultRoot = newTmp('vault');
      const docsDir = newTmp('docs');

      const info = setVaultRoot(vaultRoot, { documentsDir: docsDir });

      assert.equal(info.root, path.resolve(vaultRoot));
      assert.equal(info.markerFound, true);
      assert.equal(info.isDirectory, true);
      assert.equal(info.configured, true);
      assert.equal(
        getSetting('save_vault_root'),
        path.resolve(vaultRoot),
        'vault root must be persisted in app_settings'
      );

      const markerPath = path.join(vaultRoot, 'gamevault.vault.json');
      assert.ok(fs.existsSync(markerPath), 'marker file must exist');

      const pointerPath = path.join(docsDir, 'GameVault', 'savevault.json');
      assert.ok(fs.existsSync(pointerPath), 'Documents pointer file must exist');
      const pointer = JSON.parse(fs.readFileSync(pointerPath, 'utf-8'));
      assert.equal(path.resolve(pointer.vaultRoot), path.resolve(vaultRoot));

      const resolved = resolveVaultRoot({ documentsDir: docsDir });
      assert.equal(resolved.root, path.resolve(vaultRoot));
      assert.equal(resolved.configured, true);
    });

    test('initSaveVault adopts vault from Documents pointer on fresh install (reindex)', () => {
      const vaultRoot = newTmp('vault');
      const docsDir = newTmp('docs');

      // Simulate a vault written by a previous install: marker + game slot + manifest
      fs.mkdirSync(vaultRoot, { recursive: true });
      fs.writeFileSync(
        path.join(vaultRoot, 'gamevault.vault.json'),
        JSON.stringify({ app: 'GameVault', version: 1 }),
        'utf-8'
      );
      const slotDir = path.join(vaultRoot, 'Elden Ring', '2026-01-02_120000');
      fs.mkdirSync(slotDir, { recursive: true });
      const savedFile = path.join(slotDir, '1_Elden Ring', 'save.dat');
      writeSaveFile(slotDir, '1_Elden Ring', 'old-save-content');
      fs.writeFileSync(
        path.join(slotDir, 'manifest.json'),
        JSON.stringify({
          app: 'GameVault',
          version: 1,
          gameId: 9999, // stale id — must re-resolve by title
          gameTitle: 'Elden Ring',
          exeName: 'eldenring.exe',
          slotTime: '2026-01-02_120000',
          trigger: 'manual',
          totalFiles: 1,
          totalBytes: Buffer.byteLength('old-save-content'),
          sources: [{ sourcePath: 'C:\\old\\install\\Saved', folderName: '1_Elden Ring', files: 1, bytes: 17 }],
        }),
        'utf-8'
      );
      fs.mkdirSync(path.join(docsDir, 'GameVault'), { recursive: true });
      fs.writeFileSync(
        path.join(docsDir, 'GameVault', 'savevault.json'),
        JSON.stringify({ vaultRoot }),
        'utf-8'
      );

      const info = initSaveVault({ documentsDir: docsDir });

      assert.equal(getSetting('save_vault_root'), path.resolve(vaultRoot), 'pointer root must be adopted');
      assert.equal(info.markerFound, true);

      // Old vault content is fully recognized again, including the game row
      const backups = getSaveBackups(1);
      assert.equal(backups.length, 1, 'backup row must be re-indexed');
      assert.equal(backups[0].slot_time, '2026-01-02_120000');
      const game = getGameById(1);
      assert.ok(game, 'game record must be recreated from manifest');
      assert.equal(game.title, 'Elden Ring');
      assert.ok(fs.existsSync(backups[0].backup_dir), 'indexed dir must exist on disk');
    });

    test('reindexVault refuses folders without the GameVault marker', () => {
      const notVault = newTmp('notvault');
      const summary = reindexVault(notVault);
      assert.equal(summary.backupsReindexed, 0);
      assert.equal(summary.gamesFound, 0);
    });
  });

  describe('Save location detection', () => {
    test('finds save folders in Documents/My Games, Roaming and LocalLow', () => {
      const game = createGame({ title: 'Elden Ring', exe_name: 'eldenring.exe' });

      const docs = newTmp('docs');
      const roaming = newTmp('roaming');
      const localLow = newTmp('locallow');

      writeSaveFile(path.join(docs, 'My Games', 'Elden Ring'), 'slot1.sav', 'data');
      writeSaveFile(path.join(roaming, 'EldenRing'), 'settings.cfg', 'cfg');
      writeSaveFile(path.join(localLow, 'Elden Ring'), 'unity.save', 'unity');

      const candidates = detectSaveLocations(game, {
        documentsDir: docs,
        roamingDir: roaming,
        localDir: newTmp('local'),
        localLowDir: localLow,
        savedGamesDir: newTmp('savedgames'),
        exePath: null,
      });

      const byName = new Map(candidates.map((c) => [path.basename(c.path), c]));
      assert.ok(byName.has('Elden Ring'), 'Documents/My Games match');
      assert.ok(byName.has('EldenRing'), 'Roaming match');
      const found = byName.get('Elden Ring');
      assert.equal(found.confidence, 'high');
      assert.ok(found.fileCount >= 1);
      assert.ok(found.sizeBytes > 0);
    });

    test('detects generic Saved folder next to the game install dir', () => {
      const game = createGame({ title: 'Cyberpunk 2077', exe_name: 'Cyberpunk2077.exe' });

      const installDir = newTmp('install');
      const exePath = path.join(installDir, 'bin', 'x64', 'Cyberpunk2077.exe');
      writeSaveFile(exePath, '', 'fake exe');
      writeSaveFile(path.join(installDir, 'Saved', 'SaveGames'), 'cp2077.sav', 'ue4-save');

      const candidates = detectSaveLocations(game, {
        documentsDir: newTmp('docs'),
        roamingDir: newTmp('roaming'),
        localDir: newTmp('local'),
        localLowDir: newTmp('locallow'),
        savedGamesDir: newTmp('savedgames'),
        exePath,
      });

      const savedCandidate = candidates.find((c) => c.path === path.join(installDir, 'Saved'));
      assert.ok(savedCandidate, 'install-dir Saved folder must be detected');
      assert.equal(savedCandidate.matchReason, 'install_dir');
    });

    test('returns nothing for unrelated folders', () => {
      const game = createGame({ title: 'Hades', exe_name: 'Hades.exe' });
      const docs = newTmp('docs');
      writeSaveFile(path.join(docs, 'My Games', 'Completely Different Game'), 'x.sav', 'x');

      const candidates = detectSaveLocations(game, {
        documentsDir: docs,
        roamingDir: newTmp('roaming'),
        localDir: newTmp('local'),
        localLowDir: newTmp('locallow'),
        savedGamesDir: newTmp('savedgames'),
        exePath: null,
      });
      assert.equal(candidates.length, 0);
    });
  });

  describe('Backup & restore roundtrip', () => {
    test('backup copies save folder into vault with manifest, restore brings it back', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Hollow Knight', exe_name: 'hollow_knight.exe' });

      const saveDir = path.join(docs, 'My Games', 'Hollow Knight');
      writeSaveFile(saveDir, 'user1.dat', 'progress-v1');
      writeSaveFile(saveDir, 'settings.json', '{"volume":1}');

      addSavePath(game.id, saveDir, 'My Games');
      assert.throws(() => addSavePath(game.id, saveDir), /already configured/, 'duplicate path must be rejected');

      // No paths -> clear error
      assert.throws(() => backupSavesNow(game.id + 123, undefined, { vaultRoot }), /not found/i);

      const result = backupSavesNow(game.id, undefined, { vaultRoot, documentsDir: docs });
      assert.equal(result.sources.length, 1);
      assert.equal(result.sources[0].status, 'copied');
      assert.equal(result.totalFiles, 2);
      assert.ok(result.totalBytes > 0);

      const manifestPath = path.join(result.backupDir, 'manifest.json');
      assert.ok(fs.existsSync(manifestPath), 'manifest.json must exist in the slot');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      assert.equal(manifest.gameTitle, 'Hollow Knight');
      assert.equal(manifest.sources[0].sourcePath, path.resolve(saveDir));
      assert.ok(fs.existsSync(path.join(result.backupDir, manifest.sources[0].folderName, 'user1.dat')));

      // Human-browsable vault layout: <Vault>/Hollow Knight/<timestamp>/...
      assert.equal(path.basename(path.dirname(result.backupDir)), 'Hollow Knight');

      // Play further: modify the save after the backup
      writeSaveFile(saveDir, 'user1.dat', 'progress-v2-ruined');
      fs.rmSync(path.join(saveDir, 'settings.json'), { force: true });

      const restore = restoreSaveBackup(result.backupId, { vaultRoot, documentsDir: docs });
      assert.equal(restore.errors.length, 0);
      assert.equal(restore.restored.length, 1);
      assert.ok(restore.safetyBackupId !== null, 'pre-restore safety backup must be created');
      assert.equal(fs.readFileSync(path.join(saveDir, 'user1.dat'), 'utf-8'), 'progress-v1');
      assert.equal(fs.readFileSync(path.join(saveDir, 'settings.json'), 'utf-8'), '{"volume":1}');

      // The safety snapshot is recorded as its own backup
      const safetyRow = getSaveBackups(game.id).find((b) => b.id === restore.safetyBackupId);
      assert.ok(safetyRow, 'safety backup row exists');
      assert.equal(safetyRow.trigger, 'pre_restore');
    });

    test('restore after the game folder was deleted skips the safety net', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Reinstall Target' });
      const saveDir = path.join(docs, 'ReinstallTarget', 'Saves');
      writeSaveFile(saveDir, 'slot0.sav', 'gold-v1');
      addSavePath(game.id, saveDir);

      const result = backupSavesNow(game.id, undefined, { vaultRoot, documentsDir: docs });

      // "Delete the game" — everything gone
      fs.rmSync(saveDir, { recursive: true, force: true });

      const restore = restoreSaveBackup(result.backupId, { vaultRoot, documentsDir: docs });
      assert.equal(restore.errors.length, 0);
      assert.equal(restore.safetyBackupId, null, 'nothing current to protect');
      assert.equal(fs.readFileSync(path.join(saveDir, 'slot0.sav'), 'utf-8'), 'gold-v1');
    });

    test('restore works after a full app+db wipe via reindex (cài lại app)', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Stardew Valley', exe_name: 'Stardew Valley.exe' });

      const saveDir = path.join(docs, 'StardewValley', 'Saves');
      writeSaveFile(saveDir, 'Farm_1234/SaveGameInfo', 'xml-state-1');
      addSavePath(game.id, saveDir);
      const result = backupSavesNow(game.id, 'trước khi cài lại win', { vaultRoot, documentsDir: docs });

      fs.rmSync(saveDir, { recursive: true, force: true });

      // Fresh database (as after reinstalling the app)
      closeDb();
      initDb(':memory:');

      const summary = reindexVault(vaultRoot);
      assert.equal(summary.backupsReindexed, 1);
      assert.ok(summary.gamesFound >= 1, 'game recreated');

      const revivedGame = getGameByTitle('Stardew Valley');
      assert.ok(revivedGame, 'game must be recreated from manifest title');
      const backups = getSaveBackups(revivedGame.id);
      assert.ok(backups.length >= 1);
      assert.equal(backups[0].note, 'trước khi cài lại win');

      const restore = restoreSaveBackup(backups[0].id, { vaultRoot, documentsDir: docs });
      assert.equal(restore.errors.length, 0);
      assert.equal(
        fs.readFileSync(path.join(saveDir, 'Farm_1234', 'SaveGameInfo'), 'utf-8'),
        'xml-state-1'
      );
    });

    test('missing/empty save folders are skipped and never produce empty slots', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Missing Folder Game' });

      addSavePath(game.id, path.join(docs, 'Nope', 'Missing'));
      assert.throws(
        () => backupSavesNow(game.id, undefined, { vaultRoot }),
        /Không có dữ liệu save nào/,
        'all-skipped backup must fail loudly'
      );
      assert.equal(getSaveBackups(game.id).length, 0, 'no row for a failed backup');
    });

    test('deleteSaveBackup removes both the folder and the row', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Delete Me Game' });
      const saveDir = path.join(docs, 'DeleteMe', 'Saves');
      writeSaveFile(saveDir, 'a.sav', 'a');
      addSavePath(game.id, saveDir);

      const result = backupSavesNow(game.id, undefined, { vaultRoot, documentsDir: docs });
      assert.ok(fs.existsSync(result.backupDir));

      assert.equal(deleteSaveBackup(result.backupId), true);
      assert.equal(fs.existsSync(result.backupDir), false, 'vault folder removed');
      assert.equal(getSaveBackups(game.id).length, 0, 'row removed');
      assert.throws(() => deleteSaveBackup(result.backupId), /not found/i);
    });

    test('two backups in the same second get unique slot folders', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Rapid Game' });
      const saveDir = path.join(docs, 'RapidGame', 'Saves');
      writeSaveFile(saveDir, 'a.sav', '1');
      addSavePath(game.id, saveDir);

      const first = backupSavesNow(game.id, undefined, { vaultRoot, documentsDir: docs });
      writeSaveFile(saveDir, 'a.sav', '2');
      const second = backupSavesNow(game.id, undefined, { vaultRoot, documentsDir: docs });

      assert.notEqual(first.backupDir, second.backupDir);
      assert.equal(getSaveBackups(game.id).length, 2);
    });
  });

  describe('Settings storage', () => {
    test('get/set/delete setting roundtrip', () => {
      assert.equal(getSetting('nonexistent'), null);
      setSetting('some_key', 'value-1');
      assert.equal(getSetting('some_key'), 'value-1');
      setSetting('some_key', 'value-2');
      assert.equal(getSetting('some_key'), 'value-2');
    });
  });

  describe('Save Profile Swapper (Host vs My Save)', () => {
    test('full lifecycle: host save snapshot -> switch to my save -> play -> revert to host save', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Cyberpunk 2077' });
      const saveDir = path.join(docs, 'CD Projekt Red', 'Cyberpunk 2077');
      addSavePath(game.id, saveDir);

      // 1. Host machine has its own original save
      writeSaveFile(saveDir, 'manualsave-0.dat', 'ORIGINAL_HOST_DATA_LEVEL_50');

      // 2. User has a personal save backup (or previously synced)
      writeSaveFile(saveDir, 'manualsave-0.dat', 'MY_PERSONAL_DATA_LEVEL_10');
      const myBackup = backupSavesNow(game.id, 'My Personal Save', {
        vaultRoot,
        documentsDir: docs,
        trigger: 'my_save',
      });
      assert.equal(myBackup.sources[0].status, 'copied');

      // Put host save back onto disk before switching
      writeSaveFile(saveDir, 'manualsave-0.dat', 'ORIGINAL_HOST_DATA_LEVEL_50');

      // Initial profile state
      const initialProfile = getSaveProfileInfo(game.id);
      assert.equal(initialProfile.activeProfile, 'host'); // machine starts in host profile

      // 3. User clicks "Switch to My Save"
      const swapToMine = switchToMySave(game.id, {
        vaultRoot,
        documentsDir: docs,
        targetBackupId: myBackup.backupId,
      });

      assert.equal(swapToMine.success, true);
      assert.equal(swapToMine.targetProfile, 'my_save');

      // Verify on-disk file is now user's save!
      const currentSaveOnDisk = fs.readFileSync(path.join(saveDir, 'manualsave-0.dat'), 'utf-8');
      assert.equal(currentSaveOnDisk, 'MY_PERSONAL_DATA_LEVEL_10');

      // Verify a host snapshot was created and tagged
      const profileAfterMine = getSaveProfileInfo(game.id);
      assert.equal(profileAfterMine.activeProfile, 'my_save');
      assert.ok(profileAfterMine.hostBackupId !== null);
      const hostBackup = getSaveBackupById(profileAfterMine.hostBackupId);
      assert.equal(hostBackup.trigger, 'host_snapshot');

      // 4. User plays the game, advancing their progress!
      writeSaveFile(saveDir, 'manualsave-0.dat', 'MY_PERSONAL_DATA_LEVEL_15_AFTER_PLAYING');

      // 5. User prepares to return the machine, clicks "Revert to Host Save"
      const revertResult = revertToHostSave(game.id, {
        vaultRoot,
        documentsDir: docs,
      });

      assert.equal(revertResult.success, true);
      assert.equal(revertResult.targetProfile, 'host');

      // Verify on-disk file has been perfectly restored to Host's original save!
      const restoredSaveOnDisk = fs.readFileSync(path.join(saveDir, 'manualsave-0.dat'), 'utf-8');
      assert.equal(restoredSaveOnDisk, 'ORIGINAL_HOST_DATA_LEVEL_50');

      // Verify user's played progress was also preserved in a my_save snapshot
      const allBackups = getSaveBackups(game.id);
      const latestMySave = allBackups.find(
        (b) => b.trigger === 'my_save' && b.id !== myBackup.backupId
      );
      assert.ok(latestMySave !== undefined, 'User progress before revert must be snapshotted');
      assert.ok(latestMySave.note.includes('Tiến độ của tôi'));

      // Check final profile info
      const finalProfile = getSaveProfileInfo(game.id);
      assert.equal(finalProfile.activeProfile, 'host');
    });

    test('blocks save swap and restore when game process is running', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Running Game', exe_name: 'game.exe' });
      const saveDir = path.join(docs, 'RunningGame', 'Saves');
      writeSaveFile(saveDir, 'save.dat', 'progress');
      addSavePath(game.id, saveDir);

      const backup = backupSavesNow(game.id, 'backup', { vaultRoot, documentsDir: docs });

      // Mock game as running
      setGameRunningCheck((id) => id === game.id);

      assert.throws(
        () => switchToMySave(game.id, { vaultRoot, documentsDir: docs }),
        /Game đang chạy/i
      );
      assert.throws(
        () => revertToHostSave(game.id, { vaultRoot, documentsDir: docs }),
        /Game đang chạy/i
      );
      assert.throws(
        () => applySaveBackup(game.id, backup.backupId, 'my_save', { vaultRoot, documentsDir: docs }),
        /Game đang chạy/i
      );

      // Reset mock
      setGameRunningCheck(null);
    });

    test('updateSaveBackupMetadata updates trigger tag, note, and manifest.json', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Tagged Game' });
      const saveDir = path.join(docs, 'TaggedGame', 'Saves');
      writeSaveFile(saveDir, 'save.dat', 'data');
      addSavePath(game.id, saveDir);

      const backup = backupSavesNow(game.id, 'Initial Note', {
        vaultRoot,
        documentsDir: docs,
        trigger: 'manual',
      });

      const updated = updateSaveBackupMetadata(backup.backupId, {
        trigger: 'host_snapshot',
        note: 'Saved from Host PC at LAN Party',
      });

      assert.equal(updated.trigger, 'host_snapshot');
      assert.equal(updated.note, 'Saved from Host PC at LAN Party');

      // Verify row in DB
      const row = getSaveBackupById(backup.backupId);
      assert.equal(row.trigger, 'host_snapshot');
      assert.equal(row.note, 'Saved from Host PC at LAN Party');

      // Verify manifest.json on disk
      const manifestPath = path.join(backup.backupDir, 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      assert.equal(manifest.trigger, 'host_snapshot');
      assert.equal(manifest.note, 'Saved from Host PC at LAN Party');
    });

    test('getSavesList returns profileInfo with active profile and status', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Profile List Game' });

      const list = getSavesList(game.id, { vaultRoot, documentsDir: docs });
      assert.ok(list.profileInfo !== undefined);
      assert.equal(list.profileInfo.gameId, game.id);
      assert.equal(list.profileInfo.isGameRunning, false);
    });
  });

  describe('Sibling Vault layout, advanced detection & autoBackupAfterSession', () => {
    test('deriveVaultRootFromMediaDir places SaveVault alongside the media folder', () => {
      assert.equal(deriveVaultRootFromMediaDir('E:\\Game'), path.resolve('E:\\SaveVault'));
      assert.equal(deriveVaultRootFromMediaDir('D:\\Media\\Screenshots'), path.resolve('D:\\Media\\SaveVault'));
      assert.equal(deriveVaultRootFromMediaDir('G:\\My Drive\\GameVault'), path.resolve('G:\\My Drive\\SaveVault'));
    });

    test('detects Unity LocalLow/<Company>/<Product>, Unreal <Project>/Saved/SaveGames, Steam userdata, and skips junk-only folders', () => {
      const docs = newTmp('docs');
      const local = newTmp('local');
      const localLow = newTmp('locallow');
      const roaming = newTmp('roaming');
      const steamRoot = newTmp('steam');

      // 1. Unity game with app.info
      const unityInstall = newTmp('unity-game');
      const unityExe = writeSaveFile(unityInstall, 'HollowKnight.exe', 'exe');
      writeSaveFile(path.join(unityInstall, 'HollowKnight_Data'), 'app.info', 'Team Cherry\nHollow Knight\n');
      writeSaveFile(path.join(localLow, 'Team Cherry', 'Hollow Knight'), 'user1.dat', 'hk-save');
      const unityGame = createGame({ title: 'Hollow Knight', exe_name: 'HollowKnight.exe', exe_path: unityExe });

      const unityCandidates = detectSaveLocations(unityGame, {
        documentsDir: docs,
        roamingDir: roaming,
        localDir: local,
        localLowDir: localLow,
        savedGamesDir: newTmp('savedgames'),
      });
      const unityMatch = unityCandidates.find((c) => c.path === path.join(localLow, 'Team Cherry', 'Hollow Knight'));
      assert.ok(unityMatch, 'Unity LocalLow/<Company>/<Product> must be detected');
      assert.equal(unityMatch.confidence, 'high');

      // 2. Unreal project codename (e.g. b1 != Black Myth Wukong)
      const ueInstall = newTmp('ue-game');
      const ueExe = writeSaveFile(path.join(ueInstall, 'b1', 'Binaries', 'Win64'), 'b1-Win64-Shipping.exe', 'exe');
      writeSaveFile(path.join(ueInstall, 'b1', 'Content', 'Paks'), 'pakchunk0.pak', 'pak');
      writeSaveFile(path.join(local, 'b1', 'Saved', 'SaveGames'), 'ArchiveSaveFile.sav', 'wukong');
      writeSaveFile(path.join(local, 'b1', 'Saved', 'CrashDumps'), 'crash.dmp', 'junk');
      const ueGame = createGame({ title: 'Black Myth Wukong', exe_name: 'b1-Win64-Shipping.exe', exe_path: ueExe });

      const ueCandidates = detectSaveLocations(ueGame, {
        documentsDir: docs,
        roamingDir: roaming,
        localDir: local,
        localLowDir: localLow,
        savedGamesDir: newTmp('savedgames'),
      });
      const ueMatch = ueCandidates.find((c) => c.path === path.join(local, 'b1', 'Saved', 'SaveGames'));
      assert.ok(ueMatch, 'Unreal project SaveGames must be detected cleanly');
      assert.equal(ueMatch.confidence, 'high');

      // 3. Steam AppID via steam_appid.txt -> Steam userdata/<uid>/<appid>/remote
      const steamInstall = newTmp('steam-game');
      const steamExe = writeSaveFile(steamInstall, 'sekiro.exe', 'exe');
      writeSaveFile(steamInstall, 'steam_appid.txt', '814380');
      writeSaveFile(path.join(steamRoot, 'userdata', '12345678', '814380', 'remote'), 'S0000.sl2', 'sekiro-save');
      const steamGame = createGame({ title: 'Sekiro Shadows Die Twice', exe_name: 'sekiro.exe', exe_path: steamExe });

      const steamCandidates = detectSaveLocations(steamGame, {
        documentsDir: docs,
        roamingDir: roaming,
        localDir: local,
        localLowDir: localLow,
        savedGamesDir: newTmp('savedgames'),
        steamRoots: [steamRoot],
      });
      const steamMatch = steamCandidates.find(
        (c) => c.path === path.join(steamRoot, 'userdata', '12345678', '814380', 'remote')
      );
      assert.ok(steamMatch, 'Steam userdata/<uid>/<appid>/remote must be detected');
      assert.equal(steamMatch.confidence, 'high');

      // 4. False positive check: folder with ONLY .log / .dmp files is rejected
      const junkGame = createGame({ title: 'Junk Only Test', exe_name: 'junkonly.exe' });
      writeSaveFile(path.join(local, 'Junk Only Test'), 'error.log', 'log');
      writeSaveFile(path.join(local, 'Junk Only Test'), 'minidump.dmp', 'dmp');
      const junkCandidates = detectSaveLocations(junkGame, {
        documentsDir: docs,
        roamingDir: roaming,
        localDir: local,
        localLowDir: localLow,
        savedGamesDir: newTmp('savedgames'),
        exePath: null,
      });
      assert.equal(junkCandidates.length, 0, 'log/dmp-only folder must be rejected');
    });

    test('backupSavesNow skips ShaderCache and CrashDumps subdirectories', () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const game = createGame({ title: 'Cache Filter Game' });
      const saveDir = path.join(docs, 'My Games', 'Cache Filter Game');
      writeSaveFile(saveDir, 'slot1.sav', 'real-save');
      writeSaveFile(path.join(saveDir, 'ShaderCache'), 'huge.bin', 'junk-cache');
      writeSaveFile(path.join(saveDir, 'CrashDumps'), 'crash.dmp', 'junk-dump');
      addSavePath(game.id, saveDir);

      const res = backupSavesNow(game.id, undefined, { vaultRoot, documentsDir: docs });
      assert.equal(res.totalFiles, 1, 'only the real save file should be copied');
    });

    test('autoBackupAfterSession auto-discovers saves, deduplicates unchanged runs, and prunes old auto slots', async () => {
      const vaultRoot = newTmp('vault');
      const docs = newTmp('docs');
      const localLow = newTmp('locallow');
      const installDir = newTmp('auto-game');
      const exePath = writeSaveFile(installDir, 'AutoGame.exe', 'exe');
      writeSaveFile(path.join(installDir, 'AutoGame_Data'), 'app.info', 'AutoStudio\nAuto Game\n');
      const realSaveDir = path.join(localLow, 'AutoStudio', 'Auto Game');
      writeSaveFile(realSaveDir, 'save0.sav', 'progress-1');

      const game = createGame({ title: 'Auto Game', exe_name: 'AutoGame.exe', exe_path: exePath });

      // 1. First session end: auto-discovers path & creates auto_session backup
      const first = await autoBackupAfterSession(game.id, {
        vaultRoot,
        documentsDir: docs,
        roamingDir: newTmp('roaming'),
        localDir: newTmp('local'),
        localLowDir: localLow,
        savedGamesDir: newTmp('savedgames'),
        enableWebLookup: false,
        durationMinutes: 25,
        maxRetention: 2,
      });
      assert.equal(first.status, 'backed_up');
      assert.equal(first.autoRegisteredPaths.length, 1);
      assert.equal(getSavePaths(game.id).length, 1);

      // Keep a manual backup to verify pruning never deletes non-auto backups
      backupSavesNow(game.id, 'Manual milestone', { vaultRoot, documentsDir: docs, trigger: 'manual' });

      // 2. Second session end with identical save files: skipped as unchanged
      const unchanged = await autoBackupAfterSession(game.id, {
        vaultRoot,
        documentsDir: docs,
        enableWebLookup: false,
        maxRetention: 2,
      });
      assert.equal(unchanged.status, 'unchanged');

      // 3. Two more sessions with modified save files -> prunes oldest auto_session slot beyond maxRetention=2
      writeSaveFile(realSaveDir, 'save0.sav', 'progress-2-updated');
      const second = await autoBackupAfterSession(game.id, {
        vaultRoot,
        documentsDir: docs,
        enableWebLookup: false,
        maxRetention: 2,
      });
      assert.equal(second.status, 'backed_up');

      writeSaveFile(realSaveDir, 'save0.sav', 'progress-3-updated-longer');
      const third = await autoBackupAfterSession(game.id, {
        vaultRoot,
        documentsDir: docs,
        enableWebLookup: false,
        maxRetention: 2,
      });
      assert.equal(third.status, 'backed_up');
      assert.equal(third.prunedCount, 1);

      const allBackups = getSaveBackups(game.id);
      const autoBackups = allBackups.filter((b) => b.trigger === 'auto_session');
      const manualBackups = allBackups.filter((b) => b.trigger === 'manual');
      assert.equal(autoBackups.length, 2, 'only maxRetention auto_session backups kept');
      assert.equal(manualBackups.length, 1, 'manual backup must never be pruned');
    });
  });
});
