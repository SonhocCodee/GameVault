import {
  downloadTranslation,
  downloadTranslationLatest,
  downloadTranslationV2,
  downloadTranslationV3,
  translationRoutes,
  getTranslationCatalog,
  getTranslationManifestV3,
  getTranslationManifest,
} from './translation.ts';
import { Router } from './router.ts';
import { telegramSettings, recordServerError } from './routes/telegram.ts';
import { checkApiRateLimit } from './request-limits.ts';
import { servePublicCommunityCache } from './public-cache.ts';
import { refreshCatalogMetadata } from './game-metadata.ts';
import {
  applySecurityHeaders,
  buildCorsHeaders,
  errorResponse,
  getPublicOrigin,
  isAllowedOrigin,
  PayloadTooLargeError,
  StorageCapacityError,
} from './utils.ts';
import type { Env, RouteContext } from './types.ts';
export { CommunityLive } from './community-live.ts';
export { ChatLive } from './chat-live.ts';
import { handleInternalReleaseNotify, handleTrackerRules, handleTrackerAdmin } from './community-live.ts';
import { registerCommunityRoutes } from './routes/community.ts';
import { cleanupShopPlayWindows, registerShopRoutes } from './routes/shop.ts';
import { registerCommentStickerRoutes } from './routes/comment-stickers.ts';
import { registerDiscoveryRoutes } from './routes/discovery.ts';
import { reconcileCalendarReleases, registerReleaseCalendarRoutes } from './routes/release-calendar.ts';
import { registerPowerRoutes, maybeAutoRefreshPricing } from './routes/power.ts';
import { settleWeeklyTopRewards } from './shop-missions.ts';

// Routes
import { handleHealth } from './routes/health.ts';
import { handleGoogleAuth, handleRefreshSession, handleGetSession, handleLogout } from './auth.ts';
import { handleLeaderboard } from './routes/leaderboard.ts';
import { handleGetReviews, handleSubmitReview, handleDeleteReview } from './routes/reviews.ts';
import { handleGetUser, handleUpdateHardware, handleUserHeartbeat, handleAdminGetUsers, handleDeleteAccount } from './routes/users.ts';
import {
  handleGetBanStatus,
  handleReportPubgViolation,
  handleSubmitUnbanAppeal,
  handleAdminListBans,
  handleAdminUnbanUser,
  handleAdminRejectAppeal,
} from './account-bans.ts';
import { handleGetCurrentPick, handleVotePick, handleUnvotePick } from './routes/picks.ts';
import { handleImageUpload, handleImageGet } from './routes/images.ts';
import { handleGetLibrary, handleSyncLibrary } from './routes/library.ts';
import { handleSubmitClientLog, handleAdminGetClientLogs } from './routes/logs.ts';
import { handleAdminServerStatus } from './routes/server-status.ts';
import {
  handleCreateBugReport,
  handleGetBugReports,
  handleAdminGetBugReports,
  handleAdminGetBugReportDetail,
  handleAdminUpdateBugReport,
} from './routes/bugs.ts';
import {
  handleGetCover,
  handleIgdbFallback,
  handleNonSteamCatalogSearch,
  handleCacheCover,
  handleUploadCover,
  handleAdminConfig,
  handleAdminMe,
  handleAdminGetCovers,
  handleAdminUpdateCover,
  handleAdminUploadCover,
  handleAdminDiscoverGames,
  handleAdminIgdbSearch,
  handleAdminHealthCheck,
  handleAdminBatchIngest,
  handleAdminSyncAll,
  handleAdminDeleteCover,
  handleProxyIgdbImage,
} from './routes/covers.ts';

export const router = new Router();
registerCommunityRoutes(router);
registerShopRoutes(router);
registerCommentStickerRoutes(router);
registerDiscoveryRoutes(router);
registerReleaseCalendarRoutes(router);
registerPowerRoutes(router);

router.get('/api/patches/poe2/catalog', getTranslationCatalog);
for (const { endpoint, handler } of translationRoutes) router.get(endpoint, handler);
router.get('/api/patches/poe2/27434897/latest', downloadTranslationV3);
router.get('/api/patches/poe2/27434897/manifest', getTranslationManifestV3);
router.get('/api/patches/poe2/27404403', downloadTranslation);
router.get('/api/patches/poe2/27404403/v2', downloadTranslationV2);
router.get('/api/patches/poe2/27404403/latest', downloadTranslationLatest);
router.get('/api/patches/poe2/27404403/manifest', getTranslationManifest);

