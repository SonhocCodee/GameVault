import type { D1Database, Env, RouteHandler } from '../types.ts';
import { authenticate, isAdminUser } from '../auth.ts';
import { errorResponse, jsonResponse } from '../utils.ts';
import {
  getImageShards,
  getShardStats,
  MAX_D1_SHARD_FILE_BYTES,
  MAX_D1_SHARD_STORAGE_BYTES,
} from './images.ts';

export const FREE_TIER_LIMITS = {
  d1RowsReadDaily: 5_000_000,
  d1RowsWrittenDaily: 100_000,
  d1StoragePerDbBytes: 500 * 1024 * 1024, // 500 MB per D1 DB on Free plan
  d1StorageAccountBytes: 5 * 1024 * 1024 * 1024, // 5 GB account total on Free plan
  d1MaxDatabasesFree: 10,
  d1ShardSoftLimitBytes: MAX_D1_SHARD_STORAGE_BYTES,
  workerRequestsDaily: 100_000,
  workerCpuMs: 10,
} as const;

export interface ServerStatusDatabaseInfo {
  binding: string;
  name: string;
  role: 'primary' | 'chat' | 'image_shard';
  shardIndex?: number;
  ok: boolean;
  pingMs: number;
  region: string;
  colo: string;
  sizeBytes: number;
  limitBytes: number;
  softLimitBytes?: number;
  blobBytes: number;
  imageCount: number;
  activeForWrites: boolean;
}

const DEFAULT_CF_ACCOUNT_ID = '56aee61715618184fb5702ec502aa333';
const DEFAULT_CF_D1_ID = '2f252069-15b0-4957-a6d2-c31be05f7344';
const DEFAULT_CF_WORKER_NAME = 'game-vault-worker';

export interface CloudflareDailyPoint {
  date: string;
  rowsRead: number;
  rowsWritten: number;
  readQueries: number;
  writeQueries: number;
  requests: number;
  errors: number;
  subrequests: number;
  cpuTimeP50Ms: number;
  cpuTimeP99Ms: number;
}

export interface CloudflareMetricsResult {
  configured: boolean;
  tokenSource: 'secret' | 'none';
  quotaToday: {
    dateUtc: string;
    resetsAt: string;
    d1: {
      readQueries: number;
      writeQueries: number;
      rowsRead: number;
      rowsWritten: number;
    } | null;
    workerRequests: number | null;
    d1Error: string | null;
    workerError: string | null;
  } | null;
  d1: {
    name: string;
    uuid: string;
    numTables: number;
    region: string;
    databaseSizeBytes: number;
    readQueries24h: number;
    writeQueries24h: number;
    rowsRead24h: number;
    rowsWritten24h: number;
  } | null;
  d1Error: string | null;
  worker: {
    requests24h: number;
    errors24h: number;
    subrequests24h: number;
    cpuTimeP50Ms: number;
    cpuTimeP99Ms: number;
  } | null;
  recent?: { requests: number; errors: number; p50: number; p99: number } | null;
  workerError: string | null;
  daily7d: CloudflareDailyPoint[];
  analyticsError: string | null;
}

async function fetchJsonSafe(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  try {
    const res = await fetchImpl(url, { ...init, signal: init.signal || AbortSignal.timeout(15_000) });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null, error: 'Network error' };
  }
}

function buildEmptyDailyMap(days: number, now: Date): Map<string, CloudflareDailyPoint> {
  const map = new Map<string, CloudflareDailyPoint>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    const dateStr = d.toISOString().slice(0, 10);
    map.set(dateStr, {
      date: dateStr,
      rowsRead: 0,
      rowsWritten: 0,
      readQueries: 0,
      writeQueries: 0,
      requests: 0,
      errors: 0,
      subrequests: 0,
      cpuTimeP50Ms: 0,
      cpuTimeP99Ms: 0,
    });
  }
  return map;
}

function sumAnalytics(rows: unknown, fields: string[]): Record<string, number> | null {
  if (!Array.isArray(rows)) return null;
  const totals: Record<string, number> = Object.fromEntries(fields.map((field) => [field, 0]));
  for (const row of rows) {
    for (const field of fields) {
      const value = row?.sum?.[field];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
      totals[field] += value;
    }
  }
  return totals;
}

