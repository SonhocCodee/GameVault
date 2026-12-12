import { useEffect, useState } from 'react';
import { ChevronDown, Cpu, ExternalLink, Gpu, RefreshCw } from 'lucide-react';
import {
  GPU_POWER_PROFILES,
  lookupCpuPowerSpec,
  lookupGpuPowerProfile,
  type PowerHardwareInventory,
} from '../../../shared/hardware-power-specs.ts';

export interface PowerComponentRow {
  id: string;
  label: string;
  dotClass: string;
  liveWatts: string | null;
  sourceLabel: string | null;
  energy: string | null;
  cost: string | null;
  percent: number;
}

const POWER_METRIC_NAMES = {
  typicalBoard: 'TBP điển hình',
  board: 'Công suất toàn card (TBP)',
  base: 'Công suất cơ bản',
  turbo: 'Turbo tối đa',
  tdp: 'TDP mặc định',
} as const;

function SourceLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        const openExternal = window.electronAPI?.openExternalUrl;
        if (openExternal) {
          event.preventDefault();
          void openExternal(href).catch(() => {});
        }
      }}
      className="inline-flex w-fit items-center gap-1 rounded text-xs font-semibold text-emerald-400 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 [[data-gamevault-theme='theme-retro']_&]:text-emerald-700"
    >
      {label}
      <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  );
}

