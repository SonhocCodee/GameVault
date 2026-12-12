import { useEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import { compareSemver, normalizeAppVersion } from '../../shared/community-live.js';
import {
  DEFAULT_SERVER_RATE_VND_PER_KWH,
  MAX_ELECTRICITY_RATE_VND,
  MIN_ELECTRICITY_RATE_VND,
} from '../../shared/power.js';
import type { PostUpdateInfo } from '../../shared/types.js';

const INTRO_VERSION = '1.0.46';
export const ELECTRICITY_INTRO_STORAGE_KEY = 'gv_electricity_intro_completed';

const formatRate = (rate: number) => rate.toLocaleString('vi-VN');
const defaultRate = formatRate(DEFAULT_SERVER_RATE_VND_PER_KWH);

export function shouldShowElectricityIntro(info: PostUpdateInfo): boolean {
  const previous = normalizeAppVersion(info.previousVersion);
  const current = normalizeAppVersion(info.currentVersion);
  if (!info.justUpdated || !previous || !current) return false;
  return compareSemver(previous, INTRO_VERSION) < 0 && compareSemver(current, INTRO_VERSION) >= 0;
}

export function ElectricityIntroDialog({ onComplete }: { onComplete: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [rateInput, setRateInput] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    let cancelled = false;
    window.electronAPI?.getPricingConfig?.().then((pricing) => {
      const { customRateEnabled, customRateVndPerKwh } = pricing;
      if (!cancelled && customRateEnabled && customRateVndPerKwh !== null) {
        setRateInput((current) => current ?? formatRate(customRateVndPerKwh));
      }
    }).catch(() => {});
    return () => {
      cancelled = true;
      dialog?.close();
    };
  }, []);

  async function saveRate(rate: number) {
    setSaving(true);
    setError(null);
    try {
      const api = window.electronAPI;
      if (!api?.saveSettings) throw new Error('Settings API unavailable');
      await api.saveSettings({
        powerConfig: {
          pricing: { customRateEnabled: true, customRateVndPerKwh: rate },
        },
      });
      onComplete();
    } catch {
      setError('Chưa lưu được giá điện. Bạn thử lại nhé.');
    } finally {
      setSaving(false);
    }
  }

  function submitRate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = rateInput?.trim() ?? '';
    const isWholeRate = /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(input);
    const rate = isWholeRate ? Number(input.replaceAll('.', '')) : NaN;
    if (!Number.isInteger(rate) || rate < MIN_ELECTRICITY_RATE_VND || rate > MAX_ELECTRICITY_RATE_VND) {
      setError(`Nhập giá từ ${formatRate(MIN_ELECTRICITY_RATE_VND)} đến ${formatRate(MAX_ELECTRICITY_RATE_VND)} đ/kWh.`);
      return;
    }
    void saveRate(rate);
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="electricity-intro-title"
      aria-describedby="electricity-intro-description"
      onCancel={(event) => event.preventDefault()}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-2xl border border-amd-border bg-amd-card p-0 text-amd-text backdrop:bg-black/75"
    >
      <form onSubmit={submitRate} className="flex max-h-[calc(100dvh-2rem-2px)] flex-col" aria-busy={saving}>
        <div className="min-h-0 overflow-y-auto px-5 pt-5 sm:px-7 sm:pt-7">
          <Zap aria-hidden="true" className="mb-2 size-6 text-emerald-400 sm:mb-3" />
          <h2 id="electricity-intro-title" className="text-xl font-bold tracking-tight sm:text-2xl">
            Chơi game tốn bao nhiêu tiền điện?
          </h2>
          <p id="electricity-intro-description" className="mt-2 text-sm leading-relaxed text-amd-muted">
            GameVault ước tính tiền điện của máy tính và cho bạn xem chi phí theo từng game trong tab Điện năng.
          </p>

          <label htmlFor="electricity-intro-rate" className="mt-5 block text-sm font-semibold sm:mt-6">
            Giá điện bạn đang trả
          </label>
          <p id="electricity-rate-hint" className="mt-1 text-sm leading-relaxed text-amd-muted">
            Ở trọ? Nhập giá điện chủ trọ đang tính.
          </p>
          <div className="mt-2 flex items-center rounded-lg border border-amd-border bg-amd-dark focus-within:border-emerald-400">
            <input
              id="electricity-intro-rate"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={rateInput ?? ''}
              placeholder="Ví dụ 4.500"
              aria-describedby={error ? 'electricity-rate-hint electricity-rate-error' : 'electricity-rate-hint'}
              disabled={saving}
              onChange={(event) => {
                setRateInput(event.target.value);
                setError(null);
              }}
              className="min-w-0 flex-1 rounded-l-lg bg-transparent px-3 py-2.5 text-sm tabular-nums caret-emerald-400 outline-none placeholder:text-amd-muted"
            />
            <span className="pr-3 text-sm text-amd-muted">đ/kWh</span>
          </div>
          {error && <p id="electricity-rate-error" role="alert" className="mt-2 text-sm text-rose-400">{error}</p>}

          <p className="mt-4 text-sm leading-relaxed text-amd-muted">
            Bỏ qua sẽ dùng giá mặc định{' '}
            <strong className="font-semibold text-amd-text">{defaultRate} đ/kWh</strong>.
            Bạn có thể đổi trong Cài đặt.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2.5 px-5 pt-4 pb-5 sm:px-7 sm:pt-5">
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveRate(DEFAULT_SERVER_RATE_VND_PER_KWH)}
            className="min-h-10 rounded-lg border border-amd-border px-3.5 text-sm font-semibold hover:bg-amd-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-60"
          >
            Bỏ qua
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-10 rounded-lg bg-emerald-400 px-3.5 text-sm font-bold text-slate-950 hover:bg-emerald-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-60"
          >
            {saving ? 'Đang lưu…' : 'Lưu giá điện'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
