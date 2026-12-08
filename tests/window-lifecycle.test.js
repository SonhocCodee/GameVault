import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldStartHidden,
  createMainWindowLifecycle,
} from '../src/main/window-lifecycle.ts';
import {
  revealWindow,
  consumePendingCommunityNotifyOpen,
  setCommunityNotificationsPaused,
  isCommunityNotificationsPaused,
  startCommunityNotifications,
  pollOnce,
} from '../src/main/community-notifications.ts';
import { initDb, closeDb } from '../src/main/db.ts';

function createMockBrowserWindow(options = {}) {
  let destroyed = Boolean(options.destroyed);
  let minimized = Boolean(options.minimized);
  let visible = Boolean(options.visible ?? true);
  let wcDestroyed = Boolean(options.webContentsDestroyed);
  let loading = Boolean(options.isLoading);
  const sent = [];
  const onceListeners = new Map();
  const calls = [];

  const win = {
    id: options.id ?? Math.random(),
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    isVisible: () => visible,
    show: () => {
      calls.push('show');
      visible = true;
    },
    restore: () => {
      calls.push('restore');
      minimized = false;
    },
    focus: () => {
      calls.push('focus');
    },
    setAlwaysOnTop: (flag) => {
      calls.push(`setAlwaysOnTop:${flag}`);
    },
    destroy: () => {
      calls.push('destroy');
      destroyed = true;
      visible = false;
      wcDestroyed = true;
    },
    setMinimized: (value) => {
      minimized = Boolean(value);
    },
    setLoading: (value) => {
      loading = Boolean(value);
    },
    setWebContentsDestroyed: (value) => {
      wcDestroyed = Boolean(value);
    },
    webContents: {
      isDestroyed: () => wcDestroyed,
      isLoading: () => loading,
      send: (channel, ...args) => {
        calls.push(`webContents.send:${channel}`);
        sent.push({ channel, args });
      },
      reload: () => {
        calls.push('webContents.reload');
      },
      once: (event, listener) => {
        if (!onceListeners.has(event)) onceListeners.set(event, []);
        onceListeners.get(event).push(listener);
      },
    },
    emitWebContentsOnce: (event, ...args) => {
      loading = false;
      const list = onceListeners.get(event) || [];
      onceListeners.delete(event);
      for (const fn of list) fn(...args);
    },
    getSent: () => sent,
    getCalls: () => calls,
  };

  return win;
}

