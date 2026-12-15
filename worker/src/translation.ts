import { requireUser, communityFailure } from './community-common.ts';
import { checkRateLimit } from './request-limits.ts';
import type { RouteHandler } from './types.ts';
import { errorResponse } from './utils.ts';

const POE2_TAG = 'poe2-27404403';
const POE2_ASSET_NAME = 'poe2-27404403.bin';
const POE2_EXPECTED_SIZE = 88198211;
const ASSET_CACHE_TTL_MS = 5 * 60 * 1000;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

let cachedAsset: { key: string; id: number; expiresAt: number } | null = null;

/** Clears the in-memory GitHub release asset ID cache (used in unit tests). */
export function resetTranslationCacheForTests(): void {
  cachedAsset = null;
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

async function resolveAssetId(repo: string, token: string, bypassCache = false): Promise<number | null> {
  const cacheKey = `${repo}:${POE2_TAG}`;
  const now = Date.now();
  if (!bypassCache && cachedAsset && cachedAsset.key === cacheKey && cachedAsset.expiresAt > now) {
    return cachedAsset.id;
  }

  const releaseRes = await fetch(
    `https://api.github.com/repos/${repo}/releases/tags/${POE2_TAG}`,
    { headers: buildGitHubHeaders(token, 'application/vnd.github+json') },
  );
  if (!releaseRes.ok) return null;

  const release = (await releaseRes.json()) as {
    assets?: Array<{ id?: unknown; name?: unknown; size?: unknown }>;
  };
  const asset = release?.assets?.find(
    (item) => item.name === POE2_ASSET_NAME && item.size === POE2_EXPECTED_SIZE && typeof item.id === 'number',
  );
  if (!asset || typeof asset.id !== 'number') return null;

  cachedAsset = { key: cacheKey, id: asset.id, expiresAt: now + ASSET_CACHE_TTL_MS };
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

export const downloadTranslation: RouteHandler = async (request, env, _ctx) => {
  try {
    const user = await requireUser(request, env);
    const limited = await checkRateLimit(env.EXPENSIVE_RATE_LIMITER, 'poe2:' + user.uid);
    if (limited) return limited;

    const token = env.PATCH_GH_TOKEN?.trim() || '';
    const repo = env.PATCH_GH_REPO?.trim() || '';
    if (!token || !REPO_PATTERN.test(repo)) {
      return errorResponse('Patch storage unavailable', 503);
    }

    const cacheKey = `${repo}:${POE2_TAG}`;
    const usedCache = Boolean(cachedAsset && cachedAsset.key === cacheKey && cachedAsset.expiresAt > Date.now());
    let assetId = await resolveAssetId(repo, token, false);
    if (assetId === null) {
      return errorResponse('Patch unavailable', 503);
    }

    let result = await fetchSignedAssetUrl(repo, token, assetId);
    if (!result.url && result.status === 404 && usedCache) {
      cachedAsset = null;
      assetId = await resolveAssetId(repo, token, true);
      if (assetId === null) {
        return errorResponse('Patch unavailable', 503);
      }
      result = await fetchSignedAssetUrl(repo, token, assetId);
    }

    if (!result.url) {
      return errorResponse('Patch unavailable', 503);
    }

    return new Response(
      JSON.stringify({ url: result.url, size: POE2_EXPECTED_SIZE, build: '27404403' }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store, no-transform',
          'X-Content-Type-Options': 'nosniff',
        },
      },
    );
  } catch (err) {
    return communityFailure(err);
  }
};
