import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_PATCH_REPO = 'SonhocCodee/VietHoa';
const DEFAULT_APP_URL = 'https://github.com/SonhocCodee/GameVault/actions';

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex').toUpperCase();
}

export function parseArgs(argv) {
  const opts = {
    patch: null,
    repo: DEFAULT_PATCH_REPO,
    skipPatch: false,
    skipChecks: false,
    noMain: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--patch-only') {
      opts.patchOnly = true;
    } else if (arg === '--skip-patch') {
      opts.skipPatch = true;
    } else if (arg === '--skip-checks') {
      opts.skipChecks = true;
    } else if (arg === '--no-main') {
      opts.noMain = true;
    } else if (arg === '--patch') {
      const next = argv[++i];
      if (!next || next.startsWith('--')) {
        throw new Error('Thieu duong dan cho co --patch.');
      }
      opts.patch = next;
    } else if (arg.startsWith('--patch=')) {
      const val = arg.slice('--patch='.length);
      if (!val) throw new Error('Thieu duong dan cho co --patch=.');
      opts.patch = val;
    } else if (arg === '--repo') {
      const next = argv[++i];
      if (!next || next.startsWith('--')) {
        throw new Error('Thieu ten repo cho co --repo.');
      }
      opts.repo = next;
    } else if (arg.startsWith('--repo=')) {
      const val = arg.slice('--repo='.length);
      if (!val) throw new Error('Thieu ten repo cho co --repo=.');
      opts.repo = val;
    } else {
      throw new Error(`Co khong hop le: ${arg}`);
    }
  }

  return opts;
}

function extractBalancedBlock(source, anchorIndex) {
  const openIdx = source.indexOf('{', anchorIndex);
  if (openIdx === -1) throw new Error('Khong tim thay khoi du lieu.');
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(openIdx, i + 1);
      }
    }
  }
  throw new Error('Khoi du lieu khong dong ngoac.');
}

function parseTranslationSpecs(source) {
  const anchor = source.indexOf('POE2_SPECS');
  if (anchor === -1) throw new Error('Khong tim thay POE2_SPECS trong worker/src/translation.ts.');
  const eqIdx = source.indexOf('=', anchor);
  const block = extractBalancedBlock(source, eqIdx);

  const entryRe = /(\w+)\s*:\s*\{([^{}]+)\}/g;
  const specs = [];
  let match;
  while ((match = entryRe.exec(block)) !== null) {
    const body = match[2];
    const strField = (name) => {
      const m = body.match(new RegExp(`${name}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`));
      return m ? m[1] : null;
    };
    const numField = (name) => {
      const m = body.match(new RegExp(`${name}\\s*:\\s*(\\d+)`));
      return m ? Number(m[1]) : NaN;
    };
    const version = strField('version') || match[1];
    const tag = strField('tag');
    const assetName = strField('assetName');
    const expectedSize = numField('expectedSize');
    const build = strField('build');
    if (!version || !tag || !assetName || !Number.isInteger(expectedSize) || expectedSize <= 0 || !build) {
      throw new Error(`POE2_SPECS entry '${match[1]}' thieu truong bat buoc.`);
    }
    const delta = strField('delta');
    const bundle = strField('bundle');
    const deltaSize = numField('deltaSize');
    if (![delta, bundle, strField('original'), strField('patched')].every(h => /^[A-F0-9]{64}$/.test(h)) ||
        !(deltaSize > 0 && deltaSize < expectedSize)) throw Error('Invalid Worker patch metadata');
    specs.push({ version, tag, assetName, expectedSize, build, delta, bundle, deltaSize, payloadSize: expectedSize });
  }
  if (specs.length === 0) throw new Error('POE2_SPECS khong co entry nao.');
  return specs;
}

