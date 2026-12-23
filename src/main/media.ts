import electronModule from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { MediaItem } from '../shared/types.ts';

// In Electron runtime, electronModule has shell. In test mode, fallback safely.
const electron = (typeof electronModule === 'object' && electronModule !== null ? electronModule : {}) as any;
const shell = electron.shell || {
  openPath: async (_p: string) => '',
};

// Production default stays E:\Game; GAMEVAULT_MEDIA_ROOT overrides it (tests / portable installs)
export const DEFAULT_MEDIA_ROOT = process.env.GAMEVAULT_MEDIA_ROOT || 'E:\\Game';

// Chosen during first-run setup / Settings ("đổi ổ lưu ảnh"): every resolver
// below falls back to this module root, so tracker/amd-watcher/main IPC
// callers automatically follow the user's configured media drive
let configuredMediaRoot: string | null = null;

export function setMediaBaseDir(dir?: string | null): void {
  const trimmed = (dir || '').trim();
  configuredMediaRoot = trimmed || null;
  // Root changed → any cached listing (keyed by the previous root) is stale
  invalidateMediaListCache();
}

/**
 * Effective media root for a call: explicit argument wins (tests / explicit
 * callers), otherwise the configured setting, otherwise the production default.
 */
export function resolveMediaRoot(explicit?: string | null): string {
  if (explicit && explicit.trim()) return explicit;
  if (configuredMediaRoot && configuredMediaRoot.trim()) return configuredMediaRoot;
  return DEFAULT_MEDIA_ROOT;
}

