import path from 'node:path';
import fs from 'node:fs';
import { getGameById, getLatestUnsyncedSaveBackups, getSaveBackupById, markSaveBackupDriveSynced } from './db.ts';
import { isOnlineOnlyGameTitle } from './save-manager.ts';
import { getValidGoogleAccessToken, type FetchLike } from './auth.ts';
import {
  resolveMediaRoot,
  sanitizeTitleForFolder,
  matchGameFolderName,
  resolveFolderAlias,
  findGameFolder,
  scanMediaFiles,
  deleteLocalMediaFile,
  trashOrUnlinkFile,
  openDirectoryPath,
} from './media.ts';
import { getGoogleDriveDesktopMediaDir } from './google-drive-desktop.ts';
import type {
  DriveMediaSyncResult,
  DriveMediaRestoreResult,
  DriveMediaStats,
  DriveMediaGameEntry,
  DriveGameMediaPreviewResult,
  DriveGameBackup,
  DriveStorageQuota,
  DriveMediaProgress,
  MediaItem,
  DeleteMediaFileTarget,
  DeleteMediaFileItemResult,
  DeleteMediaFilesResult,
} from '../shared/types.js';

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

function defaultFetch(): FetchLike {
  if (typeof globalThis.fetch === 'function') {
    return globalThis.fetch;
  }
  const electron = require('electron');
  const netFetch = electron?.net?.fetch;
  if (typeof netFetch === 'function') {
    return netFetch.bind(electron.net);
  }
  return fetch;
}

let driveFetchOverride: FetchLike | null = null;

export function configureDrive(options: { fetchImpl?: FetchLike } = {}): void {
  driveFetchOverride = options.fetchImpl ?? null;
}

async function driveFetch(): Promise<FetchLike> {
  return driveFetchOverride || defaultFetch();
}

async function authedHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const token = await getValidGoogleAccessToken();
  return { Authorization: `Bearer ${token}`, ...extra };
}

// ==========================================
// Folder hierarchy helpers
// ==========================================

async function findChild(folderId: string | null, name: string, useAppData = false): Promise<string | null> {
  const doFetch = await driveFetch();
  const headers = await authedHeaders();
  const defaultParent = useAppData ? 'appDataFolder' : 'root';
  const parentClause = folderId ? `'${folderId}' in parents` : `'${defaultParent}' in parents`;
  const spacesClause = useAppData ? '&spaces=appDataFolder' : '';
  const q = `name = '${name.replace(/'/g, "\\'")}' and trashed = false and ${parentClause}`;
  const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=files(id,name)${spacesClause}&pageSize=5`;
  const resp = await doFetch(url, { headers });
  if (!resp.ok) {
    if (resp.status === 403) {
      throw new Error(`Google Drive từ chối truy cập (403): Tài khoản Google cần cấp quyền Drive (drive.file). Vui lòng Đăng xuất rồi Đăng nhập lại, hoặc sử dụng Google Drive for Desktop.`);
    }
    throw new Error(`Drive lookup failed: ${resp.status}`);
  }
  const data = await resp.json();
  return data.files?.[0]?.id ?? null;
}

async function createFolder(name: string, parentId: string | null, useAppData = false): Promise<string> {
  const doFetch = await driveFetch();
  const headers = await authedHeaders({ 'Content-Type': 'application/json' });
  const defaultParent = useAppData ? 'appDataFolder' : 'root';
  const body: Record<string, any> = { name, mimeType: FOLDER_MIME, parents: [parentId ?? defaultParent] };
  const resp = await doFetch(DRIVE_API, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!resp.ok) {
    if (resp.status === 403) {
      throw new Error(`Google Drive từ chối tạo thư mục (403): Tài khoản Google cần cấp quyền Drive (drive.file). Vui lòng Đăng xuất rồi Đăng nhập lại, hoặc sử dụng Google Drive for Desktop.`);
    }
    throw new Error(`Drive folder create failed: ${resp.status}`);
  }
  const data = await resp.json();
  return data.id;
}

/** Ensures `<root>/<a>/<b>/...` exists under visible Drive (or appDataFolder), returns the leaf id. */
async function ensureFolderPath(segments: string[], useAppData = false): Promise<string> {
  let parent: string | null = null;
  for (const segment of segments) {
    const existing = await findChild(parent, segment, useAppData);
    parent = existing ?? (await createFolder(segment, parent, useAppData));
  }
  return parent as string;
}

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
  webViewLink?: string;
}

async function listFolder(folderId: string, useAppData = false, vaultRootsOnly = false): Promise<DriveFileEntry[]> {
  const doFetch = await driveFetch();
  const headers = await authedHeaders();
  const q = `'${folderId}' in parents and trashed = false` + (vaultRootsOnly ? " and name = 'GameVault'" : "");
  const spacesClause = useAppData ? '&spaces=appDataFolder' : '';
  const allFiles: DriveFileEntry[] = [];
  let pageToken: string | undefined;
  const seenTokens = new Set<string>();

  for (let page = 0; page < 50; page++) {
    const pageClause = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,mimeType,size,modifiedTime,thumbnailLink,webViewLink),nextPageToken')}${spacesClause}&pageSize=1000${pageClause}`;
    const resp = await doFetch(url, { headers });
    if (!resp.ok) {
      throw new Error(`Drive list failed: ${resp.status}`);
    }
    const data = await resp.json();
    const files: DriveFileEntry[] = Array.isArray(data.files) ? data.files : [];
    allFiles.push(...files);

    const next = typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : undefined;
    if (!next || seenTokens.has(next)) break;
    seenTokens.add(next);
    pageToken = next;
  }

  return allFiles;
}

// ==========================================
// Upload / download
// ==========================================

async function uploadFile(name: string, parentId: string, content: Buffer, mimeType = 'application/octet-stream'): Promise<string> {
  const doFetch = await driveFetch();
  const headers = await authedHeaders();
  const boundary = `gamevault-${Date.now()}`;
  const metadata = JSON.stringify({ name, parents: [parentId] });

  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
    ),
    content,
    Buffer.from(`\r\n--${boundary}--`),
  ]);

  const reqHeaders: Record<string, string> = {
    ...headers,
    'Content-Type': `multipart/related; boundary=${boundary}`,
  };

  const resp = await doFetch(`${DRIVE_UPLOAD_API}?uploadType=multipart`, {
    method: 'POST',
    headers: reqHeaders,
    body: body,
    signal: AbortSignal.timeout(120_000),
  });
  if (!resp.ok) {
    const errorText = await resp.text().catch(() => '');
    throw new Error(`Drive upload failed (${name}): ${resp.status} ${errorText}`);
  }
  const data = await resp.json();
  return data.id;
}

async function downloadFile(fileId: string): Promise<Buffer> {
  const doFetch = await driveFetch();
  const headers = await authedHeaders();
  const resp = await doFetch(`${DRIVE_API}/${fileId}?alt=media`, { headers });
  if (!resp.ok) {
    throw new Error(`Drive download failed: ${resp.status}`);
  }
  return Buffer.from(await resp.arrayBuffer());
}

export interface DriveSyncResult {
  drivePath: string;
  filesUploaded: number;
  bytesUploaded: number;
}

/**
 * Uploads a backup slot (the timestamped folder in the vault) to
 * `GameVault/Save Game/<Game>/<slot>/...` on the user's Google Drive.
 */
export async function uploadBackupToDrive(backupId: number, localBaseDir?: string): Promise<DriveSyncResult> {
  const backup = getSaveBackupById(backupId);
  if (!backup) {
    throw new Error(`Save backup with id ${backupId} not found`);
  }
  const backupDir = backup.backup_dir;
  if (!fs.existsSync(backupDir)) {
    throw new Error('Folder backup không còn tồn tại trong vault');
  }

  // drivePath = GameVault/Save Game/<Game>/<slot>
  const vaultRoot = localBaseDir || path.dirname(path.dirname(backupDir));
  const relative = path.relative(vaultRoot, backupDir).split(path.sep);
  const rootId = await ensureFolderPath(['GameVault', 'Save Game', ...relative]);

  let filesUploaded = 0;
  let bytesUploaded = 0;
  const uploadTasks: Array<{ name: string; parentId: string; fullPath: string }> = [];

  const collect = async (dir: string, parentId: string) => {
    const existingEntries = await listFolder(parentId);
    const existingFolders = new Map<string, string>();
    const existingFiles = new Map<string, number>();
    for (const item of existingEntries) {
      if (item.mimeType === FOLDER_MIME) {
        existingFolders.set(item.name, item.id);
      } else {
        existingFiles.set(item.name, Number(item.size || 0));
      }
    }

    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const subId = existingFolders.get(entry.name) ?? (await createFolder(entry.name, parentId));
        await collect(full, subId);
      } else if (entry.isFile()) {
        const statSize = fs.statSync(full).size;
        const remoteSize = existingFiles.get(entry.name);
        if (remoteSize !== undefined && remoteSize === statSize) {
          continue;
        }
        uploadTasks.push({ name: entry.name, parentId, fullPath: full });
      }
    }
  };
  await collect(backupDir, rootId);

  const UPLOAD_CONCURRENCY = 6;
  let cursor = 0;
  const worker = async () => {
    while (cursor < uploadTasks.length) {
      const idx = cursor++;
      const task = uploadTasks[idx];
      const content = fs.readFileSync(task.fullPath);
      await uploadFile(task.name, task.parentId, content);
      filesUploaded++;
      bytesUploaded += content.length;
    }
  };
  const workers = Array.from(
    { length: Math.min(UPLOAD_CONCURRENCY, Math.max(1, uploadTasks.length)) },
    () => worker()
  );
  await Promise.all(workers);

  try {
    markSaveBackupDriveSynced(backupId);
  } catch {}

  return { drivePath: `GameVault/Save Game/${relative.join('/')}`, filesUploaded, bytesUploaded };
}

export interface DriveSaveSyncResult {
  backupsUploaded: number;
  filesUploaded: number;
  bytesUploaded: number;
  errors: string[];
}