export async function fetchCloudflareMetrics(
  cfToken: string,
  tokenSource: 'secret' | 'none',
  accountId: string,
  d1Id: string,
  workerName: string,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date()
): Promise<CloudflareMetricsResult> {
  if (!cfToken) {
    return {
      configured: false,
      tokenSource: 'none',
      quotaToday: null,
      d1: null,
      d1Error: null,
      worker: null,
      workerError: null,
      daily7d: [],
      analyticsError: null,
    };
  }

  const headers = {
    Authorization: `Bearer ${cfToken}`,
    'Content-Type': 'application/json',
  };

  const since24h = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const since7d = new Date(now.getTime() - 6 * 86_400_000);
  const startDate7d = since7d.toISOString().slice(0, 10);
  const endDate7d = now.toISOString().slice(0, 10);
  const since7dIso = `${startDate7d}T00:00:00Z`;
  const untilIso = now.toISOString();
  const sinceToday = `${endDate7d}T00:00:00Z`;
  const resetsAt = new Date(new Date(sinceToday).getTime() + 86_400_000).toISOString();

  const d1Promise = fetchJsonSafe(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(d1Id)}`,
    { headers },
    fetchImpl
  );

  const gqlQuery = {
    query: `query($accountTag: string!, $recent: Time!, $since24h: Time!, $since7d: Time!, $sinceToday: Time!, $until: Time!, $startDate: Date!, $endDate: Date!, $scriptName: string!, $d1Id: string!) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          d124h: d1AnalyticsAdaptiveGroups(
            limit: 1,
            filter: { datetime_geq: $since24h, datetime_leq: $until, databaseId: $d1Id }
          ) {
            sum { readQueries writeQueries rowsRead rowsWritten }
          }
          d1Today: d1AnalyticsAdaptiveGroups(
            limit: 1,
            filter: { datetime_geq: $sinceToday, datetime_leq: $until }
          ) {
            sum { readQueries writeQueries rowsRead rowsWritten }
          }
          workerToday: workersInvocationsAdaptive(
            limit: 1,
            filter: { datetime_geq: $sinceToday, datetime_leq: $until }
          ) {
            sum { requests }
          }
          recent: workersInvocationsAdaptive(
            limit: 1, filter: { datetime_geq: $recent, datetime_leq: $until, scriptName: $scriptName }
          ) {
            sum { requests errors }
            quantiles { cpuTimeP50 cpuTimeP99 }
          }
          worker24h: workersInvocationsAdaptive(
            limit: 100,
            filter: { datetime_geq: $since24h, datetime_leq: $until, scriptName: $scriptName }
          ) {
            sum { requests errors subrequests }
            quantiles { cpuTimeP50 cpuTimeP99 }
          }
          worker7d: workersInvocationsAdaptive(
            limit: 100,
            filter: { datetime_geq: $since7d, datetime_leq: $until, scriptName: $scriptName }
          ) {
            dimensions { date }
            sum { requests errors subrequests }
            quantiles { cpuTimeP50 cpuTimeP99 }
          }
          d17d: d1AnalyticsAdaptiveGroups(
            limit: 100,
            filter: { date_geq: $startDate, date_leq: $endDate }
          ) {
            dimensions { date }
            sum { readQueries writeQueries rowsRead rowsWritten }
          }
        }
      }
    }`,
    variables: {
      accountTag: accountId,
      recent: new Date(now.getTime() - 900_000).toISOString(),
      since24h,
      since7d: since7dIso,
      sinceToday,
      until: untilIso,
      startDate: startDate7d,
      endDate: endDate7d,
      scriptName: workerName,
      d1Id,
    },
  };

  const gqlPromise = fetchJsonSafe(
    'https://api.cloudflare.com/client/v4/graphql',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(gqlQuery),
    },
    fetchImpl
  );

  const [d1Res, gqlRes] = await Promise.all([d1Promise, gqlPromise]);

  const d1Raw = d1Res.ok && d1Res.data?.success ? d1Res.data.result : null;
  const d1MetadataError = !d1Raw
    ? String(d1Res.data?.errors?.[0]?.message || d1Res.error || `HTTP ${d1Res.status}`)
    : null;

  const accountNode = gqlRes.ok ? gqlRes.data?.data?.viewer?.accounts?.[0] : null;
  const gqlErrorMsg = Array.isArray(gqlRes.data?.errors) && gqlRes.data.errors.length > 0
    ? String(gqlRes.data.errors[0]?.message || 'GraphQL error')
    : (!gqlRes.ok ? (gqlRes.error || `HTTP ${gqlRes.status}`) : null);
  const d1Fields = ['readQueries', 'writeQueries', 'rowsRead', 'rowsWritten'];
  const d1Usage24h = sumAnalytics(accountNode?.d124h, d1Fields);
  const d1UsageToday = sumAnalytics(accountNode?.d1Today, d1Fields);
  const workerUsageToday = sumAnalytics(accountNode?.workerToday, ['requests']);
  const d1Error = d1MetadataError || (d1Usage24h ? null : gqlErrorMsg || 'Không đọc được D1 Analytics');

  let workerMetrics: CloudflareMetricsResult['worker'] = null;
  let workerError: string | null = null;
  if (accountNode?.worker24h) {
    let requests = 0;
    let errors = 0;
    let subrequests = 0;
    let p50Weighted = 0;
    let p99Max = 0;
    let weightSum = 0;
    for (const r of accountNode.worker24h) {
      const req = Number(r?.sum?.requests || 0);
      requests += req;
      errors += Number(r?.sum?.errors || 0);
      subrequests += Number(r?.sum?.subrequests || 0);
      const w = Math.max(1, req);
      if (r?.quantiles?.cpuTimeP50 != null) {
        p50Weighted += Number(r.quantiles.cpuTimeP50) * w;
        weightSum += w;
      }
      if (r?.quantiles?.cpuTimeP99 != null) {
        p99Max = Math.max(p99Max, Number(r.quantiles.cpuTimeP99));
      }
    }
    workerMetrics = {
      requests24h: requests,
      errors24h: errors,
      subrequests24h: subrequests,
      cpuTimeP50Ms: weightSum > 0 ? Math.round((p50Weighted / weightSum / 1000) * 100) / 100 : 0,
      cpuTimeP99Ms: p99Max > 0 ? Math.round((p99Max / 1000) * 100) / 100 : 0,
    };
  } else {
    workerError = gqlErrorMsg || 'Không đọc được Worker Analytics';
  }

  const dailyMap = buildEmptyDailyMap(7, now);
  if (Array.isArray(accountNode?.worker7d)) {
    const p50Accum = new Map<string, { sum: number; w: number }>();
    for (const r of accountNode.worker7d) {
      const dateStr = String(r?.dimensions?.date || '');
      const point = dailyMap.get(dateStr);
      if (!point) continue;
      const req = Number(r?.sum?.requests || 0);
      point.requests += req;
      point.errors += Number(r?.sum?.errors || 0);
      point.subrequests += Number(r?.sum?.subrequests || 0);
      if (r?.quantiles?.cpuTimeP50 != null) {
        const w = Math.max(1, req);
        const cur = p50Accum.get(dateStr) || { sum: 0, w: 0 };
        cur.sum += Number(r.quantiles.cpuTimeP50) * w;
        cur.w += w;
        p50Accum.set(dateStr, cur);
      }
      if (r?.quantiles?.cpuTimeP99 != null) {
        point.cpuTimeP99Ms = Math.max(
          point.cpuTimeP99Ms,
          Math.round((Number(r.quantiles.cpuTimeP99) / 1000) * 100) / 100
        );
      }
    }
    for (const [dateStr, acc] of p50Accum.entries()) {
      const point = dailyMap.get(dateStr);
      if (point && acc.w > 0) {
        point.cpuTimeP50Ms = Math.round((acc.sum / acc.w / 1000) * 100) / 100;
      }
    }
  }

  if (Array.isArray(accountNode?.d17d)) {
    for (const r of accountNode.d17d) {
      const dateStr = String(r?.dimensions?.date || '');
      const point = dailyMap.get(dateStr);
      if (!point) continue;
      point.readQueries += Number(r?.sum?.readQueries || 0);
      point.writeQueries += Number(r?.sum?.writeQueries || 0);
      point.rowsRead += Number(r?.sum?.rowsRead || 0);
      point.rowsWritten += Number(r?.sum?.rowsWritten || 0);
    }
  }

  return {
    configured: true,
    tokenSource,
    quotaToday: {
      dateUtc: endDate7d,
      resetsAt,
      d1: d1UsageToday
        ? {
            readQueries: d1UsageToday.readQueries,
            writeQueries: d1UsageToday.writeQueries,
            rowsRead: d1UsageToday.rowsRead,
            rowsWritten: d1UsageToday.rowsWritten,
          }
        : null,
      workerRequests: workerUsageToday?.requests ?? null,
      d1Error: d1UsageToday ? null : gqlErrorMsg || 'Không đọc được hạn mức D1 hôm nay',
      workerError: workerUsageToday ? null : gqlErrorMsg || 'Không đọc được hạn mức Workers hôm nay',
    },
    d1: d1Raw && d1Usage24h
      ? {
          name: String(d1Raw.name || ''),
          uuid: String(d1Raw.uuid || ''),
          numTables: Number(d1Raw.num_tables || 0),
          region: String(d1Raw.running_in_region || 'APAC'),
          databaseSizeBytes: Number(d1Raw.file_size || 0),
          readQueries24h: d1Usage24h.readQueries,
          writeQueries24h: d1Usage24h.writeQueries,
          rowsRead24h: d1Usage24h.rowsRead,
          rowsWritten24h: d1Usage24h.rowsWritten,
        }
      : null,
    d1Error,
    recent: accountNode?.recent?.[0]?.sum?.requests && accountNode.recent[0].quantiles?.cpuTimeP99 != null ? {
      requests: Number(accountNode.recent[0].sum.requests),
      errors: Number(accountNode.recent[0].sum.errors || 0),
      p50: Math.round(accountNode.recent[0].quantiles.cpuTimeP50 / 10) / 100,
      p99: Math.round(accountNode.recent[0].quantiles.cpuTimeP99 / 10) / 100,
    } : null,
    worker: workerMetrics,
    workerError,
    daily7d: accountNode ? Array.from(dailyMap.values()) : [],
    analyticsError: gqlErrorMsg,
  };
}

async function queryRowSafe(db: D1Database, sql: string): Promise<{ row: any; rowsRead: number; meta?: any }> {
  try {
    const res = await db.prepare(sql).all<any>();
    const row = res?.results?.[0] || null;
    const rowsRead = Number(res?.meta?.rows_read || 0);
    return { row, rowsRead, meta: res?.meta };
  } catch {
    return { row: null, rowsRead: 0 };
  }
}

async function getAccountStorage(token: string, accountId: string, primaryId: string) {
  if (!token) return null;
  const res = await fetchJsonSafe(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database?per_page=100`,
    { headers: { Authorization: `Bearer ${token}` } },
    fetch
  );
  const rows = res.data?.result;
  // Never infer free slots from a partial page or expose other projects' names.
  if (!res.ok || !res.data?.success || !Array.isArray(rows) ||
      rows.length !== res.data.result_info?.total_count ||
      !rows.some(db => db.uuid === primaryId) ||
      !rows.every(db => Number.isSafeInteger(db.file_size) && db.file_size >= 0)) return null;
  return { count: rows.length, bytes: rows.reduce((sum, db) => sum + db.file_size, 0) };
}

