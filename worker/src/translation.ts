import { requireUser, communityFailure } from './community-common.ts';
import { checkRateLimit } from './request-limits.ts';
import type { RouteHandler } from './types.ts';
import { errorResponse } from './utils.ts';

interface TranslationAssetSpec {
  version: 'v1' | 'v2';
  tag: string;
  assetName: string;
  expectedSize: number;
  build: string;
}

const POE2_SPECS: Record<'v1' | 'v2', TranslationAssetSpec> = {
  v1: {
    version: 'v1',
    tag: 'poe2-27404403',
    assetName: 'poe2-27404403.bin',
    expectedSize: 88198211,
    build: '27404403',
  },
  v2: {
    version: 'v2',
    tag: 'poe2-27404403-v2',
    assetName: 'poe2-27404403-v2.bin',
    expectedSize: 83444725,
    build: '27404403',
  },
};

const ASSET_CACHE_TTL_MS = 5 * 60 * 1000;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const cachedAssets = new Map<string, { id: number; expiresAt: number }>();

/** Clears the in-memory GitHub release asset ID cache (used in unit tests). */
export function resetTranslationCacheForTests(): void {
  cachedAssets.clear();
}

function buildGitHubHeaders(token: string, accept: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    'User-Agent': 'GameVault-Worker',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function isAllowedDownloadHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

async function resolveAssetId(
  repo: string,
  token: string,
  spec: TranslationAssetSpec,
  bypassCache = false,
): Promise<number | null> {
  const cacheKey = `${repo}:${spec.tag}`;
  const now = Date.now();
  const cached = cachedAssets.get(cacheKey);
  if (!bypassCache && cached && cached.expiresAt > now) {
    return cached.id;
  }

  const releaseRes = await fetch(
    `https://api.github.com/repos/${repo}/releases/tags/${spec.tag}`,
    { headers: buildGitHubHeaders(token, 'application/vnd.github+json') },
  );
  if (!releaseRes.ok) return null;

  const release = (await releaseRes.json()) as {
    assets?: Array<{ id?: unknown; name?: unknown; size?: unknown }>;
  };
  const asset = release?.assets?.find(
    (item) => item.name === spec.assetName && item.size === spec.expectedSize && typeof item.id === 'number',
  );
  if (!asset || typeof asset.id !== 'number') return null;

  cachedAssets.set(cacheKey, { id: asset.id, expiresAt: now + ASSET_CACHE_TTL_MS });
  return asset.id;
}

async function fetchSignedAssetUrl(repo: string, token: string, assetId: number): Promise<{ url?: string; status: number }> {
  const assetRes = await fetch(
    `https://api.github.com/repos/${repo}/releases/assets/${assetId}`,
    {
      headers: buildGitHubHeaders(token, 'application/octet-stream'),
      redirect: 'manual',
    },
  );
  const location = assetRes.headers.get('location');
  if (assetRes.status >= 300 && assetRes.status < 400 && location && isAllowedDownloadHost(location)) {
    return { url: location, status: assetRes.status };
  }
  return { status: assetRes.status };
}

function makeTranslationHandler(versionKey: 'v1' | 'v2'): RouteHandler {
  const spec = POE2_SPECS[versionKey];
  return async (request, env, _ctx) => {
    try {
      const user = await requireUser(request, env);
      const limited = await checkRateLimit(env.EXPENSIVE_RATE_LIMITER, 'poe2:' + user.uid);
      if (limited) return limited;

      const token = env.PATCH_GH_TOKEN?.trim() || '';
      const repo = env.PATCH_GH_REPO?.trim() || '';
      if (!token || !REPO_PATTERN.test(repo)) {
        return errorResponse('Patch storage unavailable', 503);
      }

      const cacheKey = `${repo}:${spec.tag}`;
      const cached = cachedAssets.get(cacheKey);
      const usedCache = Boolean(cached && cached.expiresAt > Date.now());
      let assetId = await resolveAssetId(repo, token, spec, false);
      if (assetId === null) {
        return errorResponse('Patch unavailable', 503);
      }

      let result = await fetchSignedAssetUrl(repo, token, assetId);
      if (!result.url && result.status === 404 && usedCache) {
        cachedAssets.delete(cacheKey);
        assetId = await resolveAssetId(repo, token, spec, true);
        if (assetId === null) {
          return errorResponse('Patch unavailable', 503);
        }
        result = await fetchSignedAssetUrl(repo, token, assetId);
      }

      if (!result.url) {
        return errorResponse('Patch unavailable', 503);
      }

      const payload: Record<string, unknown> = {
        url: result.url,
        size: spec.expectedSize,
        build: spec.build,
      };
      if (spec.version === 'v2') {
        payload.version = 'v2';
      }

      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store, no-transform',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      return communityFailure(err);
    }
  };
}

export const downloadTranslation: RouteHandler = makeTranslationHandler('v1');
export const downloadTranslationV2: RouteHandler = makeTranslationHandler('v2');
