import React, { useEffect, useState } from 'react';
import { Star, Clock, Trophy, PlayCircle, PauseCircle, XCircle, BookmarkCheck, Gamepad2, FolderOpen, Trash2, Gauge, Check } from 'lucide-react';
import type { Game, GameStatus } from '../../shared/types.js';
import { formatScore } from '../community/CommunityWidgets.tsx';
import { proxyIgdbImageUrl } from '../community/client.ts';

export interface GameCardProps {
  game: Game;
  onSelect: (gameId: number) => void;
  onDelete?: (gameId: number, gameTitle: string) => void;
  isActive?: boolean;
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (gameId: number) => void;
  hideStatusBadge?: boolean;
}

export const formatPlaytime = (minutes: number): string => {
  if (!minutes || minutes <= 0) return '0 phút';
  const hours = Math.floor(minutes / 60);
  const remainingMins = Math.round(minutes % 60);
  if (hours === 0) return `${remainingMins}m`;
  if (remainingMins === 0) return `${hours}h`;
  return `${hours}h ${remainingMins}m`;
};

export const formatCardPlaytime = (minutes: number, hasFps = false): string => {
  if (!minutes || minutes <= 0) return hasFps ? '0m' : '0 phút';
  const hours = Math.floor(minutes / 60);
  const remainingMins = Math.round(minutes % 60);
  if (hours === 0) return `${remainingMins}m`;
  if (hasFps || hours >= 10 || remainingMins === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${remainingMins}m`;
};

export const getStatusMeta = (status: GameStatus): { label: string; colorClass: string; icon: React.ReactNode } => {
  switch (status) {
    case 'playing':
      return {
        label: 'Gần đây',
        colorClass: 'bg-emerald-600/95 text-white border-emerald-400/60 shadow-emerald-950/70',
        icon: <PlayCircle className="h-3 w-3 fill-white/20 text-white shrink-0" />,
      };
    case 'completed':
      return {
        label: 'Đã phá đảo',
        colorClass: 'bg-amber-600/95 text-white border-amber-300/60 shadow-amber-950/70',
        icon: <Trophy className="h-3 w-3 fill-white/20 text-white shrink-0" />,
      };
    case 'backlog':
      return {
        label: 'Chờ chơi',
        colorClass: 'bg-purple-600/95 text-white border-purple-300/60 shadow-purple-950/70',
        icon: <BookmarkCheck className="h-3 w-3 fill-white/20 text-white shrink-0" />,
      };
    case 'paused':
      return {
        label: 'Tạm dừng',
        colorClass: 'bg-blue-600/95 text-white border-blue-300/60 shadow-blue-950/70',
        icon: <PauseCircle className="h-3 w-3 fill-white/20 text-white shrink-0" />,
      };
    case 'dropped':
      return {
        label: 'Bỏ dở',
        colorClass: 'bg-rose-600/95 text-white border-rose-300/60 shadow-rose-950/70',
        icon: <XCircle className="h-3 w-3 fill-white/20 text-white shrink-0" />,
      };
    default:
      return {
        label: 'Chưa chơi',
        colorClass: 'bg-slate-700/95 text-white border-slate-500/60 shadow-slate-950/70',
        icon: <Clock className="h-3 w-3 text-white shrink-0" />,
      };
  }
};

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
    const w = options.width || 400;
    const separator = finalUrl.includes('?') ? '&' : '?';
    return `${finalUrl}${separator}thumb=1&w=${w}`;
  }

  return finalUrl;
};

const failedCovers = new Map<number, string>();
const lastRecovery = new Map<number, number>();
const recoveryLanes = [Promise.resolve(), Promise.resolve(), Promise.resolve()];
let nextLane = 0;

function requestCover(id: number, url: string | null) {
  const recover = window.electronAPI?.recoverCover;
  if (!recover || Date.now() - (lastRecovery.get(id) ?? 0) < 60_000) return;
  lastRecovery.set(id, Date.now());
  const lane = nextLane++ % recoveryLanes.length;
  recoveryLanes[lane] = recoveryLanes[lane].then(() => recover(id, url)).catch(() => {});
}
export const getFailedCoverUrls = () => Array.from(failedCovers.values());

export const GameCard: React.FC<GameCardProps> = React.memo(({
  game,
  onSelect,
  onDelete,
  isActive,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
  hideStatusBadge = false,
}) => {
  const [attempt, setAttempt] = useState(0);
  const statusMeta = getStatusMeta(game.status);
  const coverSrc = formatDisplayUrl(game.cover_url, { thumb: true, width: 400 });
  const sources = [coverSrc];
  if (coverSrc && /^https:\/\/shared\.(fastly|akamai|cloudflare)\.steamstatic\.com\/store_item_assets\/steam\/apps\/\d+\//i.test(coverSrc)) {
    for (const host of ['shared.akamai.steamstatic.com', 'shared.cloudflare.steamstatic.com']) {
      const alternate: URL = new URL(coverSrc);
      alternate.hostname = host;
      if (alternate.href !== coverSrc) sources.push(alternate.href);
    }
  }
  useEffect(() => {
    setAttempt(0);
    if (!coverSrc) requestCover(game.id, game.cover_url ?? null);
  }, [coverSrc, game.id, game.cover_url]);
  const hasFps = game.fps_avg != null && game.fps_avg > 0;
  const displayPlaytime = formatCardPlaytime(game.playtime_minutes, hasFps);

  return (
    <div
      onClick={() => {
        if (selectionMode && onToggleSelect) {
          onToggleSelect(game.id);
        } else {
          onSelect(game.id);
        }
      }}
      className={`gv-library-game group relative cursor-pointer overflow-hidden rounded-xl border bg-amd-card transition-all duration-300 hover:-translate-y-1.5 ${
        selectionMode && isSelected
          ? 'border-amd-red shadow-[0_0_20px_rgba(255,42,68,0.45)] ring-2 ring-amd-red'
          : isActive
            ? 'border-emerald-500 shadow-[0_0_25px_rgba(16,185,129,0.4)] ring-2 ring-emerald-500/70'
            : 'border-amd-border hover:border-amd-red hover:shadow-[0_10px_30px_rgba(255,42,68,0.25)]'
      }`}
    >
      {selectionMode && (
        <div
          className={`absolute right-2.5 top-2.5 z-30 flex h-6 w-6 items-center justify-center rounded-md border transition-colors ${
            isSelected
              ? 'border-amd-red bg-amd-red text-white shadow-md'
              : 'border-white/50 bg-black/60 text-transparent hover:border-white'
          }`}
        >
          <Check className="h-4 w-4 stroke-[3]" />
        </div>
      )}
      {/* 2:3 Vertical Poster Container */}
      <div className="relative aspect-[2/3] w-full overflow-hidden bg-amd-dark">
        {sources[attempt] ? (
          <img
            src={sources[attempt]}
            alt={game.title}
            loading="lazy"
            decoding="async"
            onLoad={() => failedCovers.delete(game.id)}
            onError={() => {
              setAttempt(attempt + 1);
              if (sources[attempt + 1]) return;
              if (game.cover_url) failedCovers.set(game.id, game.cover_url);
              requestCover(game.id, game.cover_url ?? null);
            }}
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
          />
        ) : (
          /* Stylish Fallback Placeholder */
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-amd-card via-[#1a1e2c] to-amd-dark p-6 text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-amd-red/10 border border-amd-red/30 shadow-inner">
              <Gamepad2 className="h-8 w-8 text-amd-red" />
            </div>
            <p className="line-clamp-3 text-sm font-bold text-amd-text">{game.title}</p>
          </div>
        )}

        {/* Top Dark Gradient Vignette for Maximum Badge Readability */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/80 via-black/35 to-transparent z-10" />

        {/* Top Floating Badges: Status & Score */}
        <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-1 p-2">
          {/* Status Badge */}
          <div className="flex items-center gap-1">
            {!hideStatusBadge && (
              <div
                className={`gv-game-status flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold shadow-md whitespace-nowrap shrink-0 ${statusMeta.colorClass}`}
              >
                {statusMeta.icon}
                <span className="tracking-wide drop-shadow-sm whitespace-nowrap">{statusMeta.label}</span>
              </div>
            )}

            {isActive && (
              <div className="flex items-center gap-1 rounded-full border border-emerald-400/80 bg-emerald-500/95 px-1.5 py-0.5 text-[9px] font-black text-white shadow-md shadow-emerald-950/70 animate-pulse whitespace-nowrap shrink-0">
                <span className="h-1.5 w-1.5 rounded-full bg-white"></span>
                <span>CHẠY</span>
              </div>
            )}
          </div>

          {/* Score Badge (only show when actually rated > 0) */}
          {game.user_rating !== null && game.user_rating !== undefined && Number(game.user_rating) > 0 && (
            <div className="flex items-center gap-0.5 rounded-full border border-amber-400/60 bg-amd-dark/95 px-1.5 py-0.5 text-[10px] font-black text-amber-300 shadow-md shadow-black/80 whitespace-nowrap shrink-0">
              <Star className="h-2.5 w-2.5 fill-amber-300 text-amber-300 shrink-0" />
              <span className="whitespace-nowrap">{formatScore(Number(game.user_rating))}</span>
            </div>
          )}
        </div>

        {/* Bottom Gradient Overlay & Info */}
        <div className="gv-game-caption absolute inset-x-0 bottom-0 bg-gradient-to-t from-amd-dark via-amd-dark/90 via-50% to-transparent p-2.5 pt-10 transition-all">
          <h3
            className="line-clamp-2 text-xs sm:text-[13px] font-bold leading-tight text-amd-text transition-colors group-hover:text-amd-red min-h-[2rem]"
            title={game.title}
          >
            {game.title}
          </h3>

          <div className="mt-1.5 flex items-center justify-between gap-1.5 text-[11px]">
            {/* Playtime & FPS */}
            <div className="flex items-center gap-1.5 min-w-0">
              <div
                className="flex items-center gap-1 font-mono text-[11px] font-semibold text-amd-text whitespace-nowrap shrink-0"
                title={`Tổng giờ chơi: ${formatPlaytime(game.playtime_minutes)}`}
              >
                <Clock className="h-3 w-3 text-amd-red shrink-0" />
                <span className="whitespace-nowrap">{displayPlaytime}</span>
              </div>
              {hasFps && (
                <div
                  className="flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300 whitespace-nowrap shrink-0"
                  title={`FPS trung bình: ${game.fps_avg!.toFixed(1)}${game.fps_1pct_low != null && game.fps_1pct_low > 0 ? ` · 1% low: ${game.fps_1pct_low.toFixed(1)}` : ''}`}
                >
                  <Gauge className="h-2.5 w-2.5 text-emerald-400 shrink-0" />
                  <span>{Math.round(game.fps_avg!)} FPS</span>
                </div>
              )}
            </div>

            {!selectionMode && (
              <div className="flex items-center gap-1 shrink-0 ml-auto opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto transition-opacity duration-150">
                {/* Quick Open Media Folder Button — wishlist games have no folder yet */}
                {game.status !== 'backlog' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.electronAPI?.openMediaFolder) {
                        window.electronAPI.openMediaFolder(game.title);
                      }
                    }}
                    className="flex h-[22px] w-[22px] items-center justify-center rounded-md bg-amd-dark/90 text-amd-muted border border-amd-border transition-all hover:border-amd-red hover:bg-amd-red/20 hover:text-white"
                    title={`Mở thư mục ảnh: E:\\Game\\${game.title}`}
                  >
                    <FolderOpen className="h-3 w-3" />
                  </button>
                )}

                {/* Quick Delete Button */}
                {onDelete && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(game.id, game.title);
                    }}
                    className="flex h-[22px] w-[22px] items-center justify-center rounded-md bg-amd-dark/90 text-amd-muted border border-amd-border transition-all hover:border-rose-500 hover:bg-rose-500/20 hover:text-rose-400"
                    title={`Xóa game: ${game.title}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
GameCard.displayName = 'GameCard';