function parsePoe2PatchVersions(source) {
  const anchor = source.indexOf('POE2_VERSIONS');
  if (anchor === -1) throw new Error('Khong tim thay POE2_VERSIONS trong src/main/poe2-patch.ts.');
  const openArr = source.indexOf('[', anchor);
  const closeArr = source.indexOf('];', openArr);
  if (openArr === -1 || closeArr === -1) throw new Error('Khong doc duoc mang POE2_VERSIONS.');
  const arrText = source.slice(openArr, closeArr + 1);

  const objRe = /\{([^{}]+)\}/g;
  const versions = [];
  let match;
  while ((match = objRe.exec(arrText)) !== null) {
    const body = match[1];
    const strField = (name) => {
      const m = body.match(new RegExp(`${name}\\s*:\\s*['"\`]([^'"\`]+)['"\`]`));
      return m ? m[1] : null;
    };
    const numField = (name) => {
      const m = body.match(new RegExp(`${name}\\s*:\\s*(\\d+)`));
      return m ? Number(m[1]) : NaN;
    };
    const id = strField('id');
    const patched = strField('patched');
    const patchedSize = numField('patchedSize');
    const bundle = strField('bundle');
    const delta = strField('delta');
    const deltaSize = numField('deltaSize');
    const payloadSize = numField('payloadSize');
    if (
      !id ||
      !patched ||
      !bundle ||
      !delta ||
      !Number.isInteger(patchedSize) ||
      !Number.isInteger(deltaSize) ||
      !Number.isInteger(payloadSize)
    ) {
      throw new Error('Mot entry trong POE2_VERSIONS bi thieu truong.');
    }
    versions.push({ id, patched, patchedSize, bundle, delta, deltaSize, payloadSize });
  }
  if (versions.length === 0) throw new Error('POE2_VERSIONS rong.');
  return versions;
}

export function parseLatestPoe2Spec(repoRoot) {
  const translationPath = path.join(repoRoot, 'worker', 'src', 'translation.ts');
  const patcherPath = path.join(repoRoot, 'src', 'main', 'poe2-patch.ts');
  const translationSrc = fs.readFileSync(translationPath, 'utf8');
  const patcherSrc = fs.readFileSync(patcherPath, 'utf8');

  const specs = parseTranslationSpecs(translationSrc);
  const latestSpec = specs[specs.length - 1];
  const versions = parsePoe2PatchVersions(patcherSrc);
  const matchingVersion = versions.find((v) => v.id === latestSpec.version);
  // New game builds can be shipped by the Worker alone.
  if (!matchingVersion) return latestSpec;
  if (['payloadSize', 'bundle', 'delta', 'deltaSize'].some(key => latestSpec[key] !== matchingVersion[key])) {
    throw Error('Worker and embedded patch metadata disagree');
  }

  return {
    ...latestSpec,
    ...matchingVersion,
  };
}

export function verifyPatchPayload(buf, spec) {
  if (!Buffer.isBuffer(buf)) {
    throw new Error('Du lieu payload khong phai Buffer.');
  }
  if (buf.length !== spec.payloadSize) {
    throw new Error(`Sai dung luong payload: nhan ${buf.length} B, ky vong ${spec.payloadSize} B.`);
  }
  const deltaSlice = buf.subarray(0, spec.deltaSize);
  const bundleSlice = buf.subarray(spec.deltaSize);
  const deltaSha = sha256Hex(deltaSlice);
  if (deltaSha !== spec.delta) {
    throw new Error(`Sai SHA-256 delta: ${deltaSha} !== ${spec.delta}`);
  }
  const bundleSha = sha256Hex(bundleSlice);
  if (bundleSha !== spec.bundle) {
    throw new Error(`Sai SHA-256 bundle: ${bundleSha} !== ${spec.bundle}`);
  }
  return {
    bytes: buf.length,
    payloadSha: sha256Hex(buf),
    deltaSha,
    bundleSha,
  };
}

