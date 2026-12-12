import {
  SHOP_DAY_OFFSET, SHOP_DAY_SECONDS, SHOP_GAME_ITEMS, SHOP_ITEMS, SHOP_PLAY_WINDOW, SHOP_PUBLIC_SLOTS, SHOP_REWARDS,
  shopDayKey, shopDayNumber, shopItem, type ShopLook, type ShopSlot, type ShopState, type ShopStats, type ShopWindow,
} from '../../../src/shared/shop.ts';
import { CommunityError, communityFailure, jsonBody, rateLimit, requireAdmin, requireUser, text } from '../community-common.ts';
import { invalidateShopCatalogCache } from '../public-cache.ts';
import type { Router } from '../router.ts';
import type { D1PreparedStatement, Env, RouteHandler } from '../types.ts';
import { jsonResponse } from '../utils.ts';

const MAX_WINDOWS = 180;
const NOW = () => Math.floor(Date.now() / 1000);
const PLAY_STEPS = SHOP_REWARDS.playMaxMinutes / SHOP_REWARDS.playMinutes;

type EquippedRow = { uid: string; slot: ShopSlot; item_id: string };

function missingShop(error: unknown): boolean {
  return /no such table: (?:[\w]+\.)?shop_\w+/i.test(String(error));
}

async function config(env: Env) {
  try {
    return await env.DB.prepare('SELECT enabled,launched_at FROM shop_config WHERE id=1').first<{
      enabled: number; launched_at: string | null;
    }>();
  } catch (error) {
    if (missingShop(error)) return null;
    throw error;
  }
}

export async function insertShopComment(env: Env, insert: D1PreparedStatement, comment: {
  id: string; uid: string; postId: string; postAuthor: string; body: string;
}): Promise<void> {
  if (comment.uid === comment.postAuthor) { await insert.run(); return; }
  const normalized = comment.body.normalize('NFKC').trim().toLocaleLowerCase('vi-VN').replace(/\s+/g, ' ');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const credit = env.DB.prepare(`INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id,subject_id,subject_hash)
    SELECT ?,?,date('now','+7 hours'),'comment',?,?,?,?
    WHERE EXISTS(SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)
      AND (SELECT count(*) FROM shop_ledger WHERE uid=? AND day=date('now','+7 hours') AND reason='comment')<?
      AND NOT EXISTS(SELECT 1 FROM shop_ledger WHERE uid=? AND day=date('now','+7 hours') AND reason='comment'
        AND (subject_id=? OR subject_hash=?))`)
    .bind(`comment:${comment.id}`, comment.uid, SHOP_REWARDS.commentCoins, comment.id, comment.postId, fingerprint,
      comment.uid, SHOP_REWARDS.commentLimit, comment.uid, comment.postId, fingerprint);
  try {
    await env.DB.batch([insert, credit]);
  } catch (error) {
    if (!missingShop(error)) throw error;
    await insert.run();
  }
}

export async function shopLooks(env: Env, ids: readonly string[], includeBanner = false): Promise<Map<string, ShopLook>> {
  const uids = [...new Set(ids)];
  const looks = new Map<string, ShopLook>();
  if (uids.length === 0) return looks;
  try {
    const rows = (await env.DB.prepare(`SELECT uid,slot,item_id FROM shop_equipped
      WHERE uid IN (SELECT value FROM json_each(?)) AND (? OR slot<>'banner')`)
      .bind(JSON.stringify(uids), includeBanner ? 1 : 0).all<EquippedRow>()).results || [];
    for (const { uid, slot, item_id } of rows) {
      if (!shopItem(item_id, slot)) continue;
      const look = looks.get(uid) ?? {};
      look[slot] = item_id;
      looks.set(uid, look);
    }
  } catch (error) {
    if (!missingShop(error)) throw error;
  }
  return looks;
}

// Each row contributes only the part not covered by any earlier interval.
const unionSql = `SELECT coalesce(sum(max(0,ends-max(starts,coalesce(previous_end,starts)))),0) AS seconds
  FROM (SELECT starts,ends,max(ends) OVER (ORDER BY starts,ends ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_end
    FROM shop_play_windows WHERE uid=? AND day=?)`;

