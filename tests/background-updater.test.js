import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTempDirectory, cleanupTempDirectory } from './test-helpers.js';
import {
  SILENT_RESTART_MARKER_FILE,
  POST_SESSION_COOLDOWN_MS,
  MIN_HIDDEN_GRACE_MS,
  markSilentUpdateRestart,
  clearSilentUpdateRestart,
  consumeSilentUpdateRestart,
  canWriteInstallDirWithoutElevation,
  evaluateBackgroundAutoInstall,
} from '../src/main/background-updater.ts';

function createBaseReadyInput(overrides = {}) {
  const now = 1_700_000_000_000;
  return {
    isPackaged: true,
    enabled: true,
    updateDownloaded: true,
    installTriggered: false,
    canWriteInstallDir: true,
    windowVisible: false,
    activeGamesCount: 0,
    hasActiveFpsCapture: false,
    hasActiveDriveSync: false,
    hasPendingPostSessionWork: false,
    changingAccount: false,
    lastWindowHiddenAt: now - MIN_HIDDEN_GRACE_MS - 1_000,
    lastSessionEndedAt: now - POST_SESSION_COOLDOWN_MS - 1_000,
    updateDownloadedAt: now - MIN_HIDDEN_GRACE_MS - 1_000,
    now,
    ...overrides,
  };
}

