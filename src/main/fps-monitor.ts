import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import { getDb, getDbDir, getSetting, updateSessionFps } from './db.ts';
import { findPresentMon, downloadPresentMon, isManagedPresentMonPath } from './presentmon.ts';
import type { FpsStatus } from '../shared/types.js';
import type { LiveFpsMetrics } from '../shared/power.ts';

const TASK_NAME = 'GameVaultFPS';

export interface ParsedTaskAction {
  command: string;
  launcherPath: string | null;
  helperPath: string | null;
  configPath: string | null;
}

/**
 * Decodes `schtasks /Query /XML` output accurately without concatenating UTF-8
 * and UTF-16LE views together.
 */
export function decodeSchtasksXml(stdout: Buffer | string): string {
  if (typeof stdout === 'string') {
    return stdout.replace(/^\uFEFF/, '');
  }
  const hasUtf16Bom = stdout.length >= 2 && stdout[0] === 0xff && stdout[1] === 0xfe;
  const hasNullBytes = stdout.includes(0x00);
  const decoded = hasUtf16Bom || hasNullBytes ? stdout.toString('utf16le') : stdout.toString('utf8');
  return decoded.replace(/^\uFEFF/, '');
}

function unescapeXmlEntities(text: string): string {
  const map: Record<string, string> = {
    quot: '"',
    apos: "'",
    lt: '<',
    gt: '>',
    amp: '&',
  };
  return text.replace(/&(quot|apos|lt|gt|amp);/g, (m, key) => map[key] ?? m);
}

/**
 * Parses the `<Exec>` action from `schtasks /Query /TN GameVaultFPS /XML`.
 * Supports both the silent `wscript.exe` launcher and legacy `powershell.exe` args.
 */
export function parseScheduledTaskAction(xml: string): ParsedTaskAction | null {
  if (!xml) return null;
  const cmdMatch = xml.match(/<Command>([\s\S]*?)<\/Command>/i);
  if (!cmdMatch) return null;

  const command = unescapeXmlEntities(cmdMatch[1].trim());
  if (!command) return null;

  const argsMatch = xml.match(/<Arguments>([\s\S]*?)<\/Arguments>/i);
  const argsRaw = argsMatch ? unescapeXmlEntities(argsMatch[1].trim()) : '';

  const tokens: string[] = [];
  const tokenRegex = /"([^"]+)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(argsRaw)) !== null) {
    tokens.push(m[1] ?? m[2]);
  }

  let launcherPath: string | null = null;
  let helperPath: string | null = null;
  let configPath: string | null = null;

  if (command.toLowerCase().includes('wscript')) {
    const positional = tokens.filter((t) => !t.startsWith('/'));
    launcherPath = positional[0] || null;
    helperPath = positional[1] || null;
    configPath = positional[2] || null;
  } else {
    for (let i = 0; i < tokens.length; i++) {
      const lower = tokens[i].toLowerCase();
      if (lower === '-file' && i + 1 < tokens.length) {
        helperPath = tokens[++i];
      } else if (lower === '-configfile' && i + 1 < tokens.length) {
        configPath = tokens[++i];
      }
    }
  }

  return { command, launcherPath, helperPath, configPath };
}

/**
 * Permanent per-user directory for FPS helper scripts and handoff config,
 * shared across Dev, Installed Prod, Portable builds, and app updates.
 */
export function getFpsRuntimeDir(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'game-vault', 'fps-runtime');
  }
  return path.join(getDbDir(), 'fps-runtime');
}

/**
 * Evaluates whether a parsed `GameVaultFPS` Scheduled Task action is still valid
 * and usable by any GameVault instance on this machine.
 */
export function evaluateRegisteredTaskAction(action: ParsedTaskAction | null): {
  valid: boolean;
  configPath: string | null;
} {
  if (!action || !action.helperPath || !fs.existsSync(action.helperPath)) {
    return { valid: false, configPath: null };
  }
  if (
    action.command.toLowerCase().includes('wscript') &&
    (!action.launcherPath || !fs.existsSync(action.launcherPath))
  ) {
    return { valid: false, configPath: null };
  }
  if (!action.configPath || !action.configPath.toLowerCase().endsWith('.json')) {
    return { valid: false, configPath: null };
  }
  try {
    const parentDir = path.dirname(action.configPath);
    fs.mkdirSync(parentDir, { recursive: true });
    fs.accessSync(parentDir, fs.constants.W_OK);
  } catch {
    return { valid: false, configPath: null };
  }
  return { valid: true, configPath: action.configPath };
}

