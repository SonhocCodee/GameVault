import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { ChatLive } from '../worker/src/index.ts';
import { createMockD1, createTestWorkerEnv, createTestSessionToken, authHeader } from './test-helpers-cloudflare.js';

async function setup(t) {
  const { env, d1 } = await createTestWorkerEnv();
  env.CHAT_DB = createMockD1(':memory:');
  await env.CHAT_DB.exec(readFileSync('worker/chat-migrations/0001_chat.sql', 'utf8'));
  t.after(() => { d1.sqlite.close(); env.CHAT_DB.sqlite.close(); });
  const hits = [];
  env.CHAT_LIVE = { idFromName: uid => uid, get: uid => ({
    fetch: async () => { hits.push(uid); return new Response(null, { status: 204 }); },
  }) };
  const tokens = {};
  for (const uid of ['a','b','c']) {
    const email = uid + '@example.org';
    await d1.prepare('INSERT INTO users(uid,email,display_name) VALUES (?,?,?)').bind(uid,email,uid).run();
    tokens[uid] = await createTestSessionToken({ uid,email });
  }
  async function call(uid, path, body, expected = 200) {
    const res = await worker.fetch(new Request('https://example.org/api/community/chat/' + path +
      (path.includes('?') ? '&' : '?') + 'as=' + uid, {
        headers: { ...authHeader(tokens[uid]), 'Content-Type': 'application/json' },
        method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      }), env);
    const data = await res.json();
    assert.equal(res.status, expected, JSON.stringify(data));
    return data;
  }
  return { call, hits, env };
}

const msg = { peer:'b', nonce:'test-0001', body:'Chơi không? 🎮' };

test('chat isolates pairs, retries once, rejects changed payload and keeps reads private', async t => {
  const { call,hits } = await setup(t);
  await call('guest','inbox',undefined,401);
  await call('a','inbox?as=b',undefined,403);
  const first = await call('a','messages',msg);
  assert.equal((await call('a','messages',msg)).id,first.id);
  await call('a','messages',{ ...msg,peer:'c' },409);
  await call('a','messages',{ ...msg,body:'changed' },409);
  assert.deepEqual(hits,['a','b']);
  assert.deepEqual(await call('c','inbox'),[]);
  assert.deepEqual((await call('c','messages?peer=b')).messages,[]);
  assert.equal((await call('b','inbox'))[0].unread,1);
  await call('b','read',{ peer:'a',id:first.id+1 });
  assert.equal((await call('b','inbox'))[0].unread,1);
  await call('b','read',{ peer:'a',id:first.id });
  assert.equal((await call('b','inbox'))[0].unread,0);
  assert.deepEqual(hits,['a','b','b']);
});

test('chat enforces bidirectional block and message limits', async t => {
  const { call,env } = await setup(t);
  await call('a','messages',{ ...msg,body:'x'.repeat(2001) },400);
  await call('a','messages',{ ...msg,peer:'a' },400);
  await call('a','messages',{ ...msg,peer:'missing' },403);
  await env.DB.prepare("INSERT INTO community_blocks(uid,blocked_uid) VALUES('c','a')").run();
  await call('a','messages',{ ...msg,peer:'c' },403);
  await call('c','messages',{ ...msg,peer:'a' },403);
  await call('b','block',{ peer:'a',blocked:true });
  await call('a','messages',msg,403);
  await call('b','messages',{ ...msg,peer:'a' },403);
  assert.equal((await call('b','messages?peer=a')).blocked,true);
  await call('b','block',{ peer:'a',blocked:false });
  await call('a','messages',msg);
});

test('chat returns the last 30 then older messages and rate limits per sender', async t => {
  const { call } = await setup(t);
  for (let i=0;i<40;i++) {
    const [uid,peer] = i%2 ? ['a','b'] : ['b','a'];
    await call(uid,'messages',{ ...msg,peer,nonce:'message-'+i });
  }
  await call('a','messages',msg,429);
  const latest = await call('a','messages?peer=b');
  assert.equal(latest.messages.length,30);
  assert.equal(latest.more,true);
  const prev = await call('a','messages?peer=b&before='+latest.messages[0].id);
  assert.equal(prev.more,false);
  assert.deepEqual([...prev.messages,...latest.messages].map(m=>m.id), Array.from({length:40},(_,i)=>i+1));
});

test('socket ticket binds a single account and sends no private payload', async t => {
  const { call,hits,env } = await setup(t);
  const { ticket } = await call('b','ticket',{});
  const upgrade = key => worker.fetch(new Request('https://example.org/api/community/chat/live?uid=c',
    { headers: { Upgrade:'websocket','Sec-WebSocket-Protocol':'gv-chat, '+key } }),env);
  assert.equal((await upgrade('invalid')).status,401);
  assert.equal((await upgrade(ticket)).status,204);
  assert.deepEqual(hits,['b']);
  const frames = [];
  const hub = new ChatLive({ getWebSockets:()=>[{ send:value=>frames.push(value) }] });
  hub.fetch(new Request('https://internal/sync',{method:'POST'}));
  assert.deepEqual(frames,['sync']);
});
