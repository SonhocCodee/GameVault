import type { Env, RouteHandler } from '../types.ts';
import type { Router } from '../router.ts';
import { authenticate, isAdminUser } from '../auth.ts';
import { checkRateLimit } from '../request-limits.ts';
import {
  errorResponse,
  jsonResponse,
  PayloadTooLargeError,
  readBoundedBody,
  readJsonBody,
  readOptionalJsonBody,
} from '../utils.ts';
import {
  DEFAULT_SERVER_RATE_VND_PER_KWH,
  DEFAULT_SERVER_SOURCE_LABEL,
  MAX_ELECTRICITY_RATE_VND,
  MAX_MONITOR_WATTS,
  MIN_ELECTRICITY_RATE_VND,
  MIN_MONITOR_WATTS,
  sanitizeMonitorKey,
} from '../../../src/shared/power.ts';

export const CANONICAL_PRICING_CACHE_URL = 'https://cache.gamevault.internal/api/power/pricing';
export function canonicalMonitorCacheUrl(monitorKey: string): string {
  return `https://cache.gamevault.internal/api/monitors/${encodeURIComponent(monitorKey)}`;
}

const PRICING_CONFIG_KEY = 'electricity_pricing';
const MAX_BODY_BYTES = 4096;
const MAX_REFRESH_RESPONSE_BYTES = 64 * 1024;
const AUTO_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MIN_DIAGONAL_INCHES = 5;
const MAX_DIAGONAL_INCHES = 120;

export interface PowerPricingConfigRecord {
  defaultRateVndPerKwh: number;
  currency: 'VND';
  sourceLabel: string;
  sourceUrl: string | null;
  autoRefreshEnabled: boolean;
  lastRefreshedAt: string | null;
  updatedAt: string | null;
  updatedBy: string;
}

export interface MonitorCacheRecord {
  monitorKey: string;
  manufacturer: string;
  modelName: string;
  diagonalInches: number | null;
  widthPx: number | null;
  heightPx: number | null;
  refreshHz: number | null;
  ratedWatts: number;
  source: 'admin' | 'preset' | 'heuristic' | 'community';
  sampleCount: number;
  updatedAt: string;
}

interface CacheLike {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
  delete(request: Request | string): Promise<boolean>;
}

function getEdgeCache(): CacheLike | undefined {
  if (typeof caches === 'undefined') return undefined;
  return (caches as unknown as { default?: CacheLike }).default;
}

async function putEdgeCache(cacheKeyUrl: string, response: Response, executionCtx?: any): Promise<void> {
  const cache = getEdgeCache();
  if (!cache) return;
  const entry = new Response(response.clone().body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
  const op = cache.put(new Request(cacheKeyUrl, { method: 'GET' }), entry).catch(() => {});
  if (executionCtx && typeof executionCtx.waitUntil === 'function') {
    executionCtx.waitUntil(op);
  } else {
    await op;
  }
}

async function purgeEdgeCache(cacheKeyUrl: string): Promise<void> {
  const cache = getEdgeCache();
  if (!cache) return;
  await cache.delete(new Request(cacheKeyUrl, { method: 'GET' })).catch(() => false);
}

function isPrivateOrDisallowedHost(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }

  // Dotted IPv4 check (rejects leading-zero octal obfuscation too)
  const ipv4Parts = host.split('.');
  if (ipv4Parts.length === 4 && ipv4Parts.every((p) => /^\d{1,3}$/.test(p))) {
    if (ipv4Parts.some((p) => p.length > 1 && p.startsWith('0'))) return true;
    const octets = ipv4Parts.map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true;
    return false;
  }

  // Numeric/hex/partial IPv4 obfuscation (e.g. 2130706433, 0x7f000001, 127.1)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  if (ipv4Parts.length >= 2 && ipv4Parts.every((p) => /^(0x[0-9a-f]+|\d+)$/i.test(p))) {
    return true;
  }

  // IPv6 loopback, unspecified, ULA, link-local, multicast, IPv4-mapped, NAT64, discard
  if (host.includes(':')) {
    const h = parseIpv6Hextets(host);
    if (!h) return true;
    if (h.slice(0, 6).every((v) => v === 0)) return true; // ::/96 (unspecified, ::1, IPv4-compatible)
    if (h.slice(0, 5).every((v) => v === 0) && h[5] === 0xffff) return true; // ::ffff:0:0/96 IPv4-mapped
    if (h.slice(0, 4).every((v) => v === 0) && h[4] === 0xffff && h[5] === 0) return true; // ::ffff:0:0:0/96 IPv4-translated
    if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      return true; // 64:ff9b::/96 NAT64
    }
    if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0x0001) {
      return true; // 64:ff9b:1::/48 NAT64 local-use
    }
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) {
      return true; // 100::/64 discard prefix
    }
  }

  return false;
}

function parseIpv6Hextets(host: string): number[] | null {
  if (!host.includes(':')) return null;
  const halves = host.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const parts = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (i === parts.length - 1 && part.includes('.')) {
        const ipv4 = part.split('.');
        if (ipv4.length !== 4 || ipv4.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null;
        const [a, b, c, d] = ipv4.map(Number);
        out.push((a << 8) | b, (c << 8) | d);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
        out.push(parseInt(part, 16));
      }
    }
    return out;
  };

  const left = parseSide(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

export function isAllowedTariffSourceUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 2048) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  return !isPrivateOrDisallowedHost(parsed.hostname);
}

