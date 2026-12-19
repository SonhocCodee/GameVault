import type { DatabaseSync } from 'node:sqlite';
import electronModule from 'electron';
import { getDb, getSetting, setSetting } from '../db.ts';
import { getValidSessionToken, getWorkerBaseUrl } from '../auth.ts';
import { getStableMachineIdentity } from '../machine-identity.ts';
import { DEFAULT_SERVER_RATE_VND_PER_KWH } from '../../shared/power.ts';

const electron = (typeof electronModule === 'object' && electronModule !== null ? electronModule : {}) as any;

const SETTING_LAST_SYNCED_DATE = 'power_daily_last_synced_date';
const SETTING_LAST_SYNC_MS = 'power_daily_last_sync_ms';
const SETTING_LAST_PULL_AT = 'power_daily_last_pull_at';

const PUSH_INTERVAL_MS = 6 * 60 * 60 * 1000;
const PULL_INTERVAL_MS = 24 * 60 * 60 * 1000;
const INITIAL_DELAY_MIN_MS = 15_000;
const INITIAL_DELAY_JITTER_MS = 30_000;
const PERIODIC_JITTER_MS = 30 * 60 * 1000;
const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface PowerDailyCloudRecord {
  machineKey: string;
  machineName: string;
  localDate: string;
  durationSeconds: number;
  gamingSeconds: number;
  idleSeconds: number;
  vgaWh: number;
  cpuWh: number;
  monitorWh: number;
  systemBaseWh: number;
  fanLedWh: number;
  psuLossWh: number;
  totalWh: number;
  gamingWh: number;
  idleWh: number;
  costVnd: number;
  rateVndPerKwh: number;
  updatedAt?: string | null;
}

export interface PowerDailySyncResult {
  skipped?: boolean;
  reason?: string;
  pulled?: number;
  merged?: number;
  pushed?: number;
  error?: string;
}

export interface PowerDailySyncOptions {
  db?: DatabaseSync;
  forcePush?: boolean;
  forcePull?: boolean;
  fetchImpl?: typeof fetch;
  getWorkerBaseUrl?: () => string;
  getAuthToken?: () => Promise<string | null>;
  machineIdentity?: { machineKey: string; machineName: string };
  nowMs?: number;
  timeoutMs?: number;
}

function formatLocalDate(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function minusDays(localDate: string, days: number): string {
  if (!LOCAL_DATE_PATTERN.test(localDate)) return localDate;
  const [y, m, d] = localDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() - days);
  return formatLocalDate(dt.getTime());
}

function getDefaultUserDataDir(): string {
  try {
    const app = electron?.app;
    if (app && typeof app.getPath === 'function') {
      return app.getPath('userData');
    }
  } catch {}
  return process.cwd();
}

/**
 * Aggregates local 1-minute `power_buckets` (excluding synthetic `cloud:*` rows)
 * into compact 1-row-per-day summaries suitable for D1 sync.
 */
