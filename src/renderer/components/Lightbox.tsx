import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Calendar,
  HardDrive,
  Cloud,
  DownloadCloud,
  ExternalLink,
  Loader2,
  Trash2
} from 'lucide-react';
import type { MediaItem } from '../../shared/types.js';

export interface LightboxProps {
  items: MediaItem[];
  currentIndex: number;
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (index: number) => void;
  onDownloadDriveItem?: (item: MediaItem) => Promise<void>;
  downloadingItemPath?: string | null;
  onOpenExternal?: (url: string) => void;
  onDeleteItem?: (item: MediaItem) => void;
  deletingItemPath?: string | null;
  pauseKeyboard?: boolean;
}

export const Lightbox: React.FC<LightboxProps> = ({
  items,
  currentIndex,
  isOpen,
  onClose,
  onNavigate,
  onDownloadDriveItem,
  downloadingItemPath,
  onOpenExternal,
  onDeleteItem,
  deletingItemPath,
  pauseKeyboard = false,
}) => {
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [imgLoading, setImgLoading] = useState<boolean>(false);

  const currentItem = items[currentIndex];

  useEffect(() => {
    if (isOpen && currentItem?.source === 'drive') {
      setImgLoading(true);
    } else {
      setImgLoading(false);
    }
  }, [isOpen, currentItem?.path, currentItem?.source]);

  const handlePrev = useCallback(() => {
    if (currentIndex > 0) {
      setZoomLevel(1);
      onNavigate(currentIndex - 1);
    }
  }, [currentIndex, onNavigate]);

  const handleNext = useCallback(() => {
    if (currentIndex < items.length - 1) {
      setZoomLevel(1);
      onNavigate(currentIndex + 1);
    }
  }, [currentIndex, items.length, onNavigate]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen || pauseKeyboard) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft') {
        handlePrev();
      } else if (e.key === 'ArrowRight') {
        handleNext();
      } else if (e.key === '+' || e.key === '=') {
        setZoomLevel((z) => Math.min(z + 0.25, 3));
      } else if (e.key === '-') {
        setZoomLevel((z) => Math.max(z - 0.25, 0.5));
      } else if (e.key === '0') {
        setZoomLevel(1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, pauseKeyboard, onClose, handlePrev, handleNext]);

  if (!isOpen || !currentItem) return null;

  const formatFileSize = (bytes: number): string => {
    if (!bytes) return '0 B';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    return `${Math.round(bytes / 1024)} KB`;
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/95 text-amd-text backdrop-blur-xl select-none animate-in fade-in duration-200">
      {/* Top Header Controls */}
      <div className="flex items-center justify-between border-b border-amd-border/60 bg-amd-dark/80 px-6 py-3">
        {/* Left: Metadata info */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-bold text-amd-red">
              {currentIndex + 1} / {items.length}
            </span>
            <span className="max-w-md truncate text-sm font-semibold text-amd-text" title={currentItem.name}>
              {currentItem.name}
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-3 text-xs text-amd-muted">
            <span className="flex items-center gap-1">
              <HardDrive className="h-3 w-3" />
              {formatFileSize(currentItem.size)}
            </span>
            {(currentItem.captureDate || currentItem.createdAt) && (
              <span className="flex items-center gap-1">
                <Calendar className="h-3 w-3" />
                {new Date(currentItem.captureDate || currentItem.createdAt).toLocaleString('vi-VN')}
              </span>
            )}
          </div>
        </div>

        {/* Right: Actions (Drive, Zoom, Close) */}
        <div className="flex items-center gap-2 sm:gap-3">
          {currentItem.source === 'drive' && (
            <div className="flex items-center gap-1.5">
              <span className="hidden md:inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[11px] font-bold text-sky-300">
                <Cloud className="h-3 w-3" />
                <span>Preview từ Drive</span>
              </span>
              {onDownloadDriveItem && (
                <button
                  type="button"
                  onClick={() => void onDownloadDriveItem(currentItem)}
                  disabled={Boolean(downloadingItemPath)}
                  className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/20 px-2.5 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500 hover:text-white disabled:opacity-50 transition-colors"
                  title="Tải ảnh này về thư mục game trên máy"
                >
                  {downloadingItemPath === currentItem.path ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <DownloadCloud className="h-3.5 w-3.5" />
                  )}
                  <span>Tải về máy</span>
                </button>
              )}
              {currentItem.driveWebViewLink && onOpenExternal && (
                <button
                  type="button"
                  onClick={() => onOpenExternal(currentItem.driveWebViewLink!)}
                  className="flex items-center gap-1 rounded-lg border border-amd-border bg-amd-card px-2.5 py-1.5 text-xs font-semibold text-amd-muted hover:text-white transition-colors"
                  title="Mở ảnh trên Google Drive"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Mở trên Drive</span>
                </button>
              )}
            </div>
          )}

          {/* Delete button */}
          {onDeleteItem && (
            <button
              type="button"
              onClick={() => onDeleteItem(currentItem)}
              disabled={Boolean(deletingItemPath)}
              className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-600 hover:text-white disabled:opacity-50 transition-colors"
              title={currentItem.source === 'drive' ? 'Xóa ảnh này trên Google Drive' : 'Xóa ảnh này'}
            >
              {deletingItemPath === currentItem.path ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              <span>{currentItem.source === 'drive' ? 'Xóa trên Drive' : 'Xóa'}</span>
            </button>
          )}

          {/* Zoom controls */}
          <div className="flex items-center gap-1 bg-amd-card rounded-lg border border-amd-border p-0.5">
            <button
              onClick={() => setZoomLevel((z) => Math.max(z - 0.25, 0.5))}
              className="p-1.5 text-amd-muted hover:text-white rounded"
              title="Thu nhỏ (-)"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <span className="w-10 text-center text-xs font-mono font-medium">
              {Math.round(zoomLevel * 100)}%
            </span>
            <button
              onClick={() => setZoomLevel((z) => Math.min(z + 0.25, 3))}
              className="p-1.5 text-amd-muted hover:text-white rounded"
              title="Phóng to (+)"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              onClick={() => setZoomLevel(1)}
              className="p-1.5 text-amd-muted hover:text-white rounded"
              title="Khôi phục 100% (0)"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Close button */}
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-amd-muted transition-colors hover:bg-amd-red/20 hover:text-amd-red"
            title="Đóng (ESC)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Image Stage */}
      <div className="relative flex-1 overflow-hidden flex items-center justify-center p-4">
        {/* Previous Button */}
        {currentIndex > 0 && (
          <button
            onClick={handlePrev}
            className="absolute left-6 z-10 flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md transition-all hover:scale-110 hover:bg-amd-red border border-white/10"
            title="Ảnh trước (Mũi tên trái)"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        {/* Scaled Image */}
        <div className="relative max-h-full max-w-full overflow-auto flex items-center justify-center">
          {imgLoading && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10">
              <div className="flex items-center gap-2 rounded-xl bg-black/75 border border-sky-500/30 px-4 py-2 text-xs text-sky-300 backdrop-blur-md">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Đang tải ảnh gốc từ Drive...</span>
              </div>
            </div>
          )}
          <img
            src={currentItem.url}
            alt={currentItem.name}
            onLoad={() => setImgLoading(false)}
            onError={() => setImgLoading(false)}
            style={{
              transform: `scale(${zoomLevel})`,
              transition: zoomLevel === 1 ? 'transform 0.2s ease-out' : 'none',
              transformOrigin: 'center center',
            }}
            className="max-h-[82vh] max-w-[90vw] object-contain shadow-2xl rounded-sm select-none"
            draggable={false}
          />
        </div>

        {/* Next Button */}
        {currentIndex < items.length - 1 && (
          <button
            onClick={handleNext}
            className="absolute right-6 z-10 flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md transition-all hover:scale-110 hover:bg-amd-red border border-white/10"
            title="Ảnh tiếp theo (Mũi tên phải)"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail Strip */}
      <div className="border-t border-amd-border/60 bg-amd-dark/90 px-6 py-2.5 overflow-x-auto">
        <div className="flex items-center gap-2 justify-center min-w-max mx-auto">
          {items.slice(Math.max(0, currentIndex - 5), Math.min(items.length, currentIndex + 6)).map((item, idx) => {
            const actualIndex = Math.max(0, currentIndex - 5) + idx;
            const isSelected = actualIndex === currentIndex;
            return (
              <button
                key={item.path}
                onClick={() => {
                  setZoomLevel(1);
                  onNavigate(actualIndex);
                }}
                className={`relative h-14 w-20 overflow-hidden rounded-md border transition-all ${
                  isSelected
                    ? 'border-amd-red ring-2 ring-amd-red/50 scale-105'
                    : 'border-amd-border opacity-50 hover:opacity-100'
                }`}
              >
                <img
                  src={item.thumbUrl || (item.url + (item.url.includes('?') ? '&' : '?') + 'thumb=1&w=240')}
                  alt={item.name}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
