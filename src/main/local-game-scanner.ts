import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import {
  createGame,
  getDb,
  setManualPlaytime,
  updateGame,
} from './db.ts';
import { canImportDeviceHistory } from './account-library.ts';
import { autoEnrichAllGameCovers, detectSteamAppIdCached } from './covers.ts';
import {
  findDiscordDetectableBySteamId,
  findDiscordDetectableByTitle,
  matchDiscordDetectableGame,
} from './discord-detectable.ts';
import { DEFAULT_AMD_DB_PATH, extractTitleFromExe } from './importer.ts';
import { FOLDER_ALIASES } from './media.ts';
import {
  getDocumentsDir,
  inspectFolderEvidence,
  IGNORED_VENDOR_DIRS,
  isIgnoredCacheSubdir,
  listDirectories,
  resolveUnrealSaveSubdirIfCleaner,
} from './save-manager.ts';
import { inspectSaveProgressForTarget } from './save-playtime-reader.ts';
import { canonicalNonSteamGameKey, findNonSteamIdentityByTitle } from '../shared/game-identity.ts';
import { isBannedPubgGame } from '../shared/banned-games.ts';
import {
  INSTALLER_OR_TOOL_EXE_REGEX,
  KNOWN_LAUNCHER_OR_CLIENT_REGEX,
  NON_GAME_TITLE_REGEX,
  hasElectronOrDesktopAppFingerprint,
  isIgnoredDesktopPath,
  isLikelyGame,
} from './tracker.ts';
import type { Game, LocalGameScanSource, LocalGameScanSummary } from '../shared/types.js';

const execFileAsync = promisify(execFile);

export interface ScannedGameCandidate {
  title: string;
  exeName?: string | null;
  exePath?: string | null;
  savePath?: string | null;
  savePaths?: string[];
  uninstalled?: boolean;
  steamId?: number | null;
  playtimeMinutes: number;
  playtimeSource?: 'steam' | 'gog' | 'amd' | 'save' | null;
  saveDetected?: boolean;
  achievementsUnlocked?: number;
  achievementsTotal?: number | null;
  completionHint?: boolean;
  suggestedStatus?: 'playing' | 'paused' | 'completed';
  lastPlayedAt?: string | null;
  lastPlayedPriority?: number;
  sources: LocalGameScanSource[];
}

function toLocalIsoTimestamp(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  const year = d.getFullYear();
  if (isNaN(d.getTime()) || year < 2000 || year > 2100) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function normalizeTimestampToLocalIso(raw?: string | number | null): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return toLocalIsoTimestamp(ms);
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (n <= 0) return null;
    return toLocalIsoTimestamp(n > 1e12 ? n : n * 1000);
  }
  const parsed = Date.parse(s.includes('T') ? s : s.replace(' ', 'T'));
  return Number.isFinite(parsed) ? toLocalIsoTimestamp(parsed) : null;
}

function getPathMtimeIso(targetPath?: string | null, fallbackDir?: string | null): string | null {
  for (const p of [targetPath, fallbackDir]) {
    if (!p) continue;
    try {
      if (fs.existsSync(p)) {
        const mtime = fs.statSync(p).mtimeMs;
        const iso = toLocalIsoTimestamp(mtime);
        if (iso) return iso;
      }
    } catch {}
  }
  return null;
}

export interface SaveScanRootsOptions {
  roamingDir?: string;
  localDir?: string;
  localLowDir?: string;
  documentsDir?: string;
  savedGamesDir?: string;
  programDataDir?: string;
  publicDocsDir?: string;
  oneDriveDocsDir?: string;
}

export interface LocalGameScanOptions {
  targetDb?: DatabaseSync;
  steamRoot?: string | null;
  steamUserdataDir?: string | null;
  epicManifestsDir?: string | null;
  gogDbPath?: string | null;
  riotInstallsPath?: string | null;
  xboxDirs?: string[];
  amdDbPath?: string | null;
  includeWindowsGameConfigStore?: boolean;
  windowsExeCandidates?: string[];
  includeSaveFolders?: boolean;
  saveScanRoots?: SaveScanRootsOptions;
  inspectSaveProgress?: boolean;
  enrichCovers?: boolean;
}

const MAX_VALID_STEAM_APP_ID = 2147483647; // INT32_MAX placeholder

function normalizeValidSteamId(raw?: number | null): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw < MAX_VALID_STEAM_APP_ID
    ? raw
    : null;
}

const SKIP_STEAM_APP_IDS = new Set<number>([
  480,     // Spacewar
  228980,  // Steamworks Common Redistributables
  250820,  // SteamVR
  218,     // Source SDK Base 2007
  1070560, // Steam Linux Runtime - Soldier
  1391110, // Steam Linux Runtime - Sniper
  1493710, // Proton Experimental
  1628350, // Steam Linux Runtime - Scout
  1826330, // Proton EasyAntiCheat Runtime
]);

const SKIP_STEAM_TITLE_REGEX = /^(?:steamworks\s+common|proton\s|steam\s+linux\s+runtime|steamvr\b|source\s+sdk)/i;

function isSkippedSteamCandidate(title?: string | null, steamId?: number | null): boolean {
  const validId = normalizeValidSteamId(steamId);
  if (validId !== null && SKIP_STEAM_APP_IDS.has(validId)) return true;
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) return false;
  return /^spacewar$/i.test(cleanTitle) || SKIP_STEAM_TITLE_REGEX.test(cleanTitle);
}

