import React, { useState, useEffect } from 'react';
import { ConfirmModal } from './ConfirmModal.js';
import {
  X,
  Zap,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FolderSync,
  FileImage,
  ArrowRight,
  HardDrive,
  Cloud,
  UploadCloud,
  DownloadCloud,
  RefreshCw,
  Trophy,
  Gamepad2,
  ShieldCheck,
  ExternalLink,
  Search,
  Square,
} from 'lucide-react';
import type {
  ScreenshotSyncSummary,
  Game,
  LibrarySyncResult,
  DriveMediaSyncResult,
  DriveMediaRestoreResult,
  DriveMediaGameEntry,
  DriveStorageQuota,
  DriveMediaProgress,
  AuthStatus,
  GoogleDriveDesktopStatus,
} from '../../shared/types.js';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatQuotaFree(limitBytes: number, usageBytes: number): string | null {
  if (!limitBytes || limitBytes <= 0) return null;
  const freeBytes = Math.max(0, limitBytes - usageBytes);
  const tb = freeBytes / (1024 * 1024 * 1024 * 1024);
  if (tb >= 1) return `${tb.toFixed(2)} TB`;
  const gb = freeBytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return formatBytes(freeBytes);
}

export interface SyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialTab?: SyncTab;
}

export type SyncTab = 'library' | 'drive_media' | 'local_f6';

