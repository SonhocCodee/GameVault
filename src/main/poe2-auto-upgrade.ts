import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { app, Notification } from 'electron';
import type { Poe2PatchState, Poe2PatchVersion } from '../shared/types.js';
import { getAuthStatus } from './auth.js';
import { fetchPoe2PatchManifest, loadPoe2Patch } from './cloud-db.js';
import { getGames } from './db.js';
import { parseVdfText, resolveSteamRoot } from './local-game-scanner.js';
import {
  CURRENT_POE2_VERSION,
  POE2_VERSIONS,
  ensureClosed,
  isPoe2PatchBusy,
  managePatch,
  patchDiagnostic,
} from './poe2-patch.js';

const EXTRA_KNOWN_POE2_HASHES = {
  // Include all historical PoE2 patch hashes (v1-v5) so banned-account revocation works 100% offline.
  patched: [
    '42E4A09A491FBF4D5F833FDA50116F83F98D73696B22BED857A031683C084479', // v4
    '78FEF6E94D52BBF888D74598E19556F7226C88B4156CEDD3118DE855D35CC543', // v5
  ],
  bundles: [
    'F70DD20BB569E344C70283AE084B056B6024196AEF264BD9DFAA75AB2E511B49', // v3-v5
  ],
  versions: POE2_VERSIONS,
};

const STORAGE_FILE = 'poe2-patch.json';
const POE2_STEAM_ID = 2694490;
const POE2_TITLE_RE = /^(?:path of exile 2|poe ?2)(?: (?:[-–] )?early access)?$/i;

let upgradeRunning = false;
let upgradePending = false;

function getStoragePath(): string {
  return path.join(app.getPath('userData'), STORAGE_FILE);
}

async function readSavedDirs(): Promise<string[]> {
  try {
    const raw = await fs.readFile(getStoragePath(), 'utf8');
    const parsed = JSON.parse(raw) as { dirs?: unknown };
    if (!Array.isArray(parsed?.dirs)) return [];
    return parsed.dirs.filter((d): d is string => typeof d === 'string' && d.trim().length > 0);
  } catch {
    return [];
  }
}

async function writeSavedDirs(dirs: string[]): Promise<void> {
  const filePath = getStoragePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify({ dirs }, null, 2), 'utf8');
}

function dedupeDirs(dirs: Iterable<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of dirs) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const normalized = path.resolve(trimmed);
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

export async function rememberPoe2Dir(dir: string): Promise<void> {
  const normalized = path.resolve(String(dir || '').trim());
  if (!normalized) return;
  const existing = await readSavedDirs();
  const next = dedupeDirs([normalized, ...existing]);
  await writeSavedDirs(next);
}

export async function forgetPoe2Dir(dir: string): Promise<void> {
  const target = path.resolve(String(dir || '').trim()).toLowerCase();
  if (!target) return;
  const existing = await readSavedDirs();
  const next = existing.filter((d) => path.resolve(d).toLowerCase() !== target);
  if (next.length !== existing.length) {
    await writeSavedDirs(next);
  }
}

