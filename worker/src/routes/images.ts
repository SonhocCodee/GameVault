import type { RouteHandler, Env, AuthUser, D1Database } from '../types.ts';
import { authenticate } from '../auth.ts';
import { CommunityError, rateLimit } from '../community-common.ts';
import { checkRateLimit } from '../request-limits.ts';
import { errorResponse, jsonResponse, PayloadTooLargeError, readBoundedBody, StorageCapacityError } from '../utils.ts';

export const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10MB
const MAX_D1_IMAGE_SIZE_BYTES = 1_500_000;
export const MAX_D1_IMAGE_STORAGE_BYTES = 64 * 1024 * 1024;
export const MAX_D1_SHARD_STORAGE_BYTES = 420 * 1024 * 1024; // Safe raw BLOB cap per 500MB D1 shard
export const MAX_D1_SHARD_FILE_BYTES = 460 * 1024 * 1024; // Safe SQLite file_size cap per 500MB D1 shard
export const MAX_D1_IMAGE_SHARDS = 9;

export interface ImageShardEntry {
  index: number;
  binding: string;
  name: string;
  db: D1Database;
}

export interface ImageShardStats extends ImageShardEntry {
  ok: boolean;
  pingMs: number;
  totalBytes: number;
  imageCount: number;
  fileSizeBytes: number;
  rowsRead: number;
  region: string;
  colo: string;
}

const SHARD_KEY_REGEX = /^s([1-9])_(.+)$/;

export function maxImageBytes(env: Env): number {
  return env.IMAGES_BUCKET ? MAX_IMAGE_SIZE_BYTES : MAX_D1_IMAGE_SIZE_BYTES;
}

export function getImageShards(env: Env): ImageShardEntry[] {
  const shards: ImageShardEntry[] = [];
  for (let i = 1; i <= MAX_D1_IMAGE_SHARDS; i++) {
    const binding = `IMAGE_DB_${i}`;
    const db = (env as unknown as Record<string, unknown>)[binding] as D1Database | undefined;
    if (db && typeof db.prepare === 'function') {
      shards.push({
        index: i,
        binding,
        name: `game-vault-images-${i}`,
        db,
      });
    }
  }
  return shards;
}

export function parseImageShardKey(key: string): { shardIndex: number | null; baseKey: string } {
  const match = SHARD_KEY_REGEX.exec(key);
  if (!match) {
    return { shardIndex: null, baseKey: key };
  }
  return {
    shardIndex: Number(match[1]),
    baseKey: match[2],
  };
}

export function stripImageShardPrefix(key: string): string {
  return parseImageShardKey(key).baseKey;
}

function normalizeBinaryData(value: unknown): Uint8Array | null {
  if (!value) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return new Uint8Array(value);
  return null;
}

export async function getShardStats(shard: ImageShardEntry): Promise<ImageShardStats> {
  const start = Date.now();
  try {
    const res = await shard.db
      .prepare('SELECT total_bytes, image_count FROM shard_meta WHERE id = 1')
      .all<{ total_bytes?: number; image_count?: number }>();
    const row = res?.results?.[0];
    if (row) {
      return {
        ...shard,
        ok: true,
        pingMs: Date.now() - start,
        totalBytes: Number(row.total_bytes || 0),
        imageCount: Number(row.image_count || 0),
        fileSizeBytes: Number(res?.meta?.size_after || 0),
        rowsRead: Number(res?.meta?.rows_read || 0),
        region: String(res?.meta?.served_by_region || 'APAC'),
        colo: String(res?.meta?.served_by_colo || ''),
      };
    }
  } catch {
    // Fallback to direct count if shard_meta table has not been initialized yet.
  }

  try {
    const res = await shard.db
      .prepare('SELECT COUNT(*) AS image_count, COALESCE(SUM(LENGTH(data)), 0) AS total_bytes FROM image_store')
      .all<{ image_count?: number; total_bytes?: number }>();
    const row = res?.results?.[0];
    return {
      ...shard,
      ok: true,
      pingMs: Date.now() - start,
      totalBytes: Number(row?.total_bytes || 0),
      imageCount: Number(row?.image_count || 0),
      fileSizeBytes: Number(res?.meta?.size_after || 0),
      rowsRead: Number(res?.meta?.rows_read || 0),
      region: String(res?.meta?.served_by_region || 'APAC'),
      colo: String(res?.meta?.served_by_colo || ''),
    };
  } catch {
    return {
      ...shard,
      ok: false,
      pingMs: Date.now() - start,
      totalBytes: 0,
      imageCount: 0,
      fileSizeBytes: 0,
      rowsRead: 0,
      region: 'APAC',
      colo: '',
    };
  }
}

