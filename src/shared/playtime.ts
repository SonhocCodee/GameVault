export const MAX_PLAYTIME_HOURS = 100_000;

export const MAX_PLAYTIME_MINUTES = MAX_PLAYTIME_HOURS * 60;

export function clampPlaytimeMinutes(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_PLAYTIME_MINUTES, Math.max(0, Math.floor(value)));
}

export function normalizePlaytimeTotal(
  total: number,
  recorded: number,
): number {
  if (!Number.isFinite(total) || total > MAX_PLAYTIME_MINUTES) {
    return clampPlaytimeMinutes(recorded);
  }
  return clampPlaytimeMinutes(total);
}
