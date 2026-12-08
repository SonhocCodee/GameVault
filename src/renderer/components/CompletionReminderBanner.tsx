import React, { useEffect, useState } from 'react';
import { Trophy, PauseCircle, XCircle, ChevronLeft, ChevronRight, Clock, X, Loader2, ExternalLink } from 'lucide-react';
import type { Game } from '../../shared/types.js';
import type { CompletionReminderCandidate } from '../../shared/completion-reminder.js';
import { formatDisplayUrl } from './GameCard.js';

interface CompletionReminderBannerProps {
  candidates: CompletionReminderCandidate[];
  busyGameId: number | null;
  onMarkCompleted: (game: Game) => void;
  onMarkPaused: (game: Game) => void;
  onMarkDropped: (game: Game) => void;
  onOpenDetail: (gameId: number) => void;
  onSnooze: (gameId: number) => void;
}

export const CompletionReminderBanner: React.FC<CompletionReminderBannerProps> = ({
  candidates,
  busyGameId,
  onMarkCompleted,
  onMarkPaused,
  onMarkDropped,
  onOpenDetail,
  onSnooze,
}) => {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (index >= candidates.length) {
      setIndex(0);
    }
  }, [candidates.length, index]);

  if (candidates.length === 0) return null;
  const active = candidates[Math.min(index, candidates.length - 1)];
  const { game, idleDays, hoursPlayed, reminderKind } = active;
  const isOnlinePause = reminderKind === 'pause';
  const isBusy = busyGameId === game.id;
  const coverSrc = formatDisplayUrl(game.cover_url, { thumb: true, width: 160 });

  return (
    <div className="mx-auto max-w-7xl px-6 pt-4">
      <div
        className={`flex flex-col gap-3 rounded-2xl border px-4 py-3 text-xs text-white shadow-lg lg:flex-row lg:items-center lg:justify-between ${
          isOnlinePause
            ? 'border-sky-500/35 bg-gradient-to-r from-sky-950/40 via-[#151a28]/90 to-indigo-950/30'
            : 'border-amber-500/35 bg-gradient-to-r from-amber-950/35 via-[#181523]/90 to-rose-950/25'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0">
          {coverSrc ? (
            <img
              src={coverSrc}
              alt={game.title}
              className="h-12 w-9 shrink-0 rounded-lg border border-white/15 object-cover bg-amd-dark"
            />
          ) : (
            <div
              className={`flex h-12 w-9 shrink-0 items-center justify-center rounded-lg border ${
                isOnlinePause
                  ? 'border-sky-400/30 bg-sky-500/15 text-sky-300'
                  : 'border-amber-400/30 bg-amber-500/15 text-amber-300'
              }`}
            >
              {isOnlinePause ? <PauseCircle className="h-4 w-4" /> : <Trophy className="h-4 w-4" />}
            </div>
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  isOnlinePause
                    ? 'border-sky-400/35 bg-sky-500/15 text-sky-300'
                    : 'border-amber-400/35 bg-amber-500/15 text-amber-300'
                }`}
              >
                <Clock className="h-3 w-3" />
                {isOnlinePause ? 'Tạm dừng game online' : 'Nhắc trạng thái game'}
              </span>
              {candidates.length > 1 && (
                <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-amd-muted">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setIndex((prev) => (prev - 1 + candidates.length) % candidates.length)}
                    className="hover:text-white disabled:opacity-40"
                    aria-label="Game trước"
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>
                  <span className="font-mono font-semibold text-white">
                    {Math.min(index, candidates.length - 1) + 1}/{candidates.length}
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setIndex((prev) => (prev + 1) % candidates.length)}
                    className="hover:text-white disabled:opacity-40"
                    aria-label="Game tiếp theo"
                  >
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            <p className="mt-1 font-bold text-white truncate">
              Bạn đã chơi <span className={isOnlinePause ? 'text-sky-300' : 'text-amber-300'}>{game.title}</span> được{' '}
              <span className="text-emerald-300">{hoursPlayed} giờ</span> và{' '}
              <span className="text-rose-300">{idleDays} ngày</span> chưa mở lại
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-300/80">
              {isOnlinePause
                ? 'Game online này đã lâu chưa mở lại — chuyển sang Tạm dừng để gọn mục Gần đây (sẽ tự quay lại khi bạn mở game).'
                : 'Game này đã phá đảo chưa hay bạn đã dừng chơi (Drop)? Cập nhật nhanh để giữ Tree View & Cộng đồng luôn chính xác.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isOnlinePause ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onMarkPaused(game)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-bold text-black shadow-md shadow-sky-500/20 hover:bg-sky-400 disabled:opacity-50 transition-all"
            >
              {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PauseCircle className="h-3.5 w-3.5" />}
              <span>Tạm dừng</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onMarkCompleted(game)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-black shadow-md shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-50 transition-all"
            >
              {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trophy className="h-3.5 w-3.5" />}
              <span>Đã phá đảo</span>
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onMarkDropped(game)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/45 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50 transition-all"
          >
            <XCircle className="h-3.5 w-3.5" />
            <span>Đánh dấu Drop</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onOpenDetail(game.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 hover:text-white disabled:opacity-50 transition-colors"
            title="Mở chi tiết game để chấm điểm hoặc viết review"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Chi tiết</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onSnooze(game.id)}
            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-amd-muted hover:text-white hover:bg-white/10 disabled:opacity-50 transition-colors"
            title="Ẩn nhắc game này trong 7 ngày"
          >
            Để sau (7 ngày)
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onSnooze(game.id)}
            className="rounded-lg p-1.5 text-amd-muted hover:bg-white/10 hover:text-white disabled:opacity-50 transition-colors"
            aria-label="Đóng nhắc nhở"
            title="Ẩn nhắc game này trong 7 ngày"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
