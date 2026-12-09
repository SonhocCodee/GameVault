import type { DatabaseSync } from 'node:sqlite';
import {
  clampNumber,
  computeElectricityCostVnd,
  computePowerAggregate,
  DEFAULT_POWER_CONFIG,
  DEFAULT_SERVER_RATE_VND_PER_KWH,
  MAX_ELECTRICITY_RATE_VND,
  MIN_ELECTRICITY_RATE_VND,
  resolveEffectivePricing,
  sanitizeMonitorKey,
  sanitizePowerConfig,
  type ElectricityPricingConfig,
  type LivePowerSnapshot,
  type MonitorProfile,
  type PowerConfig,
} from '../../shared/power.ts';
import {
  flushPowerBuckets,
  getDb,
  getPowerTodayTotals,
  getSessionPowerTotals,
  makePowerBucketSlotKey,
  type PowerBucketDeltaInput,
} from '../db.ts';
import { loadAppSettings, saveAppSettings } from '../settings.ts';
import { getTracker } from '../tracker.ts';
import { getFpsMonitor } from '../fps-monitor.ts';
import { getHardwareInfo } from '../hardware.ts';
import { getWorkerBaseUrl } from '../auth.ts';
import { GpuPowerMonitor } from './gpu-power.ts';
import { CpuPowerMonitor, setLhmProbeQuietMode } from './cpu-power.ts';
import { MonitorPowerManager } from './monitor-power.ts';
import {
  DeviceCoolingDetector,
  resolveFanLedPower,
  type CoolingDetectionResult,
} from './device-cooling.ts';
import { SystemBaseDetector, resolveSystemBasePower } from './system-base.ts';

export const DEFAULT_SAMPLE_INTERVAL_MS = 1000;
export const BACKGROUND_SAMPLE_INTERVAL_MS = 3000;
const FLUSH_INTERVAL_MS = 15_000;
const PRICING_SYNC_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_DT_SECONDS = 15;

export interface ActiveGameContext {
  gameId: number | null;
  gameTitle: string | null;
  sessionId: number | null;
}

export interface PowerServiceOptions {
  db?: DatabaseSync;
  gpuMonitor?: GpuPowerMonitor;
  cpuMonitor?: CpuPowerMonitor;
  monitorManager?: MonitorPowerManager;
  coolingDetector?: DeviceCoolingDetector;
  systemBaseDetector?: SystemBaseDetector;
  getActiveGame?: () => ActiveGameContext;
  getLiveFps?: () => { fpsCurrent: number | null; fps1PctLow: number | null; frametimeMs: number | null };
  fetchImpl?: typeof fetch;
  getWorkerBaseUrl?: () => string;
  skipHardwareHint?: boolean;
  skipCoolingProbe?: boolean;
  skipSystemBaseProbe?: boolean;
  nowFn?: () => number;
}

function formatLocalBucketKeys(date: Date): {
  bucketStart: string;
  localDate: string;
  localMonth: string;
} {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return {
    bucketStart: `${yyyy}-${mm}-${dd}T${hh}:${min}:00`,
    localDate: `${yyyy}-${mm}-${dd}`,
    localMonth: `${yyyy}-${mm}`,
  };
}

export class PowerService {
  private dbOverride: DatabaseSync | undefined;
  private gpuMonitor: GpuPowerMonitor;
  private cpuMonitor: CpuPowerMonitor;
  private monitorManager: MonitorPowerManager;
  private coolingDetector: DeviceCoolingDetector;
  private hasCustomCoolingDetector: boolean;
  private systemBaseDetector: SystemBaseDetector;
  private hasCustomSystemBaseDetector: boolean;
  private getActiveGameFn: () => ActiveGameContext;
  private getLiveFpsFn: () => { fpsCurrent: number | null; fps1PctLow: number | null; frametimeMs: number | null };
  private fetchImpl: typeof fetch;
  private workerBaseUrlFn: () => string;
  private skipHardwareHint: boolean;
  private skipCoolingProbe: boolean;
  private skipSystemBaseProbe: boolean;
  private nowFn: () => number;

