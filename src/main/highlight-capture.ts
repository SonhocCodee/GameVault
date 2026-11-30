import fs from 'node:fs';
import path from 'node:path';
import { app, desktopCapturer, Notification } from 'electron';
import type { BrowserWindow } from 'electron';
import { getCurrentSession } from './auth.ts';
import { getGameById } from './db.ts';
import { loadAppSettings } from './settings.ts';
import { getForegroundProcessInfo } from './tracker.ts';
import type { ActiveSessionInfo, CloseSessionResult } from './tracker.ts';
import type { AppSettings, HighlightPromptPayload } from '../shared/types.js';

const FIRST_CAPTURE_DELAY_MS = 2 * 60_000;
const CAPTURE_INTERVAL_MS = 6 * 60_000;
const MAX_AUTO_CAPTURES = 4;
const MAX_PROMPT_IMAGES = 3;
const MIN_SESSION_MINUTES = 5;
const PROMPT_COOLDOWN_MS = 15 * 60_000;
const PENDING_MAX_AGE_MS = 24 * 60 * 60_000;
const CLEANUP_MAX_AGE_MS = 48 * 60 * 60_000;
const STARTUP_CHECK_DELAY_MS = 18_000;

interface ActiveCaptureState {
  sessionId: number;
  gameId: number;
  gameTitle: string;
  steamId?: number;
  processName: string;
  pid: number;
  startedAtMs: number;
  autoPaths: string[];
  f6Paths: string[];
  firstTimer: NodeJS.Timeout | null;
  intervalTimer: NodeJS.Timeout | null;
  capturing: boolean;
}

interface PendingHighlightPrompt {
  uid: string;
  sessionId: number;
  gameId: number;
  gameTitle: string;
  steamId?: number;
  startedAtMs: number;
  updatedAtMs: number;
  endedAtMs?: number;
  durationMinutes?: number;
  autoPaths: string[];
  f6Paths: string[];
  notified: boolean;
}

interface CooldownState {
  lastPromptAtMs: number;
}

let enabled = true;
let getWindow: () => BrowserWindow | null = () => null;
let revealMainWindow: () => void = () => {};
let active: ActiveCaptureState | null = null;
let pendingStartupTimer: NodeJS.Timeout | null = null;
let latestPromptToOpen: HighlightPromptPayload | null = null;
const activeNotifications = new Set<Notification>();

function capturesRootDir(): string {
  return path.join(app.getPath('userData'), 'highlight-captures');
}

function pendingFilePath(): string {
  return path.join(app.getPath('userData'), 'pending-highlight-prompt.json');
}

function cooldownFilePath(): string {
  return path.join(app.getPath('userData'), 'highlight-prompt-cooldown.json');
}

function readJson<T>(filePath: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeJson(filePath: string, data: unknown): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
  } catch {}
}

function removePendingFile(): void {
  try {
    if (fs.existsSync(pendingFilePath())) {
      fs.unlinkSync(pendingFilePath());
    }
  } catch {}
}

function canPromptNow(): boolean {
  const state = readJson<CooldownState>(cooldownFilePath());
  if (!state || typeof state.lastPromptAtMs !== 'number') return true;
  return Date.now() - state.lastPromptAtMs >= PROMPT_COOLDOWN_MS;
}

function markPromptCooldown(): void {
  writeJson(cooldownFilePath(), { lastPromptAtMs: Date.now() } satisfies CooldownState);
}

function filterExistingPaths(paths: string[]): string[] {
  const result: string[] = [];
  for (const p of paths) {
    try {
      if (p && fs.existsSync(p) && fs.statSync(p).size > 0) {
        result.push(p);
      }
    } catch {}
  }
  return result;
}

function pickPromptImages(f6Paths: string[], autoPaths: string[]): string[] {
  const f6 = filterExistingPaths(f6Paths);
  if (f6.length > 0) {
    return f6.slice(-MAX_PROMPT_IMAGES);
  }
  const auto = filterExistingPaths(autoPaths);
  return auto.slice(-MAX_PROMPT_IMAGES);
}

function persistActivePending(endedAtMs?: number, durationMinutes?: number, notified = false): void {
  if (!active) return;
  const uid = getCurrentSession()?.user.uid;
  if (!uid) return;
  const payload: PendingHighlightPrompt = {
    uid,
    sessionId: active.sessionId,
    gameId: active.gameId,
    gameTitle: active.gameTitle,
    steamId: active.steamId,
    startedAtMs: active.startedAtMs,
    updatedAtMs: Date.now(),
    endedAtMs,
    durationMinutes,
    autoPaths: active.autoPaths,
    f6Paths: active.f6Paths,
    notified,
  };
  writeJson(pendingFilePath(), payload);
}

function isGameInForeground(state: ActiveCaptureState): boolean {
  const fg = getForegroundProcessInfo();
  if (!fg) return false;
  if (fg.pid && fg.pid === state.pid) return true;
  const fgName = fg.exeName?.toLowerCase();
  const gameName = state.processName?.toLowerCase();
  if (!fgName || !gameName) return false;
  return fgName === gameName || fgName.replace(/\.exe$/, '') === gameName.replace(/\.exe$/, '');
}

