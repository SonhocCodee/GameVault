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
