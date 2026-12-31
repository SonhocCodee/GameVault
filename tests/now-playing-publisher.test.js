import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NOW_PLAYING_DEBOUNCE_MS,
  NowPlayingPublisher,
  buildNowPlayingPayload,
  pickPrimaryNowPlayingGame,
} from '../src/main/now-playing.ts';

test('publisher shares only a bare process name with version while sharing is enabled', async () => {
  const sent = [];
  const publisher = new NowPlayingPublisher({
    send: async payload => { sent.push(payload); },
    isLoggedIn: () => true,
    isSharingEnabled: () => true,
    debounceMs: 0,
  });
  publisher.syncActiveGame({ title: 'Test Game', steam_id: 123 }, undefined, {
    processName: 'Test.EXE', appVersion: '1.0.71',
  });
  assert.equal(sent[0].exeName, 'Test.EXE');
  assert.equal(sent[0].appVersion, '1.0.71');
  publisher.syncActiveGame({ title: 'Second Game', steam_id: 321 }, undefined, {
    processName: 'C:\\Private\\Test.exe',
  });
  assert.equal(sent[1].exeName, undefined);
  await publisher.clearNow();
});

test('buildNowPlayingPayload filters non-games, normalizes keys, and strips local cover paths', () => {
  assert.equal(buildNowPlayingPayload(null), null);
  assert.equal(buildNowPlayingPayload({ title: 'Easy Anti-Cheat Bootstrapper', steam_id: null, cover_url: null }), null);
  assert.equal(buildNowPlayingPayload({ title: 'CrashReportClient', steam_id: null, cover_url: null }), null);

  const steamPayload = buildNowPlayingPayload({
    title: 'Elden Ring',
    steam_id: 1245620,
    cover_url: 'game-media://covers/elden.jpg',
  });
  assert.deepEqual(
    { ...steamPayload, startedAt: 'ignored' },
    {
      playing: true,
      gameKey: '1245620',
      title: 'Elden Ring',
      steamId: 1245620,
      coverUrl: null,
      bannerUrl: null,
      startedAt: 'ignored',
    },
  );

  const nonSteamPayload = buildNowPlayingPayload({
    title: 'Liên Minh Huyền Thoại',
    steam_id: null,
    cover_url: 'https://example.com/lol.jpg',
    banner_url: 'https://example.com/lol-banner.jpg',
  });
  assert.equal(nonSteamPayload?.gameKey, 't_leagueoflegends');
  assert.equal(nonSteamPayload?.coverUrl, 'https://example.com/lol.jpg');
  assert.equal(nonSteamPayload?.bannerUrl, 'https://example.com/lol-banner.jpg');
});

test('NowPlayingPublisher debounces start, refreshes periodically, clears on exit or privacy opt-out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });

  const sent = [];
  let loggedIn = true;
  let sharingEnabled = true;

  const publisher = new NowPlayingPublisher({
    send: async (payload) => {
      sent.push(payload);
    },
    isLoggedIn: () => loggedIn,
    isSharingEnabled: () => sharingEnabled,
    debounceMs: 15_000,
    refreshMs: 60_000,
  });

  // Start playing: nothing sent before debounce completes
  publisher.syncActiveGame({ title: 'Hollow Knight', steam_id: 367520, cover_url: '/api/images/hk.jpg' });
  assert.equal(sent.length, 0);

  // Quick exit before 15s -> nothing sent at all
  publisher.syncActiveGame(null, undefined, { immediate: true });
  t.mock.timers.tick(20_000);
  await Promise.resolve();
  assert.equal(sent.length, 0);

  // Start playing and wait past debounce -> publishes once
  publisher.syncActiveGame({ title: 'Hollow Knight', steam_id: 367520, cover_url: '/api/images/hk.jpg' });
  t.mock.timers.tick(15_000);
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].playing, true);
  assert.equal(sent[0].gameKey, '367520');

  // Calling syncActiveGame again for the same game does not emit duplicate request
  publisher.syncActiveGame({ title: 'Hollow Knight', steam_id: 367520, cover_url: '/api/images/hk.jpg' });
  assert.equal(sent.length, 1);

  // Periodic refresh fires after 60s
  t.mock.timers.tick(60_000);
  await Promise.resolve();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].playing, true);

  // Disabling privacy setting clears immediately
  sharingEnabled = false;
  await publisher.clearNow();
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2], { playing: false });

  // No further refreshes occur once cleared
  t.mock.timers.tick(120_000);
  await Promise.resolve();
  assert.equal(sent.length, 3);
});

test('DEFAULT_NOW_PLAYING_DEBOUNCE_MS is 3 seconds and pickPrimaryNowPlayingGame supports sessions, lobbies, and focus switching', () => {
  assert.equal(DEFAULT_NOW_PLAYING_DEBOUNCE_MS, 3_000);
  assert.equal(pickPrimaryNowPlayingGame(null, () => null), null);
  assert.equal(pickPrimaryNowPlayingGame({ activeGames: [] }, () => null), null);

  // Real local session resolves DB record
  const localGames = new Map([
    [10, { id: 10, title: 'VALORANT', steam_id: null, cover_url: '/api/images/val.jpg' }],
    [20, { id: 20, title: 'Elden Ring', steam_id: 1245620, cover_url: 'https://example.com/er.jpg' }],
  ]);
  const pickedSession = pickPrimaryNowPlayingGame(
    {
      activeGames: [
        {
          gameId: 10,
          title: 'VALORANT',
          processName: 'VALORANT-Win64-Shipping.exe',
          pid: 123,
          sessionStartTime: '2026-12-08T06:00:00.000Z',
          isFocused: true,
        },
        {
          gameId: 20,
          title: 'Elden Ring',
          processName: 'eldenring.exe',
          pid: 456,
          sessionStartTime: '2026-12-08T05:00:00.000Z',
          isFocused: false,
        },
      ],
    },
    (id) => localGames.get(id) ?? null,
  );
  assert.equal(pickedSession?.game.title, 'VALORANT');
  assert.equal(pickedSession?.game.cover_url, '/api/images/val.jpg');
  assert.equal(pickedSession?.startedAt?.toISOString(), '2026-12-08T06:00:00.000Z');

  // Alt+Tab focus switch to second game updates primary game
  const pickedSwitched = pickPrimaryNowPlayingGame(
    {
      activeGames: [
        {
          gameId: 20,
          title: 'Elden Ring',
          processName: 'eldenring.exe',
          pid: 456,
          sessionStartTime: '2026-12-08T05:00:00.000Z',
          isFocused: true,
        },
      ],
    },
    (id) => localGames.get(id) ?? null,
  );
  assert.equal(pickedSwitched?.game.title, 'Elden Ring');
  assert.equal(pickedSwitched?.game.steam_id, 1245620);

  // Lobby presence without local DB game (gameId: 0) still reports active game title
  const pickedLobby = pickPrimaryNowPlayingGame(
    {
      activeGames: [
        {
          gameId: 0,
          title: 'League of Legends',
          processName: 'LeagueClientUx.exe',
          pid: 789,
          sessionStartTime: '2026-12-08T06:10:00.000Z',
          isFocused: true,
          state: 'lobby',
          trackingPlaytime: false,
        },
      ],
    },
    () => null,
  );
  assert.deepEqual(pickedLobby?.game, {
    title: 'League of Legends',
    steam_id: undefined,
    cover_url: undefined,
    banner_url: undefined,
  });
});
