import type { Game } from './types.js';
import { findNonSteamIdentityByTitle } from './game-identity.ts';

export const COMPLETION_REMINDER_MIN_MINUTES = 600; // 10 hours
export const COMPLETION_REMINDER_IDLE_DAYS = 7;
export const COMPLETION_REMINDER_IDLE_MS = COMPLETION_REMINDER_IDLE_DAYS * 24 * 60 * 60 * 1000;
export const COMPLETION_REMINDER_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
export const AUTO_PAUSE_IDLE_DAYS = 14;
export const AUTO_PAUSE_IDLE_MS = AUTO_PAUSE_IDLE_DAYS * 24 * 60 * 60 * 1000;

export type ReminderKind = 'completion' | 'pause';

export interface CompletionReminderCandidate {
  game: Game;
  idleDays: number;
  hoursPlayed: number;
  lastPlayedIso: string;
  reminderKind: ReminderKind;
}

const ONLINE_ONLY_NON_STEAM_KEYS = new Set([
  't_leagueoflegends',
  't_valorant',
  't_roblox',
  't_fconline',
  't_fortnite',
]);

const ONLINE_ONLY_STEAM_IDS = new Set([
  730,     // Counter-Strike 2
  570,     // Dota 2
  578080,  // PUBG: BATTLEGROUNDS
  1172470, // Apex Legends
  2357570, // Overwatch 2
  381210,  // Dead by Daylight
  440,     // Team Fortress 2
  359550,  // Tom Clancy's Rainbow Six Siege
  252490,  // Rust
  230410,  // Warframe
  1085660, // Destiny 2
  1203220, // NARAKA: BLADEPOINT
  2767030, // Marvel Rivals
  2507950, // Delta Force
  252950,  // Rocket League
  1172620, // Sea of Thieves
  1407200, // World of Tanks
  552990,  // World of Warships
  236390,  // War Thunder
  238960,  // Path of Exile
  1599340, // Lost Ark
  761890,  // Albion Online
  582660,  // Black Desert
  291550,  // Brawlhalla
  1097150, // Fall Guys
  438100,  // VRChat
  221100,  // DayZ
]);

const ONLINE_ONLY_NORMALIZED_TITLES = new Set([
  'valorant',
  'leagueoflegends',
  'lienminhhuyenthoai',
  'teamfighttactics',
  'tft',
  'roblox',
  'fconline',
  'easportsfconline',
  'fifaonline4',
  'fortnite',
  'genshinimpact',
  'honkaistarrail',
  'wutheringwaves',
  'zenlesszonezero',
  'overwatch',
  'overwatch2',
  'counterstrike2',
  'counterstrikeglobaloffensive',
  'cs2',
  'csgo',
  'dota2',
  'apexlegends',
  'pubg',
  'pubgbattlegrounds',
  'pubgmobile',
  'freefire',
  'crossfire',
  'dotkich',
  'audition',
  'worldofwarcraft',
  'finalfantasyxiv',
  'ffxiv',
  'guildwars2',
  'arenabreakout',
  'arenabreakoutinfinite',
  'escapefromtarkov',
  'marvelrivals',
  'deltaforce',
  'narakabladepoint',
  'warframe',
  'destiny2',
  'deadbydaylight',
  'rainbowsixsiege',
  'tomclancysrainbowsixsiege',
  'rocketleague',
  'brawlhalla',
  'fallguys',
  'rust',
  'dayz',
  'warthunder',
  'worldoftanks',
  'worldofwarships',
  'albiononline',
  'lostark',
  'pathofexile',
  'blackdesert',
  'blackdesertonline',
  'seaofthieves',
  'vrchat',
  'teamfortress2',
]);

function normalizeTitleForOnlineCheck(title?: string | null): string {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function resolveReminderGameKind(
  game: Pick<Game, 'title' | 'steam_id' | 'classification'>,
): 'online' | 'offline' {
  if (game.classification === 'online') return 'online';
  if (game.classification === 'offline' || game.classification === 'hybrid') return 'offline';

  const identity = findNonSteamIdentityByTitle(game.title || '');
  if (identity && ONLINE_ONLY_NON_STEAM_KEYS.has(identity.gameKey)) {
    return 'online';
  }

  const steamId = Number(game.steam_id);
  if (Number.isFinite(steamId) && steamId > 0 && ONLINE_ONLY_STEAM_IDS.has(steamId)) {
    return 'online';
  }

  const normalizedTitle = normalizeTitleForOnlineCheck(game.title);
  if (normalizedTitle && ONLINE_ONLY_NORMALIZED_TITLES.has(normalizedTitle)) {
    return 'online';
  }

  return 'offline';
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
    if (!game) continue;
    const gameKind = resolveReminderGameKind(game);
    const reminderKind: ReminderKind = gameKind === 'online' ? 'pause' : 'completion';
    if (gameKind === 'online') {
      if (game.status !== 'playing') continue;
    } else if (game.status !== 'playing' && game.status !== 'paused') {
      continue;
    }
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
      reminderKind,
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