async function captureForegroundGameFrame(state: ActiveCaptureState): Promise<void> {
  if (!enabled || state.capturing) return;
  if (!active || active.sessionId !== state.sessionId) return;
  if (state.autoPaths.length >= MAX_AUTO_CAPTURES) return;
  if (!getCurrentSession()?.user.uid) return;
  if (!isGameInForeground(state)) return;

  state.capturing = true;
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1280, height: 720 },
    });
    if (!sources.length) return;
    const jpeg = sources[0].thumbnail.toJPEG(85);
    if (!jpeg || jpeg.length <= 2048) return;

    const dir = path.join(capturesRootDir(), String(state.sessionId));
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `highlight-${Date.now()}.jpg`);
    fs.writeFileSync(filePath, jpeg);

    if (!active || active.sessionId !== state.sessionId) return;
    state.autoPaths.push(filePath);
    persistActivePending();
  } catch (err) {
    console.warn('[highlight-capture] capture failed:', err);
  } finally {
    state.capturing = false;
  }
}

function clearSessionTimers(state: ActiveCaptureState | null): void {
  if (!state) return;
  if (state.firstTimer) clearTimeout(state.firstTimer);
  if (state.intervalTimer) clearInterval(state.intervalTimer);
  state.firstTimer = null;
  state.intervalTimer = null;
}

function deliverPromptToWindow(payload: HighlightPromptPayload, focusWindow: boolean): void {
  if (focusWindow) {
    revealMainWindow();
  }

  const window = getWindow();
  if (!window || window.isDestroyed()) {
    latestPromptToOpen = payload;
    return;
  }

  if (focusWindow) {
    if (window.isMinimized()) window.restore();
    window.show();
    if (process.platform === 'win32') {
      window.setAlwaysOnTop(true);
      window.focus();
      window.setAlwaysOnTop(false);
    } else {
      window.focus();
    }
    app.focus({ steal: true });
  }

  if (window.webContents.isLoading()) {
    latestPromptToOpen = payload;
    return;
  }

  latestPromptToOpen = null;
  window.webContents.send('community:highlight-prompt', payload);
}

function showHighlightNotification(payload: HighlightPromptPayload, fromPreviousSession: boolean): void {
  if (payload.imagePaths.length === 0) return;
  markPromptCooldown();
  deliverPromptToWindow(payload, false);

  if (!Notification.isSupported()) return;
  const count = payload.imagePaths.length;
  const body = fromPreviousSession
    ? `Hôm trước bạn vừa chơi ${payload.gameTitle} (${payload.durationMinutes} phút) — Đăng ${count} ảnh khoảnh khắc lên cộng đồng nhé?`
    : `Bạn vừa chơi xong ${payload.gameTitle} (${payload.durationMinutes} phút) — Đăng ${count} ảnh khoảnh khắc lên cộng đồng nhé?`;

  const notification = new Notification({
    title: 'GameVault',
    body,
    icon: path.join(__dirname, '../assets/icon.png'),
  });
  activeNotifications.add(notification);
  const cleanup = () => {
    activeNotifications.delete(notification);
  };
  notification.on('click', () => {
    cleanup();
    deliverPromptToWindow(payload, true);
  });
  notification.on('close', cleanup);
  notification.on('failed', cleanup);
  notification.show();
}

function cleanupOldCaptures(): void {
  const root = capturesRootDir();
  if (!fs.existsSync(root)) return;
  const now = Date.now();
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(root, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > CLEANUP_MAX_AGE_MS) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch {}
    }
  } catch {}
}

function checkPendingStartupPrompt(): void {
  if (!enabled) return;
  const session = getCurrentSession();
  if (!session?.user.uid) return;
  const pending = readJson<PendingHighlightPrompt>(pendingFilePath());
  if (!pending || pending.notified || pending.uid !== session.user.uid) return;

  const refTime = pending.endedAtMs || pending.updatedAtMs || pending.startedAtMs;
  if (Date.now() - refTime > PENDING_MAX_AGE_MS) {
    removePendingFile();
    return;
  }

  const durationMinutes =
    pending.durationMinutes ??
    Math.max(1, Math.round(((pending.updatedAtMs || Date.now()) - pending.startedAtMs) / 60_000));
  if (durationMinutes < MIN_SESSION_MINUTES) {
    removePendingFile();
    return;
  }

  const imagePaths = pickPromptImages(pending.f6Paths || [], pending.autoPaths || []);
  if (imagePaths.length === 0) {
    removePendingFile();
    return;
  }

  if (!canPromptNow()) return;

  writeJson(pendingFilePath(), { ...pending, notified: true } satisfies PendingHighlightPrompt);
  showHighlightNotification(
    {
      gameId: pending.gameId,
      gameTitle: pending.gameTitle,
      steamId: pending.steamId,
      durationMinutes,
      imagePaths,
    },
    true,
  );
}