  private powerConfig: PowerConfig = { ...DEFAULT_POWER_CONFIG, pricing: { ...DEFAULT_POWER_CONFIG.pricing } };
  private tickTimer: NodeJS.Timeout | null = null;
  private currentIntervalMs = DEFAULT_SAMPLE_INTERVAL_MS;
  private quietMode = false;
  private isSampling = false;
  private paused = false;
  private dbEpoch = 0;
  private lastTickMs: number | null = null;
  private lastFlushMs = 0;
  private lastPricingSyncMs = 0;
  private pricingSyncInFlight: Promise<ElectricityPricingConfig> | null = null;

  private pendingBuckets = new Map<string, PowerBucketDeltaInput>();
  private cachedTodayDate: string | null = null;
  private cachedTodayKwh = 0;
  private cachedTodayCostVnd = 0;

  private cachedSessionId: number | null = null;
  private cachedSessionKwh = 0;
  private cachedSessionCostVnd = 0;

  private latestSnapshot: LivePowerSnapshot | null = null;
  private snapshotListeners = new Set<(snapshot: LivePowerSnapshot) => void>();
  private hardwareHintLoaded = false;

  constructor(options: PowerServiceOptions = {}) {
    this.dbOverride = options.db;
    this.gpuMonitor = options.gpuMonitor ?? new GpuPowerMonitor();
    this.cpuMonitor = options.cpuMonitor ?? new CpuPowerMonitor();
    this.monitorManager =
      options.monitorManager ??
      new MonitorPowerManager({
        db: options.db,
        fetchImpl: options.fetchImpl,
        getWorkerBaseUrl: options.getWorkerBaseUrl,
      });
    this.hasCustomCoolingDetector = Boolean(options.coolingDetector);
    this.coolingDetector = options.coolingDetector ?? new DeviceCoolingDetector();
    this.hasCustomSystemBaseDetector = Boolean(options.systemBaseDetector);
    this.systemBaseDetector = options.systemBaseDetector ?? new SystemBaseDetector();
    this.getActiveGameFn = options.getActiveGame ?? (() => this.defaultGetActiveGame());
    this.getLiveFpsFn = options.getLiveFps ?? (() => getFpsMonitor().getLiveMetrics());
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.workerBaseUrlFn = options.getWorkerBaseUrl ?? (() => getWorkerBaseUrl());
    this.skipHardwareHint = Boolean(options.skipHardwareHint);
    this.skipCoolingProbe = Boolean(options.skipCoolingProbe ?? options.skipHardwareHint);
    this.skipSystemBaseProbe = Boolean(
      options.skipSystemBaseProbe ?? options.skipCoolingProbe ?? options.skipHardwareHint,
    );
    this.nowFn = options.nowFn ?? (() => Date.now());

    this.reloadConfigFromDb();
  }

  private getActiveDb(): DatabaseSync | null {
    if (this.dbOverride) return this.dbOverride;
    try {
      return getDb();
    } catch {
      return null;
    }
  }

  private defaultGetActiveGame(): ActiveGameContext {
    try {
      const tracker = getTracker();
      const sessions = tracker.getActiveSessions?.() ?? [];
      if (sessions.length > 0) {
        const primary = sessions[0];
        return {
          gameId: primary.gameId > 0 ? primary.gameId : null,
          gameTitle: primary.gameTitle || null,
          sessionId: primary.sessionId > 0 ? primary.sessionId : null,
        };
      }
      const status = tracker.getStatus();
      const primaryGame = (status.activeGames || []).find(
        (g) => g.trackingPlaytime !== false && g.gameId > 0,
      );
      if (primaryGame) {
        return {
          gameId: primaryGame.gameId,
          gameTitle: primaryGame.title || null,
          sessionId: null,
        };
      }
    } catch {}
    return { gameId: null, gameTitle: null, sessionId: null };
  }

  public reloadConfigFromDb(): PowerConfig {
    const db = this.getActiveDb();
    if (db) {
      try {
        const settings = loadAppSettings(db);
        if (settings.powerConfig) {
          this.powerConfig = sanitizePowerConfig(settings.powerConfig);
        }
      } catch {}
    }
    this.cpuMonitor.setTdpOverride(this.powerConfig.cpuTdpOverrideWatts);
    this.monitorManager.setMonitorOverrides(this.powerConfig.monitorOverrides);
    return this.getPowerConfig();
  }

  public getPowerConfig(): PowerConfig {
    return {
      ...this.powerConfig,
      monitorOverrides: { ...this.powerConfig.monitorOverrides },
      pricing: { ...this.powerConfig.pricing },
    };
  }