export async function selectWritableShards(env: Env, payloadBytes: number): Promise<ImageShardStats[]> {
  const shards = getImageShards(env);
  if (shards.length === 0) return [];
  const stats = await Promise.all(shards.map((shard) => getShardStats(shard)));
  return stats
    .filter(
      (s) =>
        s.ok &&
        s.totalBytes + payloadBytes <= MAX_D1_SHARD_STORAGE_BYTES &&
        (s.fileSizeBytes === 0 || s.fileSizeBytes + payloadBytes <= MAX_D1_SHARD_FILE_BYTES)
    )
    .sort((a, b) => {
      if (a.totalBytes !== b.totalBytes) return a.totalBytes - b.totalBytes;
      if (a.fileSizeBytes !== b.fileSizeBytes) return a.fileSizeBytes - b.fileSizeBytes;
      return a.index - b.index;
    });
}

async function writeImageToShard(
  shard: ImageShardEntry,
  storedKey: string,
  mime: string,
  binary: Uint8Array
): Promise<boolean> {
  const result = await shard.db
    .prepare(
      `INSERT INTO image_store (key, mime_type, data, size, uploaded_at)
       SELECT ?, ?, ?, ?, datetime('now')
       WHERE COALESCE((SELECT total_bytes FROM shard_meta WHERE id = 1), 0) + ? <= ?
       ON CONFLICT(key) DO UPDATE SET
         mime_type = excluded.mime_type,
         data = excluded.data,
         size = excluded.size,
         uploaded_at = datetime('now')`
    )
    .bind(storedKey, mime, binary, binary.byteLength, binary.byteLength, MAX_D1_SHARD_STORAGE_BYTES)
    .run();
  if (!result.success) {
    throw new Error(result.error || `Failed to write image to ${shard.binding}`);
  }
  return Number(result.meta?.changes || 0) > 0;
}

/**
 * Verifies magic-byte signatures for supported image types (PNG, JPEG, WebP, GIF)
 * so non-image payloads cannot be uploaded or ingested with a spoofed Content-Type.
 */
export function hasValidImageSignature(bytes: Uint8Array, mime: string): boolean {
  if (!bytes || bytes.length < 4) return false;
  switch (mime) {
    case 'image/png':
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case 'image/jpeg':
    case 'image/jpg':
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/gif':
      return (
        bytes.length >= 6 &&
        bytes[0] === 0x47 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x38 &&
        (bytes[4] === 0x37 || bytes[4] === 0x39) &&
        bytes[5] === 0x61
      );
    case 'image/webp':
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    default:
      return false;
  }
}

/**
 * Saves binary image to cloud storage:
 * - Writes to Cloudflare R2 bucket if configured.
 * - Distributes evenly across bound IMAGE_DB_1..9 shards when configured.
 * - Falls back to primary D1 image_store only when no shards are bound.
 * Returns a URL only after the storage write succeeds.
 */
