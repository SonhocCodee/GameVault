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

test('CURRENT_POE2_VERSION points to v2', () => {
  assert.ok(v1);
  assert.ok(v2);
  assert.equal(CURRENT_POE2_VERSION.id, 'v2');
  assert.equal(CURRENT_POE2_VERSION.patched, v2.patched);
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

test('classifyPoe2State identifies current, outdated, and torn v1/v2 states', () => {
  assert.equal(
    classifyPoe2State({
      indexHash: v2.patched,
      backupHash: ORIGINAL,
      viHash: v2.bundle,
      hasForeignMods: false,
    }),
    'current',
  );

  assert.equal(
    classifyPoe2State({
      indexHash: v1.patched,
      backupHash: ORIGINAL,
      viHash: v1.bundle,
      hasForeignMods: false,
    }),
    'outdated',
  );

  // Torn state: index v1 + bundle v2 (or index v2 + bundle v1)
  assert.equal(
    classifyPoe2State({
      indexHash: v1.patched,
      backupHash: ORIGINAL,
      viHash: v2.bundle,
      hasForeignMods: false,
    }),
    'outdated',
  );
  assert.equal(
    classifyPoe2State({
      indexHash: v2.patched,
      backupHash: ORIGINAL,
      viHash: v1.bundle,
      hasForeignMods: false,
    }),
    'outdated',
  );
});

test('classifyPoe2State rejects missing backup, foreign mods, and unknown hashes', () => {
  assert.throws(
    () =>
      classifyPoe2State({
        indexHash: v1.patched,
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
        indexHash: v1.patched,
        backupHash: 'BADBACKUP',
        viHash: v1.bundle,
        hasForeignMods: false,
      }),
    /không khớp bản hỗ trợ/,
  );
});
