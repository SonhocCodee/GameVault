import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPLETION_REMINDER_IDLE_MS,
  COMPLETION_REMINDER_MIN_MINUTES,
  findCompletionReminderCandidates,
  parseGameTimestampMs,
  resolveCompletedDateIso,
} from '../src/shared/completion-reminder.ts';

function makeGame(overrides = {}) {
  return {
    id: 1,
    title: 'Elden Ring',
    status: 'playing',
    playtime_minutes: 720,
    last_played_at: '2026-11-25T10:00:00Z',
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-25T10:00:00Z',
    ...overrides,
  };
}

test('parseGameTimestampMs parses ISO and SQLite datetime strings', () => {
  assert.ok(parseGameTimestampMs('2026-12-01T10:00:00Z') !== null);
  assert.ok(parseGameTimestampMs('2026-12-01 10:00:00') !== null);
  assert.equal(parseGameTimestampMs(''), null);
  assert.equal(parseGameTimestampMs(null), null);
});

test('findCompletionReminderCandidates matches >=10h and >=7d idle playing/paused games and filters others', () => {
  const nowMs = Date.parse('2026-12-08T10:00:00Z');
  const exactly7DaysAgo = new Date(nowMs - COMPLETION_REMINDER_IDLE_MS).toISOString();
  const sixDaysAgo = new Date(nowMs - (COMPLETION_REMINDER_IDLE_MS - 300_000)).toISOString();

  const games = [
    // Eligible playing game (12h, 13 days ago)
    makeGame({ id: 1, title: 'Elden Ring', status: 'playing', playtime_minutes: 720, last_played_at: '2026-11-25T10:00:00Z' }),
    // Eligible paused game (exact boundary: 600m and 7 days ago)
    makeGame({ id: 2, title: 'Cyberpunk 2077', status: 'paused', playtime_minutes: COMPLETION_REMINDER_MIN_MINUTES, last_played_at: exactly7DaysAgo }),
    // Under 10h -> excluded
    makeGame({ id: 3, title: 'Short Game', status: 'playing', playtime_minutes: 599, last_played_at: '2026-11-20T10:00:00Z' }),
    // Under 7 days -> excluded
    makeGame({ id: 4, title: 'Recent Game', status: 'playing', playtime_minutes: 900, last_played_at: sixDaysAgo }),
    // Completed / dropped / backlog -> excluded
    makeGame({ id: 5, title: 'Done Game', status: 'completed', playtime_minutes: 1500, last_played_at: '2026-11-10T10:00:00Z' }),
    makeGame({ id: 6, title: 'Dropped Game', status: 'dropped', playtime_minutes: 1500, last_played_at: '2026-11-10T10:00:00Z' }),
    makeGame({ id: 7, title: 'Backlog Game', status: 'backlog', playtime_minutes: 1500, last_played_at: '2026-11-10T10:00:00Z' }),
    // Currently active -> excluded
    makeGame({ id: 8, title: 'Running Now', status: 'playing', playtime_minutes: 2000, last_played_at: '2026-11-10T10:00:00Z' }),
    // Missing last_played_at -> excluded
    makeGame({ id: 9, title: 'No Date', status: 'playing', playtime_minutes: 2000, last_played_at: null }),
    // Snoozed -> excluded until snooze expires
    makeGame({ id: 10, title: 'Snoozed Game', status: 'playing', playtime_minutes: 1800, last_played_at: '2026-11-10T10:00:00Z' }),
  ];

  const candidates = findCompletionReminderCandidates(games, {
    nowMs,
    activeGameIds: new Set([8]),
    snoozedUntilByGameId: { '10': nowMs + 60_000 },
  });

  assert.deepEqual(
    candidates.map((c) => c.game.id),
    [1, 2],
  );
  assert.equal(candidates[0].hoursPlayed, 12);
  assert.equal(candidates[0].idleDays, 13);
  assert.equal(candidates[1].hoursPlayed, 10);
  assert.equal(candidates[1].idleDays, 7);

  // Once snooze expires, game 10 re-appears first (highest playtime)
  const afterExpiry = findCompletionReminderCandidates(games, {
    nowMs: nowMs + 120_000,
    activeGameIds: new Set([8]),
    snoozedUntilByGameId: { '10': nowMs + 60_000 },
  });
  assert.deepEqual(
    afterExpiry.map((c) => c.game.id),
    [10, 1, 2],
  );
});

test('resolveCompletedDateIso uses last_played_at date when available and falls back to now', () => {
  assert.equal(
    resolveCompletedDateIso({ last_played_at: '2026-11-25 14:30:00' }, new Date('2026-12-08T10:00:00Z')),
    '2026-11-25T00:00:00',
  );
  assert.equal(
    resolveCompletedDateIso({ last_played_at: null }, new Date(2026, 11, 8, 11, 0, 0)),
    '2026-12-08T00:00:00',
  );
});
