import test, { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTempDirectory, cleanupTempDirectory } from './test-helpers.js';

// Wishlist games must NEVER create folders in the real E:\Game media root —
// point the media module at a temp directory BEFORE importing app modules.
// Top-level statements run before the dynamic imports below.
const tempDir = createTempDirectory('gv_wishlist_test_');
const searchTempDir = createTempDirectory('gv_wishlist_search_test_');
process.env.GAMEVAULT_MEDIA_ROOT = tempDir;

// Dynamic imports so the env override above is picked up at module load time
const { initDb, getDb, closeDb } = await import('../src/main/db.ts');
const { addWishlistGame, searchWishlistGames, searchNonSteamGames } = await import('../src/main/wishlist.ts');
const { PlaytimeTracker } = await import('../src/main/tracker.ts');
const { DEFAULT_MEDIA_ROOT } = await import('../src/main/media.ts');
const { configureCloudDb } = await import('../src/main/cloud-db.ts');

// Fetch stub: every CDN HEAD check and search returns a healthy response
const fetchStub = async () => ({ ok: true, json: async () => [] });

// Single in-memory DB for the whole file
initDb(':memory:');

after(() => {
  closeDb();
  cleanupTempDirectory(tempDir);
  cleanupTempDirectory(searchTempDir);
  delete process.env.GAMEVAULT_MEDIA_ROOT;
});

