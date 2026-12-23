import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  ExternalLink,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
  Server,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import {
  type ServerStatusDailyPoint,
  type ServerOverview,
  type ServerDetails,
  type ServerStorage,
  fetchAdminServerStatus,
} from '../api.ts';

function fmtNum(n: number | null | undefined): string {
  return Number(n || 0).toLocaleString('en-US');
}

function fmtCompact(n: number | null | undefined): string {
  const val = Number(n || 0);
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return String(val);
}

function fmtBytes(bytes: number | null | undefined): string {
  const val = Number(bytes || 0);
  if (val <= 0) return '0 B';
  if (val < 1024) return `${val} B`;
  if (val < 1024 * 1024) return `${(val / 1024).toFixed(1)} KB`;
  if (val < 1024 * 1024 * 1024) return `${(val / (1024 * 1024)).toFixed(2)} MB`;
  return `${(val / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getTone(pct: number): {
  level: 'ok' | 'warn' | 'danger';
  barCls: string;
  textCls: string;
  badgeCls: string;
  label: string;
} {
  if (pct >= 80) {
    return {
      level: 'danger',
      barCls: 'bg-red-500',
      textCls: 'text-red-400',
      badgeCls: 'border-red-500/35 bg-red-500/15 text-red-300',
      label: 'Sắp chạm trần',
    };
  }
  if (pct >= 50) {
    return {
      level: 'warn',
      barCls: 'bg-amber-400',
      textCls: 'text-amber-300',
      badgeCls: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
      label: 'Cần theo dõi',
    };
  }
  return {
    level: 'ok',
    barCls: 'bg-emerald-400',
    textCls: 'text-emerald-400',
    badgeCls: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
    label: 'An toàn',
  };
}

function formatDayLabel(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}`;
}

type ChartMetric = 'rowsRead' | 'rowsWritten' | 'requests';

