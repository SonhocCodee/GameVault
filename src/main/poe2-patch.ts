import { selectPoe2Version } from './poe2-catalog.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Poe2PatchProgress, Poe2PatchState, Poe2PatchVersion } from '../shared/types.js';

export const ORIGINAL = '9602BED98E9179312EDC077A0920D33FC4BB345CAF34CA7CFB77F8A6D275F983';
const LEGACY_ORIGINAL = '5D467C0D5931F7C1703657437953725F7F6EC0F40A424E2B371F60562202C7A4';

export const POE2_VERSIONS: Poe2PatchVersion[] = [
  {
    id: 'v1',
    build: '27404403',
    original: LEGACY_ORIGINAL,
    patched: 'E9A045396525C93ABBF0CF171F88A80605E9295A971699CE7EC1AED98FCD951A',
    patchedSize: 143382025,
    bundle: 'BEBB5AB9F07B4EB47ED5774BC81E0F1B3EC78BC10B425660729446A5C12948DC',
    delta: '538E2559E067A71E7A904EBEF540C0BAC56CAA45F29EE8CE0773FB990BC33C84',
    deltaSize: 63884991,
    payloadSize: 88198211,
  },
  {
    id: 'v2',
    build: '27404403',
    original: LEGACY_ORIGINAL,
    patched: '659B53C5794FE27FC4C610CFE12F48E28BE818A1B8C378DB2D0BDBD8992C94B1',
    patchedSize: 143382016,
    bundle: '52C8B48305954EB6A85DA4E0371FCC1B140F305EA4881532243025CC1DB8056E',
    delta: '3C0D8CB357533D1E523D8B6BAB46B361BC9C5BA9DF52F662735DCDDFDDD9681E',
    deltaSize: 64710084,
    payloadSize: 83444725,
  },
  {
    id: 'v3',
    build: '27434897',
    original: ORIGINAL,
    patched: '1D4D6F282DC44A4AC72BC83E6BDA364323E0C22AE8483A9BDFFCE666AFABD7CE',
    patchedSize: 142928837,
    bundle: 'F70DD20BB569E344C70283AE084B056B6024196AEF264BD9DFAA75AB2E511B49',
    delta: 'CD2A4A7390D146D029D5F582965ACFA10B0A15346833550B93023E31F81F1A68',
    deltaSize: 25291238,
    payloadSize: 43954166,
    endpoint: '/api/patches/poe2/27434897/latest',
  },
];

export const CURRENT_POE2_VERSION: Poe2PatchVersion = POE2_VERSIONS[2];

const KNOWN_BUNDLES = new Set(POE2_VERSIONS.map((v) => v.bundle));
const TEMP_PREFIX = '_.index.GameVault-27434897.';
const MIN_FREE_BYTES = 350 * 1024 * 1024;
const MISMATCH_ERROR = 'Dữ liệu game không khớp bản hỗ trợ hoặc đã có mod khác. Không ghi đè.';

function sha(data: Buffer) {
  return createHash('sha256').update(data).digest('hex').toUpperCase();
}

async function check(pathname: string, digest: string) {
  if (sha(await fs.readFile(pathname)) !== digest) {
    throw Error('Tệp không khớp. Hãy xác minh dữ liệu bằng launcher gốc.');
  }
}

async function stat(p: string) {
  const st = await fs.lstat(p).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (st?.isSymbolicLink()) throw Error('Không hỗ trợ tệp hoặc thư mục liên kết.');
  return st;
}

async function cleanupStaleTempFiles(root: string) {
  const entries = await fs.readdir(root).catch(() => []);
  await Promise.all(
    entries
      .filter((name) => name.startsWith(TEMP_PREFIX) && name.endsWith('.tmp'))
      .map((name) => fs.rm(path.join(root, name), { force: true }).catch(() => {})),
  );
}

async function ensureFreeSpace(root: string) {
  if (typeof fs.statfs !== 'function') return;
  const stats = await fs.statfs(root).catch(() => null);
  if (!stats) return;
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  if (Number.isFinite(freeBytes) && freeBytes < MIN_FREE_BYTES) {
    throw Error('Ổ đĩa chứa game cần ít nhất 350 MB trống để sao lưu và cài Việt hóa.');
  }
}

export async function ensureClosed() {
  const { stdout } = await promisify(execFile)(
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'),
    ['/FO', 'CSV', '/NH'],
    { windowsHide: true, maxBuffer: 4194304 },
  );
  if (/^"PathOfExile[^"]*\.exe"/im.test(stdout)) {
    throw Error('Hãy thoát Path of Exile 2 trước khi cài hoặc gỡ.');
  }
}

