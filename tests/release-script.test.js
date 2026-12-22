import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseArgs,
  parseLatestPoe2Spec,
  verifyPatchPayload,
} from '../scripts/release.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parseArgs parses flags and values', () => {
  const opts = parseArgs([
    '--patch',
    'C:/tmp/patch.zip',
    '--dry-run',
    '--skip-patch',
    '--no-main',
    '--skip-checks',
    '--repo=Owner/Repo',
  ]);
  assert.deepEqual(opts, {
    patch: 'C:/tmp/patch.zip',
    repo: 'Owner/Repo',
    skipPatch: true,
    skipChecks: true,
    noMain: true,
    dryRun: true,
    help: false,
  });

  assert.throws(() => parseArgs(['--unknown']), /khong hop le/);
  assert.throws(() => parseArgs(['--patch']), /Thieu duong dan/);
});

test('parseLatestPoe2Spec selects the v5 Worker release over the embedded fallback', () => {
  const spec = parseLatestPoe2Spec(REPO_ROOT);
  assert.equal(spec.version, 'v5');
  assert.equal(spec.tag, 'poe2-27434897-v5');
  assert.equal(spec.assetName, 'poe2-27434897-v5.bin');
  assert.equal(spec.expectedSize, 78430882);
  assert.equal(spec.payloadSize, 78430882);
  assert.equal(spec.deltaSize, 59767954);
});

test('verifyPatchPayload rejects wrong length and wrong hash', () => {
  const spec = parseLatestPoe2Spec(REPO_ROOT);
  assert.throws(() => verifyPatchPayload(Buffer.alloc(10), spec), /Sai dung luong payload/);
  assert.throws(
    () => verifyPatchPayload(Buffer.alloc(spec.payloadSize), spec),
    /Sai SHA-256 delta/,
  );
});
