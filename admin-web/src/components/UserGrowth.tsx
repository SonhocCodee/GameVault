import React, { useMemo, useState } from 'react';
import type { AdminSummary } from '../api';

const periods = [[7, '7 ngày'], [30, '30 ngày'], [90, '90 ngày'], [365, '1 năm'], [0, 'Tất cả']] as const;
const dayMs = 86400000;
const label = (day: string) => day.split('-').reverse().join('/');
const fmt = (n: number) => n.toLocaleString('vi-VN');

function series({ today, growth, usersCount }: AdminSummary, period: number) {
  if (!today || !growth || usersCount == null) return null;
  const byDay = new Map(growth.map(row => [row.day, row]));
  const end = Date.parse(today);
  const days = period || Math.max(1, 1 + (end - Date.parse(growth[0]?.day ?? today)) / dayMs);
  let total = usersCount;
  let added = 0;
  let peak = 1;
  const points = Array.from({ length: days }, (_, i) => {
    const day = new Date(end - i * dayMs).toISOString().slice(0, 10);
    const row = byDay.get(day);
    const point = { day, total, added: row?.added ?? 0, removed: row?.removed ?? 0 };
    total -= point.added - point.removed;
    added += point.added;
    peak = Math.max(peak, point.added);
    return point;
  }).reverse();
  return { points, added, peak, delta: usersCount - total, baseline: total };
}

function dauSeries({ today, dailyActive }: AdminSummary, period: number) {
  if (!today || !dailyActive || dailyActive.length === 0) return null;
  const end = Date.parse(today);
  if (Number.isNaN(end)) return null;
  const byDay = new Map(dailyActive.map(row => [row.day, row.active]));
  const earliest = dailyActive.reduce((min, row) => (row.day < min ? row.day : min), dailyActive[0].day);
  const earliestMs = Date.parse(earliest);
  const first = Number.isNaN(earliestMs) ? end : Math.min(earliestMs, end);
  const start = period ? Math.max(first, end - (period - 1) * dayMs) : first;
  const days = Math.max(1, Math.round((end - start) / dayMs) + 1);
  const points = Array.from({ length: days }, (_, i) => {
    const day = new Date(start + i * dayMs).toISOString().slice(0, 10);
    return { day, active: byDay.get(day) ?? 0 };
  });
  const todayActive = points[points.length - 1].active;
  const totalActive = points.reduce((sum, p) => sum + p.active, 0);
  const avgActive = Math.round((totalActive / points.length) * 10) / 10;
  let peakPoint = points[0];
  for (const p of points) if (p.active > peakPoint.active) peakPoint = p;
  return {
    points,
    todayActive,
    avgActive,
    peak: peakPoint.active,
    peakDay: peakPoint.day,
    min: 0,
    max: Math.max(peakPoint.active, 1),
  };
}

