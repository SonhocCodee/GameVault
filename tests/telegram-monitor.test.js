import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const bundle = await build({entryPoints:['worker/src/telegram-monitor.ts'],bundle:true,format:'esm',write:false});
const { tick, default:worker } = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

function setup(t) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE game_covers(game_key TEXT PRIMARY KEY,title TEXT,cover_url TEXT,banner_url TEXT);
    CREATE TABLE image_store(key TEXT PRIMARY KEY,data BLOB,mime_type TEXT);`);
  for (const file of ['0012_bug_reports','0013_bug_report_screenshots','0051_telegram','0051_telegram'])
    db.exec(readFileSync('worker/migrations/'+file+'.sql','utf8'));
  let queries = 0;
  const DB = {
    prepare(sql) {
      const stmt = db.prepare(sql);
      let params = [];
      return {
        bind(...args){ params=args; return this; },
        async first(key){ queries++; const row=stmt.get(...params); return key ? row?.[key] : row; },
        async all(){ queries++; return {results:stmt.all(...params)}; },
        async run(){ queries++; return {meta:stmt.run(...params)}; }
      };
    },
    batch(rows){return Promise.all(rows.map(r=>r.run()));}
  };
  const env = {DB,TELEGRAM_CHAT_ID:'-123',TELEGRAM_BOT_TOKEN:'123:fake'};
  const messages = [];
  const flags = {online:true,send:true,probes:0};
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if(url.endsWith('/api/health')) {
      flags.probes++;
      return Response.json({status:flags.online?'ok':'bad'});
    }
    assert.ok(url.endsWith('/sendMessage'));
    if (flags.send) messages.push(JSON.parse(options.body).text);
    return Response.json({ok:flags.send});
  });
  t.after(()=>db.close());
  return {env,db,messages,flags,queries:()=>queries,run:(minutes=0)=>tick(env,Date.UTC(2026,11,23,2,minutes))};
}

test('webhook authenticates both Telegram and owner, serves commands and schedules scans',async t=>{
  const {env,db,run}=setup(t);
  env.TELEGRAM_ORIGIN='https://example.org';
  env.TELEGRAM_CHAT_ID='123';
  db.exec(`CREATE TABLE users(created_at TEXT,is_online INTEGER,last_active_at TEXT);
    UPDATE telegram_monitor SET images=1;
    INSERT INTO bug_reports(uid,title,description) VALUES('a','Crash','test')`);
  let header;
  const replies=[];
  globalThis.fetch.mock.mockImplementation(async(url,init)=>{
    if(url.endsWith('/health')) return Response.json({status:'ok'});
    const body=JSON.parse(init.body);
    if(url.endsWith('/setWebhook')) header=body.secret_token;
    if(url.endsWith('/sendMessage')) replies.push(body.text);
    return Response.json({ok:true});
  });
  await run();
  assert.ok(header);
  const post=(text,id=123,key=header)=>worker.fetch(new Request('https://example.org/telegram',{
    method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':key},
    body:JSON.stringify({message:{chat:{id:123,type:'private'},from:{id},date:Date.now()/1000,text}})
  }),env);
  assert.equal((await post('/start',123,'bad')).status,404);
  await post('/start',456);
  assert.equal(replies.length,0);
  for(const cmd of ['/start','/help','/users','/report','/stats','/settings','/images','/scan','/status','🐛 Báo lỗi','/bug 1']){
    await post(cmd);
    assert.doesNotMatch(replies.at(-1),/Không thể đọc|Dùng \/help/);
  }
  assert.match(replies.at(-1),/Crash/);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM telegram_monitor').get().state).next,0);
});

test('admin opt-in skips existing bugs, rejects unauthorized edits and throttles tests',async t=>{
  const {env,db,run,messages}=setup(t);
  const built=await build({entryPoints:['worker/src/routes/telegram.ts'],write:false,bundle:true,format:'esm',
    plugins:[{name:'mock-auth',setup(b){
      b.onResolve({filter:/\/auth\.ts$/},()=>({path:'auth',namespace:'stub'}));
      b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:
        "export const authenticate=r=>r.headers.get('user'); export const isAdminUser=u=>u==='admin';"}));
    }}]});
  const {telegramSettings}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].contents).toString('base64'));
  const post=(body,user='admin')=>telegramSettings(new Request('https://example.org/api/admin/telegram',{
    method:'POST',headers:{user,'Content-Type':'application/json'},body:JSON.stringify(body)
  }),env);
  const options={bugs:true,images:false,daily:false,api:false,hour:8};
  assert.equal((await post(options,'guest')).status,403);
  assert.equal((await post({...options,hour:24})).status,400);
  db.exec("INSERT INTO bug_reports(uid,title,description) VALUES('a','old','x')");
  assert.equal((await post(options)).status,200);
  db.exec("INSERT INTO bug_reports(uid,title,description) VALUES('a','new','x')");
  await post(options);
  await run();
  assert.equal(messages.length,1);
  assert.doesNotMatch(messages[0],/old/);
  assert.match(messages[0],/new/);
  assert.equal((await post({test:true})).status,200);
  assert.equal((await post({test:true})).status,429);
});

test('one day with 428 games, three incomplete and all subscriptions enabled',async t=>{
  const {db,run,queries,messages,flags}=setup(t);
  db.exec(`UPDATE telegram_monitor SET bugs=1,images=1,api=1,daily=1;
    INSERT INTO image_store VALUES('ok',x'0102','image/png');
    WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<428)
    INSERT INTO game_covers SELECT printf('%03d',n),'Game',CASE WHEN n>3 THEN '/api/images/ok' END,'/api/images/ok' FROM numbers;`);
  const start=db.prepare('SELECT total_changes() AS n').get().n;
  for(let i=0;i<1440;i++) await run(i);
  const changes=db.prepare('SELECT total_changes() AS n').get().n-start;
  t.diagnostic(queries()+' SQL statements, '+changes+' row changes');
  assert.equal(messages.filter(m=>m.includes('🖼')).length,1);
  assert.equal(flags.probes,288);
  assert.ok(changes<600);
  assert.ok(queries()<2600);
  const state=JSON.parse(db.prepare('SELECT state FROM telegram_monitor').get().state);
  assert.equal(state.completed,Date.UTC(2026,11,23,2,1080+53*5));
});

test('three shards and legacy fallback, idle tick and fast new bug delivery',async t=>{
  const {db,env,run,messages,queries}=setup(t);
  for(let i=1;i<=3;i++) env['IMAGE_DB_'+i]=env.DB;
  db.exec(`UPDATE telegram_monitor SET images=1,bugs=1,api=1;
    INSERT INTO image_store VALUES ('s1_a',x'01','image/png'),('s2_b',x'02','image/png'),('s3_c',x'03','image/png'),('old',x'04','image/png');
    INSERT INTO game_covers VALUES ('a','A','/api/images/s1_a','/api/images/s2_b'),('b','B','/api/images/s3_c','/api/images/old');`);
  await run();
  assert.equal(queries(),9);
  const before=db.prepare('SELECT total_changes() AS n').get().n;
  await run(1);
  assert.equal(queries(),10);
  assert.equal(db.prepare('SELECT total_changes() AS n').get().n,before);
  db.exec("INSERT INTO bug_reports(uid,title,description) VALUES('a','urgent','x')");
  await run(2);
  assert.match(messages[0],/urgent/);
  assert.equal(JSON.parse(db.prepare('SELECT state FROM telegram_monitor').get().state).completed,Date.UTC(2026,11,23,2));
});

test('disabled, test message, failed Telegram retry, daily and bug deduplication',async t=>{
  const {db,messages,run,flags,queries}=setup(t);
  await run();
  assert.equal(queries(),1);
  db.exec(`UPDATE telegram_monitor SET bugs=1,daily=1,test=1;
    INSERT INTO bug_reports(uid,title,description,log_text) VALUES('a','Crash','private','private')`);
  flags.send=false;
  await run(1);
  assert.equal(messages.length,0);
  flags.send=true;
  db.exec('UPDATE telegram_monitor SET test=1');
  await run(2);
  await run(3);
  assert.equal(messages.length,3);
  assert.match(messages[1],/Crash/);
  assert.doesNotMatch(messages.join(''),/private/);
});

test('three retries, suppression, recovery, recurrence, and bounded scan',async t=>{
  const {db,messages,run,queries}=setup(t);
  db.exec(`UPDATE telegram_monitor SET images=1;
    INSERT INTO game_covers VALUES('a','Test','/api/images/missing',NULL)`);
  for(let i=0;i<3;i++) await run(i);
  assert.equal(messages.length,0);
  await run(3);
  assert.equal(messages.length,1);
  await run(364);
  assert.equal(messages.length,1);
  db.exec(`INSERT INTO image_store VALUES('ok',x'0102','image/png');
    UPDATE game_covers SET cover_url='/api/images/ok',banner_url='/api/images/ok';
    INSERT INTO game_covers SELECT 'b','B',cover_url,banner_url FROM game_covers WHERE game_key='a';
    INSERT INTO game_covers SELECT 'c','C',cover_url,banner_url FROM game_covers WHERE game_key='a';`);
  const start=queries();
  await run(725);
  t.diagnostic('Three local games with one recovery: '+(queries()-start)+' SQL statements');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM telegram_images').get().n,0);
  await run(726);
  db.exec("UPDATE game_covers SET cover_url=NULL WHERE game_key='a'");
  await run(1087);
  assert.equal(messages.length,2);
});

test('outage, recovery and repeated 5xx',async t=>{
  const {db,messages,run,flags}=setup(t);
  db.exec('UPDATE telegram_monitor SET api=1');
  flags.online=false;
  await run(); await run(1); await run(2);
  assert.equal(messages.length,1);
  flags.online=true;
  await run(3);
  assert.equal(messages.length,2);
  const m=Date.UTC(2026,11,23,2,4)/60000;
  db.exec('INSERT INTO telegram_errors VALUES('+m+'),('+(m-1)+')');
  await run(4); await run(5);
  assert.equal(messages.length,3);
});