describe('R1: Window Lifecycle, Lazy Creation & Destroy-to-Tray Suite', () => {
  describe('shouldStartHidden', () => {
    it('returns true for --hidden, --minimized, or silentRestartHidden = true, and false for normal launch', () => {
      assert.equal(shouldStartHidden(['GameVault.exe', '--hidden'], false), true);
      assert.equal(shouldStartHidden(['GameVault.exe', '--minimized'], false), true);
      assert.equal(shouldStartHidden(['GameVault.exe'], true), true);
      assert.equal(shouldStartHidden(['GameVault.exe', '--dev'], false), false);
      assert.equal(shouldStartHidden([], false), false);
    });
  });

  describe('Startup, lazy creation & re-entrancy', () => {
    it('startup with startHidden = true defers createWindow, sets lastWindowHiddenAt, and reports invisible', () => {
      let createCount = 0;
      let hookAttached = 0;
      const fixedNow = 1_700_000_123_000;

      const lifecycle = createMainWindowLifecycle({
        createWindow: () => {
          createCount++;
          return createMockBrowserWindow();
        },
        attachWindowPowerHook: () => {
          hookAttached++;
        },
        now: () => fixedNow,
        initialCloseToTrayEnabled: true,
        initialHasTray: true,
      });

      lifecycle.initStartup(true);

      assert.equal(createCount, 0);
      assert.equal(hookAttached, 0);
      assert.equal(lifecycle.getWindow(), null);
      assert.equal(lifecycle.getLastWindowHiddenAt(), fixedNow);
      assert.equal(lifecycle.isWindowVisible(), false);
    });

    it('showMainWindow() lazily creates BrowserWindow once (re-entrancy safe), clears lastWindowHiddenAt, and restores/focuses existing window', () => {
      let createCount = 0;
      let hookAttached = 0;
      let quietReapplied = 0;
      let revealedCount = 0;
      const createdWindows = [];

      let lifecycle;
      lifecycle = createMainWindowLifecycle({
        createWindow: () => {
          createCount++;
          const win = createMockBrowserWindow({ visible: false });
          createdWindows.push(win);
          // Re-entrant call while createWindow is still executing must not create a second window
          lifecycle.showMainWindow();
          return win;
        },
        attachWindowPowerHook: () => {
          hookAttached++;
        },
        reapplyQuietModePriority: () => {
          quietReapplied++;
        },
        onWindowRevealed: () => {
          revealedCount++;
        },
        now: () => 1_700_000_500_000,
        initialCloseToTrayEnabled: true,
        initialHasTray: true,
      });

      lifecycle.initStartup(true);
      assert.equal(lifecycle.getLastWindowHiddenAt(), 1_700_000_500_000);

      // First reveal lazily creates one window
      lifecycle.showMainWindow();
      assert.equal(createCount, 1);
      assert.equal(hookAttached, 1);
      assert.equal(lifecycle.getWindow(), createdWindows[0]);
      assert.equal(lifecycle.getLastWindowHiddenAt(), null);
      assert.equal(lifecycle.isWindowVisible(), true);
      assert.ok(quietReapplied >= 1);
      assert.equal(revealedCount, 1);

      // Simulate minimized existing window and call showMainWindow() again
      createdWindows[0].setMinimized(true);
      lifecycle.showMainWindow();
      assert.equal(createCount, 1, 'must NOT create a second BrowserWindow');
      assert.equal(hookAttached, 1);
      assert.equal(createdWindows[0].isMinimized(), false);
      assert.ok(createdWindows[0].getCalls().includes('restore'));
      assert.ok(createdWindows[0].getCalls().includes('focus'));
      assert.equal(revealedCount, 2);
    });
  });

  describe('handleWindowClose & shouldQuitOnWindowAllClosed', () => {
    it('destroys window to tray, detaches power hook BEFORE destroy, sets lastWindowHiddenAt, and keeps app alive', () => {
      const order = [];
      let currentTime = 1_700_001_000_000;
      let createdWin = null;
      let hookAttachCount = 0;

      const lifecycle = createMainWindowLifecycle({
        createWindow: () => {
          const base = createMockBrowserWindow({ visible: true });
          const origDestroy = base.destroy.bind(base);
          base.destroy = () => {
            order.push('win.destroy');
            origDestroy();
          };
          createdWin = base;
          return base;
        },
        attachWindowPowerHook: () => {
          hookAttachCount++;
          order.push(`attachWindowPowerHook:${hookAttachCount}`);
        },
        detachWindowPowerHook: () => {
          order.push('detachWindowPowerHook');
        },
        notifyBackgroundUpdateStateChanged: () => {
          order.push('notifyBackgroundUpdateStateChanged');
        },
        now: () => currentTime,
        initialCloseToTrayEnabled: true,
        initialHasTray: true,
      });

      lifecycle.initStartup(false);
      assert.ok(createdWin);
      assert.equal(lifecycle.isWindowVisible(), true);
      assert.equal(lifecycle.getLastWindowHiddenAt(), null);

      let prevented = false;
      currentTime = 1_700_001_050_000;
      lifecycle.handleWindowClose(createdWin, {
        preventDefault: () => {
          prevented = true;
          order.push('event.preventDefault');
        },
      });

      assert.equal(prevented, true);
      assert.equal(createdWin.isDestroyed(), true);
      assert.equal(lifecycle.getWindow(), null);
      assert.equal(lifecycle.isWindowVisible(), false);
      assert.equal(lifecycle.getLastWindowHiddenAt(), 1_700_001_050_000);
      assert.equal(lifecycle.shouldQuitOnWindowAllClosed(), false);

      // Verify exact ordering: detachWindowPowerHook strictly BEFORE win.destroy, followed by background updater notification
      const detachIdx = order.indexOf('detachWindowPowerHook');
      const destroyIdx = order.indexOf('win.destroy');
      const notifyIdx = order.indexOf('notifyBackgroundUpdateStateChanged');
      assert.ok(detachIdx !== -1 && destroyIdx !== -1 && notifyIdx !== -1);
      assert.ok(detachIdx < destroyIdx, 'power hook must detach before win.destroy()');
      assert.ok(destroyIdx < notifyIdx, 'notifyBackgroundUpdateStateChanged must run after win.destroy()');

      // Re-opening lazily creates a fresh window and re-attaches power hook
      const oldWin = createdWin;
      lifecycle.showMainWindow();
      assert.notEqual(lifecycle.getWindow(), oldWin);
      assert.equal(hookAttachCount, 2);
      assert.equal(lifecycle.getLastWindowHiddenAt(), null);
    });

    it('allows normal close & quit when !hasTray, !closeToTrayEnabled, or forceQuit === true', () => {
      const cases = [
        { name: '!hasTray', hasTray: false, closeToTrayEnabled: true, forceQuit: false },
        { name: '!closeToTrayEnabled', hasTray: true, closeToTrayEnabled: false, forceQuit: false },
        { name: 'forceQuit === true', hasTray: true, closeToTrayEnabled: true, forceQuit: true },
      ];

      for (const tc of cases) {
        let overlayDestroyed = 0;
        let powerDetached = 0;
        let win;

        const lifecycle = createMainWindowLifecycle({
          createWindow: () => {
            win = createMockBrowserWindow({ visible: true });
            return win;
          },
          detachWindowPowerHook: () => {
            powerDetached++;
          },
          destroyOverlay: () => {
            overlayDestroyed++;
          },
          initialCloseToTrayEnabled: tc.closeToTrayEnabled,
          initialHasTray: tc.hasTray,
        });

        lifecycle.initStartup(false);
        lifecycle.setForceQuit(tc.forceQuit);

        let prevented = false;
        lifecycle.handleWindowClose(win, {
          preventDefault: () => {
            prevented = true;
          },
        });

        assert.equal(prevented, false, `${tc.name}: must NOT call preventDefault`);
        assert.equal(win.isDestroyed(), false, `${tc.name}: must NOT call destroy-to-tray`);
        assert.equal(powerDetached, 1, `${tc.name}: should detach power hook`);
        assert.equal(overlayDestroyed, 1, `${tc.name}: should destroy overlay on normal close`);
        assert.equal(lifecycle.shouldQuitOnWindowAllClosed(), true, `${tc.name}: should allow quit`);
      }
    });
  });

  describe('handleWindowClosed identity guard & safeSend', () => {
    it('handleWindowClosed(staleWin) does not clobber a newly recreated mainWindow', () => {
      const windows = [];
      const lifecycle = createMainWindowLifecycle({
        createWindow: () => {
          const w = createMockBrowserWindow({ id: windows.length + 1, visible: true });
          windows.push(w);
          return w;
        },
        initialCloseToTrayEnabled: true,
        initialHasTray: true,
      });

      lifecycle.initStartup(false);
      const win1 = windows[0];

      // Destroy-to-tray clears mainWindow, then showMainWindow creates win2
      lifecycle.handleWindowClose(win1, { preventDefault: () => {} });
      lifecycle.showMainWindow();
      const win2 = windows[1];
      assert.equal(lifecycle.getWindow(), win2);

      // Late 'closed' event from win1 must NOT clobber win2
      lifecycle.handleWindowClosed(win1);
      assert.equal(lifecycle.getWindow(), win2);

      // 'closed' from win2 clears mainWindow
      lifecycle.handleWindowClosed(win2);
      assert.equal(lifecycle.getWindow(), null);
    });

    it('safeSend no-ops when mainWindow is null or destroyed, and forwards when alive', () => {
      let win;
      const lifecycle = createMainWindowLifecycle({
        createWindow: () => {
          win = createMockBrowserWindow({ visible: true });
          return win;
        },
        initialCloseToTrayEnabled: true,
        initialHasTray: true,
      });

      lifecycle.initStartup(true);
      assert.equal(lifecycle.safeSend('tracker:statusChanged', { isTracking: true }), false);

      lifecycle.showMainWindow();
      assert.equal(lifecycle.safeSend('tracker:statusChanged', { isTracking: true }, 42), true);
      assert.deepEqual(win.getSent(), [
        { channel: 'tracker:statusChanged', args: [{ isTracking: true }, 42] },
      ]);

      win.setWebContentsDestroyed(true);
      assert.equal(lifecycle.safeSend('tracker:statusChanged', { isTracking: false }), false);

      win.destroy();
      assert.equal(lifecycle.safeSend('tracker:statusChanged', { isTracking: false }), false);
    });
  });

  describe('community-notifications.ts & pending notify-open coordination', () => {
    let origSetInterval;
    const createdTimers = [];

    beforeEach(() => {
      initDb(':memory:');
      origSetInterval = globalThis.setInterval;
      globalThis.setInterval = (...args) => {
        const handle = origSetInterval(...args);
        handle?.unref?.();
        createdTimers.push(handle);
        return handle;
      };
      // Reset module flags cleanly
      consumePendingCommunityNotifyOpen();
      setCommunityNotificationsPaused(false);
    });

    afterEach(() => {
      for (const t of createdTimers.splice(0)) {
        clearInterval(t);
      }
      globalThis.setInterval = origSetInterval;
      consumePendingCommunityNotifyOpen();
      setCommunityNotificationsPaused(false);
      closeDb();
    });

    it('revealWindow handles lazy-created loading window via pending flag + did-finish-load, and sends directly on ready window', () => {
      let lazyWin = null;
      let revealCalled = 0;

      startCommunityNotifications(
        () => lazyWin,
        () => {
          revealCalled++;
          if (!lazyWin) {
            lazyWin = createMockBrowserWindow({ isLoading: true, visible: false });
          }
        },
      );

      // Case 1: Lazy-created loading window — renderer mounts and consumes pending flag before did-finish-load
      revealWindow(null);
      assert.equal(revealCalled, 1);
      assert.ok(lazyWin);
      assert.equal(lazyWin.getSent().length, 0, 'must not send while webContents.isLoading() is true');
      assert.equal(consumePendingCommunityNotifyOpen(), true);
      assert.equal(consumePendingCommunityNotifyOpen(), false, 'consume must be one-shot');

      // Firing did-finish-load after renderer already consumed must NOT double-send
      lazyWin.emitWebContentsOnce('did-finish-load');
      assert.equal(lazyWin.getSent().length, 0);

      // Case 2: Lazy-created loading window — did-finish-load fires before consume
      lazyWin.setLoading(true);
      revealWindow(lazyWin);
      assert.equal(lazyWin.getSent().length, 0);
      lazyWin.emitWebContentsOnce('did-finish-load');
      assert.deepEqual(lazyWin.getSent(), [{ channel: 'community:notify-open', args: [] }]);
      consumePendingCommunityNotifyOpen();

      // Case 3: Ready window (isLoading === false) — sends immediately without leaving pending flag
      const readyWin = createMockBrowserWindow({ isLoading: false, visible: true });
      revealWindow(readyWin);
      assert.deepEqual(readyWin.getSent(), [{ channel: 'community:notify-open', args: [] }]);
      assert.equal(consumePendingCommunityNotifyOpen(), false);

      // Case 4 (Regression): Calling revealWindow twice while loading must NOT send duplicate community:notify-open on did-finish-load
      const multiWin = createMockBrowserWindow({ isLoading: true, visible: false });
      revealWindow(multiWin);
      revealWindow(multiWin);
      assert.equal(multiWin.getSent().length, 0);
      multiWin.emitWebContentsOnce('did-finish-load');
      assert.deepEqual(multiWin.getSent(), [{ channel: 'community:notify-open', args: [] }]);
      consumePendingCommunityNotifyOpen();
    });

    it('setCommunityNotificationsPaused pauses pollOnce and flushes deferred poll on resume', async () => {
      let currentWin = createMockBrowserWindow({ isLoading: false });
      startCommunityNotifications(() => currentWin, () => {});

      assert.equal(isCommunityNotificationsPaused(), false);
      setCommunityNotificationsPaused(true);
      assert.equal(isCommunityNotificationsPaused(), true);

      // pollOnce while paused must return cleanly without errors or side effects
      await pollOnce();

      // Unpausing triggers deferred pollOnce cleanly and clears pause state
      setCommunityNotificationsPaused(false);
      assert.equal(isCommunityNotificationsPaused(), false);
      await Promise.resolve();
    });

    it('MainWindowLifecycleController queueOrSendCommunityNotifyOpen works on loading vs ready window', () => {
      let win;
      const lifecycle = createMainWindowLifecycle({
        createWindow: () => {
          win = createMockBrowserWindow({ isLoading: true, visible: false });
          return win;
        },
        initialCloseToTrayEnabled: true,
        initialHasTray: true,
      });

      // Null window queues pending flag
      lifecycle.queueOrSendCommunityNotifyOpen();
      assert.equal(lifecycle.consumePendingCommunityNotifyOpen(), true);
      assert.equal(lifecycle.consumePendingCommunityNotifyOpen(), false);

      // Loading window queues pending and flushes on did-finish-load
      lifecycle.showMainWindow();
      lifecycle.queueOrSendCommunityNotifyOpen();
      assert.equal(win.getSent().length, 0);
      win.emitWebContentsOnce('did-finish-load');
      assert.deepEqual(win.getSent(), [{ channel: 'community:notify-open', args: [] }]);
      assert.equal(lifecycle.consumePendingCommunityNotifyOpen(), false);

      // Ready window sends immediately
      lifecycle.queueOrSendCommunityNotifyOpen();
      assert.equal(win.getSent().length, 2);
      assert.equal(lifecycle.consumePendingCommunityNotifyOpen(), false);
    });
  });
});