/**
 * Builds a UTF-16LE base64-encoded PowerShell command that runs `scriptPath`
 * elevated via UAC without PowerShell 5.1 mangling spaces or Unicode paths.
 */
export function buildElevatedSetupEncodedCommand(scriptPath: string): {
  script: string;
  encoded: string;
} {
  const escaped = scriptPath.replace(/'/g, "''");
  const script = [
    `$scriptPath = '${escaped}'`,
    `$argStr = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $scriptPath + '"'`,
    `$p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList $argStr`,
    `if ($p) { exit $p.ExitCode } else { exit 1 }`,
  ].join('\r\n');
  return {
    script,
    encoded: Buffer.from(script, 'utf16le').toString('base64'),
  };
}

export interface FpsMetrics {
  fps_avg: number;
  fps_samples: number;
  fps_1pct_low: number | null;
}

export interface FpsSetupResult {
  ok: boolean;
  taskCreated: boolean;
  error?: string;
}

interface LiveCsvTailState {
  sessionId: number;
  csvPath: string;
  lastReadAt: number;
  offset: number;
  partialLine: string;
  decoder: StringDecoder;
  headerParsed: boolean;
  timeIdx: number;
  appIdx: number;
  pidIdx: number;
  frameTimes: number[];
  lastMetrics: LiveFpsMetrics;
}

const LIVE_TAIL_THROTTLE_MS = 500;
const LIVE_TAIL_MAX_BYTES = 2 * 1024 * 1024;
const LIVE_TAIL_MAX_FRAMES = 600;
const LIVE_CHART_MAX_FRAMES = 240;
const LIVE_TAIL_MIN_SAMPLES = 5;
const EMPTY_LIVE_FPS: LiveFpsMetrics = {
  fpsCurrent: null,
  fps1PctLow: null,
  frametimeMs: null,
};

/** Info about the session whose frames are being captured right now. */
interface ActiveCapture {
  sessionId: number;
  csvPath: string;
  stopPath: string;
  donePath: string;
  startedAt: Date;
  exeName: string | null;
  processId?: number | null;
}

/** Minimal session shape needed to start a capture. */
export interface CaptureTarget {
  sessionId: number;
  exeName?: string | null;
  processId?: number | null;
}

/**
 * Splits one CSV line (PresentMon output has no quoted commas — plain split).
 */
function splitCsvLine(line: string): string[] {
  return line.split(',');
}

export interface CsvParseOptions {
  /** PresentMon v2 CSV records every presenting process — filter by the game's exe name. */
  applicationName?: string | null;
  /** Fallback filter: the game process id from the tracker session. */
  processId?: number | null;
}

/**
 * Parses a PresentMon CSV into aggregate FPS metrics. Supports both metric
 * layouts: v2 default columns (Application,ProcessID,...,FrameTime) and legacy
 * --v1_metrics columns (MsBetweenPresents). Average FPS = 1000 / mean frame
 * time; 1% low = 1000 / mean(worst 1% frame times) — the CapFrameX convention.
 * Returns null when the CSV is unusable or too sparse.
 */
export function parsePresentMonCsv(content: string, options: CsvParseOptions | number = {}, minSamples: number = 10): FpsMetrics | null {
  // Legacy numeric signature — minSamples passed as the second argument
  let min = minSamples;
  if (typeof options === 'number') {
    min = options;
    options = {};
  }
  const opts = (options || {}) as CsvParseOptions;

  if (!content) return null;
  const lines = content.split(/\r?\n/);
  if (lines.length < 2) return null;

  const header = splitCsvLine(lines[0].replace(/^\uFEFF/, ''))
    .map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));

  // Frame-time column: v2 default (FrameTime) or v1 (MsBetweenPresents)
  let timeIdx = header.indexOf('frametime');
  if (timeIdx < 0) timeIdx = header.indexOf('msbetweenpresents');
  if (timeIdx < 0) timeIdx = header.indexOf('msbetweendisplaychange');
  if (timeIdx < 0) return null;

  const appIdx = header.indexOf('application');
  const pidIdx = header.indexOf('processid');
  const wantApp = (opts.applicationName || '').toLowerCase();
  const wantPid = opts.processId != null && opts.processId > 0 ? Number(opts.processId) : null;
  const hasFilter = Boolean(wantApp) || wantPid !== null;

  const frameTimes: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitCsvLine(line);
    if (hasFilter) {
      let matched = false;
      if (wantApp && appIdx >= 0) {
        matched = (cols[appIdx] || '').trim().toLowerCase() === wantApp;
      }
      if (!matched && wantPid !== null && pidIdx >= 0) {
        matched = parseInt(cols[pidIdx], 10) === wantPid;
      }
      if (!matched) continue;
    }
    const v = parseFloat(cols[timeIdx]);
    if (Number.isFinite(v) && v > 0) {
      frameTimes.push(v);
    }
  }

  if (frameTimes.length < min) return null;

  const mean = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
  if (!(mean > 0)) return null;

  // Worst 1% of frames (at least one) averaged, converted back to FPS
  const sorted = [...frameTimes].sort((a, b) => a - b);
  const worstCount = Math.max(1, Math.ceil(sorted.length * 0.01));
  let worstSum = 0;
  for (let i = sorted.length - worstCount; i < sorted.length; i++) {
    worstSum += sorted[i];
  }
  const worstMean = worstSum / worstCount;

  return {
    fps_avg: 1000 / mean,
    fps_samples: frameTimes.length,
    fps_1pct_low: worstMean > 0 ? 1000 / worstMean : null,
  };
}

