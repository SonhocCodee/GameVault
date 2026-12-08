import test, { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTestDb, createTempDirectory, cleanupTempDirectory } from './test-helpers.js';
import {
  DEFAULT_OVERLAY_CONFIG,
  DEFAULT_OVERLAY_METRICS_CONFIG,
  sanitizeOverlayConfig,
} from '../src/shared/power.ts';
import { loadAppSettings, saveAppSettings, VK_MAP } from '../src/main/settings.ts';
import { openAccountLibrary, persistDevicePreferences } from '../src/main/account-library.ts';
import { closeDb } from '../src/main/db.ts';
import {
  getRendererEntryUrl,
  isRendererDocument,
  trustedOverlayIpc,
} from '../src/main/renderer-security.ts';
import {
  buildOverlayEntryUrl,
  clampOverlaySize,
  computeOverlayBounds,
  OverlayManager,
  shouldOverlayBeVisible,
} from '../src/main/overlay-window.ts';

function createMockOverlayWindow(entryUrl) {
  const calls = {
    showInactive: 0,
    show: 0,
    hide: 0,
    destroy: 0,
    setIgnoreMouseEvents: [],
    setAlwaysOnTop: [],
    setVisibleOnAllWorkspaces: [],
    setBounds: [],
    loadURL: [],
    sent: [],
  };
  let destroyed = false;
  const winListeners = new Map();
  const wcListeners = new Map();
  let windowOpenHandler = null;
  const mainFrame = { url: buildOverlayEntryUrl(entryUrl) };

  const webContents = {
    mainFrame,
    isDestroyed: () => destroyed,
    send: (channel, ...args) => {
      calls.sent.push({ channel, args });
    },
    setWindowOpenHandler: (fn) => {
      windowOpenHandler = fn;
    },
    on: (ev, fn) => {
      wcListeners.set(ev, fn);
    },
  };

  const win = {
    webContents,
    isDestroyed: () => destroyed,
    setAlwaysOnTop: (flag, level) => calls.setAlwaysOnTop.push([flag, level]),
    setVisibleOnAllWorkspaces: (visible, opts) => calls.setVisibleOnAllWorkspaces.push([visible, opts]),
    setIgnoreMouseEvents: (ignore, opts) => calls.setIgnoreMouseEvents.push([ignore, opts]),
    setBounds: (b) => calls.setBounds.push(b),
    showInactive: () => {
      calls.showInactive++;
    },
    show: () => {
      calls.show++;
    },
    hide: () => {
      calls.hide++;
    },
    destroy: () => {
      calls.destroy++;
      destroyed = true;
      const closed = winListeners.get('closed');
      if (closed) closed();
    },
    loadURL: (u) => {
      calls.loadURL.push(u);
    },
    on: (ev, fn) => {
      winListeners.set(ev, fn);
    },
  };

  return {
    win,
    calls,
    getWindowOpenHandler: () => windowOpenHandler,
    getWcListener: (ev) => wcListeners.get(ev),
  };
}

