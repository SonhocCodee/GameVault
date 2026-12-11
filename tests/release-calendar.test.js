import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadReleaseCalendar, loadReleaseInterest, saveReleaseInterest } from '../src/renderer/community/release-calendar-client.ts';
import worker from '../worker/src/index.ts';
import { createMockD1, createTestSessionToken, createTestWorkerEnv } from './test-helpers-cloudflare.js';

const month = '2027-02';
const publicPath = `/api/community/release-calendar?month=${month}`;
const timelinePath = '/api/community/release-calendar?view=timeline';
const adminPath = `/api/admin/release-calendar?month=${month}`;
const refreshPath = `/api/admin/release-calendar/refresh?month=${month}`;
const worldwide = { region: 'Worldwide' };

test('calendar client reuses the timeline when the Worker supports it', async () => {
  const games = [{ igdbId: 1 }];
  const requests = [];
  const request = async path => {
    requests.push(path);
    return { games };
  };

  assert.deepEqual(await loadReleaseCalendar(request, '2026-12'), games);
  assert.deepEqual(requests, ['/release-calendar?view=timeline']);
});

test('calendar client includes the next year when the deployed Worker returns only the current month', async () => {
  const decemberGame = { igdbId: 1, title: 'December game' };
  const marchGame = { igdbId: 2, title: 'The Duskbloods' };
  const requests = [];
  const request = async path => {
    requests.push(path);
    if (path.endsWith('view=timeline')) return { month: '2026-12', games: [decemberGame] };
    const requestedMonth = path.split('month=')[1];
    return { month: requestedMonth, games: requestedMonth === '2027-03' ? [marchGame] : [] };
  };

  assert.deepEqual(await loadReleaseCalendar(request, '2026-12'), [decemberGame, marchGame]);
  assert.ok(requests.includes('/release-calendar?month=2027-12'));
  assert.ok(!requests.includes('/release-calendar?month=2026-12'));
});

test('opening the list or details during an interest change reads the newly saved state', async () => {
  let interested = false;
  const requestMethods = [];
  const { promise, resolve } = Promise.withResolvers();
  const api = {
    async request(path, method = 'GET') {
      assert.equal(path, '/release-calendar/42/interest');
      requestMethods.push(method);
      if (method === 'PUT') {
        await promise;
        interested = true;
      }
      return { interested, releasedAt: null };
    },
  };

  const saving = saveReleaseInterest(api, 42, true);
  const reading = loadReleaseInterest(api, 42);
  assert.deepEqual(requestMethods, ['PUT']);
  resolve();
  assert.equal((await saving).interested, true);
  assert.equal((await reading).interested, true);
  assert.deepEqual(requestMethods, ['PUT', 'GET']);
});

function date(platform, m, d, release_region = worldwide) {
  return { platform, y: 2027, m, d, date_format: { format: d ? 'YYYYMMMMDD' : 'YYYYMMMM' }, release_region };
}

function game(id, name, release_dates, additional = {}) {
  return {
    id, name, game_type: 0, release_dates, summary: 'Example game information.',
    involved_companies: [{ publisher: true, company: { name: 'Capcom' } }],
    ...additional,
  };
}

