import electronModule from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

// In Electron runtime, electronModule has app, nativeImage. In test mode, fallback safely.
const electron = (typeof electronModule === 'object' && electronModule !== null ? electronModule : {}) as any;
const app = electron.app || {
  getPath: (_name: string) => path.join(os.tmpdir(), 'gamevault_test_userdata'),
};
const nativeImage = electron.nativeImage;

/**
 * Returns and ensures the thumbnails cache directory on SSD (userData).
 */
export function getThumbnailsCacheDir(): string {
  const dir = path.join(app.getPath('userData'), 'thumbnails');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/**
 * Computes deterministic cache key for a given file and target dimension.
 */
export function getThumbnailCacheKey(filePath: string, mtimeMs: number, size: number, width: number): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${filePath}:${mtimeMs}:${size}:${width}`)
    .digest('hex')
    .slice(0, 24);
  return `thumb_${hash}.jpg`;
}

/**
 * Simple concurrency queue for HDD reading and image thumbnail generation.
 * Limits simultaneous heavy disk reads to maxConcurrent (default 4) to prevent HDD thrashing.
 */
class TaskQueue {
  private running: number = 0;
  private queue: Array<{ execute: () => Promise<void>; reject: (err: unknown) => void; signal?: AbortSignal }> = [];
  private maxConcurrent: number;

  constructor(maxConcurrent: number = 2) {
    this.maxConcurrent = maxConcurrent;
  }

  enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new Error('Aborted'));
    }
    return new Promise<T>((resolve, reject) => {
      const execute = async () => {
        if (signal?.aborted) {
          reject(new Error('Aborted'));
          this.next();
          return;
        }
        this.running++;
        try {
          const result = await task();
          resolve(result);
        } catch (err) {
          reject(err);
        } finally {
          this.running--;
          this.next();
        }
      };

      if (this.running < this.maxConcurrent) {
        void execute();
      } else {
        this.queue.push({ execute, reject, signal });
      }
    });
  }

  private next(): void {
    while (this.queue.length > 0 && this.running < this.maxConcurrent) {
      const entry = this.queue.shift();
      if (!entry) break;
      if (entry.signal?.aborted) {
        entry.reject(new Error('Aborted'));
        continue;
      }
      void entry.execute();
    }
  }
}

const thumbnailQueue = new TaskQueue(2);
const inFlightThumbnails = new Map<string, Promise<string | null>>();

interface ThumbIndexEntry {
  thumbFile: string;
  realPath: string;
}

const THUMB_INDEX_MAX_ENTRIES = 6000;
let thumbIndexLoadedDir: string | null = null;
let thumbIndexMap = new Map<string, ThumbIndexEntry>();
let thumbIndexDirty = false;
let thumbIndexFlushTimer: NodeJS.Timeout | null = null;

function normalizeThumbIndexKey(filePath: string, width: number): string {
  const norm = process.platform === 'win32' ? path.resolve(filePath).toLowerCase() : path.resolve(filePath);
  return `${norm}|${width}`;
}

async function ensureThumbIndexLoaded(cacheDir: string): Promise<void> {
  if (thumbIndexLoadedDir === cacheDir) return;
  thumbIndexLoadedDir = cacheDir;
  thumbIndexMap = new Map();
  try {
    const raw = await fs.promises.readFile(path.join(cacheDir, 'index.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v === 'object' && typeof (v as any).thumbFile === 'string' && typeof (v as any).realPath === 'string') {
          thumbIndexMap.set(k, { thumbFile: (v as any).thumbFile, realPath: (v as any).realPath });
        }
      }
    }
  } catch {
    // No index yet or corrupted — start clean
  }
}

function scheduleThumbIndexFlush(cacheDir: string): void {
  if (!thumbIndexDirty || thumbIndexFlushTimer) return;
  thumbIndexFlushTimer = setTimeout(() => {
    thumbIndexFlushTimer = null;
    if (!thumbIndexDirty) return;
    thumbIndexDirty = false;
    const obj: Record<string, ThumbIndexEntry> = {};
    for (const [k, v] of thumbIndexMap.entries()) {
      obj[k] = v;
    }
    const indexPath = path.join(cacheDir, 'index.json');
    const tmpPath = `${indexPath}.tmp.${process.pid}`;
    fs.promises.writeFile(tmpPath, JSON.stringify(obj), 'utf8')
      .then(() => fs.promises.rename(tmpPath, indexPath))
      .catch(() => {});
  }, 1500);
  if (typeof thumbIndexFlushTimer.unref === 'function') {
    thumbIndexFlushTimer.unref();
  }
}

function recordThumbIndex(cacheDir: string, filePath: string, width: number, thumbFile: string, realPath: string): void {
  const key = normalizeThumbIndexKey(filePath, width);
  const existing = thumbIndexMap.get(key);
  if (existing && existing.thumbFile === thumbFile && existing.realPath === realPath) return;
  if (thumbIndexMap.size >= THUMB_INDEX_MAX_ENTRIES) {
    const oldestKey = thumbIndexMap.keys().next().value;
    if (oldestKey) thumbIndexMap.delete(oldestKey);
  }
  thumbIndexMap.delete(key);
  thumbIndexMap.set(key, { thumbFile, realPath });
  thumbIndexDirty = true;
  scheduleThumbIndexFlush(cacheDir);
}

/**
 * Fast-path SSD-only lookup: resolves a cached thumbnail path WITHOUT touching the source HDD.
 * Returns null on cache miss so the caller can fall back to verified HDD generation.
 */
export async function getCachedThumbnailFast(
  filePath: string,
  width: number = 480
): Promise<{ thumbPath: string; realPath: string } | null> {
  const cacheDir = getThumbnailsCacheDir();
  await ensureThumbIndexLoaded(cacheDir);
  const key = normalizeThumbIndexKey(filePath, width);
  const entry = thumbIndexMap.get(key);
  if (!entry) return null;
  const thumbPath = path.join(cacheDir, entry.thumbFile);
  try {
    await fs.promises.access(thumbPath);
    return { thumbPath, realPath: entry.realPath };
  } catch {
    thumbIndexMap.delete(key);
    thumbIndexDirty = true;
    scheduleThumbIndexFlush(cacheDir);
    return null;
  }
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Generates an in-memory JPEG thumbnail buffer from an image path using Electron's nativeImage.
 */
export async function generateThumbnailBuffer(
  filePath: string,
  width: number = 480,
  height: number = 270
): Promise<Buffer | null> {
  if (!nativeImage) {
    return null;
  }

  // Tier 1: Try nativeImage.createThumbnailFromPath (uses fast OS native shell thumbnailer)
  try {
    if (typeof nativeImage.createThumbnailFromPath === 'function') {
      const thumb = await nativeImage.createThumbnailFromPath(filePath, { width, height });
      if (thumb && !thumb.isEmpty()) {
        return thumb.toJPEG(80);
      }
    }
  } catch {
    // Fall through to Tier 2
  }

  // Tier 2: Try async file read + nativeImage.createFromBuffer + resize
  try {
    const createImg =
      typeof nativeImage.createFromBuffer === 'function'
        ? async () => nativeImage.createFromBuffer(await fs.promises.readFile(filePath))
        : typeof nativeImage.createFromPath === 'function'
          ? async () => nativeImage.createFromPath(filePath)
          : null;
    if (createImg) {
      const img = await createImg();
      if (img && !img.isEmpty()) {
        await yieldToEventLoop();
        const size = img.getSize();
        const targetHeight = Math.round((width / (size.width || 1)) * (size.height || 1)) || height;
        const resized = img.resize({ width, height: targetHeight, quality: 'good' });
        await yieldToEventLoop();
        return resized.toJPEG(80);
      }
    }
  } catch {
    // Failed
  }

  return null;
}

/**
 * Gets or generates a cached JPEG thumbnail on the fast primary SSD (userData/thumbnails).
 * Returns the absolute path of the cached thumbnail file, or null if generation was not possible.
 */
export async function getOrGenerateThumbnail(
  filePath: string,
  width: number = 480,
  height: number = 270,
  signal?: AbortSignal,
  originalRequestPath?: string
): Promise<string | null> {
  if (signal?.aborted) return null;

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
    if (stat.isDirectory()) return null;
  } catch {
    return null;
  }

  const cacheDir = getThumbnailsCacheDir();
  await ensureThumbIndexLoaded(cacheDir);
  const cacheFileName = getThumbnailCacheKey(filePath, stat.mtimeMs, stat.size, width);
  const cacheFilePath = path.join(cacheDir, cacheFileName);

  // Fast path: cached file already exists on SSD!
  try {
    await fs.promises.access(cacheFilePath);
    recordThumbIndex(cacheDir, originalRequestPath || filePath, width, cacheFileName, filePath);
    return cacheFilePath;
  } catch {
    // Cache miss
  }

  const existing = inFlightThumbnails.get(cacheFilePath);
  if (existing) {
    return existing;
  }

  // Enqueue thumbnail generation through the bounded concurrency worker pool
  const promise = thumbnailQueue.enqueue(async () => {
    if (signal?.aborted) return null;
    // Check again in case a parallel request just created it
    try {
      await fs.promises.access(cacheFilePath);
      recordThumbIndex(cacheDir, originalRequestPath || filePath, width, cacheFileName, filePath);
      return cacheFilePath;
    } catch {
      // Proceed to generate
    }

    const buffer = await generateThumbnailBuffer(filePath, width, height);
    if (!buffer || buffer.length === 0) {
      return null;
    }

    try {
      await fs.promises.writeFile(cacheFilePath, buffer);
      recordThumbIndex(cacheDir, originalRequestPath || filePath, width, cacheFileName, filePath);
      return cacheFilePath;
    } catch (err) {
      console.warn(`[thumbnails] Failed to write cache for ${filePath}:`, err);
      return null;
    }
  }, signal).catch(() => null).finally(() => {
    inFlightThumbnails.delete(cacheFilePath);
  });

  inFlightThumbnails.set(cacheFilePath, promise);
  return promise;
}

/**
 * Optimizes an image for use as a Game Poster (2:3) or Hero Banner (16:9).
 * Resizes, compresses to high-quality JPEG, and saves into userData/covers on SSD.
 * Synchronous execution to preserve compatibility with existing sync APIs.
 * Returns the destination SSD file path.
 */
export function optimizeAndSaveCover(
  sourcePath: string,
  gameId: number,
  type: 'poster' | 'banner',
  targetDir: string
): string {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Screenshot file not found: ${sourcePath}`);
  }

  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const fileName = `cover_${gameId}_${type}_${Date.now()}.jpg`;
  const destPath = path.join(targetDir, fileName);

  if (nativeImage && typeof nativeImage.createFromPath === 'function') {
    try {
      const img = nativeImage.createFromPath(sourcePath);
      if (!img.isEmpty()) {
        const origSize = img.getSize();
        let targetWidth: number;
        let targetHeight: number;

        if (type === 'poster') {
          // Poster 2:3 vertical aspect ratio, max width 600px
          targetWidth = Math.min(origSize.width, 600);
          targetHeight = Math.round(targetWidth * 1.5);
        } else {
          // Banner 16:9 horizontal hero, max width 1920px
          targetWidth = Math.min(origSize.width, 1920);
          targetHeight = Math.round(targetWidth * (9 / 16));
        }

        const resized = img.resize({ width: targetWidth, height: targetHeight, quality: 'better' });
        const jpegBuffer = resized.toJPEG(85);
        fs.writeFileSync(destPath, jpegBuffer);
        return destPath;
      }
    } catch (err) {
      console.warn(`[covers] nativeImage optimization failed, falling back to copy:`, err);
    }
  }

  // Fallback: copy file to targetDir on SSD
  const ext = path.extname(sourcePath) || '.jpg';
  const fallbackPath = path.join(targetDir, `cover_${gameId}_${type}_${Date.now()}${ext}`);
  fs.copyFileSync(sourcePath, fallbackPath);
  return fallbackPath;
}