function defaultPricingRecord(): PowerPricingConfigRecord {
  return {
    defaultRateVndPerKwh: DEFAULT_SERVER_RATE_VND_PER_KWH,
    currency: 'VND',
    sourceLabel: DEFAULT_SERVER_SOURCE_LABEL,
    sourceUrl: null,
    autoRefreshEnabled: false,
    lastRefreshedAt: null,
    updatedAt: null,
    updatedBy: 'system',
  };
}

function parsePricingRow(row: { value_json?: string; updated_at?: string; updated_by?: string } | null): PowerPricingConfigRecord {
  const fallback = defaultPricingRecord();
  if (!row || typeof row.value_json !== 'string') {
    return fallback;
  }
  try {
    const parsed = JSON.parse(row.value_json) as Record<string, unknown>;
    const rawRate = Number(parsed?.defaultRateVndPerKwh);
    const defaultRateVndPerKwh =
      Number.isFinite(rawRate) && rawRate >= MIN_ELECTRICITY_RATE_VND && rawRate <= MAX_ELECTRICITY_RATE_VND
        ? Math.round(rawRate)
        : fallback.defaultRateVndPerKwh;
    const sourceLabel =
      typeof parsed?.sourceLabel === 'string' && parsed.sourceLabel.trim().length > 0
        ? parsed.sourceLabel.trim().slice(0, 120)
        : fallback.sourceLabel;
    const rawSourceUrl = typeof parsed?.sourceUrl === 'string' ? parsed.sourceUrl.trim() : '';
    const sourceUrl = rawSourceUrl && isAllowedTariffSourceUrl(rawSourceUrl) ? rawSourceUrl : null;
    const autoRefreshEnabled = Boolean(parsed?.autoRefreshEnabled);
    const lastRefreshedAt =
      typeof parsed?.lastRefreshedAt === 'string' && parsed.lastRefreshedAt.trim().length > 0
        ? parsed.lastRefreshedAt.trim()
        : null;

    return {
      defaultRateVndPerKwh,
      currency: 'VND',
      sourceLabel,
      sourceUrl,
      autoRefreshEnabled,
      lastRefreshedAt,
      updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
      updatedBy: typeof row.updated_by === 'string' ? row.updated_by : 'system',
    };
  } catch {
    return fallback;
  }
}

async function readPricingFromD1(env: Env): Promise<PowerPricingConfigRecord> {
  const row = await env.DB.prepare(
    `SELECT value_json, updated_at, updated_by FROM app_config WHERE key = ? LIMIT 1`
  )
    .bind(PRICING_CONFIG_KEY)
    .first<{ value_json?: string; updated_at?: string; updated_by?: string }>();
  return parsePricingRow(row);
}

async function writePricingToD1(
  env: Env,
  record: PowerPricingConfigRecord,
  updatedBy: string
): Promise<PowerPricingConfigRecord> {
  const payloadJson = JSON.stringify({
    defaultRateVndPerKwh: record.defaultRateVndPerKwh,
    currency: 'VND',
    sourceLabel: record.sourceLabel,
    sourceUrl: record.sourceUrl,
    autoRefreshEnabled: record.autoRefreshEnabled,
    lastRefreshedAt: record.lastRefreshedAt,
  });

  const saved = await env.DB.prepare(
    `INSERT INTO app_config (key, value_json, updated_at, updated_by)
     VALUES (?, ?, datetime('now'), ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = datetime('now'),
       updated_by = excluded.updated_by
     RETURNING value_json, updated_at, updated_by`
  )
    .bind(PRICING_CONFIG_KEY, payloadJson, updatedBy)
    .first<{ value_json?: string; updated_at?: string; updated_by?: string }>();

  await purgeEdgeCache(CANONICAL_PRICING_CACHE_URL);
  return parsePricingRow(saved);
}

function isStale24h(lastRefreshedAt: string | null): boolean {
  if (!lastRefreshedAt) return true;
  const parsed = Date.parse(lastRefreshedAt);
  if (!Number.isFinite(parsed)) return true;
  return Date.now() - parsed > AUTO_REFRESH_INTERVAL_MS;
}

function extractTariffRateFromPayload(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const validateRate = (val: unknown): number | null => {
    if (typeof val === 'number') {
      return Number.isFinite(val) && val >= MIN_ELECTRICITY_RATE_VND && val <= MAX_ELECTRICITY_RATE_VND
        ? Math.round(val)
        : null;
    }
    if (typeof val === 'string' && /^-?\d+(\.\d+)?$/.test(val.trim())) {
      const n = Number(val.trim());
      return Number.isFinite(n) && n >= MIN_ELECTRICITY_RATE_VND && n <= MAX_ELECTRICITY_RATE_VND
        ? Math.round(n)
        : null;
    }
    return null;
  };

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const direct = validateRate(parsed);
    if (direct !== null) return direct;

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      for (const key of ['defaultRateVndPerKwh', 'rateVndPerKwh', 'vndPerKwh', 'rate', 'price']) {
        if (key in obj) {
          const candidate = validateRate(obj[key]);
          if (candidate !== null) return candidate;
        }
      }
    }
    return null;
  } catch {
    // Plain numeric response (e.g., "3250")
    return validateRate(trimmed);
  }
}

