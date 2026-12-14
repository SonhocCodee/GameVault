import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/src/index.ts';
import { createTestSessionToken, createTestWorkerEnv } from './test-helpers-cloudflare.js';

async function fixture(shared = false) {
  const {env,d1} = await createTestWorkerEnv();
  const db = d1.sqlite;
  for (const file of ['0021_gamevault_shop','0033_shop_keep_earning_when_closed','0034_shop_missions','0035_shop_referrals']) {
    db.exec(readFileSync(new URL('../worker/migrations/'+file+'.sql',import.meta.url),'utf8'));
  }
  db.exec("UPDATE shop_config SET enabled=1,launched_at=datetime('now','-6 days')");
  const tokens = {};
  for (const uid of ['a','b','admin']) {
    const email = uid==='admin'?'son6232000@gmail.com':uid+'@example.com';
    db.prepare('INSERT INTO users(uid,email) VALUES(?,?)').run(uid,email);
    tokens[uid] = await createTestSessionToken({uid,email});
  }
  const call = (uid,body,admin=false) => worker.fetch(new Request(
    'https://example.com/api/community/shop/'+(admin?'admin/':'')+'referrals',{
      method:body?'POST':'GET', body:JSON.stringify(body),
      headers:{Authorization:'Bearer '+tokens[uid],'X-GameVault-Device':'device-'+(shared?'a':uid[0]).repeat(56)},
    }),env);
  const res = await call('a');
  assert.equal(res.status,200);
  const {code} = await res.json();
  assert.match(code,/^GV-[A-Z0-9]{8}$/);
  const qualify = () => db.exec(`
    UPDATE shop_referrals SET created=unixepoch('now','-4 days');
    INSERT INTO user_library(uid,game_key,title) VALUES('b','42','Example');
    INSERT INTO shop_play_windows VALUES
      ('b',date('now','+7 hours','-2 days'),0,1800),
      ('b',date('now','+7 hours','-2 days'),600,1800),
      ('b',date('now','+7 hours','-1 day'),0,1800);`);
  const rewards = () => db.prepare("SELECT amount FROM shop_ledger WHERE reason LIKE 'referral_%' ORDER BY uid").all().map(r=>r.amount);
  const post = (uid,path,body) => worker.fetch(new Request(
    'https://example.com/api/community/shop/'+path, {
      method:'POST', headers:{Authorization:'Bearer '+tokens[uid]}, body:JSON.stringify(body),
    }),env);
  return {db,call,code,qualify,rewards,post};
}

test('two tracked sessions fund exactly one paid game theme, even with replayed uploads',async()=>{
  const {db,call,post,code,rewards} = await fixture();
  const now = Math.floor(Date.now()/1000);
  assert.equal((await call('b',{code})).status,200);
  db.exec(`UPDATE shop_referrals SET created=unixepoch('now','-2 days');
    INSERT INTO user_library(uid,game_key,title) VALUES('b','42','Example');`);
  const session = end => ({windows:Array.from({length:15},(_,i)=>({
    start:end-(i+1)*120,end:end-i*120,
  }))});
  assert.equal((await post('b','play',session(now-86400))).status,200);
  assert.deepEqual(rewards(),[]);
  for (let i=0;i<2;i++) assert.equal((await post('b','play',session(now))).status,200);
  assert.deepEqual(rewards(),[400,200]);
  const purchase = await post('a','purchase',{itemId:'theme-elden-ring'});
  assert.equal(purchase.status,200);
  const state = await purchase.json();
  assert.ok(state.owned.includes('theme-elden-ring'));
  assert.equal(state.balance,0);
  assert.equal((await post('a','purchase',{itemId:'theme-hollow-knight'})).status,409);
});

test('failure on the second credit rolls back both rewards and allows retry',async()=>{
  const {db,call,code,qualify,rewards} = await fixture();
  await call('b',{code});
  qualify();
  db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON shop_ledger
    WHEN NEW.reason='referral_invitee' BEGIN SELECT RAISE(ABORT,'simulated failure'); END;`);
  assert.equal((await call('b')).status,503);
  assert.deepEqual(rewards(),[]);
  assert.equal(db.prepare('SELECT status FROM shop_referrals').get().status,'pending');
  db.exec('DROP TRIGGER fail_second');
  assert.equal((await call('b')).status,200);
  assert.deepEqual(rewards(),[400,200]);
});

test('one immutable referral per new account, no self referrals or late claims',async()=>{
  const {db,call,code} = await fixture();
  assert.equal((await call('a',{code})).status,409);
  db.exec("UPDATE users SET created_at=datetime('now','-7 days') WHERE uid='b'");
  assert.equal((await call('b',{code})).status,409);
  db.exec("UPDATE users SET created_at=datetime('now') WHERE uid='b'");
  assert.equal((await call('b',{code})).status,200);
  assert.equal((await call('b',{code})).status,409);
  db.exec("UPDATE shop_referrals SET expires=unixepoch()-1");
  assert.equal((await (await call('b')).json()).incoming.status,'expired');
});

test('merged activity after acceptance, game and two days required, atomic single payout',async()=>{
  const {db,call,code,qualify,rewards} = await fixture();
  assert.equal((await call('b',{code})).status,200);
  qualify();
  db.exec("UPDATE shop_referrals SET created=unixepoch()");
  assert.equal((await (await call('b')).json()).incoming.minutes,0);
  db.exec("UPDATE shop_referrals SET created=unixepoch('now','-4 days'); UPDATE shop_play_windows SET ends=1799 WHERE ends=1800");
  assert.equal((await (await call('b')).json()).incoming.minutes,59);
  db.exec("UPDATE shop_play_windows SET ends=1800; UPDATE user_library SET is_deleted=1");
  assert.equal((await (await call('b')).json()).incoming.status,'pending');
  assert.deepEqual(rewards(),[]);
  db.exec("UPDATE user_library SET is_deleted=0");
  await Promise.all([call('b'),call('b')]);
  assert.deepEqual(rewards(),[400,200]);
  assert.equal((await (await call('a')).json()).earned,400);
});

for (const shared of [true,false]) test(shared?'shared device held for admin approval':'sixth payment held for review and rejected',async()=>{
  const {call,db,code,qualify,rewards} = await fixture(shared);
  await call('b',{code});
  qualify();
  if (!shared) for(let n=0;n<5;n++) db.prepare("INSERT INTO shop_referrals(invitee,inviter,status,paid) VALUES(?,'a','paid',unixepoch())").run('other'+n);
  assert.equal((await (await call('b')).json()).incoming.status,'review');
  assert.deepEqual(rewards(),[]);
  const decision = {invitee:'b',approve:shared};
  assert.equal((await call('a',decision,true)).status,403);
  assert.equal((await call('admin',decision,true)).status,200);
  assert.equal((await call('admin',decision,true)).status,409);
  assert.deepEqual(rewards(),shared?[400,200]:[]);
});