export async function saveImageToCloud(
  key: string,
  buffer: ArrayBuffer | Uint8Array,
  mime: string,
  env: Env,
  meta?: { uploadedBy?: string; kind?: string }
): Promise<string> {
  const binary = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  if (env.IMAGES_BUCKET) {
    await env.IMAGES_BUCKET.put(key, binary, {
      httpMetadata: { contentType: mime },
      customMetadata: {
        uploadedBy: meta?.uploadedBy || 'system',
        uploadedAt: new Date().toISOString(),
        kind: meta?.kind || 'general',
      },
    });
    return `/api/images/${key}`;
  }

  const shards = getImageShards(env);
  if (shards.length > 0) {
    if (binary.byteLength > MAX_D1_IMAGE_SIZE_BYTES) throw new PayloadTooLargeError();
    const parsed = parseImageShardKey(key);
    if (parsed.shardIndex !== null) {
      const target = shards.find((s) => s.index === parsed.shardIndex);
      if (!target) {
        throw new Error(`Target image shard IMAGE_DB_${parsed.shardIndex} is not bound`);
      }
      const stat = await getShardStats(target);
      if (
        !stat.ok ||
        stat.totalBytes + binary.byteLength > MAX_D1_SHARD_STORAGE_BYTES ||
        (stat.fileSizeBytes > 0 && stat.fileSizeBytes + binary.byteLength > MAX_D1_SHARD_FILE_BYTES)
      ) {
        throw new StorageCapacityError();
      }
      const written = await writeImageToShard(target, key, mime, binary);
      if (!written) throw new StorageCapacityError();
      return `/api/images/${key}`;
    }

    const candidates = await selectWritableShards(env, binary.byteLength);
    if (candidates.length === 0) throw new StorageCapacityError();
    for (const shard of candidates) {
      const storedKey = `s${shard.index}_${key}`;
      const written = await writeImageToShard(shard, storedKey, mime, binary);
      if (written) {
        return `/api/images/${storedKey}`;
      }
    }
    throw new StorageCapacityError();
  }

  if (env.DB) {
    if (binary.byteLength > MAX_D1_IMAGE_SIZE_BYTES) throw new PayloadTooLargeError();
    // Enforce the shared budget within the write so concurrent uploads cannot overshoot it.
    const result = await env.DB.prepare(
      `INSERT OR REPLACE INTO image_store (key, mime_type, data, uploaded_at)
       SELECT ?, ?, ?, datetime('now')
       WHERE (SELECT COALESCE(SUM(length(data)), 0) FROM image_store WHERE key != ?) + ? <= ?`
    ).bind(key, mime, binary, key, binary.byteLength, MAX_D1_IMAGE_STORAGE_BYTES).run();
    if (!result.success) {
      throw new Error(result.error || 'Failed to save image to cloud storage');
    }
    if (result.meta?.changes === 0) throw new StorageCapacityError();
    return `/api/images/${key}`;
  }

  throw new Error('Cloud storage is not enabled on this worker');
}

/**
 * Retrieves an image from R2, matching D1 image shard, or legacy primary D1 image_store.
 */
export async function getImageFromCloud(
  key: string,
  env: Env
): Promise<{ body: any; mime: string; size?: number; etag?: string } | null> {
  if (env.IMAGES_BUCKET) {
    const object = await env.IMAGES_BUCKET.get(key);
    if (object) {
      return {
        body: object.body,
        mime: object.httpMetadata?.contentType || 'image/jpeg',
        size: object.size,
        etag: object.httpEtag,
      };
    }
  }

  const parsed = parseImageShardKey(key);
  if (parsed.shardIndex !== null) {
    const target = getImageShards(env).find((s) => s.index === parsed.shardIndex);
    if (target) {
      try {
        const row = await target.db
          .prepare('SELECT mime_type, data FROM image_store WHERE key = ?')
          .bind(key)
          .first<any>();
        const data = normalizeBinaryData(row?.data);
        if (data) {
          return {
            body: data,
            mime: row.mime_type || 'image/jpeg',
            size: data.byteLength,
          };
        }
      } catch {}
    }
  }

  if (env.DB) {
    try {
      const row = await env.DB.prepare('SELECT mime_type, data FROM image_store WHERE key = ?').bind(key).first<any>();
      const data = normalizeBinaryData(row?.data);
      if (data) {
        return {
          body: data,
          mime: row.mime_type || 'image/jpeg',
          size: data.byteLength,
        };
      }
    } catch {}
  }

  return null;
}