describe('Wishlist ("Chờ chơi") Suite', () => {
  it('searchWishlistGames returns mapped Steam candidates (empty query -> empty list)', async () => {
    const results = await searchWishlistGames('', { limit: 5 });
    assert.deepEqual(results, []);
  });

  it('finds numbered franchise titles from partial searches without any library entries', async () => {
    const cacheDir = path.join(searchTempDir, 'search-numbered-franchise');
    const games = [
      { appid: 3669620, name: 'Warhammer Survivors' },
      { appid: 364360, name: 'Total War: WARHAMMER' },
      { appid: 552500, name: 'Warhammer: Vermintide 2' },
      { appid: 1361210, name: 'Warhammer 40,000: Darktide' },
      { appid: 2183900, name: 'Warhammer 40,000: Space Marine 2' },
      { appid: 55150, name: 'Warhammer 40,000: Space Marine - Anniversary Edition' },
    ];
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, 'steam-catalog-cache.json'), JSON.stringify({
      fetchedAt: Date.now(), apps: games,
    }), 'utf8');
    const fetchImpl = async () => { throw new Error('cached searches must work offline'); };
    assert.equal(getDb().prepare('SELECT COUNT(*) AS count FROM games').get().count, 0);

    for (const query of ['warhammer', 'warhammer 4', 'warhammer 40,000', 'space marine 2']) {
      const results = await searchWishlistGames(query, { cacheDir, fetchImpl });
      assert.ok(results.some((r) => r.appId === 2183900), `${query} must include Space Marine 2`);
      if (query === 'warhammer 4') {
        assert.ok(results.every((r) => r.name.startsWith('Warhammer 40,000:')));
      }
      if (query === 'space marine 2') {
        assert.deepEqual(results.map((r) => r.appId), [2183900]);
      }
    }
    assert.equal(getDb().prepare('SELECT COUNT(*) AS count FROM games').get().count, 0);
  });

  it('keeps partial numeric matches from live providers and deduplicates their AppIDs', async () => {
    const game = { appid: 2183900, name: 'Warhammer 40,000: Space Marine 2' };
    const fetchImpl = async (input) => {
      const url = new URL(String(input));
      let body = [];
      if (url.hostname === 'www.cheapshark.com') {
        body = [{ steamAppID: String(game.appid), external: game.name }];
      } else if (url.hostname === 'steamcommunity.com') {
        body = [game];
      } else if (url.hostname === 'store.steampowered.com') {
        body = { items: [{ id: game.appid, name: game.name }] };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const results = await searchWishlistGames('warhammer 4', {
      cacheDir: path.join(searchTempDir, 'search-numbered-live'), fetchImpl,
    });
    assert.deepEqual(results.map((r) => r.appId), [2183900]);
  });

  it('deduplicates normalized live searches, expires cached results, and never calls the configured worker', async () => {
    const requests = [];
    const workerRequests = [];
    const originalFetch = globalThis.fetch;
    const originalNow = Date.now;
    let now = originalNow();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const candidates = [
      { appid: 10001, name: 'Cache Adventure' },
      { appid: 10002, name: 'Cache Adventure II' },
      { appid: 10003, name: 'Cache Adventure III' },
    ];
    const fetchImpl = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ host: url.hostname, path: url.pathname, method: init.method || 'GET' });
      await gate;
      let body = [];
      if (url.hostname === 'www.cheapshark.com') {
        body = candidates.map((game) => ({ steamAppID: String(game.appid), external: game.name }));
      } else if (url.hostname === 'steamcommunity.com') {
        body = candidates;
      } else if (url.hostname === 'store.steampowered.com') {
        body = { items: candidates.map((game) => ({ id: game.appid, name: game.name })) };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const options = { fetchImpl, cacheDir: path.join(tempDir, 'search-cache'), limit: 2 };

    try {
      Date.now = () => now;
      globalThis.fetch = fetchImpl;
      configureCloudDb({
        workerApiUrl: 'https://search-worker.invalid',
        userDataDir: tempDir,
        fetchImpl: async (url, init = {}) => {
          workerRequests.push({ url: String(url), method: init.method || 'GET' });
          return new Response(JSON.stringify({ found: false }), { status: 200 });
        },
      });

      assert.deepEqual(await searchWishlistGames(' a ', options), []);
      assert.equal(requests.length, 0, 'one-character queries must not start a lookup');

      const first = searchWishlistGames(' Cache   Adventure ', options);
      const concurrent = searchWishlistGames('CACHE adventure', options);
      release();
      const [results, shared] = await Promise.all([first, concurrent]);
      assert.equal(results.length, 2, 'the requested output limit is preserved');
      assert.deepEqual(shared, results);
      assert.equal(requests.length, 3, 'concurrent queries share one set of lightweight providers');
      assert.match(results[0].headerUrl, /steamstatic\.com.*10001\/header\.jpg$/);

      results[0].name = 'Changed by one caller';
      const repeated = await searchWishlistGames('cache adventure', options);
      assert.equal(repeated[0].name, 'Cache Adventure', 'cached results are isolated from caller mutations');
      assert.equal(requests.length, 3, 'repeated searches use the TTL cache');

      now += 5 * 60 * 1000 + 1;
      await searchWishlistGames('cache adventure', options);
      assert.equal(requests.length, 6, 'expired queries fetch fresh provider results');
      assert.ok(requests.every((request) => request.method === 'GET'));
      assert.ok(requests.every((request) => [
        'www.cheapshark.com', 'steamcommunity.com', 'store.steampowered.com',
      ].includes(request.host)), 'search must not resolve covers, publish metadata, or fetch the full catalog');
      assert.deepEqual(workerRequests, [], 'search must not read or mutate the configured Cloudflare worker/D1');
    } finally {
      release();
      Date.now = originalNow;
      globalThis.fetch = originalFetch;
      configureCloudDb({ fetchImpl: undefined, workerApiUrl: undefined, userDataDir: undefined });
    }
  });

  it('addWishlistGame creates a backlog game with cover/banner only — no media folder', async () => {
    const created = await addWishlistGame(
      { title: 'Elden Ring', steamId: 1245620 },
      { fetchImpl: fetchStub }
    );

    assert.equal(created.status, 'backlog');
    assert.equal(created.media_folder, null);
    assert.ok(created.cover_url, 'cover_url should be resolved');
    assert.ok(created.banner_url, 'banner_url should be resolved');
    assert.equal(created.steam_id, 1245620);

    // No folder may exist for a wishlist game
    const wishlistFolder = path.join(DEFAULT_MEDIA_ROOT, 'Elden Ring');
    assert.equal(
      fs.existsSync(wishlistFolder),
      false,
      'Wishlist game must not create a media folder on disk'
    );
    // And the temp media root must contain nothing at all
    assert.deepEqual(fs.readdirSync(DEFAULT_MEDIA_ROOT), []);
  });

  it('addWishlistGame rejects duplicates already in the library', async () => {
    await assert.rejects(
      () => addWishlistGame({ title: 'Elden Ring' }, { fetchImpl: fetchStub }),
      /Wishlist/
    );

    // And rejects when the title exists in another status
    getDb()
      .prepare(`INSERT INTO games (title, status) VALUES ('Wishlist Duplicate', 'playing')`)
      .run();
    await assert.rejects(
      () => addWishlistGame({ title: 'Wishlist Duplicate' }, { fetchImpl: fetchStub }),
      /thư viện/
    );
  });

  it('addWishlistGame can add games played elsewhere as completed (Đã phá đảo)', async () => {
    const created = await addWishlistGame(
      { title: 'Sekiro', steamId: 814380, status: 'completed' },
      { fetchImpl: fetchStub }
    );

    assert.equal(created.status, 'completed');
    assert.equal(created.media_folder, null, 'search-added completed games have no folder yet');
    assert.ok(created.cover_url, 'cover_url should be resolved');
    assert.ok(created.banner_url, 'banner_url should be resolved');
    assert.equal(created.steam_id, 814380);
    assert.equal(created.completed_at, null, 'historical completion must not invent a date');

    // No folder created at add time even for completed games
    assert.equal(fs.existsSync(path.join(DEFAULT_MEDIA_ROOT, 'Sekiro')), false);
  });

  it('rejects re-adding a title that already exists regardless of requested status', async () => {
    // Sekiro exists as 'completed' from the previous test
    await assert.rejects(
      () => addWishlistGame({ title: 'Sekiro', status: 'completed' }, { fetchImpl: fetchStub }),
      /thư viện/
    );
    await assert.rejects(
      () => addWishlistGame({ title: 'Sekiro', status: 'backlog' }, { fetchImpl: fetchStub }),
      /thư viện/
    );
  });

  it('addWishlistGame stores optional rating and review from the add dialog', async () => {
    const created = await addWishlistGame(
      { title: 'Outer Wilds', steamId: 753640, status: 'completed', user_rating: 9.5, notes: 'Kiệt tác về vũ trụ' },
      { fetchImpl: fetchStub }
    );
    assert.equal(created.status, 'completed');
    assert.equal(created.user_rating, 9.5);
    assert.equal(created.notes, 'Kiệt tác về vũ trụ');
    assert.equal(created.playtime_minutes, 0, 'historical games can be rated without tracked playtime');
    assert.equal(created.completed_at, null);

    // Out-of-range rating + whitespace-only review → both stored as null
    const bland = await addWishlistGame(
      { title: 'Outer Wilds Echoes', steamId: 753641, status: 'backlog', user_rating: 99, notes: '   ' },
      { fetchImpl: fetchStub }
    );
    assert.equal(bland.user_rating, null);
    assert.equal(bland.notes, null);
  });

  it('does not collect ratings or reviews for a newly added backlog game', async () => {
    const created = await addWishlistGame(
      { title: 'Future Adventure', steamId: 753642, status: 'backlog', user_rating: 10, notes: 'Not played yet' },
      { fetchImpl: fetchStub }
    );

    assert.equal(created.status, 'backlog');
    assert.equal(created.user_rating, null);
    assert.equal(created.notes, null);
    assert.equal(created.completed_at, null);
  });

  it('launching a wishlist game auto-promotes it to playing, then creates the folder', async () => {
    const wish = await addWishlistGame(
      { title: 'Hollow Knight', steamId: 367520 },
      { fetchImpl: fetchStub }
    );
    assert.equal(wish.status, 'backlog');

    // Attach an exe so the tracker can match it, then poll as if the game runs
    getDb()
      .prepare(`UPDATE games SET exe_name = 'hollowknight.exe' WHERE id = ?`)
      .run(wish.id);

    const tracker = new PlaytimeTracker(getDb(), { autoDetectNewGames: false });
    try {
      const res = tracker.handleProcessPoll('hollowknight.exe', 4242);
      assert.equal(res.action, 'started');

      const promoted = getDb().prepare('SELECT * FROM games WHERE id = ?').get(wish.id);
      assert.equal(promoted.status, 'playing', 'wishlist game must become playing when it runs');

      // Folder is created only AFTER the promotion
      const promotedFolder = path.join(DEFAULT_MEDIA_ROOT, 'Hollow Knight');
      assert.equal(fs.existsSync(promotedFolder), true, 'media folder must be created upon promotion');
    } finally {
      tracker.stop();
    }
  });

  it('tracker auto-registers brand-new running games as playing (never backlog)', async () => {
    const tracker = new PlaytimeTracker(getDb(), { autoDetectNewGames: true });
    try {
      const game = tracker.autoRegisterNewGame('brandnewgame.exe', 'C:\\Games\\Brand New Game\\brandnewgame.exe');
      assert.ok(game);
      assert.equal(game.status, 'playing');
      assert.equal(fs.existsSync(path.join(DEFAULT_MEDIA_ROOT, game.title)), true);
    } finally {
      tracker.stop();
    }
  });

  it('preserves hashed tiny_image URL from storesearch even when cheapshark returns the same AppID first', async () => {
    const hashedThumb = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/4115450/aef06490c9a4ad912142fe3b766ee08a2b38ef80/capsule_231x87.jpg';
    const fetchImpl = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'www.cheapshark.com') {
        return new Response(JSON.stringify([{ steamAppID: '4115450', external: 'Phantom Blade Zero' }]), { status: 200 });
      }
      if (url.hostname === 'steamcommunity.com') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.hostname === 'store.steampowered.com') {
        return new Response(JSON.stringify({
          items: [{ id: 4115450, name: 'Phantom Blade Zero', tiny_image: hashedThumb }],
        }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };

    const results = await searchWishlistGames('Phantom Blade Zero', {
      cacheDir: path.join(searchTempDir, 'search-hashed-thumb'),
      fetchImpl,
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].appId, 4115450);
    assert.equal(results[0].headerUrl, hashedThumb);
  });

  it('combines Steam first and Non-Steam (IGDB) second when includeNonSteam is true, deduplicating Steam overlaps', async () => {
    const cacheDir = path.join(searchTempDir, 'search-combined-nonsteam');
    configureCloudDb({
      workerApiUrl: 'https://search-worker.invalid',
      userDataDir: tempDir,
    });
    const fetchImpl = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'search-worker.invalid' && url.pathname === '/api/catalog/non-steam-search') {
        return new Response(
          JSON.stringify({
            configured: true,
            results: [
              {
                igdbId: 101,
                name: 'Alan Wake',
                headerUrl: 'https://search-worker.invalid/api/community/igdb-image/t_720p/aw1.jpg',
                posterUrl: 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/aw1.jpg',
                bannerUrl: 'https://images.igdb.com/igdb/image/upload/t_1080p/aw1.jpg',
                releaseYear: 2010,
                platformLabel: 'PC',
              },
              {
                igdbId: 119388,
                name: 'Alan Wake 2',
                headerUrl: 'https://search-worker.invalid/api/community/igdb-image/t_720p/aw2art.jpg',
                posterUrl: 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co6jar.jpg',
                bannerUrl: 'https://images.igdb.com/igdb/image/upload/t_1080p/aw2art.jpg',
                releaseYear: 2023,
                platformLabel: 'Epic Games • PC',
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.hostname === 'www.cheapshark.com') {
        return new Response(JSON.stringify([{ steamAppID: '108710', external: 'Alan Wake' }]), { status: 200 });
      }
      if (url.hostname === 'steamcommunity.com') {
        return new Response(JSON.stringify([{ appid: 108710, name: 'Alan Wake' }]), { status: 200 });
      }
      if (url.hostname === 'store.steampowered.com') {
        return new Response(JSON.stringify({ items: [{ id: 108710, name: 'Alan Wake' }] }), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };

    try {
      const results = await searchWishlistGames('alan wake', {
        cacheDir,
        fetchImpl,
        includeNonSteam: true,
      });
      assert.equal(results.length, 2);
      assert.equal(results[0].source, 'steam');
      assert.equal(results[0].appId, 108710);
      assert.equal(results[0].name, 'Alan Wake');

      assert.equal(results[1].source, 'igdb');
      assert.equal(results[1].appId, 0);
      assert.equal(results[1].igdbId, 119388);
      assert.equal(results[1].name, 'Alan Wake 2');
      assert.equal(results[1].platformLabel, 'Epic Games • PC');
      assert.equal(results[1].releaseYear, 2023);
    } finally {
      configureCloudDb({ fetchImpl: undefined, workerApiUrl: undefined, userDataDir: undefined });
    }
  });

  it('keeps Steam search working cleanly when the Non-Steam Worker endpoint fails', async () => {
    const cacheDir = path.join(searchTempDir, 'search-nonsteam-degraded');
    configureCloudDb({
      workerApiUrl: 'https://search-worker.invalid',
      userDataDir: tempDir,
    });
    const fetchImpl = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'search-worker.invalid') {
        return new Response('Upstream error', { status: 502 });
      }
      if (url.hostname === 'steamcommunity.com') {
        return new Response(JSON.stringify([{ appid: 108710, name: 'Alan Wake' }]), { status: 200 });
      }
      return new Response('[]', { status: 200 });
    };

    try {
      const results = await searchWishlistGames('alan wake', {
        cacheDir,
        fetchImpl,
        includeNonSteam: true,
      });
      assert.equal(results.length, 1);
      assert.equal(results[0].appId, 108710);
      assert.equal(results[0].source, 'steam');
    } finally {
      configureCloudDb({ fetchImpl: undefined, workerApiUrl: undefined, userDataDir: undefined });
    }
  });

  it('addWishlistGame with source="igdb" stores steam_id=-1, uses IGDB artwork, creates no folder, and rejects duplicates', async () => {
    const igdbPoster = 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co_minecraft.jpg';
    const igdbBanner = 'https://images.igdb.com/igdb/image/upload/t_1080p/sc_minecraft.jpg';
    const workerFetch = async () => new Response(JSON.stringify({ found: false }), { status: 200 });

    const created = await addWishlistGame(
      {
        title: 'Minecraft',
        source: 'igdb',
        posterUrl: igdbPoster,
        bannerUrl: igdbBanner,
        status: 'completed',
        user_rating: 9,
        notes: 'Classic sandbox',
      },
      { fetchImpl: workerFetch }
    );

    assert.equal(created.steam_id, -1);
    assert.equal(created.status, 'completed');
    assert.equal(created.media_folder, null);
    assert.equal(created.cover_url, igdbPoster);
    assert.equal(created.banner_url, igdbBanner);
    assert.equal(fs.existsSync(path.join(DEFAULT_MEDIA_ROOT, 'Minecraft')), false);

    await assert.rejects(
      () => addWishlistGame({ title: 'Minecraft', source: 'igdb', status: 'backlog' }, { fetchImpl: workerFetch }),
      /thư viện/
    );
  });

  it('searchNonSteamGames excludes excludeTitles and CURATED_STEAM_APP_IDS, caches repeated clicks, and handles Worker failures cleanly', async () => {
    configureCloudDb({
      workerApiUrl: 'https://search-worker.invalid',
      userDataDir: tempDir,
    });
    let workerHits = 0;
    const fetchImpl = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'search-worker.invalid' && url.pathname === '/api/catalog/non-steam-search') {
        workerHits += 1;
        return new Response(
          JSON.stringify({
            configured: true,
            results: [
              {
                igdbId: 101,
                name: 'Alan Wake',
                headerUrl: 'https://images.igdb.com/igdb/image/upload/t_720p/aw1.jpg',
                posterUrl: 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/aw1.jpg',
                bannerUrl: 'https://images.igdb.com/igdb/image/upload/t_1080p/aw1.jpg',
                releaseYear: 2010,
                platformLabel: 'PC',
              },
              {
                igdbId: 202,
                name: 'Elden Ring',
                headerUrl: 'https://images.igdb.com/igdb/image/upload/t_720p/er.jpg',
                posterUrl: 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/er.jpg',
                bannerUrl: 'https://images.igdb.com/igdb/image/upload/t_1080p/er.jpg',
                releaseYear: 2022,
                platformLabel: 'PC',
              },
              {
                igdbId: 185246,
                name: 'Alan Wake II',
                headerUrl: 'https://images.igdb.com/igdb/image/upload/t_720p/ar3nuh.jpg',
                posterUrl: 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co6jar.jpg',
                bannerUrl: 'https://images.igdb.com/igdb/image/upload/t_1080p/ar3nuh.jpg',
                releaseYear: 2023,
                platformLabel: 'Epic Games • Xbox • PC',
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    try {
      const first = await searchNonSteamGames('alan wake', {
        fetchImpl,
        excludeTitles: ['Alan Wake'],
      });
      assert.equal(first.length, 1);
      assert.equal(first[0].igdbId, 185246);
      assert.equal(first[0].name, 'Alan Wake II');
      assert.equal(workerHits, 1);

      const second = await searchNonSteamGames('  ALAN   WAKE ', {
        fetchImpl,
        excludeTitles: ['Alan Wake'],
      });
      assert.equal(second.length, 1);
      assert.equal(second[0].igdbId, 185246);
      assert.equal(workerHits, 1, 'repeated clicks must reuse the 10-minute Non-Steam TTL cache');

      const failingFetch = async () => new Response('Server error', { status: 500 });
      const failed = await searchNonSteamGames('fortnite', { fetchImpl: failingFetch });
      assert.deepEqual(failed, []);
    } finally {
      configureCloudDb({ fetchImpl: undefined, workerApiUrl: undefined, userDataDir: undefined });
    }
  });
});