export async function refreshPricingFromSource(
  env: Env,
  updatedBy: string,
  fetchImpl: typeof fetch = fetch,
  overrideSourceUrl?: unknown
): Promise<{ refreshed: boolean; fallbackUsed: boolean; pricing: PowerPricingConfigRecord }> {
  const current = await readPricingFromD1(env);
  const targetUrl =
    typeof overrideSourceUrl === 'string' && overrideSourceUrl.trim().length > 0
      ? overrideSourceUrl.trim()
      : current.sourceUrl;

  if (!targetUrl || !isAllowedTariffSourceUrl(targetUrl)) {
    return { refreshed: false, fallbackUsed: true, pricing: current };
  }

  try {
    const resp = await fetchImpl(targetUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: {
        Accept: 'application/json, text/plain;q=0.9',
        'User-Agent': 'GameVault-Worker/1.0',
      },
    });

    if (!resp || resp.redirected || (resp.status >= 300 && resp.status < 400) || !resp.ok) {
      return { refreshed: false, fallbackUsed: true, pricing: current };
    }

    const bytes = await readBoundedBody(resp, MAX_REFRESH_RESPONSE_BYTES);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const extractedRate = extractTariffRateFromPayload(text);
    if (extractedRate === null) {
      return { refreshed: false, fallbackUsed: true, pricing: current };
    }

    const next = await writePricingToD1(
      env,
      {
        ...current,
        defaultRateVndPerKwh: extractedRate,
        lastRefreshedAt: new Date().toISOString(),
      },
      updatedBy
    );
    return { refreshed: true, fallbackUsed: false, pricing: next };
  } catch {
    return { refreshed: false, fallbackUsed: true, pricing: current };
  }
}

export async function maybeAutoRefreshPricing(
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<{ refreshed: boolean; fallbackUsed: boolean; pricing: PowerPricingConfigRecord } | null> {
  const current = await readPricingFromD1(env);
  if (!current.autoRefreshEnabled || !current.sourceUrl || !isStale24h(current.lastRefreshedAt)) {
    return null;
  }
  return refreshPricingFromSource(env, 'cron', fetchImpl);
}

function mapMonitorRow(row: Record<string, any>): MonitorCacheRecord {
  const sourceRaw = String(row.source || 'heuristic');
  const source =
    sourceRaw === 'admin' || sourceRaw === 'preset' || sourceRaw === 'heuristic' || sourceRaw === 'community'
      ? sourceRaw
      : 'heuristic';
  return {
    monitorKey: String(row.monitor_key || ''),
    manufacturer: String(row.manufacturer || ''),
    modelName: String(row.model_name || ''),
    diagonalInches: row.diagonal_inches != null ? Number(row.diagonal_inches) : null,
    widthPx: row.width_px != null ? Number(row.width_px) : null,
    heightPx: row.height_px != null ? Number(row.height_px) : null,
    refreshHz: row.refresh_hz != null ? Number(row.refresh_hz) : null,
    ratedWatts: Number(row.rated_watts),
    source,
    sampleCount: Number(row.sample_count || 1),
    updatedAt: String(row.updated_at || ''),
  };
}

function validateOptionalBoundedNumber(
  raw: unknown,
  min: number,
  max: number,
  integerOnly = false
): { ok: true; value: number | null } | { ok: false } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return { ok: false };
  }
  if (integerOnly && !Number.isInteger(raw)) {
    return { ok: false };
  }
  if (raw < min || raw > max) {
    return { ok: false };
  }
  return { ok: true, value: integerOnly ? raw : Math.round(raw * 10) / 10 };
}

async function requireAdmin(request: Request, env: Env) {
  const user = await authenticate(request, env);
  if (!user) {
    return { error: errorResponse('Authentication required', 401, { 'Cache-Control': 'private, no-store' }) };
  }
  if (!isAdminUser(user, env)) {
    return { error: errorResponse('Admin access required', 403, { 'Cache-Control': 'private, no-store' }) };
  }
  return { user };
}

export const handleGetPowerPricing: RouteHandler = async (_request, env, ctx) => {
  const cache = getEdgeCache();
  if (cache) {
    const cached = await cache.match(new Request(CANONICAL_PRICING_CACHE_URL, { method: 'GET' })).catch(() => undefined);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('Cache-Control', 'public, max-age=300');
      return new Response(cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers,
      });
    }
  }

  const pricing = await readPricingFromD1(env);
  if (pricing.autoRefreshEnabled && pricing.sourceUrl && isStale24h(pricing.lastRefreshedAt)) {
    const refreshOp = maybeAutoRefreshPricing(env).catch(() => null);
    if (ctx.executionCtx && typeof ctx.executionCtx.waitUntil === 'function') {
      ctx.executionCtx.waitUntil(refreshOp);
    }
  }

  const response = jsonResponse(pricing, 200, { 'Cache-Control': 'public, max-age=300' });
  await putEdgeCache(CANONICAL_PRICING_CACHE_URL, response, ctx.executionCtx);
  return response;
};