export function resolveGitHubToken() {
  const envToken = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (envToken) return envToken;

  let out = '';
  try {
    out = execFileSync('git', ['credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n',
      encoding: 'utf8',
    });
  } catch (err) {
    throw new Error(`Khong lay duoc GitHub credential tu git: ${err.message}`);
  }
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('password=')) {
      const token = line.slice('password='.length).trim();
      if (token) return token;
    }
  }
  throw new Error('Khong tim thay GH_TOKEN/GITHUB_TOKEN hay mat khau trong git credential manager.');
}

async function extractPatchFromZip(zipPath, assetName, tempDir) {
  const outPath = path.join(tempDir, assetName);
  if (process.platform === 'win32') {
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$zip = [System.IO.Compression.ZipFile]::OpenRead($env:GV_ZIP_PATH)',
      'try {',
      '  $entry = $zip.Entries | Where-Object { $_.Name -eq $env:GV_ASSET_NAME } | Select-Object -First 1',
      '  if (-not $entry) { throw "Khong tim thay file $($env:GV_ASSET_NAME) trong ZIP." }',
      '  [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $env:GV_OUT_PATH, $true)',
      '} finally {',
      '  $zip.Dispose()',
      '}',
    ].join('; ');
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      env: {
        ...process.env,
        GV_ZIP_PATH: zipPath,
        GV_ASSET_NAME: assetName,
        GV_OUT_PATH: outPath,
      },
      stdio: 'pipe',
    });
    return fsp.readFile(outPath);
  }

  const res = spawnSync('unzip', ['-p', zipPath, assetName], { maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0 || !res.stdout?.length) {
    throw new Error(`Khong giai nen duoc ${assetName} tu ZIP.`);
  }
  return Buffer.from(res.stdout);
}

async function loadAndVerifyPatchFile(patchPath, spec) {
  const resolved = path.resolve(patchPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Khong tim thay file --patch: ${resolved}`);
  }

  let buf;
  if (resolved.toLowerCase().endsWith('.zip')) {
    const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'gv-release-patch-'));
    try {
      buf = await extractPatchFromZip(resolved, spec.assetName, tempDir);
    } finally {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  } else {
    buf = await fsp.readFile(resolved);
  }

  const verified = verifyPatchPayload(buf, spec);
  return { buf, verified };
}

function githubHeaders(token, extra = {}) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'GameVault-Release-Script',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
}

async function ensurePatchReleaseAsset({ patchRepo, spec, patchPath, token, dryRun }) {
  const tagUrl = `https://api.github.com/repos/${patchRepo}/releases/tags/${encodeURIComponent(spec.tag)}`;
  const res = await fetch(tagUrl, { headers: githubHeaders(token) });

  let release = null;
  if (res.status === 200) {
    release = await res.json();
    const existingAsset = (release.assets || []).find((a) => a.name === spec.assetName);
    if (existingAsset) {
      if (existingAsset.size === spec.expectedSize) {
        console.log(
          `[patch] ${patchRepo}@${spec.tag} da co san asset ${spec.assetName} (${spec.expectedSize} B) -> bo qua upload.`,
        );
        return;
      }
      throw new Error(
        `Asset ${spec.assetName} tren ${patchRepo}@${spec.tag} co dung luong ${existingAsset.size} B, khac ky vong ${spec.expectedSize} B.`,
      );
    }
  } else if (res.status !== 404) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Kiem tra release ${patchRepo}@${spec.tag} that bai (${res.status}): ${errText.slice(0, 200)}`);
  }

  if (!patchPath) {
    throw new Error(
      `Chua co asset ${spec.assetName} tren ${patchRepo}@${spec.tag}. Hay truyen --patch <duong-dan.bin|.zip> hoac --skip-patch.`,
    );
  }

  const { buf, verified } = await loadAndVerifyPatchFile(patchPath, spec);
  console.log(
    `[patch] Da xac minh ${spec.assetName}: ${verified.bytes} B (payload SHA-256 ${verified.payloadSha}).`,
  );

  if (dryRun) {
    console.log(
      `[dry-run] Se ${release ? 'dung release hien co' : `tao release ${spec.tag}`} tren ${patchRepo} va upload ${spec.assetName} (${verified.bytes} B).`,
    );
    return;
  }

  if (!release) {
    const createRes = await fetch(`https://api.github.com/repos/${patchRepo}/releases`, {
      method: 'POST',
      headers: githubHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        tag_name: spec.tag,
        name: spec.tag,
        draft: false,
        prerelease: false,
      }),
    });
    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => '');
      throw new Error(`Tao release ${spec.tag} that bai (${createRes.status}): ${errText.slice(0, 200)}`);
    }
    release = await createRes.json();
    console.log(`[patch] Da tao release ${spec.tag} tren ${patchRepo}.`);
  }

  const uploadBase = String(release.upload_url || '').replace(/\{[^}]*\}/g, '');
  if (!uploadBase) {
    throw new Error('GitHub API khong tra ve upload_url hop le.');
  }
  const uploadUrl = `${uploadBase}?name=${encodeURIComponent(spec.assetName)}`;
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: githubHeaders(token, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(buf.length),
    }),
    body: buf,
  });
  if (uploadRes.status !== 201) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`Upload ${spec.assetName} that bai (${uploadRes.status}): ${errText.slice(0, 200)}`);
  }
  const uploaded = await uploadRes.json();
  if (uploaded.size !== spec.expectedSize) {
    throw new Error(`Dung luong sau upload khong khop (${uploaded.size} !== ${spec.expectedSize}).`);
  }
  console.log(`[patch] Da upload ${spec.assetName} (${uploaded.size} B) len ${patchRepo}@${spec.tag}.`);
}

