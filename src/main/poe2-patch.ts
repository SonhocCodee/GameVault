import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Poe2PatchProgress } from '../shared/types.js';

const original = '5D467C0D5931F7C1703657437953725F7F6EC0F40A424E2B371F60562202C7A4';
const patched = 'E9A045396525C93ABBF0CF171F88A80605E9295A971699CE7EC1AED98FCD951A';
const bundle = 'BEBB5AB9F07B4EB47ED5774BC81E0F1B3EC78BC10B425660729446A5C12948DC';
const delta = '538E2559E067A71E7A904EBEF540C0BAC56CAA45F29EE8CE0773FB990BC33C84';
const TEMP_PREFIX = '_.index.GameVault-27404403.';
const MIN_FREE_BYTES = 350 * 1024 * 1024;
const PAYLOAD_SIZE = 88198211;

function sha(data: Buffer) { return createHash('sha256').update(data).digest('hex').toUpperCase(); }
async function check(pathname: string, digest: string) {
  if (sha(await fs.readFile(pathname)) !== digest) throw Error('Tệp không khớp. Hãy xác minh dữ liệu bằng launcher gốc.');
}
async function stat(p: string) {
  const st = await fs.lstat(p).catch(e => { if (e.code !== 'ENOENT') throw e; });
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
async function ensureClosed() {
  const { stdout } = await promisify(execFile)(path.join(process.env.SystemRoot || 'C:\\Windows','System32','tasklist.exe'), ['/FO','CSV','/NH'], { windowsHide: true, maxBuffer: 4194304 });
  if (/^"PathOfExile[^"]*\.exe"/im.test(stdout)) throw Error('Hãy thoát Path of Exile 2 trước khi cài hoặc gỡ.');
}
function rebuild(src: Buffer, patch: Buffer) {
  if (sha(patch) !== delta) throw Error('Gói tải không đúng checksum.');
  const result = Buffer.alloc(143382025);
  let at=0;
  for(let i=0;i<patch.length;) {
    const pos=patch.readInt32LE(i), size=patch.readInt32LE(i+4); i+=8;
    const input=pos===-1?patch:src, start=pos===-1?i:pos;
    if(start<0 || size<=0 || start+size>input.length || at+size>result.length) throw Error('Gói dữ liệu lỗi.');
    input.copy(result,at,start,start+size);
    at+=size;
    if (pos===-1) i+=size;
  }
  if(at!==result.length || sha(result)!==patched) throw Error('Không tạo được bản dịch đúng phiên bản.');
  return result;
}
export type PatchAction = 'inspect'|'install'|'remove';
let busy=false;
export async function managePatch(
  dir:string,
  action:PatchAction,
  load:()=>Promise<Buffer>,
  closed=ensureClosed,
  onProgress?: (progress: Poe2PatchProgress) => void,
) {
  if (busy) throw Error('Đang xử lý một bản dịch.');
  busy=true;
  try {
    const root=path.join(dir,'Bundles2'), mods=path.join(root,'LibGGPK3');
    const index=path.join(root,'_.index.bin'), backup=path.join(root,'_.index.GameVault-27404403.bak'), vi=path.join(mods,'0.bundle.bin');
    // Executable names identify candidates only. The exact index digest gates all platforms.
    const candidates = (await fs.readdir(dir)).filter(name => /^PathOfExile(?:_x64)?(?:Steam|Epic|EGS)?[.]exe$/i.test(name));
    const epic = (await stat(path.join(dir,'.egstore')))?.isDirectory();
    if (epic) candidates.push(...(await fs.readdir(dir)).filter(name => /^PathOfExile[^/]*[.]exe$/i.test(name)));
    const hasClient = (await Promise.all(candidates.map(name => stat(path.join(dir,name))))).some(file => file?.isFile());
    if (!hasClient || !(await stat(root))?.isDirectory() || !(await stat(index))?.isFile())
      throw Error('Chọn thư mục Path of Exile 2 chứa file chạy game và thư mục Bundles2.');

    const modFolder=await stat(mods), hasBackup=await stat(backup), hasVi=await stat(vi);
    const modEntries = modFolder ? await fs.readdir(mods) : [];
    const hasForeignMods = modEntries.some((entry) => entry !== '0.bundle.bin');
    const src=await fs.readFile(index), hash=sha(src);
    const installed=hash===patched;

    let recoverableIncomplete = false;
    if (!installed && hash === original && !hasForeignMods && (hasBackup || hasVi)) {
      const backupMatchesOriginal = hasBackup
        ? sha(await fs.readFile(backup)) === original
        : false;
      const knownBundle = !hasVi || sha(await fs.readFile(vi)) === bundle;
      if (knownBundle && (!hasBackup || backupMatchesOriginal)) {
        recoverableIncomplete = true;
      }
    }

    if(installed) {
      if(!hasBackup) throw Error('Đã có bản Việt hóa cài ngoài GameVault. Không ghi đè vì thiếu bản sao gốc.');
      await check(backup,original); await check(vi,bundle);
    } else if(hash!==original || hasForeignMods || ((hasBackup || hasVi) && !recoverableIncomplete)) {
      throw Error('Dữ liệu game không khớp bản hỗ trợ hoặc đã có mod khác. Không ghi đè.');
    }
    if(action==='inspect') return installed;
    if((installed?'remove':'install')!==action) throw Error('Trạng thái đã thay đổi. Hãy chọn lại thư mục.');
    await closed();
    if(installed) {
      await fs.rename(backup,index);
      await fs.unlink(vi);
      return false;
    }
    await cleanupStaleTempFiles(root);
    await ensureFreeSpace(root);
    if (recoverableIncomplete) {
      if (hasVi) await fs.rm(vi, { force: true });
      if (hasBackup) await fs.rm(backup, { force: true });
    }
    const payload=await load();
    const data=payload.subarray(63884991);
    if(sha(data)!==bundle) throw Error('Dữ liệu Việt hóa tải về không đầy đủ.');
    onProgress?.({ stage: 'patching', loaded: PAYLOAD_SIZE, total: PAYLOAD_SIZE, percent: 100 });
    const next=rebuild(src,payload.subarray(0,63884991));
    await closed();
    await check(index,original);
    const temp=path.join(root,`${TEMP_PREFIX}${randomUUID()}.tmp`);
    let madeBackup=false, madeVi=false;
    try {
      await fs.mkdir(mods,{recursive:true});
      await fs.writeFile(temp,next,{flag:'wx'});
      await check(temp,patched);
      await fs.copyFile(index,backup,fs.constants.COPYFILE_EXCL); madeBackup=true;
      await check(backup,original);
      const file=await fs.open(vi,'wx'); madeVi=true;
      try { await file.writeFile(data); } finally { await file.close(); }
      await check(vi,bundle);
      await check(index,original);
      await fs.rename(temp,index);
      return true;
    } catch(e) {
      if(madeVi) await fs.unlink(vi).catch(()=>{});
      if(madeBackup) await fs.unlink(backup).catch(()=>{});
      throw e;
    } finally { await fs.rm(temp,{force:true}); }
  } finally { busy=false; }
}