/**
 * Delta-syncs only the latest unsynced save backup per game to Google Drive.
 * Performs zero network requests when all latest backups are already synced.
 */
export async function syncUnsyncedSaveBackupsToDrive(): Promise<DriveSaveSyncResult> {
  const pending = [...getLatestUnsyncedSaveBackups()].sort((a, b) => (a.size_bytes || 0) - (b.size_bytes || 0));
  if (pending.length === 0) {
    return { backupsUploaded: 0, filesUploaded: 0, bytesUploaded: 0, errors: [] };
  }

  let backupsUploaded = 0;
  let filesUploaded = 0;
  let bytesUploaded = 0;
  const errors: string[] = [];

  for (const backup of pending) {
    if (!fs.existsSync(backup.backup_dir)) continue;
    const game = getGameById(backup.game_id);
    if (game && isOnlineOnlyGameTitle(game.title)) continue;
    try {
      const res = await uploadBackupToDrive(backup.id);
      backupsUploaded++;
      filesUploaded += res.filesUploaded;
      bytesUploaded += res.bytesUploaded;
    } catch (err: any) {
      errors.push(err?.message || `Không thể upload backup #${backup.id}`);
    }
  }

  return { backupsUploaded, filesUploaded, bytesUploaded, errors };
}

export interface DriveRestoreResult {
  localDir: string;
  filesDownloaded: number;
}

/**
 * Downloads a Drive mirror of a backup slot back into the vault (useful after
 * reinstalling the app on a new machine), returning the local slot folder.
 */
export async function downloadBackupFromDrive(drivePath: string, vaultRoot: string): Promise<DriveRestoreResult> {
  const segments = drivePath.split('/').filter(Boolean);
  let folderId: string | null = null;
  let isAppData = false;

  let rootChild = await findChild(null, segments[0], false);
  if (!rootChild) {
    rootChild = await findChild(null, segments[0], true);
    if (rootChild) isAppData = true;
  }
  if (!rootChild) {
    throw new Error(`Không tìm thấy '${segments[0]}' trên Drive`);
  }
  folderId = rootChild;

  for (let i = 1; i < segments.length; i++) {
    const child = await findChild(folderId, segments[i], isAppData);
    if (!child) {
      throw new Error(`Không tìm thấy '${segments[i]}' trên Drive`);
    }
    folderId = child;
  }

  const localRelative =
    segments[0] === 'GameVault' && segments[1] === 'Save Game'
      ? segments.slice(2)
      : segments.slice(1);
  const localDir = path.join(vaultRoot, ...localRelative);
  fs.mkdirSync(localDir, { recursive: true });

  let filesDownloaded = 0;
  const walk = async (driveFolderId: string, localFolder: string) => {
    const entries = await listFolder(driveFolderId, isAppData);
    for (const entry of entries) {
      if (entry.mimeType === FOLDER_MIME) {
        const sub = path.join(localFolder, entry.name);
        fs.mkdirSync(sub, { recursive: true });
        await walk(entry.id, sub);
      } else {
        const content = await downloadFile(entry.id);
        fs.writeFileSync(path.join(localFolder, entry.name), content);
        filesDownloaded++;
      }
    }
  };
  await walk(folderId, localDir);

  return { localDir, filesDownloaded };
}

// ==========================================
// Media / Screenshot Cloud Sync via Drive
// ==========================================

const VIDEO_EXTS = new Set([
  '.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.wmv', '.flv',
]);

const MEDIA_EXTS = new Set([
  // Images
  '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.heic',
  // Videos
  ...VIDEO_EXTS,
]);

export function isValidDriveFileId(id: string): boolean {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{4,128}$/.test(id);
}

export function isAllowedGoogleThumbUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'googleusercontent.com' ||
      host.endsWith('.googleusercontent.com') ||
      host === 'google.com' ||
      host.endsWith('.google.com')
    );
  } catch {
    return false;
  }
}

interface CachedDriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  thumbnailLink?: string;
  webViewLink?: string;
  cachedAt: number;
}

const DRIVE_META_CACHE_TTL_MS = 15 * 60 * 1000;
const driveFileMetaCache = new Map<string, CachedDriveFileMeta>();

function cacheDriveFileMeta(entry: DriveFileEntry): void {
  if (!entry?.id) return;
  if (driveFileMetaCache.size > 5000) {
    const now = Date.now();
    for (const [k, v] of driveFileMetaCache.entries()) {
      if (now - v.cachedAt > DRIVE_META_CACHE_TTL_MS || driveFileMetaCache.size > 4000) {
        driveFileMetaCache.delete(k);
      }
    }
  }
  driveFileMetaCache.set(entry.id, {
    id: entry.id,
    name: entry.name,
    mimeType: entry.mimeType,
    size: Number(entry.size || 0),
    thumbnailLink: entry.thumbnailLink,
    webViewLink: entry.webViewLink,
    cachedAt: Date.now(),
  });
}

function getMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.webp': return 'image/webp';
    case '.bmp': return 'image/bmp';
    case '.gif': return 'image/gif';
    case '.heic': return 'image/heic';
    case '.mp4': return 'video/mp4';
    case '.mov': return 'video/quicktime';
    case '.mkv': return 'video/x-matroska';
    case '.webm': return 'video/webm';
    case '.avi': return 'video/x-msvideo';
    case '.m4v': return 'video/x-m4v';
    case '.wmv': return 'video/x-ms-wmv';
    case '.flv': return 'video/x-flv';
    default: return 'application/octet-stream';
  }
}

const RESUMABLE_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MB

async function uploadResumableFile(
  name: string,
  parentId: string,
  filePath: string,
  fileSize: number,
  mimeType = 'application/octet-stream',
  onChunkUploaded?: (bytesUploadedDelta: number) => void
): Promise<string> {
  const doFetch = await driveFetch();
  const token = await getValidGoogleAccessToken();

  // 1. Initiate resumable upload session
  const initResp = await doFetch(`${DRIVE_UPLOAD_API}?uploadType=resumable`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(fileSize),
    },
    body: JSON.stringify({ name, parents: [parentId] }),
  });

  if (!initResp.ok) {
    const errorText = await initResp.text().catch(() => '');
    throw new Error(`Drive resumable init failed (${name}): ${initResp.status} ${errorText}`);
  }

  const uploadLocation = initResp.headers.get('location');
  if (!uploadLocation) {
    throw new Error(`Drive resumable init returned no Location header for ${name}`);
  }

  // 2. Upload chunks (8 MB chunks, multiple of 256 KiB)
  const CHUNK_SIZE = 8 * 1024 * 1024;
  const fd = fs.openSync(filePath, 'r');
  let start = 0;
  let fileId = '';

  try {
    const buffer = Buffer.alloc(CHUNK_SIZE);
    while (start < fileSize) {
      const bytesToRead = Math.min(CHUNK_SIZE, fileSize - start);
      fs.readSync(fd, buffer, 0, bytesToRead, start);
      const chunk = buffer.subarray(0, bytesToRead);
      const end = start + bytesToRead - 1;

      const chunkResp = await doFetch(uploadLocation, {
        method: 'PUT',
        headers: {
          'Content-Length': String(bytesToRead),
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        },
        body: chunk,
      });

      if (chunkResp.status === 200 || chunkResp.status === 201) {
        const data = await chunkResp.json();
        fileId = data.id;
        onChunkUploaded?.(bytesToRead);
        break;
      } else if (chunkResp.status === 308) {
        start += bytesToRead;
        onChunkUploaded?.(bytesToRead);
      } else {
        const errorText = await chunkResp.text().catch(() => '');
        throw new Error(`Drive resumable chunk failed (${name} [${start}-${end}]): ${chunkResp.status} ${errorText}`);
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  return fileId;
}

async function uploadMediaItem(
  name: string,
  parentId: string,
  filePath: string,
  fileSize: number,
  mimeType: string,
  onChunkUploaded?: (bytesUploadedDelta: number) => void
): Promise<string> {
  if (fileSize < RESUMABLE_THRESHOLD_BYTES) {
    const content = fs.readFileSync(filePath);
    const id = await uploadFile(name, parentId, content, mimeType);
    onChunkUploaded?.(content.length);
    return id;
  }
  return uploadResumableFile(name, parentId, filePath, fileSize, mimeType, onChunkUploaded);
}

async function downloadFileToDisk(
  fileId: string,
  destPath: string,
  onChunk?: (bytesChunk: number) => void,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    throw new Error('Aborted');
  }
  const doFetch = await driveFetch();
  const headers = await authedHeaders();
  const resp = await doFetch(`${DRIVE_API}/${fileId}?alt=media`, { headers, signal });
  if (!resp.ok) {
    throw new Error(`Drive download failed: ${resp.status}`);
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const partPath = `${destPath}.part`;

  try {
    if (resp.body && typeof (resp.body as any).getReader === 'function') {
      const reader = (resp.body as any).getReader();
      const fileStream = fs.createWriteStream(partPath);
      await new Promise<void>(async (resolve, reject) => {
        fileStream.on('finish', resolve);
        fileStream.on('error', reject);
        try {
          while (true) {
            if (signal?.aborted) {
              try {
                await reader.cancel();
              } catch {}
              fileStream.destroy();
              reject(new Error('Aborted'));
              return;
            }
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              fileStream.write(Buffer.from(value));
              onChunk?.(value.byteLength);
            }
          }
          fileStream.end();
        } catch (readErr) {
          fileStream.destroy();
          reject(readErr);
        }
      });
    } else {
      const buf = Buffer.from(await resp.arrayBuffer());
      if (signal?.aborted) {
        throw new Error('Aborted');
      }
      fs.writeFileSync(partPath, buf);
      onChunk?.(buf.length);
    }

    if (signal?.aborted) {
      throw new Error('Aborted');
    }
    fs.renameSync(partPath, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(partPath)) {
        fs.unlinkSync(partPath);
      }
    } catch {}
    throw err;
  }
}

