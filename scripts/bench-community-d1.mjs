// Run with node --experimental-strip-types scripts/bench-community-d1.mjs [users] [gamesPerUser].
// Add --day after both numbers for a simulated day of requests at a single cache location.
// Requires Miniflare (locally installed, or on NODE_PATH). No production bindings.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/src/index.ts';
import { createTestSessionToken } from '../tests/test-helpers-cloudflare.js';

const { Miniflare, convertV4MiniflareOptions = options => options } = createRequire(import.meta.url)('miniflare');
const users = Number(process.argv[2] ?? 1000);
const games = Number(process.argv[3] ?? 20);
if (![users, games].every(n => Number.isSafeInteger(n) && n > 0 && n <= 10000)) {
  throw new Error('Expected positive integer user and game counts');
}
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: 'export default {}', d1Databases: ['DB'], d1Persist: false,
  compatibilityDate: '2026-01-01',
}));
try {
  const db = await mf.getD1Database('DB');
  const schema = new DatabaseSync(':memory:');
  schema.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'));
  const ddl = schema.prepare('SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE ? ORDER BY rowid').all('sqlite_%');
  schema.close();
  await db.batch(ddl.map(({ sql }) => db.prepare(sql)));
  await db.prepare('INSERT INTO admin_user_count(id,total) VALUES (1,0)').run();
  const catalog = Math.max(300, games);
  await db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?)
    INSERT INTO game_covers(game_key,title,steam_id) SELECT i,'Game '||i,i FROM n`).bind(catalog).run();
  await db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?)
    INSERT INTO users(uid) SELECT i FROM n`).bind(users).run();
  await db.prepare('INSERT INTO community_profiles(uid,nickname) SELECT uid,uid FROM users').run();
  await db.prepare(`INSERT INTO community_library(uid,game_key,title,steam_id,status,playtime_minutes)
    SELECT u.uid,c.game_key,c.title,c.steam_id,'playing',c.steam_id FROM users u CROSS JOIN game_covers c
    WHERE (c.steam_id+CAST(u.uid AS INTEGER)) % ? < ?`).bind(catalog, games).run();
  await db.prepare(`INSERT INTO user_library(uid,game_key,title,steam_id,status,playtime_minutes)
    SELECT uid,game_key,title,steam_id,status,playtime_minutes FROM community_library`).run();
  await db.prepare(`INSERT INTO ratings(id,uid,game_key,game_title,score)
    SELECT uid||'-'||game_key,uid,game_key,title,8 FROM community_library
    WHERE (steam_id + CAST(uid AS INTEGER)) % ? < 3`).bind(catalog).run();

  await db.prepare(`INSERT INTO user_sessions(uid,game_key,source,start_time,duration_minutes)
    SELECT uid, game_key, 'tracker', datetime('now','-2 hours'), 60 FROM community_library
    WHERE (steam_id + CAST(uid AS INTEGER)) % ? = 0 AND CAST(uid AS INTEGER) % 10 = 0`).bind(catalog).run();

  let reads = 0;
  let writes = 0;
  let elapsed = 0;
  const DB = {
    async batch(statements) {
      const result = await db.batch(statements.map(s => s.inner()));
      for (const row of result) {
        reads += row.meta.rows_read;
        writes += row.meta.rows_written;
      }
      return result;
    },
    prepare(sql) {
      sql = sql.replaceAll("unixepoch()", `(unixepoch()+${elapsed})`);
      const run = async (...params) => {
        const result = await db.prepare(sql).bind(...params).all();
        reads += result.meta.rows_read;
        writes += result.meta.rows_written;
        return result;
      };
      const statement = (...params) => ({
        inner: () => db.prepare(sql).bind(...params),
        bind: statement, all: () => run(...params), run: () => run(...params),
        first: async () => (await run(...params)).results[0] ?? null,
      });
      return statement();
    },
  };
  const env = { DB, ADMIN_EMAILS: 'admin@example.test', SESSION_SECRET: crypto.randomUUID() };
  const token = await createTestSessionToken({ uid: '1', email: 'admin@example.test' }, env.SESSION_SECRET);
  console.log({ users, games, catalog });
  for (const path of [
    'community/game-suggestions', 'community/game-suggestions?catalog=1',
    'community/rankings', 'community/rankings?sort=score&q=game&limit=6',
    'community/game-suggestions', 'community/game-suggestions?catalog=1',
    'community/players?includeTopGames=1', 'community/players?includeTopGames=1',
    'community/rankings/monthly', 'community/rankings/monthly', 'community/players/monthly?includeTopGames=1',
    'admin/me?summary=1', 'admin/users?limit=200', 'admin/users?summary=1&limit=20',
    'admin/users?detail=1', 'admin/covers?limit=150',
  ]) {
    reads = 0;
    writes = 0;
    const response = await worker.fetch(new Request('https://example.test/api/' + path, {
      headers: { Authorization: 'Bearer ' + token },
    }), env, { waitUntil() {} });
    if (!response.ok) throw new Error(path + ': ' + await response.text());
    console.log(path, reads, 'rows read,', writes, 'rows written');
  }

  if (process.argv.includes('--day')) {
    // A single regional edge cache, no blocks or changes to the data during the day.
    // Simulate TTL expiry, not time passage for the fixed month's source sessions.
    await db.prepare('DELETE FROM community_rank_snapshots').run();
    const entries = new Map();
    const totals = {};
    globalThis.caches = { default: {
      async match(key) {
        const item = entries.get(key.url);
        return item && item.until > elapsed ? new Response(item.body, { headers: item.headers }) : undefined;
      },
      async put(key, response) {
        const ttl = Number(response.headers.get('cache-control').match(/max-age=(\d+)/)[1]);
        entries.set(key.url, { until: elapsed + ttl, body: await response.text(), headers: response.headers });
      },
    } };
    for (let i = 0; i < users; i++) {
      elapsed = Math.floor(i * 86400 / users);
      const session = await createTestSessionToken({ uid: String(i+1), email: 'user@example.test' }, env.SESSION_SECRET);
      for (const path of ['game-suggestions','rankings','rankings/monthly','players?includeTopGames=1','players/monthly?includeTopGames=1']) {
        const pending = [];
        reads = writes = 0;
        const response = await worker.fetch(new Request('https://example.test/api/community/' + path, {
          headers: { Authorization: 'Bearer ' + session },
        }), env, { waitUntil(task) { pending.push(task); } });
        if (!response.ok) throw new Error(path + ': ' + await response.text());
        await Promise.all(pending);
        await response.arrayBuffer();
        const row = totals[path] ??= { requests: 0, reads: 0, writes: 0 };
        row.requests++;
        row.reads += reads;
        row.writes += writes;
      }
    }
    console.table(totals);
    const sum = key => Object.values(totals).reduce((n, row) => n + row[key], 0);
    console.log({ requests: sum('requests'), reads: sum('reads'), writes: sum('writes') });
  }
} finally {
  await mf.dispose();
}