export function normalizeTitleKey(title: string): string {
  return String(title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeUnicodeTitleKey(title: string): string {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeRomanNumerals(title: string): string {
  return String(title || '')
    .replace(/\bVIII\b/gi, '8')
    .replace(/\bVII\b/gi, '7')
    .replace(/\bVI\b/gi, '6')
    .replace(/\bIV\b/gi, '4')
    .replace(/\bIII\b/gi, '3')
    .replace(/\bII\b/gi, '2')
    .replace(/\bIX\b/gi, '9')
    .replace(/\bPart\s+I\b/gi, 'Part 1');
}

const EDITION_SUFFIX_REGEX =
  /(?:\s*[-–—:_]\s*|\s+)(?:tarnished\s+edition|retail|demo|open\s+beta|closed\s+beta|beta|playtest|shortcut|goty|game\s+of\s+the\s+year(?:\s+edition)?|digital\s+deluxe(?:\s+edition)?|deluxe(?:\s+edition)?|ultimate(?:\s+edition)?|definitive(?:\s+edition)?|complete(?:\s+edition)?|enhanced(?:\s+edition)?|anniversary(?:\s+edition)?|special(?:\s+edition)?|gold(?:\s+edition)?|legendary(?:\s+edition)?|royal(?:\s+edition)?|standard(?:\s+edition)?|launch(?:\s+edition)?|pc(?:\s+edition)?|collector'?s?(?:\s+edition)?|director'?s?\s+cut|remastered|hd|vi[eệ]t\s*h[oó]a|full\s*crack|crack|repack|portable)\s*$/i;

function extractCleanBaseTitle(title: string): string {
  let clean = String(title || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[™®©]/g, '')
    .trim();
  for (let i = 0; i < 4; i++) {
    const next = clean.replace(EDITION_SUFFIX_REGEX, '').trim();
    if (next === clean) break;
    clean = next;
  }
  return clean;
}

export function normalizeBaseTitleKey(title: string): string {
  return normalizeTitleKey(extractCleanBaseTitle(title));
}

const SCANNER_TITLE_EQUIVALENT_GROUPS: ReadonlyArray<readonly string[]> = [
  [
    'Grand Theft Auto V',
    'Grand Theft Auto 5',
    'GTA V',
    'GTA 5',
    'GTAV',
    'GTA5',
    'GTA5_Enhanced',
    'GTAV Enhanced',
    'GTA V Enhanced',
    'Grand Theft Auto V Enhanced',
  ],
  [
    'Metro 2033 Redux',
    'Metro 2033',
    'metro',
  ],
];

const SCANNER_TITLE_EQUIVALENCE_MAP = new Map<string, ReadonlyArray<readonly string[]>>();
for (const group of SCANNER_TITLE_EQUIVALENT_GROUPS) {
  for (const variant of group) {
    for (const candidate of [variant, extractCleanBaseTitle(variant)]) {
      if (!candidate) continue;
      for (const k of [
        normalizeTitleKey(candidate),
        normalizeUnicodeTitleKey(candidate),
        normalizeTitleKey(normalizeRomanNumerals(candidate)),
        normalizeUnicodeTitleKey(normalizeRomanNumerals(candidate)),
      ]) {
        if (!k) continue;
        const existingGroups = SCANNER_TITLE_EQUIVALENCE_MAP.get(k);
        if (!existingGroups) {
          SCANNER_TITLE_EQUIVALENCE_MAP.set(k, [group]);
        } else if (!existingGroups.includes(group)) {
          SCANNER_TITLE_EQUIVALENCE_MAP.set(k, [...existingGroups, group]);
        }
      }
    }
  }
}

function collectTitleMatchKeys(title: string): string[] {
  const keys = new Set<string>();
  const add = (val: string) => {
    const k1 = normalizeTitleKey(val);
    const k2 = normalizeUnicodeTitleKey(val);
    const k3 = normalizeTitleKey(normalizeRomanNumerals(val));
    const k4 = normalizeUnicodeTitleKey(normalizeRomanNumerals(val));
    for (const k of [k1, k2, k3, k4]) {
      if (k) keys.add(k);
    }
  };
  const raw = String(title || '').trim();
  if (!raw) return [];
  add(raw);
  const base = extractCleanBaseTitle(raw);
  if (base) add(base);
  const alias = FOLDER_ALIASES[raw.toLowerCase()];
  if (alias) {
    add(alias);
    add(extractCleanBaseTitle(alias));
  }
  for (const k of Array.from(keys)) {
    const groups = SCANNER_TITLE_EQUIVALENCE_MAP.get(k);
    if (!groups) continue;
    for (const group of groups) {
      for (const eqTitle of group) {
        add(eqTitle);
      }
    }
  }
  return Array.from(keys);
}

const SEQUEL_TOKEN_START_REGEX = /^(?:\d+|ii|iii|iv|v|vi|vii|viii|ix|x|part|chapter|episode|ep)\b/i;

function isNonSequelPrefixMatch(shorterTitle: string, longerTitle: string): boolean {
  const shortClean = extractCleanBaseTitle(shorterTitle);
  const longClean = extractCleanBaseTitle(longerTitle);
  const shortNorm = normalizeUnicodeTitleKey(normalizeRomanNumerals(shortClean));
  const longNorm = normalizeUnicodeTitleKey(normalizeRomanNumerals(longClean));
  if (shortNorm.length < 5 || longNorm.length <= shortNorm.length) return false;
  if (!longNorm.startsWith(shortNorm)) return false;

  const eqGroups = SCANNER_TITLE_EQUIVALENCE_MAP.get(shortNorm);
  if (eqGroups) {
    const sameGroup = eqGroups.some((group) =>
      group.some((v) => {
        const vk = normalizeUnicodeTitleKey(normalizeRomanNumerals(extractCleanBaseTitle(v)));
        return vk === longNorm;
      })
    );
    if (!sameGroup) return false;
  }

  // Locate where the prefix ends in the token-separated title to inspect the first trailing word
  const shortWords = shortClean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const longNormalizedRaw = longClean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

  let cursor = 0;
  for (const w of shortWords) {
    const idx = longNormalizedRaw.indexOf(w, cursor);
    if (idx === -1) {
      // Fallback on stripped suffix check if word boundaries differed
      const suffix = longNorm.slice(shortNorm.length);
      return !SEQUEL_TOKEN_START_REGEX.test(suffix);
    }
    cursor = idx + w.length;
  }
  const remainder = longNormalizedRaw.slice(cursor).replace(/^[\s:–—\-.,/]+/, '').trim();
  if (!remainder) return true;
  return !SEQUEL_TOKEN_START_REGEX.test(remainder);
}

const SYSTEM_MEDIA_APP_REGEX =
  /^(?:windows\s+media\s+player|media\s+player|movies\s*&\s*tv|windows\s+terminal|powershell|command\s+prompt|vlc\s+media\s+player|potplayer|mpc-hc|obs\s+studio|streamlabs|microsoft\s+(?:word|excel|powerpoint|outlook|onenote|teams|office))$/i;
const SYSTEM_MEDIA_EXE_REGEX =
  /^(?:wmplayer|mpc-hc64?|potplayer(?:mini)?64?|vlc|obs64|obs32|windowsterminal|powershell|pwsh|cmd|explorer|notepad|mspaint|calc|winword|excel|powerpnt|outlook|onenote|ms-teams)\.exe$/i;

function isUtilityExeOrTitle(title: string, exePath?: string | null): boolean {
  const cleanTitle = (title || '').trim();
  const lowerTitle = cleanTitle.toLowerCase();
  const lowerExe = (exePath || '').toLowerCase();
  const exeBase = exePath ? path.basename(exePath) : '';

  if (
    !cleanTitle ||
    isBannedPubgGame({ title: cleanTitle, exeName: exeBase, exePath }) ||
    NON_GAME_TITLE_REGEX.test(cleanTitle) ||
    SYSTEM_MEDIA_APP_REGEX.test(cleanTitle) ||
    lowerTitle.includes('codex_retention_probe') ||
    lowerTitle.includes('crash handler') ||
    lowerTitle.includes('streaming_client') ||
    lowerTitle.includes('remote play client') ||
    lowerTitle.includes('discord system helper')
  ) {
    return true;
  }

  if (
    exeBase &&
    (KNOWN_LAUNCHER_OR_CLIENT_REGEX.test(exeBase) ||
      INSTALLER_OR_TOOL_EXE_REGEX.test(exeBase) ||
      SYSTEM_MEDIA_EXE_REGEX.test(exeBase))
  ) {
    return true;
  }

  if (lowerExe.includes(':\\windows\\')) {
    return true;
  }

  if (exePath && (isIgnoredDesktopPath(exePath) || hasElectronOrDesktopAppFingerprint(exePath))) {
    return true;
  }

  if (
    lowerExe.includes('crashhandler') ||
    lowerExe.includes('amdrssrc') ||
    lowerExe.includes('riotclient') ||
    lowerExe.includes('streaming_client')
  ) {
    return true;
  }

  return false;
}

/**
 * Parses Valve KeyValues (VDF / ACF) text into a nested plain object.
 * Keys are stored in lowercase at each level for case-insensitive lookup.
 */
export function parseVdfText(content: string): Record<string, any> {
  const root: Record<string, any> = {};
  const stack: Array<Record<string, any>> = [root];
  let i = 0;
  const len = content.length;

  const skipWhitespaceAndComments = () => {
    while (i < len) {
      const ch = content[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        i++;
      } else if (ch === '/' && content[i + 1] === '/') {
        while (i < len && content[i] !== '\n') i++;
      } else {
        break;
      }
    }
  };

  const readToken = (): string | null => {
    skipWhitespaceAndComments();
    if (i >= len) return null;
    const ch = content[i];
    if (ch === '{' || ch === '}') {
      i++;
      return ch;
    }
    if (ch === '"') {
      i++;
      let out = '';
      while (i < len) {
        const c = content[i++];
        if (c === '\\' && i < len) {
          const next = content[i++];
          if (next === 'n') out += '\n';
          else if (next === 't') out += '\t';
          else out += next;
        } else if (c === '"') {
          break;
        } else {
          out += c;
        }
      }
      return out;
    }
    let out = '';
    while (i < len) {
      const c = content[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '{' || c === '}') {
        break;
      }
      out += c;
      i++;
    }
    return out;
  };

  let pendingKey: string | null = null;
  while (i < len) {
    const token = readToken();
    if (token === null) break;
    if (token === '{') {
      const child: Record<string, any> = {};
      if (pendingKey !== null) {
        const parent = stack[stack.length - 1];
        parent[pendingKey.toLowerCase()] = child;
        pendingKey = null;
      }
      stack.push(child);
    } else if (token === '}') {
      if (stack.length > 1) stack.pop();
      pendingKey = null;
    } else if (pendingKey === null) {
      pendingKey = token;
    } else {
      const current = stack[stack.length - 1];
      current[pendingKey.toLowerCase()] = token;
      pendingKey = null;
    }
  }

  return root;
}

async function queryWindowsRegistryValue(keyPath: string, valueName: string): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  try {
    const { stdout } = await execFileAsync(
      'reg.exe',
      ['query', keyPath, '/v', valueName],
      { timeout: 1500, windowsHide: true }
    );
    const lines = String(stdout || '').split(/\r?\n/);
    for (const line of lines) {
      const match = line.match(/^\s*\S+\s+REG_\w+\s+(.+?)\s*$/i);
      if (match && match[1]) {
        return match[1].trim();
      }
    }
  } catch {}
  return null;
}

export async function resolveSteamRoot(overrideRoot?: string | null): Promise<string | null> {
  if (overrideRoot !== undefined) {
    return overrideRoot && fs.existsSync(overrideRoot) ? overrideRoot : null;
  }

  const regCandidates = [
    await queryWindowsRegistryValue('HKCU\\Software\\Valve\\Steam', 'SteamPath'),
    await queryWindowsRegistryValue('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'),
    await queryWindowsRegistryValue('HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath'),
  ];
  for (const candidate of regCandidates) {
    if (candidate) {
      const normalized = path.normalize(candidate);
      if (fs.existsSync(normalized)) return normalized;
    }
  }

  const fallbackRoots = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Steam'),
  ];
  for (const candidate of fallbackRoots) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function findBestGameExecutable(installPath: string, gameTitle: string): string | null {
  if (!installPath || !fs.existsSync(installPath)) return null;

  const titleTokens = normalizeTitleKey(gameTitle);
  const candidates: Array<{ exePath: string; score: number; size: number }> = [];

  const scanDir = (dir: string, depth: number) => {
    if (depth > 2 || candidates.length >= 40) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const ent of entries) {
      if (candidates.length >= 40) break;
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (/^(?:_commonredist|redist|directx|dotnet|vcredist|easyanticheat|battleye|support|docs|soundtrack|artbook|extras)$/i.test(ent.name)) {
          continue;
        }
        scanDir(fullPath, depth + 1);
        continue;
      }
      if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.exe')) continue;
      if (INSTALLER_OR_TOOL_EXE_REGEX.test(ent.name) || KNOWN_LAUNCHER_OR_CLIENT_REGEX.test(ent.name)) continue;
      const lowerEnt = ent.name.toLowerCase();
      if (lowerEnt === 'browser.exe' || lowerEnt === 'coccoc.exe') continue;
      if (/(?:crash|report|redist|dxweb|unins|launcher|config|settings|editor|dedicatedserver|server)/i.test(ent.name)) {
        continue;
      }

      let size = 0;
      try {
        size = fs.statSync(fullPath).size;
      } catch {}
      const baseNorm = normalizeTitleKey(ent.name.replace(/\.exe$/i, ''));
      let score = depth === 0 ? 30 : depth === 1 ? 15 : 5;
      if (ent.name.toLowerCase().endsWith('-win64-shipping.exe')) score += 40;
      if (titleTokens && baseNorm && (baseNorm.includes(titleTokens) || titleTokens.includes(baseNorm))) {
        score += 50;
      }
      candidates.push({ exePath: fullPath, score, size });
    }
  };

  scanDir(installPath, 0);
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.score - a.score || b.size - a.size);
  return candidates[0].exePath;
}