function isExistingDir(dirPath: string): boolean {
  try {
    return fsSync.existsSync(dirPath) && fsSync.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

async function collectCandidatePoe2Dirs(): Promise<{ dirs: string[]; savedSet: Set<string> }> {
  const savedDirs = await readSavedDirs();
  const savedSet = new Set(savedDirs.map((d) => path.resolve(d).toLowerCase()));
  const candidates: string[] = [...savedDirs];

  // 2. Tracked games in local DB
  try {
    const games = getGames({});
    for (const game of games) {
      if (!game.exe_path) continue;
      const isPoe2 =
        Number(game.steam_id) === POE2_STEAM_ID ||
        POE2_TITLE_RE.test(String(game.title || '').trim().replace(/\s+/g, ' ')) ||
        /^PathOfExile/i.test(path.basename(game.exe_path));
      if (isPoe2) {
        candidates.push(path.dirname(game.exe_path));
      }
    }
  } catch {}

  // 3. Default install paths
  candidates.push(
    path.join(
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
      'Steam',
      'steamapps',
      'common',
      'Path of Exile 2',
    ),
    path.join(
      process.env.ProgramFiles || 'C:\\Program Files',
      'Grinding Gear Games',
      'Path of Exile 2',
    ),
  );

  // 4. Steam library folders from libraryfolders.vdf
  try {
    const steamRoot = await resolveSteamRoot();
    if (steamRoot) {
      const libraryPaths = new Set<string>([path.normalize(steamRoot)]);
      const libVdfPath = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
      if (fsSync.existsSync(libVdfPath)) {
        const parsed = parseVdfText(fsSync.readFileSync(libVdfPath, 'utf8'));
        const folders = parsed?.libraryfolders || {};
        for (const value of Object.values(folders)) {
          if (value && typeof value === 'object' && typeof (value as any).path === 'string') {
            libraryPaths.add(path.normalize((value as any).path));
          } else if (typeof value === 'string' && /^[a-zA-Z]:[\\/]/.test(value)) {
            libraryPaths.add(path.normalize(value));
          }
        }
      }
      for (const libPath of libraryPaths) {
        candidates.push(path.join(libPath, 'steamapps', 'common', 'Path of Exile 2'));
      }
    }
  } catch {}

  return {
    dirs: dedupeDirs(candidates).filter(isExistingDir),
    savedSet,
  };
}

export interface ResolvedPoe2Manifest {
  targetVer: Poe2PatchVersion;
  extraKnown?: { versions: Poe2PatchVersion[] };
}

export async function resolveTargetManifest(): Promise<ResolvedPoe2Manifest> {
  const manifest = await fetchPoe2PatchManifest().catch(() => null);
  if (!manifest) {
    return { targetVer: CURRENT_POE2_VERSION };
  }
  return {
    targetVer: manifest.latest,
    extraKnown: {
      versions: manifest.versions,
    },
  };
}

export type DetectPoe2Result =
  | { dir: string; state: Poe2PatchState; targetVer: Poe2PatchVersion }
  | { dir: string; error: string; diagnostic?: string; canRestore?: boolean }
  | null;

export async function detectPoe2PatchStatus(): Promise<DetectPoe2Result> {
  if (isPoe2PatchBusy()) return null;
  const { targetVer, extraKnown } = await resolveTargetManifest();
  const { dirs, savedSet } = await collectCandidatePoe2Dirs();

  let firstClean: { dir: string; state: Poe2PatchState; targetVer: Poe2PatchVersion } | null = null;
  let firstError: Extract<DetectPoe2Result, { error: string }> | null = null;

  for (const dir of dirs) {
    try {
      let selected = targetVer;
      const state = await managePatch(
        dir,
        'inspect',
        (ver) => loadPoe2Patch(ver),
        undefined,
        undefined,
        targetVer,
        extraKnown,
        ver => { selected = ver; },
      );
      if (state === 'current' || state === 'outdated') {
        await rememberPoe2Dir(dir).catch(() => {});
        return { dir, state, targetVer: selected };
      }
      if (!firstClean) {
        firstClean = { dir, state, targetVer: selected };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const isLikelyPoe2Dir =
        savedSet.has(dir.toLowerCase()) ||
        /path of exile 2/i.test(path.basename(dir)) ||
        msg.includes('thiếu bản sao gốc');
      if (isLikelyPoe2Dir && msg && !firstError) {
        firstError = {
          dir, error: msg, diagnostic: patchDiagnostic(err),
          canRestore: err instanceof Error && 'canRestore' in err && err.canRestore === true,
        };
      }
    }
  }

  return firstClean || firstError || null;
}

export function isPoe2AutoUpgradePending(): boolean {
  return upgradePending;
}

export async function removeSavedPoe2Translations(): Promise<boolean> {
  let complete = true;
  for (const dir of dedupeDirs((await readSavedDirs()).filter(d => path.isAbsolute(d)))) {
    try {
      await managePatch(
        dir, 'uninstall', async () => { throw Error('Offline removal only'); },
        undefined, undefined, CURRENT_POE2_VERSION, EXTRA_KNOWN_POE2_HASHES,
      );
      await forgetPoe2Dir(dir);
    } catch {
      // Keep failed entries for retry. Never substitute a recursive delete.
      complete = false;
    }
  }
  return complete;
}

export async function revokePoe2TranslationForBannedAccount(): Promise<{
  removedDirs: string[];
  deferred: boolean;
}> {
  if (isPoe2PatchBusy()) return { removedDirs: [], deferred: true };
  const removedDirs: string[] = [];
  let deferred = false;
  const { dirs } = await collectCandidatePoe2Dirs();
  const offlineLoader = async (): Promise<Buffer> => {
    throw Error('Tài khoản đang bị cấm.');
  };
  for (const dir of dirs) {
    let state: Poe2PatchState;
    try {
      state = await managePatch(
        dir,
        'inspect',
        offlineLoader,
        undefined,
        undefined,
        CURRENT_POE2_VERSION,
        EXTRA_KNOWN_POE2_HASHES,
      );
    } catch {
      continue;
    }
    if (state === 'clean') continue;
    try {
      await ensureClosed();
    } catch {
      deferred = true;
      continue;
    }
    try {
      const next = await managePatch(
        dir,
        'remove',
        offlineLoader,
        undefined,
        undefined,
        CURRENT_POE2_VERSION,
        EXTRA_KNOWN_POE2_HASHES,
      );
      if (next === 'clean') {
        await forgetPoe2Dir(dir).catch(() => {});
        removedDirs.push(dir);
      }
    } catch (err) {
      console.warn(
        `[poe2-auto-upgrade] Revoke failed for ${dir}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
  return { removedDirs, deferred };
}

export async function runPoe2AutoUpgrade(
  reason: 'startup' | 'interval' | 'session-end',
  onUpdated?: (dir: string) => void,
): Promise<void> {
  if (upgradeRunning || isPoe2PatchBusy()) return;
  if (!getAuthStatus().loggedIn) return;

  upgradeRunning = true;
  try {
    const { targetVer, extraKnown } = await resolveTargetManifest();
    const { dirs } = await collectCandidatePoe2Dirs();
    for (const dir of dirs) {
      let state: Poe2PatchState;
      try {
        state = await managePatch(
          dir,
          'inspect',
          (ver) => loadPoe2Patch(ver),
          undefined,
          undefined,
          targetVer,
          extraKnown,
        );
      } catch (err) {
        console.debug(
          `[poe2-auto-upgrade] Skipping ${dir} (${reason}):`,
          err instanceof Error ? err.message : err,
        );
        continue;
      }

      if (state === 'current') {
        await rememberPoe2Dir(dir).catch(() => {});
        continue;
      }
      if (state === 'clean') {
        continue;
      }

      // state === 'outdated'
      try {
        await ensureClosed();
      } catch {
        upgradePending = true;
        console.log(`[poe2-auto-upgrade] Deferring upgrade (${reason}) for ${dir} while PoE2 is running`);
        return;
      }

      try {
        const nextState = await managePatch(
          dir,
          'upgrade',
          (ver) => loadPoe2Patch(ver),
          undefined,
          undefined,
          targetVer,
          extraKnown,
        );
        if (nextState === 'current') {
          upgradePending = false;
          await rememberPoe2Dir(dir).catch(() => {});
          if (Notification.isSupported()) {
            new Notification({
              title: 'GameVault',
              body: 'Đã cập nhật Việt hóa Path of Exile 2 lên bản mới.',
            }).show();
          }
          onUpdated?.(dir);
          console.log(`[poe2-auto-upgrade] Upgraded PoE2 Vietnamese patch in ${dir} (${reason})`);
        }
      } catch (err) {
        console.warn(
          `[poe2-auto-upgrade] Upgrade failed for ${dir} (${reason}):`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  } finally {
    upgradeRunning = false;
  }
}
