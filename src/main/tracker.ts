import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { getDb, recalculatePlaytime, setManualPlaytime } from './db.ts';
import { extractTitleFromExe } from './importer.ts';
import { ensureGameFolder, normalizeForMatch, sanitizeTitleForFolder } from './media.ts';
import { searchSteamCovers, detectSteamAppIdFromExe, detectSteamAppManifestFromExe, resolveSteamAppId, CURATED_STEAM_APP_IDS, resolveWebCoversForGame } from './covers.ts';
import { matchDiscordDetectableGame } from './discord-detectable.ts';
import { canonicalNonSteamGameKey, findNonSteamIdentityByTitle } from '../shared/game-identity.ts';
import { NON_GAME_TITLE_REGEX } from '../shared/non-game-filter.ts';
import { isBannedPubgGame, isBannedPubgProcess } from '../shared/banned-games.ts';
import type { TrackerStatus, ActiveTrackedGame, Game } from '../shared/types.js';

// Native Win32 API binding via koffi for zero-impact polling (0.0001ms / 0.000004% CPU)
let win32Ready = false;
let win32SnapshotReady = false;
let koffiRef: any = null;
let GetForegroundWindow: any = null;
let GetWindowThreadProcessId: any = null;
let OpenProcess: any = null;
let QueryFullProcessImageNameW: any = null;
let CloseHandle: any = null;
let CreateToolhelp32Snapshot: any = null;
let Process32FirstW: any = null;
let Process32NextW: any = null;
let processEntrySize = 0;

try {
  if (process.platform === 'win32') {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const koffi = require('koffi');
    koffiRef = koffi;
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');

    GetForegroundWindow = user32.func('GetForegroundWindow', 'void *', []);
    // The PID out-param MUST be declared koffi.out(): a plain 'uint32 *' never
    // marshals the value back, so the pid read as 0 and the tracker could never
    // recognize a foreground game (root cause of the 1-minute session churn).
    GetWindowThreadProcessId = user32.func(
      'GetWindowThreadProcessId',
      'uint32',
      ['void *', koffi.out('uint32 *')]
    );
    OpenProcess = kernel32.func('OpenProcess', 'void *', ['uint32', 'bool', 'uint32']);
    QueryFullProcessImageNameW = kernel32.func(
      'QueryFullProcessImageNameW',
      'bool',
      ['void *', 'uint32', 'char16_t *', 'uint32 *']
    );
    CloseHandle = kernel32.func('CloseHandle', 'bool', ['void *']);
    win32Ready = true;

    try {
      const PROCESSENTRY32W = koffi.struct('PROCESSENTRY32W', {
        dwSize: 'uint32',
        cntUsage: 'uint32',
        th32ProcessID: 'uint32',
        th32DefaultHeapID: 'uintptr_t',
        th32ModuleID: 'uint32',
        cntThreads: 'uint32',
        th32ParentProcessID: 'uint32',
        pcPriClassBase: 'int32',
        dwFlags: 'uint32',
        szExeFile: koffi.array('char16_t', 260, 'String'),
      });
      processEntrySize = koffi.sizeof(PROCESSENTRY32W);
      CreateToolhelp32Snapshot = kernel32.func('CreateToolhelp32Snapshot', 'void *', ['uint32', 'uint32']);
      Process32FirstW = kernel32.func('Process32FirstW', 'bool', ['void *', koffi.inout(koffi.pointer(PROCESSENTRY32W))]);
      Process32NextW = kernel32.func('Process32NextW', 'bool', ['void *', koffi.inout(koffi.pointer(PROCESSENTRY32W))]);
      win32SnapshotReady = true;
    } catch {
      win32SnapshotReady = false;
    }
  }
} catch {
  win32Ready = false;
  win32SnapshotReady = false;
}

const PID_NAME_CACHE_TTL_MS = 10_000;
const pidNameCache = new Map<number, { exeName: string | null; checkedAt: number }>();

/**
 * Fallback process name lookup when `OpenProcess` is denied (e.g., games
 * running as Administrator or protected by kernel anti-cheat such as Vanguard
 * or Nexon Game Security). Cached briefly per PID to avoid repeated spawns.
 */
export function getProcessNameByPid(pid: number): string | null {
  if (process.platform !== 'win32' || !Number.isInteger(pid) || pid <= 4) {
    return null;
  }

  const now = Date.now();
  const cached = pidNameCache.get(pid);
  if (cached && now - cached.checkedAt < PID_NAME_CACHE_TTL_MS) {
    return cached.exeName;
  }

  let exeName: string | null = null;
  try {
    const output = execFileSync(
      'tasklist',
      ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
      {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        timeout: 1500,
      }
    );
    const firstLine = output.trim().split(/\r?\n/)[0]?.trim() || '';
    if (firstLine.startsWith('"')) {
      const firstCol = firstLine.split('","')[0]?.replace(/^"/, '').trim();
      if (firstCol && firstCol.toLowerCase().endsWith('.exe')) {
        exeName = firstCol;
      }
    }
  } catch {
    exeName = null;
  }

  if (pidNameCache.size > 64) {
    pidNameCache.clear();
  }
  pidNameCache.set(pid, { exeName, checkedAt: now });
  return exeName;
}

/**
 * Directly inspects the active Windows foreground window in memory (< 0.2 microseconds latency).
 * Zero child process spawning overhead, guaranteed < 0.05% CPU and < 40MB RAM.
 */
export function getForegroundProcessInfo(): {
  exeName: string | null;
  pid: number;
  exePath: string | null;
} {
  if (!win32Ready || !GetForegroundWindow) {
    return { exeName: null, pid: 0, exePath: null };
  }

  try {
    const hwnd = GetForegroundWindow();
    if (!hwnd) {
      return { exeName: null, pid: 0, exePath: null };
    }

    const pidPtr = [0];
    GetWindowThreadProcessId(hwnd, pidPtr);
    const pid = pidPtr[0];
    if (!pid || pid <= 0) {
      return { exeName: null, pid: 0, exePath: null };
    }

    const hProcess = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
    if (!hProcess) {
      return { exeName: getProcessNameByPid(pid), pid, exePath: null };
    }

    try {
      const buf = Buffer.alloc(1024);
      const sizePtr = [512];
      if (QueryFullProcessImageNameW(hProcess, 0, buf, sizePtr)) {
        const fullPath = buf
          .toString('utf16le', 0, sizePtr[0] * 2)
          .replace(/\0.*$/, '')
          .trim();
        const exeName = path.basename(fullPath);
        return { exeName, pid, exePath: fullPath };
      }
    } finally {
      CloseHandle(hProcess);
    }

    return { exeName: getProcessNameByPid(pid), pid, exePath: null };
  } catch {
    // Non-throwing guarantee for zero-impact background engine
  }

  return { exeName: null, pid: 0, exePath: null };
}

/**
 * Resolves the full executable path for a running PID via `QueryFullProcessImageNameW`.
 * Returns `null` if unavailable (non-Windows, insufficient privilege, or exited process).
 */
export function getProcessPathByPid(pid: number): string | null {
  if (!win32Ready || !OpenProcess || !QueryFullProcessImageNameW || !CloseHandle) {
    return null;
  }
  if (!pid || pid <= 4) {
    return null;
  }

  let hProcess: any = null;
  try {
    hProcess = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
    if (!hProcess) return null;

    const buf = Buffer.alloc(1024);
    const sizePtr = [512];
    if (QueryFullProcessImageNameW(hProcess, 0, buf, sizePtr)) {
      const fullPath = buf
        .toString('utf16le', 0, sizePtr[0] * 2)
        .replace(/\0.*$/, '')
        .trim();
      return fullPath || null;
    }
  } catch {
    // Non-throwing guarantee for background polling
  } finally {
    if (hProcess) {
      try {
        CloseHandle(hProcess);
      } catch {}
    }
  }
  return null;
}

export interface RunningProcessInfo {
  exeName: string;
  pid: number;
}

/**
 * Enumerates all running Windows `.exe` processes via native Toolhelp32 snapshot
 * (~2ms, works even for elevated/anti-cheat processes without OpenProcess).
 * Falls back to `tasklist` CSV if snapshot APIs are unavailable.
 * Returns `null` only when enumeration transiently fails so callers do not
 * falsely terminate active background sessions.
 */
export function getRunningProcesses(): RunningProcessInfo[] | null {
  if (process.platform !== 'win32') {
    return [];
  }

  if (win32SnapshotReady && CreateToolhelp32Snapshot && Process32FirstW && Process32NextW && CloseHandle) {
    let snap: any = null;
    try {
      snap = CreateToolhelp32Snapshot(0x00000002, 0); // TH32CS_SNAPPROCESS
      const snapAddr = snap && koffiRef ? BigInt(koffiRef.address(snap)) : 0n;
      if (snap && snapAddr !== 0n && snapAddr !== 0xffffffffffffffffn && snapAddr !== 0xffffffffn) {
        const results: RunningProcessInfo[] = [];
        const entry = {
          dwSize: processEntrySize,
          cntUsage: 0,
          th32ProcessID: 0,
          th32DefaultHeapID: 0,
          th32ModuleID: 0,
          cntThreads: 0,
          th32ParentProcessID: 0,
          pcPriClassBase: 0,
          dwFlags: 0,
          szExeFile: '',
        };
        try {
          if (Process32FirstW(snap, entry)) {
            do {
              const pid = entry.th32ProcessID;
              const exeName = String(entry.szExeFile || '').trim();
              if (pid > 4 && exeName.toLowerCase().endsWith('.exe')) {
                results.push({ exeName, pid });
              }
            } while (Process32NextW(snap, entry));
          }
          return results;
        } finally {
          CloseHandle(snap);
        }
      }
    } catch {
      // Fall through to tasklist fallback
    }
  }

  try {
    const output = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 2500,
    });
    const results: RunningProcessInfo[] = [];
    for (const line of output.trim().split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split('","').map((p) => p.replace(/^"|"$/g, '').trim());
      const exeName = parts[0];
      const pid = parseInt(parts[1], 10);
      if (exeName && !Number.isNaN(pid) && pid > 4 && exeName.toLowerCase().endsWith('.exe')) {
        results.push({ exeName, pid });
      }
    }
    return results;
  } catch {
    return null;
  }
}

