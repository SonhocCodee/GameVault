import type { Env } from './types.ts';
import { checkSingleImageUrl, normalizeImageKey } from './routes/covers.ts';
import { getImageShards, parseImageShardKey } from './routes/images.ts';

import { register, webhook, type BotEnv as Secrets } from './telegram-commands.ts';
type State = {
  bug?: number; day?: string; down?: boolean; failures?: number; alert?: number;
  probe?: number; batch?: number; webhook?: number;
  cursor?: string; started?: number; next?: number; completed?: number; retry?: Record<string, number>;
  reportAt?: number; pending?: number; examples?: string[];
};
type Game = { game_key: string; title: string; cover_url: string; banner_url: string; issue: string | null };
const batchSize = 8;
const origin = 'https://gametracking.id.vn';
const minute = 60000;
const clean = (s: string) => (s || '').replace(/[\r\n\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0,160);

async function send(env: Secrets, text: string, tab: string) {
  if (!/^\d+:[\w-]+$/.test(env.TELEGRAM_BOT_TOKEN) || !/^-?\d+$/.test(env.TELEGRAM_CHAT_ID))
    throw new Error('config');
  const res = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(6000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: env.TELEGRAM_CHAT_ID, text: 'GameVault · ' + text,
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [[{ text: 'Mở Admin', url: origin + '/admin/?tab=' + tab }]] }
    })
  });
  if (!res.ok || !(await res.json() as {ok:boolean}).ok) throw new Error('Telegram HTTP ' + res.status);
}

// Read only metadata, grouped by shard. Legacy keys and shard misses use the main DB.
async function loadMetadata(env: Env, games: Game[]) {
  if (env.IMAGES_BUCKET) return undefined;
  const keys = new Set(games.flatMap(g => [g.cover_url,g.banner_url])
    .map(url => normalizeImageKey(url?.trim())).filter((k): k is string => !!k));
  const metadata = new Map<string,{ mime: string; size: number }>();
  async function lookup(db: Env['DB'], group: string[]) {
    if (!group.length) return;
    const rows = await db.prepare(`SELECT key, mime_type, length(data) AS size FROM image_store
      WHERE key IN (${group.map(() => '?').join(',')})`).bind(...group).all();
    for (const row of rows.results || []) {
      if (row.size > 0) {
        metadata.set(row.key,{mime:row.mime_type || 'image/jpeg',size:row.size});
        keys.delete(row.key);
      }
    }
  }
  for (const shard of getImageShards(env)) {
    await lookup(shard.db,[...keys].filter(key => parseImageShardKey(key).shardIndex === shard.index));
  }
  await lookup(env.DB,[...keys]);
  return metadata;
}

async function scan(env: Secrets, state: State, now: number) {
  if ((state.next || 0) > now) return;
  state.started ??= now;
  const games = (await env.DB.prepare(`SELECT g.game_key,g.title,g.cover_url,g.banner_url,i.issue FROM game_covers g
    LEFT JOIN telegram_images i ON i.game_key=g.game_key
    WHERE g.game_key>? ORDER BY g.game_key LIMIT ?`).bind(state.cursor || '',batchSize).all<Game>()).results || [];
  const metadata = await loadMetadata(env,games);
  const changes = [];
  const alerts: string[] = [];
  const retry: Record<string, number> = {};
  for (const game of games) {
    const key = game.game_key;
    const checks = await Promise.all([game.cover_url, game.banner_url].map(url => checkSingleImageUrl(url, env, metadata)));
    const missing = checks.some(c => c.status === 'missing');
    const broken = checks.some(c => c.status === 'broken');
    const previous = game.issue;
    const issue = checks.map(c => ['missing','broken'].includes(c.status) ? c.status : 'ok').join('/');
    if (!missing && !broken) {
      if (previous) changes.push(env.DB.prepare('DELETE FROM telegram_images WHERE game_key=?').bind(key));
      continue;
    }
    if (previous === issue) continue;
    const id = JSON.stringify([key,issue]);
    const attempts = state.retry?.[id] || 0;
    if (broken && attempts < 3) {
      retry[id] = attempts + 1;
      continue;
    }
    const details = checks.map((c,i) => {
      const label = i ? 'Banner' : 'Cover';
      if (c.status === 'missing') return label + ' thiếu';
      if (c.status === 'broken') return label + (c.httpStatus && c.httpStatus >= 400 ? ' HTTP ' + c.httpStatus : ' lỗi');
      return '';
    }).filter(Boolean);
    alerts.push(clean(game.title) + ' — ' + details.join(', '));
    changes.push(env.DB.prepare(`INSERT INTO telegram_images(game_key,issue,missing,broken) VALUES(?,?,?,?)
      ON CONFLICT(game_key) DO UPDATE SET issue=excluded.issue,missing=excluded.missing,broken=excluded.broken`)
      .bind(key,issue,+missing,+broken));
  }
  if (changes.length) await env.DB.batch(changes);
  if (alerts.length) {
    state.pending = (state.pending || 0) + alerts.length;
    state.examples = [...(state.examples || []), ...alerts].slice(0,5);
  }
  state.retry = retry;
  state.batch = now + (Object.keys(retry).length ? 1 : 5) * minute;
  if (Object.keys(retry).length) return;
  state.cursor = games.at(-1)?.game_key || '';
  if (games.length < batchSize) {
    state.completed = now;
    state.cursor = '';
    state.next = state.started + 360 * minute;
    delete state.started;
  }
}