function readSteamLocalPlaytimeMap(
  steamRoot: string,
  overrideUserdataDir?: string | null
): Map<number, { minutes: number; lastPlayedAt: string | null }> {
  const playtimeMap = new Map<number, { minutes: number; lastPlayedAt: string | null }>();
  const userdataDir = overrideUserdataDir !== undefined
    ? overrideUserdataDir
    : path.join(steamRoot, 'userdata');
  if (!userdataDir || !fs.existsSync(userdataDir)) return playtimeMap;

  let userDirs: fs.Dirent[] = [];
  try {
    userDirs = fs.readdirSync(userdataDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return playtimeMap;
  }

  let latestConfigPath: string | null = null;
  let latestMtime = -1;
  for (const dir of userDirs) {
    const candidate = path.join(userdataDir, dir.name, 'config', 'localconfig.vdf');
    try {
      if (!fs.existsSync(candidate)) continue;
      const mtime = fs.statSync(candidate).mtimeMs;
      if (mtime > latestMtime) {
        latestMtime = mtime;
        latestConfigPath = candidate;
      }
    } catch {}
  }

  if (!latestConfigPath) return playtimeMap;

  try {
    const raw = fs.readFileSync(latestConfigPath, 'utf8');
    const parsed = parseVdfText(raw);
    const apps = parsed?.userlocalconfigstore?.software?.valve?.steam?.apps;
    if (apps && typeof apps === 'object') {
      for (const [appIdStr, info] of Object.entries(apps)) {
        const appId = parseInt(appIdStr, 10);
        if (!Number.isFinite(appId) || appId <= 0 || !info || typeof info !== 'object') continue;
        const mins = parseInt(String((info as any).playtime ?? '0'), 10);
        const lastPlayedSec = parseInt(String((info as any).lastplayed ?? '0'), 10);
        const lastPlayedAt = Number.isFinite(lastPlayedSec) && lastPlayedSec > 0
          ? toLocalIsoTimestamp(lastPlayedSec * 1000)
          : null;
        if ((Number.isFinite(mins) && mins > 0) || lastPlayedAt) {
          playtimeMap.set(appId, {
            minutes: Number.isFinite(mins) && mins > 0 ? mins : 0,
            lastPlayedAt,
          });
        }
      }
    }
  } catch {}

  return playtimeMap;
}

/**
 * Scans locally installed Steam games (libraryfolders.vdf + appmanifest_*.acf)
 * and reads local playtime minutes from Steam's localconfig.vdf when available.
 */
export async function scanSteamGames(options: LocalGameScanOptions = {}): Promise<ScannedGameCandidate[]> {
  const steamRoot = await resolveSteamRoot(options.steamRoot);
  if (!steamRoot) return [];

  const libraryPaths = new Set<string>([path.normalize(steamRoot)]);
  const libVdfPath = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
  if (fs.existsSync(libVdfPath)) {
    try {
      const parsed = parseVdfText(fs.readFileSync(libVdfPath, 'utf8'));
      const folders = parsed?.libraryfolders || {};
      for (const value of Object.values(folders)) {
        if (value && typeof value === 'object' && typeof (value as any).path === 'string') {
          libraryPaths.add(path.normalize((value as any).path));
        } else if (typeof value === 'string' && /^[a-zA-Z]:[\\/]/.test(value)) {
          libraryPaths.add(path.normalize(value));
        }
      }
    } catch {}
  }

  const playtimeMap = readSteamLocalPlaytimeMap(steamRoot, options.steamUserdataDir);
  const results: ScannedGameCandidate[] = [];

  for (const libPath of libraryPaths) {
    const steamAppsDir = path.join(libPath, 'steamapps');
    if (!fs.existsSync(steamAppsDir)) continue;

    let files: string[] = [];
    try {
      files = fs.readdirSync(steamAppsDir).filter((f) => /^appmanifest_\d+\.acf$/i.test(f));
    } catch {
      continue;
    }

    for (const file of files) {
      try {
        const parsed = parseVdfText(fs.readFileSync(path.join(steamAppsDir, file), 'utf8'));
        const appState = parsed?.appstate;
        if (!appState || typeof appState !== 'object') continue;

        const steamId = normalizeValidSteamId(parseInt(String(appState.appid || ''), 10));
        const title = String(appState.name || '').trim();
        const installDir = String(appState.installdir || '').trim();
        if (!steamId || !title || !installDir) continue;
        if (isSkippedSteamCandidate(title, steamId)) continue;

        const installPath = path.join(steamAppsDir, 'common', installDir);
        if (!fs.existsSync(installPath)) continue;

        const exePath = findBestGameExecutable(installPath, title);
        const exeName = exePath ? path.basename(exePath) : null;
        if (isUtilityExeOrTitle(title, exePath)) continue;

        const localInfo = playtimeMap.get(steamId);
        const lastUpdatedSec = parseInt(String(appState.lastupdated ?? '0'), 10);
        const acfUpdatedAt = Number.isFinite(lastUpdatedSec) && lastUpdatedSec > 0
          ? toLocalIsoTimestamp(lastUpdatedSec * 1000)
          : null;
        const lastPlayedAt = localInfo?.lastPlayedAt || acfUpdatedAt || getPathMtimeIso(exePath, installPath);

        const mins = localInfo?.minutes || 0;
        results.push({
          title,
          exeName,
          exePath,
          steamId,
          playtimeMinutes: mins,
          playtimeSource: mins > 0 ? 'steam' : null,
          lastPlayedAt,
          lastPlayedPriority: localInfo?.lastPlayedAt ? 2 : 1,
          sources: ['steam'],
        });
      } catch {}
    }
  }

  return results;
}

/**
 * Scans Epic Games Launcher manifests (*.item).
 */
export function scanEpicGames(options: LocalGameScanOptions = {}): ScannedGameCandidate[] {
  const manifestsDir = options.epicManifestsDir !== undefined
    ? options.epicManifestsDir
    : path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  if (!manifestsDir || !fs.existsSync(manifestsDir)) return [];

  let files: string[] = [];
  try {
    files = fs.readdirSync(manifestsDir).filter((f) => f.toLowerCase().endsWith('.item'));
  } catch {
    return [];
  }

  const results: ScannedGameCandidate[] = [];
  for (const file of files) {
    try {
      const item = JSON.parse(fs.readFileSync(path.join(manifestsDir, file), 'utf8'));
      if (!item || item.bIsIncompleteInstall) continue;
      const appName = String(item.AppName || '').trim();
      if (appName.startsWith('UE_')) continue;

      const title = String(item.DisplayName || '').trim();
      const installLocation = String(item.InstallLocation || '').trim();
      if (!title || !installLocation || !fs.existsSync(installLocation)) continue;

      const launchRel = String(item.LaunchExecutable || '').trim();
      const candidateExe = launchRel ? path.join(installLocation, launchRel) : null;
      const exePath = candidateExe && fs.existsSync(candidateExe)
        ? candidateExe
        : findBestGameExecutable(installLocation, title);
      const exeName = exePath ? path.basename(exePath) : null;

      if (isUtilityExeOrTitle(title, exePath)) continue;

      results.push({
        title,
        exeName,
        exePath,
        steamId: null,
        playtimeMinutes: 0,
        lastPlayedAt: getPathMtimeIso(exePath, installLocation),
        lastPlayedPriority: 1,
        sources: ['epic'],
      });
    } catch {}
  }

  return results;
}

/**
 * Scans GOG Galaxy local database (galaxy-2.0.db) for installed games & playtime.
 */
export function scanGogGames(options: LocalGameScanOptions = {}): ScannedGameCandidate[] {
  const gogDbPath = options.gogDbPath !== undefined
    ? options.gogDbPath
    : path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'GOG.com', 'Galaxy', 'storage', 'galaxy-2.0.db');
  if (!gogDbPath || !fs.existsSync(gogDbPath)) return [];

  let gogDb: DatabaseSync | null = null;
  try {
    gogDb = new DatabaseSync(gogDbPath, { readOnly: true });

    let installed: Array<{ productId: number; installationPath: string }> = [];
    try {
      installed = gogDb.prepare('SELECT productId, installationPath FROM InstalledBaseProducts').all() as any[];
    } catch {
      installed = [];
    }
    if (installed.length === 0) return [];

    const titleByProductId = new Map<number, string>();
    try {
      const rows = gogDb.prepare('SELECT productId, title FROM LimitedDetails').all() as any[];
      for (const r of rows) {
        if (r?.productId && r?.title) titleByProductId.set(Number(r.productId), String(r.title).trim());
      }
    } catch {}

    const exeByProductId = new Map<number, string>();
    try {
      const rows = gogDb.prepare(`
        SELECT pt.gameReleaseKey AS releaseKey, ptlp.executablePath AS exePath
        FROM PlayTasks pt
        JOIN PlayTaskLaunchParameters ptlp ON ptlp.playTaskId = pt.id
        WHERE pt.isPrimary = 1
      `).all() as any[];
      for (const r of rows) {
        const match = String(r?.releaseKey || '').match(/(\d+)$/);
        if (match && r?.exePath) {
          exeByProductId.set(Number(match[1]), String(r.exePath));
        }
      }
    } catch {}

    const minutesByProductId = new Map<number, { minutes: number; lastPlayedAt: string | null }>();
    try {
      const rows = gogDb.prepare('SELECT * FROM GameTimes').all() as any[];
      for (const r of rows) {
        const match = String(r?.releaseKey || '').match(/(\d+)$/);
        if (!match) continue;
        const pid = Number(match[1]);
        const mins = Math.max(0, Math.round(Number(r?.minutesInGame) || 0));
        const lp = normalizeTimestampToLocalIso(r?.lastPlayedDate ?? r?.lastPlayed ?? null);
        const prev = minutesByProductId.get(pid);
        if (mins > 0 || lp) {
          minutesByProductId.set(pid, {
            minutes: Math.max(prev?.minutes || 0, mins),
            lastPlayedAt: lp || prev?.lastPlayedAt || null,
          });
        }
      }
    } catch {}

    const results: ScannedGameCandidate[] = [];
    for (const row of installed) {
      const productId = Number(row.productId);
      const installPath = String(row.installationPath || '').trim();
      if (!installPath || !fs.existsSync(installPath)) continue;

      const rawExe = exeByProductId.get(productId);
      const candidateExe = rawExe
        ? (path.isAbsolute(rawExe) ? rawExe : path.join(installPath, rawExe))
        : null;
      let title = titleByProductId.get(productId) || path.basename(installPath);
      const exePath = candidateExe && fs.existsSync(candidateExe)
        ? candidateExe
        : findBestGameExecutable(installPath, title);
      if (!titleByProductId.has(productId) && exePath) {
        title = extractTitleFromExe(exePath);
      }
      if (!title || isUtilityExeOrTitle(title, exePath)) continue;

      const gt = minutesByProductId.get(productId);
      const mins = gt?.minutes || 0;
      results.push({
        title,
        exeName: exePath ? path.basename(exePath) : null,
        exePath,
        steamId: null,
        playtimeMinutes: mins,
        playtimeSource: mins > 0 ? 'gog' : null,
        lastPlayedAt: gt?.lastPlayedAt || getPathMtimeIso(exePath, installPath),
        lastPlayedPriority: gt?.lastPlayedAt ? 2 : 1,
        sources: ['gog'],
      });
    }

    return results;
  } catch {
    return [];
  } finally {
    if (gogDb) {
      try { gogDb.close(); } catch {}
    }
  }
}

/**
 * Scans Riot Games installations from RiotClientInstalls.json.
 */
export function scanRiotGames(options: LocalGameScanOptions = {}): ScannedGameCandidate[] {
  const installsPath = options.riotInstallsPath !== undefined
    ? options.riotInstallsPath
    : path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Riot Games', 'RiotClientInstalls.json');
  if (!installsPath || !fs.existsSync(installsPath)) return [];

  try {
    const parsed = JSON.parse(fs.readFileSync(installsPath, 'utf8'));
    const associated = parsed?.associated_client;
    if (!associated || typeof associated !== 'object') return [];

    const results: ScannedGameCandidate[] = [];
    for (const rawTarget of Object.keys(associated)) {
      const targetPath = path.normalize(rawTarget);
      if (!fs.existsSync(targetPath)) continue;

      const lower = targetPath.toLowerCase();
      if (lower.includes('riot client')) continue;

      let title = '';
      let exePath: string | null = null;
      if (lower.includes('valorant')) {
        title = 'VALORANT';
        const shipping = path.join(targetPath, 'ShooterGame', 'Binaries', 'Win64', 'VALORANT-Win64-Shipping.exe');
        if (fs.existsSync(shipping)) exePath = shipping;
      } else if (lower.includes('league of legends')) {
        title = 'League of Legends';
        const lolExe = path.join(targetPath, 'Game', 'League of Legends.exe');
        if (fs.existsSync(lolExe)) exePath = lolExe;
      } else {
        const cleanDir = targetPath.replace(/[\\/]live[\\/]?$/i, '');
        title = path.basename(cleanDir);
      }

      if (!exePath) {
        exePath = findBestGameExecutable(targetPath, title);
      }
      if (!title || isUtilityExeOrTitle(title, exePath)) continue;

      results.push({
        title,
        exeName: exePath ? path.basename(exePath) : null,
        exePath,
        steamId: null,
        playtimeMinutes: 0,
        lastPlayedAt: getPathMtimeIso(exePath, targetPath),
        lastPlayedPriority: 1,
        sources: ['riot'],
      });
    }

    return results;
  } catch {
    return [];
  }
}

/**
 * Scans Xbox / Microsoft Store PC games under <Drive>:\XboxGames.
 */
export function scanXboxGames(options: LocalGameScanOptions = {}): ScannedGameCandidate[] {
  const roots = options.xboxDirs !== undefined
    ? options.xboxDirs
    : ['C', 'D', 'E', 'F', 'G', 'H'].map((d) => `${d}:\\XboxGames`).filter((p) => fs.existsSync(p));

  const results: ScannedGameCandidate[] = [];
  for (const root of roots) {
    if (!root || !fs.existsSync(root)) continue;
    let gameFolders: fs.Dirent[] = [];
    try {
      gameFolders = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      continue;
    }

    for (const folder of gameFolders) {
      const contentDir = path.join(root, folder.name, 'Content');
      const configPath = path.join(contentDir, 'MicrosoftGame.Config');
      if (!fs.existsSync(configPath)) continue;

      try {
        const xml = fs.readFileSync(configPath, 'utf8');
        const dispMatch = xml.match(/DefaultDisplayName\s*=\s*"([^"]+)"/i);
        const rawDisplay = dispMatch?.[1]?.trim() || '';
        const title = rawDisplay && !rawDisplay.startsWith('ms-resource:')
          ? rawDisplay
          : folder.name.trim();

        const exeMatch = xml.match(/<Executable\b[^>]*\bName\s*=\s*"([^"]+\.exe)"/i);
        const exeRel = exeMatch?.[1]?.trim();
        const candidateExe = exeRel ? path.join(contentDir, exeRel) : null;
        const exePath = candidateExe && fs.existsSync(candidateExe)
          ? candidateExe
          : findBestGameExecutable(contentDir, title);

        if (!title || isUtilityExeOrTitle(title, exePath)) continue;

        results.push({
          title,
          exeName: exePath ? path.basename(exePath) : null,
          exePath,
          steamId: null,
          playtimeMinutes: 0,
          lastPlayedAt: getPathMtimeIso(exePath, contentDir),
          lastPlayedPriority: 1,
          sources: ['xbox'],
        });
      } catch {}
    }
  }

  return results;
}

/**
 * Scans AMD Adrenalin's RGStats.db + gmdb.blb in read-only mode to recover
 * previously played games and lifetime minutes as personal baseline playtime.
 */
export function scanAmdInstalledGames(options: LocalGameScanOptions = {}): ScannedGameCandidate[] {
  const amdDbPath = options.amdDbPath !== undefined ? options.amdDbPath : DEFAULT_AMD_DB_PATH;
  if (!amdDbPath || !fs.existsSync(amdDbPath)) return [];

  let amdDb: DatabaseSync | null = null;
  let rawGames: any[] = [];
  const amdSessionLastPlayed = new Map<number, string>();
  try {
    amdDb = new DatabaseSync(amdDbPath, { readOnly: true });
    rawGames = amdDb.prepare('SELECT GameID, Title, ExePath, SteamID, PlayTotal FROM InstalledGames').all() as any[];
    try {
      const sessRows = amdDb.prepare("SELECT GameID, MAX(COALESCE(NULLIF(End, ''), Start)) AS lastPlayed FROM GameSessions GROUP BY GameID").all() as any[];
      for (const sr of sessRows) {
        const gid = Number(sr?.GameID);
        const lp = normalizeTimestampToLocalIso(sr?.lastPlayed);
        if (Number.isFinite(gid) && lp) amdSessionLastPlayed.set(gid, lp);
      }
    } catch {}
  } catch {
    rawGames = [];
  } finally {
    if (amdDb) {
      try { amdDb.close(); } catch {}
    }
  }

  if (rawGames.length === 0) return [];

  const blbMap = new Map<string, number>();
  try {
    const blbPath = path.join(path.dirname(amdDbPath), 'gmdb.blb');
    if (fs.existsSync(blbPath)) {
      const blbJson = JSON.parse(fs.readFileSync(blbPath, 'utf8'));
      if (Array.isArray(blbJson?.games)) {
        for (const bg of blbJson.games) {
          const t = String(bg?.title || '').toLowerCase().trim();
          const mins = parseInt(bg?.total_played_mins, 10) || 0;
          if (t && mins > 0) {
            blbMap.set(t, Math.max(blbMap.get(t) || 0, mins));
          }
        }
      }
    }
  } catch {}

  const results: ScannedGameCandidate[] = [];
  for (const g of rawGames) {
    const rawTitle = g.Title ? String(g.Title).trim() : '';
    const exePath = g.ExePath ? String(g.ExePath).trim() : '';
    const title = rawTitle || (exePath ? extractTitleFromExe(exePath) : '');
    if (!title || title === 'Unknown Game') continue;
    if (isUtilityExeOrTitle(title, exePath)) continue;

    const rawPlayTotal = Number(g.PlayTotal) || 0;
    const blbMinutes = blbMap.get(title.toLowerCase().trim()) || (rawTitle ? blbMap.get(rawTitle.toLowerCase().trim()) : 0) || 0;
    const playtimeMinutes = Math.max(0, Math.round(Math.max(rawPlayTotal, blbMinutes)));

    const existsOnDisk = exePath ? fs.existsSync(exePath) : false;
    if (!existsOnDisk && playtimeMinutes <= 0) continue;

    let steamId = normalizeValidSteamId(g.SteamID);
    if (!steamId && existsOnDisk && exePath) {
      try {
        steamId = normalizeValidSteamId(detectSteamAppIdCached(exePath));
      } catch {}
    }
    if (isSkippedSteamCandidate(title, steamId)) continue;

    const sessionLp = typeof g.GameID === 'number' ? amdSessionLastPlayed.get(g.GameID) || null : null;
    results.push({
      title,
      exeName: exePath ? path.basename(exePath) : null,
      exePath: exePath || null,
      steamId,
      playtimeMinutes,
      playtimeSource: playtimeMinutes > 0 ? 'amd' : null,
      lastPlayedAt: sessionLp || (existsOnDisk ? getPathMtimeIso(exePath) : null),
      lastPlayedPriority: sessionLp ? 2 : 1,
      sources: ['amd'],
    });
  }

  return results;
}

