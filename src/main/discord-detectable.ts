import fs from 'node:fs';
import path from 'node:path';
import { getDbDir } from './db.ts';

export const DISCORD_DETECTABLE_API_URL = 'https://discord.com/api/v10/applications/detectable';
export const DISCORD_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Generic executable names that are shared by many unrelated games/engines
 * and must NEVER be matched by filename alone without subpath, parent folder,
 * or PE title disambiguation.
 */
export const GENERIC_GAME_EXE_NAMES = new Set([
  'game.exe',
  'client.exe',
  'launcher.exe',
  'start.exe',
  'play.exe',
  'main.exe',
  'app.exe',
  'bin.exe',
  'shipping.exe',
  'engine.exe',
  'server.exe',
  'editor.exe',
  'win64-shipping.exe',
  'win32-shipping.exe',
  'java.exe',
  'javaw.exe',
  'node.exe',
  'python.exe',
  'pythonw.exe',
  'dotnet.exe',
  'nw.exe',
  'electron.exe',
  'wscript.exe',
  'cscript.exe',
  'powershell.exe',
  'pwsh.exe',
  'cmd.exe',
  // Shells, build tools, compilers, VCS & CLI utilities that can collide with Discord Detectable names
  'sh.exe',
  'bash.exe',
  'zsh.exe',
  'fish.exe',
  'dash.exe',
  'ash.exe',
  'csh.exe',
  'tcsh.exe',
  'ksh.exe',
  'mintty.exe',
  'conhost.exe',
  'wt.exe',
  'ninja.exe',
  'make.exe',
  'gmake.exe',
  'nmake.exe',
  'cmake.exe',
  'ctest.exe',
  'cpack.exe',
  'meson.exe',
  'bazel.exe',
  'gradle.exe',
  'mvn.exe',
  'msbuild.exe',
  'git.exe',
  'ssh.exe',
  'scp.exe',
  'sftp.exe',
  'rsync.exe',
  'curl.exe',
  'wget.exe',
  'tar.exe',
  'gzip.exe',
  'unzip.exe',
  'zip.exe',
  '7z.exe',
  '7za.exe',
  'go.exe',
  'cargo.exe',
  'rustc.exe',
  'rustup.exe',
  'gcc.exe',
  'g++.exe',
  'cc.exe',
  'clang.exe',
  'clang++.exe',
  'cl.exe',
  'link.exe',
  'ld.exe',
  'ar.exe',
  'as.exe',
  'nm.exe',
  'objdump.exe',
  'strip.exe',
  'gdb.exe',
  'lldb.exe',
  'adb.exe',
  'fastboot.exe',
  'esbuild.exe',
  'tsc.exe',
  'npm.exe',
  'npx.exe',
  'pnpm.exe',
  'yarn.exe',
  'bun.exe',
  'deno.exe',
  'ruby.exe',
  'perl.exe',
  'php.exe',
  'lua.exe',
  'awk.exe',
  'gawk.exe',
  'sed.exe',
  'grep.exe',
  'rg.exe',
  'fd.exe',
  'find.exe',
  'sort.exe',
  'cat.exe',
  'ls.exe',
  'cp.exe',
  'mv.exe',
  'rm.exe',
  'mkdir.exe',
  'chmod.exe',
  'env.exe',
  'expr.exe',
  'tr.exe',
  'cut.exe',
  'head.exe',
  'tail.exe',
  'wc.exe',
  'diff.exe',
  'patch.exe',
  'xargs.exe',
  'm4.exe',
  'bison.exe',
  'flex.exe',
  'jq.exe',
  'sqlite3.exe',
  'psql.exe',
  'mysql.exe',
  'redis-cli.exe',
  'kubectl.exe',
  'helm.exe',
  'terraform.exe',
  'wrangler.exe',
  'ffmpeg.exe',
  'ffprobe.exe',
  'magick.exe',
  'convert.exe',
  // System services / CLI tools whose short exe names collide with Discord Detectable games
  'lms.exe', // Intel Local Management Service / LM Studio CLI vs. Last Man Standing
]);

