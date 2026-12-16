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

test('parseLatestPoe2Spec reads v2 spec consistently from translation.ts and poe2-patch.ts', () => {
  const spec = parseLatestPoe2Spec(REPO_ROOT);
  assert.equal(spec.version, 'v2');
  assert.equal(spec.tag, 'poe2-27404403-v2');
  assert.equal(spec.assetName, 'poe2-27404403-v2.bin');
  assert.equal(spec.expectedSize, 83444725);
  assert.equal(spec.payloadSize, 83444725);
  assert.equal(spec.deltaSize, 64710084);
});

test('verifyPatchPayload rejects wrong length and wrong hash', () => {
  const spec = parseLatestPoe2Spec(REPO_ROOT);
  assert.throws(() => verifyPatchPayload(Buffer.alloc(10), spec), /Sai dung luong payload/);
  assert.throws(
    () => verifyPatchPayload(Buffer.alloc(spec.payloadSize), spec),
    /Sai SHA-256 delta/,
  );
});
