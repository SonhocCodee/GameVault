import { getDb } from './db.ts';
import { getCurrentSession } from './auth.ts';
import { uploadShopPlay } from './cloud-db.ts';
import { SHOP_PLAY_WINDOW, shopDayKey, shopDayNumber, type ShopWindow } from '../shared/shop.ts';

let pending: (ShopWindow & { uid: string }) | undefined;
let inFlight: Promise<void> | undefined;
let retryAfter = 0;
let completed: { uid: string; days: string[] } | undefined;

function queueDb() {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS shop_play_outbox (
    uid TEXT NOT NULL, starts INTEGER NOT NULL, ends INTEGER NOT NULL,
    PRIMARY KEY(uid,starts,ends)
  )`);
  return db;
}

export function persistShopPlay(): void {
  if (!pending) return;
  const { uid, start, end } = pending;
  queueDb().prepare('INSERT OR IGNORE INTO shop_play_outbox(uid,starts,ends) VALUES (?,?,?)').run(uid, start, end);
  pending = undefined;
}

export function recordShopPlay(startMs: number, endMs: number): void {
  const uid = getCurrentSession()?.user.uid;
  if (!uid) return;
  const start = Math.floor(startMs / 1000);
  const end = Math.floor(endMs / 1000);
  if (end <= start) return;
  const day = shopDayNumber(start);
  if (day === shopDayNumber(end - 1) && completed?.uid === uid && completed.days.includes(shopDayKey(day))) return;
  if (pending && (pending.uid !== uid || pending.end !== start || end - pending.start > 120)) persistShopPlay();
  pending = { uid, start: pending?.start ?? start, end };
  if (end - pending.start >= 60) persistShopPlay();
}

export function shopPlayPending(): boolean {
  const uid = getCurrentSession()?.user.uid;
  if (!uid) return false;
  return pending?.uid === uid || !!queueDb().prepare('SELECT 1 FROM shop_play_outbox WHERE uid=? AND ends>? LIMIT 1')
    .get(uid, Math.floor(Date.now() / 1000) - SHOP_PLAY_WINDOW);
}

export function synchronizeShopPlay(): Promise<void> {
  if (inFlight) return inFlight;
  const uid = getCurrentSession()?.user.uid;
  if (!uid || Date.now() < retryAfter) return Promise.resolve();
  inFlight = flush(uid).catch(() => { retryAfter = Date.now() + 30_000; }).finally(() => { inFlight = undefined; });
  return inFlight;
}

async function flush(uid: string) {
  persistShopPlay();
  const db = queueDb();
  db.prepare('DELETE FROM shop_play_outbox WHERE ends<=?').run(Math.floor(Date.now() / 1000) - SHOP_PLAY_WINDOW);
  const read = db.prepare('SELECT starts AS start,ends AS end FROM shop_play_outbox WHERE uid=? ORDER BY starts,ends LIMIT 180');
  const remove = db.prepare('DELETE FROM shop_play_outbox WHERE uid=? AND starts=? AND ends=?');
  while (getCurrentSession()?.user.uid === uid) {
    const rows = read.all(uid) as unknown as ShopWindow[];
    if (rows.length === 0) return;
    const fullDays = await uploadShopPlay(rows);
    if (!fullDays) {
      retryAfter = Date.now() + 120_000;
      return;
    }
    completed = { uid, days: fullDays };
    db.exec('BEGIN');
    try {
      for (const { start, end } of rows) remove.run(uid, start, end);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
