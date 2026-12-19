import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { ChatLive } from '../worker/src/index.ts';
import { createMockD1, createTestWorkerEnv, createTestSessionToken, authHeader } from './test-helpers-cloudflare.js';

async function setup(t) {
  const { env, d1 } = await createTestWorkerEnv();
  env.CHAT_DB = createMockD1(':memory:');
  await env.CHAT_DB.exec(readFileSync('worker/chat-migrations/0001_chat.sql', 'utf8'));
  await env.CHAT_DB.exec(readFileSync('worker/chat-migrations/0002_chat_images.sql', 'utf8'));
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
  return { call, hits, env, tokens };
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

test('images are private, lazy, size limited and expire without deleting history', async t => {
  const { call, env } = await setup(t);
  const image = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAUAmJaQAA3AA/v02aAA=';
  const photo = { peer: 'b', nonce: 'image-001', image };
  await call('a', 'messages', { ...photo, image: 'invalid' }, 400);
  await call('a', 'messages', { ...photo, image: 'A'.repeat(88000) }, 400);
  const saved = await call('a', 'messages', photo);
  assert.equal(saved.image, 1);
  assert.equal((await call('a','messages',photo)).id, saved.id);
  const url = 'image?id=' + saved.id;
  assert.equal((await call('b',url)).image, image);
  await call('c',url,undefined,404);
  assert.equal((await call('b','messages?peer=a')).messages[0].image, 1);
  await env.CHAT_DB.exec('UPDATE chat_images SET expires=0');
  await call('a',url,undefined,404);
  await worker.scheduled({cron:'15 * * * *'}, env);
  assert.equal(await env.CHAT_DB.prepare('SELECT count(*) AS n FROM chat_images').first('n'), 0);
  await call('b','block',{ peer:'a', blocked:true });
  await call('a','messages',{ ...photo, nonce:'image-002' },403);
  assert.equal((await call('b','messages?peer=a')).messages.length,1);
});

test('separate chat image storage accepts only private idempotent requests and preserves legacy photos', async t => {
  const { call, env } = await setup(t);
  const image = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAUAmJaQAA3AA/v02aAA=';
  const legacy = await call('a','messages',{peer:'b',nonce:'legacy-01',image});
  const blobs = env.CHAT_IMAGE_DB = createMockD1(':memory:');
  await blobs.exec(readFileSync('worker/chat-image-migrations/0001_chat_blobs.sql', 'utf8'));
  t.after(() => blobs.sqlite.close());
  assert.equal((await call('b','image?id='+legacy.id)).image,image);
  const photo = {peer:'b',nonce:'modern-01',image};
  const saved = await call('a','messages',photo);
  assert.equal((await call('a','messages',photo)).id,saved.id);
  await call('a','messages',{...photo,image:image.slice(0,-4)+'bAA='},409);
  assert.equal(await env.CHAT_DB.prepare('SELECT count(*) AS n FROM chat_images').first('n'),1);
  const url = 'image?id='+saved.id;
  assert.equal((await call('b',url)).image,image);
  await call('c',url,undefined,404);
  await call('b','block',{peer:'a',blocked:true});
  await call('a','messages',{...photo,nonce:'blocked-01'},403);
  assert.equal(await blobs.prepare('SELECT count(*) AS n FROM chat_image_blobs').first('n'),1);
  await blobs.exec('UPDATE chat_image_blobs SET expires=0');
  await call('b',url,undefined,404);
});

test('uncommitted dedicated images remain private and expire even after failed delivery', async t => {
  const { call, env } = await setup(t);
  const blobs = env.CHAT_IMAGE_DB = createMockD1(':memory:');
  await blobs.exec(readFileSync('worker/chat-image-migrations/0001_chat_blobs.sql', 'utf8'));
  t.after(() => blobs.sqlite.close());
  const image = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAUAmJaQAA3AA/v02aAA=';
  await env.CHAT_DB.exec("CREATE TRIGGER refuse BEFORE INSERT ON messages BEGIN SELECT RAISE(IGNORE); END;");
  await call('a','messages',{peer:'b',nonce:'ignored-01',image},403);
  await call('b','image?id=1',undefined,404);
  const count = () => blobs.prepare('SELECT count(*) AS n FROM chat_image_blobs').first('n');
  assert.equal(await count(),1);
  await blobs.exec('UPDATE chat_image_blobs SET expires=0');
  await worker.scheduled({cron:'15 * * * *'}, env);
  assert.equal(await count(),0);
});

test('chat image blobs enforce legacy capacity while allowing duplicate key retries', async t => {
  const { env } = await setup(t);
  const imageDb = env.CHAT_IMAGE_DB = createMockD1(':memory:');
  await imageDb.exec(readFileSync('worker/chat-image-migrations/0001_chat_blobs.sql', 'utf8'));
  t.after(() => imageDb.sqlite.close());
  const insert = (values) => imageDb.prepare(`INSERT INTO chat_image_blobs(sender,nonce,peer,expires,data) VALUES ${values}`).run();
  for (let start = 0; start < 2000; start += 500) {
    const values = Array.from({ length: 500 }, (_, j) => {
      const i = start + j;
      return `('filler','nonce-${i}','b',9999999999999,X'00')`;
    }).join(',');
    await insert(values);
  }
  assert.equal(await imageDb.prepare('SELECT count(*) AS n FROM chat_image_blobs').first('n'), 2000);
  await assert.rejects(() => insert("('filler','nonce-new','b',9999999999999,X'00')"), /chat image capacity/);
  await imageDb.prepare(`INSERT INTO chat_image_blobs(sender,nonce,peer,expires,data)
    VALUES ('filler','nonce-1','b',9999999999998,X'00')
    ON CONFLICT(sender,nonce) DO UPDATE SET expires=excluded.expires`).run();
  assert.equal(await imageDb.prepare("SELECT expires FROM chat_image_blobs WHERE sender='filler' AND nonce='nonce-1'").first('expires'), 9999999999998);
  await imageDb.prepare(`INSERT OR IGNORE INTO chat_image_blobs(sender,nonce,peer,expires,data)
    VALUES ('filler','nonce-2','b',9999999999998,X'00')`).run();
  assert.equal(await imageDb.prepare('SELECT count(*) AS n FROM chat_image_blobs').first('n'), 2000);
});

test('Discord off sends direct invitations to unblocked players only', async t => {
  const { call, env, tokens } = await setup(t);
  await env.DB.exec("INSERT OR IGNORE INTO community_profiles(uid,nickname) VALUES ('b','Bob'),('c','Carol')");
  await call('c','block',{ peer:'a', blocked:true });
  const post = (path, body) => worker.fetch(new Request('https://example.org/api/community/' + path, {
    method:'POST', headers:{ ...authHeader(tokens.a), 'Content-Type':'application/json' }, body:JSON.stringify(body),
  }),env);
  assert.equal((await post('me/discord/oauth/start',{})).status,403);
  assert.equal((await post('invites/send',{broadcastAll:true})).status,400);
  const res = await post('invites/send',{title:'Portal',targetUids:['b','c'],note:'8 giờ nhé'});
  const data = await res.json();
  assert.deepEqual(data.targetUids,['b'],JSON.stringify(data));
  assert.equal(data.discordSent,false);
  assert.match((await call('b','inbox'))[0].body,/Portal.*\n8 giờ nhé/);
  assert.deepEqual(await call('c','inbox'),[]);
});
