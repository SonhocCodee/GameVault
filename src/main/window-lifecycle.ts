export interface BrowserWindowLike {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  isVisible(): boolean;
  show(): void;
  restore(): void;
  focus(): void;
  setAlwaysOnTop(flag: boolean): void;
  destroy(): void;
  webContents: {
    isDestroyed(): boolean;
    isLoading(): boolean;
    send(channel: string, ...args: unknown[]): void;
    reload(): void;
    once(event: string, listener: (...args: unknown[]) => void): void;
  };
}

export interface MainWindowLifecycleDeps {
  createWindow: () => BrowserWindowLike;
  attachWindowPowerHook?: (win: BrowserWindowLike) => void;
  detachWindowPowerHook?: () => void;
  destroyOverlay?: () => void;
  notifyBackgroundUpdateStateChanged?: () => void;
  focusApp?: () => void;
  platform?: NodeJS.Platform;
  now?: () => number;
  onWindowCreated?: (win: BrowserWindowLike) => void;
  onDidFinishLoad?: (win: BrowserWindowLike) => void;
  onWindowRevealed?: (win: BrowserWindowLike) => void;
  reapplyQuietModePriority?: () => void;
  initialCloseToTrayEnabled?: boolean;
  initialHasTray?: boolean;
}

export interface MainWindowLifecycleController {
  initStartup(startHidden: boolean): void;
  getWindow(): BrowserWindowLike | null;
  showMainWindow(): void;
  handleWindowClose(win: BrowserWindowLike, event: { preventDefault(): void }): void;
  handleWindowClosed(win: BrowserWindowLike): void;
  shouldQuitOnWindowAllClosed(): boolean;
  setForceQuit(value: boolean): void;
  setCloseToTrayEnabled(value: boolean): void;
  setHasTray(value: boolean): void;
  getLastWindowHiddenAt(): number | null;
  isWindowVisible(): boolean;
  safeSend(channel: string, ...args: unknown[]): boolean;
  reloadIfAlive(): void;
  queueOrSendCommunityNotifyOpen(): void;
  consumePendingCommunityNotifyOpen(): boolean;
}

export function shouldStartHidden(
  argv: readonly string[],
  silentRestartHidden: boolean,
): boolean {
  return (
    argv.includes('--hidden') ||
    argv.includes('--minimized') ||
    Boolean(silentRestartHidden)
  );
}