export function usableStorageFolder(dir?: string | null): dir is string {
  if (!dir || !path.isAbsolute(dir)) return false;
  try {
    if (!fs.statSync(dir).isDirectory()) return false;
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns true if `dir` points directly to the Windows system drive root (e.g. `C:\`, `c:/`, `C:`).
 */
export function isWindowsSystemDriveRoot(
  dir: string,
  systemDrive = process.env.SystemDrive || 'C:'
): boolean {
  const trimmed = (dir || '').trim();
  if (!/^[A-Za-z]:[\\/]*$/.test(trimmed)) return false;
  const dirLetter = trimmed.slice(0, 2).toUpperCase();
  const sysLetter = (systemDrive || 'C:').trim().slice(0, 2).toUpperCase();
  return dirLetter === sysLetter;
}

/**
 * Validates and ensures a user-selected storage directory exists and is genuinely writable.
 * Rejects relative paths and the Windows system drive root (`C:\`) with clear Vietnamese errors,
 * only invokes `mkdirSync` when the folder does not yet exist, and performs a write probe to
 * catch NTFS ACL restrictions that `fs.accessSync(..., W_OK)` misses on Windows.
 */
export function ensureUsableStorageFolder(
  dir: string,
  label = 'thư mục lưu trữ',
  options?: { systemDrive?: string }
): string {
  const trimmed = (dir || '').trim();
  if (!trimmed || !path.isAbsolute(trimmed)) {
    throw new Error(`Hãy chọn đường dẫn đầy đủ cho ${label}.`);
  }
  if (isWindowsSystemDriveRoot(trimmed, options?.systemDrive)) {
    throw new Error(
      `Không thể dùng trực tiếp thư mục gốc ổ hệ thống (${trimmed}). Hãy tạo hoặc chọn một thư mục con (ví dụ: D:\\GameVault hoặc C:\\Users\\<tên>\\Pictures\\GameVault).`
    );
  }
  if (!fs.existsSync(trimmed)) {
    try {
      fs.mkdirSync(trimmed, { recursive: true });
    } catch {
      throw new Error(
        `Không thể tạo ${label} tại "${trimmed}". Hãy chọn một thư mục khác có quyền ghi (tránh thư mục gốc ổ C:\\ hoặc thư mục hệ thống).`
      );
    }
  }
  if (!usableStorageFolder(trimmed)) {
    throw new Error(`Không thể ghi vào ${label} đã chọn ("${trimmed}").`);
  }
  const probePath = path.join(trimmed, `.gamevault-write-probe-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(probePath, '');
  } catch {
    throw new Error(
      `Không có quyền ghi vào ${label} ("${trimmed}"). Hãy chọn thư mục khác có quyền ghi (tránh thư mục gốc ổ C:\\ hoặc thư mục hệ thống).`
    );
  } finally {
    try {
      fs.unlinkSync(probePath);
    } catch {
      // Ignore cleanup errors if the probe file was never created
    }
  }
  return trimmed;
}

// Common aliases mapping shorthand or folder names to canonical titles and vice versa
export const FOLDER_ALIASES: Record<string, string> = {
  // Alias -> Canonical
  'pbz': 'Phantom Blade Zero',
  'crimsondersert': 'Crimson Desert',
  'ds2': 'Dead Space 2',
  'warhammer 40k': 'Warhammer 40000 Space Marine 2',
  'god of war raknarok': 'God of War Ragnarok',
  'horizonforbiddenwest': 'Horizon Forbidden West',
  'detroit become human': 'Detroit: Become Human',
  'ff7 rebirth': 'Final Fantasy VII Rebirth',
  'final fantasy vii rebirth': 'Final Fantasy VII Rebirth',
  'control resonant': 'Control',
  'the callisto protocol': 'The Callisto Protocol',
  '007 first light': '007 First Light',
  'mortal shell 2': 'Mortal Shell 2',
  'onimusha': 'Onimusha: The Way of the Sword',
  'tlou': 'The Last of Us Part I',
  'tlou-i': 'The Last of Us Part I',
  'tloui': 'The Last of Us Part I',

  // Canonical -> Common folder name on disk
  'the last of us part i': 'The Last of Us Part I',
  'phantom blade zero': 'PBZ',
  'crimson desert': 'CrimsonDersert',
  'dead space 2': 'DS2',
  'warhammer 40000 space marine 2': 'Warhammer 40k',
  'god of war ragnarok': 'God Of War Raknarok',
  'god of war ragnarök': 'God Of War Raknarok',
  'horizon forbidden west': 'HorizonForbiddenWest',
  'onimusha: the way of the sword': 'Onimusha',
};

/**
 * Sanitizes title for Windows folder naming.
 * Strips < > : " / \ | ? * and normalizes spaces.
 */
export function sanitizeTitleForFolder(title: string | null | undefined): string {
  if (!title || typeof title !== 'string') {
    return 'Unknown_Game';
  }
  const sanitized = title
    .replace(/[<>:"/\\|?*]/g, '')
    .trim()
    .replace(/\s+/g, ' ');

  return sanitized || 'Unknown_Game';
}

/**
 * Resolves folder alias (case-insensitive lookup).
 */
export function resolveFolderAlias(folderOrTitle: string): string {
  if (!folderOrTitle) return folderOrTitle;
  const key = folderOrTitle.trim().toLowerCase();
  return FOLDER_ALIASES[key] || folderOrTitle;
}

/**
 * Normalizes a string for alphanumeric comparison (strips non-alphanumerics, lowercase).
 */
export function normalizeForMatch(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Computes Levenshtein distance between two strings for fuzzy typo matching.
 */
export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const d: number[][] = [];

  for (let i = 0; i <= m; i++) d[i] = [i];
  for (let j = 0; j <= n; j++) d[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost
      );
    }
  }

  return d[m][n];
}

// Short-lived cache of the media folder listing: opening several game detail
// views in a row re-scanned baseDir (E:\Game on an HDD) each time, spinning
// the disk back up just to list the same directory names
const MEDIA_LIST_CACHE_TTL_MS = 60 * 1000;
let mediaListCache: { baseDir: string; at: number; directories: string[] } | null = null;

function listMediaDirectories(baseDir: string): string[] | null {
  if (mediaListCache && mediaListCache.baseDir === baseDir && Date.now() - mediaListCache.at < MEDIA_LIST_CACHE_TTL_MS) {
    return mediaListCache.directories;
  }
  let directories: string[];
  try {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    directories = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return null;
  }
  mediaListCache = { baseDir, at: Date.now(), directories };
  return directories;
}

async function listMediaDirectoriesAsync(baseDir: string): Promise<string[] | null> {
  if (mediaListCache && mediaListCache.baseDir === baseDir && Date.now() - mediaListCache.at < MEDIA_LIST_CACHE_TTL_MS) {
    return mediaListCache.directories;
  }
  let directories: string[];
  try {
    const entries = await fs.promises.readdir(baseDir, { withFileTypes: true });
    directories = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return null;
  }
  mediaListCache = { baseDir, at: Date.now(), directories };
  return directories;
}

/** Called whenever a new game media folder is created so the cache stays fresh. */
export function invalidateMediaListCache(baseDir?: string): void {
  if (!baseDir || mediaListCache?.baseDir === baseDir) {
    mediaListCache = null;
  }
}

/**
 * Matches a game title against a list of candidate folder names using multi-tier heuristics:
 * 1. Exact match (case-insensitive)
 * 2. Sanitized title match
 * 3. Alias dictionary resolution (both alias -> canonical and canonical -> alias)
 * 4. Normalized alphanumeric match (removes spaces, colons, hyphens)
 * 5. Levenshtein fuzzy match (distance <= 2 for titles of length >= 6)
 */
export function matchGameFolderName(gameTitle: string, candidateFolders: string[]): string | null {
  if (!gameTitle || !candidateFolders || candidateFolders.length === 0) {
    return null;
  }

  const titleLower = gameTitle.trim().toLowerCase();
  const sanitizedTitle = sanitizeTitleForFolder(gameTitle);
  const sanitizedLower = sanitizedTitle.toLowerCase();
  const normalizedTitle = normalizeForMatch(gameTitle);

  // Tier 1: Exact match (case-insensitive)
  for (const dir of candidateFolders) {
    if (dir.toLowerCase() === titleLower || dir.toLowerCase() === sanitizedLower) {
      return dir;
    }
  }

  // Tier 2: Check Alias Dictionary
  const aliasResolved = resolveFolderAlias(gameTitle);
  if (aliasResolved !== gameTitle) {
    const aliasLower = aliasResolved.toLowerCase();
    for (const dir of candidateFolders) {
      if (dir.toLowerCase() === aliasLower || normalizeForMatch(dir) === normalizeForMatch(aliasResolved)) {
        return dir;
      }
    }
  }

  // Check reverse alias lookup
  for (const [key, val] of Object.entries(FOLDER_ALIASES)) {
    if (key === titleLower || val.toLowerCase() === titleLower) {
      for (const dir of candidateFolders) {
        const dirLower = dir.toLowerCase();
        if (dirLower === key || dirLower === val.toLowerCase() || dirLower === resolveFolderAlias(key).toLowerCase()) {
          return dir;
        }
      }
    }
  }

  // Tier 3: Normalized match (removes spaces, punctuation)
  for (const dir of candidateFolders) {
    if (normalizeForMatch(dir) === normalizedTitle) {
      return dir;
    }
  }

  // Tier 4: Fuzzy Levenshtein match (distance <= 2 for titles of length >= 6)
  if (normalizedTitle.length >= 6) {
    for (const dir of candidateFolders) {
      const normDir = normalizeForMatch(dir);
      if (Math.abs(normDir.length - normalizedTitle.length) <= 3) {
        if (levenshteinDistance(normDir, normalizedTitle) <= 2) {
          return dir;
        }
      }
    }
  }

  return null;
}

/**
 * Scans baseDir using multi-tier heuristics to find the game's actual media folder.
 */
export function findGameFolder(gameTitle: string, baseDir: string = resolveMediaRoot()): string | null {
  if (!fs.existsSync(baseDir)) {
    return null;
  }

  try {
    const directories = listMediaDirectories(baseDir);
    if (!directories) return null;

    const matched = matchGameFolderName(gameTitle, directories);
    return matched ? path.join(baseDir, matched) : null;
  } catch (err) {
    console.warn(`[media] Failed to scan base directory ${baseDir}:`, err);
  }

  return null;
}

/**
 * Async version of findGameFolder that avoids blocking the main thread on slow HDDs.
 */
export async function findGameFolderAsync(
  gameTitle: string,
  baseDir: string = resolveMediaRoot()
): Promise<string | null> {
  if (!gameTitle) return null;
  try {
    await fs.promises.access(baseDir);
  } catch {
    return null;
  }

  try {
    const directories = await listMediaDirectoriesAsync(baseDir);
    if (!directories) return null;
    const matched = matchGameFolderName(gameTitle, directories);
    return matched ? path.join(baseDir, matched) : null;
  } catch (err) {
    console.warn(`[media] Failed to scan base directory ${baseDir}:`, err);
  }
  return null;
}

export interface EnsureFolderResult {
  folderName: string;
  fullPath: string;
}

/**
 * Ensures game media folder exists at baseDir/<SanitizedTitle>.
 * If a matching folder is found through heuristics, it is reused.
 * Otherwise creates a new sanitized folder.
 */
export function ensureGameFolder(
  gameTitle: string,
  baseDir: string = resolveMediaRoot(),
  existingFolder?: string | null
): EnsureFolderResult {
  if (existingFolder) {
    const fullPath = path.isAbsolute(existingFolder)
      ? existingFolder
      : path.join(baseDir, existingFolder);
    if (!fs.existsSync(fullPath)) {
      fs.mkdirSync(fullPath, { recursive: true });
    }
    return { folderName: path.basename(fullPath), fullPath };
  }

  // Check if folder already exists via multi-tier heuristics
  const existingPath = findGameFolder(gameTitle, baseDir);
  if (existingPath) {
    return {
      folderName: path.basename(existingPath),
      fullPath: existingPath,
    };
  }

  // Create new folder with sanitized title
  const folderName = sanitizeTitleForFolder(gameTitle);
  const fullPath = path.join(baseDir, folderName);
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true });
    invalidateMediaListCache(baseDir);
  }

  return { folderName, fullPath };
}

