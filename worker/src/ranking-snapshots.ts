import type { D1Database, Env } from './types.ts';
import type { MonthlyRankings } from '../../src/shared/community.ts';
import { currentRankingMonth } from '../../src/shared/monthly.ts';
import { getMonthlyRankings } from './monthly-rankings.ts';

// Only these public aggregates are persisted. Nicknames, avatars and bios stay live.
const fields = {
  games: [
    'gameKey', 'title', 'steamId', 'coverUrl', 'bannerUrl', 'classification', 'classificationSource',
    'classificationConfidence', 'players', 'completedPlayers', 'totalMinutes', 'recordedMinutes',
    'averageScore', 'reviewCount',
  ],
  players: ['uid', 'totalGames', 'completedGames', 'totalMinutes', 'recordedMinutes'],
};

type Board = keyof typeof fields;

export function snapshotSql(kind: Board) {
  const columns = fields[kind].map((field, index) =>
    `json_extract(item.value, '$[${index}]') AS ${field}`);
  return `SELECT ${columns.join(', ')}
    FROM community_rank_snapshots s CROSS JOIN json_each(s.items) item
    WHERE s.kind='${kind}'`;
}

export async function canUsePublicRanks(db: D1Database, uid: string) {
  return !uid || !await db.prepare(
    'SELECT 1 FROM community_blocks WHERE uid=? OR blocked_uid=? LIMIT 1',
  ).bind(uid, uid).first();
}

export async function snapshotReady(db: D1Database, kind: Board | `monthly:${string}`) {
  try {
    return !!await db.prepare(`SELECT 1 FROM community_rank_snapshots
      WHERE kind=? AND part=0 AND expires_at>unixepoch()`).bind(kind).first();
  } catch (error) {
    // Keep live reads working during a rolling migration.
    if (String(error).includes('no such table: community_rank_snapshots')) return null;
    throw error;
  }
}

// Store only the public monthly game totals, never the player profiles.
export async function monthlyGameSnapshot(env: Env, month: string, limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 || !/^\d{4}-\d{2}$/.test(month)) {
    return getMonthlyRankings(env, month, limit);
  }
  const key = `monthly:${month}` as const;
  const ready = await snapshotReady(env.DB, key);
  if (ready === null) return getMonthlyRankings(env, month, limit);
  const cached = ready && await env.DB.prepare(
    'SELECT items FROM community_rank_snapshots WHERE kind=? AND part=0',
  ).bind(key).first<{ items: string }>();
  let board: MonthlyRankings | null = cached ? JSON.parse(cached.items) : null;
  if (!board || board.currentMonth !== currentRankingMonth()) {
    board = await getMonthlyRankings(env, month, 50);
    const ttl = board.state === 'live' ? 3600 : 10800;
    await env.DB.prepare(`INSERT OR REPLACE INTO community_rank_snapshots(kind,part,expires_at,items)
      VALUES (?,0,unixepoch()+?,?)`).bind(key, ttl, JSON.stringify(board)).run();
  }
  return { ...board, online: board.online.slice(0, limit), singlePlayer: board.singlePlayer.slice(0, limit) };
}

// Reserve part of the daily read allowance for each aggregate. This is a
// refresh target, not a hard limit: visibility changes can invalidate early.
export function snapshotLifetime(kind: Board, rowsRead: number): number {
  const targetReads = kind === 'games' ? 1_200_000 : 480_000;
  if (!Number.isFinite(rowsRead) || rowsRead <= 0) return 300;
  const buildsPerDay = Math.max(1, Math.floor(targetReads / rowsRead));
  return Math.max(300, Math.ceil(86400 / buildsPerDay));
}

// Build all pages atomically inside SQLite. A simultaneous miss must not append
// rows to another request's result. Part zero also represents an empty board.
export async function ensureRankingSnapshot(
  db: D1Database, kind: Board, source: string,
) {
  const ready = await snapshotReady(db, kind);
  if (ready !== false) return ready === true;
  const values = fields[kind].join(', ');
  const [, built] = await db.batch([
    db.prepare('DELETE FROM community_rank_snapshots WHERE kind=? AND expires_at<=unixepoch()').bind(kind),
    db.prepare(`
      INSERT INTO community_rank_snapshots(kind,part,expires_at,items)
      WITH ranked AS (${source}), chunks AS (
        SELECT (ROW_NUMBER() OVER () - 1) / 128 AS part, json_array(${values}) AS data
        FROM ranked
      ), packed AS (
        SELECT part, json_group_array(json(data)) AS items FROM chunks GROUP BY part
      )
      SELECT '${kind}', parts.part,
        unixepoch()+300,
        COALESCE(packed.items,'[]')
      FROM (SELECT 0 AS part UNION SELECT part FROM packed) parts
      LEFT JOIN packed USING(part)
      WHERE NOT EXISTS (SELECT 1 FROM community_rank_snapshots WHERE kind='${kind}' AND part=0)
    `).bind(...(kind === 'games' ? ['', '', '', ''] : [])),
  ]);
  const ttl = snapshotLifetime(kind, Number(built.meta?.rows_read));
  if (ttl > 300 && built.meta?.changes > 0) {
    await db.prepare('UPDATE community_rank_snapshots SET expires_at=unixepoch()+? WHERE kind=?')
      .bind(ttl, kind).run();
  }
  return true;
}