/** Non-game titles that sometimes appear in Discord's detectable list */
const DISCORD_NON_GAME_TITLE_REGEX =
  /^(?:antigravity(?:\s*-?\s*x\s*64)?|m\s*remote\s*ng|putty(?:\s*ng)?|ultra\s*viewer(?:[_\s]*desktop)?|visual\s*studio\s*code|cursor|windsurf|google\s*drive.*|riot\s*client.*|league\s*client.*|discord.*|spotify|vlc|ollama|blender|obs\s*studio|streamlabs.*|photoshop|premiere\s*pro|after\s*effects|crosshair(?:\s*v\d+)?)$/i;

export interface CompactDiscordApp {
  id: string;
  name: string;
  aliases?: string[];
  steamId?: number;
  exes: string[];
}

export interface DiscordDetectableCacheFile {
  version: number;
  updatedAt: number;
  entries: CompactDiscordApp[];
}

export interface DiscordMatchResult {
  id: string;
  title: string;
  steamId: number | null;
  confidence: 'subpath' | 'exe' | 'disambiguated';
}

interface IndexedRule {
  app: CompactDiscordApp;
  pattern: string;
  hasSubpath: boolean;
}

type FetchLike = typeof fetch;

let cachePathOverride: string | null = null;
let fetchOverride: FetchLike | null = null;
let loadedFromDisk = false;
let cacheUpdatedAt = 0;
let syncPromise: Promise<boolean> | null = null;

let byBasename = new Map<string, IndexedRule[]>();
let byTitleNorm = new Map<string, CompactDiscordApp>();
let bySteamId = new Map<number, CompactDiscordApp>();

/**
 * Curated fallback list for popular non-Steam / regional PC games that are
 * missing from Discord's public detectable API (e.g. FC Online) or should
 * still be recognized immediately before the remote Discord cache syncs.
 */
export const BUILTIN_DETECTABLE_APPS: CompactDiscordApp[] = [
  {
    id: 'builtin-fc-online',
    name: 'FC Online',
    aliases: ['FC Online Vietnam', 'EA SPORTS FC Online', 'FIFA Online 4'],
    exes: ['fconline.exe', 'fifazf.exe', 'fczf.exe'],
  },
  {
    id: 'builtin-league-of-legends',
    name: 'League of Legends',
    aliases: ['LoL', 'Liên Minh Huyền Thoại'],
    exes: ['league of legends.exe', 'lol.exe', 'lolex.exe'],
  },
  {
    id: 'builtin-valorant',
    name: 'VALORANT',
    exes: ['win64/valorant-win64-shipping.exe', 'valorant-win64-shipping.exe'],
  },
  {
    id: 'builtin-genshin-impact',
    name: 'Genshin Impact',
    exes: ['genshinimpact.exe', 'yuanshen.exe'],
  },
  {
    id: 'builtin-honkai-star-rail',
    name: 'Honkai: Star Rail',
    exes: ['starrail.exe'],
  },
  {
    id: 'builtin-zenless-zone-zero',
    name: 'Zenless Zone Zero',
    exes: ['zenlesszonezero.exe'],
  },
  {
    id: 'builtin-wuthering-waves',
    name: 'Wuthering Waves',
    exes: [
      'wuthering waves.exe',
      'wuthering waves game/client/binaries/win64/client-win64-shipping.exe',
    ],
  },
  {
    id: 'builtin-crossfire',
    name: 'CrossFire',
    aliases: ['Đột Kích'],
    exes: ['crossfire.exe'],
  },
  {
    id: 'builtin-audition',
    name: 'Audition',
    exes: ['audition.exe'],
  },
];