/**
 * Resolves the absolute path and folder name for a game's media folder.
 */
export function getGameFolderPath(
  gameTitle: string,
  baseDir: string = resolveMediaRoot(),
  existingFolder?: string | null
): EnsureFolderResult {
  return ensureGameFolder(gameTitle, baseDir, existingFolder);
}

/**
 * Opens an arbitrary directory in Windows Explorer using shell.openPath.
 */
export function openDirectoryPath(dirPath: string): Promise<boolean> {
  if (!dirPath || !fs.existsSync(dirPath)) {
    return Promise.resolve(false);
  }
  return shell
    .openPath(dirPath)
    .then((errorMessage: string | undefined) => {
      if (errorMessage) {
        console.error(`[media] Failed to open path ${dirPath}:`, errorMessage);
        return false;
      }
      return true;
    })
    .catch((err: unknown) => {
      console.error(`[media] Exception opening path ${dirPath}:`, err);
      return false;
    });
}

/**
 * Opens game media folder in Windows Explorer using shell.openPath.
 */
export function openMediaFolder(gameTitle: string, baseDir: string = resolveMediaRoot()): Promise<boolean> {
  const { fullPath } = ensureGameFolder(gameTitle, baseDir);
  return openDirectoryPath(fullPath);
}

export interface MediaFileInfo {
  filename: string;
  path: string;
  size: number;
  mtime: Date;
  type: 'image' | 'video';
}

