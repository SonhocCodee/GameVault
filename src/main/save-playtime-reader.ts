import fs from 'node:fs';
import path from 'node:path';
import type { Game, SaveLocationCandidate, SaveProgressInspection } from '../shared/types.js';
import { getDb, getGameById, getSavePaths } from './db.ts';
import {
  detectSaveLocations,
  getDocumentsDir,
  inspectFolderEvidence,
  isIgnoredCacheSubdir,
  type DetectOptions,
} from './save-manager.ts';

const MAX_READ_BYTES = 8 * 1024 * 1024;
const MAX_FILES_PER_DIR = 120;
const MAX_PLAYTIME_MINUTES_FROM_SAVE = 5000 * 60; // 5,000 hours sanity cap

const SKIP_BINARY_EXTS = new Set([
  '.exe', '.dll', '.pdb', '.pak', '.ucas', '.utoc', '.mp4', '.avi', '.mkv',
  '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.dds', '.tga', '.wav', '.mp3', '.ogg',
  '.zip', '.rar', '.7z', '.log', '.dmp', '.tmp', '.etl', '.lock',
]);

const STEAM_EMU_INI_FILES = [
  'steam_emu.ini',
  'codex.ini',
  'rune.ini',
  'tenoke.ini',
  'flt.ini',
  'ali213.ini',
  '3dmgame.ini',
  'skidrow.ini',
  'SmartSteamEmu.ini',
  path.join('steam_settings', 'configs.user.ini'),
];

const COMPLETION_ACHIEVEMENT_RE =
  /(?:game_?complete|story_?complete|main_?story|beat_?(?:the_?)?game|finish_?(?:the_?)?game|final_?boss|true_?ending|all_?achievements|platinum|completed_?the_?game|campaign_?complete|ending_?(?:achieved|unlocked|[1-4a-d]))/i;

const PLAYTIME_KEY_RE =
  /^(?:play_?time|playtime_?(?:sec(?:onds?)?|min(?:utes?)?|ms|millis(?:econds?)?|hours?|hrs?)?|time_?played|total_?play_?time|total_?time_?played|seconds_?played|played_?seconds|elapsed_?play_?time|in_?game_?time|game_?time_?played|duration_?seconds)$/i;

export interface SaveProgressTarget {
  title: string;
  exePath?: string | null;
  steamId?: number | null;
  savePath?: string | null;
  savePaths?: string[];
  configuredSavePaths?: string[];
  allowHeuristicSearch?: boolean;
  detectOptions?: DetectOptions;
}

interface EnvDirs {
  documents: string;
  roaming: string;
  local: string;
  localLow: string;
  savedGames: string;
  programData?: string;
  publicDocs?: string;
}

