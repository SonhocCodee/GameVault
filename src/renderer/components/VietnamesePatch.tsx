import React, { useEffect, useState } from 'react';
import { Download, Languages, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { Poe2PatchProgress } from '../../shared/types';

export function hasVietnamesePatch(title: string, steamId?: number | string | null) {
  if (steamId && Number(steamId) > 0) return String(steamId) === '2694490';
  return /^(?:path of exile 2|poe ?2)(?: (?:[-–] )?early access)?$/i.test(title.trim().replace(/\s+/g, ' '));
}

function formatMiB(bytes: number): string {
  return (bytes / 1048576).toFixed(1).replace('.', ',');
}

function formatProgressText(progress: Poe2PatchProgress): string {
  if (progress.stage === 'downloading') {
    const total = progress.total > 0 ? progress.total : 83444725;
    return `Đang tải bản Việt hóa… ${progress.percent}% (${formatMiB(progress.loaded)} / ${formatMiB(total)} MiB)`;
  }
  if (progress.stage === 'verifying') {
    return 'Đang kiểm tra toàn vẹn dữ liệu…';
  }
  return 'Đang sao lưu bản gốc và áp dụng Việt hóa…';
}

export function VietnamesePatch() {
  const [dir, setDir] = useState('');
  const [installed, setInstalled] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState<Poe2PatchProgress | null>(null);

  useEffect(() => {
    if (!window.electronAPI.onPoe2PatchProgress) return;
    return window.electronAPI.onPoe2PatchProgress((next) => {
      setProgress(next);
    });
  }, []);

  useEffect(() => {
    if (!window.electronAPI.onPoe2PatchUpdated) return;
    return window.electronAPI.onPoe2PatchUpdated((payload) => {
      if (!dir || !payload?.dir) return;
      if (dir.trim().toLowerCase() === payload.dir.trim().toLowerCase()) {
        setInstalled(true);
        setOutdated(false);
        setMessage('Đã cập nhật Việt hóa lên bản mới.');
      }
    });
  }, [dir]);

  async function run(action: 'inspect' | 'install' | 'remove' | 'upgrade') {
    setBusy(true);
    setMessage('');
    setProgress(null);
    try {
      const response = await window.electronAPI.poe2Patch(action, dir);
      if (!response) return;
      if ('error' in response) {
        if (action === 'inspect') {
          setDir('');
          setInstalled(false);
          setOutdated(false);
        }
        setMessage(response.error);
        return;
      }
      const nextOutdated = Boolean(response.outdated);
      setDir(response.dir);
      setInstalled(response.installed);
      setOutdated(nextOutdated);
      if (action === 'inspect') {
        setMessage(
          nextOutdated
            ? 'Đang dùng bản Việt hóa cũ. GameVault sẽ tự cập nhật khi bạn không chơi game, hoặc bấm Cập nhật.'
            : response.installed
              ? 'Đã cài Việt hóa.'
              : 'Đúng phiên bản. Sẵn sàng cài đặt.',
        );
      } else if (action === 'upgrade') {
        setMessage('Đã cập nhật Việt hóa lên bản mới.');
      } else {
        setMessage(
          response.installed
            ? 'Đã cài và kiểm tra dữ liệu. Bạn có thể mở game.'
            : 'Đã khôi phục dữ liệu gốc.',
        );
      }
    } catch {
      setMessage('Không kết nối được trình cài đặt. Hãy mở lại GameVault.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <section aria-label="Việt hóa Path of Exile 2" className="my-5 rounded-2xl border border-amd-border bg-amd-card p-6 text-white">
      <h3 className="flex items-center gap-2 text-lg font-bold"><Languages size={21}/> Path of Exile 2 · Tiếng Việt</h3>
      <p className="mt-1 text-sm text-amd-muted">Windows · Steam 27404403 / GGG 1.0.0.4.3 · 79,6 MiB</p>
      <p className="mt-4 text-sm leading-6">Gồm kỹ năng, trang bị, nhiệm vụ và hội thoại. Đã thay thế 96,8% số chuỗi được kiểm kê. Một số đoạn vẫn còn tiếng Anh hoặc cần hiệu đính.</p>
      <p className="mt-3 text-sm text-amber-300">Thoát game trước khi cài. GameVault tự cập nhật bản dịch khi game đã tắt. GGG và Epic đang thử nghiệm. Chỉ cài nếu dữ liệu gốc khớp. Gỡ Việt hóa trước khi cập nhật game.</p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          disabled={busy}
          type="button"
          onClick={() => run('inspect')}
          className="flex items-center gap-2 rounded-xl border border-amd-border px-4 py-3 text-sm font-semibold hover:bg-white/10 disabled:opacity-50"
        >
          <FolderOpen size={17}/>Chọn thư mục game
        </button>
        {outdated ? (
          <>
            <button
              disabled={!dir || busy}
              type="button"
              onClick={() => run('upgrade')}
              className="flex items-center gap-2 rounded-xl bg-amd-red px-5 py-3 text-sm font-bold text-white hover:brightness-110 disabled:opacity-40"
            >
              <RefreshCw size={17}/>Cập nhật Việt hóa
            </button>
            <button
              disabled={!dir || busy}
              type="button"
              onClick={() => run('remove')}
              className="flex items-center gap-2 rounded-xl border border-amd-border px-4 py-3 text-sm font-semibold hover:bg-white/10 disabled:opacity-40"
            >
              <Trash2 size={17}/>Gỡ Việt hóa
            </button>
          </>
        ) : (
          <button
            disabled={!dir || busy}
            type="button"
            onClick={() => run(installed ? 'remove' : 'install')}
            className="flex items-center gap-2 rounded-xl bg-amd-red px-5 py-3 text-sm font-bold text-white hover:brightness-110 disabled:opacity-40"
          >
            {installed ? <Trash2 size={17}/> : <Download size={17}/>}
            {installed ? 'Gỡ Việt hóa' : 'Cài Việt hóa'}
          </button>
        )}
      </div>
      <p className="mt-3 break-all text-sm text-amd-muted">{dir || 'Chọn thư mục game chứa Bundles2 và tệp chạy PoE 2. GameVault sẽ tự sao lưu dữ liệu gốc.'}</p>
      {busy && progress ? (
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-amd-red transition-all duration-150" style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }} />
          </div>
          <p className="mt-2 text-sm" role="status">{formatProgressText(progress)}</p>
        </div>
      ) : (
        <p className="mt-2 text-sm" role="status">{busy ? 'Đang xử lý, vui lòng giữ GameVault mở…' : message}</p>
      )}
    </section>
  );
}