export interface ScanResult {
  images: MediaFileInfo[];
  videos: MediaFileInfo[];
  totalCount: number;
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.heic', '.bmp', '.gif']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);
const DELETABLE_MEDIA_EXTS = new Set([
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  '.wmv',
  '.flv',
]);

/**
 * Moves a file to the OS Recycle Bin when supported (Electron runtime on local NTFS),
 * falling back to fs.unlinkSync in Node tests or on virtual drives (e.g. Google DriveFS G:).
 */
export async function trashOrUnlinkFile(targetPath: string): Promise<void> {
  if (typeof shell?.trashItem === 'function') {
    try {
      await shell.trashItem(targetPath);
      if (!fs.existsSync(targetPath)) {
        return;
      }
    } catch {
      // Fallback to unlinkSync below
    }
  }
  fs.unlinkSync(targetPath);
}

/**
 * Deletes a single local media file inside baseDir (Recycle Bin first, then unlink fallback).
 */
export async function deleteLocalMediaFile(
  filePath: string,
  baseDir: string = resolveMediaRoot()
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
      return { ok: false, error: 'Thiếu đường dẫn file cần xóa' };
    }
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(filePath);
    const rel = path.relative(resolvedBase, resolvedTarget);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      return { ok: false, error: 'Đường dẫn file nằm ngoài thư mục media' };
    }

    const ext = path.extname(resolvedTarget).toLowerCase();
    if (!DELETABLE_MEDIA_EXTS.has(ext)) {
      return { ok: false, error: 'Định dạng file không được phép xóa' };
    }

    if (!fs.existsSync(resolvedTarget)) {
      return { ok: false, error: 'File không còn tồn tại trên máy' };
    }
    const stat = fs.lstatSync(resolvedTarget);
    if (!stat.isFile()) {
      return { ok: false, error: 'Chỉ hỗ trợ xóa tệp media hợp lệ' };
    }

    await trashOrUnlinkFile(resolvedTarget);
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Không thể xóa file trên máy' };
  }
}