// Health checks
router.get('/health', handleHealth);
router.get('/api/admin/telegram', telegramSettings);
router.post('/api/admin/telegram', telegramSettings);
router.get('/api/health', handleHealth);
router.post('/api/internal/release-notify', handleInternalReleaseNotify);

// Auth
router.post('/api/auth/google', handleGoogleAuth);
router.post('/api/auth/refresh', handleRefreshSession);
router.get('/api/auth/session', handleGetSession);
router.post('/api/auth/logout', handleLogout);

// Leaderboard
router.get('/api/leaderboard', handleLeaderboard);

// Game reviews CRUD
router.get('/api/games/:gameKey/reviews', handleGetReviews);
router.post('/api/games/:gameKey/reviews', handleSubmitReview);
router.delete('/api/games/:gameKey/reviews', handleDeleteReview);

// Users & Hardware
router.get('/api/users/:uid', handleGetUser);
router.put('/api/users/me/hardware', handleUpdateHardware);
router.post('/api/users/me/heartbeat', handleUserHeartbeat);
router.delete('/api/users/me', handleDeleteAccount);

// Account bans & unban appeals
router.get('/api/account/ban-status', handleGetBanStatus);
router.post('/api/account/ban/pubg', handleReportPubgViolation);
router.post('/api/account/unban-appeal', handleSubmitUnbanAppeal);
router.get('/api/admin/bans', handleAdminListBans);
router.post('/api/admin/bans/:uid/unban', handleAdminUnbanUser);
router.post('/api/admin/bans/:uid/reject', handleAdminRejectAppeal);

// Community picks & voting
router.get('/api/picks/current', handleGetCurrentPick);
router.post('/api/picks/vote', handleVotePick);
router.delete('/api/picks/vote', handleUnvotePick);

// Multi-device game library sync
router.get('/api/library', handleGetLibrary);
router.post('/api/library/sync', handleSyncLibrary);

// Client diagnostic logs
router.post('/api/logs', handleSubmitClientLog);
router.get('/api/admin/logs', handleAdminGetClientLogs);

// Bug reports
router.get('/api/bugs', handleGetBugReports);
router.post('/api/bugs', handleCreateBugReport);
router.get('/api/admin/bugs', handleAdminGetBugReports);
router.get('/api/admin/bugs/:id', handleAdminGetBugReportDetail);
router.put('/api/admin/bugs/:id', handleAdminUpdateBugReport);

// Images (R2 / D1)
router.post('/api/images/upload', handleImageUpload);
router.get('/api/images/:key', handleImageGet);

// Central Game Covers Catalog (Single Source of Truth)
router.get('/api/covers/igdb-fallback', handleIgdbFallback);
router.get('/api/catalog/non-steam-search', handleNonSteamCatalogSearch);
router.get('/api/covers/:gameKey', handleGetCover);
router.post('/api/covers/cache', handleCacheCover);
router.post('/api/covers/upload', handleUploadCover);

// Admin Portal & Game Covers Management
router.get('/api/admin/config', handleAdminConfig);
router.get('/api/admin/me', handleAdminMe);
router.get('/api/admin/server-status', handleAdminServerStatus);
router.get('/api/admin/users', handleAdminGetUsers);
router.get('/api/tracker/blocked-exes', handleTrackerRules);
router.get('/api/admin/tracker', handleTrackerAdmin);
router.put('/api/admin/tracker', handleTrackerAdmin);
router.get('/api/admin/covers', handleAdminGetCovers);
router.post('/api/admin/covers/discover', handleAdminDiscoverGames);
router.post('/api/admin/covers/igdb-search', handleAdminIgdbSearch);
router.get('/api/admin/igdb-image/:size/:imageId', handleProxyIgdbImage);
router.get('/api/community/igdb-image/:size/:imageId', handleProxyIgdbImage);
router.get('/api/download/latest', async () => {
  try {
    const relRes = await fetch('https://api.github.com/repos/SonhocCodee/GameVault/releases/latest', {
      headers: { 'User-Agent': 'GameVault-Worker/1.0', Accept: 'application/vnd.github+json' },
    });
    if (relRes.ok) {
      const rel = (await relRes.json()) as { assets?: Array<{ name?: string; browser_download_url?: string }> };
      const assets = Array.isArray(rel?.assets) ? rel.assets : [];
      const setupAsset =
        assets.find((a) => /^GameVault-Setup-.*\.exe$/i.test(String(a?.name || ''))) ||
        assets.find((a) => /^GameVault-Web-Setup-.*\.exe$/i.test(String(a?.name || '')));
      if (setupAsset?.browser_download_url) {
        return Response.redirect(setupAsset.browser_download_url, 302);
      }
    }
  } catch {}
  return Response.redirect('https://github.com/SonhocCodee/GameVault/releases/latest', 302);
});
router.post('/api/admin/covers/health-check', handleAdminHealthCheck);
router.post('/api/admin/covers/batch-ingest', handleAdminBatchIngest);
router.post('/api/admin/covers/sync-all', handleAdminSyncAll);
router.post('/api/admin/covers/:gameKey/upload', handleAdminUploadCover);
router.put('/api/admin/covers/:gameKey', handleAdminUpdateCover);
router.delete('/api/admin/covers/:gameKey', handleAdminDeleteCover);

