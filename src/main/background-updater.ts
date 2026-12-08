import fs from 'node:fs';
import path from 'node:path';

export const SILENT_RESTART_MARKER_FILE = 'pending-silent-restart.json';
export const SILENT_RESTART_MARKER_TTL_MS = 5 * 60 * 1000;
export const POST_SESSION_COOLDOWN_MS = 90 * 1000;
export const MIN_HIDDEN_GRACE_MS = 15 * 1000;
export const BACKGROUND_UPDATE_POLL_MS = 60 * 1000;

export type BackgroundUpdateBlockingReason =
  | 'not_packaged'
  | 'disabled'
  | 'not_downloaded'
  | 'already_installing'
  | 'requires_elevation'
  | 'window_visible'
  | 'game_running'
  | 'fps_capture_active'
  | 'drive_sync_active'
  | 'post_session_work_active'
  | 'changing_account'
  | 'post_session_cooldown'
  | 'window_hidden_grace';

export interface BackgroundUpdateReadinessInput {
  isPackaged: boolean;
  enabled: boolean;
  updateDownloaded: boolean;
  installTriggered: boolean;
  canWriteInstallDir: boolean;
  windowVisible: boolean;
  activeGamesCount: number;
  hasActiveFpsCapture: boolean;
  hasActiveDriveSync: boolean;
  hasPendingPostSessionWork: boolean;
  changingAccount: boolean;
  lastWindowHiddenAt: number | null;
  lastSessionEndedAt: number | null;
  updateDownloadedAt?: number | null;
  now?: number;
  postSessionCooldownMs?: number;
  minHiddenGraceMs?: number;
}

export type BackgroundUpdateDecision =
  | { shouldInstall: true; reason: 'ready' }
  | { shouldInstall: false; reason: BackgroundUpdateBlockingReason; retryAfterMs?: number };

interface SilentRestartMarker {
  createdAt: number;
  expiresAt: number;
  targetVersion: string | null;
}

function getSilentRestartMarkerPath(userDataDir: string): string {
  return path.join(userDataDir, SILENT_RESTART_MARKER_FILE);
}

/**
 * Persists a one-shot marker in userData so the restarted app starts hidden
 * in the system tray right after a silent background update.
 */
export function markSilentUpdateRestart(
  userDataDir: string,
  options?: { targetVersion?: string; now?: number; ttlMs?: number }
): boolean {
  if (!userDataDir) return false;
  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? SILENT_RESTART_MARKER_TTL_MS;
  const markerPath = getSilentRestartMarkerPath(userDataDir);
  const tempPath = `${markerPath}.tmp`;
  const payload: SilentRestartMarker = {
    createdAt: now,
    expiresAt: now + ttlMs,
    targetVersion: options?.targetVersion ?? null,
  };

  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(tempPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tempPath, markerPath);
    return true;
  } catch {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {}
    return false;
  }
}

/** Removes any pending silent-restart marker (e.g. before a manual restart). */
export function clearSilentUpdateRestart(userDataDir: string): void {
  if (!userDataDir) return;
  try {
    fs.unlinkSync(getSilentRestartMarkerPath(userDataDir));
  } catch {}
}

/**
 * Reads and immediately deletes the one-shot silent-restart marker.
 * Always deletes the marker so corrupted or expired markers never loop.
 */
export function consumeSilentUpdateRestart(
  userDataDir: string,
  options?: { now?: number }
): boolean {
  if (!userDataDir) return false;
  const markerPath = getSilentRestartMarkerPath(userDataDir);
  let raw: string;
  try {
    raw = fs.readFileSync(markerPath, 'utf8');
  } catch {
    return false;
  } finally {
    try {
      fs.unlinkSync(markerPath);
    } catch {}
  }

  try {
    const parsed = JSON.parse(raw) as Partial<SilentRestartMarker> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt)
    ) {
      return false;
    }
    const now = options?.now ?? Date.now();
    return parsed.expiresAt >= now;
  } catch {
    return false;
  }
}

