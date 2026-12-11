import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Gauge, RefreshCw } from 'lucide-react';
import {
  toFrameLimitFps,
  type FrameLimitRequest,
  type FrameLimitResult,
  type FrameLimitStatus,
} from '../../shared/frame-limit.ts';

const rtssPage = 'https://www.guru3d.com/download/rtss-rivatuner-statistics-server-download/';
const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const messages = {
  unsupported: 'Giới hạn FPS qua RTSS hỗ trợ Windows x64.',
  'no-exe': 'Gán file .exe của game trong GameVault để dùng giới hạn FPS.',
  missing: 'Cài và mở RivaTuner Statistics Server (RTSS), sau đó kiểm tra lại.',
  stopped: 'Mở RTSS rồi bấm Kiểm tra lại để chỉnh giới hạn.',
  error: 'Không đọc được profile RTSS. Kiểm tra lại sau khi mở RTSS.',
};
const errors: Record<Extract<FrameLimitResult, { ok: false }>['reason'], string> = {
  unavailable: 'RTSS hoặc file .exe của game hiện không sẵn sàng.',
  invalid: 'Nhập giá trị từ 1 đến 1.000.',
  permission: 'Windows chưa cấp quyền lưu profile RTSS.',
  changed: 'Profile vừa thay đổi trong RTSS. Bấm Kiểm tra lại trước khi áp dụng.',
  save: 'Không xác minh được giới hạn đã lưu. Bấm Kiểm tra lại để đọc profile.',
  reload: 'Profile đã lưu. Mở lại RTSS để nạp giới hạn.',
};

function inputValue(fps: number | undefined, unit: 'fps' | 'ms'): string {
  if (!fps) return '';
  return String(unit === 'fps' ? fps : Number((1000 / fps).toFixed(6)));
}