const SKIP_SAVE_STEAM_APP_IDS = new Set<number>([
  ...SKIP_STEAM_APP_IDS,
  480,    // Spacewar
  760,    // Steam Screenshots / Cloud storage container
  241100, // Steam Controller Configs
]);

interface KnownSaveGameSpec {
  title: string;
  steamId?: number | null;
  exeName?: string | null;
  requireUnrealSaveGames?: boolean;
}

const KNOWN_SAVE_FOLDER_MAP: Record<string, KnownSaveGameSpec> = {
  eldenring: { title: 'ELDEN RING', steamId: 1245620, exeName: 'eldenring.exe' },
  darksoulsiii: { title: 'DARK SOULS III', steamId: 374320, exeName: 'DarkSoulsIII.exe' },
  darksouls3: { title: 'DARK SOULS III', steamId: 374320, exeName: 'DarkSoulsIII.exe' },
  darksoulsii: { title: 'DARK SOULS II', steamId: 236430, exeName: 'DarkSoulsII.exe' },
  darksouls2: { title: 'DARK SOULS II', steamId: 236430, exeName: 'DarkSoulsII.exe' },
  darksoulsremastered: { title: 'DARK SOULS: REMASTERED', steamId: 570940, exeName: 'DarkSoulsRemastered.exe' },
  sekiro: { title: 'Sekiro: Shadows Die Twice', steamId: 814380, exeName: 'sekiro.exe' },
  armoredcore6: { title: 'ARMORED CORE VI FIRES OF RUBICON', steamId: 1888160, exeName: 'armoredcore6.exe' },
  bloodborne: { title: 'Bloodborne', steamId: null },
  liesofp: { title: 'Lies of P', steamId: 1627720, exeName: 'LiesOfP.exe' },
  blackmythwukong: { title: 'Black Myth: Wukong', steamId: 2358720, exeName: 'b1-Win64-Shipping.exe' },
  b1: { title: 'Black Myth: Wukong', steamId: 2358720, exeName: 'b1-Win64-Shipping.exe', requireUnrealSaveGames: true },
  hollowknight: { title: 'Hollow Knight', steamId: 367520 },
  hollowknightsilksong: { title: 'Hollow Knight: Silksong', steamId: 1030300 },
  silksong: { title: 'Hollow Knight: Silksong', steamId: 1030300 },
  cyberpunk2077: { title: 'Cyberpunk 2077', steamId: 1091500 },
  thewitcher3: { title: 'The Witcher 3: Wild Hunt', steamId: 292030 },
  witcher3: { title: 'The Witcher 3: Wild Hunt', steamId: 292030 },
  baldursgate3: { title: "Baldur's Gate 3", steamId: 1086940 },
  reddeadredemption2: { title: 'Red Dead Redemption 2', steamId: 1174180 },
  rdr2: { title: 'Red Dead Redemption 2', steamId: 1174180 },
  gtav: { title: 'Grand Theft Auto V', steamId: 271590 },
  grandtheftautov: { title: 'Grand Theft Auto V', steamId: 271590 },
  godofwar: { title: 'God of War', steamId: 1593500 },
  godofwarragnarok: { title: 'God of War Ragnarök', steamId: 2322010 },
  ghostoftsushima: { title: "Ghost of Tsushima DIRECTOR'S CUT", steamId: 2215430 },
  ghostoftsushimadirectorscut: { title: "Ghost of Tsushima DIRECTOR'S CUT", steamId: 2215430 },
  marvelsspidermanremastered: { title: "Marvel's Spider-Man Remastered", steamId: 1817070 },
  marvelsspiderman2: { title: "Marvel's Spider-Man 2", steamId: 2651280 },
  horizonzerodawn: { title: 'Horizon Zero Dawn', steamId: 1151640 },
  horizonforbiddenwest: { title: 'Horizon Forbidden West', steamId: 2420110 },
  thelastofusparti: { title: 'The Last of Us Part I', steamId: 1888930 },
  thelastofuspart1: { title: 'The Last of Us Part I', steamId: 1888930 },
  thelastofuspartii: { title: 'The Last of Us Part II Remastered', steamId: 2531310 },
  thelastofuspart2: { title: 'The Last of Us Part II Remastered', steamId: 2531310 },
  hades: { title: 'Hades', steamId: 1145360 },
  hadesii: { title: 'Hades II', steamId: 1145350 },
  hades2: { title: 'Hades II', steamId: 1145350 },
  clairobscurexpedition33: { title: 'Clair Obscur: Expedition 33', steamId: 1903340 },
  expedition33: { title: 'Clair Obscur: Expedition 33', steamId: 1903340 },
  silenthill2: { title: 'SILENT HILL 2', steamId: 2124490 },
  residentevil4: { title: 'Resident Evil 4', steamId: 2050650 },
  monsterhunterwilds: { title: 'Monster Hunter Wilds', steamId: 2246340 },
  monsterhunterworld: { title: 'Monster Hunter: World', steamId: 582010 },
  nioh: { title: 'Nioh: Complete Edition', steamId: 485510 },
  nioh2: { title: 'Nioh 2 – The Complete Edition', steamId: 1325200 },
  palworld: { title: 'Palworld', steamId: 1623730 },
  pal: { title: 'Palworld', steamId: 1623730, requireUnrealSaveGames: true },
  stardewvalley: { title: 'Stardew Valley', steamId: 413150 },
  terraria: { title: 'Terraria', steamId: 105600 },
  kingdomcomedeliverance2: { title: 'Kingdom Come: Deliverance II', steamId: 1771300 },
  splitfiction: { title: 'Split Fiction', steamId: 2001120 },
  stellarblade: { title: 'Stellar Blade', steamId: 3489700 },
  alanwake2: { title: 'Alan Wake 2', steamId: null },
  subnautica: { title: 'Subnautica', steamId: 264710 },
  valheim: { title: 'Valheim', steamId: 892970 },
  cuphead: { title: 'Cuphead', steamId: 268910 },
  ninesols: { title: 'Nine Sols', steamId: 1809540 },
};

const KNOWN_SAVE_BY_STEAM_ID = new Map<number, string>();
for (const spec of Object.values(KNOWN_SAVE_FOLDER_MAP)) {
  if (spec.steamId && spec.steamId > 0 && !KNOWN_SAVE_BY_STEAM_ID.has(spec.steamId)) {
    KNOWN_SAVE_BY_STEAM_ID.set(spec.steamId, spec.title);
  }
}

const KNOWN_SHADPS4_SAVEDATA_MAP: Record<string, KnownSaveGameSpec> = {
  cusa00900: { title: 'Bloodborne', steamId: null },
  cusa00207: { title: 'Bloodborne', steamId: null },
  cusa00208: { title: 'Bloodborne', steamId: null },
  cusa03173: { title: 'Bloodborne', steamId: null },
  cusa01363: { title: 'Bloodborne', steamId: null },
};

const EXTRA_IGNORED_SAVE_VENDOR_DIRS = new Set([
  'mozilla', 'firefox', 'edge', 'chrome', 'chromium', 'opera', 'coccoc', 'brave', 'vivaldi',
  'telegram', 'telegram desktop', 'zalo', 'vlc', 'obs-studio', 'obs', 'streamlabs', 'slobs-client',
  'jetbrains', 'visual studio', 'vscode', 'code', 'cursor', 'windsurf', 'antigravity', 'claude',
  'docker', 'postman', 'git', 'github', 'github desktop', 'yarn', 'pnpm', 'rust', 'cargo',
  'golang', 'java', 'oracle', 'vmware', 'virtualbox', 'razer', 'logitech', 'lghub', 'corsair',
  'steelseries', 'asus', 'msi', 'gigabyte', 'realtek', 'cloudflare', 'wrangler', 'electron',
  'squirrel', 'directx', 'opengl', 'vulkan', 'crashreport', 'cef', 'cefsharp', 'webview',
  'ebwebview', 'speech', 'crashlytics', 'local', 'roaming', 'locallow', 'temp', 'tmp',
  'downloads', 'desktop', 'pictures', 'videos', 'music', 'contacts', 'links', 'searches',
  'favorites', '3d objects', 'onedrive', 'my games', 'saved games',
  'sentry', 'crashpad', 'breakpad', 'blob_storage', 'session storage', 'local storage',
  'indexeddb', 'dictionaries', 'locales', 'extensions', 'plugins', 'themes', 'profiles',
  'updater', 'autoupdate', 'network', 'service worker', 'shared', 'cookies',
  'gitkraken', 'slack', 'notion', 'figma', 'zoom', 'teams', 'skype', 'whatsapp',
  'messenger', 'obsidian', 'bitwarden', '1password', 'openiv',
]);

const NOISY_JUNK_EXTS = new Set([
  '.log', '.dmp', '.tmp', '.etl', '.exe', '.dll', '.pdb', '.pak', '.lnk', '.lock',
]);
const NOISY_CONFIG_OR_TEXT_EXTS = new Set([
  '.xml', '.ini', '.cfg', '.json', '.txt', '.settings', '.yaml', '.yml', '.toml', '.conf', '.config', '.properties',
]);
const NOISY_INSPECT_CAP = 2000;

function inspectNoisySaveFolderFiles(
  dir: string,
  depth: number = 0,
  state: { files: number; nonTxtNonJunkFiles: number; configOrTextFiles: number } = {
    files: 0,
    nonTxtNonJunkFiles: 0,
    configOrTextFiles: 0,
  }
): { files: number; nonTxtNonJunkFiles: number; configOrTextFiles: number } {
  if (depth > 10 || state.files >= NOISY_INSPECT_CAP) return state;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return state;
  }
  for (const entry of entries) {
    if (state.files >= NOISY_INSPECT_CAP) break;
    if (entry.isSymbolicLink()) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (isIgnoredCacheSubdir(entry.name)) continue;
      inspectNoisySaveFolderFiles(fullPath, depth + 1, state);
    } else if (entry.isFile()) {
      state.files++;
      const ext = path.extname(entry.name).toLowerCase();
      if (ext !== '.txt' && !NOISY_JUNK_EXTS.has(ext)) {
        state.nonTxtNonJunkFiles++;
      }
      if (NOISY_CONFIG_OR_TEXT_EXTS.has(ext)) {
        state.configOrTextFiles++;
      }
    }
  }
  return state;
}

function isDesktopElectronAppDataDir(dirPath: string): boolean {
  const markers = ['Local Storage', 'Session Storage', 'IndexedDB', 'GPUCache', 'Code Cache', 'Cookies', 'Preferences'];
  for (const m of markers) {
    try {
      if (fs.existsSync(path.join(dirPath, m))) return true;
    } catch {}
  }
  return false;
}

