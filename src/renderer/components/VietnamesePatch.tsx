import React, { useEffect, useState } from 'react';
import { Download, Languages, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { Poe2PatchProgress } from '../../shared/types';
import { formatUserError } from '../utils/error-messages.ts';

const DEFAULT_PAYLOAD_SIZE = 46276559;

export function hasVietnamesePatch(title: string, steamId?: number | string | null) {
  if (steamId && Number(steamId) > 0) return String(steamId) === '2694490';
  return /^(?:path of exile 2|poe ?2)(?: (?:[-–] )?early access)?$/i.test(title.trim().replace(/\s+/g, ' '));
}

function formatMiB(bytes: number): string {
  return (bytes / 1048576).toFixed(1).replace('.', ',');
}

function formatProgressText(progress: Poe2PatchProgress, fallbackSize: number): string {
  if (progress.stage === 'downloading') {
    const total = progress.total > 0 ? progress.total : fallbackSize;
    return `Đang tải bản Việt hóa… ${progress.percent}% (${formatMiB(progress.loaded)} / ${formatMiB(total)} MiB)`;
  }
  if (progress.stage === 'verifying') {
    return 'Đang kiểm tra toàn vẹn dữ liệu…';
  }
  return 'Đang sao lưu bản gốc và áp dụng Việt hóa…';
}

export function VietnamesePatch() {
  const [dir, setDir] = useState('');
  const [versionId, setVersionId] = useState('');
  const [recovery, setRecovery] = useState<'restore' | 'recheck' | null>(null);
  const [installed, setInstalled] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const [payloadSize, setPayloadSize] = useState(DEFAULT_PAYLOAD_SIZE);
  const [detecting, setDetecting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [diagnostic, setDiagnostic] = useState('');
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
        setVersionId('');
        setRecovery(null);
        setInstalled(true);
        setOutdated(false);
        setDiagnostic('');
        setMessage('Đã cập nhật Việt hóa lên bản mới.');
      }
    });
  }, [dir]);

  useEffect(() => {
    let cancelled = false;
    async function detectOnMount() {
      try {
        const response = await window.electronAPI.poe2Patch('detect', '');
        if (cancelled || !response) return;
        if ('error' in response) {
          if (response.dir) setDir(response.dir);
          setRecovery(response.canRestore ? 'restore' : 'recheck');
          setInstalled(false);
          setOutdated(false);
          setDiagnostic(response.diagnostic || '');
          setMessage(formatUserError(response.error, 'Không thể xử lý gói Việt hóa.'));
          return;
        }
        const nextOutdated = Boolean(response.outdated);
        setVersionId(response.versionId ?? '');
        setDir(response.dir);
        setInstalled(response.installed);
        setOutdated(nextOutdated);
        if (typeof response.payloadSize === 'number' && response.payloadSize > 0) {
          setPayloadSize(response.payloadSize);
        }
        setMessage(
          nextOutdated
            ? 'Đang dùng bản Việt hóa cũ. Bấm "Cập nhật Việt hóa" hoặc đợi GameVault tự cập nhật khi bạn thoát game.'
            : response.installed
              ? 'Đã cài Việt hóa (bản mới nhất).'
              : 'Dữ liệu gốc khớp với gói Việt hóa.',
        );
      } catch {
        // Silent fallback: user can still pick folder manually
      } finally {
        if (!cancelled) setDetecting(false);
      }
    }
    void detectOnMount();
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(action: 'restore' | 'recheck' | 'detect' | 'inspect' | 'install' | 'remove' | 'upgrade', requestedDir = dir) {
    setDiagnostic('');
    setBusy(true);
    setProgress(null);
    try {
      const response = await window.electronAPI.poe2Patch(action, requestedDir);
      if (!response) {
        if (action === 'detect') {
          setMessage('Không tìm thấy thư mục Path of Exile 2 hợp lệ.');
        }
        return;
      }
      if ('error' in response) {
        setVersionId('');
        setDir(response.dir || '');
        setInstalled(false);
        setOutdated(false);
        setRecovery(response.canRestore ? 'restore' : 'recheck');
        setDiagnostic(response.diagnostic || '');
        setMessage(formatUserError(response.error, 'Không thể xử lý gói Việt hóa.'));
        return;
      }
      setDiagnostic('');
      const nextOutdated = Boolean(response.outdated);
      setVersionId(response.versionId ?? '');
      setDir(response.dir);
      setRecovery(null);
      setInstalled(response.installed);
      setOutdated(nextOutdated);
      if (typeof response.payloadSize === 'number' && response.payloadSize > 0) {
        setPayloadSize(response.payloadSize);
      }
      if (['inspect', 'detect', 'restore', 'recheck'].includes(action)) {
        setMessage(
          nextOutdated
            ? 'Có bản Việt hóa mới! Bấm "Cập nhật Việt hóa" để nâng cấp.'
            : response.installed
              ? 'Đã cài Việt hóa (bản mới nhất).'
              : 'Dữ liệu gốc khớp với gói Việt hóa.',
        );
      } else if (action === 'upgrade') {
        setMessage('Đã cập nhật Việt hóa lên bản mới.');
      } else {
        setMessage(
          response.installed
            ? 'Đã cài và kiểm tra tệp Việt hóa.'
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
      <p className="mt-1 text-sm text-amd-muted">Windows · Steam / Epic Games · Tự chọn gói theo dữ liệu game · {formatMiB(payloadSize)} MiB</p>
      <p className="mt-4 text-sm leading-6">Gồm kỹ năng, trang bị, nhiệm vụ và hội thoại. Nội dung mới hoặc đã thay đổi có thể còn tiếng Anh.</p>
      <aside aria-label="Cách bật tiếng Việt" className="mt-4 space-y-1 rounded-xl border border-sky-400/30 bg-sky-400/10 p-4 text-sm leading-6">
        <h4 className="font-semibold text-sky-200">Cách bật tiếng Việt{versionId && ` · ${versionId}`}</h4>
        {versionId === 'v7' ? (
          <p>Riêng v7 dùng <strong>Deutsch</strong>. Hãy cập nhật lên v8 để dùng cửa hàng tiếng Anh.</p>
        ) : (
          <>
            <p>Sau khi cài, ở màn hình đăng nhập mở <strong>Options → Language</strong>, chọn <strong>English</strong>, lưu và khởi động lại game.</p>
            <p>Nếu vừa cập nhật từ v7, đổi <strong>Deutsch</strong> sang <strong>English</strong> để chơi bằng tiếng Việt và xem cửa hàng online bằng tiếng Anh.</p>
          </>
        )}
        <p className="text-sky-100">Đổi ngôn ngữ game, giữ nguyên mục Chat Language.</p>
      </aside>
      <div className="mt-3 space-y-1 text-sm text-amber-300">
        <p><strong>GGG Launcher không được hỗ trợ.</strong> Khi khởi động, launcher tự xác minh tệp game và xóa bản Việt hóa.</p>
      </div>
      <p className="mt-3 text-sm">Thoát game trước khi cài. GameVault tự cập nhật bản dịch khi game đã tắt. Gỡ Việt hóa trước khi cập nhật game.</p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          disabled={busy || detecting}
          type="button"
          onClick={() => run('inspect', '')}
          className="flex items-center gap-2 rounded-xl border border-amd-border px-4 py-3 text-sm font-semibold hover:bg-white/10 disabled:opacity-50"
        >
          <FolderOpen size={17}/>{dir ? 'Đổi thư mục' : 'Chọn thư mục game'}
        </button>
        {recovery && dir ? (
          <>
            <button type="button" disabled={busy || detecting} onClick={() => run('recheck')}
              className="flex items-center gap-2 rounded-xl border border-amd-border px-4 py-3 text-sm font-semibold disabled:opacity-50">
              <RefreshCw size={17}/>Kiểm tra lại
            </button>
            {recovery === 'restore' && (
              <button type="button" disabled={busy || detecting} onClick={() => run('restore')}
                className="rounded-xl bg-amd-red px-5 py-3 text-sm font-bold disabled:opacity-40">
                Khôi phục index gốc
              </button>
            )}
          </>
        ) : outdated ? (
          <>
            <button
              disabled={!dir || busy || detecting}
              type="button"
              onClick={() => run('upgrade')}
              className="flex items-center gap-2 rounded-xl bg-amd-red px-5 py-3 text-sm font-bold text-white hover:brightness-110 disabled:opacity-40"
            >
              <RefreshCw size={17}/>Cập nhật Việt hóa
            </button>
            <button
              disabled={!dir || busy || detecting}
              type="button"
              onClick={() => run('remove')}
              className="flex items-center gap-2 rounded-xl border border-amd-border px-4 py-3 text-sm font-semibold hover:bg-white/10 disabled:opacity-40"
            >
              <Trash2 size={17}/>Gỡ Việt hóa
            </button>
          </>
        ) : installed ? (
          <>
            <button
              disabled={!dir || busy || detecting}
              type="button"
              onClick={() => run('detect')}
              className="flex items-center gap-2 rounded-xl bg-amd-red px-5 py-3 text-sm font-bold text-white hover:brightness-110 disabled:opacity-40"
            >
              <RefreshCw size={17}/>Kiểm tra cập nhật
            </button>
            <button
              disabled={!dir || busy || detecting}
              type="button"
              onClick={() => run('remove')}
              className="flex items-center gap-2 rounded-xl border border-amd-border px-4 py-3 text-sm font-semibold hover:bg-white/10 disabled:opacity-40"
            >
              <Trash2 size={17}/>Gỡ Việt hóa
            </button>
          </>
        ) : (
          <button
            disabled={!dir || busy || detecting}
            type="button"
            onClick={() => run('install')}
            className="flex items-center gap-2 rounded-xl bg-amd-red px-5 py-3 text-sm font-bold text-white hover:brightness-110 disabled:opacity-40"
          >
            <Download size={17}/>Cài Việt hóa
          </button>
        )}
      </div>
      <p className="mt-3 break-all text-sm text-amd-muted">{dir || 'Chọn thư mục game chứa Bundles2 và tệp chạy PoE 2. GameVault sẽ tự sao lưu dữ liệu gốc.'}</p>
      {busy && progress ? (
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-amd-red transition-all duration-150" style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }} />
          </div>
          <p className="mt-2 text-sm" role="status">{formatProgressText(progress, payloadSize)}</p>
        </div>
      ) : (
        <p className="mt-2 text-sm" role="status">
          {detecting
            ? 'Đang tự động nhận diện thư mục Path of Exile 2…'
            : busy
              ? 'Đang xử lý, vui lòng giữ GameVault mở…'
              : message}
        </p>
      )}
      {!busy && diagnostic && <PatchReport key={diagnostic} text={diagnostic} />}
    </section>
  );
}

function PatchReport({ text }: { text: string }) {
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    if (sending || sent) return;
    setSending(true);
    setStatus('Đang gửi…');
    try {
      const result = await window.electronAPI.submitBugReport?.({
        title: '[PoE2 Việt hóa] ' + text.split('\n')[1].slice(5, 100),
        category: 'updater', severity: 'medium', description: text, includeLogs: false,
      });
      setSent(Boolean(result?.ok));
      setStatus(result?.ok ? 'Đã gửi báo lỗi cho admin.' : formatUserError(result?.error, 'Chưa gửi được báo lỗi.'));
    } catch {
      setStatus('Không kết nối được máy chủ. Bạn có thể sao chép thông tin lỗi.');
    } finally {
      setSending(false);
    }
  }

  return (
    <details className="mt-3 rounded-lg border border-amd-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Xem thông tin lỗi và báo cho admin</summary>
      <pre className="my-3 select-text whitespace-pre-wrap break-all text-xs">{text}</pre>
      <p className="text-amd-muted">Khi xác nhận, admin sẽ nhận nội dung trên cùng thông tin tài khoản, phiên bản GameVault và hệ điều hành. Không đính kèm log hay tệp game.</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" className="rounded border border-amd-border px-3 py-2" onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setStatus('Đã sao chép thông tin lỗi.');
          } catch { setStatus('Hãy chọn nội dung phía trên và nhấn Ctrl + C.'); }
        }}>Sao chép thông tin lỗi</button>
        <button type="button" disabled={sending || sent} className="rounded bg-amd-red px-3 py-2 disabled:opacity-50" onClick={send}>
          {sent ? 'Đã gửi' : 'Xác nhận gửi báo lỗi'}
        </button>
      </div>
      <p role="status" className="mt-2">{status}</p>
    </details>
  );
}