function formatTransferSpeed(bytesPerSec: number): string {
  if (bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec < 1024 * 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  }
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatDualSize(transferred: number, total: number): { formattedTransferred: string; formattedTotal: string } {
  if (total >= 1024 * 1024 * 1024) {
    return {
      formattedTransferred: `${(transferred / (1024 * 1024 * 1024)).toFixed(2)} GB`,
      formattedTotal: `${(total / (1024 * 1024 * 1024)).toFixed(2)} GB`,
    };
  }
  return {
    formattedTransferred: `${(transferred / (1024 * 1024)).toFixed(1)} MB`,
    formattedTotal: `${(total / (1024 * 1024)).toFixed(1)} MB`,
  };
}

export interface ActiveMediaSyncStatus {
  isRunning: boolean;
  type?: 'upload' | 'download';
  progress?: DriveMediaProgress | null;
  result?: any;
  error?: string | null;
}

let activeMediaSync: {
  type: 'upload' | 'download';
  progress: DriveMediaProgress | null;
  promise: Promise<any>;
  abortController: AbortController;
} | null = null;

export function cancelDriveMediaSync(): boolean {
  if (activeMediaSync) {
    activeMediaSync.abortController.abort();
    return true;
  }
  return false;
}

let lastCompletedSync: {
  type: 'upload' | 'download';
  result?: any;
  error?: string | null;
} | null = null;

export function getActiveMediaSyncStatus(): ActiveMediaSyncStatus {
  if (activeMediaSync) {
    return {
      isRunning: true,
      type: activeMediaSync.type,
      progress: activeMediaSync.progress,
    };
  }
  if (lastCompletedSync) {
    return {
      isRunning: false,
      type: lastCompletedSync.type,
      result: lastCompletedSync.result,
      error: lastCompletedSync.error,
    };
  }
  return { isRunning: false };
}

/**
 * Fast local mirror to Google Drive for Desktop (e.g. G:\My Drive\GameVault).
 * Avoids network latency, API rate limits, and 403 token scope restrictions.
 */
async function syncMediaToLocalGoogleDrive(
  desktopMediaDir: string,
  baseDir: string,
  options: {
    gameTitle?: string;
    onProgress?: (progress: DriveMediaProgress) => void;
  }
): Promise<DriveMediaSyncResult> {
  options.onProgress?.({
    type: 'upload',
    current: 0,
    total: 0,
    percent: 0,
    currentFile: 'Đang kiểm tra file media mới...',
    currentGame: 'Đang quét Google Drive ảo (G:)...',
    bytesTransferred: 0,
    totalBytes: 0,
    speedBytesPerSec: 0,
    formattedSpeed: '0 KB/s',
    formattedTransferred: '0 MB',
    formattedTotal: '0 MB',
  });

  let foldersToProcess: string[] = [];
  if (options.gameTitle) {
    foldersToProcess = [options.gameTitle];
  } else {
    try {
      foldersToProcess = fs.readdirSync(baseDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
    } catch {
      foldersToProcess = [];
    }
  }

  interface LocalTask {
    gameName: string;
    fileName: string;
    srcPath: string;
    destPath: string;
    size: number;
  }
  const tasks: LocalTask[] = [];

  for (const gameName of foldersToProcess) {
    const srcDir = path.join(baseDir, gameName);
    if (!fs.existsSync(srcDir)) continue;
    const destDir = path.join(desktopMediaDir, gameName);

    let files: fs.Dirent[] = [];
    try {
      files = fs.readdirSync(srcDir, { withFileTypes: true })
        .filter((f) => f.isFile() && MEDIA_EXTS.has(path.extname(f.name).toLowerCase()));
    } catch {
      continue;
    }

    for (const f of files) {
      const srcPath = path.join(srcDir, f.name);
      const destPath = path.join(destDir, f.name);
      let size = 0;
      let needCopy = true;
      try {
        const srcStat = fs.statSync(srcPath);
        size = srcStat.size;
        if (fs.existsSync(destPath)) {
          const destStat = fs.statSync(destPath);
          if (destStat.size === srcStat.size) {
            needCopy = false;
          }
        }
      } catch {}

      if (needCopy) {
        tasks.push({
          gameName,
          fileName: f.name,
          srcPath,
          destPath,
          size,
        });
      }
    }
  }

  const totalFiles = tasks.length;
  const totalBytes = tasks.reduce((sum, t) => sum + t.size, 0);

  if (totalFiles === 0) {
    options.onProgress?.({
      type: 'upload',
      current: 0,
      total: 0,
      percent: 100,
      currentFile: 'Đã đồng bộ đầy đủ',
      currentGame: 'Toàn bộ file đã có trên Google Drive',
      bytesTransferred: 0,
      totalBytes: 0,
      speedBytesPerSec: 0,
      formattedSpeed: '0 KB/s',
      formattedTransferred: '0 MB',
      formattedTotal: '0 MB',
    });
    return {
      gamesProcessed: foldersToProcess.length,
      filesUploaded: 0,
      bytesUploaded: 0,
    };
  }

  let filesUploaded = 0;
  let bytesUploaded = 0;
  const errors: string[] = [];
  const processedGames = new Set<string>();

  const syncStartTime = Date.now();
  let lastSpeedSampleTime = syncStartTime;
  let lastBytesSample = 0;
  let currentSpeed = 0;

  const emitProgress = (fileName: string, gameName: string, processedCount: number) => {
    const now = Date.now();
    const elapsed = (now - lastSpeedSampleTime) / 1000;
    if (elapsed >= 0.2) {
      currentSpeed = Math.max(0, (bytesUploaded - lastBytesSample) / elapsed);
      lastSpeedSampleTime = now;
      lastBytesSample = bytesUploaded;
    }
    const { formattedTransferred, formattedTotal } = formatDualSize(bytesUploaded, totalBytes);
    const percent = totalBytes > 0
      ? Math.min(100, Math.round((bytesUploaded / totalBytes) * 100))
      : Math.min(100, Math.round((processedCount / totalFiles) * 100));

    const prog: DriveMediaProgress = {
      type: 'upload',
      current: processedCount,
      total: totalFiles,
      percent,
      currentFile: fileName,
      currentGame: gameName,
      bytesTransferred: bytesUploaded,
      totalBytes,
      speedBytesPerSec: Math.round(currentSpeed),
      formattedSpeed: formatTransferSpeed(currentSpeed),
      formattedTransferred,
      formattedTotal,
    };
    if (activeMediaSync) {
      activeMediaSync.progress = prog;
    }
    options.onProgress?.(prog);
  };

  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    emitProgress(task.fileName, task.gameName, i);
    try {
      fs.mkdirSync(path.dirname(task.destPath), { recursive: true });
      fs.copyFileSync(task.srcPath, task.destPath);
      bytesUploaded += task.size;
      filesUploaded++;
      processedGames.add(task.gameName);
    } catch (err: any) {
      errors.push(`Lỗi sao lưu ${task.fileName}: ${err.message}`);
    }
    emitProgress(task.fileName, task.gameName, i + 1);
  }

  options.onProgress?.({
    type: 'upload',
    current: totalFiles,
    total: totalFiles,
    percent: 100,
    currentFile: 'Hoàn tất',
    currentGame: 'Đồng bộ Google Drive thành công',
    bytesTransferred: bytesUploaded,
    totalBytes,
    speedBytesPerSec: 0,
    formattedSpeed: '0 KB/s',
    formattedTransferred: formatDualSize(bytesUploaded, totalBytes).formattedTransferred,
    formattedTotal: formatDualSize(bytesUploaded, totalBytes).formattedTotal,
  });

  return {
    gamesProcessed: Math.max(foldersToProcess.length, processedGames.size),
    filesUploaded,
    bytesUploaded,
    errors: errors.length > 0 ? errors : undefined,
  };
}

function listDesktopMediaFolders(desktopMediaDir: string): Array<{ name: string; dirPath: string }> {
  const result: Array<{ name: string; dirPath: string }> = [];
  const seen = new Set<string>();

  const scanRoot = (rootDir: string, ignoreSpecial: boolean) => {
    try {
      const entries = fs.readdirSync(rootDir, { withFileTypes: true }).filter((d) => d.isDirectory());
      for (const entry of entries) {
        const lower = entry.name.toLowerCase();
        if (ignoreSpecial && (lower === 'save game' || lower === 'media')) {
          continue;
        }
        if (seen.has(lower)) continue;
        seen.add(lower);
        result.push({ name: entry.name, dirPath: path.join(rootDir, entry.name) });
      }
    } catch {}
  };

  scanRoot(desktopMediaDir, true);
  const nestedMediaDir = path.join(desktopMediaDir, 'Media');
  if (fs.existsSync(nestedMediaDir)) {
    scanRoot(nestedMediaDir, false);
  }
  return result;
}

function getLocalMediaFilenameSet(folderName: string, baseDir: string): Set<string> {
  const localNames = new Set<string>();
  const resolved = findGameFolder(folderName, baseDir) || path.join(baseDir, folderName);
  try {
    if (fs.existsSync(resolved)) {
      const entries = fs.readdirSync(resolved, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && MEDIA_EXTS.has(path.extname(entry.name).toLowerCase())) {
          localNames.add(entry.name.toLowerCase());
        }
      }
    }
  } catch {}
  return localNames;
}

function resolveMatchingFolders<T extends { name: string }>(
  available: T[],
  requestedNames: string[]
): T[] {
  if (requestedNames.length === 0) return available;
  const candidateNames = available.map((f) => f.name);
  const selectedLower = new Set<string>();
  for (const req of requestedNames) {
    const trimmed = req.trim();
    if (!trimmed) continue;
    const aliases = new Set([trimmed.toLowerCase(), resolveFolderAlias(trimmed).toLowerCase()]);
    const equivalent = available.filter(f =>
      aliases.has(f.name.toLowerCase()) || aliases.has(resolveFolderAlias(f.name).toLowerCase())
    );
    if (equivalent.length) {
      for (const folder of equivalent) selectedLower.add(folder.name.toLowerCase());
      continue;
    }
    const matched = matchGameFolderName(trimmed, candidateNames);
    if (matched) {
      selectedLower.add(matched.toLowerCase());
    }
  }
  return available.filter((f) => selectedLower.has(f.name.toLowerCase()));
}