export function buildLocalDailyPowerPayloads(
  db: DatabaseSync,
  options?: { sinceDate?: string; maxDays?: number; machineKey?: string; machineName?: string }
): PowerDailyCloudRecord[] {
  const maxDays = Math.min(90, Math.max(1, Math.round(options?.maxDays ?? 90)));
  const sinceDate = options?.sinceDate && LOCAL_DATE_PATTERN.test(options.sinceDate)
    ? options.sinceDate
    : undefined;
  const machineKey = options?.machineKey || '';
  const machineName = options?.machineName || '';

  const baseSelect = `
    SELECT
      local_date,
      COALESCE(SUM(duration_seconds), 0) AS duration_seconds,
      COALESCE(SUM(CASE WHEN game_id IS NOT NULL THEN duration_seconds ELSE 0 END), 0) AS gaming_seconds,
      COALESCE(SUM(CASE WHEN game_id IS NULL THEN duration_seconds ELSE 0 END), 0) AS idle_seconds,
      COALESCE(SUM(vga_wh), 0) AS vga_wh,
      COALESCE(SUM(cpu_wh), 0) AS cpu_wh,
      COALESCE(SUM(monitor_wh), 0) AS monitor_wh,
      COALESCE(SUM(system_base_wh), 0) AS system_base_wh,
      COALESCE(SUM(fan_led_wh), 0) AS fan_led_wh,
      COALESCE(SUM(psu_loss_wh), 0) AS psu_loss_wh,
      COALESCE(SUM(total_wh), 0) AS total_wh,
      COALESCE(SUM(CASE WHEN game_id IS NOT NULL THEN total_wh ELSE 0 END), 0) AS gaming_wh,
      COALESCE(SUM(CASE WHEN game_id IS NULL THEN total_wh ELSE 0 END), 0) AS idle_wh,
      COALESCE(SUM(cost_vnd), 0) AS cost_vnd
    FROM power_buckets
    WHERE slot_key NOT LIKE 'cloud:%'
  `;

  const rows = sinceDate
    ? (db.prepare(`${baseSelect} AND local_date >= ? GROUP BY local_date ORDER BY local_date DESC LIMIT ?`).all(sinceDate, maxDays) as any[])
    : (db.prepare(`${baseSelect} GROUP BY local_date ORDER BY local_date DESC LIMIT ?`).all(maxDays) as any[]);

  return rows
    .filter((r) => typeof r.local_date === 'string' && LOCAL_DATE_PATTERN.test(r.local_date))
    .map((r) => {
      const totalWh = Number(r.total_wh || 0);
      const costVnd = Number(r.cost_vnd || 0);
      const rateVndPerKwh =
        totalWh > 0 && costVnd > 0
          ? Math.round((costVnd * 1000) / totalWh)
          : DEFAULT_SERVER_RATE_VND_PER_KWH;
      return {
        machineKey,
        machineName,
        localDate: String(r.local_date),
        durationSeconds: Math.min(86400, Math.max(0, Number(r.duration_seconds || 0))),
        gamingSeconds: Math.min(86400, Math.max(0, Number(r.gaming_seconds || 0))),
        idleSeconds: Math.min(86400, Math.max(0, Number(r.idle_seconds || 0))),
        vgaWh: Math.max(0, Number(r.vga_wh || 0)),
        cpuWh: Math.max(0, Number(r.cpu_wh || 0)),
        monitorWh: Math.max(0, Number(r.monitor_wh || 0)),
        systemBaseWh: Math.max(0, Number(r.system_base_wh || 0)),
        fanLedWh: Math.max(0, Number(r.fan_led_wh || 0)),
        psuLossWh: Math.max(0, Number(r.psu_loss_wh || 0)),
        totalWh: Math.max(0, totalWh),
        gamingWh: Math.max(0, Number(r.gaming_wh || 0)),
        idleWh: Math.max(0, Number(r.idle_wh || 0)),
        costVnd: Math.max(0, costVnd),
        rateVndPerKwh,
      };
    });
}

/**
 * Merges daily cloud power summaries into local `power_buckets` using synthetic
 * `cloud:<machineKey>:<localDate>:(idle|gaming)` slot keys so totals, monthly/daily
 * charts, and gaming-vs-idle splits remain exact without colliding with live local data.
 */
