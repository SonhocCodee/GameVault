import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const GAMEVAULT_DB_RE = /^gamevault\.db$/i;
const GAMEVAULT_ACCOUNT_DB_RE = /^gamevault\.account\.[a-z0-9_-]+\.db$/i;

export function discoverGameVaultDbFiles(dir) {
  if (!dir || !fs.existsSync(dir)) {
    return [];
  }

  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const matched = [];
  for (const entry of entries) {
    const name = entry.name;
    if (!GAMEVAULT_DB_RE.test(name) && !GAMEVAULT_ACCOUNT_DB_RE.test(name)) {
      continue;
    }
    try {
      const fullPath = path.join(dir, name);
      if (entry.isFile() || (entry.isSymbolicLink() && fs.statSync(fullPath).isFile())) {
        matched.push(name);
      }
    } catch {
      // Ignore unreadable entries
    }
  }

  matched.sort((a, b) => {
    const aPrimary = GAMEVAULT_DB_RE.test(a) ? 0 : 1;
    const bPrimary = GAMEVAULT_DB_RE.test(b) ? 0 : 1;
    if (aPrimary !== bPrimary) {
      return aPrimary - bPrimary;
    }
    return a < b ? -1 : a > b ? 1 : 0;
  });

  return matched;
}

export function copyDbWithSidecars(srcDbPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const destDbPath = path.join(destDir, path.basename(srcDbPath));
  fs.copyFileSync(srcDbPath, destDbPath);

  for (const suffix of ['-wal', '-shm']) {
    const srcSidecar = `${srcDbPath}${suffix}`;
    if (fs.existsSync(srcSidecar)) {
      fs.copyFileSync(srcSidecar, `${destDbPath}${suffix}`);
    }
  }

  return destDbPath;
}

async function main() {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const scannerMod = await import(pathToFileURL(path.join(rootDir, 'src', 'main', 'local-game-scanner.ts')).href);
  const discordMod = await import(pathToFileURL(path.join(rootDir, 'src', 'main', 'discord-detectable.ts')).href);

  const {
    scanSaveFolderGames,
    scanWindowsGameConfigStore,
    scanSteamGames,
    scanEpicGames,
    scanGogGames,
    scanRiotGames,
    scanXboxGames,
    scanAmdInstalledGames,
    mergeScannedCandidates,
    previewLocalGames,
  } = scannerMod;

  const {
    configureDiscordDetectable,
    loadDiscordDetectableCacheFromDisk,
    syncDiscordDetectableCache,
    getDiscordDetectableStats,
  } = discordMod;

  const appDataDir = path.join(process.env.APPDATA || '', 'game-vault');
  const discordCache = path.join(appDataDir, 'discord-detectable-cache.json');
  if (fs.existsSync(discordCache)) {
    configureDiscordDetectable({ cachePath: discordCache });
    loadDiscordDetectableCacheFromDisk();
  } else {
    const tmpCache = path.join(os.tmpdir(), 'gv-dryrun-discord-cache.json');
    configureDiscordDetectable({ cachePath: tmpCache });
    await syncDiscordDetectableCache({ timeoutMs: 5000 }).catch(() => false);
  }

  const stats = getDiscordDetectableStats();
  const [steam, win, saves] = await Promise.all([
    scanSteamGames(),
    scanWindowsGameConfigStore(),
    scanSaveFolderGames(),
  ]);
  const epic = scanEpicGames();
  const gog = scanGogGames();
  const riot = scanRiotGames();
  const xbox = scanXboxGames();
  const amd = scanAmdInstalledGames();
  const merged = mergeScannedCandidates([...steam, ...epic, ...gog, ...riot, ...xbox, ...amd, ...win, ...saves]);

  console.log('=== GameVault Read-Only Scan Dry-Run ===');
  console.log('Discord detectable rules:', stats.ruleCount);
  console.log(
    `Sources -> Steam: ${steam.length} | Epic: ${epic.length} | GOG: ${gog.length} | Riot: ${riot.length} | Xbox: ${xbox.length} | AMD: ${amd.length} | Windows: ${win.length} | Saves: ${saves.length} | Merged: ${merged.length}`
  );

  console.log('\n--- Detected from Save Folders ---');
  if (saves.length === 0) {
    console.log('  (none)');
  } else {
    for (const s of saves) {
      console.log(`  - ${s.title} | steamId=${s.steamId ?? '-'} | mins=${s.playtimeMinutes} | savePath=${s.savePath}`);
    }
  }

  console.log('\n--- Merged Candidates ---');
  for (const m of merged) {
    console.log(`  - ${m.title} | sources=[${m.sources.join(',')}] | uninstalled=${Boolean(m.uninstalled)} | mins=${m.playtimeMinutes}`);
  }

  const dbFiles = discoverGameVaultDbFiles(appDataDir);
  if (dbFiles.length === 0) {
    console.log('\n(No existing GameVault DB found in %APPDATA%\\game-vault)');
    return;
  }

  for (const f of dbFiles) {
    const srcDb = path.join(appDataDir, f);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-dryrun-'));
    let db = null;
    try {
      const tmpDbPath = copyDbWithSidecars(srcDb, tmpDir);
      db = new DatabaseSync(tmpDbPath);
      const hasGamesTable = Boolean(
        db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'games'").get()
      );
      if (!hasGamesTable) {
        console.log(`\n--- Preview vs DB copy (${f}, skipped: no games table) ---`);
        continue;
      }

      const hasAppSettingsTable = Boolean(
        db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_settings'").get()
      );
      if (!hasAppSettingsTable) {
        console.log(`\n--- Preview vs DB copy (${f}, skipped: no app_settings table) ---`);
        continue;
      }

      try {
        const existingCount = db.prepare('SELECT COUNT(*) AS c FROM games').get().c;
        const prev = await previewLocalGames({ targetDb: db, enrichCovers: false });
        console.log(`\n--- Preview vs DB copy (${f}, existingGames=${existingCount}) ---`);
        console.log(
          `  detected=${prev.detectedCount} | matchedExisting=${prev.existingMatchedCount} | skippedDeleted=${prev.skippedDeletedCount} | wouldShowInReview=${prev.candidates.length}`
        );
        for (const c of prev.candidates) {
          console.log(`    + [NEW] ${c.title} | sources=[${c.sources.join(',')}] | uninstalled=${Boolean(c.uninstalled)} | mins=${c.playtimeMinutes}`);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.log(`\n--- Preview vs DB copy (${f}, skipped: ${message}) ---`);
      }
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore close errors during cleanup
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

const isMain = Boolean(
  process.argv[1] &&
    path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
);
if (isMain) {
  await main();
}