async function snapshot(env: Env, uid: string): Promise<ShopState> {
  const day = shopDayKey(shopDayNumber(NOW()));
  const [balance, owned, equipped, play, progress, history] = await Promise.all([
    env.DB.prepare('SELECT coalesce(sum(amount),0) AS balance FROM shop_ledger WHERE uid=?').bind(uid).first<number>('balance'),
    env.DB.prepare('SELECT item_id FROM shop_owned WHERE uid=? ORDER BY item_id').bind(uid).all<{ item_id: string }>(),
    env.DB.prepare('SELECT slot,item_id FROM shop_equipped WHERE uid=?').bind(uid).all<EquippedRow>(),
    env.DB.prepare(unionSql).bind(uid, day).first<number>('seconds'),
    env.DB.prepare('SELECT reason,count(*) AS total FROM shop_ledger WHERE uid=? AND day=? GROUP BY reason').bind(uid, day).all<{ reason: string; total: number }>(),
    env.DB.prepare(`SELECT event_id AS id,reason,amount,created_at AS createdAt,item_id AS itemId
      FROM shop_ledger WHERE uid=? ORDER BY created_at DESC,event_id DESC LIMIT 20`).bind(uid).all<ShopState['history'][number]>(),
  ]);
  const daily = new Map(progress.results?.map((r) => [r.reason, Number(r.total)]));
  const look: ShopLook = {};
  for (const { slot, item_id } of equipped.results ?? []) {
    if (shopItem(item_id, slot)) look[slot] = item_id;
  }
  const freeIds = SHOP_ITEMS.filter((item) => item.price === 0).map((item) => item.id);
  const ownedSet = new Set([...freeIds, ...(owned.results?.map((row) => row.item_id) ?? [])]);
  return {
    day, balance: Number(balance ?? 0),
    owned: [...ownedSet].sort(), look,
    playMinutes: Math.min(SHOP_REWARDS.playMaxMinutes, Math.floor(Number(play ?? 0) / 60)),
    posts: daily.get('post') ?? 0, comments: daily.get('comment') ?? 0,
    received: daily.get('like_received') ?? 0, given: daily.get('like_given') ?? 0,
    history: history.results ?? [],
  };
}

function splitWindows(input: unknown[], now: number, launchedAt: number) {
  const days = new Map<string, ShopWindow[]>();
  const cutoff = Math.max(now - SHOP_PLAY_WINDOW, launchedAt);
  for (const raw of input) {
    const { start, end } = (raw ?? {}) as ShopWindow;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || end - start > 120 || end > now + 10) continue;
    for (let from = Math.max(start, cutoff); from < Math.min(end, now);) {
      const day = shopDayNumber(from);
      const midnight = day * SHOP_DAY_SECONDS - SHOP_DAY_OFFSET;
      const to = Math.min(end, now, midnight + SHOP_DAY_SECONDS);
      const key = shopDayKey(day);
      const intervals = days.get(key) ?? [];
      intervals.push({ start: from - midnight, end: to - midnight });
      days.set(key, intervals);
      from = to;
    }
  }
  return days;
}