export const handleAdminGetPowerPricing: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const pricing = await readPricingFromD1(env);
  return jsonResponse({ pricing }, 200, { 'Cache-Control': 'private, no-store' });
};

export const handleAdminUpdatePowerPricing: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, auth.user.uid);
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await readJsonBody(request, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return errorResponse(error.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return errorResponse('Invalid request body', 400);
  }
  const body = rawBody as Record<string, unknown>;

  if (
    typeof body.defaultRateVndPerKwh !== 'number' ||
    !Number.isFinite(body.defaultRateVndPerKwh) ||
    body.defaultRateVndPerKwh < MIN_ELECTRICITY_RATE_VND ||
    body.defaultRateVndPerKwh > MAX_ELECTRICITY_RATE_VND
  ) {
    return errorResponse(
      `defaultRateVndPerKwh must be between ${MIN_ELECTRICITY_RATE_VND} and ${MAX_ELECTRICITY_RATE_VND}`,
      400
    );
  }

  const current = await readPricingFromD1(env);

  let sourceLabel = current.sourceLabel;
  if ('sourceLabel' in body) {
    if (typeof body.sourceLabel !== 'string') {
      return errorResponse('sourceLabel must be a string', 400);
    }
    const trimmedLabel = body.sourceLabel.trim();
    if (trimmedLabel.length > 120) {
      return errorResponse('sourceLabel must be at most 120 characters', 400);
    }
    sourceLabel = trimmedLabel || DEFAULT_SERVER_SOURCE_LABEL;
  }

  let autoRefreshEnabled = current.autoRefreshEnabled;
  if ('autoRefreshEnabled' in body) {
    if (typeof body.autoRefreshEnabled !== 'boolean') {
      return errorResponse('autoRefreshEnabled must be a boolean', 400);
    }
    autoRefreshEnabled = body.autoRefreshEnabled;
  }

  let sourceUrl = current.sourceUrl;
  if ('sourceUrl' in body) {
    if (body.sourceUrl === null || body.sourceUrl === '') {
      sourceUrl = null;
    } else if (typeof body.sourceUrl === 'string') {
      const trimmedUrl = body.sourceUrl.trim();
      if (!trimmedUrl) {
        sourceUrl = null;
      } else if (!isAllowedTariffSourceUrl(trimmedUrl)) {
        return errorResponse('sourceUrl must be a valid public HTTPS URL', 400);
      } else {
        sourceUrl = trimmedUrl;
      }
    } else {
      return errorResponse('sourceUrl must be a string or null', 400);
    }
  }

  const saved = await writePricingToD1(
    env,
    {
      ...current,
      defaultRateVndPerKwh: Math.round(body.defaultRateVndPerKwh),
      sourceLabel,
      sourceUrl,
      autoRefreshEnabled,
    },
    auth.user.uid
  );

  return jsonResponse({ success: true, pricing: saved }, 200, { 'Cache-Control': 'private, no-store' });
};

export const handleAdminRefreshPowerPricing: RouteHandler = async (request, env) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, auth.user.uid);
  if (limited) return limited;

  let body: Record<string, unknown> = {};
  try {
    const parsed = await readOptionalJsonBody(request, MAX_BODY_BYTES);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return errorResponse(error.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  const result = await refreshPricingFromSource(env, auth.user.uid, fetch, body.sourceUrl);
  return jsonResponse(result, 200, { 'Cache-Control': 'private, no-store' });
};

export const handleGetMonitorCache: RouteHandler = async (_request, env, ctx) => {
  const monitorKey = sanitizeMonitorKey(ctx.params?.monitorKey || '');
  if (!monitorKey) {
    return errorResponse('Invalid monitorKey', 400);
  }

  const cacheKeyUrl = canonicalMonitorCacheUrl(monitorKey);
  const cache = getEdgeCache();
  if (cache) {
    const cached = await cache.match(new Request(cacheKeyUrl, { method: 'GET' })).catch(() => undefined);
    if (cached) {
      return new Response(cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers: new Headers(cached.headers),
      });
    }
  }

  const row = await env.DB.prepare(
    `SELECT monitor_key, manufacturer, model_name, diagonal_inches, width_px, height_px,
            refresh_hz, rated_watts, source, sample_count, updated_at
     FROM monitor_wattage_cache
     WHERE monitor_key = ?
     LIMIT 1`
  )
    .bind(monitorKey)
    .first<Record<string, any>>();

  if (!row) {
    const notFoundResp = jsonResponse(
      { found: false, monitorKey },
      200,
      { 'Cache-Control': 'public, max-age=3600' }
    );
    await putEdgeCache(cacheKeyUrl, notFoundResp, ctx.executionCtx);
    return notFoundResp;
  }

  const foundResp = jsonResponse(
    { found: true, monitor: mapMonitorRow(row) },
    200,
    { 'Cache-Control': 'public, max-age=86400' }
  );
  await putEdgeCache(cacheKeyUrl, foundResp, ctx.executionCtx);
  return foundResp;
};

