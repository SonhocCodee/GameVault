import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { managePatch, patchDiagnostic } from '../src/main/poe2-patch.ts';

test('Epic diagnostics distinguish missing files, updates and mods without sending paths or chat', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'poe2-private-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of ['.egstore', 'logs', 'Bundles2']) await fs.mkdir(path.join(dir, name));
  await fs.writeFile(path.join(dir, 'PathOfExileEGS.exe'), '');
  await fs.writeFile(path.join(dir, 'logs', 'Client.txt'),
    'poe2_production/tags/1.0.0b Windows\npoe2_production/tags/1.0.0c.301 Windows\nprivate-chat');
  const index = path.join(dir, 'Bundles2', '_.index.bin');
  async function expectFailure(pattern) {
    await assert.rejects(managePatch(dir, 'install', () => assert.fail('unexpected download')), error => {
      const report = patchDiagnostic(error);
      assert.match(report, pattern);
      assert.match(report, /Epic/);
      assert.ok(report.includes('1.0.0c.301'));
      assert.doesNotMatch(report, /private-chat|poe2-private-|1\.0\.0b/);
      return true;
    });
  }
  await expectFailure(/Thiếu: _\.index/);
  await fs.writeFile(index, 'new build');
  await expectFailure(new RegExp(createHash('sha256').update('new build').digest('hex').toUpperCase()));
  const mods = path.join(dir, 'Bundles2', 'LibGGPK3');
  await fs.mkdir(mods);
  await fs.writeFile(path.join(mods, 'foreign.bin'), '');
  await expectFailure(/mod khác/);
  assert.equal(await fs.readFile(index, 'utf8'), 'new build');
});

test('a future server-only build installs and restores its own index', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'poe2-future-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'Bundles2');
  await fs.mkdir(root);
  await fs.writeFile(path.join(dir, 'PathOfExileSteam.exe'), '');
  const index = path.join(root, '_.index.bin');
  const raw = Buffer.from('future build');
  const patched = Buffer.from('translated');
  const bundle = Buffer.from('translated bundle');
  const sha = b => createHash('sha256').update(b).digest('hex').toUpperCase();
  const delta = Buffer.concat([Buffer.alloc(8), patched]);
  delta.writeInt32LE(-1);
  delta.writeInt32LE(patched.length, 4);
  const payload = Buffer.concat([delta, bundle]);
  const ver = {
    id: 'v99', build: '99999999', original: sha(raw), patched: sha(patched),
    bundle: sha(bundle), delta: sha(delta), deltaSize: delta.length,
    patchedSize: patched.length, payloadSize: payload.length,
    endpoint: '/api/patches/poe2/version/v99',
  };
  await fs.writeFile(index, raw);
  const run = action => managePatch(dir, action, async selected => {
    assert.equal(selected.id, ver.id);
    return payload;
  }, async () => {}, undefined, undefined, { versions: [ver] });
  assert.equal(await run('install'), 'current');
  assert.deepEqual(await fs.readFile(index), patched);
  assert.equal(await run('remove'), 'clean');
  assert.deepEqual(await fs.readFile(index), raw);
});

test('GGG Launcher installs are explicitly rejected as unsupported', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'poe2-ggg-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'PathOfExile.exe'), '');
  await assert.rejects(
    managePatch(dir, 'inspect', () => assert.fail('unexpected download')),
    error => {
      assert.match(error.message, /GGG Launcher không được hỗ trợ/);
      assert.match(patchDiagnostic(error), /GGG \(dự đoán\)/);
      return true;
    },
  );
});