  public updatePowerConfig(next: Partial<PowerConfig>): PowerConfig {
    const merged = sanitizePowerConfig(
      {
        ...this.powerConfig,
        ...next,
        pricing: {
          ...this.powerConfig.pricing,
          ...(next.pricing || {}),
        },
      },
      this.powerConfig,
    );
    this.powerConfig = merged;
    this.cpuMonitor.setTdpOverride(merged.cpuTdpOverrideWatts);
    this.monitorManager.setMonitorOverrides(merged.monitorOverrides);
    return this.getPowerConfig();
  }

  public getPricingConfig(): ElectricityPricingConfig {
    return resolveEffectivePricing(this.powerConfig.pricing);
  }

  public getMonitorManager(): MonitorPowerManager {
    return this.monitorManager;
  }

  public getLatestSnapshot(): LivePowerSnapshot | null {
    return this.latestSnapshot;
  }

  public onSnapshot(listener: (snapshot: LivePowerSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  }

  private invalidateTotalsCache(): void {
    this.cachedTodayDate = null;
    this.cachedTodayKwh = 0;
    this.cachedTodayCostVnd = 0;
    this.cachedSessionId = null;
    this.cachedSessionKwh = 0;
    this.cachedSessionCostVnd = 0;
  }

  private loadHardwareHintsIfNeeded(): void {
    if (this.hardwareHintLoaded || this.skipHardwareHint) return;
    this.hardwareHintLoaded = true;
    void getHardwareInfo(false)
      .then((info) => {
        if (info?.cpu_name) this.cpuMonitor.setCpuHint(info.cpu_name);
        if (Array.isArray(info?.gpus) && info.gpus[0]?.name) {
          this.gpuMonitor.setGpuHint(info.gpus[0].name);
        }
      })
      .catch(() => {});
  }

  public async syncServerPricing(
    force: boolean = false,
    nowMs: number = this.nowFn(),
  ): Promise<ElectricityPricingConfig> {
    const now = nowMs;
    if (!force && this.lastPricingSyncMs > 0 && now - this.lastPricingSyncMs < PRICING_SYNC_TTL_MS) {
      return this.getPricingConfig();
    }
    if (this.pricingSyncInFlight) return this.pricingSyncInFlight;

    this.pricingSyncInFlight = (async (): Promise<ElectricityPricingConfig> => {
      try {
        const baseUrl = this.workerBaseUrlFn().replace(/\/+$/, '');
        if (!baseUrl || !this.fetchImpl) {
          return this.getPricingConfig();
        }
        const resp = await this.fetchImpl(`${baseUrl}/api/power/pricing`, {
          method: 'GET',
          signal: AbortSignal.timeout(5000),
        });
        if (!resp.ok) {
          return this.getPricingConfig();
        }
        const raw = (await resp.json()) as any;
        const payload = raw?.pricing && typeof raw.pricing === 'object' ? raw.pricing : raw;
        const rateNum = Number(payload?.defaultRateVndPerKwh ?? payload?.rateVndPerKwh);
        if (
          !Number.isFinite(rateNum) ||
          rateNum < MIN_ELECTRICITY_RATE_VND ||
          rateNum > MAX_ELECTRICITY_RATE_VND
        ) {
          return this.getPricingConfig();
        }

        const label =
          typeof payload?.sourceLabel === 'string' && payload.sourceLabel.trim()
            ? payload.sourceLabel.trim().slice(0, 120)
            : this.powerConfig.pricing.serverSourceLabel;
        const updatedAt =
          typeof payload?.lastRefreshedAt === 'string' && payload.lastRefreshedAt.trim()
            ? payload.lastRefreshedAt.trim()
            : typeof payload?.updatedAt === 'string' && payload.updatedAt.trim()
              ? payload.updatedAt.trim()
              : new Date().toISOString();

        const nextConfig = sanitizePowerConfig(
          {
            ...this.powerConfig,
            pricing: {
              ...this.powerConfig.pricing,
              serverRateVndPerKwh: Math.round(rateNum),
              serverSourceLabel: label,
              serverUpdatedAt: updatedAt,
            },
          },
          this.powerConfig,
        );
        this.powerConfig = nextConfig;
        this.lastPricingSyncMs = nowMs;

        const db = this.getActiveDb();
        if (db) {
          try {
            saveAppSettings({ powerConfig: nextConfig }, db);
          } catch {}
        }
      } catch {
        // Offline fallback: keep local/cached pricing untouched
      }
      return this.getPricingConfig();
    })().finally(() => {
      this.pricingSyncInFlight = null;
    });

    return this.pricingSyncInFlight;
  }

  public getSampleIntervalMs(): number {
    return this.currentIntervalMs;
  }

  public setSampleInterval(intervalMs: number): void {
    const safeInterval = Math.max(250, Math.round(intervalMs));
    if (safeInterval === this.currentIntervalMs) return;
    this.currentIntervalMs = safeInterval;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = setInterval(() => {
        void this.sampleOnce();
      }, safeInterval);
      this.tickTimer.unref?.();
    }
  }

