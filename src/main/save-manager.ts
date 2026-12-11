import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import electronModule from 'electron';
import {
  getGameById,
  getGames,
  getGameByTitle,
  getGameByExeName,
  createGame,
  getSavePaths,
  addSavePath,
  removeSavePath,
  setSavePathEnabled,
  recordSaveBackup,
  getSaveBackups,
  getSaveBackupById,
  getSaveBackupByDir,
  countSaveBackups,
  deleteSaveBackupRow,
  updateSaveBackupRow,
  getSetting,
  setSetting,
} from './db.ts';
import { sanitizeTitleForFolder, normalizeForMatch, levenshteinDistance, FOLDER_ALIASES } from './media.ts';
import { searchSaveLocationsWeb } from './save-lookup-web.ts';
import { findNonSteamIdentityByTitle } from '../shared/game-identity.ts';

const ONLINE_ONLY_GAME_KEYS = new Set([
  't_leagueoflegends',
  't_valorant',
  't_roblox',
  't_fconline',
]);

export function isOnlineOnlyGameTitle(title: string): boolean {
  const identity = findNonSteamIdentityByTitle(title);
  return Boolean(identity && ONLINE_ONLY_GAME_KEYS.has(identity.gameKey));
}
import type {
  ActiveSaveProfile,
  Game,
  SaveBackup,
  SaveBackupResult,
  SaveBackupSourceResult,
  SaveBackupTrigger,
  SaveLocationCandidate,
  SaveProfileInfo,
  SaveProfileSwapResult,
  SaveRestoreResult,
  SavesListResult,
  VaultInfo,
} from '../shared/types.js';

// In Electron runtime, electronModule has shell. In test mode, fallback safely.
const electron = (typeof electronModule === 'object' && electronModule !== null ? electronModule : {}) as any;
const shell = electron.shell || {
  openPath: async (_p: string) => '',
};

// ==========================================
// Constants
// ==========================================

export const SETTING_VAULT_ROOT = 'save_vault_root';
export const DEFAULT_VAULT_ROOT = 'E:\\SaveVault';
export const MAX_AUTO_SESSION_BACKUPS = 1;
const VAULT_MARKER_FILE = 'gamevault.vault.json';
const POINTER_REL_PATH = path.join('GameVault', 'savevault.json');
const MANIFEST_FILE = 'manifest.json';
const DEFAULT_SAVE_DIR_NAMES = new Set([
  'save', 'saves', 'saved', 'savedata', 'savegames', 'save game', 'my games', 'gamedata', 'userdata',
]);
const IGNORED_CACHE_SUBDIRS = new Set([
  'shadercache', 'shadercache_dx12', 'd3dscache', 'pipelinecache', 'gpucache',
  'code cache', 'dawncache', 'webcache', 'crashdumps', 'crashes', 'dxvk-cache', 'grshadercache',
]);

/**
 * Derives the default Save Vault root as a sibling folder alongside the game
 * media/screenshots folder (e.g. `E:\Game` -> `E:\SaveVault`,
 * `G:\My Drive\GameVault` -> `G:\My Drive\SaveVault`).
 */
export function deriveVaultRootFromMediaDir(mediaBaseDir?: string | null): string {
  const trimmed = String(mediaBaseDir || '').trim();
  if (!trimmed) {
    return DEFAULT_VAULT_ROOT;
  }
  const resolved = path.resolve(trimmed);
  const parent = path.dirname(resolved);
  return path.join(parent, 'SaveVault');
}

export interface SaveManagerOptions {
  /** Override vault root (tests / one-off operations). */
  vaultRoot?: string;
  /** Override Documents dir used for the pointer file (tests). */
  documentsDir?: string;
}

// ==========================================
// Vault root resolution
// ==========================================

export function getDocumentsDir(options?: SaveManagerOptions): string {
  if (options?.documentsDir) return options.documentsDir;
  const envDir = process.env.GAMEVAULT_DOCUMENTS_DIR;
  if (envDir) return envDir;
  try {
    const app = electron.app;
    if (app && typeof app.getPath === 'function') {
      return app.getPath('documents');
    }
  } catch {
    // Not running inside Electron (tests / headless)
  }
  const home = process.env.USERPROFILE || process.env.HOME || '';
  return path.join(home, 'Documents');
}

function getPointerFilePath(options?: SaveManagerOptions): string {
  return path.join(getDocumentsDir(options), POINTER_REL_PATH);
}

function getDefaultVaultRoot(options?: SaveManagerOptions): string {
  // Place SaveVault alongside the configured media folder (sibling folder in the same parent)
  try {
    const mediaDir = getSetting('media_base_dir');
    if (mediaDir && mediaDir.trim()) {
      return deriveVaultRootFromMediaDir(mediaDir);
    }
  } catch {
    // DB may not be initialized yet
  }
  if (process.platform === 'win32' && (fs.existsSync('E:\\Game') || fs.existsSync('E:\\'))) {
    return DEFAULT_VAULT_ROOT;
  }
  return path.join(getDocumentsDir(options), 'GameVault', 'SaveVault');
}

