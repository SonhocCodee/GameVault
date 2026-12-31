import React, { useState, useRef, useEffect } from 'react';
import {
  Gamepad2,
  Search,
  SlidersHorizontal,
  Zap,
  Plus,
  Trophy,
  Clock,
  Library,
  X,
  Users,
  ChevronDown,
  LayoutGrid,
  GitCommitVertical,
  Loader2,
  MessageSquareText,
  Bell,
  Coins,
  HardDrive,
} from 'lucide-react';
import type { ShopState } from '../../shared/shop.js';
import type { ReferralState } from '../../shared/referrals.js';
import { CoinQuestsPopover, type ShopSubTab } from './CoinQuestsPopover.js';
import { proxyIgdbImageUrl } from '../community/client.ts';
import type { AuthStatus, Game, GameStatus, TrackerStatus, WishlistSearchResult } from '../../shared/types.js';
import {
  formatNonSteamMeta,
  getSearchResultKey,
  isNonSteamSearchResult,
} from '../../shared/catalog-search.js';
import { canonicalNonSteamGameKeyFromTitle } from '../../shared/game-identity.js';
import { CatalogThumb } from './CatalogThumb.js';
import { AuthBadge } from './AuthBadge.js';
import { CommunitySearch } from '../community/CommunitySearch.tsx';
import { gameToPublic } from '../community/desktop-adapter.ts';
import type { CommunitySearchRequest, PublicGame } from '../../shared/community.ts';

const STATUS_LABELS: Record<string, string> = {
  playing: 'Đang chơi',
  completed: 'Đã phá đảo',
  backlog: 'Chờ chơi',
  paused: 'Tạm dừng',
  dropped: 'Bỏ dở',
};

function normSearchTitle(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function formatShortPlaytime(minutes: number): string {
  if (!minutes || minutes <= 0) return '0h';
  const h = Math.floor(minutes / 60);
  return h > 0 ? `${h}h` : `${minutes}p`;
}

export interface NavbarProps {
  onCommunitySearch?: (request: CommunitySearchRequest) => void;
  onAuthChanged?: (status: AuthStatus) => void;
  currentView?: 'library' | 'detail' | 'community' | 'power';
  isDetailView?: boolean;
  selectedGameTitle?: string;
  onBackToLibrary?: () => void;
  onSelectLibraryGame?: (gameId: number) => void;
  onOpenCommunityGame?: (game: PublicGame) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  statusFilter: string;
  onStatusFilterChange: (status: string) => void;
  sortBy: string;
  onSortChange: (sort: string) => void;
  totalGames: number;
  totalPlaytimeMinutes: number;
  completedGamesCount: number;
  trackerStatus?: TrackerStatus | null;
  onQuickInviteActiveGame?: () => void;
  onOpenSyncModal: (tab?: 'library' | 'drive_media' | 'local_f6') => void;
  onOpenAddGameModal: () => void;
  onOpenWishlistModal?: () => void;
  onOpenSettingsModal?: () => void;
  onOpenAdminModal?: () => void;
  onOpenBugAndUpdateModal?: (tab?: 'bugs' | 'updates') => void;
  onOpenNotifications: () => void;
  unreadCount: number;
  hasUpdateBadge?: boolean;
  onOpenCommunity?: () => void;
  onOpenPower?: () => void;
  onOpenProfile?: () => void;
  onOpenShop?: (tab?: ShopSubTab) => void;
  onOpenCommunityPost?: () => void;
  loggedIn?: boolean;
  userUid?: string;
  onEnrichCovers?: () => void | Promise<void>;
  onScanLocalGames?: () => void | Promise<void>;
  scanningLocalGames?: boolean;
  onScanAndBackupAllSaves?: () => void | Promise<void>;
  scanningAllSaves?: boolean;
  libraryLayout?: 'grid' | 'timeline';
  onLibraryLayoutChange?: (layout: 'grid' | 'timeline') => void;
}

const STATUS_TABS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'playing', label: 'Gần đây' },
  { id: 'completed', label: 'Đã phá đảo' },
  { id: 'backlog', label: 'Chờ chơi' },
  { id: 'paused', label: 'Tạm dừng' },
  { id: 'dropped', label: 'Bỏ dở' },
];

const SORT_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'playtime_desc', label: 'Thời gian chơi nhiều nhất' },
  { id: 'rating_desc', label: 'Điểm đánh giá cao nhất' },
  { id: 'recent_played', label: 'Mới chơi gần đây' },
  { id: 'title_asc', label: 'Tên game (A - Z)' },
];

