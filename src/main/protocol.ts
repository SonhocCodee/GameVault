import electronModule from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { getOrGenerateThumbnail } from './thumbnails.ts';
import {
  isValidDriveFileId,
  fetchDriveThumbnailBuffer,
  fetchDriveMediaResponse,
} from './drive.ts';

// In Electron main process runtime, electronModule is the Electron API object.
// In Node.js / test runner mode, electronModule is a string path to electron executable.
const electron = (typeof electronModule === 'object' && electronModule !== null ? electronModule : {}) as any;
const app = electron.app || {
  getPath: (_name: string) => path.join(os.tmpdir(), 'gamevault_test_userdata'),
};
const protocol = electron.protocol || {
  registerSchemesAsPrivileged: () => {},
  handle: () => {},
};

/**
 * Privileged scheme configuration for media streaming.
 * Must be registered before app is ready.
 */
export function registerMediaProtocolScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'game-media',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ]);
}

/**
 * Map file extensions to correct MIME types.
 */
export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mimeMap: Record<string, string> = {
    // Images
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.heic': 'image/heic',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    // Videos
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.m4v': 'video/mp4',
    // Audio
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.aac': 'audio/aac',
    '.flac': 'audio/flac',
  };

  return mimeMap[ext] || 'application/octet-stream';
}

export interface Http206RangeResult {
  statusCode: 200 | 206 | 416;
  start: number;
  end: number;
  contentLength: number;
  contentRange: string | null;
}

/**
 * Calculates byte range for HTTP 206 Partial Content video streaming.
 */
export function calculateHttp206Range(
  rangeHeader: string | null | undefined,
  totalFileSize: number
): Http206RangeResult {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) {
    return {
      statusCode: 200,
      start: 0,
      end: totalFileSize - 1,
      contentLength: totalFileSize,
      contentRange: null,
    };
  }

  const parts = rangeHeader.replace('bytes=', '').trim().split('-');
  let start = parseInt(parts[0], 10);
  let end = parts[1] ? parseInt(parts[1], 10) : totalFileSize - 1;

  // Suffix range: bytes=-500 (last 500 bytes)
  if (isNaN(start)) {
    start = totalFileSize - end;
    end = totalFileSize - 1;
  }

  // End exceeds file size
  if (isNaN(end) || end >= totalFileSize) {
    end = totalFileSize - 1;
  }

  // Unsatisfiable range (start beyond EOF or start > end)
  if (start > end || start >= totalFileSize || start < 0) {
    return {
      statusCode: 416,
      start: 0,
      end: 0,
      contentLength: 0,
      contentRange: `bytes */${totalFileSize}`,
    };
  }

  const contentLength = end - start + 1;
  return {
    statusCode: 206,
    start,
    end,
    contentLength,
    contentRange: `bytes ${start}-${end}/${totalFileSize}`,
  };
}

/**
 * Parses local file system path from game-media URL.
 * Handles formats:
 * - game-media://local/E:/Game/PBZ/screenshot.png
 * - game-media://local/E%3A%2FGame%2FPBZ%2Fscreenshot.png
 * - game-media:///E:/Game/PBZ/screenshot.png
 */
export function parseMediaUrlToFilePath(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'game-media:' || (parsed.host && parsed.host !== 'local') || parsed.username || parsed.password) {
      return '';
    }
    let pathname = decodeURIComponent(parsed.pathname);

    // If host is 'local', pathname starts with '/E:/...' or similar
    // If no host, pathname might be '/local/E:/...' or '/E:/...'
    if (parsed.host === 'local') {
      // Remove leading slash if followed by drive letter (e.g. /E:/ -> E:/)
      if (/^\/[a-zA-Z]:/.test(pathname) || pathname.startsWith('///')) {
        pathname = pathname.slice(1);
      }
    } else if (pathname.startsWith('/local/')) {
      pathname = pathname.replace(/^\/local\//, '');
      if (/^\/[a-zA-Z]:/.test(pathname)) {
        pathname = pathname.slice(1);
      }
    } else if (/^\/[a-zA-Z]:/.test(pathname)) {
      pathname = pathname.slice(1);
    }

    return path.normalize(pathname);
  } catch {
    return '';
  }
}

function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative) && (process.platform !== 'win32' || !relative.includes(':'));
}