function toLocalIso(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  const year = d.getFullYear();
  if (isNaN(d.getTime()) || year < 2000 || year > 2100) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function resolveEnvDirs(options: DetectOptions = {}): EnvDirs {
  const isTestSandbox = Boolean(
    options.documentsDir || options.roamingDir || options.localDir || options.localLowDir || options.savedGamesDir
  );
  const documents = options.documentsDir || getDocumentsDir();
  const profile = process.env.USERPROFILE || process.env.HOME || '';
  const roaming = options.roamingDir || process.env.APPDATA || (profile ? path.join(profile, 'AppData', 'Roaming') : '');
  const local = options.localDir || process.env.LOCALAPPDATA || (profile ? path.join(profile, 'AppData', 'Local') : '');
  const localLow = options.localLowDir || (profile ? path.join(profile, 'AppData', 'LocalLow') : '');
  const savedGames = options.savedGamesDir || (profile ? path.join(profile, 'Saved Games') : '');
  const programData = options.programDataDir ?? (isTestSandbox ? undefined : process.env.PROGRAMDATA || 'C:\\ProgramData');
  const publicDocs = options.publicDocsDir ?? (isTestSandbox ? undefined : 'C:\\Users\\Public\\Documents');
  return { documents, roaming, local, localLow, savedGames, programData, publicDocs };
}

function expandEmuPathVars(raw: string, dirs: EnvDirs): string {
  return raw
    .replace(/%APPDATA%/gi, dirs.roaming)
    .replace(/%LOCALAPPDATA%/gi, dirs.local)
    .replace(/%USERPROFILE%\\Documents/gi, dirs.documents)
    .replace(/%DOCUMENTS%/gi, dirs.documents)
    .replace(/%PROGRAMDATA%/gi, dirs.programData || '');
}

function parseSteamId(raw: string): number | null {
  const n = parseInt(String(raw || '').trim(), 10);
  return Number.isFinite(n) && n >= 10 && n < 2147483647 ? n : null;
}

export function extractSteamEmuInfoFromInstall(
  exePath: string | null | undefined,
  envDirs: EnvDirs
): { appIds: number[]; explicitSaveDirs: string[]; installDirs: string[] } {
  const appIds: number[] = [];
  const explicitSaveDirs: string[] = [];
  const installDirs: string[] = [];
  if (!exePath) return { appIds, explicitSaveDirs, installDirs };

  const addAppId = (id: number | null) => {
    if (id && !appIds.includes(id)) appIds.push(id);
  };

  let cur = path.dirname(path.resolve(exePath));
  for (let i = 0; i < 3; i++) {
    if (!cur || !fs.existsSync(cur)) break;
    if (!installDirs.includes(cur)) installDirs.push(cur);
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }

  for (const dir of installDirs) {
    for (const rel of ['steam_appid.txt', path.join('steam_settings', 'steam_appid.txt')]) {
      try {
        const p = path.join(dir, rel);
        if (fs.existsSync(p)) addAppId(parseSteamId(fs.readFileSync(p, 'utf8')));
      } catch {}
    }
    for (const rel of STEAM_EMU_INI_FILES) {
      try {
        const p = path.join(dir, rel);
        if (!fs.existsSync(p)) continue;
        const content = fs.readFileSync(p, 'utf8');
        const idMatch = content.match(/^\s*(?:AppId|RealAppId|SteamAppId)\s*=\s*(\d+)/im);
        if (idMatch) addAppId(parseSteamId(idMatch[1]));
        const saveMatch = content.match(/^\s*(?:SavePath|SaveFolder|UserSavePath)\s*=\s*([^\r\n;#]+)/im);
        if (saveMatch) {
          const rawSp = saveMatch[1].trim().replace(/^["']|["']$/g, '');
          if (rawSp && !/^(?:appdata|default)$/i.test(rawSp)) {
            let sp = expandEmuPathVars(rawSp, envDirs);
            if (!path.isAbsolute(sp)) sp = path.resolve(dir, sp);
            if (fs.existsSync(sp) && !explicitSaveDirs.includes(sp)) {
              explicitSaveDirs.push(sp);
            }
          }
        }
      } catch {}
    }
  }

  return { appIds, explicitSaveDirs, installDirs };
}

export function collectSteamEmuSaveDirs(appIds: number[], dirs: EnvDirs): string[] {
  const out: string[] = [];
  const push = (p: string) => {
    if (!p) return;
    const resolved = path.resolve(p);
    if (fs.existsSync(resolved) && !out.some((x) => x.toLowerCase() === resolved.toLowerCase())) {
      out.push(resolved);
    }
  };

  for (const appId of appIds) {
    const idStr = String(appId);
    if (dirs.roaming) {
      for (const emu of [
        'Goldberg SteamEmu Saves',
        'GSE Saves',
        'SmartSteamEmu',
        path.join('Steam', 'CODEX'),
        'EMPRESS',
        'FLT',
        'TENOKE',
      ]) {
        push(path.join(dirs.roaming, emu, idStr));
      }
    }
    if (dirs.local) {
      push(path.join(dirs.local, 'SKIDROW', idStr));
    }
    if (dirs.documents) {
      push(path.join(dirs.documents, 'SKIDROW', idStr));
    }
    if (dirs.publicDocs) {
      push(path.join(dirs.publicDocs, 'Steam', 'CODEX', idStr));
      push(path.join(dirs.publicDocs, 'Steam', 'RUNE', idStr));
      push(path.join(dirs.publicDocs, 'OnlineFix', idStr));
      push(path.join(dirs.publicDocs, 'EMPRESS', idStr));
    }
    if (dirs.programData) {
      push(path.join(dirs.programData, 'Steam', 'RLD!', idStr));
      push(path.join(dirs.programData, 'EMPRESS', idStr));
    }
  }
  return out;
}

/**
 * Converts a key/value pair from save metadata into rounded minutes within sanity bounds.
 */
export function normalizePlaytimeValue(key: string, value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  const keyLower = String(key || '').toLowerCase();

  if (typeof value === 'string') {
    const trimmed = value.trim();
    const hmsMatch = trimmed.match(/^(\d{1,4}):([0-5]?\d):([0-5]?\d)(?:\.\d+)?$/);
    if (hmsMatch) {
      const mins = Number(hmsMatch[1]) * 60 + Number(hmsMatch[2]) + Math.round(Number(hmsMatch[3]) / 60);
      return mins >= 1 && mins <= MAX_PLAYTIME_MINUTES_FROM_SAVE ? mins : null;
    }
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num <= 0) return null;
    return normalizePlaytimeValue(key, num);
  }

  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;

  let minutes: number;
  if (/(?:ms|milli)/i.test(keyLower)) {
    minutes = Math.round(value / 60000);
  } else if (/(?:minute|mins?)/i.test(keyLower)) {
    minutes = Math.round(value);
  } else if (/(?:hour|hrs?)/i.test(keyLower)) {
    minutes = Math.round(value * 60);
  } else {
    // Standard save fields (playTime, timePlayed, secondsPlayed) store seconds.
    minutes = Math.round(value / 60);
  }

  if (minutes < 1 || minutes > MAX_PLAYTIME_MINUTES_FROM_SAVE) return null;
  return minutes;
}

export function extractPlaytimeFromJsonText(text: string): number | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  let bestMinutes: number | null = null;
  const stack: Array<{ node: unknown; depth: number }> = [{ node: parsed, depth: 0 }];
  let visited = 0;

  while (stack.length > 0 && visited < 4000) {
    const { node, depth } = stack.pop()!;
    if (!node || typeof node !== 'object' || depth > 8) continue;
    visited++;

    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 200); i++) {
        if (node[i] && typeof node[i] === 'object') {
          stack.push({ node: node[i], depth: depth + 1 });
        }
      }
      continue;
    }

    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (PLAYTIME_KEY_RE.test(k)) {
        const mins = normalizePlaytimeValue(k, v);
        if (mins !== null && (bestMinutes === null || mins > bestMinutes)) {
          bestMinutes = mins;
        }
      }
      if (v && typeof v === 'object') {
        stack.push({ node: v, depth: depth + 1 });
      }
    }
  }

  return bestMinutes;
}