/** Nearest-rank percentile of an ascending-sorted array. */
export function percentileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[rank];
}

/**
 * FPS capture orchestrator.
 *
 * PresentMon needs an ETW trace session (admin). Instead of elevating the whole
 * app, a one-time Scheduled Task ("GameVaultFPS", RunLevel Highest) starts
 * resources/fps-helper.ps1 elevated per capture: GameVault hands it a config
 * file, the helper drives PresentMon and signals completion back via files.
 */
export class FpsMonitor {
  private activeCapture: ActiveCapture | null = null;
  /** Session ids whose capture is being finalized — startCapture must skip
   *  them so a stale finish never deletes a fresh capture's handoff files. */
  private finishingSessions: Set<number> = new Set();
  private warnedStaleTask = false;
  private cachedElevation: boolean | null = null;
  private liveTailState: LiveCsvTailState | null = null;

  public getStatus(): FpsStatus {
    const platformSupported = process.platform === 'win32';
    const presentMonPath = platformSupported ? findPresentMon() : null;
    const task = platformSupported
      ? this.inspectRegisteredTask()
      : { installed: false, stale: false, configPath: null };
    return {
      platformSupported,
      presentMonFound: Boolean(presentMonPath),
      presentMonPath,
      taskInstalled: task.installed,
      taskStale: task.stale,
      ready:
        platformSupported &&
        Boolean(presentMonPath) &&
        task.installed &&
        !task.stale,
    };
  }

  /**
   * Guarantees a PresentMon binary: returns an existing install or downloads
   * the official Intel release (needed on NVIDIA machines without AMD
   * Adrenalin's bundled copy). Returns the path, or null on failure.
   */
  public async ensurePresentMon(force: boolean = false): Promise<string | null> {
    if (process.platform !== 'win32') {
      return null;
    }
    return downloadPresentMon(force);
  }

  /**
   * Copies bundled FPS helper scripts into a permanent per-user runtime folder
   * so the Scheduled Task survives app updates, Portable temp extraction, and
   * switching between Dev and Prod builds.
   */
  public syncRuntimeScripts(runtimeDir: string = getFpsRuntimeDir()): {
    helperPath: string | null;
    launcherPath: string | null;
  } {
    const bundledHelper = this.resolveHelperPath();
    const bundledLauncher = this.resolveLauncherPath();
    if (!bundledHelper) {
      return { helperPath: null, launcherPath: bundledLauncher };
    }

    const syncOne = (srcPath: string | null, fileName: string): string | null => {
      if (!srcPath) return null;
      const destPath = path.join(runtimeDir, fileName);
      try {
        const srcBuf = fs.readFileSync(srcPath);
        let needsCopy = true;
        if (fs.existsSync(destPath)) {
          try {
            const destBuf = fs.readFileSync(destPath);
            if (Buffer.compare(srcBuf, destBuf) === 0) {
              needsCopy = false;
            }
          } catch {}
        }
        if (needsCopy) {
          fs.mkdirSync(runtimeDir, { recursive: true });
          fs.writeFileSync(destPath, srcBuf);
        }
        return destPath;
      } catch {
        return srcPath;
      }
    };

    return {
      helperPath: syncOne(bundledHelper, 'fps-helper.ps1'),
      launcherPath: syncOne(bundledLauncher, 'fps-launcher.vbs'),
    };
  }