/**
 * Scans a directory for images and video files, ignoring system files and nested directories.
 * Results sorted by mtime descending (newest first).
 */
export function scanMediaFiles(folderPath: string): ScanResult {
  if (!fs.existsSync(folderPath)) {
    return { images: [], videos: [], totalCount: 0 };
  }

  const images: MediaFileInfo[] = [];
  const videos: MediaFileInfo[] = [];

  try {
    const files = fs.readdirSync(folderPath);

    for (const file of files) {
      // Ignore system files
      if (file.toLowerCase() === 'desktop.ini' || file.toLowerCase() === 'thumbs.db' || file.startsWith('.')) {
        continue;
      }

      const fullPath = path.join(folderPath, file);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) continue;

        const ext = path.extname(file).toLowerCase();
        if (IMAGE_EXTENSIONS.has(ext)) {
          images.push({
            filename: file,
            path: fullPath,
            size: stat.size,
            mtime: stat.mtime,
            type: 'image',
          });
        } else if (VIDEO_EXTENSIONS.has(ext)) {
          videos.push({
            filename: file,
            path: fullPath,
            size: stat.size,
            mtime: stat.mtime,
            type: 'video',
          });
        }
      } catch {
        // Skip unreadable files
      }
    }

    // Sort newest first
    images.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    videos.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
  } catch (err) {
    console.warn(`[media] Error scanning folder ${folderPath}:`, err);
  }

  return {
    images,
    videos,
    totalCount: images.length + videos.length,
  };
}

function parseFilenameDateFallback(filename: string): Date {
  // Match common screenshot timestamps like YYYYMMDD-HHMMSS or YYYY-MM-DD_HH-MM-SS
  const m = filename.match(/(20\d{2})[-_]?([01]\d)[-_]?([0-3]\d)(?:[-_T ]?([0-2]\d)([0-5]\d)([0-5]\d))?/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    const h = m[4] ? Number(m[4]) : 0;
    const mi = m[5] ? Number(m[5]) : 0;
    const s = m[6] ? Number(m[6]) : 0;
    const dt = new Date(y, mo, d, h, mi, s);
    if (!Number.isNaN(dt.getTime())) return dt;
  }
  return new Date(0);
}

