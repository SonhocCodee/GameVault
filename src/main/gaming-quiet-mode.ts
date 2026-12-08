import os from 'node:os';
import electronModule from 'electron';
import type { TrackerStatus } from '../shared/types.js';

const electron = (
  typeof electronModule === 'object' && electronModule !== null
    ? electronModule
    : {}
) as any;

export const PRIORITY_NORMAL: number =
  os.constants?.priority?.PRIORITY_NORMAL ?? 0;
export const PRIORITY_BELOW_NORMAL: number =
  os.constants?.priority?.PRIORITY_BELOW_NORMAL ?? 10;

export type DeferredQuietTask =
  | 'coverEnrich'
  | 'shopPlaySync'
  | 'sessionRefresh'
  | 'updateCheck'
  | 'warmUpCatalog';

export interface PriorityAdapter {
  getTargetPids(): number[];
  setPriority(pid: number, priority: number): void;
}

export interface GamingQuietModeController {
  isActive(): boolean;
  syncFromTrackerStatus(
    status:
      | Pick<TrackerStatus, 'isTracking' | 'activeGames' | 'activeGameTitle'>
      | null
      | undefined,
  ): boolean;
  setQuietMode(active: boolean): boolean;
  markDeferred(task: DeferredQuietTask): void;
  reapplyPriorityIfActive(): void;
  restorePriority(): void;
  dispose(): void;
}

export interface AppMetricLike {
  pid: number;
  type: string;
}

export interface GamingQuietModeDeps {
  priorityAdapter?: PriorityAdapter;
  isOverlayVisible?: () => boolean;
  platform?: NodeJS.Platform;
  getAppMetrics?: () => AppMetricLike[];
  setF6QuietMode?: (active: boolean) => void;
  setCommunityNotificationsPaused?: (paused: boolean) => void;
  setPlaytimeWatchPaused?: (paused: boolean) => void;
  setAmdWatcherPaused?: (paused: boolean) => void;
  setOverlayQuietMode?: (active: boolean) => void;
  setPowerQuietMode?: (active: boolean) => void;
  notifyUpdaterQuietModeChanged?: (active: boolean) => void;
  onFlushDeferredTask?: (task: DeferredQuietTask) => void | Promise<void>;
  deferredTaskHandlers?: Partial<
    Record<DeferredQuietTask, () => void | Promise<void>>
  >;
  onQuietModeChanged?: (active: boolean) => void;
}

const TARGET_METRIC_TYPES = new Set(['Browser', 'Tab', 'Utility']);

export function isGamingActiveFromStatus(
  status:
    | Pick<TrackerStatus, 'isTracking' | 'activeGames' | 'activeGameTitle'>
    | null
    | undefined,
): boolean {
  if (!status) return false;
  return (
    Boolean(status.isTracking) ||
    Boolean(status.activeGames?.some((g) => g.trackingPlaytime !== false)) ||
    (!status.activeGames && Boolean(status.activeGameTitle))
  );
}

export function createDefaultPriorityAdapter(options?: {
  isOverlayVisible?: () => boolean;
  platform?: NodeJS.Platform;
  getAppMetrics?: () => AppMetricLike[];
}): PriorityAdapter {
  const platform = options?.platform ?? process.platform;
  const getMetrics =
    options?.getAppMetrics ??
    (() => {
      try {
        return typeof electron.app?.getAppMetrics === 'function'
          ? (electron.app.getAppMetrics() as AppMetricLike[])
          : [];
      } catch {
        return [];
      }
    });

  return {
    getTargetPids(): number[] {
      if (platform !== 'win32') return [];
      const pids = new Set<number>();
      if (Number.isInteger(process.pid) && process.pid > 0) {
        pids.add(process.pid);
      }

      let overlayVisible = false;
      try {
        overlayVisible = Boolean(options?.isOverlayVisible?.());
      } catch {
        overlayVisible = false;
      }

      let metrics: AppMetricLike[] = [];
      try {
        metrics = getMetrics() || [];
      } catch {
        metrics = [];
      }

      for (const metric of metrics) {
        if (!metric || !Number.isInteger(metric.pid) || metric.pid <= 0) {
          continue;
        }
        if (
          TARGET_METRIC_TYPES.has(metric.type) ||
          (metric.type === 'GPU' && !overlayVisible)
        ) {
          pids.add(metric.pid);
        }
      }

      return Array.from(pids);
    },

    setPriority(pid: number, priority: number): void {
      os.setPriority(pid, priority);
    },
  };
}

