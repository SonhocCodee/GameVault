import type { WishlistSearchResult } from './types.ts';

/** Normalizes a title for case-insensitive alphanumeric matching. */
export function normalizeCatalogTitle(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Returns true when a search candidate represents a Non-Steam game. */
export function isNonSteamSearchResult(
  item: Pick<WishlistSearchResult, 'source' | 'appId'>
): boolean {
  return item.source === 'igdb' || !(Number(item.appId) > 0);
}

/** Stable React/lookup key that avoids collisions across Non-Steam items (`appId: 0`). */
export function getSearchResultKey(
  item: Pick<WishlistSearchResult, 'resultKey' | 'source' | 'appId' | 'igdbId' | 'name'>
): string {
  if (item.resultKey) return item.resultKey;
  if (isNonSteamSearchResult(item)) {
    return `igdb:${item.igdbId || normalizeCatalogTitle(item.name) || item.name}`;
  }
  return `steam:${item.appId}`;
}

/** Splits mixed search results into primary Steam and secondary Non-Steam buckets. */
export function partitionCatalogResults<
  T extends Pick<WishlistSearchResult, 'source' | 'appId'>
>(items: readonly T[]): { steam: T[]; nonSteam: T[] } {
  const steam: T[] = [];
  const nonSteam: T[] = [];
  for (const item of items || []) {
    if (isNonSteamSearchResult(item)) nonSteam.push(item);
    else steam.push(item);
  }
  return { steam, nonSteam };
}

/** Formats concise store/platform + release year metadata for Non-Steam entries. */
export function formatNonSteamMeta(
  item: Pick<WishlistSearchResult, 'platformLabel' | 'releaseYear'>
): string {
  const parts: string[] = [item.platformLabel || 'IGDB'];
  if (item.releaseYear) parts.push(String(item.releaseYear));
  return parts.filter(Boolean).join(' • ');
}