// Only store aggregate data in a named cache. Authorization runs before every lookup.
async function statusSnapshot<T>(request: Request, key: string, seconds: number, read: () => Promise<T>) {
  const cache = typeof caches !== 'undefined' && caches.open
    ? await caches.open('admin-status-v1').catch(() => null) : null;
  const url = new URL('/__internal/status/' + key, request.url).href;
  const hit = await cache?.match(url).catch(() => undefined);
  if (hit) return { value: await hit.json() as T, cached: true };
  const value = await read();
  if (cache && value != null) {
    await cache.put(url, Response.json(value, { headers: { 'Cache-Control': 'max-age=' + seconds } })).catch(() => {});
  }
  return { value, cached: false };
}

export const handleAdminServerStatus: RouteHandler = async (request, env) => {
  const user = await authenticate(request, env);
  if (!user) {
    return errorResponse('Authentication required', 401);
  }
  if (!isAdminUser(user, env)) {
    return errorResponse('Admin access required', 403);
  }

  const cfToken = (env.CF_API_TOKEN || '').trim();
  const tokenSource: 'secret' | 'none' = cfToken ? 'secret' : 'none';

  const accountId = (env.CF_ACCOUNT_ID || DEFAULT_CF_ACCOUNT_ID).trim();
  const d1Id = (env.CF_D1_ID || DEFAULT_CF_D1_ID).trim();
  const workerName = (env.CF_WORKER_NAME || DEFAULT_CF_WORKER_NAME).trim();

  const scope = new URL(request.url).searchParams.get('scope');
  const key = [accountId, d1Id, workerName, tokenSource].map(encodeURIComponent).join('/');
  if (scope === 'details' || scope === 'storage') {
    const snapshot = await statusSnapshot(request, key + '/section/' + scope, scope === 'storage' ? 3600 : 1800,
      async () => {
        const result = await collectStatus(env, '', accountId, d1Id, workerName, scope);
        const tables = result.tables.filter(table =>
          ['image_store', 'community_images'].includes(table.name) === (scope === 'storage'));
        return {
          checkedAt: result.checkedAt, health: result.health, tables,
          ...(scope === 'storage' ? { databases: result.databases } : { activity24h: result.activity24h }),
        };
      });
    const result = snapshot.value;
    return jsonResponse({ ...result, cached: snapshot.cached,
      health: { ...result.health, queryRowsRead: snapshot.cached ? 0 : result.health.queryRowsRead } });
  }
  if (scope === 'overview' || scope === 'ping') {
    const start = Date.now();
    const ping = await queryRowSafe(env.DB, 'SELECT 1 AS ok');
    const health = {
      ok: Boolean(ping.row?.ok), pingMs: Date.now() - start,
      sqlDurationMs: ping.meta?.duration ?? null, servedByRegion: ping.meta?.served_by_region || '',
      servedByColo: ping.meta?.served_by_colo || '', queryRowsRead: ping.rowsRead,
    };
    const checkedAt = new Date().toISOString();
    if (scope === 'ping') return jsonResponse({ checkedAt, health });
    const [metrics, storage, online] = await Promise.all([
      statusSnapshot(request, key + '/metrics/' + checkedAt.slice(0, 10), 60, async () => ({
        at: checkedAt, cf: await fetchCloudflareMetrics(cfToken, tokenSource, accountId, d1Id, workerName),
      })),
      statusSnapshot(request, key + '/storage', 3600, () => getAccountStorage(cfToken, accountId, d1Id)),
      statusSnapshot(request, key + '/online', 60, () => queryRowSafe(env.DB,
        "SELECT COUNT(*) AS n FROM users WHERE is_online=1 AND last_active_at >= datetime('now','-12 hours')")),
    ]);
    return jsonResponse({
      checkedAt, metricsAt: metrics.value.at, online: online.value.row?.n ?? null,
      workerName, environment: env.ENVIRONMENT || 'production', limits: FREE_TIER_LIMITS,
      health: { ...health, queryRowsRead: health.queryRowsRead + (online.cached ? 0 : online.value.rowsRead),
        databaseSizeBytes: Number(ping.meta?.size_after || metrics.value.cf.d1?.databaseSizeBytes || 0),
        accountStorage: storage.value, imageShardCount: getImageShards(env).length, r2Enabled: Boolean(env.IMAGES_BUCKET) },
      cloudflare: metrics.value.cf,
    });
  }
  return jsonResponse(await collectStatus(env, cfToken, accountId, d1Id, workerName));
};

