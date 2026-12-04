import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Calendar,
  Clock,
  Trophy,
  Star,
  ChevronDown,
  ChevronRight,
  Sparkles,
  Gamepad2,
  Camera,
  PlayCircle,
  ExternalLink,
  Flame,
  Filter,
  Layers,
  History,
  Eye,
  EyeOff,
  X,
  Pin,
} from 'lucide-react';
import type { Game, MediaItem, TrackerStatus } from '../../shared/types.js';
import { formatPlaytime, getStatusMeta, formatDisplayUrl } from './GameCard.js';

export type TimelineTreeTab = 'completed' | 'all';

export interface TimelineViewProps {
  games: Game[];
  onSelectGame: (gameId: number) => void;
  trackerStatus?: TrackerStatus | null;
  searchQuery?: string;
  statusFilter?: string;
  publicProfileMode?: boolean;
}

export interface TimelineGameItem {
  game: Game;
  monthPlaytimeMinutes: number;
  sessionCount: number;
  lastSessionDate?: string;
  isCompletedInMonth: boolean;
}

export interface TimelineMonthGroup {
  key: string; // 'YYYY-MM'
  year: number;
  month: number; // 1-12
  monthLabel: string;
  totalMinutes: number;
  games: TimelineGameItem[];
}

export interface TimelineYearGroup {
  year: number;
  totalMinutes: number;
  uniqueGamesCount: number;
  months: TimelineMonthGroup[];
}

export function formatCompactPlaytime(minutes?: number | null): string {
  if (!minutes || minutes <= 0) return '0p';
  if (minutes >= 6000) {
    return `${Math.round(minutes / 60)}h`;
  }
  return formatPlaytime(minutes);
}

export function formatSafeDate(d?: string | null): string {
  if (!d) return '';
  try {
    const dt = new Date(d);
    if (!isNaN(dt.getTime())) {
      return dt.toLocaleDateString('vi-VN');
    }
  } catch {}
  return d.slice(0, 10);
}

