import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

const execAsync = promisify(exec);
import {
  getDb,
  recordPendingF6Capture,
  getUnmatchedF6Captures,
  markF6CaptureMatched,
  recordScreenshotSync,
} from './db.ts';
import { getForegroundProcessInfo, getTracker } from './tracker.ts';
import {
  copyAndUnlink,
  parseScreenshotTimestamp,
  DEFAULT_SCREENSHOTS_DIR,
  DEFAULT_MEDIA_DIR,
  SUPPORTED_EXTENSIONS,
} from './sync-screenshots.ts';
import { ensureGameFolder, sanitizeTitleForFolder } from './media.ts';
import { getGoogleDriveDesktopMediaDir } from './google-drive-desktop.ts';
import type { Game } from '../shared/types.js';

let win32Ready = false;
let GetAsyncKeyState: any = null;

try {
  if (process.platform === 'win32') {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    GetAsyncKeyState = user32.func('GetAsyncKeyState', 'int16', ['int']);
    win32Ready = true;
  }
} catch {
  win32Ready = false;
}

export const DEFAULT_F6_POLL_MS = 50;
export const QUIET_F6_POLL_MS = 200;

export interface F6SyncResult {
  file: string;
  gameTitle: string;
  targetPath: string;
  timestamp: string;
}

export interface F6CaptureOptions {
  keyStateProvider?: ((vk: number) => number) | null;
  quietPollMs?: number;
}

export class F6CaptureManager {
  private db: DatabaseSync;
  public screenshotsDir: string;
  public mediaDir: string;
  public prepareCaptureFolder?: (kind: 'screenshotsDir' | 'mediaBaseDir') => Promise<string>;
  public gdriveMediaDir: string | null = null;
  public isF6Down: boolean = false;
  public isEnabled: boolean = true;
  public hddMode: boolean = true;
  public driveSyncEnabled: boolean = false;
  public hotkeyVk: number = 0x75; // VK_F6
  public hotkeyName: string = 'F6';
  public lastCaptureTime: number = 0;
  private pollInterval: NodeJS.Timeout | null = null;
  private watcher: fs.FSWatcher | null = null;
  private syncDebounceTimer: NodeJS.Timeout | null = null;
  private syncSweepTimers: Set<NodeJS.Timeout> = new Set();
  private started: boolean = false;
  private basePollMs: number = DEFAULT_F6_POLL_MS;
  private quietMode: boolean = false;
  private quietPollMs: number = QUIET_F6_POLL_MS;
  private primedSinceEnable: boolean = false;
  private keyStateProvider: ((vk: number) => number) | null = null;
  private captureGeneration: number = 0;

  public onScreenshotSynced?: (result: F6SyncResult) => void;
  public onF6Captured?: (info: { gameTitle: string; timestamp: Date }) => void;

  constructor(
    customDb?: DatabaseSync,
    screenshotsDir: string = DEFAULT_SCREENSHOTS_DIR,
    mediaDir: string = DEFAULT_MEDIA_DIR,
    gdriveMediaDir?: string | null,
    options?: F6CaptureOptions
  ) {
    this.db = customDb || getDb();
    this.screenshotsDir = screenshotsDir;
    this.mediaDir = mediaDir;
    this.gdriveMediaDir = gdriveMediaDir !== undefined ? gdriveMediaDir : (customDb ? null : getGoogleDriveDesktopMediaDir());
    this.keyStateProvider =
      options?.keyStateProvider !== undefined
        ? options.keyStateProvider
        : (win32Ready && GetAsyncKeyState ? GetAsyncKeyState : null);
    this.quietPollMs =
      options?.quietPollMs && options.quietPollMs > 0
        ? options.quietPollMs
        : QUIET_F6_POLL_MS;
  }