export const SyncModal: React.FC<SyncModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  initialTab,
}) => {
  const [activeTab, setActiveTab] = useState<SyncTab>(initialTab || 'library');

  useEffect(() => {
    if (initialTab && isOpen) {
      setActiveTab(initialTab);
    }
  }, [initialTab, isOpen]);

  // Auth status
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);

  // Tab 1: Library Cloud Sync State
  const [libraryLoading, setLibraryLoading] = useState<boolean>(false);
  const [driveSyncSummary, setDriveSyncSummary] = useState<string | null>(null);
  const [libraryResult, setLibraryResult] = useState<LibrarySyncResult | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  // Tab 2: Drive Media Sync State
  const [driveUploading, setDriveUploading] = useState<boolean>(false);
  const [driveDownloading, setDriveDownloading] = useState<boolean>(false);
  const [driveResult, setDriveResult] = useState<string | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [storageQuota, setStorageQuota] = useState<DriveStorageQuota | null>(null);
  const [quotaLoading, setQuotaLoading] = useState<boolean>(false);
  const [driveDesktopStatus, setDriveDesktopStatus] = useState<GoogleDriveDesktopStatus | null>(null);
  const [driveProgress, setDriveProgress] = useState<DriveMediaProgress | null>(null);
  const [driveGames, setDriveGames] = useState<DriveMediaGameEntry[]>([]);
  const [driveGamesLoading, setDriveGamesLoading] = useState<boolean>(false);
  const [driveGamesError, setDriveGamesError] = useState<string | null>(null);
  const [selectedDriveGames, setSelectedDriveGames] = useState<string[]>([]);
  const [driveGameSearch, setDriveGameSearch] = useState<string>('');
  const [confirmPullAllOpen, setConfirmPullAllOpen] = useState<boolean>(false);

  // Tab 3: Local F6 Screenshot Sync State
  const [dryRun, setDryRun] = useState<boolean>(false);
  const [f6Loading, setF6Loading] = useState<boolean>(false);
  const [assigning, setAssigning] = useState<boolean>(false);
  const [f6Error, setF6Error] = useState<string | null>(null);
  const [f6Summary, setF6Summary] = useState<ScreenshotSyncSummary | null>(null);
  const [gamesList, setGamesList] = useState<Game[]>([]);
  const [selectedTargetGameId, setSelectedTargetGameId] = useState<number | null>(null);

  // Fetch Drive Storage Quota
  const fetchQuota = async () => {
    if (window.electronAPI?.getDriveStorageQuota) {
      setQuotaLoading(true);
      try {
        const q = await window.electronAPI.getDriveStorageQuota();
        setStorageQuota(q);
      } catch (err) {
        console.warn('Failed to fetch Drive storage quota:', err);
      } finally {
        setQuotaLoading(false);
      }
    }
  };

  // Fetch per-game list from Google Drive
  const fetchDriveGames = async () => {
    if (!window.electronAPI?.listDriveMediaGames) return;
    setDriveGamesLoading(true);
    setDriveGamesError(null);
    try {
      const list = await window.electronAPI.listDriveMediaGames();
      setDriveGames(list || []);
    } catch (err: any) {
      console.warn('Failed to list Drive media games:', err);
      setDriveGamesError(err?.message || 'Không thể tải danh sách game trên Google Drive.');
    } finally {
      setDriveGamesLoading(false);
    }
  };

  const handleRescanDriveDesktop = async () => {
    try {
      if (window.electronAPI?.detectGoogleDriveDesktop) {
        const st = await window.electronAPI.detectGoogleDriveDesktop();
        setDriveDesktopStatus(st);
      }
    } catch (err) {
      console.warn('Failed to detect Google Drive Desktop:', err);
    }
    void fetchDriveGames();
  };

  // Check auth, quota, games and subscribe to progress
  useEffect(() => {
    if (isOpen) {
      if (window.electronAPI?.getAuthStatus) {
        window.electronAPI.getAuthStatus().then((s) => {
          setAuthStatus(s);
          if (s.loggedIn) fetchQuota();
        }).catch(console.error);
      }
      if (window.electronAPI?.getGames) {
        window.electronAPI.getGames().then((games) => {
          setGamesList(games || []);
        }).catch(console.error);
      }
      if (window.electronAPI?.detectGoogleDriveDesktop) {
        window.electronAPI.detectGoogleDriveDesktop().then((st) => {
          setDriveDesktopStatus(st);
        }).catch(console.error);
      }

      const unsub = window.electronAPI?.onDriveMediaProgress?.((p) => {
        setDriveProgress(p);
        const isActive = p.percent < 100 && (p.total > 0 || Boolean(p.currentFile && p.currentFile !== 'Hoàn tất'));
        if (isActive) {
          if (p.type === 'upload') setDriveUploading(true);
          if (p.type === 'download') setDriveDownloading(true);
        }
      });

      if (window.electronAPI?.getActiveMediaSyncStatus) {
        window.electronAPI.getActiveMediaSyncStatus().then((status) => {
          if (status.isRunning) {
            if (status.type === 'upload') setDriveUploading(true);
            if (status.type === 'download') setDriveDownloading(true);
            if (status.progress) setDriveProgress(status.progress);
          } else if (status.result) {
            if (status.type === 'upload') {
              const res = status.result;
              const formattedSize = res.bytesUploaded >= 1024 * 1024 * 1024
                ? `${(res.bytesUploaded / (1024 * 1024 * 1024)).toFixed(2)} GB`
                : `${(res.bytesUploaded / (1024 * 1024)).toFixed(1)} MB`;
              let msg = '';
              if (res.filesUploaded > 0) {
                msg = `Đã sao lưu thành công ${res.filesUploaded} file media (${formattedSize}) từ ${res.gamesProcessed} game lên Google Drive!`;
              } else {
                msg = `Toàn bộ ảnh & video từ ${res.gamesProcessed} game đã đồng bộ trên Google Drive từ trước (Các ảnh F6 vừa chụp đã tự động có trên ổ G:).`;
              }
              if (res.errors && res.errors.length > 0) {
                msg += ` (Có ${res.errors.length} file gặp lỗi tải)`;
              }
              setDriveResult(msg);
            }
          }
        }).catch(console.error);
      }

      return () => {
        unsub?.();
      };
    }
  }, [isOpen]);

  // Refresh Drive storage quota and game list whenever the Drive tab is selected
  useEffect(() => {
    if (isOpen && activeTab === 'drive_media' && authStatus?.loggedIn) {
      fetchQuota();
      void fetchDriveGames();
    }
  }, [isOpen, activeTab, authStatus?.loggedIn]);

  const [overwriteConfirmOpen, setOverwriteConfirmOpen] = useState(false);

  if (!isOpen) return null;

  // Handler: Sync Library with Cloudflare D1
  const handleSyncLibrary = async (mode: 'merge' | 'overwrite' = 'merge', confirmedOverwrite = false) => {
    if (mode === 'overwrite' && !confirmedOverwrite) {
      setOverwriteConfirmOpen(true);
      return;
    }

    setLibraryLoading(true);
    setLibraryError(null);
    setLibraryResult(null);
    setDriveSyncSummary(null);

    try {
      if (window.electronAPI?.syncLibrary) {
        const res = await window.electronAPI.syncLibrary({ mode });
        setLibraryResult(res);

        // Delta-sync unsynced save backups & new media to Google Drive (only when auto Drive sync is enabled)
        let autoDriveSync = false;
        try {
          const settings = await window.electronAPI?.getSettings?.();
          autoDriveSync = settings?.autoDriveSyncEnabled === true;
        } catch {}
        const notes: string[] = [];
        if (autoDriveSync) {
          if (window.electronAPI?.syncUnsyncedSaveBackupsToDrive) {
            try {
              const saveRes = await window.electronAPI.syncUnsyncedSaveBackupsToDrive();
              if (saveRes.backupsUploaded > 0) {
                notes.push(`Đã đẩy ${saveRes.backupsUploaded} bản save mới (${saveRes.filesUploaded} file) lên Drive`);
              } else if (saveRes.errors.length === 0) {
                notes.push('Save game đã đồng bộ');
              } else {
                notes.push(`Save Drive lỗi: ${saveRes.errors[0]}`);
              }
            } catch (e: any) {
              notes.push(`Save Drive bỏ qua: ${e?.message || 'chưa cấp quyền Drive'}`);
            }
          }
          if (window.electronAPI?.uploadMediaToDrive) {
            try {
              const mediaRes = await window.electronAPI.uploadMediaToDrive();
              if (mediaRes.filesUploaded > 0) {
                notes.push(`Đã đẩy ${mediaRes.filesUploaded} ảnh/video mới lên Drive`);
              } else if (!mediaRes.errors?.length) {
                notes.push('Ảnh/video đã đồng bộ');
              }
            } catch (e: any) {
              notes.push(`Media Drive bỏ qua: ${e?.message || 'chưa cấp quyền Drive'}`);
            }
          }
        }
        if (notes.length > 0) {
          setDriveSyncSummary(notes.join(' · '));
        }

        onSuccess();
      } else {
        throw new Error('API đồng bộ thư viện chưa khả dụng.');
      }
    } catch (err: any) {
      console.error('Library sync error:', err);
      setLibraryError(err?.message || 'Không thể đồng bộ thư viện lên Cloudflare.');
    } finally {
      setLibraryLoading(false);
    }
  };

  // Handler: Upload Media to Google Drive (auto Drive Desktop or forced drive.file API)
  const handleUploadMediaToDrive = async (forceApi = false) => {
    setDriveUploading(true);
    setDriveProgress(null);
    setDriveError(null);
    setDriveResult(null);

    try {
      if (window.electronAPI?.uploadMediaToDrive) {
        const res: DriveMediaSyncResult = await window.electronAPI.uploadMediaToDrive(
          forceApi ? { forceApi: true } : undefined
        );
        const formattedSize = res.bytesUploaded >= 1024 * 1024 * 1024
          ? `${(res.bytesUploaded / (1024 * 1024 * 1024)).toFixed(2)} GB`
          : `${(res.bytesUploaded / (1024 * 1024)).toFixed(1)} MB`;
        let msg = '';
        if (res.filesUploaded > 0) {
          msg = forceApi
            ? `Đã đẩy ${res.filesUploaded} file media (${formattedSize}) từ ${res.gamesProcessed} game lên Drive API (GameVault/Media)!`
            : `Đã sao lưu thành công ${res.filesUploaded} file media (${formattedSize}) từ ${res.gamesProcessed} game lên Google Drive!`;
        } else {
          msg = forceApi
            ? `Toàn bộ ảnh & video từ ${res.gamesProcessed} game đã có trên Drive API (GameVault/Media).`
            : `Toàn bộ ảnh & video từ ${res.gamesProcessed} game đã đồng bộ trên Google Drive từ trước.`;
        }
        if (res.errors && res.errors.length > 0) {
          msg += ` (Có ${res.errors.length} file gặp lỗi tải)`;
        }
        setDriveResult(msg);
        fetchQuota();
        void fetchDriveGames();
        onSuccess();
      } else {
        throw new Error('API Google Drive media chưa khả dụng.');
      }
    } catch (err: any) {
      console.error('Drive upload media error:', err);
      setDriveError(err?.message || 'Không thể tải media lên Google Drive.');
    } finally {
      setDriveUploading(false);
      setDriveProgress(null);
      fetchQuota();
    }
  };

  // Handler: Download Media from Google Drive (all or selected games)
  const handleDownloadMediaFromDrive = async (gameTitles?: string[]) => {
    setDriveDownloading(true);
    setDriveProgress(null);
    setDriveError(null);
    setDriveResult(null);

    try {
      if (window.electronAPI?.downloadMediaFromDrive) {
        const options = gameTitles && gameTitles.length > 0 ? { gameTitles } : undefined;
        const res: DriveMediaRestoreResult = await window.electronAPI.downloadMediaFromDrive(options);
        if (res.cancelled) {
          setDriveResult(
            `Đã dừng kéo ảnh từ Drive (đã tải ${res.filesDownloaded} file về "${res.localBaseDir}").`
          );
        } else if (!res.gamesRestored) {
          setDriveError(
            res.desktopDriveMissing
              ? 'Chưa tìm thấy ảnh trên Drive API. Hãy tải Google Drive for Desktop để kéo từ ổ Drive, hoặc bấm "Đẩy qua Drive API" trên máy gốc.'
              : 'Chưa tìm thấy ảnh/video trên Drive API (GameVault/Media) hoặc ổ Google Drive Desktop.'
          );
        } else {
          setDriveResult(
            `Đã kéo thành công ${res.filesDownloaded} file media về thư mục "${res.localBaseDir}" (từ ${res.gamesRestored} game)!`
          );
        }
        fetchQuota();
        void fetchDriveGames();
        onSuccess();
      } else {
        throw new Error('API Google Drive media chưa khả dụng.');
      }
    } catch (err: any) {
      console.error('Drive download media error:', err);
      setDriveError(err?.message || 'Không thể kéo file từ Google Drive về máy.');
    } finally {
      setDriveDownloading(false);
      setDriveProgress(null);
      fetchQuota();
    }
  };

  const handleCancelDriveMediaSync = async () => {
    try {
      await window.electronAPI?.cancelDriveMediaSync?.();
    } catch (err) {
      console.warn('Cancel drive media sync failed:', err);
    }
  };

  // Handler: Local F6 sync
  const handleF6Sync = async (isDryRun: boolean) => {
    setF6Loading(true);
    setF6Error(null);
    setF6Summary(null);

    try {
      if (window.electronAPI?.syncScreenshots) {
        const res = await window.electronAPI.syncScreenshots({ dryRun: isDryRun });
        setF6Summary(res);
        if (!isDryRun && res.moved > 0) {
          let autoDriveSync = false;
          try {
            const settings = await window.electronAPI?.getSettings?.();
            autoDriveSync = settings?.autoDriveSyncEnabled === true;
          } catch {}
          if (autoDriveSync && window.electronAPI?.uploadMediaToDrive) {
            window.electronAPI.uploadMediaToDrive().catch(console.error);
          }
          onSuccess();
        }
      } else {
        throw new Error('API Electron không khả dụng.');
      }
    } catch (err: any) {
      console.error('Screenshot sync error:', err);
      setF6Error(err?.message || 'Không thể quét hoặc đồng bộ ảnh chụp màn hình');
    } finally {
      setF6Loading(false);
    }
  };

  const handleAssignUnmatched = async () => {
    if (!selectedTargetGameId || !f6Summary?.unmatched || f6Summary.unmatched.length === 0) return;
    setAssigning(true);
    setF6Error(null);

    try {
      if (window.electronAPI?.syncScreenshots) {
        const res = await window.electronAPI.syncScreenshots({
          dryRun: false,
          targetGameId: selectedTargetGameId,
          unmatchedFiles: f6Summary.unmatched.map((u) => u.file),
        });
        setF6Summary(res);
        onSuccess();
      }
    } catch (err: any) {
      console.error('Failed to assign unmatched screenshots:', err);
      setF6Error(err?.message || 'Không thể gán ảnh vào game đã chọn');
    } finally {
      setAssigning(false);
    }
  };

  const isLoggedIn = authStatus?.loggedIn;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
      <div className="relative flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-amd-border bg-amd-card shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-amd-border px-6 py-4 bg-amd-dark">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amd-red/20 border border-amd-red/40">
              <RefreshCw className="h-5 w-5 text-amd-red" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Trung tâm Đồng bộ (Cloud &amp; Drive)</h2>
              <p className="text-xs text-amd-muted">
                Đồng bộ toàn bộ game (Gần đây, Wishlist, Phá đảo, Bỏ dở...) &amp; sao lưu ảnh/video lên Drive
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-amd-muted hover:bg-amd-red/20 hover:text-amd-red transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-amd-border bg-[#12141c] px-6">
          <button
            onClick={() => setActiveTab('library')}
            className={`flex items-center gap-2 border-b-2 py-3 px-3 text-xs font-bold transition-all ${
              activeTab === 'library'
                ? 'border-amd-red text-white'
                : 'border-transparent text-amd-muted hover:text-amd-text'
            }`}
          >
            <Cloud className="h-4 w-4 text-sky-400" />
            <span>Thư viện Game (Cloud)</span>
          </button>

          <button
            onClick={() => setActiveTab('drive_media')}
            className={`flex items-center gap-2 border-b-2 py-3 px-3 text-xs font-bold transition-all ${
              activeTab === 'drive_media'
                ? 'border-emerald-500 text-white'
                : 'border-transparent text-amd-muted hover:text-amd-text'
            }`}
          >
            <HardDrive className="h-4 w-4 text-emerald-400" />
            <span>Ảnh &amp; Video (Google Drive)</span>
          </button>

          <button
            onClick={() => setActiveTab('local_f6')}
            className={`flex items-center gap-2 border-b-2 py-3 px-3 text-xs font-bold transition-all ${
              activeTab === 'local_f6'
                ? 'border-amber-500 text-white'
                : 'border-transparent text-amd-muted hover:text-amd-text'
            }`}
          >
            <Zap className="h-4 w-4 text-amber-400" />
            <span>Gom ảnh F6</span>
          </button>
        </div>

        {/* Always-visible Google Drive Storage Quota Strip */}
        {isLoggedIn && (() => {
          const freeText = storageQuota ? formatQuotaFree(storageQuota.limitBytes, storageQuota.usageBytes) : null;
          const drivePathLabel = driveDesktopStatus?.suggestedMediaDir || 'Drive của tôi / GameVault';
          const pct = storageQuota?.percentUsed || 0;
          return (
            <div className="border-b border-amd-border bg-amd-dark/90 px-6 py-2.5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <HardDrive className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span className="font-bold text-white shrink-0">Google Drive</span>
                  <span className="hidden sm:inline text-[11px] text-amd-muted truncate" title={drivePathLabel}>
                    ({drivePathLabel})
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {quotaLoading ? (
                    <span className="text-[11px] text-amd-muted flex items-center gap-1.5 font-mono">
                      <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
                      <span>Đang đọc dung lượng...</span>
                    </span>
                  ) : storageQuota ? (
                    <>
                      <span className="font-mono text-[11px] text-amd-muted">
                        Đã dùng <strong className="text-white">{storageQuota.formattedUsage}</strong> / {storageQuota.formattedLimit}
                      </span>
                      {freeText && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-300 border border-emerald-500/30">
                          Còn trống {freeText}
                        </span>
                      )}
                      <span className="rounded bg-amd-card px-1.5 py-0.5 font-mono text-[10px] font-bold text-amd-muted border border-amd-border">
                        {pct}%
                      </span>
                    </>
                  ) : (
                    <button
                      onClick={fetchQuota}
                      className="text-[11px] text-emerald-400 hover:underline flex items-center gap-1"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>Kiểm tra dung lượng</span>
                    </button>
                  )}
                  <button
                    onClick={fetchQuota}
                    disabled={quotaLoading}
                    className="rounded p-1 text-amd-muted hover:text-emerald-400 hover:bg-amd-card disabled:opacity-50 transition-colors"
                    title="Làm mới dung lượng Drive"
                  >
                    <RefreshCw className={`h-3 w-3 ${quotaLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1e2230]">
                <div
                  className={`h-full transition-all duration-300 ${
                    pct > 90
                      ? 'bg-rose-500'
                      : pct > 75
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(storageQuota ? 1 : 0, pct))}%` }}
                />
              </div>
            </div>
          );
        })()}

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* ======================================================== */}
          {/* TAB 1: THƯ VIỆN GAME CLOUD                               */}
          {/* ======================================================== */}
          {activeTab === 'library' && (
            <div className="space-y-4 animate-in fade-in">
              {/* Login Banner */}
              {!isLoggedIn ? (
                <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-300">
                  <AlertCircle className="h-5 w-5 shrink-0 text-amber-400" />
                  <div>
                    <div className="font-bold text-white mb-0.5">Bạn chưa đăng nhập Google</div>
                    <p className="text-amd-muted">
                      Vui lòng bấm nút <strong>Đăng nhập</strong> ở góc trên bên phải thanh Navbar trước để kết nối tài khoản Cloudflare &amp; Google Drive của bạn.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="h-5 w-5 text-emerald-400" />
                    <div>
                      <div className="font-bold text-white">
                        Đang kết nối: {authStatus?.profile?.displayName || authStatus?.profile?.email}
                      </div>
                      <div className="text-[11px] text-amd-muted">
                        Sẵn sàng đồng bộ 2 chiều với Cloudflare D1
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* All status badges indicator */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amd-border/70 bg-amd-dark/80 px-3.5 py-2.5 text-[11px]">
                <span className="font-bold text-white shrink-0">Hỗ trợ đồng bộ 100% các trạng thái:</span>
                <span className="rounded bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-sky-400 font-semibold">🎮 Gần đây</span>
                <span className="rounded bg-purple-500/15 border border-purple-500/30 px-2 py-0.5 text-purple-400 font-semibold">🎯 Wishlist (Chờ chơi)</span>
                <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-emerald-400 font-semibold">🏆 Phá đảo</span>
                <span className="rounded bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-amber-400 font-semibold">⏸️ Tạm dừng</span>
                <span className="rounded bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 text-rose-400 font-semibold">🚫 Bỏ dở</span>
              </div>

              {libraryError && (
                <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-400">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{libraryError}</span>
                </div>
              )}

              {/* Sync Result */}
              {libraryResult && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3">
                  <div className="flex items-center justify-between text-emerald-400 font-bold text-sm">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-5 w-5" />
                      <span>
                        {libraryResult.authoritativePull
                          ? 'Đã kéo lại toàn bộ dữ liệu chuẩn từ Cloud!'
                          : 'Đồng bộ thư viện thành công!'}
                      </span>
                    </div>
                    <span className="text-xs font-mono text-amd-muted">
                      Tổng: {libraryResult.totalCount} game trên Cloud
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                    <div className="rounded-lg bg-amd-dark p-2.5 border border-amd-border">
                      <div className="text-amd-muted text-[10px] uppercase font-bold">Đã đẩy lên Cloud</div>
                      <div className="text-base font-bold text-sky-400">{libraryResult.pushed}</div>
                    </div>
                    <div className="rounded-lg bg-amd-dark p-2.5 border border-amd-border">
                      <div className="text-amd-muted text-[10px] uppercase font-bold">Kéo mới về máy</div>
                      <div className="text-base font-bold text-emerald-400">{libraryResult.pulled}</div>
                    </div>
                    <div className="rounded-lg bg-amd-dark p-2.5 border border-amd-border">
                      <div className="text-amd-muted text-[10px] uppercase font-bold">Cập nhật giờ / status</div>
                      <div className="text-base font-bold text-amber-400">{libraryResult.updated}</div>
                    </div>
                    <div className="rounded-lg bg-amd-dark p-2.5 border border-amd-border">
                      <div className="text-amd-muted text-[10px] uppercase font-bold">Đã phá đảo</div>
                      <div className="text-base font-bold text-purple-400 flex items-center justify-center gap-1">
                        <Trophy className="h-3.5 w-3.5" />
                        <span>{libraryResult.completedCount}</span>
                      </div>
                    </div>
                  </div>

                  {/* Status Breakdown Pills */}
                  {libraryResult.stats && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amd-dark px-3 py-2 border border-amd-border text-[11px]">
                      <span className="text-amd-muted font-semibold">Phân loại trên Cloud:</span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sky-400 font-medium">🎮 Gần đây: <strong>{libraryResult.stats.playing}</strong></span>
                        <span className="text-purple-400 font-medium">🎯 Wishlist: <strong>{libraryResult.stats.backlog}</strong></span>
                        <span className="text-emerald-400 font-medium">🏆 Phá đảo: <strong>{libraryResult.stats.completed}</strong></span>
                        <span className="text-amber-400 font-medium">⏸️ Tạm dừng: <strong>{libraryResult.stats.paused}</strong></span>
                        <span className="text-rose-400 font-medium">🚫 Bỏ dở: <strong>{libraryResult.stats.dropped}</strong></span>
                      </div>
                    </div>
                  )}

                  {driveSyncSummary && (
                    <div className="rounded-lg bg-amd-dark px-3 py-2 border border-amd-border text-[11px] text-sky-300">
                      ☁️ Google Drive: {driveSyncSummary}
                    </div>
                  )}
                </div>
              )}

              {/* Explanatory Info Card */}
              <div className="rounded-xl border border-amd-border bg-amd-dark p-4 text-xs text-amd-muted space-y-2.5">
                <div className="flex items-center gap-2 font-bold text-white">
                  <Gamepad2 className="h-4 w-4 text-amd-red" />
                  <span>Quy tắc đồng bộ thư viện giữa các máy tính:</span>
                </div>
                <ul className="list-disc pl-5 space-y-1.5 text-[11px]">
                  <li>
                    <strong>Đồng bộ tất cả 5 trạng thái game:</strong> Toàn bộ game thuộc các danh mục <em>Wishlist (Chờ chơi), Gần đây, Bỏ dở, Tạm dừng, Phá đảo</em> đều được đồng bộ 2 chiều đầy đủ giữa tất cả các máy tính của bạn.
                  </li>
                  <li>
                    <strong>Bảo toàn trạng thái Phá đảo (Completed):</strong> Nếu game đã được đánh dấu là <em>Phá đảo</em> ở bất kỳ máy nào, trạng thái đó được giữ nguyên vĩnh viễn trên cloud, không bao giờ bị máy khác vô tình ghi đè hạ bậc.
                  </li>
                  <li>
                    <strong>Thời gian chơi (Playtime):</strong> Luôn giữ mức giờ chơi cao nhất (MAX), đảm bảo không bao giờ bị thụt lùi khi chuyển đổi máy tính.
                  </li>
                  <li>
                    <strong>Kéo về máy mới 100%:</strong> Khi mở app ở máy mới và bấm đồng bộ, toàn bộ danh sách game, bìa, banner, điểm số cá nhân và ghi chú sẽ được kéo về đầy đủ.
                  </li>
                </ul>
              </div>

              {/* Sync Buttons */}
              <div className="pt-2 space-y-2">
                <button
                  onClick={() => handleSyncLibrary('merge')}
                  disabled={libraryLoading || !isLoggedIn}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-5 py-3 text-xs font-bold text-white shadow-lg shadow-sky-500/25 hover:brightness-110 active:scale-95 disabled:opacity-50 transition-all"
                >
                  {libraryLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Đang đồng bộ tất cả thay đổi (Cloud + Save + Media)...</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-4 w-4" />
                      <span>Đồng bộ tất cả ngay (Thư viện · Save · Ảnh)</span>
                    </>
                  )}
                </button>

                <button
                  onClick={() => handleSyncLibrary('overwrite')}
                  disabled={libraryLoading || !isLoggedIn}
                  className="w-full flex items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 active:scale-95 disabled:opacity-50 transition-all"
                  title="Dùng dữ liệu máy này làm bản chuẩn duy nhất, xóa dữ liệu lệch trên Cloud để máy khác tự kéo về"
                >
                  <UploadCloud className="h-4 w-4" />
                  <span>Đặt máy này làm chuẩn (Ghi đè Cloud)</span>
                </button>
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* TAB 2: ẢNH CHỤP SCREENSHOTS GOOGLE DRIVE                 */}
          {/* ======================================================== */}
          {activeTab === 'drive_media' && (
            <div className="space-y-4 animate-in fade-in">
              {!isLoggedIn && (
                <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-300">
                  <AlertCircle className="h-5 w-5 shrink-0 text-amber-400" />
                  <div>
                    <div className="font-bold text-white mb-0.5">Cần đăng nhập Google</div>
                    <p className="text-amd-muted">
                      Google Drive dùng tài khoản Google cá nhân của bạn để lưu ảnh &amp; video an toàn trong không gian riêng tư.
                    </p>
                  </div>
                </div>
              )}

              {/* Drive Storage Quota is shown in the persistent header strip above */}

              {/* Real-time Transfer Progress Box (Upload or Download) */}
              {(driveUploading || driveDownloading) && (
                <div className="rounded-xl border border-emerald-500/50 bg-emerald-500/10 p-4 space-y-3 animate-in fade-in">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 font-bold text-white">
                      <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                      <span>
                        {driveUploading ? 'Đang đẩy ảnh & video lên Google Drive (đa luồng)...' : 'Đang kéo ảnh & video từ Google Drive về máy (đa luồng)...'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-emerald-400">
                        {driveProgress ? `${driveProgress.percent}%` : 'Đang chuẩn bị...'}
                      </span>
                      {driveDownloading && (
                        <button
                          type="button"
                          onClick={handleCancelDriveMediaSync}
                          className="flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-bold text-rose-300 hover:bg-rose-500/30 transition-colors"
                          title="Dừng tiến trình kéo từ Drive"
                        >
                          <Square className="h-3 w-3 fill-rose-300" />
                          <span>Dừng / Hủy</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Transfer Progress Bar */}
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-amd-dark border border-amd-border">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(0, driveProgress?.percent || 0))}%` }}
                    />
                  </div>

                  {/* File & Game Info */}
                  <div className="flex flex-col gap-1 text-[11px]">
                    {driveProgress ? (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-white font-semibold truncate max-w-[58%]">
                            🎮 {driveProgress.currentGame}
                          </span>
                          <div className="flex items-center gap-2 font-mono shrink-0">
                            {driveProgress.formattedSpeed && (
                              <span className="text-teal-300 font-bold bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/30 text-[10px]">
                                ⚡ {driveProgress.formattedSpeed}
                              </span>
                            )}
                            <span className="font-bold text-emerald-300 text-xs">
                              {driveProgress.current} / {driveProgress.total} file
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-amd-muted pt-0.5">
                          <span className="font-mono truncate max-w-[52%]" title={driveProgress.currentFile}>
                            📄 {driveProgress.currentFile}
                          </span>
                          <span className="font-mono font-bold text-emerald-400 shrink-0">
                            {driveProgress.formattedTransferred && driveProgress.formattedTotal
                              ? `${driveProgress.formattedTransferred} / ${driveProgress.formattedTotal}`
                              : driveProgress.bytesTransferred > 0
                              ? `${(driveProgress.bytesTransferred / (1024 * 1024)).toFixed(1)} MB`
                              : ''}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="text-[11px] text-amd-muted italic flex items-center gap-1.5">
                        <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
                        <span>Đang quét danh sách file và so khớp với Drive (bỏ qua file đã tải)...</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {driveError && (
                <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-400">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{driveError}</span>
                </div>
              )}

              {driveResult && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs font-bold text-emerald-400">
                  <CheckCircle2 className="h-5 w-5 shrink-0" />
                  <span>{driveResult}</span>
                </div>
              )}

              {/* Per-Game / Multi-Game Drive Selector */}
              {isLoggedIn && (() => {
                const totalDriveBytes = driveGames.reduce((acc, g) => acc + g.totalBytes, 0);
                const totalMissingBytes = driveGames.reduce((acc, g) => acc + g.missingBytes, 0);
                const totalMissingFiles = driveGames.reduce((acc, g) => acc + g.missingFilesCount, 0);
                const selectedEntries = driveGames.filter((g) => selectedDriveGames.includes(g.folderName));
                const selectedMissingBytes = selectedEntries.reduce((acc, g) => acc + g.missingBytes, 0);
                const selectedMissingFiles = selectedEntries.reduce((acc, g) => acc + g.missingFilesCount, 0);
                const query = driveGameSearch.trim().toLowerCase();
                const visibleDriveGames = query
                  ? driveGames.filter((g) => g.folderName.toLowerCase().includes(query))
                  : driveGames;

                return (
                  <>
                    {!driveDesktopStatus?.mountedDrive && (
                      <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-bold text-white">Chưa phát hiện Google Drive for Desktop trên máy này</div>
                            <p className="text-[11px] text-sky-100/80">
                              Nếu ảnh được đồng bộ qua ổ Drive từ máy khác, hãy cài Google Drive for Desktop rồi đăng nhập cùng Gmail để tự nhận ổ ảo và kéo đúng cấu trúc thư mục game.
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void window.electronAPI?.openExternalUrl?.('https://www.google.com/drive/download/')}
                              className="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-sky-400 transition-colors"
                            >
                              <DownloadCloud className="h-3.5 w-3.5" />
                              <span>Tải Google Drive for Desktop</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRescanDriveDesktop()}
                              disabled={driveGamesLoading}
                              className="flex items-center gap-1 rounded-lg border border-sky-500/40 bg-amd-dark px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-50 transition-colors"
                            >
                              <RefreshCw className={`h-3 w-3 ${driveGamesLoading ? 'animate-spin' : ''}`} />
                              <span>Quét lại ổ Drive</span>
                            </button>
                          </div>
                        </div>
                        <p className="text-[10px] text-amd-muted">
                          Hoặc trên máy gốc bấm <strong>«Đẩy lên Drive API»</strong> để máy này kéo trực tiếp không cần cài Drive Desktop.
                        </p>
                      </div>
                    )}

                    <div className="rounded-xl border border-amd-border bg-amd-dark p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 text-xs font-bold text-white">
                            <Gamepad2 className="h-4 w-4 text-sky-400" />
                            <span>Chọn từng game trên Google Drive để kéo ({driveGames.length} game · {formatBytes(totalDriveBytes)})</span>
                          </div>
                          <p className="text-[11px] text-amd-muted mt-0.5">
                            Không cần kéo toàn bộ {formatBytes(totalDriveBytes)} — tick chọn game cần tải hoặc mở từng game để xem preview trực tiếp từ Drive.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRescanDriveDesktop()}
                          disabled={driveGamesLoading}
                          className="flex items-center gap-1 rounded-lg border border-amd-border bg-amd-card px-2.5 py-1 text-[11px] text-amd-muted hover:text-white disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3 w-3 ${driveGamesLoading ? 'animate-spin' : ''}`} />
                          <span>Quét lại</span>
                        </button>
                      </div>

                      {driveGames.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="relative flex-1 min-w-[180px]">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-amd-muted" />
                            <input
                              type="text"
                              value={driveGameSearch}
                              onChange={(e) => setDriveGameSearch(e.target.value)}
                              placeholder="Tìm game trên Drive..."
                              className="w-full rounded-lg border border-amd-border bg-amd-card py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-amd-muted outline-none focus:border-sky-400"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedDriveGames(
                                driveGames.filter((g) => g.missingFilesCount > 0).map((g) => g.folderName)
                              )
                            }
                            className="rounded-lg border border-amd-border bg-amd-card px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 hover:border-sky-400"
                          >
                            Chọn game còn thiếu
                          </button>
                          {selectedDriveGames.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedDriveGames([])}
                              className="rounded-lg border border-amd-border bg-amd-card px-2.5 py-1.5 text-[11px] text-amd-muted hover:text-white"
                            >
                              Bỏ chọn ({selectedDriveGames.length})
                            </button>
                          )}
                        </div>
                      )}

                      {driveGamesError && (
                        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                          {driveGamesError}
                        </div>
                      )}

                      {driveGamesLoading ? (
                        <div className="flex items-center justify-center gap-2 py-6 text-xs text-amd-muted">
                          <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                          <span>Đang đọc danh sách thư mục game trên Google Drive...</span>
                        </div>
                      ) : visibleDriveGames.length === 0 ? (
                        <div className="py-4 text-center text-xs text-amd-muted">
                          {driveGames.length === 0
                            ? 'Chưa tìm thấy ảnh/video trên Drive API (GameVault/Media) hoặc ổ Google Drive Desktop.'
                            : 'Không có game nào khớp từ khóa tìm kiếm.'}
                        </div>
                      ) : (
                        <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                          {visibleDriveGames.map((entry) => {
                            const checked = selectedDriveGames.includes(entry.folderName);
                            return (
                              <div
                                key={entry.folderName}
                                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                                  checked
                                    ? 'border-sky-500/50 bg-sky-500/10'
                                    : 'border-amd-border/70 bg-amd-card/70 hover:border-amd-border'
                                }`}
                              >
                                <label className="flex flex-1 min-w-0 cursor-pointer items-center gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setSelectedDriveGames((prev) => [...prev, entry.folderName]);
                                      } else {
                                        setSelectedDriveGames((prev) => prev.filter((x) => x !== entry.folderName));
                                      }
                                    }}
                                    className="h-3.5 w-3.5 rounded border-amd-border accent-sky-400"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate font-semibold text-white" title={entry.folderName}>
                                      {entry.folderName}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-amd-muted font-mono">
                                      <span>{entry.filesCount} file · {formatBytes(entry.totalBytes)}</span>
                                      {entry.missingFilesCount === 0 ? (
                                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-400 border border-emerald-500/30 font-sans font-bold">
                                          Đã đủ trên máy
                                        </span>
                                      ) : (
                                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300 border border-sky-500/30 font-sans font-bold">
                                          Thiếu {entry.missingFilesCount} file ({formatBytes(entry.missingBytes)})
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </label>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={driveUploading || driveDownloading || entry.missingFilesCount === 0}
                                    onClick={() => void handleDownloadMediaFromDrive([entry.folderName])}
                                    className="rounded-md border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-300 hover:bg-sky-500/30 disabled:opacity-40 transition-colors"
                                    title={entry.missingFilesCount === 0 ? 'Đã có đủ file trên máy' : `Kéo riêng ${entry.folderName}`}
                                  >
                                    Kéo
                                  </button>
                                  {entry.webViewLink && (
                                    <button
                                      type="button"
                                      onClick={() => void window.electronAPI?.openExternalUrl?.(entry.webViewLink!)}
                                      className="rounded-md border border-amd-border bg-amd-dark p-1.5 text-amd-muted hover:text-white transition-colors"
                                      title="Mở thư mục này trên web Google Drive"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 3 Action Buttons: Upload, Pull Selected, Pull All */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                      <button
                        onClick={() => void handleUploadMediaToDrive(false)}
                        disabled={driveUploading || driveDownloading || !isLoggedIn}
                        className="flex flex-col items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 p-3.5 text-xs font-bold text-white hover:bg-emerald-500/25 active:scale-95 disabled:opacity-50 transition-all"
                      >
                        {driveUploading ? (
                          <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
                        ) : (
                          <UploadCloud className="h-5 w-5 text-emerald-400" />
                        )}
                        <span className="text-center">Sao lưu lên Drive</span>
                        <span className="text-[10px] font-normal text-amd-muted text-center">
                          {driveUploading && driveProgress
                            ? `${driveProgress.percent}% • ${driveProgress.formattedSpeed || ''}`
                            : 'Đẩy ảnh & video mới lên'}
                        </span>
                      </button>

                      <button
                        onClick={() => void handleDownloadMediaFromDrive(selectedDriveGames)}
                        disabled={driveUploading || driveDownloading || !isLoggedIn || selectedDriveGames.length === 0}
                        className="flex flex-col items-center justify-center gap-2 rounded-xl border border-sky-500/50 bg-sky-500/20 p-3.5 text-xs font-bold text-white hover:bg-sky-500/30 active:scale-95 disabled:opacity-45 transition-all"
                      >
                        {driveDownloading ? (
                          <Loader2 className="h-5 w-5 animate-spin text-sky-300" />
                        ) : (
                          <DownloadCloud className="h-5 w-5 text-sky-300" />
                        )}
                        <span className="text-center">
                          Kéo game đã chọn ({selectedDriveGames.length})
                        </span>
                        <span className="text-[10px] font-normal text-sky-200/80 text-center">
                          {selectedDriveGames.length === 0
                            ? 'Tick chọn game ở danh sách trên'
                            : `${selectedMissingFiles} file thiếu (${formatBytes(selectedMissingBytes)})`}
                        </span>
                      </button>

                      <button
                        onClick={() => {
                          if (totalMissingBytes >= 1024 * 1024 * 1024) {
                            setConfirmPullAllOpen(true);
                          } else {
                            void handleDownloadMediaFromDrive();
                          }
                        }}
                        disabled={driveUploading || driveDownloading || !isLoggedIn}
                        className="flex flex-col items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs font-bold text-white hover:bg-amber-500/20 active:scale-95 disabled:opacity-50 transition-all"
                      >
                        {driveDownloading ? (
                          <Loader2 className="h-5 w-5 animate-spin text-amber-300" />
                        ) : (
                          <DownloadCloud className="h-5 w-5 text-amber-300" />
                        )}
                        <span className="text-center">Kéo toàn bộ về máy</span>
                        <span className="text-[10px] font-normal text-amd-muted text-center">
                          {totalMissingFiles > 0
                            ? `Còn thiếu ${totalMissingFiles} file (${formatBytes(totalMissingBytes)})`
                            : 'Tải toàn bộ về thư mục đã chọn'}
                        </span>
                      </button>
                    </div>

                    {driveDesktopStatus?.mountedDrive && (
                      <button
                        type="button"
                        onClick={() => void handleUploadMediaToDrive(true)}
                        disabled={driveUploading || driveDownloading || !isLoggedIn}
                        className="w-full flex items-center justify-center gap-2 rounded-xl border border-sky-500/35 bg-sky-500/10 px-4 py-2 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-50 transition-colors"
                        title="Đẩy trực tiếp vào GameVault/Media qua Google Drive API (drive.file) để máy không cài Google Drive for Desktop cũng kéo được"
                      >
                        <UploadCloud className="h-3.5 w-3.5 text-sky-300" />
                        <span>Đẩy qua Drive API (cho máy không cài Drive Desktop)</span>
                      </button>
                    )}
                  </>
                );
              })()}

              {!isLoggedIn && (
                <div className="rounded-xl border border-amd-border bg-amd-dark p-4 text-xs text-amd-muted">
                  Đăng nhập Google để xem danh sách game trên Drive, kéo từng game hoặc sao lưu media.
                </div>
              )}
            </div>
          )}

          {/* ======================================================== */}
          {/* TAB 3: GOM ẢNH F6 CỤC BỘ MÁY NÀY                          */}
          {/* ======================================================== */}
          {activeTab === 'local_f6' && (
            <div className="space-y-4 animate-in fade-in">
              {f6Error && (
                <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-400">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{f6Error}</span>
                </div>
              )}

              {/* Mode Switcher */}
              <div className="flex items-center justify-between rounded-xl border border-amd-border bg-amd-dark p-3 text-xs">
                <div className="flex items-center gap-2">
                  <FolderSync className="h-4 w-4 text-amd-red" />
                  <span className="font-semibold text-amd-text">Chế độ chạy thử nghiệm (Dry Run):</span>
                </div>
                <label className="relative inline-flex cursor-pointer items-center">
                  <input
                    type="checkbox"
                    checked={dryRun}
                    onChange={(e) => setDryRun(e.target.checked)}
                    className="peer sr-only"
                  />
                  <div className="h-5 w-9 rounded-full bg-amd-border peer-checked:bg-amd-red peer-focus:outline-none after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:after:translate-x-full"></div>
                </label>
              </div>

              {/* F6 Summary */}
              {f6Summary ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
                    <CheckCircle2 className="h-5 w-5" />
                    <span>
                      {dryRun
                        ? `Kết quả quét thử nghiệm: Khớp ${f6Summary.matched} ảnh.`
                        : `Gom ảnh thành công! Đã chuyển ${f6Summary.moved} ảnh vào thư mục đã chọn.`}
                    </span>
                  </div>

                  {f6Summary.details && f6Summary.details.length > 0 ? (
                    <div className="max-h-52 overflow-y-auto rounded-xl border border-amd-border bg-amd-dark p-3 space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-amd-muted px-1">
                        Danh sách tệp tin được khớp:
                      </div>
                      {f6Summary.details.map((d, index) => (
                        <div
                          key={index}
                          className="flex items-center justify-between gap-3 rounded-lg bg-amd-card px-3 py-2 text-xs border border-amd-border/60"
                        >
                          <div className="flex items-center gap-2 truncate">
                            <FileImage className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                            <span className="font-mono text-amd-text truncate">{d.file}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 text-amd-muted">
                            <ArrowRight className="h-3 w-3 text-amd-red" />
                            <span className="font-semibold text-white">{d.gameTitle}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amd-border bg-amd-dark p-5 text-center text-xs text-amd-muted">
                      Không có ảnh chụp F6 mới nào trùng khớp với thời gian phiên chơi.
                    </div>
                  )}

                  {/* Unmatched Screenshots Recovery */}
                  {f6Summary.unmatched && f6Summary.unmatched.length > 0 && (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
                      <div className="flex items-center gap-2 text-amber-400 font-bold text-xs">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>Phát hiện {f6Summary.unmatched.length} ảnh chưa khớp phiên chơi tự động</span>
                      </div>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <select
                          value={selectedTargetGameId ?? ''}
                          onChange={(e) => setSelectedTargetGameId(Number(e.target.value) || null)}
                          className="flex-1 rounded-lg border border-amd-border bg-amd-dark px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                        >
                          <option value="">-- Chọn game để gán ảnh --</option>
                          {gamesList.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.title}
                            </option>
                          ))}
                        </select>
                        <button
                          disabled={!selectedTargetGameId || assigning}
                          onClick={handleAssignUnmatched}
                          className="flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 px-4 py-2 text-xs font-bold text-black disabled:opacity-50 transition-colors shadow-md shadow-amber-500/20"
                        >
                          {assigning ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              <span>Đang gán...</span>
                            </>
                          ) : (
                            <>
                              <Zap className="h-3.5 w-3.5" />
                              <span>Gán vào game này</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-amd-border bg-amd-dark p-4 text-xs text-amd-muted space-y-2">
                  <div className="flex items-center gap-2 font-bold text-white">
                    <Zap className="h-4 w-4 text-amber-400" />
                    <span>Cách gom ảnh màn hình</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-1 text-[11px]">
                    <li>GameVault đối chiếu thời gian chụp với phiên chơi để đưa ảnh vào thư mục từng game.</li>
                    <li>Bạn có thể đổi thư mục nguồn và nơi lưu trong Cài đặt → Thư mục &amp; Lưu trữ.</li>
                  </ul>
                </div>
              )}

              <div className="pt-2">
                <button
                  onClick={() => handleF6Sync(dryRun)}
                  disabled={f6Loading}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-amd-red px-5 py-3 text-xs font-bold text-white shadow-lg shadow-amber-500/25 hover:brightness-110 disabled:opacity-50 transition-all"
                >
                  {f6Loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Đang quét và gom ảnh...</span>
                    </>
                  ) : (
                    <>
                      <Zap className="h-4 w-4" />
                      <span>
                        {dryRun ? 'Chạy thử nghiệm (Xem trước kết quả)' : 'Bắt đầu gom ảnh'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between border-t border-amd-border px-6 py-3.5 bg-amd-dark">
          <div className="text-[11px] text-amd-muted">
            {driveUploading || driveDownloading
              ? '⚡ Bạn có thể đóng cửa sổ này, tiến trình đồng bộ vẫn sẽ tiếp tục chạy ngầm trong background.'
              : '💡 Gợi ý: Bật đồng bộ để game trên laptop và PC luôn cập nhật cùng nhau.'}
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border border-amd-border bg-amd-card px-5 py-2 text-xs font-semibold text-amd-text hover:bg-amd-card-hover transition-colors"
          >
            Đóng
          </button>
        </div>
      </div>

      <ConfirmModal
        isOpen={overwriteConfirmOpen}
        title="Ghi đè dữ liệu Cloud"
        message="Thao tác này sẽ dùng toàn bộ thư viện & lịch sử chơi của MÁY NÀY làm chuẩn, ghi đè sạch dữ liệu cũ trên Cloud. Các máy khác khi bấm Đồng bộ lần tới sẽ tự động kéo bản chuẩn này về. Tiếp tục?"
        confirmText="Ghi đè Cloud"
        onConfirm={() => {
          setOverwriteConfirmOpen(false);
          void handleSyncLibrary('overwrite', true);
        }}
        onCancel={() => setOverwriteConfirmOpen(false)}
      />

      <ConfirmModal
        isOpen={confirmPullAllOpen}
        title="Xác nhận kéo toàn bộ từ Drive"
        danger={false}
        message={`Thao tác này sẽ tải toàn bộ ${driveGames.reduce((acc, g) => acc + g.missingFilesCount, 0)} file còn thiếu (${formatBytes(driveGames.reduce((acc, g) => acc + g.missingBytes, 0))}) về máy.\n\nNếu không muốn tốn ổ cứng, bạn có thể tick chọn từng game ở danh sách trên hoặc vào từng game để xem preview trực tiếp từ Drive.`}
        confirmText="Vẫn kéo toàn bộ"
        onConfirm={() => {
          setConfirmPullAllOpen(false);
          void handleDownloadMediaFromDrive();
        }}
        onCancel={() => setConfirmPullAllOpen(false)}
      />
    </div>
  );
};