async function resolveDriveMediaRootApi() {
  // Desktop writes directly under GameVault. API uploads use GameVault/Media.
  const folders: DriveFileEntry[] = [];
  for (const isAppData of [false, true]) {
    const roots = await listFolder(isAppData ? 'appDataFolder' : 'root', isAppData, true);
    for (const root of roots.filter(f => f.mimeType === FOLDER_MIME && f.name === 'GameVault')) {
      for (const entry of await listFolder(root.id, isAppData)) {
        if (entry.mimeType !== FOLDER_MIME || entry.name.toLowerCase() === 'save game') continue;
        if (entry.name.toLowerCase() === 'media') {
          folders.push(...(await listFolder(entry.id, isAppData)).filter(f => f.mimeType === FOLDER_MIME));
        } else {
          folders.push(entry);
        }
      }
    }
    if (folders.length) return { isAppData, folders };
  }
  return null;
}

/**
 * Fast local restore from Google Drive for Desktop (e.g. G:\My Drive\GameVault) to local directory.
 */
async function syncMediaFromLocalGoogleDrive(
  desktopMediaDir: string,
  baseDir: string,
  options: {
    gameTitle?: string;
    gameTitles?: string[];
    onProgress?: (progress: DriveMediaProgress) => void;
    signal?: AbortSignal;
  }
): Promise<DriveMediaRestoreResult> {
  options.onProgress?.({
    type: 'download',
    current: 0,
    total: 0,
    percent: 0,
    currentFile: 'Đang kiểm tra ảnh từ Google Drive...',
    currentGame: 'Đang quét Google Drive ảo (G:)...',
    bytesTransferred: 0,
    totalBytes: 0,
    speedBytesPerSec: 0,
    formattedSpeed: '0 KB/s',
    formattedTransferred: '0 MB',
    formattedTotal: '0 MB',
  });

  const allDesktopFolders = listDesktopMediaFolders(desktopMediaDir);
  const requested = options.gameTitles?.length
    ? options.gameTitles
    : options.gameTitle
    ? [options.gameTitle]
    : [];
  const foldersToProcess = resolveMatchingFolders(allDesktopFolders, requested);

  interface LocalDownloadTask {
    gameName: string;
    fileName: string;
    srcPath: string;
    destPath: string;
    size: number;
  }
  const tasks: LocalDownloadTask[] = [];

  for (const folder of foldersToProcess) {
    if (options.signal?.aborted) break;
    const srcDir = folder.dirPath;
    if (!fs.existsSync(srcDir)) continue;
    const destDir = findGameFolder(folder.name, baseDir) || path.join(baseDir, folder.name);

    let files: fs.Dirent[] = [];
    try {
      files = fs.readdirSync(srcDir, { withFileTypes: true })
        .filter((f) => f.isFile() && MEDIA_EXTS.has(path.extname(f.name).toLowerCase()));
    } catch {
      continue;
    }

    for (const f of files) {
      const srcPath = path.join(srcDir, f.name);
      const destPath = path.join(destDir, f.name);
      let size = 0;
      let needCopy = true;
      try {
        const srcStat = fs.statSync(srcPath);
        size = srcStat.size;
        if (fs.existsSync(destPath)) {
          const destStat = fs.statSync(destPath);
          if (destStat.size === srcStat.size) {
            needCopy = false;
          }
        }
      } catch {}

      if (needCopy) {
        tasks.push({
          gameName: folder.name,
          fileName: f.name,
          srcPath,
          destPath,
          size,
        });
      }
    }
  }

  const totalFiles = tasks.length;
  const totalBytes = tasks.reduce((sum, t) => sum + t.size, 0);

  if (totalFiles === 0) {
    return {
      gamesRestored: foldersToProcess.length,
      filesDownloaded: 0,
      localBaseDir: baseDir,
      cancelled: Boolean(options.signal?.aborted),
    };
  }

  let filesDownloaded = 0;
  let bytesDownloaded = 0;
  const restoredGames = new Set<string>();

  const syncStartTime = Date.now();
  let lastSpeedSampleTime = syncStartTime;
  let lastBytesSample = 0;
  let currentSpeed = 0;

  const emitProgress = (fileName: string, gameName: string, processedCount: number) => {
    const now = Date.now();
    const elapsed = (now - lastSpeedSampleTime) / 1000;
    if (elapsed >= 0.2) {
      currentSpeed = Math.max(0, (bytesDownloaded - lastBytesSample) / elapsed);
      lastSpeedSampleTime = now;
      lastBytesSample = bytesDownloaded;
    }
    const { formattedTransferred, formattedTotal } = formatDualSize(bytesDownloaded, totalBytes);
    const percent = totalBytes > 0
      ? Math.min(100, Math.round((bytesDownloaded / totalBytes) * 100))
      : Math.min(100, Math.round((processedCount / totalFiles) * 100));

    const prog: DriveMediaProgress = {
      type: 'download',
      current: processedCount,
      total: totalFiles,
      percent,
      currentFile: fileName,
      currentGame: gameName,
      bytesTransferred: bytesDownloaded,
      totalBytes,
      speedBytesPerSec: Math.round(currentSpeed),
      formattedSpeed: formatTransferSpeed(currentSpeed),
      formattedTransferred,
      formattedTotal,
    };
    if (activeMediaSync) {
      activeMediaSync.progress = prog;
    }
    options.onProgress?.(prog);
  };

  for (let i = 0; i < tasks.length; i++) {
    if (options.signal?.aborted) break;
    const task = tasks[i];
    emitProgress(task.fileName, task.gameName, i);
    try {
      fs.mkdirSync(path.dirname(task.destPath), { recursive: true });
      const partPath = `${task.destPath}.part`;
      fs.copyFileSync(task.srcPath, partPath);
      fs.renameSync(partPath, task.destPath);
      bytesDownloaded += task.size;
      filesDownloaded++;
      restoredGames.add(task.gameName);
    } catch (err: any) {
      console.error(`Lỗi copy về ${task.fileName}:`, err);
    }
    emitProgress(task.fileName, task.gameName, i + 1);
  }

  return {
    gamesRestored: Math.max(foldersToProcess.length, restoredGames.size),
    filesDownloaded,
    localBaseDir: baseDir,
    cancelled: Boolean(options.signal?.aborted),
  };
}

