import { createRequire } from 'node:module';
import electronModule from 'electron';
import type { BrowserWindow as ElectronBrowserWindow } from 'electron';
import {
  clampNumber,
  DEFAULT_OVERLAY_CONFIG,
  type LivePowerSnapshot,
  type OverlayConfig,
} from '../shared/power.ts';
import { isRendererDocument } from './renderer-security.ts';

const require = createRequire(import.meta.url);
const electron = (typeof electronModule === 'object' && electronModule !== null ? electronModule : {}) as any;

export const OVERLAY_MIN_WIDTH = 180;
export const OVERLAY_MAX_WIDTH = 720;
export const OVERLAY_MIN_HEIGHT = 40;
export const OVERLAY_MAX_HEIGHT = 600;
export const OVERLAY_DEFAULT_WIDTH = 320;
export const OVERLAY_DEFAULT_HEIGHT = 140;
export const OVERLAY_HOTKEY_DEBOUNCE_MS = 300;
export const OVERLAY_DEFAULT_DESTROY_ON_HIDE_DELAY_MS = 5000;
export const OVERLAY_QUIET_HOTKEY_POLL_MS = 150;

export interface DisplayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayGeometry {
  workArea?: DisplayRect;
  bounds?: DisplayRect;
}

export interface OverlayWindowLike {
  isDestroyed(): boolean;
  setAlwaysOnTop(flag: boolean, level?: string): void;
  setVisibleOnAllWorkspaces(visible: boolean, options?: { visibleOnFullScreen?: boolean }): void;
  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void;
  setBounds(bounds: DisplayRect): void;
  showInactive(): void;
  hide(): void;
  destroy(): void;
  loadURL(url: string): Promise<void> | void;
  on(event: string, listener: (...args: any[]) => void): void;
  webContents: {
    isDestroyed(): boolean;
    mainFrame: any;
    send(channel: string, ...args: any[]): void;
    setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void;
    on(event: string, listener: (...args: any[]) => void): void;
  };
}

export interface OverlayManagerOptions {
  rendererEntryUrl: string;
  preloadPath: string;
  getConfig: () => OverlayConfig;
  saveConfig: (patch: Partial<OverlayConfig>) => OverlayConfig;
  onConfigChanged?: (config: OverlayConfig) => void;
  onVisibilityChanged?: (visible: boolean) => void;
  destroyOnHideDelayMs?: number;
  screenProvider?: () => DisplayGeometry | null;
  keyStateProvider?: ((vk: number) => number) | null;
  windowFactory?: (options: Record<string, any>) => OverlayWindowLike;
}

let cachedKeyStateFn: ((vk: number) => number) | null | undefined;

function getDefaultKeyStateProvider(): ((vk: number) => number) | null {
  if (cachedKeyStateFn !== undefined) return cachedKeyStateFn;
  if (process.platform !== 'win32') {
    cachedKeyStateFn = null;
    return null;
  }
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const fn = user32.func('GetAsyncKeyState', 'int16', ['int']);
    cachedKeyStateFn = (vk: number) => Number(fn(vk)) || 0;
  } catch {
    cachedKeyStateFn = null;
  }
  return cachedKeyStateFn;
}

export function clampOverlaySize(width: number, height: number): { width: number; height: number } {
  const w = Math.round(clampNumber(width, OVERLAY_MIN_WIDTH, OVERLAY_MAX_WIDTH, OVERLAY_DEFAULT_WIDTH));
  const h = Math.round(clampNumber(height, OVERLAY_MIN_HEIGHT, OVERLAY_MAX_HEIGHT, OVERLAY_DEFAULT_HEIGHT));
  return { width: w, height: h };
}

export function buildOverlayEntryUrl(rendererEntryUrl: string): string {
  const url = new URL(rendererEntryUrl);
  url.searchParams.set('mode', 'overlay');
  return url.href;
}

