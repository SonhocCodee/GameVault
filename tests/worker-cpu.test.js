import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Router } from '../worker/src/router.ts';
import { getHmacKey } from '../worker/src/auth.ts';

test('literal routes honor method, registration order, regex and path parameters', () => {
  const router = new Router();
  const first = () => {};
  const second = () => {};
  router.get('/profile/:id', first);
  router.get('/profile/me', second);
  router.post('/profile/me', second);
  router.get('/a.b', first);
  router.get('/axb', second);
  router.get('/static', first);
  router.get('/static', second);
  assert.deepEqual(router.match('GET', '/profile/me/'), { handler: first, params: { id: 'me' } });
  assert.equal(router.match('get', '/axb').handler, first);
  assert.equal(router.match('POST', '/profile/me').handler, second);
  assert.equal(router.match('GET', '/static/').handler, first);
  assert.equal(router.match('DELETE', '/static'), null);
});

test('key reuse respects secret rotation', async () => {
  const first = await getHmacKey('test-a');
  assert.equal(first.extractable, false);
  assert.equal(await getHmacKey('test-a'), first);
  const second = await getHmacKey('test-b');
  assert.notEqual(second, first);
  assert.notEqual(await getHmacKey('test-a'), second);
});