export const handleCacheMonitor: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Authentication required', 401);
  }

  const limited = await checkRateLimit(env.EXPENSIVE_RATE_LIMITER, `monitors-cache:${user.uid}`);
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await readJsonBody(request, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return errorResponse(error.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return errorResponse('Invalid request body', 400);
  }
  const body = rawBody as Record<string, unknown>;

  const monitorKey = sanitizeMonitorKey(typeof body.monitorKey === 'string' ? body.monitorKey : '');
  if (!monitorKey) {
    return errorResponse('Invalid monitorKey', 400);
  }

  if (
    typeof body.ratedWatts !== 'number' ||
    !Number.isFinite(body.ratedWatts) ||
    body.ratedWatts < MIN_MONITOR_WATTS ||
    body.ratedWatts > MAX_MONITOR_WATTS
  ) {
    return errorResponse(`ratedWatts must be between ${MIN_MONITOR_WATTS} and ${MAX_MONITOR_WATTS}`, 400);
  }
  const ratedWatts = Math.round(body.ratedWatts * 10) / 10;

  const diag = validateOptionalBoundedNumber(body.diagonalInches, MIN_DIAGONAL_INCHES, MAX_DIAGONAL_INCHES);
  if (!diag.ok) return errorResponse('diagonalInches must be between 5 and 120', 400);

  const width = validateOptionalBoundedNumber(body.widthPx, 320, 16384, true);
  if (!width.ok) return errorResponse('widthPx must be an integer between 320 and 16384', 400);

  const height = validateOptionalBoundedNumber(body.heightPx, 200, 16384, true);
  if (!height.ok) return errorResponse('heightPx must be an integer between 200 and 16384', 400);

  const hz = validateOptionalBoundedNumber(body.refreshHz, 24, 1000);
  if (!hz.ok) return errorResponse('refreshHz must be between 24 and 1000', 400);

  const manufacturer = typeof body.manufacturer === 'string' ? body.manufacturer.trim().slice(0, 80) : '';
  const modelName = typeof body.modelName === 'string' ? body.modelName.trim().slice(0, 120) : '';
  const source: 'preset' | 'heuristic' = body.source === 'preset' ? 'preset' : 'heuristic';

  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO monitor_wattage_cache (
       monitor_key, manufacturer, model_name, diagonal_inches,
       width_px, height_px, refresh_hz, rated_watts, source, sample_count, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))`
  )
    .bind(
      monitorKey,
      manufacturer,
      modelName,
      diag.value,
      width.value,
      height.value,
      hz.value,
      ratedWatts,
      source
    )
    .run();

  const inserted = Number(res.meta?.changes || 0) > 0;
  if (inserted) {
    await purgeEdgeCache(canonicalMonitorCacheUrl(monitorKey));
    return jsonResponse(
      {
        cached: true,
        alreadyExists: false,
        monitorKey,
        ratedWatts,
        source,
      },
      201
    );
  }

  return jsonResponse(
    {
      cached: false,
      alreadyExists: true,
      monitorKey,
    },
    200
  );
};

export const handleAdminGetMonitors: RouteHandler = async (request, env, ctx) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const rawLimit = Number(ctx.url.searchParams.get('limit') || '50');
  const rawOffset = Number(ctx.url.searchParams.get('offset') || '0');
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 50;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
  const searchQuery = (ctx.url.searchParams.get('query') || '').trim().slice(0, 64);

  let rowsRes: { results?: Record<string, any>[] };
  let countRow: { total?: number } | null;

  if (searchQuery) {
    const escaped = searchQuery.replace(/[\\%_]/g, '\\$&');
    const pattern = `%${escaped}%`;
    [rowsRes, countRow] = await Promise.all([
      env.DB.prepare(
        `SELECT monitor_key, manufacturer, model_name, diagonal_inches, width_px, height_px,
                refresh_hz, rated_watts, source, sample_count, updated_at
         FROM monitor_wattage_cache
         WHERE monitor_key LIKE ? ESCAPE '\\'
            OR model_name LIKE ? ESCAPE '\\'
            OR manufacturer LIKE ? ESCAPE '\\'
         ORDER BY updated_at DESC
         LIMIT ? OFFSET ?`
      )
        .bind(pattern, pattern, pattern, limit, offset)
        .all<Record<string, any>>(),
      env.DB.prepare(
        `SELECT COUNT(*) AS total
         FROM monitor_wattage_cache
         WHERE monitor_key LIKE ? ESCAPE '\\'
            OR model_name LIKE ? ESCAPE '\\'
            OR manufacturer LIKE ? ESCAPE '\\'`
      )
        .bind(pattern, pattern, pattern)
        .first<{ total?: number }>(),
    ]);
  } else {
    [rowsRes, countRow] = await Promise.all([
      env.DB.prepare(
        `SELECT monitor_key, manufacturer, model_name, diagonal_inches, width_px, height_px,
                refresh_hz, rated_watts, source, sample_count, updated_at
         FROM monitor_wattage_cache
         ORDER BY updated_at DESC
         LIMIT ? OFFSET ?`
      )
        .bind(limit, offset)
        .all<Record<string, any>>(),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM monitor_wattage_cache`).first<{ total?: number }>(),
    ]);
  }

  return jsonResponse(
    {
      monitors: (rowsRes.results || []).map(mapMonitorRow),
      total: Number(countRow?.total || 0),
      limit,
      offset,
    },
    200,
    { 'Cache-Control': 'private, no-store' }
  );
};

