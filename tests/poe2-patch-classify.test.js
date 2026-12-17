import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORIGINAL,
  POE2_VERSIONS,
  CURRENT_POE2_VERSION,
  classifyPoe2State,
} from '../src/main/poe2-patch.ts';

const v1 = POE2_VERSIONS.find((v) => v.id === 'v1');
const v2 = POE2_VERSIONS.find((v) => v.id === 'v2');

const v3 = POE2_VERSIONS.find((v) => v.id === 'v3');
test('CURRENT_POE2_VERSION points to v3', () => {
  assert.ok(v1);
  assert.ok(v2);
  assert.equal(CURRENT_POE2_VERSION.id, 'v3');
  assert.equal(CURRENT_POE2_VERSION.patched, v3.patched);
});

test('classifyPoe2State identifies clean and recoverable states', () => {
  assert.equal(
    classifyPoe2State({
      indexHash: ORIGINAL,
      backupHash: null,
      viHash: null,
      hasForeignMods: false,
    }),
    'clean',
  );

  assert.equal(
    classifyPoe2State({
      indexHash: ORIGINAL,
      backupHash: ORIGINAL,
      viHash: v1.bundle,
      hasForeignMods: false,
    }),
    'recoverable',
  );

  assert.equal(
    classifyPoe2State({
      indexHash: ORIGINAL,
      backupHash: null,
      viHash: v2.bundle,
      hasForeignMods: false,
    }),
    'recoverable',
  );
});

test('only patched indexes for this build can be restored or upgraded', () => {
  const current = { indexHash: v3.patched, backupHash: ORIGINAL, viHash: v3.bundle, hasForeignMods: false };
  assert.equal(classifyPoe2State(current), 'current');
  for (const old of [v1, v2]) {
    assert.throws(() => classifyPoe2State({ ...current, indexHash: old.patched }));
    assert.equal(classifyPoe2State({ ...current, viHash: old.bundle }), 'outdated');
  }
});

test('classifyPoe2State rejects missing backup, foreign mods, and unknown hashes', () => {
  assert.throws(
    () =>
      classifyPoe2State({
        indexHash: v3.patched,
        backupHash: null,
        viHash: v1.bundle,
        hasForeignMods: false,
      }),
    /thiếu bản sao gốc/,
  );

  assert.throws(
    () =>
      classifyPoe2State({
        indexHash: ORIGINAL,
        backupHash: null,
        viHash: null,
        hasForeignMods: true,
      }),
    /mod khác/,
  );

  assert.throws(
    () =>
      classifyPoe2State({
        indexHash: 'DEADBEEF',
        backupHash: null,
        viHash: null,
        hasForeignMods: false,
      }),
    /không khớp bản hỗ trợ/,
  );

  assert.throws(
    () =>
      classifyPoe2State({
        indexHash: v3.patched,
        backupHash: 'BADBACKUP',
        viHash: v1.bundle,
        hasForeignMods: false,
      }),
    /không khớp bản hỗ trợ/,
  );
});

test('classifyPoe2State detects outdated when server manifest advertises newer v4 without app update', () => {
  const v4 = {
    id: 'v4',
    patched: 'A'.repeat(64),
    patchedSize: v3.patchedSize,
    bundle: 'B'.repeat(64),
    delta: 'C'.repeat(64),
    deltaSize: v3.deltaSize,
    payloadSize: v3.payloadSize,
    endpoint: '/api/patches/poe2/27434897/latest',
  };
  assert.equal(
    classifyPoe2State(
      {
        indexHash: v3.patched,
        backupHash: ORIGINAL,
        viHash: v3.bundle,
        hasForeignMods: false,
      },
      v4,
      { patched: [v3.patched, v4.patched], bundles: [v3.bundle, v4.bundle] },
    ),
    'outdated',
  );
  assert.equal(
    classifyPoe2State(
      {
        indexHash: v4.patched,
        backupHash: ORIGINAL,
        viHash: v4.bundle,
        hasForeignMods: false,
      },
      v4,
    ),
    'current',
  );
});
