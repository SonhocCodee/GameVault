import type { Game } from './types.js';

export const COMPLETION_REMINDER_MIN_MINUTES = 600; // 10 hours
export const COMPLETION_REMINDER_IDLE_DAYS = 7;
export const COMPLETION_REMINDER_IDLE_MS = COMPLETION_REMINDER_IDLE_DAYS * 24 * 60 * 60 * 1000;
export const COMPLETION_REMINDER_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

export interface CompletionReminderCandidate {
  game: Game;
  idleDays: number;
  hoursPlayed: number;
  lastPlayedIso: string;
}

const SNOOZE_STORAGE_PREFIX = 'gv.completionReminder.snooze.v1.';

export function parseGameTimestampMs(value?: string | null): number | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // SQLite datetime('now', 'localtime') or datetime('now') uses `YYYY-MM-DD HH:MM:SS`
  const normalized =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
      ? trimmed.replace(' ', 'T')
      : trimmed;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

export function findCompletionReminderCandidates(
  games: readonly Game[],
  options?: {
    nowMs?: number;
    activeGameIds?: ReadonlySet<number>;
    snoozedUntilByGameId?: Readonly<Record<string, number>>;
  },
): CompletionReminderCandidate[] {
  const nowMs = options?.nowMs ?? Date.now();
  const activeIds = options?.activeGameIds;
  const snoozes = options?.snoozedUntilByGameId;

  const matched: Array<CompletionReminderCandidate & { lastPlayedMs: number }> = [];
  for (const game of games) {
    if (!game || (game.status !== 'playing' && game.status !== 'paused')) continue;
    if (activeIds?.has(game.id)) continue;
    const minutes = Number(game.playtime_minutes || 0);
    if (minutes < COMPLETION_REMINDER_MIN_MINUTES) continue;

    const lastPlayedMs = parseGameTimestampMs(game.last_played_at);
    if (lastPlayedMs === null) continue;
    const elapsedMs = nowMs - lastPlayedMs;
    if (elapsedMs < COMPLETION_REMINDER_IDLE_MS) continue;

    const snoozedUntil = snoozes?.[String(game.id)];
    if (typeof snoozedUntil === 'number' && snoozedUntil > nowMs) continue;

    matched.push({
      game,
      idleDays: Math.floor(elapsedMs / 86_400_000),
      hoursPlayed: Math.round((minutes / 60) * 10) / 10,
      lastPlayedIso: new Date(lastPlayedMs).toISOString(),
      lastPlayedMs,
    });
  }

  return matched
    .sort((a, b) => {
      const playtimeDiff = (b.game.playtime_minutes || 0) - (a.game.playtime_minutes || 0);
      if (playtimeDiff !== 0) return playtimeDiff;
      if (b.lastPlayedMs !== a.lastPlayedMs) return b.lastPlayedMs - a.lastPlayedMs;
      return a.game.id - b.game.id;
    })
    .map(({ lastPlayedMs: _ms, ...candidate }) => candidate);
}

export function resolveCompletedDateIso(
  game: Pick<Game, 'last_played_at'>,
  now: Date = new Date(),
): string {
  const parsedMs = parseGameTimestampMs(game.last_played_at);
  const d = parsedMs !== null ? new Date(parsedMs) : now;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}T00:00:00`;
}

export function loadCompletionReminderSnoozes(
  accountKey: string,
  nowMs: number = Date.now(),
): Record<string, number> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  const storageKey = `${SNOOZE_STORAGE_PREFIX}${accountKey || 'local'}`;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cleaned: Record<string, number> = {};
    let changed = false;
    for (const [id, until] of Object.entries(parsed)) {
      if (typeof until === 'number' && Number.isFinite(until) && until > nowMs) {
        cleaned[id] = until;
      } else {
        changed = true;
      }
    }
    if (changed) {
      window.localStorage.setItem(storageKey, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function saveCompletionReminderSnooze(
  accountKey: string,
  gameId: number,
  nowMs: number = Date.now(),
): Record<string, number> {
  const next = loadCompletionReminderSnoozes(accountKey, nowMs);
  next[String(gameId)] = nowMs + COMPLETION_REMINDER_SNOOZE_MS;
  if (typeof window !== 'undefined' && window.localStorage) {
    const storageKey = `${SNOOZE_STORAGE_PREFIX}${accountKey || 'local'}`;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Ignore quota / privacy mode errors
    }
  }
  return next;
}