export const handleAdminUpdateMonitor: RouteHandler = async (request, env, ctx) => {
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, auth.user.uid);
  if (limited) return limited;

  const monitorKey = sanitizeMonitorKey(ctx.params?.monitorKey || '');
  if (!monitorKey) {
    return errorResponse('Invalid monitorKey', 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await readJsonBody(request, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return errorResponse(error.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return errorResponse('Invalid request body', 400);
  }
  const body = rawBody as Record<string, unknown>;

  if (
    typeof body.ratedWatts !== 'number' ||
    !Number.isFinite(body.ratedWatts) ||
    body.ratedWatts < MIN_MONITOR_WATTS ||
    body.ratedWatts > MAX_MONITOR_WATTS
  ) {
    return errorResponse(`ratedWatts must be between ${MIN_MONITOR_WATTS} and ${MAX_MONITOR_WATTS}`, 400);
  }
  const ratedWatts = Math.round(body.ratedWatts * 10) / 10;

  const diag = validateOptionalBoundedNumber(body.diagonalInches, MIN_DIAGONAL_INCHES, MAX_DIAGONAL_INCHES);
  if (!diag.ok) return errorResponse('diagonalInches must be between 5 and 120', 400);

  const width = validateOptionalBoundedNumber(body.widthPx, 320, 16384, true);
  if (!width.ok) return errorResponse('widthPx must be an integer between 320 and 16384', 400);

  const height = validateOptionalBoundedNumber(body.heightPx, 200, 16384, true);
  if (!height.ok) return errorResponse('heightPx must be an integer between 200 and 16384', 400);

  const hz = validateOptionalBoundedNumber(body.refreshHz, 24, 1000);
  if (!hz.ok) return errorResponse('refreshHz must be between 24 and 1000', 400);

  const manufacturer = typeof body.manufacturer === 'string' ? body.manufacturer.trim().slice(0, 80) : '';
  const modelName = typeof body.modelName === 'string' ? body.modelName.trim().slice(0, 120) : '';

  const row = await env.DB.prepare(
    `INSERT INTO monitor_wattage_cache (
       monitor_key, manufacturer, model_name, diagonal_inches,
       width_px, height_px, refresh_hz, rated_watts, source, sample_count, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'admin', 1, datetime('now'))
     ON CONFLICT(monitor_key) DO UPDATE SET
       manufacturer = CASE WHEN excluded.manufacturer != '' THEN excluded.manufacturer ELSE monitor_wattage_cache.manufacturer END,
       model_name = CASE WHEN excluded.model_name != '' THEN excluded.model_name ELSE monitor_wattage_cache.model_name END,
       diagonal_inches = COALESCE(excluded.diagonal_inches, monitor_wattage_cache.diagonal_inches),
       width_px = COALESCE(excluded.width_px, monitor_wattage_cache.width_px),
       height_px = COALESCE(excluded.height_px, monitor_wattage_cache.height_px),
       refresh_hz = COALESCE(excluded.refresh_hz, monitor_wattage_cache.refresh_hz),
       rated_watts = excluded.rated_watts,
       source = 'admin',
       updated_at = datetime('now')
     RETURNING monitor_key, manufacturer, model_name, diagonal_inches, width_px, height_px,
               refresh_hz, rated_watts, source, sample_count, updated_at`
  )
    .bind(
      monitorKey,
      manufacturer,
      modelName,
      diag.value,
      width.value,
      height.value,
      hz.value,
      ratedWatts
    )
    .first<Record<string, any>>();

  await purgeEdgeCache(canonicalMonitorCacheUrl(monitorKey));

  return jsonResponse(
    {
      success: true,
      monitor: row ? mapMonitorRow(row) : null,
    },
    200,
    { 'Cache-Control': 'private, no-store' }
  );
};

const MAX_POWER_DAILY_BODY_BYTES = 64 * 1024;
const MAX_POWER_DAILY_BATCH_SIZE = 90;
const MAX_POWER_DAILY_WH = 50_000;
const MAX_POWER_DAILY_COST_VND = 10_000_000;
const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function clampNonNegFinite(value: unknown, max: number): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(max, n);
}

export const handleUpsertPowerDaily: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Authentication required', 401, { 'Cache-Control': 'private, no-store' });
  }

  const limited = await checkRateLimit(env.ACCOUNT_WRITE_RATE_LIMITER, `power-daily:${user.uid}`);
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await readJsonBody(request, MAX_POWER_DAILY_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return errorResponse('Payload too large', 413, { 'Cache-Control': 'private, no-store' });
    }
    return errorResponse('Invalid JSON body', 400, { 'Cache-Control': 'private, no-store' });
  }

  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return errorResponse('Invalid request body', 400, { 'Cache-Control': 'private, no-store' });
  }
  const body = rawBody as Record<string, unknown>;
  const machineKey = typeof body.machineKey === 'string' ? body.machineKey.trim().slice(0, 120) : '';
  if (!machineKey) {
    return errorResponse('machineKey is required', 400, { 'Cache-Control': 'private, no-store' });
  }
  const machineName = typeof body.machineName === 'string' ? body.machineName.trim().slice(0, 120) : '';

  if (!Array.isArray(body.days) || body.days.length < 1 || body.days.length > MAX_POWER_DAILY_BATCH_SIZE) {
    return errorResponse(`days must be an array of 1..${MAX_POWER_DAILY_BATCH_SIZE} items`, 400, {
      'Cache-Control': 'private, no-store',
    });
  }

  const dailyRows: (string | number)[][] = [];
  for (let i = 0; i < body.days.length; i++) {
    const item = body.days[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return errorResponse(`Invalid day entry at index ${i}`, 400, { 'Cache-Control': 'private, no-store' });
    }
    const d = item as Record<string, unknown>;
    const localDate = typeof d.localDate === 'string' ? d.localDate.trim() : '';
    if (!LOCAL_DATE_PATTERN.test(localDate)) {
      return errorResponse(`Invalid localDate at index ${i}`, 400, { 'Cache-Control': 'private, no-store' });
    }

    const durationSeconds = clampNonNegFinite(d.durationSeconds, 86400);
    const gamingSeconds = clampNonNegFinite(d.gamingSeconds ?? 0, 86400);
    const idleSeconds = clampNonNegFinite(d.idleSeconds ?? 0, 86400);
    const vgaWh = clampNonNegFinite(d.vgaWh ?? 0, MAX_POWER_DAILY_WH);
    const cpuWh = clampNonNegFinite(d.cpuWh ?? 0, MAX_POWER_DAILY_WH);
    const monitorWh = clampNonNegFinite(d.monitorWh ?? 0, MAX_POWER_DAILY_WH);
    const systemBaseWh = clampNonNegFinite(d.systemBaseWh ?? 0, MAX_POWER_DAILY_WH);
    const fanLedWh = clampNonNegFinite(d.fanLedWh ?? 0, MAX_POWER_DAILY_WH);
    const psuLossWh = clampNonNegFinite(d.psuLossWh ?? 0, MAX_POWER_DAILY_WH);
    const totalWh = clampNonNegFinite(d.totalWh ?? 0, MAX_POWER_DAILY_WH);
    const gamingWh = clampNonNegFinite(d.gamingWh ?? 0, MAX_POWER_DAILY_WH);
    const idleWh = clampNonNegFinite(d.idleWh ?? 0, MAX_POWER_DAILY_WH);
    const costVnd = clampNonNegFinite(d.costVnd ?? 0, MAX_POWER_DAILY_COST_VND);

    if (
      durationSeconds === null ||
      gamingSeconds === null ||
      idleSeconds === null ||
      vgaWh === null ||
      cpuWh === null ||
      monitorWh === null ||
      systemBaseWh === null ||
      fanLedWh === null ||
      psuLossWh === null ||
      totalWh === null ||
      gamingWh === null ||
      idleWh === null ||
      costVnd === null
    ) {
      return errorResponse(`Invalid numeric field at index ${i}`, 400, { 'Cache-Control': 'private, no-store' });
    }

    const rawRate = Number(d.rateVndPerKwh);
    const rateVndPerKwh =
      Number.isFinite(rawRate) && rawRate >= MIN_ELECTRICITY_RATE_VND && rawRate <= MAX_ELECTRICITY_RATE_VND
        ? Math.round(rawRate)
        : DEFAULT_SERVER_RATE_VND_PER_KWH;

    dailyRows.push([
      localDate, durationSeconds, gamingSeconds, idleSeconds, vgaWh, cpuWh, monitorWh,
      systemBaseWh, fanLedWh, psuLossWh, totalWh, gamingWh, idleWh, costVnd, rateVndPerKwh,
    ]);
  }

  // Send one statement for the entire validated batch. Avoid encoding SQL and
  // machine identity up to 90 times, and leave unchanged days untouched.
  const single = dailyRows.length === 1;
  const source = single
    ? "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))"
    : `SELECT ?, ?, ?, value->>0, value->>1, value->>2, value->>3, value->>4,
              value->>5, value->>6, value->>7, value->>8, value->>9, value->>10,
              value->>11, value->>12, value->>13, value->>14, datetime('now')
       FROM json_each(?) WHERE true`;
  const sql = `
    INSERT INTO user_power_daily (
      uid, machine_key, machine_name, local_date,
      duration_seconds, gaming_seconds, idle_seconds,
      vga_wh, cpu_wh, monitor_wh, system_base_wh, fan_led_wh, psu_loss_wh,
      total_wh, gaming_wh, idle_wh, cost_vnd, rate_vnd_per_kwh, updated_at
    ) ${source}
    ON CONFLICT(uid, machine_key, local_date) DO UPDATE SET
      machine_name = CASE WHEN excluded.machine_name != '' THEN excluded.machine_name ELSE user_power_daily.machine_name END,
      duration_seconds = excluded.duration_seconds,
      gaming_seconds = excluded.gaming_seconds,
      idle_seconds = excluded.idle_seconds,
      vga_wh = excluded.vga_wh,
      cpu_wh = excluded.cpu_wh,
      monitor_wh = excluded.monitor_wh,
      system_base_wh = excluded.system_base_wh,
      fan_led_wh = excluded.fan_led_wh,
      psu_loss_wh = excluded.psu_loss_wh,
      total_wh = excluded.total_wh,
      gaming_wh = excluded.gaming_wh,
      idle_wh = excluded.idle_wh,
      cost_vnd = excluded.cost_vnd,
      rate_vnd_per_kwh = excluded.rate_vnd_per_kwh,
      updated_at = datetime('now')
    WHERE (excluded.machine_name != '' AND excluded.machine_name IS NOT user_power_daily.machine_name)
       OR (duration_seconds, gaming_seconds, idle_seconds, vga_wh, cpu_wh, monitor_wh,
           system_base_wh, fan_led_wh, psu_loss_wh, total_wh, gaming_wh, idle_wh, cost_vnd, rate_vnd_per_kwh)
          IS NOT (excluded.duration_seconds, excluded.gaming_seconds, excluded.idle_seconds,
           excluded.vga_wh, excluded.cpu_wh, excluded.monitor_wh, excluded.system_base_wh,
           excluded.fan_led_wh, excluded.psu_loss_wh, excluded.total_wh, excluded.gaming_wh,
           excluded.idle_wh, excluded.cost_vnd, excluded.rate_vnd_per_kwh)
  `;
  const payload = single ? dailyRows[0] : [JSON.stringify(dailyRows)];
  await env.DB.prepare(sql).bind(user.uid, machineKey, machineName, ...payload).run();
  return jsonResponse({ success: true, upserted: dailyRows.length }, 200, { 'Cache-Control': 'private, no-store' });
};