export function mergeCloudDailyPowerIntoDb(
  db: DatabaseSync,
  localMachineKey: string,
  records: PowerDailyCloudRecord[]
): number {
  if (!Array.isArray(records) || records.length === 0) return 0;

  const hasLocalStmt = db.prepare(
    `SELECT 1 FROM power_buckets WHERE local_date = ? AND slot_key NOT LIKE 'cloud:%' LIMIT 1`
  );
  const deleteCloudStmt = db.prepare(
    `DELETE FROM power_buckets WHERE slot_key LIKE ?`
  );
  const insertCloudStmt = db.prepare(`
    INSERT INTO power_buckets (
      slot_key, bucket_start, local_date, local_month, game_id, session_id,
      duration_seconds, vga_wh, cpu_wh, monitor_wh, system_base_wh, fan_led_wh,
      psu_loss_wh, total_wh, cost_vnd, rate_vnd_per_kwh,
      avg_vga_w, avg_cpu_w, avg_monitor_w, avg_system_base_w, avg_fan_led_w, avg_total_w,
      updated_at
    ) VALUES (
      ?, ?, ?, ?, NULL, NULL,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      datetime('now', 'localtime')
    )
  `);

  let mergedCount = 0;
  db.exec('SAVEPOINT merge_cloud_power_daily');
  try {
    for (const r of records) {
      if (!r || !r.machineKey || !LOCAL_DATE_PATTERN.test(r.localDate)) continue;
      if (r.machineKey === localMachineKey && hasLocalStmt.get(r.localDate)) {
        continue;
      }

      const prefix = `cloud:${r.machineKey}:${r.localDate}:`;
      deleteCloudStmt.run(`${prefix}%`);

      const totalDur = Math.max(0, Number(r.durationSeconds || 0));
      const totalWh = Math.max(0, Number(r.totalWh || 0));
      const gamingWh = Math.max(0, Math.min(totalWh, Number(r.gamingWh || 0)));
      const idleWh = Math.max(0, totalWh - gamingWh);
      const hasGaming = gamingWh > 0 || Number(r.gamingSeconds || 0) > 0;

      const gamingRatio = totalWh > 0 ? gamingWh / totalWh : 0;
      const idleRatio = 1 - gamingRatio;

      const rawGamingSec = Math.max(0, Number(r.gamingSeconds || 0));
      const rawIdleSec = Math.max(0, Number(r.idleSeconds || 0));
      const gamingSec = hasGaming
        ? (rawGamingSec > 0 ? rawGamingSec : totalDur * gamingRatio)
        : 0;
      const idleSec = hasGaming
        ? (rawIdleSec > 0 ? rawIdleSec : Math.max(0, totalDur - gamingSec))
        : totalDur;

      const localMonth = r.localDate.slice(0, 7);
      const rate = Number(r.rateVndPerKwh) > 0 ? Number(r.rateVndPerKwh) : DEFAULT_SERVER_RATE_VND_PER_KWH;
      const totalCost = Math.max(0, Number(r.costVnd || 0));

      const insertSlice = (suffix: 'idle' | 'gaming', ratio: number, dur: number, sliceTotalWh: number, bucketTime: string) => {
        if (dur <= 0 && sliceTotalWh <= 0) return;
        const vgaWh = Math.max(0, Number(r.vgaWh || 0)) * ratio;
        const cpuWh = Math.max(0, Number(r.cpuWh || 0)) * ratio;
        const monitorWh = Math.max(0, Number(r.monitorWh || 0)) * ratio;
        const systemBaseWh = Math.max(0, Number(r.systemBaseWh || 0)) * ratio;
        const fanLedWh = Math.max(0, Number(r.fanLedWh || 0)) * ratio;
        const psuLossWh = Math.max(0, Number(r.psuLossWh || 0)) * ratio;
        const sliceCost = totalCost * ratio;
        const avg = (wh: number) => (dur > 0 ? (wh * 3600) / dur : 0);

        insertCloudStmt.run(
          `${prefix}${suffix}`,
          `${r.localDate}T${bucketTime}`,
          r.localDate,
          localMonth,
          dur,
          vgaWh,
          cpuWh,
          monitorWh,
          systemBaseWh,
          fanLedWh,
          psuLossWh,
          sliceTotalWh,
          sliceCost,
          rate,
          avg(vgaWh),
          avg(cpuWh),
          avg(monitorWh),
          avg(systemBaseWh),
          avg(fanLedWh),
          avg(sliceTotalWh)
        );
      };

      if (hasGaming) {
        insertSlice('idle', idleRatio, idleSec, idleWh, '00:00:00');
        insertSlice('gaming', gamingRatio, gamingSec, gamingWh, '00:00:01');
      } else {
        insertSlice('idle', 1, idleSec, totalWh, '00:00:00');
      }
      mergedCount++;
    }
    db.exec('RELEASE SAVEPOINT merge_cloud_power_daily');
  } catch (err) {
    db.exec('ROLLBACK TO SAVEPOINT merge_cloud_power_daily');
    db.exec('RELEASE SAVEPOINT merge_cloud_power_daily');
    throw err;
  }

  return mergedCount;
}

let syncInFlight: Promise<PowerDailySyncResult> | null = null;