export function createGamingQuietModeController(
  deps: GamingQuietModeDeps = {},
): GamingQuietModeController {
  const priorityAdapter =
    deps.priorityAdapter ??
    createDefaultPriorityAdapter({
      isOverlayVisible: deps.isOverlayVisible,
      platform: deps.platform,
      getAppMetrics: deps.getAppMetrics,
    });

  let active = false;
  let disposed = false;
  const loweredPids = new Set<number>();
  const deferredTasks = new Set<DeferredQuietTask>();

  const applyBelowNormalPriority = (): void => {
    let targetPids: number[] = [];
    try {
      targetPids = priorityAdapter.getTargetPids() || [];
    } catch {
      targetPids = [];
    }

    for (const pid of targetPids) {
      if (!Number.isInteger(pid) || pid <= 0) continue;
      if (loweredPids.has(pid)) continue;
      try {
        priorityAdapter.setPriority(pid, PRIORITY_BELOW_NORMAL);
        loweredPids.add(pid);
      } catch {
        // Ignore ESRCH / EACCES / restricted process failures
      }
    }
  };

  const restorePriority = (): void => {
    for (const pid of Array.from(loweredPids)) {
      try {
        priorityAdapter.setPriority(pid, PRIORITY_NORMAL);
      } catch {
        // Ignore exited/restricted process failures
      }
    }
    loweredPids.clear();
  };

  const flushDeferredTasks = (): void => {
    if (deferredTasks.size === 0) return;
    const tasks = Array.from(deferredTasks);
    deferredTasks.clear();

    for (const task of tasks) {
      try {
        const res = deps.deferredTaskHandlers?.[task]?.();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      } catch {}
      try {
        const res = deps.onFlushDeferredTask?.(task);
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {});
        }
      } catch {}
    }
  };

  const setQuietMode = (nextActive: boolean): boolean => {
    if (disposed) return false;
    const target = Boolean(nextActive);
    if (target === active) return active;

    active = target;

    if (target) {
      try {
        deps.setF6QuietMode?.(true);
      } catch {}
      try {
        deps.setCommunityNotificationsPaused?.(true);
      } catch {}
      try {
        deps.setPlaytimeWatchPaused?.(true);
      } catch {}
      try {
        deps.setAmdWatcherPaused?.(true);
      } catch {}
      try {
        deps.setOverlayQuietMode?.(true);
      } catch {}
      try {
        deps.setPowerQuietMode?.(true);
      } catch {}
      try {
        deps.notifyUpdaterQuietModeChanged?.(true);
      } catch {}
      applyBelowNormalPriority();
      try {
        deps.onQuietModeChanged?.(true);
      } catch {}
    } else {
      restorePriority();
      try {
        deps.setF6QuietMode?.(false);
      } catch {}
      try {
        deps.setCommunityNotificationsPaused?.(false);
      } catch {}
      try {
        deps.setPlaytimeWatchPaused?.(false);
      } catch {}
      try {
        deps.setAmdWatcherPaused?.(false);
      } catch {}
      try {
        deps.setOverlayQuietMode?.(false);
      } catch {}
      try {
        deps.setPowerQuietMode?.(false);
      } catch {}
      try {
        deps.notifyUpdaterQuietModeChanged?.(false);
      } catch {}
      flushDeferredTasks();
      try {
        deps.onQuietModeChanged?.(false);
      } catch {}
    }

    return active;
  };

  return {
    isActive(): boolean {
      return active;
    },

    syncFromTrackerStatus(
      status:
        | Pick<TrackerStatus, 'isTracking' | 'activeGames' | 'activeGameTitle'>
        | null
        | undefined,
    ): boolean {
      return setQuietMode(isGamingActiveFromStatus(status));
    },

    setQuietMode,

    markDeferred(task: DeferredQuietTask): void {
      if (disposed || !active) return;
      deferredTasks.add(task);
    },

    reapplyPriorityIfActive(): void {
      if (disposed || !active) return;
      applyBelowNormalPriority();
    },

    restorePriority,

    dispose(): void {
      if (disposed) return;
      disposed = true;
      active = false;
      restorePriority();
      deferredTasks.clear();
    },
  };
}
