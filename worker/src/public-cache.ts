const RANKING_LIMITS = new Set(['6', '20', '24']);
const RANKING_SORTS = new Set(['players', 'hours', 'completed', 'score']);
const CLASSIFICATIONS = new Set(['all', 'online', 'hybrid', 'offline', 'unknown']);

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

export async function servePublicRankings(
  request: Request,
  url: URL,
  executionCtx: { waitUntil(promise: Promise<unknown>): void } | undefined,
  load: () => Promise<Response>,
): Promise<Response> {
  const cache = typeof caches === 'undefined' ? undefined : (caches as CacheStorage & { default?: Cache }).default;
  const key = executionCtx && cache ? publicRankingCacheKey(request, url) : null;
  if (!cache || !key || !executionCtx) return load();

  const cached = await cache.match(key).catch(() => undefined);
  if (cached) {
    const response = new Response(cached.body, cached);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const response = await load();
  if (response.ok) {
    const entry = new Response(response.clone().body, response);
    entry.headers.set('Cache-Control', 'public, max-age=30');
    executionCtx.waitUntil(cache.put(key, entry).catch(() => {}));
  }
  return response;
}