async function serveAdminAsset(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (!env.ASSETS || (request.method !== 'GET' && request.method !== 'HEAD')) {
    return null;
  }

  const publicOrigin = getPublicOrigin(request, env);
  const publicUrl = new URL(publicOrigin);

  const finalizeAsset = (res: Response): Response => {
    const headers = new Headers(res.headers);
    const contentType = (headers.get('Content-Type') || '').toLowerCase();
    applySecurityHeaders(headers, publicUrl, url.pathname, contentType.includes('text/html'));
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  };

  if (url.pathname === '/community') return Response.redirect(`${publicOrigin}/community/${url.search}`, 302);
  if (url.pathname.startsWith('/community/')) {
    const subPath = url.pathname.slice('/community/'.length);
    const assetPath = /\.[a-zA-Z0-9]+$/.test(subPath) ? `/community/${subPath}` : '/community/index.html';
    const res = await env.ASSETS.fetch(new Request(new URL(assetPath + url.search, url.origin), { method: request.method, headers: request.headers }));
    return finalizeAsset(res);
  }

  // Redirect /admin -> /admin/ so relative or base paths stay consistent
  if (url.pathname === '/admin') {
    return Response.redirect(`${publicOrigin}/admin/${url.search}`, 302);
  }
  if (url.pathname === '/status' || url.pathname === '/status/') {
    return Response.redirect(`${publicOrigin}/admin/?tab=status`, 302);
  }

  if (url.pathname.startsWith('/admin/')) {
    const subPath = url.pathname.slice('/admin'.length) || '/';
    const hasFileExt = /\.[a-zA-Z0-9]+$/.test(subPath);
    const assetPath = hasFileExt ? subPath : '/index.html';
    const assetUrl = new URL(assetPath + url.search, url.origin);
    const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), {
      method: request.method,
      headers: request.headers,
    }));
    if (assetRes.status !== 404 || !hasFileExt) {
      return finalizeAsset(assetRes);
    }
  }

  return null;
}

function mergeVaryHeader(headers: Headers, valueToAdd: string): void {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', valueToAdd);
    return;
  }
  const parts = existing.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.some((p) => p.toLowerCase() === valueToAdd.toLowerCase())) {
    parts.push(valueToAdd);
    headers.set('Vary', parts.join(', '));
  }
}

function finalizeApiResponse(
  response: Response,
  request: Request,
  env: Env,
  url: URL,
  cors: { allowed: boolean; headers: Record<string, string> }
): Response {
  const finalHeaders = new Headers(response.headers);
  const publicUrl = new URL(getPublicOrigin(request, env));
  for (const [key, value] of Object.entries(cors.headers)) {
    if (key.toLowerCase() === 'vary') {
      mergeVaryHeader(finalHeaders, value);
    } else if (!finalHeaders.has(key)) {
      finalHeaders.set(key, value);
    }
  }
  if (!cors.allowed) {
    finalHeaders.delete('Access-Control-Allow-Origin');
  }
  applySecurityHeaders(finalHeaders, publicUrl, url.pathname, false);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: finalHeaders,
  });
}