export function startHighlightCapture(
  getWindowCallback: () => BrowserWindow | null,
  revealWindowCallback?: () => void,
): void {
  getWindow = getWindowCallback;
  revealMainWindow = revealWindowCallback || (() => {});
  const settings = loadAppSettings();
  enabled = settings.highlightCaptureEnabled;
  cleanupOldCaptures();
  if (pendingStartupTimer) clearTimeout(pendingStartupTimer);
  pendingStartupTimer = setTimeout(() => {
    checkPendingStartupPrompt();
  }, STARTUP_CHECK_DELAY_MS);
  pendingStartupTimer.unref?.();
}

export function updateHighlightCaptureConfig(settings: AppSettings): void {
  enabled = settings.highlightCaptureEnabled;
  if (!enabled && active) {
    clearSessionTimers(active);
  }
}

export function beginHighlightSession(session: ActiveSessionInfo): void {
  clearSessionTimers(active);
  const game = getGameById(session.gameId);
  const state: ActiveCaptureState = {
    sessionId: session.sessionId,
    gameId: session.gameId,
    gameTitle: session.gameTitle,
    steamId: game?.steam_id ?? undefined,
    processName: session.processName || '',
    pid: session.pid,
    startedAtMs: session.startTime.getTime(),
    autoPaths: [],
    f6Paths: [],
    firstTimer: null,
    intervalTimer: null,
    capturing: false,
  };
  active = state;

  if (!enabled) return;

  state.firstTimer = setTimeout(() => {
    void captureForegroundGameFrame(state);
    state.intervalTimer = setInterval(() => {
      void captureForegroundGameFrame(state);
    }, CAPTURE_INTERVAL_MS);
    state.intervalTimer.unref?.();
  }, FIRST_CAPTURE_DELAY_MS);
  state.firstTimer.unref?.();
}

export function recordHighlightF6Screenshot(gameTitle: string, filePath: string): void {
  if (!enabled || !active || !filePath) return;
  if (active.gameTitle.trim().toLowerCase() !== gameTitle.trim().toLowerCase()) return;
  if (!fs.existsSync(filePath)) return;
  if (!active.f6Paths.includes(filePath)) {
    active.f6Paths.push(filePath);
    persistActivePending();
  }
}

export function finishHighlightSession(result: CloseSessionResult): void {
  const current = active;
  clearSessionTimers(current);
  active = null;

  if (!current || !enabled) return;
  if (result.discarded || !result.gameId || !result.sessionId) {
    removePendingFile();
    return;
  }

  const durationMinutes = Math.max(
    1,
    Math.round((Date.now() - current.startedAtMs) / 60_000),
  );
  if (durationMinutes < MIN_SESSION_MINUTES) {
    removePendingFile();
    return;
  }

  const imagePaths = pickPromptImages(current.f6Paths, current.autoPaths);
  if (imagePaths.length === 0) {
    removePendingFile();
    return;
  }

  const uid = getCurrentSession()?.user.uid;
  if (!uid) return;

  const canNotify = canPromptNow();
  const pending: PendingHighlightPrompt = {
    uid,
    sessionId: current.sessionId,
    gameId: current.gameId,
    gameTitle: current.gameTitle,
    steamId: current.steamId,
    startedAtMs: current.startedAtMs,
    updatedAtMs: Date.now(),
    endedAtMs: Date.now(),
    durationMinutes,
    autoPaths: current.autoPaths,
    f6Paths: current.f6Paths,
    notified: canNotify,
  };
  writeJson(pendingFilePath(), pending);

  if (canNotify) {
    showHighlightNotification(
      {
        gameId: current.gameId,
        gameTitle: current.gameTitle,
        steamId: current.steamId,
        durationMinutes,
        imagePaths,
      },
      false,
    );
  }
}

export function consumeLatestHighlightPrompt(): HighlightPromptPayload | null {
  const p = latestPromptToOpen;
  latestPromptToOpen = null;
  return p;
}

export function readHighlightImagesAsBase64(imagePaths: string[]): Array<{
  name: string;
  mimeType: string;
  dataBase64: string;
}> {
  const allowedExts = new Set(['.jpg', '.jpeg', '.png', '.webp']);
  const results: Array<{ name: string; mimeType: string; dataBase64: string }> = [];
  for (const rawPath of imagePaths.slice(0, MAX_PROMPT_IMAGES)) {
    if (typeof rawPath !== 'string' || !rawPath) continue;
    const ext = path.extname(rawPath).toLowerCase();
    if (!allowedExts.has(ext)) continue;
    try {
      const stat = fs.statSync(rawPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > 20 * 1024 * 1024) continue;
      const buf = fs.readFileSync(rawPath);
      const mimeType =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      results.push({
        name: path.basename(rawPath),
        mimeType,
        dataBase64: buf.toString('base64'),
      });
    } catch {}
  }
  return results;
}
