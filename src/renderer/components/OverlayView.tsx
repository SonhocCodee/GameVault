import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  DEFAULT_OVERLAY_CONFIG,
  type LivePowerSnapshot,
  type OverlayConfig,
} from '../../shared/power.ts';

function formatWatts(w: number): string {
  if (!Number.isFinite(w)) return '0.0W';
  return `${w.toFixed(w >= 100 ? 0 : 1)}W`;
}

function formatVnd(vnd: number): string {
  if (!Number.isFinite(vnd)) return '0đ';
  return `${Math.round(vnd).toLocaleString('vi-VN')}đ`;
}

function formatKwh(kwh: number, digits: number = 3): string {
  if (!Number.isFinite(kwh)) return `0.${'0'.repeat(digits)} kWh`;
  return `${kwh.toFixed(digits)} kWh`;
}

function formatFrametime(ms: number): string {
  return `${ms.toFixed(ms < 1 ? 2 : 1)} ms`;
}

function FrametimeChart({ samples }: { samples?: readonly number[] }) {
  if (!samples || samples.length < 2) return null;

  const peakMs = Math.max(...samples);
  const maxMs = Math.ceil(peakMs / 10) * 10;
  const lastIndex = samples.length - 1;
  const points = samples.map((ms, index) => `${index},${(30 - (ms / maxMs) * 28).toFixed(2)}`).join(' ');

  return (
    <div className="mb-1 grid min-w-40 grid-cols-[8ch_minmax(0,1fr)] gap-x-1.5 font-mono text-[9px] tabular-nums text-slate-300 [contain:inline-size]">
      <div className="col-span-2 mb-1 flex flex-wrap justify-between gap-x-2 font-sans text-[10px]">
        <span className="whitespace-nowrap">
          Mới nhất <strong className="font-mono text-sky-300">{formatFrametime(samples[lastIndex])}</strong>
        </span>
        <span className="whitespace-nowrap">
          Đỉnh <strong className="font-mono text-sky-300">{formatFrametime(peakMs)}</strong>
        </span>
      </div>
      <div className="flex h-8 flex-col justify-between text-right leading-none" aria-hidden="true">
        <span>{maxMs} ms</span>
        <span>0</span>
      </div>
      <svg
        role="img"
        aria-label={`Biểu đồ thời gian từng khung hình, thang đo từ 0 đến ${maxMs} mili giây`}
        viewBox={`0 0 ${lastIndex} 32`}
        preserveAspectRatio="none"
        className="h-8 w-full overflow-visible text-sky-300"
      >
        <line x1="0" x2={lastIndex} y1="2" y2="2" stroke="currentColor" opacity="0.2" vectorEffect="non-scaling-stroke" />
        <line x1="0" x2={lastIndex} y1="30" y2="30" stroke="currentColor" opacity="0.3" vectorEffect="non-scaling-stroke" />
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="col-start-2 text-right">{samples.length} khung gần nhất</span>
    </div>
  );
}

