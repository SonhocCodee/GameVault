import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMachineIdentityProvider } from '../src/main/machine-identity.ts';
import { closeDb, getSetting, setSetting } from '../src/main/db.ts';
import { openAccountLibrary } from '../src/main/account-library.ts';

const directories = [];
function temporaryDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-machine-identity-'));
  directories.push(directory);
  return directory;
}
afterEach(() => {
  closeDb();
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

test('machine identity survives logout, account switching and account database resets', () => {
  const directory = temporaryDirectory();
  const identity = createMachineIdentityProvider({ readMachineId: () => 'windows-machine-guid-a', hostname: () => 'HOME-PC' });
  openAccountLibrary('account-a', directory);
  setSetting('machine_sync_id', 'pc-legacy-a');
  const initial = identity(directory);
  openAccountLibrary(null, directory);
  assert.equal(getSetting('machine_sync_id'), null);
  assert.deepEqual(identity(directory), initial);
  openAccountLibrary('account-b', directory);
  setSetting('machine_sync_id', 'pc-legacy-b');
  assert.deepEqual(identity(directory), initial);
  openAccountLibrary('account-a', directory);
  assert.deepEqual(identity(directory), initial);
  closeDb();
  const restarted = createMachineIdentityProvider({ readMachineId: () => 'windows-machine-guid-a', hostname: () => 'HOME-PC' });
  assert.deepEqual(restarted(directory), initial);
});

test('system ID is hashed and stays stable across hostname changes and storage reset', () => {
  const directory = temporaryDirectory();
  let computerName = 'OLD-PC';
  const dependencies = { readMachineId: () => 'private-windows-machine-guid', hostname: () => computerName };
  const identity = createMachineIdentityProvider(dependencies);
  const initial = identity(directory);
  assert.match(initial.machineKey, /^device-[a-f0-9]{56}$/);
  assert.equal(initial.machineKey.includes('private-windows-machine-guid'), false);
  computerName = 'RENAMED-PC';
  assert.equal(identity(directory).machineKey, initial.machineKey);
  assert.equal(identity(directory).machineName, 'RENAMED-PC');
  fs.rmSync(path.join(directory, 'device-machine-id.json'));
  assert.equal(createMachineIdentityProvider(dependencies)(directory).machineKey, initial.machineKey);
  assert.equal(createMachineIdentityProvider(dependencies)(temporaryDirectory()).machineKey, initial.machineKey);
});

test('different machines with identical names and specs receive different keys', () => {
  const directory = temporaryDirectory();
  const machineA = createMachineIdentityProvider({ readMachineId: () => 'machine-a', hostname: () => 'PC' });
  const machineB = createMachineIdentityProvider({ readMachineId: () => 'machine-b', hostname: () => 'PC' });
  assert.notEqual(machineA(directory).machineKey, machineB(directory).machineKey);
});

test('fallback ID persists outside SQLite across process restarts and registry failures', () => {
  const directory = temporaryDirectory();
  const unavailable = () => { throw new Error('Registry unavailable'); };
  const initial = createMachineIdentityProvider({ readMachineId: unavailable })(directory);
  const restarted = createMachineIdentityProvider({ readMachineId: unavailable, randomId: () => { throw new Error('Must reuse saved ID'); } });
  assert.equal(restarted(directory).machineKey, initial.machineKey);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'device-machine-id.json'), 'utf8'));
  assert.equal(saved.machineKey, initial.machineKey);
});

test('storage failures keep one per-device fallback key in memory', () => {
  let generated = 0;
  const identity = createMachineIdentityProvider({
    readMachineId: () => null,
    readIdentity: () => { throw new Error('Read denied'); },
    saveIdentity: () => { throw new Error('Write denied'); },
    randomId: () => `random-${++generated}`,
    hostname: () => 'PC',
  });
  const directory = temporaryDirectory();
  const initial = identity(directory);
  for (let i = 0; i < 10; i++) assert.deepEqual(identity(directory), initial);
  assert.equal(generated, 1);
  assert.notEqual(identity(temporaryDirectory()).machineKey, initial.machineKey);
});

test('malformed persisted identity is replaced with a valid fallback', () => {
  const directory = temporaryDirectory();
  const file = path.join(directory, 'device-machine-id.json');
  fs.writeFileSync(file, '{broken', 'utf8');
  const identity = createMachineIdentityProvider({ readMachineId: () => null });
  const first = identity(directory);
  assert.match(first.machineKey, /^device-[a-f0-9]{56}$/);
  assert.equal(createMachineIdentityProvider({ readMachineId: () => null })(directory).machineKey, first.machineKey);
});

test('first persisted fallback wins a concurrent creation race', () => {
  const otherKey = `device-${'a'.repeat(56)}`;
  const identity = createMachineIdentityProvider({
    readMachineId: () => null,
    readIdentity: () => null,
    saveIdentity: () => otherKey,
  });
  assert.equal(identity(temporaryDirectory()).machineKey, otherKey);
});
