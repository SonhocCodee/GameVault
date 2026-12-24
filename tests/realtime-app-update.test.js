import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import worker from '../worker/src/index.ts';
import { CommunityLive } from '../worker/src/community-live.ts';
import { compareSemver, normalizeAppVersion } from '../src/shared/community-live.ts';
import {
  configureCommunityNotifications,
  startCommunityNotifications,
  stopCommunityNotifications,
  syncCommunityNotificationConnection,
} from '../src/main/community-notifications.ts';
import {
  checkForUpdates,
  configureUpdaterForTests,
  getUpdateStatus,
  handleRemoteUpdateAnnouncement,
  initAutoUpdater,
  notifyQuietModeChanged,
  resetUpdaterStateForTests,
  retryPendingAnnouncedUpdateIfNeeded,
} from '../src/main/updater.ts';
import { createTestWorkerEnv } from './test-helpers-cloudflare.js';

function createLiveDoHarness() {
  const storageMap = new Map();
  const sockets = [];
  const state = {
    storage: {
      async get(key) {
        return storageMap.get(key);
      },
      async put(key, value) {
        storageMap.set(key, value);
      },
      async setAlarm() {},
      async deleteAlarm() {},
    },
    acceptWebSocket(socket) {
      sockets.push(socket);
    },
    getWebSockets() {
      return sockets;
    },
    async blockConcurrencyWhile(callback) {
      return callback();
    },
  };
  const live = new CommunityLive(state);
  return { live, storageMap, sockets };
}

function attachCommunityLiveBinding(env, live) {
  return {
    ...env,
    COMMUNITY_LIVE: {
      idFromName(name) {
        return { toString: () => name };
      },
      get() {
        return {
          fetch(request) {
            return live.fetch(request);
          },
        };
      },
    },
  };
}

function createFakeAutoUpdater() {
  const emitter = new EventEmitter();
  let checkCalls = 0;
  let onCheck = async () => {};
  return {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on: emitter.on.bind(emitter),
    emit: emitter.emit.bind(emitter),
    setCheckHandler(fn) {
      onCheck = fn;
    },
    getCheckCalls() {
      return checkCalls;
    },
    async checkForUpdates() {
      checkCalls += 1;
      emitter.emit('checking-for-update');
      return await onCheck(checkCalls, emitter);
    },
    quitAndInstall() {},
  };
}