export function computeOverlayBounds(
  display: DisplayGeometry | null | undefined,
  config: Pick<OverlayConfig, 'position' | 'offsetX' | 'offsetY'>,
  windowSize: { width: number; height: number },
): DisplayRect {
  const rawArea = display?.workArea ?? display?.bounds;
  const area: DisplayRect =
    rawArea &&
    Number.isFinite(rawArea.width) &&
    Number.isFinite(rawArea.height) &&
    rawArea.width > 0 &&
    rawArea.height > 0
      ? {
          x: Math.round(rawArea.x || 0),
          y: Math.round(rawArea.y || 0),
          width: Math.round(rawArea.width),
          height: Math.round(rawArea.height),
        }
      : { x: 0, y: 0, width: 1920, height: 1080 };

  const size = clampOverlaySize(windowSize.width, windowSize.height);
  const offsetX = Math.round(clampNumber(config.offsetX, 0, 400, DEFAULT_OVERLAY_CONFIG.offsetX));
  const offsetY = Math.round(clampNumber(config.offsetY, 0, 400, DEFAULT_OVERLAY_CONFIG.offsetY));

  let x = area.x + offsetX;
  let y = area.y + offsetY;

  switch (config.position) {
    case 'top-right':
      x = area.x + area.width - size.width - offsetX;
      y = area.y + offsetY;
      break;
    case 'bottom-left':
      x = area.x + offsetX;
      y = area.y + area.height - size.height - offsetY;
      break;
    case 'bottom-right':
      x = area.x + area.width - size.width - offsetX;
      y = area.y + area.height - size.height - offsetY;
      break;
    case 'top-center':
      x = Math.round(area.x + (area.width - size.width) / 2);
      y = area.y + offsetY;
      break;
    case 'top-left':
    default:
      x = area.x + offsetX;
      y = area.y + offsetY;
      break;
  }

  const maxX = area.x + Math.max(0, area.width - size.width);
  const maxY = area.y + Math.max(0, area.height - size.height);
  return {
    x: Math.min(maxX, Math.max(area.x, x)),
    y: Math.min(maxY, Math.max(area.y, y)),
    width: size.width,
    height: size.height,
  };
}

export function shouldOverlayBeVisible(
  config: Pick<OverlayConfig, 'enabled' | 'onlyShowWhenPlaying'>,
  activeGameId: number | null,
): boolean {
  if (!config.enabled) return false;
  if (config.onlyShowWhenPlaying) {
    return typeof activeGameId === 'number' && Number.isFinite(activeGameId) && activeGameId > 0;
  }
  return true;
}

export class OverlayManager {
  private rendererEntryUrl: string;
  private preloadPath: string;
  private getConfigFn: () => OverlayConfig;
  private saveConfigFn: (patch: Partial<OverlayConfig>) => OverlayConfig;
  private onConfigChangedFn?: (config: OverlayConfig) => void;
  private onVisibilityChangedFn?: (visible: boolean) => void;
  private destroyOnHideDelayMs: number;
  private screenProvider: () => DisplayGeometry | null;
  private keyStateProvider: ((vk: number) => number) | null;
  private windowFactory?: (options: Record<string, any>) => OverlayWindowLike;

  private config: OverlayConfig;
  private overlayWindow: OverlayWindowLike | null = null;
  private windowSize: { width: number; height: number } = {
    width: OVERLAY_DEFAULT_WIDTH,
    height: OVERLAY_DEFAULT_HEIGHT,
  };
  private lastActiveGameId: number | null = null;
  private isVisible = false;
  private destroyed = false;

  private hideDestroyTimer: NodeJS.Timeout | null = null;
  private hotkeyTimer: NodeJS.Timeout | null = null;
  private hotkeyPollingStarted = false;
  private baseHotkeyPollMs = 50;
  private quietMode = false;
  private wasHotkeyDown = false;
  private lastHotkeyToggleAt = 0;

  constructor(options: OverlayManagerOptions) {
    this.rendererEntryUrl = options.rendererEntryUrl;
    this.preloadPath = options.preloadPath;
    this.getConfigFn = options.getConfig;
    this.saveConfigFn = options.saveConfig;
    this.onConfigChangedFn = options.onConfigChanged;
    this.onVisibilityChangedFn = options.onVisibilityChanged;
    this.destroyOnHideDelayMs =
      options.destroyOnHideDelayMs !== undefined
        ? options.destroyOnHideDelayMs
        : OVERLAY_DEFAULT_DESTROY_ON_HIDE_DELAY_MS;
    this.screenProvider = options.screenProvider ?? (() => this.readPrimaryDisplay());
    this.keyStateProvider =
      options.keyStateProvider !== undefined ? options.keyStateProvider : getDefaultKeyStateProvider();
    this.windowFactory = options.windowFactory;
    this.config = this.getConfigFn();
  }

  private readPrimaryDisplay(): DisplayGeometry | null {
    try {
      const scr = electron?.screen;
      if (scr && typeof scr.getPrimaryDisplay === 'function') {
        return scr.getPrimaryDisplay();
      }
    } catch {}
    return null;
  }

  public getConfig(): OverlayConfig {
    return {
      ...this.config,
      metrics: { ...this.config.metrics },
    };
  }

