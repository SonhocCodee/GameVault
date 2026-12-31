import React, { useState, useEffect, useCallback } from 'react';
import { formatUserError } from '../utils/error-messages.ts';
import {
  HardDrive,
  HardDriveUpload,
  FolderPlus,
  ScanSearch,
  Globe,
  Download,
  RotateCcw,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  X,
  RefreshCw,
  ExternalLink,
  ArrowLeftRight,
  CloudDownload,
  Tag,
  Laptop,
  User,
  ShieldCheck,
  Check,
} from 'lucide-react';
import type {
  ActiveSaveProfile,
  DriveGameBackup,
  SaveBackup,
  SaveBackupResult,
  SaveBackupTrigger,
  SaveLocationCandidate,
  SavePathConfig,
  SaveProfileInfo,
  SaveProfileSwapResult,
  SaveRestoreResult,
  SavesListResult,
  VaultInfo,
  WebSaveCandidate,
} from '../../shared/types.js';

const CONFIDENCE_META: Record<string, { label: string; className: string }> = {
  high: { label: 'Khớp cao', className: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  medium: { label: 'Có thể', className: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  low: { label: 'Nghi vấn', className: 'bg-amd-border text-amd-muted border-amd-border' },
};

const TRIGGER_LABEL: Record<string, string> = {
  manual: 'Thủ công',
  auto_session: 'Tự động sau phiên',
  pre_restore: 'An toàn tự động',
  host_snapshot: 'Save chủ máy',
  my_save: 'Save của tôi',
};

const TRIGGER_STYLE: Record<string, string> = {
  manual: 'bg-amd-border text-amd-muted border-amd-border',
  auto_session: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
  pre_restore: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  host_snapshot: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30 font-semibold',
  my_save: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30 font-semibold',
};

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value >= 10 || unitIndex === 0 ? Math.round(value) : value.toFixed(1)} ${units[unitIndex]}`;
}

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
}

interface SaveVaultSectionProps {
  gameId: number;
}

export const SaveVaultSection: React.FC<SaveVaultSectionProps> = ({ gameId }) => {
  const [list, setList] = useState<SavesListResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastBackupResult, setLastBackupResult] = useState<SaveBackupResult | null>(null);
  const [candidates, setCandidates] = useState<SaveLocationCandidate[] | null>(null);
  const [selectedCandidates, setSelectedCandidates] = useState<Set<string>>(new Set());
  const [webCandidates, setWebCandidates] = useState<WebSaveCandidate[] | null>(null);
  const [webSelected, setWebSelected] = useState<Set<string>>(new Set());
  const [webQuery, setWebQuery] = useState<string>('');
  const [driveMsg, setDriveMsg] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<SaveBackup | null>(null);
  const [restoreResult, setRestoreResult] = useState<SaveRestoreResult | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  // Profile Swapper & Cloud State
  const [cloudBackups, setCloudBackups] = useState<DriveGameBackup[] | null>(null);
  const [cloudLoading, setCloudLoading] = useState<boolean>(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [showCloudModal, setShowCloudModal] = useState<boolean>(false);
  const [swapResult, setSwapResult] = useState<SaveProfileSwapResult | null>(null);
  const [tagModalBackup, setTagModalBackup] = useState<SaveBackup | null>(null);

  const loadCloudBackups = useCallback(async (openModal = false) => {
    if (!window.electronAPI?.listDriveGameBackups) return;
    setCloudLoading(true);
    setCloudError(null);
    if (openModal) setShowCloudModal(true);
    try {
      const g = await window.electronAPI.getGameById(gameId);
      const title = g?.title || '';
      if (!title) {
        setCloudBackups([]);
        return;
      }
      const cloudSlots = (await window.electronAPI.listDriveGameBackups(title)) || [];
      setCloudBackups(cloudSlots);
    } catch (err: any) {
      setCloudBackups([]);
      setCloudError(formatUserError(err, 'Không thể tải bản sao lưu đám mây.'));
    } finally {
      setCloudLoading(false);
    }
  }, [gameId]);

  const refresh = useCallback(async () => {
    try {
      const result = await window.electronAPI.getSavesList(gameId);
      setList(result);
    } catch (err: any) {
      setError(formatUserError(err, 'Không thể tải danh sách save.'));
    } finally {
      setLoading(false);
    }
  }, [gameId]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    setLastBackupResult(null);
    setCandidates(null);
    setWebCandidates(null);
    setCloudBackups(null);
    setCloudError(null);
    void refresh();
    void loadCloudBackups(false);
  }, [refresh, loadCloudBackups]);

  useEffect(() => {
    const unsub = window.electronAPI?.onSaveAutoBackedUp?.((info) => {
      if (info.gameId === gameId) {
        refresh();
      }
    });
    return () => {
      unsub?.();
    };
  }, [gameId, refresh]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err: any) {
      setError(formatUserError(err, 'Không thể thực hiện thao tác save.'));
    } finally {
      setBusy(null);
    }
  };

  const handleDetect = () =>
    run('detect', async () => {
      const found = await window.electronAPI.detectSaveLocations(gameId);
      setCandidates(found);
      setSelectedCandidates(new Set(found.filter((c) => c.confidence === 'high').map((c) => c.path)));
    });

  const handleSearchWeb = () =>
    run('web', async () => {
      const summary = (await window.electronAPI.searchSaveLocationsWeb?.(gameId))!;
      setWebCandidates(summary.candidates);
      setWebQuery(summary.query);
      setWebSelected(
        new Set(
          summary.candidates
            .filter((c) => c.selectable && (c.exists || c.confidence === 'high'))
            .map((c) => c.resolvedPath)
        )
      );
    });

  const handleAddSelected = () =>
    run('addSelected', async () => {
      for (const path of selectedCandidates) {
        await window.electronAPI.addSavePath(gameId, path);
      }
      setCandidates(null);
      setSelectedCandidates(new Set());
      await refresh();
    });

  const handleAddWebSelected = () =>
    run('addWebSelected', async () => {
      for (const path of webSelected) {
        await window.electronAPI.addSavePath(gameId, path);
      }
      setWebCandidates(null);
      setWebSelected(new Set());
      await refresh();
    });

  const handleAddManual = () =>
    run('addManual', async () => {
      const folder = await window.electronAPI.browseSaveFolder();
      if (folder) {
        await window.electronAPI.addSavePath(gameId, folder);
        await refresh();
      }
    });

  const handleTogglePath = (pathConfig: SavePathConfig) =>
    run(`toggle-${pathConfig.id}`, async () => {
      await window.electronAPI.toggleSavePath(pathConfig.id, pathConfig.enabled !== 1);
      await refresh();
    });

  const handleRemovePath = (pathConfig: SavePathConfig) =>
    setConfirmState({
      title: 'Bỏ khai báo folder save',
      message: `Ngừng theo dõi folder này khi backup?\n\n${pathConfig.source_path}\n\nDữ liệu trên disk và các bản backup cũ vẫn giữ nguyên.`,
      confirmLabel: 'Bỏ khai báo',
      onConfirm: () =>
        run(`remove-${pathConfig.id}`, async () => {
          await window.electronAPI.removeSavePath(pathConfig.id);
          setConfirmState(null);
          await refresh();
        }),
    });

  const handleBackupNow = () =>
    run('backup', async () => {
      const result = await window.electronAPI.backupSavesNow(gameId);
      setLastBackupResult(result);
      await refresh();
    });

  const handleRestoreConfirm = () =>
    run('restore', async () => {
      if (!restoreTarget) return;
      const result = await window.electronAPI.restoreSaveBackup(restoreTarget.id);
      setRestoreTarget(null);
      setRestoreResult(result);
      await refresh();
    });

  const handleDeleteBackup = (backup: SaveBackup) =>
    setConfirmState({
      title: 'Xóa bản backup',
      message: `Xóa vĩnh viễn bản backup này khỏi vault?\n\n${backup.backup_dir}`,
      confirmLabel: 'Xóa vĩnh viễn',
      onConfirm: () =>
        run(`deleteBackup-${backup.id}`, async () => {
          await window.electronAPI.deleteSaveBackup(backup.id);
          setConfirmState(null);
          await refresh();
        }),
    });

  const handleChangeVaultRoot = () =>
    run('vaultRoot', async () => {
      const folder = await window.electronAPI.browseSaveFolder();
      if (!folder) return;
      const info = await window.electronAPI.setVaultRoot(folder);
      setList((prev) => (prev ? { ...prev, vault: info } : prev));
    });

  const handleUploadToDrive = (backup: SaveBackup) =>
    run(`drive-${backup.id}`, async () => {
      const result = await window.electronAPI.uploadBackupToDrive?.(backup.id);
      if (result) {
        setDriveMsg(
          `Đã đẩy ${result.filesUploaded} file lên Google Drive: ${result.drivePath} (${formatBytes(result.bytesUploaded)})`
        );
        await refresh();
        await loadCloudBackups(false);
      }
    });

  const vault: VaultInfo | null = list?.vault ?? null;
  const paths = list?.paths ?? [];
  const backups = list?.backups ?? [];
  const profileInfo: SaveProfileInfo | null = list?.profileInfo ?? null;
  const isGameRunning = profileInfo?.isGameRunning ?? false;
  const cloudSlotSet = new Set((cloudBackups || []).map((cb) => cb.slotTime));
  const localSlotSet = new Set(backups.map((b) => b.slot_time));
  const remoteOnlyCloudBackups = (cloudBackups || []).filter((cb) => !localSlotSet.has(cb.slotTime));

  const handleSwitchToMySave = () => {
    if (isGameRunning) {
      setError('Game đang chạy! Vui lòng thoát game trước khi đổi file save để tránh lỗi dữ liệu.');
      return;
    }
    const mySaves = backups.filter(
      (b) => b.trigger === 'my_save' || b.trigger === 'manual' || b.trigger === 'auto_session'
    );
    if (mySaves.length === 0) {
      setConfirmState({
        title: 'Chưa có bản save cá nhân trong vault',
        message: 'Trong máy chưa có bản save nào của bạn. Bạn có muốn quét Google Drive để tải save về không?',
        confirmLabel: 'Quét Google Drive',
        onConfirm: () => {
          setConfirmState(null);
          handleFetchCloudBackups();
        },
      });
      return;
    }

    setConfirmState({
      title: 'Chuyển sang Save của tôi',
      message:
        'GameVault sẽ:\n1. Tự động sao lưu toàn bộ save hiện tại trên máy này (gán nhãn "Save chủ máy").\n2. Nạp bản save cá nhân của bạn vào game để sẵn sàng chơi.\n\nSau khi chơi xong, bạn có thể bấm "Hoàn trả Save" để trả lại nguyên vẹn file save cho chủ máy.',
      confirmLabel: 'Đổi sang Save của tôi',
      onConfirm: () =>
        run('switchMySave', async () => {
          setConfirmState(null);
          const result = await window.electronAPI.switchToMySave!(gameId);
          setSwapResult(result);
          await refresh();
        }),
    });
  };

  const handleRevertToHost = () => {
    if (isGameRunning) {
      setError('Game đang chạy! Vui lòng thoát game trước khi hoàn trả save.');
      return;
    }

    setConfirmState({
      title: 'Hoàn trả Save cho máy này (Chủ máy)',
      message:
        'GameVault sẽ:\n1. Tự động lưu lại tiến độ bạn vừa chơi (gán nhãn "Save của tôi").\n2. Phục hồi lại đúng file save gốc ban đầu của máy này.\n\nBạn có chắc chắn muốn hoàn trả save ngay bây giờ?',
      confirmLabel: 'Hoàn trả Save ngay',
      onConfirm: () =>
        run('revertHost', async () => {
          setConfirmState(null);
          const result = await window.electronAPI.revertToHostSave!(gameId);
          setSwapResult(result);
          await refresh();
        }),
    });
  };

  const handleFetchCloudBackups = () => loadCloudBackups(true);

  const handleDownloadCloudBackup = (drivePath: string) =>
    run(`dlCloud-${drivePath}`, async () => {
      await window.electronAPI.downloadCloudBackup?.(gameId, drivePath);
      await refresh();
      await loadCloudBackups(false);
      setDriveMsg('Đã tải thành công bản save từ Google Drive về máy! Bạn có thể bấm Phục hồi để nạp vào game.');
      setShowCloudModal(false);
    });

  const handleUpdateTag = (backupId: number, trigger: SaveBackupTrigger) =>
    run(`tag-${backupId}`, async () => {
      await window.electronAPI.updateSaveBackupMetadata?.(backupId, { trigger });
      setTagModalBackup(null);
      await refresh();
    });

  const handleApplyDirect = (backup: SaveBackup, asProfile?: ActiveSaveProfile) => {
    if (isGameRunning) {
      setError('Game đang chạy! Vui lòng thoát game trước khi đổi file save.');
      return;
    }
    const profileLabel = asProfile === 'my_save' ? 'Save của tôi' : asProfile === 'host' ? 'Save chủ máy' : 'Khác';
    setConfirmState({
      title: `Áp dụng bản save (${profileLabel})`,
      message: `Nạp dữ liệu từ bản backup này vào thư mục game và đặt trạng thái hoạt động thành "${profileLabel}"?\n\n${backup.slot_time.replace('_', ' ')}\n\nGameVault sẽ tự động tạo một bản sao lưu an toàn trước khi ghi đè.`,
      confirmLabel: 'Áp dụng ngay',
      onConfirm: () =>
        run(`apply-${backup.id}`, async () => {
          setConfirmState(null);
          const res = await window.electronAPI.applySaveBackup!(gameId, backup.id, asProfile);
          setSwapResult(res);
          await refresh();
        }),
    });
  };

  return (
    <div className="space-y-5">
      {/* Top Bar: Plain-language summary, local path, Google Drive status & Backup CTA */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amd-border bg-amd-card px-5 py-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <HardDrive className="h-5 w-5 text-amber-400 shrink-0" />
            <h2 className="text-base font-bold text-white">Sao lưu &amp; Phục hồi Save Game</h2>
            <span className="rounded-full bg-amd-border px-2.5 py-0.5 text-[11px] font-mono font-semibold text-amd-text">
              Trên máy: {backups.length} bản
            </span>
            {cloudLoading ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                <Loader2 className="h-3 w-3 animate-spin" /> Đang kiểm tra Google Drive...
              </span>
            ) : cloudBackups && cloudBackups.length > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                <CloudDownload className="h-3 w-3" /> Google Drive: {cloudBackups.length} bản
              </span>
            ) : cloudError ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] text-amber-300" title={cloudError}>
                <AlertCircle className="h-3 w-3" /> Chưa đọc được Drive
              </span>
            ) : (
              <span className="rounded-full border border-amd-border bg-amd-dark px-2.5 py-0.5 text-[11px] text-amd-muted">
                Google Drive: 0 bản
              </span>
            )}
          </div>
          <p className="text-[11px] text-amd-muted">
            Game offline tự sao lưu sau khi chơi xong và đẩy lên Google Drive (<span className="font-mono text-amd-text">GameVault/Save Game</span>). Nếu chưa nhận ra thư mục save, chọn thủ công ở Bước 1 bên dưới.
          </p>
          {vault && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-amd-muted">
              <span>Thư mục sao lưu trên máy:</span>
              <span
                className="truncate max-w-xs sm:max-w-md font-mono text-amd-text"
                title={vault.root}
              >
                {vault.root}
              </span>
              {vault.markerFound ? (
                <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" /> Sẵn sàng
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-400">
                  <AlertCircle className="h-3 w-3" /> {vault.isDirectory ? 'Chưa có bản nào' : 'Folder chưa tạo'}
                </span>
              )}
              <button
                onClick={handleChangeVaultRoot}
                disabled={busy !== null}
                className="inline-flex items-center gap-1 rounded-md border border-amd-border bg-amd-dark px-2 py-0.5 text-[10px] font-semibold text-amd-muted transition hover:border-amd-red hover:text-white disabled:opacity-50"
                title="Đổi thư mục lưu trữ save trên máy này"
              >
                {busy === 'vaultRoot' ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <RefreshCw className="h-2.5 w-2.5" />}
                <span>Đổi thư mục lưu</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleFetchCloudBackups}
            disabled={busy !== null || cloudLoading}
            className="flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3.5 py-2 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/20 hover:text-white disabled:opacity-50"
            title="Kiểm tra và tải các bản save đang có trên Google Drive"
          >
            {cloudLoading || busy === 'cloudBackups' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
            ) : (
              <CloudDownload className="h-3.5 w-3.5 text-sky-400" />
            )}
            <span>Quét Google Drive</span>
          </button>

          <button
            onClick={handleBackupNow}
            disabled={busy !== null || paths.filter((p) => p.enabled === 1).length === 0}
            className="flex items-center gap-2 rounded-xl bg-amd-red px-4 py-2 text-xs font-bold text-white shadow-md shadow-amd-red/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
            title={
              paths.filter((p) => p.enabled === 1).length === 0
                ? 'Hãy chọn ít nhất 1 thư mục save ở Bước 1 trước khi backup'
                : 'Sao lưu toàn bộ thư mục save hiện tại ngay'
            }
          >
            {busy === 'backup' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            <span>Backup ngay</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="whitespace-pre-wrap">{error}</span>
        </div>
      )}

      {driveMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="whitespace-pre-wrap">{driveMsg}</span>
        </div>
      )}

      {lastBackupResult && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
            <CheckCircle2 className="h-4 w-4" />
            Backup thành công — {lastBackupResult.slotTime.replace('_', ' ')}
          </div>
          <div className="mt-1 text-[11px] text-amd-muted">
            {lastBackupResult.totalFiles} file · {formatBytes(lastBackupResult.totalBytes)} · lưu tại{' '}
            <span className="font-mono">{lastBackupResult.backupDir}</span>
          </div>
          {lastBackupResult.sources.some((s) => s.status !== 'copied') && (
            <ul className="mt-2 space-y-1 text-[10px] text-amber-400/90">
              {lastBackupResult.sources
                .filter((s) => s.status !== 'copied')
                .map((s, i) => (
                  <li key={i}>
                    ⚠ {s.sourcePath} — {s.status === 'skipped_missing' ? 'folder không tồn tại' : s.status === 'skipped_empty' ? 'folder trống' : `lỗi: ${s.error}`}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}

      {/* Step 1: Configured Save Folders */}
      <div className="rounded-2xl border border-amd-border bg-amd-card p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              1. Thư mục Save của game ({paths.length})
            </h3>
            <p className="mt-0.5 text-[11px] text-amd-muted">
              Khai báo nơi game lưu file tiến độ. Sau khi thêm, bấm <span className="font-semibold text-white">Backup ngay</span> ở trên.
            </p>
          </div>
          {paths.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={handleDetect}
                disabled={busy !== null}
                className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1.5 text-[11px] font-semibold text-amd-muted transition hover:border-amd-red hover:text-white disabled:opacity-50"
              >
                {busy === 'detect' ? <Loader2 className="h-3 w-3 animate-spin" /> : <ScanSearch className="h-3 w-3" />}
                <span>Quét tự động</span>
              </button>
              <button
                onClick={handleSearchWeb}
                disabled={busy !== null}
                className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1.5 text-[11px] font-semibold text-amd-muted transition hover:border-sky-400 hover:text-white disabled:opacity-50"
              >
                {busy === 'web' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Globe className="h-3 w-3" />}
                <span>Tìm trên web</span>
              </button>
              <button
                onClick={handleAddManual}
                disabled={busy !== null}
                className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1.5 text-[11px] font-semibold text-amd-muted transition hover:border-emerald-400 hover:text-white disabled:opacity-50"
              >
                {busy === 'addManual' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FolderPlus className="h-3 w-3" />}
                <span>Thêm thủ công</span>
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-xs text-amd-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> Đang tải...
          </div>
        ) : paths.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <button
              onClick={handleDetect}
              disabled={busy !== null}
              className="flex flex-col items-start gap-1.5 rounded-xl border border-amd-border bg-amd-dark p-3.5 text-left transition hover:border-amd-red hover:bg-[#1a1d28] disabled:opacity-50"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                {busy === 'detect' ? (
                  <Loader2 className="h-4 w-4 animate-spin text-amd-red" />
                ) : (
                  <ScanSearch className="h-4 w-4 text-amd-red" />
                )}
                <span>Quét tự động trên máy</span>
              </div>
              <p className="text-[11px] text-amd-muted leading-relaxed">
                Tìm nhanh trong Documents, AppData, Saved Games và thư mục cài game.
              </p>
            </button>

            <button
              onClick={handleSearchWeb}
              disabled={busy !== null}
              className="flex flex-col items-start gap-1.5 rounded-xl border border-amd-border bg-amd-dark p-3.5 text-left transition hover:border-sky-400 hover:bg-[#1a1d28] disabled:opacity-50"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                {busy === 'web' ? (
                  <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                ) : (
                  <Globe className="h-4 w-4 text-sky-400" />
                )}
                <span>Tìm đường dẫn trên Web</span>
              </div>
              <p className="text-[11px] text-amd-muted leading-relaxed">
                Tra cứu vị trí lưu save mặc định của game này trên internet.
              </p>
            </button>

            <button
              onClick={handleAddManual}
              disabled={busy !== null}
              className="flex flex-col items-start gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-left transition hover:border-emerald-400 hover:bg-emerald-500/15 disabled:opacity-50"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
                {busy === 'addManual' ? (
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                ) : (
                  <FolderPlus className="h-4 w-4 text-emerald-400" />
                )}
                <span>Chọn thư mục thủ công</span>
              </div>
              <p className="text-[11px] text-emerald-100/75 leading-relaxed">
                Tự chọn trực tiếp thư mục chứa file save trên máy để app tự động backup giúp bạn.
              </p>
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {paths.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-amd-dark px-3.5 py-2.5 border border-amd-border/60"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    onClick={() => handleTogglePath(p)}
                    disabled={busy !== null}
                    title={p.enabled === 1 ? 'Đang bật backup — bấm để tạm tắt' : 'Đã tắt — bấm để bật lại'}
                    className={`h-4 w-8 shrink-0 rounded-full transition ${p.enabled === 1 ? 'bg-amd-red' : 'bg-amd-border'}`}
                  >
                    <span
                      className={`block h-3 w-3 translate-y-0.5 rounded-full bg-white transition-transform ${p.enabled === 1 ? 'translate-x-4' : 'translate-x-0.5'}`}
                    />
                  </button>
                  <span className="truncate font-mono text-[11px] text-amd-text" title={p.source_path}>
                    {p.source_path}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    onClick={() => handleRemovePath(p)}
                    disabled={busy !== null}
                    className="rounded-lg p-1.5 text-amd-muted transition hover:bg-red-500/10 hover:text-red-400 disabled:opacity-50"
                    title="Bỏ khai báo folder này"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Detection candidates */}
        {candidates !== null && (
          <div className="mt-4 rounded-xl border border-amd-border bg-amd-dark p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                Kết quả quét trên máy ({candidates.length} vị trí)
              </span>
              <button
                onClick={() => setCandidates(null)}
                className="rounded p-1 text-amd-muted hover:text-white"
                title="Đóng"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {candidates.length === 0 ? (
              <p className="py-2 text-xs text-amd-muted/80">
                Không tìm thấy folder nào khớp với tên game. Hãy thử <span className="font-semibold text-white">Tìm đường dẫn trên Web</span> hoặc <span className="font-semibold text-white">Chọn thư mục thủ công</span>.
              </p>
            ) : (
              <>
                <div className="max-h-48 space-y-1.5 overflow-y-auto">
                  {candidates.map((c) => {
                    const meta = CONFIDENCE_META[c.confidence] || CONFIDENCE_META.low;
                    const checked = selectedCandidates.has(c.path);
                    return (
                      <label
                        key={c.path}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-amd-card px-3 py-2 border border-amd-border/50 hover:border-amd-red/50"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = new Set(selectedCandidates);
                              if (checked) next.delete(c.path);
                              else next.add(c.path);
                              setSelectedCandidates(next);
                            }}
                            className="h-3.5 w-3.5 accent-amd-red"
                          />
                          <div className="min-w-0">
                            <div className="truncate font-mono text-[11px] text-amd-text" title={c.path}>
                              {c.path}
                            </div>
                            <div className="text-[10px] text-amd-muted">
                              {c.fileCount} file · {formatBytes(c.sizeBytes)}
                            </div>
                          </div>
                        </div>
                        <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${meta.className}`}>
                          {meta.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    onClick={handleAddSelected}
                    disabled={busy !== null || selectedCandidates.size === 0}
                    className="rounded-lg bg-amd-red px-4 py-1.5 text-xs font-bold text-white shadow transition hover:brightness-110 disabled:opacity-40"
                  >
                    {busy === 'addSelected' ? 'Đang thêm...' : `Thêm ${selectedCandidates.size} folder đã chọn`}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Web search candidates */}
        {webCandidates !== null && (
          <div className="mt-4 rounded-xl border border-sky-500/30 bg-amd-dark p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Globe className="h-3.5 w-3.5 text-sky-400" />
                Kết quả từ web ({webCandidates.filter((c) => c.selectable).length} vị trí khả dụng)
              </span>
              <button
                onClick={() => setWebCandidates(null)}
                className="rounded p-1 text-amd-muted hover:text-white"
                title="Đóng"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {webQuery && (
              <p className="mb-2 truncate font-mono text-[10px] text-amd-muted/70" title={webQuery}>
                🔎 {webQuery}
              </p>
            )}
            {webCandidates.length === 0 ? (
              <p className="py-2 text-xs text-amd-muted/80">
                Web không chỉ ra path nào cho game này. Thử <span className="font-semibold text-white">Chọn thư mục thủ công</span>.
              </p>
            ) : (
              <>
                <div className="max-h-52 space-y-1.5 overflow-y-auto">
                  {webCandidates.map((c, i) => {
                    const checked = webSelected.has(c.resolvedPath);
                    const isHint = !c.selectable;
                    return (
                      <label
                        key={`${c.resolvedPath}-${i}`}
                        className={`flex items-center justify-between gap-2 rounded-lg bg-amd-card px-3 py-2 border border-amd-border/50 ${isHint ? 'opacity-60' : 'cursor-pointer hover:border-sky-400/50'}`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isHint}
                            onChange={() => {
                              const next = new Set(webSelected);
                              if (checked) next.delete(c.resolvedPath);
                              else next.add(c.resolvedPath);
                              setWebSelected(next);
                            }}
                            className="h-3.5 w-3.5 accent-sky-400"
                          />
                          <div className="min-w-0">
                            <div className="truncate font-mono text-[11px] text-amd-text" title={c.resolvedPath}>
                              {c.resolvedPath}
                            </div>
                            {c.rawPath !== c.resolvedPath && (
                              <div className="truncate text-[10px] text-amd-muted" title={c.rawPath}>
                                ghi trên web: {c.rawPath}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {c.exists ? (
                            <span className="flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400">
                              <CheckCircle2 className="h-3 w-3" /> Có trên máy
                            </span>
                          ) : (
                            <span className="rounded border border-amd-border bg-amd-border px-1.5 py-0.5 text-[10px] text-amd-muted">
                              Chưa có
                            </span>
                          )}
                          <span className="max-w-32 truncate rounded bg-amd-border px-1.5 py-0.5 text-[10px] text-amd-muted" title={c.url}>
                            {c.source}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    onClick={handleAddWebSelected}
                    disabled={busy !== null || webSelected.size === 0}
                    className="rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-bold text-white shadow transition hover:brightness-110 disabled:opacity-40"
                  >
                    {busy === 'addWebSelected' ? 'Đang thêm...' : `Thêm ${webSelected.size} folder đã chọn`}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Step 2: Backup History (Local + Inline Google Drive Backups) */}
      <div className="rounded-2xl border border-amd-border bg-amd-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              2. Các bản Backup ({backups.length} trên máy{cloudBackups && cloudBackups.length > 0 ? ` · ${cloudBackups.length} trên Google Drive` : ''})
            </h3>
            <p className="mt-0.5 text-[11px] text-amd-muted">
              Bấm <span className="font-semibold text-white">Phục hồi</span> để đưa save quay lại trạng thái đã lưu, hoặc <span className="font-semibold text-sky-300">Tải về máy</span> nếu bản save đang ở trên Google Drive.
            </p>
          </div>
        </div>

        {/* Inline Google Drive Backups not yet on this machine */}
        {remoteOnlyCloudBackups.length > 0 && (
          <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-sky-300">
              <span className="flex items-center gap-2">
                <CloudDownload className="h-4 w-4 text-sky-400" />
                <span>Đang có {remoteOnlyCloudBackups.length} bản save trên Google Drive (chưa tải về máy này)</span>
              </span>
            </div>
            <div className="space-y-2">
              {remoteOnlyCloudBackups.map((cb) => (
                <div
                  key={cb.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/25 bg-amd-dark px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-bold text-white">{cb.slotTime.replace('_', ' ')}</div>
                    <div className="truncate font-mono text-[10px] text-amd-muted" title={cb.drivePath}>
                      ☁️ {cb.drivePath}
                    </div>
                  </div>
                  <button
                    onClick={() => handleDownloadCloudBackup(cb.drivePath)}
                    disabled={busy !== null}
                    className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-bold text-white shadow hover:bg-sky-500 disabled:opacity-50 transition"
                  >
                    {busy === `dlCloud-${cb.drivePath}` ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CloudDownload className="h-3.5 w-3.5" />
                    )}
                    <span>Tải về máy</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {backups.length === 0 ? (
          remoteOnlyCloudBackups.length === 0 && (
            <p className="rounded-xl border border-dashed border-amd-border bg-amd-dark/60 px-4 py-5 text-center text-xs text-amd-muted">
              Chưa có bản backup nào trên máy{cloudBackups && cloudBackups.length === 0 ? ' và Google Drive' : ''}. Hãy chọn thư mục save ở Bước 1 rồi bấm <span className="font-semibold text-white">Backup ngay</span> (hoặc chơi xong 1 phiên để app tự sao lưu).
            </p>
          )
        ) : (
          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {backups.map((b) => {
              const onDrive = Boolean(b.drive_synced_at) || cloudSlotSet.has(b.slot_time);
              return (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amd-dark px-3.5 py-2.5 border border-amd-border/60 hover:border-[#373c4e] transition"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="shrink-0 font-mono text-xs font-semibold text-amd-text">
                    {b.slot_time.replace('_', ' ')}
                  </span>
                  <span
                    className={`shrink-0 rounded border px-2 py-0.5 text-[10px] ${
                      TRIGGER_STYLE[b.trigger] || 'border-amd-border bg-amd-border text-amd-muted'
                    }`}
                  >
                    {TRIGGER_LABEL[b.trigger] || b.trigger}
                  </span>
                  {onDrive && (
                    <span className="shrink-0 rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-300" title={b.drive_synced_at ? `Đã đẩy lên Drive lúc ${b.drive_synced_at}` : 'Đã có trên Google Drive'}>
                      ☁️ Đã lên Drive
                    </span>
                  )}
                  {b.id === profileInfo?.hostBackupId && (
                    <span className="shrink-0 rounded border border-indigo-500/40 bg-indigo-500/10 px-1.5 py-0.5 text-[9px] font-bold text-indigo-400" title="Bản snapshot gốc của máy này">
                      Gốc máy
                    </span>
                  )}
                  {b.id === profileInfo?.myBackupId && (
                    <span className="shrink-0 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold text-emerald-400" title="Bản save của tôi được nạp lần gần nhất">
                      Của tôi
                    </span>
                  )}
                  {b.note && (
                    <span className="truncate max-w-xs text-[11px] text-amd-muted" title={b.note}>
                      {b.note}
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="mr-1.5 font-mono text-[11px] text-amd-muted">
                    {b.file_count} file · {formatBytes(b.size_bytes)}
                  </span>

                  {/* Primary Restore Button */}
                  <button
                    onClick={() => setRestoreTarget(b)}
                    disabled={busy !== null || isGameRunning}
                    className="flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-400 transition hover:bg-emerald-500/20 disabled:opacity-40"
                    title="Phục hồi các folder save về trạng thái của bản backup này"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Phục hồi</span>
                  </button>

                  {/* Upload to Drive */}
                  <button
                    onClick={() => handleUploadToDrive(b)}
                    disabled={busy !== null}
                    className={`flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                      onDrive
                        ? 'border-amd-border bg-amd-card text-amd-muted hover:border-sky-500/40 hover:text-sky-300'
                        : 'border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                    }`}
                    title={onDrive ? 'Đẩy lại bản backup này lên Google Drive' : 'Đẩy bản backup này lên Google Drive'}
                  >
                    {busy === `drive-${b.id}` ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <HardDriveUpload className="h-3.5 w-3.5" />
                    )}
                    <span>{onDrive ? 'Đẩy lại' : 'Đẩy lên Drive'}</span>
                  </button>

                  {/* Change Tag */}
                  <button
                    onClick={() => setTagModalBackup(b)}
                    disabled={busy !== null}
                    className="rounded-lg p-1.5 text-amd-muted transition hover:bg-amd-border hover:text-white disabled:opacity-50"
                    title="Đổi nhãn phân loại (Save của tôi / Save chủ máy / Thủ công)"
                  >
                    <Tag className="h-3.5 w-3.5" />
                  </button>

                  {/* Open Folder */}
                  <button
                    onClick={() => window.electronAPI.openSaveBackupFolder(b.id)}
                    className="rounded-lg p-1.5 text-amd-muted transition hover:bg-amd-border hover:text-white"
                    title="Mở folder backup trên máy"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>

                  {/* Delete */}
                  <button
                    onClick={() => handleDeleteBackup(b)}
                    disabled={busy !== null}
                    className="rounded-lg p-1.5 text-amd-muted transition hover:bg-red-500/10 hover:text-red-400 disabled:opacity-50"
                    title="Xóa bản backup khỏi máy"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Step 3: Profile Swapper (Host vs Personal Save) */}
      {(paths.length > 0 || backups.length > 0) && (
        <div className="rounded-2xl border border-indigo-500/25 bg-gradient-to-r from-indigo-950/30 via-amd-card to-amd-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div
                className={`p-2.5 rounded-xl border ${
                  profileInfo?.activeProfile === 'my_save'
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                    : profileInfo?.activeProfile === 'host'
                    ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-400'
                    : 'bg-amd-border border-[#373c4e] text-amd-muted'
                }`}
              >
                <ArrowLeftRight className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-amd-muted font-medium">Chế độ đổi hồ sơ Save (Chơi nhờ máy khác):</span>
                  {profileInfo?.activeProfile === 'my_save' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                      <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                      Save của tôi (Đang kích hoạt)
                    </span>
                  ) : profileInfo?.activeProfile === 'host' ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
                      <span className="h-2 w-2 rounded-full bg-indigo-400" />
                      Save gốc của máy này (Chủ máy)
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amd-border text-amd-muted">
                      Mặc định
                    </span>
                  )}
                  {isGameRunning && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                      <AlertCircle className="h-3 w-3" /> Game đang chạy (thoát game để đổi save)
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-amd-muted">
                  {profileInfo?.activeProfile === 'my_save'
                    ? 'Bạn đang chơi trên save cá nhân. Khi trả máy, bấm "Hoàn trả Save" để phục hồi nguyên trạng cho chủ máy.'
                    : 'Tạm cất save gốc của máy này và nạp save cá nhân của bạn vào để chơi, sau đó có thể hoàn trả nguyên vẹn.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {profileInfo?.activeProfile === 'my_save' ? (
                <button
                  onClick={handleRevertToHost}
                  disabled={busy !== null || isGameRunning}
                  className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-500 px-3.5 py-2 text-xs font-bold text-white shadow-md transition hover:brightness-110 disabled:opacity-40"
                >
                  {busy === 'revertHost' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  <span>Hoàn trả Save cho máy này</span>
                </button>
              ) : (
                <button
                  onClick={handleSwitchToMySave}
                  disabled={busy !== null || isGameRunning}
                  className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 px-3.5 py-2 text-xs font-bold text-white shadow-md transition hover:brightness-110 disabled:opacity-40"
                >
                  {busy === 'switchMySave' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                  )}
                  <span>Chuyển sang Save của tôi</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tag Edit Modal */}
      {tagModalBackup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-sm rounded-2xl border border-amd-border bg-amd-card p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Tag className="h-4 w-4 text-amber-400" />
                <span>Đổi nhãn phân loại Save</span>
              </h3>
              <button
                onClick={() => setTagModalBackup(null)}
                className="rounded-lg p-1 text-amd-muted hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-amd-muted">
              Chọn vai trò cho bản backup: <span className="font-mono text-white">{tagModalBackup.slot_time.replace('_', ' ')}</span>
            </p>
            <div className="space-y-2">
              <button
                onClick={() => handleUpdateTag(tagModalBackup.id, 'my_save')}
                className="w-full flex items-center justify-between p-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 text-xs font-semibold transition"
              >
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4" />
                  <span>Save của tôi (My Profile)</span>
                </div>
                {tagModalBackup.trigger === 'my_save' && <Check className="h-4 w-4" />}
              </button>
              <button
                onClick={() => handleUpdateTag(tagModalBackup.id, 'host_snapshot')}
                className="w-full flex items-center justify-between p-2.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400 hover:bg-indigo-500/20 text-xs font-semibold transition"
              >
                <div className="flex items-center gap-2">
                  <Laptop className="h-4 w-4" />
                  <span>Save chủ máy (Host Profile)</span>
                </div>
                {tagModalBackup.trigger === 'host_snapshot' && <Check className="h-4 w-4" />}
              </button>
              <button
                onClick={() => handleUpdateTag(tagModalBackup.id, 'manual')}
                className="w-full flex items-center justify-between p-2.5 rounded-xl border border-amd-border bg-amd-dark text-amd-muted hover:text-white text-xs font-medium transition"
              >
                <span>Sao lưu thủ công thông thường</span>
                {tagModalBackup.trigger === 'manual' && <Check className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cloud Drive Backups Modal */}
      {showCloudModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-lg rounded-2xl border border-amd-border bg-amd-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <CloudDownload className="h-5 w-5 text-sky-400" />
                <span>Bản save trên Google Drive</span>
              </h3>
              <button
                onClick={() => setShowCloudModal(false)}
                className="rounded-lg p-1 text-amd-muted hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-amd-muted">
              Danh sách các bản save đã đồng bộ trên Google Drive cá nhân của bạn. Bấm tải về để nạp vào Vault của máy này:
            </p>
            {cloudBackups === null || busy === 'cloudBackups' ? (
              <div className="flex items-center justify-center py-8 text-xs text-amd-muted gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                <span>Đang quét Google Drive...</span>
              </div>
            ) : cloudBackups.length === 0 ? (
              <div className="rounded-xl border border-amd-border bg-amd-dark p-6 text-center text-xs text-amd-muted">
                Chưa có bản save nào của game này trên Google Drive. Bạn có thể bấm nút Upload ở các bản backup cục bộ để tải lên Cloud.
              </div>
            ) : (
              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {cloudBackups.map((cb) => (
                  <div
                    key={cb.id}
                    className="flex items-center justify-between p-3 rounded-xl border border-amd-border bg-amd-dark"
                  >
                    <div>
                      <div className="font-mono text-xs font-semibold text-white">
                        {cb.slotTime.replace('_', ' ')}
                      </div>
                      <div className="font-mono text-[10px] text-amd-muted truncate max-w-xs" title={cb.drivePath}>
                        {cb.drivePath}
                      </div>
                    </div>
                    <button
                      onClick={() => handleDownloadCloudBackup(cb.drivePath)}
                      disabled={busy !== null}
                      className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-bold text-white shadow transition hover:brightness-110 disabled:opacity-50"
                    >
                      {busy === `dlCloud-${cb.drivePath}` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CloudDownload className="h-3.5 w-3.5" />
                      )}
                      <span>Tải về Vault</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end pt-2">
              <button
                onClick={() => setShowCloudModal(false)}
                className="rounded-lg border border-amd-border bg-amd-dark px-4 py-1.5 text-xs font-semibold text-amd-muted hover:text-white"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Swap Profile Result Modal */}
      {swapResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl border border-amd-border bg-amd-card p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              <span>
                {swapResult.targetProfile === 'my_save'
                  ? 'Đã chuyển sang Save của tôi!'
                  : swapResult.targetProfile === 'host'
                  ? 'Đã hoàn trả Save cho chủ máy!'
                  : 'Đã kích hoạt save thành công!'}
              </span>
            </h3>
            <p className="text-xs text-amd-muted leading-relaxed">
              {swapResult.targetProfile === 'my_save'
                ? 'GameVault đã snapshot an toàn save của máy này và nạp bản save cá nhân của bạn vào game. Bạn có thể mở game lên và tiếp tục hành trình!'
                : swapResult.targetProfile === 'host'
                ? 'GameVault đã lưu lại tiến độ bạn vừa chơi và phục hồi lại đúng file save gốc ban đầu của chủ máy. Máy đã sẵn sàng trả lại cho chủ!'
                : 'Dữ liệu save đã được nạp thành công vào game.'}
            </p>
            <div className="space-y-1 rounded-xl bg-amd-dark p-3 text-xs">
              <div className="font-semibold text-white text-[11px] mb-1">Chi tiết phục hồi:</div>
              {swapResult.restored.map((r, i) => (
                <div key={i} className="truncate font-mono text-[10px] text-emerald-400" title={r.sourcePath}>
                  ✓ {r.sourcePath} ({r.files} file)
                </div>
              ))}
              {swapResult.safetyBackupId !== null && (
                <div className="pt-1 text-[10px] text-amd-muted">
                  ✓ Đã tạo snapshot an toàn (ID #{swapResult.safetyBackupId})
                </div>
              )}
            </div>
            <div className="flex justify-end pt-1">
              <button
                onClick={() => setSwapResult(null)}
                className="rounded-lg bg-emerald-600 px-5 py-1.5 text-xs font-bold text-white shadow hover:brightness-110"
              >
                Tuyệt vời
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore confirmation modal */}
      {restoreTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl border border-amd-border bg-amd-card p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <RotateCcw className="h-5 w-5 text-emerald-400" />
              <span>Phục hồi save</span>
            </h3>
            <p className="text-xs leading-relaxed text-amd-muted">
              Copy dữ liệu từ bản backup <span className="font-mono text-white">{restoreTarget.slot_time.replace('_', ' ')}</span> về
              các folder save đã ghi trong manifest. Trước khi ghi đè, GameVault <span className="font-semibold text-white">tự backup an toàn</span> trạng thái save hiện tại — luôn có thể hoàn tác.
            </p>
            <div className="rounded-xl bg-amd-dark px-3 py-2 font-mono text-[10px] text-amd-muted break-all">
              {restoreTarget.backup_dir}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => setRestoreTarget(null)}
                className="rounded-lg border border-amd-border bg-amd-dark px-3 py-1.5 text-xs font-semibold text-amd-muted hover:text-white"
              >
                Hủy
              </button>
              <button
                onClick={handleRestoreConfirm}
                disabled={busy !== null}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white shadow hover:brightness-110 disabled:opacity-50"
              >
                {busy === 'restore' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                Phục hồi ngay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore result modal */}
      {restoreResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl border border-amd-border bg-amd-card p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              {restoreResult.errors.length === 0 ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : (
                <AlertCircle className="h-5 w-5 text-amber-400" />
              )}
              <span>{restoreResult.errors.length === 0 ? 'Phục hồi thành công' : 'Phục hồi hoàn tất (có cảnh báo)'}</span>
            </h3>
            <ul className="space-y-1 text-xs text-amd-muted">
              {restoreResult.restored.map((r, i) => (
                <li key={i} className="truncate font-mono text-[11px] text-emerald-400/90" title={r.sourcePath}>
                  ✓ {r.sourcePath} ({r.files} file)
                </li>
              ))}
              {restoreResult.errors.map((e, i) => (
                <li key={`e${i}`} className="text-amber-400/90">⚠ {e}</li>
              ))}
            </ul>
            {restoreResult.safetyBackupId !== null && (
              <p className="text-[10px] text-amd-muted/80">
                Đã tạo backup an toàn của save hiện tại trước khi phục hồi (xem trong lịch sử với nhãn "An toàn tự động").
              </p>
            )}
            <div className="flex justify-end pt-1">
              <button
                onClick={() => setRestoreResult(null)}
                className="rounded-lg bg-amd-red px-4 py-1.5 text-xs font-bold text-white shadow hover:brightness-110"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Generic confirm modal */}
      {confirmState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl border border-amd-border bg-amd-card p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-amber-400" />
              <span>{confirmState.title}</span>
            </h3>
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-amd-muted">{confirmState.message}</p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => setConfirmState(null)}
                className="rounded-lg border border-amd-border bg-amd-dark px-3 py-1.5 text-xs font-semibold text-amd-muted hover:text-white"
              >
                Hủy
              </button>
              <button
                onClick={confirmState.onConfirm}
                disabled={busy !== null}
                className="flex items-center gap-1.5 rounded-lg bg-amd-red px-4 py-1.5 text-xs font-bold text-white shadow hover:brightness-110 disabled:opacity-50"
              >
                {busy !== null && busy.startsWith('delete') ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
