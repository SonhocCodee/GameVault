import { isAccountBanned } from './account-bans.ts';
import { requireUser, communityFailure } from './community-common.ts';
import { checkRateLimit } from './request-limits.ts';
import type { RouteHandler } from './types.ts';
import { errorResponse } from './utils.ts';

interface TranslationAssetSpec {
  version: string;
  original: string;
  tag: string;
  assetName: string;
  expectedSize: number;
  build: string;
  patched: string;
  patchedSize: number;
  bundle: string;
  delta: string;
  deltaSize: number;
  endpoint: string;
}

const POE2_SPECS: Record<string, TranslationAssetSpec> = {
  v1: {
    version: 'v1',
    tag: 'poe2-27404403',
    assetName: 'poe2-27404403.bin',
    expectedSize: 88198211,
    build: '27404403',
    original: '5D467C0D5931F7C1703657437953725F7F6EC0F40A424E2B371F60562202C7A4',
    patched: 'E9A045396525C93ABBF0CF171F88A80605E9295A971699CE7EC1AED98FCD951A',
    patchedSize: 143382025,
    bundle: 'BEBB5AB9F07B4EB47ED5774BC81E0F1B3EC78BC10B425660729446A5C12948DC',
    delta: '538E2559E067A71E7A904EBEF540C0BAC56CAA45F29EE8CE0773FB990BC33C84',
    deltaSize: 63884991,
    endpoint: '/api/patches/poe2/27404403',
  },
  v2: {
    version: 'v2',
    tag: 'poe2-27404403-v2',
    assetName: 'poe2-27404403-v2.bin',
    expectedSize: 83444725,
    build: '27404403',
    original: '5D467C0D5931F7C1703657437953725F7F6EC0F40A424E2B371F60562202C7A4',
    patched: '659B53C5794FE27FC4C610CFE12F48E28BE818A1B8C378DB2D0BDBD8992C94B1',
    patchedSize: 143382016,
    bundle: '52C8B48305954EB6A85DA4E0371FCC1B140F305EA4881532243025CC1DB8056E',
    delta: '3C0D8CB357533D1E523D8B6BAB46B361BC9C5BA9DF52F662735DCDDFDDD9681E',
    deltaSize: 64710084,
    endpoint: '/api/patches/poe2/27404403/latest',
  },
  v3: {
    version: 'v3',
    tag: 'poe2-27434897-v3',
    assetName: 'poe2-27434897-v3.bin',
    expectedSize: 43954166,
    build: '27434897',
    original: '9602BED98E9179312EDC077A0920D33FC4BB345CAF34CA7CFB77F8A6D275F983',
    patched: '1D4D6F282DC44A4AC72BC83E6BDA364323E0C22AE8483A9BDFFCE666AFABD7CE',
    patchedSize: 142928837,
    bundle: 'F70DD20BB569E344C70283AE084B056B6024196AEF264BD9DFAA75AB2E511B49',
    delta: 'CD2A4A7390D146D029D5F582965ACFA10B0A15346833550B93023E31F81F1A68',
    deltaSize: 25291238,
    endpoint: '/api/patches/poe2/27434897/latest',
  },
  v4: {
    version: 'v4',
    tag: 'poe2-27434897-v4',
    assetName: 'poe2-27434897-v4.bin',
    expectedSize: 78430883,
    build: '27434897',
    original: '9602BED98E9179312EDC077A0920D33FC4BB345CAF34CA7CFB77F8A6D275F983',
    patched: '42E4A09A491FBF4D5F833FDA50116F83F98D73696B22BED857A031683C084479',
    patchedSize: 148181549,
    bundle: 'F70DD20BB569E344C70283AE084B056B6024196AEF264BD9DFAA75AB2E511B49',
    delta: '0C581A9B88478B02F4B86A5CF1CBF8660110D46DA1E36A5F66DBB1D0739F5A8D',
    deltaSize: 59767955,
    endpoint: '/api/patches/poe2/27434897/latest',
  },
  // Keep English ItemClasses for stock loot filters. BaseItemTypes already match the original.
  v5: {
    version: 'v5',
    tag: 'poe2-27434897-v5',
    assetName: 'poe2-27434897-v5.bin',
    expectedSize: 78430882,
    build: '27434897',
    original: '9602BED98E9179312EDC077A0920D33FC4BB345CAF34CA7CFB77F8A6D275F983',
    patched: '78FEF6E94D52BBF888D74598E19556F7226C88B4156CEDD3118DE855D35CC543',
    patchedSize: 148181548,
    bundle: 'F70DD20BB569E344C70283AE084B056B6024196AEF264BD9DFAA75AB2E511B49',
    delta: 'F3A51B4A55821758FD52074B0F04753A2B0B216C0CA39C163370629F07863715',
    deltaSize: 59767954,
    endpoint: '/api/patches/poe2/27434897/latest',
  },
  v6: {
    version: 'v6',
    tag: 'poe2-27643583-v6',
    assetName: 'poe2-27643583-v6.bin',
    expectedSize: 44019495,
    build: '27643583',
    original: '54E351E41AF084D7A425DD2566285ECE5FF8F0CEED04C5207E1C4E489E69E59F',
    patched: 'D2F9FB93C894F6CF86622F1B1B0FA6272B5AE6E366B16E4172F3F5FA3AE43A01',
    patchedSize: 143583051,
    bundle: 'F55E1C6360C4756943BD50B456C9B60AF6DC3E4FC1E4B5E8B13F712016EAD288',
    delta: '64631DFCB69AFD56374BCEE2783B8D5C4A4FE027C0384D350E56FD6240D9BCEF',
    deltaSize: 25861620,
    endpoint: '/api/patches/poe2/version/v6',
  },
  v7: {
    version: 'v7',
    tag: 'poe2-27643583-v7',
    assetName: 'poe2-27643583-v7.bin',
    expectedSize: 46276559,
    build: '27643583',
    original: '54E351E41AF084D7A425DD2566285ECE5FF8F0CEED04C5207E1C4E489E69E59F',
    patched: 'CDB45B74714CE7F3A1D94D4ACD66BA81F45715AFBE6FAFCF6C81908A46CA8C91',
    patchedSize: 143582975,
    bundle: 'C493C0E25B30EA2ADE0D66BBAC99F35123E1718C1D710449EAF3A66C30CB9BFF',
    delta: '7AF5D4CCBA0F6CEE41BA5C03635B8E3D27D959E7DEBA50E4A9304BFB53E65EC1',
    deltaSize: 25861474,
    endpoint: '/api/patches/poe2/version/v7',
  },
  v8: {
    version: 'v8',
    tag: 'poe2-27643583-v8',
    assetName: 'poe2-27643583-v8.bin',
    expectedSize: 44027011,
    build: '27643583',
    original: '54E351E41AF084D7A425DD2566285ECE5FF8F0CEED04C5207E1C4E489E69E59F',
    patched: 'FA7C00979E393401D8A97852CC5CECD401C972C655ED822AD0075B94116B88DB',
    patchedSize: 143583061,
    bundle: 'EC06E50135DE44A35EF7DD74B9F5DB04D93EE386F9BE48AE746B5E3C280A2F60',
    delta: 'AB38BACE87E4B887C1264BE2FA8C4BEFE5DD6A5B6F4980936570AF16AB87E36C',
    deltaSize: 25861657,
    endpoint: '/api/patches/poe2/version/v8',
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

function makeTranslationHandler(versionKey: string): RouteHandler {
  const spec = POE2_SPECS[versionKey];
  return async (request, env, _ctx) => {
    try {
      const user = await requireUser(request, env);
      if (await isAccountBanned(env, user.uid)) {
        return errorResponse('Tài khoản đang bị cấm do phát hiện chơi PUBG. Không thể sử dụng Việt hóa Path of Exile 2.', 403);
      }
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
      if (spec.version !== 'v1') {
        payload.version = spec.version;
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
export const downloadTranslationLatest: RouteHandler = downloadTranslationV2;

export const downloadTranslationV3 = makeTranslationHandler('v5');
export const getTranslationManifest = manifestFor(POE2_SPECS.v2);
export const getTranslationManifestV3 = manifestFor(POE2_SPECS.v5);

function manifestFor(latest: TranslationAssetSpec): RouteHandler {
  return async (request, env, _ctx) => {
    try {
      const user = await requireUser(request, env);
      if (await isAccountBanned(env, user.uid)) {
        return errorResponse('Tài khoản đang bị cấm do phát hiện chơi PUBG. Không thể sử dụng Việt hóa Path of Exile 2.', 403);
      }
      const specs = Object.values(POE2_SPECS).filter(s => s.build === latest.build);
      const body = {
        latest: {
          id: latest.version,
          patched: latest.patched,
          patchedSize: latest.patchedSize,
          bundle: latest.bundle,
          delta: latest.delta,
          deltaSize: latest.deltaSize,
          payloadSize: latest.expectedSize,
          endpoint: latest.endpoint,
        },
        knownPatched: specs.map((s) => s.patched),
        knownBundles: [...new Set(specs.map((s) => s.bundle))],
      };

      return new Response(JSON.stringify(body), {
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

// Append releases in order. Each immutable endpoint matches one payload.
export const translationRoutes = Object.keys(POE2_SPECS).map(key => ({
  endpoint: '/api/patches/poe2/version/' + key,
  handler: makeTranslationHandler(key),
}));

export const getTranslationCatalog: RouteHandler = async (request, env) => {
  try {
    const user = await requireUser(request, env);
    if (await isAccountBanned(env, user.uid)) {
      return errorResponse('Tài khoản đang bị cấm do phát hiện chơi PUBG. Không thể sử dụng Việt hóa Path of Exile 2.', 403);
    }
    const versions = Object.values(POE2_SPECS).map(spec => ({
      id: spec.version, build: spec.build, original: spec.original,
      patched: spec.patched, patchedSize: spec.patchedSize,
      bundle: spec.bundle, delta: spec.delta, deltaSize: spec.deltaSize,
      payloadSize: spec.expectedSize,
      endpoint: '/api/patches/poe2/version/' + spec.version,
    }));
    return Response.json({ versions }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    return communityFailure(err);
  }
};