async function collectStatus(env: Env, cfToken: string, accountId: string, d1Id: string, workerName: string,
  section: 'details' | 'storage' | 'all' = 'all') {
  // Legacy clients request the combined response. Each new section runs only its own SQL.
  const skipped: typeof queryRowSafe = async () => ({ row: null, rowsRead: 0 });
  const tableQuery = section === 'storage' ? skipped : queryRowSafe;
  const imageQuery = section === 'details' ? skipped : queryRowSafe;
  const tokenSource = cfToken ? 'secret' : 'none';
  const pingStart = Date.now();
  const pingRes = await queryRowSafe(env.DB, 'SELECT 1 AS ok');
  const pingMs = Date.now() - pingStart;

  const cfPromise = fetchCloudflareMetrics(cfToken, tokenSource, accountId, d1Id, workerName);
  const shards = section === 'details' ? [] : getImageShards(env);
  const shardStatsPromise = Promise.all(shards.map((shard) => getShardStats(shard)));

  const [
    usersQ,
    libraryQ,
    sessionsQ,
    coversQ,
    ratingsQ,
    postsQ,
    commentsQ,
    imageStoreQ,
    commImagesQ,
    steamCacheQ,
    rateLimitsQ,
    bugsQ,
    logsQ,
    shardStats,
    cf,
    account,
    chats,
  ] = await Promise.all([
    tableQuery(
      env.DB,
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_online = 1 AND last_active_at >= datetime('now', '-12 hours') THEN 1 ELSE 0 END) AS onlineNow,
              SUM(CASE WHEN last_active_at >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS active24h
       FROM users`
    ),
    tableQuery(
      env.DB,
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_deleted = 0 THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN is_deleted = 0 AND server_updated_at >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS updated24h
       FROM user_library`
    ),
    tableQuery(
      env.DB,
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN start_time >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS last24h
       FROM user_sessions`
    ),
    tableQuery(
      env.DB,
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN cover_url LIKE '/api/images/%' AND banner_url LIKE '/api/images/%' THEN 1 ELSE 0 END) AS cloudCovers,
              SUM(CASE WHEN cover_url IS NULL OR cover_url = '' OR banner_url IS NULL OR banner_url = '' THEN 1 ELSE 0 END) AS missingCovers
       FROM game_covers`
    ),
    tableQuery(env.DB, 'SELECT COUNT(*) AS total FROM ratings'),
    tableQuery(
      env.DB,
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN created_at >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) AS last24h
       FROM community_posts
       WHERE hidden = 0`
    ),
    tableQuery(env.DB, 'SELECT COUNT(*) AS total FROM community_comments WHERE hidden = 0'),
    imageQuery(env.DB, 'SELECT COUNT(*) AS total, COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM image_store'),
    imageQuery(
      env.DB,
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(LENGTH(data)), 0) AS bytes,
              SUM(CASE WHEN data IS NULL THEN 1 ELSE 0 END) AS externalCount
       FROM community_images`
    ),
    tableQuery(env.DB, 'SELECT COUNT(*) AS total FROM community_steam_cache'),
    tableQuery(env.DB, 'SELECT COUNT(*) AS total FROM community_rate_limits'),
    tableQuery(
      env.DB,
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS openCount
       FROM bug_reports`
    ),
    tableQuery(env.DB, 'SELECT COUNT(*) AS total FROM client_logs'),
    shardStatsPromise,
    cfPromise,
    getAccountStorage(cfToken, accountId, d1Id),
    Promise.all(([
      { binding: 'CHAT_DB', name: 'game-vault-chat' },
      { binding: 'CHAT_IMAGE_DB', name: 'game-vault-chat-2' },
    ] as const).flatMap(({ binding, name }) => {
      if (section === 'details') return [];
      const db = env[binding];
      if (!db) return [];
      const start = Date.now();
      return [queryRowSafe(db, 'SELECT 1 AS ok').then(result => ({
        ...result, binding, name, pingMs: Date.now() - start,
      }))];
    })),
  ]);

  const shardRowsRead = shardStats.reduce((sum, s) => sum + s.rowsRead, 0);
  const queryRowsRead =
    pingRes.rowsRead +
    chats.reduce((sum, chat) => sum + chat.rowsRead, 0) +
    usersQ.rowsRead +
    libraryQ.rowsRead +
    sessionsQ.rowsRead +
    coversQ.rowsRead +
    ratingsQ.rowsRead +
    postsQ.rowsRead +
    commentsQ.rowsRead +
    imageStoreQ.rowsRead +
    commImagesQ.rowsRead +
    steamCacheQ.rowsRead +
    rateLimitsQ.rowsRead +
    bugsQ.rowsRead +
    logsQ.rowsRead +
    shardRowsRead;

  const sizeAfterBytes = Number(pingRes.meta?.size_after || 0);
  const databaseSizeBytes = cf.d1?.databaseSizeBytes || sizeAfterBytes;

  const primaryImageStoreCount = Number(imageStoreQ.row?.total || 0);
  const primaryImageStoreBytes = Number(imageStoreQ.row?.bytes || 0);
  const primaryCommTotalCount = Number(commImagesQ.row?.total || 0);
  const primaryCommImageBytes = Number(commImagesQ.row?.bytes || 0);
  const primaryCommExternalCount = Number(commImagesQ.row?.externalCount || 0);
  const primaryCommLocalCount = Math.max(0, primaryCommTotalCount - primaryCommExternalCount);

  const databases: ServerStatusDatabaseInfo[] = [
    {
      binding: 'DB',
      name: cf.d1?.name || 'game-vault-d1',
      role: 'primary',
      ok: Boolean(pingRes.row?.ok),
      pingMs,
      region: String(pingRes.meta?.served_by_region || cf.d1?.region || 'APAC'),
      colo: String(pingRes.meta?.served_by_colo || ''),
      sizeBytes: databaseSizeBytes,
      limitBytes: FREE_TIER_LIMITS.d1StoragePerDbBytes,
      blobBytes: primaryImageStoreBytes + primaryCommImageBytes,
      imageCount: primaryImageStoreCount + primaryCommLocalCount,
      activeForWrites: !env.IMAGES_BUCKET && shards.length === 0,
    },
    ...chats.map(chat => ({
      binding: chat.binding,
      name: chat.name,
      role: 'chat' as const,
      ok: Boolean(chat.row?.ok),
      pingMs: chat.pingMs,
      region: String(chat.meta?.served_by_region || ''),
      colo: String(chat.meta?.served_by_colo || ''),
      sizeBytes: Number(chat.meta?.size_after || 0),
      limitBytes: FREE_TIER_LIMITS.d1StoragePerDbBytes,
      blobBytes: 0,
      imageCount: 0,
      activeForWrites: Boolean(chat.row?.ok),
    })),
    ...shardStats.map((stat) => ({
      binding: stat.binding,
      name: stat.name,
      role: 'image_shard' as const,
      shardIndex: stat.index,
      ok: stat.ok,
      pingMs: stat.pingMs,
      region: stat.region,
      colo: stat.colo,
      sizeBytes: stat.fileSizeBytes || stat.totalBytes,
      limitBytes: FREE_TIER_LIMITS.d1StoragePerDbBytes,
      softLimitBytes: MAX_D1_SHARD_STORAGE_BYTES,
      blobBytes: stat.totalBytes,
      imageCount: stat.imageCount,
      activeForWrites:
        !env.IMAGES_BUCKET &&
        stat.ok &&
        stat.totalBytes < MAX_D1_SHARD_STORAGE_BYTES &&
        (stat.fileSizeBytes === 0 || stat.fileSizeBytes < MAX_D1_SHARD_FILE_BYTES),
    })),
  ];

  const totalDatabaseSizeBytes = databases.reduce((sum, db) => sum + db.sizeBytes, 0);
  const maxDatabaseSizeBytes = databases.reduce((max, db) => Math.max(max, db.sizeBytes), 0);
  const totalBlobBytes = databases.reduce((sum, db) => sum + db.blobBytes, 0);
  const totalShardImagesCount = shardStats.reduce((sum, s) => sum + (s.ok ? s.imageCount : 0), 0);
  const storageMode: 'r2' | 'd1_sharded' | 'd1_single' = env.IMAGES_BUCKET
    ? 'r2'
    : shards.length > 0
      ? 'd1_sharded'
      : 'd1_single';

  return {
    checkedAt: new Date().toISOString(),
    environment: env.ENVIRONMENT || 'production',
    workerName,
    limits: FREE_TIER_LIMITS,
    health: {
      ok: Boolean(pingRes.row?.ok),
      pingMs,
      sqlDurationMs: pingRes.meta?.duration != null ? Number(pingRes.meta.duration) : null,
      servedByRegion: String(pingRes.meta?.served_by_region || cf.d1?.region || 'APAC'),
      servedByColo: String(pingRes.meta?.served_by_colo || ''),
      databaseSizeBytes,
      totalDatabaseSizeBytes,
      accountStorage: account && account.count >= databases.length ? account : null,
      maxDatabaseSizeBytes,
      totalBlobBytes,
      totalShardImagesCount,
      imageShardCount: shards.length,
      storageMode,
      r2Enabled: Boolean(env.IMAGES_BUCKET),
      queryRowsRead,
    },
    databases,
    activity24h: {
      usersTotal: Number(usersQ.row?.total || 0),
      usersOnlineNow: Number(usersQ.row?.onlineNow || 0),
      usersActive24h: Number(usersQ.row?.active24h || 0),
      libraryUpdated24h: Number(libraryQ.row?.updated24h || 0),
      sessions24h: Number(sessionsQ.row?.last24h || 0),
      posts24h: Number(postsQ.row?.last24h || 0),
      openBugs: Number(bugsQ.row?.openCount || 0),
    },
    tables: [
      { name: 'user_library', label: 'Thư viện game (Active)', rows: Number(libraryQ.row?.active || 0), totalRows: Number(libraryQ.row?.total || 0) },
      { name: 'user_sessions', label: 'Phiên chơi đã sync', rows: Number(sessionsQ.row?.total || 0) },
      { name: 'game_covers', label: 'Master Covers Catalog', rows: Number(coversQ.row?.total || 0), extra: `${Number(coversQ.row?.cloudCovers || 0)} Cloud · ${Number(coversQ.row?.missingCovers || 0)} thiếu` },
      {
        name: 'image_store',
        label: 'Ảnh bìa lưu trong D1 (DB chính)',
        rows: primaryImageStoreCount,
        bytes: primaryImageStoreBytes,
        extra: shards.length > 0 ? `+${totalShardImagesCount} ảnh trên ${shards.length} D1 shard` : undefined,
      },
      {
        name: 'community_images',
        label: 'Ảnh bài đăng cộng đồng',
        rows: primaryCommTotalCount,
        bytes: primaryCommImageBytes,
        extra: primaryCommExternalCount > 0 ? `${primaryCommExternalCount} ảnh lưu ngoài DB chính (R2/Shard)` : undefined,
      },
      { name: 'community_posts', label: 'Bài đăng cộng đồng', rows: Number(postsQ.row?.total || 0) },
      { name: 'community_comments', label: 'Bình luận cộng đồng', rows: Number(commentsQ.row?.total || 0) },
      { name: 'ratings', label: 'Đánh giá & Review', rows: Number(ratingsQ.row?.total || 0) },
      { name: 'community_steam_cache', label: 'Cache Steam API', rows: Number(steamCacheQ.row?.total || 0) },
      { name: 'community_rate_limits', label: 'Bảng Rate Limit', rows: Number(rateLimitsQ.row?.total || 0) },
      { name: 'bug_reports', label: 'Báo lỗi (Bug Reports)', rows: Number(bugsQ.row?.total || 0), extra: `${Number(bugsQ.row?.openCount || 0)} đang mở` },
      { name: 'client_logs', label: 'Client Diagnostic Logs', rows: Number(logsQ.row?.total || 0) },
      { name: 'users', label: 'Tài khoản người dùng', rows: Number(usersQ.row?.total || 0) },
    ],
    cloudflare: cf,
  };
}