  /**
   * Ensures the `GameVaultFPS` task is ready on startup without ever triggering
   * a UAC prompt: keeps shared runtime scripts updated, reuses any valid
   * existing task, and auto-registers silently if this process is elevated.
   */
  public async ensureTaskReadySilently(): Promise<boolean> {
    if (process.platform !== 'win32') return false;
    this.syncRuntimeScripts();
    const task = this.inspectRegisteredTask();
    if (task.installed && !task.stale) {
      return true;
    }
    if (this.isProcessElevated()) {
      const res = await this.setupElevation();
      return res.ok;
    }
    return false;
  }

  /**
   * One-time elevation setup: registers the Scheduled Task into the shared
   * runtime folder. When the current process is already elevated, registers
   * silently without triggering UAC.
   */
  public async setupElevation(): Promise<FpsSetupResult> {
    if (process.platform !== 'win32') {
      return { ok: false, taskCreated: false, error: 'FPS measurement is only supported on Windows' };
    }
    const { helperPath, launcherPath } = this.syncRuntimeScripts();
    if (!helperPath) {
      return { ok: false, taskCreated: false, error: 'fps-helper.ps1 not found' };
    }
    const existing = this.inspectRegisteredTask();
    if (existing.installed && !existing.stale) {
      return { ok: true, taskCreated: true };
    }

    const workDir = getDbDir();
    fs.mkdirSync(workDir, { recursive: true });
    const runtimeDir = getFpsRuntimeDir();
    fs.mkdirSync(runtimeDir, { recursive: true });
    const setupPath = path.join(workDir, 'fps-task-setup.ps1');
    const configPath = path.join(runtimeDir, 'fps-task.json');

    const actionArgument = launcherPath
      ? `//nologo "${launcherPath}" "${helperPath}" "${configPath}"`
      : `-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${helperPath}" -ConfigFile "${configPath}"`;
    const actionExecute = launcherPath ? 'wscript.exe' : 'powershell.exe';

    const setupScript = [
      "$ErrorActionPreference = 'Stop'",
      `$action = New-ScheduledTaskAction -Execute '${actionExecute}' ` +
        `-Argument '${actionArgument.replace(/'/g, "''")}'`,
      "$principal = New-ScheduledTaskPrincipal -UserId \"$env:USERDOMAIN\\$env:USERNAME\" " +
        '-LogonType Interactive -RunLevel Highest',
      "$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries " +
        '-ExecutionTimeLimit (New-TimeSpan -Hours 24)',
      `Register-ScheduledTask -TaskName '${TASK_NAME}' -Action $action -Principal $principal -Settings $settings -Force | Out-Null`,
    ].join('\r\n');
    fs.writeFileSync(setupPath, '\uFEFF' + setupScript, 'utf8');

    try {
      const exitCode = this.isProcessElevated()
        ? await this.runDirect(setupPath)
        : await this.runElevated(setupPath);
      if (exitCode !== 0) {
        return {
          ok: false,
          taskCreated: false,
          error: 'UAC prompt was declined or task registration failed (exit ' + exitCode + ')',
        };
      }
    } catch (err: any) {
      return { ok: false, taskCreated: false, error: String(err?.message || err) };
    } finally {
      try { fs.unlinkSync(setupPath); } catch {}
    }

    const registered = this.inspectRegisteredTask();
    const ok = registered.installed && !registered.stale;
    return {
      ok,
      taskCreated: registered.installed,
      error: ok ? undefined : 'Scheduled task not found after setup',
    };
  }

  public hasActiveCapture(): boolean {
    return this.activeCapture !== null;
  }