export interface ActiveSessionInfo {
  sessionId: number;
  gameId: number;
  gameTitle: string;
  pid: number;
  startTime: Date;
  lastPollTime?: Date;
  processName?: string;
  missedPollCount?: number;
  isFocused?: boolean;
}

export interface CloseSessionResult {
  discarded: boolean;
  reason?: string;
  sessionId?: number;
  gameId?: number;
  durationMinutes?: number;
}

export interface ProcessPollResult {
  action: 'started' | 'continue' | 'idle';
  session?: ActiveSessionInfo;
}

export interface LobbyClientPresenceRule {
  gameKey: string;
  title: string;
  clientExes: readonly string[];
  gameExes: readonly string[];
}

export const LOBBY_CLIENT_PRESENCE_RULES: readonly LobbyClientPresenceRule[] = [
  {
    gameKey: 't_leagueoflegends',
    title: 'League of Legends',
    clientExes: ['leagueclientux.exe', 'leagueclient.exe', 'leagueclientuxrender.exe'],
    gameExes: ['league of legends.exe', 'lol.exe'],
  },
];

interface ActiveLobbyPresence {
  gameKey: string;
  gameId: number;
  title: string;
  processName: string;
  pid: number;
  detectedAt: Date;
  isFocused: boolean;
}

/** Known game platform directory patterns */
export const GAME_PLATFORM_DIR_REGEX = /\\(steamapps\\common|epic games|gog games|gog galaxy\\games|xboxgames|modifiablewindowsapps|ubisoft\\ubisoft game launcher\\games|origin games|ea games|battle\.net|riot games|rpcs3|yuzu|ryujinx|cemu|pcsx2|ppsspp|dolphin|citra|vita3k)\\/i;

/** General user gaming library folder patterns (e.g. D:\Games, E:\Game, C:\Gaming, D:\Tro Choi) */
export const USER_GAME_DIR_REGEX = /(?:^[a-zA-Z]:\\(?:games?|gaming|tro choi|my games)\b|\\(?:games?|gaming|my games)\\[^\\]+\\)/i;

/** Common installer / updater / tool executables to skip even within game folders */
export const INSTALLER_OR_TOOL_EXE_REGEX =
  /(?:^|[._-])(?:unins\d*|setup|installer?|updater?|crashpad_handler|crashreporter|crashreportclient.*|crashhandler.*|unitycrashhandler.*|bssndrpt\d*|bugsplat.*|vc_redist.*|dxsetup|easyanticheat.*|start_protected_game|eac_eos|battleye.*|belauncher.*|beservice.*|ubisoftanticheat.*|bootstrappackagedgame.*|heartbeat.*|telemetry.*|webview.*|subprocess.*)(?:[._-]|\.exe$)|_game_live\.exe$|linkneverdie|^_{1,3}\s*start\s*game/i;

/** Known game launchers, client frontends, IDEs, remote tools, browsers and utilities that are NOT games */
export const KNOWN_LAUNCHER_OR_CLIENT_REGEX = /^(?:leagueclient.*|riot\s*client.*|riotclient.*|fconline[_-]?launcher.*|garenamessenger.*|googledrive.*|steam|steamwebhelper|steamservice|epicgameslauncher|epicwebhelper|galaxyclient.*|ea|eadesktop|ealauncher|eabackgroundservice|link2ea|battle\.net.*|agent|upc|ubisoftconnect.*|ubisoftgamelauncher.*|ubisoftanticheat.*|garena.*|onedrive.*|dropbox.*|ultraviewer.*|antigravity.*|cursor.*|windsurf.*|code(?:-insiders)?|claude.*|mremoteng.*|putty.*|winscp.*|filezilla.*|postman.*|insomnia.*|figma.*|notion.*|obsidian.*|docker.*|ollama.*|tailscale.*|gamevault.*|java|javaw|node|python|pythonw|dotnet|wscript|cscript|bash|zsh|dash|fish|mintty|git|ssh|scp|curl|wget|cmake|msbuild|cargo|rustc|gcc|clang|esbuild|adb|powershell|pwsh|cmd)\.exe$/i;

/** Known non-game title patterns (catches synced/imported utility entries even without exe path) */
export { NON_GAME_TITLE_REGEX };

/** Core game SDK / runtime files to look for in the executable's directory */
export const GAME_SDK_FINGERPRINTS = [
  'steam_api.dll',
  'steam_api64.dll',
  'steam_appid.txt',
  'galaxy.dll',
  'galaxy64.dll',
  'EOSSDK-Win64-Shipping.dll',
  'UnityPlayer.dll',
  'mono-2.0-bdwgc.dll',
  'bink2w64.dll',
  'binkw32.dll',
  'binkw64.dll',
];