function buildBasenameIndex(entries: CompactDiscordApp[]): Map<string, IndexedRule[]> {
  const nextMap = new Map<string, IndexedRule[]>();

  for (const app of entries) {
    for (const pattern of app.exes) {
      const normalized = normalizeExePattern(pattern);
      if (!normalized.endsWith('.exe')) continue;
      const slashIdx = normalized.lastIndexOf('/');
      const basename = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
      const hasSubpath = slashIdx >= 0;

      let bucket = nextMap.get(basename);
      if (!bucket) {
        bucket = [];
        nextMap.set(basename, bucket);
      }
      bucket.push({ app, pattern: normalized, hasSubpath });
    }
  }

  return nextMap;
}

const builtinByBasename = buildBasenameIndex(BUILTIN_DETECTABLE_APPS);

const GENERIC_FOLDER_TITLE_TOKENS = new Set([
  'game', 'games', 'save', 'saves', 'saved', 'savedgames', 'mygames', 'data',
  'userdata', 'user', 'users', 'config', 'configs', 'settings', 'local', 'roaming',
  'locallow', 'steam', 'windows', 'system', 'client', 'launcher', 'default', 'public',
  'shared', 'common', 'backup', 'backups', 'cache', 'temp', 'logs', 'crash',
  'crashes', 'update', 'updates', 'test', 'demo', 'beta', 'code', 'notes', 'media',
  'video', 'videos', 'music', 'images', 'photos', 'documents', 'downloads',
]);

function buildTitleAndSteamIndexes(entries: CompactDiscordApp[]): {
  titleMap: Map<string, CompactDiscordApp>;
  steamMap: Map<number, CompactDiscordApp>;
} {
  const titleMap = new Map<string, CompactDiscordApp>();
  const steamMap = new Map<number, CompactDiscordApp>();

  const registerTitle = (raw: string, app: CompactDiscordApp) => {
    const norm = normalizeAlphaNum(raw);
    if (norm.length < 4 || GENERIC_FOLDER_TITLE_TOKENS.has(norm)) return;
    const prev = titleMap.get(norm);
    // Prefer entry with a Steam ID, or exact primary name match
    if (!prev || (!prev.steamId && app.steamId)) {
      titleMap.set(norm, app);
    }
  };

  for (const app of entries) {
    if (DISCORD_NON_GAME_TITLE_REGEX.test(app.name)) continue;
    if (app.steamId && app.steamId > 0 && !steamMap.has(app.steamId)) {
      steamMap.set(app.steamId, app);
    }
    registerTitle(app.name, app);
    for (const alias of app.aliases || []) {
      registerTitle(alias, app);
    }
  }

  return { titleMap, steamMap };
}

const builtinIndexes = buildTitleAndSteamIndexes(BUILTIN_DETECTABLE_APPS);

export function configureDiscordDetectable(options: {
  cachePath?: string | null;
  fetchImpl?: FetchLike | null;
} = {}): void {
  if (options.cachePath !== undefined) {
    cachePathOverride = options.cachePath;
    loadedFromDisk = false;
  }
  if (options.fetchImpl !== undefined) {
    fetchOverride = options.fetchImpl;
  }
}

export function getDiscordDetectableCachePath(): string {
  if (cachePathOverride) return cachePathOverride;
  return path.join(getDbDir(), 'discord-detectable-cache.json');
}