function ManufacturerSpec({ spec }: { spec: ReturnType<typeof lookupCpuPowerSpec> }) {
  if (!spec) return <p className="text-xs text-amd-muted">Chưa có thông số hãng đã đối chiếu</p>;

  return (
    <div className="space-y-1.5">
      {spec.metrics.length > 0 ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-1.5">
          {spec.metrics.map((metric) => (
            <div key={metric.kind} className="flex flex-wrap items-baseline gap-x-2">
              <dt className="text-xs text-amd-muted">{POWER_METRIC_NAMES[metric.kind]}</dt>
              <dd className="font-mono text-sm font-bold tabular-nums text-amd-text">{metric.watts} W</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-xs text-amd-muted">Chưa thấy TBP trên trang hãng</p>
      )}
      <SourceLink href={spec.source} label="Trang hãng" />
    </div>
  );
}

function GpuPowerSpec({ profile }: { profile: ReturnType<typeof lookupGpuPowerProfile> }) {
  return (
    <div className="space-y-2">
      <ManufacturerSpec spec={profile?.manufacturer} />
      {profile?.benchmark && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-amd-muted">
          <span>Đo độc lập</span>
          <strong className="font-mono text-sm tabular-nums text-amd-text">{profile.benchmark.watts} W</strong>
          <span>{profile.benchmark.workload}</span>
          <SourceLink href={profile.benchmark.source} label="Bài đo" />
        </div>
      )}
    </div>
  );
}

export function PowerComponentsView({
  rows,
  period,
  refreshVersion,
}: {
  rows: PowerComponentRow[];
  period: string;
  refreshVersion: number;
}) {
  const [inventory, setInventory] = useState<PowerHardwareInventory | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retryVersion, setRetryVersion] = useState(0);

  useEffect(() => {
    let active = true;
    setStatus('loading');
    const request = window.electronAPI?.getPowerHardwareInventory?.();
    if (!request) {
      setStatus('error');
      return;
    }
    void request.then((hardware) => {
      if (!active) return;
      setInventory(hardware);
      setStatus('ready');
    }, () => {
      if (active) setStatus('error');
    });
    return () => { active = false; };
  }, [refreshVersion, retryVersion]);

  return (
    <div className="space-y-5">
      <section aria-labelledby="power-component-totals" className="rounded-2xl border border-amd-border bg-amd-card">
        <header className="px-4 py-3.5 sm:px-5">
          <h2 id="power-component-totals" className="text-sm font-bold text-amd-text">Điện năng theo linh kiện</h2>
          <p className="mt-1 text-xs text-amd-muted">{period} · Lịch sử theo nhóm gồm số đo và ước tính, kể cả khi đổi linh kiện.</p>
        </header>
        <table className="w-full table-fixed border-t border-amd-border text-left text-xs">
          <thead className="bg-amd-dark/45 text-amd-muted">
            <tr>
              <th scope="col" className="w-[34%] py-2.5 pl-4 pr-1.5 font-semibold sm:pl-5">Linh kiện</th>
              <th scope="col" className="w-[24%] px-1.5 py-2.5 text-right font-semibold">Hiện tại</th>
              <th scope="col" className="w-[22%] px-1.5 py-2.5 text-right font-semibold">Tiêu thụ</th>
              <th scope="col" className="whitespace-nowrap py-2.5 pl-1.5 pr-3 text-right font-semibold sm:pr-5">Tiền điện</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-amd-border/70 text-amd-text">
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row" className="py-3 pl-4 pr-1.5 align-top font-semibold sm:pl-5">
                  <span className="flex items-start gap-1.5 sm:gap-2">
                    <span className={`mt-1 size-2 shrink-0 rounded-full ${row.dotClass}`} aria-hidden="true" />
                    <span>{row.label}</span>
                  </span>
                </th>
                <td className="px-1.5 py-3 text-right align-top">
                  <span className="whitespace-nowrap font-mono font-semibold tabular-nums">{row.liveWatts ?? '—'}</span>
                  <span className="mt-0.5 block text-[11px] text-amd-muted">{row.sourceLabel ?? 'Chưa có số đo'}</span>
                </td>
                <td className="px-1.5 py-3 text-right align-top">
                  <span className="font-mono font-semibold tabular-nums">{row.energy ?? '—'}</span>
                  {row.energy && <span className="mt-0.5 block font-mono text-[11px] tabular-nums text-amd-muted">{row.percent.toFixed(1)}%</span>}
                </td>
                <td className="py-3 pl-1.5 pr-3 text-right align-top font-mono font-semibold tabular-nums sm:pr-5">{row.cost ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="power-hardware-inventory" className="overflow-hidden rounded-2xl border border-amd-border bg-amd-card">
        <header className="border-b border-amd-border px-4 py-3.5 sm:px-5">
          <h2 id="power-hardware-inventory" className="text-sm font-bold text-amd-text">Linh kiện đang lắp</h2>
          <p className="mt-1 text-xs text-amd-muted">Thông số theo đúng mã linh kiện, dùng để tham khảo.</p>
        </header>

        {status === 'loading' ? (
          <p role="status" className="px-4 py-5 text-xs text-amd-muted sm:px-5">Đang đọc thông tin phần cứng…</p>
        ) : status === 'error' ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
            <p role="status" className="text-xs text-amd-muted">Chưa đọc được thông tin phần cứng từ Windows.</p>
            <button type="button" onClick={() => setRetryVersion((value) => value + 1)} className="inline-flex items-center gap-1.5 rounded-lg border border-amd-border px-2.5 py-1.5 text-xs font-semibold text-amd-text hover:bg-amd-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
              <RefreshCw className="size-3" aria-hidden="true" />
              Đọc lại
            </button>
          </div>
        ) : inventory && (inventory.cpus.length > 0 || inventory.gpus.length > 0) ? (
          <ul className="divide-y divide-amd-border/70">
            {inventory.cpus.map((name, index) => (
              <li key={`${name}-${index}`} className="grid gap-2 px-4 py-3.5 sm:grid-cols-2 sm:gap-4 sm:px-5">
                <div className="flex min-w-0 items-start gap-2.5">
                  <Cpu className="mt-0.5 size-4 shrink-0 text-amd-muted" aria-hidden="true" />
                  <span className="break-words text-sm font-semibold text-amd-text">{name}</span>
                </div>
                <ManufacturerSpec spec={lookupCpuPowerSpec(name)} />
              </li>
            ))}
            {inventory.gpus.map((gpu, index) => {
              const profile = lookupGpuPowerProfile(gpu.pciId);
              return (
                <li key={`${gpu.pciId ?? gpu.name}-${index}`} className="grid gap-2 px-4 py-3.5 sm:grid-cols-2 sm:gap-4 sm:px-5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <Gpu className="mt-0.5 size-4 shrink-0 text-amd-muted" aria-hidden="true" />
                    <div className="min-w-0 space-y-1">
                      <p className="break-words text-sm font-semibold text-amd-text">{profile?.name ?? gpu.name}</p>
                      {profile?.sku && <p className="font-mono text-xs text-amd-muted">{profile.sku}</p>}
                      <p className="break-all font-mono text-[11px] text-amd-muted">{gpu.pciId ?? 'Chưa đọc được mã PCI'}</p>
                    </div>
                  </div>
                  <GpuPowerSpec profile={profile} />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-4 py-5 text-xs text-amd-muted sm:px-5">Chưa nhận diện được CPU hoặc GPU.</p>
        )}

        <details className="group border-t border-amd-border bg-amd-dark/30">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-xs font-semibold text-amd-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 sm:px-5 [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-3.5 text-amd-muted group-open:rotate-180" aria-hidden="true" />
            Đối chiếu các bản RX 7800 XT
          </summary>
          <ul className="divide-y divide-amd-border/70 border-t border-amd-border/70">
            {GPU_POWER_PROFILES.map((profile) => (
              <li key={profile.pciId} className="grid gap-2 px-4 py-3 sm:grid-cols-2 sm:gap-4 sm:px-5">
                <div>
                  <p className="text-xs font-semibold text-amd-text">{profile.name}</p>
                  {profile.sku && <p className="mt-1 font-mono text-[11px] text-amd-muted">{profile.sku}</p>}
                </div>
                <GpuPowerSpec profile={profile} />
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}