export function registerShopRoutes(router: Router) {
  const add = (method: 'GET' | 'POST' | 'PUT', path: string, handler: RouteHandler) =>
    router.add(method, `/api/community/shop${path}`, async (request, env, ctx) => {
      try { return await handler(request, env, ctx); }
      catch (error) { return communityFailure(error); }
    });

  const active = async (env: Env) => {
    const settings = await config(env);
    if (!settings?.enabled || !settings.launched_at) throw new CommunityError('Cửa hàng đang đóng.', 403);
    return settings;
  };

  add('GET', '/catalog', async (_request, env) => {
    const enabled = !!(await config(env))?.enabled;
    return jsonResponse({ enabled, items: enabled ? SHOP_GAME_ITEMS : [] });
  });

  add('GET', '/me', async (request, env) => {
    const user = await requireUser(request, env);
    await active(env);
    return jsonResponse(await snapshot(env, user.uid));
  });

  add('POST', '/purchase', async (request, env) => {
    const user = await requireUser(request, env);
    await active(env);
    await rateLimit(env, user.uid, 'shop_purchase', 30);
    const body = await jsonBody(request);
    const item = shopItem(text(body?.itemId, 64, true));
    if (!item?.gameSetId) throw new CommunityError('Món đồ này không có trong cửa hàng.', 404);
    if (item.price === 0) {
      await env.DB.prepare('INSERT OR IGNORE INTO shop_owned(uid,item_id) VALUES (?,?)')
        .bind(user.uid, item.id).run();
      return jsonResponse(await snapshot(env, user.uid));
    }
    // A conditional insert and the ownership trigger commit as one SQLite statement.
    await env.DB.prepare(`INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,item_id)
      SELECT ?,?,date('now','+7 hours'),'purchase',?,?
      WHERE EXISTS (SELECT 1 FROM shop_config WHERE enabled=1)
      AND (SELECT coalesce(sum(amount),0) FROM shop_ledger WHERE uid=?)>=?
      AND NOT EXISTS (SELECT 1 FROM shop_owned WHERE uid=? AND item_id=?)`)
      .bind(`purchase:${user.uid}:${item.id}`, user.uid, -item.price, item.id, user.uid, item.price, user.uid, item.id).run();
    const state = await snapshot(env, user.uid);
    if (!state.owned.includes(item.id)) throw new CommunityError('Bạn chưa đủ xu để mua món này.', 409);
    return jsonResponse(state);
  });

  add('PUT', '/equip', async (request, env) => {
    const user = await requireUser(request, env);
    await active(env);
    await rateLimit(env, user.uid, 'shop_equip', 60);
    const body = await jsonBody(request);
    const slot = body?.slot as ShopSlot;
    if (!SHOP_PUBLIC_SLOTS.includes(slot)) throw new CommunityError('Loại trang bị không hợp lệ.');
    if (body?.itemId === null) {
      await env.DB.prepare('DELETE FROM shop_equipped WHERE uid=? AND slot=?').bind(user.uid, slot).run();
    } else {
      const item = shopItem(text(body?.itemId, 64, true), slot);
      if (!item) throw new CommunityError('Món đồ không phù hợp với vị trí này.');
      const result = await env.DB.prepare(`INSERT INTO shop_equipped(uid,slot,item_id)
        SELECT ?,?,? WHERE (?=1 OR EXISTS(SELECT 1 FROM shop_owned WHERE uid=? AND item_id=?))
        ON CONFLICT(uid,slot) DO UPDATE SET item_id=excluded.item_id`)
        .bind(user.uid, slot, item.id, item.price === 0 ? 1 : 0, user.uid, item.id).run();
      if (!result.meta?.changes) throw new CommunityError('Bạn chưa sở hữu món này.', 403);
    }
    return jsonResponse(await snapshot(env, user.uid));
  });

  add('POST', '/play', async (request, env) => {
    const user = await requireUser(request, env);
    const settings = await config(env);
    if (!settings?.launched_at) throw new CommunityError('Cửa hàng đang đóng.', 403);
    await rateLimit(env, user.uid, 'shop_play', 24);
    const body = await jsonBody(request);
    if (!Array.isArray(body?.windows) || body.windows.length > MAX_WINDOWS) throw new CommunityError('Lô giờ chơi không hợp lệ.');
    const launchSecond = Math.floor(Date.parse(settings.launched_at) / 1000);
    const now = NOW();
    const days = splitWindows(body.windows, now, launchSecond);
    const statements = [...days].flatMap(([day, intervals]) => [
      env.DB.prepare(`INSERT OR IGNORE INTO shop_play_windows(uid,day,starts,ends)
        SELECT ?,?,json_extract(value,'$.start'),json_extract(value,'$.end') FROM json_each(?)
        WHERE EXISTS (SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)
          AND (SELECT count(*) FROM shop_ledger WHERE uid=? AND day=? AND reason='play')<?`)
        .bind(user.uid, day, JSON.stringify(intervals), user.uid, day, PLAY_STEPS),
      env.DB.prepare(`INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount)
        SELECT 'play:'||?||':'||?||':'||steps.n,?,?,'play',?
        FROM (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4) steps
        CROSS JOIN (${unionSql}) elapsed
        WHERE elapsed.seconds>=steps.n*? AND EXISTS (SELECT 1 FROM shop_config WHERE launched_at IS NOT NULL)`)
        .bind(user.uid, day, user.uid, day, SHOP_REWARDS.playCoins, user.uid, day, SHOP_REWARDS.playMinutes * 60),
    ]);
    if (statements.length) await env.DB.batch(statements);
    const oldest = shopDayKey(shopDayNumber(now - SHOP_PLAY_WINDOW));
    await env.DB.prepare('DELETE FROM shop_play_windows WHERE day<?').bind(oldest).run();
    const fullDays = (await env.DB.prepare(`SELECT day FROM shop_ledger WHERE uid=? AND day>=? AND reason='play'
      GROUP BY day HAVING count(*)>=?`).bind(user.uid, oldest, PLAY_STEPS).all<{ day: string }>()).results ?? [];
    return jsonResponse({ ok: true, fullDays: fullDays.map(({ day }) => day) });
  });

  add('PUT', '/admin/config', async (request, env, ctx) => {
    await requireAdmin(request, env);
    const body = await jsonBody(request);
    if (typeof body?.enabled !== 'boolean') throw new CommunityError('Trạng thái cửa hàng không hợp lệ.');
    await env.DB.prepare(`UPDATE shop_config SET enabled=?,launched_at=CASE WHEN ?=1 THEN coalesce(launched_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ELSE launched_at END WHERE id=1`)
      .bind(Number(body.enabled), Number(body.enabled)).run();
    invalidateShopCatalogCache(request, ctx.executionCtx);
    return jsonResponse({ enabled: body.enabled });
  });

  add('GET', '/admin/stats', async (request, env) => {
    await requireAdmin(request, env);
    const settings = await config(env);
    if (!settings?.launched_at) throw new CommunityError('Cửa hàng chưa mở.', 404);
    const [days, contributors, equipment] = await Promise.all([
      env.DB.prepare(`WITH milestones AS (
        SELECT uid, min(CASE WHEN amount>0 THEN created_at END) AS earned,
          min(CASE WHEN reason='purchase' THEN created_at END) AS purchased FROM shop_ledger GROUP BY uid
        ) SELECT round(avg(julianday(purchased)-julianday(earned)),1) AS days
        FROM milestones WHERE datetime(purchased)>=datetime('now','-14 days')`).first<number>('days'),
      env.DB.prepare(`SELECT count(*) AS total FROM (
        SELECT uid FROM community_posts WHERE hidden=0 AND kind<>'review' AND datetime(created_at)>=max(datetime(?),datetime('now','-7 days'))
        UNION SELECT uid FROM community_comments WHERE hidden=0 AND datetime(created_at)>=max(datetime(?),datetime('now','-7 days'))
      )`).bind(settings.launched_at, settings.launched_at).first<number>('total'),
      env.DB.prepare(`SELECT count(*) AS purchases,count(o.first_equipped_at) AS equipped
        FROM shop_ledger l JOIN shop_owned o ON o.uid=l.uid AND o.item_id=l.item_id
        WHERE l.reason='purchase' AND l.item_id NOT LIKE 'theme-%' AND datetime(l.created_at)>=datetime('now','-14 days')`)
        .first<{ purchases: number; equipped: number }>(),
    ]);
    const stats: ShopStats = { daysToFirstPurchase: days, weeklyContributors: contributors ?? 0,
      publicPurchases: equipment?.purchases ?? 0, publicEquipped: equipment?.equipped ?? 0 };
    return jsonResponse(stats);
  });

  add('POST', '/admin/reverse', async (request, env) => {
    await requireAdmin(request, env);
    const body = await jsonBody(request);
    const id = text(body?.targetId, 100, true);
    const kind = body?.kind;
    if (!['post', 'comment', 'like'].includes(kind)) throw new CommunityError('Loại giao dịch không hợp lệ.');
    const actor = kind === 'like' ? text(body?.actorUid, 160, true) : null;
    const result = await env.DB.prepare(`INSERT OR IGNORE INTO shop_ledger(event_id,uid,day,reason,amount,source_id)
      SELECT 'reverse:'||event_id,uid,date('now','+7 hours'),'reversal',-amount,source_id FROM shop_ledger
      WHERE source_id=? AND (
        (?='post' AND reason IN ('post','like_given','like_received')) OR
        (?='comment' AND reason='comment') OR
        (?='like' AND reason IN ('like_given','like_received') AND subject_id=?))`)
      .bind(id, kind, kind, kind, actor).run();
    return jsonResponse({ reversed: Number(result.meta?.changes ?? 0) });
  });
}