export function extractPlaytimeFromXmlText(text: string): number | null {
  let best: number | null = null;
  const tagRegex = /<([a-zA-Z0-9_:-]+)\b[^>]*>([^<]{1,40})<\/\1>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(text)) !== null) {
    const tag = match[1].split(':').pop() || match[1];
    if (!PLAYTIME_KEY_RE.test(tag)) continue;
    const mins = normalizePlaytimeValue(tag, match[2]);
    if (mins !== null && (best === null || mins > best)) best = mins;
  }
  const attrRegex = /\b([a-zA-Z0-9_]+)\s*=\s*"([^"]{1,40})"/g;
  while ((match = attrRegex.exec(text)) !== null) {
    if (!PLAYTIME_KEY_RE.test(match[1])) continue;
    const mins = normalizePlaytimeValue(match[1], match[2]);
    if (mins !== null && (best === null || mins > best)) best = mins;
  }
  return best;
}

export function extractPlaytimeFromIniText(text: string): number | null {
  let best: number | null = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#') || trimmed.startsWith('[')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!PLAYTIME_KEY_RE.test(key)) continue;
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    const mins = normalizePlaytimeValue(key, val);
    if (mins !== null && (best === null || mins > best)) best = mins;
  }
  return best;
}

function readU32(buf: Buffer, offset: number): number {
  return offset + 4 <= buf.length ? buf.readUInt32LE(offset) : 0;
}

