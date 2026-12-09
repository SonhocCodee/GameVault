import type { Env, RateLimiter } from './types.ts';
import { errorResponse, getClientIp } from './utils.ts';

const EXPENSIVE_ROUTES = new Set([
  '/api/library',
  '/api/library/sync',
  '/api/images/upload',
  '/api/covers/cache',
  '/api/covers/upload',
  '/api/covers/igdb-fallback',
  '/api/catalog/non-steam-search',
  '/api/community/uploads',
  '/api/community/live',
  '/api/community/players',
  '/api/community/players/monthly',
  '/api/community/rankings',
  '/api/community/rankings/monthly',
  '/api/community/search',
  '/api/community/steam-top',
  '/api/leaderboard',
]);

export async function checkRateLimit(binding: RateLimiter | undefined, key: string): Promise<Response | null> {
  if (!binding) return null;
  const { success } = await binding.limit({ key });
  return success ? null : errorResponse('Too many requests. Please wait and retry.', 429, {
    'Cache-Control': 'no-store',
    'Retry-After': '60',
  });
}

export async function checkApiRateLimit(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const ip = getClientIp(request, env);
  const apiLimit = await checkRateLimit(env.API_RATE_LIMITER, ip);
  if (apiLimit) return apiLimit;
  const path = pathname.replace(/\/+$/, '');
  if (path === '/api/auth/google' || path === '/api/auth/refresh' || path === '/api/internal/release-notify') return checkRateLimit(env.LOGIN_RATE_LIMITER, ip);
  if (EXPENSIVE_ROUTES.has(path)) return checkRateLimit(env.EXPENSIVE_RATE_LIMITER, `${path}:${ip}`);
  return null;
}
