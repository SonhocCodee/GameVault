import { COMMENT_STICKER_PACKS, type CommentStickerPack } from "../../../src/shared/comment-stickers.ts";
import { authenticate, isAdminUser } from "../auth.ts";
import { hasValidImageSignature } from "./images.ts";
import { errorResponse, jsonResponse } from "../utils.ts";
import type { Env, RouteContext, RouteHandler } from "../types.ts";
import type { Router } from "../router.ts";

const MANIFEST_KEY = "community-stickers:manifest";
const MANIFEST_MIME = "application/json";
const STICKER_MIME = "image/webp";
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_STICKER_BYTES = 300 * 1024;
const MAX_PACKS = 12;
const MAX_STICKERS_PER_PACK = 27;
const MAX_LABEL_LENGTH = 120;
const MAX_ALIASES = 20;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION_PATTERN = /^[a-f0-9]{32}$/;

interface StoredStickerPack extends CommentStickerPack {
  version: string;
}

interface StickerManifest {
  packs: StoredStickerPack[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanLabel(value: unknown, field: string): string {
  if (typeof value !== "string") throw new InputError(`${field} is required`);
  const result = value.trim();
  if (
    !result ||
    result.length > MAX_LABEL_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(result)
  ) {
    throw new InputError(`${field} must contain 1-${MAX_LABEL_LENGTH} valid characters`);
  }
  return result;
}

function cleanAliases(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_ALIASES) {
    throw new InputError(`aliases must contain at most ${MAX_ALIASES} entries`);
  }
  const normalized = value.map((alias) => cleanLabel(alias, "Alias"));
  return [...new Set(normalized)];
}

async function readBoundedJson(request: Request): Promise<unknown> {
  const contentType = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new HttpError("Content-Type must be application/json", 415);
  const advertisedSize = request.headers.get("Content-Length");
  if (advertisedSize && Number(advertisedSize) > MAX_BODY_BYTES) {
    throw new HttpError("Payload too large", 413);
  }
  if (!request.body) throw new HttpError("Request body is required", 400);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new HttpError("Payload too large", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new HttpError("Invalid JSON body", 400);
  }
}

function decodeWebp(dataUrl: unknown): Uint8Array {
  if (typeof dataUrl !== "string") throw new InputError("Sticker imageDataUrl is required");
  const match = /^data:image\/webp;base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/.exec(dataUrl);
  if (!match || match[1].length === 0) throw new InputError("Sticker must be a valid WebP data URL");
  if (match[1].length > Math.ceil(MAX_STICKER_BYTES / 3) * 4) {
    throw new HttpError("Sticker exceeds 300 KiB", 413);
  }
  let decoded: string;
  try {
    decoded = atob(match[1]);
  } catch {
    throw new InputError("Sticker has invalid base64 data");
  }
  if (decoded.length > MAX_STICKER_BYTES) throw new HttpError("Sticker exceeds 300 KiB", 413);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
  if (!hasValidImageSignature(bytes, STICKER_MIME)) throw new InputError("Sticker is not a valid WebP image");
  return bytes;
}

function getWebpDimensions(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true) + 8;
  if (riffSize !== bytes.byteLength) throw new InputError("Sticker has an invalid WebP container size");
  for (let offset = 12; offset + 8 <= riffSize;) {
    const type = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + size;
    if (end > riffSize) throw new InputError("Sticker has an incomplete WebP chunk");
    if (type === "VP8X") {
      if (size < 10 || (bytes[start] & 0x02) !== 0) throw new InputError("Animated stickers are not supported");
      return {
        width: (bytes[start + 4] | (bytes[start + 5] << 8) | (bytes[start + 6] << 16)) + 1,
        height: (bytes[start + 7] | (bytes[start + 8] << 8) | (bytes[start + 9] << 16)) + 1,
      };
    }
    if (type === "VP8 ") {
      if (size < 10 || bytes[start + 3] !== 0x9d || bytes[start + 4] !== 0x01 || bytes[start + 5] !== 0x2a) {
        throw new InputError("Sticker has an invalid WebP frame");
      }
      return {
        width: view.getUint16(start + 6, true) & 0x3fff,
        height: view.getUint16(start + 8, true) & 0x3fff,
      };
    }
    if (type === "VP8L") {
      if (size < 5 || bytes[start] !== 0x2f) throw new InputError("Sticker has an invalid lossless WebP frame");
      const bits = view.getUint32(start + 1, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    offset = end + (size % 2);
  }
  throw new InputError("Sticker does not contain a supported WebP image frame");
}

function parseStickerPack(value: unknown): { pack: Omit<StoredStickerPack, "version">; images: Uint8Array[] } {
  if (!isRecord(value)) throw new InputError("pack must be an object");
  const id = value.id;
  if (typeof id !== "string" || id.length > 48 || !SLUG_PATTERN.test(id)) {
    throw new InputError("pack.id must be a lowercase ASCII slug");
  }
  const label = cleanLabel(value.label, "pack.label");
  const aliases = cleanAliases(value.aliases);
  if (!Array.isArray(value.stickers) || value.stickers.length < 1 || value.stickers.length > MAX_STICKERS_PER_PACK) {
    throw new InputError(`pack.stickers must contain 1-${MAX_STICKERS_PER_PACK} stickers`);
  }
  const ids = new Set<string>();
  const images: Uint8Array[] = [];
  const stickers = value.stickers.map((candidate, index) => {
    if (!isRecord(candidate)) throw new InputError(`stickers[${index}] must be an object`);
    const stickerId = candidate.id;
    if (typeof stickerId !== "string" || stickerId.length > 48 || !SLUG_PATTERN.test(stickerId)) {
      throw new InputError(`stickers[${index}].id must be a lowercase ASCII slug`);
    }
    if (ids.has(stickerId)) throw new InputError(`Duplicate sticker id: ${stickerId}`);
    ids.add(stickerId);
    const stickerLabel = cleanLabel(candidate.label, `stickers[${index}].label`);
    const image = decodeWebp(candidate.imageDataUrl);
    const { width, height } = getWebpDimensions(image);
    if (
      !Number.isInteger(candidate.width) ||
      !Number.isInteger(candidate.height) ||
      candidate.width !== width ||
      candidate.height !== height
    ) {
      throw new InputError(`stickers[${index}] dimensions do not match the WebP image`);
    }
    if (width > 4096 || height > 4096 || width * height > 8_000_000) {
      throw new InputError(`stickers[${index}] dimensions exceed the supported limit`);
    }
    images.push(image);
    return {
      id: stickerId,
      label: stickerLabel,
      asset: "",
      width,
      height,
    };
  });
  return { pack: { id, label, aliases, stickers }, images };
}

function bytesFromRow(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

async function readManifest(env: Env): Promise<StickerManifest> {
  const row = await env.DB.prepare("SELECT mime_type, data FROM image_store WHERE key=?")
    .bind(MANIFEST_KEY)
    .first<{ mime_type?: string; data?: unknown }>();
  if (!row) return { packs: [] };
  if (row.mime_type !== MANIFEST_MIME) throw new Error("Sticker manifest has an invalid content type");
  const bytes = bytesFromRow(row.data);
  if (!bytes) throw new Error("Sticker manifest is unavailable");
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!isRecord(parsed) || !Array.isArray(parsed.packs) || parsed.packs.length > MAX_PACKS) {
    throw new Error("Sticker manifest is invalid");
  }
  const packs: StoredStickerPack[] = [];
  const packIds = new Set<string>();
  for (const candidate of parsed.packs) {
    if (!isRecord(candidate)) throw new Error("Sticker manifest contains an invalid pack");
    const { id, label, aliases, version, stickers } = candidate;
    if (
      typeof id !== "string" ||
      !SLUG_PATTERN.test(id) ||
      typeof label !== "string" ||
      label.length < 1 ||
      label.length > MAX_LABEL_LENGTH ||
      !Array.isArray(aliases) ||
      aliases.length > MAX_ALIASES ||
      aliases.some((alias) => typeof alias !== "string" || alias.length > MAX_LABEL_LENGTH) ||
      typeof version !== "string" ||
      !VERSION_PATTERN.test(version) ||
      !Array.isArray(stickers) ||
      stickers.length < 1 ||
      stickers.length > MAX_STICKERS_PER_PACK ||
      packIds.has(id)
    ) {
      throw new Error("Sticker manifest contains an invalid pack");
    }
    packIds.add(id);
    const ids = new Set<string>();
    for (const sticker of stickers) {
      if (
        !isRecord(sticker) ||
        typeof sticker.id !== "string" ||
        !SLUG_PATTERN.test(sticker.id) ||
        ids.has(sticker.id) ||
        typeof sticker.label !== "string" ||
        sticker.label.length < 1 ||
        sticker.label.length > MAX_LABEL_LENGTH ||
        !isStoredStickerAsset(id, sticker.id, sticker.asset, version) ||
        !Number.isInteger(sticker.width) ||
        !Number.isInteger(sticker.height) ||
        Number(sticker.width) < 1 ||
        Number(sticker.height) < 1 ||
        Number(sticker.width) > 4096 ||
        Number(sticker.height) > 4096 ||
        Number(sticker.width) * Number(sticker.height) > 8_000_000
      ) {
        throw new Error("Sticker manifest contains an invalid sticker");
      }
      ids.add(sticker.id);
    }
    packs.push(candidate as unknown as StoredStickerPack);
  }
  return { packs };
}

function isStoredStickerAsset(
  packId: string,
  stickerId: string,
  asset: unknown,
  packVersion: string,
): boolean {
  if (typeof asset !== "string") return false;
  if (asset === `/api/community/comment-stickers/${packId}/${packVersion}/${stickerId}`) return true;
  if (/^\/api\/community\/comment-stickers\/[a-z0-9-]+\/[a-f0-9]{32}\/[a-z0-9-]+$/.test(asset)) {
    return asset.startsWith(`/api/community/comment-stickers/${packId}/`)
      && asset.endsWith(`/${stickerId}`);
  }
  const bundled = COMMENT_STICKER_PACKS.find((pack) => pack.id === packId)
    ?.stickers.find((sticker) => sticker.id === stickerId);
  return bundled?.asset === asset;
}

function toPublicPack(pack: StoredStickerPack): CommentStickerPack {
  return {
    id: pack.id,
    label: pack.label,
    aliases: pack.aliases,
    stickers: pack.stickers.map((sticker) => ({
      id: sticker.id,
      label: sticker.label,
      asset: sticker.asset || `/api/community/comment-stickers/${pack.id}/${pack.version}/${sticker.id}`,
      width: sticker.width,
      height: sticker.height,
    })),
  };
}

const handleListPacks: RouteHandler = async (_request, env) => {
  const manifest = await readManifest(env);
  const packs = new Map(COMMENT_STICKER_PACKS.map((pack) => [pack.id, pack]));
  for (const pack of manifest.packs) packs.set(pack.id, toPublicPack(pack));
  return jsonResponse({ packs: [...packs.values()] });
};

const handleListAdminPacks: RouteHandler = async (request, env, ctx) => {
  const user = await authenticate(request, env);
  if (!user) return errorResponse("Authentication required", 401);
  if (!isAdminUser(user, env)) return errorResponse("Administrator access required", 403);
  return handleListPacks(request, env, ctx);
};

const handleGetSticker: RouteHandler = async (_request, env, ctx) => {
  const { packId, version, stickerId } = ctx.params;
  if (!SLUG_PATTERN.test(packId) || !VERSION_PATTERN.test(version) || !SLUG_PATTERN.test(stickerId)) {
    return errorResponse("Sticker not found", 404);
  }
  const row = await env.DB.prepare("SELECT mime_type, data FROM image_store WHERE key=?")
    .bind(`community-stickers:${packId}:${version}:${stickerId}`)
    .first<{ mime_type?: string; data?: unknown }>();
  const bytes = bytesFromRow(row?.data);
  if (!row || row.mime_type !== STICKER_MIME || !bytes) return errorResponse("Sticker not found", 404);
  const copy = bytes.slice();
  return new Response(copy.buffer, {
    headers: {
      "Content-Type": STICKER_MIME,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
};

const handleUploadPack: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) return errorResponse("Authentication required", 401);
  if (!isAdminUser(user, env)) return errorResponse("Administrator access required", 403);

  try {
    const body = await readBoundedJson(request);
    if (!isRecord(body)) throw new HttpError("JSON object is required", 400);
    const { pack, images } = parseStickerPack(body.pack);
    const manifest = await readManifest(env);
    if (!manifest.packs.some((item) => item.id === pack.id) && manifest.packs.length >= MAX_PACKS) {
      throw new HttpError(`At most ${MAX_PACKS} custom sticker packs are supported`, 400);
    }

    const version = crypto.randomUUID().replace(/-/g, "");
    const existingPacks = new Map(COMMENT_STICKER_PACKS.map((item) => [item.id, item]));
    for (const item of manifest.packs) existingPacks.set(item.id, toPublicPack(item));
    const previousPack = existingPacks.get(pack.id);
    const replacementIds = new Set(pack.stickers.map((sticker) => sticker.id));
    const preservedStickers = (previousPack?.stickers || []).filter(
      (sticker) => !replacementIds.has(sticker.id),
    );
    if (pack.stickers.length + preservedStickers.length > MAX_STICKERS_PER_PACK) {
      throw new InputError(`This update would exceed ${MAX_STICKERS_PER_PACK} stickers in one pack`);
    }
    const storedPack: StoredStickerPack = {
      ...pack,
      version,
      stickers: [
        ...pack.stickers.map((sticker) => ({
          ...sticker,
          asset: `/api/community/comment-stickers/${pack.id}/${version}/${sticker.id}`,
        })),
        ...preservedStickers,
      ],
    };
    const nextManifest: StickerManifest = {
      packs: [...manifest.packs.filter((item) => item.id !== pack.id), storedPack],
    };
    const statements = images.map((bytes, index) =>
      env.DB.prepare("INSERT OR REPLACE INTO image_store (key,mime_type,data,uploaded_at) VALUES (?,?,?,datetime('now'))")
        .bind(`community-stickers:${pack.id}:${version}:${pack.stickers[index].id}`, STICKER_MIME, bytes),
    );
    statements.push(
      env.DB.prepare("INSERT OR REPLACE INTO image_store (key,mime_type,data,uploaded_at) VALUES (?,?,?,datetime('now'))")
        .bind(MANIFEST_KEY, MANIFEST_MIME, new TextEncoder().encode(JSON.stringify(nextManifest))),
    );
    await env.DB.batch(statements);
    const publicPacks = new Map(COMMENT_STICKER_PACKS.map((item) => [item.id, item]));
    for (const item of nextManifest.packs) publicPacks.set(item.id, toPublicPack(item));
    return jsonResponse({ success: true, packs: [...publicPacks.values()] });
  } catch (error) {
    if (error instanceof HttpError) return errorResponse(error.message, error.status);
    if (error instanceof InputError) return errorResponse(error.message, 400);
    if (error instanceof SyntaxError) return errorResponse("Invalid sticker manifest", 503);
    throw error;
  }
};

class HttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

class InputError extends Error {}

export function registerCommentStickerRoutes(router: Router): void {
  router.get("/api/community/comment-stickers", handleListPacks);
  router.get("/api/community/comment-stickers/:packId/:version/:stickerId", handleGetSticker);
  router.get("/api/admin/comment-stickers", handleListAdminPacks);
  router.post("/api/admin/comment-stickers", handleUploadPack);
}