export async function uploadMediaToDrive(options: {
  gameTitle?: string;
  localMediaBaseDir?: string;
  forceApi?: boolean;
  onProgress?: (progress: DriveMediaProgress) => void;
} = {}): Promise<DriveMediaSyncResult> {
  if (activeMediaSync) {
    return activeMediaSync.promise;
  }

  const runUpload = async (): Promise<DriveMediaSyncResult> => {
    const baseDir = resolveMediaRoot(options.localMediaBaseDir);
    if (!fs.existsSync(baseDir)) {
      return { gamesProcessed: 0, filesUploaded: 0, bytesUploaded: 0, errors: [`Thư mục media ${baseDir} không tồn tại`] };
    }

    // When Google Drive for Desktop is installed and running, use the fast local virtual drive mirror
    // unless the caller explicitly requests uploading via the drive.file API.
    const desktopMediaDir = !driveFetchOverride && !options.forceApi ? getGoogleDriveDesktopMediaDir() : null;
    if (desktopMediaDir && fs.existsSync(desktopMediaDir)) {
      return syncMediaToLocalGoogleDrive(desktopMediaDir, baseDir, options);
    }

    // Ensure root folder GameVault/Media in appDataFolder
    const mediaRootId = await ensureFolderPath(['GameVault', 'Media']);

    // Emit initial scanning status
    options.onProgress?.({
      type: 'upload',
      current: 0,
      total: 0,
      percent: 0,
      currentFile: 'Đang kiểm tra file media mới...',
      currentGame: 'Đang quét thư viện ảnh & video...',
      bytesTransferred: 0,
      totalBytes: 0,
      speedBytesPerSec: 0,
      formattedSpeed: '0 KB/s',
      formattedTransferred: '0 MB',
      formattedTotal: '0 MB',
    });

    // 1. Fetch existing game folders in Drive under Media in ONE request
    const existingFoldersList = await listFolder(mediaRootId);
    const driveFolderMap = new Map<string, string>();
    for (const f of existingFoldersList) {
      if (f.mimeType === FOLDER_MIME) {
        driveFolderMap.set(f.name.toLowerCase(), f.id);
      }
    }

    let foldersToProcess: string[] = [];
    if (options.gameTitle) {
      foldersToProcess = [options.gameTitle];
    } else {
      foldersToProcess = fs.readdirSync(baseDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
    }

    // 2. Scan Drive vs Local to collect ONLY new files that need upload
    interface UploadTask {
      gameName: string;
      fileName: string;
      filePath: string;
      size: number;
      driveFolderId?: string;
    }
    const uploadTasks: UploadTask[] = [];

    const foldersWithLocalFiles: Array<{ name: string; dir: string; files: fs.Dirent[] }> = [];
    for (const gameName of foldersToProcess) {
      const localGameDir = path.join(baseDir, gameName);
      if (!fs.existsSync(localGameDir)) continue;
      const localFiles = fs.readdirSync(localGameDir, { withFileTypes: true })
        .filter((f) => f.isFile() && MEDIA_EXTS.has(path.extname(f.name).toLowerCase()));
      if (localFiles.length > 0) {
        foldersWithLocalFiles.push({ name: gameName, dir: localGameDir, files: localFiles });
      }
    }

    const pLimit = 6;
    for (let i = 0; i < foldersWithLocalFiles.length; i += pLimit) {
      const chunk = foldersWithLocalFiles.slice(i, i + pLimit);
      await Promise.all(chunk.map(async (folder) => {
        const folderId = driveFolderMap.get(folder.name.toLowerCase());
        const driveFileSet = new Set<string>();
        if (folderId) {
          const filesOnDrive = await listFolder(folderId);
          for (const df of filesOnDrive) {
            driveFileSet.add(df.name.toLowerCase());
          }
        }
        for (const f of folder.files) {
          if (!driveFileSet.has(f.name.toLowerCase())) {
            const filePath = path.join(folder.dir, f.name);
            let size = 0;
            try {
              size = fs.statSync(filePath).size;
            } catch {}
            uploadTasks.push({
              gameName: folder.name,
              fileName: f.name,
              filePath,
              size,
              driveFolderId: folderId,
            });
          }
        }
      }));
    }

    const totalFiles = uploadTasks.length;
    let totalBytes = 0;
    for (const t of uploadTasks) {
      totalBytes += t.size;
    }

    // If all files are already uploaded, finish immediately!
    if (totalFiles === 0) {
      options.onProgress?.({
        type: 'upload',
        current: 0,
        total: 0,
        percent: 100,
        currentFile: 'Đã đồng bộ đầy đủ',
        currentGame: 'Toàn bộ file đã có trên Google Drive',
        bytesTransferred: 0,
        totalBytes: 0,
        speedBytesPerSec: 0,
        formattedSpeed: '0 KB/s',
        formattedTransferred: '0 MB',
        formattedTotal: '0 MB',
      });
      return {
        gamesProcessed: foldersToProcess.length,
        filesUploaded: 0,
        bytesUploaded: 0,
      };
    }

    let filesUploaded = 0;
    let bytesUploaded = 0;
    let processedFiles = 0;
    const errors: string[] = [];
    const processedGamesSet = new Set<string>();

    const syncStartTime = Date.now();
    let lastSpeedSampleTime = syncStartTime;
    let lastBytesSample = 0;
    let currentSpeed = 0;

    const emitUploadProgress = (currentFileName: string, currentGameName: string) => {
      const now = Date.now();
      const elapsedSinceSample = (now - lastSpeedSampleTime) / 1000;
      if (elapsedSinceSample >= 0.3) {
        const bytesDelta = bytesUploaded - lastBytesSample;
        currentSpeed = Math.max(0, bytesDelta / elapsedSinceSample);
        lastSpeedSampleTime = now;
        lastBytesSample = bytesUploaded;
      } else if (currentSpeed === 0 && (now - syncStartTime) > 300) {
        currentSpeed = bytesUploaded / ((now - syncStartTime) / 1000);
      }

      const { formattedTransferred, formattedTotal } = formatDualSize(bytesUploaded, totalBytes);
      const percent = totalBytes > 0
        ? Math.min(100, Math.round((bytesUploaded / totalBytes) * 100))
        : (totalFiles > 0 ? Math.min(100, Math.round((processedFiles / totalFiles) * 100)) : 100);

      const prog: DriveMediaProgress = {
        type: 'upload',
        current: processedFiles,
        total: totalFiles,
        percent,
        currentFile: currentFileName,
        currentGame: currentGameName,
        bytesTransferred: bytesUploaded,
        totalBytes,
        speedBytesPerSec: Math.round(currentSpeed),
        formattedSpeed: formatTransferSpeed(currentSpeed),
        formattedTransferred,
        formattedTotal,
      };
      if (activeMediaSync) {
        activeMediaSync.progress = prog;
      }
      options.onProgress?.(prog);
    };

    const createdFolderMap = new Map<string, string>();
    const folderPromiseMap = new Map<string, Promise<string>>();

    const getOrCreateGameFolder = async (gameName: string): Promise<string> => {
      const key = gameName.toLowerCase();
      const existing = driveFolderMap.get(key) || createdFolderMap.get(key);
      if (existing) return existing;

      let p = folderPromiseMap.get(key);
      if (!p) {
        p = (async () => {
          const found = await findChild(mediaRootId, gameName);
          if (found) {
            createdFolderMap.set(key, found);
            return found;
          }
          const created = await createFolder(gameName, mediaRootId);
          createdFolderMap.set(key, created);
          return created;
        })();
        folderPromiseMap.set(key, p);
      }
      return p;
    };

    const CONCURRENCY = 3;
    let uploadIndex = 0;

    const runUploadWorker = async () => {
      while (true) {
        const idx = uploadIndex++;
        if (idx >= uploadTasks.length) break;
        const task = uploadTasks[idx];

        emitUploadProgress(task.fileName, task.gameName);

        try {
          const driveFolderId = task.driveFolderId || (await getOrCreateGameFolder(task.gameName));
          await uploadMediaItem(
            task.fileName,
            driveFolderId,
            task.filePath,
            task.size,
            getMimeType(task.fileName),
            (delta) => {
              bytesUploaded += delta;
              emitUploadProgress(task.fileName, task.gameName);
            }
          );
          filesUploaded++;
          processedFiles++;
          processedGamesSet.add(task.gameName);
          emitUploadProgress(task.fileName, task.gameName);
        } catch (fileErr: any) {
          errors.push(`Lỗi tải file ${task.fileName} (${task.gameName}): ${fileErr.message}`);
          processedFiles++;
          emitUploadProgress(task.fileName, task.gameName);
        }
      }
    };

    const uploadWorkers = Array.from({ length: Math.min(CONCURRENCY, uploadTasks.length) }, () => runUploadWorker());
    await Promise.all(uploadWorkers);

    options.onProgress?.({
      type: 'upload',
      current: totalFiles,
      total: totalFiles,
      percent: 100,
      currentFile: 'Hoàn tất',
      currentGame: 'Đồng bộ Google Drive thành công',
      bytesTransferred: bytesUploaded,
      totalBytes,
      speedBytesPerSec: 0,
      formattedSpeed: '0 KB/s',
      formattedTransferred: formatDualSize(bytesUploaded, totalBytes).formattedTransferred,
      formattedTotal: formatDualSize(bytesUploaded, totalBytes).formattedTotal,
    });

    return {
      gamesProcessed: Math.max(foldersToProcess.length, processedGamesSet.size),
      filesUploaded,
      bytesUploaded,
      errors: errors.length > 0 ? errors : undefined,
    };
  };

  const abortController = new AbortController();
  const promise = runUpload();
  activeMediaSync = { type: 'upload', progress: null, promise, abortController };
  try {
    const res = await promise;
    lastCompletedSync = { type: 'upload', result: res };
    return res;
  } catch (err: any) {
    lastCompletedSync = { type: 'upload', error: err?.message };
    throw err;
  } finally {
    activeMediaSync = null;
  }
}

export async function downloadMediaFromDrive(options: {
  gameTitle?: string;
  gameTitles?: string[];
  localMediaBaseDir?: string;
  onProgress?: (progress: DriveMediaProgress) => void;
} = {}): Promise<DriveMediaRestoreResult> {
  if (activeMediaSync) {
    return activeMediaSync.promise;
  }

  const abortController = new AbortController();
  const signal = abortController.signal;

  const runDownload = async (): Promise<DriveMediaRestoreResult> => {
    const baseDir = resolveMediaRoot(options.localMediaBaseDir);
    fs.mkdirSync(baseDir, { recursive: true });

    // When Google Drive for Desktop is installed, restore directly from the local virtual drive first.
    // Fall back to Drive API when the local Drive folder is empty or doesn't contain the requested game.
    const desktopMediaDir = !driveFetchOverride ? getGoogleDriveDesktopMediaDir() : null;
    const desktopDriveMissing = !desktopMediaDir || !fs.existsSync(desktopMediaDir);
    if (!desktopDriveMissing && desktopMediaDir) {
      const desktopRes = await syncMediaFromLocalGoogleDrive(desktopMediaDir, baseDir, { ...options, signal });
      if (desktopRes.gamesRestored > 0 || signal.aborted) {
        return { ...desktopRes, source: 'desktop', desktopDriveMissing: false };
      }
    }

    const rootInfo = await resolveDriveMediaRootApi();
    if (!rootInfo) {
      return { gamesRestored: 0, filesDownloaded: 0, localBaseDir: baseDir, source: 'none', desktopDriveMissing };
    }

    const requested = options.gameTitles?.length
      ? options.gameTitles
      : options.gameTitle
      ? [options.gameTitle]
      : [];
    const targetFolders = resolveMatchingFolders(rootInfo.folders, requested);

    // Pre-calculate target drive files that are actually missing locally
    interface DownloadTask {
      gameName: string;
      fileName: string;
      fileId: string;
      size: number;
      localGameDir: string;
      targetFilePath: string;
    }
    const downloadTasks: DownloadTask[] = [];
    const queued = new Set<string>();
    const visibleGames = new Set<string>();

    for (const gameFolder of targetFolders) {
      if (signal.aborted) break;
      const localTitle = options.gameTitle && !options.gameTitles?.length ? options.gameTitle : gameFolder.name;
      const localGameDir = findGameFolder(localTitle, baseDir) || path.join(baseDir, sanitizeTitleForFolder(localTitle));
      const relative = path.relative(baseDir, localGameDir);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
      const driveFiles = (await listFolder(gameFolder.id, rootInfo.isAppData)).filter((f) => {
        if (f.mimeType === FOLDER_MIME) return false;
        return MEDIA_EXTS.has(path.extname(f.name).toLowerCase());
      });

      for (const file of driveFiles) {
        cacheDriveFileMeta(file);
        const targetFilePath = path.join(localGameDir, file.name);
        if (path.basename(file.name) !== file.name || /[\\/:]/.test(file.name)) continue;
        visibleGames.add(localGameDir.toLowerCase());
        const key = targetFilePath.toLowerCase();
        if (!fs.existsSync(targetFilePath) && !queued.has(key)) {
          queued.add(key);
          downloadTasks.push({
            gameName: gameFolder.name,
            fileName: file.name,
            fileId: file.id,
            size: Number(file.size || 0),
            localGameDir,
            targetFilePath,
          });
        }
      }
    }

    const totalFiles = downloadTasks.length;
    let totalBytes = 0;
    for (const t of downloadTasks) {
      totalBytes += t.size;
    }

    if (totalFiles === 0) {
      options.onProgress?.({
        type: 'download',
        current: 0,
        total: 0,
        percent: 100,
        currentFile: signal.aborted ? 'Đã hủy' : 'Đã đồng bộ đầy đủ',
        currentGame: signal.aborted ? 'Đã dừng kéo từ Google Drive' : 'Toàn bộ file đã có trên máy',
        bytesTransferred: 0,
        totalBytes: 0,
        speedBytesPerSec: 0,
        formattedSpeed: '0 KB/s',
        formattedTransferred: '0 MB',
        formattedTotal: '0 MB',
      });
      return {
        gamesRestored: visibleGames.size,
        filesDownloaded: 0,
        localBaseDir: baseDir,
        cancelled: signal.aborted,
        source: visibleGames.size > 0 ? 'api' : 'none',
        desktopDriveMissing,
      };
    }

    let filesDownloaded = 0;
    let bytesDownloaded = 0;
    let processedFiles = 0;
    const restoredGamesSet = new Set<string>();

    const syncStartTime = Date.now();
    let lastSpeedSampleTime = syncStartTime;
    let lastBytesSample = 0;
    let currentSpeed = 0;

    const emitDownloadProgress = (currentFileName: string, currentGameName: string) => {
      const now = Date.now();
      const elapsedSinceSample = (now - lastSpeedSampleTime) / 1000;
      if (elapsedSinceSample >= 0.3) {
        const bytesDelta = bytesDownloaded - lastBytesSample;
        currentSpeed = Math.max(0, bytesDelta / elapsedSinceSample);
        lastSpeedSampleTime = now;
        lastBytesSample = bytesDownloaded;
      } else if (currentSpeed === 0 && (now - syncStartTime) > 300) {
        currentSpeed = bytesDownloaded / ((now - syncStartTime) / 1000);
      }

      const { formattedTransferred, formattedTotal } = formatDualSize(bytesDownloaded, totalBytes);
      const percent = totalBytes > 0
        ? Math.min(100, Math.round((bytesDownloaded / totalBytes) * 100))
        : (totalFiles > 0 ? Math.min(100, Math.round((processedFiles / totalFiles) * 100)) : 100);

      const prog: DriveMediaProgress = {
        type: 'download',
        current: processedFiles,
        total: totalFiles,
        percent,
        currentFile: currentFileName,
        currentGame: currentGameName,
        bytesTransferred: bytesDownloaded,
        totalBytes,
        speedBytesPerSec: Math.round(currentSpeed),
        formattedSpeed: formatTransferSpeed(currentSpeed),
        formattedTransferred,
        formattedTotal,
      };
      if (activeMediaSync) {
        activeMediaSync.progress = prog;
      }
      options.onProgress?.(prog);
    };

    const CONCURRENCY = 3;
    let downloadIndex = 0;

    const runDownloadWorker = async () => {
      while (!signal.aborted) {
        const idx = downloadIndex++;
        if (idx >= downloadTasks.length) break;
        const task = downloadTasks[idx];

        emitDownloadProgress(task.fileName, task.gameName);
        fs.mkdirSync(task.localGameDir, { recursive: true });

        try {
          await downloadFileToDisk(
            task.fileId,
            task.targetFilePath,
            (delta) => {
              bytesDownloaded += delta;
              emitDownloadProgress(task.fileName, task.gameName);
            },
            signal
          );
          filesDownloaded++;
          processedFiles++;
          restoredGamesSet.add(task.gameName);
          emitDownloadProgress(task.fileName, task.gameName);
        } catch (err: any) {
          if (signal.aborted || err?.name === 'AbortError' || err?.message === 'Aborted') {
            break;
          }
          console.error(`Failed to download ${task.fileName}:`, err);
          processedFiles++;
          emitDownloadProgress(task.fileName, task.gameName);
        }
      }
    };

    const downloadWorkers = Array.from({ length: Math.min(CONCURRENCY, downloadTasks.length) }, () => runDownloadWorker());
    await Promise.all(downloadWorkers);
    if (!signal.aborted && filesDownloaded < totalFiles) {
      throw new Error('Chỉ tải được ' + filesDownloaded + '/' + totalFiles + ' tệp. Kiểm tra kết nối và quyền tải tệp trên Drive.');
    }

    options.onProgress?.({
      type: 'download',
      current: signal.aborted ? processedFiles : totalFiles,
      total: totalFiles,
      percent: signal.aborted ? (totalBytes > 0 ? Math.min(99, Math.round((bytesDownloaded / totalBytes) * 100)) : 0) : 100,
      currentFile: signal.aborted ? 'Đã dừng' : 'Hoàn tất',
      currentGame: signal.aborted ? 'Đã dừng kéo từ Google Drive' : 'Tải media từ Google Drive thành công',
      bytesTransferred: bytesDownloaded,
      totalBytes,
      speedBytesPerSec: 0,
      formattedSpeed: '0 KB/s',
      formattedTransferred: formatDualSize(bytesDownloaded, totalBytes).formattedTransferred,
      formattedTotal: formatDualSize(bytesDownloaded, totalBytes).formattedTotal,
    });

    const gamesRestored = signal.aborted ? restoredGamesSet.size : visibleGames.size;
    return {
      gamesRestored,
      filesDownloaded,
      localBaseDir: baseDir,
      cancelled: signal.aborted,
      source: gamesRestored > 0 ? 'api' : 'none',
      desktopDriveMissing,
    };
  };

  const promise = runDownload();
  activeMediaSync = { type: 'download', progress: null, promise, abortController };
  try {
    const res = await promise;
    lastCompletedSync = { type: 'download', result: res };
    return res;
  } catch (err: any) {
    lastCompletedSync = { type: 'download', error: err?.message };
    throw err;
  } finally {
    activeMediaSync = null;
  }
}

export async function listDriveMediaGames(localMediaBaseDir?: string): Promise<DriveMediaGameEntry[]> {
  const baseDir = resolveMediaRoot(localMediaBaseDir);

  const desktopMediaDir = !driveFetchOverride ? getGoogleDriveDesktopMediaDir() : null;
  if (desktopMediaDir && fs.existsSync(desktopMediaDir)) {
    const folders = listDesktopMediaFolders(desktopMediaDir);
    const entries: DriveMediaGameEntry[] = [];
    for (const folder of folders) {
      const localNames = getLocalMediaFilenameSet(folder.name, baseDir);
      let filesCount = 0;
      let totalBytes = 0;
      let localFilesCount = 0;
      let missingFilesCount = 0;
      let missingBytes = 0;
      try {
        const files = fs.readdirSync(folder.dirPath, { withFileTypes: true })
          .filter((f) => f.isFile() && MEDIA_EXTS.has(path.extname(f.name).toLowerCase()));
        for (const f of files) {
          let size = 0;
          try {
            size = fs.statSync(path.join(folder.dirPath, f.name)).size;
          } catch {}
          filesCount++;
          totalBytes += size;
          if (localNames.has(f.name.toLowerCase())) {
            localFilesCount++;
          } else {
            missingFilesCount++;
            missingBytes += size;
          }
        }
      } catch {}
      if (filesCount > 0) {
        entries.push({
          folderName: folder.name,
          source: 'desktop',
          filesCount,
          totalBytes,
          localFilesCount,
          missingFilesCount,
          missingBytes,
        });
      }
    }
    if (entries.length > 0) {
      return entries.sort((a, b) => b.missingBytes - a.missingBytes || a.folderName.localeCompare(b.folderName));
    }
  }

  const rootInfo = await resolveDriveMediaRootApi();
  if (!rootInfo || rootInfo.folders.length === 0) return [];

  const results: DriveMediaGameEntry[] = [];
  const pLimit = 6;
  for (let i = 0; i < rootInfo.folders.length; i += pLimit) {
    const chunk = rootInfo.folders.slice(i, i + pLimit);
    const chunkRes = await Promise.all(chunk.map(async (folder): Promise<DriveMediaGameEntry | null> => {
      const files = (await listFolder(folder.id, rootInfo.isAppData)).filter((f) => {
        if (f.mimeType === FOLDER_MIME) return false;
        return MEDIA_EXTS.has(path.extname(f.name).toLowerCase());
      });
      if (files.length === 0) return null;

      const localNames = getLocalMediaFilenameSet(folder.name, baseDir);
      let totalBytes = 0;
      let localFilesCount = 0;
      let missingFilesCount = 0;
      let missingBytes = 0;

      for (const f of files) {
        cacheDriveFileMeta(f);
        const size = Number(f.size || 0);
        totalBytes += size;
        if (localNames.has(f.name.toLowerCase())) {
          localFilesCount++;
        } else {
          missingFilesCount++;
          missingBytes += size;
        }
      }

      return {
        folderName: folder.name,
        folderId: folder.id,
        webViewLink: rootInfo.isAppData ? undefined : (folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`),
        source: 'api',
        filesCount: files.length,
        totalBytes,
        localFilesCount,
        missingFilesCount,
        missingBytes,
      };
    }));
    for (const item of chunkRes) {
      if (item) results.push(item);
    }
  }

  return results.sort((a, b) => b.missingBytes - a.missingBytes || a.folderName.localeCompare(b.folderName));
}

export async function getDriveGameMedia(
  gameTitle: string,
  localMediaBaseDir?: string
): Promise<DriveGameMediaPreviewResult> {
  const baseDir = resolveMediaRoot(localMediaBaseDir);

  const desktopMediaDir = !driveFetchOverride ? getGoogleDriveDesktopMediaDir() : null;
  if (desktopMediaDir && fs.existsSync(desktopMediaDir)) {
    const folders = listDesktopMediaFolders(desktopMediaDir);
    const matchedName = matchGameFolderName(gameTitle, folders.map((f) => f.name));
    const matched = matchedName ? folders.find((f) => f.name === matchedName) : null;
    if (matched) {
      const localFolder = findGameFolder(gameTitle, baseDir) || path.join(baseDir, sanitizeTitleForFolder(gameTitle));
      if (path.resolve(matched.dirPath).toLowerCase() === path.resolve(localFolder).toLowerCase()) {
        return { folderName: matched.name, desktopFolderPath: matched.dirPath, source: 'desktop', items: [] };
      }

      const { images, videos } = scanMediaFiles(matched.dirPath);
      const allFiles = [...images, ...videos].sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
      const items: MediaItem[] = allFiles.map((file, idx) => {
        const normalizedSlashPath = file.path.replace(/\\/g, '/');
        const mediaUrl = `game-media://local/${encodeURIComponent(normalizedSlashPath)}`;
        return {
          id: `drive_desktop_${idx}_${file.filename}`,
          name: file.filename,
          path: file.path,
          url: mediaUrl,
          thumbUrl: file.type === 'image' ? `${mediaUrl}?thumb=1&w=480` : undefined,
          type: file.type,
          size: file.size,
          createdAt: file.mtime.toISOString(),
          captureDate: file.mtime.toISOString(),
          source: 'drive',
          driveFolderName: matched.name,
          desktopSrcPath: file.path,
        };
      });
      return {
        folderName: matched.name,
        desktopFolderPath: matched.dirPath,
        source: 'desktop',
        items,
      };
    }
  }

  const rootInfo = await resolveDriveMediaRootApi();
  if (!rootInfo || rootInfo.folders.length === 0) {
    return { folderName: null, source: 'none', items: [] };
  }

  const matches = resolveMatchingFolders(rootInfo.folders, [gameTitle]);
  if (!matches.length) return { folderName: null, source: 'none', items: [] };
  const driveFiles: Array<DriveFileEntry & { parentName: string }> = [];
  const names = new Set<string>();
  let folder = matches[0];
  for (const candidate of matches) {
    for (const file of await listFolder(candidate.id, rootInfo.isAppData)) {
      if (file.mimeType === FOLDER_MIME || !MEDIA_EXTS.has(path.extname(file.name).toLowerCase())) continue;
      const name = file.name.toLowerCase();
      if (names.has(name)) continue;
      if (!driveFiles.length) folder = candidate;
      names.add(name);
      driveFiles.push({ ...file, parentName: candidate.name });
    }
  }

  const items: MediaItem[] = driveFiles.map((f) => {
    cacheDriveFileMeta(f);
    const ext = path.extname(f.name).toLowerCase();
    const isVideo = VIDEO_EXTS.has(ext);
    const created = f.modifiedTime || new Date(0).toISOString();
    return {
      id: `drive_${f.id}`,
      name: f.name,
      path: `drive://${f.id}`,
      url: `game-media://drive/${encodeURIComponent(f.id)}?name=${encodeURIComponent(f.name)}`,
      thumbUrl: `game-media://drive-thumb/${encodeURIComponent(f.id)}?w=480`,
      type: isVideo ? 'video' : 'image',
      size: Number(f.size || 0),
      createdAt: created,
      captureDate: created,
      source: 'drive',
      driveFileId: f.id,
      driveWebViewLink: rootInfo.isAppData ? undefined : (f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`),
      driveFolderName: f.parentName,
    };
  });

  items.sort((a, b) => new Date(b.captureDate || b.createdAt).getTime() - new Date(a.captureDate || a.createdAt).getTime());

  return {
    folderName: folder.name,
    folderId: folder.id,
    folderWebViewLink: rootInfo.isAppData ? undefined : (folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`),
    source: 'api',
    items,
  };
}

export async function fetchDriveThumbnailBuffer(
  fileId: string,
  width = 480
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!isValidDriveFileId(fileId)) return null;

  let cached = driveFileMetaCache.get(fileId);
  if (!cached || Date.now() - cached.cachedAt > DRIVE_META_CACHE_TTL_MS || !cached.thumbnailLink) {
    try {
      const doFetch = await driveFetch();
      const headers = await authedHeaders();
      const url = `${DRIVE_API}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent('id,name,mimeType,size,thumbnailLink,webViewLink')}`;
      const resp = await doFetch(url, { headers });
      if (resp.ok) {
        const meta = (await resp.json()) as DriveFileEntry;
        cacheDriveFileMeta(meta);
        cached = driveFileMetaCache.get(fileId);
      }
    } catch {
      return null;
    }
  }

  const rawThumb = cached?.thumbnailLink;
  if (!rawThumb) return null;

  const targetSize = Math.min(Math.max(Math.round(width), 160), 1200);
  const sizedThumb = rawThumb.replace(/=s\d+(?=[&?]|$)/, `=s${targetSize}`);
  if (!isAllowedGoogleThumbUrl(sizedThumb)) return null;

  const doFetch = await driveFetch();
  let resp: any;
  try {
    const headers = await authedHeaders();
    resp = await doFetch(sizedThumb, { headers });
    if (resp && (resp.status === 400 || resp.status === 401 || resp.status === 403)) {
      resp = await doFetch(sizedThumb);
    }
  } catch {
    return null;
  }

  if (!resp || !resp.ok) return null;
  const contentType = String(resp.headers?.get?.('content-type') || 'image/jpeg').split(';')[0].trim();
  if (!contentType.startsWith('image/')) return null;

  const buffer = Buffer.from(await resp.arrayBuffer());
  if (buffer.length === 0) return null;
  return { buffer, contentType };
}

export async function fetchDriveMediaResponse(fileId: string, rangeHeader?: string | null): Promise<Response> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('Invalid Drive file ID');
  }
  const doFetch = await driveFetch();
  const extra: Record<string, string> = {};
  if (rangeHeader) {
    extra.Range = rangeHeader;
  }
  const headers = await authedHeaders(extra);
  return doFetch(`${DRIVE_API}/${encodeURIComponent(fileId)}?alt=media`, { headers });
}

export async function downloadSingleDriveFile(payload: {
  fileId?: string;
  desktopSrcPath?: string;
  gameFolderName: string;
  fileName: string;
  localMediaBaseDir?: string;
}): Promise<{ ok: boolean; localPath?: string; error?: string }> {
  try {
    const rawFile = String(payload.fileName || '');
    const safeFile = path.basename(rawFile).trim();
    if (!safeFile || safeFile !== rawFile || safeFile === '.' || safeFile === '..') {
      return { ok: false, error: 'Tên file không hợp lệ' };
    }
    if (!MEDIA_EXTS.has(path.extname(safeFile).toLowerCase())) {
      return { ok: false, error: 'Định dạng file không được hỗ trợ' };
    }

    const rawFolder = String(payload.gameFolderName || '').trim();
    if (!rawFolder || rawFolder.includes('..') || rawFolder.includes('/') || rawFolder.includes('\\')) {
      return { ok: false, error: 'Tên thư mục game không hợp lệ' };
    }
    const safeFolder = sanitizeTitleForFolder(rawFolder);

    const baseDir = resolveMediaRoot(payload.localMediaBaseDir);
    const destDir = findGameFolder(safeFolder, baseDir) || path.join(baseDir, safeFolder);
    const destPath = path.join(destDir, safeFile);

    const resolvedBase = path.resolve(baseDir);
    const resolvedDest = path.resolve(destPath);
    const relDest = path.relative(resolvedBase, resolvedDest);
    if (!relDest || relDest.startsWith('..') || path.isAbsolute(relDest)) {
      return { ok: false, error: 'Đường dẫn đích nằm ngoài thư mục media' };
    }

    fs.mkdirSync(destDir, { recursive: true });

    if (payload.desktopSrcPath) {
      const desktopRoot = !driveFetchOverride ? getGoogleDriveDesktopMediaDir() : null;
      if (!desktopRoot) {
        return { ok: false, error: 'Không tìm thấy thư mục Google Drive for Desktop' };
      }
      const resolvedRoot = path.resolve(desktopRoot);
      const resolvedSrc = path.resolve(payload.desktopSrcPath);
      const relSrc = path.relative(resolvedRoot, resolvedSrc);
      if (!relSrc || relSrc.startsWith('..') || path.isAbsolute(relSrc) || !fs.existsSync(resolvedSrc)) {
        return { ok: false, error: 'Đường dẫn nguồn Drive Desktop không hợp lệ' };
      }
      const partPath = `${destPath}.part`;
      try {
        fs.copyFileSync(resolvedSrc, partPath);
        fs.renameSync(partPath, destPath);
      } catch (err) {
        try {
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        } catch {}
        throw err;
      }
      return { ok: true, localPath: destPath };
    }

    if (!payload.fileId || !isValidDriveFileId(payload.fileId)) {
      return { ok: false, error: 'Thiếu Drive fileId hợp lệ' };
    }
    await downloadFileToDisk(payload.fileId, destPath);
    return { ok: true, localPath: destPath };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Không thể tải file từ Google Drive' };
  }
}

export async function openDriveDesktopGameFolder(
  gameTitle: string,
  desktopDirOverride?: string
): Promise<boolean> {
  if (!gameTitle || typeof gameTitle !== 'string') return false;
  const desktopMediaDir = desktopDirOverride || getGoogleDriveDesktopMediaDir();
  if (!desktopMediaDir || !fs.existsSync(desktopMediaDir)) {
    return false;
  }
  const folders = listDesktopMediaFolders(desktopMediaDir);
  const matchedName = matchGameFolderName(gameTitle, folders.map((f) => f.name));
  const matched = matchedName ? folders.find((f) => f.name === matchedName) : null;
  if (!matched) {
    return false;
  }
  const resolvedRoot = path.resolve(desktopMediaDir);
  const resolvedDir = path.resolve(matched.dirPath);
  const rel = path.relative(resolvedRoot, resolvedDir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return false;
  }
  return openDirectoryPath(resolvedDir);
}

export async function deleteDriveMediaFile(payload: {
  fileId?: string;
  desktopSrcPath?: string;
  desktopRootOverride?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    if (payload.desktopSrcPath) {
      const desktopRoot = payload.desktopRootOverride || (!driveFetchOverride ? getGoogleDriveDesktopMediaDir() : null);
      if (!desktopRoot) {
        return { ok: false, error: 'Không tìm thấy thư mục Google Drive for Desktop' };
      }
      const resolvedRoot = path.resolve(desktopRoot);
      const resolvedSrc = path.resolve(payload.desktopSrcPath);
      const relSrc = path.relative(resolvedRoot, resolvedSrc);
      if (!relSrc || relSrc.startsWith('..') || path.isAbsolute(relSrc)) {
        return { ok: false, error: 'Đường dẫn nguồn Drive Desktop không hợp lệ' };
      }
      if (!MEDIA_EXTS.has(path.extname(resolvedSrc).toLowerCase())) {
        return { ok: false, error: 'Định dạng file không được hỗ trợ xóa' };
      }
      if (!fs.existsSync(resolvedSrc)) {
        return { ok: false, error: 'File không còn tồn tại trên Google Drive Desktop' };
      }
      const stat = fs.lstatSync(resolvedSrc);
      if (!stat.isFile()) {
        return { ok: false, error: 'Chỉ hỗ trợ xóa tệp media hợp lệ' };
      }
      await trashOrUnlinkFile(resolvedSrc);
      return { ok: true };
    }

    if (payload.fileId) {
      if (!isValidDriveFileId(payload.fileId)) {
        return { ok: false, error: 'Drive fileId không hợp lệ' };
      }
      const doFetch = await driveFetch();
      const targetUrl = `${DRIVE_API}/${encodeURIComponent(payload.fileId)}`;
      const resp = await doFetch(targetUrl, {
        method: 'PATCH',
        headers: await authedHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ trashed: true }),
      });

      if (resp.ok) {
        driveFileMetaCache.delete(payload.fileId);
        return { ok: true };
      }

      // appDataFolder files do not support Trash -> fall back to permanent DELETE on 400
      if (resp.status === 400) {
        const delResp = await doFetch(targetUrl, {
          method: 'DELETE',
          headers: await authedHeaders(),
        });
        if (delResp.ok) {
          driveFileMetaCache.delete(payload.fileId);
          return { ok: true };
        }
        return { ok: false, error: `Xóa trên Drive thất bại (${delResp.status})` };
      }

      if (resp.status === 403) {
        return {
          ok: false,
          error: 'Google Drive từ chối quyền xóa file này (403). Có thể file không do GameVault tải lên — hãy mở trên Drive để xóa.',
        };
      }
      if (resp.status === 404) {
        return {
          ok: false,
          error: 'Không tìm thấy file trên Google Drive (hoặc file không thuộc quyền quản lý của GameVault).',
        };
      }

      return { ok: false, error: `Xóa trên Drive thất bại (${resp.status})` };
    }

    return { ok: false, error: 'Thiếu thông tin file trên Drive để xóa' };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Không thể xóa file trên Google Drive' };
  }
}