function readPointerFile(options?: SaveManagerOptions): string | null {
  try {
    const pointerPath = getPointerFilePath(options);
    if (!fs.existsSync(pointerPath)) return null;
    const raw = fs.readFileSync(pointerPath, 'utf-8');
    const parsed = JSON.parse(raw);
    const root = typeof parsed?.vaultRoot === 'string' ? parsed.vaultRoot.trim() : '';
    return root && path.isAbsolute(root) ? root : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the active vault root: explicit option → app setting → pointer
 * file (written whenever the root changes, so a fresh install re-adopts the
 * old vault) → built-in default.
 */
export function resolveVaultRoot(options?: SaveManagerOptions): { root: string; configured: boolean } {
  if (options?.vaultRoot) {
    return { root: path.resolve(options.vaultRoot), configured: true };
  }
  const setting = getSetting(SETTING_VAULT_ROOT);
  if (setting) {
    return { root: setting, configured: true };
  }
  const pointer = readPointerFile(options);
  if (pointer) {
    return { root: pointer, configured: false };
  }
  return { root: getDefaultVaultRoot(options), configured: false };
}

function writeMarkerFile(vaultRoot: string): void {
  const markerPath = path.join(vaultRoot, VAULT_MARKER_FILE);
  const payload = {
    app: 'GameVault',
    version: 1,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(markerPath, JSON.stringify(payload, null, 2), 'utf-8');
}

function writePointerFile(vaultRoot: string, options?: SaveManagerOptions): void {
  const pointerPath = getPointerFilePath(options);
  fs.mkdirSync(path.dirname(pointerPath), { recursive: true });
  fs.writeFileSync(
    pointerPath,
    JSON.stringify({ vaultRoot, updatedAt: new Date().toISOString() }, null, 2),
    'utf-8'
  );
}

function ensureVaultDir(vaultRoot: string): void {
  fs.mkdirSync(vaultRoot, { recursive: true });
  const markerPath = path.join(vaultRoot, VAULT_MARKER_FILE);
  if (!fs.existsSync(markerPath)) {
    writeMarkerFile(vaultRoot);
  }
}

/**
 * Startup hook: if no vault root is stored yet (fresh install), adopt the one
 * advertised by the Documents pointer file so the old vault is recognized
 * immediately, and re-index its contents into the (possibly fresh) database.
 */
export function initSaveVault(options?: SaveManagerOptions): VaultInfo {
  const setting = getSetting(SETTING_VAULT_ROOT);
  if (!setting) {
    const pointer = readPointerFile(options);
    if (pointer) {
      setSetting(SETTING_VAULT_ROOT, pointer);
      try {
        reindexVault(pointer, options);
      } catch {
        // Adopting is still worthwhile even if re-index fails
      }
    }
  } else if (!options?.vaultRoot && !options?.documentsDir) {
    // Migrate legacy nested `<mediaDir>\SaveVault` (e.g. `E:\Game\SaveVault`)
    // to sibling `<parent>\SaveVault` if the nested folder has no backups yet.
    try {
      const mediaDir = getSetting('media_base_dir') || 'E:\\Game';
      const legacyNested = path.join(path.resolve(mediaDir), 'SaveVault');
      if (path.resolve(setting).toLowerCase() === legacyNested.toLowerCase() && countSaveBackups() === 0) {
        const hasRealBackupSlots =
          fs.existsSync(legacyNested) &&
          fs.readdirSync(legacyNested, { withFileTypes: true }).some((e) => e.isDirectory());
        if (!hasRealBackupSlots) {
          const siblingRoot = deriveVaultRootFromMediaDir(mediaDir);
          setSetting(SETTING_VAULT_ROOT, siblingRoot);
          if (fs.existsSync(legacyNested)) {
            const entries = fs.readdirSync(legacyNested);
            if (entries.every((name) => name === VAULT_MARKER_FILE)) {
              fs.rmSync(legacyNested, { recursive: true, force: true });
            }
          }
        }
      }
    } catch {
      // Migration is best-effort
    }
  }
  return getVaultInfo(options);
}

export function getVaultInfo(options?: SaveManagerOptions): VaultInfo {
  const { root, configured } = resolveVaultRoot(options);
  let isDirectory = false;
  let markerFound = false;
  try {
    isDirectory = fs.existsSync(root) && fs.statSync(root).isDirectory();
    if (isDirectory) {
      markerFound = fs.existsSync(path.join(root, VAULT_MARKER_FILE));
    }
  } catch {
    // stat failures leave both flags false
  }
  return {
    root,
    configured,
    markerFound,
    isDirectory,
    totalBackups: countSaveBackups(),
  };
}

/**
 * Sets (and creates) the vault root, writes the identification marker plus the
 * Documents pointer file, persists the choice and re-indexes any existing
 * vault content so switching to an old vault "just works".
 */
export function setVaultRoot(rootPath: string, options?: SaveManagerOptions): VaultInfo {
  const trimmed = String(rootPath || '').trim();
  if (!trimmed) {
    throw new Error('Vault root path is required');
  }
  const root = path.resolve(trimmed);
  ensureVaultDir(root);
  setSetting(SETTING_VAULT_ROOT, root);
  try {
    writePointerFile(root, options);
  } catch {
    // Pointer write is best-effort (e.g. Documents is redirected/readonly)
  }
  reindexVault(root, options);
  return getVaultInfo(options);
}

// ==========================================
// Helpers
// ==========================================

interface WalkStats {
  files: number;
  bytes: number;
}

const DETECT_WALK_CAP = 2000; // detection only needs "non-trivial folder" hints

export function isIgnoredCacheSubdir(name: string): boolean {
  return IGNORED_CACHE_SUBDIRS.has(name.toLowerCase());
}

function walkStats(dir: string, depth: number = 0, maxFiles: number = Infinity): WalkStats {
  const stats: WalkStats = { files: 0, bytes: 0 };
  if (depth > 32 || stats.files >= maxFiles) return stats;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return stats;
  }
  for (const entry of entries) {
    if (stats.files >= maxFiles) break;
    const fullPath = path.join(dir, entry.name);
    try {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (isIgnoredCacheSubdir(entry.name)) continue;
        const sub = walkStats(fullPath, depth + 1, maxFiles - stats.files);
        stats.files += sub.files;
        stats.bytes += sub.bytes;
      } else if (entry.isFile()) {
        stats.files++;
        stats.bytes += fs.statSync(fullPath).size;
      }
    } catch {
      // Unreadable entries are skipped
    }
  }
  return stats;
}

export interface FolderEvidence {
  files: number;
  bytes: number;
  saveLikeFiles: number;
  junkOnlyFiles: number;
}

const SAVE_LIKE_EXTS = new Set([
  '.sav', '.save', '.dat', '.bin', '.slot', '.sl2', '.vdf', '.json', '.xml', '.ini', '.cfg',
  '.db', '.sqlite', '.sqlite3', '.bak', '.rpgsave', '.rvdata2', '.sol', '.ess', '.fos', '.skse',
  '.bds', '.mcworld', '.wld', '.plr', '.ark', '.con', '.profile', '.sii', '.scs', '.nh', '.gvs',
  '.ltx', '.sav2', '.sv', '.usf', '.ugs', '.state',
]);
const JUNK_ONLY_EXTS = new Set(['.log', '.dmp', '.tmp', '.etl', '.exe', '.dll', '.pdb', '.pak', '.lnk', '.lock']);
const SAVE_NAME_RE = /(save|slot|profile|user|auto|quick|world|char|campaign|progress|remote|cloud|gameinfo|settings)/i;

export function inspectFolderEvidence(dir: string, depth: number = 0, state: FolderEvidence = { files: 0, bytes: 0, saveLikeFiles: 0, junkOnlyFiles: 0 }): FolderEvidence {
  if (depth > 10 || state.files >= DETECT_WALK_CAP) return state;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return state;
  }
  for (const entry of entries) {
    if (state.files >= DETECT_WALK_CAP) break;
    const fullPath = path.join(dir, entry.name);
    try {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (isIgnoredCacheSubdir(entry.name)) continue;
        inspectFolderEvidence(fullPath, depth + 1, state);
      } else if (entry.isFile()) {
        state.files++;
        state.bytes += fs.statSync(fullPath).size;
        const ext = path.extname(entry.name).toLowerCase();
        if (SAVE_LIKE_EXTS.has(ext) || SAVE_NAME_RE.test(entry.name) || ext === '') {
          state.saveLikeFiles++;
        } else if (JUNK_ONLY_EXTS.has(ext)) {
          state.junkOnlyFiles++;
        }
      }
    } catch {}
  }
  return state;
}

export function computeSaveFingerprint(sourcePaths: string[]): string {
  const records: string[] = [];
  const walk = (root: string, dir: string, depth: number) => {
    if (depth > 32 || records.length >= 20000) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (records.length >= 20000) break;
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (isIgnoredCacheSubdir(entry.name)) continue;
        walk(root, fullPath, depth + 1);
      } else if (entry.isFile()) {
        try {
          const st = fs.statSync(fullPath);
          const rel = path.relative(root, fullPath);
          records.push(`${root}|${rel}|${st.size}|${Math.floor(st.mtimeMs)}`);
        } catch {}
      }
    }
  };

  for (const sp of [...sourcePaths].sort()) {
    if (fs.existsSync(sp)) {
      walk(sp, sp, 0);
    }
  }
  return crypto.createHash('sha1').update(records.join('\n')).digest('hex');
}

function formatSlotTime(date: Date): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function sanitizeFolderBase(name: string): string {
  return sanitizeTitleForFolder(name) || 'save';
}

/**
 * Vault folder for a game: `<Sanitized Title>` — human browsable. When the
 * sanitized name collides with another game's folder, falls back to
 * `<Title> (id)`. An existing folder that already belongs to this game (via
 * manifest) is reused.
 */
function resolveGameVaultDir(vaultRoot: string, game: Game): string {
  const base = sanitizeFolderBase(game.title);
  const primary = path.join(vaultRoot, base);
  if (!fs.existsSync(primary)) {
    return primary;
  }
  // Folder exists: check whether it already belongs to this game
  try {
    const entries = fs.readdirSync(primary, { withFileTypes: true }).filter((e) => e.isDirectory());
    for (const slot of entries) {
      const manifestPath = path.join(primary, slot.name, MANIFEST_FILE);
      if (!fs.existsSync(manifestPath)) continue;
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      if (Number(manifest?.gameId) === game.id) {
        return primary;
      }
      // Distinct game with the same sanitized title owns this folder
      return path.join(vaultRoot, `${base} (${game.id})`);
    }
    // Empty folder with the same name — safe to claim
    return primary;
  } catch {
    return path.join(vaultRoot, `${base} (${game.id})`);
  }
}

function findUniqueSlotDir(gameDir: string, slotTime: string): string {
  let candidate = path.join(gameDir, slotTime);
  let counter = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(gameDir, `${slotTime}-${counter}`);
    counter++;
  }
  return candidate;
}

function readManifest(backupDir: string): any | null {
  try {
    const manifestPath = path.join(backupDir, MANIFEST_FILE);
    if (!fs.existsSync(manifestPath)) return null;
    return JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  } catch {
    return null;
  }
}

// ==========================================
// Save location detection
// ==========================================

export interface DetectOptions {
  documentsDir?: string;
  roamingDir?: string;
  localDir?: string;
  localLowDir?: string;
  savedGamesDir?: string;
  programDataDir?: string;
  publicDocsDir?: string;
  oneDriveDocsDir?: string;
  steamRoots?: string[];
  steamAppId?: number | null;
  /** Override exe path (defaults to game.exe_path). */
  exePath?: string;
  /** Additional root folders to scan one level deep. */
  extraRoots?: string[];
}

interface SlugHit {
  slug: string;
  reason: string;
}

const GENERIC_SLUG_TOKENS = new Set([
  'game', 'games', 'launcher', 'shipping', 'win64', 'win32', 'x64', 'x86', 'bin', 'binaries',
  'release', 'retail', 'steam', 'common', 'programfiles', 'programfilesx86', 'programdata',
  'users', 'documents', 'appdata', 'local', 'roaming', 'locallow', 'savedgames', 'mygames',
  'start', 'play', 'client', 'main', 'app', 'loader', 'bootstrapper', 'unreal', 'unity', 'engine',
]);

const CONTAINER_DIR_NAMES = new Set([
  'common', 'steamapps', 'games', 'my games', 'program files', 'program files (x86)',
  'xboxgames', 'epic games', 'gog games', 'ubisoft game launcher',
]);

export const IGNORED_VENDOR_DIRS = new Set([
  'microsoft', 'windows', 'nvidia', 'amd', 'intel', 'google', 'mozilla', 'adobe', 'apple',
  'discord', 'spotify', 'temp', 'tmp', 'd3dscache', 'crashdumps', 'packages', 'programs',
  'gamevault', 'savevault', 'onedrive', 'steam', 'epicgameslauncher', 'crashreportclient',
  'squirreltemp', 'pip', 'npm', 'python', 'jetbrains', 'vscode', 'node_modules', 'cache',
  'logs', 'crashes', 'shadercache', 'gpucache', 'webcache', 'toastnotification',
]);