export const TimelineView: React.FC<TimelineViewProps> = ({
  games,
  onSelectGame,
  trackerStatus,
  searchQuery = '',
  statusFilter = 'all',
  publicProfileMode = false,
}) => {
  const [collapsedYears, setCollapsedYears] = useState<Record<number, boolean>>({});

  // Tree View Tab: 'completed' (Đã phá đảo - chính) vs 'all' (Tất cả game)
  const [treeTabState, setTreeTab] = useState<TimelineTreeTab>(() => {
    try {
      const saved = localStorage.getItem('gv_tree_view_tab');
      if (saved === 'all' || saved === 'completed') return saved;
      const legacy = localStorage.getItem('gv_tree_view_mode');
      if (legacy === 'all' || legacy === 'completed') return legacy;
    } catch {}
    return 'completed';
  });
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const treeTab: TimelineTreeTab = publicProfileMode ? 'completed' : treeTabState;

  const completedCount = useMemo(() => {
    return games.filter((g) => g.status === 'completed').length;
  }, [games]);

  const totalCount = games.length;

  // Preview HUD Enabled State (persisted in localStorage or default true)
  const [previewEnabled, setPreviewEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('gv_timeline_preview_enabled');
      return saved !== null ? saved === 'true' : true;
    } catch {
      return true;
    }
  });

  // Hover Popover / HUD State
  const [hoveredData, setHoveredData] = useState<{
    item: TimelineGameItem;
    monthLabel: string;
    targetRect: DOMRect;
  } | null>(null);
  const [hudSide, setHudSide] = useState<'left' | 'right'>('right');
  const [isPinned, setIsPinned] = useState<boolean>(false);

  // In-memory screenshots cache: gameTitle -> MediaItem[]
  const mediaCache = useRef<Map<string, MediaItem[]>>(new Map());
  const [hoveredMedia, setHoveredMedia] = useState<MediaItem[]>([]);
  const [hoveredMediaLoading, setHoveredMediaLoading] = useState<boolean>(false);
  const hoverDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const hideTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Filter games based on search, statusFilter, and treeTab
  const filteredGamesMap = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<number, Game>();

    for (const game of games) {
      if (treeTab === 'completed' && game.status !== 'completed') {
        continue;
      }
      if (treeTab !== 'completed' && statusFilter !== 'all' && game.status !== statusFilter) {
        continue;
      }
      if (q) {
        const titleMatch = game.title.toLowerCase().includes(q);
        const notesMatch = game.notes?.toLowerCase().includes(q);
        if (!titleMatch && !notesMatch) continue;
      }
      map.set(game.id, game);
    }
    return map;
  }, [games, searchQuery, statusFilter, treeTab]);

  // Aggregate Sessions & Games into Timeline Tree (Year -> Month -> Games)
  const timelineData = useMemo<TimelineYearGroup[]>(() => {
    if (filteredGamesMap.size === 0) return [];

    // =========================================================================
    // TAB 1 (CHÍNH): "ĐÃ PHÁ ĐẢO" (Hall of Fame)
    // Phân nhóm đúng theo tháng/năm phá đảo (completed_at).
    // Mỗi game xuất hiện DUY NHẤT 1 LẦN tại đúng tháng hoàn thành - không kéo dài qua nhiều tháng!
    // Các game không có mốc thời gian hoặc <= 2020 được gom vào nhóm "2020 về trước".
    // =========================================================================
    if (treeTab === 'completed') {
      const monthGamesMap = new Map<string, TimelineGameItem[]>();
      const before2020Games: TimelineGameItem[] = [];

      for (const game of filteredGamesMap.values()) {
        const completedDate = game.completed_at;
        const item: TimelineGameItem = {
          game,
          monthPlaytimeMinutes: game.playtime_minutes || 0,
          sessionCount: 1,
          lastSessionDate: completedDate || undefined,
          isCompletedInMonth: true,
        };

        if (completedDate && completedDate.length >= 7 && completedDate.includes('-')) {
          const yearNum = parseInt(completedDate.slice(0, 4), 10);
          if (yearNum <= 2020) {
            before2020Games.push(item);
          } else {
            const monthKey = completedDate.slice(0, 7); // 'YYYY-MM'
            if (!monthGamesMap.has(monthKey)) {
              monthGamesMap.set(monthKey, []);
            }
            monthGamesMap.get(monthKey)!.push(item);
          }
        } else {
          before2020Games.push(item);
        }
      }

      const monthsArray: TimelineMonthGroup[] = [];

      monthGamesMap.forEach((items, monthKey) => {
        const [yearStr, monthStr] = monthKey.split('-');
        const year = parseInt(yearStr, 10);
        const month = parseInt(monthStr, 10);
        if (isNaN(year) || isNaN(month)) return;

        // Sắp xếp game trong tháng: game phá đảo gần nhất lên đầu
        items.sort((a, b) => {
          const da = a.game.completed_at || a.game.last_played_at || '';
          const db = b.game.completed_at || b.game.last_played_at || '';
          return db.localeCompare(da);
        });

        const totalMinutes = items.reduce((acc, it) => acc + (it.game.playtime_minutes || 0), 0);

        monthsArray.push({
          key: monthKey,
          year,
          month,
          monthLabel: `Tháng ${month.toString().padStart(2, '0')}`,
          totalMinutes,
          games: items,
        });
      });

      const yearMap = new Map<number, TimelineMonthGroup[]>();
      for (const m of monthsArray) {
        if (!yearMap.has(m.year)) {
          yearMap.set(m.year, []);
        }
        yearMap.get(m.year)!.push(m);
      }

      const yearGroups: TimelineYearGroup[] = [];
      yearMap.forEach((months, year) => {
        months.sort((a, b) => b.month - a.month);
        const totalMinutes = months.reduce((acc, m) => acc + m.totalMinutes, 0);
        const uniqueGameIds = new Set(months.flatMap((m) => m.games.map((g) => g.game.id)));

        yearGroups.push({
          year,
          totalMinutes,
          uniqueGamesCount: uniqueGameIds.size,
          months,
        });
      });

      yearGroups.sort((a, b) => b.year - a.year);

      // Cột mốc "2020 về trước" cho các game không có thời gian hoặc chơi trước 2020
      if (before2020Games.length > 0) {
        before2020Games.sort((a, b) => a.game.title.localeCompare(b.game.title));
        const totalMinutes = before2020Games.reduce((acc, it) => acc + (it.game.playtime_minutes || 0), 0);
        yearGroups.push({
          year: 2020,
          totalMinutes,
          uniqueGamesCount: before2020Games.length,
          months: [
            {
              key: '2020-00',
              year: 2020,
              month: 0,
              monthLabel: '2020 về trước',
              totalMinutes,
              games: before2020Games,
            },
          ],
        });
      }

      return yearGroups;
    }

    // =========================================================================
    // TAB 2: "TẤT CẢ GAME" (All Library Games Tree)
    // Toàn bộ game trong thư viện. Mỗi game xuất hiện DUY NHẤT 1 LẦN
    // theo mốc thời gian hoàn thành hoặc chơi gần nhất.
    // Các game không có mốc thời gian hoặc <= 2020 được gom vào nhóm "2020 về trước".
    // =========================================================================
    const monthGamesMap = new Map<string, TimelineGameItem[]>();
    const before2020Games: TimelineGameItem[] = [];

    for (const game of filteredGamesMap.values()) {
      const refDate = game.completed_at || game.last_played_at;
      const item: TimelineGameItem = {
        game,
        monthPlaytimeMinutes: game.playtime_minutes || 0,
        sessionCount: 1,
        lastSessionDate: refDate || undefined,
        isCompletedInMonth: game.status === 'completed',
      };

      if (refDate && refDate.length >= 7 && refDate.includes('-')) {
        const yearNum = parseInt(refDate.slice(0, 4), 10);
        if (yearNum <= 2020) {
          before2020Games.push(item);
        } else {
          const monthKey = refDate.slice(0, 7); // 'YYYY-MM'
          if (!monthGamesMap.has(monthKey)) {
            monthGamesMap.set(monthKey, []);
          }
          monthGamesMap.get(monthKey)!.push(item);
        }
      } else {
        before2020Games.push(item);
      }
    }

    const monthsArray: TimelineMonthGroup[] = [];

    monthGamesMap.forEach((items, monthKey) => {
      const [yearStr, monthStr] = monthKey.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10);
      if (isNaN(year) || isNaN(month)) return;

      items.sort((a, b) => {
        const da = a.game.completed_at || a.game.last_played_at || '';
        const db = b.game.completed_at || b.game.last_played_at || '';
        return db.localeCompare(da);
      });

      const totalMinutes = items.reduce((acc, it) => acc + (it.game.playtime_minutes || 0), 0);

      monthsArray.push({
        key: monthKey,
        year,
        month,
        monthLabel: `Tháng ${month.toString().padStart(2, '0')}`,
        totalMinutes,
        games: items,
      });
    });

    const yearMap = new Map<number, TimelineMonthGroup[]>();
    for (const m of monthsArray) {
      if (!yearMap.has(m.year)) {
        yearMap.set(m.year, []);
      }
      yearMap.get(m.year)!.push(m);
    }

    const yearGroups: TimelineYearGroup[] = [];
    yearMap.forEach((months, year) => {
      months.sort((a, b) => b.month - a.month);
      const totalMinutes = months.reduce((acc, m) => acc + m.totalMinutes, 0);
      const uniqueGameIds = new Set(months.flatMap((m) => m.games.map((g) => g.game.id)));

      yearGroups.push({
        year,
        totalMinutes,
        uniqueGamesCount: uniqueGameIds.size,
        months,
      });
    });

    yearGroups.sort((a, b) => b.year - a.year);

    // Cột mốc 2020 về trước cho các game không có thời gian
    if (before2020Games.length > 0) {
      before2020Games.sort((a, b) => a.game.title.localeCompare(b.game.title));
      const totalMinutes = before2020Games.reduce((acc, it) => acc + (it.game.playtime_minutes || 0), 0);
      yearGroups.push({
        year: 2020,
        totalMinutes,
        uniqueGamesCount: before2020Games.length,
        months: [
          {
            key: '2020-00',
            year: 2020,
            month: 0,
            monthLabel: '2020 về trước',
            totalMinutes,
            games: before2020Games,
          },
        ],
      });
    }

    return yearGroups;
  }, [filteredGamesMap, treeTab]);

  const loadMediaForGame = useCallback((gameTitle: string) => {
    if (mediaCache.current.has(gameTitle)) {
      setHoveredMedia(mediaCache.current.get(gameTitle)!);
      setHoveredMediaLoading(false);
      return;
    }
    setHoveredMedia([]);
    setHoveredMediaLoading(true);
    if (window.electronAPI?.getGameMedia) {
      window.electronAPI
        .getGameMedia(gameTitle)
        .then((items) => {
          const images = (items || []).filter((i) => i.type === 'image');
          mediaCache.current.set(gameTitle, images);
          setHoveredMedia(images);
        })
        .catch(() => {
          mediaCache.current.set(gameTitle, []);
          setHoveredMedia([]);
        })
        .finally(() => {
          setHoveredMediaLoading(false);
        });
    } else {
      setHoveredMediaLoading(false);
    }
  }, []);

  // Smart hover management: docks HUD at opposite bottom corner to never block adjacent cards
  const handleMouseEnterCard = (
    e: React.MouseEvent<HTMLDivElement>,
    item: TimelineGameItem,
    monthLabel: string
  ) => {
    if (publicProfileMode || !previewEnabled) return;
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }

    const targetRect = e.currentTarget.getBoundingClientRect();
    const windowWidth = typeof window !== 'undefined' ? window.innerWidth : 1920;

    // Smart opposite-side placement:
    // If card center is in right half, dock HUD at left; if in left half, dock HUD at right.
    // This guarantees the HUD NEVER overlaps the hovered card or any neighbor cards!
    const cardCenter = targetRect.left + targetRect.width / 2;
    if (cardCenter > windowWidth / 2 + 50) {
      setHudSide('left');
    } else if (cardCenter < windowWidth / 2 - 50) {
      setHudSide('right');
    }

    if (hoverDebounceRef.current) {
      clearTimeout(hoverDebounceRef.current);
    }

    hoverDebounceRef.current = setTimeout(() => {
      setHoveredData({ item, monthLabel, targetRect });
      loadMediaForGame(item.game.title);
    }, 70);
  };

  const handleMouseLeaveCard = () => {
    if (hoverDebounceRef.current) {
      clearTimeout(hoverDebounceRef.current);
      hoverDebounceRef.current = null;
    }
    if (isPinned) return;

    hideTimeoutRef.current = setTimeout(() => {
      setHoveredData(null);
    }, 350);
  };

  const toggleYearCollapse = (year: number) => {
    setCollapsedYears((prev) => ({
      ...prev,
      [year]: !prev[year],
    }));
  };

  // Check if selectedYear still exists in current timelineData
  const effectiveSelectedYear = useMemo(() => {
    if (selectedYear === null) return null;
    return timelineData.some((yg) => yg.year === selectedYear) ? selectedYear : null;
  }, [selectedYear, timelineData]);

  const visibleTimelineData = useMemo(() => {
    if (effectiveSelectedYear === null) return timelineData;
    return timelineData.filter((yg) => yg.year === effectiveSelectedYear);
  }, [timelineData, effectiveSelectedYear]);

  return (
    <div data-tour="timeline-view-root" className="relative pb-24 animate-in fade-in duration-200">
      {/* Timeline Header Info */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amd-border bg-gradient-to-r from-amd-card via-[#1a1e2c] to-amd-card p-4 shadow-lg">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amd-red to-[#990018] shadow-md shadow-amd-red/25">
            <History className="h-5 w-5 text-white" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-white">Dòng thời gian chơi game</h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-amd-border bg-[#12141c] px-2.5 py-0.5 text-[10px] font-bold text-[#cbd5e1]">
              {treeTab === 'completed' ? (
                <>
                  <Trophy className="h-3 w-3 text-amber-400" />
                  <span>Đã phá đảo</span>
                </>
              ) : (
                <>
                  <Gamepad2 className="h-3 w-3 text-amd-red" />
                  <span>Tất cả game</span>
                </>
              )}
            </span>
          </div>
        </div>

        {/* Actions & Unified Year Bar */}
        <div className="flex flex-wrap items-center gap-2.5">
          {!publicProfileMode && (
            <>
              {/* Tree View 2-Tab Switcher: Đã phá đảo | Tất cả game */}
              <div className="flex items-center rounded-xl border border-amd-border bg-[#12141c] p-1 shadow-sm">
                <button
                  type="button"
                  onClick={() => {
                    setTreeTab('completed');
                    setSelectedYear(null);
                    try {
                      localStorage.setItem('gv_tree_view_tab', 'completed');
                    } catch {}
                  }}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                    treeTab === 'completed'
                      ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                      : 'text-amd-muted hover:bg-[#1b1f2d] hover:text-white'
                  }`}
                >
                  <Trophy className={`h-3.5 w-3.5 ${treeTab === 'completed' ? 'text-amber-200' : 'text-amber-400'}`} />
                  <span>Đã phá đảo ({completedCount})</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTreeTab('all');
                    setSelectedYear(null);
                    try {
                      localStorage.setItem('gv_tree_view_tab', 'all');
                    } catch {}
                  }}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                    treeTab === 'all'
                      ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                      : 'text-amd-muted hover:bg-[#1b1f2d] hover:text-white'
                  }`}
                >
                  <Gamepad2 className="h-3.5 w-3.5" />
                  <span>Tất cả game ({totalCount})</span>
                </button>
              </div>

              {/* Quick Preview Toggle Button */}
              <button
                type="button"
                onClick={() => {
                  const next = !previewEnabled;
                  setPreviewEnabled(next);
                  try {
                    localStorage.setItem('gv_timeline_preview_enabled', String(next));
                  } catch {}
                  if (!next) {
                    setHoveredData(null);
                    setIsPinned(false);
                  }
                }}
                className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-all shadow-sm ${
                  previewEnabled
                    ? 'border-amd-red/50 bg-amd-red/15 text-amd-red hover:bg-amd-red/25'
                    : 'border-amd-border bg-[#12141c] text-amd-muted hover:text-white hover:border-[#3a4055]'
                }`}
                title={
                  previewEnabled
                    ? 'Đang bật: Xem nhanh thông tin & ảnh F6 ở góc màn hình khi rê chuột'
                    : 'Đang tắt: Nhấp để bật lại tính năng xem nhanh khi rê chuột'
                }
              >
                {previewEnabled ? (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    <span>Xem nhanh: Bật</span>
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>Xem nhanh: Tắt</span>
                  </>
                )}
              </button>
            </>
          )}

          {/* Unified Year Filter / Jump Pill Bar */}
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-amd-border bg-[#12141c] p-1 shadow-sm">
            <span className="flex items-center gap-1 px-2 text-[11px] font-semibold text-amd-muted">
              <Calendar className="h-3 w-3 text-amd-red" />
              <span>Năm</span>
            </span>
            {timelineData.length === 0 ? (
              <span className="rounded-lg px-2.5 py-1 text-xs font-semibold text-[#64748b]">—</span>
            ) : (
              <>
                {timelineData.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSelectedYear(null)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                      effectiveSelectedYear === null
                        ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                        : 'text-amd-muted hover:bg-[#1b1f2d] hover:text-white'
                    }`}
                  >
                    Tất cả
                  </button>
                )}
                {timelineData.map((yg) => {
                  const isSelected = effectiveSelectedYear === yg.year;
                  return (
                    <button
                      key={yg.year}
                      type="button"
                      onClick={() => {
                        setCollapsedYears((prev) => ({ ...prev, [yg.year]: false }));
                        if (timelineData.length > 1) {
                          setSelectedYear(isSelected ? null : yg.year);
                        } else {
                          document.getElementById(`year-${yg.year}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                      }}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                        isSelected
                          ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                          : 'text-amd-muted hover:bg-[#1b1f2d] hover:text-white'
                      }`}
                    >
                      {yg.year === 2020 ? '≤ 2020' : yg.year}
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>
      </div>

      {visibleTimelineData.length === 0 ? (
        /* Empty State */
        <div className="flex min-h-[40vh] flex-col items-center justify-center rounded-3xl border border-dashed border-amd-border bg-amd-card/40 p-12 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-amd-border bg-amd-card text-amd-muted">
            <Gamepad2 className="h-7 w-7 text-amd-red" />
          </div>
          <h3 className="text-base font-bold text-white">Chưa có dữ liệu dòng thời gian</h3>
          <p className="mt-1.5 max-w-md text-xs text-amd-muted">
            {treeTab === 'completed'
              ? 'Chưa có tựa game nào được đánh dấu đã phá đảo. Hãy cập nhật trạng thái game đã phá đảo để lưu giữ cột mốc.'
              : 'Không có trò chơi nào phù hợp với bộ lọc tìm kiếm hiện tại.'}
          </p>
        </div>
      ) : (
        /* The Vertical Tree / Column Spine */
        <div className="relative pl-6 md:pl-10 space-y-12">
          {/* Vertical Glowing Line (The Spine) */}
          <div className="pointer-events-none absolute left-3 md:left-5 top-4 bottom-4 w-0.5 bg-gradient-to-b from-amd-red via-amd-red/50 to-amd-border" />

          {visibleTimelineData.map((yearGroup) => {
            const isCollapsed = !!collapsedYears[yearGroup.year];
            const yearHours = Math.round(yearGroup.totalMinutes / 60);

            return (
              <section
                key={yearGroup.year}
                id={`year-${yearGroup.year}`}
                className="relative scroll-mt-28"
              >
                {/* Year Header Node (Pinned on the Spine) */}
                <div className="relative flex items-center gap-3">
                  {/* Spine Node Dot for Year */}
                  <div className="absolute -left-6 md:-left-10 flex h-7 w-7 items-center justify-center rounded-full border-2 border-amd-red bg-amd-dark shadow-[0_0_15px_rgba(255,42,68,0.6)] z-10">
                    <div className="h-2 w-2 rounded-full bg-amd-red" />
                  </div>

                  {/* Year Title & Stats Button */}
                  <button
                    onClick={() => toggleYearCollapse(yearGroup.year)}
                    className="group flex items-center gap-3.5 rounded-2xl border border-amd-border bg-amd-card px-4 py-2.5 text-left transition-all hover:border-amd-red hover:bg-[#1a1e2c]"
                  >
                    <span className="text-xl font-black tracking-wide text-white group-hover:text-amd-red transition-colors">
                      {yearGroup.year === 2020 ? 'NĂM 2020 VỀ TRƯỚC' : `NĂM ${yearGroup.year}`}
                    </span>
                    <div className="flex items-center gap-2 border-l border-amd-border pl-3 text-xs text-amd-muted">
                      <span className="font-semibold text-amd-text">
                        {yearGroup.uniqueGamesCount}{' '}
                        {treeTab === 'completed' ? 'game đã phá đảo' : 'trò chơi'}
                      </span>
                      <span>•</span>
                      <span className="font-bold text-amber-400">
                        {yearHours} giờ tổng cộng
                      </span>
                    </div>
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4 text-amd-muted transition-transform group-hover:text-white" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-amd-muted transition-transform group-hover:text-white" />
                    )}
                  </button>
                </div>

                {/* Months under this year */}
                {!isCollapsed && (
                  <div className="mt-8 space-y-9 pl-2 md:pl-4">
                    {yearGroup.months.map((monthGroup) => {
                      const monthHours = Math.round((monthGroup.totalMinutes / 60) * 10) / 10;

                      return (
                        <div key={monthGroup.key} className="relative">
                          {/* Branch Connector from spine to month node */}
                          <div className="absolute -left-8 md:-left-12 top-4 w-6 md:w-10 h-0.5 bg-gradient-to-r from-amd-red/70 to-amd-border" />

                          {/* Month Node Dot on spine */}
                          <div className="absolute -left-9 md:-left-13 top-2.5 flex h-4 w-4 items-center justify-center rounded-full border border-amd-red bg-amd-dark shadow-sm z-10">
                            <div className="h-1.5 w-1.5 rounded-full bg-amd-red" />
                          </div>

                          {/* Month Header Banner */}
                          <div className="mb-4 flex flex-wrap items-center gap-3">
                            <div className="flex items-center gap-2 rounded-xl border border-amd-border bg-amd-card/80 px-3 py-1.5 backdrop-blur-sm">
                              <Calendar className="h-3.5 w-3.5 text-amd-red" />
                              <h3 className="text-sm font-bold text-white">
                                {monthGroup.year === 2020 && monthGroup.month === 0
                                  ? '2020 về trước'
                                  : `${monthGroup.monthLabel} / ${monthGroup.year}`}
                              </h3>
                            </div>

                            <div className="flex items-center gap-2 text-xs text-amd-muted">
                              <span className="rounded-md bg-[#202433] px-2 py-0.5 font-medium text-amd-text">
                                {monthGroup.games.length}{' '}
                                {treeTab === 'completed' ? 'game đã phá đảo' : 'trò chơi'}
                              </span>
                              <span>•</span>
                              <span className="flex items-center gap-1 font-bold text-emerald-400">
                                <Clock className="h-3 w-3" />
                                {`Tổng thời lượng ${formatPlaytime(monthGroup.totalMinutes)}`}
                              </span>
                            </div>
                          </div>

                          {/* Games Grid in this Month */}
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-3 sm:gap-3.5">
                            {monthGroup.games.map((item) => {
                              const isActive = trackerStatus?.activeGames?.length
                                ? trackerStatus.activeGames.some(
                                    (active) =>
                                      active.gameId === item.game.id ||
                                      active.title.toLowerCase() === item.game.title.toLowerCase()
                                  )
                                : trackerStatus?.activeGameTitle
                                ? item.game.title.toLowerCase() ===
                                  trackerStatus.activeGameTitle.toLowerCase()
                                : false;
                              const isHovered =
                                previewEnabled &&
                                hoveredData?.item.game.id === item.game.id;

                              const coverUrl = formatDisplayUrl(item.game.cover_url, {
                                thumb: true,
                                width: 280,
                              });

                              return (
                                <div
                                  key={`${monthGroup.key}-${item.game.id}`}
                                  onClick={() => onSelectGame(item.game.id)}
                                  onMouseEnter={(e) =>
                                    handleMouseEnterCard(e, item, monthGroup.monthLabel)
                                  }
                                  onMouseLeave={handleMouseLeaveCard}
                                  className={`group relative cursor-pointer overflow-hidden rounded-xl border bg-amd-card transition-all duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-black/60 ${
                                    isActive
                                      ? 'border-emerald-500 shadow-[0_0_20px_rgba(16,185,129,0.35)] ring-2 ring-emerald-500/70'
                                      : isHovered
                                      ? 'border-amd-red shadow-[0_0_18px_rgba(255,42,68,0.45)] ring-2 ring-amd-red/70 -translate-y-1'
                                      : 'border-amd-border hover:border-amd-red'
                                  }`}
                                >
                                  {/* 2:3 Vertical Thumbnail Poster */}
                                  <div className="relative aspect-[2/3] w-full overflow-hidden bg-amd-dark">
                                    {coverUrl ? (
                                      <img
                                        src={coverUrl}
                                        alt={item.game.title}
                                        loading="lazy"
                                        className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                                      />
                                    ) : (
                                      <div className="flex h-full w-full flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-amd-card to-amd-dark">
                                        <Gamepad2 className="h-7 w-7 text-amd-red/50 mb-1" />
                                        <p className="line-clamp-2 text-[11px] font-bold text-amd-text">
                                          {item.game.title}
                                        </p>
                                      </div>
                                    )}

                                    {/* Top Badges Row (flex layout prevents overlap even on narrow cards or 4-digit hours) */}
                                    <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-1 p-1.5">
                                      {treeTab === 'completed' ? (
                                        <div
                                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-amber-400/50 bg-amber-950/85 text-amber-300 shadow-sm backdrop-blur-md"
                                          title={
                                            item.game.completed_at && parseInt(item.game.completed_at.slice(0, 4), 10) > 2020
                                              ? `Đã phá đảo: ${formatSafeDate(item.game.completed_at)}`
                                              : 'Đã phá đảo'
                                          }
                                        >
                                          <Trophy className="h-3 w-3" />
                                        </div>
                                      ) : (
                                        <div
                                          className={`flex min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold shadow-sm backdrop-blur-md ${
                                            getStatusMeta(item.game.status).colorClass
                                          }`}
                                          title={getStatusMeta(item.game.status).label}
                                        >
                                          {item.game.status === 'completed' && (
                                            <Trophy className="h-2.5 w-2.5 shrink-0" />
                                          )}
                                          <span className="truncate">{getStatusMeta(item.game.status).label}</span>
                                        </div>
                                      )}

                                      {/* Playtime Badge */}
                                      <div
                                        className="flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md border border-amd-border bg-black/75 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-300 shadow-sm backdrop-blur-md"
                                        title={`Tổng thời gian: ${formatPlaytime(item.game.playtime_minutes)}`}
                                      >
                                        <Clock className="h-2.5 w-2.5 shrink-0" />
                                        <span>{formatCompactPlaytime(item.game.playtime_minutes)}</span>
                                      </div>
                                    </div>

                                    {/* Gradient overlay at bottom */}
                                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-amd-card via-amd-card/70 to-transparent" />
                                  </div>

                                  {/* Title below cover */}
                                  <div className="p-2">
                                    <p
                                      className="truncate text-xs font-semibold text-white group-hover:text-amd-red transition-colors"
                                      title={item.game.title}
                                    >
                                      {item.game.title}
                                    </p>
                                    <div className="mt-0.5 flex items-center justify-between text-[10px] text-amd-muted">
                                      <span>
                                        {treeTab === 'completed'
                                          ? (item.game.completed_at && parseInt(item.game.completed_at.slice(0, 4), 10) > 2020
                                              ? formatSafeDate(item.game.completed_at)
                                              : '2020 về trước')
                                          : (item.game.last_played_at && parseInt(item.game.last_played_at.slice(0, 4), 10) > 2020
                                              ? `Chơi: ${formatSafeDate(item.game.last_played_at)}`
                                              : '2020 về trước')}
                                      </span>
                                      {item.game.user_rating && (
                                        <span className="flex items-center gap-0.5 font-bold text-amber-400">
                                          <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                                          {item.game.user_rating}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Floating Smart Corner Preview HUD (Docked at opposite bottom corner so it NEVER blocks adjacent cards) */}
      {!publicProfileMode && previewEnabled && hoveredData && (
        <div
          onMouseEnter={() => {
            if (hideTimeoutRef.current) {
              clearTimeout(hideTimeoutRef.current);
              hideTimeoutRef.current = null;
            }
          }}
          onMouseLeave={handleMouseLeaveCard}
          style={{
            position: 'fixed',
            bottom: '24px',
            [hudSide]: '24px',
            zIndex: 60,
            width: '360px',
            maxWidth: 'calc(100vw - 48px)',
          }}
          className="pointer-events-auto rounded-2xl border border-amd-border bg-[#141620]/95 p-4 shadow-2xl shadow-black/90 backdrop-blur-xl animate-in fade-in slide-in-from-bottom-2 duration-150"
        >
          {/* Top Bar with title & controls */}
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amd-red">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Xem nhanh ({hoveredData.monthLabel})</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setIsPinned((prev) => !prev)}
                className={`flex h-6 w-6 items-center justify-center rounded-md border transition-all ${
                  isPinned
                    ? 'border-amd-red bg-amd-red/20 text-amd-red'
                    : 'border-transparent text-amd-muted hover:border-amd-border hover:bg-[#1a1e2c] hover:text-white'
                }`}
                title={isPinned ? 'Bỏ ghim (tự ẩn khi rời chuột)' : 'Ghim thẻ xem trước'}
              >
                <Pin className={`h-3 w-3 ${isPinned ? 'fill-amd-red' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setHoveredData(null);
                  setIsPinned(false);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-md text-amd-muted hover:bg-[#1a1e2c] hover:text-white transition-colors"
                title="Đóng xem trước"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Header Banner */}
          <div className="relative mb-3 h-28 overflow-hidden rounded-xl bg-amd-dark border border-amd-border/50">
            {hoveredData.item.game.banner_url || hoveredData.item.game.cover_url ? (
              <img
                src={formatDisplayUrl(
                  hoveredData.item.game.banner_url || hoveredData.item.game.cover_url,
                  { thumb: true, width: 450 }
                )}
                alt={hoveredData.item.game.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-amd-card to-amd-red/20">
                <Gamepad2 className="h-10 w-10 text-white/30" />
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#141620] via-[#141620]/40 to-transparent" />

            {/* Status pill on header */}
            <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5">
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  getStatusMeta(hoveredData.item.game.status).colorClass
                }`}
              >
                {getStatusMeta(hoveredData.item.game.status).label}
              </span>
              {hoveredData.item.game.user_rating && (
                <span className="flex items-center gap-1 rounded-full border border-amber-500/40 bg-black/60 px-2 py-0.5 text-[10px] font-bold text-amber-400 backdrop-blur-sm">
                  <Star className="h-3 w-3 fill-amber-400" />
                  {hoveredData.item.game.user_rating}/10
                </span>
              )}
            </div>
          </div>

          {/* Title */}
          <h4
            className="text-sm font-bold text-white line-clamp-1"
            title={hoveredData.item.game.title}
          >
            {hoveredData.item.game.title}
          </h4>

          {/* Playtime Metrics */}
          <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-xl border border-amd-border/80 bg-[#10121a] p-2.5">
            <div>
              <p className="text-[10px] font-medium text-amd-muted">
                {treeTab === 'completed' ? 'Thời điểm phá đảo' : 'Mốc thời gian'}
              </p>
              <p className="flex items-center gap-1 text-xs font-bold text-emerald-400 mt-0.5">
                {treeTab === 'completed' ? (
                  <>
                    <Trophy className="h-3 w-3 text-amber-400" />
                    <span>
                      {hoveredData.item.game.completed_at && parseInt(hoveredData.item.game.completed_at.slice(0, 4), 10) > 2020
                        ? formatSafeDate(hoveredData.item.game.completed_at)
                        : '2020 về trước'}
                    </span>
                  </>
                ) : (
                  <>
                    <Calendar className="h-3 w-3 text-blue-400" />
                    <span>
                      {hoveredData.item.lastSessionDate && parseInt(hoveredData.item.lastSessionDate.slice(0, 4), 10) > 2020
                        ? formatSafeDate(hoveredData.item.lastSessionDate)
                        : '2020 về trước'}
                    </span>
                  </>
                )}
              </p>
            </div>
            <div className="border-l border-amd-border pl-2.5">
              <p className="text-[10px] font-medium text-amd-muted">Tổng tích lũy</p>
              <p className="flex items-center gap-1 text-xs font-bold text-white mt-0.5">
                <Sparkles className="h-3 w-3 text-amber-400" />
                {formatPlaytime(hoveredData.item.game.playtime_minutes)}
              </p>
            </div>
          </div>

          {/* Screenshots Gallery Strip (1 vài ảnh game F6) */}
          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amd-muted">
                <Camera className="h-3 w-3 text-amd-red" />
                Ảnh chụp trong game (F6)
              </span>
              {hoveredMedia.length > 0 && (
                <span className="text-[10px] text-amd-muted">{hoveredMedia.length} ảnh</span>
              )}
            </div>

            {hoveredMediaLoading ? (
              <div className="flex h-16 items-center justify-center rounded-lg border border-amd-border bg-amd-dark/60">
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-amd-red border-t-transparent" />
              </div>
            ) : hoveredMedia.length > 0 ? (
              <div className="grid grid-cols-3 gap-1.5">
                {hoveredMedia.slice(0, 3).map((media, idx) => (
                  <div
                    key={media.path || idx}
                    className="relative aspect-video overflow-hidden rounded-lg border border-amd-border bg-amd-dark"
                  >
                    <img
                      src={formatDisplayUrl(media.url, { thumb: true, width: 200 })}
                      alt={`screenshot ${idx}`}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-300 hover:scale-110"
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-amd-border bg-amd-dark/40 py-2.5 px-3 text-center">
                <p className="text-[10px] text-amd-muted">
                  Chưa có ảnh chụp F6 nào cho game này
                </p>
              </div>
            )}
          </div>

          {/* Action Button */}
          <button
            onClick={() => onSelectGame(hoveredData.item.game.id)}
            className="mt-3.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amd-red to-[#e02424] py-2 text-xs font-bold text-white shadow-md shadow-amd-red/20 hover:brightness-110 transition-all cursor-pointer"
          >
            <span>Mở trang chi tiết game</span>
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
};

/**
 * Calculates smart opposite-side docking position so the HUD NEVER covers the card or its neighbors.
 */
export function getSmartHudSide(
  targetRect: { left: number; right?: number; width?: number },
  windowWidth: number = 1920
): 'left' | 'right' {
  const width = targetRect.width ?? (targetRect.right !== undefined ? targetRect.right - targetRect.left : 180);
  const cardCenter = targetRect.left + width / 2;
  return cardCenter > windowWidth / 2 ? 'left' : 'right';
}

/**
 * Calculates smart fixed coordinates for hover popover to avoid overflowing viewport (backward compatible).
 */
export function getSmartPopoverPosition(rect: DOMRect): React.CSSProperties {
  const POPOVER_WIDTH = 340;
  const POPOVER_HEIGHT = 380;
  const PADDING = 12;

  let left = rect.right + PADDING;
  // If overflows right side of viewport, show on the left
  if (typeof window !== 'undefined' && left + POPOVER_WIDTH > window.innerWidth - PADDING) {
    left = rect.left - POPOVER_WIDTH - PADDING;
  }
  // Clamp left
  if (typeof window !== 'undefined') {
    left = Math.max(PADDING, Math.min(left, window.innerWidth - POPOVER_WIDTH - PADDING));
  }

  // Align vertically near the card top, clamped within window bounds
  let top = rect.top - 20;
  if (typeof window !== 'undefined' && top + POPOVER_HEIGHT > window.innerHeight - PADDING) {
    top = window.innerHeight - POPOVER_HEIGHT - PADDING;
  }
  top = Math.max(PADDING + 60, top); // Leave room for navbar

  return {
    top: `${top}px`,
    left: `${left}px`,
  };
}