export async function headImageInCloud(
  key: string,
  env: Env
): Promise<{ mime: string; size: number } | null> {
  if (env.IMAGES_BUCKET) {
    const head = await env.IMAGES_BUCKET.head(key);
    if (head) {
      return {
        mime: head.httpMetadata?.contentType || 'image/jpeg',
        size: Number(head.size || 0),
      };
    }
  }

  const parsed = parseImageShardKey(key);
  if (parsed.shardIndex !== null) {
    const target = getImageShards(env).find((s) => s.index === parsed.shardIndex);
    if (target) {
      try {
        const row = await target.db
          .prepare('SELECT length(data) AS sz, mime_type FROM image_store WHERE key = ?')
          .bind(key)
          .first<any>();
        if (row && Number(row.sz) > 0) {
          return {
            mime: row.mime_type || 'image/jpeg',
            size: Number(row.sz),
          };
        }
      } catch {}
    }
  }

  if (env.DB) {
    try {
      const row = await env.DB
        .prepare('SELECT length(data) AS sz, mime_type FROM image_store WHERE key = ?')
        .bind(key)
        .first<any>();
      if (row && Number(row.sz) > 0) {
        return {
          mime: row.mime_type || 'image/jpeg',
          size: Number(row.sz),
        };
      }
    } catch {}
  }

  return null;
}

export async function saveCommunityImageBinary(
  bytes: Uint8Array,
  mime: string,
  env: Env
): Promise<{ key: string; storedInShard: boolean }> {
  const candidates = await selectWritableShards(env, bytes.byteLength);
  if (candidates.length === 0) {
    throw new StorageCapacityError();
  }

  const baseId = crypto.randomUUID();
  for (const shard of candidates) {
    const shardedKey = `s${shard.index}_${baseId}`;
    const result = await shard.db
      .prepare(
        `INSERT INTO community_image_blobs (key, mime_type, data, size, uploaded_at)
         SELECT ?, ?, ?, ?, datetime('now')
         WHERE COALESCE((SELECT total_bytes FROM shard_meta WHERE id = 1), 0) + ? <= ?
         ON CONFLICT(key) DO UPDATE SET
           mime_type = excluded.mime_type,
           data = excluded.data,
           size = excluded.size,
           uploaded_at = datetime('now')`
      )
      .bind(shardedKey, mime, bytes, bytes.byteLength, bytes.byteLength, MAX_D1_SHARD_STORAGE_BYTES)
      .run();
    if (!result.success) {
      throw new Error(result.error || `Failed to save community image to ${shard.binding}`);
    }
    if (Number(result.meta?.changes || 0) > 0) {
      return { key: shardedKey, storedInShard: true };
    }
  }

  throw new StorageCapacityError();
}

export async function getCommunityImageBinary(key: string, env: Env): Promise<Uint8Array | null> {
  const parsed = parseImageShardKey(key);
  if (parsed.shardIndex === null) return null;
  const target = getImageShards(env).find((s) => s.index === parsed.shardIndex);
  if (!target) return null;
  try {
    const row = await target.db
      .prepare('SELECT data FROM community_image_blobs WHERE key = ?')
      .bind(key)
      .first<any>();
    return normalizeBinaryData(row?.data);
  } catch {
    return null;
  }
}

export async function deleteCommunityImagesFromCloud(keys: string[], env: Env): Promise<void> {
  const uniqueKeys = [...new Set(keys.filter(Boolean))];
  if (uniqueKeys.length === 0) return;

  if (env.IMAGES_BUCKET) {
    await env.IMAGES_BUCKET.delete(uniqueKeys.map((k) => `community/${k}`));
  }

  const shards = getImageShards(env);
  if (shards.length === 0) return;

  const byShard = new Map<number, string[]>();
  for (const key of uniqueKeys) {
    const parsed = parseImageShardKey(key);
    if (parsed.shardIndex === null) continue;
    const list = byShard.get(parsed.shardIndex) || [];
    list.push(key);
    byShard.set(parsed.shardIndex, list);
  }

  for (const [shardIndex, shardKeys] of byShard.entries()) {
    const target = shards.find((s) => s.index === shardIndex);
    if (!target) continue;
    for (let i = 0; i < shardKeys.length; i += 50) {
      const chunk = shardKeys.slice(i, i + 50);
      await target.db
        .prepare(`DELETE FROM community_image_blobs WHERE key IN (${chunk.map(() => '?').join(',')})`)
        .bind(...chunk)
        .run()
        .catch(() => {});
    }
  }
}