export const Navbar: React.FC<NavbarProps> = ({
  onCommunitySearch,
  onAuthChanged,
  currentView,
  isDetailView = false,
  selectedGameTitle,
  onBackToLibrary,
  onSelectLibraryGame,
  onOpenCommunityGame,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  sortBy,
  onSortChange,
  totalGames,
  totalPlaytimeMinutes,
  completedGamesCount,
  trackerStatus,
  onQuickInviteActiveGame,
  onOpenSyncModal,
  onOpenAddGameModal,
  onOpenWishlistModal,
  onOpenSettingsModal,
  onOpenAdminModal,
  onOpenBugAndUpdateModal,
  onOpenNotifications,
  unreadCount,
  hasUpdateBadge = false,
  onOpenCommunity,
  onOpenPower,
  onOpenProfile,
  onOpenShop,
  onOpenCommunityPost,
  loggedIn = false,
  userUid,
  onEnrichCovers,
  onScanLocalGames,
  scanningLocalGames = false,
  onScanAndBackupAllSaves,
  scanningAllSaves = false,
  libraryLayout = 'grid',
  onLibraryLayoutChange,
}) => {
  const [questsOpen, setQuestsOpen] = useState<boolean>(false);
  const [addMenuOpen, setAddMenuOpen] = useState<boolean>(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [shopState, setShopState] = useState<ShopState | null>(null);
  const [shopLoading, setShopLoading] = useState<boolean>(false);
  const [shopError, setShopError] = useState<string>('');
  const [referralState, setReferralState] = useState<ReferralState | null>(null);
  const [referralLoading, setReferralLoading] = useState<boolean>(false);
  const questsContainerRef = useRef<HTMLDivElement>(null);
  const lastShopFetchRef = useRef<number>(0);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [libraryMatches, setLibraryMatches] = useState<Game[]>([]);
  const [steamMatches, setSteamMatches] = useState<WishlistSearchResult[]>([]);
  const [steamSearching, setSteamSearching] = useState<boolean>(false);
  const [nonSteamMatches, setNonSteamMatches] = useState<WishlistSearchResult[]>([]);
  const [nonSteamSearching, setNonSteamSearching] = useState<boolean>(false);
  const [nonSteamSearched, setNonSteamSearched] = useState<boolean>(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const steamSearchSeq = useRef<number>(0);
  const nonSteamSearchSeq = useRef<number>(0);

  const totalHours = Math.round(totalPlaytimeMinutes / 60);

  // View state resolution
  const isLibrary = currentView ? currentView === 'library' : !isDetailView;
  const isCommunity = currentView === 'community';
  const isPower = currentView === 'power';
  const isDetail = currentView ? currentView === 'detail' : isDetailView;

  const [isSyncingMedia, setIsSyncingMedia] = useState<boolean>(false);
  const isSyncingMediaRef = useRef<boolean>(isSyncingMedia);
  isSyncingMediaRef.current = isSyncingMedia;

  useEffect(() => {
    let isMounted = true;
    const checkSyncStatus = () => {
      window.electronAPI?.getActiveMediaSyncStatus?.().then((status) => {
        if (isMounted) {
          const running = !!status?.isRunning;
          isSyncingMediaRef.current = running;
          setIsSyncingMedia(running);
        }
      }).catch(() => {});
    };

    checkSyncStatus();
    const interval = setInterval(() => {
      const shouldSkip =
        (document.hidden || document.documentElement.dataset.gvGaming === 'true') &&
        !isSyncingMediaRef.current;
      if (!shouldSkip) {
        checkSyncStatus();
      }
    }, 2500);

    const unsub = window.electronAPI?.onDriveMediaProgress?.((p) => {
      if (isMounted) {
        const running = p.percent < 100;
        isSyncingMediaRef.current = running;
        setIsSyncingMedia(running);
      }
    });

    return () => {
      isMounted = false;
      clearInterval(interval);
      unsub?.();
    };
  }, []);

  // Sync shop coins & missions when logged in (cached, no polling)
  const shopRequest = useRef<symbol | null>(null);
  const fetchShopSummary = React.useCallback(async (force = false) => {
    if (!loggedIn || !window.electronAPI?.communityRequest) return;
    const now = Date.now();
    if (!force && now - lastShopFetchRef.current < 60_000 && shopState) return;
    if (!force && shopRequest.current) return;
    const request = shopRequest.current = Symbol();
    lastShopFetchRef.current = now;
    setShopLoading(true);
    setShopError('');
    try {
      const next = await window.electronAPI.communityRequest<ShopState>('/api/community/shop/me', 'GET');
      if (next && shopRequest.current === request) setShopState(next);
    } catch {
      if (shopRequest.current === request && !shopState) setShopError('Không tải được tiến trình xu.');
    } finally {
      if (shopRequest.current === request) {
        shopRequest.current = null;
        setShopLoading(false);
      }
    }
  }, [loggedIn, userUid, shopState]);

  const fetchReferralSummary = async (force = false) => {
    if (!loggedIn || !window.electronAPI?.communityRequest) return;
    if (!force && referralState) return;
    setReferralLoading(true);
    try {
      const next = await window.electronAPI.communityRequest<ReferralState>('/api/community/shop/referrals', 'GET');
      if (next) setReferralState(next);
    } catch {
      // Optional in popover
    } finally {
      setReferralLoading(false);
    }
  };

  useEffect(() => {
    shopRequest.current = null;
    setShopState(null);
    if (!loggedIn) {
      setReferralState(null);
      setShopError('');
      lastShopFetchRef.current = 0;
      return;
    }
    void fetchShopSummary(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn, userUid]);

  useEffect(() => {
    const onShopUpdated = (event: Event) => {
      const detail = (event as CustomEvent<ShopState>).detail;
      if (detail && typeof detail.balance === 'number') {
        shopRequest.current = null;
        setShopLoading(false);
        setShopState(detail);
        lastShopFetchRef.current = Date.now();
      }
    };
    window.addEventListener('gv-shop-state', onShopUpdated);
    return () => window.removeEventListener('gv-shop-state', onShopUpdated);
  }, []);

  useEffect(() => {
    if (!questsOpen) return;
    if (loggedIn) {
      void fetchShopSummary(false);
      void fetchReferralSummary(false);
    }
    const handleOutside = (e: MouseEvent) => {
      if (questsContainerRef.current && !questsContainerRef.current.contains(e.target as Node)) {
        setQuestsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuestsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questsOpen, loggedIn]);

  useEffect(() => {
    if (!addMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [addMenuOpen]);

  const hasPendingDailyQuests = Boolean(
    loggedIn &&
      shopState &&
      ((shopState.playMinutes ?? 0) < 90 || (!shopState.posts && !shopState.comments)),
  );

  // Click outside listener for Global Search dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    if (searchOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [searchOpen]);

  // Dual-section search (Game của bạn + Game trên Steam; Non-Steam is on-demand) in Library view
  useEffect(() => {
    ++nonSteamSearchSeq.current;
    setNonSteamMatches([]);
    setNonSteamSearching(false);
    setNonSteamSearched(false);

    if (!isLibrary) return;
    const q = searchQuery.trim();
    if (!q) {
      setLibraryMatches([]);
      setSteamMatches([]);
      setSteamSearching(false);
      return;
    }

    let cancelled = false;
    const seq = ++steamSearchSeq.current;

    const loadMatches = async () => {
      let ownGames: Game[] = [];
      if (window.electronAPI?.getGames) {
        try {
          const all = await window.electronAPI.getGames({ search: q, sort: 'playtime_desc' });
          if (!cancelled) {
            ownGames = all || [];
            setLibraryMatches(ownGames.slice(0, 6));
          }
        } catch {
          if (!cancelled) setLibraryMatches([]);
        }
      }

      if (q.length < 2 || !window.electronAPI?.searchWishlistGames) {
        if (!cancelled) {
          setSteamMatches([]);
          setSteamSearching(false);
        }
        return;
      }

      setSteamSearching(true);
      try {
        const [found, allLib] = await Promise.all([
          window.electronAPI.searchWishlistGames(q),
          window.electronAPI.getGames ? window.electronAPI.getGames({}) : Promise.resolve(ownGames),
        ]);
        if (cancelled || seq !== steamSearchSeq.current) return;
        const libNorm = new Set((allLib || []).map((g) => normSearchTitle(g.title)));
        const libSteamIds = new Set(
          (allLib || []).map((g) => Number(g.steam_id)).filter((id) => Number.isFinite(id) && id > 0)
        );
        const filtered = (found || []).filter(
          (r) =>
            !libNorm.has(normSearchTitle(r.name)) &&
            !(r.appId > 0 && libSteamIds.has(Number(r.appId)))
        );
        setSteamMatches(filtered);
      } catch {
        if (!cancelled && seq === steamSearchSeq.current) {
          setSteamMatches([]);
        }
      } finally {
        if (!cancelled && seq === steamSearchSeq.current) {
          setSteamSearching(false);
        }
      }
    };

    const timer = setTimeout(() => {
      void loadMatches();
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isLibrary, searchQuery]);

  const handleSearchNonSteamQuick = async () => {
    const q = searchQuery.trim();
    if (q.length < 2 || nonSteamSearching || !window.electronAPI?.searchNonSteamGames) return;
    const seq = ++nonSteamSearchSeq.current;
    setNonSteamSearching(true);
    try {
      const [found, allLib] = await Promise.all([
        window.electronAPI.searchNonSteamGames(
          q,
          steamMatches.map((r) => r.name)
        ),
        window.electronAPI.getGames ? window.electronAPI.getGames({}) : Promise.resolve([] as Game[]),
      ]);
      if (seq !== nonSteamSearchSeq.current) return;
      const libNorm = new Set((allLib || []).map((g) => normSearchTitle(g.title)));
      setNonSteamMatches((found || []).filter((r) => !libNorm.has(normSearchTitle(r.name))));
      setNonSteamSearched(true);
    } catch {
      if (seq !== nonSteamSearchSeq.current) return;
      setNonSteamMatches([]);
      setNonSteamSearched(true);
    } finally {
      if (seq === nonSteamSearchSeq.current) setNonSteamSearching(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 border-b border-amd-border bg-amd-dark/95 backdrop-blur-md">
      {/* Top Main Navigation Row */}
      <div className="flex w-full flex-wrap items-center justify-between gap-2 px-3 xl:px-4 py-2.5">
        {/* Left: Brand Logo + Primary View Switcher (Thư viện vs Cộng đồng) */}
        <div className="flex shrink-0 items-center gap-2.5 lg:gap-3">
          <button
            onClick={onBackToLibrary}
            className="flex items-center gap-2.5 text-left group cursor-pointer"
            title="Về trang Thư viện Game"
          >
            <img src={`${import.meta.env.BASE_URL}brand-icon.png`} alt="GameVault" className="h-9 w-9 object-contain transition-transform group-hover:scale-105" />
            <div className="hidden min-[1380px]:block">
              <div className="flex items-center gap-1.5">
                <span className="text-base font-black tracking-wider text-amd-text">GAMEVAULT</span>
                <span className="rounded bg-amd-red/20 px-1.5 py-0.2 text-[9px] font-bold uppercase tracking-wider text-amd-red border border-amd-red/30">
                  PRO
                </span>
              </div>
              <p className="hidden 2xl:block text-[10px] font-medium text-amd-muted">
                Permanent Playtime &amp; Media
              </p>
            </div>
          </button>

          {/* Primary View Switcher Tabs: Thư viện vs Cộng đồng */}
            <nav className="flex items-center whitespace-nowrap rounded-lg border border-amd-border bg-amd-card p-1">
            <button
              onClick={onBackToLibrary}
              aria-pressed={isLibrary}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                isLibrary
                  ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                  : 'text-amd-muted hover:bg-[#202433] hover:text-amd-text'
              }`}
            >
              <Library className="h-3.5 w-3.5" />
              <span>Thư viện</span>
            </button>

            {onOpenCommunity && (
              <button
                onClick={onOpenCommunity}
                aria-pressed={isCommunity}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                  isCommunity
                    ? 'gv-community-tab-active bg-sky-500 text-white shadow-sm shadow-sky-500/30'
                    : 'text-amd-muted hover:bg-[#202433] hover:text-amd-text'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                <span>Cộng đồng</span>
              </button>
            )}

            {onOpenPower && (
              <button
                onClick={onOpenPower}
                aria-pressed={isPower}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                  isPower
                    ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/30'
                    : 'text-amd-muted hover:bg-[#202433] hover:text-amd-text'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Điện năng</span>
              </button>
            )}
          </nav>
        </div>

        {/* Center: Search Bar OR Detail/Community/Power Breadcrumb */}
        {isDetail ? (
          selectedGameTitle ? (
            <div className="hidden lg:flex min-w-0 flex-1 items-center gap-2 text-xs text-amd-muted">
              <span className="text-[#4b5563]">/</span>
              <span className="truncate font-semibold text-amd-text" title={selectedGameTitle}>
                {selectedGameTitle}
              </span>
            </div>
          ) : (
            <div className="flex-1" />
          )
        ) : isPower ? (
          <div className="flex-1" />
        ) : isCommunity ? (
            <div className="min-w-0 flex-1 basis-72">
              <CommunitySearch onSearch={(request) => onCommunitySearch?.(request)} />
          </div>
        ) : (
          <div className="relative min-w-[140px] flex-1 max-w-lg" ref={searchContainerRef}>
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-amd-muted">
              <Search className="h-3.5 w-3.5" />
            </div>
            <input
              type="text"
              value={searchQuery}
              onFocus={() => {
                if (searchQuery.trim().length > 0) setSearchOpen(true);
              }}
              onChange={(e) => {
                const val = e.target.value;
                onSearchChange(val);
                setSearchOpen(val.trim().length > 0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchOpen(false);
                }
              }}
              placeholder="Tìm game..."
              className="w-full rounded-lg border border-amd-border bg-amd-card py-1.5 pl-9 pr-8 text-xs text-amd-text placeholder-amd-muted outline-none transition-all focus:border-amd-red focus:ring-1 focus:ring-amd-red"
            />
            {searchQuery && (
              <button
                onClick={() => {
                  onSearchChange('');
                  setSearchOpen(false);
                }}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-amd-muted hover:text-white"
                title="Xóa tìm kiếm"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            {searchOpen && searchQuery.trim().length > 0 && (
              <div className="absolute left-0 top-full z-50 mt-2 w-[min(480px,calc(100vw-2rem))] max-h-[75vh] overflow-y-auto rounded-xl border border-amd-border bg-[#13151d] p-2.5 shadow-2xl shadow-black/70">
                {/* Mục 1: Game của bạn */}
                <div className="mb-2">
                  <div className="flex items-center justify-between px-2 py-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amd-muted">
                      Game của bạn
                    </span>
                    <span className="text-[10px] text-[#6b7280]">
                      {libraryMatches.length > 0 ? `${libraryMatches.length} kết quả` : ''}
                    </span>
                  </div>
                  {libraryMatches.length === 0 ? (
                    <div className="px-2.5 py-2 text-xs text-[#6b7280]">
                      Không có game nào trong thư viện khớp &ldquo;{searchQuery.trim()}&rdquo;.
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {libraryMatches.map((g) => {
                        const thumb = (g.cover_url ? proxyIgdbImageUrl(g.cover_url) || g.cover_url : null)
                          || (g.steam_id && g.steam_id > 0
                            ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${g.steam_id}/header.jpg`
                            : null);
                        return (
                          <div
                            key={g.id}
                            onClick={() => {
                              setSearchOpen(false);
                              onSelectLibraryGame?.(g.id);
                            }}
                            className="group flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-[#1e2230]"
                          >
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={g.title}
                                className="h-10 w-[72px] shrink-0 rounded border border-amd-border object-cover bg-amd-dark"
                                loading="lazy"
                              />
                            ) : (
                              <div className="flex h-10 w-[72px] shrink-0 items-center justify-center rounded border border-amd-border bg-amd-dark text-[#6b7280]">
                                <Gamepad2 className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1 overflow-hidden">
                              <div className="truncate text-xs font-bold text-white group-hover:text-amd-red">
                                {g.title}
                              </div>
                              <div className="truncate text-[11px] text-amd-muted">
                                {STATUS_LABELS[g.status] || g.status} · {formatShortPlaytime(g.playtime_minutes)}
                              </div>
                            </div>
                            {onOpenCommunityGame && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSearchOpen(false);
                                  onOpenCommunityGame(gameToPublic(g));
                                }}
                                className="flex shrink-0 items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[10px] font-bold text-sky-400 transition-colors hover:bg-sky-500 hover:text-white"
                                title="Xem cộng đồng & review của game này"
                              >
                                <MessageSquareText className="h-3 w-3" />
                                <span>Review</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="my-2 h-px bg-amd-border" />

                {/* Mục 2: Kết quả tìm kiếm */}
                <div>
                  <div className="flex items-center justify-between px-2 py-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                      Kết quả tìm kiếm
                    </span>
                    {steamSearching && <Loader2 className="h-3 w-3 animate-spin text-sky-400" />}
                  </div>

                  {searchQuery.trim().length < 2 ? (
                    <div className="px-2.5 py-2 text-xs text-[#6b7280]">
                      Nhập ít nhất 2 ký tự để tìm game...
                    </div>
                  ) : steamSearching && steamMatches.length === 0 ? (
                    <div className="flex items-center gap-2 px-2.5 py-2 text-xs text-amd-muted">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                      <span>Đang tìm kiếm...</span>
                    </div>
                  ) : (() => {
                    const renderQuickRow = (r: WishlistSearchResult) => {
                      const isNonSteam = isNonSteamSearchResult(r);
                      return (
                        <button
                          key={getSearchResultKey(r)}
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            onOpenCommunityGame?.({
                              gameKey: isNonSteam
                                ? canonicalNonSteamGameKeyFromTitle(r.name)
                                : String(r.appId),
                              title: r.name,
                              steamId: isNonSteam ? null : r.appId,
                              coverUrl: r.posterUrl || r.headerUrl,
                            });
                          }}
                          className="group flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[#1e2230]"
                        >
                          <CatalogThumb
                            item={r}
                            className="h-10 w-[72px] rounded border border-amd-border"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-white group-hover:text-sky-400">
                                {r.name}
                              </span>
                              {isNonSteam && (
                                <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                                  Non-Steam
                                </span>
                              )}
                            </div>
                            <span className="block truncate text-[10px] text-amd-muted">
                              {isNonSteam ? formatNonSteamMeta(r) : `Steam AppID: ${r.appId}`}
                            </span>
                          </div>
                        </button>
                      );
                    };
                    return (
                      <div className="space-y-2">
                        {steamMatches.length > 0 ? (
                          <div className="space-y-1">
                            <div className="px-2 pt-0.5 text-[9px] font-bold uppercase tracking-wider text-sky-400">
                              Steam
                            </div>
                            {steamMatches.map(renderQuickRow)}
                          </div>
                        ) : (
                          <div className="px-2.5 py-1.5 text-xs text-[#6b7280]">
                            Không thấy trên Steam.
                          </div>
                        )}

                        {window.electronAPI?.searchNonSteamGames && (
                          <div className="space-y-1 border-t border-amd-border/80 pt-1.5">
                            <div className="px-2 text-[9px] font-bold uppercase tracking-wider text-amber-400">
                              Non-Steam • Epic, PC, Console
                            </div>
                            {!nonSteamSearched && !nonSteamSearching ? (
                              <div className="px-2 pb-1">
                                <button
                                  type="button"
                                  onClick={handleSearchNonSteamQuick}
                                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 transition-colors hover:bg-amber-500/20"
                                >
                                  <Search className="h-3 w-3" />
                                  <span>Tìm thêm Non-Steam (Epic, Minecraft...)</span>
                                </button>
                              </div>
                            ) : nonSteamSearching ? (
                              <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-amber-300">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                <span>Đang tìm mục Non-Steam...</span>
                              </div>
                            ) : nonSteamMatches.length > 0 ? (
                              nonSteamMatches.map(renderQuickRow)
                            ) : (
                              <div className="px-2.5 py-1.5 text-[11px] text-[#6b7280]">
                                Không thấy kết quả Non-Steam phù hợp.
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Right Section: Active Sync Indicator, Split Add Game, Coin/Shop Pill, Notifications, Auth */}
        <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
            {!isCommunity && !isPower && <>
          {/* Sync indicator — only shown while actively syncing */}
          {isSyncingMedia && (
            <button
              type="button"
              onClick={() => onOpenSyncModal('library')}
              className="flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/20 px-2.5 py-1.5 text-xs font-bold text-emerald-300 animate-pulse transition-all shadow-sm shrink-0 whitespace-nowrap"
              title="Đang đồng bộ — nhấn để mở Trung tâm Đồng bộ"
            >
              <Loader2 className="h-3.5 w-3.5 text-emerald-400 animate-spin" />
              <span className="hidden min-[1500px]:inline">Đang đồng bộ...</span>
            </button>
          )}

          {/* Split Primary Action Button: + Thêm game | ▾ */}
          <div className="relative shrink-0" ref={addMenuRef}>
            <div className="flex items-center rounded-lg bg-gradient-to-r from-amd-red to-[#e02424] shadow-md shadow-amd-red/25">
              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen(false);
                  onOpenAddGameModal();
                }}
                className="flex items-center gap-1 rounded-l-lg px-2.5 lg:px-3 py-1.5 text-xs font-bold text-white transition-all hover:brightness-110 active:scale-95 whitespace-nowrap"
                title="Thêm trò chơi mới thủ công"
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden min-[1140px]:inline">Thêm game</span>
              </button>
              <span className="h-4 w-px bg-white/25" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setAddMenuOpen((v) => !v)}
                aria-label="Mở menu thêm và quét game"
                aria-expanded={addMenuOpen}
                aria-haspopup="menu"
                title="Quét game trên máy & Backup Save"
                className="flex items-center justify-center rounded-r-lg px-1.5 py-1.5 text-white transition-all hover:bg-black/15"
              >
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${addMenuOpen ? 'rotate-180' : ''}`} />
              </button>
            </div>

            {addMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-50 mt-1.5 w-56 rounded-xl border border-amd-border bg-amd-card p-1.5 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onOpenAddGameModal();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-amd-text transition hover:bg-amd-dark hover:text-white"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0 text-amd-red" />
                  <span>Thêm game thủ công</span>
                </button>
                {onScanLocalGames && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={scanningLocalGames}
                    onClick={async () => {
                      setAddMenuOpen(false);
                      await onScanLocalGames();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-amd-text transition hover:bg-amd-dark hover:text-emerald-300 disabled:opacity-50"
                  >
                    {scanningLocalGames ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400" />
                    ) : (
                      <Search className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    )}
                    <span>{scanningLocalGames ? 'Đang quét game...' : 'Quét game trên máy'}</span>
                  </button>
                )}
                {onScanAndBackupAllSaves && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={scanningAllSaves}
                    onClick={async () => {
                      setAddMenuOpen(false);
                      await onScanAndBackupAllSaves();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-amd-text transition hover:bg-amd-dark hover:text-sky-300 disabled:opacity-50"
                  >
                    {scanningAllSaves ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
                    ) : (
                      <HardDrive className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    )}
                    <span>{scanningAllSaves ? 'Đang quét save...' : 'Quét & Backup Save'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

            </>}

          {/* Compact Coin & Shop Pill */}
          <div className="relative shrink-0" ref={questsContainerRef}>
            <div className="gv-shop-pill flex items-center rounded-lg border border-amber-400/35 bg-amd-card p-0.5 shadow-sm">
              <button
                type="button"
                onClick={() => setQuestsOpen((v) => !v)}
                aria-expanded={questsOpen}
                aria-haspopup="dialog"
                className={`relative flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold transition whitespace-nowrap tabular-nums ${
                  questsOpen
                    ? 'bg-amber-500/20 text-amber-200'
                    : 'text-amber-300 hover:bg-amber-500/15 hover:text-amber-200'
                }`}
                title="Xem số xu, nhiệm vụ & mở Cửa hàng"
              >
                <Coins className="h-3.5 w-3.5 text-amber-400" />
                <span>
                  {loggedIn
                    ? shopState
                      ? `${new Intl.NumberFormat('vi-VN').format(shopState.balance)} xu`
                      : '… xu'
                    : 'Kiếm xu'}
                </span>
                <ChevronDown className={`h-3 w-3 opacity-80 transition-transform ${questsOpen ? 'rotate-180' : ''}`} />
                {hasPendingDailyQuests && (
                  <span
                    className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-amd-dark"
                    title="Còn nhiệm vụ hôm nay chưa hoàn thành"
                  />
                )}
              </button>
            </div>

            {questsOpen && (
              <CoinQuestsPopover
                loggedIn={loggedIn}
                shopState={shopState}
                shopLoading={shopLoading}
                shopError={shopError}
                referralState={referralState}
                referralLoading={referralLoading}
                onRefresh={() => {
                  void fetchShopSummary(true);
                  void fetchReferralSummary(true);
                }}
                onClose={() => setQuestsOpen(false)}
                onOpenShop={(tab) => onOpenShop?.(tab)}
                onOpenCommunityPost={() => onOpenCommunityPost?.()}
                onOpenProfile={() => onOpenProfile?.()}
                onOpenAddGame={onOpenAddGameModal}
                onOpenSync={() => onOpenSyncModal('library')}
                onSignIn={() => {
                  if (!document.querySelector('[data-navbar-sign-in]')) {
                    document.querySelector<HTMLButtonElement>('[aria-label="Menu tài khoản"]')?.click();
                  }
                  document.querySelector<HTMLButtonElement>('[data-navbar-sign-in]')?.focus();
                }}
              />
            )}
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={onOpenNotifications}
              className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-2 py-1.5 text-xs font-semibold text-amd-muted transition-all hover:border-amd-red hover:bg-amd-card-hover hover:text-white shrink-0 whitespace-nowrap"
              title="Thông báo"
              aria-label={unreadCount ? `Thông báo, ${unreadCount} chưa đọc` : 'Thông báo'}
            >
              <Bell className="h-4 w-4 text-amber-400" />
            </button>
            {unreadCount > 0 && (
              <span className="pointer-events-none absolute -right-1 -top-1 rounded-full bg-amd-red px-1 text-[10px] font-bold leading-4 text-white">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </div>

          {/* Google login / avatar */}
          <div className="shrink-0">
              <AuthBadge
                shopUid={userUid}
                ownedItems={shopState?.owned}
                onRefreshShop={fetchShopSummary}
                onOpenSettingsModal={onOpenSettingsModal}
                onOpenAdminModal={onOpenAdminModal}
                onChanged={onAuthChanged}
                onOpenProfile={onOpenProfile}
                onOpenSyncModal={onOpenSyncModal}
                onScanLocalGames={onScanLocalGames}
                scanningLocalGames={scanningLocalGames}
                onScanAndBackupAllSaves={onScanAndBackupAllSaves}
                scanningAllSaves={scanningAllSaves}
                onEnrichCovers={onEnrichCovers}
                onOpenWishlistModal={onOpenWishlistModal}
                onOpenBugAndUpdateModal={onOpenBugAndUpdateModal}
                hasUpdateBadge={hasUpdateBadge}
              />
          </div>
        </div>
      </div>

      {/* Secondary Bar: Filter Tabs, Sorter & Statistics - ONLY IN LIBRARY VIEW */}
      {isLibrary && (
        <div className="border-t border-amd-border/60 bg-amd-dark/40 backdrop-blur-sm">
          <div className="flex w-full items-center justify-between gap-4 px-3 xl:px-4 py-2 overflow-x-auto no-scrollbar animate-in fade-in duration-150 min-w-0">
            {/* Status Filter Tabs */}
            <div className="gv-library-status-tabs flex items-center gap-1 shrink-0">
              {STATUS_TABS.map((tab) => {
                const isActive = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    aria-pressed={isActive}
                    onClick={() => onStatusFilterChange(tab.id)}
                    className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all ${
                      isActive
                        ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                        : 'text-amd-muted hover:bg-amd-card hover:text-amd-text'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Right Section: Sort dropdown & Live Stats */}
            <div className="flex items-center gap-2.5 text-xs text-amd-muted shrink-0">
              {/* Active Process / Tracker Status */}
              {(() => {
                const activeGames = trackerStatus?.activeGames?.length
                  ? trackerStatus.activeGames
                  : trackerStatus?.activeGameTitle
                  ? [{ gameId: 0, title: trackerStatus.activeGameTitle }]
                  : [];
                if (activeGames.length === 0) return null;
                const primaryTitle = activeGames[0].title;
                const extraCount = activeGames.length - 1;
                const tooltip =
                  activeGames.length > 1
                    ? `Đang chơi (${activeGames.length} game): ${activeGames.map((g) => g.title).join(', ')}`
                    : `Đang chơi: ${primaryTitle}`;

                return (
                  <div
                    className="hidden xl:flex items-center gap-1.5 border-r border-amd-border pr-3 shrink-0 whitespace-nowrap font-medium text-emerald-400"
                    title={tooltip}
                  >
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
                    </span>
                    <span className="truncate max-w-[120px] 2xl:max-w-[180px]">
                      Đang chơi:{' '}
                      <strong className="text-white font-semibold">
                        {primaryTitle}
                      </strong>
                    </span>
                    {extraCount > 0 && (
                      <span className="rounded-full bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 text-[10px] font-bold leading-none text-emerald-300">
                        +{extraCount}
                      </span>
                    )}
                    {onQuickInviteActiveGame && (
                      <button
                        type="button"
                        onClick={onQuickInviteActiveGame}
                        className="ml-1 inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300 transition hover:bg-sky-500/25 hover:text-white"
                        title={`Mời bạn bè hoặc cả nhóm cùng chơi ${primaryTitle}`}
                      >
                        Mời chơi
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* View Mode Switcher: Grid vs Timeline Tree */}
              {onLibraryLayoutChange && (
                <div className="flex items-center rounded-lg border border-amd-border bg-amd-card p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onLibraryLayoutChange('grid')}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all shrink-0 whitespace-nowrap ${
                      libraryLayout === 'grid'
                        ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                        : 'text-amd-muted hover:bg-[#202433] hover:text-amd-text'
                    }`}
                    title="Chế độ xem dạng thẻ / danh mục"
                  >
                    <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                    <span className="hidden xl:inline whitespace-nowrap">Dạng thẻ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onLibraryLayoutChange('timeline')}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-all shrink-0 whitespace-nowrap ${
                      libraryLayout === 'timeline'
                        ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                        : 'text-amd-muted hover:bg-[#202433] hover:text-amd-text'
                    }`}
                    title="Chế độ xem dòng thời gian theo từng tháng/năm"
                  >
                    <GitCommitVertical className="h-3.5 w-3.5 shrink-0" />
                    <span className="hidden xl:inline whitespace-nowrap">Dòng thời gian</span>
                  </button>
                </div>
              )}

              {/* Sorter */}
              <div className="flex items-center gap-2 shrink-0">
                <SlidersHorizontal className="h-3.5 w-3.5 text-amd-muted shrink-0" />
                <div className="relative shrink-0">
                  <select
                    value={sortBy}
                    onChange={(e) => onSortChange(e.target.value)}
                    className="cursor-pointer appearance-none rounded-md border border-amd-border bg-amd-card py-1 pl-2.5 pr-7 text-xs text-amd-text outline-none transition-colors hover:border-amd-red focus:border-amd-red shrink-0 whitespace-nowrap"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id} className="bg-amd-card text-amd-text">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-amd-muted"
                  />
                </div>
              </div>

              {/* Library Stats */}
              <div className="hidden lg:flex items-center gap-3 pl-2.5 font-medium shrink-0 whitespace-nowrap border-l border-amd-border/60">
                <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap" title={`Tổng số trò chơi: ${totalGames} game`}>
                  <Library className="h-3.5 w-3.5 text-amd-muted shrink-0" />
                  <span className="text-amd-text font-bold">{totalGames}</span>
                  <span className="hidden xl:inline text-amd-muted">game</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap" title={`Tổng thời gian chơi tích lũy: ${totalHours} giờ`}>
                  <Clock className="h-3.5 w-3.5 text-amd-red shrink-0" />
                  <span className="text-amd-text font-bold">{totalHours}</span>
                  <span className="hidden xl:inline text-amd-muted">giờ</span>
                  <span className="xl:hidden text-amd-muted">h</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap" title={`Số game đã phá đảo: ${completedGamesCount} game`}>
                  <Trophy className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="text-amd-text font-bold">{completedGamesCount}</span>
                  <span className="hidden xl:inline text-amd-muted">phá đảo</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
