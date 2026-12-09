import { currentRankingMonth } from '../../src/shared/monthly.ts';

const RANKING_LIMITS = new Set(['6', '20', '24']);
const RANKING_SORTS = new Set(['players', 'hours', 'completed', 'score']);
const CLASSIFICATIONS = new Set(['all', 'online', 'hybrid', 'offline', 'unknown']);
const MONTHLY_RANKING_LIMITS = new Set(['20', '50']);
const PLAYER_SORTS = new Set(['completed', 'hours', 'games']);

export function publicRankingCacheKey(request: Request, url: URL): Request | null {
  if (request.method !== 'GET' || request.headers.has('Authorization') || request.headers.has('Cookie')) return null;
  if (url.pathname !== '/api/community/rankings') return null;
  const params = url.searchParams;
  if (params.get('q') || (params.get('offset') || '0') !== '0') return null;
  const sort = params.get('sort') || 'players';
  const classification = params.get('classification') || 'all';
  const limit = params.get('limit') || '20';
  if (!RANKING_LIMITS.has(limit) || !RANKING_SORTS.has(sort) || !CLASSIFICATIONS.has(classification)) return null;

  const key = new URL(url.pathname, url.origin);
  key.search = new URLSearchParams({ sort, classification, limit, cache: 'public-rankings-v1' }).toString();
  return new Request(key);
}

export function publicMonthlyRankingCacheKey(url: URL): { key: Request; ttlSeconds: number } | null {
  if (url.pathname !== '/api/community/rankings/monthly') return null;
  const limit = url.searchParams.get('limit') || '20';
  if (!MONTHLY_RANKING_LIMITS.has(limit)) return null;
  const currentMonth = currentRankingMonth();
  const month = url.searchParams.get('month') || currentMonth;
  if (!/^\d{4}-\d{2}$/.test(month)) return null;

  const key = new URL(url.pathname, url.origin);
  key.search = new URLSearchParams({
    month,
    limit,
    cache: 'public-monthly-rankings-v1',
  }).toString();
  return {
    key: new Request(key),
    ttlSeconds: month < currentMonth ? 600 : 60,
  };
}

export function publicShopCatalogCacheKey(url: URL): Request | null {
  if (url.pathname !== '/api/community/shop/catalog') return null;
  const key = new URL(url.pathname, url.origin);
  key.search = new URLSearchParams({ cache: 'public-shop-catalog-v1' }).toString();
  return new Request(key);
}

export function publicCommunityCacheSpec(
  request: Request,
  url: URL,
): { key: Request; ttlSeconds: number } | null {
  if (request.method !== 'GET') return null;

  const rankingKey = publicRankingCacheKey(request, url);
  if (rankingKey) return { key: rankingKey, ttlSeconds: 30 };

  const monthlySpec = publicMonthlyRankingCacheKey(url);
  if (monthlySpec) return monthlySpec;

  const shopCatalogKey = publicShopCatalogCacheKey(url);
  if (shopCatalogKey) return { key: shopCatalogKey, ttlSeconds: 60 };

  if (request.headers.has('Authorization') || request.headers.has('Cookie')) return null;

  if (url.pathname === '/api/community/players') {
    const params = url.searchParams;
    if ((params.get('offset') || '0') !== '0' || (params.get('limit') || '20') !== '20') return null;
    const sort = params.get('sort') || 'completed';
    if (!PLAYER_SORTS.has(sort)) return null;
    const includeTopGames = params.get('includeTopGames') === '1' ? '1' : '0';
    const key = new URL(url.pathname, url.origin);
    key.search = new URLSearchParams({
      sort,
      includeTopGames,
      cache: 'public-players-v1',
    }).toString();
    return { key: new Request(key), ttlSeconds: 60 };
  }

  if (url.pathname === '/api/community/players/monthly') {
    const params = url.searchParams;
    if ((params.get('offset') || '0') !== '0' || (params.get('limit') || '20') !== '20') return null;
    const currentMonth = currentRankingMonth();
    const month = params.get('month') || currentMonth;
    if (!/^\d{4}-\d{2}$/.test(month)) return null;
    const includeTopGames = params.get('includeTopGames') === '1' ? '1' : '0';
    const key = new URL(url.pathname, url.origin);
    key.search = new URLSearchParams({
      month,
      includeTopGames,
      cache: 'public-players-monthly-v1',
    }).toString();
    return {
      key: new Request(key),
      ttlSeconds: month < currentMonth ? 600 : 60,
    };
  }

  return null;
}

export function invalidateShopCatalogCache(
  request: Request,
  executionCtx?: { waitUntil(promise: Promise<unknown>): void },
): void {
  const cache = typeof caches === 'undefined' ? undefined : (caches as CacheStorage & { default?: Cache }).default;
  if (!cache) return;
  const url = new URL('/api/community/shop/catalog', request.url);
  const key = publicShopCatalogCacheKey(url);
  if (!key) return;
  const task = cache.delete(key).catch(() => false);
  if (executionCtx?.waitUntil) {
    executionCtx.waitUntil(task);
  }
}

export async function servePublicCommunityCache(
  request: Request,
  url: URL,
  executionCtx: { waitUntil(promise: Promise<unknown>): void } | undefined,
  load: () => Promise<Response>,
): Promise<Response> {
  const cache = typeof caches === 'undefined' ? undefined : (caches as CacheStorage & { default?: Cache }).default;
  const spec = executionCtx && cache ? publicCommunityCacheSpec(request, url) : null;
  if (!cache || !spec || !executionCtx) return load();

  const cached = await cache.match(spec.key).catch(() => undefined);
  if (cached) {
    const response = new Response(cached.body, cached);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const response = await load();
  if (response.ok) {
    const entry = new Response(response.clone().body, response);
    entry.headers.set('Cache-Control', `public, max-age=${spec.ttlSeconds}`);
    executionCtx.waitUntil(cache.put(spec.key, entry).catch(() => {}));
  }
  return response;
}

export const servePublicRankings = servePublicCommunityCache;