export async function countStoredImagesAcrossD1(env: Env): Promise<number> {
  const shards = getImageShards(env);
  const [primaryRow, shardStats] = await Promise.all([
    env.DB.prepare('SELECT count(*) as total FROM image_store').first<any>().catch(() => ({ total: 0 })),
    Promise.all(shards.map((shard) => getShardStats(shard))),
  ]);
  const primaryCount = Number(primaryRow?.total || 0);
  const shardCount = shardStats.reduce((sum, s) => sum + (s.ok ? s.imageCount : 0), 0);
  return primaryCount + shardCount;
}

export async function uploadUserImage(
  request: Request, env: Env, user: AuthUser, kind: string,
  cover?: { gameKey: string; type: 'poster' | 'banner' },
) {
  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, `image-upload:${user.uid}`);
  if (limited) return limited;
  const rawContentType = request.headers.get('Content-Type') || request.headers.get('content-type');
  const mime = rawContentType ? rawContentType.split(';')[0].trim().toLowerCase() : '';

  if (!mime || !ALLOWED_CONTENT_TYPES[mime]) {
    return errorResponse(
      'Unsupported image type. Allowed: image/png, image/jpeg, image/webp, image/gif',
      415
    );
  }

  const bytes = await readBoundedBody(request, maxImageBytes(env));
  if (bytes.byteLength === 0) {
    return errorResponse('Image body cannot be empty', 400);
  }

  if (!hasValidImageSignature(bytes, mime)) {
    return errorResponse('Invalid image file signature', 415);
  }

  const shards = getImageShards(env);
  if (!env.IMAGES_BUCKET && shards.length === 0 && !env.DB) {
    return errorResponse('Cloud storage is not enabled on this worker', 503);
  }
  if (env.DB) {
    try {
      await rateLimit(env, user.uid, 'generic_image_upload', 30, 86400);
    } catch (error) {
      if (error instanceof CommunityError) return errorResponse(error.message, error.status);
      throw error;
    }
  }

  const ext = ALLOWED_CONTENT_TYPES[mime];
  const key = `${crypto.randomUUID()}.${ext}`;
  const url = await saveImageToCloud(key, bytes, mime, env, {
    uploadedBy: user.uid,
    kind,
  });
  const storedKey = url.startsWith('/api/images/') ? url.slice('/api/images/'.length) : key;

  return jsonResponse(
    {
      key: storedKey,
      url,
      ...(cover && { ...cover, success: true }),
    },
    201
  );
}

export const handleImageUpload: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) return errorResponse('Unauthorized', 401);
  const kind = (request.headers.get('X-Image-Kind') || 'general').slice(0, 40);
  return uploadUserImage(request, env, user, kind);
};

export const handleImageGet: RouteHandler = async (request, env, ctx) => {
  const key = ctx.params?.key;
  if (!key || key.includes('/') || key.includes('\\') || key.includes('..') || key.includes(':')) {
    return errorResponse('Invalid image key', 400);
  }

  const edgeCache =
    request.method === 'GET' && typeof caches !== 'undefined'
      ? (caches as CacheStorage & { default?: Cache }).default
      : undefined;
  const cacheKey = edgeCache
    ? new Request((ctx?.url ? ctx.url.toString() : request.url), { method: 'GET' })
    : null;

  if (edgeCache && cacheKey) {
    const cached = await edgeCache.match(cacheKey).catch(() => undefined);
    if (cached) {
      return new Response(cached.body, cached);
    }
  }

  const image = await getImageFromCloud(key, env);
  if (!image) {
    if (!env.IMAGES_BUCKET && getImageShards(env).length === 0 && !env.DB) {
      return errorResponse('Cloud storage is not enabled on this worker', 503);
    }
    return errorResponse('Image not found', 404);
  }

  const headers = new Headers();
  headers.set('Content-Type', image.mime || 'application/octet-stream');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  if (image.etag) {
    headers.set('ETag', image.etag);
  }
  if (image.size) {
    headers.set('Content-Length', String(image.size));
  }

  const response = new Response(image.body as any, {
    status: 200,
    headers,
  });

  if (edgeCache && cacheKey && ctx?.executionCtx?.waitUntil) {
    ctx.executionCtx.waitUntil(edgeCache.put(cacheKey, response.clone()).catch(() => {}));
  }

  return response;
};
