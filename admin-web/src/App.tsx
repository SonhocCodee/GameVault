import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UserGrowth } from './components/UserGrowth';
import {
  ShieldCheck,
  Search,
  RefreshCw,
  LogOut,
  Plus,
  Activity,
  CloudUpload,
  DatabaseZap,
  Globe,
  AlertCircle,
  CheckCircle2,
  X,
  Loader2,
  Layers,
  Bug,
  Users,
  Server,
  Smile,
  ShieldAlert,
  Radio,
  Zap,
  CalendarDays,
} from 'lucide-react';
import {
  type AdminCoverItem,
  type AdminStats,
  type AdminSummary,
  type AdminUserInfo,
  type CommunityNowPlayingSnapshot,
  type CoverFilter,
  type HealthCheckItem,
  type NowPlayingWsStatus,
  cleanupLegacyWebStorage,
  batchIngestCovers,
  deleteAdminCover,
  discoverGamesFromDb,
  fetchAdminCovers,
  fetchNowPlaying,
  getAdminMe,
  healthCheckCovers,
  logoutAdminSession,
  subscribeAdminNowPlaying,
  syncAllCovers,
  updateAdminCover,
} from './api.ts';
import { LoginView } from './components/LoginView.tsx';
import { CoverEditorPanel } from './components/CoverEditorPanel.tsx';
import { BugReportsPanel } from './components/BugReportsPanel.tsx';
import { UsersPanel, type AdminUsersCache } from './components/UsersPanel.tsx';
import { NowPlayingPanel } from './components/NowPlayingPanel.tsx';
import { NoticePanel } from './components/NoticePanel.tsx';
import { TelegramPanel } from './components/TelegramPanel.tsx';
import { Bell } from 'lucide-react';
import { CommentStickerPacksPanel } from './components/CommentStickerPacksPanel.tsx';
import { ModerationPanel } from './components/ModerationPanel.tsx';
import { PowerPricingPanel } from './components/PowerPricingPanel.tsx';

const ReleaseCalendarPanel = React.lazy(() => import('./components/ReleaseCalendarPanel.tsx'));
const ServerStatusPanel = React.lazy(async () => ({
  default: (await import('./components/ServerStatusPanel.tsx')).ServerStatusPanel,
}));

const ADMIN_TABS = [
  { id: 'covers', label: 'Ảnh bìa', Icon: Layers, active: 'bg-amber-500 text-black' },
  { id: 'releases', label: 'Lịch phát hành', Icon: CalendarDays, active: 'bg-amber-500 text-black' },
  { id: 'users', label: 'Người dùng', Icon: Users, active: 'bg-sky-500 text-[#071622]' },
  { id: 'now-playing', label: 'Đang chơi', Icon: Radio, active: 'bg-emerald-500 text-black' },
  { id: 'bugs', label: 'Báo lỗi (Bugs)', Icon: Bug, active: 'bg-rose-400 text-black' },
  { id: 'moderation', label: 'Kiểm duyệt', Icon: ShieldAlert, active: 'bg-rose-400 text-black' },
  { id: 'stickers', label: 'Icon bình luận', Icon: Smile, active: 'bg-violet-400 text-black' },
  { id: 'power', label: 'Giá điện & Màn hình', Icon: Zap, active: 'bg-amber-400 text-black' },
  { id: 'status', label: 'Trạng thái Server', Icon: Server, active: 'bg-emerald-500 text-black' },
  { id: 'notice', label: 'Thông báo', Icon: Bell, active: 'bg-amber-400 text-black' },
  { id: 'telegram', label: 'Telegram', Icon: Bell, active: 'bg-sky-400 text-black' },
] as const;

type AdminTab = typeof ADMIN_TABS[number]['id'];

