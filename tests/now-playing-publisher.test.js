import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NowPlayingPublisher, buildNowPlayingPayload } from '../src/main/now-playing.ts';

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
      startedAt: 'ignored',
    },
  );

  const nonSteamPayload = buildNowPlayingPayload({
    title: 'Liên Minh Huyền Thoại',
    steam_id: null,
    cover_url: 'https://example.com/lol.jpg',
  });
  assert.equal(nonSteamPayload?.gameKey, 't_leagueoflegends');
  assert.equal(nonSteamPayload?.coverUrl, 'https://example.com/lol.jpg');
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