export async function deleteMediaFiles(payload: {
  items: DeleteMediaFileTarget[];
  localMediaBaseDir?: string;
  desktopRootOverride?: string;
}): Promise<DeleteMediaFilesResult> {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  if (items.length === 0) {
    return {
      ok: false,
      deletedLocalCount: 0,
      deletedDriveCount: 0,
      failedCount: 0,
      results: [],
      error: 'Không có tệp nào được chọn để xóa',
    };
  }

  const baseDir = resolveMediaRoot(payload.localMediaBaseDir);
  const results: DeleteMediaFileItemResult[] = new Array(items.length);
  let deletedLocalCount = 0;
  let deletedDriveCount = 0;
  let failedCount = 0;

  let cursor = 0;
  const CONCURRENCY = 4;

  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      const target = items[idx];
      let localDeleted = false;
      let driveDeleted = false;
      const errors: string[] = [];
      let requestedSomething = false;

      if (target.deleteLocal && target.localPath) {
        requestedSomething = true;
        const localRes = await deleteLocalMediaFile(target.localPath, baseDir);
        if (localRes.ok) {
          localDeleted = true;
          deletedLocalCount++;
        } else {
          errors.push(localRes.error || 'Không thể xóa file trên máy');
        }
      }

      if (target.deleteDrive && (target.driveFileId || target.desktopSrcPath)) {
        requestedSomething = true;
        const driveRes = await deleteDriveMediaFile({
          fileId: target.driveFileId,
          desktopSrcPath: target.desktopSrcPath,
          desktopRootOverride: payload.desktopRootOverride,
        });
        if (driveRes.ok) {
          driveDeleted = true;
          deletedDriveCount++;
        } else {
          errors.push(driveRes.error || 'Không thể xóa file trên Google Drive');
        }
      }

      if (!requestedSomething) {
        errors.push('Không có đích xóa hợp lệ');
      }

      if (errors.length > 0) {
        failedCount++;
      }

      results[idx] = {
        name: target.name,
        localDeleted,
        driveDeleted,
        ...(errors.length > 0 ? { error: errors.join('; ') } : {}),
      };
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker())
  );

  return {
    ok: failedCount === 0,
    deletedLocalCount,
    deletedDriveCount,
    failedCount,
    results,
  };
}