// Publisher/company folders that should not be treated as standalone games at level 1,
// but still descended into at level 2 (<Publisher>/<Game>).
const SAVE_PUBLISHER_CONTAINER_DIRS = new Set([
  'fromsoftware', 'bandainamco', 'bandai namco', 'cd projekt red', 'larian studios',
  'rockstar games', 'koeitecmo', 'koei tecmo', 'nbgi', 'team cherry', 'capcom',
  'square enix', 'sandfall', 'ubisoft', 'electronic arts', 'ea', 'bethesda',
  'remedy', 'focus entertainment', 'paradox interactive', 'devolver digital',
  'supergiant games', 'playstation pc', 'sony', 'activision', 'blizzard', '2k',
  'sega', 'konami', 'kojima productions', 'neowiz', 'game science', 'pocketpair',
  'riot games', 'valve', 'epic games', 'gog.com', 'shadps4',
]);

function getLatestSaveMtimeIso(dir: string, depth = 0, state = { visited: 0, latestMs: 0 }): string | null {
  if (depth > 4 || state.visited >= 300) return state.latestMs > 0 ? toLocalIsoTimestamp(state.latestMs) : null;
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return state.latestMs > 0 ? toLocalIsoTimestamp(state.latestMs) : null;
  }
  for (const entry of entries) {
    if (state.visited >= 300) break;
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (isIgnoredCacheSubdir(entry.name)) continue;
      getLatestSaveMtimeIso(full, depth + 1, state);
    } else if (entry.isFile()) {
      state.visited++;
      try {
        const mtime = fs.statSync(full).mtimeMs;
        if (mtime > state.latestMs) state.latestMs = mtime;
      } catch {}
    }
  }
  return state.latestMs > 0 ? toLocalIsoTimestamp(state.latestMs) : null;
}

function resolveSaveFolderCandidateTitle(
  folderName: string,
  hasUnrealSaveGames: boolean
): { title: string; steamId: number | null; exeName: string | null; highConfidence: boolean } | null {
  const clean = String(folderName || '').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (IGNORED_VENDOR_DIRS.has(lower) || EXTRA_IGNORED_SAVE_VENDOR_DIRS.has(lower)) return null;
  if (SAVE_PUBLISHER_CONTAINER_DIRS.has(lower)) return null;

  const normKey = normalizeTitleKey(clean);
  if (!normKey) return null;

  const curated = KNOWN_SAVE_FOLDER_MAP[normKey];
  if (curated) {
    if (curated.requireUnrealSaveGames && !hasUnrealSaveGames) return null;
    const curatedSteamId = normalizeValidSteamId(curated.steamId);
    if (isSkippedSteamCandidate(curated.title, curatedSteamId)) return null;
    return {
      title: curated.title,
      steamId: curatedSteamId,
      exeName: curated.exeName ?? null,
      highConfidence: true,
    };
  }

  const aliasTitle = FOLDER_ALIASES[lower];
  if (aliasTitle) {
    const aliasCurated = KNOWN_SAVE_FOLDER_MAP[normalizeTitleKey(aliasTitle)];
    const discordAlias = findDiscordDetectableByTitle(aliasTitle);
    const resolvedTitle = discordAlias?.title || aliasCurated?.title || aliasTitle;
    const aliasSteamId = normalizeValidSteamId(discordAlias?.steamId ?? aliasCurated?.steamId);
    if (!isUtilityExeOrTitle(resolvedTitle, null) && !isSkippedSteamCandidate(resolvedTitle, aliasSteamId)) {
      return {
        title: resolvedTitle,
        steamId: aliasSteamId,
        exeName: aliasCurated?.exeName ?? null,
        highConfidence: true,
      };
    }
  }

  const discordMatch = findDiscordDetectableByTitle(clean);
  const discordSteamId = normalizeValidSteamId(discordMatch?.steamId);
  if (
    discordMatch &&
    !isUtilityExeOrTitle(discordMatch.title, null) &&
    !isSkippedSteamCandidate(discordMatch.title, discordSteamId)
  ) {
    return {
      title: discordMatch.title,
      steamId: discordSteamId,
      exeName: null,
      highConfidence: false,
    };
  }

  return null;
}

/**
 * Scans standard Windows save directories, Steam userdata, Steam emulator save
 * folders, and shadPS4 savedata to recover previously played / uninstalled games
 * (including on NVIDIA machines where no AMD stats DB exists).
 */
export async function scanSaveFolderGames(
  options: LocalGameScanOptions = {}
): Promise<ScannedGameCandidate[]> {
  if (options.includeSaveFolders === false) return [];

  const isIsolatedRoots = Boolean(options.saveScanRoots);
  const sr = options.saveScanRoots || {};
  const profile = process.env.USERPROFILE || process.env.HOME || '';
  const documents = sr.documentsDir ?? (isIsolatedRoots ? undefined : getDocumentsDir());
  const roaming = sr.roamingDir ?? (isIsolatedRoots ? undefined : process.env.APPDATA || (profile ? path.join(profile, 'AppData', 'Roaming') : undefined));
  const local = sr.localDir ?? (isIsolatedRoots ? undefined : process.env.LOCALAPPDATA || (profile ? path.join(profile, 'AppData', 'Local') : undefined));
  const localLow = sr.localLowDir ?? (isIsolatedRoots ? undefined : (profile ? path.join(profile, 'AppData', 'LocalLow') : undefined));
  const savedGames = sr.savedGamesDir ?? (isIsolatedRoots ? undefined : (profile ? path.join(profile, 'Saved Games') : undefined));
  const programData = sr.programDataDir ?? (isIsolatedRoots ? undefined : process.env.PROGRAMDATA || 'C:\\ProgramData');
  const publicDocs = sr.publicDocsDir ?? (isIsolatedRoots ? undefined : 'C:\\Users\\Public\\Documents');

  let oneDriveDocs: string | undefined = sr.oneDriveDocsDir;
  if (!oneDriveDocs && !isIsolatedRoots) {
    const od = process.env.OneDrive || process.env.OneDriveConsumer;
    if (od) {
      const candidateOd = path.join(od, 'Documents');
      if (!documents || path.resolve(candidateOd).toLowerCase() !== path.resolve(documents).toLowerCase()) {
        oneDriveDocs = candidateOd;
      }
    }
  }

  const results: ScannedGameCandidate[] = [];
  const seenSaveDirs = new Set<string>();

  const pushSaveCandidate = (info: {
    title: string;
    steamId: number | null;
    exeName?: string | null;
    savePath: string;
    rawCandidateDir?: string;
    requireSaveLikeFiles: boolean;
    noisyNonUeRoot?: boolean;
    noisyRoot?: boolean;
    playtimeMinutes?: number;
    lastPlayedAt?: string | null;
    lastPlayedPriority?: number;
  }) => {
    const resolvedDir = path.resolve(info.savePath);
    const key = resolvedDir.toLowerCase();
    if (seenSaveDirs.has(key)) return;
    const validSteamId = normalizeValidSteamId(info.steamId);
    if (!info.title || isUtilityExeOrTitle(info.title, null) || isSkippedSteamCandidate(info.title, validSteamId)) return;

    const evidence = inspectFolderEvidence(resolvedDir);
    if (evidence.files === 0) return;
    if (evidence.saveLikeFiles === 0 && evidence.junkOnlyFiles === evidence.files) return;
    if (info.requireSaveLikeFiles && evidence.saveLikeFiles === 0) return;

    if (info.noisyNonUeRoot) {
      const noisyStats = inspectNoisySaveFolderFiles(resolvedDir);
      if (noisyStats.nonTxtNonJunkFiles === 0) return;
      if (evidence.files === 1 && noisyStats.configOrTextFiles === 1) return;
    }

    if (info.noisyRoot) {
      const parentName = path.basename(path.dirname(path.resolve(info.rawCandidateDir || resolvedDir))).toLowerCase();
      if (parentName === 'rockstar games') {
        const profilesDir = path.join(resolvedDir, 'Profiles');
        if (!fs.existsSync(profilesDir)) return;
        const profilesEvidence = inspectFolderEvidence(profilesDir);
        if (profilesEvidence.files === 0) return;
        const profilesNoisyStats = inspectNoisySaveFolderFiles(profilesDir);
        if (profilesNoisyStats.nonTxtNonJunkFiles === 0) return;
      }
    }

    seenSaveDirs.add(key);
    const folderMtime = getLatestSaveMtimeIso(resolvedDir);
    results.push({
      title: info.title,
      exeName: info.exeName ?? null,
      exePath: null,
      savePath: resolvedDir,
      uninstalled: true,
      steamId: validSteamId,
      playtimeMinutes: info.playtimeMinutes ?? 0,
      lastPlayedAt: info.lastPlayedAt || folderMtime,
      lastPlayedPriority: info.lastPlayedPriority ?? 1,
      sources: ['saves'],
    });
  };

  // 1. Steam userdata/<uid>/<appid> (persists even after game is uninstalled)
  let steamRoot: string | null = null;
  if (options.steamRoot !== undefined) {
    steamRoot = options.steamRoot && fs.existsSync(options.steamRoot) ? options.steamRoot : null;
  } else if (!isIsolatedRoots) {
    steamRoot = await resolveSteamRoot();
  }

  const steamPlaytimeMap = steamRoot || options.steamUserdataDir
    ? readSteamLocalPlaytimeMap(steamRoot || '', options.steamUserdataDir)
    : new Map<number, { minutes: number; lastPlayedAt: string | null }>();

  const userdataDir = options.steamUserdataDir !== undefined
    ? options.steamUserdataDir
    : (steamRoot ? path.join(steamRoot, 'userdata') : null);

  if (userdataDir && fs.existsSync(userdataDir)) {
    for (const uid of listDirectories(userdataDir)) {
      if (!/^\d+$/.test(uid)) continue;
      const userRoot = path.join(userdataDir, uid);
      for (const appIdStr of listDirectories(userRoot)) {
        if (!/^\d+$/.test(appIdStr)) continue;
        const appId = parseInt(appIdStr, 10);
        if (!Number.isFinite(appId) || appId < 10 || SKIP_SAVE_STEAM_APP_IDS.has(appId)) continue;

        const appDir = path.join(userRoot, appIdStr);
        const remoteDir = path.join(appDir, 'remote');
        const targetSaveDir = fs.existsSync(remoteDir) ? remoteDir : appDir;
        const discordById = findDiscordDetectableBySteamId(appId);
        const resolvedTitle = KNOWN_SAVE_BY_STEAM_ID.get(appId) || discordById?.title || null;
        if (!resolvedTitle) continue;

        const pt = steamPlaytimeMap.get(appId);
        pushSaveCandidate({
          title: resolvedTitle,
          steamId: appId,
          savePath: targetSaveDir,
          requireSaveLikeFiles: false,
          playtimeMinutes: pt?.minutes ?? 0,
          lastPlayedAt: pt?.lastPlayedAt ?? null,
          lastPlayedPriority: pt?.lastPlayedAt ? 2 : 1,
        });
      }
    }
  }

  // 2. Steam Emulator AppID save folders (Goldberg, GSE, SmartSteamEmu, CODEX, RUNE, EMPRESS, OnlineFix, SKIDROW, RLD!)
  const emuRoots = [
    roaming ? path.join(roaming, 'Goldberg SteamEmu Saves') : null,
    roaming ? path.join(roaming, 'GSE Saves') : null,
    roaming ? path.join(roaming, 'SmartSteamEmu') : null,
    roaming ? path.join(roaming, 'Steam', 'CODEX') : null,
    roaming ? path.join(roaming, 'EMPRESS') : null,
    roaming ? path.join(roaming, 'FLT') : null,
    roaming ? path.join(roaming, 'TENOKE') : null,
    local ? path.join(local, 'SKIDROW') : null,
    documents ? path.join(documents, 'SKIDROW') : null,
    publicDocs ? path.join(publicDocs, 'Steam', 'CODEX') : null,
    publicDocs ? path.join(publicDocs, 'Steam', 'RUNE') : null,
    publicDocs ? path.join(publicDocs, 'OnlineFix') : null,
    publicDocs ? path.join(publicDocs, 'EMPRESS') : null,
    programData ? path.join(programData, 'Steam', 'RLD!') : null,
    programData ? path.join(programData, 'EMPRESS') : null,
  ].filter(Boolean) as string[];

  for (const emuRoot of emuRoots) {
    for (const appIdStr of listDirectories(emuRoot)) {
      if (!/^\d+$/.test(appIdStr)) continue;
      const appId = parseInt(appIdStr, 10);
      if (!Number.isFinite(appId) || appId < 10 || SKIP_SAVE_STEAM_APP_IDS.has(appId)) continue;
      const discordById = findDiscordDetectableBySteamId(appId);
      const resolvedTitle = KNOWN_SAVE_BY_STEAM_ID.get(appId) || discordById?.title || null;
      if (!resolvedTitle) continue;
      pushSaveCandidate({
        title: resolvedTitle,
        steamId: appId,
        savePath: path.join(emuRoot, appIdStr),
        requireSaveLikeFiles: false,
      });
    }
  }

  // 3. shadPS4 emulator savedata (e.g. Bloodborne CUSA00900/CUSA00207...)
  for (const emuBase of [roaming, local].filter(Boolean) as string[]) {
    const shadSaveRoot = path.join(emuBase, 'shadPS4', 'user', 'savedata');
    for (const titleIdDir of listDirectories(shadSaveRoot)) {
      const spec = KNOWN_SHADPS4_SAVEDATA_MAP[titleIdDir.toLowerCase()];
      if (!spec) continue;
      pushSaveCandidate({
        title: spec.title,
        steamId: spec.steamId ?? null,
        savePath: path.join(shadSaveRoot, titleIdDir),
        requireSaveLikeFiles: false,
      });
    }
  }

  // 4. Standard 1-level & 2-level (<Publisher>/<Game>) save roots
  const rootConfigs: Array<{ dir?: string; noisy: boolean }> = [
    { dir: documents ? path.join(documents, 'My Games') : undefined, noisy: false },
    { dir: savedGames, noisy: false },
    { dir: oneDriveDocs ? path.join(oneDriveDocs, 'My Games') : undefined, noisy: false },
    { dir: localLow, noisy: false },
    { dir: roaming, noisy: true },
    { dir: local, noisy: true },
    { dir: documents, noisy: true },
    { dir: oneDriveDocs, noisy: true },
    { dir: publicDocs, noisy: true },
  ];

  const scannedRoots = new Set<string>();
  for (const cfg of rootConfigs) {
    if (!cfg.dir) continue;
    const resolvedRoot = path.resolve(cfg.dir);
    if (scannedRoots.has(resolvedRoot.toLowerCase()) || !fs.existsSync(resolvedRoot)) continue;
    scannedRoots.add(resolvedRoot.toLowerCase());

    for (const name of listDirectories(resolvedRoot)) {
      const lowerName = name.toLowerCase();
      if (IGNORED_VENDOR_DIRS.has(lowerName) || EXTRA_IGNORED_SAVE_VENDOR_DIRS.has(lowerName)) continue;

      const fullDir = path.join(resolvedRoot, name);
      const ueSub = resolveUnrealSaveSubdirIfCleaner(fullDir);
      const resolved = resolveSaveFolderCandidateTitle(name, Boolean(ueSub));
      if (resolved) {
        pushSaveCandidate({
          title: resolved.title,
          steamId: resolved.steamId,
          exeName: resolved.exeName,
          savePath: ueSub || fullDir,
          rawCandidateDir: fullDir,
          requireSaveLikeFiles: cfg.noisy && !ueSub,
          noisyNonUeRoot: cfg.noisy && !ueSub,
          noisyRoot: cfg.noisy,
        });
        continue;
      }

      // 2-level check: <Root>/<Publisher or Studio>/<Game>
      // Skip Electron/desktop app data containers (e.g. AppData/Roaming/GitKraken/sentry)
      if (cfg.noisy && isDesktopElectronAppDataDir(fullDir)) continue;
      for (const child of listDirectories(fullDir)) {
        const lowerChild = child.toLowerCase();
        if (IGNORED_VENDOR_DIRS.has(lowerChild) || EXTRA_IGNORED_SAVE_VENDOR_DIRS.has(lowerChild)) continue;
        const childDir = path.join(fullDir, child);
        const childUeSub = resolveUnrealSaveSubdirIfCleaner(childDir);
        const childResolved = resolveSaveFolderCandidateTitle(child, Boolean(childUeSub));
        if (!childResolved) continue;
        pushSaveCandidate({
          title: childResolved.title,
          steamId: childResolved.steamId,
          exeName: childResolved.exeName,
          savePath: childUeSub || childDir,
          rawCandidateDir: childDir,
          requireSaveLikeFiles: cfg.noisy && !childUeSub,
          noisyNonUeRoot: cfg.noisy && !childUeSub,
          noisyRoot: cfg.noisy,
        });
      }
    }
  }

  return results;
}