  public setHotkey(keyName: string, vk?: number): void {
    this.hotkeyName = keyName;
    if (vk !== undefined && !isNaN(vk)) {
      this.hotkeyVk = vk;
    }
    console.log(`[F6Capture] Hotkey set to ${keyName} (VK: 0x${this.hotkeyVk.toString(16)})`);
  }

  private getEffectivePollMs(): number {
    return this.quietMode ? this.quietPollMs : this.basePollMs;
  }

  private rearmPollInterval(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    if (this.started && this.isEnabled && Boolean(this.keyStateProvider)) {
      const intervalMs = this.getEffectivePollMs();
      this.pollInterval = setInterval(() => {
        this.pollKey();
      }, intervalMs);
    }
  }

  public setEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    this.isEnabled = next;
    if (!next) {
      this.isF6Down = false;
      this.primedSinceEnable = false;
    }
    this.rearmPollInterval();
    console.log(`[F6Capture] Hotkey capture ${next ? 'ENABLED' : 'DISABLED'}`);
  }

  public setQuietMode(active: boolean): void {
    const next = Boolean(active);
    if (this.quietMode === next) return;
    this.quietMode = next;
    this.rearmPollInterval();
  }

  public isQuietMode(): boolean {
    return this.quietMode;
  }

  public getPollIntervalMs(): number {
    if (!this.pollInterval) return 0;
    return this.getEffectivePollMs();
  }

  public setPaths(screenshotsDir?: string, mediaDir?: string): void {
    if (screenshotsDir && screenshotsDir !== this.screenshotsDir) {
      this.screenshotsDir = screenshotsDir;
      if (this.watcher) {
        try {
          this.watcher.close();
        } catch {}
        this.watcher = null;
        this.startWatcher();
      }
    }
    if (mediaDir) {
      this.mediaDir = mediaDir;
    }
    this.gdriveMediaDir = getGoogleDriveDesktopMediaDir();
  }

  public setHddMode(mode: boolean): void {
    this.hddMode = mode;
    console.log(`[F6Capture] HDD Mode ${mode ? 'ENABLED (buffer & sync)' : 'DISABLED (direct save / SSD)'}`);
  }

  public setDriveSyncEnabled(enabled: boolean): void {
    this.driveSyncEnabled = enabled;
    console.log(`[F6Capture] Auto Google Drive mirror ${enabled ? 'ENABLED' : 'DISABLED'}`);
  }

  /**
   * Instantly copies a screenshot from C: buffer to Google Drive Desktop (G:\My Drive\GameVault\<GameTitle>).
   * Leaves the original file on C: untouched.
   */
  public mirrorScreenshotToGoogleDrive(filename: string, fullPath: string, explicitTitle?: string): boolean {
    if (!this.driveSyncEnabled) {
      return false;
    }
    if (!this.gdriveMediaDir) {
      this.gdriveMediaDir = getGoogleDriveDesktopMediaDir();
    }
    if (!this.gdriveMediaDir || !fs.existsSync(this.gdriveMediaDir)) {
      return false;
    }

    let gameTitle = explicitTitle;

    // 1. Try matching with pending F6 capture tokens in SQLite
    if (!gameTitle) {
      try {
        const stat = fs.statSync(fullPath);
        const fileTime = parseScreenshotTimestamp(filename, stat.mtime);
        if (fileTime) {
          const fileMs = fileTime.getTime();
          const pending = getUnmatchedF6Captures(this.db);
          let minDiff = Infinity;
          for (const cap of pending) {
            const capMs = new Date(cap.timestamp).getTime();
            const diff = Math.abs(fileMs - capMs);
            if (diff <= 30000 && diff < minDiff) {
              minDiff = diff;
              gameTitle = cap.game_title;
            }
          }
        }
      } catch {}
    }

    // 2. Try tracker active session
    if (!gameTitle) {
      const tracker = getTracker();
      if (tracker?.activeSession?.gameTitle) {
        gameTitle = tracker.activeSession.gameTitle;
      }
    }

    // 3. Try foreground process lookup
    if (!gameTitle) {
      try {
        const fg = getForegroundProcessInfo();
        const tracker = getTracker();
        if (fg.exeName) {
          const matched = tracker.findGameByProcess(fg.exeName);
          if (matched?.title) {
            gameTitle = matched.title;
          }
        }
      } catch {}
    }

    if (!gameTitle) {
      gameTitle = 'Screenshots';
    }

    const folderName = sanitizeTitleForFolder(gameTitle);
    const targetFolder = path.join(this.gdriveMediaDir, folderName);
    const targetPath = path.join(targetFolder, filename);

    try {
      if (!fs.existsSync(targetFolder)) {
        fs.mkdirSync(targetFolder, { recursive: true });
      }

      if (!fs.existsSync(targetPath)) {
        fs.copyFileSync(fullPath, targetPath);
        console.log(`[F6Capture] Instantly pushed screenshot to Google Drive (G:): ${targetPath}`);
        return true;
      }
    } catch (err) {
      console.warn(`[F6Capture] Failed to mirror screenshot to Google Drive:`, err);
    }
    return false;
  }

  private formatTimestamp(now: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  }

  private async captureScreenToFile(targetPath: string): Promise<boolean> {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const psScript = `
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$bmp.Save('${targetPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`.trim();

    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    await execAsync(`powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`);
    return fs.existsSync(targetPath);
  }

  /**
   * Captures primary screen into the SSD buffer folder (screenshotsDir) for HDD Mode.
   */
  public async captureToBufferFolder(now: Date = new Date()): Promise<string | null> {
    try {
      const filename = `Screenshot-F6-${this.formatTimestamp(now)}.png`;
      const buffer = await this.prepareCaptureFolder?.('screenshotsDir') ?? this.screenshotsDir;
      const targetPath = path.join(buffer, filename);
      if (await this.captureScreenToFile(targetPath)) {
        console.log(`[F6Capture] HDD Mode buffer capture saved: ${targetPath}`);
        return targetPath;
      }
    } catch (err) {
      console.warn('[F6Capture] HDD Mode buffer capture failed:', err);
    }
    return null;
  }

  /**
   * Directly captures primary screen and saves directly to the game's media folder
   * without creating temporary buffer files, optimizing SSD endurance.
   */
  public async captureDirectToGameFolder(
    gameId: number,
    gameTitle: string,
    now: Date = new Date(),
    captureId?: number
  ): Promise<F6SyncResult | null> {
    try {
      const root = await this.prepareCaptureFolder?.('mediaBaseDir') ?? this.mediaDir;
      const { fullPath: destFolder } = ensureGameFolder(gameTitle, root);
      const filename = `Screenshot-F6-${this.formatTimestamp(now)}.png`;
      const targetPath = path.join(destFolder, filename);

      if (await this.captureScreenToFile(targetPath)) {
        this.mirrorScreenshotToGoogleDrive(filename, targetPath, gameTitle);
        if (captureId) {
          markF6CaptureMatched(captureId, this.db);
        }
        recordScreenshotSync(
          {
            game_id: gameId,
            original_filename: filename,
            target_path: targetPath,
            file_timestamp: now.toISOString(),
          },
          this.db
        );

        const resultItem: F6SyncResult = {
          file: filename,
          gameTitle,
          targetPath,
          timestamp: now.toISOString(),
        };

        if (this.onScreenshotSynced) {
          this.onScreenshotSynced(resultItem);
        }

        console.log(`[F6Capture] Direct SSD capture saved: ${targetPath}`);
        return resultItem;
      }
    } catch (err) {
      // Direct capture fallback to buffer watcher
      console.warn('[F6Capture] Direct capture fell back to watcher:', err);
    }
    return null;
  }

  private clearSyncSweepTimers(): void {
    for (const timer of this.syncSweepTimers) {
      clearTimeout(timer);
    }
    this.syncSweepTimers.clear();
  }

  private scheduleFallbackSyncSweeps(): void {
    this.clearSyncSweepTimers();
    for (const delay of [400, 1200, 2500]) {
      const timer = setTimeout(() => {
        this.syncSweepTimers.delete(timer);
        this.scanAndSync();
      }, delay);
      timer.unref?.();
      this.syncSweepTimers.add(timer);
    }
  }

  /**
   * Starts periodic polling for configured hotkey and file watching on screenshots directory.
   */
  public start(pollMs: number = DEFAULT_F6_POLL_MS): void {
    if (this.started) return;
    this.started = true;
    this.basePollMs = pollMs > 0 ? pollMs : DEFAULT_F6_POLL_MS;
    this.primedSinceEnable = false;

    this.rearmPollInterval();
    this.startWatcher();
  }

  /**
   * Stops polling and closes file watchers.
   */
  public stop(): void {
    this.started = false;
    this.isF6Down = false;
    this.primedSinceEnable = false;
    this.captureGeneration++;

    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    if (this.syncDebounceTimer) {
      clearTimeout(this.syncDebounceTimer);
      this.syncDebounceTimer = null;
    }
    this.clearSyncSweepTimers();
  }

  /**
   * Polls the physical state of the configured hotkey.
   * Triggers handleF6Down on keydown transition (low-to-high) or quick tap between polls.
   */
  public pollKey(nowMs: number = Date.now()): void {
    if (!this.isEnabled || !this.keyStateProvider) return;
    try {
      const state = this.keyStateProvider(this.hotkeyVk);
      const isDown = (state & 0x8000) !== 0;
      const wasPressed = (state & 0x0001) !== 0;

      if (!this.primedSinceEnable) {
        this.primedSinceEnable = true;
        this.isF6Down = isDown;
        return;
      }

      if (isDown && !this.isF6Down) {
        this.isF6Down = true;
        this.handleF6Down(new Date(nowMs));
      } else if (!isDown && this.isF6Down) {
        this.isF6Down = false;
      } else if (
        !isDown &&
        !this.isF6Down &&
        wasPressed &&
        nowMs - this.lastCaptureTime >= 300
      ) {
        this.handleF6Down(new Date(nowMs));
      }
    } catch {
      // Non-throwing guarantee
    }
  }

  /**
   * Evaluates foreground window at the exact moment F6 is pressed.
   * If a game is active, records a pending capture event in SQLite.
   * If not a game, ignores to prevent non-game screenshots from being synced.
   */
  public handleF6Down(now: Date = new Date()): { gameTitle: string; timestamp: Date } | null {
    const fg = getForegroundProcessInfo();
    const tracker = getTracker();

    let activeGame: Game | null = null;

    if (tracker.activeSession) {
      // Currently tracking an active session
      activeGame = tracker.findGameByProcess(fg.exeName) || {
        id: tracker.activeSession.gameId,
        title: tracker.activeSession.gameTitle,
      } as Game;
    } else if (fg.exeName) {
      activeGame = tracker.findGameByProcess(fg.exeName);
      if (!activeGame && tracker.autoDetectNewGames && !tracker.isSystemProcess(fg.exeName) && !tracker.isPathIgnored(fg.exePath)) {
        activeGame = tracker.autoRegisterNewGame(fg.exeName, fg.exePath);
      }
    }

    if (activeGame) {
      this.lastCaptureTime = now.getTime();
      const timestampIso = now.toISOString();
      const captureId = recordPendingF6Capture(activeGame.id, activeGame.title, timestampIso, this.db);
      console.log(`[F6Capture] Logged capture token for "${activeGame.title}" at ${timestampIso} (HDD Mode: ${this.hddMode ? 'ON' : 'OFF'})`);

      if (this.onF6Captured) {
        this.onF6Captured({ gameTitle: activeGame.title, timestamp: now });
      }

      if (process.platform === 'win32') {
        if (this.hddMode) {
          void this.captureToBufferFolder(now);
        } else {
          this.clearSyncSweepTimers();
          const gen = this.captureGeneration;
          void this.captureDirectToGameFolder(activeGame.id, activeGame.title, now, captureId)
            .then((directResult) => {
              if (gen !== this.captureGeneration || this.hddMode) return;
              if (!directResult) {
                this.scheduleFallbackSyncSweeps();
              }
            })
            .catch(() => {
              if (gen !== this.captureGeneration || this.hddMode) return;
              this.scheduleFallbackSyncSweeps();
            });
        }
      } else if (!this.hddMode) {
        // In SSD mode on non-win32 platforms, proactively schedule coalesced sync sweeps.
        this.scheduleFallbackSyncSweeps();
      }

      return { gameTitle: activeGame.title, timestamp: now };
    }

    console.log(
      `[F6Capture] F6 pressed, but active foreground "${fg.exeName || 'Desktop'}" is not a game. Skipping capture queue.`
    );
    return null;
  }

  /**
   * Sets up directory watcher on screenshots folder.
   */
  private startWatcher(): void {
    if (!fs.existsSync(this.screenshotsDir)) {
      return;
    }

    try {
      this.watcher = fs.watch(this.screenshotsDir, (_eventType, filename) => {
        if (!filename) return;
        const ext = path.extname(filename).toLowerCase();
        if (!SUPPORTED_EXTENSIONS.has(ext)) return;

        if (this.syncDebounceTimer) clearTimeout(this.syncDebounceTimer);
        this.syncDebounceTimer = setTimeout(() => {
          if (!this.isEnabled) return;
          const fullPath = path.join(this.screenshotsDir, filename);
          if (!fs.existsSync(fullPath)) return;
          try {
            const stat = fs.statSync(fullPath);
            if (stat.isDirectory() || stat.size === 0) return;
          } catch {
            return;
          }

          // Step 1: Instantly mirror to Google Drive (G:) when auto Drive sync is enabled
          const mirroredToDrive = this.mirrorScreenshotToGoogleDrive(filename, fullPath);

          // Step 2: HDD Mode handling
          // When HDD Mode is ON: do NOT cut to HDD E: automatically!
          // HDD stays asleep. Screenshots stay buffered on C: until manual sync.
          if (this.hddMode) {
            console.log(
              mirroredToDrive
                ? '[F6Capture] HDD Mode ON: screenshot mirrored to Google Drive (G:) and buffered on C:. HDD E: stays asleep until manual sync in app.'
                : '[F6Capture] HDD Mode ON: screenshot buffered on C: (Drive mirror off or unavailable). HDD E: stays asleep until manual sync in app.'
            );
            return;
          }

          // If HDD Mode is explicitly OFF (SSD mode), sync and move immediately
          this.scanAndSync();
        }, 500);
      });
    } catch (err) {
      console.warn('[F6Capture] Could not watch screenshots dir:', err);
    }
  }

  /**
   * Scans screenshots directory and matches files with pending F6 capture records.
   * Only files matching a recorded F6 capture timestamp (within tolerance) will be moved!
   */
  public scanAndSync(toleranceMs: number = 20000): F6SyncResult[] {
    if (!fs.existsSync(this.screenshotsDir)) return [];

    // Check the queue FIRST: with nothing pending, return before touching the
    // media drive root — a bare existsSync on E:\ wakes a sleeping HDD
    const unmatchedCaptures = getUnmatchedF6Captures(this.db);
    if (!unmatchedCaptures || unmatchedCaptures.length === 0) {
      return [];
    }

    // If target HDD drive is offline or unmounted, keep queue and files safe on C:
    const targetRoot = path.parse(this.mediaDir).root;
    if (targetRoot && !fs.existsSync(targetRoot)) {
      console.warn(`[F6Capture] Target media drive (${targetRoot}) is offline. Retaining screenshots safely on C:`);
      return [];
    }

    let files: string[] = [];
    try {
      files = fs.readdirSync(this.screenshotsDir);
    } catch {
      return [];
    }

    const syncedResults: F6SyncResult[] = [];

    for (const filename of files) {
      const ext = path.extname(filename).toLowerCase();
      if (!SUPPORTED_EXTENSIONS.has(ext)) continue;

      const fullPath = path.join(this.screenshotsDir, filename);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }

      if (stat.isDirectory() || stat.size === 0) continue;

      const fileTime = parseScreenshotTimestamp(filename, stat.mtime);
      if (!fileTime) continue;
      const fileMs = fileTime.getTime();

      // Find the closest pending capture for this file
      let bestCaptureIndex = -1;
      let minDiff = Infinity;

      for (let i = 0; i < unmatchedCaptures.length; i++) {
        const capture = unmatchedCaptures[i];
        const captureMs = new Date(capture.timestamp).getTime();
        const diff = Math.abs(fileMs - captureMs);

        if (diff <= toleranceMs && diff < minDiff) {
          minDiff = diff;
          bestCaptureIndex = i;
        }
      }

      if (bestCaptureIndex >= 0) {
        const capture = unmatchedCaptures[bestCaptureIndex];

        // Wishlist ('Chờ chơi') games have no media folder yet — keep the
        // capture queued until the game actually runs and is promoted
        let captureGameStatus: string | null = null;
        try {
          const row = this.db
            .prepare('SELECT status FROM games WHERE id = ?')
            .get(capture.game_id) as any;
          captureGameStatus = row?.status ?? null;
        } catch {}
        if (captureGameStatus === 'backlog') {
          continue;
        }

        try {
          // Ensure Google Drive has a copy before moving
          this.mirrorScreenshotToGoogleDrive(filename, fullPath, capture.game_title);

          const { fullPath: destFolder } = ensureGameFolder(capture.game_title, this.mediaDir);
          const moveRes = copyAndUnlink(fullPath, destFolder, filename);

          // Mark capture matched
          markF6CaptureMatched(capture.id, this.db);

          // Record in sync history
          recordScreenshotSync(
            {
              game_id: capture.game_id,
              original_filename: filename,
              target_path: moveRes.targetPath,
              file_timestamp: fileTime.toISOString(),
            },
            this.db
          );

          const resultItem: F6SyncResult = {
            file: filename,
            gameTitle: capture.game_title,
            targetPath: moveRes.targetPath,
            timestamp: fileTime.toISOString(),
          };

          syncedResults.push(resultItem);

          if (this.onScreenshotSynced) {
            this.onScreenshotSynced(resultItem);
          }

          // Remove matched capture from in-memory pool so it won't match multiple files
          unmatchedCaptures.splice(bestCaptureIndex, 1);
        } catch (err) {
          console.error(`[F6Capture] Failed to sync ${filename} for ${capture.game_title}:`, err);
        }
      }
    }

    return syncedResults;
  }

  public getStatus() {
    const unmatchedCaptures = getUnmatchedF6Captures(this.db);
    return {
      isEnabled: this.isEnabled,
      hddMode: this.hddMode,
      hotkey: this.hotkeyName,
      hotkeyVk: this.hotkeyVk,
      screenshotsDir: this.screenshotsDir,
      mediaDir: this.mediaDir,
      isListening: this.pollInterval !== null && this.isEnabled,
      isWatcherActive: this.watcher !== null,
      pendingCapturesCount: unmatchedCaptures.length,
      pendingCaptures: unmatchedCaptures,
    };
  }
}

let globalF6Manager: F6CaptureManager | null = null;

export function getF6CaptureManager(): F6CaptureManager {
  if (!globalF6Manager) {
    globalF6Manager = new F6CaptureManager();
  }
  return globalF6Manager;
}