const LAUNCHER_SUBDIR_NAMES = new Set([
  'bin', 'binaries', 'win64', 'win32', 'x64', 'x86', 'shipping', 'retail', 'release', 'game', 'launcher',
]);

function resolveInstallRoot(exePath: string | null | undefined): string | null {
  if (!exePath) return null;
  try {
    let dir = path.dirname(path.resolve(exePath));
    for (let i = 0; i < 4; i++) {
      const base = path.basename(dir).toLowerCase();
      const parent = path.dirname(dir);
      if (!parent || parent === dir) break;
      const parentBase = path.basename(parent).toLowerCase();
      if (CONTAINER_DIR_NAMES.has(parentBase) && !LAUNCHER_SUBDIR_NAMES.has(base)) {
        break;
      }
      if (LAUNCHER_SUBDIR_NAMES.has(base)) {
        dir = parent;
      } else {
        break;
      }
    }
    return dir;
  } catch {
    return null;
  }
}

function discoverSteamRoots(exePath?: string | null): string[] {
  const roots: string[] = [];
  const push = (dir: string | null | undefined) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (!roots.some((r) => r.toLowerCase() === resolved.toLowerCase()) && fs.existsSync(resolved)) {
      roots.push(resolved);
    }
  };
  if (exePath && /steamapps/i.test(exePath)) {
    const idx = exePath.toLowerCase().indexOf('steamapps');
    if (idx > 0) push(exePath.slice(0, idx));
  }
  const sysDrive = process.env.SYSTEMDRIVE || 'C:';
  push(path.join(sysDrive, 'Program Files (x86)', 'Steam'));
  push(path.join(sysDrive, 'Program Files', 'Steam'));
  push('D:\\Steam');
  push('E:\\Steam');
  return roots;
}

interface LocalGameHints {
  steamAppIds: number[];
  emuSavePaths: string[];
  unityCompany: string | null;
  unityProduct: string | null;
  unrealProjectNames: string[];
  installRoot: string | null;
}

function parseSteamIdString(raw: string): number | null {
  const n = parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 10 && n < 10_000_000_000 ? n : null;
}