/**
 * Queries Windows GameConfigStore (HKCU\System\GameConfigStore\Children)
 * for previously launched games across NVIDIA, AMD, and Intel GPUs, accepting
 * installed games (Discord detectable / Steam AppID / game SDK) as well as
 * uninstalled games strictly verified against Discord Detectable.
 */
export async function scanWindowsGameConfigStore(
  options: LocalGameScanOptions = {},
  db?: DatabaseSync
): Promise<ScannedGameCandidate[]> {
  let exePaths: string[] = [];
  if (options.windowsExeCandidates !== undefined) {
    exePaths = options.windowsExeCandidates;
  } else if (options.includeWindowsGameConfigStore !== false && process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'reg.exe',
        ['query', 'HKCU\\System\\GameConfigStore\\Children', '/s', '/v', 'MatchedExeFullPath'],
        { timeout: 2000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }
      );
      for (const line of String(stdout || '').split(/\r?\n/)) {
        const m = line.match(/^\s*MatchedExeFullPath\s+REG_\w+\s+(.+?\.exe)\s*$/i);
        if (m && m[1]) exePaths.push(path.normalize(m[1].trim()));
      }
    } catch {}
  }

  const seen = new Set<string>();
  const results: ScannedGameCandidate[] = [];
  for (const exePath of exePaths) {
    const normalized = path.normalize(exePath);
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const existsOnDisk = fs.existsSync(normalized);
    const exeName = path.basename(normalized);
    const rawTitle = extractTitleFromExe(normalized);
    if (isUtilityExeOrTitle(rawTitle, normalized)) continue;

    const discordMatch = matchDiscordDetectableGame(exeName, normalized);
    if (!existsOnDisk) {
      // Uninstalled games from Windows history require an explicit Discord Detectable match
      // so missing non-game utilities never leak into the review list.
      if (!discordMatch) continue;
      const uninstalledSteamId = normalizeValidSteamId(discordMatch.steamId);
      if (
        !discordMatch.title ||
        discordMatch.title === 'Unknown Game' ||
        isUtilityExeOrTitle(discordMatch.title, normalized) ||
        isSkippedSteamCandidate(discordMatch.title, uninstalledSteamId)
      ) {
        continue;
      }
      results.push({
        title: discordMatch.title,
        exeName,
        exePath: null,
        uninstalled: true,
        steamId: uninstalledSteamId,
        playtimeMinutes: 0,
        lastPlayedAt: null,
        lastPlayedPriority: 1,
        sources: ['windows'],
      });
      continue;
    }

    let steamId = normalizeValidSteamId(discordMatch?.steamId);
    if (!steamId) {
      try {
        steamId = normalizeValidSteamId(detectSteamAppIdCached(normalized));
      } catch {}
    }

    const verifiedGame = Boolean(discordMatch || steamId || isLikelyGame(exeName, normalized, db));
    if (!verifiedGame) continue;

    const title = discordMatch?.title || rawTitle;
    if (
      !title ||
      title === 'Unknown Game' ||
      isUtilityExeOrTitle(title, normalized) ||
      isSkippedSteamCandidate(title, steamId)
    ) {
      continue;
    }

    results.push({
      title,
      exeName,
      exePath: normalized,
      uninstalled: false,
      steamId,
      playtimeMinutes: 0,
      lastPlayedAt: getPathMtimeIso(normalized),
      lastPlayedPriority: 1,
      sources: ['windows'],
    });
  }

  return results;
}

const GENERIC_EXE_NAMES = new Set([
  'game.exe',
  'shipping.exe',
  'launcher.exe',
  'start.exe',
  'client.exe',
  'bootstrap.exe',
  'win64-shipping.exe',
  'win32-shipping.exe',
]);

function isGenericExeForMatch(exeName?: string | null): boolean {
  if (!exeName) return true;
  const lower = exeName.toLowerCase().trim();
  if (!lower || GENERIC_EXE_NAMES.has(lower)) return true;
  if (lower.endsWith('-win64-shipping.exe') || lower.endsWith('-win32-shipping.exe')) {
    return lower === 'client-win64-shipping.exe' || lower === 'game-win64-shipping.exe';
  }
  return false;
}

const KNOWN_EXE_ALIAS_GROUPS: ReadonlyArray<readonly string[]> = [
  ['league of legends.exe', 'leagueclient.exe', 'leagueclientux.exe', 'leagueclientuxrender.exe'],
  ['valorant.exe', 'valorant-win64-shipping.exe'],
];

const EXE_ALIAS_LOOKUP = new Map<string, readonly string[]>();
for (const group of KNOWN_EXE_ALIAS_GROUPS) {
  for (const exe of group) {
    EXE_ALIAS_LOOKUP.set(exe, group);
  }
}

function getExeMatchAliases(exeName?: string | null, exePath?: string | null): string[] {
  const names = new Set<string>();
  const add = (raw?: string | null) => {
    if (!raw) return;
    const base = path.basename(raw).toLowerCase().trim();
    if (!base || isGenericExeForMatch(base)) return;
    names.add(base);
    const group = EXE_ALIAS_LOOKUP.get(base);
    if (group) {
      for (const alias of group) names.add(alias);
    }
  };
  add(exeName);
  add(exePath);
  return Array.from(names);
}

const SHORTHAND_TITLE_KEYS = new Set(['wwz', 'gta5', 'gtav', 'tloui', 'pbz', 'ds2']);

function computeCandidateTitleRank(
  title: string,
  sources: readonly LocalGameScanSource[],
  exeName?: string | null
): number {
  const cleanTitle = String(title || '').trim();
  const lower = cleanTitle.toLowerCase();

  let tier = 0;
  for (const s of sources) {
    if (s === 'steam' || s === 'epic' || s === 'gog' || s === 'riot' || s === 'xbox') {
      tier = Math.max(tier, 300);
    } else if (s === 'saves') {
      tier = Math.max(tier, 200);
    } else if (s === 'windows') {
      tier = Math.max(tier, findDiscordDetectableByTitle(cleanTitle) ? 200 : 100);
    }
  }

  let penalty = 0;
  if (/\bshortcut\s*$/i.test(cleanTitle)) {
    penalty += 150;
  }
  if (/_/.test(cleanTitle)) {
    penalty += 80;
  }
  const alias = FOLDER_ALIASES[lower];
  const normTitle = normalizeTitleKey(cleanTitle);
  const normBase = normalizeBaseTitleKey(cleanTitle);
  if (
    (alias && alias.length > cleanTitle.length && normalizeTitleKey(alias) !== normTitle) ||
    SHORTHAND_TITLE_KEYS.has(normTitle) ||
    (normBase && SHORTHAND_TITLE_KEYS.has(normBase))
  ) {
    penalty += 80;
  }
  if (cleanTitle === lower && /[a-z]/.test(cleanTitle)) {
    penalty += 60;
  }
  if (exeName) {
    const exeStem = normalizeTitleKey(path.basename(exeName).replace(/\.exe$/i, ''));
    if (exeStem && normTitle && normTitle === exeStem) {
      penalty += 40;
    }
  }
  if (/(?:\s*[-–—:]\s*|\s+)(?:retail|full\s*crack|crack|repack|portable)\s*$/i.test(cleanTitle)) {
    penalty += 50;
  }
  if (/[a-z][A-Z]/.test(cleanTitle) && !/\s/.test(cleanTitle)) {
    penalty += 30;
  }

  const bonus = penalty === 0 && /[\s:]/.test(cleanTitle) ? 10 : 0;
  return tier - penalty + bonus;
}

/**
 * Deduplicates and merges game candidates across all local sources.
 */