describe('Real-time App Update Push', () => {
  describe('Semver helpers', () => {
    it('normalizes valid versions and rejects invalid inputs', () => {
      assert.equal(normalizeAppVersion('v1.0.41'), '1.0.41');
      assert.equal(normalizeAppVersion(' V1.2.3-beta.1 '), '1.2.3-beta.1');
      assert.equal(normalizeAppVersion('1.0.42'), '1.0.42');
      assert.equal(normalizeAppVersion(''), null);
      assert.equal(normalizeAppVersion('1.0'), null);
      assert.equal(normalizeAppVersion('v1.0.41/evil'), null);
      assert.equal(normalizeAppVersion(123), null);
    });

    it('compares semver versions accurately including multi-digit and prereleases', () => {
      assert.equal(compareSemver('1.0.41', '1.0.40'), 1);
      assert.equal(compareSemver('1.0.10', '1.0.9'), 1);
      assert.equal(compareSemver('v1.0.41', '1.0.41'), 0);
      assert.equal(compareSemver('1.0.40', '1.0.41'), -1);
      assert.equal(compareSemver('1.0.41', '1.0.41-beta.1'), 1);
      assert.equal(compareSemver('1.0.41-beta.2', '1.0.41-beta.10'), -1);
    });
  });

  describe('Worker /api/internal/release-notify & CommunityLive DO', () => {
    const validSecret = 'release-notify-secret-at-least-32-chars-long-999';

    it('enforces secret configuration, Bearer auth, and payload validation', async () => {
      const { live } = createLiveDoHarness();
      const baseEnv = attachCommunityLiveBinding(await createTestWorkerEnv(), live);

      // 503 when RELEASE_NOTIFY_SECRET missing
      const res503 = await worker.fetch(
        new Request('https://api.gametracking.id.vn/api/internal/release-notify', {
          method: 'POST',
          headers: { Authorization: `Bearer ${validSecret}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: '1.0.42' }),
        }),
        baseEnv,
      );
      assert.equal(res503.status, 503);

      const envWithSecret = { ...baseEnv, RELEASE_NOTIFY_SECRET: validSecret };

      // 401 when missing or wrong token
      const resMissingAuth = await worker.fetch(
        new Request('https://api.gametracking.id.vn/api/internal/release-notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: '1.0.42' }),
        }),
        envWithSecret,
      );
      assert.equal(resMissingAuth.status, 401);

      const resWrongAuth = await worker.fetch(
        new Request('https://api.gametracking.id.vn/api/internal/release-notify', {
          method: 'POST',
          headers: { Authorization: 'Bearer wrong-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: '1.0.42' }),
        }),
        envWithSecret,
      );
      assert.equal(resWrongAuth.status, 401);

      // 400 when invalid version
      const resBadVersion = await worker.fetch(
        new Request('https://api.gametracking.id.vn/api/internal/release-notify', {
          method: 'POST',
          headers: { Authorization: `Bearer ${validSecret}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: 'not-a-semver' }),
        }),
        envWithSecret,
      );
      assert.equal(resBadVersion.status, 400);
    });

    it('broadcasts app-update to connected sockets, persists latestAppRelease, and ignores downgrades', async () => {
      const { live, storageMap, sockets } = createLiveDoHarness();
      const sentFrames = [];
      sockets.push({
        send(msg) {
          sentFrames.push(JSON.parse(msg));
        },
      });

      const baseEnv = attachCommunityLiveBinding(await createTestWorkerEnv(), live);
      const env = { ...baseEnv, RELEASE_NOTIFY_SECRET: validSecret };

      const res = await worker.fetch(
        new Request('https://api.gametracking.id.vn/api/internal/release-notify', {
          method: 'POST',
          headers: { Authorization: `Bearer ${validSecret}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            version: 'v1.0.42',
            publishedAt: '2026-12-09T10:00:00.000Z',
          }),
        }),
        env,
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.version, '1.0.42');
      assert.equal(body.clients, 1);

      assert.equal(sentFrames.length, 1);
      assert.deepEqual(sentFrames[0], {
        type: 'app-update',
        version: '1.0.42',
        publishedAt: '2026-12-09T10:00:00.000Z',
      });
      assert.deepEqual(storageMap.get('latestAppRelease'), {
        version: '1.0.42',
        publishedAt: '2026-12-09T10:00:00.000Z',
      });

      // Downgrade attempt must be ignored and not broadcast
      const downgradeRes = await worker.fetch(
        new Request('https://api.gametracking.id.vn/api/internal/release-notify', {
          method: 'POST',
          headers: { Authorization: `Bearer ${validSecret}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: '1.0.40' }),
        }),
        env,
      );
      assert.equal(downgradeRes.status, 200);
      const downgradeBody = await downgradeRes.json();
      assert.equal(downgradeBody.ignored, true);
      assert.equal(downgradeBody.version, '1.0.42');
      assert.equal(sentFrames.length, 1);

      // Replaying latestAppRelease directly from storage works on fresh DO instance
      const { live: live2, sockets: sockets2 } = createLiveDoHarness();
      const restored = new CommunityLive({
        storage: {
          async get(key) {
            return storageMap.get(key);
          },
          async put(key, val) {
            storageMap.set(key, val);
          },
          async setAlarm() {},
          async deleteAlarm() {},
        },
        acceptWebSocket(s) {
          sockets2.push(s);
        },
        getWebSockets() {
          return sockets2;
        },
        async blockConcurrencyWhile(cb) {
          return cb();
        },
      });
      assert.ok(live2);
      const downgradeAfterRestart = await restored.fetch(
        new Request('https://community-live.internal/app-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version: '1.0.41' }),
        }),
      );
      const restartBody = await downgradeAfterRestart.json();
      assert.equal(restartBody.ignored, true);
      assert.equal(restartBody.version, '1.0.42');
    });
  });

  describe('community-notifications.ts app-update WebSocket channel', () => {
    let createdSockets = [];

    function createFakeWsCtor() {
      return class FakeWs {
        constructor(url) {
          this.url = url;
          this.readyState = 1;
          this.closed = false;
          this.onopen = null;
          this.onmessage = null;
          this.onclose = null;
          this.onerror = null;
          createdSockets.push(this);
        }
        close() {
          this.closed = true;
          this.readyState = 3;
        }
      };
    }

    beforeEach(() => {
      createdSockets = [];
      stopCommunityNotifications();
      configureCommunityNotifications(null);
    });

    afterEach(() => {
      stopCommunityNotifications();
      configureCommunityNotifications(null);
    });

    it('keeps WebSocket connected for app updates even when logged out or communityNotifyEnabled=false, and suppresses notify polls', async () => {
      const FakeWs = createFakeWsCtor();
      const appUpdates = [];
      let notifyFetchCount = 0;

      startCommunityNotifications(() => null, () => {}, {
        webSocketCtor: FakeWs,
        workerBaseUrl: 'https://api.gametracking.id.vn',
        getSession: () => null,
        getSettings: () => ({ communityNotifyEnabled: false, communityNotifyIntervalMinutes: 10 }),
        fetchNotifications: async () => {
          notifyFetchCount += 1;
          return { items: [] };
        },
        alwaysConnectForAppUpdates: true,
        onAppUpdate: (payload) => appUpdates.push(payload),
      });

      assert.equal(createdSockets.length, 1);
      assert.equal(createdSockets[0].closed, false);

      // Even after syncCommunityNotificationConnection(), socket stays alive
      syncCommunityNotificationConnection();
      assert.equal(createdSockets.length, 1);
      assert.equal(createdSockets[0].closed, false);

      let signals = 0;
      configureCommunityNotifications({ onAdminNoticeChange: () => signals++ });
      createdSockets[0].onmessage({ data: JSON.stringify({ type: 'admin-notice-changed' }) });
      assert.equal(signals, 1);

      // Incoming app-update dispatches onAppUpdate
      createdSockets[0].onmessage({
        data: JSON.stringify({
          type: 'app-update',
          version: '1.0.42',
          publishedAt: '2026-12-09T10:00:00.000Z',
        }),
      });
      assert.deepEqual(appUpdates, [
        { version: '1.0.42', publishedAt: '2026-12-09T10:00:00.000Z' },
      ]);

      // Incoming notify when communityNotifyEnabled=false must NOT trigger poll
      createdSockets[0].onmessage({
        data: JSON.stringify({ type: 'notify', uid: 'alice' }),
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(notifyFetchCount, 0);
    });
  });

  describe('updater.ts announcement handling & GitHub-edge-lag retry', () => {
    beforeEach(() => {
      resetUpdaterStateForTests();
    });

    afterEach(() => {
      resetUpdaterStateForTests();
    });

    it('ignores same, older, and invalid announced versions', () => {
      const fake = createFakeAutoUpdater();
      configureUpdaterForTests({
        autoUpdater: fake,
        isPackaged: true,
        currentVersion: '1.0.41',
        jitterMs: 0,
      });
      initAutoUpdater(() => null, () => {});

      assert.equal(handleRemoteUpdateAnnouncement({ version: '1.0.41' }, { immediate: true }), false);
      assert.equal(handleRemoteUpdateAnnouncement({ version: '1.0.40' }, { immediate: true }), false);
      assert.equal(handleRemoteUpdateAnnouncement({ version: 'bad' }, { immediate: true }), false);
      assert.equal(fake.getCheckCalls(), 0);
    });

    it('defers announced check during Gaming Quiet Mode and runs when quiet mode ends', async () => {
      const fake = createFakeAutoUpdater();
      let quiet = true;
      fake.setCheckHandler(async () => {
        fake.emit('update-available', { version: '1.0.42' });
      });

      configureUpdaterForTests({
        autoUpdater: fake,
        isPackaged: true,
        currentVersion: '1.0.41',
        jitterMs: 0,
      });
      initAutoUpdater(() => null, () => {}, undefined, {
        isEnabled: () => true,
        shouldDeferAutoCheck: () => quiet,
        getRuntimeState: () => ({
          windowVisible: true,
          activeGamesCount: 1,
          hasActiveFpsCapture: false,
          hasActiveDriveSync: false,
          hasPendingPostSessionWork: false,
          changingAccount: false,
          lastWindowHiddenAt: null,
          lastSessionEndedAt: null,
        }),
      });

      const scheduled = handleRemoteUpdateAnnouncement({ version: '1.0.42' }, { immediate: true });
      assert.equal(scheduled, false);
      assert.equal(fake.getCheckCalls(), 0);

      quiet = false;
      notifyQuietModeChanged(false);
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(fake.getCheckCalls(), 1);
      assert.equal(getUpdateStatus().state, 'available');
      assert.equal(getUpdateStatus().latestVersion, '1.0.42');
    });

    it('retries on update-not-available / transient error and stops once update-available fires', async () => {
      const fake = createFakeAutoUpdater();
      fake.setCheckHandler(async (attempt) => {
        if (attempt === 1) {
          fake.emit('update-not-available', { version: '1.0.41' });
        } else if (attempt === 2) {
          fake.emit('error', new Error('Cannot find latest.yml (404)'));
        } else {
          fake.emit('update-available', { version: '1.0.42' });
        }
      });

      configureUpdaterForTests({
        autoUpdater: fake,
        isPackaged: true,
        currentVersion: '1.0.41',
        retryDelaysMs: [20, 20, 20],
        jitterMs: 0,
      });
      initAutoUpdater(() => null, () => {});

      assert.equal(handleRemoteUpdateAnnouncement({ version: '1.0.42' }, { immediate: true }), true);
      await new Promise((r) => setTimeout(r, 150));

      assert.equal(fake.getCheckCalls(), 3);
      assert.equal(getUpdateStatus().state, 'available');
      assert.equal(getUpdateStatus().latestVersion, '1.0.42');
      // After update-available cleared pending state, window reveal must not re-check
      assert.equal(retryPendingAnnouncedUpdateIfNeeded(), false);
    });

    it('re-checks on window reveal if retries exhausted before GitHub updated', async () => {
      const fake = createFakeAutoUpdater();
      let publishVisible = false;
      fake.setCheckHandler(async () => {
        if (!publishVisible) {
          fake.emit('update-not-available', { version: '1.0.41' });
        } else {
          fake.emit('update-available', { version: '1.0.42' });
        }
      });

      configureUpdaterForTests({
        autoUpdater: fake,
        isPackaged: true,
        currentVersion: '1.0.41',
        retryDelaysMs: [15],
        jitterMs: 0,
      });
      initAutoUpdater(() => null, () => {});

      handleRemoteUpdateAnnouncement({ version: '1.0.42' }, { immediate: true });
      await new Promise((r) => setTimeout(r, 80));

      // Initial check + 1 retry exhausted
      assert.equal(fake.getCheckCalls(), 2);
      assert.equal(getUpdateStatus().state, 'not-available');

      // Window revealed after GitHub finishes propagating
      publishVisible = true;
      assert.equal(retryPendingAnnouncedUpdateIfNeeded(), true);
      await new Promise((r) => setTimeout(r, 30));

      assert.equal(fake.getCheckCalls(), 3);
      assert.equal(getUpdateStatus().state, 'available');
    });

    it('guards duplicate checkForUpdates calls while checking or available', async () => {
      const fake = createFakeAutoUpdater();
      let resolvePendingCheck;
      fake.setCheckHandler(
        () =>
          new Promise((resolve) => {
            resolvePendingCheck = resolve;
          }),
      );

      configureUpdaterForTests({
        autoUpdater: fake,
        isPackaged: true,
        currentVersion: '1.0.41',
        jitterMs: 0,
      });
      initAutoUpdater(() => null, () => {});

      const first = checkForUpdates();
      assert.equal(getUpdateStatus().state, 'checking');
      await checkForUpdates();
      assert.equal(fake.getCheckCalls(), 1);

      fake.emit('update-available', { version: '1.0.42' });
      resolvePendingCheck();
      await first;

      assert.equal(getUpdateStatus().state, 'available');
      await checkForUpdates();
      assert.equal(fake.getCheckCalls(), 1);
    });
  });
});
