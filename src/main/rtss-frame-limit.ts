import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  toFrameLimitFps,
  type FrameLimitRequest,
  type FrameLimitResult,
  type FrameLimitStatus,
} from '../shared/frame-limit.ts';
import type { Game } from '../shared/types.ts';

const exec = promisify(execFile);
const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const powershell = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const installName = 'RivaTuner Statistics Server';
const dllName = 'RTSSHooks64.dll';
const maxProfileBytes = 64 * 1024;
type GameExecutable = Pick<Game, 'exe_name' | 'exe_path'>;

export function getRtssExeName(game: GameExecutable | null): string | undefined {
  const candidate = game?.exe_name?.trim() || path.win32.basename(game?.exe_path || '');
  if (!/^[^<>:"/\\|?*\u0000-\u001f]{1,191}\.exe$/i.test(candidate) ||
      /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i.test(candidate.split('.')[0].trimEnd())) {
    return undefined;
  }
  return candidate;
}

function validateInstallation(dir?: string): string | undefined {
  if (!dir || !/^[a-z]:\\/i.test(dir)) return undefined;
  try {
    const resolved = fs.realpathSync(dir);
    if (!fs.statSync(path.join(resolved, 'RTSS.exe')).isFile() ||
        !fs.statSync(path.join(resolved, dllName)).isFile() ||
        !fs.lstatSync(path.join(resolved, 'Profiles')).isDirectory()) {
      return undefined;
    }
    return resolved;
  } catch {
    return undefined;
  }
}

async function findInstallation(): Promise<string | undefined> {
  try {
    const { stdout } = await exec(path.join(system32, 'reg.exe'), [
      'query', 'HKLM\\SOFTWARE\\Unwinder\\RTSS', '/v', 'InstallDir', '/reg:32',
    ], { windowsHide: true, timeout: 2000 });
    const configured = validateInstallation(stdout.match(/^\s*InstallDir\s+REG_SZ\s+([^\r\n]+)/im)?.[1].trim());
    if (configured) return configured;
  } catch {
    // Older or portable installs may not register InstallDir.
  }
  for (const root of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) {
    const defaultDir = root && validateInstallation(path.join(root, installName));
    if (defaultDir) return defaultDir;
  }
  return undefined;
}

function isRtssRunning(load: typeof import('koffi').load): boolean {
  const kernel32 = load('kernel32.dll');
  try {
    const open = kernel32.func('void * __stdcall OpenFileMappingW(uint32 access, int inherit, str16 name)');
    const close = kernel32.func('int __stdcall CloseHandle(void *handle)');
    const mapping = open(4, 0, 'RTSSSharedMemoryV2'); // FILE_MAP_READ
    if (!mapping) return false;
    close(mapping);
    return true;
  } finally {
    kernel32.unload();
  }
}

function readProfile(file: string): Buffer | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > maxProfileBytes) throw new Error('Invalid RTSS profile');
    return fs.readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function profileValue(data: Buffer | null, section: string, key: string): number | undefined {
  const contents = data?.toString(data[0] === 0xff && data[1] === 0xfe ? 'utf16le' : 'utf8');
  let currentSection = '';
  for (const line of contents?.replace(/^\uFEFF/, '').split(/\r?\n/) ?? []) {
    const heading = line.match(/^\s*\[([^\]]+)\]/);
    if (heading) currentSection = heading[1].trim().toLowerCase();
    if (heading || currentSection !== section) continue;
    const entry = line.match(/^\s*([^=]+?)\s*=\s*(\d+)\s*(?:[;#].*)?$/);
    if (entry?.[1].toLowerCase() === key) return Number(entry[2]);
  }
  return undefined;
}

function getProfileStatus(dir: string, exeName: string, running: boolean): FrameLimitStatus {
  const profiles = path.join(dir, 'Profiles');
  const app = readProfile(path.join(profiles, exeName + '.cfg'));
  const global = readProfile(path.join(profiles, 'Global'));
  const get = (section: string, key: string) =>
    profileValue(app, section, key) ?? profileValue(global, section, key);
  return {
    status: running ? 'ready' : 'stopped',
    exeName,
    fps: (get('framerate', 'limit') ?? 0) / (get('framerate', 'limitdenominator') || 1),
    inherited: profileValue(app, 'framerate', 'limit') === undefined,
    nativeFrametimeLimit: (get('framerate', 'limittime') ?? 0) > 0,
    detectionDisabled: get('hooking', 'enablehooking') === 0,
  };
}

export async function getRtssFrameLimit(game: GameExecutable | null): Promise<FrameLimitStatus> {
  if (process.platform !== 'win32' || process.arch !== 'x64') return { status: 'unsupported' };
  const exeName = getRtssExeName(game);
  if (!exeName) return { status: 'no-exe' };
  const dir = await findInstallation();
  if (!dir) return { status: 'missing', exeName };
  try {
    const { load } = await import('koffi');
    return getProfileStatus(dir, exeName, isRtssRunning(load));
  } catch (error) {
    console.warn('[rtss] Could not read profile:', error);
    return { status: 'error', exeName };
  }
}

// Keep the elevated operation limited to writing one already selected profile. The
// expected hash prevents a concurrent RTSS editor from being overwritten during UAC.
const profileWriter = String.raw`
$ErrorActionPreference = 'Stop'
$temp = $null
$backup = $null
try {
  $file = [IO.Path]::Combine($data.directory, $data.file)
  $hash = {
    if ([IO.File]::Exists($file)) {
      $sha = [Security.Cryptography.SHA256]::Create()
      try { [Convert]::ToBase64String($sha.ComputeHash([IO.File]::ReadAllBytes($file))) }
      finally { $sha.Dispose() }
    } else { '' }
  }
  if ((& $hash) -cne $data.expected) { exit 3 }
  $temp = [IO.Path]::Combine($data.directory, $data.staging + '.tmp')
  $backup = [IO.Path]::Combine($data.directory, $data.staging + '.bak')
  if ($data.expected) {
    [IO.File]::Copy($file, $temp)
  } else {
    [IO.File]::WriteAllText($temp, '[Framerate]' + [Environment]::NewLine)
  }
  Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class GameVaultRtssIni {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    public static extern bool WritePrivateProfileStringW(string section, string key, string value, string file);
}
'@
  foreach ($entry in @(@('Limit', $data.limit), @('LimitDenominator', $data.denominator), @('LimitTime', 0))) {
    if (![GameVaultRtssIni]::WritePrivateProfileStringW('Framerate', $entry[0], [string]$entry[1], $temp)) {
      throw [ComponentModel.Win32Exception]::new([Runtime.InteropServices.Marshal]::GetLastWin32Error())
    }
  }
  if ((& $hash) -cne $data.expected) { exit 3 }
  if ($data.expected) {
    [IO.File]::Replace($temp, $file, $backup)
  } else {
    [IO.File]::Move($temp, $file)
  }
  exit 0
} catch {
  $cause = $_.Exception.GetBaseException()
  if ($cause -is [UnauthorizedAccessException] -or
      ($cause -is [ComponentModel.Win32Exception] -and $cause.NativeErrorCode -eq 5)) { exit 5 }
  [Console]::Error.WriteLine($cause.Message)
  exit 1
} finally {
  if ($temp) { try { [IO.File]::Delete($temp) } catch {} }
  if ($backup) { try { [IO.File]::Delete($backup) } catch {} }
}
`;

const encodeCommand = (script: string) => Buffer.from(script, 'utf16le').toString('base64');

function isInProgramFiles(dir: string): boolean {
  return [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.ProgramW6432].some((root) => {
    if (!root) return false;
    const relative = path.relative(root, dir);
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  });
}

async function runProfileWriter(encoded: string, elevate: boolean): Promise<number> {
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand'];
  try {
    if (!elevate) {
      await exec(powershell, [...args, encoded], { windowsHide: true });
      return 0;
    }
    const launcher = [
      "$ErrorActionPreference = 'Stop'",
      'try {',
      "  $exe = Join-Path $PSHOME 'powershell.exe'",
      '  $process = Start-Process -FilePath $exe -ArgumentList ' +
        "'" + [...args, encoded].join(' ') + "' -Verb RunAs -WindowStyle Hidden -Wait -PassThru",
      '  exit $process.ExitCode',
      '} catch { exit 5 }',
    ].join('\n');
    await exec(powershell, [...args, encodeCommand(launcher)], { windowsHide: true });
    return 0;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return Number(code) || 1;
  }
}

export async function writeRtssProfileFile(dir: string, exeName: string, fps: number) {
  if (getRtssExeName({ exe_name: exeName }) !== exeName ||
      toFrameLimitFps(fps === 0 ? { unit: 'off' } : { unit: 'fps', value: fps }) !== fps) {
    return 'invalid';
  }
  const directory = path.join(dir, 'Profiles');
  const file = exeName + '.cfg';
  const original = readProfile(path.join(directory, file));
  const denominator = Number.isInteger(fps) ? 1 : 100;
  const data = Buffer.from(JSON.stringify({
    directory, file, expected: original ? createHash('sha256').update(original).digest('base64') : '',
    staging: 'GameVault-' + randomUUID(),
    limit: Math.round(fps * denominator),
    denominator,
  }), 'utf8').toString('base64');
  const script = "$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + data +
    "')) | ConvertFrom-Json\n" + profileWriter;
  const encoded = encodeCommand(script);
  let result = await runProfileWriter(encoded, false);
  if (result === 5 && isInProgramFiles(dir)) result = await runProfileWriter(encoded, true);
  if (result === 0) return 'written';
  if (result === 3) return 'changed';
  if (result === 5) return 'permission';
  return 'save';
}

async function applyFrameLimit(game: GameExecutable | null, request: FrameLimitRequest): Promise<FrameLimitResult> {
  const fps = toFrameLimitFps(request);
  if (fps === null) return { ok: false, reason: 'invalid' };
  const exeName = getRtssExeName(game);
  if (!exeName || process.platform !== 'win32' || process.arch !== 'x64') {
    return { ok: false, reason: 'unavailable' };
  }
  const dir = await findInstallation();
  if (!dir) return { ok: false, reason: 'unavailable' };
  try {
    const { load } = await import('koffi');
    if (!isRtssRunning(load)) return { ok: false, reason: 'unavailable' };
    const library = load(path.join(dir, dllName));
    try {
      const reload = library.func('void UpdateProfiles()');
      const result = await writeRtssProfileFile(dir, exeName, fps);
      if (result !== 'written') return { ok: false, reason: result };
      const snapshot = getProfileStatus(dir, exeName, isRtssRunning(load));
      if (snapshot.inherited || snapshot.fps !== fps || snapshot.nativeFrametimeLimit) {
        return { ok: false, reason: 'save' };
      }
      if (snapshot.status !== 'ready') return { ok: false, reason: 'reload' };
      try {
        reload();
      } catch {
        return { ok: false, reason: 'reload' };
      }
      return { ok: true, snapshot };
    } finally {
      library.unload();
    }
  } catch (error) {
    console.warn('[rtss] Could not apply frame limit:', error);
    return { ok: false, reason: 'save' };
  }
}

// Serialize game profile edits, including waits for Windows elevation.
let pending = Promise.resolve();
export function setRtssFrameLimit(game: GameExecutable | null, request: FrameLimitRequest): Promise<FrameLimitResult> {
  const result = pending.then(() => applyFrameLimit(game, request));
  pending = result.then(() => {}, () => {});
  return result;
}
