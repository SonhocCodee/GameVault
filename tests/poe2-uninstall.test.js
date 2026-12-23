import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { managePatch } from '../src/main/poe2-patch.ts';

test('offline uninstall restores only verified files and can be retried', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gv-poe2-uninstall-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'Bundles2');
  const mods = join(root, 'LibGGPK3');
  const index = join(root, '_.index.bin');
  const backup = join(root, '_.index.GameVault-123.bak');
  const bundle = join(mods, '0.bundle.bin');
  const hash = value => createHash('sha256').update(value).digest('hex').toUpperCase();
  const version = { id: 'fixture', build: '123', original: hash('original'), patched: hash('patched'), bundle: hash('translation') };
  await mkdir(mods, { recursive: true });
  await writeFile(join(dir, 'PathOfExileSteam.exe'), '');
  await writeFile(index, 'patched');
  await writeFile(backup, 'invalid');
  await writeFile(bundle, 'translation');
  const uninstall = (closed = async () => {}) => managePatch(dir, 'uninstall',
    () => assert.fail('uninstall must be offline'), closed, undefined, version);
  await assert.rejects(uninstall(), /sao lưu/);
  await writeFile(backup, 'original');
  await assert.rejects(uninstall(async () => { throw Error('game running'); }), /game running/);
  assert.equal(await readFile(index, 'utf8'), 'patched');
  assert.equal(await readFile(bundle, 'utf8'), 'translation');
  assert.equal(await uninstall(), 'clean');
  assert.equal(await readFile(index, 'utf8'), 'original');
  await assert.rejects(readFile(bundle), { code: 'ENOENT' });
  assert.equal(await uninstall(), 'clean');
});