function runGit(repoRoot, args, options = {}) {
  return execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    ...options,
  }).trim();
}

function runNpmBin(repoRoot, cmd, args) {
  const res = spawnSync(cmd, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    throw new Error(`Lenh that bai: ${cmd} ${args.join(' ')}`);
  }
}

function printHelp() {
  console.log(`GameVault Unified Release Script

Usage:
  npm run release [-- [options]]

Options:
  --patch <path>   File .bin hoac .zip chua asset PoE2 moi nhat
  --repo <o/r>     Repo GitHub Release rieng cho ban Viet hoa (mac dinh: ${DEFAULT_PATCH_REPO})
  --skip-patch     Bo qua buoc kiem tra/upload Viet hoa
  --patch-only     Upload patch asset only, without publishing the desktop app
  --skip-checks    Bo qua npx tsc truoc khi push
  --no-main        Khong tu dong fast-forward nhanh main tu dev
  --dry-run        Kiem tra toan bo ma khong upload, khong tao release, khong git push
  --help, -h       Hien thi huong dan nay
`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, '..');

  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const version = String(pkg.version || '').trim();
  if (!version) throw new Error('Khong doc duoc version trong package.json.');
  const tag = `v${version}`;

  console.log(`[release] Chuan bi phat hanh GameVault ${tag}${opts.dryRun ? ' (DRY-RUN)' : ''}...`);

  // 1. Check .bin files in repo
  const trackedBins = runGit(repoRoot, ['ls-files', '*.bin']);
  if (trackedBins) {
    throw new Error(`Phat hien file .bin duoc track trong repo:\n${trackedBins}`);
  }
  const statusAll = runGit(repoRoot, ['status', '--porcelain']);
  const statusBins = statusAll
    .split(/\r?\n/)
    .filter((line) => line.trim().toLowerCase().endsWith('.bin'));
  if (statusBins.length > 0) {
    throw new Error(`Phat hien file .bin trong working tree:\n${statusBins.join('\n')}`);
  }

  // 2. Patch release check / upload
  if (!opts.skipPatch) {
    const spec = parseLatestPoe2Spec(repoRoot);
    const token = resolveGitHubToken();
    await ensurePatchReleaseAsset({
      patchRepo: opts.repo,
      spec,
      patchPath: opts.patch,
      token,
      dryRun: opts.dryRun,
    });
  } else {
    console.log('[patch] Bo qua buoc Viet hoa theo co --skip-patch.');
  }

  if (opts.patchOnly) return;

  // 3. Git working tree, PUSH_LOG, and tag checks
  const trackedDirty = runGit(repoRoot, ['status', '--porcelain', '--untracked-files=no']);
  if (trackedDirty) {
    const msg = `Co thay doi tracked chua commit:\n${trackedDirty}`;
    if (opts.dryRun) {
      console.warn(`[dry-run] Canh bao: ${msg}`);
    } else {
      throw new Error(`${msg}\nHay commit (va cap nhat PUSH_LOG.md) truoc khi chay release.`);
    }
  }

  const pushLog = fs.readFileSync(path.join(repoRoot, 'PUSH_LOG.md'), 'utf8');
  if (!pushLog.includes(tag)) {
    const msg = `PUSH_LOG.md chua co muc ghi nhan phien ban ${tag}.`;
    if (opts.dryRun) {
      console.warn(`[dry-run] Canh bao: ${msg}`);
    } else {
      throw new Error(msg);
    }
  }

  const localTagExists = spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], {
    cwd: repoRoot,
    stdio: 'ignore',
  }).status === 0;
  if (localTagExists) {
    const msg = `Tag ${tag} da ton tai o local.`;
    if (opts.dryRun) console.warn(`[dry-run] Canh bao: ${msg}`);
    else throw new Error(msg);
  }

  const remoteTagOut = runGit(repoRoot, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]);
  if (remoteTagOut) {
    const msg = `Tag ${tag} da ton tai tren origin.`;
    if (opts.dryRun) console.warn(`[dry-run] Canh bao: ${msg}`);
    else throw new Error(msg);
  }

  const branch = runGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branch || branch === 'HEAD') {
    throw new Error('Khong the phat hanh tu detached HEAD.');
  }

  // 4. Local typechecks
  if (!opts.skipChecks && !opts.dryRun) {
    console.log('[check] Dang chay tsc cho Electron & Worker...');
    runNpmBin(repoRoot, 'npx', ['tsc', '--noEmit']);
    runNpmBin(repoRoot, 'npx', ['tsc', '--noEmit', '-p', 'worker/tsconfig.json']);
  }

  // 5. Push branch, fast-forward main, create & push tag
  if (opts.dryRun) {
    console.log(
      `[dry-run] Se push nhanh '${branch}'${!opts.noMain && branch === 'dev' ? ', cap nhat main' : ''}, tao tag '${tag}' va push len origin.`,
    );
    console.log(`[dry-run] Sau khi push tag, GitHub Actions se tu dong deploy Worker, kiem API, build va phat hanh app tai: ${DEFAULT_APP_URL}`);
    return;
  }

  console.log(`[git] Dang push nhanh '${branch}' len origin...`);
  execFileSync('git', ['push', 'origin', branch], { cwd: repoRoot, stdio: 'inherit' });

  if (!opts.noMain && branch === 'dev') {
    console.log('[git] Dang cap nhat nhanh main (fast-forward)...');
    execFileSync('git', ['push', 'origin', 'HEAD:main'], { cwd: repoRoot, stdio: 'inherit' });
  }

  console.log(`[git] Dang tao va push tag ${tag}...`);
  execFileSync('git', ['tag', '-a', tag, '-m', `Release ${tag}`], { cwd: repoRoot, stdio: 'inherit' });
  execFileSync('git', ['push', 'origin', tag], { cwd: repoRoot, stdio: 'inherit' });

  console.log(`[done] Da kich hoat phat hanh ${tag}. Theo doi GitHub Actions (deploy Worker -> verify API -> build app):`);
  console.log(`       ${DEFAULT_APP_URL}`);
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  main().catch((err) => {
    console.error(`[release] LOI: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