/**
 * Extracts explicit playtime properties from an uncompressed Unreal Engine GVAS `.sav` buffer.
 * Matches only length-prefixed property tags paired with explicit UE property types.
 */
export function extractPlaytimeFromGvasBuffer(buf: Buffer): number | null {
  if (buf.length < 16 || buf.subarray(0, 4).toString('ascii') !== 'GVAS') {
    return null;
  }

  let best: number | null = null;
  const candidateNames = [
    'PlayTime',
    'Playtime',
    'TimePlayed',
    'TotalPlayTime',
    'PlayTimeSeconds',
    'PlaytimeSeconds',
    'ElapsedPlayTime',
    'InGameTime',
  ];

  for (const propName of candidateNames) {
    const nameBytes = Buffer.from(`${propName}\0`, 'ascii');
    let searchFrom = 4;
    while (searchFrom < buf.length - nameBytes.length - 16) {
      const idx = buf.indexOf(nameBytes, searchFrom);
      if (idx === -1) break;
      searchFrom = idx + nameBytes.length;

      // Verify UE length prefix right before the property name
      if (idx < 4 || readU32(buf, idx - 4) !== nameBytes.length) continue;

      const typeLenPos = idx + nameBytes.length;
      if (typeLenPos + 4 > buf.length) continue;
      const typeLen = readU32(buf, typeLenPos);
      if (typeLen < 5 || typeLen > 32 || typeLenPos + 4 + typeLen > buf.length) continue;

      const typeName = buf.subarray(typeLenPos + 4, typeLenPos + 4 + typeLen - 1).toString('ascii');
      const payloadMetaPos = typeLenPos + 4 + typeLen;
      if (payloadMetaPos + 9 > buf.length) continue;

      let mins: number | null = null;
      const sizeLow = buf.readUInt32LE(payloadMetaPos);

      if (typeName === 'FloatProperty' && sizeLow === 4 && payloadMetaPos + 13 <= buf.length) {
        const val = buf.readFloatLE(payloadMetaPos + 9);
        mins = normalizePlaytimeValue(propName, val);
      } else if (typeName === 'DoubleProperty' && sizeLow === 8 && payloadMetaPos + 17 <= buf.length) {
        const val = buf.readDoubleLE(payloadMetaPos + 9);
        mins = normalizePlaytimeValue(propName, val);
      } else if (typeName === 'IntProperty' && sizeLow === 4 && payloadMetaPos + 13 <= buf.length) {
        const val = buf.readInt32LE(payloadMetaPos + 9);
        mins = normalizePlaytimeValue(propName, val);
      } else if (typeName === 'Int64Property' && sizeLow === 8 && payloadMetaPos + 17 <= buf.length) {
        const big = buf.readBigInt64LE(payloadMetaPos + 9);
        mins = normalizePlaytimeValue(propName, Number(big));
      } else if (typeName === 'StructProperty' && sizeLow === 8) {
        const structLen = readU32(buf, payloadMetaPos + 8);
        if (structLen === 9 && payloadMetaPos + 12 + 9 + 17 + 8 <= buf.length) {
          const structName = buf.subarray(payloadMetaPos + 12, payloadMetaPos + 20).toString('ascii');
          if (structName === 'Timespan') {
            // 16-byte GUID + 1-byte PropertyGuid flag + 8-byte ticks (100ns)
            const ticks = Number(buf.readBigInt64LE(payloadMetaPos + 12 + 9 + 17));
            if (ticks > 0) {
              mins = normalizePlaytimeValue(propName, ticks / 10_000_000);
            }
          }
        }
      }

      if (mins !== null && (best === null || mins > best)) {
        best = mins;
      }
    }
  }

  return best;
}