/**
 * Async version of scanMediaFiles that avoids blocking the Electron main process
 * when scanning folders with hundreds or thousands of screenshots.
 * Enforces a soft time budget on stat() calls so slow HDDs never hang the UI.
 */
export async function scanMediaFilesAsync(folderPath: string, statBudgetMs: number = 2500): Promise<ScanResult> {
  try {
    await fs.promises.access(folderPath);
  } catch {
    return { images: [], videos: [], totalCount: 0 };
  }

  const images: MediaFileInfo[] = [];
  const videos: MediaFileInfo[] = [];

  try {
    const entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
    const candidates: Array<{ filename: string; fullPath: string; type: 'image' | 'video' }> = [];

    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      const file = entry.name;
      const lower = file.toLowerCase();
      if (lower === 'desktop.ini' || lower === 'thumbs.db' || file.startsWith('.')) {
        continue;
      }
      const ext = path.extname(file).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext)) {
        candidates.push({ filename: file, fullPath: path.join(folderPath, file), type: 'image' });
      } else if (VIDEO_EXTENSIONS.has(ext)) {
        candidates.push({ filename: file, fullPath: path.join(folderPath, file), type: 'video' });
      }
    }

    // Sort candidates newest-looking filename first so the first batches stat the newest shots
    candidates.sort((a, b) => b.filename.localeCompare(a.filename));

    const BATCH_SIZE = 12;
    const startedAt = Date.now();
    let i = 0;
    for (; i < candidates.length; i += BATCH_SIZE) {
      if (i > 0 && Date.now() - startedAt > statBudgetMs) {
        break;
      }
      const batch = candidates.slice(i, i + BATCH_SIZE);
      const stats = await Promise.all(
        batch.map((c) => fs.promises.stat(c.fullPath).catch(() => null))
      );
      for (let j = 0; j < batch.length; j++) {
        const stat = stats[j];
        if (!stat || stat.isDirectory()) continue;
        const item = batch[j];
        const info: MediaFileInfo = {
          filename: item.filename,
          path: item.fullPath,
          size: stat.size,
          mtime: stat.mtime,
          type: item.type,
        };
        if (item.type === 'image') images.push(info);
        else videos.push(info);
      }
    }

    // If budget exceeded on a huge HDD folder, include remaining entries immediately with parsed filename date
    for (; i < candidates.length; i++) {
      const item = candidates[i];
      const info: MediaFileInfo = {
        filename: item.filename,
        path: item.fullPath,
        size: 0,
        mtime: parseFilenameDateFallback(item.filename),
        type: item.type,
      };
      if (item.type === 'image') images.push(info);
      else videos.push(info);
    }

    images.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    videos.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
  } catch (err) {
    console.warn(`[media] Error scanning folder ${folderPath}:`, err);
  }

  return {
    images,
    videos,
    totalCount: images.length + videos.length,
  };
}

/**
 * Returns formatted media items for renderer, sorted by captureDate descending.
 * Uses game-media://local/<path> custom streaming protocol URLs.
 */
export async function getGameMedia(gameTitle: string, baseDir: string = resolveMediaRoot()): Promise<MediaItem[]> {
  const targetPath = (await findGameFolderAsync(gameTitle, baseDir)) || path.join(baseDir, sanitizeTitleForFolder(gameTitle));

  const { images, videos } = await scanMediaFilesAsync(targetPath);
  const allFiles = [...images, ...videos];

  // Sort overall newest first
  allFiles.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());

  return allFiles.map((file, idx) => {
    // Standardize URL with game-media protocol
    const normalizedSlashPath = file.path.replace(/\\/g, '/');
    const mediaUrl = `game-media://local/${encodeURIComponent(normalizedSlashPath)}`;

    return {
      id: `media_${idx}_${file.filename}`,
      name: file.filename,
      path: file.path,
      url: mediaUrl,
      type: file.type,
      size: file.size,
      createdAt: file.mtime.toISOString(),
      captureDate: file.mtime.toISOString(),
    };
  });
}