export const ServerStatusPanel: React.FC = () => {
  const [data, setData] = useState<ServerOverview | null>(null);
  const [details, setDetails] = useState<ServerDetails | null>(null);
  const [storage, setStorage] = useState<ServerStorage | null>(null);
  const [detailLoading, setDetailLoading] = useState<'details' | 'storage' | null>(null);
  const requests = React.useRef<{ live?: AbortController; details?: AbortController }>({});
  const lastOverview = React.useRef(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [chartMetric, setChartMetric] = useState<ChartMetric>('rowsRead');

  const loadStatus = useCallback(async (automatic = false) => {
    if (document.hidden || requests.current.live) return;
    const startedAt = Date.now();
    const controller = new AbortController();
    requests.current.live = controller;
    if (!automatic || !lastOverview.current) setLoading(true);
    try {
      if (automatic && startedAt - lastOverview.current < 60_000) {
        const ping = await fetchAdminServerStatus('ping', controller.signal);
        if (!controller.signal.aborted) setData(prev => prev && ({
          ...prev, checkedAt: ping.checkedAt, health: { ...prev.health, ...ping.health },
        }));
      } else {
        const res = await fetchAdminServerStatus('overview', controller.signal);
        if (controller.signal.aborted) return;
        lastOverview.current = startedAt;
        setData(res);
      }
      if (!controller.signal.aborted) setError(null);
    } catch (err: any) {
      if (!controller.signal.aborted) setError(err?.message || 'Không tải được trạng thái server');
    } finally {
      if (requests.current.live === controller) {
        delete requests.current.live;
        setLoading(false);
      }
    }
  }, []);

  const loadDetails = async (section: 'storage' | 'details') => {
    if (requests.current.details) return;
    const controller = new AbortController();
    requests.current.details = controller;
    setDetailLoading(section);
    try {
      if (section === 'storage') {
        const res = await fetchAdminServerStatus('storage', controller.signal);
        if (!controller.signal.aborted) setStorage(res);
      } else {
        const res = await fetchAdminServerStatus('details', controller.signal);
        if (!controller.signal.aborted) setDetails(res);
      }
    } catch {
      if (!controller.signal.aborted) setError('Không tải được thống kê chi tiết D1.');
    } finally {
      delete requests.current.details;
      setDetailLoading(null);
    }
  };

  useEffect(() => {
    const refresh = () => {
      if (document.hidden) {
        requests.current.live?.abort();
        requests.current.details?.abort();
        return;
      }
      void loadStatus(true);
    };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      requests.current.live?.abort();
      requests.current.details?.abort();
      requests.current = {};
    };
  }, [loadStatus]);

  const quotaAnalysis = useMemo(() => {
    if (!data) return null;
    const { limits, health, cloudflare } = data;
    const d1 = cloudflare.quotaToday?.d1;
    const requests = cloudflare.quotaToday?.workerRequests;

    const totalDbBytes = health.accountStorage?.bytes ?? storage?.health.totalDatabaseSizeBytes ?? health.databaseSizeBytes;
    const maxDbBytes = storage?.health.maxDatabaseSizeBytes ?? health.databaseSizeBytes;

    const readPct = d1 ? (d1.rowsRead / limits.d1RowsReadDaily) * 100 : null;
    const writePct = d1 ? (d1.rowsWritten / limits.d1RowsWrittenDaily) * 100 : null;
    const dbSizePct = (maxDbBytes / limits.d1StoragePerDbBytes) * 100;
    const accountStoragePct = (totalDbBytes / limits.d1StorageAccountBytes) * 100;
    const reqPct = requests != null ? (requests / limits.workerRequestsDaily) * 100 : null;


    const pcts = [readPct, writePct, dbSizePct, accountStoragePct, reqPct].filter(
      (v): v is number => v !== null && Number.isFinite(v)
    );
    const maxPct = pcts.length > 0 ? Math.max(...pcts) : 0;

    return {
      readPct,
      writePct,
      dbSizePct,
      accountStoragePct,
      totalDbBytes,
      maxDbBytes,
      reqPct,

      maxPct,
      overallTone: getTone(maxPct),
    };
  }, [data, storage]);

  const chartConfig = useMemo(() => {
    if (!data) return null;
    const { limits } = data;
    if (chartMetric === 'rowsRead') {
      return {
        title: 'D1 Rows Read theo ngày (7 ngày gần nhất)',
        limit: limits.d1RowsReadDaily,
        limitLabel: '5,000,000 / ngày',
        getValue: (p: ServerStatusDailyPoint) => p.rowsRead,
      };
    }
    if (chartMetric === 'rowsWritten') {
      return {
        title: 'D1 Rows Written theo ngày (7 ngày gần nhất)',
        limit: limits.d1RowsWrittenDaily,
        limitLabel: '100,000 / ngày',
        getValue: (p: ServerStatusDailyPoint) => p.rowsWritten,
      };
    }
    return {
      title: 'Worker Requests theo ngày (7 ngày gần nhất)',
      limit: limits.workerRequestsDaily,
      limitLabel: '100,000 / ngày',
      getValue: (p: ServerStatusDailyPoint) => p.requests,
    };
  }, [data, chartMetric]);

  const totalBlobBytes = storage?.health.totalBlobBytes;

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-[#262b3d] bg-[#121520] py-20 text-[#8e95a5] gap-2.5">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
        <span className="text-xs">Đang kiểm tra sức khỏe Server &amp; hạn mức Cloudflare Free...</span>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-xs text-red-200 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="h-5 w-5 text-red-400 shrink-0" />
          <span>{error}</span>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          className="rounded-lg bg-red-500/20 hover:bg-red-500/30 px-3 py-1.5 font-semibold text-white"
        >
          Thử lại
        </button>
      </div>
    );
  }

  if (!data || !quotaAnalysis) return null;

  const { health, cloudflare, limits } = data;
  const activity24h = details?.activity24h;
  const databases = storage?.databases ?? [];
  const tables = [...(details?.tables ?? []), ...(storage?.tables ?? [])];
  const recent = cloudflare.recent;
  const cpu = cloudflare.worker;
  const maxFreeDbs = limits.d1MaxDatabasesFree ?? 10;
  const account = health.accountStorage;
  const shardCount = health.imageShardCount ?? databases.filter(db => db.role === 'image_shard').length;
  const storageMode = health.storageMode ?? (health.r2Enabled ? 'r2' : shardCount > 0 ? 'd1_sharded' : 'd1_single');
  const cfConfigured = cloudflare.configured;
  const quota = cloudflare.quotaToday;
  const cfError = quota?.d1Error || quota?.workerError || cloudflare.d1Error || cloudflare.workerError;
  const needsCfToken = !cfConfigured || Boolean(cfError);
  const avgRowsPerRead =
    quota?.d1 && quota.d1.readQueries > 0
      ? Math.round(quota.d1.rowsRead / quota.d1.readQueries)
      : 0;

  return (
    <div className="space-y-5">
      {error && (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200">
          Không làm mới được số liệu: {error}. Dữ liệu bên dưới là lần tải trước.
        </div>
      )}
      {/* Top Health & Verdict Banner */}
      <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
              !health.ok
                ? 'border-red-500/35 bg-red-500/15 text-red-400'
                : quotaAnalysis.overallTone.level === 'danger'
                  ? 'border-red-500/35 bg-red-500/15 text-red-400'
                  : quotaAnalysis.overallTone.level === 'warn'
                    ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                    : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-400'
            }`}
          >
            {!health.ok ? (
              <ShieldAlert className="h-5 w-5" />
            ) : quotaAnalysis.overallTone.level === 'ok' ? (
              <CheckCircle2 className="h-5 w-5" />
            ) : (
              <AlertTriangle className="h-5 w-5" />
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-white">
                {!health.ok
                  ? 'Server gặp sự cố kết nối D1'
                  : quotaAnalysis.overallTone.level === 'danger'
                    ? 'Cảnh báo: Sắp chạm trần Cloudflare Free!'
                    : quotaAnalysis.overallTone.level === 'warn'
                      ? 'Lưu ý: Mức sử dụng đang tăng (>50%)'
                      : 'Server ổn định — An toàn trong gói Free'}
              </h2>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Worker Online · Ping {health.pingMs}ms
              </span>
              <span className="rounded-full border border-[#262b3d] bg-[#161a26] px-2.5 py-0.5 text-[11px] text-[#a5adc2]">
                D1 {health.servedByRegion}
                {health.servedByColo ? ` (${health.servedByColo})` : ''}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  storageMode === 'r2'
                    ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                    : storageMode === 'd1_sharded'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-amber-500/25 bg-amber-500/10 text-amber-300'
                }`}
              >
                {storageMode === 'r2'
                  ? 'R2 Images: Bật'
                  : storageMode === 'd1_sharded'
                    ? `D1 Shards: ${shardCount} DB ảnh`
                    : 'D1 đơn (chưa chia shard)'}
              </span>
            </div>

            <p className="mt-1.5 text-xs text-[#8e95a5]">
              Kiểm tra lúc{' '}
              <span className="text-[#c6cde0]">
                {new Date(data.checkedAt).toLocaleString('vi-VN')}
              </span>
              {data.online != null && <> · {data.online} online</>}
              {' • '}Truy vấn trạng thái đọc{' '}
              <span className="text-[#c6cde0] font-semibold">{fmtNum(health.queryRowsRead)}</span> dòng D1
              {health.sqlDurationMs != null ? ` (${health.sqlDurationMs.toFixed(2)}ms ping SQL)` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {cloudflare.tokenSource === 'secret' && (
            <span className="flex items-center gap-1.5 rounded-xl border border-[#262b3d] bg-[#161a26] px-3 py-2 text-xs font-semibold text-[#c6cde0]">
              <KeyRound className="h-3.5 w-3.5 text-amber-400" />
              <span>CF Token (Server Secret ✓)</span>
            </span>
          )}

          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-3.5 py-2 text-xs font-bold text-black disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Đang làm mới...' : 'Làm mới'}</span>
          </button>
        </div>
      </div>

      {/* Read-only Cloudflare secret setup notice */}
      {needsCfToken && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
            <KeyRound className="h-4 w-4" />
            <span>
              {cfConfigured && cfError
                ? `Không đọc được đầy đủ số liệu Cloudflare (${cfError})`
                : 'Chưa cấu hình Cloudflare API Token cho Worker'}
            </span>
          </div>
          <p className="text-xs text-[#b8c0d4] leading-relaxed">
            Cloudflare API Token chỉ được cấu hình phía server, không lưu trên trình duyệt. Tạo 1 API Token{' '}
            <strong>chỉ đọc</strong> với 2 quyền{' '}
            <code className="rounded bg-[#0b0d13] px-1.5 py-0.5 text-amber-200">Account → D1: Read</code> và{' '}
            <code className="rounded bg-[#0b0d13] px-1.5 py-0.5 text-amber-200">
              Account → Account Analytics: Read
            </code>
            , rồi chạy{' '}
            <code className="rounded bg-[#0b0d13] px-1.5 py-0.5 text-emerald-300">
              npx wrangler secret put CF_API_TOKEN
            </code>{' '}
            trong thư mục dự án để áp dụng cho mọi thiết bị Admin.
          </p>
          <a
            href="https://dash.cloudflare.com/profile/api-tokens"
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 text-xs font-semibold text-amber-200"
          >
            <span>Tạo Token trên Cloudflare</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      )}

      {/* 5 Cloudflare Free Tier Quota Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {/* 1. D1 Rows Read */}
        {(() => {
          const d1 = quota?.d1;
          const pct = quotaAnalysis.readPct ?? 0;
          const tone = getTone(pct);
          return (
            <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#8e95a5]">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Database className="h-3.5 w-3.5 text-sky-400" />
                    D1 Rows Read
                  </span>
                  {d1 && (
                    <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${tone.badgeCls}`}>
                      {pct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <div className="mt-2 text-2xl font-extrabold text-white tracking-tight">
                  {d1 ? fmtCompact(d1.rowsRead) : '—'}
                </div>
                <div className="text-[11px] text-[#6f778c]">
                  Giới hạn Free: {fmtNum(limits.d1RowsReadDaily)} / ngày
                </div>
                <div className="mt-1 text-[11px] text-[#c6cde0] tabular-nums">
                  Còn lại: {d1 ? `${fmtNum(Math.max(0, limits.d1RowsReadDaily - d1.rowsRead))} dòng` : 'Chưa có số liệu'}
                </div>
              </div>
              <div className="mt-3">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#090b10] border border-[#222738]">
                  <div
                    className={`h-full transition-all ${d1 ? tone.barCls : 'bg-[#262b3d]'}`}
                    style={{ width: `${d1 ? Math.min(100, Math.max(pct > 0 ? 2 : 0, pct)) : 0}%` }}
                  />
                </div>
                <div className="mt-2 text-[11px] text-[#8e95a5]">
                  {d1 ? (
                    <>
                      {fmtNum(d1.readQueries)} lệnh đọc · TB{' '}
                      <span className={avgRowsPerRead > 500 ? 'text-amber-300 font-semibold' : 'text-[#c6cde0]'}>
                        {fmtNum(avgRowsPerRead)} dòng/lệnh
                      </span>
                    </>
                  ) : (
                    quota?.d1Error || 'Cần API Token để tính % và số còn lại'
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        {/* 2. D1 Rows Written */}
        {(() => {
          const d1 = quota?.d1;
          const pct = quotaAnalysis.writePct ?? 0;
          const tone = getTone(pct);
          return (
            <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#8e95a5]">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Zap className="h-3.5 w-3.5 text-amber-400" />
                    D1 Rows Written
                  </span>
                  {d1 && (
                    <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${tone.badgeCls}`}>
                      {pct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <div className="mt-2 text-2xl font-extrabold text-white tracking-tight">
                  {d1 ? fmtCompact(d1.rowsWritten) : '—'}
                </div>
                <div className="text-[11px] text-[#6f778c]">
                  Giới hạn Free: {fmtNum(limits.d1RowsWrittenDaily)} / ngày
                </div>
                <div className="mt-1 text-[11px] text-[#c6cde0] tabular-nums">
                  Còn lại: {d1 ? `${fmtNum(Math.max(0, limits.d1RowsWrittenDaily - d1.rowsWritten))} dòng` : 'Chưa có số liệu'}
                </div>
              </div>
              <div className="mt-3">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#090b10] border border-[#222738]">
                  <div
                    className={`h-full transition-all ${d1 ? tone.barCls : 'bg-[#262b3d]'}`}
                    style={{ width: `${d1 ? Math.min(100, Math.max(pct > 0 ? 2 : 0, pct)) : 0}%` }}
                  />
                </div>
                <div className="mt-2 text-[11px] text-[#8e95a5]">
                  {d1 ? `${fmtNum(d1.writeQueries)} lệnh ghi (${fmtNum(d1.rowsWritten)} dòng)` : quota?.d1Error || 'Cần API Token để tính % và số còn lại'}
                </div>
              </div>
            </div>
          );
        })()}

        {/* 3. D1 Storage (Always available!) */}
        {(() => {
          const pct = Math.max(quotaAnalysis.dbSizePct, quotaAnalysis.accountStoragePct);
          const tone = getTone(pct);
          const dbCountLabel = account ? `${account.count}/${maxFreeDbs} DB` : (storage ? databases.length + ' DB GameVault' : 'DB chính');
          return (
            <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#8e95a5]">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <HardDrive className="h-3.5 w-3.5 text-emerald-400" />
                    Dung lượng D1
                  </span>
                  <span
                    className={`rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${tone.badgeCls}`}
                    title={`DB GameVault lớn nhất: ${quotaAnalysis.dbSizePct.toFixed(1)}% / 500 MB · ${account ? 'Toàn tài khoản' : 'GameVault'}: ${quotaAnalysis.accountStoragePct.toFixed(1)}% / 5 GB`}
                  >
                    {pct.toFixed(1)}%
                  </span>
                </div>
                <div className="mt-2 text-2xl font-extrabold text-white tracking-tight">
                  {fmtBytes(quotaAnalysis.totalDbBytes)}
                </div>
                <div className="text-[11px] text-[#6f778c]">
                  Tổng {dbCountLabel} · Free 5 GB ({quotaAnalysis.accountStoragePct.toFixed(1)}%)
                </div>
                <div className="mt-1 text-[11px] text-[#c6cde0] tabular-nums">
                  {account ? `Tài khoản còn ${fmtBytes(Math.max(0, limits.d1StorageAccountBytes - account.bytes))}` : 'Chưa có số liệu toàn tài khoản'}
                </div>
              </div>
              <div className="mt-3">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#090b10] border border-[#222738]">
                  <div
                    className={`h-full transition-all ${tone.barCls}`}
                    style={{ width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%` }}
                  />
                </div>
                <div className="mt-2 text-[11px] text-[#8e95a5]">
                  {storage ? 'DB lớn nhất' : 'DB chính'}: <span className="text-[#c6cde0] font-semibold">{fmtBytes(quotaAnalysis.maxDbBytes)}</span> / 500 MB · BLOB: <span className="text-[#c6cde0] font-semibold">{totalBlobBytes == null ? 'Xem chi tiết' : fmtBytes(totalBlobBytes)}</span>
                </div>
              </div>
            </div>
          );
        })()}

        {/* 4. Worker Requests */}
        {(() => {
          const requests = quota?.workerRequests;
          const hasRequests = requests != null;
          const pct = quotaAnalysis.reqPct ?? 0;
          const tone = getTone(pct);
          return (
            <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#8e95a5]">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Server className="h-3.5 w-3.5 text-indigo-400" />
                    Worker Requests
                  </span>
                  {hasRequests && (
                    <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${tone.badgeCls}`}>
                      {pct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <div className="mt-2 text-2xl font-extrabold text-white tracking-tight">
                  {hasRequests ? fmtCompact(requests) : '—'}
                </div>
                <div className="text-[11px] text-[#6f778c]">
                  Giới hạn Free: {fmtNum(limits.workerRequestsDaily)} / ngày
                </div>
                <div className="mt-1 text-[11px] text-[#c6cde0] tabular-nums">
                  Còn lại: {hasRequests ? `${fmtNum(Math.max(0, limits.workerRequestsDaily - requests))} request` : 'Chưa có số liệu'}
                </div>
              </div>
              <div className="mt-3">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#090b10] border border-[#222738]">
                  <div
                    className={`h-full transition-all ${hasRequests ? tone.barCls : 'bg-[#262b3d]'}`}
                    style={{ width: `${hasRequests ? Math.min(100, Math.max(pct > 0 ? 2 : 0, pct)) : 0}%` }}
                  />
                </div>
                <div className="mt-2 text-[11px] text-[#8e95a5]">
                  {hasRequests ? 'Tổng request toàn tài khoản hôm nay' : quota?.workerError || 'Cần API Token để tính % và số còn lại'}
                </div>
              </div>
            </div>
          );
        })()}

        <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[11px] text-[#adb4c6]">
            <span className="flex items-center gap-1.5"><Cpu className="h-3.5 w-3.5 text-purple-400" />CPU Worker</span>
            <span>{recent ? '15 phút' : '24 giờ'}</span>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-white">
            {recent || cpu ? (recent?.p50 ?? cpu?.cpuTimeP50Ms) + ' ms' : '—'}
            <span className="ml-2 text-xs text-[#adb4c6]">P50</span>
          </div>
          <div className="text-xs text-[#c6cde0]">
            P99 <strong className={(recent?.p99 ?? cpu?.cpuTimeP99Ms ?? 0) > limits.workerCpuMs ? 'text-amber-300' : 'text-white'}>
              {recent || cpu ? (recent?.p99 ?? cpu?.cpuTimeP99Ms) + ' ms' : '—'}
            </strong> · Mốc {limits.workerCpuMs} ms/request
          </div>
          <div className="mt-3 text-[11px] text-[#adb4c6]">
            {cpu && <>24 giờ · P99 {cpu.cpuTimeP99Ms} ms · <span className={cpu.errors24h ? 'text-red-300' : 'text-emerald-300'}>{fmtNum(cpu.errors24h)} lỗi Worker</span></>}
            {recent && <div>15 phút · {fmtNum(recent.requests)} request · {recent.errors} lỗi</div>}
          </div>
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-[#8e95a5]">
        Rows Read, Rows Written và Requests tính trên toàn tài khoản từ 00:00 UTC hôm nay.
        Hạn mức đặt lại lúc 00:00 UTC (07:00 Việt Nam). Số còn lại dựa trên thống kê Cloudflare và có thể cập nhật trễ.
      </p>

      <div className="flex flex-wrap items-center gap-3 text-xs text-[#adb4c6]">
        <button type="button" disabled={!!detailLoading}
          onClick={() => storage ? setStorage(null) : void loadDetails('storage')}
          className="rounded-xl border border-[#39435d] bg-[#161a26] px-3 py-2 text-white hover:bg-[#222738]">
          {detailLoading === 'storage' ? 'Đang tải…' : storage ? 'Ẩn dung lượng từng DB' : 'Dung lượng từng DB và ảnh · Lưu 1 giờ'}
        </button>
        {storage && <span>{new Date(storage.checkedAt).toLocaleTimeString('vi-VN')} · {fmtNum(storage.health.queryRowsRead)} dòng đọc</span>}
        <button type="button" disabled={!!detailLoading}
          onClick={() => details ? setDetails(null) : void loadDetails('details')}
          className="rounded-xl border border-[#39435d] bg-[#161a26] px-3 py-2 text-white hover:bg-[#222738]">
          {detailLoading === 'details' ? 'Đang tải…' : details ? 'Ẩn thống kê bảng' : 'Hoạt động 24 giờ và thống kê bảng'}
        </button>
        {details
          ? <span>{new Date(details.checkedAt).toLocaleString('vi-VN')} · {details.cached ? 'Bản lưu' : 'Truy vấn mới'} · {fmtNum(details.health.queryRowsRead)} dòng đọc</span>
          : <span>Chỉ truy vấn khi mở · Lưu 30 phút</span>}
        <span>Ping 30 giây · Analytics 1 phút{data.metricsAt && ' · Lấy lúc ' + new Date(data.metricsAt).toLocaleTimeString('vi-VN')}</span>
      </div>
      {/* Per-D1 Database Breakdown */}
      {databases.length > 0 && (
        <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Database className="h-4 w-4 text-emerald-400" />
                <span>
                  Worker kết nối {databases.length} DB · {shardCount} DB ảnh
                </span>
              </h3>
              <p className="text-[11px] text-[#8e95a5] mt-0.5">
                Mỗi DB tối đa 500 MB. {account
                  ? `Tài khoản dùng ${account.count}/${maxFreeDbs} DB, gồm ${account.count - databases.length} DB chưa kết nối với Worker này. Còn tạo được ${Math.max(0, maxFreeDbs - account.count)} DB.`
                  : 'Chưa xác định được số DB còn trống trên tài khoản.'}
              </p>
            </div>
            <div className="text-xs text-[#c6cde0] shrink-0">
              GameVault dùng <strong className="text-white">{fmtBytes(storage?.health.totalDatabaseSizeBytes ?? health.databaseSizeBytes)}</strong>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {databases.map((db) => {
              const pct = (db.sizeBytes / db.limitBytes) * 100;
              const tone = getTone(pct);
              const remaining = Math.max(0, db.limitBytes - db.sizeBytes);
              const kind = db.binding === 'CHAT_IMAGE_DB' ? 'chat_image' : db.role;
              const writeLabel =
                kind === 'chat_image'
                  ? !db.ok
                    ? 'Lỗi kết nối'
                    : db.activeForWrites
                      ? 'Đang nhận ghi ảnh chat tạm thời (chuyên dụng)'
                      : 'Ảnh chat tạm thời (chuyên dụng)'
                  : kind === 'chat'
                    ? !db.ok
                      ? 'Lỗi kết nối'
                      : db.activeForWrites
                        ? 'Tin nhắn'
                        : 'Tin nhắn (chỉ đọc)'
                    : kind === 'primary'
                      ? db.activeForWrites
                        ? 'Ghi dữ liệu + ảnh'
                        : 'Chỉ dữ liệu + ảnh cũ'
                      : !db.ok
                        ? 'Lỗi kết nối'
                        : db.activeForWrites
                          ? 'Đang nhận ghi ảnh'
                          : 'Đã đầy';
              return (
                <div
                  key={db.binding}
                  className="rounded-xl border border-[#262b3d] bg-[#161a26] p-3.5 flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-white truncate">{db.name}</span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                              kind === 'primary'
                                ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                                : kind === 'chat_image'
                                  ? 'bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/30'
                                  : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                            }`}
                          >
                            {kind === 'primary'
                              ? 'DB Chính'
                              : kind === 'chat_image'
                                ? 'Ảnh Chat'
                                : kind === 'chat'
                                  ? 'Chat'
                                  : `Shard ảnh #${db.shardIndex ?? ''}`}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[#8e95a5]">
                          <code className="rounded bg-[#0b0d13] px-1 py-0.5 text-[#a5adc2]">{db.binding}</code>
                          <span>·</span>
                          <span className={db.activeForWrites ? 'text-emerald-300' : 'text-[#8e95a5]'}>
                            {writeLabel}
                          </span>
                        </div>
                      </div>
                      <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${tone.badgeCls}`}>
                        {pct.toFixed(1)}%
                      </span>
                    </div>

                    <div className="mt-2.5 flex items-baseline justify-between gap-2">
                      <span className="text-base font-extrabold text-white tabular-nums">
                        {fmtBytes(db.sizeBytes)}
                      </span>
                      <span className="text-[11px] text-[#6f778c]">/ {fmtBytes(db.limitBytes)}</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#090b10] border border-[#222738]">
                      <div
                        className={`h-full transition-all ${db.ok ? tone.barCls : 'bg-red-500'}`}
                        style={{ width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#8e95a5] tabular-nums">
                      <span>Còn lại: {fmtBytes(remaining)}</span>
                      {kind !== 'chat' && <span>
                        BLOB: {fmtBytes(db.blobBytes)} ({fmtNum(db.imageCount)} ảnh)
                      </span>}
                    </div>
                    <div className="text-[10px] text-[#6f778c]">
                      Ping {db.pingMs}ms · {db.region}
                      {db.colo ? ` (${db.colo})` : ''}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 7-Day Usage Trend Chart */}
      {cloudflare.daily7d.length > 0 && chartConfig && (
        <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Activity className="h-4 w-4 text-sky-400" />
                <span>{chartConfig.title}</span>
              </h3>
              <p className="text-[11px] text-[#8e95a5] mt-0.5">
                So với trần gói Free ({chartConfig.limitLabel}) • Mốc UTC theo ngày trên Cloudflare
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#262b3d] bg-[#161a26] p-1">
              {(
                [
                  ['rowsRead', 'D1 Rows Read'],
                  ['rowsWritten', 'D1 Rows Written'],
                  ['requests', 'Worker Requests'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setChartMetric(key)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    chartMetric === key
                      ? 'bg-sky-500 text-white'
                      : 'text-[#8e95a5] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-7 gap-2 sm:gap-3 pt-2 items-end">
            {(() => {
              const vals = cloudflare.daily7d.map((p) => chartConfig.getValue(p));
              const peak = Math.max(...vals, 1);
              return cloudflare.daily7d.map((point) => {
                const val = chartConfig.getValue(point);
                const limitPct = (val / chartConfig.limit) * 100;
                const heightPct = val > 0 ? Math.max(8, (val / peak) * 100) : 3;
                const tone = getTone(limitPct);
                return (
                  <div
                    key={point.date}
                    className="flex flex-col items-center gap-1.5 group"
                    title={`${point.date}: ${fmtNum(val)} (${limitPct.toFixed(2)}% hạn mức)`}
                  >
                    <div className="text-[10px] font-bold text-[#c6cde0] tabular-nums">
                      {fmtCompact(val)}
                    </div>
                    <div className="w-full h-32 rounded-xl bg-[#0b0d13] border border-[#222738] p-1.5 flex items-end justify-center">
                      <div
                        className={`w-full max-w-[38px] rounded-lg transition-all ${val > 0 ? tone.barCls : 'bg-[#1d2233]'}`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <div className="text-[11px] font-semibold text-white">{formatDayLabel(point.date)}</div>
                    <div className={`text-[10px] font-semibold ${tone.textCls}`}>
                      {limitPct.toFixed(1)}%
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </div>
      )}

      {/* App 24h Activity + D1 Table Breakdown (Always works without CF token!) */}
      {activity24h && <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: 24h Activity & Tips */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Clock className="h-4 w-4 text-emerald-400" />
              <span>Hoạt động App trong 24h qua</span>
            </h3>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-[#262b3d] bg-[#161a26] p-3">
                <div className="text-[11px] text-[#8e95a5]">Người dùng Online</div>
                <div className="mt-1 text-xl font-bold text-emerald-400">
                  {fmtNum(data.online ?? activity24h.usersOnlineNow)}
                  <span className="text-xs font-normal text-[#8e95a5]"> / {fmtNum(activity24h.usersTotal)}</span>
                </div>
                <div className="text-[10px] text-[#6f778c] mt-0.5">
                  {fmtNum(activity24h.usersActive24h)} user hoạt động 24h
                </div>
              </div>

              <div className="rounded-xl border border-[#262b3d] bg-[#161a26] p-3">
                <div className="text-[11px] text-[#8e95a5]">Game đồng bộ 24h</div>
                <div className="mt-1 text-xl font-bold text-sky-400">
                  {fmtNum(activity24h.libraryUpdated24h)}
                </div>
                <div className="text-[10px] text-[#6f778c] mt-0.5">bản ghi thư viện cập nhật</div>
              </div>

              <div className="rounded-xl border border-[#262b3d] bg-[#161a26] p-3">
                <div className="text-[11px] text-[#8e95a5]">Phiên chơi ghi nhận 24h</div>
                <div className="mt-1 text-xl font-bold text-indigo-300">
                  {fmtNum(activity24h.sessions24h)}
                </div>
                <div className="text-[10px] text-[#6f778c] mt-0.5">phiên từ Desktop App</div>
              </div>

              <div className="rounded-xl border border-[#262b3d] bg-[#161a26] p-3">
                <div className="text-[11px] text-[#8e95a5]">Cộng đồng &amp; Báo lỗi</div>
                <div className="mt-1 text-xl font-bold text-amber-300">
                  {fmtNum(activity24h.posts24h)}
                  <span className="text-xs font-normal text-[#8e95a5]"> bài 24h</span>
                </div>
                <div className="text-[10px] text-[#6f778c] mt-0.5">
                  {fmtNum(activity24h.openBugs)} bug đang chờ xử lý
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#262b3d] bg-[#121520] p-4 space-y-2.5 text-xs text-[#a5adc2]">
            <div className="font-bold text-white">Mốc giới hạn Cloudflare Free cần nhớ</div>
            <ul className="space-y-1.5 list-disc pl-4 leading-relaxed">
              <li>
                <strong className="text-white">D1 Rows Read:</strong> 5,000,000 dòng/ngày (tính theo số dòng quét trong SQLite, không phải số dòng trả về).
              </li>
              <li>
                <strong className="text-white">D1 Rows Written:</strong> 100,000 dòng/ngày — dễ chạm trần nhất nếu sync toàn bộ thư viện liên tục.
              </li>
              <li>
                <strong className="text-white">Dung lượng D1</strong> · Mỗi DB có giới hạn riêng 500 MB. Các DB ảnh đã kết nối nhận tối đa 420 MiB dữ liệu ảnh mỗi DB. Dung lượng dư ở DB khác không tự chuyển sang DB đã đầy.
              </li>
              <li>
                <strong className="text-white">Workers:</strong> 100,000 requests/ngày và tối đa 10 ms CPU mỗi request.
              </li>
            </ul>
          </div>
        </div>

        {/* Right: D1 Tables Breakdown */}
        <div className="lg:col-span-7 rounded-2xl border border-[#262b3d] bg-[#121520] overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#262b3d] bg-[#161a26] px-4 py-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Database className="h-4 w-4 text-amber-400" />
              <span>Chi tiết dữ liệu trong D1 ({tables.length} bảng chính)</span>
            </h3>
            <span className="text-[11px] text-[#8e95a5]">
              DB chính: <strong className="text-white">{fmtBytes(health.databaseSizeBytes)}</strong>
              {quotaAnalysis.totalDbBytes > health.databaseSizeBytes && (
                <> · {account ? 'Toàn tài khoản' : 'GameVault'}: <strong className="text-white">{fmtBytes(quotaAnalysis.totalDbBytes)}</strong></>
              )}
            </span>
          </div>

          <div className="divide-y divide-[#1e2333]">
            {tables.map((t) => (
              <div key={t.name} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[#161a26]/60">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-white">{t.label}</span>
                    <code className="rounded bg-[#0b0d13] px-1.5 py-0.5 text-[10px] text-[#8e95a5]">
                      {t.name}
                    </code>
                  </div>
                  {t.extra && <div className="text-[11px] text-[#6f778c] mt-0.5">{t.extra}</div>}
                </div>

                <div className="flex items-center gap-3 shrink-0 text-right">
                  {t.bytes != null && t.bytes > 0 && (
                    <span className="rounded-md border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                      {fmtBytes(t.bytes)}
                    </span>
                  )}
                  <span className="font-bold text-white tabular-nums min-w-[60px]">
                    {fmtNum(t.rows)} dòng
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>}
    </div>
  );
};