export default {
  async fetch(request: Request, env: Env, executionCtx?: any): Promise<Response> {
    const url = new URL(request.url);
    const cors = buildCorsHeaders(request, env, url.pathname);

    // 1. CORS Preflight
    if (request.method === 'OPTIONS') {
      if (!cors.allowed) {
        const headers = new Headers({ 'Content-Type': 'application/json', ...cors.headers });
        applySecurityHeaders(headers, new URL(getPublicOrigin(request, env)), url.pathname, false);
        return new Response(JSON.stringify({ error: 'Origin not allowed' }), { status: 403, headers });
      }
      return new Response(null, { status: 204, headers: cors.headers });
    }

    // CSRF protection for cookie-authenticated state-changing requests
    if (
      (request.method === 'POST' || request.method === 'PUT' || request.method === 'DELETE' || request.method === 'PATCH') &&
      !request.headers.get('Authorization') &&
      /(?:^|;\s*)(?:gv_session|gv_admin_session)=/.test(request.headers.get('Cookie') || '')
    ) {
      const origin = request.headers.get('Origin');
      const secFetchSite = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
      let rejected: Response | null = null;
      if (origin) {
        const allowed =
          isAllowedOrigin(origin, env) ||
          origin === getPublicOrigin(request, env) ||
          origin === url.origin;
        if (!allowed) {
          rejected = errorResponse('Forbidden: invalid origin', 403);
        }
      } else if (secFetchSite !== 'same-origin' && secFetchSite !== 'same-site') {
        rejected = errorResponse('Forbidden: CSRF check failed', 403);
      }
      if (rejected) {
        return finalizeApiResponse(rejected, request, env, url, cors);
      }
    }

    try {
      // Serve standalone Admin Web Dashboard under /admin
      const adminAssetResponse = await serveAdminAsset(request, env, url);
      if (adminAssetResponse) {
        return adminAssetResponse;
      }

      const match = router.match(request.method, url.pathname);

      if (!match) {
        return finalizeApiResponse(
          errorResponse(`Route not found: ${request.method} ${url.pathname}`, 404),
          request,
          env,
          url,
          cors
        );
      }

      const limited = await checkApiRateLimit(request, env, url.pathname);
      if (limited) {
        return finalizeApiResponse(limited, request, env, url, cors);
      }

      const ctx: RouteContext = {
        params: match.params,
        url,
        executionCtx,
      };

      const response = await servePublicCommunityCache(
        request, url, executionCtx, async (source) => match.handler(source, env, ctx), env,
      );
      if (response.status === 101) return response;
      if (response.status >= 500) recordServerError(env, executionCtx);

      return finalizeApiResponse(response, request, env, url, cors);
    } catch (err: any) {
      if (err instanceof PayloadTooLargeError) {
        return finalizeApiResponse(errorResponse(err.message, 413), request, env, url, cors);
      }
      if (err instanceof StorageCapacityError) {
        return finalizeApiResponse(errorResponse(err.message, 507), request, env, url, cors);
      }
      console.error('[Worker Error]', err);
      recordServerError(env, executionCtx);
      return finalizeApiResponse(errorResponse('Internal Server Error', 500), request, env, url, cors);
    }
  },

  async scheduled(_event: any, env: Env, executionCtx: any): Promise<void> {
    const work: Promise<unknown>[] = _event?.cron === '15 * * * *'
      ? [reconcileCalendarReleases(env)]
      : [maybeAutoRefreshPricing(env), refreshCatalogMetadata(env, 15), settleWeeklyTopRewards(env)];
    if (_event?.cron === '15 * * * *' && env.CHAT_DB) {
      work.push(env.CHAT_DB.prepare('DELETE FROM chat_images WHERE expires <= ?').bind(Date.now()).run().then(() => undefined));
    }
    if (_event?.cron === '15 * * * *' && env.CHAT_IMAGE_DB) {
      work.push(env.CHAT_IMAGE_DB.prepare('DELETE FROM chat_image_blobs WHERE expires <= ?').bind(Date.now()).run());
    }
    if (_event?.cron === '15 * * * *') {
      work.push(cleanupShopPlayWindows(env));
    }
    const task = Promise.allSettled(work).then((results) => {
      for (const result of results) {
        if (result.status === 'rejected') {
          console.error('[Worker Scheduled Error]', result.reason);
        }
      }
    });
    if (executionCtx && typeof executionCtx.waitUntil === 'function') {
      executionCtx.waitUntil(task);
    } else {
      await task;
    }
  },
};