function extractLocalGameHints(
  game: Game,
  exePath: string | null | undefined,
  steamRoots: string[],
  envDirs: { roaming: string; local: string; localLow: string; documents: string; savedGames: string; programData?: string; publicDocs?: string },
  explicitSteamAppId?: number | null
): LocalGameHints {
  const steamAppIds: number[] = [];
  const addAppId = (id: number | null | undefined) => {
    if (id && id >= 10 && !steamAppIds.includes(id)) steamAppIds.push(id);
  };
  addAppId(explicitSteamAppId);
  if (game.steam_id && game.steam_id > 0) addAppId(game.steam_id);

  const emuSavePaths: string[] = [];
  let unityCompany: string | null = null;
  let unityProduct: string | null = null;
  const unrealProjectNames: string[] = [];

  const installRoot = resolveInstallRoot(exePath);
  const dirsToCheck = Array.from(
    new Set([exePath ? path.dirname(path.resolve(exePath)) : null, installRoot].filter(Boolean) as string[])
  );

  for (const dir of dirsToCheck) {
    if (!fs.existsSync(dir)) continue;

    // 1. steam_appid.txt (in game dir or Goldberg steam_settings)
    for (const rel of ['steam_appid.txt', path.join('steam_settings', 'steam_appid.txt')]) {
      try {
        const p = path.join(dir, rel);
        if (fs.existsSync(p)) {
          addAppId(parseSteamIdString(fs.readFileSync(p, 'utf-8')));
        }
      } catch {}
    }

    // 2. Steam emu .ini configs (AppId + explicit SavePath)
    const iniFiles = [
      'steam_emu.ini', 'codex.ini', 'rune.ini', 'tenoke.ini', 'flt.ini',
      'ali213.ini', '3dmgame.ini', 'skidrow.ini', 'SmartSteamEmu.ini',
      path.join('steam_settings', 'configs.user.ini'),
    ];
    for (const rel of iniFiles) {
      try {
        const p = path.join(dir, rel);
        if (!fs.existsSync(p)) continue;
        const content = fs.readFileSync(p, 'utf-8');
        const appIdMatch = content.match(/^\s*(?:AppId|RealAppId|SteamAppId)\s*=\s*(\d+)/im);
        if (appIdMatch) addAppId(parseSteamIdString(appIdMatch[1]));
        const savePathMatch = content.match(/^\s*(?:SavePath|SaveFolder|UserSavePath)\s*=\s*([^\r\n;#]+)/im);
        if (savePathMatch) {
          let sp = savePathMatch[1].trim().replace(/^["']|["']$/g, '');
          if (sp && sp.toLowerCase() !== 'appdata' && sp.toLowerCase() !== 'default') {
            sp = sp
              .replace(/%APPDATA%/gi, envDirs.roaming)
              .replace(/%LOCALAPPDATA%/gi, envDirs.local)
              .replace(/%USERPROFILE%\\Documents/gi, envDirs.documents)
              .replace(/%DOCUMENTS%/gi, envDirs.documents)
              .replace(/%PROGRAMDATA%/gi, envDirs.programData || '');
            if (!path.isAbsolute(sp)) sp = path.resolve(dir, sp);
            if (fs.existsSync(sp) && !emuSavePaths.includes(sp)) {
              emuSavePaths.push(sp);
            }
          }
        }
      } catch {}
    }
  }

  if (installRoot && fs.existsSync(installRoot)) {
    // 4a. When exe is <Root>/<Project>/Binaries/Win64/*.exe, installRoot itself is <Project>
    const rootBase = path.basename(installRoot);
    if (
      rootBase &&
      rootBase.toLowerCase() !== 'engine' &&
      !CONTAINER_DIR_NAMES.has(rootBase.toLowerCase()) &&
      (fs.existsSync(path.join(installRoot, 'Content', 'Paks')) ||
        fs.existsSync(path.join(installRoot, 'Binaries', 'Win64')))
    ) {
      if (!unrealProjectNames.includes(rootBase)) {
        unrealProjectNames.push(rootBase);
      }
    }

    try {
      const children = fs.readdirSync(installRoot, { withFileTypes: true });
      for (const entry of children) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        // 3. Unity <Name>_Data/app.info (2 lines: CompanyName, ProductName)
        if (entry.name.endsWith('_Data')) {
          const appInfoPath = path.join(installRoot, entry.name, 'app.info');
          if (fs.existsSync(appInfoPath)) {
            const lines = fs
              .readFileSync(appInfoPath, 'utf-8')
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean);
            if (lines.length >= 2) {
              unityCompany = lines[0];
              unityProduct = lines[1];
            }
          }
        }
        // 4b. Unreal Engine project subfolder (<Project>/Content/Paks or <Project>/Binaries)
        if (entry.name.toLowerCase() !== 'engine') {
          const hasPaks = fs.existsSync(path.join(installRoot, entry.name, 'Content', 'Paks'));
          const hasBins = fs.existsSync(path.join(installRoot, entry.name, 'Binaries'));
          if ((hasPaks || hasBins) && !unrealProjectNames.includes(entry.name)) {
            unrealProjectNames.push(entry.name);
          }
        }
      }
    } catch {}
  }

  // 5. Steam appmanifest_*.acf lookup (matches installdir or game title)
  if (steamAppIds.length === 0 && steamRoots.length > 0) {
    const titleSlug = normalizeForMatch(game.title);
    const installSlug = installRoot ? normalizeForMatch(path.basename(installRoot)) : '';
    for (const steamRoot of steamRoots) {
      const steamappsDir = path.join(steamRoot, 'steamapps');
      if (!fs.existsSync(steamappsDir)) continue;
      try {
        const manifests = fs.readdirSync(steamappsDir).filter((f) => /^appmanifest_\d+\.acf$/i.test(f));
        for (const mf of manifests) {
          const raw = fs.readFileSync(path.join(steamappsDir, mf), 'utf-8');
          const idM = raw.match(/"appid"\s+"(\d+)"/i);
          const nameM = raw.match(/"name"\s+"([^"]+)"/i);
          const dirM = raw.match(/"installdir"\s+"([^"]+)"/i);
          if (!idM) continue;
          const mNameSlug = nameM ? normalizeForMatch(nameM[1]) : '';
          const mDirSlug = dirM ? normalizeForMatch(dirM[1]) : '';
          if (
            (mNameSlug && mNameSlug === titleSlug) ||
            (installSlug && mDirSlug && mDirSlug === installSlug)
          ) {
            addAppId(parseSteamIdString(idM[1]));
          }
        }
      } catch {}
    }
  }

  return {
    steamAppIds,
    emuSavePaths,
    unityCompany,
    unityProduct,
    unrealProjectNames,
    installRoot,
  };
}

function stripEditionSuffixes(title: string): string {
  return title
    .replace(/[™®©]/g, '')
    .replace(
      /\b(game of the year|goty|definitive|enhanced|complete|ultimate|deluxe|anniversary|special|remastered|collector'?s|director'?s cut)\s*(edition)?\b/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSlugs(game: Game, exePath?: string | null, hints?: LocalGameHints): SlugHit[] {
  const hits: SlugHit[] = [];
  const push = (value: string | null | undefined, reason: string) => {
    if (!value) return;
    const normalized = normalizeForMatch(value);
    if (!normalized || normalized.length < 3) return;
    if (GENERIC_SLUG_TOKENS.has(normalized)) return;
    if (hits.some((h) => h.slug === normalized)) return;
    hits.push({ slug: normalized, reason });
  };

  push(game.title, 'title');
  const strippedTitle = stripEditionSuffixes(game.title);
  if (strippedTitle && strippedTitle !== game.title) {
    push(strippedTitle, 'title');
  }
  const alias = FOLDER_ALIASES[game.title.trim().toLowerCase()];
  if (alias) push(alias, 'title');

  // Roman numeral <-> Arabic conversions (e.g. III <-> 3)
  const romanSwap = strippedTitle
    .replace(/\bVIII\b/g, '8')
    .replace(/\bVII\b/g, '7')
    .replace(/\bVI\b/g, '6')
    .replace(/\bIV\b/g, '4')
    .replace(/\bIII\b/g, '3')
    .replace(/\bII\b/g, '2');
  if (romanSwap !== strippedTitle) push(romanSwap, 'title');

  const rawExe = path.basename(String(exePath || game.exe_name || '')).replace(/\.exe$/i, '');
  const cleanExe = rawExe
    .replace(/[-_](win64|win32|x64|x86|shipping|retail|release|dx11|dx12|vulkan)/gi, '')
    .trim();
  push(rawExe, 'exe');
  if (cleanExe && cleanExe !== rawExe) push(cleanExe, 'exe');

  if (hints?.installRoot) {
    const rootName = path.basename(hints.installRoot);
    if (rootName && !CONTAINER_DIR_NAMES.has(rootName.toLowerCase())) {
      push(rootName, 'install_dir');
    }
  } else {
    const exeDir = path.basename(path.dirname(String(exePath || '')));
    if (exeDir && exeDir !== rawExe && !CONTAINER_DIR_NAMES.has(exeDir.toLowerCase())) {
      push(exeDir, 'install_dir');
    }
  }

  for (const proj of hints?.unrealProjectNames || []) {
    push(proj, 'unreal_project');
  }
  if (hints?.unityProduct) {
    push(hints.unityProduct, 'unity_appinfo');
  }

  return hits;
}

function scoreCandidate(folderName: string, slugs: SlugHit[]): { reason: string; confidence: 'high' | 'medium' | 'low' } | null {
  const normalized = normalizeForMatch(folderName);
  if (!normalized || GENERIC_SLUG_TOKENS.has(normalized)) return null;

  for (const hit of slugs) {
    if (normalized === hit.slug) {
      return { reason: hit.reason, confidence: 'high' };
    }
  }
  for (const hit of slugs) {
    // "contains" only counts for meaningful slugs to avoid noise (e.g. "GoW")
    if (hit.slug.length >= 5 && normalized.includes(hit.slug) && normalized.length <= hit.slug.length * 2 + 6) {
      return { reason: hit.reason, confidence: 'medium' };
    }
  }
  for (const hit of slugs) {
    if (hit.slug.length >= 6) {
      const maxDist = hit.slug.length >= 10 ? 2 : 1;
      const distance = levenshteinDistance(normalized, hit.slug);
      if (distance <= maxDist) {
        return { reason: hit.reason, confidence: 'low' };
      }
    }
  }
  return null;
}

export function listDirectories(root: string | undefined): string[] {
  if (!root) return [];
  try {
    if (!fs.existsSync(root)) return [];
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.isSymbolicLink())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

function pushCandidate(
  candidates: Map<string, SaveLocationCandidate>,
  dirPath: string,
  folderName: string,
  score: { reason: string; confidence: 'high' | 'medium' | 'low' }
): void {
  const resolved = path.resolve(dirPath);
  const evidence = inspectFolderEvidence(resolved);
  if (evidence.files === 0) return;
  // Anti-false-positive: skip folders containing only logs, crash dumps, or binaries
  if (evidence.saveLikeFiles === 0 && evidence.junkOnlyFiles === evidence.files) return;
  if (score.confidence === 'low' && score.reason !== 'install_dir' && evidence.saveLikeFiles === 0) return;

  if (candidates.has(resolved)) {
    const existing = candidates.get(resolved)!;
    const rank = { low: 0, medium: 1, high: 2 };
    if (rank[score.confidence] > rank[existing.confidence]) {
      existing.confidence = score.confidence;
      existing.matchReason = score.reason;
    }
    return;
  }
  candidates.set(resolved, {
    path: resolved,
    folderName,
    sizeBytes: evidence.bytes,
    fileCount: evidence.files,
    matchReason: score.reason,
    confidence: score.confidence,
  });
}

export function resolveUnrealSaveSubdirIfCleaner(dirPath: string): string | null {
  const ueSaveGames = path.join(dirPath, 'Saved', 'SaveGames');
  if (fs.existsSync(ueSaveGames)) {
    const st = walkStats(ueSaveGames, 0, DETECT_WALK_CAP);
    if (st.files > 0) return ueSaveGames;
  }
  return null;
}

/**
 * Heuristic + exact-metadata scan of Windows save locations:
 * - Unity `*_Data/app.info` (Company/Product in LocalLow)
 * - Unreal Engine `<Project>/Saved/SaveGames`
 * - Steam AppID (`steam_appid.txt`, `.ini` emu configs, `appmanifest_*.acf`, `userdata/<uid>/<appid>`)
 * - 1-level & 2-level (`<Root>/<Publisher>/<Game>`) scan across Documents, OneDrive, Saved Games,
 *   Roaming, Local, LocalLow, ProgramData, and Public Documents
 * - Strict evidence filtering to avoid empty/log/crash/binary-only false positives
 */
export function detectSaveLocations(game: Game, options: DetectOptions = {}): SaveLocationCandidate[] {
  const isTestSandbox = Boolean(
    options.documentsDir || options.roamingDir || options.localDir || options.localLowDir || options.savedGamesDir
  );
  const documents = options.documentsDir || getDocumentsDir(options);
  const profile = process.env.USERPROFILE || process.env.HOME || '';
  const roaming = options.roamingDir || process.env.APPDATA || path.join(profile, 'AppData', 'Roaming');
  const local = options.localDir || process.env.LOCALAPPDATA || path.join(profile, 'AppData', 'Local');
  const localLow = options.localLowDir || path.join(profile, 'AppData', 'LocalLow');
  const savedGames = options.savedGamesDir || path.join(profile, 'Saved Games');
  const programData = options.programDataDir ?? (isTestSandbox ? undefined : process.env.PROGRAMDATA || 'C:\\ProgramData');
  const publicDocs = options.publicDocsDir ?? (isTestSandbox ? undefined : 'C:\\Users\\Public\\Documents');
  const exePath = options.exePath !== undefined ? options.exePath : game.exe_path || null;
  const steamRoots = options.steamRoots ?? (isTestSandbox ? [] : discoverSteamRoots(exePath));

  let oneDriveDocs: string | undefined = options.oneDriveDocsDir;
  if (!oneDriveDocs && !isTestSandbox) {
    const od = process.env.OneDrive || process.env.OneDriveConsumer;
    if (od) {
      const candidateOd = path.join(od, 'Documents');
      if (path.resolve(candidateOd).toLowerCase() !== path.resolve(documents).toLowerCase()) {
        oneDriveDocs = candidateOd;
      }
    }
  }

  const hints = extractLocalGameHints(
    game,
    exePath,
    steamRoots,
    { roaming, local, localLow, documents, savedGames, programData, publicDocs },
    options.steamAppId
  );
  const slugs = buildSlugs(game, exePath, hints);
  const candidates = new Map<string, SaveLocationCandidate>();

  // 1. Exact Unity LocalLow/<Company>/<Product>
  if (hints.unityCompany && hints.unityProduct) {
    const unityDir = path.join(localLow, hints.unityCompany, hints.unityProduct);
    if (fs.existsSync(unityDir)) {
      pushCandidate(candidates, unityDir, hints.unityProduct, { reason: 'unity_appinfo', confidence: 'high' });
    }
  }

  // 2. Exact Unreal Engine <ProjectName>/Saved/SaveGames
  for (const proj of hints.unrealProjectNames) {
    for (const ueCandidate of [
      path.join(local, proj, 'Saved', 'SaveGames'),
      path.join(documents, 'My Games', proj, 'Saved', 'SaveGames'),
    ]) {
      if (fs.existsSync(ueCandidate)) {
        pushCandidate(candidates, ueCandidate, `${proj}\\Saved\\SaveGames`, {
          reason: 'unreal_project',
          confidence: 'high',
        });
      }
    }
  }

  // 3. Explicit Steam emu SavePath= configs
  for (const emuPath of hints.emuSavePaths) {
    pushCandidate(candidates, emuPath, path.basename(emuPath), { reason: 'emu_config', confidence: 'high' });
  }

  // 4. Exact Steam AppID userdata & SteamEmu save paths
  for (const appId of hints.steamAppIds) {
    const appIdStr = String(appId);
    for (const steamRoot of steamRoots) {
      const userdataDir = path.join(steamRoot, 'userdata');
      for (const uid of listDirectories(userdataDir)) {
        if (!/^\d+$/.test(uid)) continue;
        for (const sub of ['remote', 'local']) {
          const target = path.join(userdataDir, uid, appIdStr, sub);
          if (fs.existsSync(target)) {
            pushCandidate(candidates, target, `Steam\\${appIdStr}\\${sub}`, {
              reason: 'steam_userdata',
              confidence: 'high',
            });
          }
        }
      }
    }
    const emuAppIdDirs = [
      path.join(roaming, 'Goldberg SteamEmu Saves', appIdStr),
      path.join(roaming, 'GSE Saves', appIdStr),
      path.join(roaming, 'SmartSteamEmu', appIdStr),
      path.join(roaming, 'Steam', 'CODEX', appIdStr),
      path.join(roaming, 'EMPRESS', appIdStr),
      path.join(roaming, 'FLT', appIdStr),
      path.join(roaming, 'TENOKE', appIdStr),
      path.join(local, 'SKIDROW', appIdStr),
      path.join(documents, 'SKIDROW', appIdStr),
      ...(publicDocs
        ? [
            path.join(publicDocs, 'Steam', 'CODEX', appIdStr),
            path.join(publicDocs, 'Steam', 'RUNE', appIdStr),
            path.join(publicDocs, 'OnlineFix', appIdStr),
            path.join(publicDocs, 'EMPRESS', appIdStr),
          ]
        : []),
      ...(programData
        ? [path.join(programData, 'Steam', 'RLD!', appIdStr), path.join(programData, 'EMPRESS', appIdStr)]
        : []),
    ];
    for (const dir of emuAppIdDirs) {
      if (fs.existsSync(dir)) {
        pushCandidate(candidates, dir, path.basename(dir), { reason: 'steam_emu_appid', confidence: 'high' });
      }
    }
  }

  if (slugs.length > 0) {
    // 5. Standard per-user & system save roots (1-level + 2-level Publisher/Game)
    const roots: string[] = [
      path.join(documents, 'My Games'),
      documents,
      savedGames,
      roaming,
      local,
      localLow,
      ...(oneDriveDocs ? [path.join(oneDriveDocs, 'My Games'), oneDriveDocs] : []),
      ...(programData ? [programData] : []),
      ...(publicDocs ? [publicDocs] : []),
    ];

    const seenRoots = new Set<string>();
    for (const rootDir of roots) {
      if (!rootDir) continue;
      const resolvedRoot = path.resolve(rootDir);
      if (seenRoots.has(resolvedRoot.toLowerCase())) continue;
      seenRoots.add(resolvedRoot.toLowerCase());

      for (const name of listDirectories(resolvedRoot)) {
        if (IGNORED_VENDOR_DIRS.has(name.toLowerCase())) continue;
        const fullDir = path.join(resolvedRoot, name);
        const score = scoreCandidate(name, slugs);
        if (score) {
          const ueSub = resolveUnrealSaveSubdirIfCleaner(fullDir);
          if (ueSub) {
            pushCandidate(candidates, ueSub, `${name}\\Saved\\SaveGames`, score);
          } else {
            pushCandidate(candidates, fullDir, name, score);
          }
        } else {
          // 2-level check: <Root>/<Publisher or Developer>/<Game>
          for (const child of listDirectories(fullDir)) {
            if (IGNORED_VENDOR_DIRS.has(child.toLowerCase())) continue;
            const childScore = scoreCandidate(child, slugs);
            if (childScore) {
              const childFull = path.join(fullDir, child);
              const ueSub = resolveUnrealSaveSubdirIfCleaner(childFull);
              if (ueSub) {
                pushCandidate(candidates, ueSub, `${name}\\${child}\\Saved\\SaveGames`, childScore);
              } else {
                pushCandidate(candidates, childFull, `${name}\\${child}`, childScore);
              }
            }
          }
        }
      }
    }

    // 6. Folders inside the game's own install directory (never scan container roots like steamapps/common)
    if (exePath && fs.existsSync(exePath)) {
      const exeDir = path.dirname(path.resolve(exePath));
      const dirsToInspect = [exeDir, hints.installRoot].filter(Boolean) as string[];
      const seen = new Set<string>();
      for (const dir of dirsToInspect) {
        if (!dir || seen.has(dir.toLowerCase())) continue;
        seen.add(dir.toLowerCase());
        for (const name of listDirectories(dir)) {
          const isGeneric = DEFAULT_SAVE_DIR_NAMES.has(name.toLowerCase());
          const isSavedDir = name.toLowerCase() === 'saved';
          const score = scoreCandidate(name, slugs);
          if (score) {
            pushCandidate(candidates, path.join(dir, name), name, score);
          } else if (isGeneric || isSavedDir) {
            const subPath = path.join(dir, name);
            const evidence = inspectFolderEvidence(subPath);
            if (evidence.files > 0 && (evidence.saveLikeFiles > 0 || evidence.junkOnlyFiles < evidence.files)) {
              pushCandidate(candidates, subPath, name, {
                reason: 'install_dir',
                confidence: isSavedDir && fs.existsSync(path.join(subPath, 'SaveGames')) ? 'medium' : 'low',
              });
            }
          }
        }
      }
    }

    // 7. Caller-provided roots (power users / tests)
    for (const extra of options.extraRoots || []) {
      for (const name of listDirectories(extra)) {
        const score = scoreCandidate(name, slugs);
        if (score) {
          pushCandidate(candidates, path.join(extra, name), name, score);
        }
      }
    }
  }

  const confidenceRank = { high: 0, medium: 1, low: 2 };
  return Array.from(candidates.values()).sort((a, b) => {
    const rankDiff = confidenceRank[a.confidence] - confidenceRank[b.confidence];
    if (rankDiff !== 0) return rankDiff;
    return b.fileCount - a.fileCount;
  });
}

// ==========================================
// Backup
// ==========================================

/**
 * Copies every enabled save folder of the game into a fresh timestamped slot
 * inside the vault and records it. `manifest.json` inside the slot is the
 * restore source of truth (survives app/db deletion).
 */
export function backupSavesNow(
  gameId: number,
  note?: string,
  options: SaveManagerOptions & { trigger?: SaveBackupTrigger } = {}
): SaveBackupResult {
  const game = getGameById(gameId);
  if (!game) {
    throw new Error(`Game with id ${gameId} not found`);
  }

  const configuredPaths = getSavePaths(gameId).filter((p) => p.enabled === 1);
  if (configuredPaths.length === 0) {
    throw new Error('Chưa khai báo folder save nào cho game này');
  }

  const { root } = resolveVaultRoot(options);
  ensureVaultDir(root);
  const gameDir = resolveGameVaultDir(root, game);
  const slotTime = formatSlotTime(new Date());
  const backupDir = findUniqueSlotDir(gameDir, slotTime);
  fs.mkdirSync(backupDir, { recursive: true });

  const trigger = options.trigger || 'manual';
  const sources: SaveBackupSourceResult[] = [];
  const manifestSources: Array<{ sourcePath: string; folderName: string; files: number; bytes: number }> = [];

  configuredPaths.forEach((savePath, index) => {
    const sourcePath = savePath.source_path;
    const base: SaveBackupSourceResult = {
      sourcePath,
      status: 'copied',
      files: 0,
      bytes: 0,
    };

    if (!fs.existsSync(sourcePath)) {
      sources.push({ ...base, status: 'skipped_missing', error: 'Folder không tồn tại' });
      return;
    }

    const beforeCopy = walkStats(sourcePath);
    if (beforeCopy.files === 0) {
      sources.push({ ...base, status: 'skipped_empty', error: 'Folder trống' });
      return;
    }

    const destFolderName = `${index + 1}_${sanitizeFolderBase(path.basename(sourcePath))}`;
    const dest = path.join(backupDir, destFolderName);
    try {
      const resolvedSource = path.resolve(sourcePath);
      fs.cpSync(sourcePath, dest, {
        recursive: true,
        force: true,
        preserveTimestamps: true,
        filter: (src) => {
          if (path.resolve(src) === resolvedSource) return true;
          return !isIgnoredCacheSubdir(path.basename(src));
        },
      });
      const copied = walkStats(dest);
      sources.push({ ...base, status: 'copied', files: copied.files, bytes: copied.bytes });
      manifestSources.push({
        sourcePath,
        folderName: destFolderName,
        files: copied.files,
        bytes: copied.bytes,
      });
    } catch (err: any) {
      sources.push({
        ...base,
        status: 'error',
        files: 0,
        bytes: 0,
        error: String(err?.message || err),
      });
    }
  });

  const copiedSources = sources.filter((s) => s.status === 'copied');
  const totalFiles = copiedSources.reduce((acc, s) => acc + s.files, 0);
  const totalBytes = copiedSources.reduce((acc, s) => acc + s.bytes, 0);
  const fingerprint = computeSaveFingerprint(copiedSources.map((s) => s.sourcePath));

  const manifest = {
    app: 'GameVault',
    version: 1,
    gameId: game.id,
    gameTitle: game.title,
    exeName: game.exe_name ?? null,
    slotTime,
    trigger,
    note: note ?? null,
    createdAt: new Date().toISOString(),
    totalFiles,
    totalBytes,
    fingerprint,
    sources: manifestSources,
  };
  fs.writeFileSync(path.join(backupDir, MANIFEST_FILE), JSON.stringify(manifest, null, 2), 'utf-8');

  // Empty slots (all sources missing/empty) are not worth keeping
  if (copiedSources.length === 0) {
    try {
      fs.rmSync(backupDir, { recursive: true, force: true });
    } catch {}
    throw new Error('Không có dữ liệu save nào được sao chép (folder trống hoặc không tồn tại)');
  }

  const backup: SaveBackup = recordSaveBackup({
    game_id: game.id,
    backup_dir: backupDir,
    slot_time: slotTime,
    size_bytes: totalBytes,
    file_count: totalFiles,
    trigger,
    note: note ?? null,
  });

  return {
    backupId: backup.id,
    backupDir,
    slotTime,
    sources,
    totalFiles,
    totalBytes,
  };
}

// ==========================================
// Restore
// ==========================================

/**
 * Restores a backup slot back to the original save locations recorded in its
 * manifest. Before writing anything, the current save folders are backed up
 * (trigger `pre_restore`) so a bad restore can always be rolled back.
 */
export function restoreSaveBackup(backupId: number, options: SaveManagerOptions = {}): SaveRestoreResult {
  const backup = getSaveBackupById(backupId);
  if (!backup) {
    throw new Error(`Save backup with id ${backupId} not found`);
  }
  const backupDir = backup.backup_dir;
  if (!fs.existsSync(backupDir)) {
    throw new Error('Folder backup không còn tồn tại trong vault');
  }

  const manifest = readManifest(backupDir);
  const sources: Array<{ sourcePath: string; folderName: string }> = Array.isArray(manifest?.sources)
    ? manifest.sources
    : [];

  if (sources.length === 0) {
    throw new Error('Manifest của bản backup không hợp lệ hoặc thiếu danh sách nguồn');
  }

  // Safety net: snapshot current saves before overwriting them. Manifest
  // sources missing from the (possibly fresh) config are re-registered first,
  // so the snapshot covers everything restore is about to touch.
  let safetyBackupId: number | null = null;
  try {
    const configured = new Set(getSavePaths(backup.game_id).map((p) => path.resolve(p.source_path)));
    for (const source of sources) {
      if (!configured.has(path.resolve(source.sourcePath))) {
        addSavePath(backup.game_id, source.sourcePath, 'Khôi phục từ manifest');
      }
    }
    const safety = backupSavesNow(
      backup.game_id,
      `Tự động an toàn trước khi phục hồi ${backup.slot_time}`,
      { ...options, trigger: 'pre_restore' }
    );
    safetyBackupId = safety.backupId;
  } catch {
    // Nothing existing to protect (fresh install) — proceed without safety net
  }

  const restored: Array<{ sourcePath: string; files: number }> = [];
  const errors: string[] = [];

  for (const source of sources) {
    const sourceBackupDir = path.join(backupDir, source.folderName);
    if (!fs.existsSync(sourceBackupDir)) {
      errors.push(`Thiếu dữ liệu trong backup: ${source.folderName}`);
      continue;
    }
    try {
      fs.mkdirSync(path.dirname(source.sourcePath), { recursive: true });
      fs.cpSync(sourceBackupDir, source.sourcePath, {
        recursive: true,
        force: true,
        preserveTimestamps: true,
      });
      const stats = walkStats(source.sourcePath);
      restored.push({ sourcePath: source.sourcePath, files: stats.files });
    } catch (err: any) {
      errors.push(`${source.sourcePath}: ${String(err?.message || err)}`);
    }
  }

  return { restored, safetyBackupId, errors };
}

// ==========================================
// Backup management
// ==========================================

export function deleteSaveBackup(backupId: number): boolean {
  const backup = getSaveBackupById(backupId);
  if (!backup) {
    throw new Error(`Save backup with id ${backupId} not found`);
  }
  try {
    fs.rmSync(backup.backup_dir, { recursive: true, force: true });
  } catch {
    // Row deletion proceeds even if folder removal partially failed
  }
  return deleteSaveBackupRow(backupId);
}

export async function openSaveBackupFolder(backupId: number): Promise<boolean> {
  const backup = getSaveBackupById(backupId);
  if (!backup) return false;
  try {
    const result = await shell.openPath(backup.backup_dir);
    return result === '';
  } catch {
    return false;
  }
}

// ==========================================
// Vault re-index (adopt an existing vault)
// ==========================================

export interface ReindexSummary {
  vaultRoot: string;
  gamesFound: number;
  backupsReindexed: number;
  skippedSlots: number;
}

/**
 * Walks `<root>/<game folder>/<slot>/manifest.json` and rebuilds save_backups
 * rows (and missing game records) so an existing vault created by a previous
 * install is fully recognized again.
 */
export function reindexVault(rootPath?: string, options?: SaveManagerOptions): ReindexSummary {
  const root = rootPath || resolveVaultRoot(options).root;
  const summary: ReindexSummary = {
    vaultRoot: root,
    gamesFound: 0,
    backupsReindexed: 0,
    skippedSlots: 0,
  };

  if (!fs.existsSync(root) || !fs.existsSync(path.join(root, VAULT_MARKER_FILE))) {
    return summary;
  }

  const gameFolders = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);

  for (const gameFolder of gameFolders) {
    const gameDirPath = path.join(root, gameFolder);
    const slotDirs = fs
      .readdirSync(gameDirPath, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);

    for (const slot of slotDirs) {
      const backupDir = path.join(gameDirPath, slot);
      const manifest = readManifest(backupDir);
      if (!manifest?.gameTitle || !Array.isArray(manifest?.sources) || manifest.sources.length === 0) {
        summary.skippedSlots++;
        continue;
      }

      // Resolve the game record: by stored id, else by title (fresh install)
      let game = Number.isFinite(Number(manifest.gameId)) ? getGameById(Number(manifest.gameId)) : null;
      if (!game) {
        game = getGameByTitle(String(manifest.gameTitle));
      }
      if (!game && manifest.exeName) {
        game = getGameByExeName(String(manifest.exeName));
      }
      if (!game) {
        game = createGame({
          title: String(manifest.gameTitle),
          exe_name: manifest.exeName ?? null,
          status: 'playing',
        });
        summary.gamesFound++;
      }

      if (getSaveBackupByDir(backupDir)) {
        continue; // already indexed
      }

      const totalFiles = Number(manifest.totalFiles) || manifest.sources.reduce((a: number, s: any) => a + (Number(s.files) || 0), 0);
      const totalBytes = Number(manifest.totalBytes) || manifest.sources.reduce((a: number, s: any) => a + (Number(s.bytes) || 0), 0);

      recordSaveBackup({
        game_id: game.id,
        backup_dir: backupDir,
        slot_time: String(manifest.slotTime || slot),
        size_bytes: totalBytes,
        file_count: totalFiles,
        trigger: (['pre_restore', 'host_snapshot', 'my_save', 'auto_session'] as string[]).includes(manifest.trigger)
          ? manifest.trigger
          : 'manual',
        note: manifest.note ?? null,
      });
      summary.backupsReindexed++;
    }
  }

  return summary;
}

// ==========================================
// Save Profile & Swapper (Host vs My Save)
// ==========================================

let gameRunningCheckOverride: ((gameId: number) => boolean) | null = null;

export function setGameRunningCheck(fn: ((gameId: number) => boolean) | null): void {
  gameRunningCheckOverride = fn;
}

export function isGameRunning(gameId: number): boolean {
  if (gameRunningCheckOverride) {
    return gameRunningCheckOverride(gameId);
  }
  try {
    const trackerModule = require('./tracker.ts');
    const getTracker = trackerModule?.getTracker;
    if (typeof getTracker === 'function') {
      const tracker = getTracker();
      if (typeof tracker?.isGameTracking === 'function' && tracker.isGameTracking(gameId)) {
        return true;
      }
      const game = getGameById(gameId);
      if (!game) return false;
      const status = tracker.getStatus?.();
      if (status && status.isTracking) {
        const hasRealActiveGames = Array.isArray(status.activeGames);
        const realActiveGames = hasRealActiveGames
          ? status.activeGames.filter(
              (active: any) => active && active.trackingPlaytime !== false && active.state !== 'lobby'
            )
          : [];
        if (hasRealActiveGames) {
          const matched = realActiveGames.some(
            (active: any) =>
              active.gameId === gameId ||
              (active.title && active.title === game.title) ||
              (game.exe_name &&
                active.processName &&
                String(active.processName).toLowerCase() === game.exe_name.toLowerCase())
          );
          if (matched) return true;
        }
        if (!hasRealActiveGames || realActiveGames.length > 0) {
          if (status.activeGameTitle === game.title) return true;
          if (
            game.exe_name &&
            status.activeProcessName &&
            status.activeProcessName.toLowerCase() === game.exe_name.toLowerCase()
          ) {
            return true;
          }
        }
      }
    }
  } catch {
    // headless or test environment
  }
  return false;
}

export function getSaveProfileInfo(gameId: number): SaveProfileInfo {
  const raw = getSetting(`save_profile_${gameId}`);
  let parsed: any = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {}
  }
  const isRunning = isGameRunning(gameId);
  const backups = getSaveBackups(gameId);
  const latestHost = backups.find((b) => b.trigger === 'host_snapshot');
  const latestMy = backups.find((b) => b.trigger === 'my_save');

  let activeProfile: ActiveSaveProfile = parsed?.activeProfile ?? null;
  if (!activeProfile) {
    activeProfile = latestHost ? 'my_save' : 'host';
  }

  return {
    gameId,
    activeProfile,
    hostBackupId: parsed?.hostBackupId ?? latestHost?.id ?? null,
    myBackupId: parsed?.myBackupId ?? latestMy?.id ?? null,
    lastSwappedAt: parsed?.lastSwappedAt ?? null,
    isGameRunning: isRunning,
  };
}

export function setSaveProfileInfo(gameId: number, patch: Partial<SaveProfileInfo>): SaveProfileInfo {
  const current = getSaveProfileInfo(gameId);
  const updated: SaveProfileInfo = {
    ...current,
    ...patch,
  };
  setSetting(
    `save_profile_${gameId}`,
    JSON.stringify({
      activeProfile: updated.activeProfile,
      hostBackupId: updated.hostBackupId,
      myBackupId: updated.myBackupId,
      lastSwappedAt: updated.lastSwappedAt,
    })
  );
  return updated;
}

export function updateSaveBackupMetadata(
  backupId: number,
  patch: { note?: string | null; trigger?: SaveBackupTrigger }
): SaveBackup {
  const updated = updateSaveBackupRow(backupId, patch);
  if (!updated) {
    throw new Error(`Save backup with id ${backupId} not found`);
  }
  try {
    const manifestPath = path.join(updated.backup_dir, MANIFEST_FILE);
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
      if (patch.note !== undefined) manifest.note = patch.note;
      if (patch.trigger !== undefined) manifest.trigger = patch.trigger;
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
    }
  } catch {}
  return updated;
}

/**
 * Switch from host save to user's personal save:
 * 1. Ensure game is not running.
 * 2. Automatically snapshots current save folders as Host Save (if they exist and have files).
 * 3. Restores target personal save (targetBackupId, or latest 'my_save', or latest manual backup).
 * 4. Updates active profile to 'my_save'.
 */
export function switchToMySave(
  gameId: number,
  options: SaveManagerOptions & { targetBackupId?: number } = {}
): SaveProfileSwapResult {
  if (isGameRunning(gameId)) {
    throw new Error('Game đang chạy! Vui lòng thoát game trước khi đổi file save để tránh lỗi dữ liệu.');
  }

  const game = getGameById(gameId);
  if (!game) throw new Error(`Game with id ${gameId} not found`);

  const configuredPaths = getSavePaths(gameId).filter((p) => p.enabled === 1);
  if (configuredPaths.length === 0) {
    throw new Error('Chưa khai báo folder save nào cho game này');
  }

  // 1. Snapshot host save if files exist
  let hostBackupId: number | null = null;
  const hasFiles = configuredPaths.some((p) => fs.existsSync(p.source_path) && walkStats(p.source_path).files > 0);
  if (hasFiles) {
    try {
      const hostSnapshot = backupSavesNow(
        gameId,
        'Save gốc của máy này (Host Save - tự động sao lưu trước khi chuyển sang Save của tôi)',
        { ...options, trigger: 'host_snapshot' }
      );
      hostBackupId = hostSnapshot.backupId;
    } catch {
      // ignore empty
    }
  }

  // 2. Determine which backup to restore
  const backups = getSaveBackups(gameId);
  let targetId = options.targetBackupId;
  if (!targetId) {
    const mySave = backups.find((b) => b.trigger === 'my_save' && b.id !== hostBackupId);
    if (mySave) {
      targetId = mySave.id;
    } else {
      const manual = backups.find(
        (b) => (b.trigger === 'manual' || b.trigger === 'auto_session') && b.id !== hostBackupId
      );
      if (manual) {
        targetId = manual.id;
      }
    }
  }

  if (!targetId) {
    throw new Error(
      'Chưa có bản save cá nhân nào trong vault. Bạn có thể tạo bản sao lưu mới hoặc tải save từ Google Drive về trước.'
    );
  }

  // 3. Restore target personal backup
  const restoreRes = restoreSaveBackup(targetId, options);

  // 4. Update profile state
  const prevProfile = getSaveProfileInfo(gameId);
  setSaveProfileInfo(gameId, {
    activeProfile: 'my_save',
    hostBackupId: hostBackupId ?? prevProfile.hostBackupId,
    myBackupId: targetId,
    lastSwappedAt: new Date().toISOString(),
  });

  return {
    success: true,
    targetProfile: 'my_save',
    restoredBackupId: targetId,
    safetyBackupId: restoreRes.safetyBackupId,
    restored: restoreRes.restored,
    errors: restoreRes.errors,
  };
}

/**
 * Revert from user's save back to host save (return PC to host):
 * 1. Ensure game is not running.
 * 2. Snapshots current save as My Save so progress isn't lost.
 * 3. Restores host save snapshot.
 * 4. Updates active profile to 'host'.
 */
export function revertToHostSave(
  gameId: number,
  options: SaveManagerOptions = {}
): SaveProfileSwapResult {
  if (isGameRunning(gameId)) {
    throw new Error('Game đang chạy! Vui lòng thoát game trước khi hoàn trả save.');
  }

  const game = getGameById(gameId);
  if (!game) throw new Error(`Game with id ${gameId} not found`);

  // 1. Snapshot my progress
  let myBackupId: number | null = null;
  const configuredPaths = getSavePaths(gameId).filter((p) => p.enabled === 1);
  const hasFiles = configuredPaths.some((p) => fs.existsSync(p.source_path) && walkStats(p.source_path).files > 0);
  if (hasFiles) {
    try {
      const myBackup = backupSavesNow(
        gameId,
        'Tiến độ của tôi trước khi hoàn trả save cho máy này',
        { ...options, trigger: 'my_save' }
      );
      myBackupId = myBackup.backupId;
    } catch {
      // ignore
    }
  }

  // 2. Find host backup
  const profileInfo = getSaveProfileInfo(gameId);
  const backups = getSaveBackups(gameId);
  let hostBackup: SaveBackup | undefined;

  if (profileInfo.hostBackupId) {
    hostBackup = backups.find((b) => b.id === profileInfo.hostBackupId);
  }
  if (!hostBackup) {
    hostBackup = backups.find((b) => b.trigger === 'host_snapshot');
  }
  if (!hostBackup) {
    hostBackup = backups.find((b) => (b.note || '').toLowerCase().includes('host') || (b.note || '').toLowerCase().includes('máy này'));
  }

  if (!hostBackup) {
    throw new Error('Không tìm thấy bản snapshot save gốc của máy này để hoàn trả.');
  }

  // 3. Restore host backup
  const restoreRes = restoreSaveBackup(hostBackup.id, options);

  // 4. Update profile state
  setSaveProfileInfo(gameId, {
    activeProfile: 'host',
    hostBackupId: hostBackup.id,
    myBackupId: myBackupId ?? profileInfo.myBackupId,
    lastSwappedAt: new Date().toISOString(),
  });

  return {
    success: true,
    targetProfile: 'host',
    restoredBackupId: hostBackup.id,
    safetyBackupId: restoreRes.safetyBackupId,
    restored: restoreRes.restored,
    errors: restoreRes.errors,
  };
}

/**
 * 1-click apply of any backup into game with profile option
 */
export function applySaveBackup(
  gameId: number,
  backupId: number,
  asProfile?: ActiveSaveProfile,
  options: SaveManagerOptions = {}
): SaveProfileSwapResult {
  if (isGameRunning(gameId)) {
    throw new Error('Game đang chạy! Vui lòng thoát game trước khi đổi save.');
  }

  const restoreRes = restoreSaveBackup(backupId, options);

  if (asProfile === 'my_save') {
    setSaveProfileInfo(gameId, {
      activeProfile: 'my_save',
      myBackupId: backupId,
      lastSwappedAt: new Date().toISOString(),
    });
  } else if (asProfile === 'host') {
    setSaveProfileInfo(gameId, {
      activeProfile: 'host',
      hostBackupId: backupId,
      lastSwappedAt: new Date().toISOString(),
    });
  }

  return {
    success: true,
    targetProfile: (asProfile || 'custom') as any,
    restoredBackupId: backupId,
    safetyBackupId: restoreRes.safetyBackupId,
    restored: restoreRes.restored,
    errors: restoreRes.errors,
  };
}

/**
 * Downloads a backup from Google Drive and registers it into the vault as 'my_save'
 */
export async function downloadAndAdoptDriveBackup(
  gameId: number,
  drivePath: string,
  options?: SaveManagerOptions
): Promise<SaveBackup> {
  const game = getGameById(gameId);
  if (!game) throw new Error(`Game with id ${gameId} not found`);

  const { downloadBackupFromDrive } = require('./drive.ts');
  const { root } = resolveVaultRoot(options);
  const result = await downloadBackupFromDrive(drivePath, root);

  const manifest = readManifest(result.localDir);
  const totalFiles = manifest?.totalFiles || result.filesDownloaded;
  const totalBytes = manifest?.totalBytes || walkStats(result.localDir).bytes;
  const slotTime = manifest?.slotTime || path.basename(result.localDir);

  let existing = getSaveBackupByDir(result.localDir);
  if (!existing) {
    existing = recordSaveBackup({
      game_id: game.id,
      backup_dir: result.localDir,
      slot_time: slotTime,
      size_bytes: totalBytes,
      file_count: totalFiles,
      trigger: 'my_save',
      note: manifest?.note || 'Tải về từ Google Drive (Save của tôi)',
    });
  }
  return existing;
}

// ==========================================
// Post-session auto-backup & retention
// ==========================================

export interface AutoBackupSessionResult {
  status: 'backed_up' | 'unchanged' | 'no_paths' | 'skipped_error';
  backupId?: number;
  slotTime?: string;
  totalFiles?: number;
  autoRegisteredPaths?: string[];
  prunedCount?: number;
  error?: string;
}

/**
 * Automatically backs up a game's save files after a play session ends:
 * 1. If the game has no configured save paths yet, auto-discovers verified
 *    high-confidence paths (local heuristics + optional PCGamingWiki/web lookup)
 *    and registers them.
 * 2. Computes a fast file fingerprint; skips creating a duplicate slot if the
 *    saves on disk are identical to the latest backup.
 * 3. Creates an `auto_session` backup and prunes old `auto_session` slots beyond
 *    `maxRetention` (never touching manual/pre_restore/host_snapshot/my_save).
 */
export async function autoBackupAfterSession(
  gameId: number,
  options: SaveManagerOptions &
    DetectOptions & {
      durationMinutes?: number;
      enableWebLookup?: boolean;
      fetchImpl?: any;
      maxRetention?: number;
    } = {}
): Promise<AutoBackupSessionResult> {
  try {
    const game = getGameById(gameId);
    if (!game || isOnlineOnlyGameTitle(game.title)) {
      return { status: 'no_paths' };
    }

    const autoRegisteredPaths: string[] = [];
    const existingPaths = getSavePaths(gameId);

    if (existingPaths.length === 0) {
      const localCandidates = detectSaveLocations(game, options);
      const verifiedHigh = localCandidates.filter((c) => c.confidence === 'high' && c.fileCount > 0);

      for (const candidate of verifiedHigh) {
        try {
          addSavePath(gameId, candidate.path, `Tự nhận diện (${candidate.matchReason})`);
          autoRegisteredPaths.push(candidate.path);
        } catch {
          // ignore duplicate path errors
        }
      }

      if (autoRegisteredPaths.length === 0 && options.enableWebLookup !== false) {
        try {
          const webSummary = await searchSaveLocationsWeb(gameId, {
            exePath: options.exePath ?? game.exe_path ?? undefined,
            documentsDir: options.documentsDir,
            appData: options.roamingDir,
            localAppData: options.localDir,
            localLow: options.localLowDir,
            savedGamesDir: options.savedGamesDir,
            programData: options.programDataDir,
            steamAppId: options.steamAppId ?? (game.steam_id && game.steam_id > 0 ? game.steam_id : undefined),
            fetchImpl: options.fetchImpl,
          });
          for (const candidate of webSummary.candidates) {
            if (!candidate.selectable || !candidate.exists || candidate.confidence !== 'high') continue;
            const evidence = inspectFolderEvidence(candidate.resolvedPath);
            if (evidence.files === 0 || (evidence.saveLikeFiles === 0 && evidence.junkOnlyFiles === evidence.files)) {
              continue;
            }
            try {
              addSavePath(gameId, candidate.resolvedPath, `Tự nhận diện (${candidate.source})`);
              autoRegisteredPaths.push(candidate.resolvedPath);
            } catch {}
          }
        } catch {
          // web lookup failure must never block or throw in session-close hook
        }
      }
    }

    const enabledPaths = getSavePaths(gameId).filter((p) => p.enabled === 1);
    if (enabledPaths.length === 0) {
      return { status: 'no_paths', autoRegisteredPaths };
    }

    const existingSources = enabledPaths
      .map((p) => p.source_path)
      .filter((sp) => fs.existsSync(sp) && walkStats(sp, 0, 1).files > 0);
    if (existingSources.length === 0) {
      return { status: 'no_paths', autoRegisteredPaths };
    }

    const currentFingerprint = computeSaveFingerprint(existingSources);
    const latestBackup = getSaveBackups(gameId)[0];
    if (latestBackup) {
      const latestManifest = readManifest(latestBackup.backup_dir);
      if (latestManifest?.fingerprint && latestManifest.fingerprint === currentFingerprint) {
        return { status: 'unchanged', autoRegisteredPaths };
      }
    }

    const note =
      options.durationMinutes && options.durationMinutes > 0
        ? `Tự động sao lưu sau phiên chơi (${options.durationMinutes} phút)`
        : 'Tự động sao lưu sau phiên chơi';

    const backupRes = backupSavesNow(gameId, note, {
      ...options,
      trigger: 'auto_session',
    });

    const maxKeep = Math.max(1, options.maxRetention ?? MAX_AUTO_SESSION_BACKUPS);
    const autoSlots = getSaveBackups(gameId).filter((b) => b.trigger === 'auto_session');
    let prunedCount = 0;
    if (autoSlots.length > maxKeep) {
      for (const old of autoSlots.slice(maxKeep)) {
        try {
          if (deleteSaveBackup(old.id)) prunedCount++;
        } catch {}
      }
    }

    return {
      status: 'backed_up',
      backupId: backupRes.backupId,
      slotTime: backupRes.slotTime,
      totalFiles: backupRes.totalFiles,
      autoRegisteredPaths,
      prunedCount,
    };
  } catch (err: any) {
    return {
      status: 'skipped_error',
      error: String(err?.message || err),
    };
  }
}

export interface BatchSaveScanSummary {
  scannedGames: number;
  backedUpGames: number;
  alreadyUpToDate: number;
  noPathsFound: number;
  skippedOnlineOrBacklog: number;
  backedUpTitles: string[];
  errors: string[];
}

/**
 * Scans all non-backlog, non-online games in the active account's library:
 * auto-detects save folders where possible, creates a backup if new/changed,
 * and skips games with no detectable local save (so the user can add manually).
 */
export async function scanAndBackupAllGames(
  options: SaveManagerOptions &
    DetectOptions & {
      enableWebLookup?: boolean;
      fetchImpl?: any;
    } = {}
): Promise<BatchSaveScanSummary> {
  const games = getGames({});
  const summary: BatchSaveScanSummary = {
    scannedGames: 0,
    backedUpGames: 0,
    alreadyUpToDate: 0,
    noPathsFound: 0,
    skippedOnlineOrBacklog: 0,
    backedUpTitles: [],
    errors: [],
  };

  for (const game of games) {
    if (game.status === 'backlog' || isOnlineOnlyGameTitle(game.title)) {
      summary.skippedOnlineOrBacklog++;
      continue;
    }
    summary.scannedGames++;
    const res = await autoBackupAfterSession(game.id, {
      ...options,
      enableWebLookup: options.enableWebLookup ?? true,
    });
    if (res.status === 'backed_up') {
      summary.backedUpGames++;
      summary.backedUpTitles.push(game.title);
    } else if (res.status === 'unchanged') {
      summary.alreadyUpToDate++;
    } else if (res.status === 'no_paths') {
      summary.noPathsFound++;
    } else if (res.status === 'skipped_error' && res.error) {
      summary.errors.push(`${game.title}: ${res.error}`);
    }
  }

  return summary;
}

// ==========================================
// High-level composition used by IPC
// ==========================================

export function getSavesList(gameId: number, options?: SaveManagerOptions): SavesListResult {
  return {
    paths: getSavePaths(gameId),
    backups: getSaveBackups(gameId),
    vault: getVaultInfo(options),
    profileInfo: getSaveProfileInfo(gameId),
  };
}

export { addSavePath, removeSavePath, setSavePathEnabled };
