import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/index.ts';
import { createTestSessionToken, createTestWorkerEnv } from './test-helpers-cloudflare.js';

test('admin notices are public, protected against unauthorized changes, replaceable and expiring', async t => {
  const email = 'admin@example.com';
  const { env, d1 } = await createTestWorkerEnv({ env: { ADMIN_EMAILS: email } });
  t.after(() => d1.sqlite.close());
  const events = [];
  env.COMMUNITY_LIVE = {
    idFromName: name => name,
    get: () => ({ fetch: async request => {
      events.push(await request.json());
      return new Response(null, { status: 204 });
    } }),
  };
  const admin = await createTestSessionToken({ uid: 'admin', email, scope: 'admin' });
  const user = await createTestSessionToken({ uid: 'user', email: 'user@example.com' });
  const call = (method, path, body, token) => worker.fetch(new Request('https://example.com/api/community/' + path, {
    method,
    headers: {
      'Content-Type': 'application/json', Origin: 'https://example.com',
      ...(token === admin ? { Cookie: 'gv_admin_session=' + token } : token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  }), env);
  const read = async () => (await (await call('GET', 'notice')).json()).notice;
  const draft = { title: ' Tin mới ', body: 'Nội dung', days: 1 };
  const publish = data => call('PUT', 'admin/notice', data, admin);
  const remove = (id, token) => call('DELETE', 'admin/notice/' + id, undefined, token);
  assert.equal(await read(), null);
  assert.equal((await call('PUT', 'admin/notice', draft)).status, 401);
  assert.equal((await call('PUT', 'admin/notice', draft, user)).status, 403);
  for (const change of [{ title: ' ' }, { body: 'a'.repeat(3001) }, { days: -1 }]) {
    assert.equal((await publish({ ...draft, ...change })).status, 400);
  }
  assert.deepEqual(events, []);
  const first = (await (await publish(draft)).json()).notice;
  assert.deepEqual(events, [{ type: 'admin-notice-changed' }]);
  assert.equal(first.title, 'Tin mới');
  assert.equal(first.expiresAt - first.publishedAt, 86400000);
  assert.deepEqual(await read(), first);
  assert.equal((await remove(first.id, user)).status, 403);
  d1.sqlite.exec("UPDATE app_config SET value_json=json_set(value_json,'$.expiresAt',1) WHERE key='admin_notice'");
  assert.equal(await read(), null);
  const second = (await (await publish({ ...draft, days: 0 })).json()).notice;
  assert.notEqual(first.id, second.id);
  assert.equal(second.expiresAt, null);
  await remove(first.id, admin);
  assert.deepEqual(await read(), second);
  await remove(second.id, admin);
  assert.equal(events.length, 4);
  assert.equal(await read(), null);
});