  public getWindow(): OverlayWindowLike | null {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return this.overlayWindow;
    }
    return null;
  }

  public isOverlayVisible(): boolean {
    return this.isVisible && Boolean(this.getWindow());
  }

  public getCurrentBounds(): DisplayRect {
    return computeOverlayBounds(this.screenProvider(), this.config, this.windowSize);
  }

  private createOverlayWindow(): OverlayWindowLike | null {
    if (this.destroyed) return null;
    const existing = this.getWindow();
    if (existing) return existing;

    const bounds = this.getCurrentBounds();
    const winOptions = {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      transparent: true,
      frame: false,
      skipTaskbar: true,
      resizable: false,
      focusable: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      show: false,
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    };

    let win: OverlayWindowLike;
    if (this.windowFactory) {
      win = this.windowFactory(winOptions);
    } else {
      const BrowserWindowCtor = electron?.BrowserWindow;
      if (typeof BrowserWindowCtor !== 'function') return null;
      win = new BrowserWindowCtor(winOptions) as ElectronBrowserWindow;
    }

    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    this.applyClickThrough(win);

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const guardNavigation = (event: { url: string; isMainFrame: boolean; preventDefault(): void }) => {
      if (!event.isMainFrame || !isRendererDocument(event.url, this.rendererEntryUrl)) {
        event.preventDefault();
      }
    };
    win.webContents.on('will-frame-navigate', guardNavigation);
    win.webContents.on('will-redirect', guardNavigation);

    win.on('closed', () => {
      if (this.overlayWindow === win) {
        this.overlayWindow = null;
        this.isVisible = false;
      }
    });

    this.overlayWindow = win;
    const overlayUrl = buildOverlayEntryUrl(this.rendererEntryUrl);
    void Promise.resolve(win.loadURL(overlayUrl)).catch(() => {});
    return win;
  }

  private applyClickThrough(win: OverlayWindowLike): void {
    if (this.config.clickThrough) {
      win.setIgnoreMouseEvents(true);
    } else {
      win.setIgnoreMouseEvents(false);
    }
  }

  public reposition(): void {
    const win = this.getWindow();
    if (!win) return;
    const bounds = this.getCurrentBounds();
    try {
      win.setBounds(bounds);
    } catch {}
  }

  public resize(width: number, height: number): { width: number; height: number } {
    const clamped = clampOverlaySize(width, height);
    if (clamped.width === this.windowSize.width && clamped.height === this.windowSize.height) {
      return this.windowSize;
    }
    this.windowSize = clamped;
    this.reposition();
    return this.windowSize;
  }

  private clearHideDestroyTimer(): void {
    if (this.hideDestroyTimer) {
      clearTimeout(this.hideDestroyTimer);
      this.hideDestroyTimer = null;
    }
  }

  private destroyOverlayWindowOnly(): void {
    this.clearHideDestroyTimer();
    const win = this.overlayWindow;
    this.overlayWindow = null;
    this.isVisible = false;
    if (win) {
      try {
        if (!win.isDestroyed()) {
          win.destroy();
        }
      } catch {}
    }
  }

  private scheduleHideDestroy(): void {
    this.clearHideDestroyTimer();
    if (!Number.isFinite(this.destroyOnHideDelayMs) || this.destroyOnHideDelayMs < 0) {
      return;
    }
    if (this.destroyOnHideDelayMs === 0) {
      this.destroyOverlayWindowOnly();
      return;
    }
    this.hideDestroyTimer = setTimeout(() => {
      this.hideDestroyTimer = null;
      if (!this.destroyed && !this.isVisible) {
        this.destroyOverlayWindowOnly();
      }
    }, this.destroyOnHideDelayMs);
    this.hideDestroyTimer.unref?.();
  }

  public syncVisibility(activeGameId: number | null = this.lastActiveGameId): boolean {
    this.lastActiveGameId = activeGameId;
    if (this.destroyed) return false;

    const prevVisible = this.isVisible;
    const wantVisible = shouldOverlayBeVisible(this.config, activeGameId);
    if (wantVisible) {
      this.clearHideDestroyTimer();
      const win = this.createOverlayWindow();
      if (!win) {
        this.isVisible = false;
        if (prevVisible) {
          try { this.onVisibilityChangedFn?.(false); } catch {}
        }
        return false;
      }
      win.setAlwaysOnTop(true, 'screen-saver');
      this.applyClickThrough(win);
      this.reposition();
      win.showInactive();
      this.isVisible = true;
      if (!prevVisible) {
        try { this.onVisibilityChangedFn?.(true); } catch {}
      }
      return true;
    }

    const existing = this.getWindow();
    if (existing) {
      existing.hide();
    }
    this.isVisible = false;
    if (existing) {
      this.scheduleHideDestroy();
    }
    if (prevVisible) {
      try { this.onVisibilityChangedFn?.(false); } catch {}
    }
    return false;
  }

  public updateConfig(nextConfig: OverlayConfig): void {
    this.config = {
      ...nextConfig,
      metrics: { ...nextConfig.metrics },
    };
    const win = this.getWindow();
    if (win) {
      this.applyClickThrough(win);
      this.reposition();
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('overlay:configChanged', this.getConfig());
      }
    }
    this.syncVisibility(this.lastActiveGameId);
    this.syncHotkeyTimer();
  }

  public toggle(): boolean {
    const nextEnabled = !this.config.enabled;
    const saved = this.saveConfigFn({ enabled: nextEnabled });
    this.updateConfig(saved);
    this.onConfigChangedFn?.(this.getConfig());
    return saved.enabled;
  }

  public onSnapshot(snapshot: LivePowerSnapshot): void {
    if (this.destroyed) return;
    this.lastActiveGameId = snapshot.activeGameId ?? null;
    const visible = this.syncVisibility(this.lastActiveGameId);
    if (!visible) return;
    const win = this.getWindow();
    if (win && !win.webContents.isDestroyed()) {
      win.webContents.send('power:snapshot', snapshot);
    }
  }

  public pollHotkey(nowMs: number = Date.now()): boolean {
    if (this.destroyed || !this.keyStateProvider) return false;
    const vk = this.config.toggleHotkeyVk;
    if (!Number.isFinite(vk) || vk <= 0) return false;

    try {
      const state = this.keyStateProvider(vk);
      const isDown = (state & 0x8000) !== 0;
      const pressedSinceLast = (state & 0x0001) !== 0;

      if (isDown && !this.wasHotkeyDown) {
        this.wasHotkeyDown = true;
        if (nowMs - this.lastHotkeyToggleAt >= OVERLAY_HOTKEY_DEBOUNCE_MS) {
          this.lastHotkeyToggleAt = nowMs;
          this.toggle();
          return true;
        }
      } else if (!isDown && pressedSinceLast && !this.wasHotkeyDown) {
        if (nowMs - this.lastHotkeyToggleAt >= OVERLAY_HOTKEY_DEBOUNCE_MS) {
          this.lastHotkeyToggleAt = nowMs;
          this.toggle();
          return true;
        }
      } else if (!isDown && this.wasHotkeyDown) {
        this.wasHotkeyDown = false;
      }
    } catch {}

    return false;
  }

  public getHotkeyPollIntervalMs(): number {
    return this.quietMode
      ? Math.max(this.baseHotkeyPollMs, OVERLAY_QUIET_HOTKEY_POLL_MS)
      : this.baseHotkeyPollMs;
  }

  private syncHotkeyTimer(): void {
    const validVk = Number.isFinite(this.config.toggleHotkeyVk) && this.config.toggleHotkeyVk > 0;
    if (!this.hotkeyPollingStarted || this.destroyed || !this.keyStateProvider || !validVk) {
      this.stopHotkeyPolling();
      return;
    }
    const targetMs = this.getHotkeyPollIntervalMs();
    if (this.hotkeyTimer) {
      clearInterval(this.hotkeyTimer);
      this.hotkeyTimer = null;
    }
    this.hotkeyTimer = setInterval(() => {
      this.pollHotkey();
    }, targetMs);
    this.hotkeyTimer.unref?.();
  }

  public setQuietMode(active: boolean): void {
    const next = Boolean(active);
    if (this.quietMode === next) return;
    this.quietMode = next;
    this.syncHotkeyTimer();
  }

  public isQuietMode(): boolean {
    return this.quietMode;
  }

  public start(pollMs: number = 50): void {
    this.destroyed = false;
    this.baseHotkeyPollMs = Math.max(25, Math.round(pollMs));
    this.hotkeyPollingStarted = true;
    this.config = this.getConfigFn();
    this.syncVisibility(this.lastActiveGameId);
    this.syncHotkeyTimer();
  }

  public stopHotkeyPolling(): void {
    if (this.hotkeyTimer) {
      clearInterval(this.hotkeyTimer);
      this.hotkeyTimer = null;
    }
    this.wasHotkeyDown = false;
  }

  public destroy(): void {
    this.destroyed = true;
    this.hotkeyPollingStarted = false;
    this.stopHotkeyPolling();
    this.destroyOverlayWindowOnly();
  }
}