interface ParsedAchievements {
  unlocked: number;
  total: number | null;
  latestMs: number;
  completionHint: boolean;
}

export function parseSteamEmuAchievementsIni(content: string): ParsedAchievements {
  let unlocked = 0;
  let sectionCount = 0;
  let latestMs = 0;
  let completionHint = false;

  let currentSection = '';
  let currentUnlocked = false;
  let currentUnlockMs = 0;

  const flush = () => {
    if (!currentSection || /^(?:steamachievements|achievements)$/i.test(currentSection)) return;
    sectionCount++;
    if (currentUnlocked) {
      unlocked++;
      if (currentUnlockMs > latestMs) latestMs = currentUnlockMs;
      if (COMPLETION_ACHIEVEMENT_RE.test(currentSection)) {
        completionHint = true;
      }
    }
  };

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      flush();
      currentSection = secMatch[1].trim();
      currentUnlocked = false;
      currentUnlockMs = 0;
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim().toLowerCase();
    const v = line.slice(eq + 1).trim();
    if ((k === 'achieved' || k === 'state' || k === 'unlocked') && /^(?:1|true|yes)$/i.test(v)) {
      currentUnlocked = true;
    } else if (k === 'unlocktime' || k === 'timeunlocked' || k === 'earned_time') {
      const ts = Number(v);
      if (Number.isFinite(ts) && ts > 946684800) {
        const ms = ts > 1e12 ? ts : ts * 1000;
        if (ms > currentUnlockMs) currentUnlockMs = ms;
      }
    }
  }
  flush();

  return {
    unlocked,
    total: sectionCount >= unlocked && sectionCount > 0 ? sectionCount : null,
    latestMs,
    completionHint,
  };
}

export function parseSteamEmuAchievementsJson(content: string): ParsedAchievements | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }

  let unlocked = 0;
  let total = 0;
  let latestMs = 0;
  let completionHint = false;

  const inspectEntry = (name: string, obj: any) => {
    if (!obj || typeof obj !== 'object') return;
    total++;
    const isEarned = Boolean(obj.earned === true || obj.achieved === true || obj.unlocked === true || obj.achieved === 1);
    if (!isEarned) return;
    unlocked++;
    const rawTs = Number(obj.earned_time ?? obj.unlock_time ?? obj.unlockTime ?? 0);
    if (Number.isFinite(rawTs) && rawTs > 946684800) {
      const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
      if (ms > latestMs) latestMs = ms;
    }
    const label = `${name} ${String(obj.displayName || '')} ${String(obj.description || '')}`;
    if (COMPLETION_ACHIEVEMENT_RE.test(label)) {
      completionHint = true;
    }
  };

  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      inspectEntry(String((entry as any)?.name || ''), entry);
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      inspectEntry(key, val);
    }
  }

  if (total === 0) return null;
  if (total >= 5 && unlocked >= total) completionHint = true;

  return { unlocked, total, latestMs, completionHint };
}

function readAchievementsTotalFromSchemaJson(content: string): number | null {
  try {
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.length : null;
  } catch {
    return null;
  }
}

function walkDirectoryFiles(rootDir: string): string[] {
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || files.length >= MAX_FILES_PER_DIR) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES_PER_DIR) break;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (isIgnoredCacheSubdir(entry.name)) continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }
  };
  walk(rootDir, 0);
  return files;
}

/**
 * Inspects save folders and Steam emulator files (Goldberg, GSE, CODEX, RUNE, EMPRESS, etc.)
 * to recover baseline playtime, unlocked achievements, and completion hints.
 */