function normalizeAlphaNum(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeExePattern(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function isGenericExeName(basename: string): boolean {
  const lower = basename.toLowerCase();
  if (GENERIC_GAME_EXE_NAMES.has(lower)) return true;
  if (lower.endsWith('.exe') && lower.slice(0, -4).length <= 2) {
    return true;
  }
  if (lower.endsWith('-win64-shipping.exe') || lower.endsWith('-win32-shipping.exe')) {
    return true;
  }
  return false;
}

/**
 * Compacts raw Discord `/applications/detectable` payload into a small,
 * Windows-only lookup list excluding launchers and known non-game apps.
 */
export function compactDiscordApplications(rawList: unknown): CompactDiscordApp[] {
  if (!Array.isArray(rawList)) return [];
  const result: CompactDiscordApp[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, any>;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const id = typeof raw.id === 'string' ? raw.id.trim() : String(raw.id || '');
    if (!name || !id) continue;
    if (DISCORD_NON_GAME_TITLE_REGEX.test(name)) continue;

    if (!Array.isArray(raw.executables)) continue;
    const exeSet = new Set<string>();
    for (const exe of raw.executables) {
      if (!exe || typeof exe !== 'object') continue;
      if (exe.os !== 'win32') continue;
      if (exe.is_launcher === true) continue;
      if (typeof exe.name !== 'string') continue;
      const pattern = normalizeExePattern(exe.name);
      if (!pattern.endsWith('.exe')) continue;
      exeSet.add(pattern);
    }

    if (exeSet.size === 0) continue;

    let steamId: number | undefined;
    if (Array.isArray(raw.third_party_skus)) {
      for (const sku of raw.third_party_skus) {
        if (sku && sku.distributor === 'steam' && sku.id) {
          const parsed = Number(sku.id);
          if (Number.isInteger(parsed) && parsed > 0) {
            steamId = parsed;
            break;
          }
        }
      }
    }

    const aliases = Array.isArray(raw.aliases)
      ? raw.aliases.filter((a: unknown): a is string => typeof a === 'string' && a.trim().length > 0)
      : undefined;

    result.push({
      id,
      name,
      ...(aliases && aliases.length > 0 ? { aliases } : {}),
      ...(steamId ? { steamId } : {}),
      exes: Array.from(exeSet),
    });
  }

  return result;
}

/** Rebuilds the in-memory lookup indexes from a compacted list. */
export function setDiscordDetectableEntries(entries: CompactDiscordApp[], updatedAt = Date.now()): void {
  byBasename = buildBasenameIndex(entries);
  const indexes = buildTitleAndSteamIndexes(entries);
  byTitleNorm = indexes.titleMap;
  bySteamId = indexes.steamMap;
  cacheUpdatedAt = updatedAt;
  loadedFromDisk = true;
}

export function clearDiscordDetectableIndex(): void {
  byBasename = new Map();
  byTitleNorm = new Map();
  bySteamId = new Map();
  cacheUpdatedAt = 0;
  loadedFromDisk = false;
}

export function getDiscordDetectableStats(): {
  ruleCount: number;
  basenameCount: number;
  updatedAt: number;
} {
  let ruleCount = 0;
  for (const list of byBasename.values()) {
    ruleCount += list.length;
  }
  return {
    ruleCount,
    basenameCount: byBasename.size,
    updatedAt: cacheUpdatedAt,
  };
}

/** Synchronously loads the local Discord cache file if present. */
export function loadDiscordDetectableCacheFromDisk(): boolean {
  if (loadedFromDisk) return byBasename.size > 0;
  loadedFromDisk = true;
  try {
    const cachePath = getDiscordDetectableCachePath();
    if (!fs.existsSync(cachePath)) return false;
    const raw = fs.readFileSync(cachePath, 'utf-8');
    const parsed = JSON.parse(raw) as DiscordDetectableCacheFile;
    if (!parsed || !Array.isArray(parsed.entries)) return false;
    setDiscordDetectableEntries(parsed.entries, Number(parsed.updatedAt) || 0);
    return byBasename.size > 0;
  } catch {
    return false;
  }
}

/**
 * Fetches Discord's public detectable applications list, compacts it,
 * writes it atomically to disk, and refreshes the in-memory index.
 */
export async function syncDiscordDetectableCache(options: {
  force?: boolean;
  maxAgeMs?: number;
  timeoutMs?: number;
} = {}): Promise<boolean> {
  loadDiscordDetectableCacheFromDisk();
  const maxAgeMs = options.maxAgeMs ?? DISCORD_CACHE_MAX_AGE_MS;
  if (!options.force && cacheUpdatedAt > 0 && Date.now() - cacheUpdatedAt < maxAgeMs && byBasename.size > 0) {
    return true;
  }
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    try {
      const doFetch = fetchOverride || fetch;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15000);
      let resp: Response;
      try {
        resp = await doFetch(DISCORD_DETECTABLE_API_URL, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!resp.ok) return false;
      const raw = await resp.json();
      const entries = compactDiscordApplications(raw);
      if (entries.length === 0) return false;

      const updatedAt = Date.now();
      const payload: DiscordDetectableCacheFile = {
        version: 1,
        updatedAt,
        entries,
      };

      const cachePath = getDiscordDetectableCachePath();
      fs.mkdirSync(path.dirname(cachePath), { recursive: true });
      const tmpPath = `${cachePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf-8');
      fs.renameSync(tmpPath, cachePath);

      setDiscordDetectableEntries(entries, updatedAt);
      return true;
    } catch {
      return false;
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

/** Initializes the local cache and triggers a background refresh if stale/missing. */
export function initDiscordDetectable(): void {
  loadDiscordDetectableCacheFromDisk();
  syncDiscordDetectableCache().catch(() => {});
}

function doesAppMatchContext(app: CompactDiscordApp, contextStrings: string[]): boolean {
  if (contextStrings.length === 0) return false;
  const candidates = [app.name, ...(app.aliases || [])]
    .map(normalizeAlphaNum)
    .filter((s) => s.length >= 3);
  if (candidates.length === 0) return false;

  for (const ctx of contextStrings) {
    const normCtx = normalizeAlphaNum(ctx);
    if (normCtx.length < 3) continue;
    for (const cand of candidates) {
      if (normCtx === cand || normCtx.includes(cand) || cand.includes(normCtx)) {
        return true;
      }
    }
  }
  return false;
}

function collectContextStrings(exePath?: string | null, cleanTitle?: string | null): string[] {
  const contexts: string[] = [];
  if (cleanTitle && cleanTitle.trim()) {
    contexts.push(cleanTitle.trim());
  }
  if (exePath) {
    const parts = path.normalize(exePath).split(path.sep).filter(Boolean);
    // Parent folder and grandparent folder (handles e.g. GameTitle/bin/win64/Game.exe)
    for (let i = parts.length - 2; i >= Math.max(0, parts.length - 4); i--) {
      const seg = parts[i];
      if (!seg || /^[a-zA-Z]:$/.test(seg)) continue;
      if (/^(?:bin|x64|x86|win64|win32|binaries|retail|_retail_|game|client)$/i.test(seg)) continue;
      contexts.push(seg);
    }
  }
  return contexts;
}

function pickUniqueApp(rules: IndexedRule[]): CompactDiscordApp | null {
  const unique = new Map<string, CompactDiscordApp>();
  for (const r of rules) {
    unique.set(r.app.id, r.app);
  }
  if (unique.size === 1) {
    return unique.values().next().value || null;
  }
  return null;
}

function matchRulesForExe(
  rules: IndexedRule[] | undefined,
  base: string,
  exePath?: string | null,
  cleanTitle?: string | null
): DiscordMatchResult | null {
  if (!rules || rules.length === 0) return null;

  const normalizedFullPath = exePath ? normalizeExePattern(exePath) : null;
  const stem = base.endsWith('.exe') ? base.slice(0, -4) : base;
  const effectiveCleanTitle =
    cleanTitle &&
    isGenericExeName(base) &&
    normalizeAlphaNum(cleanTitle) === normalizeAlphaNum(stem)
      ? null
      : cleanTitle;
  const contexts = collectContextStrings(exePath, effectiveCleanTitle);

  // 1. Subpath match (e.g. "_retail_/wow.exe" or "bin/x64/witcher3.exe")
  if (normalizedFullPath) {
    const subpathMatches = rules.filter(
      (r) => r.hasSubpath && normalizedFullPath.endsWith(`/${r.pattern}`)
    );
    if (subpathMatches.length > 0) {
      const uniqueSubpathApp = pickUniqueApp(subpathMatches);
      if (uniqueSubpathApp) {
        return {
          id: uniqueSubpathApp.id,
          title: uniqueSubpathApp.name,
          steamId: uniqueSubpathApp.steamId ?? null,
          confidence: 'subpath',
        };
      }
      const contextMatched = subpathMatches.find((r) => doesAppMatchContext(r.app, contexts));
      if (contextMatched) {
        return {
          id: contextMatched.app.id,
          title: contextMatched.app.name,
          steamId: contextMatched.app.steamId ?? null,
          confidence: 'disambiguated',
        };
      }
    }
  }

  // 2. Basename match (ONLY for rules without a required subpath; never drop subpath when exePath is unavailable)
  const basenameRules = rules.filter((r) => !r.hasSubpath);
  const uniqueApp = pickUniqueApp(basenameRules);
  if (uniqueApp && !isGenericExeName(base)) {
    return {
      id: uniqueApp.id,
      title: uniqueApp.name,
      steamId: uniqueApp.steamId ?? null,
      confidence: 'exe',
    };
  }

  // 3. Ambiguous or generic exe name: require parent folder or PE title disambiguation
  const disambiguated = basenameRules.find((r) => doesAppMatchContext(r.app, contexts));
  if (disambiguated) {
    return {
      id: disambiguated.app.id,
      title: disambiguated.app.name,
      steamId: disambiguated.app.steamId ?? null,
      confidence: 'disambiguated',
    };
  }

  return null;
}

/**
 * Matches a running Windows executable against the cached Discord Detectable list
 * and falls back to curated non-Steam/regional game rules (e.g. FC Online).
 * Avoids false positives on generic names (`Game.exe`, `Client.exe`, etc.) by
 * requiring subpath, parent folder, or PE title disambiguation.
 */
export function matchDiscordDetectableGame(
  foregroundExe: string,
  exePath?: string | null,
  cleanTitle?: string | null
): DiscordMatchResult | null {
  if (!foregroundExe) return null;
  loadDiscordDetectableCacheFromDisk();

  const base = path.basename(foregroundExe.trim()).toLowerCase();
  if (!base.endsWith('.exe')) return null;

  if (byBasename.size > 0) {
    const matched = matchRulesForExe(byBasename.get(base), base, exePath, cleanTitle);
    if (matched) return matched;
  }

  return matchRulesForExe(builtinByBasename.get(base), base, exePath, cleanTitle);
}

/**
 * Resolves a game title or save-folder name against cached Discord Detectable
 * applications (plus built-in regional games). Uses exact normalized alphanumeric
 * matching with minimum length and generic-token guards to avoid false positives.
 */
export function findDiscordDetectableByTitle(
  titleOrFolder: string
): { id: string; title: string; steamId: number | null } | null {
  const raw = String(titleOrFolder || '').trim();
  if (!raw || DISCORD_NON_GAME_TITLE_REGEX.test(raw)) return null;
  const norm = normalizeAlphaNum(raw);
  if (norm.length < 4 || GENERIC_FOLDER_TITLE_TOKENS.has(norm)) return null;

  loadDiscordDetectableCacheFromDisk();
  const app = byTitleNorm.get(norm) || builtinIndexes.titleMap.get(norm);
  if (!app || DISCORD_NON_GAME_TITLE_REGEX.test(app.name)) return null;
  return {
    id: app.id,
    title: app.name,
    steamId: app.steamId ?? null,
  };
}

/**
 * Resolves a Steam AppID against cached Discord Detectable metadata.
 */
export function findDiscordDetectableBySteamId(
  steamId: number
): { id: string; title: string; steamId: number } | null {
  if (!Number.isInteger(steamId) || steamId <= 0) return null;
  loadDiscordDetectableCacheFromDisk();
  const app = bySteamId.get(steamId) || builtinIndexes.steamMap.get(steamId);
  if (!app || DISCORD_NON_GAME_TITLE_REGEX.test(app.name)) return null;
  return {
    id: app.id,
    title: app.name,
    steamId,
  };
}