async function health(env: Secrets, state: State, now: number, errors: number) {
  let healthy = false;
  try {
    const res = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(5000), redirect: 'manual' });
    healthy = res.ok && (await res.json() as {status:string}).status === 'ok';
  } catch { /* count timeouts as probe failures */ }
  state.failures = healthy ? 0 : (state.failures || 0) + 1;
  state.probe = now + (healthy ? 5 : 1) * minute;
  if (!healthy && state.failures >= 2 && !state.down) {
    await send(env,'🔴 API không phản hồi bình thường qua 2 lần kiểm tra.','status');
    state.down = true;
  } else if (healthy && state.down) {
    await send(env,'🟢 API đã hoạt động trở lại.','status');
    state.down = false;
  }
  if (!state.down && Number(errors) >= 2 && now - (state.alert || 0) >= 30*minute) {
    await send(env,'⚠️ API có lỗi 5xx ở ít nhất 2 phút khác nhau trong 5 phút qua.','status');
    state.alert = now;
  }
}

export async function tick(env: Secrets, now = Date.now()) {
  const db = env.DB;
  const current = Math.floor(now/minute);
  now = current * minute;
  const local = new Date(now+420*minute);
  const day = local.toISOString().slice(0,10);
  // An idle tick needs one indexed read and no lease or heartbeat writes.
  const plan = await db.prepare(`SELECT state,heartbeat,api,images,daily,hour,test,
      CASE WHEN bugs THEN EXISTS(SELECT 1 FROM bug_reports
        WHERE id>COALESCE(json_extract(state,'$.bug'),0)) ELSE 0 END AS newBug,
      CASE WHEN api THEN (SELECT COUNT(*) FROM telegram_errors WHERE minute BETWEEN ? AND ?) ELSE 0 END AS errors
    FROM telegram_monitor WHERE id=1 AND lease<=?`)
    .bind(current-4,current,now).first();
  if (!plan) return;
  const saved: State = JSON.parse(plan.state);
  if (env.TELEGRAM_ORIGIN && !saved.webhook && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    try { await register(env); return; }
    catch { console.error('Telegram webhook registration failed'); }
  }
  if (!plan.test && !plan.newBug && !plan.images && !plan.api && !plan.daily) return;
  const probe = plan.api && (now >= (saved.probe || 0) ||
    (plan.errors >= 2 && !saved.down && now - (saved.alert || 0) >= 30*minute));
  const batch = plan.images && now >= Math.max(saved.next || 0,saved.batch || 0);
  const report = plan.images && saved.pending && now >= (saved.reportAt || 0);
  const digest = plan.daily && local.getUTCHours() >= plan.hour && saved.day !== day;
  if (!plan.test && !plan.newBug && !probe && !batch && !report && !digest && now-plan.heartbeat < 60*minute) return;
  const row = await db.prepare(`UPDATE telegram_monitor SET lease=? WHERE id=1 AND lease<=?
    AND heartbeat=? AND state=? AND (bugs OR images OR api OR daily OR test) RETURNING *`)
    .bind(now+90000,now,plan.heartbeat,plan.state).first();
  if (!row) return;
  const state: State = JSON.parse(row.state);
  const errors: string[] = [];
  async function run(label: string, task: () => Promise<void>) {
    try { await task(); }
    catch (e) {
      const reason = e instanceof Error && /^(config|Telegram HTTP \d{3})$/.test(e.message) ? e.message : 'network or storage';
      errors.push(label + ' (' + reason + ')');
    }
  }
  if (row.test) await run('Gửi thử',async () => {
    let result = 'Đã gửi thành công';
    try { await send(env,'✅ Kết nối Telegram thành công.','telegram'); }
    catch { result = 'Gửi thất bại. Kiểm tra token, Chat ID và quyền gửi của bot.'; }
    await db.prepare('UPDATE telegram_monitor SET test=0,result=? WHERE id=1 AND test_at=?').bind(result,row.test_at).run();
  });
  if (row.bugs && plan.newBug) await run('Báo lỗi',async () => {
    const bugs = (await db.prepare(`SELECT id,title,severity,app_version,display_name,created_at,
      screenshots_json != '[]' AS attached FROM bug_reports WHERE id>? ORDER BY id LIMIT 5`).bind(state.bug || 0).all()).results || [];
    if (!bugs.length) return;
    await send(env,'🐞 Báo lỗi mới\n' + bugs.map(b =>
      '#' + b.id + ' [' + b.severity + '] ' + clean(b.title) + '\n' +
      clean(b.display_name) + ' · ' + clean(b.app_version) + ' · ' + b.created_at + ' UTC' + (b.attached ? ' 📎' : '')
    ).join('\n\n'),'bugs');
    state.bug = bugs.at(-1).id;
  });
  if (row.api && (probe || digest)) await run('API',() => health(env,state,now,plan.errors));
  if (!row.api) { state.down = false; state.failures = 0; }
  if (row.images && (batch || report)) await run('Ảnh',async () => {
    if (batch) await scan(env,state,now);
    if (state.pending && now >= (state.reportAt || 0)) {
      await send(env,'🖼 ' + state.pending + ' game phát hiện vấn đề về ảnh\n' +
        state.examples?.join('\n') + (state.pending > 5 ? '\n… xem thêm trên Admin' : ''),'covers');
      state.pending = 0;
      state.examples = [];
      state.reportAt = now + 30*minute;
    }
  });
  if (row.daily && local.getUTCHours() >= row.hour && state.day !== day) await run('Tổng hợp',async () => {
    const stats = await db.prepare(`SELECT COUNT(*) AS total,
      SUM(created_at >= datetime('now','-1 day')) AS recent,
      SUM(status IN ('open','in_progress')) AS pending FROM bug_reports`).first();
    const images = await db.prepare('SELECT SUM(missing) AS missing,SUM(broken) AS broken FROM telegram_images').first();
    await send(env,'📊 ' + day + '\nBug mới trong 24 giờ: ' + (stats.recent || 0) +
      '\nĐang mở: ' + (stats.pending || 0) +
      (row.images ? '\nGame thiếu ảnh: ' + (images.missing || 0) + ' · Ảnh lỗi (game): ' + (images.broken || 0) +
        (!state.completed ? ' (đang quét)' : '') : '') +
      (row.api ? '\nAPI: ' + (errors.some(e => e.startsWith('API ')) ? 'chưa rõ' : state.failures ? 'kiểm tra lỗi' : 'OK') : ''),'status');
    state.day = day;
  });
  if (row.api && Math.floor(row.heartbeat/(60*minute)) !== Math.floor(now/(60*minute))) {
    await run('Dọn dữ liệu',async () => {
      await db.prepare('DELETE FROM telegram_errors WHERE minute<?').bind(Math.floor(now/minute)-5).run();
    });
  }
  await db.prepare(`UPDATE telegram_monitor SET heartbeat=?,lease=0,last_error=?,
    state=CASE WHEN bugs=? THEN ? ELSE state END WHERE id=1 AND lease=?`)
    .bind(now,errors.join(', '),row.bugs,JSON.stringify(state),now+90000).run();
}

export default {
  fetch: webhook,
  async scheduled(_event: unknown, env: Secrets) { await tick(env); }
};