export function FrameLimitPanel({ gameId }: { gameId: number }) {
  const [snapshot, setSnapshot] = useState<FrameLimitStatus | null>(null);
  const [pending, setPending] = useState(true);
  const [unit, setUnit] = useState<'fps' | 'ms'>('fps');
  const [value, setValue] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const api = window.electronAPI;
  const ready = snapshot?.status === 'ready';
  const draft = /^\d+(?:[.,]\d+)?$/.test(value.trim())
    ? toFrameLimitFps({ unit, value: Number(value.replace(',', '.')) })
    : null;

  const refresh = useCallback(async (nextUnit: 'fps' | 'ms') => {
    if (!api?.getFrameLimit) return;
    setPending(true);
    setNotice(undefined);
    try {
      const result = await api.getFrameLimit(gameId);
      setSnapshot(result);
      setValue(inputValue(result.fps, nextUnit));
    } catch {
      setSnapshot({ status: 'error' });
    } finally {
      setPending(false);
    }
  }, [api, gameId]);

  useEffect(() => { void refresh('fps'); }, [refresh]);

  if (!api?.getFrameLimit || !api.setFrameLimit) return null;

  const apply = async (request: FrameLimitRequest) => {
    if (pending || !ready) return;
    setPending(true);
    setNotice(undefined);
    try {
      const result = await api.setFrameLimit?.(gameId, request);
      if (result?.ok) {
        setSnapshot(result.snapshot);
        setValue(inputValue(result.snapshot.fps, unit));
        setNotice({ text: 'Đã lưu giới hạn vào profile RTSS của game.' });
      } else {
        setNotice({ text: result ? errors[result.reason] : errors.save, error: true });
      }
    } catch {
      setNotice({ text: errors.save, error: true });
    } finally {
      setPending(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft !== null) void apply({ unit: 'fps', value: draft });
  };

  return (
    <section className="my-4 rounded-xl border border-amd-border bg-amd-card p-4" aria-label="Giới hạn FPS">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-amd-text">
            <Gauge size={17} className="text-sky-300" aria-hidden="true" />
            Giới hạn FPS
          </h3>
          <p className="mt-1 break-all text-xs text-amd-muted">
            RTSS{snapshot?.exeName ? ` · ${snapshot.exeName}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh(unit)}
          disabled={pending}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amd-border px-3 py-2 text-xs font-medium text-amd-text hover:bg-amd-dark focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50"
        >
          <RefreshCw size={13} aria-hidden="true" /> Kiểm tra lại
        </button>
      </div>
      {!snapshot && <p className="mt-3 text-xs text-amd-muted" role="status">Đang kiểm tra RTSS…</p>}
      {snapshot && snapshot.status !== 'ready' && (
        <p className="mt-3 text-xs text-amd-muted" role="status">
          {messages[snapshot.status]}{' '}
          {snapshot.status === 'missing' && (
            <button type="button" className="text-sky-300 underline underline-offset-2"
              onClick={() => void api.openExternalUrl?.(rtssPage)}>
              Tải RTSS
            </button>
          )}
        </p>
      )}
      {ready && (
        <form onSubmit={submit} className="mt-3 space-y-3">
          <p className="text-xs text-amd-text">
            {snapshot.inherited ? 'Profile toàn cục' : 'Profile của game'}{' · '}
            {snapshot.nativeFrametimeLimit ? 'Đang có giới hạn frame time trong RTSS' :
              snapshot.fps ? `${format.format(snapshot.fps)} FPS · ${format.format(1000 / snapshot.fps)} ms/khung` :
              snapshot.inherited ? 'Chưa đặt giới hạn' : 'Đã bỏ giới hạn'}
          </p>
          {snapshot.detectionDisabled && (
            <p className="text-xs text-amber-300">RTSS đang tắt nhận diện ứng dụng cho profile này. Bật Application detection level trong RTSS để giới hạn có hiệu lực.</p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-amd-muted">
              Mức giới hạn
              <input
                type="text" inputMode="decimal" maxLength={16}
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                  setNotice(undefined);
                }}
                disabled={pending} placeholder={unit === 'fps' ? '60' : '16,67'}
                className="h-9 w-24 rounded-lg border border-amd-border bg-amd-dark px-3 font-mono text-sm text-amd-text focus-visible:outline-2 focus-visible:outline-sky-300"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-amd-muted">
              Đơn vị
              <select
                value={unit} disabled={pending}
                onChange={(event) => {
                  const next = event.target.value === 'ms' ? 'ms' : 'fps';
                  setUnit(next);
                  setValue(inputValue(draft ?? undefined, next));
                  setNotice(undefined);
                }}
                className="h-9 rounded-lg border border-amd-border bg-amd-dark px-2 text-xs text-amd-text focus-visible:outline-2 focus-visible:outline-sky-300"
              >
                <option value="fps">FPS</option>
                <option value="ms">ms/khung</option>
              </select>
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={pending || draft === null}
                className="h-9 rounded-lg bg-sky-300 px-3 text-xs font-bold text-slate-950 hover:bg-sky-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:opacity-50">
                Áp dụng
              </button>
              <button type="button" disabled={pending || (!snapshot.fps && !snapshot.nativeFrametimeLimit)}
                onClick={() => void apply({ unit: 'off' })}
                className="h-9 rounded-lg border border-amd-border px-3 text-xs font-medium text-amd-text hover:bg-amd-dark focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50">
                Bỏ giới hạn
              </button>
            </div>
          </div>
          {pending ? (
            <p className="text-xs text-amd-muted" role="status">Đang xử lý profile RTSS…</p>
          ) : !notice && value.trim() && (
            <p className="text-xs text-amd-muted">
              {draft === null ? errors.invalid : unit === 'fps' ?
                `Tương đương ${format.format(1000 / draft)} ms/khung` :
                `Tương đương ${format.format(draft)} FPS`}
            </p>
          )}
        </form>
      )}
      {notice && (
        <p role={notice.error ? 'alert' : 'status'} className={`mt-2 text-xs ${notice.error ? 'text-amber-300' : 'text-emerald-300'}`}>
          {notice.text}
        </p>
      )}
    </section>
  );
}