export function mergeScannedCandidates(candidates: ScannedGameCandidate[]): ScannedGameCandidate[] {
  const merged: ScannedGameCandidate[] = [];
  const titleRankByCandidate = new Map<ScannedGameCandidate, number>();
  const bySteamId = new Map<number, ScannedGameCandidate>();
  const byExePath = new Map<string, ScannedGameCandidate>();
  const byExeName = new Map<string, ScannedGameCandidate>();
  const byTitleKey = new Map<string, ScannedGameCandidate>();
  const byCanonicalKey = new Map<string, ScannedGameCandidate>();

  const registerCandidateKeys = (target: ScannedGameCandidate) => {
    const validSteamId = normalizeValidSteamId(target.steamId);
    if (validSteamId !== null) bySteamId.set(validSteamId, target);
    if (target.exePath) byExePath.set(path.normalize(target.exePath).toLowerCase(), target);
    for (const exeAlias of getExeMatchAliases(target.exeName, target.exePath)) {
      if (!byExeName.has(exeAlias)) byExeName.set(exeAlias, target);
    }
    for (const k of collectTitleMatchKeys(target.title)) {
      if (!byTitleKey.has(k)) byTitleKey.set(k, target);
    }
    const ck = findNonSteamIdentityByTitle(target.title)?.gameKey || '';
    if (ck && !byCanonicalKey.has(ck)) byCanonicalKey.set(ck, target);
  };

  for (const item of candidates) {
    const steamId = normalizeValidSteamId(item.steamId);
    if (isSkippedSteamCandidate(item.title, steamId)) continue;

    const titleKeys = collectTitleMatchKeys(item.title);
    const canonicalKey = findNonSteamIdentityByTitle(item.title)?.gameKey || '';
    const exeKey = item.exePath ? path.normalize(item.exePath).toLowerCase() : '';
    const exeNameKey = item.exeName && !isGenericExeForMatch(item.exeName) ? item.exeName.toLowerCase() : '';
    const exeAliases = getExeMatchAliases(item.exeName, item.exePath);

    let existing =
      (steamId ? bySteamId.get(steamId) : undefined) ||
      (exeKey ? byExePath.get(exeKey) : undefined) ||
      (canonicalKey ? byCanonicalKey.get(canonicalKey) : undefined);

    if (!existing) {
      for (const alias of exeAliases) {
        const hit = byExeName.get(alias);
        if (hit) {
          existing = hit;
          break;
        }
      }
    }

    if (!existing) {
      for (const k of titleKeys) {
        const hit = byTitleKey.get(k);
        if (hit) {
          existing = hit;
          break;
        }
      }
    }

    if (!existing) {
      // Allow prefix merge when an unverified/shorter candidate (e.g. "sekiro - Shortcut"
      // or an earlier AMD/shortcut entry) matches a fuller title without conflicting SteamIDs,
      // or when a non-generic exe stem matches title.
      const exeStems = exeAliases
        .map((a) => normalizeTitleKey(a.replace(/\.exe$/i, '')))
        .filter((s) => s.length >= 5);
      const prefixHits = merged.filter((m) => {
        const existingSteamId = normalizeValidSteamId(m.steamId);
        if (existingSteamId && steamId && existingSteamId !== steamId) return false;
        const isUnverifiedOrShortcutM =
          /\bshortcut\s*$/i.test(m.title) || m.sources.every((s) => s === 'amd');
        if (
          isNonSequelPrefixMatch(item.title, m.title) ||
          (isUnverifiedOrShortcutM && isNonSequelPrefixMatch(m.title, item.title))
        ) {
          return true;
        }
        const mKeys = collectTitleMatchKeys(m.title);
        if (exeStems.some((s) => mKeys.includes(s) || isNonSequelPrefixMatch(s, m.title))) return true;
        const mStems = getExeMatchAliases(m.exeName, m.exePath)
          .map((a) => normalizeTitleKey(a.replace(/\.exe$/i, '')))
          .filter((s) => s.length >= 5);
        return mStems.some((s) => titleKeys.includes(s) || (exeStems.length === 0 && isNonSequelPrefixMatch(s, item.title)));
      });
      if (prefixHits.length === 1) {
        existing = prefixHits[0];
      }
    }

    if (!existing) {
      const clone: ScannedGameCandidate = {
        ...item,
        steamId,
        uninstalled: item.uninstalled ?? (!item.exePath || !fs.existsSync(item.exePath)),
        sources: [...new Set(item.sources)],
      };
      merged.push(clone);
      titleRankByCandidate.set(
        clone,
        computeCandidateTitleRank(clone.title, clone.sources, clone.exeName)
      );
      registerCandidateKeys(clone);
      continue;
    }

    const existingTitleRank =
      titleRankByCandidate.get(existing) ??
      computeCandidateTitleRank(existing.title, existing.sources, existing.exeName);
    const nextRank = computeCandidateTitleRank(item.title, item.sources, item.exeName);
    if (nextRank > existingTitleRank && item.title.trim()) {
      existing.title = item.title.trim();
      titleRankByCandidate.set(existing, nextRank);
    }

    if ((item.playtimeMinutes || 0) > existing.playtimeMinutes) {
      existing.playtimeMinutes = item.playtimeMinutes;
      if (item.playtimeSource) existing.playtimeSource = item.playtimeSource;
    } else if (!existing.playtimeSource && item.playtimeSource && existing.playtimeMinutes > 0) {
      existing.playtimeSource = item.playtimeSource;
    }
    if (item.lastPlayedAt) {
      const prevPriority = existing.lastPlayedPriority || 0;
      const nextPriority = item.lastPlayedPriority || 0;
      if (
        !existing.lastPlayedAt ||
        nextPriority > prevPriority ||
        (nextPriority === prevPriority && item.lastPlayedAt > existing.lastPlayedAt)
      ) {
        existing.lastPlayedAt = item.lastPlayedAt;
        existing.lastPlayedPriority = nextPriority;
      }
    }
    if (!normalizeValidSteamId(existing.steamId) && steamId) {
      existing.steamId = steamId;
    }
    if (!existing.exePath && item.exePath) {
      existing.exePath = item.exePath;
      existing.exeName = item.exeName || path.basename(item.exePath);
    }
    if (!existing.exeName && item.exeName) {
      existing.exeName = item.exeName;
    }
    if (!existing.savePath && item.savePath) {
      existing.savePath = item.savePath;
    }
    const mergedSavePaths = new Set<string>([
      ...(existing.savePaths || []),
      ...(existing.savePath ? [existing.savePath] : []),
      ...(item.savePaths || []),
      ...(item.savePath ? [item.savePath] : []),
    ]);
    if (mergedSavePaths.size > 0) {
      existing.savePaths = Array.from(mergedSavePaths);
    }
    const itemInstalled = item.uninstalled === false || Boolean(item.exePath && fs.existsSync(item.exePath));
    if (itemInstalled) {
      existing.uninstalled = false;
    }
    for (const s of item.sources) {
      if (!existing.sources.includes(s)) existing.sources.push(s);
    }
    registerCandidateKeys(existing);
  }

  return merged;
}

function buildLibraryMatchContext(db: DatabaseSync) {
  const deletedTitles = new Set<string>();
  const deletedBaseTitles = new Set<string>();
  const deletedExes = new Set<string>();
  const deletedSteamIds = new Set<number>();
  const deletedCanonicalKeys = new Set<string>();
  try {
    const deletedRows = db.prepare('SELECT title, exe_name, steam_id, game_key FROM deleted_games').all() as any[];
    for (const row of deletedRows) {
      if (row.title) {
        const raw = String(row.title);
        for (const k of collectTitleMatchKeys(raw)) {
          deletedTitles.add(k);
        }
        const base = normalizeBaseTitleKey(raw);
        if (base) deletedBaseTitles.add(base);
        const identity = findNonSteamIdentityByTitle(raw);
        if (identity) deletedCanonicalKeys.add(identity.gameKey);
      }
      if (row.exe_name) deletedExes.add(String(row.exe_name).toLowerCase());
      const deletedSteamId = normalizeValidSteamId(row.steam_id);
      if (deletedSteamId !== null) deletedSteamIds.add(deletedSteamId);
      if (row.game_key) {
        deletedCanonicalKeys.add(canonicalNonSteamGameKey(String(row.game_key)));
      }
    }
  } catch {}

  const existingGames = db.prepare('SELECT * FROM games').all() as unknown as Game[];
  const bySteam = new Map<number, Game>();
  const byExePath = new Map<string, Game>();
  const byExeName = new Map<string, Game>();
  const byTitle = new Map<string, Game>();
  const byBaseTitle = new Map<string, Game>();
  const byCanonicalKey = new Map<string, Game>();
  const indexedGames: Game[] = [];

  const indexGame = (g: Game) => {
    indexedGames.push(g);
    const validSteamId = normalizeValidSteamId(g.steam_id);
    if (validSteamId !== null) bySteam.set(validSteamId, g);
    if (g.exe_path) byExePath.set(path.normalize(g.exe_path).toLowerCase(), g);
    for (const exeAlias of getExeMatchAliases(g.exe_name, g.exe_path)) {
      if (!byExeName.has(exeAlias)) byExeName.set(exeAlias, g);
    }
    if (g.title) {
      for (const k of collectTitleMatchKeys(g.title)) {
        if (!byTitle.has(k)) byTitle.set(k, g);
      }
      const baseKey = normalizeBaseTitleKey(g.title);
      if (baseKey && !byBaseTitle.has(baseKey)) {
        byBaseTitle.set(baseKey, g);
      }
      const identity = findNonSteamIdentityByTitle(g.title);
      if (identity && !byCanonicalKey.has(identity.gameKey)) {
        byCanonicalKey.set(identity.gameKey, g);
      }
    }
  };
  for (const g of existingGames) indexGame(g);

  const isDeleted = (candidate: Pick<ScannedGameCandidate, 'title' | 'exeName' | 'exePath' | 'steamId'>) => {
    const titleKeys = collectTitleMatchKeys(candidate.title);
    const baseTitleKey = normalizeBaseTitleKey(candidate.title);
    const exeAliases = getExeMatchAliases(candidate.exeName, candidate.exePath);
    const exeNameRaw = candidate.exeName ? candidate.exeName.toLowerCase() : '';
    const steamId = normalizeValidSteamId(candidate.steamId);
    const identity = findNonSteamIdentityByTitle(candidate.title);
    return (
      titleKeys.some((k) => deletedTitles.has(k)) ||
      (Boolean(baseTitleKey) && deletedBaseTitles.has(baseTitleKey)) ||
      (Boolean(exeNameRaw) && deletedExes.has(exeNameRaw)) ||
      exeAliases.some((alias) => deletedExes.has(alias)) ||
      (steamId !== null && deletedSteamIds.has(steamId)) ||
      (Boolean(identity) && deletedCanonicalKeys.has(identity!.gameKey))
    );
  };

  const findExisting = (candidate: Pick<ScannedGameCandidate, 'title' | 'exeName' | 'exePath' | 'steamId'>): Game | undefined => {
    const titleKeys = collectTitleMatchKeys(candidate.title);
    const baseTitleKey = normalizeBaseTitleKey(candidate.title);
    const exeAliases = getExeMatchAliases(candidate.exeName, candidate.exePath);
    const exeNameLower = candidate.exeName
      ? candidate.exeName.toLowerCase()
      : candidate.exePath
        ? path.basename(candidate.exePath).toLowerCase()
        : '';
    const exePathKey = candidate.exePath ? path.normalize(candidate.exePath).toLowerCase() : '';
    const steamId = normalizeValidSteamId(candidate.steamId);
    const identity = findNonSteamIdentityByTitle(candidate.title);

    let directExeMatch: Game | undefined;
    for (const alias of exeAliases) {
      directExeMatch = byExeName.get(alias);
      if (directExeMatch) break;
    }

    const directByIdOrPath =
      (steamId ? bySteam.get(steamId) : undefined) ||
      (exePathKey ? byExePath.get(exePathKey) : undefined) ||
      directExeMatch ||
      (identity ? byCanonicalKey.get(identity.gameKey) : undefined);
    if (directByIdOrPath) return directByIdOrPath;

    for (const k of titleKeys) {
      const hit = byTitle.get(k);
      if (hit) return hit;
    }
    if (baseTitleKey) {
      const baseHit = byBaseTitle.get(baseTitleKey);
      if (baseHit) return baseHit;
    }

    // Match non-generic exe stem against existing game title (e.g. "Sekiro" in DB vs "sekiro.exe")
    for (const alias of exeAliases) {
      const exeStemKey = normalizeTitleKey(alias.replace(/\.exe$/i, ''));
      if (exeStemKey.length >= 5) {
        const stemHit = byTitle.get(exeStemKey);
        if (stemHit) return stemHit;
      }
    }

    // One-way unambiguous prefix match only when candidate is a shorter alias/shortcut
    // of an existing fuller title (e.g. "sekiro - Shortcut" -> "Sekiro: Shadows Die Twice"),
    // avoiding false merges like "Fallout" <-> "Fallout: New Vegas" or "Portal" <-> "Portal Knights".
    const prefixMatches = indexedGames.filter((g) => isNonSequelPrefixMatch(candidate.title, g.title));
    if (prefixMatches.length === 1) return prefixMatches[0];
    return undefined;
  };

  return { isDeleted, findExisting, indexGame };
}

