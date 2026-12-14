import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCommunity, loadDetail, loadPower } from '../src/renderer/page-data.ts';

test('detail starts both reads together and keeps the game if session history fails', async () => {
  const game = Promise.withResolvers();
  const requests = [];
  const result = loadDetail({
    getGameById(id) { requests.push(['game', id]); return game.promise; },
    async getSessions(id) { requests.push(['sessions', id]); throw Error('unavailable'); },
  }, 42);
  assert.deepEqual(requests, [['game', 42], ['sessions', 42]]);
  game.resolve({ id: 42 });
  assert.deepEqual(await result, [{ id: 42 }, []]);
});

test('power can show the dashboard without a live snapshot', async () => {
  const dashboard = { dailySeries: [] };
  const result = await loadPower({
    async getLivePowerSnapshot() { throw Error('offline'); },
    async getPowerStats() { return dashboard; },
  });
  assert.deepEqual(result, [null, dashboard]);
});

test('community connection errors are renderable without rejecting navigation', async () => {
  const error = Error('disconnected');
  const result = await loadCommunity({
    async getCommunityBaseUrl() { throw error; },
    async getGames() { return []; },
  });
  assert.equal(result.error, error);
});