export async function getDriveMediaStats(): Promise<DriveMediaStats> {
  const desktopMediaDir = !driveFetchOverride ? getGoogleDriveDesktopMediaDir() : null;
  if (desktopMediaDir && fs.existsSync(desktopMediaDir)) {
    try {
      const folders = fs.readdirSync(desktopMediaDir, { withFileTypes: true }).filter((d) => d.isDirectory());
      let filesCount = 0;
      for (const f of folders) {
        const gameDir = path.join(desktopMediaDir, f.name);
        try {
          const files = fs.readdirSync(gameDir, { withFileTypes: true })
            .filter((file) => file.isFile() && MEDIA_EXTS.has(path.extname(file.name).toLowerCase()));
          filesCount += files.length;
        } catch {}
      }
      return {
        gamesCount: folders.length,
        filesCount,
      };
    } catch {}
  }

  const games = await listDriveMediaGames();
  return { gamesCount: games.length, filesCount: games.reduce((n, g) => n + g.filesCount, 0) };
}

export async function getDriveStorageQuota(): Promise<DriveStorageQuota> {
  const doFetch = await driveFetch();
  const headers = await authedHeaders();
  const resp = await doFetch('https://www.googleapis.com/drive/v3/about?fields=storageQuota', { headers });
  if (!resp.ok) {
    throw new Error(`Drive about lookup failed: ${resp.status}`);
  }
  const data = await resp.json();
  const quota = data.storageQuota || {};
  const limitBytes = Number(quota.limit) || 0;
  const usageBytes = Number(quota.usage) || 0;
  const usageInDriveBytes = Number(quota.usageInDrive) || 0;

  const percentUsed = limitBytes > 0 ? Math.round((usageBytes / limitBytes) * 100) : 0;
  const TB = 1024 * 1024 * 1024 * 1024;
  const GB = 1024 * 1024 * 1024;
  const formatQuotaSize = (bytes: number, tbDecimals: number, gbDecimals: number): string => {
    if (bytes >= TB) {
      return `${(bytes / TB).toFixed(tbDecimals).replace(/\.0+$/, '')} TB`;
    }
    return `${(bytes / GB).toFixed(gbDecimals).replace(/\.0+$/, '')} GB`;
  };
  const formattedLimit = limitBytes > 0 ? formatQuotaSize(limitBytes, 1, 1) : 'Không giới hạn';
  const formattedUsage = usageBytes >= TB
    ? `${(usageBytes / TB).toFixed(2)} TB`
    : `${(usageBytes / GB).toFixed(2)} GB`;

  return {
    limitBytes,
    usageBytes,
    usageInDriveBytes,
    percentUsed,
    formattedLimit,
    formattedUsage,
  };
}