function rebuild(src: Buffer, patch: Buffer, ver: Poe2PatchVersion) {
  if (sha(patch) !== ver.delta) throw Error('Gói tải không đúng checksum.');
  const result = Buffer.alloc(ver.patchedSize);
  let at = 0;
  for (let i = 0; i < patch.length; ) {
    const pos = patch.readInt32LE(i);
    const size = patch.readInt32LE(i + 4);
    i += 8;
    const input = pos === -1 ? patch : src;
    const start = pos === -1 ? i : pos;
    if (start < 0 || size <= 0 || start + size > input.length || at + size > result.length) {
      throw Error('Gói dữ liệu lỗi.');
    }
    input.copy(result, at, start, start + size);
    at += size;
    if (pos === -1) i += size;
  }
  if (at !== result.length || sha(result) !== ver.patched) {
    throw Error('Không tạo được bản dịch đúng phiên bản.');
  }
  return result;
}

export interface Poe2StateInputs {
  indexHash: string;
  backupHash: string | null;
  viHash: string | null;
  hasForeignMods: boolean;
}

export type InternalPoe2State = Poe2PatchState | 'recoverable' | 'orphaned';

export function classifyPoe2State(
  input: Poe2StateInputs,
  targetVer: Poe2PatchVersion = CURRENT_POE2_VERSION,
  extraKnown?: { patched?: string[]; bundles?: string[] },
): InternalPoe2State {
  const original = targetVer.original ?? ORIGINAL;
  const { indexHash, backupHash, viHash, hasForeignMods } = input;
  const knownPatched = new Set<string>([targetVer.patched, ...(extraKnown?.patched || [])]);
  const knownBundles = new Set<string>([...KNOWN_BUNDLES, targetVer.bundle, ...(extraKnown?.bundles || [])]);

  if (hasForeignMods) {
    throw Error(MISMATCH_ERROR);
  }
  if (viHash !== null && !knownBundles.has(viHash)) {
    // A stock index cannot reference the leftover mod. Preserve unknown bytes on manual install.
    if (indexHash === original && backupHash === null) return 'orphaned';
    throw Error('Tệp Việt hóa 0.bundle.bin không khớp bản hỗ trợ. Không ghi đè.');
  }
  if (indexHash === original) {
    if (backupHash === null && viHash === null) return 'clean';
    const backupValid = backupHash === null || backupHash === original;
    if (backupValid) return 'recoverable';
    throw Error(MISMATCH_ERROR);
  }
  if (knownPatched.has(indexHash)) {
    if (backupHash === null) {
      throw Error('Đã có bản Việt hóa cài ngoài GameVault. Không ghi đè vì thiếu bản sao gốc.');
    }
    if (backupHash !== original || viHash === null) {
      throw Error(MISMATCH_ERROR);
    }
    if (indexHash === targetVer.patched && viHash === targetVer.bundle) {
      return 'current';
    }
    return 'outdated';
  }
  throw Error(MISMATCH_ERROR);
}

export type PatchAction = 'restore' | 'detect' | 'inspect' | 'install' | 'remove' | 'upgrade';

let busy = false;

export function isPoe2PatchBusy(): boolean {
  return busy;
}

function isActionAllowed(state: Poe2PatchState, action: PatchAction): boolean {
  if (state === 'clean') return action === 'install';
  if (state === 'current') return action === 'remove';
  if (state === 'outdated') return action === 'upgrade' || action === 'remove';
  return false;
}

// Read only the last game tag, never include client log lines in reports.
async function lastClientTag(dir: string) {
  const file = await fs.open(path.join(dir, 'logs', 'Client.txt'), 'r');
  try {
    const { size } = await file.stat();
    const buf = Buffer.alloc(Math.min(size, 2 ** 20));
    await file.read(buf, 0, buf.length, size - buf.length);
    return [...buf.toString().matchAll(/poe2_production\/tags\/(\d[\d.a-z]{1,30})\s/gi)].pop()?.[1];
  } finally { await file.close(); }
}

export function patchDiagnostic(error: unknown): string | undefined {
  return error instanceof Error ? (error as Error & { diagnostic?: string }).diagnostic : undefined;
}

