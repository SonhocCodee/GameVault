import { VietnamesePatch, hasVietnamesePatch } from './VietnamesePatch.tsx';
import { formatUserError } from '../utils/error-messages.ts';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { PerformancePanel } from '../community/PerformancePanel.tsx';
import { FrameLimitPanel } from './FrameLimitPanel.tsx';
import { ScreenshotShare } from '../community/ScreenshotShare.tsx';
import { gameToPublic } from '../community/desktop-adapter.ts';
import { ConfirmModal } from './ConfirmModal.js';
import { ProgressiveImage } from './ProgressiveImage.tsx';
import type { PublicGame } from '../../shared/community.ts';
import { proxyIgdbImageUrl } from '../community/client.ts';
import {
  ArrowLeft,
  Clock,
  Star,
  Trophy,
  FolderOpen,
  Zap,
  Image as ImageIcon,
  Film,
  Calendar,
  Save,
  Check,
  Edit3,
  Play,
  RotateCcw,
  Sliders,
  History,
  FileText,
  Loader2,
  AlertCircle,
  ExternalLink,
  ChevronDown,
  Trash2,
  BookmarkCheck,
  MessageSquareText,
  Users,
  HardDrive,
  Cloud,
  Languages,
  DownloadCloud,
  CheckSquare,
  Square,
  AlertTriangle
} from 'lucide-react';
import { formatScore } from '../community/CommunityWidgets.tsx';
import type { Game, GameStatus, MediaItem, DriveGameMediaPreviewResult, DeleteMediaFileTarget, SaveProgressInspection } from '../../shared/types.js';
import {
  MAX_PLAYTIME_HOURS,
  MAX_PLAYTIME_MINUTES,
} from '../../shared/playtime.ts';
import { formatPlaytime, getStatusMeta } from './GameCard.js';
import { Lightbox } from './Lightbox.js';
import { VideoPlayer } from './VideoPlayer.js';
import { SaveVaultSection } from './SaveVaultSection.js';

export interface GameDetailProps {
  initialData: ReturnType<typeof import("../page-data.ts").loadDetail>;
  gameId: number;
  onBack: () => void;
  onGameUpdated: (updatedGame: Game) => void;
  onOpenCommunity?: (game: PublicGame) => void;
  onShowToast?: (msg: string) => void;
}

export const formatDisplayUrl = (
  url?: string | null,
  options?: { thumb?: boolean; width?: number }
): string | undefined => {
  if (!url) return undefined;
  const proxiedIgdb = proxyIgdbImageUrl(url);
  if (proxiedIgdb) return proxiedIgdb;
  let finalUrl = url;
  if (
    !url.startsWith('http://') &&
    !url.startsWith('https://') &&
    !url.startsWith('game-media://') &&
    !url.startsWith('data:')
  ) {
    const normalized = url.replace(/\\/g, '/');
    finalUrl = `game-media://local/${encodeURIComponent(normalized)}`;
  }

  if (options?.thumb && finalUrl.startsWith('game-media://')) {
    const w = options.width || 480;
    const separator = finalUrl.includes('?') ? '&' : '?';
    return `${finalUrl}${separator}thumb=1&w=${w}`;
  }

  return finalUrl;
};