export const handleGetPowerDaily: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Authentication required', 401, { 'Cache-Control': 'private, no-store' });
  }

  const url = new URL(request.url);
  const since = (url.searchParams.get('since') || '').trim();
  if (since && !LOCAL_DATE_PATTERN.test(since)) {
    return errorResponse('Invalid since parameter', 400, { 'Cache-Control': 'private, no-store' });
  }
  const limitParam = url.searchParams.get('limit');
  const rawLimit = limitParam !== null && limitParam.trim() !== '' ? Number(limitParam) : NaN;
  const limit = Number.isFinite(rawLimit) ? Math.min(400, Math.max(1, Math.round(rawLimit))) : 180;

  const query = since
    ? `SELECT machine_key, local_date, machine_name, duration_seconds, gaming_seconds, idle_seconds,
              vga_wh, cpu_wh, monitor_wh, system_base_wh, fan_led_wh, psu_loss_wh,
              total_wh, gaming_wh, idle_wh, cost_vnd, rate_vnd_per_kwh, updated_at
       FROM user_power_daily
       WHERE uid = ? AND local_date >= ?
       ORDER BY local_date DESC, machine_key ASC
       LIMIT ?`
    : `SELECT machine_key, local_date, machine_name, duration_seconds, gaming_seconds, idle_seconds,
              vga_wh, cpu_wh, monitor_wh, system_base_wh, fan_led_wh, psu_loss_wh,
              total_wh, gaming_wh, idle_wh, cost_vnd, rate_vnd_per_kwh, updated_at
       FROM user_power_daily
       WHERE uid = ?
       ORDER BY local_date DESC, machine_key ASC
       LIMIT ?`;

  const result = since
    ? await env.DB.prepare(query).bind(user.uid, since, limit).all<Record<string, any>>()
    : await env.DB.prepare(query).bind(user.uid, limit).all<Record<string, any>>();

  const rows = Array.isArray(result?.results) ? result.results : [];
  const days = rows.map((r) => ({
    machineKey: String(r.machine_key || ''),
    machineName: String(r.machine_name || ''),
    localDate: String(r.local_date || ''),
    durationSeconds: Number(r.duration_seconds || 0),
    gamingSeconds: Number(r.gaming_seconds || 0),
    idleSeconds: Number(r.idle_seconds || 0),
    vgaWh: Number(r.vga_wh || 0),
    cpuWh: Number(r.cpu_wh || 0),
    monitorWh: Number(r.monitor_wh || 0),
    systemBaseWh: Number(r.system_base_wh || 0),
    fanLedWh: Number(r.fan_led_wh || 0),
    psuLossWh: Number(r.psu_loss_wh || 0),
    totalWh: Number(r.total_wh || 0),
    gamingWh: Number(r.gaming_wh || 0),
    idleWh: Number(r.idle_wh || 0),
    costVnd: Number(r.cost_vnd || 0),
    rateVndPerKwh: Number(r.rate_vnd_per_kwh || DEFAULT_SERVER_RATE_VND_PER_KWH),
    updatedAt: typeof r.updated_at === 'string' ? r.updated_at : null,
  }));

  return jsonResponse({ success: true, days }, 200, { 'Cache-Control': 'private, no-store' });
};

export function registerPowerRoutes(router: Router): void {
  router.get('/api/power/pricing', handleGetPowerPricing);
  router.get('/api/power/daily', handleGetPowerDaily);
  router.post('/api/power/daily', handleUpsertPowerDaily);
  router.get('/api/admin/power/pricing', handleAdminGetPowerPricing);
  router.put('/api/admin/power/pricing', handleAdminUpdatePowerPricing);
  router.post('/api/admin/power/pricing/refresh', handleAdminRefreshPowerPricing);

  router.get('/api/monitors/:monitorKey', handleGetMonitorCache);
  router.post('/api/monitors/cache', handleCacheMonitor);
  router.get('/api/admin/monitors', handleAdminGetMonitors);
  router.put('/api/admin/monitors/:monitorKey', handleAdminUpdateMonitor);
}
