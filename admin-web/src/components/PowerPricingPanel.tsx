import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Monitor,
  RefreshCw,
  Save,
  Search,
  Zap,
} from 'lucide-react';
import {
  type AdminMonitorCacheItem,
  type AdminPowerPricingConfig,
  fetchAdminMonitors,
  fetchAdminPowerPricing,
  refreshAdminPowerPricing,
  updateAdminMonitor,
  updateAdminPowerPricing,
} from '../api.ts';

const SOURCE_BADGES: Record<AdminMonitorCacheItem['source'], { label: string; cls: string }> = {
  admin: { label: 'Admin', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  preset: { label: 'Preset', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  heuristic: { label: 'Heuristic', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  community: { label: 'Community', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/30' },
};

export const PowerPricingPanel: React.FC = () => {
  const [pricing, setPricing] = useState<AdminPowerPricingConfig | null>(null);
  const [rateInput, setRateInput] = useState<string>('3000');
  const [sourceLabel, setSourceLabel] = useState<string>('EVN Default (Mặc định hệ thống)');
  const [sourceUrl, setSourceUrl] = useState<string>('');
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState<boolean>(false);

  const [monitors, setMonitors] = useState<AdminMonitorCacheItem[]>([]);
  const [monitorsTotal, setMonitorsTotal] = useState<number>(0);
  const [monitorQuery, setMonitorQuery] = useState<string>('');
  const [monitorOffset, setMonitorOffset] = useState<number>(0);
  const [wattsEdits, setWattsEdits] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState<boolean>(false);
  const [savingPricing, setSavingPricing] = useState<boolean>(false);
  const [refreshingTariff, setRefreshingTariff] = useState<boolean>(false);
  const [savingMonitorKey, setSavingMonitorKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const pageSize = 50;

  const applyPricingState = (next: AdminPowerPricingConfig) => {
    setPricing(next);
    setRateInput(String(next.defaultRateVndPerKwh));
    setSourceLabel(next.sourceLabel || '');
    setSourceUrl(next.sourceUrl || '');
    setAutoRefreshEnabled(Boolean(next.autoRefreshEnabled));
  };

  const loadAll = useCallback(async (q = monitorQuery, offset = monitorOffset) => {
    setLoading(true);
    try {
      const [pricingRes, monitorsRes] = await Promise.all([
        fetchAdminPowerPricing(),
        fetchAdminMonitors({ query: q.trim() || undefined, limit: pageSize, offset }),
      ]);
      applyPricingState(pricingRes.pricing);
      setMonitors(monitorsRes.monitors || []);
      setMonitorsTotal(monitorsRes.total || 0);
      setWattsEdits((prev) => {
        const next: Record<string, string> = { ...prev };
        for (const m of monitorsRes.monitors || []) {
          next[m.monitorKey] = String(m.ratedWatts);
        }
        return next;
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Không tải được dữ liệu giá điện & màn hình' });
    } finally {
      setLoading(false);
    }
  }, [monitorQuery, monitorOffset]);

  useEffect(() => {
    void loadAll(monitorQuery, monitorOffset);
  }, [loadAll, monitorQuery, monitorOffset]);

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedRate = Number(rateInput);
    if (!Number.isFinite(parsedRate) || parsedRate < 100 || parsedRate > 50000) {
      setBanner({ type: 'err', text: 'Giá điện phải nằm trong khoảng 100 - 50.000 VND/kWh.' });
      return;
    }

    setSavingPricing(true);
    setBanner(null);
    try {
      const res = await updateAdminPowerPricing({
        defaultRateVndPerKwh: Math.round(parsedRate),
        sourceLabel: sourceLabel.trim() || 'EVN Default (Mặc định hệ thống)',
        sourceUrl: sourceUrl.trim() ? sourceUrl.trim() : null,
        autoRefreshEnabled,
      });
      applyPricingState(res.pricing);
      setBanner({
        type: 'ok',
        text: `Đã lưu giá điện mặc định ${res.pricing.defaultRateVndPerKwh.toLocaleString('vi-VN')} đ/kWh và xóa Edge Cache.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Lưu cấu hình giá điện thất bại.' });
    } finally {
      setSavingPricing(false);
    }
  };

  const handleRefreshTariff = async () => {
    setRefreshingTariff(true);
    setBanner(null);
    try {
      const res = await refreshAdminPowerPricing();
      applyPricingState(res.pricing);
      if (res.refreshed) {
        setBanner({
          type: 'ok',
          text: `Đã làm mới biểu giá từ URL nguồn: ${res.pricing.defaultRateVndPerKwh.toLocaleString('vi-VN')} đ/kWh.`,
        });
      } else {
        setBanner({
          type: 'err',
          text: 'Không lấy được biểu giá mới từ sourceUrl (đã giữ nguyên giá dự phòng hiện tại).',
        });
      }
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Lỗi khi làm mới biểu giá.' });
    } finally {
      setRefreshingTariff(false);
    }
  };

  const handleSaveMonitor = async (m: AdminMonitorCacheItem) => {
    const raw = wattsEdits[m.monitorKey];
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 3 || parsed > 500) {
      setBanner({ type: 'err', text: `Công suất màn hình ${m.monitorKey} phải từ 3 đến 500 W.` });
      return;
    }

    setSavingMonitorKey(m.monitorKey);
    setBanner(null);
    try {
      const res = await updateAdminMonitor(m.monitorKey, {
        ratedWatts: Math.round(parsed * 10) / 10,
      });
      if (res.monitor) {
        setMonitors((prev) =>
          prev.map((row) => (row.monitorKey === m.monitorKey ? res.monitor! : row))
        );
        setWattsEdits((prev) => ({
          ...prev,
          [m.monitorKey]: String(res.monitor!.ratedWatts),
        }));
      }
      setBanner({
        type: 'ok',
        text: `Đã cập nhật công suất chuẩn cho ${m.monitorKey} (${Math.round(parsed * 10) / 10} W) và xóa Edge Cache.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || `Không cập nhật được ${m.monitorKey}.` });
    } finally {
      setSavingMonitorKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {banner && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs ${
            banner.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-300'
          }`}
        >
          {banner.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Server Electricity Pricing Config */}
      <section className="rounded-2xl border border-[#262b3d] bg-[#121520] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262b3d] pb-3">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-400" />
            <div>
              <h2 className="text-sm font-bold text-white">Giá điện mặc định toàn hệ thống (VND/kWh)</h2>
              <p className="text-[11px] text-[#8e95a5]">
                Lưu tại Cloudflare D1 (app_config) và phân phối qua Edge Cache 5 phút cho Desktop client.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefreshTariff}
              disabled={refreshingTariff || !sourceUrl.trim()}
              className="flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
              title="Fetch lại biểu giá từ sourceUrl HTTPS đã cấu hình"
            >
              {refreshingTariff ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              <span>Làm mới biểu giá</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSavePricing} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#c6cde0]">
              Đơn giá mặc định (VND / kWh) *
            </label>
            <input
              type="number"
              min={100}
              max={50000}
              step={1}
              required
              value={rateInput}
              onChange={(e) => setRateInput(e.target.value)}
              className="w-full rounded-lg border border-[#262b3d] bg-[#0b0d13] px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
            />
            <span className="mt-1 block text-[10px] text-[#6f778c]">Giới hạn hợp lệ: 100 – 50.000 VND/kWh</span>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#c6cde0]">
              Nhãn nguồn biểu giá (Source Label)
            </label>
            <input
              type="text"
              maxLength={120}
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
              placeholder="EVN Default (Mặc định hệ thống)"
              className="w-full rounded-lg border border-[#262b3d] bg-[#0b0d13] px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#c6cde0]">
              URL tự động lấy biểu giá (tùy chọn, chỉ HTTPS công khai)
            </label>
            <input
              type="url"
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              placeholder="https://example.com/evn-tariff.json"
              className="w-full rounded-lg border border-[#262b3d] bg-[#0b0d13] px-3 py-2 text-xs text-white font-mono outline-none focus:border-amber-400"
            />
          </div>

          <div className="flex flex-col justify-between gap-2">
            <label className="flex items-center gap-2.5 cursor-pointer pt-5">
              <input
                type="checkbox"
                checked={autoRefreshEnabled}
                onChange={(e) => setAutoRefreshEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-[#262b3d] bg-[#0b0d13] accent-amber-500"
              />
              <span className="text-xs font-medium text-[#e2e8f0]">
                Tự động làm mới mỗi 24 giờ (Cron 02:00 UTC)
              </span>
            </label>
            {pricing && (
              <div className="text-[11px] text-[#8e95a5]">
                Cập nhật lần cuối:{' '}
                <span className="text-white">{pricing.updatedAt || 'Mặc định'}</span>
                {pricing.lastRefreshedAt ? ` • Đồng bộ nguồn: ${pricing.lastRefreshedAt.slice(0, 19).replace('T', ' ')}` : ''}
              </div>
            )}
          </div>

          <div className="md:col-span-2 flex justify-end pt-1">
            <button
              type="submit"
              disabled={savingPricing}
              className="flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 px-4 py-2 text-xs font-bold text-black disabled:opacity-50"
            >
              {savingPricing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>Lưu cấu hình giá điện</span>
            </button>
          </div>
        </form>
      </section>

      {/* Monitor Wattage Cache Table */}
      <section className="rounded-2xl border border-[#262b3d] bg-[#121520] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262b3d] bg-[#161a26] px-4 py-3">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold text-white">
                Cache Công suất Màn hình ({monitorsTotal})
              </h2>
              <p className="text-[11px] text-[#8e95a5]">
                Chỉnh sửa công suất chuẩn (W) cho từng mã EDID. Mức do Admin lưu luôn được ưu tiên trên toàn hệ thống.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8e95a5]" />
              <input
                type="text"
                value={monitorQuery}
                onChange={(e) => {
                  setMonitorOffset(0);
                  setMonitorQuery(e.target.value);
                }}
                placeholder="Tìm mã EDID hoặc tên model..."
                className="rounded-lg border border-[#262b3d] bg-[#0b0d13] pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#6f778c] outline-none focus:border-amber-400"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadAll(monitorQuery, monitorOffset)}
              disabled={loading}
              className="rounded-lg border border-[#262b3d] bg-[#0b0d13] p-1.5 text-[#8e95a5] hover:text-white"
              title="Tải lại"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#262b3d] bg-[#10131d] text-[11px] uppercase tracking-wider text-[#8e95a5]">
              <tr>
                <th className="px-4 py-2.5">Mã EDID</th>
                <th className="px-4 py-2.5">Model / Hãng</th>
                <th className="px-4 py-2.5">Thông số</th>
                <th className="px-4 py-2.5">Nguồn</th>
                <th className="px-4 py-2.5">Công suất (W)</th>
                <th className="px-4 py-2.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1f2433]">
              {monitors.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-xs text-[#8e95a5]">
                    {loading ? 'Đang tải danh sách màn hình...' : 'Chưa có màn hình nào trong cache.'}
                  </td>
                </tr>
              ) : (
                monitors.map((m) => {
                  const badge = SOURCE_BADGES[m.source] || SOURCE_BADGES.heuristic;
                  return (
                    <tr key={m.monitorKey} className="hover:bg-[#161a26]/60">
                      <td className="px-4 py-2.5 font-mono text-white font-semibold">{m.monitorKey}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-white">{m.modelName || '—'}</div>
                        <div className="text-[10px] text-[#8e95a5]">{m.manufacturer || 'Unknown vendor'}</div>
                      </td>
                      <td className="px-4 py-2.5 text-[#c6cde0]">
                        {m.diagonalInches ? `${m.diagonalInches}"` : '—'} •{' '}
                        {m.widthPx && m.heightPx ? `${m.widthPx}×${m.heightPx}` : '—'}
                        {m.refreshHz ? ` @ ${m.refreshHz}Hz` : ''}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <input
                          type="number"
                          min={3}
                          max={500}
                          step={0.5}
                          value={wattsEdits[m.monitorKey] ?? String(m.ratedWatts)}
                          onChange={(e) =>
                            setWattsEdits((prev) => ({ ...prev, [m.monitorKey]: e.target.value }))
                          }
                          className="w-24 rounded-lg border border-[#262b3d] bg-[#0b0d13] px-2.5 py-1 text-xs text-white font-mono outline-none focus:border-amber-400"
                        />
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void handleSaveMonitor(m)}
                          disabled={savingMonitorKey === m.monitorKey}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 border border-amber-500/30 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
                        >
                          {savingMonitorKey === m.monitorKey ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Save className="h-3 w-3" />
                          )}
                          <span>Lưu</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {monitorsTotal > pageSize && (
          <div className="flex items-center justify-between border-t border-[#262b3d] px-4 py-2.5 text-xs text-[#8e95a5]">
            <span>
              Hiển thị {monitorOffset + 1} – {Math.min(monitorOffset + monitors.length, monitorsTotal)} / {monitorsTotal}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={monitorOffset === 0}
                onClick={() => setMonitorOffset((o) => Math.max(0, o - pageSize))}
                className="rounded border border-[#262b3d] px-2.5 py-1 text-xs text-white disabled:opacity-40"
              >
                Trước
              </button>
              <button
                type="button"
                disabled={monitorOffset + pageSize >= monitorsTotal}
                onClick={() => setMonitorOffset((o) => o + pageSize)}
                className="rounded border border-[#262b3d] px-2.5 py-1 text-xs text-white disabled:opacity-40"
              >
                Sau
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
