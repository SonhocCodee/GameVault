import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.ts';
import { filterAndRankNonSteamIgdbRows } from '../worker/src/routes/covers.ts';

const origin = 'https://api.gametracking.id.vn';

test('filterAndRankNonSteamIgdbRows excludes Steam games and add-ons and ranks main Non-Steam titles first', () => {
  const rows = [
    {
      id: 1001,
      name: 'Alan Wake',
      game_type: 0,
      first_release_date: Date.UTC(2010, 4, 14) / 1000,
      external_games: [{ category: 1, uid: '108710' }],
      platforms: [{ abbreviation: 'PC', name: 'PC (Microsoft Windows)' }],
      cover: { image_id: 'co1111' },
      total_rating_count: 800,
    },
    {
      id: 2002,
      name: 'Alan Wake 2: Deluxe Edition',
      game_type: 0,
      version_parent: 2001,
      first_release_date: Date.UTC(2023, 9, 27) / 1000,
      external_games: [{ external_game_source: 26, uid: 'epic-aw2-deluxe' }],
      platforms: [{ abbreviation: 'PC', name: 'PC (Microsoft Windows)' }],
      cover: { image_id: 'co2222' },
      total_rating_count: 50,
    },
    {
      id: 2003,
      name: 'Alan Wake 2: Night Springs',
      game_type: 1, // DLC
      parent_game: 2001,
      external_games: [{ external_game_source: 26, uid: 'epic-aw2-dlc' }],
      cover: { image_id: 'co3333' },
    },
    {
      id: 2001,
      name: 'Alan Wake 2',
      game_type: 0,
      first_release_date: Date.UTC(2023, 9, 27) / 1000,
      external_games: [{ external_game_source: 26, uid: 'epic-aw2' }],
      platforms: [
        { abbreviation: 'PC', name: 'PC (Microsoft Windows)' },
        { abbreviation: 'PS5', name: 'PlayStation 5' },
      ],
      cover: { image_id: 'co6jar' },
      artworks: [{ image_id: 'ar1234' }],
      total_rating_count: 650,
      follows: 420,
    },
  ];

  const ranked = filterAndRankNonSteamIgdbRows(rows, 'Alan Wake 2', origin, 8);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].igdbId, 2001);
  assert.equal(ranked[0].name, 'Alan Wake 2');
  assert.equal(ranked[0].releaseYear, 2023);
  assert.equal(ranked[0].platformLabel, 'Epic Games • PC • PS5');
  assert.equal(ranked[0].headerUrl, 'https://images.igdb.com/igdb/image/upload/t_720p/ar1234.jpg');
  assert.equal(ranked[0].posterUrl, 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co6jar.jpg');
  assert.equal(ranked[0].bannerUrl, 'https://images.igdb.com/igdb/image/upload/t_1080p/ar1234.jpg');
  assert.equal(ranked[1].igdbId, 2002);
});

test('GET /api/catalog/non-steam-search handles short queries, missing Twitch creds, and EXPENSIVE_RATE_LIMITER without touching D1', async () => {
  const envNoDb = {
    DB: { prepare: () => assert.fail('non-steam-search must never query D1') },
  };

  const shortRes = await worker.fetch(new Request(`${origin}/api/catalog/non-steam-search?q=a`), envNoDb);
  assert.equal(shortRes.status, 200);
  assert.deepEqual(await shortRes.json(), { configured: true, results: [] });

  const unconfiguredRes = await worker.fetch(new Request(`${origin}/api/catalog/non-steam-search?q=fortnite`), envNoDb);
  assert.equal(unconfiguredRes.status, 200);
  assert.deepEqual(await unconfiguredRes.json(), { configured: false, results: [] });

  const limitedRes = await worker.fetch(new Request(`${origin}/api/catalog/non-steam-search?q=fortnite`), {
    ...envNoDb,
    EXPENSIVE_RATE_LIMITER: { limit: async () => ({ success: false }) },
  });
  assert.equal(limitedRes.status, 429);
});

test('GET /api/catalog/non-steam-search sanitizes IGDB queries, supports partial single-word fallback, and excludes Steam titles', async (t) => {
  const originalFetch = globalThis.fetch;
  const igdbBodies = [];
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith('https://id.twitch.tv/oauth2/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-token', expires_in: 3600 }), { status: 200 });
    }
    if (url === 'https://api.igdb.com/v4/games') {
      const body = String(init.body || '');
      igdbBodies.push(body);
      if (body.startsWith('search ')) {
        // Primary search returns empty so partial fallback triggers
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (body.startsWith('where name ~ *')) {
        return new Response(
          JSON.stringify([
            {
              id: 1905,
              name: 'Fortnite',
              game_type: 0,
              first_release_date: Date.UTC(2017, 6, 25) / 1000,
              external_games: [{ external_game_source: 26, uid: 'fn-epic' }],
              platforms: [{ abbreviation: 'PC', name: 'PC (Microsoft Windows)' }],
              cover: { image_id: 'cofort' },
              total_rating_count: 900,
            },
            {
              id: 9999,
              name: 'Fortnite Steam Clone',
              game_type: 0,
              external_games: [{ external_game_source: 1, uid: '123456' }],
            },
          ]),
          { status: 200 }
        );
      }
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const env = {
    TWITCH_CLIENT_ID: 'client-id',
    TWITCH_CLIENT_SECRET: 'client-secret',
    DB: { prepare: () => assert.fail('non-steam-search must never query D1') },
  };

  const res = await worker.fetch(
    new Request(`${origin}/api/catalog/non-steam-search?q=${encodeURIComponent('fortn";\\;')}&limit=5`),
    env
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.configured, true);
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].igdbId, 1905);
  assert.equal(data.results[0].name, 'Fortnite');
  assert.equal(data.results[0].platformLabel, 'Epic Games • PC');
  assert.ok(igdbBodies[0].startsWith('search "fortn"; fields'));
  assert.ok(!igdbBodies[0].includes('\\'));
  assert.ok(igdbBodies[1].startsWith('where name ~ *"fortn"*; fields'));
});