async function fixture(t) {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  env.ADMIN_EMAILS = 'curator@example.test';
  env.TWITCH_CLIENT_ID = 'test-release-client';
  env.TWITCH_CLIENT_SECRET = 'test-release-secret';
  const admin = await createTestSessionToken({ uid: 'curator', email: env.ADMIN_EMAILS, displayName: 'Curator' });
  const player = await createTestSessionToken({ uid: 'player', email: 'player@example.test', displayName: 'Player' });
  const provider = { month: [], quarters: {}, existing: [], steamAvailable: true, igdbAvailable: true, igdbRequests: 0, steamLaunch: new Map() };

  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    if (url.hostname === 'id.twitch.tv') return Response.json({ access_token: 'mock-igdb', expires_in: 3600 });
    if (url.hostname === 'store.steampowered.com') {
      if (url.pathname === '/api/appdetails') {
        const id = url.searchParams.get('appids');
        const released = provider.steamLaunch.get(id);
        return Response.json({ [id]: released === undefined
          ? { success: false }
          : { success: true, data: { release_date: { coming_soon: !released } } } });
      }
      if (!provider.steamAvailable) return new Response(null, { status: 502 });
      const start = Number(url.searchParams.get('start'));
      return Response.json({
        success: 1, total_count: 2,
        results_html: start ? '' : '<a class="search_result_row" data-ds-appid="12345"><a class="search_result_row" data-ds-appid="54321">',
      });
    }
    if (url.hostname === 'api.igdb.com') {
      provider.igdbRequests++;
      if (!provider.igdbAvailable) return new Response(null, { status: 502 });
      const requestedQuarter = /release_dates\.m = \(([^)]+)\)/.exec(init.body)?.[1];
      if (requestedQuarter) return Response.json(provider.quarters[requestedQuarter] ?? []);
      return Response.json(init.body.includes('where id =') ? provider.existing : provider.month);
    }
    assert.fail(`Unexpected provider ${url.hostname}`);
  });

  const call = (path, method = 'GET', token, body) => worker.fetch(new Request(`https://www.example.test${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  return { admin, player, call, provider, d1 };
}

test('release calendar migration applies to an empty database and defaults to pending', async t => {
  const db = createMockD1();
  t.after(() => db.sqlite.close());
  const migration = readFileSync(new URL('../worker/migrations/0031_release_calendar.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.prepare("INSERT INTO release_calendar (igdb_id, review_month, game_json, synced_at) VALUES (1, ?, '{}', 0)").bind(month).run();
  assert.equal(await db.prepare('SELECT visibility FROM release_calendar').first('visibility'), 'pending');
  await db.exec(readFileSync(new URL('../worker/migrations/0032_release_interests.sql', import.meta.url), 'utf8'));
  assert.equal(await db.prepare('SELECT released_at FROM release_calendar').first('released_at'), null);
});

test('public timeline returns published games across years in release order', async t => {
  const { call, d1 } = await fixture(t);
  const releases = [
    [1, '2028-01', '2028-01-01', 'published'],
    [2, '2027-02', null, 'published'],
    [3, '2027-02', '2027-02-18', 'published'],
    [4, '2027-03', '2027-03-01', 'hidden'],
    [5, '2027-03', '2027-03-02', 'pending'],
    [6, null, null, 'published'],
  ];

  for (const [id, releaseMonth, day, visibility] of releases) {
    const release = releaseMonth ? { month: releaseMonth, day, platform: 'PC', region: null } : null;
    await d1.prepare(`
      INSERT INTO release_calendar (igdb_id, release_month, review_month, game_json, visibility, synced_at)
      VALUES (?, ?, ?, ?, ?, 0)
    `).bind(id, releaseMonth, releaseMonth ?? month, JSON.stringify({ igdbId: id, title: `Game ${id}`, release }), visibility).run();
  }

  const response = await call(timelinePath);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const timeline = await response.json();
  assert.deepEqual(timeline.games.map(item => item.igdbId), [3, 2, 1]);
  assert.deepEqual(await (await call(publicPath)).json(), { month, games: timeline.games.slice(0, 2) });
});

test('only administrators curate, suggestions use Steam rank and known publishers, and app only lists approved games', async t => {
  const { admin, player, call, provider } = await fixture(t);
  provider.month = [
    game(1, 'Publisher pick', [date(6, 2, 4)]),
    game(2, 'Wishlist pick', [date(6, 2), date(6, 2, 17), date(6, 2, 1, { region: 'Japan' }), date(167, 2, 21)], {
      involved_companies: [], external_games: [{ external_game_source: 1, uid: '54321' }],
      cover: { image_id: 'co54321' }, artworks: [{ image_id: 'art54321' }],
      screenshots: [{ image_id: 'shot54321' }, { image_id: '../unsafe' }, { image_id: 'shot54321' }],
    }),
    game(3, 'Month only', [date(167, 2)]),
    game(4, 'DLC', [date(6, 2, 8)], { game_type: 1, external_games: [{ external_game_source: 1, uid: '12345' }] }),
    game(5, 'Unknown indie', [date(6, 2, 8)], { involved_companies: [] }),
    game(6, 'Later platform port', [date(167, 1, 12), date(6, 2, 8)]),
    game(7, 'Rumor', [date(6, 2, 8)], { game_status: { status: 'Rumored' } }),
    game(8, 'Year only', [{ ...date(6, 2), date_format: { format: 'YYYY' } }]),
  ];

  assert.equal((await call(adminPath)).status, 401);
  assert.equal((await call(refreshPath, 'POST', player)).status, 403);
  assert.equal((await call('/api/admin/release-calendar/2', 'PUT', player, { visibility: 'published' })).status, 403);
  assert.equal((await call('/api/community/release-calendar?month=2027-19')).status, 400);
  const response = await call(refreshPath, 'POST', admin);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.steamAvailable, true);
  assert.deepEqual(result.games.map(item => item.igdbId), [2, 1, 3]);
  assert.equal(result.games[0].steamRank, 2);
  assert.equal(result.games[0].suggestedBy, 'steam');
  assert.equal(result.games[0].release.day, '2027-02-17');
  assert.equal(result.games[0].platformDates[1].day, '2027-02-21');
  assert.equal(result.games[0].artworkUrl, '/api/community/igdb-image/t_1080p/art54321.jpg');
  assert.deepEqual(result.games[0].screenshotUrls, ['/api/community/igdb-image/t_1080p/shot54321.jpg']);
  assert.equal(result.games[2].release.day, null);
  assert.deepEqual((await (await call(publicPath)).json()).games, []);

  for (const id of [3, 2, 1]) {
    assert.equal((await call(`/api/admin/release-calendar/${id}`, 'PUT', admin, { visibility: 'published' })).status, 200);
  }
  const publicResponse = await call(publicPath);
  assert.equal(publicResponse.headers.get('Cache-Control'), 'no-store');
  const published = (await publicResponse.json()).games;
  assert.deepEqual(published.map(item => item.igdbId), [1, 2, 3]);
  assert.ok(published.every(item => !('visibility' in item) && !('steamRank' in item)));
  assert.equal((await call('/api/admin/release-calendar/2', 'PUT', admin, { visibility: 'hidden' })).status, 200);
  assert.deepEqual((await (await call(publicPath)).json()).games.map(item => item.igdbId), [1, 3]);
});

test('refresh keeps curation through Steam failures, postponements and month changes', async t => {
  const { admin, call, provider } = await fixture(t);
  provider.steamAvailable = false;
  provider.month = [game(1, 'Moving release', [date(6, 2, 4)]), game(2, 'Postponed release', [date(167, 2)])];
  let response = await call(refreshPath, 'POST', admin);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).steamAvailable, false);
  for (const id of [1, 2]) await call(`/api/admin/release-calendar/${id}`, 'PUT', admin, { visibility: 'published' });

  provider.month = [];
  provider.existing = [game(1, 'Moving release', [date(6, 3, 7)]), game(2, 'Postponed release', [])];
  provider.igdbAvailable = false;
  assert.equal((await call(refreshPath, 'POST', admin)).status, 502);
  assert.equal((await (await call(publicPath)).json()).games.length, 2);

  provider.igdbAvailable = true;
  response = await call(refreshPath, 'POST', admin);
  assert.equal(response.status, 200);
  const [postponed] = (await response.json()).games;
  assert.equal(postponed.igdbId, 2);
  assert.equal(postponed.release, null);
  assert.equal(postponed.visibility, 'published');
  assert.deepEqual((await (await call(publicPath)).json()).games, []);
  assert.equal((await (await call('/api/community/release-calendar?month=2027-03')).json()).games[0].igdbId, 1);

  provider.month = [game(2, 'Postponed release', [date(167, 2, 28)])];
  assert.equal((await call(refreshPath, 'POST', admin)).status, 200);
  assert.equal((await (await call(publicPath)).json()).games[0].release.day, '2027-02-28');
});

test('year curation finds late-year games, excludes month-only releases, and shares approval with the monthly app', async t => {
  const { admin, call, provider } = await fixture(t);
  const yearPath = '/api/admin/release-calendar?year=2027';
  const refreshYear = '/api/admin/release-calendar/refresh?year=2027';
  assert.equal((await call(yearPath)).status, 401);
  assert.equal((await call(`${yearPath}&month=2027-02`, 'GET', admin)).status, 400);
  assert.equal((await call('/api/admin/release-calendar?year=27', 'GET', admin)).status, 400);

  provider.month = [game(1, 'Game with month only', [date(6, 2)])];
  assert.equal((await call(refreshPath, 'POST', admin)).status, 200);
  provider.quarters['1,2,3'] = [...provider.month, game(2, 'Early release', [date(6, 3, 4)])];
  provider.quarters['10,11,12'] = [game(3, 'Late release', [date(167, 11, 5)])];
  const response = await call(refreshYear, 'POST', admin);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.year, '2027');
  assert.deepEqual(result.games.map(game => game.igdbId), [2, 3]);
  assert.equal((await (await call(adminPath, 'GET', admin)).json()).games[0].igdbId, 1);

  assert.equal((await call('/api/admin/release-calendar/3', 'PUT', admin, { visibility: 'published' })).status, 200);
  const november = '/api/community/release-calendar?month=2027-11';
  assert.equal((await (await call(november)).json()).games[0].release.day, '2027-11-05');

  provider.quarters['10,11,12'] = [game(3, 'Late release', [date(167, 11)])];
  assert.equal((await call(refreshYear, 'POST', admin)).status, 200);
  assert.deepEqual((await (await call(yearPath, 'GET', admin)).json()).games.map(game => game.igdbId), [2]);
  const [postponed] = (await (await call(november)).json()).games;
  assert.equal(postponed.igdbId, 3);
  assert.equal(postponed.release.day, null);
});

test('an automatic refresh records an empty result, while a manual refresh always fetches again', async t => {
  const { admin, call, provider } = await fixture(t);
  const automatic = `${refreshPath}&ifStale=1`;
  const before = await (await call(adminPath, 'GET', admin)).json();
  assert.equal(before.needsRefresh, true);
  assert.equal(before.lastRefreshedAt, null);
  assert.equal(provider.igdbRequests, 0);

  const empty = await (await call(automatic, 'POST', admin)).json();
  assert.deepEqual(empty.games, []);
  assert.equal(empty.needsRefresh, false);
  assert.ok(empty.lastRefreshedAt > 0);

  provider.month = [game(1, 'Newly announced date', [date(6, 2, 19)])];
  const cached = await (await call(automatic, 'POST', admin)).json();
  assert.equal(cached.lastRefreshedAt, empty.lastRefreshedAt);
  assert.deepEqual(cached.games, []);
  assert.equal(provider.igdbRequests, 1);

  const forced = await (await call(refreshPath, 'POST', admin)).json();
  assert.equal(provider.igdbRequests, 2);
  assert.equal(forced.games[0].release.day, '2027-02-19');
  assert.equal(forced.games[0].visibility, 'pending');
  assert.equal((await (await call('/api/admin/release-calendar?year=2027', 'GET', admin)).json()).needsRefresh, true);
});

test('a stale period stays retryable after an upstream failure and a rescheduled game keeps its approval', async t => {
  const { admin, call, provider, d1 } = await fixture(t);
  provider.month = [game(1, 'Rescheduled blockbuster', [date(6, 2, 19)])];
  assert.equal((await call(refreshPath, 'POST', admin)).status, 200);
  assert.equal((await call('/api/admin/release-calendar/1', 'PUT', admin, { visibility: 'published' })).status, 200);

  const old = Date.now() - 25 * 60 * 60 * 1000;
  await d1.prepare('UPDATE app_config SET value_json = ? WHERE key = ?')
    .bind(JSON.stringify({ lastRefreshedAt: old, steamAvailable: true }), `release_calendar_refresh:${month}`).run();
  provider.igdbAvailable = false;
  assert.equal((await call(`${refreshPath}&ifStale=1`, 'POST', admin)).status, 502);
  const failed = await (await call(adminPath, 'GET', admin)).json();
  assert.equal(failed.needsRefresh, true);
  assert.equal(failed.lastRefreshedAt, old);
  assert.equal(failed.games[0].visibility, 'published');

  provider.igdbAvailable = true;
  provider.month = [];
  provider.existing = [game(1, 'Rescheduled blockbuster', [date(6, 3, 7)])];
  const moved = await (await call(`${refreshPath}&ifStale=1`, 'POST', admin)).json();
  assert.equal(moved.needsRefresh, false);
  assert.deepEqual(moved.games, []);
  assert.ok(moved.lastRefreshedAt > old);
  const march = await (await call('/api/community/release-calendar?month=2027-03')).json();
  assert.equal(march.games[0].release.day, '2027-03-07');
});

test('release interest is private and Steam-confirmed launches send one notification per interested account and game', async t => {
  const { admin, player, call, provider, d1 } = await fixture(t);
  provider.month = [
    game(11, 'Upcoming one', [date(6, 2, 3)], { external_games: [{ external_game_source: 1, uid: '12345' }] }),
    game(12, 'Upcoming two', [date(6, 2, 6)], { external_games: [{ external_game_source: 1, uid: '54321' }] }),
  ];
  assert.equal((await call(refreshPath, 'POST', admin)).status, 200);
  const path = id => `/api/community/release-calendar/${id}/interest`;
  assert.equal((await call(path(11), 'PUT', player)).status, 404);
  for (const id of [11, 12]) {
    assert.equal((await call(`/api/admin/release-calendar/${id}`, 'PUT', admin, { visibility: 'published' })).status, 200);
    assert.equal((await call(path(id), 'PUT')).status, 401);
    assert.equal((await (await call(path(id), 'PUT', player)).json()).interested, true);
    assert.equal((await (await call(path(id), 'PUT', player)).json()).interested, true);
    assert.equal((await (await call(path(id), 'GET', admin)).json()).interested, false);
  }
  await call(path(11), 'PUT', admin);
  assert.equal((await (await call(path(11), 'DELETE', admin)).json()).interested, false);

  provider.steamLaunch.set('12345', false);
  // The second app's upstream entry is unavailable. Neither case is a launch.
  const { reconcileCalendarReleases } = await import('../worker/src/routes/release-calendar.ts');
  const authEnv = { DB: d1 };
  await reconcileCalendarReleases(authEnv, new Date('2027-02-10T12:00:00Z'));
  assert.deepEqual((await (await call('/api/community/notifications', 'GET', player)).json()).items, []);
  assert.equal((await (await call(path(11), 'GET', player)).json()).releasedAt, null);

  provider.steamLaunch.set('12345', true);
  provider.steamLaunch.set('54321', true);
  await reconcileCalendarReleases(authEnv, new Date('2027-02-10T13:00:00Z'));
  await reconcileCalendarReleases(authEnv, new Date('2027-02-10T14:00:00Z'));
  const { items } = await (await call('/api/community/notifications', 'GET', player)).json();
  assert.deepEqual(items.map(item => item.gameKey).sort(), ['12345', '54321']);
  assert.ok(items.every(item => item.kind === 'game_release' && item.postId === ''));
  assert.deepEqual((await (await call('/api/community/notifications', 'GET', admin)).json()).items, []);
  assert.ok((await (await call(publicPath)).json()).games.every(item => item.releasedAt === '2027-02-10T13:00:00.000Z'));
  assert.equal((await (await call(path(12), 'PUT', admin)).json()).interested, false);
});