export function createMainWindowLifecycle(
  deps: MainWindowLifecycleDeps,
): MainWindowLifecycleController {
  let mainWindow: BrowserWindowLike | null = null;
  let creatingWindow = false;
  let closeToTrayEnabled = deps.initialCloseToTrayEnabled ?? true;
  let hasTray = deps.initialHasTray ?? false;
  let forceQuit = false;
  let lastWindowHiddenAt: number | null = null;
  let pendingCommunityNotifyOpen = false;

  const platform = deps.platform ?? process.platform;
  const now = deps.now ?? (() => Date.now());

  const createAndBindWindow = (): BrowserWindowLike | null => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      return mainWindow;
    }
    if (creatingWindow) {
      return mainWindow;
    }

    creatingWindow = true;
    try {
      const win = deps.createWindow();
      mainWindow = win;
      lastWindowHiddenAt = null;

      try {
        deps.attachWindowPowerHook?.(win);
      } catch {}

      if (win.webContents && typeof win.webContents.once === 'function') {
        win.webContents.once('did-finish-load', () => {
          if (
            pendingCommunityNotifyOpen &&
            !win.isDestroyed() &&
            win.webContents &&
            !win.webContents.isDestroyed()
          ) {
            pendingCommunityNotifyOpen = false;
            try {
              win.webContents.send('community:notify-open');
            } catch {}
          }
          try {
            deps.reapplyQuietModePriority?.();
          } catch {}
          try {
            deps.onDidFinishLoad?.(win);
          } catch {}
        });
      }

      try {
        deps.onWindowCreated?.(win);
      } catch {}

      return win;
    } finally {
      creatingWindow = false;
    }
  };

  const focusWindow = (win: BrowserWindowLike): void => {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) {
      win.restore();
    }
    win.show();
    if (platform === 'win32') {
      win.setAlwaysOnTop(true);
      win.focus();
      win.setAlwaysOnTop(false);
    } else {
      win.focus();
    }
    try {
      deps.focusApp?.();
    } catch {}
    lastWindowHiddenAt = null;
  };

  return {
    initStartup(startHidden: boolean): void {
      if (startHidden) {
        lastWindowHiddenAt = now();
        return;
      }
      lastWindowHiddenAt = null;
      createAndBindWindow();
    },

    getWindow(): BrowserWindowLike | null {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return null;
      }
      return mainWindow;
    },

    showMainWindow(): void {
      const existing =
        mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      if (!existing) {
        if (creatingWindow) return;
        const created = createAndBindWindow();
        if (created && !created.isDestroyed()) {
          focusWindow(created);
          try {
            deps.reapplyQuietModePriority?.();
          } catch {}
          try {
            deps.onWindowRevealed?.(created);
          } catch {}
        }
        return;
      }

      focusWindow(existing);
      try {
        deps.onWindowRevealed?.(existing);
      } catch {}
    },

    handleWindowClose(
      win: BrowserWindowLike,
      event: { preventDefault(): void },
    ): void {
      if (closeToTrayEnabled && hasTray && !forceQuit) {
        event.preventDefault();
        lastWindowHiddenAt = now();
        try {
          deps.detachWindowPowerHook?.();
        } catch {}
        if (mainWindow === win) {
          mainWindow = null;
        }
        if (!win.isDestroyed()) {
          win.destroy();
        }
        try {
          deps.notifyBackgroundUpdateStateChanged?.();
        } catch {}
        return;
      }

      try {
        deps.detachWindowPowerHook?.();
      } catch {}
      try {
        deps.destroyOverlay?.();
      } catch {}
    },

    handleWindowClosed(win: BrowserWindowLike): void {
      try {
        deps.detachWindowPowerHook?.();
      } catch {}
      if (mainWindow === win) {
        mainWindow = null;
      }
    },

    shouldQuitOnWindowAllClosed(): boolean {
      if (closeToTrayEnabled && hasTray && !forceQuit) {
        return false;
      }
      return true;
    },

    setForceQuit(value: boolean): void {
      forceQuit = Boolean(value);
    },

    setCloseToTrayEnabled(value: boolean): void {
      closeToTrayEnabled = Boolean(value);
    },

    setHasTray(value: boolean): void {
      hasTray = Boolean(value);
    },

    getLastWindowHiddenAt(): number | null {
      return lastWindowHiddenAt;
    },

    isWindowVisible(): boolean {
      return Boolean(
        mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible(),
      );
    },

    safeSend(channel: string, ...args: unknown[]): boolean {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      if (!mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
        return false;
      }
      try {
        mainWindow.webContents.send(channel, ...args);
        return true;
      } catch {
        return false;
      }
    },

    reloadIfAlive(): void {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (!mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
        return;
      }
      try {
        mainWindow.webContents.reload();
      } catch {}
    },

    queueOrSendCommunityNotifyOpen(): void {
      const win = mainWindow;
      if (
        win &&
        !win.isDestroyed() &&
        win.webContents &&
        !win.webContents.isDestroyed() &&
        !win.webContents.isLoading()
      ) {
        pendingCommunityNotifyOpen = false;
        try {
          win.webContents.send('community:notify-open');
        } catch {}
        return;
      }
      pendingCommunityNotifyOpen = true;
    },

    consumePendingCommunityNotifyOpen(): boolean {
      const wasPending = pendingCommunityNotifyOpen;
      pendingCommunityNotifyOpen = false;
      return wasPending;
    },
  };
}
