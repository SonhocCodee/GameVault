import React, { useEffect, useState } from 'react';
import { Check, Clock, Gamepad2, Loader2, Search, Trophy, X } from 'lucide-react';
import type { LocalGameScanPreview, LocalGameScanSource, ScannedGameCandidate } from '../../shared/types.js';

interface ScanReviewModalProps {
  isOpen: boolean;
  preview: LocalGameScanPreview | null;
  busy?: boolean;
  onConfirm: (selected: ScannedGameCandidate[], dismissed: ScannedGameCandidate[]) => void;
  onCancel: () => void;
}

const SOURCE_LABELS: Record<LocalGameScanSource, string> = {
  steam: 'Steam',
  epic: 'Epic',
  gog: 'GOG',
  riot: 'Riot',
  xbox: 'Xbox',
  amd: 'AMD',
  windows: 'Windows',
  saves: 'File save',
};

function formatLastPlayedShort(iso?: string | null): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  const d = new Date(parsed);
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function formatPlaytime(minutes: number): string {
  const m = Math.max(0, Math.round(minutes || 0));
  if (m === 0) return 'Chưa có giờ chơi';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem} phút`;
  if (rem === 0) return `${h} giờ`;
  return `${h} giờ ${rem} phút`;
}

export const ScanReviewModal: React.FC<ScanReviewModalProps> = ({
  isOpen,
  preview,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const [selectedIndexes, setSelectedIndexes] = useState<Set<number>>(new Set());
  const [rememberDismissed, setRememberDismissed] = useState<boolean>(true);
  const [statusOverrides, setStatusOverrides] = useState<Record<number, 'playing' | 'paused' | 'completed'>>({});

  const newCandidates = preview?.candidates || [];
  const deletedCandidates = preview?.deletedCandidates || [];
  const allCandidates = [...newCandidates, ...deletedCandidates];

  useEffect(() => {
    if (isOpen && preview) {
      // Only check brand-new candidates by default; previously deleted games stay
      // unchecked so users can opt in to re-adding them without surprises.
      setSelectedIndexes(new Set(newCandidates.map((_, i) => i)));
      setRememberDismissed(true);
      const initialStatuses: Record<number, 'playing' | 'paused' | 'completed'> = {};
      allCandidates.forEach((c, i) => {
        initialStatuses[i] = c.suggestedStatus || 'playing';
      });
      setStatusOverrides(initialStatuses);
    }
  }, [isOpen, preview]);

  if (!isOpen || !preview) return null;

  const candidates = allCandidates;
  const selectedCount = selectedIndexes.size;

  const toggleIndex = (idx: number) => {
    setSelectedIndexes((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleConfirm = () => {
    const selected: ScannedGameCandidate[] = [];
    const dismissed: ScannedGameCandidate[] = [];
    candidates.forEach((c, idx) => {
      const isPreviouslyDeleted = idx >= newCandidates.length;
      if (selectedIndexes.has(idx)) {
        const chosenStatus = statusOverrides[idx] ?? c.suggestedStatus ?? 'playing';
        selected.push({ ...c, suggestedStatus: chosenStatus });
      } else if (rememberDismissed && !isPreviouslyDeleted) {
        dismissed.push(c);
      }
    });
    onConfirm(selected, dismissed);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-review-title"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-amd-border bg-amd-card shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-amd-border px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15">
              <Search className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <h2 id="scan-review-title" className="text-base font-black text-white">
                {newCandidates.length > 0
                  ? `Đã quét thấy ${newCandidates.length} game mới trên máy này`
                  : `Có ${deletedCandidates.length} game từng xóa có thể thêm lại`}
              </h2>
              <p className="mt-0.5 text-xs text-amd-muted">
                Chọn những game bạn muốn thêm vào tài khoản. Bỏ qua các game không phải của bạn hoặc game của máy khác.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg p-1.5 text-amd-muted hover:bg-amd-dark hover:text-white transition-colors"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amd-border/60 bg-amd-dark/50 px-5 py-2.5 text-xs">
          <span className="text-amd-muted">
            Đã chọn <strong className="text-white">{selectedCount}</strong> / {candidates.length} game
            {preview.existingMatchedCount > 0 && ` · ${preview.existingMatchedCount} game đã có sẵn`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setSelectedIndexes(new Set(candidates.map((_, i) => i)))}
              className="rounded-md border border-amd-border bg-amd-card px-2.5 py-1 text-[11px] font-semibold text-amd-text hover:border-emerald-500/50 hover:text-white transition-colors"
            >
              Chọn tất cả
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setSelectedIndexes(new Set())}
              className="rounded-md border border-amd-border bg-amd-card px-2.5 py-1 text-[11px] font-semibold text-amd-muted hover:border-rose-500/50 hover:text-white transition-colors"
            >
              Bỏ chọn tất cả
            </button>
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2">
          {candidates.map((item, idx) => {
            const checked = selectedIndexes.has(idx);
            const isPreviouslyDeleted = idx >= newCandidates.length;
            const showDeletedHeader = isPreviouslyDeleted && idx === newCandidates.length;
            return (
              <React.Fragment key={`${item.title}-${item.exePath || item.steamId || idx}`}>
                {showDeletedHeader && (
                  <div className="pt-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-amber-300/90">
                    Đã từng xóa trước đây (tích chọn nếu muốn thêm lại)
                  </div>
                )}
              <div
                onClick={() => !busy && toggleIndex(idx)}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-all ${
                  checked
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-amd-border/70 bg-amd-dark/50 opacity-65 hover:opacity-90'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                      checked
                        ? 'border-emerald-400 bg-emerald-500 text-white'
                        : 'border-amd-border bg-amd-card text-transparent'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <Gamepad2 className="h-4 w-4 shrink-0 text-amd-red" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-white">{item.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-amd-muted">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-sky-400" />
                        {item.playtimeMinutes > 0
                          ? `${formatPlaytime(item.playtimeMinutes)}${item.playtimeSource === 'save' ? ' (từ file save)' : ''}`
                          : formatLastPlayedShort(item.lastPlayedAt)
                            ? `Chơi gần nhất ${formatLastPlayedShort(item.lastPlayedAt)}`
                            : 'Chưa có giờ chơi'}
                      </span>
                      {(item.achievementsUnlocked || 0) > 0 && (
                        <span className="inline-flex items-center gap-1 rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-purple-300 border border-purple-500/30">
                          <Trophy className="h-2.5 w-2.5" />
                          {item.achievementsUnlocked}
                          {item.achievementsTotal ? `/${item.achievementsTotal}` : ''} thành tựu
                        </span>
                      )}
                      {item.completionHint && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 border border-emerald-500/30">
                          Gợi ý phá đảo
                        </span>
                      )}
                      {isPreviouslyDeleted && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 border border-amber-500/30">
                          Đã từng xóa
                        </span>
                      )}
                      {item.uninstalled && (
                        <span
                          title={item.savePath || undefined}
                          className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 border border-amber-500/30"
                        >
                          Đã gỡ trên máy
                        </span>
                      )}
                      {item.sources.map((src) => (
                        <span
                          key={src}
                          className="rounded bg-amd-card px-1.5 py-0.5 text-[10px] font-semibold text-amd-text border border-amd-border/70"
                        >
                          {SOURCE_LABELS[src] || src}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {checked && (
                    <select
                      aria-label={`Trạng thái cho ${item.title}`}
                      disabled={busy}
                      value={statusOverrides[idx] || 'playing'}
                      onChange={(e) => {
                        const val = e.target.value as 'playing' | 'paused' | 'completed';
                        setStatusOverrides((prev) => ({ ...prev, [idx]: val }));
                      }}
                      className="rounded-lg border border-amd-border bg-amd-dark px-2 py-1 text-[11px] font-semibold text-amd-text focus:border-emerald-500/60 focus:outline-none"
                    >
                      <option value="playing">Đang chơi</option>
                      <option value="paused">Tạm dừng</option>
                      <option value="completed">Đã phá đảo</option>
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => toggleIndex(idx)}
                    className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      checked
                        ? 'border-amd-border bg-amd-card text-amd-muted hover:border-rose-500/50 hover:text-rose-300'
                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    }`}
                  >
                    {checked ? 'Bỏ qua' : 'Chọn lại'}
                  </button>
                </div>
              </div>
              </React.Fragment>
            );
          })}
        </div>

        {/* Footer */}
        <div className="border-t border-amd-border px-5 py-3.5 space-y-3 bg-amd-dark/40 rounded-b-2xl">
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-amd-muted select-none">
            <input
              type="checkbox"
              checked={rememberDismissed}
              disabled={busy}
              onChange={(e) => setRememberDismissed(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-amd-border bg-amd-dark accent-amd-red"
            />
            <span>Không gợi ý lại các game đã bỏ qua ở những lần quét sau</span>
          </label>

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="rounded-xl border border-amd-border bg-amd-dark px-4 py-2 text-xs font-semibold text-amd-text hover:bg-amd-card-hover transition-colors"
            >
              Đóng (chưa thêm)
            </button>
            <button
              type="button"
              disabled={busy || (selectedCount === 0 && !rememberDismissed)}
              onClick={handleConfirm}
              className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-emerald-600/25 hover:bg-emerald-500 disabled:opacity-50 transition-all"
            >
              {busy ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : selectedCount > 0 ? (
                <span>Thêm {selectedCount} game đã chọn</span>
              ) : (
                <span>Bỏ qua các game này</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