export function inspectSaveProgressForTarget(target: SaveProgressTarget): SaveProgressInspection {
  const envDirs = resolveEnvDirs(target.detectOptions);
  const emuInfo = extractSteamEmuInfoFromInstall(target.exePath, envDirs);

  const appIds = [...emuInfo.appIds];
  if (target.steamId && target.steamId >= 10 && !appIds.includes(target.steamId)) {
    appIds.unshift(target.steamId);
  }

  const candidateDirs: string[] = [];
  const pushDir = (dir?: string | null) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (!fs.existsSync(resolved)) return;
    if (!candidateDirs.some((d) => d.toLowerCase() === resolved.toLowerCase())) {
      candidateDirs.push(resolved);
    }
  };

  for (const sp of target.configuredSavePaths || []) pushDir(sp);
  pushDir(target.savePath);
  for (const sp of target.savePaths || []) pushDir(sp);
  for (const sp of emuInfo.explicitSaveDirs) pushDir(sp);
  for (const sp of collectSteamEmuSaveDirs(appIds, envDirs)) pushDir(sp);

  // Run save-manager's heuristic detector whenever allowed so we find both
  // SteamEmu folders AND Windows save folders (e.g. RUNE + Saved Games).
  if (target.allowHeuristicSearch !== false && target.title) {
    const fakeGame: Game = {
      id: 0,
      title: target.title,
      exe_path: target.exePath || null,
      exe_name: target.exePath ? path.basename(target.exePath) : null,
      steam_id: appIds[0] ?? -1,
      playtime_minutes: 0,
      status: 'playing',
      created_at: '',
      updated_at: '',
    };
    try {
      const detected: SaveLocationCandidate[] = detectSaveLocations(fakeGame, {
        ...target.detectOptions,
        steamAppId: appIds[0] ?? null,
        exePath: target.exePath || undefined,
      });
      for (const d of detected.slice(0, 6)) {
        if (d.confidence === 'high' || d.confidence === 'medium') {
          pushDir(d.path);
        }
      }
    } catch {}
  }

  let saveDetected = false;
  let bestPlaytime = 0;
  let bestSource: SaveProgressInspection['playtimeSource'] = null;
  let achievementsUnlocked = 0;
  let achievementsTotal: number | null = null;
  let completionHint = false;
  let latestMs = 0;
  const saveFolders: string[] = [];

  for (const dir of candidateDirs) {
    const evidence = inspectFolderEvidence(dir);
    if (evidence.files > 0 && (evidence.saveLikeFiles > 0 || evidence.junkOnlyFiles < evidence.files)) {
      saveDetected = true;
      saveFolders.push(dir);
    }

    const files = walkDirectoryFiles(dir);
    for (const file of files) {
      const baseLower = path.basename(file).toLowerCase();
      const ext = path.extname(baseLower);

      let stat: fs.Stats;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      if (stat.mtimeMs > latestMs) latestMs = stat.mtimeMs;
      if (stat.size <= 0 || stat.size > MAX_READ_BYTES) continue;
      if (SKIP_BINARY_EXTS.has(ext)) continue;

      if (baseLower === 'achievements.ini') {
        try {
          const parsed = parseSteamEmuAchievementsIni(fs.readFileSync(file, 'utf8'));
          if (parsed.unlocked > achievementsUnlocked) achievementsUnlocked = parsed.unlocked;
          if (parsed.total && (!achievementsTotal || parsed.total > achievementsTotal)) {
            achievementsTotal = parsed.total;
          }
          if (parsed.latestMs > latestMs) latestMs = parsed.latestMs;
          if (parsed.completionHint) completionHint = true;
        } catch {}
        continue;
      }

      if (baseLower === 'achievements.json') {
        try {
          const parsed = parseSteamEmuAchievementsJson(fs.readFileSync(file, 'utf8'));
          if (parsed) {
            if (parsed.unlocked > achievementsUnlocked) achievementsUnlocked = parsed.unlocked;
            if (parsed.total && (!achievementsTotal || parsed.total > achievementsTotal)) {
              achievementsTotal = parsed.total;
            }
            if (parsed.latestMs > latestMs) latestMs = parsed.latestMs;
            if (parsed.completionHint) completionHint = true;
          }
        } catch {}
        continue;
      }

      if (ext === '.json') {
        try {
          const mins = extractPlaytimeFromJsonText(fs.readFileSync(file, 'utf8'));
          if (mins && mins > bestPlaytime) {
            bestPlaytime = mins;
            bestSource = 'save_json';
          }
        } catch {}
      } else if (ext === '.xml') {
        try {
          const mins = extractPlaytimeFromXmlText(fs.readFileSync(file, 'utf8'));
          if (mins && mins > bestPlaytime) {
            bestPlaytime = mins;
            bestSource = 'save_xml';
          }
        } catch {}
      } else if (ext === '.ini' || ext === '.cfg' || ext === '.txt') {
        try {
          const mins = extractPlaytimeFromIniText(fs.readFileSync(file, 'utf8'));
          if (mins && mins > bestPlaytime) {
            bestPlaytime = mins;
            bestSource = 'save_ini';
          }
        } catch {}
      } else if (ext === '.sav' || ext === '.save') {
        try {
          const buf = fs.readFileSync(file);
          if (buf.length >= 16 && buf.subarray(0, 4).toString('ascii') === 'GVAS') {
            const mins = extractPlaytimeFromGvasBuffer(buf);
            if (mins && mins > bestPlaytime) {
              bestPlaytime = mins;
              bestSource = 'save_gvas';
            }
          } else if (buf.length <= 512 * 1024 && buf[0] === 0x7b) {
            const mins = extractPlaytimeFromJsonText(buf.toString('utf8'));
            if (mins && mins > bestPlaytime) {
              bestPlaytime = mins;
              bestSource = 'save_json';
            }
          }
        } catch {}
      }
    }
  }

  // Check steam_settings/achievements.json in install dirs to learn full total achievements count
  if (achievementsUnlocked > 0) {
    for (const dir of emuInfo.installDirs) {
      const schemaPath = path.join(dir, 'steam_settings', 'achievements.json');
      try {
        if (fs.existsSync(schemaPath) && fs.statSync(schemaPath).size <= MAX_READ_BYTES) {
          const total = readAchievementsTotalFromSchemaJson(fs.readFileSync(schemaPath, 'utf8'));
          if (total && total >= achievementsUnlocked && (!achievementsTotal || total > achievementsTotal)) {
            achievementsTotal = total;
            if (total >= 5 && achievementsUnlocked >= total) completionHint = true;
            break;
          }
        }
      } catch {}
    }
  }

  return {
    saveDetected,
    saveFolders,
    playtimeMinutes: bestPlaytime,
    playtimeSource: bestSource,
    achievementsUnlocked,
    achievementsTotal,
    latestActivityAt: latestMs > 0 ? toLocalIso(latestMs) : null,
    completionHint,
  };
}

/**
 * Inspects save folders and SteamEmu achievements for an existing game in SQLite.
 */
export function inspectSavedGameProgress(gameId: number, customDb?: ReturnType<typeof getDb>): SaveProgressInspection {
  const db = customDb || getDb();
  const game = customDb
    ? (db.prepare('SELECT * FROM games WHERE id = ?').get(gameId) as unknown as Game | undefined)
    : getGameById(gameId);
  if (!game) {
    throw new Error(`Game with id ${gameId} not found`);
  }

  const configuredPaths = customDb
    ? (db.prepare('SELECT source_path FROM save_paths WHERE game_id = ? AND enabled = 1').all(gameId) as Array<{ source_path: string }>).map(
        (r) => r.source_path
      )
    : getSavePaths(gameId)
        .filter((p) => p.enabled === 1)
        .map((p) => p.source_path);

  return inspectSaveProgressForTarget({
    title: game.title,
    exePath: game.exe_path,
    steamId: game.steam_id && game.steam_id > 0 ? game.steam_id : null,
    configuredSavePaths: configuredPaths,
  });
}