  public setQuietMode(active: boolean): void {
    const next = Boolean(active);
    this.quietMode = next;
    setLhmProbeQuietMode(next);
    this.monitorManager.setQuietMode(next);
  }

  public isQuietMode(): boolean {
    return this.quietMode;
  }

  public start(intervalMs?: number): void {
    if (this.tickTimer) {
      if (intervalMs !== undefined) {
        this.setSampleInterval(intervalMs);
      }
      return;
    }
    if (intervalMs !== undefined) {
      this.currentIntervalMs = Math.max(250, Math.round(intervalMs));
    }
    this.paused = false;
    this.reloadConfigFromDb();
    this.monitorManager.attachPowerMonitorListeners();
    this.loadHardwareHintsIfNeeded();

    if (this.lastTickMs === null) {
      this.lastTickMs = this.nowFn();
    }
    if (this.lastFlushMs === 0) {
      this.lastFlushMs = this.nowFn();
    }

    void this.monitorManager.refreshMonitors(false);
    void this.syncServerPricing(false);

    const safeInterval = this.currentIntervalMs;
    this.tickTimer = setInterval(() => {
      void this.sampleOnce();
    }, safeInterval);
    this.tickTimer.unref?.();
  }

  public stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.flushNow();
  }

  public pauseAndFlush(): void {
    this.paused = true;
    this.dbEpoch++;
    this.stop();
    this.lastTickMs = null;
  }

  public useDatabase(db: DatabaseSync): void {
    this.dbEpoch++;
    this.flushNow();
    this.pendingBuckets.clear();
    this.dbOverride = db;
    this.monitorManager.useDatabase(db);
    this.lastTickMs = null;
    this.paused = false;
    this.invalidateTotalsCache();
    this.reloadConfigFromDb();
  }

  public flushNow(): void {
    if (this.pendingBuckets.size === 0) return;
    const db = this.getActiveDb();
    if (!db) return;

    // Guard against sessions/games deleted while deltas were buffered in memory
    // (e.g. fleeting <10s sessions deleted by tracker before 15s flush): nullify
    // missing FKs just like ON DELETE SET NULL so 24/7 energy is never lost.
    const checkedSessions = new Map<number, boolean>();
    const checkedGames = new Map<number, boolean>();
    const sessionExistsStmt = db.prepare('SELECT 1 FROM sessions WHERE id = ? LIMIT 1');
    const gameExistsStmt = db.prepare('SELECT 1 FROM games WHERE id = ? LIMIT 1');

    const deltas = Array.from(this.pendingBuckets.values()).map((d) => {
      let gameId = d.gameId;
      let sessionId = d.sessionId;
      if (sessionId !== null) {
        let ok = checkedSessions.get(sessionId);
        if (ok === undefined) {
          try {
            ok = Boolean(sessionExistsStmt.get(sessionId));
          } catch {
            ok = false;
          }
          checkedSessions.set(sessionId, ok);
        }
        if (!ok) sessionId = null;
      }
      if (gameId !== null) {
        let ok = checkedGames.get(gameId);
        if (ok === undefined) {
          try {
            ok = Boolean(gameExistsStmt.get(gameId));
          } catch {
            ok = false;
          }
          checkedGames.set(gameId, ok);
        }
        if (!ok) gameId = null;
      }
      return gameId === d.gameId && sessionId === d.sessionId
        ? d
        : { ...d, gameId, sessionId };
    });

    try {
      flushPowerBuckets(deltas, db);
      this.pendingBuckets.clear();
      this.lastFlushMs = Date.now();
      this.invalidateTotalsCache();
    } catch (err) {
      console.warn('[power] Failed to flush power buckets:', err);
    }
  }

  private getTodayCombinedTotals(localDate: string): { todayKwh: number; todayCostVnd: number } {
    const db = this.getActiveDb();
    if (this.cachedTodayDate !== localDate) {
      this.cachedTodayDate = localDate;
      if (db) {
        try {
          const base = getPowerTodayTotals(localDate, db);
          this.cachedTodayKwh = base.todayKwh;
          this.cachedTodayCostVnd = base.todayCostVnd;
        } catch {
          this.cachedTodayKwh = 0;
          this.cachedTodayCostVnd = 0;
        }
      } else {
        this.cachedTodayKwh = 0;
        this.cachedTodayCostVnd = 0;
      }
    }

    let pendingWh = 0;
    let pendingCost = 0;
    for (const d of this.pendingBuckets.values()) {
      if (d.localDate === localDate) {
        pendingWh += d.totalWh;
        pendingCost += d.costVnd;
      }
    }

    return {
      todayKwh: this.cachedTodayKwh + pendingWh / 1000,
      todayCostVnd: this.cachedTodayCostVnd + pendingCost,
    };
  }

  private getSessionCombinedTotals(sessionId: number | null): { sessionKwh: number; sessionCostVnd: number } {
    if (!sessionId || sessionId <= 0) {
      return { sessionKwh: 0, sessionCostVnd: 0 };
    }
    const db = this.getActiveDb();
    if (this.cachedSessionId !== sessionId) {
      this.cachedSessionId = sessionId;
      if (db) {
        try {
          const base = getSessionPowerTotals(sessionId, db);
          this.cachedSessionKwh = base.sessionKwh;
          this.cachedSessionCostVnd = base.sessionCostVnd;
        } catch {
          this.cachedSessionKwh = 0;
          this.cachedSessionCostVnd = 0;
        }
      } else {
        this.cachedSessionKwh = 0;
        this.cachedSessionCostVnd = 0;
      }
    }

    let pendingWh = 0;
    let pendingCost = 0;
    for (const d of this.pendingBuckets.values()) {
      if (d.sessionId === sessionId) {
        pendingWh += d.totalWh;
        pendingCost += d.costVnd;
      }
    }

    return {
      sessionKwh: this.cachedSessionKwh + pendingWh / 1000,
      sessionCostVnd: this.cachedSessionCostVnd + pendingCost,
    };
  }

  public async sampleOnce(nowMs: number = this.nowFn()): Promise<LivePowerSnapshot | null> {
    if (this.isSampling || this.paused) return this.latestSnapshot;
    this.isSampling = true;
    const epoch = this.dbEpoch;

    try {
      const prevMs = this.lastTickMs;
      const dtSeconds =
        prevMs !== null ? clampNumber((nowMs - prevMs) / 1000, 0, MAX_DT_SECONDS, 0) : 0;

      const [gpu, cpu, mon] = await Promise.all([
        this.gpuMonitor.sample().catch(() => ({
          watts: 0,
          source: 'unavailable' as const,
          loadPct: null,
          tempC: null,
          name: null,
        })),
        this.cpuMonitor.sample().catch(() => ({
          watts: 0,
          source: 'unavailable' as const,
          loadPct: null,
          freqRatio: null,
          tdpWatts: 65,
          name: null,
          onBattery: false,
          acpiBatteryWatts: null,
        })),
        this.monitorManager.sample().catch(() => ({
          monitors: [] as MonitorProfile[],
          totalMonitorWatts: 0,
          primarySource: 'unavailable' as const,
          primaryBrightnessPct: null,
          overallDisplayState: 'on' as const,
        })),
      ]);

      // Discard stale sample if account/DB switched or service paused while awaiting sensors
      if (this.dbEpoch !== epoch || this.paused) {
        return this.latestSnapshot;
      }

      this.lastTickMs = nowMs;

      const coolingDetection: CoolingDetectionResult =
        this.skipCoolingProbe && !this.hasCustomCoolingDetector
          ? {
              deviceFormFactor: 'unknown',
              hasDiscreteFans: false,
              reason: 'probe_skipped',
              detectedAt: new Date(nowMs).toISOString(),
            }
          : await this.coolingDetector
              .detect({
                cpuName: cpu.name,
                hasInternalDisplay: mon.monitors.some((m) => m.isLaptopInternal),
              })
              .catch(() => ({
                deviceFormFactor: 'unknown' as const,
                hasDiscreteFans: false,
                reason: 'probe_error',
                detectedAt: new Date(nowMs).toISOString(),
              }));

      if (this.dbEpoch !== epoch || this.paused) {
        return this.latestSnapshot;
      }

      const systemBaseBreakdown =
        this.skipSystemBaseProbe && !this.hasCustomSystemBaseDetector
          ? null
          : await this.systemBaseDetector
              .detect({ deviceFormFactor: coolingDetection.deviceFormFactor })
              .catch(() => null);

      if (this.dbEpoch !== epoch || this.paused) {
        return this.latestSnapshot;
      }

      const fanLed = resolveFanLedPower(this.powerConfig, coolingDetection);
      const systemBase = resolveSystemBasePower(this.powerConfig, systemBaseBreakdown);

      const fps = this.getLiveFpsFn();
      const activeGame = this.getActiveGameFn();
      const pricing = this.getPricingConfig();

      const agg = computePowerAggregate({
        gpuWatts: gpu.watts,
        cpuWatts: cpu.watts,
        systemBaseWatts: systemBase.watts,
        fanLedWatts: fanLed.watts,
        monitorWatts: mon.totalMonitorWatts,
        psuEfficiencyEnabled: this.powerConfig.psuEfficiencyEnabled,
        psuEfficiency: this.powerConfig.psuEfficiency,
        onBattery: cpu.onBattery,
        deviceFormFactor: coolingDetection.deviceFormFactor,
      });

      const nowDate = new Date(nowMs);
      const { bucketStart, localDate, localMonth } = formatLocalBucketKeys(nowDate);

      if (dtSeconds > 0) {
        const hours = dtSeconds / 3600;
        const vgaWh = agg.gpuWatts * hours;
        const cpuWh = agg.cpuWatts * hours;
        const systemBaseWh = agg.systemBaseWatts * hours;
        const fanLedWh = agg.fanLedWatts * hours;
        const monitorWh = agg.monitorWatts * hours;
        const totalWh = agg.totalWatts * hours;
        const psuLossWh = Math.max(0, totalWh - (vgaWh + cpuWh + monitorWh + systemBaseWh + fanLedWh));
        const costVnd = computeElectricityCostVnd(totalWh, pricing.effectiveRateVndPerKwh);

        const gameId = activeGame.gameId && activeGame.gameId > 0 ? activeGame.gameId : null;
        const sessionId = activeGame.sessionId && activeGame.sessionId > 0 ? activeGame.sessionId : null;
        const slotKey = makePowerBucketSlotKey(bucketStart, gameId, sessionId);

        const existing = this.pendingBuckets.get(slotKey);
        if (existing) {
          existing.durationSeconds += dtSeconds;
          existing.vgaWh += vgaWh;
          existing.cpuWh += cpuWh;
          existing.systemBaseWh = (existing.systemBaseWh ?? 0) + systemBaseWh;
          existing.fanLedWh = (existing.fanLedWh ?? 0) + fanLedWh;
          existing.monitorWh += monitorWh;
          existing.psuLossWh += psuLossWh;
          existing.totalWh += totalWh;
          existing.costVnd += costVnd;
          existing.rateVndPerKwh = pricing.effectiveRateVndPerKwh;
        } else {
          this.pendingBuckets.set(slotKey, {
            bucketStart,
            localDate,
            localMonth,
            gameId,
            sessionId,
            durationSeconds: dtSeconds,
            vgaWh,
            cpuWh,
            systemBaseWh,
            fanLedWh,
            monitorWh,
            psuLossWh,
            totalWh,
            costVnd,
            rateVndPerKwh: pricing.effectiveRateVndPerKwh,
          });
        }
      }

      if (this.lastFlushMs === 0) {
        this.lastFlushMs = nowMs;
      } else if (nowMs - this.lastFlushMs >= FLUSH_INTERVAL_MS) {
        this.flushNow();
        this.lastFlushMs = nowMs;
      }

      // Trigger 12h pricing sync check lazily in background (deferred while gaming)
      if (!this.quietMode && nowMs - this.lastPricingSyncMs >= PRICING_SYNC_TTL_MS && !this.pricingSyncInFlight) {
        void this.syncServerPricing(false, nowMs);
      }

      const todayTotals = this.getTodayCombinedTotals(localDate);
      const sessionTotals = this.getSessionCombinedTotals(activeGame.sessionId);

      const snapshot: LivePowerSnapshot = {
        timestamp: nowDate.toISOString(),
        fpsCurrent: fps.fpsCurrent,
        fps1PctLow: fps.fps1PctLow,
        frametimeMs: fps.frametimeMs,
        gpuWatts: Math.round(agg.gpuWatts * 10) / 10,
        gpuSource: gpu.source,
        gpuLoadPct: gpu.loadPct,
        gpuTempC: gpu.tempC,
        gpuName: gpu.name,
        cpuWatts: Math.round(agg.cpuWatts * 10) / 10,
        cpuSource: cpu.source,
        cpuLoadPct: cpu.loadPct,
        cpuName: cpu.name,
        systemBaseWatts: Math.round(agg.systemBaseWatts * 10) / 10,
        systemBaseSource: systemBase.source,
        systemBaseDetail: systemBase.detail,
        fanLedWatts: Math.round(agg.fanLedWatts * 10) / 10,
        fanLedSource: fanLed.source,
        deviceFormFactor: coolingDetection.deviceFormFactor,
        hasDiscreteFans: coolingDetection.hasDiscreteFans,
        coolingDetectionReason: coolingDetection.reason,
        onBattery: Boolean(cpu.onBattery),
        monitorWatts: Math.round(agg.monitorWatts * 10) / 10,
        monitorSource: mon.primarySource,
        monitorBrightnessPct: mon.primaryBrightnessPct,
        monitorDisplayState: mon.overallDisplayState,
        monitors: mon.monitors,
        rawComponentWatts: Math.round(agg.rawComponentWatts * 10) / 10,
        psuEfficiencyApplied: agg.psuEfficiencyApplied,
        psuLossWatts: Math.round(agg.psuLossWatts * 10) / 10,
        totalWatts: Math.round(agg.totalWatts * 10) / 10,
        rateVndPerKwh: pricing.effectiveRateVndPerKwh,
        pricingLayer: pricing.activeLayer,
        hourlyCostVnd: Math.round(computeElectricityCostVnd(agg.totalWatts, pricing.effectiveRateVndPerKwh)),
        activeGameId: activeGame.gameId,
        activeGameTitle: activeGame.gameTitle,
        activeSessionId: activeGame.sessionId,
        sessionKwh: Math.round(sessionTotals.sessionKwh * 10_000_000) / 10_000_000,
        sessionCostVnd: Math.round(sessionTotals.sessionCostVnd * 100) / 100,
        todayKwh: Math.round(todayTotals.todayKwh * 10_000_000) / 10_000_000,
        todayCostVnd: Math.round(todayTotals.todayCostVnd * 100) / 100,
      };

      this.latestSnapshot = snapshot;
      for (const listener of this.snapshotListeners) {
        try {
          listener(snapshot);
        } catch {}
      }
      return snapshot;
    } finally {
      this.isSampling = false;
    }
  }

  public async getMonitors(forceRefresh: boolean = false): Promise<MonitorProfile[]> {
    return this.monitorManager.refreshMonitors(forceRefresh);
  }

  public async setMonitorManualWatts(monitorKey: string, watts: number | null): Promise<MonitorProfile[]> {
    const normalizedKey = sanitizeMonitorKey(monitorKey);
    if (!normalizedKey) {
      return this.monitorManager.getMonitorsSnapshot();
    }
    if (watts !== null && (!Number.isFinite(watts) || watts <= 0)) {
      return this.monitorManager.getMonitorsSnapshot();
    }

    const db = this.getActiveDb();
    const nextOverrides = { ...this.powerConfig.monitorOverrides };
    if (watts === null) {
      delete nextOverrides[normalizedKey];
    } else {
      nextOverrides[normalizedKey] = Math.min(500, Math.max(3, Math.round(watts * 10) / 10));
    }
    const updatedConfig = this.updatePowerConfig({ monitorOverrides: nextOverrides });
    if (db) {
      try {
        saveAppSettings({ powerConfig: updatedConfig }, db);
      } catch {}
    }
    return this.monitorManager.setManualWatts(normalizedKey, watts);
  }

  public dispose(): void {
    this.stop();
    this.snapshotListeners.clear();
    this.gpuMonitor.dispose();
    this.cpuMonitor.dispose();
    this.monitorManager.dispose();
  }
}

let globalPowerService: PowerService | null = null;

export function getPowerService(): PowerService {
  if (!globalPowerService) {
    globalPowerService = new PowerService();
  }
  return globalPowerService;
}