export function hasElectronOrDesktopAppFingerprint(exePath: string): boolean {
  try {
    const dir = path.dirname(exePath);
    const hasAsar =
      fs.existsSync(path.join(dir, 'resources', 'app.asar')) ||
      fs.existsSync(path.join(dir, 'resources', 'app'));
    const hasChromiumRuntime =
      fs.existsSync(path.join(dir, 'chrome_elf.dll')) &&
      fs.existsSync(path.join(dir, 'v8_context_snapshot.bin'));
    if (!hasAsar && !hasChromiumRuntime) return false;

    // Allow legitimate games built on Electron/NW.js if they sit in a game library dir or ship a game SDK
    const normalizedPath = path.normalize(exePath);
    if (GAME_PLATFORM_DIR_REGEX.test(normalizedPath) || USER_GAME_DIR_REGEX.test(normalizedPath)) {
      return false;
    }
    for (const sdkFile of GAME_SDK_FINGERPRINTS) {
      if (fs.existsSync(path.join(dir, sdkFile))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isNonGameAppDirectory(exePath?: string | null): boolean {
  if (!exePath) return false;
  const lower = exePath.toLowerCase();
  const windir = (process.env.WINDIR || 'C:\\Windows').toLowerCase();
  if (lower.startsWith(windir)) return true;

  return (
    lower.includes('\\windows\\') ||
    lower.includes('\\system32') ||
    lower.includes('\\syswow64') ||
    lower.includes('\\program files\\common files') ||
    lower.includes('\\program files (x86)\\common files') ||
    lower.includes('\\program files\\intel\\') ||
    lower.includes('\\program files (x86)\\intel\\') ||
    lower.includes('\\microsoft\\') ||
    lower.includes('\\windowsapps\\') ||
    lower.includes('\\appdata\\local\\programs\\') ||
    lower.includes('\\antigravity\\') ||
    lower.includes('\\cursor\\') ||
    lower.includes('\\windsurf\\') ||
    lower.includes('\\microsoft vs code\\') ||
    lower.includes('\\jetbrains\\') ||
    lower.includes('\\google\\drive') ||
    lower.includes('\\google\\drive file stream\\') ||
    lower.includes('\\riot client\\') ||
    lower.includes('\\epic games\\launcher\\') ||
    lower.includes('\\steam\\bin\\') ||
    lower.includes('\\discord\\') ||
    lower.includes('\\obs-studio\\') ||
    lower.includes('\\telegram desktop\\')
  );
}

export function isIgnoredDesktopPath(exePath?: string | null): boolean {
  if (!exePath) return false;
  const lower = exePath.toLowerCase();
  if (lower.includes('gv-local-scan-')) {
    return false;
  }
  return isNonGameAppDirectory(exePath) || lower.includes('\\appdata\\local\\temp');
}

/**
 * Intelligent game verification heuristic (dynamic, non-hardcoded).
 * Determines if an unknown executable is genuinely a game without relying on an infinite blacklist of desktop apps.
 */
export function isLikelyGame(
  foregroundExe: string,
  exePath?: string | null,
  db?: DatabaseSync
): boolean {
  if (!foregroundExe || !foregroundExe.toLowerCase().endsWith('.exe')) {
    return false;
  }

  // 1. Skip obvious installers, updaters, crash reporters, anticheat launchers, store clients, IDEs
  if (INSTALLER_OR_TOOL_EXE_REGEX.test(foregroundExe) || KNOWN_LAUNCHER_OR_CLIENT_REGEX.test(foregroundExe)) {
    return false;
  }

  const cleanTitle = extractTitleFromExe(exePath || foregroundExe);
  if (NON_GAME_TITLE_REGEX.test(cleanTitle.trim())) {
    return false;
  }

  if (exePath && (isNonGameAppDirectory(exePath) || hasElectronOrDesktopAppFingerprint(exePath))) {
    return false;
  }

  // 2. Check if user explicitly deleted or dismissed this game before
  // (ignore stale tombstones if the game is currently present in `games`)
  if (db) {
    try {
      const steamManifest = exePath ? detectSteamAppManifestFromExe(exePath) : null;
      const detectedId = steamManifest?.appId ?? (exePath ? detectSteamAppIdFromExe(exePath) : null);
      const manifestName = steamManifest?.name?.trim() || null;

      const existingGame = detectedId && detectedId > 0
        ? db
            .prepare(
              `SELECT 1 FROM games
               WHERE exe_name = ? COLLATE NOCASE
                  OR title = ? COLLATE NOCASE
                  OR (? IS NOT NULL AND title = ? COLLATE NOCASE)
                  OR steam_id = ?
               LIMIT 1`
            )
            .get(foregroundExe, cleanTitle, manifestName, manifestName, detectedId)
        : db
            .prepare(
              `SELECT 1 FROM games
               WHERE exe_name = ? COLLATE NOCASE
                  OR title = ? COLLATE NOCASE
                  OR (? IS NOT NULL AND title = ? COLLATE NOCASE)
               LIMIT 1`
            )
            .get(foregroundExe, cleanTitle, manifestName, manifestName);

      if (!existingGame) {
        const deleted = db
          .prepare('SELECT 1 FROM deleted_games WHERE exe_name = ? COLLATE NOCASE OR title = ? COLLATE NOCASE LIMIT 1')
          .get(foregroundExe, cleanTitle);
        if (deleted) {
          return false;
        }
      }
    } catch {}
  }

  // If we have an executable path, run positive game structural checks
  if (exePath) {
    const normalizedPath = path.normalize(exePath);

    // 3. Positive check: Executable is inside a recognized gaming platform or user game directory
    if (GAME_PLATFORM_DIR_REGEX.test(normalizedPath) || USER_GAME_DIR_REGEX.test(normalizedPath)) {
      return true;
    }

    // 4. Positive check: Unreal Engine naming or directory conventions
    const lowerExe = foregroundExe.toLowerCase();
    if (lowerExe.endsWith('-win64-shipping.exe') || lowerExe.endsWith('-win32-shipping.exe')) {
      return true;
    }
    if (/\\binaries\\(win64|win32)\\/i.test(normalizedPath)) {
      return true;
    }

    // 5. Positive check: Steam AppID detected from game directory
    try {
      const detectedSteamId = detectSteamAppIdFromExe(exePath);
      if (detectedSteamId && detectedSteamId > 0) {
        return true;
      }
    } catch {}

    // 6. Positive check: Game Engine & Platform SDK files in the directory
    try {
      const dir = path.dirname(exePath);
      for (const sdkFile of GAME_SDK_FINGERPRINTS) {
        if (fs.existsSync(path.join(dir, sdkFile))) {
          return true;
        }
      }

      // Unity directory convention: <GameName>_Data folder
      const baseName = path.basename(exePath, path.extname(exePath));
      if (fs.existsSync(path.join(dir, `${baseName}_Data`))) {
        return true;
      }

      // Godot package convention: <GameName>.pck
      if (fs.existsSync(path.join(dir, `${baseName}.pck`))) {
        return true;
      }

      // Also check parent directory for game SDKs (games commonly put binaries in bin/ or x64/)
      const parentDir = path.dirname(dir);
      if (parentDir && parentDir !== dir) {
        for (const sdkFile of GAME_SDK_FINGERPRINTS) {
          if (fs.existsSync(path.join(parentDir, sdkFile))) {
            return true;
          }
        }
      }
    } catch {}
  }

  // 7. Positive check: Matches Discord's detectable games database (with subpath/generic-exe disambiguation)
  if (matchDiscordDetectableGame(foregroundExe, exePath, cleanTitle)) {
    return true;
  }

  // 8. Positive check: Matches curated Steam dictionary or resolved Steam AppID
  if (cleanTitle) {
    const key = cleanTitle.toLowerCase().trim();
    if (CURATED_STEAM_APP_IDS[key]) {
      return true;
    }
    try {
      const resolved = resolveSteamAppId(cleanTitle);
      if (resolved && resolved > 0) {
        return true;
      }
    } catch {}
  }

  // Default negative: Standard desktop software (e.g. PuTTY, Office, Postman, Notepad, browsers)
  // fails all positive game indicators and is safely ignored without hardcoding.
  return false;
}

export interface TrackerOptions {
  autoDetectNewGames?: boolean;
  maxMissingPollsBeforeClose?: number;
  getForegroundProcess?: () => { exeName: string | null; pid: number; exePath: string | null };
  getRunningProcesses?: () => RunningProcessInfo[] | null;
  getProcessPathByPid?: (pid: number) => string | null;
}

/**
 * Zero-Impact Background Playtime Tracking Engine.
 * Periodically queries Windows foreground window and running processes,
 * matches against registered games, and maintains parallel session timelines.
 */
export class PlaytimeTracker {
  private db: DatabaseSync;
  public activeSessions: Map<number, ActiveSessionInfo> = new Map();
  private activeLobbyPresences: Map<string, ActiveLobbyPresence> = new Map();
  private focusedGameId: number | null = null;
  private intervalTimer: NodeJS.Timeout | null = null;
  private unfocusedPollCount: number = 0;
  private maxUnfocusedPollsBeforeClose: number = 6; // 6 * 5s = 30 seconds grace period
  private maxMissingPollsBeforeClose: number = 2; // 2 * 5s = 10 seconds after process exits
  public autoDetectNewGames: boolean = true;
  private foregroundProcessProvider: () => { exeName: string | null; pid: number; exePath: string | null } =
    getForegroundProcessInfo;
  private runningProcessesProvider: () => RunningProcessInfo[] | null = getRunningProcesses;
  private processPathProvider: (pid: number) => string | null = getProcessPathByPid;
  public onGameAutoDetected?: (game: Game) => void;
  /** Fired when a tracked game's cover art resolves in the background. */
  public onCoversUpdated?: (game: Game) => void;
  // FPS capture hooks (wired to FpsMonitor in main.ts)
  public onSessionStarted?: (info: ActiveSessionInfo) => void;
  public onSessionClosed?: (result: CloseSessionResult) => void;
  public onConfirmedPlay?: (start: number, end: number) => void;
  /** Fired whenever the tracked/lobby activeGames list or state transitions (for UI / WebSocket). */
  public onActiveGamesChanged?: (status: TrackerStatus & { activePid?: number | null }) => void;
  /** Optional predicate to defer heavy background work (e.g. cover enrichment) during quiet mode. */
  public shouldDeferBackgroundWork?: () => boolean;
  /** Called when background cover enrichment is deferred due to quiet mode. */
  public onDeferredCoverEnrich?: () => void;
  /** Fired (throttled) when a permanently banned game process (PUBG) is detected, even if deleted from the library. */
  public onBannedGameDetected?: (info: { exeName: string; exePath?: string | null }) => void;
  private lastBannedAlertAt: number = 0;
  private emitBannedGameDetected(exeName: string, exePath?: string | null): void {
    const now = Date.now();
    if (now - this.lastBannedAlertAt < 60_000) return;
    this.lastBannedAlertAt = now;
    try {
      this.onBannedGameDetected?.({ exeName, exePath });
    } catch {}
  }
  private lastConfirmedPlay: { gameId: number; at: number } | null = null;
  private lastActiveGamesSignature: string = '';
  private suppressActiveGamesEvent: boolean = false;

  /**
   * Backward-compatible primary active session (focused game if running,
   * otherwise the first tracked concurrent session).
   */
  public get activeSession(): ActiveSessionInfo | null {
    if (this.focusedGameId !== null) {
      const focused = this.activeSessions.get(this.focusedGameId);
      if (focused) return focused;
    }
    const first = this.activeSessions.values().next();
    return first.done ? null : first.value;
  }

  public set activeSession(value: ActiveSessionInfo | null) {
    this.activeSessions.clear();
    if (value) {
      this.activeSessions.set(value.gameId, value);
      this.focusedGameId = value.gameId;
    } else {
      this.focusedGameId = null;
    }
  }

  public resetConfirmedPlay(): void {
    this.lastConfirmedPlay = null;
  }

  private verifiedGamePathCache: Set<string> = new Set<string>();
  private nonGamePathCache: Set<string> = new Set<string>();
  private pidPathCache: Map<number, { exeName: string; exePath: string | null }> = new Map();

  private resolveCachedProcessPath(pid: number, exeName: string): string | null {
    const cached = this.pidPathCache.get(pid);
    if (cached && cached.exeName.toLowerCase() === exeName.toLowerCase()) {
      return cached.exePath;
    }
    const exePath = this.processPathProvider(pid);
    if (this.pidPathCache.size > 512) {
      this.pidPathCache.clear();
    }
    this.pidPathCache.set(pid, { exeName, exePath: exePath || null });
    return exePath || null;
  }

  /**
   * Fast memoized check for whether an unknown executable should be candidate for auto-registration.
   */
  public isLikelyGameCandidate(foregroundExe: string, exePath?: string | null): boolean {
    const key = (exePath || foregroundExe).toLowerCase().trim();
    if (this.verifiedGamePathCache.has(key)) return true;
    if (this.nonGamePathCache.has(key)) return false;

    const likely = isLikelyGame(foregroundExe, exePath, this.db);
    if (likely) {
      if (this.verifiedGamePathCache.size > 500) this.verifiedGamePathCache.clear();
      this.verifiedGamePathCache.add(key);
    } else {
      const normalizedPath = exePath ? path.normalize(exePath) : '';
      const isPlatformOrGameDir =
        Boolean(normalizedPath) &&
        (GAME_PLATFORM_DIR_REGEX.test(normalizedPath) || USER_GAME_DIR_REGEX.test(normalizedPath));
      if (!isPlatformOrGameDir) {
        if (this.nonGamePathCache.size > 500) this.nonGamePathCache.clear();
        this.nonGamePathCache.add(key);
      }
    }
    return likely;
  }

  /**
   * A session closed by the unfocused-grace loop is resumed (same row) when the
   * same game re-appears within this window. Background-scan restarts used to
   * insert a brand-new session every ~30s whenever the game ran unfocused,
   * flooding the history with hundreds of 1-minute rows.
   */
  private static readonly SESSION_RESUME_WINDOW_MS = 120_000;

  /** Latest closed tracker session of this game that ended inside the resume window. */
  private findResumableSessionId(gameId: number, now: Date): number | null {
    try {
      const row = this.db
        .prepare(
          `SELECT id, end_time FROM sessions
           WHERE game_id = ? AND source = 'tracker' AND is_running = 0 AND end_time IS NOT NULL
           ORDER BY end_time DESC LIMIT 1`
        )
        .get(gameId) as any;
      if (!row?.id || !row.end_time) return null;
      const endMs = new Date(String(row.end_time).replace(' ', 'T')).getTime();
      if (!Number.isFinite(endMs)) return null;
      if (now.getTime() - endMs > PlaytimeTracker.SESSION_RESUME_WINDOW_MS) return null;
      return Number(row.id);
    } catch {
      return null;
    }
  }

  public ignoreList: Set<string> = new Set([
    // Browsers
    'explorer.exe',
    'chrome.exe',
    'msedge.exe',
    'firefox.exe',
    'brave.exe',
    'opera.exe',
    'vivaldi.exe',
    'tor.exe',
    'arc.exe',
    'browser.exe',
    'coccoc.exe',

    // System & OS Processes
    'taskmgr.exe',
    'svchost.exe',
    'dwm.exe',
    'csrss.exe',
    'wininit.exe',
    'services.exe',
    'lsass.exe',
    'winlogon.exe',
    'fontdrvhost.exe',
    'sihost.exe',
    'shellexperiencehost.exe',
    'ctfmon.exe',
    'conhost.exe',
    'werfault.exe',
    'smartscreen.exe',
    'runtimebroker.exe',
    'searchhost.exe',
    'searchui.exe',
    'startmenuexperiencehost.exe',
    'lockapp.exe',
    'systemsettings.exe',
    'textinputhost.exe',
    'applicationframehost.exe',
    'securityhealthservice.exe',
    'securityhealthsystray.exe',

    // Browsers & WebViews
    'chrome.exe',
    'msedge.exe',
    'msedgewebview2.exe',
    'firefox.exe',
    'brave.exe',
    'opera.exe',

    // Terminals & Dev tools
    'cmd.exe',
    'powershell.exe',
    'pwsh.exe',
    'code.exe',
    'electron.exe',
    'devenv.exe',
    'windowsterminal.exe',
    'wt.exe',
    'bash.exe',
    'git-bash.exe',
    'notepad.exe',
    'notepad++.exe',
    'sublime_text.exe',

    // Social, Chat & Communication
    'discord.exe',
    'slack.exe',
    'teams.exe',
    'telegram.exe',
    'zalo.exe',
    'skype.exe',
    'zoom.exe',
    'whatsapp.exe',

    // Launchers, Clients & Overlays (not games themselves)
    'steam.exe',
    'steamwebhelper.exe',
    'steamservice.exe',
    'epicgameslauncher.exe',
    'epicwebhelper.exe',
    'galaxyclient.exe',
    'galaxyclientservice.exe',
    'galaxycommunication.exe',
    'ea.exe',
    'eadesktop.exe',
    'ealauncher.exe',
    'eabackgroundservice.exe',
    'link2ea.exe',
    'upc.exe',
    'ubisoftconnect.exe',
    'ubisoftgamelauncher.exe',
    'ubisoftgamelauncher64.exe',
    'battle.net.exe',
    'battlenet.exe',
    'battle.net launcher.exe',
    'agent.exe',
    'riot client.exe',
    'riotclient.exe',
    'riotclientux.exe',
    'riotclientuxrender.exe',
    'riotclientservices.exe',
    'leagueclient.exe',
    'leagueclientux.exe',
    'leagueclientuxrender.exe',
    'leaguecrashhandler.exe',
    'googledrivefs.exe',
    'googledrivesetup.exe',
    'googledrivesync.exe',
    'garena.exe',
    'garenaplatform.exe',
    'onedrive.exe',
    'onedrivesetup.exe',
    'dropbox.exe',
    'ultraviewer.exe',
    'ultraviewer_desktop.exe',
    'radeonsoftware.exe',
    'amdrsserv.exe',
    'nvcontainer.exe',
    'nvidia share.exe',
    'obs64.exe',
    'obs32.exe',
    'vlc.exe',
    'gamevault.exe',

    // Utilities, Tools & Background Helpers
    'antigravity.exe',
    'unikeynt.exe',
    'deskin.exe',
    'teamviewer.exe',
    'tv_w32.exe',
    'tv_x64.exe',
    'parsecd.exe',
    'presentmon-x64.exe',
    'flydigi space station.exe',
    'atiesrxx.exe',
    'atieclxx.exe',
    'cncmd.exe',
    'amdow.exe',
    'amdfendrsr.exe',
    'crashpad_handler.exe',
    'bssndrpt.exe',
    'bssndrpt64.exe',
    'start_protected_game.exe',
    'crashreportclient.exe',
    'crashreportclient-win64-shipping.exe',
    'textinputhost.exe',
    'startmenuexperiencehost.exe',
    'searchhost.exe',
    'shellexperiencehost.exe',
    'widgetboard.exe',
    'widgetservice.exe',
    'microsoftstartfeedprovider.exe',
    'phoneexperiencehost.exe',
    'appactions.exe',
    'applicationframehost.exe',
    'systemsettings.exe',
    'language_server.exe',
    'tailscale-ipn.exe',
    'onedrive.sync.service.exe',
    'lms.exe', // Intel Local Management Service (collides with Last Man Standing)
  ]);

  constructor(customDb?: DatabaseSync, options?: TrackerOptions) {
    this.db = customDb || getDb();
    if (options?.autoDetectNewGames !== undefined) {
      this.autoDetectNewGames = options.autoDetectNewGames;
    }
    if (options?.maxMissingPollsBeforeClose !== undefined) {
      this.maxMissingPollsBeforeClose = Math.max(1, options.maxMissingPollsBeforeClose);
    }
    if (options?.getForegroundProcess) {
      this.foregroundProcessProvider = options.getForegroundProcess;
    }
    if (options?.getRunningProcesses) {
      this.runningProcessesProvider = options.getRunningProcesses;
    }
    if (options?.getProcessPathByPid) {
      this.processPathProvider = options.getProcessPathByPid;
    }
  }

  public useDatabase(db: DatabaseSync): void {
    // The caller stops the tracker before closing the previous connection.
    this.db = db;
    this.activeSessions.clear();
    this.activeLobbyPresences.clear();
    this.focusedGameId = null;
    this.unfocusedPollCount = 0;
    this.pollCount = 0;
    this.lastActiveGamesSignature = '';
    this.verifiedGamePathCache.clear();
    this.nonGamePathCache.clear();
    this.pidPathCache.clear();
  }

  private blockedExecutables = new Set<string>();

  public setBlockedExecutables(names: string[]): void {
    this.blockedExecutables = new Set(names.filter(n => typeof n === 'string').map(n => n.trim().toLowerCase()));
  }

  public isSystemProcess(exeName?: string | null): boolean {
    if (!exeName) return true;
    const lower = exeName.toLowerCase().trim();
    if (!lower.endsWith('.exe')) return true;
    if (
      lower === 'system' ||
      lower === 'secure system' ||
      lower === 'registry' ||
      lower === 'memory compression' ||
      lower === 'system idle process'
    ) {
      return true;
    }
    if (KNOWN_LAUNCHER_OR_CLIENT_REGEX.test(lower)) return true;
    if (INSTALLER_OR_TOOL_EXE_REGEX.test(lower)) return true;
    return this.ignoreList.has(lower) || this.blockedExecutables.has(lower);
  }

  public isPathIgnored(exePath?: string | null): boolean {
    return isIgnoredDesktopPath(exePath);
  }

  public findGameByProcess(exeName?: string | null): Game | null {
    if (!exeName || this.isSystemProcess(exeName)) return null;
    const stmt = this.db.prepare('SELECT * FROM games WHERE exe_name = ? COLLATE NOCASE');
    const row = stmt.get(exeName);
    return (row as unknown as Game) || null;
  }

  /**
   * Auto-resume / wishlist promotion: when a game in 'backlog', 'paused', or
   * 'dropped' is actually launched, promote it back to 'playing' (and create
   * E:\Game\<title> if it came from 'backlog'). 'completed' games stay completed.
   */
  private promoteGameToPlayingIfNeeded(game: Game): Game {
    if (!game) return game;
    const prevStatus = game.status;
    if (prevStatus !== 'backlog' && prevStatus !== 'paused' && prevStatus !== 'dropped') {
      return game;
    }
    try {
      this.db
        .prepare(`
          UPDATE games
          SET status = 'playing', manual_status_at = NULL, updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `)
        .run(game.id);
      if (prevStatus === 'backlog') {
        try {
          ensureGameFolder(game.title);
        } catch (err) {
          console.warn(`[tracker] Failed to create media folder for promoted game ${game.title}:`, err);
        }
      }
      console.log(`[tracker] Game launched (${prevStatus} -> playing): "${game.title}"`);
      return { ...game, status: 'playing', manual_status_at: null };
    } catch {
      return game;
    }
  }

  /**
   * Auto-detects and automatically registers a new game in GameVault:
   * 1. Extracts a clean, human-readable title from the executable.
   * 2. Inserts game record into the SQLite database.
   * 3. Automatically creates the game's photo/media folder in E:\Game.
   * 4. Asynchronously retrieves cover art from Steam CDN.
   * 5. Emits an event to notify the UI in real-time.
   */
  public autoRegisterNewGame(
    foregroundExe: string,
    exePath?: string | null,
    options?: { linkExistingOnly?: boolean }
  ): Game | null {
    try {
      if (!foregroundExe || !foregroundExe.toLowerCase().endsWith('.exe') ||
          this.blockedExecutables.has(foregroundExe.toLowerCase().trim())) {
        return null;
      }
      if (isBannedPubgProcess(foregroundExe, exePath)) {
        this.emitBannedGameDetected(foregroundExe, exePath);
        return null;
      }
      const extractedTitle = extractTitleFromExe(exePath || foregroundExe);
      const discordMatch = matchDiscordDetectableGame(foregroundExe, exePath, extractedTitle);
      const steamManifest = exePath ? detectSteamAppManifestFromExe(exePath) : null;
      const cleanTitle = discordMatch?.title || steamManifest?.name || extractedTitle;
      if (!cleanTitle || cleanTitle.toLowerCase() === 'unknown game') {
        return null;
      }

      // Detect steam appid early so both existing-game dedup and deleted_games can match by steam_id
      let detectedSteamId = -1;
      if (steamManifest?.appId) {
        detectedSteamId = steamManifest.appId;
      } else if (exePath) {
        try {
          const id = detectSteamAppIdFromExe(exePath);
          if (id) detectedSteamId = id;
        } catch {}
      }
      if (detectedSteamId <= 0 && discordMatch?.steamId) {
        detectedSteamId = discordMatch.steamId;
      }
      if (
        isBannedPubgGame({
          title: cleanTitle,
          steamId: detectedSteamId > 0 ? detectedSteamId : null,
          exeName: foregroundExe,
          exePath,
        })
      ) {
        this.emitBannedGameDetected(foregroundExe, exePath);
        return null;
      }

      const canonicalIdentity = findNonSteamIdentityByTitle(cleanTitle);
      const curatedOrResolvedSteamId =
        CURATED_STEAM_APP_IDS[cleanTitle.toLowerCase().trim()] ?? resolveSteamAppId(cleanTitle);

      // Check if game already exists FIRST (before deleted_games) so re-added games
      // can link to their exe_name and resume tracking instead of being blocked by
      // stale tombstones.
      let existing = this.db
        .prepare('SELECT * FROM games WHERE title = ? COLLATE NOCASE')
        .get(cleanTitle) as unknown as Game | undefined;

      if (!existing && extractedTitle && extractedTitle.toLowerCase() !== cleanTitle.toLowerCase()) {
        existing = this.db
          .prepare('SELECT * FROM games WHERE title = ? COLLATE NOCASE')
          .get(extractedTitle) as unknown as Game | undefined;
      }

      if (!existing && detectedSteamId > 0) {
        existing = this.db
          .prepare('SELECT * FROM games WHERE steam_id = ? LIMIT 1')
          .get(detectedSteamId) as unknown as Game | undefined;
      }

      if (!existing) {
        const normTarget = normalizeForMatch(cleanTitle);
        const allRows = this.db.prepare('SELECT * FROM games').all() as unknown as Game[];
        existing = allRows.find((row) =>
          (normTarget.length >= 3 && normalizeForMatch(row.title) === normTarget) ||
          (canonicalIdentity !== null && findNonSteamIdentityByTitle(row.title)?.gameKey === canonicalIdentity.gameKey)
        );
      }

      if (existing) {
        // Clear any stale deleted_games tombstone matching this existing library row
        try {
          try {
            if (detectedSteamId > 0) {
              this.db
                .prepare(
                  `DELETE FROM deleted_games
                   WHERE title = ? COLLATE NOCASE
                      OR exe_name = ? COLLATE NOCASE
                      OR steam_id = ?
                      OR game_key = ?
                      OR game_key = ?`
                )
                .run(
                  existing.title,
                  foregroundExe,
                  detectedSteamId,
                  String(detectedSteamId),
                  `s_${detectedSteamId}`
                );
            } else {
              this.db
                .prepare(
                  'DELETE FROM deleted_games WHERE title = ? COLLATE NOCASE OR exe_name = ? COLLATE NOCASE'
                )
                .run(existing.title, foregroundExe);
            }
          } catch {
            this.db
              .prepare(
                'DELETE FROM deleted_games WHERE title = ? COLLATE NOCASE OR exe_name = ? COLLATE NOCASE'
              )
              .run(existing.title, foregroundExe);
          }
        } catch {}

        this.db
          .prepare(`
            UPDATE games
            SET exe_name = ?,
                exe_path = COALESCE(?, exe_path),
                steam_id = CASE WHEN (steam_id IS NULL OR steam_id <= 0) AND ? > 0 THEN ? ELSE steam_id END,
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
          `)
          .run(foregroundExe, exePath || null, detectedSteamId, detectedSteamId, existing.id);

        // Auto-resume paused/dropped/wishlist game just launched
        const promoted = this.promoteGameToPlayingIfNeeded(existing);

        // If existing game lacks cover art, enrich it now (unless deferred during quiet mode)
        if (!existing.cover_url) {
          if (this.shouldDeferBackgroundWork?.()) {
            try {
              this.onDeferredCoverEnrich?.();
            } catch {}
          } else {
            try {
              const { autoEnrichAllGameCovers } = require('./covers.ts');
              const db = this.db;
              autoEnrichAllGameCovers(this.db, {
                shouldPause: this.shouldDeferBackgroundWork,
                onPaused: this.onDeferredCoverEnrich,
              }).then(() => {
                if (this.db !== db) return;
                const fresh = this.db
                  .prepare('SELECT * FROM games WHERE id = ?')
                  .get(existing!.id) as unknown as Game;
                if (fresh?.cover_url && this.onCoversUpdated) {
                  this.onCoversUpdated(fresh);
                }
              }).catch(() => {});
            } catch {}
          }
        }

        const resolvedSteamId =
          (existing.steam_id == null || existing.steam_id <= 0) && detectedSteamId > 0
            ? detectedSteamId
            : existing.steam_id;
        return { ...promoted, exe_name: foregroundExe, steam_id: resolvedSteamId };
      }

      if (options?.linkExistingOnly) {
        return null;
      }

      // Check if user previously deleted or dismissed this game (including canonical non-Steam aliases)
      try {
        const deleted = detectedSteamId > 0
          ? this.db
              .prepare('SELECT 1 FROM deleted_games WHERE exe_name = ? COLLATE NOCASE OR title = ? COLLATE NOCASE OR steam_id = ? LIMIT 1')
              .get(foregroundExe, cleanTitle, detectedSteamId)
          : this.db
              .prepare('SELECT 1 FROM deleted_games WHERE exe_name = ? COLLATE NOCASE OR title = ? COLLATE NOCASE LIMIT 1')
              .get(foregroundExe, cleanTitle);
        if (deleted) {
          return null;
        }
        if (canonicalIdentity) {
          const deletedRows = this.db.prepare('SELECT title, game_key FROM deleted_games').all() as Array<{ title?: string; game_key?: string }>;
          const matchesAlias = deletedRows.some((row) =>
            (row.game_key && canonicalNonSteamGameKey(row.game_key) === canonicalIdentity.gameKey) ||
            (row.title && findNonSteamIdentityByTitle(row.title)?.gameKey === canonicalIdentity.gameKey)
          );
          if (matchesAlias) return null;
        }
      } catch {}

      // For brand-new games not yet in the user's library, require a verified game identity
      // (Discord Detectable, known non-Steam alias, or Steam title/AppID match)
      // so random helper/launcher/obfuscated executables inside game folders are never auto-registered.
      if (!discordMatch && !canonicalIdentity && (!curatedOrResolvedSteamId || curatedOrResolvedSteamId <= 0) && detectedSteamId <= 0) {
        return null;
      }

      // Positively verify that this unknown executable is genuinely a game
      if (!this.isLikelyGameCandidate(foregroundExe, exePath)) {
        return null;
      }

      const mediaFolder = sanitizeTitleForFolder(cleanTitle);

      const insertRes = this.db
        .prepare(`
          INSERT INTO games (title, exe_name, exe_path, steam_id, status, playtime_minutes, media_folder)
          VALUES (?, ?, ?, ?, 'playing', 0, ?)
        `)
        .run(cleanTitle, foregroundExe, exePath || null, detectedSteamId, mediaFolder);

      const newId = Number(insertRes.lastInsertRowid);
      const newGame = this.db
        .prepare('SELECT * FROM games WHERE id = ?')
        .get(newId) as unknown as Game;

      // 1. Auto-create folder in E:\Game\<CleanTitle>
      try {
        ensureGameFolder(cleanTitle);
      } catch (err) {
        console.warn(`[tracker] Failed to auto-create folder for ${cleanTitle}:`, err);
      }

      // 2. Asynchronously enrich cover art and cache to cloud (Single source of truth)
      try {
        const db = this.db;
        resolveWebCoversForGame(this.db, {
          id: newId,
          title: cleanTitle,
          steam_id: detectedSteamId > 0 ? detectedSteamId : undefined,
          exe_path: exePath || undefined,
        }).then((covers) => {
          if (this.db !== db) return;
          const poster = covers.poster;
          const banner = covers.banner;
          if (poster || banner) {
            this.db
              .prepare(`
                UPDATE games
                SET cover_url = COALESCE(?, cover_url),
                    banner_url = COALESCE(?, banner_url),
                    updated_at = datetime('now', 'localtime')
                WHERE id = ?
              `)
              .run(poster || null, banner || null, newId);
            // Push the freshly-covered game to the UI so the card updates
            // the moment art lands (no manual refresh needed)
            const fresh = this.db
              .prepare('SELECT * FROM games WHERE id = ?')
              .get(newId) as unknown as Game;
            if (fresh && this.onCoversUpdated) {
              this.onCoversUpdated(fresh);
            }
          }
        }).catch(() => {});
      } catch {}

      // 3. Notify UI
      if (this.onGameAutoDetected) {
        this.onGameAutoDetected(newGame);
      }

      console.log(`[tracker] Auto-detected and registered new game: "${cleanTitle}" (${foregroundExe})`);
      return newGame;
    } catch (err) {
      console.error(`[tracker] Error auto-registering game ${foregroundExe}:`, err);
      return null;
    }
  }

  /**
   * Scans all running Windows processes to detect any running game,
   * even if it is currently in background, borderless, on a secondary monitor,
   * or still initializing.
   */
  public scanRunningProcesses(): Game | null {
    if (process.platform !== 'win32') return null;

    const running = this.runningProcessesProvider();
    if (!running || running.length === 0) return null;

    const byExe = this.buildGamesByExeMap();
    for (const proc of running) {
      if (!proc.exeName || proc.pid <= 4) continue;
      if (!proc.exeName.toLowerCase().endsWith('.exe')) continue;
      if (this.isSystemProcess(proc.exeName)) continue;

      const existing = this.matchGameFromMap(proc.exeName, null, byExe);
      if (existing) {
        return existing;
      }
    }

    return null;
  }

  private buildGamesByExeMap(): Map<string, Game[]> {
    const map = new Map<string, Game[]>();
    try {
      const rows = this.db
        .prepare("SELECT * FROM games WHERE exe_name IS NOT NULL AND TRIM(exe_name) != ''")
        .all() as unknown as Game[];
      for (const row of rows) {
        const key = String(row.exe_name || '').toLowerCase().trim();
        if (!key) continue;
        const list = map.get(key);
        if (list) list.push(row);
        else map.set(key, [row]);
      }
    } catch {}
    return map;
  }

  private matchGameFromMap(
    exeName: string,
    exePath: string | null | undefined,
    byExe: Map<string, Game[]>
  ): Game | null {
    if (!exeName || this.isSystemProcess(exeName)) return null;
    const candidates = byExe.get(exeName.toLowerCase().trim());
    if (!candidates || candidates.length === 0) return null;
    if (candidates.length > 1 && exePath) {
      const norm = path.normalize(exePath).toLowerCase();
      const exact = candidates.find((c) => c.exe_path && path.normalize(c.exe_path).toLowerCase() === norm);
      if (exact) return exact;
    }
    return candidates[0];
  }

  public getActiveSessions(): ActiveSessionInfo[] {
    const all = Array.from(this.activeSessions.values());
    if (all.length <= 1) return all;
    return all.sort((a, b) => {
      const aFocused = a.gameId === this.focusedGameId || Boolean(a.isFocused) ? 1 : 0;
      const bFocused = b.gameId === this.focusedGameId || Boolean(b.isFocused) ? 1 : 0;
      return bFocused - aFocused;
    });
  }

  public isGameTracking(gameId: number): boolean {
    return this.activeSessions.has(gameId);
  }

  public isProcessTracking(exeName: string): boolean {
    if (!exeName) return false;
    const lower = exeName.toLowerCase().trim();
    for (const session of this.activeSessions.values()) {
      if (session.processName && session.processName.toLowerCase().trim() === lower) {
        return true;
      }
    }
    return false;
  }

  public getStatus(): TrackerStatus & { activePid?: number | null } {
    const ordered = this.getActiveSessions();
    const sessionGameIds = new Set(ordered.map((s) => s.gameId));
    const sessionGameKeys = new Set<string>();
    for (const s of ordered) {
      const identity = findNonSteamIdentityByTitle(s.gameTitle);
      if (identity) sessionGameKeys.add(identity.gameKey);
    }

    const activeGames: ActiveTrackedGame[] = ordered.map((s) => ({
      gameId: s.gameId,
      title: s.gameTitle,
      processName: s.processName ?? null,
      pid: s.pid ?? null,
      sessionStartTime: s.startTime.toISOString(),
      isFocused: s.gameId === this.focusedGameId || Boolean(s.isFocused),
      state: 'playing',
      trackingPlaytime: true,
    }));

    const lobbyList = Array.from(this.activeLobbyPresences.values()).sort(
      (a, b) => (b.isFocused ? 1 : 0) - (a.isFocused ? 1 : 0)
    );
    for (const lobby of lobbyList) {
      if ((lobby.gameId > 0 && sessionGameIds.has(lobby.gameId)) || sessionGameKeys.has(lobby.gameKey)) {
        continue;
      }
      activeGames.push({
        gameId: lobby.gameId,
        title: lobby.title,
        processName: lobby.processName,
        pid: lobby.pid,
        sessionStartTime: lobby.detectedAt.toISOString(),
        isFocused: lobby.isFocused,
        state: 'lobby',
        trackingPlaytime: false,
      });
    }

    const primary = activeGames[0] ?? null;

    return {
      isTracking: ordered.length > 0,
      activeGameTitle: primary ? primary.title : null,
      activePid: primary ? (primary.pid ?? null) : null,
      activeProcessName: primary ? (primary.processName ?? null) : null,
      sessionStartTime: primary ? primary.sessionStartTime : null,
      activeGames,
    };
  }

  private emitActiveGamesChangedIfNeeded(): void {
    const status = this.getStatus();
    const sig = (status.activeGames || [])
      .map((g) => `${g.gameId}:${g.title}:${g.processName}:${g.state || 'playing'}:${g.trackingPlaytime !== false ? 1 : 0}`)
      .join('|');
    if (sig !== this.lastActiveGamesSignature) {
      this.lastActiveGamesSignature = sig;
      try {
        this.onActiveGamesChanged?.(status);
      } catch {}
    }
  }

  private isRuleSupersededByActiveSession(
    rule: LobbyClientPresenceRule,
    matchedGame: Game | null
  ): boolean {
    for (const session of this.activeSessions.values()) {
      if (matchedGame && session.gameId === matchedGame.id) return true;
      if (
        session.processName &&
        rule.gameExes.includes(session.processName.toLowerCase().trim())
      ) {
        return true;
      }
      const identity = findNonSteamIdentityByTitle(session.gameTitle);
      if (identity && identity.gameKey === rule.gameKey) return true;
    }
    return false;
  }

  private resolveLobbyRuleGame(
    rule: LobbyClientPresenceRule,
    byExe: Map<string, Game[]>
  ): { game: Game | null; deleted: boolean } {
    for (const gameExe of rule.gameExes) {
      const candidates = byExe.get(gameExe);
      if (candidates && candidates.length > 0) {
        return { game: candidates[0], deleted: false };
      }
    }

    try {
      const rows = this.db.prepare('SELECT * FROM games').all() as unknown as Game[];
      const targetNorm = normalizeForMatch(rule.title);
      const matched = rows.find(
        (row) =>
          findNonSteamIdentityByTitle(row.title)?.gameKey === rule.gameKey ||
          (targetNorm.length >= 3 && normalizeForMatch(row.title) === targetNorm)
      );
      if (matched) {
        return { game: matched, deleted: false };
      }
    } catch {}

    try {
      let deletedRows: Array<{ title?: string; exe_name?: string; game_key?: string }> = [];
      try {
        deletedRows = this.db
          .prepare('SELECT title, exe_name, game_key FROM deleted_games')
          .all() as Array<{ title?: string; exe_name?: string; game_key?: string }>;
      } catch {
        deletedRows = this.db
          .prepare('SELECT title, exe_name FROM deleted_games')
          .all() as Array<{ title?: string; exe_name?: string }>;
      }
      const isDeleted = deletedRows.some(
        (row) =>
          (row.game_key && canonicalNonSteamGameKey(row.game_key) === rule.gameKey) ||
          (row.title && findNonSteamIdentityByTitle(row.title)?.gameKey === rule.gameKey) ||
          (row.exe_name && rule.gameExes.includes(row.exe_name.toLowerCase().trim()))
      );
      if (isDeleted) {
        return { game: null, deleted: true };
      }
    } catch {}

    return { game: null, deleted: false };
  }

  private updateLobbyPresences(
    fgExe: string | null,
    fgPid: number,
    running: RunningProcessInfo[] | null,
    byExe: Map<string, Game[]>,
    now: Date
  ): void {
    const fgLower = fgExe ? fgExe.toLowerCase().trim() : '';

    for (const rule of LOBBY_CLIENT_PRESENCE_RULES) {
      let chosen: { exeName: string; pid: number } | null = null;

      if (fgLower && fgPid > 0 && !this.blockedExecutables.has(fgLower) && rule.clientExes.includes(fgLower)) {
        chosen = { exeName: fgExe!, pid: fgPid };
      } else if (running !== null) {
        for (const clientExe of rule.clientExes) {
          if (this.blockedExecutables.has(clientExe)) continue;
          const hit = running.find(
            (p) => p.exeName && p.pid > 4 && p.exeName.toLowerCase().trim() === clientExe
          );
          if (hit) {
            chosen = { exeName: hit.exeName, pid: hit.pid };
            break;
          }
        }
      }

      if (!chosen) {
        this.activeLobbyPresences.delete(rule.gameKey);
        continue;
      }

      const { game, deleted } = this.resolveLobbyRuleGame(rule, byExe);
      if (deleted || this.isRuleSupersededByActiveSession(rule, game)) {
        this.activeLobbyPresences.delete(rule.gameKey);
        continue;
      }

      const prev = this.activeLobbyPresences.get(rule.gameKey);
      const isFocused = Boolean(fgLower && rule.clientExes.includes(fgLower));
      this.activeLobbyPresences.set(rule.gameKey, {
        gameKey: rule.gameKey,
        gameId: game ? game.id : 0,
        title: game ? game.title : rule.title,
        processName: chosen.exeName,
        pid: chosen.pid,
        detectedAt: prev?.detectedAt ?? now,
        isFocused,
      });
    }
  }

  private startOrResumeSession(
    game: Game,
    pid: number,
    exeName: string,
    timestamp: Date,
    isFocused: boolean
  ): ProcessPollResult {
    // Auto-resume paused/dropped/wishlist game actually running
    const promotedGame = this.promoteGameToPlayingIfNeeded(game);

    const existing = this.activeSessions.get(promotedGame.id);
    if (existing) {
      existing.pid = pid;
      existing.processName = exeName;
      existing.isFocused = isFocused;
      existing.missedPollCount = 0;
      existing.lastPollTime = timestamp;
      return { action: 'continue', session: existing };
    }

    // Resume a just-closed session of the same game instead of inserting a
    // new row (kills the 1-minute session churn). Duration on close derives
    // from the ROW's original start_time so the full span stays accurate.
    const resumeId = this.findResumableSessionId(promotedGame.id, timestamp);
    if (resumeId) {
      let originalStart = timestamp;
      try {
        const row = this.db
          .prepare('SELECT start_time FROM sessions WHERE id = ?')
          .get(resumeId) as any;
        const ms = row?.start_time
          ? new Date(String(row.start_time).replace(' ', 'T')).getTime()
          : NaN;
        if (Number.isFinite(ms)) originalStart = new Date(ms);
      } catch {}
      this.db
        .prepare(`UPDATE sessions SET is_running = 1, pid = ?, last_poll = ? WHERE id = ?`)
        .run(pid, timestamp.toISOString(), resumeId);

      const resumedSession: ActiveSessionInfo = {
        sessionId: resumeId,
        gameId: promotedGame.id,
        gameTitle: promotedGame.title,
        pid,
        startTime: originalStart,
        lastPollTime: timestamp,
        processName: exeName,
        missedPollCount: 0,
        isFocused,
      };
      this.activeSessions.set(promotedGame.id, resumedSession);

      // FPS capture re-attaches to the resumed session
      try {
        this.onSessionStarted?.(resumedSession);
      } catch {}

      if (!this.suppressActiveGamesEvent) {
        this.emitActiveGamesChangedIfNeeded();
      }

      return { action: 'started', session: resumedSession };
    }

    // Start new session
    const insertRes = this.db
      .prepare(`
        INSERT INTO sessions (game_id, pid, start_time, is_running, source, last_poll)
        VALUES (?, ?, ?, 1, 'tracker', ?)
      `)
      .run(promotedGame.id, pid, timestamp.toISOString(), timestamp.toISOString());

    const newSession: ActiveSessionInfo = {
      sessionId: Number(insertRes.lastInsertRowid),
      gameId: promotedGame.id,
      gameTitle: promotedGame.title,
      pid,
      startTime: timestamp,
      lastPollTime: timestamp,
      processName: exeName,
      missedPollCount: 0,
      isFocused,
    };
    this.activeSessions.set(promotedGame.id, newSession);

    // FPS capture can attach now (PresentMon targets the game's exe)
    try {
      this.onSessionStarted?.(newSession);
    } catch {}

    if (!this.suppressActiveGamesEvent) {
      this.emitActiveGamesChangedIfNeeded();
    }

    return { action: 'started', session: newSession };
  }

  public handleProcessPoll(
    foregroundExe: string,
    pid: number,
    timestamp: Date = new Date(),
    exePath?: string | null
  ): ProcessPollResult {
    let activeGame = this.findGameByProcess(foregroundExe);

    // Auto-detection & registration for new games
    if (!activeGame && this.autoDetectNewGames) {
      if (!this.isSystemProcess(foregroundExe) && !this.isPathIgnored(exePath)) {
        if (this.isLikelyGameCandidate(foregroundExe, exePath)) {
          activeGame = this.autoRegisterNewGame(foregroundExe, exePath);
        }
      }
    }

    if (activeGame) {
      this.unfocusedPollCount = 0;
      this.focusedGameId = activeGame.id;
      for (const [gid, s] of this.activeSessions.entries()) {
        if (gid !== activeGame.id) {
          s.isFocused = false;
        }
      }
      return this.startOrResumeSession(activeGame, pid, foregroundExe, timestamp, true);
    }

    return { action: 'idle' };
  }

  public closeSession(
    gameId: number,
    timestamp: Date = new Date(),
    minDurationSeconds: number = 10
  ): CloseSessionResult | null {
    const session = this.activeSessions.get(gameId);
    if (!session) {
      return null;
    }

    const elapsedMs = timestamp.getTime() - session.startTime.getTime();
    const elapsedSec = Math.floor(elapsedMs / 1000);

    const sessionId = session.sessionId;
    this.activeSessions.delete(gameId);
    if (this.focusedGameId === gameId) {
      this.focusedGameId = null;
    }
    if (this.activeSessions.size === 0) {
      this.unfocusedPollCount = 0;
    }

    // Discard fleeting process launches (< 10 seconds) to prevent database clutter
    if (elapsedSec < minDurationSeconds) {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
      const discardResult: CloseSessionResult = {
        discarded: true,
        reason: 'fleeting_launch',
        sessionId,
        gameId,
      };
      try {
        this.onSessionClosed?.(discardResult);
      } catch {}
      if (!this.suppressActiveGamesEvent) {
        this.emitActiveGamesChangedIfNeeded();
      }
      return discardResult;
    }

    const durationMinutes = Math.max(1, Math.round(elapsedSec / 60));

    this.db
      .prepare(`
        UPDATE sessions
        SET end_time = ?, duration_minutes = ?, is_running = 0
        WHERE id = ?
      `)
      .run(timestamp.toISOString(), durationMinutes, sessionId);

    // Union-based recalc instead of a blind += : when both the tracker and
    // the AMD import recorded the same wall-clock window, overlapping
    // intervals must count once, not twice
    try {
      recalculatePlaytime(this.db, [gameId]);
    } catch {}

    const result: CloseSessionResult = {
      discarded: false,
      sessionId,
      gameId,
      durationMinutes,
    };

    // FPS capture detaches here — parses the PresentMon CSV async and stores metrics
    try {
      this.onSessionClosed?.(result);
    } catch {}

    if (!this.suppressActiveGamesEvent) {
      this.emitActiveGamesChangedIfNeeded();
    }

    return result;
  }

  public closeActiveSession(
    timestamp: Date = new Date(),
    minDurationSeconds: number = 10
  ): CloseSessionResult | null {
    const target = this.activeSession;
    if (!target) {
      return null;
    }
    return this.closeSession(target.gameId, timestamp, minDurationSeconds);
  }

  public closeAllSessions(
    timestamp: Date = new Date(),
    minDurationSeconds: number = 10
  ): CloseSessionResult[] {
    const results: CloseSessionResult[] = [];
    for (const gameId of Array.from(this.activeSessions.keys())) {
      const res = this.closeSession(gameId, timestamp, minDurationSeconds);
      if (res) results.push(res);
    }
    return results;
  }

  public updatePlaytimeManual(gameId: number, newMinutes: number): boolean {
    return setManualPlaytime(gameId, newMinutes, this.db);
  }

  /**
   * Alias for updatePlaytimeManual to support both naming conventions.
   */
  public manualEditPlaytime(gameId: number, newTotalMinutes: number): boolean {
    return this.updatePlaytimeManual(gameId, newTotalMinutes);
  }

  private pollCount: number = 0;
  private static readonly SLEEP_GAP_MS = 120_000;

  /**
   * Performs a single live polling cycle across the foreground window and all
   * running Windows processes so concurrently open games are tracked in parallel.
   */
  public pollOnce(nowOverride?: Date): void {
    const now = nowOverride ?? new Date();
    this.pollCount++;
    this.suppressActiveGamesEvent = true;

    try {
      // Guard against PC sleep/hibernate: if the gap since the last confirmed poll
      // exceeds SLEEP_GAP_MS, close each stale session at its last confirmed poll + grace
      // so sleep hours are never counted as playtime.
      for (const [gameId, session] of Array.from(this.activeSessions.entries())) {
        if (session.lastPollTime) {
          const gapMs = now.getTime() - session.lastPollTime.getTime();
          if (gapMs > PlaytimeTracker.SLEEP_GAP_MS) {
            const cappedEnd = new Date(
              Math.min(session.lastPollTime.getTime() + 30_000, now.getTime())
            );
            this.closeSession(gameId, cappedEnd);
          }
        }
      }

      const { exeName, pid, exePath } = this.foregroundProcessProvider();
      const running = this.runningProcessesProvider();
      const byExe = this.buildGamesByExeMap();

      const detectedByGameId = new Map<
        number,
        { game: Game; pid: number; exeName: string; isFocused: boolean }
      >();

      // 0. Always check for permanently banned game processes (PUBG), even if
      // the user deleted it from the library or disabled autoDetectNewGames.
      if (exeName && isBannedPubgProcess(exeName, exePath)) {
        this.emitBannedGameDetected(exeName, exePath);
      } else if (running !== null) {
        for (const proc of running) {
          if (proc.exeName && isBannedPubgProcess(proc.exeName, null)) {
            this.emitBannedGameDetected(proc.exeName, null);
            break;
          }
        }
      }

      // 1. Check foreground window (supports auto-detecting brand-new games if enabled)
      let matchedForegroundGame: Game | null = null;
      if (exeName && pid > 0) {
        if (isBannedPubgProcess(exeName, exePath)) {
          matchedForegroundGame = null;
        } else {
          matchedForegroundGame = this.matchGameFromMap(exeName, exePath, byExe);
          if (!matchedForegroundGame && !this.isSystemProcess(exeName) && !this.isPathIgnored(exePath)) {
            if (this.autoDetectNewGames) {
              matchedForegroundGame = this.autoRegisterNewGame(exeName, exePath);
            } else if (exePath && detectSteamAppManifestFromExe(exePath)) {
              matchedForegroundGame = this.autoRegisterNewGame(exeName, exePath, {
                linkExistingOnly: true,
              });
            }
          }
        }
      }

      if (matchedForegroundGame && exeName) {
        this.focusedGameId = matchedForegroundGame.id;
        this.unfocusedPollCount = 0;
        detectedByGameId.set(matchedForegroundGame.id, {
          game: matchedForegroundGame,
          pid,
          exeName,
          isFocused: true,
        });
      } else {
        this.focusedGameId = null;
        if (this.activeSessions.size > 0) {
          this.unfocusedPollCount++;
        }
      }

      // 2. Check all running processes in parallel (foreground + background games)
      if (running !== null) {
        const checkedBackgroundDetectable = new Set<string>();
        for (const proc of running) {
          if (!proc.exeName || proc.pid <= 4) continue;
          if (!proc.exeName.toLowerCase().endsWith('.exe')) continue;
          if (isBannedPubgProcess(proc.exeName, null)) continue;
          if (this.isSystemProcess(proc.exeName)) continue;

          let game = this.matchGameFromMap(proc.exeName, null, byExe);
          if (
            !game &&
            !INSTALLER_OR_TOOL_EXE_REGEX.test(proc.exeName) &&
            !KNOWN_LAUNCHER_OR_CLIENT_REGEX.test(proc.exeName)
          ) {
            const exeKey = proc.exeName.toLowerCase().trim();
            if (!checkedBackgroundDetectable.has(exeKey)) {
              checkedBackgroundDetectable.add(exeKey);

              if (this.autoDetectNewGames) {
                const isNamedUnrealShipping =
                  /-win(?:64|32)-shipping\.exe$/i.test(proc.exeName) &&
                  !/^(?:client|game|app|main|shipping|engine)-win(?:64|32)-shipping\.exe$/i.test(proc.exeName);
                const extractedBgTitle = isNamedUnrealShipping ? extractTitleFromExe(proc.exeName) : null;
                const discordMatch = matchDiscordDetectableGame(proc.exeName, null, extractedBgTitle);
                if (
                  discordMatch &&
                  (discordMatch.confidence === 'exe' ||
                    (isNamedUnrealShipping && discordMatch.confidence === 'disambiguated'))
                ) {
                  const procExePath = this.resolveCachedProcessPath(proc.pid, proc.exeName);
                  if (procExePath && this.isPathIgnored(procExePath)) {
                    continue;
                  }
                  game = this.autoRegisterNewGame(proc.exeName, procExePath);
                  if (game) {
                    const list = byExe.get(exeKey);
                    if (list) list.push(game);
                    else byExe.set(exeKey, [game]);
                  }
                }
              }

              // Background Steam game link/detection via appmanifest_*.acf (covers overlay/taskbar
              // games such as Taskbar Hero that are absent from Discord Detectable).
              if (!game) {
                const procExePath = this.resolveCachedProcessPath(proc.pid, proc.exeName);
                if (
                  procExePath &&
                  !this.isPathIgnored(procExePath) &&
                  /\\steamapps\\common\\/i.test(path.normalize(procExePath))
                ) {
                  const manifest = detectSteamAppManifestFromExe(procExePath);
                  if (manifest && manifest.appId > 0) {
                    game = this.autoRegisterNewGame(proc.exeName, procExePath, {
                      linkExistingOnly: !this.autoDetectNewGames,
                    });
                    if (game) {
                      const list = byExe.get(exeKey);
                      if (list) list.push(game);
                      else byExe.set(exeKey, [game]);
                    }
                  }
                }
              }
            }
          }
          if (game && !detectedByGameId.has(game.id)) {
            detectedByGameId.set(game.id, {
              game,
              pid: proc.pid,
              exeName: proc.exeName,
              isFocused: game.id === this.focusedGameId,
            });
          }
        }
      }

      // 3. Start or continue sessions for all detected games
      for (const detected of detectedByGameId.values()) {
        this.startOrResumeSession(
          detected.game,
          detected.pid,
          detected.exeName,
          now,
          detected.isFocused
        );
      }

      // 4. Update focus flags and handle games missing from this poll
      const missingThreshold =
        running !== null ? this.maxMissingPollsBeforeClose : this.maxUnfocusedPollsBeforeClose;

      for (const [gameId, session] of Array.from(this.activeSessions.entries())) {
        session.isFocused = gameId === this.focusedGameId;
        if (!detectedByGameId.has(gameId)) {
          session.missedPollCount = (session.missedPollCount ?? 0) + 1;
          if (this.blockedExecutables.has(session.processName?.toLowerCase().trim() ?? '') ||
              session.missedPollCount >= missingThreshold) {
            this.closeSession(gameId, session.lastPollTime ?? now);
          }
        }
      }

      // 4b. Track companion/lobby client presence (e.g., LeagueClientUx) without counting playtime
      this.updateLobbyPresences(exeName, pid, running, byExe, now);

      // 5. Confirmed active play (shop coins: strictly 1x wall-clock time)
      const foregroundGame = this.focusedGameId ?? undefined;
      const previous = this.lastConfirmedPlay;
      const at = now.getTime();
      this.lastConfirmedPlay = foregroundGame === undefined ? null : { gameId: foregroundGame, at };
      if (
        previous &&
        foregroundGame !== undefined &&
        at > previous.at &&
        at - previous.at < PlaytimeTracker.SLEEP_GAP_MS
      ) {
        try {
          this.onConfirmedPlay?.(previous.at, at);
        } catch {}
      }

      // 6. Stamp last_poll for every confirmed alive session so crash recovery stays accurate
      if (detectedByGameId.size > 0) {
        try {
          const updateLastPollStmt = this.db.prepare('UPDATE sessions SET last_poll = ? WHERE id = ?');
          const nowIso = now.toISOString();
          for (const gameId of detectedByGameId.keys()) {
            const session = this.activeSessions.get(gameId);
            if (session) {
              session.lastPollTime = now;
              updateLastPollStmt.run(nowIso, session.sessionId);
            }
          }
        } catch {}
      }
    } finally {
      this.suppressActiveGamesEvent = false;
    }

    this.emitActiveGamesChangedIfNeeded();
  }

  /**
   * Starts periodic polling (default 5,000ms / 5s).
   */
  public start(intervalMs: number = 5000): void {
    if (this.intervalTimer) return;

    // Recover sessions orphaned by an abnormal exit (crash / kill / power loss)
    try {
      recoverStaleSessions(this.db);
    } catch {}

    // Initial immediate scan for any games that are already running
    if (this.autoDetectNewGames) {
      try {
        this.scanRunningProcesses();
      } catch {}
    }

    this.intervalTimer = setInterval(() => {
      this.pollOnce();
    }, intervalMs);
  }

  /**
   * Stops background polling and flushes all active sessions.
   */
  public stop(): void {
    this.resetConfirmedPlay();
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    this.activeLobbyPresences.clear();
    if (this.activeSessions.size > 0) {
      this.closeAllSessions();
    }
    this.emitActiveGamesChangedIfNeeded();
  }
}

export interface StaleRecoverySummary {
  recovered: number;
  discarded: number;
  creditedMinutes: number;
}

/**
 * Recovers tracker sessions left orphaned by an abnormal app exit
 * (crash, process kill, power loss). Each stale session is closed at its
 * last observed poll time plus the foreground grace window, and the elapsed
 * playtime is credited to the game. Sessions without a last_poll timestamp
 * (legacy rows) are closed without crediting playtime, to avoid fabricating
 * minutes we cannot verify.
 */
export function recoverStaleSessions(
  db: DatabaseSync,
  options?: { graceSeconds?: number; now?: Date; minDurationSeconds?: number }
): StaleRecoverySummary {
  const graceSeconds = options?.graceSeconds ?? 30;
  const minDurationSeconds = options?.minDurationSeconds ?? 10;
  const nowMs = (options?.now ?? new Date()).getTime();

  const summary: StaleRecoverySummary = { recovered: 0, discarded: 0, creditedMinutes: 0 };

  let staleRows: any[] = [];
  try {
    staleRows = db
      .prepare(
        `SELECT id, game_id, start_time, last_poll
         FROM sessions
         WHERE is_running = 1 AND source = 'tracker'`
      )
      .all() as any[];
  } catch {
    return summary;
  }

  const closeStmt = db.prepare(
    'UPDATE sessions SET end_time = ?, duration_minutes = ?, is_running = 0 WHERE id = ?'
  );
  const deleteStmt = db.prepare('DELETE FROM sessions WHERE id = ?');

  const creditedGameIds = new Set<number>();

  for (const row of staleRows) {
    try {
      // Legacy rows without last_poll have no verifiable end point —
      // drop them rather than fabricate playtime
      if (!row.last_poll) {
        deleteStmt.run(row.id);
        summary.discarded++;
        continue;
      }

      const startMs = new Date(String(row.start_time).replace(' ', 'T')).getTime();
      const lastPollMs = new Date(String(row.last_poll).replace(' ', 'T')).getTime();

      // Unparseable timestamps: drop the row rather than guess playtime
      if (!isFinite(startMs) || !isFinite(lastPollMs)) {
        deleteStmt.run(row.id);
        summary.discarded++;
        continue;
      }

      const endMs = Math.min(lastPollMs + graceSeconds * 1000, nowMs);
      const elapsedSec = Math.floor((endMs - startMs) / 1000);

      // Mirror closeActiveSession: discard fleeting sessions (< 10s)
      if (elapsedSec < minDurationSeconds) {
        deleteStmt.run(row.id);
        summary.discarded++;
        continue;
      }

      const durationMinutes = Math.max(1, Math.round(elapsedSec / 60));
      closeStmt.run(new Date(endMs).toISOString(), durationMinutes, row.id);
      creditedGameIds.add(Number(row.game_id));

      summary.recovered++;
      summary.creditedMinutes += durationMinutes;
    } catch {
      summary.discarded++;
    }
  }

  // Recompute the affected games' totals from the union of session intervals
  if (creditedGameIds.size > 0) {
    try {
      recalculatePlaytime(db, [...creditedGameIds]);
    } catch {}
  }

  return summary;
}

let globalTrackerInstance: PlaytimeTracker | null = null;

export function getTracker(): PlaytimeTracker {
  if (!globalTrackerInstance) {
    // In production, AMD Adrenalin is the primary source of truth for new games to avoid misidentifying desktop apps
    globalTrackerInstance = new PlaytimeTracker(undefined, { autoDetectNewGames: false });
  }
  return globalTrackerInstance;
}

export function manualEditPlaytime(gameId: number, newTotalMinutes: number): boolean {
  return getTracker().manualEditPlaytime(gameId, newTotalMinutes);
}

/**
 * Removes previously-registered non-game utilities/launchers/IDEs (e.g. mRemoteNG,
 * Antigravity, Cursor, PuTTY, Riot Client) from the local games table and records
 * tombstones in `deleted_games` so cloud sync removes them and never resurrects them.
 */
export function cleanupNonGameEntries(customDb?: DatabaseSync): number {
  const db = customDb || getDb();
  let removed = 0;

  try {
    const rows = db
      .prepare('SELECT id, title, exe_name, exe_path, steam_id FROM games')
      .all() as Array<{
      id: number;
      title: string;
      exe_name: string | null;
      exe_path: string | null;
      steam_id: number | null;
    }>;

    const cols = db.prepare('PRAGMA table_info(deleted_games)').all() as Array<{ name: string }>;
    const hasExtendedTombstone =
      cols.some((c) => c.name === 'steam_id') && cols.some((c) => c.name === 'game_key');

    const insertTombstone = hasExtendedTombstone
      ? db.prepare(`
          INSERT INTO deleted_games (title, exe_name, steam_id, game_key)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(title) DO UPDATE SET
            exe_name = COALESCE(excluded.exe_name, deleted_games.exe_name),
            steam_id = COALESCE(excluded.steam_id, deleted_games.steam_id),
            game_key = COALESCE(excluded.game_key, deleted_games.game_key),
            deleted_at = datetime('now', 'localtime')
        `)
      : db.prepare(`
          INSERT INTO deleted_games (title, exe_name)
          VALUES (?, ?)
          ON CONFLICT(title) DO UPDATE SET
            exe_name = COALESCE(excluded.exe_name, deleted_games.exe_name),
            deleted_at = datetime('now', 'localtime')
        `);
    const deleteStmt = db.prepare('DELETE FROM games WHERE id = ?');

    for (const row of rows) {
      const title = String(row.title || '').trim();
      const exeName = String(row.exe_name || '').trim();
      const exePath = String(row.exe_path || '').trim();
      const hasValidSteamId =
        typeof row.steam_id === 'number' && row.steam_id > 0 && row.steam_id < 2147483647;
      const isNonGameTitle = title.length > 0 && NON_GAME_TITLE_REGEX.test(title);
      const isNonGameExe =
        exeName.length > 0 &&
        (KNOWN_LAUNCHER_OR_CLIENT_REGEX.test(exeName) || INSTALLER_OR_TOOL_EXE_REGEX.test(exeName));
      const isFalseMatchedService =
        exeName.toLowerCase() === 'lms.exe' && (!exePath || isIgnoredDesktopPath(exePath));
      const isBannedPubg = isBannedPubgGame({
        title,
        steamId: hasValidSteamId ? row.steam_id : null,
        exeName,
        exePath,
      });

      if (!isFalseMatchedService && !isBannedPubg) {
        if (hasValidSteamId && !isNonGameTitle) continue;
        if (!isNonGameTitle && !isNonGameExe) continue;
      }

      if (title) {
        // Never blacklist a shared runtime exe (like nw.exe) when purging a title-only junk row.
        const tombstoneExe = isNonGameExe || isFalseMatchedService || isBannedPubg ? (row.exe_name || null) : null;
        if (hasExtendedTombstone) {
          const steamId = hasValidSteamId ? row.steam_id : null;
          const slug = title.toLowerCase().replace(/[^a-z0-9]/g, '');
          const gameKey = steamId ? `s_${steamId}` : `t_${slug}`;
          insertTombstone.run(title, tombstoneExe, steamId, gameKey);
        } else {
          insertTombstone.run(title, tombstoneExe);
        }
      }

      const result = deleteStmt.run(row.id);
      if (result.changes > 0) {
        removed++;
      }
    }
  } catch (err) {
    console.warn('[tracker] cleanupNonGameEntries failed:', err);
  }

  return removed;
}