export async function listDriveGameBackups(gameTitle: string): Promise<DriveGameBackup[]> {
  let gameVaultId = await findChild(null, 'GameVault', false);
  let isAppData = false;
  if (!gameVaultId) {
    gameVaultId = await findChild(null, 'GameVault', true);
    if (gameVaultId) isAppData = true;
  }
  if (!gameVaultId) return [];

  const targetFolderBase = sanitizeTitleForFolder(gameTitle).toLowerCase();
  const findGameFolderIn = async (parentId: string) => {
    const entries = await listFolder(parentId, isAppData);
    return entries.find((e) => {
      if (e.mimeType !== FOLDER_MIME) return false;
      const name = e.name.toLowerCase();
      return name === targetFolderBase || name.startsWith(`${targetFolderBase} (`);
    });
  };

  const results: DriveGameBackup[] = [];
  const seenSlots = new Set<string>();

  // 1. Primary path: GameVault/Save Game/<Game>/<slot>
  const saveGameFolderId = await findChild(gameVaultId, 'Save Game', isAppData);
  if (saveGameFolderId) {
    const gameFolder = await findGameFolderIn(saveGameFolderId);
    if (gameFolder) {
      const slots = await listFolder(gameFolder.id, isAppData);
      for (const slot of slots) {
        if (slot.mimeType === FOLDER_MIME && !seenSlots.has(slot.name)) {
          seenSlots.add(slot.name);
          results.push({
            id: slot.id,
            slotTime: slot.name,
            drivePath: `GameVault/Save Game/${gameFolder.name}/${slot.name}`,
          });
        }
      }
    }
  }

  // 2. Legacy fallback: GameVault/<Game>/<slot>
  const legacyGameFolder = await findGameFolderIn(gameVaultId);
  if (legacyGameFolder) {
    const slots = await listFolder(legacyGameFolder.id, isAppData);
    for (const slot of slots) {
      if (slot.mimeType === FOLDER_MIME && !seenSlots.has(slot.name)) {
        seenSlots.add(slot.name);
        results.push({
          id: slot.id,
          slotTime: slot.name,
          drivePath: `GameVault/${legacyGameFolder.name}/${slot.name}`,
        });
      }
    }
  }

  return results.sort((a, b) => b.slotTime.localeCompare(a.slotTime));
}
