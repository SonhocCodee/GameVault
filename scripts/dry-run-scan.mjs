import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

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

const accountsDir = path.join(appDataDir, 'accounts');
if (fs.existsSync(accountsDir)) {
  const dbFiles = fs.readdirSync(accountsDir).filter((f) => f.endsWith('.db'));
  for (const f of dbFiles) {
    const srcDb = path.join(accountsDir, f);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gv-dryrun-'));
    const tmpDbPath = path.join(tmpDir, f);
    fs.copyFileSync(srcDb, tmpDbPath);
    const db = new DatabaseSync(tmpDbPath);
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
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
} else {
  console.log('\n(No existing account DB found in %APPDATA%\\game-vault\\accounts)');
}
