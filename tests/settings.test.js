import test, { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { createTestDb, createTempDirectory, cleanupTempDirectory } from './test-helpers.js';
import {
  loadAppSettings,
  saveAppSettings,
  applyDefaultFpsPublicSharing,
  applyDefaultPsuSilver,
  repairWindowsAppShortcuts,
  FPS_PUBLIC_DEFAULT_KEY,
  PSU_SILVER_DEFAULT_KEY,
  VK_MAP,
} from '../src/main/settings.ts';
import { F6CaptureManager } from '../src/main/f6-capture.ts';
import { getSetting, setSetting } from '../src/main/db.ts';

describe('Settings & Customizable Screenshot Hotkey Suite', () => {
  let db;
  let tempDir;

  beforeEach(() => {
    tempDir = createTempDirectory('gv_settings_test_');
    db = createTestDb(':memory:');
  });

  afterEach(() => {
    if (db) {
      try {
        db.close();
      } catch {}
    }
    cleanupTempDirectory(tempDir);
  });

  it('loads default settings when database has no stored settings', () => {
    const s = loadAppSettings(db);
    assert.equal(s.screenshotEnabled, true);
    assert.equal(s.screenshotHotkey, 'F6');
    assert.equal(s.screenshotHotkeyVk, 0x75);
    assert.equal(s.autoDetectGames, true);
    assert.equal(s.pollIntervalSeconds, 5);
    assert.equal(s.hddMode, true);
    assert.equal(s.autoBackupSaves, true);
    assert.equal(s.autoDriveSyncEnabled, false);
    assert.equal(s.closeToTray, true);
    assert.equal(s.autoUpdateInBackground, true);
    assert.equal(s.appStartupEnabled, true);
    assert.equal(s.shareNowPlayingEnabled, true);
    assert.equal(s.vaultRoot, path.resolve('E:\\SaveVault'));
  });

  it('keeps autoDriveSyncEnabled off by default and persists explicit opt-in', () => {
    assert.equal(loadAppSettings(db).autoDriveSyncEnabled, false);

    saveAppSettings({ autoDriveSyncEnabled: true }, db);
    assert.equal(loadAppSettings(db).autoDriveSyncEnabled, true);

    saveAppSettings({ autoDriveSyncEnabled: false }, db);
    assert.equal(loadAppSettings(db).autoDriveSyncEnabled, false);
  });

  it('keeps shareNowPlayingEnabled on by default and persists explicit opt-out', () => {
    assert.equal(loadAppSettings(db).shareNowPlayingEnabled, true);
    saveAppSettings({ shareNowPlayingEnabled: false }, db);
    assert.equal(loadAppSettings(db).shareNowPlayingEnabled, false);
    saveAppSettings({ shareNowPlayingEnabled: true }, db);
    assert.equal(loadAppSettings(db).shareNowPlayingEnabled, true);
  });

  it('keeps auto-start on by default and honours an explicit opt-out', () => {
    assert.equal(loadAppSettings(db).appStartupEnabled, true);

    saveAppSettings({ appStartupEnabled: false }, db);
    assert.equal(loadAppSettings(db).appStartupEnabled, false);

    saveAppSettings({ appStartupEnabled: true }, db);
    assert.equal(loadAppSettings(db).appStartupEnabled, true);
  });

  it('keeps autoUpdateInBackground on by default and persists explicit opt-out', () => {
    assert.equal(loadAppSettings(db).autoUpdateInBackground, true);

    saveAppSettings({ autoUpdateInBackground: false }, db);
    assert.equal(loadAppSettings(db).autoUpdateInBackground, false);

    saveAppSettings({ autoUpdateInBackground: true }, db);
    assert.equal(loadAppSettings(db).autoUpdateInBackground, true);
  });

  it('keeps vaultRoot alongside mediaBaseDir when mediaBaseDir changes unless customized', () => {
    const updated = saveAppSettings({ mediaBaseDir: 'D:\\GameVault\\Media', autoBackupSaves: false }, db);
    assert.equal(updated.vaultRoot, path.resolve('D:\\GameVault\\SaveVault'));
    assert.equal(updated.autoBackupSaves, false);

    // Custom vaultRoot must be preserved when mediaBaseDir changes later
    saveAppSettings({ vaultRoot: 'F:\\CustomSaves' }, db);
    const afterMediaChange = saveAppSettings({ mediaBaseDir: 'G:\\My Drive\\GameVault' }, db);
    assert.equal(afterMediaChange.vaultRoot, 'F:\\CustomSaves');
  });

  it('persists and retrieves updated settings including hddMode', () => {
    const updated = saveAppSettings({
      screenshotEnabled: false,
      screenshotHotkey: 'F12',
      screenshotHotkeyVk: 0x7b,
      screenshotsDir: 'D:\\TestScreenshots',
      mediaBaseDir: 'D:\\TestMedia',
      hddMode: false,
      autoDetectGames: false,
      pollIntervalSeconds: 3,
      googleApiKey: 'AIzaSyTestKey123',
      googleCseId: 'cse-id-xyz',
    }, db);

    assert.equal(updated.screenshotEnabled, false);
    assert.equal(updated.screenshotHotkey, 'F12');
    assert.equal(updated.screenshotHotkeyVk, 0x7b);
    assert.equal(updated.screenshotsDir, 'D:\\TestScreenshots');
    assert.equal(updated.mediaBaseDir, 'D:\\TestMedia');
    assert.equal(updated.hddMode, false);
    assert.equal(updated.autoDetectGames, false);
    assert.equal(updated.pollIntervalSeconds, 3);
    assert.equal(updated.googleApiKey, 'AIzaSyTestKey123');
    assert.equal(updated.googleCseId, 'cse-id-xyz');

    // Reload from SQLite to verify persistence
    const loaded = loadAppSettings(db);
    assert.equal(loaded.screenshotEnabled, false);
    assert.equal(loaded.screenshotHotkey, 'F12');
    assert.equal(loaded.screenshotHotkeyVk, 0x7b);
    assert.equal(loaded.hddMode, false);
  });

  it('F6CaptureManager dynamically updates hotkey, paths, and enabled state', () => {
    const manager = new F6CaptureManager(db, 'C:\\Temp\\Shots', 'E:\\Game');
    assert.equal(manager.isEnabled, true);
    assert.equal(manager.hotkeyName, 'F6');
    assert.equal(manager.hotkeyVk, 0x75);

    // Disable capture
    manager.setEnabled(false);
    assert.equal(manager.isEnabled, false);
    assert.equal(manager.isF6Down, false);

    // Change hotkey to PrintScreen
    manager.setHotkey('PrintScreen', 0x2c);
    assert.equal(manager.hotkeyName, 'PrintScreen');
    assert.equal(manager.hotkeyVk, 0x2c);

    // Change paths
    manager.setPaths('D:\\NewScreenshots', 'D:\\NewMedia');
    assert.equal(manager.screenshotsDir, 'D:\\NewScreenshots');
    assert.equal(manager.mediaDir, 'D:\\NewMedia');

    // Toggle HDD Mode
    assert.equal(manager.hddMode, true);
    manager.setHddMode(false);
    assert.equal(manager.hddMode, false);

    const status = manager.getStatus();
    assert.equal(status.isEnabled, false);
    assert.equal(status.hddMode, false);
    assert.equal(status.hotkey, 'PrintScreen');
    assert.equal(status.hotkeyVk, 0x2c);
    assert.equal(status.screenshotsDir, 'D:\\NewScreenshots');
    assert.equal(status.mediaDir, 'D:\\NewMedia');
  });

  it('VK_MAP maps common function keys and special keys accurately', () => {
    assert.equal(VK_MAP['F1'], 0x70);
    assert.equal(VK_MAP['F6'], 0x75);
    assert.equal(VK_MAP['F12'], 0x7b);
    assert.equal(VK_MAP['PrintScreen'], 0x2c);
    assert.equal(VK_MAP['ScrollLock'], 0x91);
    assert.equal(VK_MAP['Pause'], 0x13);
  });

  it('applyDefaultFpsPublicSharing migrates legacy false settings once and preserves subsequent opt-out', () => {
    saveAppSettings({ fpsAutoCaptureEnabled: false, fpsAutoShareEnabled: false }, db);
    assert.equal(loadAppSettings(db).fpsAutoCaptureEnabled, false);
    assert.equal(loadAppSettings(db).fpsAutoShareEnabled, false);

    assert.equal(applyDefaultFpsPublicSharing(db), true);
    assert.equal(getSetting(FPS_PUBLIC_DEFAULT_KEY, db), 'done');
    assert.equal(loadAppSettings(db).fpsAutoCaptureEnabled, true);
    assert.equal(loadAppSettings(db).fpsAutoShareEnabled, true);

    saveAppSettings({ fpsAutoShareEnabled: false }, db);
    assert.equal(applyDefaultFpsPublicSharing(db), false);
    assert.equal(loadAppSettings(db).fpsAutoShareEnabled, false);
  });

  it('defaults startup on and retains an explicit opt-out', () => {
    assert.equal(loadAppSettings(db).appStartupEnabled, true);
    saveAppSettings({ appStartupEnabled: false }, db);
    assert.equal(loadAppSettings(db).appStartupEnabled, false);
  });

  it('creates, verifies and repairs Startup links and respects opt-out', () => {
    const exePath = path.resolve('Portable GameVault.exe');
    let link;
    const options = {
      appDataDir: tempDir,
      exePath,
      appUserModelId: 'com.gamevault.app',
      appStartupEnabled: true,
      existsSync: p => path.basename(path.dirname(p)) === 'Startup' && !!link,
      readShortcutLink: () => link,
      writeShortcutLink: (p, op, details) => {
        assert.ok(fs.existsSync(path.dirname(p)));
        link = details;
        return true;
      },
      unlinkSync: () => { link = undefined; },
    };
    const repair = () => repairWindowsAppShortcuts(options);
    assert.equal(repair().updatedStartupLnk, true);
    assert.equal(link.target, exePath);
    assert.equal(link.args, '--hidden');
    assert.equal(repair().updatedStartupLnk, false);
    link.target = path.resolve('Temp', 'GameVault.exe');
    assert.equal(repair().updatedStartupLnk, true);
    assert.equal(link.target, exePath);
    link.args = '';
    options.writeShortcutLink = () => true;
    assert.throws(repair, /verify/);
    options.writeShortcutLink = () => false;
    assert.throws(repair, /verify/);
    options.appStartupEnabled = false;
    assert.equal(repair().removedStaleStartupLnk, true);
    assert.equal(repair().updatedStartupLnk, false);
    assert.equal(link, undefined);
  });

  it('repairWindowsAppShortcuts removes stale Electron.lnk with matching AUMID and repairs Start Menu & Startup shortcuts', () => {
    const appDataDir = path.join('C:', 'Users', 'Test', 'AppData', 'Roaming');
    const exePath = path.join('C:', 'Users', 'Test', 'GameVault', 'GameVault.exe');
    const programsDir = path.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const electronLnk = path.join(programsDir, 'Electron.lnk');
    const startMenuLnk = path.join(programsDir, 'GameVault.lnk');
    const startupLnk = path.join(programsDir, 'Startup', 'GameVault.lnk');

    const links = new Map([
      [
        electronLnk,
        {
          target: 'D:\\dev\\node_modules\\electron\\dist\\electron.exe',
          appUserModelId: 'com.gamevault.app',
          icon: '',
        },
      ],
      [
        startMenuLnk,
        {
          target: exePath,
          appUserModelId: 'electron.app.GameVault',
          icon: '',
        },
      ],
      [
        startupLnk,
        {
          target: exePath,
          args: '--hidden',
          appUserModelId: '',
          icon: 'C:\\Users\\Test\\GameVault\\resources\\app.asar\\assets\\icon.ico',
        },
      ],
    ]);
    const writes = [];
    const unlinked = [];

    const first = repairWindowsAppShortcuts({
      appStartupEnabled: true,
      appDataDir,
      exePath,
      appUserModelId: 'com.gamevault.app',
      existsSync: (p) => links.has(p),
      unlinkSync: (p) => {
        unlinked.push(p);
        links.delete(p);
      },
      readShortcutLink: (p) => links.get(p),
      writeShortcutLink: (p, op, opts) => {
        writes.push({ p, op, opts });
        links.set(p, { ...links.get(p), ...opts });
        return true;
      },
    });

    assert.deepEqual(first, {
      removedStaleElectronLnk: true,
      removedStaleStartupLnk: false,
      updatedStartMenuLnk: true,
      updatedStartupLnk: true,
    });
    assert.deepEqual(unlinked, [electronLnk]);
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[0], {
      p: startMenuLnk,
      op: 'update',
      opts: {
        target: exePath,
        cwd: path.dirname(exePath),
        icon: exePath,
        iconIndex: 0,
        appUserModelId: 'com.gamevault.app',
      },
    });
    assert.deepEqual(writes[1], {
      p: startupLnk,
      op: 'update',
      opts: {
        target: exePath,
        cwd: path.dirname(exePath),
        args: '--hidden',
        icon: exePath,
        iconIndex: 0,
        appUserModelId: 'com.gamevault.app',
      },
    });

    // Subsequent run when shortcuts are already valid is a no-op
    const second = repairWindowsAppShortcuts({
      appStartupEnabled: true,
      appDataDir,
      exePath,
      appUserModelId: 'com.gamevault.app',
      existsSync: (p) => links.has(p),
      unlinkSync: (p) => unlinked.push(p),
      readShortcutLink: (p) => links.get(p),
      writeShortcutLink: () => {
        throw new Error('Should not rewrite valid shortcuts');
      },
    });
    assert.deepEqual(second, {
      removedStaleElectronLnk: false,
      removedStaleStartupLnk: false,
      updatedStartMenuLnk: false,
      updatedStartupLnk: false,
    });

    // Electron.lnk belonging to another AppUserModelID must be preserved
    links.set(electronLnk, {
      target: 'D:\\other\\electron.exe',
      appUserModelId: 'electron.app.OtherTool',
      icon: '',
    });
    const third = repairWindowsAppShortcuts({
      appStartupEnabled: true,
      appDataDir,
      exePath,
      appUserModelId: 'com.gamevault.app',
      existsSync: (p) => links.has(p),
      unlinkSync: () => {
        throw new Error('Should not delete unrelated Electron.lnk');
      },
      readShortcutLink: (p) => links.get(p),
      writeShortcutLink: () => true,
    });
    assert.equal(third.removedStaleElectronLnk, false);
    assert.equal(links.has(electronLnk), true);

    // Hijacked Startup\GameVault.lnk pointing to dev electron.exe is replaced when startup is enabled
    links.set(startupLnk, {
      target: 'C:\\repo\\node_modules\\electron\\dist\\electron.exe',
      args: 'C:\\repo --hidden',
      icon: 'C:\\repo\\assets\\icon.ico',
    });
    const repairedHijack = repairWindowsAppShortcuts({
      appDataDir,
      exePath,
      appUserModelId: 'com.gamevault.app',
      appStartupEnabled: true,
      existsSync: (p) => links.has(p),
      unlinkSync: (p) => links.delete(p),
      readShortcutLink: (p) => links.get(p),
      writeShortcutLink: (p, op, opts) => {
        links.set(p, { ...opts });
        return true;
      },
    });
    assert.equal(repairedHijack.updatedStartupLnk, true);
    assert.equal(links.get(startupLnk).target, exePath);
    assert.equal(links.get(startupLnk).args, '--hidden');

    // Hijacked Startup\GameVault.lnk is removed when startup is disabled in Prod
    links.set(startupLnk, {
      target: 'C:\\repo\\node_modules\\electron\\dist\\electron.exe',
      args: 'C:\\repo --hidden',
    });
    const removedHijack = repairWindowsAppShortcuts({
      appDataDir,
      exePath,
      appUserModelId: 'com.gamevault.app',
      appStartupEnabled: false,
      existsSync: (p) => links.has(p),
      unlinkSync: (p) => links.delete(p),
      readShortcutLink: (p) => links.get(p),
      writeShortcutLink: () => {
        throw new Error('Should unlink rather than rewrite when startup disabled');
      },
    });
    assert.equal(removedHijack.removedStaleStartupLnk, true);
    assert.equal(links.has(startupLnk), false);
  });

  it('defaults powerConfig to 80 Plus Silver (0.88, enabled) & fanLedEnabled true on fresh DB', () => {
    const s = loadAppSettings(db);
    assert.ok(s.powerConfig);
    assert.equal(s.powerConfig.psuEfficiencyEnabled, true);
    assert.equal(s.powerConfig.psuEfficiency, 0.88);
    assert.equal(s.powerConfig.systemBaseEnabled, true);
    assert.equal(s.powerConfig.systemBaseWattsOverride, null);
    assert.equal(s.powerConfig.fanLedEnabled, true);
    assert.equal(s.powerConfig.fanLedWattsOverride, null);
  });

  it('round-trips systemBaseEnabled and systemBaseWattsOverride (custom, 0, null)', () => {
    saveAppSettings({
      powerConfig: {
        systemBaseEnabled: false,
        systemBaseWattsOverride: 27.5,
      },
    }, db);

    const disabled = loadAppSettings(db);
    assert.equal(disabled.powerConfig?.systemBaseEnabled, false);
    assert.equal(disabled.powerConfig?.systemBaseWattsOverride, 27.5);

    saveAppSettings({
      powerConfig: {
        systemBaseEnabled: true,
        systemBaseWattsOverride: 0,
      },
    }, db);
    assert.equal(loadAppSettings(db).powerConfig?.systemBaseEnabled, true);
    assert.equal(loadAppSettings(db).powerConfig?.systemBaseWattsOverride, 0);

    saveAppSettings({
      powerConfig: {
        systemBaseWattsOverride: null,
      },
    }, db);
    assert.equal(loadAppSettings(db).powerConfig?.systemBaseWattsOverride, null);
  });

  it('round-trips fanLedEnabled, fanLedWattsOverride (0 & null), and preserves explicit custom PSU settings', () => {
    // Explicit user opt-out / Bronze PSU setting must be preserved untouched
    saveAppSettings({
      powerConfig: {
        psuEfficiencyEnabled: false,
        psuEfficiency: 0.85,
        fanLedEnabled: false,
        fanLedWattsOverride: 12.5,
      },
    }, db);

    const afterDisable = loadAppSettings(db);
    assert.equal(afterDisable.powerConfig?.psuEfficiencyEnabled, false);
    assert.equal(afterDisable.powerConfig?.psuEfficiency, 0.85);
    assert.equal(afterDisable.powerConfig?.fanLedEnabled, false);
    assert.equal(afterDisable.powerConfig?.fanLedWattsOverride, 12.5);

    // Explicitly saving fanLedWattsOverride = 0 must round-trip as 0 (not null)
    saveAppSettings({
      powerConfig: {
        fanLedEnabled: true,
        fanLedWattsOverride: 0,
      },
    }, db);

    const afterZero = loadAppSettings(db);
    assert.equal(afterZero.powerConfig?.psuEfficiencyEnabled, false);
    assert.equal(afterZero.powerConfig?.psuEfficiency, 0.85);
    assert.equal(afterZero.powerConfig?.fanLedEnabled, true);
    assert.equal(afterZero.powerConfig?.fanLedWattsOverride, 0);

    // Clearing fanLedWattsOverride back to null
    saveAppSettings({
      powerConfig: {
        fanLedWattsOverride: null,
      },
    }, db);

    const afterNull = loadAppSettings(db);
    assert.equal(afterNull.powerConfig?.fanLedWattsOverride, null);
    assert.equal(afterNull.powerConfig?.psuEfficiencyEnabled, false);
    assert.equal(afterNull.powerConfig?.psuEfficiency, 0.85);
  });

  it('applyDefaultPsuSilver migrates legacy disabled PSU once to 80 Plus Silver (0.88) and preserves opt-out or custom enabled PSU', () => {
    // 1. Legacy DB stored psuEfficiencyEnabled: false, psuEfficiency: 0.85
    saveAppSettings({
      powerConfig: {
        psuEfficiencyEnabled: false,
        psuEfficiency: 0.85,
      },
    }, db);
    assert.equal(loadAppSettings(db).powerConfig?.psuEfficiencyEnabled, false);

    assert.equal(applyDefaultPsuSilver(db), true);
    assert.equal(getSetting(PSU_SILVER_DEFAULT_KEY, db), 'done');
    assert.equal(loadAppSettings(db).powerConfig?.psuEfficiencyEnabled, true);
    assert.equal(loadAppSettings(db).powerConfig?.psuEfficiency, 0.88);

    // Subsequent user opt-out must be preserved when migration runs again
    saveAppSettings({
      powerConfig: {
        psuEfficiencyEnabled: false,
        psuEfficiency: 0.85,
      },
    }, db);
    assert.equal(applyDefaultPsuSilver(db), false);
    assert.equal(loadAppSettings(db).powerConfig?.psuEfficiencyEnabled, false);
    assert.equal(loadAppSettings(db).powerConfig?.psuEfficiency, 0.85);

    // 2. Existing DB with already-enabled custom Gold PSU (0.90) must stay untouched
    setSetting(PSU_SILVER_DEFAULT_KEY, '', db);
    saveAppSettings({
      powerConfig: {
        psuEfficiencyEnabled: true,
        psuEfficiency: 0.90,
      },
    }, db);
    assert.equal(applyDefaultPsuSilver(db), false);
    assert.equal(getSetting(PSU_SILVER_DEFAULT_KEY, db), 'done');
    assert.equal(loadAppSettings(db).powerConfig?.psuEfficiencyEnabled, true);
    assert.equal(loadAppSettings(db).powerConfig?.psuEfficiency, 0.90);
  });
});
