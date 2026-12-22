import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {
  configureDrive,
  uploadMediaToDrive,
  downloadMediaFromDrive,
  getDriveMediaStats,
  listDriveMediaGames,
  cancelDriveMediaSync,
  getDriveGameMedia,
  downloadSingleDriveFile,
  deleteDriveMediaFile,
  deleteMediaFiles,
  listDesktopMediaFolders,
  copyFileAsync,
  openDriveDesktopGameFolder,
  isValidDriveFileId,
  isAllowedGoogleThumbUrl,
} from '../src/main/drive.ts';
import { deleteLocalMediaFile, setMediaBaseDir, getGameMedia } from '../src/main/media.ts';
import { handleDriveProtocolRequest } from '../src/main/protocol.ts';
import { configureAuth, persistSession, clearSession } from '../src/main/auth.ts';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `gamevault-drive-media-${prefix}-`));
}

// In-memory Google Drive mock server
function createMockDriveFetch() {
  let nextId = 1;
  // Map of fileId -> { id, name, mimeType, parents: string[], content: Buffer, modifiedTime?, thumbnailLink?, webViewLink? }
  const files = new Map();
  let mockPageLimit = 0; // 0 = no artificial pagination; > 0 splits listFolder responses
  const patchOverrideStatus = new Map();

  return {
    files,
    patchOverrideStatus,
    setPageLimit(limit) {
      mockPageLimit = limit;
    },
    async fetch(urlStr, init = {}) {
      if (init.signal?.aborted) {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }

      const url = new URL(urlStr);
      const method = (init.method || 'GET').toUpperCase();

      // 0. Mock Googleusercontent thumbnail CDN
      if (url.hostname === 'lh3.googleusercontent.com') {
        return new Response(Buffer.from('fake-jpeg-thumb-bytes'), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }

      // 1. Files List / Query: GET https://www.googleapis.com/drive/v3/files
      if (url.pathname === '/drive/v3/files' && method === 'GET') {
        const q = url.searchParams.get('q') || '';
        let list = Array.from(files.values());

        if (q.includes('trashed = false')) {
          list = list.filter((f) => !f.trashed);
        }

        // Parse simple parents clause: 'parentId' in parents or 'appDataFolder' in parents
        const parentMatch = q.match(/'([^']+)' in parents/);
        if (parentMatch) {
          const parent = parentMatch[1];
          list = list.filter((f) => f.parents.includes(parent));
        }

        // Parse name match: name = 'xxx'
        const nameMatch = q.match(/name = '([^']+)'/);
        if (nameMatch) {
          const name = nameMatch[1].replace(/\\'/g, "'");
          list = list.filter((f) => f.name === name);
        }

        const formatted = list.map((f) => ({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          parents: f.parents,
          size: String(f.size ?? f.content.length),
          modifiedTime: f.modifiedTime || '2026-12-01T10:00:00.000Z',
          thumbnailLink: f.thumbnailLink || (f.mimeType !== 'application/vnd.google-apps.folder' ? `https://lh3.googleusercontent.com/mock/${f.id}=s220` : undefined),
          webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
        }));

        if (mockPageLimit > 0 && !nameMatch) {
          const offset = Number(url.searchParams.get('pageToken') || '0');
          const slice = formatted.slice(offset, offset + mockPageLimit);
          const nextOffset = offset + mockPageLimit;
          const nextPageToken = nextOffset < formatted.length ? String(nextOffset) : undefined;
          return new Response(JSON.stringify({ files: slice, nextPageToken }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response(JSON.stringify({ files: formatted }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // 2. Create Folder: POST https://www.googleapis.com/drive/v3/files
      if (url.pathname === '/drive/v3/files' && method === 'POST') {
        const body = JSON.parse(init.body);
        const id = `folder_${nextId++}`;
        const item = {
          id,
          name: body.name,
          mimeType: body.mimeType,
          parents: body.parents || [],
          content: Buffer.alloc(0),
          webViewLink: `https://drive.google.com/drive/folders/${id}`,
        };
        files.set(id, item);
        return new Response(JSON.stringify(item), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      // 3. Resumable Init / Multipart Upload
      if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
        if (url.searchParams.get('uploadType') === 'resumable') {
          const body = JSON.parse(init.body);
          const id = `resumable_${nextId++}`;
          const sessionUrl = `https://mock-drive/upload-session/${id}?name=${encodeURIComponent(body.name)}&parents=${encodeURIComponent((body.parents || []).join(','))}`;
          return new Response(null, { status: 200, headers: { Location: sessionUrl } });
        }

        const contentType = String(init.headers?.['Content-Type'] || init.headers?.['content-type'] || '');
        const boundaryMatch = contentType.match(/boundary=([^;]+)/);
        const boundary = boundaryMatch ? boundaryMatch[1] : '';

        const bodyBuffer = Buffer.isBuffer(init.body)
          ? init.body
          : Buffer.from(init.body instanceof Uint8Array ? init.body : String(init.body));

        const bodyStr = bodyBuffer.toString('utf-8');
        const jsonMatch = bodyStr.match(/\{[\s\S]*?\}/);
        const metadata = jsonMatch ? JSON.parse(jsonMatch[0]) : { name: 'unnamed', parents: [] };

        const parts = bodyStr.split(`--${boundary}`);
        let contentBuffer = Buffer.alloc(0);
        if (parts.length >= 3) {
          const filePart = parts[2];
          const headerEnd = filePart.indexOf('\r\n\r\n');
          if (headerEnd !== -1) {
            const rawContent = filePart.slice(headerEnd + 4).replace(/\r\n$/, '');
            contentBuffer = Buffer.from(rawContent, 'utf-8');
          }
        }

        const id = `file_${nextId++}`;
        const ext = path.extname(metadata.name || '').toLowerCase();
        const item = {
          id,
          name: metadata.name,
          mimeType: ext === '.mp4' ? 'video/mp4' : 'image/png',
          parents: metadata.parents || [],
          content: contentBuffer,
          size: contentBuffer.length,
          modifiedTime: '2026-12-01T10:00:00.000Z',
          thumbnailLink: `https://lh3.googleusercontent.com/mock/${id}=s220`,
          webViewLink: `https://drive.google.com/file/d/${id}/view`,
        };
        files.set(id, item);
        return new Response(JSON.stringify(item), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      // 3b. Resumable Chunk PUT
      if (url.host === 'mock-drive' && method === 'PUT') {
        const name = url.searchParams.get('name') || 'uploaded_video';
        const parents = (url.searchParams.get('parents') || '').split(',').filter(Boolean);
        const id = `file_${nextId++}`;
        files.set(id, { id, name, mimeType: 'video/mp4', parents, content: Buffer.alloc(0) });
        return new Response(JSON.stringify({ id, name }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      // 4. Get File Metadata or Download File: GET https://www.googleapis.com/drive/v3/files/:id
      const getMediaMatch = url.pathname.match(/\/drive\/v3\/files\/([^/]+)/);
      if (getMediaMatch && method === 'GET') {
        const fileId = getMediaMatch[1];
        const item = files.get(fileId);
        if (!item) {
          return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        }

        if (url.searchParams.get('alt') !== 'media') {
          return new Response(
            JSON.stringify({
              id: item.id,
              name: item.name,
              mimeType: item.mimeType,
              size: String(item.size ?? item.content.length),
              thumbnailLink: item.thumbnailLink || `https://lh3.googleusercontent.com/mock/${item.id}=s220`,
              webViewLink: item.webViewLink || `https://drive.google.com/file/d/${item.id}/view`,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        const reqHeaders = new Headers(init.headers || {});
        const rangeHeader = reqHeaders.get('range');
        if (rangeHeader && rangeHeader.startsWith('bytes=')) {
          const total = item.content.length;
          const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
          const start = parseInt(startStr, 10) || 0;
          const end = endStr ? Math.min(parseInt(endStr, 10), total - 1) : total - 1;
          const slice = item.content.subarray(start, end + 1);
          return new Response(slice, {
            status: 206,
            headers: {
              'Content-Type': item.mimeType || 'application/octet-stream',
              'Content-Range': `bytes ${start}-${end}/${total}`,
              'Content-Length': String(slice.length),
            },
          });
        }

        return new Response(item.content, {
          status: 200,
          headers: { 'Content-Type': item.mimeType || 'application/octet-stream' },
        });
      }

      // 4b. Trash/Update File: PATCH https://www.googleapis.com/drive/v3/files/:id
      const patchMatch = url.pathname.match(/\/drive\/v3\/files\/([^/]+)$/);
      if (patchMatch && method === 'PATCH') {
        const fileId = decodeURIComponent(patchMatch[1]);
        const override = patchOverrideStatus.get(fileId);
        if (override) {
          return new Response(JSON.stringify({ error: `Forced status ${override}` }), { status: override });
        }
        const item = files.get(fileId);
        if (!item) {
          return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        }
        const body = JSON.parse(init.body || '{}');
        if (typeof body.trashed === 'boolean') {
          item.trashed = body.trashed;
        }
        return new Response(JSON.stringify({ id: item.id, trashed: Boolean(item.trashed) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // 4c. Delete File: DELETE https://www.googleapis.com/drive/v3/files/:id
      if (patchMatch && method === 'DELETE') {
        const fileId = decodeURIComponent(patchMatch[1]);
        const item = files.get(fileId);
        if (!item) {
          return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
        }
        files.delete(fileId);
        return new Response(null, { status: 204 });
      }

      return new Response('Unhandled mock drive URL: ' + urlStr, { status: 404 });
    },
  };
}

describe('Google Drive Media (Screenshots) Cloud Sync Suite', () => {
  let tmpDirs = [];
  let userDataDir;
  let mockDrive;

  const newTmp = (prefix) => {
    const dir = makeTempDir(prefix);
    tmpDirs.push(dir);
    return dir;
  };

  beforeEach(() => {
    tmpDirs = [];
    userDataDir = newTmp('user-data');
    mockDrive = createMockDriveFetch();

    configureAuth({
      config: { oauthClientId: 'cid', oauthClientSecret: 'cs' },
      userDataDir,
      fetchImpl: mockDrive.fetch,
    });
    configureDrive({ fetchImpl: mockDrive.fetch });

    persistSession(
      {
        sessionToken: 'token_123',
        expiresAt: Date.now() + 3600 * 1000,
        user: { uid: 'user_1', email: 'user@test.com', displayName: 'Test Gamer', photoUrl: '' },
        google: {
          accessToken: 'mock_google_access_token',
          refreshToken: 'mock_refresh',
          expiresAt: Date.now() + 3600 * 1000,
          scope: 'drive.appdata',
        },
        updatedAt: new Date().toISOString(),
      },
      { userDataDir }
    );
  });

  afterEach(() => {
    clearSession({ userDataDir });
    configureDrive({ fetchImpl: undefined });
    for (const dir of tmpDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  });

  test('uploadMediaToDrive uploads screenshots and avoids duplicate re-uploads', async () => {
    const localMediaDir = newTmp('local-media');
    const bloodborneDir = path.join(localMediaDir, 'Bloodborne');
    fs.mkdirSync(bloodborneDir, { recursive: true });

    fs.writeFileSync(path.join(bloodborneDir, 'boss_fight.png'), 'fake-png-data-1');
    fs.writeFileSync(path.join(bloodborneDir, 'ending_scene.jpg'), 'fake-jpg-data-2');
    fs.writeFileSync(path.join(bloodborneDir, 'notes.txt'), 'ignore non-media files');

    // First upload
    const uploadRes = await uploadMediaToDrive({ localMediaBaseDir: localMediaDir });
    assert.equal(uploadRes.gamesProcessed, 1);
    assert.equal(uploadRes.filesUploaded, 2, 'Should upload 2 image files and ignore .txt');
    assert.ok(uploadRes.bytesUploaded > 0);

    // Check stats
    const stats = await getDriveMediaStats();
    assert.equal(stats.gamesCount, 1);
    assert.equal(stats.filesCount, 2);

    // Second upload: should detect existing files and skip re-uploading
    const uploadRes2 = await uploadMediaToDrive({ localMediaBaseDir: localMediaDir });
    assert.equal(uploadRes2.filesUploaded, 0, 'Should skip already-uploaded files on Drive');
  });

  test('API-only PC finds PBZ directly under GameVault alongside Media and duplicate roots', async () => {
    const source = newTmp('cloud-source');
    fs.mkdirSync(path.join(source, 'PBZ'));
    fs.writeFileSync(path.join(source, 'PBZ', 'shot.png'), 'from-drive');
    await uploadMediaToDrive({ localMediaBaseDir: source });
    const cloud = [...mockDrive.files.values()];
    const root = cloud.find(f => f.name === 'GameVault');
    const pbz = cloud.find(f => f.name === 'PBZ');
    const dest = newTmp('api-only');
    mockDrive.files.set('empty', { ...pbz, id: 'empty', name: 'Phantom Blade Zero' });
    for (const parent of [root.id, 'second']) {
      if (parent === 'second') mockDrive.files.set(parent, { ...root, id: parent });
      pbz.parents = [parent];
      assert.deepEqual((await listDriveMediaGames(dest)).map(g => g.folderName), ['PBZ']);
      const preview = await getDriveGameMedia('Phantom Blade Zero', dest);
      assert.equal(preview.folderName, 'PBZ');
      assert.equal(preview.items.length, 1);
    }
    const options = { gameTitle: 'Phantom Blade Zero', localMediaBaseDir: dest };
    assert.equal((await downloadMediaFromDrive(options)).filesDownloaded, 1);
    assert.equal(fs.readFileSync(path.join(dest, options.gameTitle, 'shot.png'), 'utf8'), 'from-drive');
    const repeat = await downloadMediaFromDrive(options);
    assert.equal(repeat.filesDownloaded, 0);
    assert.equal(repeat.gamesRestored, 1);
    assert.equal((await downloadMediaFromDrive({ ...options, gameTitle: 'Unknown' })).gamesRestored, 0);
  });

  test('single-game restore uses the configured gallery root without a path override', async () => {
    const title = 'Phantom Blade Zero';
    const source = newTmp('source');
    fs.mkdirSync(path.join(source, title));
    fs.writeFileSync(path.join(source, title, 'shot.png'), 'screenshot');
    await uploadMediaToDrive({ localMediaBaseDir: source });

    const root = newTmp('gallery');
    setMediaBaseDir(root);
    try {
      fs.mkdirSync(path.join(root, title));
      assert.equal((await getGameMedia(title)).length, 0);
      const result = await downloadMediaFromDrive({ gameTitle: title });
      assert.equal(result.localBaseDir, root);
      assert.equal(result.filesDownloaded, 1);
      assert.equal(fs.readFileSync(path.join(root, title, 'shot.png'), 'utf8'), 'screenshot');
      assert.equal((await getGameMedia(title)).length, 1);
    } finally {
      setMediaBaseDir(null);
    }
  });

  test('downloadMediaFromDrive pulls all screenshots from Drive to a fresh PC', async () => {
    // 1. First populate Drive from PC A
    const pcAMediaDir = newTmp('pc-a-media');
    const eldenDir = path.join(pcAMediaDir, 'Elden Ring');
    fs.mkdirSync(eldenDir, { recursive: true });
    fs.writeFileSync(path.join(eldenDir, 'malenia_victory.png'), 'malenia-screenshot-bytes');

    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    // 2. Now simulate PC B (New machine with fresh media directory)
    const pcBMediaDir = newTmp('pc-b-media');
    assert.equal(fs.existsSync(path.join(pcBMediaDir, 'Elden Ring')), false);

    const restoreRes = await downloadMediaFromDrive({ localMediaBaseDir: pcBMediaDir });
    assert.equal(restoreRes.gamesRestored, 1);
    assert.equal(restoreRes.filesDownloaded, 1);

    // Verify file exists on PC B
    const restoredFile = path.join(pcBMediaDir, 'Elden Ring', 'malenia_victory.png');
    assert.equal(fs.existsSync(restoredFile), true);
    assert.equal(fs.readFileSync(restoredFile, 'utf-8'), 'malenia-screenshot-bytes');
  });

  test('uploadMediaToDrive includes gameplay videos (.mp4, .mov, .mkv) alongside images', async () => {
    const localMediaDir = newTmp('video-media');
    const controlDir = path.join(localMediaDir, 'Control');
    fs.mkdirSync(controlDir, { recursive: true });

    fs.writeFileSync(path.join(controlDir, 'screenshot.png'), 'png-bytes');
    fs.writeFileSync(path.join(controlDir, 'clip_boss.mp4'), 'mp4-bytes');
    fs.writeFileSync(path.join(controlDir, 'cutscene.mov'), 'mov-bytes');
    fs.writeFileSync(path.join(controlDir, 'photo.heic'), 'heic-bytes');
    fs.writeFileSync(path.join(controlDir, 'game_save.sav'), 'ignore-sav');

    const uploadRes = await uploadMediaToDrive({ localMediaBaseDir: localMediaDir });
    assert.equal(uploadRes.gamesProcessed, 1);
    assert.equal(uploadRes.filesUploaded, 4, 'Should upload 4 media files (.png, .mp4, .mov, .heic) and ignore .sav');

    const stats = await getDriveMediaStats();
    assert.equal(stats.gamesCount, 1);
    assert.equal(stats.filesCount, 4);
  });

  test('uploadMediaToDrive handles large files via resumable chunk upload with progress reporting', async () => {
    const localMediaDir = newTmp('large-media');
    const dmcDir = path.join(localMediaDir, 'Devil May Cry 5');
    fs.mkdirSync(dmcDir, { recursive: true });

    // 10.5 MB file to trigger resumable upload (>= 10 MB threshold)
    const largeSize = 11 * 1024 * 1024;
    const largeFilePath = path.join(dmcDir, 'combo_mad.mp4');
    const fd = fs.openSync(largeFilePath, 'w');
    fs.writeSync(fd, Buffer.alloc(1024 * 1024, 'X'), 0, 1024 * 1024, 0);
    fs.ftruncateSync(fd, largeSize);
    fs.closeSync(fd);

    const progressReports = [];
    const uploadRes = await uploadMediaToDrive({
      localMediaBaseDir: localMediaDir,
      onProgress: (p) => progressReports.push(p),
    });

    assert.equal(uploadRes.gamesProcessed, 1);
    assert.equal(uploadRes.filesUploaded, 1);
    assert.ok(progressReports.length > 0, 'Should emit progress reports');
    assert.ok(progressReports.some((p) => p.currentFile === 'combo_mad.mp4'));
  });

  test('listDriveMediaGames reports per-game totals and missing local files', async () => {
    const pcAMediaDir = newTmp('pc-a-list');
    fs.mkdirSync(path.join(pcAMediaDir, 'Elden Ring'), { recursive: true });
    fs.mkdirSync(path.join(pcAMediaDir, 'Sekiro'), { recursive: true });
    fs.writeFileSync(path.join(pcAMediaDir, 'Elden Ring', 'shot1.png'), '1234567890'); // 10 bytes
    fs.writeFileSync(path.join(pcAMediaDir, 'Elden Ring', 'shot2.png'), '123456'); // 6 bytes
    fs.writeFileSync(path.join(pcAMediaDir, 'Sekiro', 'boss.png'), '12345'); // 5 bytes

    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    const pcBMediaDir = newTmp('pc-b-list');
    fs.mkdirSync(path.join(pcBMediaDir, 'Elden Ring'), { recursive: true });
    fs.writeFileSync(path.join(pcBMediaDir, 'Elden Ring', 'shot1.png'), '1234567890');

    const games = await listDriveMediaGames(pcBMediaDir);
    assert.equal(games.length, 2);

    const elden = games.find((g) => g.folderName === 'Elden Ring');
    const sekiro = games.find((g) => g.folderName === 'Sekiro');
    assert.ok(elden && sekiro);
    assert.equal(elden.filesCount, 2);
    assert.equal(elden.totalBytes, 16);
    assert.equal(elden.localFilesCount, 1);
    assert.equal(elden.missingFilesCount, 1);
    assert.equal(elden.missingBytes, 6);
    assert.ok(elden.webViewLink?.includes('drive.google.com/drive/folders/'));

    assert.equal(sekiro.filesCount, 1);
    assert.equal(sekiro.localFilesCount, 0);
    assert.equal(sekiro.missingFilesCount, 1);
    assert.equal(sekiro.missingBytes, 5);
  });

  test('downloadMediaFromDrive with gameTitles pulls ONLY selected games and supports fuzzy match', async () => {
    const pcAMediaDir = newTmp('pc-a-selective');
    fs.mkdirSync(path.join(pcAMediaDir, 'Elden Ring'), { recursive: true });
    fs.mkdirSync(path.join(pcAMediaDir, 'Final Fantasy VII Rebirth'), { recursive: true });
    fs.mkdirSync(path.join(pcAMediaDir, 'Cyberpunk 2077'), { recursive: true });
    fs.writeFileSync(path.join(pcAMediaDir, 'Elden Ring', 'er1.png'), 'er-bytes');
    fs.writeFileSync(path.join(pcAMediaDir, 'Final Fantasy VII Rebirth', 'ff7.png'), 'ff7-bytes');
    fs.writeFileSync(path.join(pcAMediaDir, 'Cyberpunk 2077', 'cp77.png'), 'cp77-bytes');

    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    const pcBMediaDir = newTmp('pc-b-selective');
    // Request Elden Ring explicitly + FF7 with colon (tests sanitized folder match)
    const res = await downloadMediaFromDrive({
      gameTitles: ['Elden Ring', 'Final Fantasy VII: Rebirth'],
      localMediaBaseDir: pcBMediaDir,
    });

    assert.equal(res.filesDownloaded, 2);
    assert.equal(fs.existsSync(path.join(pcBMediaDir, 'Elden Ring', 'er1.png')), true);
    assert.equal(fs.existsSync(path.join(pcBMediaDir, 'Final Fantasy VII Rebirth', 'ff7.png')), true);
    assert.equal(fs.existsSync(path.join(pcBMediaDir, 'Cyberpunk 2077')), false, 'Unselected game must NOT be downloaded');
  });

  test('listFolder paginates across multiple nextPageToken pages', async () => {
    const pcAMediaDir = newTmp('pc-a-paginate');
    const gameDir = path.join(pcAMediaDir, 'Hollow Knight');
    fs.mkdirSync(gameDir, { recursive: true });
    for (let i = 1; i <= 5; i++) {
      fs.writeFileSync(path.join(gameDir, `shot_${i}.png`), `img-${i}`);
    }
    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    // Force small page size to exercise nextPageToken loop
    mockDrive.setPageLimit(2);
    const games = await listDriveMediaGames(newTmp('pc-b-paginate'));
    assert.equal(games.length, 1);
    assert.equal(games[0].filesCount, 5);
  });

  test('cancelDriveMediaSync aborts active download and leaves no .part files', async () => {
    const pcAMediaDir = newTmp('pc-a-cancel');
    const gameDir = path.join(pcAMediaDir, 'Control');
    fs.mkdirSync(gameDir, { recursive: true });
    for (let i = 1; i <= 6; i++) {
      fs.writeFileSync(path.join(gameDir, `shot_${i}.png`), `data-${i}`);
    }
    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    const pcBMediaDir = newTmp('pc-b-cancel');
    let cancelledOnce = false;
    const res = await downloadMediaFromDrive({
      localMediaBaseDir: pcBMediaDir,
      onProgress: (p) => {
        if (!cancelledOnce && p.current >= 1) {
          cancelledOnce = true;
          cancelDriveMediaSync();
        }
      },
    });

    assert.equal(res.cancelled, true);
    assert.ok(res.filesDownloaded < 6, 'Should stop before downloading all files');
    const downloadedFolder = path.join(pcBMediaDir, 'Control');
    if (fs.existsSync(downloadedFolder)) {
      const leftovers = fs.readdirSync(downloadedFolder).filter((f) => f.endsWith('.part'));
      assert.equal(leftovers.length, 0, 'No .part files should remain after cancellation');
    }
  });

  test('getDriveGameMedia returns Drive preview items without downloading files to local disk', async () => {
    const pcAMediaDir = newTmp('pc-a-preview');
    const pbzDir = path.join(pcAMediaDir, 'PBZ');
    fs.mkdirSync(pbzDir, { recursive: true });
    fs.writeFileSync(path.join(pbzDir, 'combo.png'), 'png-preview-data');
    fs.writeFileSync(path.join(pbzDir, 'boss.mp4'), '0123456789abcdef');

    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    const pcBMediaDir = newTmp('pc-b-preview');
    // Test alias resolution: Phantom Blade Zero -> PBZ
    const preview = await getDriveGameMedia('Phantom Blade Zero', pcBMediaDir);

    assert.equal(preview.source, 'api');
    assert.equal(preview.folderName, 'PBZ');
    assert.ok(preview.folderWebViewLink?.includes('drive.google.com/drive/folders/'));
    assert.equal(preview.items.length, 2);

    const img = preview.items.find((i) => i.name === 'combo.png');
    const vid = preview.items.find((i) => i.name === 'boss.mp4');
    assert.ok(img && vid);
    assert.equal(img.source, 'drive');
    assert.ok(img.url.startsWith('game-media://drive/'));
    assert.ok(img.thumbUrl?.startsWith('game-media://drive-thumb/'));
    assert.equal(vid.type, 'video');
    assert.equal(fs.existsSync(path.join(pcBMediaDir, 'PBZ')), false, 'Preview must NOT create local folder or copy files');
  });

  test('downloadSingleDriveFile downloads one file and rejects path traversal', async () => {
    const pcAMediaDir = newTmp('pc-a-single');
    fs.mkdirSync(path.join(pcAMediaDir, 'God of War'), { recursive: true });
    fs.writeFileSync(path.join(pcAMediaDir, 'God of War', 'kratos.png'), 'kratos-bytes');
    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    const pcBMediaDir = newTmp('pc-b-single');
    const preview = await getDriveGameMedia('God of War', pcBMediaDir);
    const targetItem = preview.items[0];
    assert.ok(targetItem?.driveFileId);

    const badTraversal = await downloadSingleDriveFile({
      fileId: targetItem.driveFileId,
      gameFolderName: 'God of War',
      fileName: '../evil.png',
      localMediaBaseDir: pcBMediaDir,
    });
    assert.equal(badTraversal.ok, false);

    const badFolder = await downloadSingleDriveFile({
      fileId: targetItem.driveFileId,
      gameFolderName: '../System32',
      fileName: 'kratos.png',
      localMediaBaseDir: pcBMediaDir,
    });
    assert.equal(badFolder.ok, false);

    const okRes = await downloadSingleDriveFile({
      fileId: targetItem.driveFileId,
      gameFolderName: 'God of War',
      fileName: 'kratos.png',
      localMediaBaseDir: pcBMediaDir,
    });
    assert.equal(okRes.ok, true);
    assert.equal(fs.readFileSync(path.join(pcBMediaDir, 'God of War', 'kratos.png'), 'utf-8'), 'kratos-bytes');
  });

  test('handleDriveProtocolRequest serves thumbnails, caches images, streams video ranges, and enforces anti-SSRF', async () => {
    assert.equal(isValidDriveFileId('file_123-ABC'), true);
    assert.equal(isValidDriveFileId('../etc/passwd'), false);
    assert.equal(isAllowedGoogleThumbUrl('https://lh3.googleusercontent.com/abc=s480'), true);
    assert.equal(isAllowedGoogleThumbUrl('http://127.0.0.1/evil.jpg'), false);
    assert.equal(isAllowedGoogleThumbUrl('https://evil.example.com/abc.jpg'), false);

    const pcAMediaDir = newTmp('pc-a-proto');
    fs.mkdirSync(path.join(pcAMediaDir, 'Control'), { recursive: true });
    fs.writeFileSync(path.join(pcAMediaDir, 'Control', 'jesse.png'), 'png-full-resolution-bytes');
    fs.writeFileSync(path.join(pcAMediaDir, 'Control', 'clip.mp4'), '0123456789ABCDEF');
    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    const preview = await getDriveGameMedia('Control', newTmp('pc-b-proto'));
    const imgItem = preview.items.find((i) => i.name === 'jesse.png');
    const vidItem = preview.items.find((i) => i.name === 'clip.mp4');
    const protoUserData = newTmp('proto-cache');

    // 1. Thumbnail request
    const thumbResp = await handleDriveProtocolRequest(
      new Request(imgItem.thumbUrl),
      { userDataDir: protoUserData }
    );
    assert.ok(thumbResp);
    assert.equal(thumbResp.status, 200);
    assert.equal(thumbResp.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(Buffer.from(await thumbResp.arrayBuffer()).toString('utf-8'), 'fake-jpeg-thumb-bytes');

    // 2. Full image preview request (writes to bounded drive-preview-cache)
    const imgResp = await handleDriveProtocolRequest(
      new Request(imgItem.url),
      { userDataDir: protoUserData }
    );
    assert.ok(imgResp);
    assert.equal(imgResp.status, 200);
    assert.equal(imgResp.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.from(await imgResp.arrayBuffer()).toString('utf-8'), 'png-full-resolution-bytes');
    assert.equal(
      fs.existsSync(path.join(protoUserData, 'drive-preview-cache', `${imgItem.driveFileId}.png`)),
      true
    );

    // 3. Video HTTP 206 Range request (streams without caching to disk)
    const vidResp = await handleDriveProtocolRequest(
      new Request(vidItem.url, { headers: { Range: 'bytes=4-9' } }),
      { userDataDir: protoUserData }
    );
    assert.ok(vidResp);
    assert.equal(vidResp.status, 206);
    assert.equal(vidResp.headers.get('content-range'), 'bytes 4-9/16');
    assert.equal(Buffer.from(await vidResp.arrayBuffer()).toString('utf-8'), '456789');

    // 4. Local game-media:// returns null so local handler handles it
    const localPassthrough = await handleDriveProtocolRequest(
      new Request('game-media://local/E%3A%2FGame%2Ftest.png'),
      { userDataDir: protoUserData }
    );
    assert.equal(localPassthrough, null);
  });

  test('deleteDriveMediaFile trashes via Drive API, falls back to DELETE for appDataFolder, and handles 403/404', async () => {
    const mediaDir = newTmp('del-api');
    fs.mkdirSync(path.join(mediaDir, 'The Last of Us Part I'), { recursive: true });
    fs.writeFileSync(path.join(mediaDir, 'The Last of Us Part I', 'shot1.png'), 'shot1');
    fs.writeFileSync(path.join(mediaDir, 'The Last of Us Part I', 'shot2.png'), 'shot2');
    fs.writeFileSync(path.join(mediaDir, 'The Last of Us Part I', 'shot3.png'), 'shot3');
    await uploadMediaToDrive({ localMediaBaseDir: mediaDir });

    const emptyLocal = newTmp('del-api-empty');
    const previewBefore = await getDriveGameMedia('The Last of Us Part I', emptyLocal);
    assert.equal(previewBefore.items.length, 3);

    const shot1 = previewBefore.items.find((i) => i.name === 'shot1.png');
    const shot2 = previewBefore.items.find((i) => i.name === 'shot2.png');
    const shot3 = previewBefore.items.find((i) => i.name === 'shot3.png');

    // 1. Standard PATCH trashed=true
    const res1 = await deleteDriveMediaFile({ fileId: shot1.driveFileId });
    assert.equal(res1.ok, true);
    assert.equal(mockDrive.files.get(shot1.driveFileId).trashed, true);

    // 2. Fallback to DELETE on 400 (appDataFolder)
    mockDrive.patchOverrideStatus.set(shot2.driveFileId, 400);
    const res2 = await deleteDriveMediaFile({ fileId: shot2.driveFileId });
    assert.equal(res2.ok, true);
    assert.equal(mockDrive.files.has(shot2.driveFileId), false);

    // 3. Friendly 403 and 404 errors
    mockDrive.patchOverrideStatus.set(shot3.driveFileId, 403);
    const res3 = await deleteDriveMediaFile({ fileId: shot3.driveFileId });
    assert.equal(res3.ok, false);
    assert.match(res3.error, /403/);

    const res404 = await deleteDriveMediaFile({ fileId: 'missing_file_id_999' });
    assert.equal(res404.ok, false);
    assert.match(res404.error, /Không tìm thấy/);

    // Only shot3 remains visible in getDriveGameMedia
    const previewAfter = await getDriveGameMedia('The Last of Us Part I', emptyLocal);
    assert.deepEqual(
      previewAfter.items.map((i) => i.name),
      ['shot3.png']
    );
  });

  test('deleteDriveMediaFile & deleteLocalMediaFile enforce path/extension safety and remove valid files', async () => {
    const localBase = newTmp('local-del');
    const gameDir = path.join(localBase, 'Alan Wake 2');
    fs.mkdirSync(gameDir, { recursive: true });
    const validLocal = path.join(gameDir, 'wake.png');
    const nonMediaLocal = path.join(gameDir, 'notes.txt');
    const outsideFile = path.join(newTmp('outside'), 'secret.png');
    fs.writeFileSync(validLocal, 'wake-bytes');
    fs.writeFileSync(nonMediaLocal, 'do-not-delete');
    fs.writeFileSync(outsideFile, 'outside-bytes');

    assert.equal((await deleteLocalMediaFile(outsideFile, localBase)).ok, false);
    assert.equal(fs.existsSync(outsideFile), true);
    assert.equal((await deleteLocalMediaFile(nonMediaLocal, localBase)).ok, false);
    assert.equal(fs.existsSync(nonMediaLocal), true);
    assert.equal((await deleteLocalMediaFile(path.join(gameDir, 'missing.png'), localBase)).ok, false);

    const localOk = await deleteLocalMediaFile(validLocal, localBase);
    assert.equal(localOk.ok, true);
    assert.equal(fs.existsSync(validLocal), false);

    // Drive Desktop mode deletion + openDriveDesktopGameFolder
    const desktopRoot = newTmp('drive-desktop');
    const desktopGameDir = path.join(desktopRoot, 'Alan Wake 2');
    fs.mkdirSync(desktopGameDir, { recursive: true });
    const desktopShot = path.join(desktopGameDir, 'desktop-shot.jpg');
    const desktopTxt = path.join(desktopGameDir, 'keep.txt');
    fs.writeFileSync(desktopShot, 'desktop-img');
    fs.writeFileSync(desktopTxt, 'keep');

    assert.equal(
      (await deleteDriveMediaFile({ desktopSrcPath: outsideFile, desktopRootOverride: desktopRoot })).ok,
      false
    );
    assert.equal(
      (await deleteDriveMediaFile({ desktopSrcPath: desktopTxt, desktopRootOverride: desktopRoot })).ok,
      false
    );
    assert.equal(
      (await deleteDriveMediaFile({ desktopSrcPath: desktopShot, desktopRootOverride: desktopRoot })).ok,
      true
    );
    assert.equal(fs.existsSync(desktopShot), false);
    assert.equal(await openDriveDesktopGameFolder('Missing Game', desktopRoot), false);
  });

  test('deleteMediaFiles batch deletes mixed local-only, Drive-only, and synced local+Drive items', async () => {
    const pcAMediaDir = newTmp('batch-src');
    const gameDirA = path.join(pcAMediaDir, 'Cyberpunk 2077');
    fs.mkdirSync(gameDirA, { recursive: true });
    const localAndDrive = path.join(gameDirA, 'both.png');
    const driveOnlySrc = path.join(gameDirA, 'drive_only.png');
    fs.writeFileSync(localAndDrive, 'both-bytes');
    fs.writeFileSync(driveOnlySrc, 'drive-only-bytes');
    await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });

    // Simulate user deleted drive_only.png locally earlier, plus has a local-only file
    fs.unlinkSync(driveOnlySrc);
    const localOnly = path.join(gameDirA, 'local_only.png');
    fs.writeFileSync(localOnly, 'local-only-bytes');

    const preview = await getDriveGameMedia('Cyberpunk 2077', newTmp('batch-probe'));
    const bothDriveItem = preview.items.find((i) => i.name === 'both.png');
    const driveOnlyItem = preview.items.find((i) => i.name === 'drive_only.png');
    assert.ok(bothDriveItem?.driveFileId);
    assert.ok(driveOnlyItem?.driveFileId);

    const batchRes = await deleteMediaFiles({
      localMediaBaseDir: pcAMediaDir,
      items: [
        {
          name: 'both.png',
          localPath: localAndDrive,
          driveFileId: bothDriveItem.driveFileId,
          deleteLocal: true,
          deleteDrive: true,
        },
        {
          name: 'drive_only.png',
          driveFileId: driveOnlyItem.driveFileId,
          deleteLocal: false,
          deleteDrive: true,
        },
        {
          name: 'local_only.png',
          localPath: localOnly,
          deleteLocal: true,
          deleteDrive: false,
        },
      ],
    });

    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.deletedLocalCount, 2);
    assert.equal(batchRes.deletedDriveCount, 2);
    assert.equal(batchRes.failedCount, 0);
    assert.equal(fs.existsSync(localAndDrive), false);
    assert.equal(fs.existsSync(localOnly), false);

    const previewAfter = await getDriveGameMedia('Cyberpunk 2077', newTmp('batch-probe-2'));
    assert.equal(previewAfter.items.length, 0);
  });

  test('uploadMediaToDrive() defaults to drive.file API (GameVault/Media) and download reports source/desktopDriveMissing', async () => {
    const emptyRes = await downloadMediaFromDrive({
      gameTitle: 'Missing Game',
      localMediaBaseDir: newTmp('empty-restore'),
    });
    assert.equal(emptyRes.gamesRestored, 0);
    assert.equal(emptyRes.filesDownloaded, 0);
    assert.equal(emptyRes.source, 'none');
    assert.equal(emptyRes.desktopDriveMissing, true);

    const pcAMediaDir = newTmp('unified-api-a');
    fs.mkdirSync(path.join(pcAMediaDir, 'The Last of Us Part I'), { recursive: true });
    fs.writeFileSync(path.join(pcAMediaDir, 'The Last of Us Part I', 'ellie.png'), 'ellie-bytes');

    // Without forceApi, uploads go through Drive API into GameVault/Media/<Game>
    const upRes = await uploadMediaToDrive({ localMediaBaseDir: pcAMediaDir });
    assert.equal(upRes.filesUploaded, 1);
    const createdFiles = Array.from(mockDrive.files.values());
    const mediaFolder = createdFiles.find((f) => f.name === 'Media' && f.mimeType === 'application/vnd.google-apps.folder');
    assert.ok(mediaFolder, 'Expected GameVault/Media folder to be created');
    const gameFolder = createdFiles.find((f) => f.name === 'The Last of Us Part I' && f.parents.includes(mediaFolder.id));
    assert.ok(gameFolder, 'Expected game folder under GameVault/Media');

    const pcBMediaDir = newTmp('unified-api-b');
    const dlRes = await downloadMediaFromDrive({
      gameTitle: 'The Last of Us Part I',
      localMediaBaseDir: pcBMediaDir,
    });
    assert.equal(dlRes.gamesRestored, 1);
    assert.equal(dlRes.filesDownloaded, 1);
    assert.equal(dlRes.source, 'api');
    assert.equal(dlRes.desktopDriveMissing, true);
    assert.equal(
      fs.readFileSync(path.join(pcBMediaDir, 'The Last of Us Part I', 'ellie.png'), 'utf-8'),
      'ellie-bytes'
    );
  });

  test('listDesktopMediaFolders prefers GameVault/Media/<Game> over legacy GameVault/<Game>', () => {
    const desktopRoot = newTmp('desktop-priority');
    const legacyDir = path.join(desktopRoot, 'Elden Ring');
    const canonicalDir = path.join(desktopRoot, 'Media', 'Elden Ring');
    const legacyOnlyDir = path.join(desktopRoot, 'Cyberpunk 2077');
    const saveGameDir = path.join(desktopRoot, 'Save Game');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.mkdirSync(canonicalDir, { recursive: true });
    fs.mkdirSync(legacyOnlyDir, { recursive: true });
    fs.mkdirSync(saveGameDir, { recursive: true });

    const folders = listDesktopMediaFolders(desktopRoot);
    const byName = new Map(folders.map((f) => [f.name.toLowerCase(), f.dirPath]));

    assert.equal(byName.get('elden ring'), canonicalDir);
    assert.equal(byName.get('cyberpunk 2077'), legacyOnlyDir);
    assert.equal(byName.has('media'), false);
    assert.equal(byName.has('save game'), false);
  });

  test('copyFileAsync copies atomically and removes .part file when aborted', async () => {
    const dir = newTmp('async-copy');
    const src = path.join(dir, 'src.bin');
    const dest = path.join(dir, 'nested', 'dest.bin');
    fs.writeFileSync(src, 'async-payload-123');

    await copyFileAsync(src, dest);
    assert.equal(fs.readFileSync(dest, 'utf-8'), 'async-payload-123');
    assert.equal(fs.existsSync(`${dest}.part`), false);

    const abortedDest = path.join(dir, 'nested', 'aborted.bin');
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(() => copyFileAsync(src, abortedDest, ac.signal));
    assert.equal(fs.existsSync(abortedDest), false);
    assert.equal(fs.existsSync(`${abortedDest}.part`), false);
  });
});