function readInitialAdminTab(): AdminTab {
  if (typeof window === 'undefined') return 'covers';
  const searchTab = new URLSearchParams(window.location.search).get('tab');
  const hashTab = new URLSearchParams((window.location.hash || '').replace(/^#/, '')).get('tab');
  const raw = (searchTab || hashTab || '').toLowerCase();
  return ADMIN_TABS.find(({ id }) => id === raw)?.id ?? 'covers';
}

export default function App() {
  const [user, setUser] = useState<AdminUserInfo | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const [covers, setCovers] = useState<AdminCoverItem[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [usersCount, setUsersCount] = useState<number>();
  const [summary, setSummary] = useState<AdminSummary>();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [query, setQuery] = useState<string>('');
  const [filter, setFilter] = useState<CoverFilter>('missing');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [healthMap, setHealthMap] = useState<Record<string, HealthCheckItem>>({});

  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [adminTab, setAdminTab] = useState<AdminTab>(() => readInitialAdminTab());
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('tab') === adminTab || (!url.searchParams.has('tab') && adminTab === 'covers' && !url.hash)) return;
    url.searchParams.set('tab', adminTab);
    window.history.replaceState(window.history.state, '', url);
  }, [adminTab]);
  const [nowPlaying, setNowPlaying] = useState<CommunityNowPlayingSnapshot>({
    type: 'now-playing',
    players: [],
    totalPlayers: 0,
    totalGames: 0,
  });
  const [nowPlayingWsStatus, setNowPlayingWsStatus] = useState<NowPlayingWsStatus>('connecting');
  const [nowPlayingLoading, setNowPlayingLoading] = useState<boolean>(false);

  const nowPlayingByUid = useMemo(
    () => new Map(nowPlaying.players.map((p) => [p.uid, p])),
    [nowPlaying.players],
  );

  const refreshNowPlaying = useCallback(async () => {
    setNowPlayingLoading(true);
    try {
      const snap = await fetchNowPlaying();
      if (snap && Array.isArray(snap.players)) {
        setNowPlaying(snap);
      }
    } catch {
      // ignore transient errors
    } finally {
      setNowPlayingLoading(false);
    }
  }, []);

  // Add new game modal
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [newKey, setNewKey] = useState<string>('');
  const [newTitle, setNewTitle] = useState<string>('');
  const [newSteamId, setNewSteamId] = useState<string>('');

  const [catalogOpened, setCatalogOpened] = useState(false);
  const [coverOffset, setCoverOffset] = useState(0);
  const [sourceFilter, setSourceFilter] = useState<Exclude<CoverFilter, 'broken'>>('missing');
  const [draft, setDraft] = useState('');

  const coverRequest = useRef(0);
  const loadCovers = useCallback(
    async (qText: string, activeFilter: CoverFilter, withStats = false, start = 0) => {
      const ticket = ++coverRequest.current;
      setLoading(true);
      try {
        const apiFilter = activeFilter === 'broken' ? sourceFilter : activeFilter;
        const res = await fetchAdminCovers({
          query: qText.trim(),
          filter: apiFilter,
          stats: withStats,
          limit: 20,
          offset: start,
        });
        if (ticket !== coverRequest.current) return;
        setCatalogOpened(true);
        setSourceFilter(apiFilter);
        setCoverOffset(start);
        setCovers(res.covers || []);
        setTotal(res.total || 0);
        if (res.stats) {
          setStats(res.stats);
          setUsersCount(res.stats.usersCount);
        }
      } catch (err: any) {
        if (ticket === coverRequest.current) {
          setBannerMsg({ type: 'err', text: err?.message || 'Không tải được danh sách game' });
        }
      } finally {
        if (ticket === coverRequest.current) setLoading(false);
      }
    },
    [sourceFilter]
  );

  const usersCache = useRef<AdminUsersCache | null>(null);
  const initialCovers = useRef(false);
  const needGrowth = adminTab === 'covers' || adminTab === 'users';
  const needPlayers = adminTab === 'users' || adminTab === 'now-playing';
  const verifying = useRef<number>(0);
  const verifySession = useCallback(async () => {
    const ticket = ++verifying.current;
    initialCovers.current = false;
    setUsersCount(undefined);
    setCatalogOpened(false);
    setTotal(0);
    setCoverOffset(0);
    setQuery('');
    setDraft('');
    setFilter('missing');
    setSourceFilter('missing');
    setHealthMap({});
    setLoading(false);
    usersCache.current = null;
    ++coverRequest.current;
    setStats(null);
    setSummary(undefined);
    setCovers([]);
    setSelectedKey(null);
    setUser(null);
    setAuthChecking(true);
    setAuthError(null);
    try {
      const me = await getAdminMe(true);
      if (verifying.current !== ticket) return;
      setUser(me.user);
      setUsersCount(me.usersCount);
      setSummary(me);
      setAuthChecking(false);
      setNowPlaying({ type: 'now-playing', players: [], totalPlayers: 0, totalGames: 0 });
    } catch (err: any) {
      if (verifying.current !== ticket) return;
      const status = Number(err?.status || 0);
      if (status === 401) {
        setAuthError(null);
      } else if (status === 403) {
        setAuthError('Tài khoản hiện tại không có quyền Admin.');
      } else {
        setAuthError(err?.message || 'Không kiểm tra được phiên Admin. Vui lòng thử lại.');
      }
      setUser(null);
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!user || adminTab !== 'covers' || initialCovers.current) return;
    initialCovers.current = true;
    void loadCovers('', 'missing');
  }, [user, adminTab, loadCovers]);

  useEffect(() => {
    if (!user || !needGrowth || summary?.today) return;
    let current = true;
    void getAdminMe().then(me => {
      if (!current || me.user.uid !== user.uid) return;
      setSummary(me);
      setUsersCount(me.usersCount);
    }).catch(() => {});
    return () => { current = false; };
  }, [user, needGrowth, summary?.today]);

  const handleSignOut = useCallback(async () => {
    ++verifying.current;
    await logoutAdminSession();
    setUser(null);
    setSummary(undefined);
    setStats(null);
    setCovers([]);
    setSelectedKey(null);
    setUsersCount(undefined);
    setAuthError(null);
    setAuthChecking(false);
  }, []);

  useEffect(() => {
    cleanupLegacyWebStorage();
    void verifySession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Sessions live in HttpOnly cookies, so listen for cross-tab auth sync instead of storage keys.
    const syncSession = () => {
      void verifySession();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        syncSession();
      }
    };
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('gv_auth_sync');
        channel.onmessage = () => syncSession();
      }
    } catch {
      channel = null;
    }
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      try {
        channel?.close();
      } catch {
        // ignore close errors
      }
    };
  }, [verifySession]);

  useEffect(() => {
    if (!user || !needPlayers) return;
    void refreshNowPlaying();
    return subscribeAdminNowPlaying(
      (snap) => setNowPlaying(snap),
      (status) => setNowPlayingWsStatus(status),
    );
  }, [user, refreshNowPlaying, needPlayers]);

  const handleFilterChange = (next: CoverFilter) => {
    setSelectedKey(null);
    setFilter(next);
    if (next === 'broken') return;
    setQuery(draft.trim());
    void loadCovers(draft, next);
  };

  const handleDiscover = async () => {
    setBusyAction('discover');
    try {
      const res = await discoverGamesFromDb();
      const mergedNote =
        res.merged && (res.merged.coversMerged > 0 || res.merged.libraryMerged > 0 || res.merged.sessionsMerged > 0)
          ? ` • Đã gộp ${res.merged.coversMerged} bản trùng catalog, ${res.merged.libraryMerged} library, ${res.merged.sessionsMerged} session`
          : '';
      setBannerMsg({
        type: 'ok',
        text: `🔍 Đã quét toàn DB server: thêm ${res.discovered} game mới vào Master Catalog (Tổng: ${res.totalCovers})${mergedNote}.`,
      });
      await loadCovers(query, filter);
    } catch (err: any) {
      setBannerMsg({ type: 'err', text: err?.message || 'Lỗi quét DB' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleHealthScan = async () => {
    if (covers.length === 0) return;
    setBusyAction('health');
    try {
      const keys = covers.map((c) => c.game_key);
      const nextMap: Record<string, HealthCheckItem> = { ...healthMap };
      let checkedTotal = 0;
      let brokenCount = 0;
      let missingCount = 0;

      // Chunk by 15 games per request to respect Cloudflare Worker's 50-subrequest limit
      for (let i = 0; i < keys.length; i += 15) {
        const res = await healthCheckCovers({ gameKeys: keys.slice(i, i + 15) });
        checkedTotal += res.checked;
        for (const item of res.results) {
          nextMap[item.gameKey] = item;
          if (item.overall === 'broken') brokenCount++;
          if (item.overall === 'missing') missingCount++;
        }
      }
      setHealthMap(nextMap);
      setBannerMsg({
        type: brokenCount > 0 ? 'err' : 'ok',
        text: `🩺 Đã kiểm tra ${checkedTotal} game: ${brokenCount} game lỗi ảnh (404/Dead), ${missingCount} game thiếu ảnh.`,
      });
    } catch (err: any) {
      setBannerMsg({ type: 'err', text: err?.message || 'Lỗi Health Scan' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleBatchIngest = async () => {
    setBusyAction('ingest');
    let totalProcessed = 0;
    let totalFixed = 0;
    let totalFailed = 0;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const callIngestWithRetry = async (params: Parameters<typeof batchIngestCovers>[0]) => {
      const delays = [800, 1600];
      let lastErr: any;
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          return await batchIngestCovers(params);
        } catch (err: any) {
          lastErr = err;
          const status = err?.status;
          if ((status === 503 || status === 502 || status === 429) && attempt < delays.length) {
            await sleep(delays[attempt]);
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    };

    try {
      const brokenKeys =
        filter === 'broken'
          ? visibleCovers
              .filter((c) => {
                const h = healthMap[c.game_key];
                return h && (h.overall === 'broken' || h.overall === 'missing');
              })
              .map((c) => c.game_key)
          : [];

      if (filter === 'broken' && !brokenKeys.length) return;
      if (brokenKeys.length > 0) {
        for (let i = 0; i < brokenKeys.length; i++) {
          try {
            const res = await callIngestWithRetry({
              gameKeys: [brokenKeys[i]],
              forceRefresh: true,
            });
            totalProcessed += res.processed;
            totalFixed += res.fixed;
            totalFailed += res.failed;
          } catch {
            totalProcessed += 1;
            totalFailed += 1;
          }
          setBannerMsg({
            type: 'ok',
            text: `☁️ Đang tự sửa ảnh lỗi (Steam → IGDB)... Đã quét ${totalProcessed}/${brokenKeys.length} game, sửa được ${totalFixed} game...`,
          });
          if (i + 1 < brokenKeys.length) {
            await sleep(150);
          }
        }
      } else {
        let afterKey: string | undefined;
        for (let round = 0; round < 60; round++) {
          const res = await callIngestWithRetry({ limit: 1, afterKey });
          totalProcessed += res.processed;
          totalFixed += res.fixed;
          totalFailed += res.failed;
          setBannerMsg({
            type: 'ok',
            text: `☁️ Đang Auto-Ingest (Steam → IGDB)... Đã quét ${totalProcessed} game, lưu Cloud được ${totalFixed} game...`,
          });
          if (!res.hasMore || !res.nextAfterKey || res.processed === 0) break;
          afterKey = res.nextAfterKey;
          await sleep(150);
        }
      }

      setBannerMsg({
        type: totalFixed > 0 || totalFailed === 0 ? 'ok' : 'err',
        text: `☁️ Auto-Ingest xong (${totalProcessed} game đã kiểm tra): sửa/lưu bền vững ${totalFixed} game lên Cloud${
          totalFailed > 0 ? `, ${totalFailed} game không tìm thấy ảnh trên Steam/IGDB` : ''
        }.`,
      });
      await loadCovers(query, filter);
    } catch (err: any) {
      if (totalFixed > 0) {
        await loadCovers(query, filter).catch(() => {});
      }
      setBannerMsg({
        type: 'err',
        text:
          totalProcessed > 0
            ? `Lỗi tạm thời (${err?.message || 'HTTP 503'}) sau khi quét ${totalProcessed} game (đã lưu ${totalFixed} game lên Cloud). Bạn có thể bấm Auto-Ingest lại để chạy tiếp.`
            : err?.message || 'Lỗi Auto-Ingest',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncAll = async () => {
    setBusyAction('syncall');
    try {
      const res = await syncAllCovers();
      const mergedNote =
        res.merged && (res.merged.coversMerged > 0 || res.merged.libraryMerged > 0 || res.merged.sessionsMerged > 0)
          ? ` • Đã gộp ${res.merged.coversMerged} bản trùng catalog, ${res.merged.libraryMerged} library, ${res.merged.sessionsMerged} session`
          : '';
      setBannerMsg({
        type: 'ok',
        text: `🔄 Đã đồng bộ ${res.gamesSynced} Master Covers sang toàn bộ server (${res.syncStats.userLibraryUpdated} library, ${res.syncStats.ratingsUpdated} reviews, ${res.syncStats.picksUpdated + res.syncStats.votesUpdated} picks/votes)${mergedNote}.`,
      });
      await loadCovers(query, filter);
    } catch (err: any) {
      setBannerMsg({ type: 'err', text: err?.message || 'Lỗi đồng bộ toàn server' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (gameKey: string) => {
    if (!window.confirm(`Xóa "${gameKey}" khỏi Master Catalog & Server (bao gồm Community, thư viện đồng bộ) và chặn tự động tạo lại?`)) return;
    try {
      await deleteAdminCover(gameKey);
      if (selectedKey === gameKey) setSelectedKey(null);
      setBannerMsg({ type: 'ok', text: `🗑️ Đã xóa "${gameKey}" khỏi toàn Server và thêm vào danh sách chặn.` });
      await loadCovers(query, filter);
    } catch (err: any) {
      setBannerMsg({ type: 'err', text: err?.message || 'Lỗi xóa game' });
    }
  };

  const handleAddGame = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKey.trim()) return;
    setBusyAction('add');
    try {
      const cleanKey = newKey.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '_');
      const res = await updateAdminCover(cleanKey, {
        title: newTitle.trim() || cleanKey,
        steamId: newSteamId.trim() ? Number(newSteamId.trim()) : null,
      });
      setShowAddModal(false);
      setNewKey('');
      setNewTitle('');
      setNewSteamId('');
      setSelectedKey(res.cover.game_key);
      setBannerMsg({ type: 'ok', text: `➕ Đã tạo "${res.cover.title}".` });
      await loadCovers(query, filter);
    } catch (err: any) {
      setBannerMsg({ type: 'err', text: err?.message || 'Lỗi tạo game mới' });
    } finally {
      setBusyAction(null);
    }
  };

  const visibleCovers = useMemo(() => {
    if (filter !== 'broken') return covers;
    return covers.filter((c) => {
      const h = healthMap[c.game_key];
      return h && (h.overall === 'broken' || h.overall === 'missing');
    });
  }, [covers, filter, healthMap]);

  const selectedCover = useMemo(
    () => covers.find((c) => c.game_key === selectedKey) || null,
    [covers, selectedKey]
  );

  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0b0d13] text-[#8e95a5] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
        <span className="text-sm">Đang kiểm tra phiên Admin...</span>
      </div>
    );
  }

  if (!user) {
    return <LoginView initialError={authError} onLoggedIn={verifySession} />;
  }

  return (
    <div className="min-h-screen bg-[#0b0d13] text-[#f1f3f7] flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[#262b3d] bg-[#10131d]/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-4 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[#262b3d] pb-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-400">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              </span>
              <h1 className="truncate text-sm font-bold text-white sm:text-base">GameVault Web Admin</h1>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="hidden max-w-52 text-right sm:block">
                <div className="truncate text-xs font-semibold text-white">{user.displayName || 'Admin'}</div>
                <div className="truncate text-[11px] text-[#a5adc2]">{user.email}</div>
              </div>
              <a href="/dashboard?tab=profile" className="hidden h-8 shrink-0 items-center whitespace-nowrap rounded-lg border border-[#363d53] px-2.5 text-xs font-semibold text-[#c6cde0] hover:bg-[#202436] hover:text-white md:inline-flex">
                Hồ sơ
              </a>
              <a href="/" className="hidden h-8 shrink-0 items-center whitespace-nowrap rounded-lg border border-[#363d53] px-2.5 text-xs font-semibold text-[#c6cde0] hover:bg-[#202436] hover:text-white md:inline-flex">
                Trang chủ
              </a>
              {adminTab === 'covers' && (
                <button type="button" onClick={() => loadCovers(query, filter, false, coverOffset)} disabled={loading || !catalogOpened} aria-label="Làm mới danh sách ảnh bìa" title="Làm mới danh sách ảnh bìa" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#363d53] text-[#c6cde0] hover:bg-[#202436] hover:text-white disabled:opacity-60">
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
              )}
              <button type="button" aria-label="Đăng xuất" title="Đăng xuất" onClick={() => { void handleSignOut(); }} className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#363d53] px-2.5 text-xs font-semibold text-[#c6cde0] hover:border-red-500/40 hover:text-red-300">
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Đăng xuất</span>
              </button>
            </div>
          </div>

          <nav aria-label="Điều hướng quản trị" className="overflow-x-auto py-2 [scrollbar-width:thin]">
            <div className="flex w-max items-center gap-1 px-0.5">
              {ADMIN_TABS.map(({ id, label, Icon, active }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={adminTab === id}
                  onClick={() => setAdminTab(id)}
                  className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-amber-300 ${
                    adminTab === id ? active : 'text-[#adb4c6] hover:bg-[#202436] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {label}{id === 'users' && usersCount != null ? ` (${usersCount})` : ''}
                  {id === 'now-playing' && needPlayers && nowPlaying.totalPlayers > 0 && (
                    <span className={`rounded-full px-1.5 tabular-nums ${adminTab === id ? 'bg-black/15' : 'bg-emerald-500/15 text-emerald-300'}`}>
                      {nowPlaying.totalPlayers}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 space-y-5">
        {(adminTab === 'covers' || adminTab === 'users') && summary?.today && <UserGrowth summary={summary} />}
        {adminTab === 'notice' ? (
          <NoticePanel />
        ) : adminTab === 'telegram' ? (
          <TelegramPanel />
        ) : adminTab === 'bugs' ? (
          <BugReportsPanel />
        ) : adminTab === 'releases' ? (
          <React.Suspense fallback={<p role="status" className="text-sm text-[#a5adc2]">Đang mở lịch phát hành…</p>}>
            <ReleaseCalendarPanel />
          </React.Suspense>
        ) : adminTab === 'moderation' ? (
          <ModerationPanel />
        ) : adminTab === 'now-playing' ? (
          <NowPlayingPanel
            snapshot={nowPlaying}
            wsStatus={nowPlayingWsStatus}
            loading={nowPlayingLoading}
            onRefresh={() => void refreshNowPlaying()}
          />
        ) : adminTab === 'users' ? (
          <UsersPanel nowPlayingByUid={nowPlayingByUid} cache={usersCache} />
        ) : adminTab === 'stickers' ? (
          <CommentStickerPacksPanel />
        ) : adminTab === 'power' ? (
          <PowerPricingPanel />
        ) : adminTab === 'status' ? (
          <React.Suspense fallback={<p role="status" className="text-sm text-[#a5adc2]">Đang mở trạng thái server…</p>}>
            <ServerStatusPanel />
          </React.Suspense>
        ) : (
        <>
        {/* Overview Stats */}
        {stats && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <button
              type="button"
              onClick={() => setAdminTab('users')}
              className="text-left rounded-xl border border-indigo-500/25 bg-indigo-500/5 hover:bg-indigo-500/10 transition p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] text-indigo-300/80">Người dùng</div>
                {(stats.onlineUsersCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    {stats.onlineUsersCount} online
                  </span>
                )}
              </div>
              <div className="text-xl font-bold text-indigo-300 mt-0.5">{stats.usersCount}</div>
              <div className="text-[10px] text-indigo-300/60">bấm để xem danh sách</div>
            </button>
            <div className="rounded-xl border border-[#262b3d] bg-[#121520] p-3.5">
              <div className="text-[11px] text-[#8e95a5]">Master Catalog</div>
              <div className="text-xl font-bold text-white mt-0.5">{stats.totalCovers}</div>
              <div className="text-[10px] text-[#6f778c]">game đã đăng ký</div>
            </div>
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3.5">
              <div className="text-[11px] text-emerald-300/80">Lưu Cloud (/api/images)</div>
              <div className="text-xl font-bold text-emerald-400 mt-0.5">{stats.cloudCovers}</div>
              <div className="text-[10px] text-emerald-300/60">đủ Poster & Banner</div>
            </div>
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3.5">
              <div className="text-[11px] text-amber-300/80">Thiếu Poster/Banner</div>
              <div className="text-xl font-bold text-amber-400 mt-0.5">{stats.missingCovers}</div>
              <div className="text-[10px] text-amber-300/60">cần bổ sung</div>
            </div>
            <div className="rounded-xl border border-sky-500/20 bg-sky-500/5 p-3.5">
              <div className="text-[11px] text-sky-300/80">Link ngoài chưa Cache</div>
              <div className="text-xl font-bold text-sky-400 mt-0.5">{stats.externalCovers}</div>
              <div className="text-[10px] text-sky-300/60">nên Auto-Ingest</div>
            </div>
            <div className="col-span-2 sm:col-span-1 rounded-xl border border-[#262b3d] bg-[#121520] p-3.5">
              <div className="text-[11px] text-[#8e95a5]">Dữ liệu Server</div>
              <div className="text-xl font-bold text-white mt-0.5">{stats.libraryGamesCount}</div>
              <div className="text-[10px] text-[#6f778c]">
                library • {stats.reviewsCount} reviews • {stats.storedImagesCount} ảnh
              </div>
            </div>
          </div>
        )}

        {/* Alert Banner */}
        {bannerMsg && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
              bannerMsg.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/30 bg-red-500/10 text-red-300'
            }`}
          >
            <div className="flex items-center gap-2">
              {bannerMsg.type === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{bannerMsg.text}</span>
            </div>
            <button onClick={() => setBannerMsg(null)} className="hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Action Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl border border-[#262b3d] bg-[#121520] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['missing', 'Thiếu ảnh'],
                ['all', 'Tất cả'],
                ['external', 'Link ngoài'],
                ['cloud', 'Đã lưu Cloud'],
                ['broken', 'Lỗi (Health Scan)'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                disabled={loading || (key === 'broken' && !covers.some(c => healthMap[c.game_key]))}
                onClick={() => handleFilterChange(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  catalogOpened && filter === key
                    ? 'bg-amber-500 text-black'
                    : 'bg-[#181c2b] text-[#a5adc2] hover:bg-[#22273a] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={loading}
              className="rounded-lg border border-[#363d53] px-3 py-2 text-xs text-sky-300"
              onClick={() => void loadCovers(query, filter, true, coverOffset)}>
              Tải thống kê
            </button>
            <button
              onClick={handleDiscover}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 rounded-lg border border-[#262b3d] bg-[#181c2b] hover:bg-[#22273a] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              title="Tìm game từ bảng user_library, ratings, picks chưa có trong game_covers"
            >
              {busyAction === 'discover' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DatabaseZap className="h-3.5 w-3.5 text-purple-400" />}
              <span>Quét từ Server DB</span>
            </button>

            <button
              onClick={handleHealthScan}
              disabled={busyAction !== null || covers.length === 0}
              className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 disabled:opacity-50"
              title="Kiểm tra 404 / ảnh lỗi của tối đa 60 game đang hiển thị"
            >
              {busyAction === 'health' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5" />}
              <span>Check ảnh lỗi</span>
            </button>

            <button
              onClick={handleBatchIngest}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 disabled:opacity-50"
              title="Tải hàng loạt ảnh link ngoài / Steam CDN về lưu vĩnh viễn trên Cloud"
            >
              {busyAction === 'ingest' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudUpload className="h-3.5 w-3.5" />}
              <span>Auto-Ingest</span>
            </button>

            <button
              onClick={handleSyncAll}
              disabled={busyAction !== null}
              className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-300 disabled:opacity-50"
              title="Ép đồng bộ toàn bộ Master Catalog sang mọi user_library, ratings, picks"
            >
              {busyAction === 'syncall' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" />}
              <span>Sync Toàn Server</span>
            </button>

            <button
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-xs font-bold text-black"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Thêm Game</span>
            </button>
          </div>
        </div>

        {/* Main Split Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Catalog */}
          <div className="lg:col-span-7 rounded-2xl border border-[#262b3d] bg-[#121520] overflow-hidden">
            <div className="flex items-center gap-3 border-b border-[#262b3d] bg-[#161a26] p-3.5">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8e95a5]" />
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleFilterChange('all');
                  }}
                  placeholder="Nhập tên, mã game hoặc Steam ID rồi nhấn Enter"
                  className="w-full rounded-xl border border-[#262b3d] bg-[#0b0d13] pl-9 pr-3 py-2 text-xs text-white placeholder-[#6f778c] outline-none focus:border-amber-400"
                />
              </div>
              <span className="text-xs text-[#8e95a5] whitespace-nowrap">
                {catalogOpened && <>{coverOffset + (covers.length ? 1 : 0)}–{coverOffset + covers.length} / {total}</>}
              </span>
            </div>

            <div className="max-h-[68vh] overflow-y-auto p-3 space-y-2">
              {loading && covers.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-[#8e95a5] gap-2">
                  <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
                  <span className="text-xs">Đang tải danh sách game...</span>
                </div>
              ) : !catalogOpened ? (
                <div className="py-12 text-center text-sm text-[#adb4c6]">
                  <button className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-black"
                    onClick={() => handleFilterChange('missing')}>Xem game thiếu ảnh</button>
                  <p className="mt-3">Chọn game để xem ảnh. Dùng “Check ảnh lỗi” để kiểm tra liên kết trên trang đang mở.</p>
                </div>
              ) : visibleCovers.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-[#8e95a5] gap-2 text-center">
                  <Globe className="h-8 w-8 text-[#2a3044]" />
                  <span className="text-xs font-semibold text-white">Không có game nào khớp</span>
                  <span className="text-[11px] text-[#6f778c]">
                    Thử bấm "Quét từ Server DB" hoặc đổi bộ lọc.
                  </span>
                </div>
              ) : (
                visibleCovers.map((item) => {
                  const isSelected = selectedKey === item.game_key;
                  const h = healthMap[item.game_key];
                  const isCloudPoster = Boolean(item.cover_url?.startsWith('/api/images/'));
                  const isCloudBanner = Boolean(item.banner_url?.startsWith('/api/images/'));

                  return (
                    <div
                      key={item.game_key}
                      onClick={() => setSelectedKey(item.game_key)}
                      className={`flex items-center gap-3 rounded-xl border p-2.5 cursor-pointer transition ${
                        isSelected
                          ? 'border-amber-400/80 bg-amber-500/10'
                          : 'border-[#262b3d] bg-[#161a26] hover:border-[#3c4460]'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-bold text-white">
                            {item.title || item.game_key}
                          </span>
                          {item.steam_id && (
                            <span className="rounded bg-sky-500/10 border border-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300">
                              Steam {item.steam_id}
                            </span>
                          )}
                          {h && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border ${
                                h.overall === 'healthy'
                                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                                  : h.overall === 'external'
                                    ? 'bg-sky-500/10 text-sky-300 border-sky-500/25'
                                    : 'bg-red-500/10 text-red-400 border-red-500/25'
                              }`}
                            >
                              {h.overall === 'healthy'
                                ? 'OK'
                                : h.overall === 'external'
                                  ? 'Link ngoài'
                                  : h.overall === 'missing'
                                    ? 'Thiếu ảnh'
                                    : 'Ảnh lỗi!'}
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[#8e95a5]">
                          <code className="rounded bg-[#0b0d13] px-1.5 py-0.5 text-[#b5bdd2]">
                            {item.game_key}
                          </code>
                          <span className={isCloudPoster ? 'text-emerald-400' : item.cover_url ? 'text-sky-300' : 'text-amber-400'}>
                            Poster: {isCloudPoster ? 'Cloud ✓' : item.cover_url ? 'External' : 'Thiếu'}
                          </span>
                          <span>•</span>
                          <span className={isCloudBanner ? 'text-emerald-400' : item.banner_url ? 'text-sky-300' : 'text-amber-400'}>
                            Banner: {isCloudBanner ? 'Cloud ✓' : item.banner_url ? 'External' : 'Thiếu'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            {total > 20 && <div className="flex justify-end gap-5 border-t border-[#262b3d] p-3 text-xs text-sky-300">
              {[-20, 20].map(step => <button key={step} className="disabled:opacity-40"
                disabled={loading || coverOffset + step < 0 || coverOffset + step >= total}
                onClick={() => {
                  setSelectedKey(null);
                  setFilter(sourceFilter);
                  void loadCovers(query, sourceFilter, false, coverOffset + step);
                }}>{step < 0 ? 'Trang trước' : 'Trang sau'}</button>)}
            </div>}
          </div>

          {/* Right Column: Sticky Editor */}
          <div className="lg:col-span-5 lg:sticky lg:top-20">
            <CoverEditorPanel
              cover={selectedCover}
              health={selectedCover ? healthMap[selectedCover.game_key] : undefined}
              onUpdated={(updated, msg) => {
                setBannerMsg({ type: 'ok', text: msg });
                setCovers((prev) =>
                  prev.map((c) => (c.game_key === updated.game_key ? updated : c))
                );
                loadCovers(query, filter);
              }}
              onDeleted={handleDelete}
              onHealthChecked={(item) =>
                setHealthMap((prev) => ({ ...prev, [item.gameKey]: item }))
              }
              onError={(msg) => setBannerMsg({ type: 'err', text: msg })}
            />
          </div>
        </div>
        </>
        )}
      </main>

      {/* Add New Game Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#262b3d] bg-[#131620] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus className="h-4 w-4 text-amber-400" />
                <span>Thêm Game vào Master Catalog</span>
              </h3>
              <button onClick={() => setShowAddModal(false)} className="text-[#8e95a5] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAddGame} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#8e95a5] mb-1">
                  Game Key *
                </label>
                <input
                  required
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="VD: 2358720 hoặc t_black_myth_wukong"
                  className="w-full rounded-lg border border-[#262b3d] bg-[#0b0d13] px-3 py-2 text-xs text-white font-mono outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#8e95a5] mb-1">Tên Game</label>
                <input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Black Myth: Wukong"
                  className="w-full rounded-lg border border-[#262b3d] bg-[#0b0d13] px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#8e95a5] mb-1">
                  Steam App ID (nếu có)
                </label>
                <input
                  type="number"
                  value={newSteamId}
                  onChange={(e) => setNewSteamId(e.target.value)}
                  placeholder="2358720"
                  className="w-full rounded-lg border border-[#262b3d] bg-[#0b0d13] px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-[#262b3d] px-3.5 py-1.5 text-xs font-semibold text-[#a5adc2]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={busyAction === 'add'}
                  className="rounded-lg bg-amber-500 hover:bg-amber-400 px-4 py-1.5 text-xs font-bold text-black disabled:opacity-50"
                >
                  {busyAction === 'add' ? 'Đang tạo...' : 'Tạo & Sửa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