/**
 * Probes whether the install directory is writable without triggering a UAC
 * elevation prompt. Portable builds and non-writable folders (e.g. Program Files)
 * return false so silent background restarts are skipped.
 */
export function canWriteInstallDirWithoutElevation(
  exePath: string,
  options?: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    fsOps?: {
      writeFileSync: typeof fs.writeFileSync;
      unlinkSync: typeof fs.unlinkSync;
    };
  }
): boolean {
  const env = options?.env ?? process.env;
  if (env.PORTABLE_EXECUTABLE_DIR || env.PORTABLE_EXECUTABLE_FILE) {
    return false;
  }
  if (!exePath) {
    return false;
  }
  const platform = options?.platform ?? process.platform;
  if (platform !== 'win32') {
    return true;
  }

  const installDir = path.dirname(exePath);
  const probePath = path.join(installDir, `.gv-update-probe-${process.pid}-${Date.now()}.tmp`);
  const writeFileSync = options?.fsOps?.writeFileSync ?? fs.writeFileSync;
  const unlinkSync = options?.fsOps?.unlinkSync ?? fs.unlinkSync;

  try {
    writeFileSync(probePath, '', { flag: 'wx' });
    return true;
  } catch {
    return false;
  } finally {
    try {
      unlinkSync(probePath);
    } catch {}
  }
}

/**
 * Evaluates whether it is completely safe to silently install a downloaded
 * update and restart GameVault into the system tray.
 */
export function evaluateBackgroundAutoInstall(
  input: BackgroundUpdateReadinessInput
): BackgroundUpdateDecision {
  if (!input.isPackaged) {
    return { shouldInstall: false, reason: 'not_packaged' };
  }
  if (!input.enabled) {
    return { shouldInstall: false, reason: 'disabled' };
  }
  if (!input.updateDownloaded) {
    return { shouldInstall: false, reason: 'not_downloaded' };
  }
  if (input.installTriggered) {
    return { shouldInstall: false, reason: 'already_installing' };
  }
  if (!input.canWriteInstallDir) {
    return { shouldInstall: false, reason: 'requires_elevation' };
  }
  if (input.windowVisible) {
    return { shouldInstall: false, reason: 'window_visible' };
  }
  if (input.activeGamesCount > 0) {
    return { shouldInstall: false, reason: 'game_running' };
  }
  if (input.hasActiveFpsCapture) {
    return { shouldInstall: false, reason: 'fps_capture_active' };
  }
  if (input.hasActiveDriveSync) {
    return { shouldInstall: false, reason: 'drive_sync_active' };
  }
  if (input.hasPendingPostSessionWork) {
    return { shouldInstall: false, reason: 'post_session_work_active' };
  }
  if (input.changingAccount) {
    return { shouldInstall: false, reason: 'changing_account' };
  }

  const now = input.now ?? Date.now();
  const postSessionCooldownMs = input.postSessionCooldownMs ?? POST_SESSION_COOLDOWN_MS;
  if (input.lastSessionEndedAt !== null) {
    const elapsedSinceSession = now - input.lastSessionEndedAt;
    if (elapsedSinceSession < postSessionCooldownMs) {
      return {
        shouldInstall: false,
        reason: 'post_session_cooldown',
        retryAfterMs: Math.max(0, postSessionCooldownMs - elapsedSinceSession),
      };
    }
  }

  const minHiddenGraceMs = input.minHiddenGraceMs ?? MIN_HIDDEN_GRACE_MS;
  const hiddenAnchor = Math.max(input.lastWindowHiddenAt ?? 0, input.updateDownloadedAt ?? 0);
  if (hiddenAnchor > 0) {
    const elapsedSinceHidden = now - hiddenAnchor;
    if (elapsedSinceHidden < minHiddenGraceMs) {
      return {
        shouldInstall: false,
        reason: 'window_hidden_grace',
        retryAfterMs: Math.max(0, minHiddenGraceMs - elapsedSinceHidden),
      };
    }
  }

  return { shouldInstall: true, reason: 'ready' };
}
