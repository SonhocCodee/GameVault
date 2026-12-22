import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { streamThemeVideo } from '../src/main/theme-video.ts';

test('theme playback can start before the full range is cached', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'gv-video-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'shop-cache/sets/demo/wallpaper.webm');
  const request = new Request('theme-video://local/demo', { headers: { Range: 'bytes=0-' } });
  let stream;
  const response = await streamThemeVideo(request, root, async (_, init) => {
    assert.equal(init.headers.Range, 'bytes=0-');
    return new Response(new ReadableStream({ start(c) { stream = c; } }), {
      status: 206, headers: { 'Content-Type': 'video/webm', 'Content-Range': 'bytes 0-2/3' },
    });
  });
  stream.enqueue(Uint8Array.of(1));
  const reader = response.body.getReader();
  assert.deepEqual((await reader.read()).value, Uint8Array.of(1));
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  stream.enqueue(Uint8Array.of(2, 3));
  stream.close();
  await reader.read();
  for (let i = 0; i < 100; i++) {
    const bytes = await readFile(file).catch(() => null);
    if (bytes) return assert.deepEqual([...bytes], [1, 2, 3]);
    await sleep(10);
  }
  assert.fail('Missing complete cached video');
});

test('seeks are forwarded without caching partial video', async () => {
  const request = new Request('theme-video://local/demo', { headers: { Range: 'bytes=2-' } });
  const response = new Response('x', {
    status: 206, headers: { 'Content-Type': 'video/webm', 'Content-Range': 'bytes 2-2/3' },
  });
  response.clone = () => assert.fail('Partial response should not be cached');
  await streamThemeVideo(request, tmpdir(), async (_, init) => {
    assert.equal(init.headers.Range, 'bytes=2-');
    return response;
  });
});