export async function managePatch(
  dir: string,
  action: PatchAction | 'uninstall',
  load: (ver: Poe2PatchVersion) => Promise<Buffer>,
  closed = ensureClosed,
  onProgress?: (progress: Poe2PatchProgress) => void,
  targetVer: Poe2PatchVersion = CURRENT_POE2_VERSION,
  extraKnown?: { patched?: string[]; bundles?: string[]; versions?: Poe2PatchVersion[] },
  onSelected?: (version: Poe2PatchVersion) => void,
): Promise<Poe2PatchState> {
  if (busy) throw Error('Đang xử lý một bản dịch.');
  const details = [`Thao tác: ${action}`, `Việt hóa đích: ${targetVer.id}`];
  busy = true;
  try {
    const root = path.join(dir, 'Bundles2');
    const mods = path.join(root, 'LibGGPK3');
    const index = path.join(root, '_.index.bin');
    const vi = path.join(mods, '0.bundle.bin');

    // Executable names identify candidates only. The exact index digest gates all platforms.
    const dirEntries = await fs.readdir(dir);
    const candidates = dirEntries.filter((name) =>
      /^PathOfExile(?:_x64)?(?:Steam|Epic|EGS)?[.]exe$/i.test(name),
    );
    const epic = (await stat(path.join(dir, '.egstore')))?.isDirectory();
    if (epic) {
      candidates.push(...dirEntries.filter((name) => /^PathOfExile[^/]*[.]exe$/i.test(name)));
    }
    const hasClient = (
      await Promise.all(candidates.map((name) => stat(path.join(dir, name))))
    ).some((file) => file?.isFile());
    const platform = epic || candidates.some(name => /Epic|EGS/i.test(name)) ? 'Epic'
      : candidates.some(name => /Steam/i.test(name)) ? 'Steam' : hasClient ? 'GGG (dự đoán)' : 'Không rõ';
    details.push(`Nền tảng: ${platform}`);
    if (platform === 'GGG (dự đoán)' && action !== 'remove' && action !== 'uninstall') {
      throw Error('GGG Launcher không được hỗ trợ. Khi khởi động, launcher tự xác minh tệp game và xóa bản Việt hóa. Vui lòng dùng bản Steam hoặc Epic Games.');
    }
    const hasRoot = (await stat(root))?.isDirectory();
    const hasIndex = hasRoot && (await stat(index))?.isFile();
    if (!hasClient || !hasIndex) {
      details.push('Thiếu: ' + [!hasClient && 'EXE', !hasRoot && 'Bundles2', !hasIndex && '_.index.bin'].filter(Boolean).join(', '));
      throw Error('Chọn thư mục Path of Exile 2 chứa file chạy game và thư mục Bundles2.');
    }

    const modFolder = await stat(mods);
    const src = await fs.readFile(index);
    const indexHash = sha(src);
    const versions = extraKnown?.versions ?? POE2_VERSIONS;
    const match = selectPoe2Version(versions, indexHash);
    if (match) {
      targetVer = match.target;
      extraKnown = match;
      details[1] = 'Việt hóa đích: ' + targetVer.id + ' · Build: ' + targetVer.build;
      onSelected?.(targetVer);
    }
    const original = targetVer.original ?? ORIGINAL;
    const backupFor = (build: string) => path.join(root, '_.index.GameVault-' + build + '.bak');
    const backup = backupFor(targetVer.build ?? '27434897');
    const hasBackup = await stat(backup);
    const hasVi = await stat(vi);
    const modEntries = modFolder ? await fs.readdir(mods) : [];
    const hasForeignMods = modEntries.some((entry) => entry !== '0.bundle.bin');
    details.push(`Backup: ${hasBackup ? 'có' : 'không'} · Bundle VH: ${hasVi ? 'có' : 'không'}`);
    details.push('SHA256 index: ' + indexHash, 'SHA256 gốc hỗ trợ: ' + original,
      'Index: ' + (indexHash === original ? 'gốc' : [targetVer, ...versions].find(v => v.patched === indexHash)?.id || 'chưa xác định'));
    if (hasForeignMods) {
      throw Error('Phát hiện tệp mod khác trong LibGGPK3. Không ghi đè.');
    }

    const knownPatched = new Set<string>([targetVer.patched, ...(extraKnown?.patched || [])]);
    if (indexHash !== original && !knownPatched.has(indexHash)) {
      if (platform === 'Epic') {
        details.push('Kích thước index: ' + src.length, 'Build đối chiếu: ' + targetVer.build);
        if (hasVi?.isFile()) {
          details.push('Kích thước bundle VH: ' + hasVi.size);
          if (hasVi.size <= 64 * 1024 * 1024) {
            const digest = await fs.readFile(vi).then(sha).catch(() => null);
            if (digest) {
              const ids = versions.filter(v => v.bundle === digest).map(v => v.id);
              details.push('SHA256 bundle VH: ' + digest, 'Bundle VH khớp: ' + (ids.join(', ') || 'chưa xác định'));
            }
          }
        }
        // Only offer an explicit restore from a catalog-verified local copy.
        // Never use the unrecognized index as delta input or as a clean backup.
        if (!hasBackup && hasVi?.isFile() && targetVer.original && targetVer.build) {
          const candidates = [index + '.bak', index + '.backup', index + '.original'];
          for (const candidate of candidates) {
            const info = await stat(candidate);
            if (!info?.isFile() || info.size > 512 * 1024 * 1024) continue;
            const clean = await fs.readFile(candidate);
            if (sha(clean) !== original) continue;
            if (action !== 'restore') {
              const message = 'Tìm thấy ' + path.basename(candidate) + ' khớp SHA gốc của build ' + targetVer.build +
                '. Chỉ khôi phục nếu game đang dùng build này. GameVault sẽ lưu riêng index hiện tại trong Bundles2. ' +
                'Nếu không chắc, hãy dùng Verify trong Epic rồi bấm Kiểm tra lại.';
              throw Object.assign(Error(message), { canRestore: true });
            }
            await closed();
            await ensureFreeSpace(root);
            const id = randomUUID();
            const saved = path.join(root, '_.index.before-restore-' + id + '.bak');
            const temp = path.join(root, TEMP_PREFIX + id + '.tmp');
            try {
              await fs.writeFile(temp, clean, { flag: 'wx' });
              await check(temp, original);
              await fs.writeFile(saved, src, { flag: 'wx' });
              await check(saved, indexHash);
              await closed();
              await check(index, indexHash);
              await fs.rename(temp, index);
              return 'clean';
            } finally {
              await fs.rm(temp, { force: true }).catch(() => {});
            }
          }
        }
        throw Error('Index Epic chưa khớp. Thoát game, mở Epic Games Launcher → Library → Path of Exile 2 → … → Manage → Verify. Khi hoàn tất, bấm Kiểm tra lại. Nếu vẫn lỗi, hãy gửi báo lỗi để kiểm tra bản game. Không ghi đè.');
      }
      throw Error('Index game không khớp bản hỗ trợ. Game có thể vừa cập nhật hoặc đã bị chỉnh sửa. Không ghi đè.');
    }

    const backupBuf = hasBackup ? await fs.readFile(backup) : null;
    const backupHash = backupBuf ? sha(backupBuf) : null;
    const viHash = hasVi ? sha(await fs.readFile(vi)) : null;
    if (backupHash) details.push('SHA256 backup: ' + backupHash);
    if (viHash) details.push('SHA256 bundle VH: ' + viHash);

    if (backupHash && backupHash !== original) {
      throw Error('Bản sao lưu không khớp dữ liệu gốc. Không ghi đè.');
    }
    if (indexHash !== original && backupHash && !viHash) {
      throw Error('Thiếu tệp Việt hóa 0.bundle.bin trong LibGGPK3. Không ghi đè.');
    }
    const internalState = classifyPoe2State(
      {
        indexHash,
        backupHash,
        viHash,
        hasForeignMods,
      },
      targetVer,
      extraKnown,
    );
    const publicState: Poe2PatchState = internalState === 'recoverable' || internalState === 'orphaned' ? 'clean' : internalState;

    if (action === 'inspect' || action === 'detect' || action === 'restore') return publicState;
    // Uninstall is idempotent. Use the same verification as manual removal
    // without reading the large index and bundle twice for a separate inspect.
    if (action === 'uninstall') {
      if (publicState === 'clean') return 'clean';
      action = 'remove';
    }
    if (!isActionAllowed(publicState, action)) {
      throw Error('Trạng thái đã thay đổi. Hãy chọn lại thư mục.');
    }

    await closed();

    if (action === 'remove') {
      await check(index, indexHash);
      await check(backup, original);
      if (viHash) await check(vi, viHash);
      await fs.rename(backup, index);
      await fs.unlink(vi);
      return 'clean';
    }

    await cleanupStaleTempFiles(root);
    await ensureFreeSpace(root);

    const ver = targetVer;
    const payload = await load(ver);
    if (payload.length !== ver.payloadSize) {
      throw Error('Dữ liệu Việt hóa tải về không đầy đủ.');
    }
    const data = payload.subarray(ver.deltaSize);
    if (sha(data) !== ver.bundle) {
      throw Error('Dữ liệu Việt hóa tải về không đầy đủ.');
    }

    onProgress?.({ stage: 'patching', loaded: ver.payloadSize, total: ver.payloadSize, percent: 100 });

    if (action === 'upgrade') {
      if (!backupBuf || sha(backupBuf) !== original) {
        throw Error(MISMATCH_ERROR);
      }
      const next = rebuild(backupBuf, payload.subarray(0, ver.deltaSize), ver);
      await closed();
      const id = randomUUID();
      const tempIndex = path.join(root, `${TEMP_PREFIX}${id}.tmp`);
      const tempVi = path.join(root, `${TEMP_PREFIX}${id}.vi.tmp`);
      try {
        await fs.mkdir(mods, { recursive: true });
        await fs.writeFile(tempIndex, next, { flag: 'wx' });
        await check(tempIndex, ver.patched);
        await fs.writeFile(tempVi, data, { flag: 'wx' });
        await check(tempVi, ver.bundle);
        if (sha(await fs.readFile(index)) !== indexHash) {
          throw Error('Trạng thái đã thay đổi. Hãy chọn lại thư mục.');
        }
        await check(backup, original);
        await fs.rename(tempVi, vi);
        await fs.rename(tempIndex, index);
        return 'current';
      } finally {
        await fs.rm(tempVi, { force: true }).catch(() => {});
        await fs.rm(tempIndex, { force: true }).catch(() => {});
      }
    }

    // action === 'install'
    const next = rebuild(src, payload.subarray(0, ver.deltaSize), ver);
    await closed();
    await check(index, original);
    // Only remove verified leftovers after rebuilding and rechecking the new game.
    for (const previous of versions) {
      if (!previous.build || !previous.original || previous.build === targetVer.build) continue;
      const old = backupFor(previous.build);
      if (await stat(old)) {
        await check(old, previous.original);
        await fs.unlink(old);
      }
    }
    if (internalState === 'recoverable') {
      if (viHash) { await check(vi, viHash); await fs.unlink(vi); }
      if (backupHash) { await check(backup, original); await fs.unlink(backup); }
    }
    const temp = path.join(root, `${TEMP_PREFIX}${randomUUID()}.tmp`);
    let savedBundle: string | undefined;
    let madeBackup = false;
    let madeVi = false;
    try {
      await fs.mkdir(mods, { recursive: true });
      await fs.writeFile(temp, next, { flag: 'wx' });
      await check(temp, ver.patched);
      await fs.copyFile(index, backup, fs.constants.COPYFILE_EXCL);
      madeBackup = true;
      await check(backup, original);
      if (internalState === 'orphaned' && viHash) {
        await check(index, original);
        if ((await fs.readdir(mods)).some(name => name !== '0.bundle.bin')) throw Error(MISMATCH_ERROR);
        await stat(vi);
        await check(vi, viHash);
        const saved = path.join(root, '0.bundle.GameVault-' + randomUUID() + '.bak');
        await fs.rename(vi, saved);
        savedBundle = saved;
        await check(saved, viHash);
      }
      const file = await fs.open(vi, 'wx');
      madeVi = true;
      try {
        await file.writeFile(data);
      } finally {
        await file.close();
      }
      await check(vi, ver.bundle);
      await check(index, original);
      await fs.rename(temp, index);
      return 'current';
    } catch (e) {
      if (madeVi) await fs.unlink(vi).catch(() => {});
      if (savedBundle) {
        // Never overwrite a file that appeared during rollback.
        await fs.copyFile(savedBundle, vi, fs.constants.COPYFILE_EXCL).catch(() => {});
      }
      if (madeBackup) await fs.unlink(backup).catch(() => {});
      throw e;
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {});
    }
  } catch (cause) {
    const err = cause instanceof Error ? cause : Error('Lỗi trình cài Việt hóa.');
    const code = (err as NodeJS.ErrnoException).code;
    const reason = code || /[\\/]|https?:|[\r\n]/i.test(err.message)
      ? (code || 'Lỗi hệ thống') : err.message.slice(0, 300);
    const tag = await lastClientTag(dir).catch(() => undefined);
    const diagnostic = ['PoE 2 · ' + new Date().toISOString(), 'Lỗi: ' + reason,
      ...details, 'Game chạy gần nhất: ' + (tag || 'không rõ')].join('\n');
    console.warn('[poe2-patch]', diagnostic);
    throw Object.assign(err, { diagnostic });
  } finally {
    busy = false;
  }
}