export async function syncPowerDailyNow(options: PowerDailySyncOptions = {}): Promise<PowerDailySyncResult> {
  if (syncInFlight) return syncInFlight;

  const run = async (): Promise<PowerDailySyncResult> => {
    const db = options.db || getDb();
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    const baseUrl = (options.getWorkerBaseUrl || getWorkerBaseUrl)().replace(/\/+$/, '');
    const getToken = options.getAuthToken || (() => getValidSessionToken());
    const identity = options.machineIdentity || getStableMachineIdentity(getDefaultUserDataDir());
    const nowMs = options.nowMs ?? Date.now();
    const timeoutMs = options.timeoutMs ?? 8000;
    const todayDate = formatLocalDate(nowMs);

    const token = await getToken();
    if (!token) {
      return { skipped: true, reason: 'unauthenticated' };
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    let pulled = 0;
    let merged = 0;
    let pushed = 0;

    try {
      const lastPullMs = Number(getSetting(SETTING_LAST_PULL_AT, db) || 0);
      const shouldPull = Boolean(options.forcePull) || !lastPullMs || nowMs - lastPullMs >= PULL_INTERVAL_MS;
      if (shouldPull) {
        const pullResp = await fetchImpl(`${baseUrl}/api/power/daily?limit=180`, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (pullResp.ok) {
          const data = (await pullResp.json()) as { days?: PowerDailyCloudRecord[] };
          const days = Array.isArray(data?.days) ? data.days : [];
          pulled = days.length;
          if (days.length > 0) {
            merged = mergeCloudDailyPowerIntoDb(db, identity.machineKey, days);
          }
          setSetting(SETTING_LAST_PULL_AT, String(nowMs), db);
        }
      }

      const lastSyncedDate = getSetting(SETTING_LAST_SYNCED_DATE, db) || '';
      const lastSyncMs = Number(getSetting(SETTING_LAST_SYNC_MS, db) || 0);
      const shouldPush =
        Boolean(options.forcePush) ||
        lastSyncedDate !== todayDate ||
        !lastSyncMs ||
        nowMs - lastSyncMs >= PUSH_INTERVAL_MS;

      if (shouldPush) {
        const sinceDate =
          lastSyncedDate && LOCAL_DATE_PATTERN.test(lastSyncedDate)
            ? minusDays(lastSyncedDate, 1)
            : undefined;
        const payloads = buildLocalDailyPowerPayloads(db, {
          sinceDate,
          maxDays: 90,
          machineKey: identity.machineKey,
          machineName: identity.machineName,
        });

        if (payloads.length > 0) {
          const pushResp = await fetchImpl(`${baseUrl}/api/power/daily`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              machineKey: identity.machineKey,
              machineName: identity.machineName,
              days: payloads,
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (pushResp.ok) {
            pushed = payloads.length;
            setSetting(SETTING_LAST_SYNCED_DATE, todayDate, db);
            setSetting(SETTING_LAST_SYNC_MS, String(nowMs), db);
          }
        } else {
          setSetting(SETTING_LAST_SYNCED_DATE, todayDate, db);
          setSetting(SETTING_LAST_SYNC_MS, String(nowMs), db);
        }
      }

      return { pulled, merged, pushed };
    } catch (err: any) {
      return { pulled, merged, pushed, error: err?.message || String(err) };
    }
  };

  syncInFlight = run().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

let startupTimer: NodeJS.Timeout | null = null;
let periodicTimer: NodeJS.Timeout | null = null;

function scheduleNextPeriodicSync(): void {
  if (periodicTimer) clearTimeout(periodicTimer);
  const jitter = Math.floor(Math.random() * PERIODIC_JITTER_MS);
  periodicTimer = setTimeout(() => {
    syncPowerDailyNow().catch(() => {});
    scheduleNextPeriodicSync();
  }, PUSH_INTERVAL_MS + jitter);
  if (typeof periodicTimer.unref === 'function') periodicTimer.unref();
}

export function startPowerDailySyncScheduler(): void {
  stopPowerDailySyncScheduler();
  const initialDelay = INITIAL_DELAY_MIN_MS + Math.floor(Math.random() * INITIAL_DELAY_JITTER_MS);
  startupTimer = setTimeout(() => {
    syncPowerDailyNow().catch(() => {});
    scheduleNextPeriodicSync();
  }, initialDelay);
  if (typeof startupTimer.unref === 'function') startupTimer.unref();
}

export function stopPowerDailySyncScheduler(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (periodicTimer) {
    clearTimeout(periodicTimer);
    periodicTimer = null;
  }
}

export async function flushPowerDailySyncOnQuit(): Promise<PowerDailySyncResult> {
  try {
    return await syncPowerDailyNow({ forcePush: true, timeoutMs: 2500 });
  } catch (err: any) {
    return { error: err?.message || String(err) };
  }
}