  /**
   * Starts PresentMon capture for a tracker session (non-blocking; failures
   * only mean "no FPS for this session", never break or freeze the tracker).
   */
  public async startCapture(target: CaptureTarget): Promise<boolean> {
    if (process.platform !== 'win32' || !target?.sessionId || !target.exeName) {
      return false;
    }
    if (this.activeCapture !== null) {
      return false;
    }
    if (getSetting('fps_auto_capture_enabled') === 'false') return false;
    if (this.finishingSessions.has(target.sessionId)) {
      return false; // previous capture of this session is still being finalized
    }
    const status = this.getStatus();
    if (!status.ready || !status.presentMonPath) {
      if (status.taskStale && !this.warnedStaleTask) {
        this.warnedStaleTask = true;
        console.warn(
          '[fps] GameVaultFPS task points at missing helper scripts; ' +
            're-register it from Settings > Performance to capture FPS',
        );
      }
      return false;
    }

    try {
      const workDir = getDbDir();
      fs.mkdirSync(workDir, { recursive: true });
      this.cleanupStaleFiles(workDir, target.sessionId);

      const csvPath = path.join(workDir, `fps-session-${target.sessionId}.csv`);
      const stopPath = path.join(workDir, `fps-session-${target.sessionId}.stop`);
      const donePath = path.join(workDir, `fps-session-${target.sessionId}.done`);
      const registeredTask = this.inspectRegisteredTask();
      const configPath = registeredTask.configPath || this.getConfigPath();
      fs.mkdirSync(path.dirname(configPath), { recursive: true });

      // Record ONLY the game's frames when we can: the official Intel
      // PresentMon handles --process_name correctly, which keeps a 2-hour
      // session's CSV at a few MB instead of hundreds (every process on
      // screen presents frames). The Adrenalin-bundled fork ignores/breaks
      // on targeting, so it keeps the record-all + filter-on-parse path.
      const useProcessTargeting = isManagedPresentMonPath(status.presentMonPath);

      const config = {
        sessionId: target.sessionId,
        processName: target.exeName,
        processId: target.processId != null && target.processId > 0 ? target.processId : null,
        useProcessTargeting,
        csvPath,
        stopPath,
        donePath,
        presentMon: status.presentMonPath,
      };
      fs.writeFileSync(configPath, JSON.stringify(config), 'utf8');

      // schtasks /run can transiently fail while a previous helper instance is
      // still finishing — retry asynchronously without blocking Electron's main thread
      let started = false;
      let lastError = '';
      for (let attempt = 0; attempt < 12; attempt++) {
        const ok = await new Promise<boolean>((resolve) => {
          execFile(
            'schtasks',
            ['/Run', '/TN', TASK_NAME],
            { windowsHide: true, timeout: 5000 },
            (err, _stdout, stderr) => {
              if (err) lastError = String(stderr || err.message || err);
              resolve(!err);
            },
          );
        });
        if (ok) {
          started = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!started) {
        try { fs.unlinkSync(configPath); } catch {}
        console.warn(
          '[fps] Failed to start GameVaultFPS task:',
          lastError.slice(0, 200),
        );
        return false;
      }

      this.activeCapture = {
        sessionId: target.sessionId,
        csvPath,
        stopPath,
        donePath,
        startedAt: new Date(),
        exeName: target.exeName || null,
        processId: target.processId != null && target.processId > 0 ? target.processId : null,
      };
      this.resetLiveTailState(this.activeCapture);
      console.log(`[fps] Capture started for session ${target.sessionId} (${target.exeName})`);
      return true;
    } catch (err) {
      console.warn('[fps] startCapture failed:', err);
      return false;
    }
  }

  /**
   * Signals the helper to stop, waits for the finalized CSV, parses FPS metrics
   * and stores them on the session row. Safe to call fire-and-forget.
   */
  public async finishCapture(result: { sessionId?: number; discarded?: boolean }): Promise<void> {
    const db = getDb();
    const cap = this.activeCapture;
    if (!cap) return;
    if (result?.sessionId && result.sessionId !== cap.sessionId) return; // stale close event
    this.activeCapture = null;
    this.liveTailState = null;
    this.finishingSessions.add(cap.sessionId);

    try {
      if (result?.discarded) {
        this.removeFiles([cap.csvPath, cap.stopPath, cap.donePath]);
        return;
      }

      // Ask the elevated helper to terminate PresentMon
      try { fs.writeFileSync(cap.stopPath, 'stop', 'utf8'); } catch {}

      // Wait for the done signal (helper polls every 500ms + flush grace)
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline && !fs.existsSync(cap.donePath)) {
        await new Promise((r) => setTimeout(r, 250));
      }

      let metrics: FpsMetrics | null = null;
      try {
        if (fs.existsSync(cap.csvPath)) {
          // Record-all captures (Adrenalin fork) contain every presenting
          // process — filter rows down to the game by Application name.
          // Targeted captures only hold the game's rows, which also match.
          metrics = parsePresentMonCsv(fs.readFileSync(cap.csvPath, 'utf8'), {
            applicationName: cap.exeName,
            processId: cap.processId ?? null,
          });
        }
      } catch (err) {
        console.warn('[fps] Failed to read/parse PresentMon CSV:', err);
      }

      if (metrics && getDb() === db) {
        updateSessionFps(cap.sessionId, {
          fps_avg: metrics.fps_avg,
          fps_samples: metrics.fps_samples,
          fps_1pct_low: metrics.fps_1pct_low,
        });
        console.log(
          `[fps] Session ${cap.sessionId}: avg ${metrics.fps_avg.toFixed(1)} FPS ` +
          `(${metrics.fps_samples} frames, 1% low ${metrics.fps_1pct_low?.toFixed(1) ?? 'n/a'})`
        );
      } else {
        console.log(`[fps] Session ${cap.sessionId}: no usable frame data (capture too short or helper absent)`);
      }

      this.removeFiles([cap.csvPath, cap.stopPath, cap.donePath]);
    } catch (err) {
      console.warn('[fps] finishCapture failed:', err);
      this.removeFiles([cap.csvPath, cap.stopPath, cap.donePath]);
    } finally {
      this.finishingSessions.delete(cap.sessionId);
    }
  }