export const GameDetail: React.FC<GameDetailProps> = ({
  initialData,
  gameId,
  onBack,
  onGameUpdated,
  onOpenCommunity,
  onShowToast,
}) => {
  const [initialGame, sessions] = React.use(initialData);
  const [game, setGame] = useState<Game | null>(initialGame);
  const [syncingF6, setSyncingF6] = useState<boolean>(false);

  // Active detail tab
  const [activeTab, setActiveTab] = useState<'review' | 'media' | 'saves' | 'vietnamese'>('review');
  const [saveProgress, setSaveProgress] = useState<SaveProgressInspection | null>(null);
  const [saveProgressDismissed, setSaveProgressDismissed] = useState<boolean>(false);
  const [applyingSaveProgress, setApplyingSaveProgress] = useState<boolean>(false);

  useEffect(() => {
    setActiveTab('review');
    setSelectMode(false);
    setSelectedMediaPaths(new Set());
    setDeleteModalItems(null);
    setSaveProgress(null);
    setSaveProgressDismissed(false);
  }, [gameId]);

  // Media Gallery state
  const [localMediaItems, setLocalMediaItems] = useState<MediaItem[]>([]);
  const [drivePreview, setDrivePreview] = useState<DriveGameMediaPreviewResult | null>(null);
  const [drivePreviewLoading, setDrivePreviewLoading] = useState<boolean>(false);
  const [pullingDriveGame, setPullingDriveGame] = useState<boolean>(false);
  const [driveDesktopPromptOpen, setDriveDesktopPromptOpen] = useState<boolean>(false);
  const [downloadingFilePath, setDownloadingFilePath] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState<boolean>(false);
  const [selectedMediaPaths, setSelectedMediaPaths] = useState<Set<string>>(() => new Set());
  const [deleteModalItems, setDeleteModalItems] = useState<MediaItem[] | null>(null);
  const [deleteAlsoDriveCopy, setDeleteAlsoDriveCopy] = useState<boolean>(true);
  const [deletingMedia, setDeletingMedia] = useState<boolean>(false);
  const [mediaFolderPath, setMediaFolderPath] = useState<string>('');
  const [mediaLoading, setMediaLoading] = useState<boolean>(false);
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video' | 'drive'>('all');
  const [visibleCount, setVisibleCount] = useState<number>(36);
  const mediaReqIdRef = useRef<number>(0);

  const driveItemByLowerName = useMemo(() => {
    const map = new Map<string, MediaItem>();
    for (const item of drivePreview?.items || []) {
      map.set(item.name.toLowerCase(), item);
    }
    return map;
  }, [drivePreview]);

  const mediaItems = useMemo(() => {
    const localNames = new Set(localMediaItems.map((m) => m.name.toLowerCase()));
    const driveOnly = (drivePreview?.items || []).filter((m) => !localNames.has(m.name.toLowerCase()));
    if (driveOnly.length === 0) return localMediaItems;
    return [...localMediaItems, ...driveOnly].sort(
      (a, b) => new Date(b.captureDate || b.createdAt).getTime() - new Date(a.captureDate || a.createdAt).getTime()
    );
  }, [localMediaItems, drivePreview]);

  useEffect(() => {
    setSelectedMediaPaths((prev) => {
      if (prev.size === 0) return prev;
      const validPaths = new Set(mediaItems.map((m) => m.path));
      let changed = false;
      const next = new Set<string>();
      for (const p of prev) {
        if (validPaths.has(p)) {
          next.add(p);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [mediaItems]);

  // Interactive Viewers
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [activeVideo, setActiveVideo] = useState<MediaItem | null>(null);

  // Manual Playtime Edit Modal
  const [editPlaytimeOpen, setEditPlaytimeOpen] = useState<boolean>(false);
  const [editHours, setEditHours] = useState<number>(Math.floor((initialGame?.playtime_minutes || 0) / 60));
  const [editMins, setEditMins] = useState<number>(Math.round((initialGame?.playtime_minutes || 0) % 60));
  const [editPlaytimeError, setEditPlaytimeError] = useState('');

  // Notes & Review state
  const [notesText, setNotesText] = useState<string>(initialGame?.notes || '');
  const [notesSaved, setNotesSaved] = useState<boolean>(false);
  const [reviewSyncMessage, setReviewSyncMessage] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [unsavedConfirmOpen, setUnsavedConfirmOpen] = useState(false);
  const showReviewSync = (updated: Game) => {
    if (updated.user_rating == null) {
      setReviewSyncMessage(updated.reviewSync?.state === 'synced'
        ? 'Đã lưu trên máy và máy chủ. Chấm điểm từ 1 đến 10 để đăng cảm nhận và tham gia Top game.'
        : 'Đã lưu trên máy. Chấm điểm từ 1 đến 10 để đăng cảm nhận; mở Cộng đồng để đồng bộ lại khi có mạng.');
      return;
    }
    const result = updated.reviewSync;
    setReviewSyncMessage(result?.state === 'synced'
      ? 'Đã lưu trên máy và máy chủ.'
      : result?.state === 'signed_out'
        ? 'Đã lưu trên máy. Đăng nhập để đồng bộ đánh giá lên máy chủ.'
        : 'Đã lưu trên máy; chưa gửi được lên máy chủ. Mở Cộng đồng để đồng bộ lại.');
  };

  // Status & Rating state
  const [status, setStatus] = useState<GameStatus>(initialGame?.status ?? 'playing');
  const [rating, setRating] = useState<number | null>(initialGame?.user_rating ?? null);
  const [completedDate, setCompletedDate] = useState<string>(initialGame?.completed_at?.slice(0, 10) || '');
  const [posterError, setPosterError] = useState(false);
  const [bannerError, setBannerError] = useState(false);

  useEffect(() => {
    setPosterError(false);
  }, [game?.cover_url]);

  useEffect(() => {
    setBannerError(false);
  }, [game?.banner_url]);

  const loadMedia = async (title: string) => {
    const reqId = ++mediaReqIdRef.current;
    setMediaLoading(true);
    setDrivePreview(null);
    window.electronAPI?.getMediaFolderPath?.(title).then((folder) => {
      if (mediaReqIdRef.current === reqId) setMediaFolderPath(folder?.fullPath || '');
    }).catch(() => {
      if (mediaReqIdRef.current === reqId) setMediaFolderPath('');
    });

    const localPromise = (async () => {
      try {
        if (window.electronAPI?.getGameMedia) {
          const media = await window.electronAPI.getGameMedia(title);
          if (mediaReqIdRef.current === reqId) {
            setLocalMediaItems(media);
          }
        }
      } catch (err) {
        console.error('Failed to fetch media for', title, err);
      } finally {
        if (mediaReqIdRef.current === reqId) {
          setMediaLoading(false);
        }
      }
    })();

    const drivePromise = (async () => {
      if (!window.electronAPI?.getDriveGameMedia) return;
      if (mediaReqIdRef.current === reqId) {
        setDrivePreviewLoading(true);
      }
      try {
        const res = await window.electronAPI.getDriveGameMedia(title);
        if (mediaReqIdRef.current === reqId) {
          setDrivePreview(res);
        }
      } catch {
        // Offline / unauthenticated users should not see an error here
      } finally {
        if (mediaReqIdRef.current === reqId) {
          setDrivePreviewLoading(false);
        }
      }
    })();

    await Promise.all([localPromise, drivePromise]);
  };

  const handlePullGameFromDrive = async () => {
    if (!game || pullingDriveGame || !window.electronAPI?.downloadMediaFromDrive) return;
    setPullingDriveGame(true);
    try {
      const res = await window.electronAPI.downloadMediaFromDrive({ gameTitle: game.title });
      void loadMedia(game.title);
      if (res.cancelled) {
        onShowToast?.('Đã dừng tải ảnh từ Drive.');
      } else if (!res.gamesRestored) {
        if (res.desktopDriveMissing) {
          onShowToast?.('Chưa tìm thấy ảnh trên Drive API. Hãy cài Google Drive for Desktop hoặc bấm "Sao lưu lên Drive" trên máy gốc (1 bản GameVault/Media dùng chung mọi máy).');
          setDriveDesktopPromptOpen(true);
        } else {
          onShowToast?.('Chưa tìm thấy ảnh/video của game này trên Drive API (GameVault/Media) hoặc ổ Google Drive Desktop.');
        }
      } else if (res.filesDownloaded > 0) {
        onShowToast?.(`☁️ Đã kéo ${res.filesDownloaded} ảnh/video của "${game.title}" từ Drive về máy!`);
      } else {
        onShowToast?.(`Không tìm thấy ảnh/video mới để tải về cho "${game.title}".`);
      }
    } catch (err: any) {
      onShowToast?.(`❌ Không thể kéo ảnh từ Drive: ${formatUserError(err, 'Lỗi không xác định.')}`);
    } finally {
      setPullingDriveGame(false);
    }
  };

  const handleDownloadSingleDriveItem = async (item: MediaItem) => {
    if (!game || !window.electronAPI?.downloadSingleDriveFile || downloadingFilePath) return;
    setDownloadingFilePath(item.path);
    try {
      const res = await window.electronAPI.downloadSingleDriveFile({
        fileId: item.driveFileId,
        desktopSrcPath: item.desktopSrcPath,
        gameFolderName: item.driveFolderName || drivePreview?.folderName || game.title,
        fileName: item.name,
      });
      if (res.ok) {
        await loadMedia(game.title);
        onShowToast?.(`⬇️ Đã tải "${item.name}" về máy!`);
      } else {
        onShowToast?.(`❌ Tải "${item.name}" thất bại: ${formatUserError(res.error, 'Lỗi')}`);
      }
    } catch (err: any) {
      onShowToast?.(`❌ Tải "${item.name}" thất bại: ${formatUserError(err, 'Lỗi')}`);
    } finally {
      setDownloadingFilePath(null);
    }
  };

  const hasDriveFolderLink = Boolean(
    drivePreview?.folderWebViewLink ||
      (drivePreview?.source === 'desktop' && drivePreview?.desktopFolderPath)
  );

  const handleOpenDriveFolder = () => {
    if (!game) return;
    if (drivePreview?.source === 'desktop' && drivePreview?.desktopFolderPath && window.electronAPI?.openDriveDesktopFolder) {
      void window.electronAPI.openDriveDesktopFolder(game.title);
      return;
    }
    if (drivePreview?.folderWebViewLink && window.electronAPI?.openExternalUrl) {
      void window.electronAPI.openExternalUrl(drivePreview.folderWebViewLink);
    }
  };

  const openDeleteMediaModal = (items: MediaItem[]) => {
    if (!items || items.length === 0) return;
    setDeleteAlsoDriveCopy(true);
    setDeleteModalItems(items);
  };

  const toggleSelectMediaPath = (itemPath: string) => {
    setSelectedMediaPaths((prev) => {
      const next = new Set(prev);
      if (next.has(itemPath)) {
        next.delete(itemPath);
      } else {
        next.add(itemPath);
      }
      return next;
    });
  };

  const handleConfirmDeleteMedia = async () => {
    if (!game || !deleteModalItems || deleteModalItems.length === 0 || deletingMedia) return;
    if (!window.electronAPI?.deleteMediaFiles) {
      onShowToast?.('❌ Chức năng xóa tệp chưa sẵn sàng.');
      return;
    }

    setDeletingMedia(true);
    try {
      const targets: DeleteMediaFileTarget[] = deleteModalItems.map((item) => {
        if (item.source === 'drive') {
          return {
            name: item.name,
            driveFileId: item.driveFileId,
            desktopSrcPath: item.desktopSrcPath,
            deleteLocal: false,
            deleteDrive: true,
          };
        }
        const driveCopy = driveItemByLowerName.get(item.name.toLowerCase());
        const canDeleteDriveCopy = Boolean(
          deleteAlsoDriveCopy && driveCopy && (driveCopy.driveFileId || driveCopy.desktopSrcPath)
        );
        return {
          name: item.name,
          localPath: item.path,
          driveFileId: canDeleteDriveCopy ? driveCopy?.driveFileId : undefined,
          desktopSrcPath: canDeleteDriveCopy ? driveCopy?.desktopSrcPath : undefined,
          deleteLocal: true,
          deleteDrive: canDeleteDriveCopy,
        };
      });

      const res = await window.electronAPI.deleteMediaFiles({ items: targets });
      const deletedLocalPaths = new Set<string>();
      const deletedDriveNames = new Set<string>();

      res.results.forEach((r, idx) => {
        const modalItem = deleteModalItems[idx];
        const target = targets[idx];
        if (!modalItem || !target) return;
        if (r.localDeleted && target.localPath) {
          deletedLocalPaths.add(target.localPath);
        }
        if (r.driveDeleted) {
          deletedDriveNames.add(modalItem.name.toLowerCase());
        }
      });

      if (deletedLocalPaths.size > 0) {
        setLocalMediaItems((prev) => prev.filter((m) => !deletedLocalPaths.has(m.path)));
      }
      if (deletedDriveNames.size > 0) {
        setDrivePreview((prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.filter((m) => !deletedDriveNames.has(m.name.toLowerCase())),
              }
            : prev
        );
      }

      if (activeVideo) {
        const videoRemoved =
          (activeVideo.source !== 'drive' && deletedLocalPaths.has(activeVideo.path)) ||
          (activeVideo.source === 'drive' && deletedDriveNames.has(activeVideo.name.toLowerCase()));
        if (videoRemoved) {
          setActiveVideo(null);
        }
      }

      if (lightboxIndex !== null) {
        const remainingImages = mediaItems.filter((m) => {
          if (m.type !== 'image') return false;
          if (m.source === 'drive') return !deletedDriveNames.has(m.name.toLowerCase());
          return !deletedLocalPaths.has(m.path);
        });
        if (remainingImages.length === 0) {
          setLightboxIndex(null);
        } else if (lightboxIndex >= remainingImages.length) {
          setLightboxIndex(remainingImages.length - 1);
        }
      }

      setSelectedMediaPaths((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        for (const item of deleteModalItems) {
          if (
            (item.source === 'drive' && deletedDriveNames.has(item.name.toLowerCase())) ||
            (item.source !== 'drive' && deletedLocalPaths.has(item.path))
          ) {
            next.delete(item.path);
          }
        }
        return next;
      });

      setDeleteModalItems(null);
      if (selectMode) {
        setSelectMode(false);
        setSelectedMediaPaths(new Set());
      }

      const parts: string[] = [];
      if (res.deletedLocalCount > 0) parts.push(`${res.deletedLocalCount} tệp trên máy`);
      if (res.deletedDriveCount > 0) parts.push(`${res.deletedDriveCount} tệp trên Drive`);
      if (parts.length > 0 && res.failedCount === 0) {
        onShowToast?.(`🗑️ Đã xóa ${parts.join(' và ')}.`);
      } else if (parts.length > 0 && res.failedCount > 0) {
        const firstErr = formatUserError(res.results.find((r) => r.error)?.error, '');
        onShowToast?.(`⚠️ Đã xóa ${parts.join(' và ')}; ${res.failedCount} tệp lỗi${firstErr ? `: ${firstErr}` : ''}`);
      } else {
        const firstErr = formatUserError(
          res.error || res.results.find((r) => r.error)?.error,
          'Không thể xóa tệp'
        );
        onShowToast?.(`❌ ${firstErr}`);
      }

      await loadMedia(game.title);
    } catch (err: any) {
      onShowToast?.(`❌ Lỗi khi xóa media: ${formatUserError(err, 'Không xác định.')}`);
    } finally {
      setDeletingMedia(false);
    }
  };
const latestMediaDate = useMemo(() => {
    if (!mediaItems || mediaItems.length === 0) return null;
    const item = mediaItems[0];
    const raw = item.captureDate || item.createdAt;
    return raw ? raw.slice(0, 10) : null;
  }, [mediaItems]);

  // Tổng hợp FPS của game từ các phiên đã đo (weighted theo số frame sample)
  const gameFpsStats = useMemo(() => {
    const measured = sessions.filter((s) => s.fps_avg != null && s.fps_avg > 0 && (s.fps_samples ?? 0) > 0);
    if (measured.length === 0) return null;
    const totalSamples = measured.reduce((acc, s) => acc + (s.fps_samples || 0), 0);
    const avg = measured.reduce((acc, s) => acc + s.fps_avg! * (s.fps_samples || 0), 0) / totalSamples;
    const lows = measured.filter((s) => s.fps_1pct_low != null && s.fps_1pct_low > 0);
    const low1pct = lows.length > 0
      ? lows.reduce((acc, s) => acc + s.fps_1pct_low! * (s.fps_samples || 0), 0) / totalSamples
      : null;
    return {
      avg,
      low1pct,
      best: Math.max(...measured.map((s) => s.fps_avg!)),
      worst: Math.min(...measured.map((s) => s.fps_avg!)),
      sessions: measured.length,
    };
  }, [sessions]);

  useEffect(() => {
    if (!initialGame) return;
    const { title, status, id, playtime_minutes } = initialGame;
    const refreshStorage = () => {
      setMediaFolderPath('');
      setLocalMediaItems([]);
      void loadMedia(title);
    };
    refreshStorage();
    window.addEventListener('gamevault:storage-changed', refreshStorage);
    if (!playtime_minutes || status !== 'completed') {
      window.electronAPI?.inspectSaveProgress?.(id).then((info) => {
        if (info) setSaveProgress(info);
      }).catch(() => {});
    }
    return () => {
      window.removeEventListener('gamevault:storage-changed', refreshStorage);
      mediaReqIdRef.current++;
    };
  }, [initialGame]);

  const savedRating = game?.user_rating && game.user_rating > 0 ? game.user_rating : null;
  const savedCompletedDate = game?.completed_at ? game.completed_at.slice(0, 10) : '';
  const hasUnsavedChanges = Boolean(
    game &&
    (status !== game.status ||
      (completedDate || '') !== savedCompletedDate ||
      (rating ?? null) !== savedRating ||
      notesText !== (game.notes || ''))
  );

  const attemptBack = useCallback(() => {
    if (hasUnsavedChanges) {
      setUnsavedConfirmOpen(true);
    } else {
      onBack();
    }
  }, [hasUnsavedChanges, onBack]);

  // Handle ESC key to return (prompts if unsaved changes exist)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (deleteModalItems !== null) {
        if (e.key === 'Escape' && !deletingMedia) {
          setDeleteModalItems(null);
        }
        return;
      }
      if (lightboxIndex !== null || activeVideo !== null || editPlaytimeOpen) return;
      if (e.key === 'Escape') {
        if (unsavedConfirmOpen) {
          setUnsavedConfirmOpen(false);
          return;
        }
        attemptBack();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [attemptBack, unsavedConfirmOpen, lightboxIndex, activeVideo, editPlaytimeOpen, deleteModalItems, deletingMedia]);

  // Local state updates only — persisted when clicking "Lưu thay đổi"
  const handleRatingChange = (newRating: number | null) => {
    const finalRating = newRating !== null && newRating > 0 ? newRating : null;
    setRating(finalRating);
    setNotesSaved(false);
  };

  const handleStatusChange = (newStatus: GameStatus) => {
    setStatus(newStatus);
    if (newStatus === 'completed' && !completedDate) {
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      setCompletedDate(`${yyyy}-${mm}-${dd}`);
    } else if (newStatus !== 'completed' && !savedCompletedDate) {
      setCompletedDate('');
    }
    setNotesSaved(false);
  };

  const handleCompletedDateChange = (dateStr: string) => {
    setCompletedDate(dateStr);
    setNotesSaved(false);
  };

  // Save Status, Completed Date, Rating & Notes together
  const handleSaveNotes = async (): Promise<boolean> => {
    if (!game) return false;
    setSavingNotes(true);
    try {
      if (window.electronAPI?.updateGame) {
        const updated = await window.electronAPI.updateGame(game.id, {
          status,
          completed_at: completedDate ? `${completedDate}T00:00:00` : null,
          user_rating: rating !== null && rating > 0 ? rating : null,
          notes: notesText,
        });
        showReviewSync(updated);
        setGame(updated);
        onGameUpdated(updated);
        setNotesSaved(true);
        setTimeout(() => setNotesSaved(false), 2000);
        return true;
      }
      return false;
    } catch (err) {
      console.error('Failed to save review & status:', err);
      setReviewSyncMessage('Không lưu được thay đổi. Hãy thử lại.');
      return false;
    } finally {
      setSavingNotes(false);
    }
  };
  const handleApplySavePlaytime = async () => {
    if (!game || !saveProgress || saveProgress.playtimeMinutes <= (game.playtime_minutes || 0) || applyingSaveProgress) {
      return;
    }
    setApplyingSaveProgress(true);
    try {
      if (window.electronAPI?.updatePlaytimeManual) {
        await window.electronAPI.updatePlaytimeManual(game.id, saveProgress.playtimeMinutes);
      } else if (window.electronAPI?.updateGame) {
        await window.electronAPI.updateGame(game.id, { playtime_minutes: saveProgress.playtimeMinutes });
      }
      if (window.electronAPI?.getGameById) {
        const updated = await window.electronAPI.getGameById(game.id);
        if (updated) {
          setGame(updated);
          onGameUpdated(updated);
        }
      }
      onShowToast?.(`⏱️ Đã cập nhật ${formatPlaytime(saveProgress.playtimeMinutes)} từ file save!`);
    } catch (err: any) {
      onShowToast?.(`❌ Không cập nhật được giờ từ save: ${formatUserError(err, 'Lỗi')}`);
    } finally {
      setApplyingSaveProgress(false);
    }
  };

  const handleMarkCompletedFromSave = async () => {
    if (!game || game.status === 'completed' || applyingSaveProgress) return;
    setApplyingSaveProgress(true);
    try {
      const now = new Date();
      const completedAtIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}T00:00:00`;
      if (window.electronAPI?.updateGame) {
        const updated = await window.electronAPI.updateGame(game.id, {
          status: 'completed',
          completed_at: game.completed_at || completedAtIso,
        });
        setGame(updated);
        setStatus('completed');
        setCompletedDate((updated.completed_at || completedAtIso).slice(0, 10));
        onGameUpdated(updated);
        onShowToast?.(`🏆 Đã đánh dấu "${game.title}" là Đã phá đảo!`);
      }
    } catch (err: any) {
      onShowToast?.(`❌ Không cập nhật được trạng thái: ${formatUserError(err, 'Lỗi')}`);
    } finally {
      setApplyingSaveProgress(false);
    }
  };

// Manual Playtime Save
  const handleSaveManualPlaytime = async () => {
    if (!game) return;
    const totalMinutes = editHours * 60 + editMins;
    setEditPlaytimeError('');
    if (totalMinutes > MAX_PLAYTIME_MINUTES) {
      setEditPlaytimeError(
        `Tổng giờ chơi tối đa là ${MAX_PLAYTIME_HOURS.toLocaleString('vi-VN')} giờ.`
      );
      return;
    }
    if (totalMinutes < recordedMinutes) {
      setEditPlaytimeError(`Tổng giờ chơi không thể thấp hơn ${formatPlaytime(recordedMinutes)} đã được ghi nhận.`);
      return;
    }
    try {
      if (window.electronAPI?.updatePlaytimeManual) {
        await window.electronAPI.updatePlaytimeManual(game.id, totalMinutes);
      } else if (window.electronAPI?.updateGame) {
        await window.electronAPI.updateGame(game.id, { playtime_minutes: totalMinutes });
      }

      if (window.electronAPI?.getGameById) {
        const updated = await window.electronAPI.getGameById(game.id);
        if (updated) {
          setGame(updated);
          onGameUpdated(updated);
        }
      }
      setEditPlaytimeOpen(false);
    } catch (err) {
      console.error('Failed to update playtime manual:', err);
      setEditPlaytimeError(formatUserError(err, 'Không lưu được giờ chơi. Hãy thử lại.'));
    }
  };
// Open Media Folder in Explorer
  const handleOpenFolder = async () => {
    if (!game || game.status === 'backlog') return; // wishlist: no folder on disk
    try {
      if (window.electronAPI?.openMediaFolder) {
        await window.electronAPI.openMediaFolder(game.title);
      }
    } catch (err) {
      console.error('Failed to open media folder:', err);
    }
  };
// Trigger F6 screenshot sync
  const handleTriggerSync = async () => {
    if (!game || syncingF6) return;
    setSyncingF6(true);
    try {
      if (window.electronAPI?.syncScreenshots) {
        const res = await window.electronAPI.syncScreenshots({ dryRun: false, targetGameId: game.id });
        await loadMedia(game.title);
        if (window.electronAPI?.getGameById) {
          const fresh = await window.electronAPI.getGameById(game.id);
          if (fresh) {
            setGame(fresh);
            onGameUpdated(fresh);
          }
        }

        // Chỉ tự động đẩy lên Google Drive khi người dùng bật Tự động đồng bộ Google Drive
        let autoDriveSync = false;
        try {
          const settings = await window.electronAPI?.getSettings?.();
          autoDriveSync = settings?.autoDriveSyncEnabled === true;
        } catch {}
        if (autoDriveSync && window.electronAPI?.uploadMediaToDrive) {
          window.electronAPI.uploadMediaToDrive({ gameTitle: game.title }).catch(console.error);
        }

        if (res && res.moved > 0) {
          onShowToast?.(
            autoDriveSync
              ? `📸 Đã gom ${res.moved} ảnh vào thư mục đã chọn. Đang đồng bộ lên Google Drive.`
              : `📸 Đã gom ${res.moved} ảnh vào ổ cục bộ thành công!`
          );
        } else {
          onShowToast?.(
            autoDriveSync
              ? `✨ Toàn bộ ảnh của "${game.title}" đã được lưu trong thư mục đã chọn.`
              : `✨ Toàn bộ ảnh của "${game.title}" đã được lưu trên máy!`
          );
        }
      }
    } catch (err: any) {
      console.error('Failed to trigger sync:', err);
      onShowToast?.(`❌ Lỗi đồng bộ ảnh: ${formatUserError(err, 'Không xác định.')}`);
    } finally {
      setSyncingF6(false);
    }
  };

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  // Delete Game
  const handleDeleteGame = () => {
    if (!game) return;
    setDeleteConfirmOpen(true);
  };

  const confirmDeleteGame = async () => {
    if (!game) return;
    const deletedId = game.id;
    setDeleteConfirmOpen(false);
    if (window.electronAPI?.deleteGame) {
      await window.electronAPI.deleteGame(deletedId);
      onBack();
    }
  };
const filteredMedia = useMemo(() => {
    if (mediaFilter === 'all') return mediaItems;
    if (mediaFilter === 'drive') return mediaItems.filter((m) => m.source === 'drive');
    return mediaItems.filter((m) => m.type === mediaFilter);
  }, [mediaItems, mediaFilter]);

  const displayedMedia = useMemo(() => {
    return filteredMedia.slice(0, visibleCount);
  }, [filteredMedia, visibleCount]);

  useEffect(() => {
    setVisibleCount(36);
  }, [mediaFilter, gameId]);

  const imageCount = useMemo(() => mediaItems.filter((m) => m.type === 'image').length, [mediaItems]);
  const videoCount = useMemo(() => mediaItems.filter((m) => m.type === 'video').length, [mediaItems]);
  const driveOnlyCount = useMemo(() => mediaItems.filter((m) => m.source === 'drive').length, [mediaItems]);

  useEffect(() => {
    if (mediaFilter === 'drive' && !drivePreviewLoading && driveOnlyCount === 0) {
      setMediaFilter('all');
    }
  }, [mediaFilter, drivePreviewLoading, driveOnlyCount]);

  const pullDriveButton = (
    <button
      type="button"
      onClick={() => void handlePullGameFromDrive()}
      disabled={pullingDriveGame}
      className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-300 transition-colors hover:bg-sky-500 hover:text-white disabled:opacity-50"
      title="Quét Google Drive và tải ảnh/video còn thiếu của game này về máy"
    >
      {pullingDriveGame ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <DownloadCloud className="h-3.5 w-3.5" />
      )}
      <span>{pullingDriveGame ? 'Đang kéo...' : driveOnlyCount > 0 ? `Kéo ảnh từ Drive (${driveOnlyCount})` : 'Kéo ảnh từ Drive'}</span>
    </button>
  );

  const deleteModalBreakdown = useMemo(() => {
    if (!deleteModalItems) {
      return { localCount: 0, driveOnlyCount: 0, localWithDriveCopyCount: 0 };
    }
    let localCount = 0;
    let driveCount = 0;
    let localWithDriveCopyCount = 0;
    for (const item of deleteModalItems) {
      if (item.source === 'drive') {
        driveCount++;
      } else {
        localCount++;
        const driveCopy = driveItemByLowerName.get(item.name.toLowerCase());
        if (driveCopy && (driveCopy.driveFileId || driveCopy.desktopSrcPath)) {
          localWithDriveCopyCount++;
        }
      }
    }
    return { localCount, driveOnlyCount: driveCount, localWithDriveCopyCount };
  }, [deleteModalItems, driveItemByLowerName]);

  const ratingLabel = useMemo(() => {
    if (rating === null || rating <= 0) return 'Chưa chấm điểm (Sẽ không tính vào xếp hạng)';
    if (rating >= 9.5) return 'Tuyệt tác bất hủ (Masterpiece)';
    if (rating >= 8.5) return 'Cực kỳ xuất sắc (Excellent)';
    if (rating >= 7.0) return 'Rất hay (Great)';
    if (rating >= 5.0) return 'Khá ổn (Decent)';
    return 'Dưới trung bình (Mediocre)';
  }, [rating]);

  if (!game) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <button type="button" onClick={onBack}>Không tải được game. Quay lại thư viện</button>
      </div>
    );
  }

  const statusMeta = getStatusMeta(status);
  const totalMinutes = Math.max(0, Number(game.playtime_minutes) || 0);
  const recordedValue = Number(game.recorded_playtime_minutes ?? totalMinutes);
  const recordedMinutes = Number.isFinite(recordedValue)
    ? Math.min(totalMinutes, Math.max(0, recordedValue))
    : totalMinutes;
  const manualMinutes = Math.max(0, totalMinutes - recordedMinutes);
  const playtimeExplanation = `Tổng giờ chơi: ${formatPlaytime(totalMinutes)}. App ghi nhận / dữ liệu cũ được giữ lại: ${formatPlaytime(recordedMinutes)}. Nhập thủ công: ${formatPlaytime(manualMinutes)}. Giờ nhập thủ công không tính vào bảng xếp hạng.`;

  return (
    <div className="gv-game-detail min-h-screen bg-amd-dark pb-20 select-none animate-in fade-in duration-200">
      {/* 16:9 Cinematic Hero Banner */}
      <div className="relative aspect-[16/9] max-h-[460px] w-full overflow-hidden bg-amd-dark">
        {formatDisplayUrl(game.banner_url) && !bannerError ? (
          <img
            src={formatDisplayUrl(game.banner_url)}
            alt={game.title}
            onError={() => setBannerError(true)}
            className="h-full w-full object-cover"
          />
        ) : formatDisplayUrl(game.cover_url) && !posterError ? (
          <img
            src={formatDisplayUrl(game.cover_url)}
            alt={game.title}
            onError={() => setPosterError(true)}
            className="h-full w-full object-cover blur-md scale-110 opacity-40"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-amd-card-hover to-amd-dark" />
        )}

        {/* Multi-stop smooth dark gradient fade to blend into background */}
        <div className="absolute inset-0 bg-gradient-to-t from-amd-dark via-amd-dark/60 to-black/40" />

        {/* Top Floating Bar: Back Button */}
        <div className="absolute inset-x-0 top-0 flex items-center justify-between p-6">
          <button
            onClick={attemptBack}
            className="flex items-center gap-2 rounded-xl bg-black/60 px-4 py-2 text-xs font-bold text-white backdrop-blur-md transition-all hover:bg-amd-red border border-white/10 shadow-lg"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Quay lại Thư viện (ESC)</span>
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="mx-auto max-w-7xl px-6">
        {/* Floating Poster & Header Section */}
        <div className="relative -mt-28 md:-mt-36 flex flex-col md:flex-row items-start gap-8 z-10">
          {/* 2:3 Vertical Floating Poster */}
          <div className="aspect-[2/3] w-48 sm:w-56 md:w-64 shrink-0 overflow-hidden rounded-2xl border-2 border-amd-border bg-amd-card shadow-2xl shadow-black/80">
            {formatDisplayUrl(game.cover_url) && !posterError ? (
              <img
                src={formatDisplayUrl(game.cover_url)}
                alt={game.title}
                onError={() => setPosterError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center text-amd-muted">
                <ImageIcon className="h-12 w-12 text-amd-red mb-2" />
                <span className="text-xs font-bold text-amd-text">{game.title}</span>
              </div>
            )}
          </div>

          {/* Details & Actions Header */}
          <div className="flex-1 pt-4 md:pt-14 space-y-4">
            {/* Title & Executable */}
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-3xl md:text-4xl font-black text-white tracking-tight">{game.title}</h1>
                <div
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold backdrop-blur-md ${statusMeta.colorClass}`}
                >
                  {statusMeta.icon}
                  <span>{statusMeta.label}</span>
                </div>
              </div>

              {/* Thư mục ảnh & File thực thi */}
              <div className="mt-2.5 flex flex-wrap items-center gap-2.5 text-xs">
                <div className="flex items-center gap-2 rounded-lg border border-amd-border bg-amd-dark px-3 py-1.5 font-mono shadow-inner">
                  <FolderOpen className="h-4 w-4 text-amd-red shrink-0" />
                  <span className="text-amd-muted font-sans font-medium">Thư mục ảnh:</span>
                  <span className="font-bold text-amd-text selection:bg-amd-red selection:text-white" title={mediaFolderPath || 'Chưa chọn thư mục trên máy này'}>
                    {mediaFolderPath || 'Chưa chọn thư mục trên máy này'}
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenFolder}
                    className="ml-2 flex items-center gap-1 rounded bg-amd-red px-2.5 py-1 text-[11px] font-bold text-white shadow transition-all hover:brightness-110 active:scale-95"
                    title="Mở thư mục ảnh trong Windows Explorer"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>Mở thư mục ảnh</span>
                  </button>
                </div>

                {game.exe_name && (
                  <div
                    className="flex items-center gap-1.5 rounded-lg border border-amd-border/70 bg-amd-card px-2.5 py-1.5 text-[11px] text-amd-muted"
                    title={game.exe_path ? `Đường dẫn đầy đủ: ${game.exe_path}` : undefined}
                  >
                    <span>File chạy:</span>
                    <span className="font-mono text-amd-text">{game.exe_name}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Playtime & Actions */}
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <div className="flex items-center gap-2 rounded-xl border border-amd-border bg-amd-card px-4 py-2.5">
                <Clock className="h-5 w-5 text-amd-red" />
                <div>
                  <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-amd-muted">
                    <span>Tổng thời gian chơi</span>
                    {manualMinutes > 0 && <button
                      type="button"
                      title={playtimeExplanation}
                      aria-label={playtimeExplanation}
                      className="rounded text-amber-400 outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                    >
                      <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>}
                  </div>
                  <div className="font-mono text-base font-black text-white">
                    {formatPlaytime(game.playtime_minutes)}
                  </div>
                </div>
                <button
                  onClick={() => {
                    setEditHours(Math.floor(totalMinutes / 60));
                    setEditMins(Math.round(totalMinutes % 60));
                    setEditPlaytimeError('');
                    setEditPlaytimeOpen(true);
                  }}
                  className="ml-2 p-1 text-amd-muted hover:text-amd-red transition-colors"
                  title="Chỉnh sửa giờ chơi thủ công"
                >
                  <Edit3 className="h-4 w-4" />
                </button>
              </div>

              {/* Action: Open media folder — wishlist games have no folder yet */}
              {game.status !== 'backlog' ? (
                <button
                  onClick={handleOpenFolder}
                  className="flex items-center gap-2 rounded-xl border border-amd-red/50 bg-amd-red/15 px-4 py-3 text-xs font-bold text-white shadow transition-all hover:bg-amd-red hover:shadow-[0_0_15px_rgba(255,42,68,0.35)]"
                  title={`Mở thư mục lưu trữ ảnh trong File Explorer: ${mediaFolderPath || 'Chưa chọn thư mục trên máy này'}`}
                >
                  <FolderOpen className="h-4 w-4 text-amd-red" />
                  <span>Mở thư mục ảnh Explorer</span>
                </button>
              ) : (
                <div
                  className="flex items-center gap-2 rounded-xl border border-purple-400/40 bg-purple-600/10 px-4 py-3 text-xs font-bold text-purple-300"
                  title="Game wishlist chỉ có ảnh bìa & banner — thư mục ảnh sẽ tự tạo khi bạn bắt đầu chơi"
                >
                  <BookmarkCheck className="h-4 w-4" />
                  <span>Wishlist — chưa có thư mục ảnh</span>
                </div>
              )}

              {/* Action: Sync F6 — not applicable to wishlist games */}
              {game.status !== 'backlog' && (
                <button
                  onClick={handleTriggerSync}
                  disabled={syncingF6}
                  className="flex items-center gap-2 rounded-xl border border-amd-border bg-amd-card px-4 py-3 text-xs font-bold text-white transition-all hover:border-amber-400 hover:bg-amd-card-hover disabled:opacity-50"
                  title="Gom ảnh F6 vào thư mục đã chọn và đồng bộ nếu đã bật Google Drive"
                >
                  {syncingF6 ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                      <span>Đang gom &amp; đẩy lên Drive...</span>
                    </>
                  ) : (
                    <>
                      <Zap className="h-4 w-4 text-amber-400" />
                      <span>Đồng bộ ảnh F6 &amp; Drive</span>
                    </>
                  )}
                </button>
              )}

              {pullDriveButton}

              {/* Action: Open Community Reviews & Details */}
              {onOpenCommunity && (
                <button
                  onClick={() => onOpenCommunity(gameToPublic(game))}
                  className="flex items-center gap-2 rounded-xl border border-sky-400/50 bg-sky-500/15 px-4 py-3 text-xs font-bold text-sky-200 shadow transition-all hover:bg-sky-500 hover:text-white hover:shadow-[0_0_15px_rgba(56,189,248,0.35)]"
                  title="Mở trang điểm số, đánh giá và thông tin game trên Cộng đồng"
                >
                  <MessageSquareText className="h-4 w-4 text-sky-300" />
                  <span>Xem điểm &amp; Đánh giá cộng đồng</span>
                </button>
              )}

              {/* Action: Delete Game */}
              <button
                onClick={handleDeleteGame}
                className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs font-bold text-rose-400 transition-all hover:border-rose-500 hover:bg-rose-500 hover:text-white"
                title="Xóa game khỏi thư viện GameVault"
              >
                <Trash2 className="h-4 w-4" />
                <span>Xóa game</span>
              </button>
            </div>
          </div>
        </div>

        {/* Save / Crack Progress Suggestion Banner */}
        {!saveProgressDismissed &&
          saveProgress &&
          (saveProgress.playtimeMinutes > (game.playtime_minutes || 0) ||
            (saveProgress.achievementsUnlocked > 0 && game.status !== 'completed') ||
            (saveProgress.saveDetected && (game.playtime_minutes || 0) === 0 && game.status !== 'completed')) && (
            <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-950/35 via-[#181523]/90 to-purple-950/25 px-4 py-3 text-xs text-white shadow-lg sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    <HardDrive className="h-3 w-3" />
                    Phát hiện dữ liệu save trên máy
                  </span>
                  {saveProgress.achievementsUnlocked > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-purple-400/35 bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-200">
                      <Trophy className="h-3 w-3" />
                      {saveProgress.achievementsUnlocked}
                      {saveProgress.achievementsTotal ? `/${saveProgress.achievementsTotal}` : ''} thành tựu
                    </span>
                  )}
                </div>
                <p className="text-zinc-200">
                  {saveProgress.playtimeMinutes > (game.playtime_minutes || 0) ? (
                    <>
                      Tìm thấy <strong className="text-emerald-300">{formatPlaytime(saveProgress.playtimeMinutes)}</strong> trong file save
                      {saveProgress.completionHint ? ' kèm dấu hiệu đã hoàn thành game' : ''}. Bạn có muốn cập nhật không?
                    </>
                  ) : saveProgress.completionHint ? (
                    <>Thành tựu mở khóa cho thấy bạn có thể đã hoàn thành game này.</>
                  ) : (
                    <>Đã có file save trên máy nhưng giờ chơi hiện tại là 0 phút. Bạn đã phá đảo game này chưa?</>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {saveProgress.playtimeMinutes > (game.playtime_minutes || 0) && (
                  <button
                    type="button"
                    disabled={applyingSaveProgress}
                    onClick={handleApplySavePlaytime}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-emerald-400 disabled:opacity-50 transition-all"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>Áp dụng {formatPlaytime(saveProgress.playtimeMinutes)}</span>
                  </button>
                )}
                {game.status !== 'completed' && (
                  <button
                    type="button"
                    disabled={applyingSaveProgress}
                    onClick={handleMarkCompletedFromSave}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-amber-400 disabled:opacity-50 transition-all"
                  >
                    <Trophy className="h-3.5 w-3.5" />
                    <span>Đánh dấu Đã phá đảo</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={applyingSaveProgress}
                  onClick={() => setSaveProgressDismissed(true)}
                  className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-white/10"
                >
                  Ẩn
                </button>
              </div>
            </div>
          )}

        {/* Detail View Tab Bar */}
        <nav aria-label="Tab chi tiết game" className="mt-8 flex flex-wrap items-center gap-2 border-b border-amd-border pb-3">
          <button
            type="button"
            aria-pressed={activeTab === 'review'}
            onClick={() => setActiveTab('review')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all ${
              activeTab === 'review'
                ? 'bg-amd-red text-white shadow-md shadow-amd-red/25'
                : 'border border-amd-border bg-amd-card text-amd-muted hover:border-[#373c4e] hover:text-white'
            }`}
          >
            <Star className="h-4 w-4" />
            <span>Đánh giá</span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === 'media'}
            onClick={() => setActiveTab('media')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all ${
              activeTab === 'media'
                ? 'bg-amd-red text-white shadow-md shadow-amd-red/25'
                : 'border border-amd-border bg-amd-card text-amd-muted hover:border-[#373c4e] hover:text-white'
            }`}
          >
            <ImageIcon className="h-4 w-4" />
            <span>Ảnh</span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === 'saves'}
            onClick={() => setActiveTab('saves')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all ${
              activeTab === 'saves'
                ? 'bg-amd-red text-white shadow-md shadow-amd-red/25'
                : 'border border-amd-border bg-amd-card text-amd-muted hover:border-amber-500/50 hover:text-white'
            }`}
          >
            <HardDrive className="h-4 w-4" />
            <span>Save</span>
          </button>
          {hasVietnamesePatch(game.title, game.steam_id) && (
            <button type="button" aria-pressed={activeTab === 'vietnamese'} onClick={() => setActiveTab('vietnamese')}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-all ${activeTab === 'vietnamese' ? 'bg-amd-red text-white' : 'border border-amd-border bg-amd-card text-amd-muted hover:text-white'}`}>
              <Languages size={16} /> Việt hóa
            </button>
          )}
        </nav>

        {activeTab === 'vietnamese' && hasVietnamesePatch(game.title, game.steam_id) && <VietnamesePatch />}
        {activeTab === 'saves' && (
          <div className="mt-6">
            <SaveVaultSection gameId={game.id} />
          </div>
        )}
        <div className={activeTab === 'review' ? '' : 'hidden'} hidden={activeTab !== 'review'}>
        {/* Status, Score & Impression Hub */}
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Status & Rating Panel */}
          <div className="rounded-2xl border border-amd-border bg-amd-card p-6 space-y-5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-amd-muted flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" />
              <span>Trạng thái &amp; Đánh giá</span>
            </h2>

            {/* Status Select */}
            <div>
              <label className="block text-xs font-semibold text-amd-muted mb-1.5">Trạng thái chơi:</label>
              <select
                value={status}
                onChange={(e) => handleStatusChange(e.target.value as GameStatus)}
                className="w-full rounded-xl border border-amd-border bg-amd-dark px-3.5 py-2.5 text-xs font-bold text-white outline-none focus:border-amd-red"
              >
                <option value="playing">🎮 Gần đây</option>
                <option value="completed">🏆 Đã phá đảo</option>
                <option value="backlog">⏳ Chờ chơi (Để dành)</option>
                <option value="paused">⏸️ Tạm dừng</option>
                <option value="dropped">🚫 Bỏ dở</option>
              </select>
            </div>

            {/* Completion Date (if completed) */}
            {status === 'completed' && (
              <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-amber-300">
                    🏆 Ngày phá đảo:
                  </label>
                  {latestMediaDate && latestMediaDate !== completedDate && (
                    <button
                      type="button"
                      onClick={() => handleCompletedDateChange(latestMediaDate)}
                      className="text-[10px] font-bold text-amber-400 hover:text-amber-300 underline"
                      title="Lấy theo ngày chụp ảnh/clip cuối cùng trong thư mục ảnh"
                    >
                      📸 Lấy ngày ảnh cuối ({latestMediaDate})
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-amber-400 shrink-0" />
                  <input
                    type="date"
                    value={completedDate}
                    onChange={(e) => handleCompletedDateChange(e.target.value)}
                    className="flex-1 rounded-xl border border-amd-border bg-amd-dark px-3 py-1.5 text-xs text-white outline-none focus:border-amber-400"
                  />
                </div>
                {latestMediaDate && latestMediaDate === completedDate ? (
                  <p className="text-[10px] text-emerald-400">
                    Ngày đã chọn trùng với ảnh/clip cuối cùng ({latestMediaDate}).
                  </p>
                ) : (
                  <p className="text-[10px] text-amd-muted">
                    Không nhớ ngày thì để trống. Chỉ lưu ngày khi bạn chọn hoặc bấm lấy ngày ảnh cuối.
                  </p>
                )}
              </div>
            )}

            {/* 10-Star Interactive Rating & Slider */}
            <div className="pt-2 border-t border-amd-border">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-amd-muted">Điểm cá nhân:</span>
                <div className="flex items-center gap-2">
                  <span className={`text-base font-black ${rating !== null && rating > 0 ? 'text-amber-400' : 'text-amd-muted'}`}>
                    {rating !== null && rating > 0 ? `${formatScore(rating)} / 10` : 'Chưa chấm'}
                  </span>
                  {rating !== null && rating > 0 && (
                    <button
                      onClick={() => handleRatingChange(null)}
                      className="text-[10px] text-amd-muted hover:text-amd-red underline transition-colors cursor-pointer"
                      title="Xóa đánh giá (Về trạng thái chưa chấm)"
                    >
                      (Xóa điểm)
                    </button>
                  )}
                </div>
              </div>

              {/* 10-Star Bar */}
              <div className="flex items-center justify-between gap-1 py-1">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((star) => (
                  <button
                    key={star}
                    onClick={() => handleRatingChange(star)}
                    className="p-1 transition-transform hover:scale-125 focus:outline-none"
                    title={`Chấm ${star} điểm`}
                  >
                    <Star
                      className={`h-5 w-5 ${
                        rating !== null && rating > 0 && rating >= star
                          ? 'fill-amber-400 text-amber-400'
                          : 'text-amd-border hover:text-amber-300'
                      }`}
                    />
                  </button>
                ))}
              </div>

              {/* Continuous 1.0 - 10.0 Slider */}
              <div className="mt-3">
                <input
                  type="range"
                  min="1"
                  max="10"
                  step="0.5"
                  value={rating && rating > 0 ? rating : 7.5}
                  onChange={(e) => handleRatingChange(parseFloat(e.target.value))}
                  className="w-full h-1.5 cursor-pointer appearance-none rounded bg-amd-dark accent-amber-400 outline-none"
                />
              </div>

              <div className="mt-2 text-center text-xs font-semibold text-amd-muted italic">
                {ratingLabel}
              </div>

              {onOpenCommunity && (
                <button
                  onClick={() => onOpenCommunity(gameToPublic(game))}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-sky-400/50 bg-sky-500/15 px-3 py-2.5 text-xs font-bold text-sky-200 transition hover:bg-sky-500 hover:text-white"
                  title="Mở trang đánh giá, điểm số, cấu hình và top người chơi trên tab Cộng đồng"
                >
                  <MessageSquareText className="h-4 w-4" />
                  Xem đánh giá &amp; Điểm cộng đồng
                </button>
              )}
            </div>
          </div>

          {/* Story Impressions / Review / Notes Editor */}
          <div className="lg:col-span-2 rounded-2xl border border-amd-border bg-amd-card p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold uppercase tracking-wider text-amd-muted flex items-center gap-2">
                  <FileText className="h-4 w-4 text-amd-red" />
                  <span>Cảm nhận cốt truyện &amp; Ghi chú (Review &amp; Notes)</span>
                </h2>
                {notesSaved ? (
                  <span className="flex items-center gap-1 text-xs text-emerald-400 font-bold animate-in fade-in">
                    <Check className="h-3.5 w-3.5" /> Đã lưu
                  </span>
                ) : hasUnsavedChanges ? (
                  <span className="flex items-center gap-1.5 text-xs text-amber-400 font-semibold">
                    <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" /> Chưa lưu thay đổi
                  </span>
                ) : null}
              </div>

              <textarea
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                placeholder="Ghi lại cảm nghĩ về cốt truyện, lối chơi, kết thúc ấn tượng, cấu hình đồ họa tối ưu hoặc hướng dẫn phá đảo bí mật..."
                rows={6}
                className="w-full rounded-xl border border-amd-border bg-amd-dark p-3.5 text-xs text-amd-text placeholder-amd-muted outline-none focus:border-amd-red resize-none"
              />
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-amd-border mt-4">
              <span className="text-[11px] text-amd-muted">
                Điểm và cảm nhận được lưu trên máy và đồng bộ công khai khi đăng nhập. Cần chấm điểm để tham gia Top game.
              </span>
              <button
                onClick={() => void handleSaveNotes()}
                disabled={savingNotes}
                className={`flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold text-white shadow transition-all ${
                  hasUnsavedChanges
                    ? 'bg-amd-red hover:brightness-110 ring-2 ring-amd-red/40'
                    : 'bg-amd-red hover:brightness-110'
                }`}
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingNotes ? 'Đang lưu…' : hasUnsavedChanges ? 'Lưu thay đổi' : 'Lưu cảm nhận'}</span>
              </button>
            </div>
            {reviewSyncMessage && <p role="status" className="mt-3 text-xs text-[#adb4c4]">{reviewSyncMessage}</p>}
          </div>
        </div>

        <FrameLimitPanel key={game.id} gameId={game.id} />
        <PerformancePanel gameId={game.id} status={game.status} />

        {/* Performance & Historic Sessions Section */}
        {sessions.length > 0 && (
          <div className="mt-12 space-y-4">
            {/* Aggregate FPS stat (dữ liệu cho bảng xếp hạng hiệu năng) */}
            {gameFpsStats && (
              <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4">
                <div className="flex items-center gap-2">
                  <Zap className="h-5 w-5 text-emerald-400" />
                  <div>
                    <div className="text-[10px] uppercase font-bold text-amd-muted">FPS trung bình (tổng hợp)</div>
                    <div className="font-mono text-lg font-black text-emerald-400">
                      {gameFpsStats.avg.toFixed(1)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-4 text-xs text-amd-muted">
                  <span>1% low: <b className="font-mono text-amd-text">{gameFpsStats.low1pct?.toFixed(1) ?? '—'}</b></span>
                  <span>Cao nhất: <b className="font-mono text-amd-text">{gameFpsStats.best.toFixed(0)}</b></span>
                  <span>Thấp nhất: <b className="font-mono text-amd-text">{gameFpsStats.worst.toFixed(0)}</b></span>
                  <span>Phiên đoán: <b className="font-mono text-amd-text">{gameFpsStats.sessions}</b></span>
                </div>
              </div>
            )}

            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <History className="h-4 w-4 text-amber-400" />
              <span>Lịch sử các phiên chơi ({sessions.length})</span>
            </h2>
            <div className="max-h-60 overflow-y-auto rounded-2xl border border-amd-border bg-amd-card p-4 space-y-2">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-lg bg-amd-dark px-4 py-2 text-xs border border-amd-border/50"
                >
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-amd-muted">
                      {new Date(s.start_time).toLocaleString('vi-VN')}
                    </span>
                    <span className="rounded bg-amd-border px-2 py-0.5 text-[10px] text-amd-muted">
                      {s.source === 'amd_import' ? 'AMD Import' : s.source === 'tracker' ? 'Zero-Impact Tracker' : 'Thủ công'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    {s.fps_avg != null && s.fps_avg > 0 && (
                      <span
                        className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-400 border border-emerald-500/30"
                        title={`1% low: ${s.fps_1pct_low != null ? s.fps_1pct_low.toFixed(0) : '—'} FPS · ${s.fps_samples ?? 0} frame`}
                      >
                        {s.fps_avg.toFixed(0)} FPS
                      </span>
                    )}
                    <div className="font-mono font-bold text-amd-text">
                      {s.duration_minutes} phút
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        </div>

        <div className={activeTab === 'media' ? '' : 'hidden'} hidden={activeTab !== 'media'}>
        {/* Media Gallery Section */}
        <div className="mt-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-amd-border pb-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-black text-white flex items-center gap-2">
                <ImageIcon className="h-5 w-5 text-amd-red" />
                <span>Thư viện Media ({mediaItems.length})</span>
              </h2>

              {/* Media Filter Tabs */}
              <div className="flex rounded-lg bg-amd-card p-1 border border-amd-border">
                <button
                  onClick={() => setMediaFilter('all')}
                  className={`rounded-md px-3 py-1 text-xs font-bold transition-all ${
                    mediaFilter === 'all' ? 'bg-amd-red text-white' : 'text-amd-muted hover:text-white'
                  }`}
                >
                  Tất cả [{mediaItems.length}]
                </button>
                <button
                  onClick={() => setMediaFilter('image')}
                  className={`rounded-md px-3 py-1 text-xs font-bold transition-all ${
                    mediaFilter === 'image' ? 'bg-amd-red text-white' : 'text-amd-muted hover:text-white'
                  }`}
                >
                  Ảnh chụp [{imageCount}]
                </button>
                <button
                  onClick={() => setMediaFilter('video')}
                  className={`rounded-md px-3 py-1 text-xs font-bold transition-all ${
                    mediaFilter === 'video' ? 'bg-amd-red text-white' : 'text-amd-muted hover:text-white'
                  }`}
                >
                  Video Clip [{videoCount}]
                </button>
                {driveOnlyCount > 0 && (
                  <button
                    onClick={() => setMediaFilter('drive')}
                    className={`rounded-md px-3 py-1 text-xs font-bold transition-all flex items-center gap-1 ${
                      mediaFilter === 'drive' ? 'bg-sky-500 text-white' : 'text-sky-300 hover:text-white'
                    }`}
                    title="Các ảnh/video chỉ đang nằm trên Google Drive (chưa tải về ổ cứng)"
                  >
                    <Cloud className="h-3 w-3" />
                    <span>Trên Drive [{driveOnlyCount}]</span>
                  </button>
                )}
              </div>

              {drivePreviewLoading && (
                <span className="flex items-center gap-1.5 text-[11px] text-sky-300/80">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Đang kiểm tra Drive...</span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {mediaItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectMode((prev) => {
                      const next = !prev;
                      if (!next) setSelectedMediaPaths(new Set());
                      return next;
                    });
                  }}
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                    selectMode
                      ? 'border-amd-red bg-amd-red text-white'
                      : 'border-amd-border bg-amd-card text-amd-muted hover:text-white'
                  }`}
                  title="Chọn nhiều ảnh/video để xóa hàng loạt"
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  <span>{selectMode ? 'Đang chọn' : 'Chọn nhiều'}</span>
                </button>
              )}

              {mediaFilter === 'drive' && driveOnlyCount > 0 && (
                <button
                  type="button"
                  onClick={() => openDeleteMediaModal(mediaItems.filter((m) => m.source === 'drive'))}
                  className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-300 transition-colors hover:bg-rose-600 hover:text-white"
                  title="Xóa toàn bộ ảnh/video chỉ còn trên Google Drive của game này"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa hết trên Drive ({driveOnlyCount})</span>
                </button>
              )}

              {(mediaLoading || filteredMedia.length > 0) && pullDriveButton}

              {hasDriveFolderLink && (
                <button
                  type="button"
                  onClick={handleOpenDriveFolder}
                  className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-300 transition-colors hover:bg-emerald-500/25"
                  title={
                    drivePreview?.source === 'desktop'
                      ? 'Mở thẳng thư mục game trên ổ Google Drive Desktop'
                      : 'Mở thẳng thư mục game này trên Google Drive (không cần tải về máy)'
                  }
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{drivePreview?.source === 'desktop' ? 'Mở thư mục Drive' : 'Mở trên Drive'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleOpenFolder}
                className="flex items-center gap-1.5 rounded-lg border border-amd-red/40 bg-amd-red/15 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-amd-red"
                title="Mở thư mục ảnh này trong Windows Explorer"
              >
                <FolderOpen className="h-3.5 w-3.5 text-amd-red" />
                <span>Mở thư mục ảnh</span>
              </button>

              <button
                onClick={() => loadMedia(game.title)}
                className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-3 py-1.5 text-xs text-amd-muted hover:text-white transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Làm mới</span>
              </button>
            </div>
          </div>

          {selectMode && filteredMedia.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amd-red/35 bg-amd-card/90 px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-white">
                <CheckSquare className="h-4 w-4 text-amd-red" />
                <span>
                  Đã chọn <span className="font-mono text-amd-red">{selectedMediaPaths.size}</span> / {filteredMedia.length} mục
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedMediaPaths(new Set(filteredMedia.map((m) => m.path)))}
                  className="rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1 font-semibold text-amd-muted hover:text-white transition-colors"
                >
                  Chọn tất cả ({filteredMedia.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedMediaPaths(new Set())}
                  disabled={selectedMediaPaths.size === 0}
                  className="rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1 font-semibold text-amd-muted hover:text-white disabled:opacity-40 transition-colors"
                >
                  Bỏ chọn
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const chosen = mediaItems.filter((m) => selectedMediaPaths.has(m.path));
                    openDeleteMediaModal(chosen);
                  }}
                  disabled={selectedMediaPaths.size === 0}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1 font-bold text-white hover:bg-rose-500 disabled:opacity-40 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa đã chọn ({selectedMediaPaths.size})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectMode(false);
                    setSelectedMediaPaths(new Set());
                  }}
                  className="rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1 font-semibold text-white hover:bg-amd-card-hover transition-colors"
                >
                  Xong
                </button>
              </div>
            </div>
          )}

          {/* Media Grid */}
          {mediaLoading ? (
            <div className="flex h-48 items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-amd-red" />
            </div>
          ) : filteredMedia.length === 0 ? (
            <div className="rounded-2xl border border-amd-border bg-amd-card p-10 text-center text-amd-muted">
              <ImageIcon className="h-12 w-12 text-amd-border mx-auto mb-2" />
              <p className="text-sm font-semibold text-white">Chưa có tệp hình ảnh hoặc video trong thư mục</p>
              <p className="mt-1 font-mono text-xs text-amd-muted">
                Đường dẫn thư mục: <span className="font-bold text-amd-red">{mediaFolderPath || 'Chưa chọn thư mục trên máy này'}</span>
              </p>
              <p className="mt-1 text-xs text-amd-muted">
                Bạn có thể copy ảnh/video trực tiếp vào thư mục này, hoặc nhấn phím F6 trong game rồi dùng nút "Đồng bộ ảnh F6".
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                {hasDriveFolderLink && (
                  <button
                    type="button"
                    onClick={handleOpenDriveFolder}
                    className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-bold text-emerald-300 transition-all hover:bg-emerald-500/30"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>{drivePreview?.source === 'desktop' ? 'Mở thư mục Drive' : 'Mở trên Google Drive'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleOpenFolder}
                  className="flex items-center gap-2 rounded-xl bg-amd-red px-4 py-2 text-xs font-bold text-white transition-all hover:brightness-110 shadow-lg shadow-amd-red/25"
                >
                  <FolderOpen className="h-4 w-4" />
                  <span>Mở thư mục ảnh trong Explorer</span>
                </button>
                <button
                  type="button"
                  onClick={handleTriggerSync}
                  disabled={syncingF6}
                  className="flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-xs font-bold text-amber-300 transition-all hover:bg-amber-400 hover:text-black disabled:opacity-50"
                  title="Gom ảnh F6 vào thư mục đã chọn và đồng bộ nếu đã bật Google Drive"
                >
                  {syncingF6 ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                      <span>Đang gom &amp; đẩy lên Drive...</span>
                    </>
                  ) : (
                    <>
                      <Zap className="h-4 w-4" />
                      <span>Đồng bộ ảnh F6 &amp; Drive</span>
                    </>
                  )}
                </button>
                {pullDriveButton}
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {displayedMedia.map((item) => {
                  const isVideo = item.type === 'video';
                  const isDrive = item.source === 'drive';
                  const isDownloadingThis = downloadingFilePath === item.path;
                  const isSelected = selectMode && selectedMediaPaths.has(item.path);
                  const thumbUrl = item.thumbUrl || (item.url + (item.url.includes('?') ? '&' : '?') + 'thumb=1&w=480');
                  return (
                    <div
                      key={item.path}
                      onClick={() => {
                        if (selectMode) {
                          toggleSelectMediaPath(item.path);
                          return;
                        }
                        if (isVideo) {
                          setActiveVideo(item);
                        } else {
                          // find index in image-only array for lightbox
                          const imgIdx = mediaItems.filter((m) => m.type === 'image').findIndex((m) => m.path === item.path);
                          setLightboxIndex(imgIdx >= 0 ? imgIdx : 0);
                        }
                      }}
                      className={`group relative aspect-[16/9] cursor-pointer overflow-hidden rounded-xl border bg-amd-dark transition-all ${
                        isSelected
                          ? 'border-amd-red ring-2 ring-amd-red/70 shadow-[0_4px_20px_rgba(255,42,68,0.35)]'
                          : 'border-amd-border hover:border-amd-red hover:shadow-[0_4px_20px_rgba(255,42,68,0.25)]'
                      }`}
                    >
                      {isVideo ? (
                        <div className="relative h-full w-full bg-amd-card flex items-center justify-center">
                          {isDrive && item.thumbUrl ? (
                            <ProgressiveImage
                              src={item.thumbUrl}
                              alt={item.name}
                              lazyViewport
                              className="h-full w-full object-cover opacity-80"
                            />
                          ) : (
                            <video src={item.url} className="h-full w-full object-cover opacity-80" preload="none" />
                          )}
                          <div className="absolute flex h-10 w-10 items-center justify-center rounded-full bg-black/75 text-amd-red border border-amd-red/50 group-hover:scale-110 transition-transform">
                            <Play className="h-5 w-5 fill-amd-red pl-0.5" />
                          </div>
                          <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 text-[9px] font-bold text-white">
                            VIDEO
                          </span>
                        </div>
                      ) : (
                        <ProgressiveImage
                          src={thumbUrl}
                          alt={item.name}
                          lazyViewport
                          showEmptyIcon
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      )}

                      {selectMode && (
                        <div
                          className={`absolute top-1.5 left-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-md border backdrop-blur-sm transition-colors ${
                            isSelected
                              ? 'border-amd-red bg-amd-red text-white'
                              : 'border-white/40 bg-black/70 text-white/70'
                          }`}
                        >
                          {isSelected ? <Check className="h-3.5 w-3.5" /> : <Square className="h-3 w-3" />}
                        </div>
                      )}

                      {isDrive && (
                        <>
                          <span
                            className={`absolute top-1.5 ${selectMode ? 'left-8' : 'left-1.5'} flex items-center gap-1 rounded bg-black/75 border border-sky-400/40 px-1.5 py-0.5 text-[9px] font-bold text-sky-300 backdrop-blur-sm`}
                            title="Đang xem preview từ Google Drive (chưa tải về ổ cứng)"
                          >
                            <Cloud className="h-2.5 w-2.5" />
                            <span>Drive</span>
                          </span>
                          {!selectMode && (
                            <div className="absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDownloadSingleDriveItem(item);
                                }}
                                disabled={Boolean(downloadingFilePath)}
                                className="flex h-6 w-6 items-center justify-center rounded-md bg-black/75 border border-sky-400/40 text-sky-300 hover:bg-sky-500 hover:text-white transition-all disabled:opacity-60"
                                title={`Tải "${item.name}" về máy`}
                              >
                                {isDownloadingThis ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <DownloadCloud className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDeleteMediaModal([item]);
                                }}
                                className="flex h-6 w-6 items-center justify-center rounded-md bg-black/75 border border-rose-500/40 text-rose-300 hover:bg-rose-600 hover:text-white transition-all"
                                title={`Xóa "${item.name}" trên Google Drive`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </>
                      )}

                      {!isDrive && !selectMode && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDeleteMediaModal([item]);
                          }}
                          className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-black/75 border border-rose-500/40 text-rose-300 opacity-0 group-hover:opacity-100 hover:bg-rose-600 hover:text-white transition-all"
                          title={`Xóa "${item.name}"`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {/* Bottom Metadata Overlay */}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-2 text-[10px] text-white opacity-0 group-hover:opacity-100 transition-opacity">
                        <p className="truncate font-semibold">{item.name}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {filteredMedia.length > visibleCount && (
                <div className="flex items-center justify-center gap-3 pt-6">
                  <button
                    onClick={() => setVisibleCount((prev) => prev + 36)}
                    className="flex items-center gap-2 rounded-xl border border-amd-border bg-amd-card px-6 py-2.5 text-xs font-bold text-white transition-all hover:border-amd-red hover:bg-amd-card-hover"
                  >
                    <span>Hiển thị thêm ({Math.min(36, filteredMedia.length - visibleCount)} / {filteredMedia.length - visibleCount} còn lại)</span>
                  </button>
                  <button
                    onClick={() => setVisibleCount(filteredMedia.length)}
                    className="rounded-xl border border-amd-border bg-amd-dark px-4 py-2.5 text-xs font-bold text-amd-muted hover:text-white transition-colors"
                  >
                    Tải tất cả ({filteredMedia.length})
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <ScreenshotShare game={game} media={mediaItems} />
        </div>
      </div>

      {/* Lightbox for Images */}
      {lightboxIndex !== null && (
        <Lightbox
          items={mediaItems.filter((m) => m.type === 'image')}
          currentIndex={lightboxIndex}
          isOpen={lightboxIndex !== null}
          onClose={() => setLightboxIndex(null)}
          onNavigate={(newIdx) => setLightboxIndex(newIdx)}
          onDownloadDriveItem={handleDownloadSingleDriveItem}
          downloadingItemPath={downloadingFilePath}
          onOpenExternal={(url) => void window.electronAPI?.openExternalUrl?.(url)}
          onDeleteItem={(item) => openDeleteMediaModal([item])}
          deletingItemPath={deletingMedia && deleteModalItems?.length === 1 ? deleteModalItems[0].path : null}
          pauseKeyboard={deleteModalItems !== null}
        />
      )}

      {/* Video Player Modal */}
      {activeVideo && (
        <VideoPlayer
          item={activeVideo}
          gameTitle={game.title}
          isOpen={activeVideo !== null}
          onClose={() => setActiveVideo(null)}
          onOpenFolder={handleOpenFolder}
          onDownloadDriveItem={handleDownloadSingleDriveItem}
          isDownloading={downloadingFilePath === activeVideo.path}
          onOpenExternal={(url) => void window.electronAPI?.openExternalUrl?.(url)}
          onDeleteItem={(item) => openDeleteMediaModal([item])}
          isDeleting={deletingMedia}
          pauseKeyboard={deleteModalItems !== null}
        />
      )}

      {/* Edit Playtime Modal */}
      {editPlaytimeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-sm rounded-2xl border border-amd-border bg-amd-card p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Clock className="h-5 w-5 text-amd-red" />
              <span>Chỉnh sửa thời gian chơi</span>
            </h3>
            <p className="text-xs text-amd-muted">
              Nhập tổng số giờ và phút cho {game.title}. Phần nhập thêm được hiển thị trong thư viện nhưng không tính vào bảng xếp hạng.
            </p>
            <p className="text-xs text-amd-muted">
              Giờ được ghi nhận: {formatPlaytime(recordedMinutes)}. Tổng giờ không thể thấp hơn phần này.
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-amd-muted mb-1">Giờ (Hours):</label>
                <input
                  type="number"
                  min="0"
                  max={MAX_PLAYTIME_HOURS}
                  value={editHours}
                  onChange={(e) => setEditHours(Math.max(0, parseInt(e.target.value) || 0))}
                  className="w-full rounded-lg border border-amd-border bg-amd-dark px-3 py-2 text-xs font-mono text-white outline-none focus:border-amd-red"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-amd-muted mb-1">Phút (Minutes):</label>
                <input
                  type="number"
                  min="0"
                  max="59"
                  value={editMins}
                  onChange={(e) => setEditMins(Math.max(0, Math.min(59, parseInt(e.target.value) || 0)))}
                  className="w-full rounded-lg border border-amd-border bg-amd-dark px-3 py-2 text-xs font-mono text-white outline-none focus:border-amd-red"
                />
              </div>
            </div>

            {editPlaytimeError && (
              <p role="alert" className="text-xs text-rose-400">{editPlaytimeError}</p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setEditPlaytimeOpen(false)}
                className="rounded-lg border border-amd-border bg-amd-dark px-3 py-1.5 text-xs font-semibold text-amd-muted hover:text-white"
              >
                Hủy
              </button>
              <button
                onClick={handleSaveManualPlaytime}
                className="rounded-lg bg-amd-red px-4 py-1.5 text-xs font-bold text-white shadow hover:brightness-110"
              >
                Lưu thay đổi
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={deleteConfirmOpen}
        title="Xóa trò chơi khỏi thư viện"
        message={
          game
            ? `Bạn có chắc chắn muốn xóa "${game.title}" khỏi thư viện GameVault không?\n\n(Lưu ý: Chỉ xóa khỏi danh sách app GameVault, không ảnh hưởng đến file game thực tế trên máy tính của bạn)`
            : ''
        }
        confirmText="Xóa khỏi thư viện"
        onConfirm={confirmDeleteGame}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      <ConfirmModal
        isOpen={driveDesktopPromptOpen}
        title="Chưa tìm thấy ảnh trên Google Drive"
        message={
          'Chưa phát hiện Google Drive for Desktop trên máy này và cũng chưa thấy ảnh trong Drive API (GameVault/Media).\n\n' +
          '• Cách 1: Cài Google Drive for Desktop và đăng nhập cùng Gmail để app tự nhận ổ Drive và kéo đúng cấu trúc thư mục game.\n' +
          '• Cách 2: Trên máy gốc, mở Đồng bộ → Ảnh & Video và bấm "Sao lưu lên Drive" để đẩy 1 bản duy nhất vào GameVault/Media — dùng chung cho cả máy có và không có Drive Desktop.'
        }
        confirmText="Tải Google Drive for Desktop"
        onConfirm={() => {
          setDriveDesktopPromptOpen(false);
          void window.electronAPI?.openExternalUrl?.('https://www.google.com/drive/download/');
        }}
        onCancel={() => setDriveDesktopPromptOpen(false)}
      />

      {/* Delete Media Confirmation Modal */}
      {deleteModalItems && deleteModalItems.length > 0 && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl border border-amd-border bg-amd-card p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-amd-border pb-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400" />
                <span>
                  {deleteModalItems.length === 1
                    ? 'Xóa tệp media'
                    : `Xóa ${deleteModalItems.length} tệp media`}
                </span>
              </h3>
              <button
                type="button"
                disabled={deletingMedia}
                onClick={() => setDeleteModalItems(null)}
                className="rounded-lg p-1 text-amd-muted hover:text-white disabled:opacity-40"
              >
                <span className="sr-only">Đóng</span>
                ✕
              </button>
            </div>

            <div className="space-y-2.5 text-xs leading-relaxed text-[#c4c9d4]">
              {deleteModalItems.length === 1 ? (
                <p>
                  Bạn muốn xóa{' '}
                  <strong className="text-white break-all">{deleteModalItems[0].name}</strong>?
                </p>
              ) : (
                <p>
                  Bạn sắp xóa <strong className="text-white">{deleteModalItems.length} tệp</strong>
                  {deleteModalBreakdown.localCount > 0 && deleteModalBreakdown.driveOnlyCount > 0
                    ? ` (${deleteModalBreakdown.localCount} trên máy, ${deleteModalBreakdown.driveOnlyCount} chỉ có trên Drive)`
                    : deleteModalBreakdown.driveOnlyCount > 0
                      ? ' trên Google Drive'
                      : ' trên máy'}
                  .
                </p>
              )}

              {deleteModalBreakdown.localCount > 0 && (
                <p className="text-[11px] text-amd-muted">
                  • Tệp trên máy sẽ được đưa vào Thùng rác (Recycle Bin).
                </p>
              )}

              {deleteModalBreakdown.driveOnlyCount > 0 && (
                <p className="text-[11px] text-sky-300/90">
                  • Tệp trên Google Drive sẽ được chuyển vào Thùng rác Drive (khôi phục được trong 30 ngày).
                </p>
              )}

              {deleteModalBreakdown.localWithDriveCopyCount > 0 && (
                <label className="mt-2 flex cursor-pointer items-start gap-2.5 rounded-xl border border-sky-500/35 bg-sky-500/10 p-3 text-xs text-sky-100 hover:bg-sky-500/15 transition-colors">
                  <input
                    type="checkbox"
                    checked={deleteAlsoDriveCopy}
                    disabled={deletingMedia}
                    onChange={(e) => setDeleteAlsoDriveCopy(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-amd-red rounded cursor-pointer"
                  />
                  <div>
                    <div className="font-bold text-white">
                      Xóa luôn bản sao trên Google Drive ({deleteModalBreakdown.localWithDriveCopyCount} tệp)
                    </div>
                    <div className="mt-0.5 text-[11px] text-sky-300/80">
                      Chuyển vào Thùng rác Drive, khôi phục được trong 30 ngày.
                    </div>
                  </div>
                </label>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-amd-border pt-3 text-xs">
              <button
                type="button"
                disabled={deletingMedia}
                onClick={() => setDeleteModalItems(null)}
                className="rounded-lg border border-amd-border bg-amd-dark px-3.5 py-1.5 font-semibold text-amd-muted hover:text-white disabled:opacity-40"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingMedia}
                onClick={() => void handleConfirmDeleteMedia()}
                className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-1.5 font-bold text-white shadow hover:bg-rose-500 disabled:opacity-60"
              >
                {deletingMedia ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Đang xóa...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>
                      {deleteModalBreakdown.driveOnlyCount > 0 && deleteModalBreakdown.localCount === 0
                        ? 'Xóa trên Drive'
                        : 'Xác nhận xóa'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unsaved Changes Prompt on ESC / Back */}
      {unsavedConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl border border-amd-border bg-[#161822] p-6 text-white shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-white">Bạn có thay đổi chưa lưu</h3>
            <p className="text-xs leading-relaxed text-[#b8bfce]">
              Trạng thái chơi, điểm cá nhân hoặc cảm nhận của <strong className="text-white">{game?.title}</strong> đã được chỉnh sửa nhưng chưa bấm lưu. Bạn muốn lưu lại trước khi thoát không?
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setUnsavedConfirmOpen(false)}
                className="rounded-lg border border-amd-border bg-[#202433] px-3 py-2 text-xs font-semibold text-[#cbd5e1] hover:text-white transition"
              >
                Ở lại
              </button>
              <button
                type="button"
                onClick={() => {
                  setUnsavedConfirmOpen(false);
                  onBack();
                }}
                className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20 transition"
              >
                Hủy thay đổi &amp; Thoát
              </button>
              <button
                type="button"
                disabled={savingNotes}
                onClick={async () => {
                  const ok = await handleSaveNotes();
                  if (ok) {
                    setUnsavedConfirmOpen(false);
                    onBack();
                  }
                }}
                className="flex items-center gap-1.5 rounded-lg bg-amd-red px-4 py-2 text-xs font-bold text-white shadow hover:brightness-110 transition disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingNotes ? 'Đang lưu…' : 'Lưu & Thoát'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Sticky Corner Back Button - Always visible when scrolling down */}
      <button
        onClick={attemptBack}
        className="fixed bottom-6 right-6 z-40 flex items-center gap-2 rounded-full border border-amd-border bg-amd-card/95 px-3.5 py-2 text-xs font-bold text-white shadow-2xl backdrop-blur-md transition-all hover:scale-105 hover:border-amd-red hover:bg-amd-red hover:shadow-amd-red/30 active:scale-95 group"
        title="Quay lại Thư viện (ESC)"
      >
        <ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-1" />
        <span>Quay lại Thư viện</span>
        <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-mono text-white/80">ESC</span>
      </button>
    </div>
  );
};