describe('Overlay Config, Security & Window Lifecycle', () => {
  let db;
  let tempDir;

  beforeEach(() => {
    tempDir = createTempDirectory('gv_overlay_test_');
    db = createTestDb(':memory:');
  });

  afterEach(() => {
    try {
      closeDb();
    } catch {}
    if (db) {
      try {
        db.close();
      } catch {}
    }
    cleanupTempDirectory(tempDir);
  });

  it('loads default granular overlay metric toggles and round-trips every individual toggle in SQLite', () => {
    const initial = loadAppSettings(db).overlayConfig;
    assert.ok(initial);
    assert.equal(initial.enabled, false);
    assert.equal(initial.clickThrough, true);
    assert.equal(initial.toggleHotkey, 'F9');
    assert.equal(initial.toggleHotkeyVk, VK_MAP['F9']);
    assert.deepEqual(initial.metrics, DEFAULT_OVERLAY_METRICS_CONFIG);

    const flippedMetrics = {};
    for (const [k, v] of Object.entries(DEFAULT_OVERLAY_METRICS_CONFIG)) {
      flippedMetrics[k] = !v;
    }

    const updated = saveAppSettings(
      {
        overlayConfig: {
          enabled: true,
          toggleHotkey: 'F10',
          position: 'bottom-right',
          offsetX: 28,
          offsetY: 42,
          opacity: 0.72,
          scale: 1.25,
          layout: 'detailed',
          onlyShowWhenPlaying: true,
          clickThrough: true,
          metrics: flippedMetrics,
        },
      },
      db,
    );

    const reloaded = loadAppSettings(db).overlayConfig;
    assert.equal(reloaded.enabled, true);
    assert.equal(reloaded.toggleHotkey, 'F10');
    assert.equal(reloaded.toggleHotkeyVk, VK_MAP['F10']);
    assert.equal(reloaded.position, 'bottom-right');
    assert.equal(reloaded.offsetX, 28);
    assert.equal(reloaded.offsetY, 42);
    assert.equal(reloaded.opacity, 0.72);
    assert.equal(reloaded.scale, 1.25);
    assert.equal(reloaded.layout, 'detailed');
    assert.equal(reloaded.onlyShowWhenPlaying, true);
    assert.deepEqual(reloaded.metrics, flippedMetrics);
    assert.deepEqual(updated.overlayConfig, reloaded);
  });

  it('persists overlay & power device settings across account switches via DEVICE_SETTINGS', () => {
    const accountDb1 = openAccountLibrary('user-alpha', tempDir);
    saveAppSettings(
      {
        overlayConfig: {
          ...DEFAULT_OVERLAY_CONFIG,
          enabled: true,
          toggleHotkey: 'F8',
          position: 'top-right',
          metrics: {
            ...DEFAULT_OVERLAY_METRICS_CONFIG,
            showGpuTemp: true,
            showTodayKwh: false,
          },
        },
      },
      accountDb1,
    );
    persistDevicePreferences(tempDir);

    const accountDb2 = openAccountLibrary('user-beta', tempDir);
    const loadedBeta = loadAppSettings(accountDb2).overlayConfig;
    assert.equal(loadedBeta.enabled, true);
    assert.equal(loadedBeta.toggleHotkey, 'F8');
    assert.equal(loadedBeta.toggleHotkeyVk, VK_MAP['F8']);
    assert.equal(loadedBeta.position, 'top-right');
    assert.equal(loadedBeta.metrics.showGpuTemp, true);
    assert.equal(loadedBeta.metrics.showTodayKwh, false);
  });

  it('clamps opacity, scale, offsets, and resolves hotkey VK cleanly', () => {
    const sanitized = sanitizeOverlayConfig(
      {
        toggleHotkey: 'ScrollLock',
        offsetX: 999,
        offsetY: -25,
        opacity: -0.2,
        scale: 3.5,
        position: 'invalid-pos',
        layout: 'invalid-layout',
      },
      VK_MAP,
    );

    assert.equal(sanitized.toggleHotkey, 'ScrollLock');
    assert.equal(sanitized.toggleHotkeyVk, 0x91);
    assert.equal(sanitized.offsetX, 400);
    assert.equal(sanitized.offsetY, 0);
    assert.equal(sanitized.opacity, 0);
    assert.equal(sanitized.scale, 1.5);
    assert.equal(sanitized.position, 'top-left');
    assert.equal(sanitized.layout, 'compact');
    assert.equal(sanitizeOverlayConfig({ opacity: 0 }, VK_MAP).opacity, 0);
  });

  it('accepts ?mode=overlay in isRendererDocument for both dev and packaged URLs', () => {
    const devEntry = getRendererEntryUrl(path.resolve('dist/index.html'), false, 'http://localhost:5173');
    const overlayDevUrl = buildOverlayEntryUrl(devEntry);
    assert.equal(overlayDevUrl, 'http://localhost:5173/?mode=overlay');
    assert.equal(isRendererDocument(overlayDevUrl, devEntry), true);

    const pkgEntry = getRendererEntryUrl(path.resolve('dist/index.html'), true, 'http://localhost:5173');
    const overlayPkgUrl = buildOverlayEntryUrl(pkgEntry);
    assert.ok(overlayPkgUrl.endsWith('/dist/index.html?mode=overlay'));
    assert.equal(isRendererDocument(overlayPkgUrl, pkgEntry), true);
    assert.equal(isRendererDocument(pathToFileURL(path.resolve('other/index.html')).href + '?mode=overlay', pkgEntry), false);
  });

  it('enforces trustedOverlayIpc scoping and channel allowlist', () => {
    const entryUrl = 'http://localhost:5173/';
    const overlayUrl = buildOverlayEntryUrl(entryUrl);
    const mainFrame = { url: overlayUrl };
    let destroyed = false;
    const overlaySender = { mainFrame, isDestroyed: () => destroyed };

    const handlers = new Map();
    const ipc = trustedOverlayIpc(
      { handle: (ch, fn) => handlers.set(ch, fn) },
      () => overlaySender,
      entryUrl,
    );

    assert.throws(() => ipc.handle('settings:save', () => {}), /Disallowed overlay IPC channel/);

    ipc.handle('overlay:getBootstrap', () => ({ ok: true }));
    ipc.handle('overlay:resize', (_e, w, h) => clampOverlaySize(w, h));

    const getBootstrap = handlers.get('overlay:getBootstrap');
    const resize = handlers.get('overlay:resize');

    assert.deepEqual(getBootstrap({ sender: overlaySender, senderFrame: mainFrame }), { ok: true });
    assert.deepEqual(resize({ sender: overlaySender, senderFrame: mainFrame }, 100, 900), {
      width: 180,
      height: 600,
    });
    assert.deepEqual(resize({ sender: overlaySender, senderFrame: mainFrame }, 1200, 10), {
      width: 720,
      height: 40,
    });

    // Reject wrong sender (e.g., mainWindow), subframe, null frame, wrong URL, destroyed sender
    const otherSender = { mainFrame, isDestroyed: () => false };
    assert.throws(() => getBootstrap({ sender: otherSender, senderFrame: mainFrame }), /Untrusted overlay renderer/);
    assert.throws(() => getBootstrap({ sender: overlaySender, senderFrame: { url: overlayUrl } }), /Untrusted overlay renderer/);
    assert.throws(() => getBootstrap({ sender: overlaySender, senderFrame: null }), /Untrusted overlay renderer/);

    mainFrame.url = 'https://evil.example/?mode=overlay';
    assert.throws(() => getBootstrap({ sender: overlaySender, senderFrame: mainFrame }), /Untrusted overlay renderer/);

    mainFrame.url = overlayUrl;
    destroyed = true;
    assert.throws(() => getBootstrap({ sender: overlaySender, senderFrame: mainFrame }), /Untrusted overlay renderer/);
  });

  it('computes overlay bounds accurately for all 5 screen positions and visibility rules', () => {
    const display = {
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    };
    const size = { width: 300, height: 120 };

    assert.deepEqual(
      computeOverlayBounds(display, { position: 'top-left', offsetX: 20, offsetY: 10 }, size),
      { x: 20, y: 10, width: 300, height: 120 },
    );
    assert.deepEqual(
      computeOverlayBounds(display, { position: 'top-right', offsetX: 20, offsetY: 10 }, size),
      { x: 1600, y: 10, width: 300, height: 120 },
    );
    assert.deepEqual(
      computeOverlayBounds(display, { position: 'bottom-left', offsetX: 20, offsetY: 10 }, size),
      { x: 20, y: 910, width: 300, height: 120 },
    );
    assert.deepEqual(
      computeOverlayBounds(display, { position: 'bottom-right', offsetX: 20, offsetY: 10 }, size),
      { x: 1600, y: 910, width: 300, height: 120 },
    );
    assert.deepEqual(
      computeOverlayBounds(display, { position: 'top-center', offsetX: 20, offsetY: 15 }, size),
      { x: 810, y: 15, width: 300, height: 120 },
    );

    assert.equal(shouldOverlayBeVisible({ enabled: false, onlyShowWhenPlaying: false }, 1), false);
    assert.equal(shouldOverlayBeVisible({ enabled: true, onlyShowWhenPlaying: false }, null), true);
    assert.equal(shouldOverlayBeVisible({ enabled: true, onlyShowWhenPlaying: true }, null), false);
    assert.equal(shouldOverlayBeVisible({ enabled: true, onlyShowWhenPlaying: true }, 42), true);
  });

  it('OverlayManager reveals via showInactive, sets click-through without forward, handles edge-triggered hotkey + debounce, and cleans up on destroy', () => {
    const entryUrl = 'http://localhost:5173/';
    let mockCtrl = null;
    let capturedWinOptions = null;
    let currentKeyDown = false;
    const configChanges = [];

    const manager = new OverlayManager({
      rendererEntryUrl: entryUrl,
      preloadPath: path.resolve('dist-electron/preload.cjs'),
      getConfig: () => loadAppSettings(db).overlayConfig,
      saveConfig: (patch) => saveAppSettings({ overlayConfig: patch }, db).overlayConfig,
      onConfigChanged: (cfg) => configChanges.push(cfg),
      screenProvider: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
      keyStateProvider: () => (currentKeyDown ? 0x8000 : 0),
      windowFactory: (opts) => {
        capturedWinOptions = opts;
        mockCtrl = createMockOverlayWindow(entryUrl);
        return mockCtrl.win;
      },
    });

    // Initial start with enabled=false does not create or show window
    manager.start(50);
    assert.equal(manager.getWindow(), null);
    assert.equal(manager.isOverlayVisible(), false);

    // Edge-triggered hotkey press (F9) enables overlay via showInactive
    currentKeyDown = true;
    assert.equal(manager.pollHotkey(1000), true);
    assert.ok(mockCtrl);
    assert.equal(capturedWinOptions.transparent, true);
    assert.equal(capturedWinOptions.frame, false);
    assert.equal(capturedWinOptions.skipTaskbar, true);
    assert.equal(capturedWinOptions.resizable, false);
    assert.equal(capturedWinOptions.focusable, false);
    assert.equal(capturedWinOptions.hasShadow, false);
    assert.equal(capturedWinOptions.backgroundColor, '#00000000');
    assert.equal(capturedWinOptions.webPreferences.contextIsolation, true);
    assert.equal(capturedWinOptions.webPreferences.nodeIntegration, false);
    assert.equal(capturedWinOptions.webPreferences.sandbox, true);

    assert.equal(mockCtrl.calls.show, 0);
    assert.equal(mockCtrl.calls.showInactive, 1);
    assert.deepEqual(mockCtrl.calls.setAlwaysOnTop[0], [true, 'screen-saver']);
    assert.deepEqual(mockCtrl.calls.setVisibleOnAllWorkspaces[0], [true, { visibleOnFullScreen: true }]);
    // Click-through MUST NOT pass { forward: true }
    assert.deepEqual(mockCtrl.calls.setIgnoreMouseEvents[0], [true, undefined]);
    assert.equal(manager.isOverlayVisible(), true);
    assert.equal(configChanges.length, 1);
    assert.equal(configChanges[0].enabled, true);

    // Navigation & window.open security checks
    assert.deepEqual(mockCtrl.getWindowOpenHandler()({ url: 'https://example.com' }), { action: 'deny' });
    let prevented = false;
    mockCtrl.getWcListener('will-frame-navigate')({
      url: 'https://evil.example/',
      isMainFrame: true,
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.equal(prevented, true);

    let allowedPrevented = false;
    mockCtrl.getWcListener('will-frame-navigate')({
      url: buildOverlayEntryUrl(entryUrl),
      isMainFrame: true,
      preventDefault: () => {
        allowedPrevented = true;
      },
    });
    assert.equal(allowedPrevented, false);

    // Holding key down does NOT re-trigger
    assert.equal(manager.pollHotkey(1400), false);
    assert.equal(manager.getConfig().enabled, true);

    // Releasing and pressing within 300ms debounce does NOT toggle
    currentKeyDown = false;
    manager.pollHotkey(1100);
    currentKeyDown = true;
    assert.equal(manager.pollHotkey(1200), false);
    assert.equal(manager.getConfig().enabled, true);

    // onlyShowWhenPlaying hides when activeGameId is null and shows on active game snapshot
    const updatedCfg = saveAppSettings(
      { overlayConfig: { ...manager.getConfig(), onlyShowWhenPlaying: true } },
      db,
    ).overlayConfig;
    manager.updateConfig(updatedCfg);
    assert.equal(manager.isOverlayVisible(), false);
    assert.equal(mockCtrl.calls.hide >= 1, true);

    const baseSnap = {
      timestamp: new Date().toISOString(),
      fpsCurrent: 120,
      fps1PctLow: 95,
      frametimeMs: 8.3,
      gpuWatts: 180,
      gpuSource: 'nvml',
      gpuLoadPct: 90,
      gpuTempC: 68,
      gpuName: 'RTX',
      cpuWatts: 55,
      cpuSource: 'estimated',
      cpuLoadPct: 40,
      cpuName: 'Ryzen',
      monitorWatts: 25,
      monitorSource: 'preset',
      monitorBrightnessPct: 80,
      monitorDisplayState: 'on',
      monitors: [],
      rawComponentWatts: 260,
      psuEfficiencyApplied: 1,
      psuLossWatts: 0,
      totalWatts: 260,
      rateVndPerKwh: 3000,
      pricingLayer: 'server_default',
      hourlyCostVnd: 780,
      activeGameId: 7,
      activeGameTitle: 'Test Game',
      activeSessionId: 99,
      sessionKwh: 0.01,
      sessionCostVnd: 30,
      todayKwh: 0.5,
      todayCostVnd: 1500,
    };
    manager.onSnapshot(baseSnap);
    assert.equal(manager.isOverlayVisible(), true);
    assert.equal(mockCtrl.calls.sent.some((s) => s.channel === 'power:snapshot'), true);

    // Resize clamping
    const resized = manager.resize(900, 10);
    assert.deepEqual(resized, { width: 720, height: 40 });

    // Clean destroy stops hotkey polling and destroys BrowserWindow
    manager.destroy();
    assert.equal(mockCtrl.calls.destroy, 1);
    assert.equal(manager.getWindow(), null);
  });
});
