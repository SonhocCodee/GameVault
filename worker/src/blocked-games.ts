import type { Env } from './types.ts';

function normalizeCandidateKeys(keys: Iterable<string | null | undefined>): string[] {
  const unique = new Set<string>();
  for (const raw of keys) {
    if (typeof raw !== 'string') continue;
    const lower = raw.trim().toLowerCase();
    if (lower) unique.add(lower);
  }
  return Array.from(unique);
}

/**
 * Checks whether any of the candidate game keys is blocked by an admin deletion
 * using an indexed PRIMARY KEY lookup on `blocked_game_keys`.
 */
export async function isBlockedGameKey(
  env: Env,
  ...keys: Array<string | null | undefined>
): Promise<boolean> {
  const candidates = normalizeCandidateKeys(keys);
  if (candidates.length === 0) return false;
  const placeholders = candidates.map(() => '?').join(', ');
  try {
    const row = await env.DB.prepare(
      `SELECT 1 AS hit FROM blocked_game_keys WHERE game_key IN (${placeholders}) LIMIT 1`
    )
      .bind(...candidates)
      .first<{ hit: number }>();
    return Boolean(row?.hit);
  } catch {
    // Graceful fallback if blocked_game_keys is not yet migrated in isolated tests
    return false;
  }
}

/**
 * Batch-fetches the subset of candidate game keys that are present in `blocked_game_keys`
 * using chunked PRIMARY KEY lookups instead of a full-table scan.
 */
export async function getBlockedGameKeysForList(
  env: Env,
  keys: Iterable<string | null | undefined>
): Promise<Set<string>> {
  const candidates = normalizeCandidateKeys(keys);
  const blocked = new Set<string>();
  if (candidates.length === 0) return blocked;

  try {
    for (let i = 0; i < candidates.length; i += 80) {
      const chunk = candidates.slice(i, i + 80);
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await env.DB.prepare(
        `SELECT game_key FROM blocked_game_keys WHERE game_key IN (${placeholders})`
      )
        .bind(...chunk)
        .all<{ game_key: string }>();
      for (const row of res.results || []) {
        if (row.game_key) blocked.add(String(row.game_key).toLowerCase());
      }
    }
  } catch {
    // Graceful fallback if blocked_game_keys is not yet migrated in isolated tests
  }

  return blocked;
}