export function UserGrowth({ summary }: { summary: AdminSummary }) {
  const [mode, setMode] = useState<'growth' | 'dau'>('growth');
  const [period, setPeriod] = useState(7);
  const [cursor, setCursor] = useState<number>();
  const data = useMemo(() => series(summary, period), [summary, period]);
  const dau = useMemo(() => dauSeries(summary, period), [summary, period]);
  const periodTitle = periods.find(([n]) => n === period)?.[1] ?? '';
  const last = mode === 'dau' ? (dau?.points.length ?? 1) - 1 : (data?.points.length ?? 1) - 1;
  const index = Math.min(cursor ?? last, last);
  const x = (i: number, count: number) => (i + 0.5) * 1000 / count;

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="font-semibold text-base text-white">
          {mode === 'growth' ? 'Tăng trưởng người dùng' : 'Người dùng hoạt động theo ngày'}
        </h2>
        {mode === 'dau' && (
          <p className="mt-0.5 text-xs text-slate-400">
            Mỗi tài khoản chỉ tính một lần mỗi ngày (UTC+7), kể cả khi dùng nhiều máy.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex flex-wrap gap-1 rounded-lg bg-black/20 p-0.5" role="group" aria-label="Chế độ biểu đồ">
          {([['growth', 'Tăng trưởng'], ['dau', 'Hoạt động ngày']] as const).map(([value, title]) => (
            <button key={value} type="button" aria-pressed={mode === value}
              onClick={() => { setMode(value); setCursor(undefined); }}
              className={'rounded-md px-2 py-1.5 ' + (mode === value ? 'bg-indigo-500 text-white' : 'hover:bg-white/10')}>
              {title}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          {periods.map(([n, title]) => (
            <button key={n} type="button" aria-pressed={period === n}
              onClick={() => { setPeriod(n); setCursor(undefined); }}
              className={'rounded-lg px-2 py-1.5 ' + (period === n ? 'bg-indigo-500 text-white' : 'hover:bg-white/10')}>
              {title}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  if (mode === 'dau') {
    if (!dau) {
      return (
        <section className="rounded-2xl border border-[#30374d] bg-gradient-to-br from-[#1b2340] via-[#141929] to-[#101622] p-4 sm:p-5 text-sm text-slate-300 tabular-nums">
          {header}
          <p role="status" className="py-8 text-center text-slate-400">
            Chưa tải được dữ liệu người dùng hoạt động theo ngày.
          </p>
        </section>
      );
    }
    const { points, todayActive, avgActive, peak, peakDay, min, max } = dau;
    const count = points.length;
    const lastIndex = count - 1;
    const current = points[index];
    const y = (value: number) => 108 - 100 * (value - min) / (max - min);
    const line = points.map((p, i) => x(i, count) + ',' + y(p.active)).join(' ');
    const ticks = [...new Set(Array.from({ length: 5 }, (_, i) => Math.round(lastIndex * i / 4)))];
    const gridLines = [8, 33, 58, 83, 108];
    return (
      <section className="rounded-2xl border border-[#30374d] bg-gradient-to-br from-[#1b2340] via-[#141929] to-[#101622] p-4 sm:p-5 text-sm text-slate-300 tabular-nums">
        {header}
        <div className="grid grid-cols-2 gap-4 py-5 sm:grid-cols-3">
          <div>
            <p className="text-sky-200">Hôm nay</p>
            <strong className="text-4xl text-white">{fmt(todayActive)}</strong>
            <p className="mt-1 text-xs text-slate-400">tài khoản hoạt động</p>
          </div>
          <div>
            <p>Trung bình ngày</p>
            <strong className="text-3xl text-emerald-300 sm:text-4xl">
              {avgActive.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}
            </strong>
            <p className="mt-1 text-xs text-slate-300">{periodTitle}</p>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <p>Đỉnh hoạt động</p>
            <strong className="text-xl text-amber-300 sm:text-4xl">{fmt(peak)}</strong>
            <p className="mt-1 text-xs text-slate-300">{label(peakDay)}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-black/20 px-3 py-2 text-sm">
          <span>{label(current.day)}</span>
          <span className="text-emerald-300">▮ Hoạt động {fmt(current.active)}</span>
          <span className="text-xs text-slate-400">Dữ liệu cũ được khôi phục từ lịch sử sử dụng máy và phiên chơi, có thể chưa đầy đủ.</span>
        </div>
        <div className="mt-3 flex gap-2 text-xs text-slate-400">
          <div className="relative w-9 text-right">
            {[[max, 8], [0, 108]].map(([value, top]) =>
              <span key={top} className="absolute right-0 -translate-y-1/2" style={{ top }}>{fmt(value)}</span>)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative focus-within:ring-1 focus-within:ring-indigo-400">
              <svg aria-hidden="true" viewBox="0 0 1000 180" preserveAspectRatio="none" className="w-full h-[180px]">
                {gridLines.map(v => <path key={v} d={'M0 ' + v + ' H1000'} stroke="#30374d" />)}
                <defs>
                  <linearGradient id="dauFill" x2="0%" y2="100%">
                    <stop stopColor="#34d399" stopOpacity=".45" />
                    <stop offset="100%" stopColor="#34d399" stopOpacity=".03" />
                  </linearGradient>
                </defs>
                <polygon points={x(0, count) + ',108 ' + line + ' ' + x(lastIndex, count) + ',108'} fill="url(#dauFill)" />
                <polyline points={line} stroke="#34d399" fill="none" strokeWidth="3" vectorEffect="non-scaling-stroke" />
              </svg>
              <div className="absolute inset-y-0 border-l border-white/30" style={{ left: x(index, count) / 10 + '%' }}>
                <span className="absolute -left-[5px] size-[9px] rounded-full bg-emerald-200" style={{ top: y(current.active) - 4 }} />
              </div>
              {count <= 7 && points.map((point, i) => (
                <div key={point.day} className="absolute bottom-0 -translate-x-1/2 text-center font-semibold" style={{ left: x(i, count) / 10 + '%' }}>
                  <span className="absolute left-0 -translate-x-1/2 rounded bg-[#202943] px-1 text-emerald-100" style={{ bottom: 182 - y(point.active) + (y(point.active) < 22 ? -26 : 5) }}>{fmt(point.active)}</span>
                </div>
              ))}
              <input type="range" min={0} max={lastIndex} value={index} aria-label="Ngày thống kê hoạt động"
                aria-valuetext={label(current.day) + ', hoạt động ' + current.active}
                className="absolute inset-0 size-full cursor-crosshair opacity-0"
                onChange={event => setCursor(Number(event.target.value))}
                onPointerMove={event => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  setCursor(Math.max(0, Math.floor((event.clientX - rect.left) / rect.width * count)));
                }}
                onPointerLeave={event => { if (event.pointerType === 'mouse') setCursor(undefined); }} />
            </div>
            <div className="relative mt-2 h-5">
              {(lastIndex === 6 ? points.map((_, i) => i) : ticks).map(i => (
                <span key={i} className="absolute -translate-x-1/2 whitespace-nowrap"
                  style={{ left: Math.max(6, Math.min(94, x(i, count) / 10)) + '%' }}>
                  {label(points[i].day).slice(0, 5)}
                </span>
              ))}
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="rounded-2xl border border-[#30374d] bg-gradient-to-br from-[#1b2340] via-[#141929] to-[#101622] p-4 sm:p-5 text-sm text-slate-300 tabular-nums">
        {header}
        <p role="status" className="py-8 text-center text-slate-400">Chưa tải được dữ liệu tăng trưởng người dùng.</p>
      </section>
    );
  }
  const { points, added, peak, delta, baseline } = data;
  const count = points.length;
  const lastIndex = count - 1;
  const current = points[index];
  const totals = points.map(p => p.total);
  const min = Math.min(...totals);
  const max = Math.max(...totals, min + 1);
  const y = (value: number) => 108 - 100 * (value - min) / (max - min);
  const line = points.map((p, i) => x(i, count) + ',' + y(p.total)).join(' ');
  const first = points.find(p => p.total > 0);
  const base = baseline || first?.total || 0;
  const diff = points[lastIndex].total - base;
  const comparable = base > 0 && (baseline > 0 || first !== points[lastIndex]);
  const percent = (diff / (base || 1)).toLocaleString('vi-VN', {
    style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero',
  });
  const ticks = [...new Set(Array.from({ length: 5 }, (_, i) => Math.round(lastIndex * i / 4)))];
  return (
    <section className="rounded-2xl border border-[#30374d] bg-gradient-to-br from-[#1b2340] via-[#141929] to-[#101622] p-4 sm:p-5 text-sm text-slate-300 tabular-nums">
      {header}
      <div className="grid grid-cols-2 gap-4 py-5 sm:grid-cols-3">
        <div>
          <p className="text-indigo-200">Tổng tài khoản</p>
          <strong className="text-4xl text-white">{fmt(points[lastIndex].total)}</strong>
        </div>
        <div>
          <p>Tăng trưởng</p>
          <strong className={'text-3xl sm:text-4xl ' + (!comparable || diff === 0 ? 'text-white' : diff > 0 ? 'text-emerald-300' : 'text-rose-300')}>
            {comparable ? (diff > 0 ? '↗ ' : diff < 0 ? '↘ ' : '') + percent : '—'}
          </strong>
          <p className="mt-1 text-xs text-slate-300">{comparable
            ? fmt(base) + ' → ' + fmt(points[lastIndex].total) + (baseline ? ' · so với đầu kỳ' : ' · từ cuối ' + label(first!.day))
            : 'Chưa đủ dữ liệu so sánh'}</p>
        </div>
        <div className="col-span-2 flex items-center gap-2 sm:col-span-1 sm:block">
          <p>Đăng ký mới</p>
          <strong className="text-xl sm:text-4xl text-emerald-300">{fmt(added)}</strong>
          <p className="text-xs sm:mt-1">Thay đổi ròng {delta > 0 ? '+' : ''}{fmt(delta)}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 rounded-lg bg-black/20 px-3 py-2 text-sm">
        <span>{label(current.day)}</span>
        <span className="text-indigo-300">━ Tổng {fmt(current.total)}</span>
        <span className="text-emerald-300">▮ Mới {fmt(current.added)}</span>
        <span>Đã xóa {fmt(current.removed)}</span>
      </div>
      <div className="mt-3 flex gap-2 text-xs text-slate-400">
        <div className="relative w-9 text-right">
          {[[max, 8], [min, 108], [peak, 130], [0, 174]].map(([value, top]) =>
            <span key={top} className="absolute right-0 -translate-y-1/2" style={{ top }}>{fmt(value)}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative focus-within:ring-1 focus-within:ring-indigo-400">
            <svg aria-hidden="true" viewBox="0 0 1000 180" preserveAspectRatio="none" className="w-full h-[180px]">
              {[8,58,108,130,174].map(v => <path key={v} d={'M0 ' + v + ' H1000'} stroke="#30374d" />)}
              <defs>
                <linearGradient id="growthFill" x2="0%" y2="100%">
                  <stop stopColor="#818cf8" stopOpacity=".45" />
                  <stop offset="100%" stopColor="#818cf8" stopOpacity=".03" />
                </linearGradient>
              </defs>
              <polygon points={x(0, count) + ',108 ' + line + ' ' + x(lastIndex, count) + ',108'} fill="url(#growthFill)" />
              <polyline points={line} stroke="#a5b4fc" fill="none" strokeWidth="3" vectorEffect="non-scaling-stroke" />
              {points.map((p, i) => p.added > 0 && (
                <path key={p.day} d={'M' + x(i, count) + ' 174 v-' + (44 * p.added / peak)}
                  stroke="#34d399" strokeWidth={Math.min(48, 700 / points.length)} />
              ))}
            </svg>
            <div className="absolute inset-y-0 border-l border-white/30" style={{ left: x(index, count) / 10 + '%' }}>
              <span className="absolute -left-[5px] size-[9px] rounded-full bg-indigo-200" style={{ top: y(current.total) - 4 }} />
            </div>
            {points.length <= 7 && points.map((point, i) => (
              <div key={point.day} className="absolute bottom-0 -translate-x-1/2 text-center font-semibold" style={{ left: x(i, count) / 10 + '%' }}>
                <span className="absolute left-0 -translate-x-1/2 rounded bg-[#202943] px-1 text-indigo-100" style={{ bottom: 182 - y(point.total) + (y(point.total) < 22 ? -26 : 5) }}>{fmt(point.total)}</span>
                <span className="absolute left-0 -translate-x-1/2 text-emerald-200" style={{ bottom: 6 + 44 * point.added / peak }}>{fmt(point.added)}</span>
              </div>
            ))}
            <input type="range" min={0} max={lastIndex} value={index} aria-label="Ngày thống kê"
              aria-valuetext={label(current.day) + ', tổng ' + current.total + ', mới ' + current.added + ', xóa ' + current.removed}
              className="absolute inset-0 size-full cursor-crosshair opacity-0"
              onChange={event => setCursor(Number(event.target.value))}
              onPointerMove={event => {
                const rect = event.currentTarget.getBoundingClientRect();
                setCursor(Math.max(0, Math.floor((event.clientX - rect.left) / rect.width * points.length)));
              }}
              onPointerLeave={event => { if (event.pointerType === 'mouse') setCursor(undefined); }} />
          </div>
          <div className="relative mt-2 h-5">
            {(lastIndex === 6 ? points.map((_, i) => i) : ticks).map(i => (
              <span key={i} className="absolute -translate-x-1/2 whitespace-nowrap"
                style={{ left: Math.max(6, Math.min(94, x(i, count) / 10)) + '%' }}>
                {label(points[i].day).slice(0, 5)}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