  private resetLiveTailState(cap: ActiveCapture): LiveCsvTailState {
    const state: LiveCsvTailState = {
      sessionId: cap.sessionId,
      csvPath: cap.csvPath,
      lastReadAt: 0,
      offset: 0,
      partialLine: '',
      decoder: new StringDecoder('utf8'),
      headerParsed: false,
      timeIdx: -1,
      appIdx: -1,
      pidIdx: -1,
      frameTimes: [],
      lastMetrics: { ...EMPTY_LIVE_FPS },
    };
    this.liveTailState = state;
    return state;
  }

  private parseLiveHeaderLine(line: string, state: LiveCsvTailState): void {
    const header = splitCsvLine(line.replace(/^\uFEFF/, ''))
      .map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ''));
    let timeIdx = header.indexOf('frametime');
    if (timeIdx < 0) timeIdx = header.indexOf('msbetweenpresents');
    if (timeIdx < 0) timeIdx = header.indexOf('msbetweendisplaychange');
    state.timeIdx = timeIdx;
    state.appIdx = header.indexOf('application');
    state.pidIdx = header.indexOf('processid');
    state.headerParsed = true;
  }

  /**
   * Safely tails the active PresentMon CSV (throttled >= 500ms, never holding an
   * open file descriptor) and returns live FPS, 1% low, and frametime metrics.
   */
  public getLiveMetrics(nowMs: number = Date.now()): LiveFpsMetrics {
    const cap = this.activeCapture;
    if (!cap || !cap.csvPath) {
      return { ...EMPTY_LIVE_FPS };
    }

    let state = this.liveTailState;
    if (!state || state.sessionId !== cap.sessionId || state.csvPath !== cap.csvPath) {
      state = this.resetLiveTailState(cap);
    }

    if (state.lastReadAt > 0 && nowMs - state.lastReadAt < LIVE_TAIL_THROTTLE_MS) {
      return { ...state.lastMetrics };
    }
    state.lastReadAt = nowMs;

    let fd: number | null = null;
    let newText = '';

    try {
      fd = fs.openSync(cap.csvPath, 'r');
      const stat = fs.fstatSync(fd);
      if (stat.size < state.offset) {
        // File rotated or truncated
        state.offset = 0;
        state.partialLine = '';
        state.decoder = new StringDecoder('utf8');
        state.headerParsed = false;
        state.timeIdx = -1;
        state.appIdx = -1;
        state.pidIdx = -1;
        state.frameTimes = [];
        state.lastMetrics = { ...EMPTY_LIVE_FPS };
      }

      const bytesToRead = stat.size - state.offset;
      if (bytesToRead > 0) {
        // If initial/backlog tail jumps past the start of a >2MB file, parse the CSV header at offset 0 first
        if (bytesToRead > LIVE_TAIL_MAX_BYTES && !state.headerParsed) {
          const hdrCap = Math.min(4096, stat.size);
          const hdrBuf = Buffer.allocUnsafe(hdrCap);
          let hdrRead = 0;
          while (hdrRead < hdrCap) {
            const n = fs.readSync(fd, hdrBuf, hdrRead, hdrCap - hdrRead, hdrRead);
            if (n <= 0) break;
            hdrRead += n;
          }
          if (hdrRead > 0) {
            const hdrText = hdrBuf.toString('utf8', 0, hdrRead).replace(/^\uFEFF/, '');
            const nlIdx = hdrText.indexOf('\n');
            const firstLine = (nlIdx >= 0 ? hdrText.slice(0, nlIdx) : hdrText).trim();
            if (firstLine) {
              this.parseLiveHeaderLine(firstLine, state);
            }
          }
        }

        const maxChunk = Math.min(bytesToRead, LIVE_TAIL_MAX_BYTES);
        const startOffset = bytesToRead > maxChunk ? stat.size - maxChunk : state.offset;
        const jumped = startOffset > state.offset;
        if (jumped) {
          state.partialLine = '';
          state.decoder = new StringDecoder('utf8');
        }

        const buf = Buffer.allocUnsafe(maxChunk);
        let totalRead = 0;
        while (totalRead < maxChunk) {
          const n = fs.readSync(fd, buf, totalRead, maxChunk - totalRead, startOffset + totalRead);
          if (n <= 0) break;
          totalRead += n;
        }
        state.offset = startOffset + totalRead;
        if (totalRead > 0) {
          newText = state.decoder.write(buf.subarray(0, totalRead));
          if (jumped) {
            const firstNl = newText.indexOf('\n');
            newText = firstNl >= 0 ? newText.slice(firstNl + 1) : '';
          } else if (startOffset === 0) {
            newText = newText.replace(/^\uFEFF/, '');
          }
        }
      }
    } catch {
      return { ...state.lastMetrics };
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
    }

    if (newText) {
      const combined = state.partialLine + newText;
      const endsWithNewline = combined.endsWith('\n') || combined.endsWith('\r');
      const lines = combined.split(/\r?\n/);
      if (!endsWithNewline) {
        state.partialLine = lines.pop() ?? '';
      } else {
        state.partialLine = '';
      }

      const wantApp = (cap.exeName || '').trim().toLowerCase();
      const wantAppNoExt = wantApp.replace(/\.exe$/i, '');
      const wantPid = cap.processId != null && cap.processId > 0 ? Number(cap.processId) : null;
      const hasFilter = Boolean(wantApp) || wantPid !== null;

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        if (!state.headerParsed) {
          this.parseLiveHeaderLine(line, state);
          continue;
        }

        if (state.timeIdx < 0) continue;
        const cols = splitCsvLine(line);
        if (hasFilter) {
          let matched = false;
          if (wantApp && state.appIdx >= 0) {
            const colApp = (cols[state.appIdx] || '').trim().toLowerCase();
            const colAppNoExt = colApp.replace(/\.exe$/i, '');
            matched = colApp === wantApp || (wantAppNoExt.length > 0 && colAppNoExt === wantAppNoExt);
          }
          if (!matched && wantPid !== null && state.pidIdx >= 0) {
            matched = parseInt(cols[state.pidIdx], 10) === wantPid;
          }
          if (!matched) continue;
        }

        const ft = parseFloat(cols[state.timeIdx]);
        if (Number.isFinite(ft) && ft > 0 && ft < 10_000) {
          state.frameTimes.push(ft);
        }
      }

      if (state.frameTimes.length > LIVE_TAIL_MAX_FRAMES) {
        state.frameTimes.splice(0, state.frameTimes.length - LIVE_TAIL_MAX_FRAMES);
      }
    }

    if (state.frameTimes.length < LIVE_TAIL_MIN_SAMPLES) {
      state.lastMetrics = { ...EMPTY_LIVE_FPS };
      return { ...EMPTY_LIVE_FPS };
    }

    const recentCount = Math.min(60, state.frameTimes.length);
    let recentSum = 0;
    for (let i = state.frameTimes.length - recentCount; i < state.frameTimes.length; i++) {
      recentSum += state.frameTimes[i];
    }
    const recentMean = recentSum / recentCount;
    const fpsCurrent = recentMean > 0 ? Math.round((1000 / recentMean) * 10) / 10 : null;
    const frametimeMs = recentMean > 0 ? Math.round(recentMean * 100) / 100 : null;

    const sorted = [...state.frameTimes].sort((a, b) => a - b);
    const worstCount = Math.max(1, Math.ceil(sorted.length * 0.01));
    let worstSum = 0;
    for (let i = sorted.length - worstCount; i < sorted.length; i++) {
      worstSum += sorted[i];
    }
    const worstMean = worstSum / worstCount;
    const fps1PctLow = worstMean > 0 ? Math.round((1000 / worstMean) * 10) / 10 : null;

    state.lastMetrics = {
      fpsCurrent,
      fps1PctLow,
      frametimeMs,
      frametimeSamplesMs: state.frameTimes.slice(-LIVE_CHART_MAX_FRAMES),
    };
    return { ...state.lastMetrics };
  }

  /** Removes leftover handoff files on app start (crash recovery). */
  public recoverOrphans(): void {
    if (process.platform !== 'win32') return;
    try {
      const workDir = getDbDir();
      this.cleanupStaleFiles(workDir, Number.POSITIVE_INFINITY);
      const runtimeDir = getFpsRuntimeDir();
      if (path.resolve(runtimeDir) !== path.resolve(workDir)) {
        this.cleanupStaleFiles(runtimeDir, Number.POSITIVE_INFINITY);
      }
    } catch {}
  }

  private getConfigPath(): string {
    return path.join(getFpsRuntimeDir(), 'fps-task.json');
  }

  private resolveResourceFile(fileName: string): string | null {
    const baseDir =
      typeof __dirname !== 'undefined'
        ? __dirname
        : path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'resources', fileName) : '',
      path.join(baseDir, '..', 'resources', fileName),
      path.join(baseDir, '..', '..', 'resources', fileName),
      path.join(baseDir, '..', '..', '..', 'resources', fileName),
    ].filter(Boolean);
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {}
    }
    return null;
  }

  private resolveHelperPath(): string | null {
    return this.resolveResourceFile('fps-helper.ps1');
  }

  private resolveLauncherPath(): string | null {
    return this.resolveResourceFile('fps-launcher.vbs');
  }

  private isTaskInstalled(): boolean {
    if (process.platform !== 'win32') return false;
    try {
      const res = spawnSync('schtasks', ['/Query', '/TN', TASK_NAME], { windowsHide: true });
      return res.status === 0;
    } catch {
      return false;
    }
  }

  /**
   * Inspects the registered `GameVaultFPS` Scheduled Task. Any valid task
   * whose helper/launcher scripts exist on disk and whose config folder is
   * writable is reused seamlessly across Dev, Prod, and Portable builds.
   */
  private inspectRegisteredTask(): {
    installed: boolean;
    stale: boolean;
    configPath: string | null;
  } {
    if (!this.isTaskInstalled()) {
      return { installed: false, stale: false, configPath: null };
    }
    const xml = this.readTaskXml();
    if (!xml) {
      // Transient schtasks /XML error — keep safe behavior (do not falsely mark stale)
      return { installed: true, stale: false, configPath: null };
    }
    const parsed = parseScheduledTaskAction(xml);
    const evalResult = evaluateRegisteredTaskAction(parsed);
    if (!evalResult.valid) {
      return { installed: true, stale: true, configPath: null };
    }
    return { installed: true, stale: false, configPath: evalResult.configPath };
  }

  private readTaskXml(): string | null {
    if (process.platform !== 'win32') return null;
    try {
      const res = spawnSync(
        'schtasks',
        ['/Query', '/TN', TASK_NAME, '/XML'],
        { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      );
      if (res.status !== 0 || !res.stdout) return null;
      const buffer = Buffer.isBuffer(res.stdout)
        ? res.stdout
        : Buffer.from(String(res.stdout));
      return decodeSchtasksXml(buffer);
    } catch {
      return null;
    }
  }

  private isProcessElevated(): boolean {
    if (process.platform !== 'win32') return false;
    if (this.cachedElevation !== null) return this.cachedElevation;
    try {
      const res = spawnSync('net', ['session'], { windowsHide: true, stdio: 'ignore' });
      this.cachedElevation = res.status === 0;
    } catch {
      this.cachedElevation = false;
    }
    return this.cachedElevation;
  }

  /** Runs a .ps1 directly when the current process already has admin privileges. */
  private runDirect(scriptPath: string): Promise<number> {
    return new Promise((resolve, reject) => {
      spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
        {
          windowsHide: true,
          stdio: 'ignore',
        },
      )
        .on('exit', (code) => resolve(code ?? 1))
        .on('error', reject);
    });
  }

  /** Runs a .ps1 elevated (one UAC prompt) and resolves with its exit code. */
  private runElevated(scriptPath: string): Promise<number> {
    const { encoded } = buildElevatedSetupEncodedCommand(scriptPath);
    return new Promise((resolve, reject) => {
      spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: 'ignore',
      })
        .on('exit', (code) => resolve(code ?? 1))
        .on('error', reject);
    });
  }

  private cleanupStaleFiles(workDir: string, keepSessionId: number): void {
    try {
      for (const name of fs.readdirSync(workDir)) {
        if (!/^fps-(session-\d+\.(csv|stop|done)|task\.json|task-setup\.ps1)$/.test(name)) continue;
        // Keep files belonging to the session we are about to capture
        const m = name.match(/^fps-session-(\d+)\./);
        if (m && Number(m[1]) === keepSessionId) continue;
        try { fs.unlinkSync(path.join(workDir, name)); } catch {}
      }
    } catch {}
  }

  private removeFiles(paths: string[]): void {
    for (const p of paths) {
      try { fs.unlinkSync(p); } catch {}
    }
  }
}

let globalFpsMonitor: FpsMonitor | null = null;

export function getFpsMonitor(): FpsMonitor {
  if (!globalFpsMonitor) {
    globalFpsMonitor = new FpsMonitor();
  }
  return globalFpsMonitor;
}
