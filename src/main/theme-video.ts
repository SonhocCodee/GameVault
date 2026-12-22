import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';

const pending = new Set<string>();

async function cacheVideo(response: Response, file: string, expected: number) {
  const tmp = file + '.' + process.pid + '.tmp';
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await pipeline(Readable.fromWeb(response.body as ReadableStream<Uint8Array>), createWriteStream(tmp));
    const { size } = await stat(tmp);
    if (size && (!expected || size === expected)) await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
    pending.delete(file);
  }
}

export async function streamThemeVideo(request: Request, userData: string, fetchVideo = fetch) {
  const id = /^theme-video:\/\/local\/([a-z0-9-]+)$/.exec(request.url)?.[1];
  if (!id || request.method !== 'GET') return new Response(null, { status: 404 });
  const range = request.headers.get('range');
  const response = await fetchVideo(
    `https://gametracking.id.vn/community/shop/sets/${id}/wallpaper.webm`,
    { headers: range ? { Range: range } : {}, signal: AbortSignal.timeout(120_000) },
  );
  const file = path.join(userData, 'shop-cache', 'sets', id, 'wallpaper.webm');
  // Chromium often opens media with Range: bytes=0-. Never cache a partial seek.
  const span = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
  const full = response.status === 200 ||
    (response.status === 206 && span && Number(span[1]) + 1 === Number(span[2]));
  if (full && response.body && !pending.has(file) &&
      /^(video\/webm|application\/octet-stream)\b/i.test(response.headers.get('content-type') ?? '')) {
    pending.add(file);
    const expected = Number(span?.[2] ?? response.headers.get('content-length'));
    void cacheVideo(response.clone(), file, expected).catch(() => {});
  }
  return response;
}