describe('Background Auto-Updater Helpers', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = createTempDirectory('gv_bg_updater_test_');
  });

  afterEach(() => {
    cleanupTempDirectory(tempDir);
  });

  describe('Silent restart one-shot marker', () => {
    it('marks, consumes once, and removes the marker file', () => {
      const now = 1_700_000_000_000;
      const ok = markSilentUpdateRestart(tempDir, { targetVersion: '1.0.37', now });
      assert.equal(ok, true);

      const markerPath = path.join(tempDir, SILENT_RESTART_MARKER_FILE);
      assert.equal(fs.existsSync(markerPath), true);

      assert.equal(consumeSilentUpdateRestart(tempDir, { now: now + 10_000 }), true);
      assert.equal(fs.existsSync(markerPath), false);
      // Second consumption must return false (one-shot)
      assert.equal(consumeSilentUpdateRestart(tempDir, { now: now + 10_001 }), false);
    });

    it('returns false and cleans up expired markers', () => {
      const now = 1_700_000_000_000;
      markSilentUpdateRestart(tempDir, { targetVersion: '1.0.37', now, ttlMs: 5_000 });
      const markerPath = path.join(tempDir, SILENT_RESTART_MARKER_FILE);
      assert.equal(fs.existsSync(markerPath), true);

      assert.equal(consumeSilentUpdateRestart(tempDir, { now: now + 6_000 }), false);
      assert.equal(fs.existsSync(markerPath), false);
    });

    it('returns false and cleans up corrupted JSON markers', () => {
      const markerPath = path.join(tempDir, SILENT_RESTART_MARKER_FILE);
      fs.writeFileSync(markerPath, '{not-valid-json', 'utf8');

      assert.equal(consumeSilentUpdateRestart(tempDir), false);
      assert.equal(fs.existsSync(markerPath), false);
    });

    it('clears a pending marker via clearSilentUpdateRestart', () => {
      markSilentUpdateRestart(tempDir, { targetVersion: '1.0.37' });
      clearSilentUpdateRestart(tempDir);
      assert.equal(consumeSilentUpdateRestart(tempDir), false);
    });
  });

  describe('canWriteInstallDirWithoutElevation', () => {
    it('returns true and cleans up probe file in a writable directory', () => {
      const fakeExe = path.join(tempDir, 'GameVault.exe');
      const writable = canWriteInstallDirWithoutElevation(fakeExe, {
        platform: 'win32',
        env: {},
      });
      assert.equal(writable, true);
      assert.deepEqual(fs.readdirSync(tempDir), []);
    });

    it('returns false when creating the probe file fails with EACCES', () => {
      const fakeExe = path.join('C:', 'Program Files', 'GameVault', 'GameVault.exe');
      let unlinked = false;
      const writable = canWriteInstallDirWithoutElevation(fakeExe, {
        platform: 'win32',
        env: {},
        fsOps: {
          writeFileSync: () => {
            const err = new Error('EACCES: permission denied');
            err.code = 'EACCES';
            throw err;
          },
          unlinkSync: () => {
            unlinked = true;
          },
        },
      });
      assert.equal(writable, false);
      assert.equal(unlinked, true);
    });

    it('returns false for portable builds', () => {
      const fakeExe = path.join(tempDir, 'GameVault.exe');
      assert.equal(
        canWriteInstallDirWithoutElevation(fakeExe, {
          platform: 'win32',
          env: { PORTABLE_EXECUTABLE_DIR: tempDir },
        }),
        false
      );
      assert.equal(
        canWriteInstallDirWithoutElevation(fakeExe, {
          platform: 'win32',
          env: { PORTABLE_EXECUTABLE_FILE: fakeExe },
        }),
        false
      );
    });
  });

  describe('evaluateBackgroundAutoInstall', () => {
    it('returns ready when all safety gates pass', () => {
      const decision = evaluateBackgroundAutoInstall(createBaseReadyInput());
      assert.deepEqual(decision, { shouldInstall: true, reason: 'ready' });
    });

    it('blocks when each individual prerequisite or active-work gate fails', () => {
      const cases = [
        [{ isPackaged: false }, 'not_packaged'],
        [{ enabled: false }, 'disabled'],
        [{ updateDownloaded: false }, 'not_downloaded'],
        [{ installTriggered: true }, 'already_installing'],
        [{ canWriteInstallDir: false }, 'requires_elevation'],
        [{ windowVisible: true }, 'window_visible'],
        [{ activeGamesCount: 1 }, 'game_running'],
        [{ hasActiveFpsCapture: true }, 'fps_capture_active'],
        [{ hasActiveDriveSync: true }, 'drive_sync_active'],
        [{ hasPendingPostSessionWork: true }, 'post_session_work_active'],
        [{ changingAccount: true }, 'changing_account'],
      ];

      for (const [override, expectedReason] of cases) {
        const decision = evaluateBackgroundAutoInstall(createBaseReadyInput(override));
        assert.equal(decision.shouldInstall, false);
        assert.equal(decision.reason, expectedReason);
      }
    });

    it('enforces post-session cooldown with retryAfterMs', () => {
      const now = 1_700_000_000_000;
      const decision = evaluateBackgroundAutoInstall(
        createBaseReadyInput({
          now,
          lastSessionEndedAt: now - 30_000,
        })
      );
      assert.equal(decision.shouldInstall, false);
      assert.equal(decision.reason, 'post_session_cooldown');
      assert.equal(decision.retryAfterMs, POST_SESSION_COOLDOWN_MS - 30_000);
    });

    it('enforces window-hidden and download grace window with retryAfterMs', () => {
      const now = 1_700_000_000_000;
      const decisionFromHide = evaluateBackgroundAutoInstall(
        createBaseReadyInput({
          now,
          lastWindowHiddenAt: now - 4_000,
          updateDownloadedAt: now - 60_000,
        })
      );
      assert.equal(decisionFromHide.shouldInstall, false);
      assert.equal(decisionFromHide.reason, 'window_hidden_grace');
      assert.equal(decisionFromHide.retryAfterMs, MIN_HIDDEN_GRACE_MS - 4_000);

      const decisionFromDownload = evaluateBackgroundAutoInstall(
        createBaseReadyInput({
          now,
          lastWindowHiddenAt: now - 60_000,
          updateDownloadedAt: now - 5_000,
        })
      );
      assert.equal(decisionFromDownload.shouldInstall, false);
      assert.equal(decisionFromDownload.reason, 'window_hidden_grace');
      assert.equal(decisionFromDownload.retryAfterMs, MIN_HIDDEN_GRACE_MS - 5_000);
    });
  });
});
