import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const IDENTITY_FILE = 'device-machine-id.json';
const MACHINE_KEY_PATTERN = /^device-[a-f0-9]{56}$/;

function readSystemMachineId(): string | null {
  if (process.platform === 'win32') {
    const registry = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
    const output = execFileSync(registry, [
      'query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64',
    ], { encoding: 'utf8', windowsHide: true, timeout: 2000, maxBuffer: 64 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    const guid = output.match(/MachineGuid\s+REG_SZ\s+([a-f0-9-]+)/i)?.[1];
    return guid && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(guid) ? guid.toLowerCase() : null;
  }
  if (process.platform === 'linux') {
    const id = fs.readFileSync('/etc/machine-id', 'utf8').trim();
    return /^[a-f0-9]{32}$/i.test(id) ? id.toLowerCase() : null;
  }
  return null;
}

function readStoredIdentity(file: string): string | null {
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  return typeof stored?.machineKey === 'string' && MACHINE_KEY_PATTERN.test(stored.machineKey)
    ? stored.machineKey
    : null;
}

function storeIdentity(file: string, machineKey: string, replaceExisting: boolean): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const serialized = JSON.stringify({ version: 1, machineKey });
  if (!replaceExisting) {
    try {
      fs.writeFileSync(file, serialized, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      return machineKey;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // Concurrent app launches must agree on the first persisted fallback ID.
      let existing: string | null = null;
      try { existing = readStoredIdentity(file); } catch {}
      if (existing) return existing;
    }
  }
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, serialized, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch {}
  }
  return machineKey;
}

interface MachineIdentityDependencies {
  readMachineId?: () => string | null;
  readIdentity?: (file: string) => string | null;
  saveIdentity?: (file: string, key: string, replaceExisting: boolean) => string;
  randomId?: () => string;
  hostname?: () => string;
}

/** Device identity is independent of account databases, login sessions and specs. */
export function createMachineIdentityProvider(dependencies: MachineIdentityDependencies = {}) {
  const readMachineId = dependencies.readMachineId || readSystemMachineId;
  const readIdentity = dependencies.readIdentity || readStoredIdentity;
  const saveIdentity = dependencies.saveIdentity || storeIdentity;
  const randomId = dependencies.randomId || crypto.randomUUID;
  const hostname = dependencies.hostname || os.hostname;
  const cachedKeys = new Map<string, string>();
  let systemKey: string | null | undefined;

  return (directory: string): { machineKey: string; machineName: string } => {
    const file = path.resolve(directory, IDENTITY_FILE);
    let machineKey = cachedKeys.get(file);
    if (!machineKey) {
      if (systemKey === undefined) {
        let id: string | null = null;
        try { id = readMachineId()?.trim().toLowerCase() || null; } catch {}
        systemKey = id ? `device-${crypto.createHash('sha256').update(`gamevault:machine:v1:${id}`).digest('hex').slice(0, 56)}` : null;
      }
      let stored: string | null = null;
      try { stored = readIdentity(file); } catch {}
      if (stored && !MACHINE_KEY_PATTERN.test(stored)) stored = null;
      machineKey = systemKey || stored || `device-${crypto.createHash('sha256').update(`gamevault:fallback:v1:${randomId()}`).digest('hex').slice(0, 56)}`;
      if (machineKey !== stored) {
        try {
          const saved = saveIdentity(file, machineKey, Boolean(systemKey));
          if (!systemKey && MACHINE_KEY_PATTERN.test(saved)) machineKey = saved;
        } catch {
          // A read-only data directory must not generate a new ID on every call.
        }
      }
      cachedKeys.set(file, machineKey);
    }
    const machineName = String(hostname() || 'PC').trim().slice(0, 64) || 'PC';
    return { machineKey, machineName };
  };
}

export const getStableMachineIdentity = createMachineIdentityProvider();