export const OverlayView: React.FC = () => {
  const [config, setConfig] = useState<OverlayConfig>(DEFAULT_OVERLAY_CONFIG);
  const [snapshot, setSnapshot] = useState<LivePowerSnapshot | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const lastReportedSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    let mounted = true;
    const api = window.electronAPI;
    if (!api) return;

    void api
      .getOverlayBootstrap?.()
      .then((res) => {
        if (!mounted || !res) return;
        if (res.config) setConfig(res.config);
        if (res.snapshot) setSnapshot(res.snapshot);
      })
      .catch(() => {});

    const unsubSnap = api.onPowerSnapshot?.((nextSnap) => {
      if (mounted) setSnapshot(nextSnap);
    });
    const unsubCfg = api.onOverlayConfigChanged?.((nextCfg) => {
      if (mounted) setConfig(nextCfg);
    });

    return () => {
      mounted = false;
      unsubSnap?.();
      unsubCfg?.();
    };
  }, []);

  const syncWindowSize = () => {
    const el = pillRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const w = Math.max(180, Math.min(720, Math.ceil(rect.width) + 4));
    const h = Math.max(40, Math.min(600, Math.ceil(rect.height) + 4));
    if (lastReportedSizeRef.current.w !== w || lastReportedSizeRef.current.h !== h) {
      lastReportedSizeRef.current = { w, h };
      void window.electronAPI?.resizeOverlay?.(w, h)?.catch?.(() => {});
    }
  };

  useLayoutEffect(() => {
    syncWindowSize();
  });

  useEffect(() => {
    const el = pillRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      syncWindowSize();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const m = config.metrics;
  const opacity = Math.min(1, Math.max(0, config.opacity ?? 0.85));
  const scale = Math.min(1.5, Math.max(0.75, config.scale ?? 1.0));
  const layout = config.layout || 'compact';
  const showChrome = opacity > 0.05;

  const snap = snapshot;
  const fpsVal = snap?.fpsCurrent != null ? `${Math.round(snap.fpsCurrent)}` : '--';
  const fpsLowVal = snap?.fps1PctLow != null ? `${Math.round(snap.fps1PctLow)}` : '--';
  const frametimeVal = snap?.frametimeMs != null ? formatFrametime(snap.frametimeMs) : '--';
  const frametimeChart = m.showFrametime && <FrametimeChart samples={snap?.frametimeSamplesMs} />;

  const gpuParts: string[] = [];
  if (m.showGpuWatts) gpuParts.push(snap ? formatWatts(snap.gpuWatts) : '--');
  if (m.showGpuLoad) gpuParts.push(snap?.gpuLoadPct != null ? `${Math.round(snap.gpuLoadPct)}%` : '--');
  if (m.showGpuTemp) gpuParts.push(snap?.gpuTempC != null ? `${Math.round(snap.gpuTempC)}°C` : '--');

  const cpuParts: string[] = [];
  if (m.showCpuWatts) cpuParts.push(snap ? formatWatts(snap.cpuWatts) : '--');
  if (m.showCpuLoad) cpuParts.push(snap?.cpuLoadPct != null ? `${Math.round(snap.cpuLoadPct)}%` : '--');

  const monParts: string[] = [];
  if (m.showMonitorWatts) {
    if (snap?.monitorDisplayState === 'off' || snap?.monitorDisplayState === 'standby') {
      monParts.push('0W (Off)');
    } else {
      monParts.push(snap ? formatWatts(snap.monitorWatts) : '--');
    }
  }
  if (m.showMonitorBrightness) {
    monParts.push(snap?.monitorBrightnessPct != null ? `${Math.round(snap.monitorBrightnessPct)}%` : '--');
  }

  const hasFpsSection = m.showFps || m.showFps1PctLow || m.showFrametime;
  const hasPowerSection =
    gpuParts.length > 0 ||
    cpuParts.length > 0 ||
    monParts.length > 0 ||
    m.showTotalWatts ||
    m.showHourlyCost;
  const hasTotalsSection = m.showSessionKwh || m.showSessionCost || m.showTodayKwh || m.showTodayCost;
  const hasAnyMetric =
    m.showActiveGameTitle || hasFpsSection || hasPowerSection || hasTotalsSection || m.showPowerSourceBadge;

  const containerStyle: React.CSSProperties = {
    backgroundColor: opacity <= 0.01 ? 'transparent' : `rgba(14, 16, 21, ${opacity})`,
    borderColor: opacity <= 0.02 ? 'transparent' : `rgba(255, 255, 255, ${(0.16 * opacity).toFixed(3)})`,
    boxShadow: opacity <= 0.05 ? 'none' : `0 10px 25px rgba(0, 0, 0, ${(0.45 * opacity).toFixed(3)})`,
    textShadow:
      opacity < 0.45
        ? '0 1px 3px rgba(0, 0, 0, 0.95), 0 0 2px rgba(0, 0, 0, 0.9)'
        : undefined,
    transform: `scale(${scale})`,
    transformOrigin: 'top left',
  };

  if (layout === 'horizontal') {
    const items: Array<{ label: string; value: string; accent?: string }> = [];
    if (m.showActiveGameTitle && snap?.activeGameTitle) {
      items.push({ label: 'GAME', value: snap.activeGameTitle, accent: 'text-white' });
    }
    if (m.showFps) items.push({ label: 'FPS', value: fpsVal, accent: 'text-emerald-400' });
    if (m.showFps1PctLow) items.push({ label: '1%L', value: fpsLowVal, accent: 'text-amber-300' });
    if (m.showFrametime) items.push({ label: 'FT TB', value: frametimeVal, accent: 'text-sky-300' });
    if (gpuParts.length > 0) items.push({ label: 'VGA', value: gpuParts.join(' · '), accent: 'text-rose-400' });
    if (cpuParts.length > 0) items.push({ label: 'CPU', value: cpuParts.join(' · '), accent: 'text-cyan-300' });
    if (monParts.length > 0) items.push({ label: 'MON', value: monParts.join(' · '), accent: 'text-indigo-300' });
    if (m.showTotalWatts) {
      items.push({ label: 'PC', value: snap ? formatWatts(snap.totalWatts) : '--', accent: 'text-yellow-300' });
    }
    if (m.showHourlyCost) {
      items.push({ label: '/H', value: snap ? `${formatVnd(snap.hourlyCostVnd)}/h` : '--', accent: 'text-emerald-300' });
    }
    if (m.showSessionKwh) {
      items.push({ label: 'SES', value: snap ? formatKwh(snap.sessionKwh, 3) : '--', accent: 'text-slate-200' });
    }
    if (m.showSessionCost) {
      items.push({ label: 'SES₫', value: snap ? formatVnd(snap.sessionCostVnd) : '--', accent: 'text-emerald-200' });
    }
    if (m.showTodayKwh) {
      items.push({ label: 'DAY', value: snap ? formatKwh(snap.todayKwh, 3) : '--', accent: 'text-slate-200' });
    }
    if (m.showTodayCost) {
      items.push({ label: 'DAY₫', value: snap ? formatVnd(snap.todayCostVnd) : '--', accent: 'text-amber-200' });
    }

    return (
      <div className="bg-transparent pointer-events-none select-none w-fit h-fit p-0.5">
        <div
          ref={pillRef}
          style={containerStyle}
          className="inline-flex flex-col gap-1 px-3 py-1.5 rounded-lg border text-slate-100 whitespace-nowrap"
        >
          <div className="flex items-center gap-2.5">
            {items.length === 0 ? (
              <span className="text-[11px] font-medium text-slate-400">GameVault Overlay</span>
            ) : (
              items.map((item, idx) => (
                <React.Fragment key={item.label}>
                  {idx > 0 && <span className={`h-3 w-px ${showChrome ? 'bg-white/15' : 'bg-white/25'}`} />}
                  <div className="flex items-baseline gap-1">
                    <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      {item.label}
                    </span>
                    <span className={`text-xs font-mono font-bold tabular-nums ${item.accent || 'text-white'}`}>
                      {item.value}
                    </span>
                  </div>
                </React.Fragment>
              ))
            )}
            {m.showPowerSourceBadge && snap && (
              <>
                <span className={`h-3 w-px ${showChrome ? 'bg-white/15' : 'bg-white/25'}`} />
                <span className="text-[10px] font-mono text-slate-400">
                  {snap.gpuSource}/{snap.cpuSource}/{snap.monitorSource}
                </span>
              </>
            )}
          </div>
          {frametimeChart}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-transparent pointer-events-none select-none w-fit h-fit p-0.5">
      <div
        ref={pillRef}
        style={containerStyle}
        className={`rounded-xl border text-slate-100 ${
          layout === 'detailed' ? 'px-3.5 py-2.5 min-w-[230px]' : 'px-3 py-2 min-w-[196px]'
        }`}
      >
        {!hasAnyMetric && (
          <div className="text-[11px] text-slate-400 font-medium">GameVault Overlay</div>
        )}

        {m.showActiveGameTitle && (
          <div className={`flex items-center justify-between gap-2 pb-1 mb-1 ${showChrome ? 'border-b border-white/10' : ''}`}>
            <span className="text-[11px] font-semibold text-white truncate max-w-[220px]">
              {snap?.activeGameTitle || 'Desktop / Idle'}
            </span>
            {snap?.activeGameId ? (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
            ) : null}
          </div>
        )}

        {hasFpsSection && (
          <div className={`flex items-center justify-between gap-3 pb-1 mb-1 ${showChrome ? 'border-b border-white/10' : ''}`}>
            {m.showFps && (
              <div className="flex items-baseline gap-1">
                <span className="text-[10px] font-semibold text-slate-400 uppercase">FPS</span>
                <span className="text-sm font-mono font-bold tabular-nums text-emerald-400">{fpsVal}</span>
              </div>
            )}
            {m.showFps1PctLow && (
              <div className="flex items-baseline gap-1">
                <span className="text-[10px] font-semibold text-slate-400 uppercase">1%</span>
                <span className="text-xs font-mono font-semibold tabular-nums text-amber-300">{fpsLowVal}</span>
              </div>
            )}
            {m.showFrametime && (
              <div className="flex items-baseline gap-1">
                <span className="text-[10px] font-semibold text-slate-400 uppercase">FT TB</span>
                <span className="text-xs font-mono font-semibold tabular-nums text-sky-300">{frametimeVal}</span>
              </div>
            )}
          </div>
        )}

        {frametimeChart}

        {hasPowerSection && (
          <div className="space-y-0.5 text-xs">
            {gpuParts.length > 0 && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[10px] font-semibold text-rose-300/90 uppercase tracking-wide">
                  {layout === 'detailed' && snap?.gpuName ? `VGA (${snap.gpuName.slice(0, 14)})` : 'VGA'}
                </span>
                <span className="font-mono font-semibold tabular-nums text-slate-100">{gpuParts.join(' · ')}</span>
              </div>
            )}
            {cpuParts.length > 0 && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[10px] font-semibold text-cyan-300/90 uppercase tracking-wide">CPU</span>
                <span className="font-mono font-semibold tabular-nums text-slate-100">{cpuParts.join(' · ')}</span>
              </div>
            )}
            {monParts.length > 0 && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[10px] font-semibold text-indigo-300/90 uppercase tracking-wide">Monitor</span>
                <span className="font-mono font-semibold tabular-nums text-slate-100">{monParts.join(' · ')}</span>
              </div>
            )}
            {(m.showTotalWatts || m.showHourlyCost) && (
              <div className={`flex items-center justify-between gap-4 pt-0.5 mt-0.5 ${showChrome ? 'border-t border-white/10' : ''}`}>
                <span className="text-[10px] font-semibold text-yellow-300 uppercase tracking-wide">
                  {m.showTotalWatts ? 'Total PC' : 'Chi phí/giờ'}
                </span>
                <span className="font-mono font-bold tabular-nums text-yellow-300">
                  {[
                    m.showTotalWatts ? (snap ? formatWatts(snap.totalWatts) : '--') : null,
                    m.showHourlyCost ? (snap ? `${formatVnd(snap.hourlyCostVnd)}/h` : '--') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
          </div>
        )}

        {hasTotalsSection && (
          <div className={`mt-1 pt-1 space-y-0.5 text-[11px] ${showChrome ? 'border-t border-white/10' : ''}`}>
            {(m.showSessionKwh || m.showSessionCost) && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[10px] text-slate-400 uppercase">Phiên</span>
                <span className="font-mono tabular-nums text-emerald-300">
                  {[
                    m.showSessionKwh ? (snap ? formatKwh(snap.sessionKwh, 4) : '--') : null,
                    m.showSessionCost ? (snap ? formatVnd(snap.sessionCostVnd) : '--') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
            {(m.showTodayKwh || m.showTodayCost) && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[10px] text-slate-400 uppercase">Hôm nay</span>
                <span className="font-mono tabular-nums text-amber-200">
                  {[
                    m.showTodayKwh ? (snap ? formatKwh(snap.todayKwh, 3) : '--') : null,
                    m.showTodayCost ? (snap ? formatVnd(snap.todayCostVnd) : '--') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
          </div>
        )}

        {m.showPowerSourceBadge && snap && (
          <div className={`mt-1 pt-1 flex items-center justify-between gap-2 text-[9px] font-mono text-slate-400 ${showChrome ? 'border-t border-white/10' : ''}`}>
            <span>VGA:{snap.gpuSource}</span>
            <span>CPU:{snap.cpuSource}</span>
            <span>MON:{snap.monitorSource}</span>
          </div>
        )}
      </div>
    </div>
  );
};