async function collectMergedCandidates(
  options: LocalGameScanOptions,
  db: DatabaseSync
): Promise<{ allCandidates: ScannedGameCandidate[]; scannedSources: LocalGameScanSource[] }> {
  const [steamGames, windowsGames, saveGames] = await Promise.all([
    scanSteamGames(options),
    scanWindowsGameConfigStore(options, db),
    scanSaveFolderGames(options),
  ]);
  const epicGames = scanEpicGames(options);
  const gogGames = scanGogGames(options);
  const riotGames = scanRiotGames(options);
  const xboxGames = scanXboxGames(options);
  const amdGames = scanAmdInstalledGames(options);

  const allCandidates = mergeScannedCandidates([
    ...steamGames,
    ...epicGames,
    ...gogGames,
    ...riotGames,
    ...xboxGames,
    ...amdGames,
    ...windowsGames,
    ...saveGames,
  ]);
  const scannedSources = Array.from(
    new Set(allCandidates.flatMap((c) => c.sources))
  ) as LocalGameScanSource[];

  return { allCandidates, scannedSources };
}

export interface LocalGameScanPreview {
  scannedSources: LocalGameScanSource[];
  detectedCount: number;
  existingMatchedCount: number;
  skippedDeletedCount: number;
  candidates: ScannedGameCandidate[];
  deletedCandidates?: ScannedGameCandidate[];
}

/**
 * Scans the PC for games WITHOUT inserting anything into SQLite.
 * Filters out deleted games and games already matched in the active account's library.
 */
function enrichCandidatesWithSaveProgress(
  candidates: ScannedGameCandidate[],
  options: LocalGameScanOptions
): void {
  if (options.inspectSaveProgress === false) return;
  const allowHostHeuristic = options.includeSaveFolders !== false || Boolean(options.saveScanRoots);

  for (const candidate of candidates) {
    if (!allowHostHeuristic && !candidate.savePath && !candidate.exePath) continue;
    try {
      const inspection = inspectSaveProgressForTarget({
        title: candidate.title,
        exePath: candidate.exePath,
        steamId: candidate.steamId,
        savePath: candidate.savePath,
        savePaths: candidate.savePaths,
        allowHeuristicSearch: allowHostHeuristic,
        configuredSavePaths: !allowHostHeuristic && candidate.savePath ? [candidate.savePath] : undefined,
        detectOptions: options.saveScanRoots
          ? {
              documentsDir: options.saveScanRoots.documentsDir,
              roamingDir: options.saveScanRoots.roamingDir,
              localDir: options.saveScanRoots.localDir,
              localLowDir: options.saveScanRoots.localLowDir,
              savedGamesDir: options.saveScanRoots.savedGamesDir,
              programDataDir: options.saveScanRoots.programDataDir,
              publicDocsDir: options.saveScanRoots.publicDocsDir,
              oneDriveDocsDir: options.saveScanRoots.oneDriveDocsDir,
              steamRoots: options.steamRoot ? [options.steamRoot] : undefined,
            }
          : options.steamRoot
            ? { steamRoots: [options.steamRoot] }
            : undefined,
      });

      if (inspection.saveDetected) {
        candidate.saveDetected = true;
        if (!candidate.savePath && inspection.saveFolders.length > 0) {
          candidate.savePath = inspection.saveFolders[0];
        }
      }
      if (inspection.playtimeMinutes > 0 && (candidate.playtimeMinutes || 0) === 0) {
        candidate.playtimeMinutes = inspection.playtimeMinutes;
        candidate.playtimeSource = 'save';
      }
      if (inspection.achievementsUnlocked > 0) {
        candidate.achievementsUnlocked = inspection.achievementsUnlocked;
        candidate.achievementsTotal = inspection.achievementsTotal;
      }
      if (inspection.completionHint) {
        candidate.completionHint = true;
        if (!candidate.suggestedStatus) {
          candidate.suggestedStatus = 'completed';
        }
      }
      if (
        inspection.latestActivityAt &&
        (!candidate.lastPlayedAt ||
          ((candidate.lastPlayedPriority || 0) <= 1 && inspection.latestActivityAt > candidate.lastPlayedAt))
      ) {
        candidate.lastPlayedAt = inspection.latestActivityAt;
      }
    } catch {}
  }
}

export async function previewLocalGames(
  options: LocalGameScanOptions = {}
): Promise<LocalGameScanPreview> {
  const db = options.targetDb || getDb();
  if (!canImportDeviceHistory(db)) {
    return {
      scannedSources: [],
      detectedCount: 0,
      existingMatchedCount: 0,
      skippedDeletedCount: 0,
      candidates: [],
      deletedCandidates: [],
    };
  }

  const { allCandidates, scannedSources } = await collectMergedCandidates(options, db);
  const ctx = buildLibraryMatchContext(db);
  const candidates: ScannedGameCandidate[] = [];
  const deletedCandidates: ScannedGameCandidate[] = [];
  let existingMatchedCount = 0;
  let skippedDeletedCount = 0;

  for (const candidate of allCandidates) {
    if (ctx.findExisting(candidate)) {
      existingMatchedCount++;
      continue;
    }
    if (ctx.isDeleted(candidate)) {
      skippedDeletedCount++;
      deletedCandidates.push(candidate);
      continue;
    }
    candidates.push(candidate);
  }

  enrichCandidatesWithSaveProgress(candidates, options);
  enrichCandidatesWithSaveProgress(deletedCandidates, options);

  return {
    scannedSources,
    detectedCount: allCandidates.length,
    existingMatchedCount,
    skippedDeletedCount,
    candidates,
    deletedCandidates,
  };
}

function recordDismissedCandidates(db: DatabaseSync, dismissed: ScannedGameCandidate[]): void {
  if (!dismissed.length) return;
  const stmt = db.prepare(`
    INSERT INTO deleted_games (title, exe_name, steam_id, game_key)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(title) DO UPDATE SET
      exe_name = COALESCE(excluded.exe_name, deleted_games.exe_name),
      steam_id = COALESCE(excluded.steam_id, deleted_games.steam_id),
      game_key = COALESCE(excluded.game_key, deleted_games.game_key)
  `);
  for (const item of dismissed) {
    const cleanTitle = String(item.title || '').trim();
    if (!cleanTitle) continue;
    const steamId = normalizeValidSteamId(item.steamId);
    const identity = findNonSteamIdentityByTitle(cleanTitle);
    const gameKey = steamId
      ? String(steamId)
      : (identity?.gameKey || `t_${normalizeTitleKey(cleanTitle)}`);
    try {
      stmt.run(cleanTitle, item.exeName || null, steamId, gameKey);
    } catch {}
  }
}

export async function importScannedCandidates(
  candidates: ScannedGameCandidate[],
  options: LocalGameScanOptions & {
    dismissed?: ScannedGameCandidate[];
    scannedSources?: LocalGameScanSource[];
    detectedCount?: number;
    allowPreviouslyDeleted?: boolean;
  } = {}
): Promise<LocalGameScanSummary> {
  const db = options.targetDb || getDb();
  const emptySummary: LocalGameScanSummary = {
    scannedSources: options.scannedSources || [],
    detectedCount: options.detectedCount ?? candidates.length,
    importedGames: 0,
    updatedGames: 0,
    skippedGames: 0,
    gamesWithPlaytime: 0,
    totalPlaytimeMinutes: 0,
    importedTitles: [],
  };

  if (!canImportDeviceHistory(db)) {
    return emptySummary;
  }

  if (options.dismissed?.length) {
    recordDismissedCandidates(db, options.dismissed);
  }

  const ctx = buildLibraryMatchContext(db);
  let importedGames = 0;
  let updatedGames = 0;
  let skippedGames = 0;
  let gamesWithPlaytime = 0;
  let totalPlaytimeMinutes = 0;
  const importedTitles: string[] = [];

  for (const candidate of candidates) {
    if (!options.allowPreviouslyDeleted && ctx.isDeleted(candidate)) {
      skippedGames++;
      continue;
    }

    const steamId = normalizeValidSteamId(candidate.steamId);
    const existing = ctx.findExisting(candidate);
    if (existing) {
      let didUpdate = false;
      const patch: Partial<Game> = {};
      if (!existing.exe_path && candidate.exePath && fs.existsSync(candidate.exePath)) patch.exe_path = candidate.exePath;
      if (!existing.exe_name && candidate.exeName) patch.exe_name = candidate.exeName;
      if (!normalizeValidSteamId(existing.steam_id) && steamId) patch.steam_id = steamId;
      if (!existing.last_played_at && candidate.lastPlayedAt) patch.last_played_at = candidate.lastPlayedAt;

      if (Object.keys(patch).length > 0) {
        try {
          updateGame(existing.id, patch);
          didUpdate = true;
        } catch {}
      }

      if ((existing.playtime_minutes || 0) === 0 && candidate.playtimeMinutes > 0) {
        try {
          setManualPlaytime(existing.id, candidate.playtimeMinutes, db);
          gamesWithPlaytime++;
          totalPlaytimeMinutes += candidate.playtimeMinutes;
          didUpdate = true;
        } catch {}
      }

      if (didUpdate) updatedGames++;
      else skippedGames++;
      continue;
    }

    const chosenStatus =
      candidate.suggestedStatus === 'completed' || candidate.suggestedStatus === 'paused'
        ? candidate.suggestedStatus
        : 'playing';
    const created = createGame({
      title: candidate.title,
      exe_name: candidate.exeName ?? undefined,
      exe_path: candidate.exePath ?? undefined,
      steam_id: steamId ?? -1,
      status: chosenStatus,
      completed_at:
        chosenStatus === 'completed'
          ? candidate.lastPlayedAt || toLocalIsoTimestamp(Date.now())
          : null,
      playtime_minutes: candidate.playtimeMinutes,
      last_played_at: candidate.lastPlayedAt ?? null,
      // Baseline local hours belong to personal total only — never credit
      // community ranked playtime (`recorded_playtime_minutes`).
      recorded_playtime_minutes: 0,
    });

    ctx.indexGame(created);
    importedGames++;
    importedTitles.push(created.title);
    if (candidate.playtimeMinutes > 0) {
      gamesWithPlaytime++;
      totalPlaytimeMinutes += candidate.playtimeMinutes;
    }
  }

  if (options.enrichCovers !== false && (importedGames > 0 || updatedGames > 0)) {
    try {
      await autoEnrichAllGameCovers(db);
    } catch {}
  }

  return {
    scannedSources: options.scannedSources || [],
    detectedCount: options.detectedCount ?? candidates.length,
    importedGames,
    updatedGames,
    skippedGames,
    gamesWithPlaytime,
    totalPlaytimeMinutes,
    importedTitles,
  };
}

/**
 * Scans the PC for installed games across Steam, Epic, GOG, Riot, Xbox,
 * AMD Adrenalin, and Windows GameConfigStore, then imports newly discovered
 * titles and baseline personal playtime (recorded_playtime_minutes = 0).
 */
export async function scanAndImportLocalGames(
  options: LocalGameScanOptions = {}
): Promise<LocalGameScanSummary> {
  const db = options.targetDb || getDb();
  if (!canImportDeviceHistory(db)) {
    return {
      scannedSources: [],
      detectedCount: 0,
      importedGames: 0,
      updatedGames: 0,
      skippedGames: 0,
      gamesWithPlaytime: 0,
      totalPlaytimeMinutes: 0,
      importedTitles: [],
    };
  }

  const { allCandidates, scannedSources } = await collectMergedCandidates(options, db);
  enrichCandidatesWithSaveProgress(allCandidates, options);
  return importScannedCandidates(allCandidates, {
    ...options,
    scannedSources,
    detectedCount: allCandidates.length,
  });
}
