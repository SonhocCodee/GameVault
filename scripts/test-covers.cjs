// Read-only live catalog smoke test. All game records live in an in-memory DB.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gamevault-covers-'));
  try {
    const { spawnSync } = require('node:child_process');
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawnSync(require('electron'), [__filename, dir], { env, stdio: 'inherit', timeout: 60000 });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const temp = process.argv[2];
app.setPath('userData', temp);
app.disableHardwareAcceleration();

function bundle(name, contents, platform) {
  const outfile = path.join(temp, name);
  const result = buildSync({
    write: false,
    stdin: { contents, resolveDir: root, loader: 'tsx' }, outfile, bundle: true,
    platform, external: ['electron', 'koffi'], target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"BASE_URL":"/"}' },
  });
  fs.writeFileSync(outfile, result.outputFiles[0].contents);
  return outfile;
}

async function run() {
  const api = require(bundle('backend.cjs', `
    export { initDb, createGame, getGameById } from './src/main/db.ts';
    export { configureCloudDb } from './src/main/cloud-db.ts';
    export { configureAuth } from './src/main/auth.ts';
    export { recoverGameCard } from './src/main/covers.ts';
  `, 'node'));
  const { workerApiUrl } = require('../cloud-config.json');
  api.configureAuth({ userDataDir: temp });
  api.configureCloudDb({ workerApiUrl, userDataDir: temp });
  api.initDb(':memory:');
  const games = [
    api.createGame({ title: 'NARAKA: BLADEPOINT', steam_id: 1203220 }),
    api.createGame({ title: 'Nioh: Complete Edition', steam_id: 485510 }),
  ];
  const preload = bundle('preload.cjs', "import './src/preload/preload.ts'", 'node');
  bundle('cards.js', `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { GameCard } from './src/renderer/components/GameCard.tsx';
    const root = createRoot(document.querySelector('main'));
    const games = ${JSON.stringify(games)};
    function render() {
      root.render(games.map(game => <GameCard key={game.id} game={game} onSelect={() => {}} />));
    }
    window.electronAPI.onGameUpdated(game => {
      games[games.findIndex(g => g.id === game.id)] = game;
      render();
    });
    render();
  `, 'browser');
  const page = path.join(temp, 'index.html');
  fs.writeFileSync(page, '<style>main{display:flex}img{width:190px}</style><main></main><script src="cards.js"></script>');
  const win = new BrowserWindow({ show: false, webPreferences: { preload, backgroundThrottling: false } });
  win.webContents.on('console-message', details => {
    if (details.level === 'error') console.error(details.message);
  });
  let blocked = 0;
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['https://shared.fastly.steamstatic.com/*'] }, (req, done) => {
    const cancel = req.url.includes('/1203220/');
    if (cancel) blocked++;
    done({ cancel });
  });
  ipcMain.handle('covers:recover', async (event, id, failedUrl) => {
    const game = await api.recoverGameCard(id, failedUrl);
    if (game) event.sender.send('game:updated', game);
  });
  await win.loadFile(page);
  for (let i = 0; i < 100; i++) {
    const images = await win.webContents.executeJavaScript(`Array.from(document.images, img =>
      ({ name: img.alt, host: new URL(img.src).hostname, width: img.naturalWidth, height: img.naturalHeight }))`);
    if (games.every(g => api.getGameById(g.id).cover_url &&
      images.some(img => img.name === g.title && img.width > 100 && img.height > 100))) {
      console.table(images);
      console.log('PASS: both covers loaded automatically. Simulated Fastly failures:', blocked);
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Cover timeout: ' + JSON.stringify(games.map(g => [g.title, api.getGameById(g.id).cover_url])));
}

app.whenReady().then(run).then(() => app.exit(0), err => {
  console.error(err);
  app.exit(1);
});