export async function resolveAllowedMediaPath(file: string, roots: readonly string[]): Promise<string | null> {
  try {
    if (!path.isAbsolute(file) || getMimeType(file) === 'application/octet-stream') return null;
    const root = roots.find(candidate => isInside(candidate, file));
    if (!root) return null;

    // Check before I/O as well as after resolving directory junctions and symlinks.
    const [realRoot, realFile] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(file)]);
    if (!isInside(realRoot, realFile) || getMimeType(realFile) !== getMimeType(file)) return null;
    return realFile;
  } catch {
    return null;
  }
}

const DRIVE_THUMB_CACHE_MAX_BYTES = 100 * 1024 * 1024; // 100 MB
const DRIVE_PREVIEW_CACHE_MAX_BYTES = 250 * 1024 * 1024; // 250 MB

async function pruneCacheDir(dirPath: string, maxBytes: number): Promise<void> {
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    const files: Array<{ fullPath: string; size: number; mtimeMs: number }> = [];
    let totalSize = 0;

    for (const entry of entries) {
      if (!entry.isFile() || entry.name.endsWith('.part')) continue;
      const fullPath = path.join(dirPath, entry.name);
      try {
        const stat = await fs.promises.stat(fullPath);
        totalSize += stat.size;
        files.push({ fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch {}
    }

    if (totalSize <= maxBytes) return;

    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const targetBytes = Math.floor(maxBytes * 0.85);
    for (const f of files) {
      if (totalSize <= targetBytes) break;
      try {
        await fs.promises.unlink(f.fullPath);
        totalSize -= f.size;
      } catch {}
    }
  } catch {}
}

function extFromImageMime(contentType: string): string {
  switch (contentType.toLowerCase()) {
    case 'image/png': return '.png';
    case 'image/webp': return '.webp';
    case 'image/gif': return '.gif';
    default: return '.jpg';
  }
}

export async function handleDriveProtocolRequest(
  request: Request,
  options?: { userDataDir?: string }
): Promise<Response | null> {
  let parsed: URL;
  try {
    parsed = new URL(request.url);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== 'game-media:' ||
    parsed.username ||
    parsed.password ||
    (parsed.host !== 'drive-thumb' && parsed.host !== 'drive')
  ) {
    return null;
  }

  const mediaHeaders = {
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
  };

  let fileId = '';
  try {
    fileId = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  } catch {
    return new Response('Invalid Drive file ID', { status: 400, headers: { 'Content-Type': 'text/plain' } });
  }

  if (!isValidDriveFileId(fileId)) {
    return new Response('Invalid Drive file ID', { status: 400, headers: { 'Content-Type': 'text/plain' } });
  }

  const userDataDir = options?.userDataDir || app.getPath('userData');

  if (parsed.host === 'drive-thumb') {
    const thumbCacheDir = path.join(userDataDir, 'drive-thumb-cache');
    const candidates: Array<{ ext: string; mime: string }> = [
      { ext: '.jpg', mime: 'image/jpeg' },
      { ext: '.png', mime: 'image/png' },
      { ext: '.webp', mime: 'image/webp' },
      { ext: '.gif', mime: 'image/gif' },
    ];

    for (const c of candidates) {
      const cachedPath = path.join(thumbCacheDir, `${fileId}${c.ext}`);
      if (fs.existsSync(cachedPath)) {
        try {
          const stat = await fs.promises.stat(cachedPath);
          const now = new Date();
          fs.promises.utimes(cachedPath, now, now).catch(() => {});
          const stream = Readable.toWeb(fs.createReadStream(cachedPath));
          return new Response(stream as unknown as BodyInit, {
            status: 200,
            statusText: 'OK',
            headers: {
              ...mediaHeaders,
              'Content-Type': c.mime,
              'Content-Length': String(stat.size),
              'Cache-Control': 'public, max-age=604800',
            },
          });
        } catch {}
      }
    }

    const widthParam = Number(parsed.searchParams.get('w'));
    const width = Number.isSafeInteger(widthParam) && widthParam > 0 ? Math.min(widthParam, 1200) : 480;
    const fetched = await fetchDriveThumbnailBuffer(fileId, width);
    if (!fetched) {
      return new Response('Drive Thumbnail Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    }

    try {
      fs.mkdirSync(thumbCacheDir, { recursive: true });
      const ext = extFromImageMime(fetched.contentType);
      const cachePath = path.join(thumbCacheDir, `${fileId}${ext}`);
      const partPath = `${cachePath}.part.${process.pid}.${Date.now()}`;
      await fs.promises.writeFile(partPath, fetched.buffer);
      await fs.promises.rename(partPath, cachePath);
      void pruneCacheDir(thumbCacheDir, DRIVE_THUMB_CACHE_MAX_BYTES);
    } catch {}

    return new Response(fetched.buffer as unknown as BodyInit, {
      status: 200,
      statusText: 'OK',
      headers: {
        ...mediaHeaders,
        'Content-Type': fetched.contentType,
        'Content-Length': String(fetched.buffer.length),
        'Cache-Control': 'public, max-age=604800',
      },
    });
  }

  // Host === 'drive'
  const nameParam = parsed.searchParams.get('name') || '';
  const mimeType = getMimeType(nameParam);
  const rangeHeader = request.headers.get('range');

  if (mimeType.startsWith('image/')) {
    const ext = path.extname(nameParam).toLowerCase() || '.png';
    const previewCacheDir = path.join(userDataDir, 'drive-preview-cache');
    const cachePath = path.join(previewCacheDir, `${fileId}${ext}`);

    if (fs.existsSync(cachePath)) {
      try {
        const stat = await fs.promises.stat(cachePath);
        const now = new Date();
        fs.promises.utimes(cachePath, now, now).catch(() => {});
        const stream = Readable.toWeb(fs.createReadStream(cachePath));
        return new Response(stream as unknown as BodyInit, {
          status: 200,
          statusText: 'OK',
          headers: {
            ...mediaHeaders,
            'Content-Type': mimeType,
            'Content-Length': String(stat.size),
            'Cache-Control': 'public, max-age=86400',
          },
        });
      } catch {}
    }

    let resp: Response;
    try {
      resp = await fetchDriveMediaResponse(fileId);
    } catch {
      return new Response('Drive Image Error', { status: 502, headers: { 'Content-Type': 'text/plain' } });
    }
    if (!resp.ok) {
      return new Response('Drive Image Not Found', {
        status: resp.status === 404 ? 404 : 502,
        headers: { 'Content-Type': 'text/plain' },
      });
    }

    const buffer = Buffer.from(await resp.arrayBuffer());
    try {
      fs.mkdirSync(previewCacheDir, { recursive: true });
      const partPath = `${cachePath}.part.${process.pid}.${Date.now()}`;
      await fs.promises.writeFile(partPath, buffer);
      await fs.promises.rename(partPath, cachePath);
      void pruneCacheDir(previewCacheDir, DRIVE_PREVIEW_CACHE_MAX_BYTES);
    } catch {}

    return new Response(buffer as unknown as BodyInit, {
      status: 200,
      statusText: 'OK',
      headers: {
        ...mediaHeaders,
        'Content-Type': mimeType,
        'Content-Length': String(buffer.length),
        'Cache-Control': 'public, max-age=86400',
      },
    });
  }

  if (mimeType.startsWith('video/') || mimeType.startsWith('audio/') || rangeHeader) {
    let resp: Response;
    try {
      resp = await fetchDriveMediaResponse(fileId, rangeHeader);
    } catch {
      return new Response('Drive Stream Error', { status: 502, headers: { 'Content-Type': 'text/plain' } });
    }

    if (!resp.ok && resp.status !== 206 && resp.status !== 416) {
      return new Response('Drive Media Not Found', {
        status: resp.status === 404 ? 404 : 502,
        headers: { 'Content-Type': 'text/plain' },
      });
    }

    const outHeaders: Record<string, string> = {
      ...mediaHeaders,
      'Accept-Ranges': 'bytes',
      'Content-Type': mimeType !== 'application/octet-stream'
        ? mimeType
        : (resp.headers.get('content-type') || 'video/mp4'),
      'Cache-Control': 'no-cache',
    };
    const contentRange = resp.headers.get('content-range');
    if (contentRange) outHeaders['Content-Range'] = contentRange;
    const contentLength = resp.headers.get('content-length');
    if (contentLength) outHeaders['Content-Length'] = contentLength;

    if (resp.status === 416) {
      return new Response(null, { status: 416, statusText: resp.statusText || 'Range Not Satisfiable', headers: outHeaders });
    }

    return new Response(resp.body as unknown as BodyInit, {
      status: resp.status,
      statusText: resp.statusText || 'OK',
      headers: outHeaders,
    });
  }

  return new Response('Unsupported Drive Media Type', { status: 400, headers: { 'Content-Type': 'text/plain' } });
}

/**
 * Registers protocol handler for 'game-media://'.
 * Streams large videos using HTTP 206 Byte Ranges and Node createReadStream
 * without buffering entire files into memory.
 * For images with ?thumb=1, generates & serves hardware-accelerated SSD-cached thumbnails.
 * Also handles game-media://drive-thumb/<id> and game-media://drive/<id> for zero-download Drive preview.
 */
export function registerMediaProtocolHandler(getRoots: () => readonly string[]): void {
  protocol.handle('game-media', async (request: Request) => {
    try {
      const driveResp = await handleDriveProtocolRequest(request);
      if (driveResp) return driveResp;

      const filePath = await resolveAllowedMediaPath(parseMediaUrlToFilePath(request.url), getRoots());
      if (!filePath) {
        return new Response('File Not Found', {
          status: 404,
          statusText: 'Not Found',
          headers: { 'Content-Type': 'text/plain' },
        });
      }

      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) {
        return new Response('Cannot serve directory as media', {
          status: 400,
          statusText: 'Bad Request',
          headers: { 'Content-Type': 'text/plain' },
        });
      }

      const totalSize = stat.size;
      const mimeType = getMimeType(filePath);
      const isVideo = mimeType.startsWith('video/') || mimeType.startsWith('audio/');
      const rangeHeader = request.headers.get('range');
      const mediaHeaders = {
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      };

      // Check for thumbnail query parameter (?thumb=1 or ?thumb=true)
      try {
        const parsedUrl = new URL(request.url);
        const isThumb = parsedUrl.searchParams.has('thumb');
        if (isThumb && mimeType.startsWith('image/')) {
          const widthParam = parsedUrl.searchParams.get('w');
          const width = Number(widthParam);
          const targetWidth = Number.isSafeInteger(width) && width > 0 ? Math.min(width, 1920) : 480;
          const thumbPath = await getOrGenerateThumbnail(filePath, targetWidth);
          if (thumbPath && fs.existsSync(thumbPath)) {
            const thumbStat = fs.statSync(thumbPath);
            const thumbStream = fs.createReadStream(thumbPath);
            const webStream = Readable.toWeb(thumbStream);

            return new Response(webStream as unknown as BodyInit, {
              status: 200,
              statusText: 'OK',
              headers: {
                ...mediaHeaders,
                'Accept-Ranges': 'bytes',
                'Content-Length': String(thumbStat.size),
                'Content-Type': 'image/jpeg',
                'Cache-Control': 'public, max-age=31536000, immutable',
              },
            });
          }
        }
      } catch {
        // Fall through to regular streaming
      }

      // For videos or any media requesting byte ranges, support HTTP 206
      if (rangeHeader || isVideo) {
        const range = calculateHttp206Range(rangeHeader, totalSize);

        if (range.statusCode === 416) {
          return new Response(null, {
            status: 416,
            statusText: 'Range Not Satisfiable',
            headers: {
              'Content-Range': range.contentRange || `bytes */${totalSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Type': mimeType,
            },
          });
        }

        if (range.statusCode === 206) {
          // Stream requested chunk directly from disk via createReadStream
          const nodeStream = fs.createReadStream(filePath, {
            start: range.start,
            end: range.end,
          });
          const webStream = Readable.toWeb(nodeStream);

          return new Response(webStream as unknown as BodyInit, {
            status: 206,
            statusText: 'Partial Content',
            headers: {
              ...mediaHeaders,
              'Content-Range': range.contentRange!,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(range.contentLength),
              'Content-Type': mimeType,
              'Cache-Control': 'no-cache',
            },
          });
        }
      }

      // Full content response (images or video without range header)
      const fullStream = fs.createReadStream(filePath);
      const webStream = Readable.toWeb(fullStream);

      return new Response(webStream as unknown as BodyInit, {
        status: 200,
        statusText: 'OK',
        headers: {
          ...mediaHeaders,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(totalSize),
          'Content-Type': mimeType,
          'Cache-Control': 'max-age=86400',
        },
      });
    } catch {
      return new Response('Media Streaming Error', {
        status: 500,
        statusText: 'Internal Server Error',
        headers: { 'Content-Type': 'text/plain' },
      });
    }
  });
}
