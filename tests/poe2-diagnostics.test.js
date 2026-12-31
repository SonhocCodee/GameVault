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

test('Epic #19 preserves an orphan bundle only on manual install over a stock index', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'poe2-epic-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'Bundles2');
  const mods = path.join(root, 'LibGGPK3');
  const index = path.join(root, '_.index.bin');
  const vi = path.join(mods, '0.bundle.bin');
  await fs.mkdir(mods, { recursive: true });
  await fs.mkdir(path.join(dir, '.egstore'));
  await fs.writeFile(path.join(dir, 'PathOfExileEGS.exe'), '');
  await fs.writeFile(index, 'stock');
  await fs.writeFile(vi, 'unknown');
  const hash = b => createHash('sha256').update(b).digest('hex').toUpperCase();
  const delta = Buffer.concat([Buffer.alloc(8), Buffer.from('patched')]);
  delta.writeInt32LE(-1);
  delta.writeInt32LE(7, 4);
  const payload = Buffer.concat([delta, Buffer.from('bundle')]);
  const ver = { id: 'v7', build: '27643583', original: hash('stock'), patched: hash('patched'),
    bundle: hash('bundle'), delta: hash(delta), deltaSize: delta.length,
    patchedSize: 7, payloadSize: payload.length };
  const run = (action, data = payload) => managePatch(dir, action, async () => data,
    async () => {}, undefined, ver, { versions: [ver] });
  assert.equal(await run('inspect'), 'clean');
  assert.equal(await run('uninstall'), 'clean');
  await assert.rejects(run('install', Buffer.alloc(payload.length)), /không đầy đủ/);
  assert.equal(await fs.readFile(vi, 'utf8'), 'unknown');
  assert.equal(await run('install'), 'current');
  const backups = (await fs.readdir(root)).filter(name => name.startsWith('0.bundle.GameVault-'));
  assert.equal(backups.length, 1);
  assert.equal(await fs.readFile(vi, 'utf8'), 'bundle');
  await fs.writeFile(vi, 'foreign');
  await assert.rejects(run('remove'), /Không ghi đè/);
  await fs.writeFile(vi, 'bundle');
  assert.equal(await run('remove'), 'clean');
  assert.equal(await fs.readFile(index, 'utf8'), 'stock');
  assert.equal(await fs.readFile(path.join(root, backups[0]), 'utf8'), 'unknown');
});

test('Epic #21 blocks an unknown index until Verify restores supported data, then installs v8 safely', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'poe2-epic-private-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'Bundles2');
  const mods = path.join(root, 'LibGGPK3');
  const index = path.join(root, '_.index.bin');
  const vi = path.join(mods, '0.bundle.bin');
  await fs.mkdir(mods, { recursive: true });
  await fs.mkdir(path.join(dir, '.egstore'));
  await fs.writeFile(path.join(dir, 'PathOfExileEGS.exe'), '');
  await fs.writeFile(index, 'unsupported');
  await fs.writeFile(vi, 'foreign');
  const sha = b => createHash('sha256').update(b).digest('hex').toUpperCase();
  const delta = Buffer.concat([Buffer.alloc(8), Buffer.from('translated')]);
  delta.writeInt32LE(-1);
  delta.writeInt32LE(10, 4);
  const payload = Buffer.concat([delta, Buffer.from('bundle')]);
  const ver = { id: 'v8', build: '27643583', original: sha('stock'), patched: sha('translated'),
    bundle: sha('bundle'), delta: sha(delta), deltaSize: delta.length,
    patchedSize: 10, payloadSize: payload.length };
  let downloads = 0;
  const run = action => managePatch(dir, action, async selected => {
    downloads++;
    assert.equal(selected.id, 'v8');
    return payload;
  }, async () => {}, undefined, ver, { versions: [ver] });

  for (const action of ['inspect', 'install', 'upgrade', 'remove', 'uninstall']) {
    await assert.rejects(run(action), error => {
      assert.match(error.message, /Epic Games Launcher.*Manage.*Verify/);
      const report = patchDiagnostic(error);
      assert.match(report, /Backup: không · Bundle VH: có/);
      assert.ok(report.includes('SHA256 bundle VH: ' + sha('foreign')));
      assert.match(report, /Bundle VH khớp: chưa xác định/);
      assert.doesNotMatch(report, /poe2-epic-private-|foreign/);
      return true;
    });
  }
  assert.deepEqual((await fs.readdir(root)).sort(), ['LibGGPK3', '_.index.bin']);
  assert.equal(await fs.readFile(index, 'utf8'), 'unsupported');
  assert.equal(await fs.readFile(vi, 'utf8'), 'foreign');
  await fs.writeFile(vi, 'bundle');
  await assert.rejects(run('inspect'), e => patchDiagnostic(e).includes('Bundle VH khớp: v8'));
  await assert.rejects(managePatch(dir, 'inspect', () => assert.fail()), /kiểm tra đăng nhập/);
  assert.equal(downloads, 0);

  // Simulate the launcher repairing only its own index, leaving another translation behind.
  await fs.writeFile(vi, 'foreign');
  await fs.writeFile(index, 'stock');
  assert.equal(await run('inspect'), 'clean');
  assert.equal(await fs.readFile(vi, 'utf8'), 'foreign');
  assert.equal(await run('install'), 'current');
  assert.equal(downloads, 1);
  assert.equal(await fs.readFile(index, 'utf8'), 'translated');
  assert.equal(await run('remove'), 'clean');
  assert.equal(await fs.readFile(index, 'utf8'), 'stock');
  const saved = (await fs.readdir(root)).find(name => name.startsWith('0.bundle.GameVault-'));
  assert.equal(await fs.readFile(path.join(root, saved), 'utf8'), 'foreign');
});
