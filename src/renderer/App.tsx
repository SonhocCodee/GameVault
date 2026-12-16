import { loadCommunity, loadDetail, loadPower, type Page } from './page-data.ts';
import { replayPaperSelection } from './paper-selection';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type {
  AuthStatus,
  Game,
  HighlightPromptPayload,
  LocalGameScanPreview,
  PostUpdateInfo,
  ScannedGameCandidate,
  TrackerStatus,
  WishlistSearchResult,
} from '../shared/types.js';
import type { PublicGame, CommunitySearchRequest, CommunityRequest, CommunityMeResponse } from '../shared/community.ts';
import type { CommunityLiveNotifyEvent } from '../shared/types.js';
import { DiscordLinkModal } from './community/DiscordLinkModal.js';
import { GameInviteModal, type InviteGameOption } from './community/GameInviteModal.js';
import {
  capturePostUpdateDiscordPrompt,
  createDiscordInvitePromptContextKey,
  isActionableCommunityInviteKind,
  shouldPromptDiscordForReceivedInvite,
  shouldPromptDiscordOnLogin,
  shouldPromptDiscordPostUpdate,
  type CommunityDiscordChangedDetail,
  type DiscordPromptReason,
  type PostUpdateDiscordPrompt,
} from './community/discord-prompt.js';
import { Navbar } from './components/Navbar.js';
import { ChatDock } from './chat/ChatDock.tsx';
import { GameCard, formatDisplayUrl, getFailedCoverUrls } from './components/GameCard.js';
import { SyncModal } from './components/SyncModal.js';
import { WishlistModal } from './components/WishlistModal.js';
import { SettingsModal, type SettingsTab } from './components/SettingsModal.js';
import { AdminCoversModal } from './components/AdminCoversModal.js';
import { FirstRunSetupModal } from './components/FirstRunSetupModal.js';
import { setupFpsCapture } from './fps-setup.js';
import { AddGameDetailsModal, type PendingAddGame } from './components/AddGameDetailsModal.js';
import { AddGameModal } from './components/AddGameModal.js';
import { GameRowSection } from './components/GameRowSection.js';
import { ConfirmModal } from './components/ConfirmModal.js';
import { ScanReviewModal } from './components/ScanReviewModal.js';
import {
  capturePostUpdateScanPrompt,
  getPostUpdateScanStorageKey,
  shouldPromptScanPostUpdate,
  type PostUpdateScanPrompt,
} from './scan-prompt.js';
import { BugAndUpdateModal } from './components/BugAndUpdateModal.js';
import {
  ElectricityIntroDialog,
  ELECTRICITY_INTRO_STORAGE_KEY,
  shouldShowElectricityIntro,
} from './components/ElectricityIntroDialog.js';
import {
  ThemeUpdateIntroDialog,
  THEME_UPDATE_INTRO_STORAGE_KEY,
  shouldShowThemeUpdateIntro,
} from './components/ThemeUpdateIntroDialog.js';
import { FeatureTourOverlay, FEATURE_TOUR_STORAGE_KEY } from './components/FeatureTourOverlay.js';
import { CompletionReminderBanner } from './components/CompletionReminderBanner.js';
import {
  findCompletionReminderCandidates,
  loadCompletionReminderSnoozes,
  resolveCompletedDateIso,
  saveCompletionReminderSnooze,
} from '../shared/completion-reminder.js';
import {
  formatNonSteamMeta,
  getSearchResultKey,
  isNonSteamSearchResult,
} from '../shared/catalog-search.js';
import { canonicalNonSteamGameKeyFromTitle } from '../shared/game-identity.js';
import { getCatalogThumbSrc, handleNonSteamImgError } from './utils/catalog-thumb.js';
import {
  Plus,
  Gamepad2,
  HardDrive,
  Zap,
  X,
  AlertCircle,
  Loader2,
  Sparkles,
  Camera,
  Search,
  Trophy,
  BookmarkPlus,
  BookmarkCheck,
  CheckCircle2,
  Flame,
  PauseCircle,
  Users,
  XCircle,
  PlayCircle,
  ArrowLeft,
  Library,
  SlidersHorizontal,
  Compass,
  Trash2,
} from 'lucide-react';

import {
  THEME_DEMO_EVENT,
  getShopTheme,
  previewShopTheme,
  useShopTheme,
  type ThemeDemoRequest,
} from './shop-theme.ts';
import { DEV_SHOP_PLAYER } from './community/dev-shop.ts';
import { ThemeBackdrop, hasActiveRunningGame } from './components/ThemeBackdrop.js';

const GameDetail = React.lazy(() => import('./components/GameDetail.js').then(m => ({ default: m.GameDetail })));
const CommunityView = React.lazy(() => import('./components/CommunityView.js').then(m => ({ default: m.CommunityView })));
const TimelineView = React.lazy(() => import('./components/TimelineView.js').then(m => ({ default: m.TimelineView })));
const PowerStatsView = React.lazy(() => import('./components/PowerStatsView.js').then(m => ({ default: m.PowerStatsView })));
const titleCollator = new Intl.Collator('vi', { sensitivity: 'base' });

// Normalizes a title for alphanumeric matching (library titles vs Steam results)
const normTitle = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Steam CDN asset fallbacks — the header can 404 for some appids, walk down
// the capsule chain before giving up (all on the verified-working Fastly CDN)
const steamImgFallbacks = (appId: number): string[] => [
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_231x87.jpg`,
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_sm_120.jpg`,
];

const handleSteamImgError = (e: React.SyntheticEvent<HTMLImageElement>, appId: number) => {
  const img = e.currentTarget;
  const step = Number(img.dataset.fbStep || '0');
  const fallbacks = steamImgFallbacks(appId);
  if (step + 1 < fallbacks.length) {
    img.dataset.fbStep = String(step + 1);
    img.src = fallbacks[step + 1];
  } else {
    img.style.visibility = 'hidden';
  }
};

const handleExternalImgError = (
  e: React.SyntheticEvent<HTMLImageElement>,
  item: Pick<WishlistSearchResult, 'source' | 'appId'>
) => {
  if (isNonSteamSearchResult(item)) {
    handleNonSteamImgError(e);
    return;
  }
  handleSteamImgError(e, item.appId);
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  useShopTheme(authStatus?.profile?.uid);
  const [games, setGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [firstRunOpen, setFirstRunOpen] = useState<boolean>(false);
  const [onboardingChecked, setOnboardingChecked] = useState<boolean>(false);
  const [featureTourOpen, setFeatureTourOpen] = useState<boolean>(false);
  const [tourCanSkip, setTourCanSkip] = useState<boolean>(false);
  const [page, setPage] = useState<Page>({ view: 'library' });
  const { view } = page;
  const selectedGameId = page.view === 'detail' ? page.id : null;
  const libraryScroll = useRef(0);
  const activePage = useRef(page);
  const [pending, startNavigation] = React.useTransition();

  // Start IPC in the event handler so it overlaps the lazy chunk download.
  const setView = useCallback((target: 'library' | 'community' | 'power' | number) => {
    const current = activePage.current;
    if (current.view === 'library') libraryScroll.current = window.scrollY;
    // Re-selecting the visible page also supersedes an unfinished navigation.
    if (current.view === target || (current.view === 'detail' && current.id === target)) {
      startNavigation(() => setPage(current));
      return;
    }
    const api = window.electronAPI;
    const next: Page = typeof target === 'number'
      ? { view: 'detail', id: target, data: loadDetail(api, target) }
      : target === 'power'
        ? { view: target, data: loadPower(api) }
        : target === 'community'
          ? { view: target, data: loadCommunity(api) }
          : { view: target };
    startNavigation(() => setPage(next));
  }, []);

  React.useLayoutEffect(() => {
    activePage.current = page;
    window.scrollTo({ top: view === 'library' ? libraryScroll.current : 0, behavior: 'instant' });
  }, [page, view]);
  const [communitySearch, setCommunitySearch] = useState<CommunitySearchRequest>();
  const [communityGame, setCommunityGame] = useState<PublicGame | null>(null);
  const [profileRequest, setProfileRequest] = useState(0);
  const [notificationRequest, setNotificationRequest] = useState(0);
  const [discoverRequest, setDiscoverRequest] = useState(0);
  const [shopRequest, setShopRequest] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  useEffect(() => setUnreadCount(0), [authStatus?.profile?.uid]);
  const showNotifications = useCallback(() => {
    setCommunitySearch(undefined);
    setProfileRequest(0);
    setDiscoverRequest(0);
    setShopRequest(0);
    setCommunityGame(null);
    setNotificationRequest((request) => request + 1);
    setView('community');
  }, []);
  const openShop = useCallback((tab?: 'store' | 'owned' | 'quests' | 'invite' | 'history') => {
    if (tab) {
      try {
        sessionStorage.setItem('gv_pending_shop_tab', tab);
      } catch { /* ignore */ }
      window.dispatchEvent(new CustomEvent('gv-open-shop-tab', { detail: tab }));
    }
    setCommunitySearch(undefined);
    setCommunityGame(null);
    setProfileRequest(0);
    setNotificationRequest(0);
    setDiscoverRequest(0);
    setShopRequest((request) => request + 1);
    setView('community');
  }, []);
  const openCommunityPost = useCallback(() => {
    try {
      sessionStorage.setItem('gv_pending_open_composer', '1');
    } catch { /* ignore */ }
    setCommunitySearch(undefined);
    setCommunityGame(null);
    setProfileRequest(0);
    setNotificationRequest(0);
    setDiscoverRequest(0);
    setShopRequest(0);
    setView('community');
    window.dispatchEvent(new CustomEvent('gv-open-community-composer'));
  }, []);
  const [themeDemo, setThemeDemo] = useState<{
    name: string;
    owner: string;
    previousId: string | null;
    secondsLeft: number;
  } | null>(null);
  const themeDemoRef = useRef<{ owner: string; previousId: string | null } | null>(null);
  const themeDemoTimerRef = useRef<number | null>(null);

  const finishThemeDemo = useCallback(
    (returnToShop = true) => {
      if (themeDemoTimerRef.current !== null) {
        window.clearInterval(themeDemoTimerRef.current);
        themeDemoTimerRef.current = null;
      }
      const active = themeDemoRef.current;
      themeDemoRef.current = null;
      setThemeDemo(null);
      if (active) {
        previewShopTheme(active.owner, active.previousId);
      }
      if (returnToShop) {
        React.startTransition(() => openShop());
      }
    },
    [openShop],
  );

  useEffect(() => {
    const onStartDemo = (event: Event) => {
      const detail = (event as CustomEvent<ThemeDemoRequest>).detail;
      if (!detail?.itemId) return;
      if (themeDemoTimerRef.current !== null) {
        window.clearInterval(themeDemoTimerRef.current);
        themeDemoTimerRef.current = null;
      }
      const owner =
        detail.uid ||
        authStatus?.profile?.uid ||
        (import.meta.env.DEV ? DEV_SHOP_PLAYER.uid : '__preview__');
      const previousId = themeDemoRef.current
        ? themeDemoRef.current.previousId
        : owner !== '__preview__'
          ? getShopTheme(owner)
          : null;
      themeDemoRef.current = { owner, previousId };
      const totalSeconds = Math.max(1, Math.round((detail.durationMs ?? 10_000) / 1000));
      previewShopTheme(owner, detail.itemId);
      setThemeDemo({ name: detail.name, owner, previousId, secondsLeft: totalSeconds });
      React.startTransition(() => setView('library'));
      themeDemoTimerRef.current = window.setInterval(() => {
        setThemeDemo((prev) => {
          if (!prev) return null;
          if (prev.secondsLeft <= 1) {
            window.setTimeout(() => finishThemeDemo(true), 0);
            return null;
          }
          return { ...prev, secondsLeft: prev.secondsLeft - 1 };
        });
      }, 1000);
    };
    window.addEventListener(THEME_DEMO_EVENT, onStartDemo);
    return () => {
      window.removeEventListener(THEME_DEMO_EVENT, onStartDemo);
      if (themeDemoTimerRef.current !== null) {
        window.clearInterval(themeDemoTimerRef.current);
        themeDemoTimerRef.current = null;
      }
    };
  }, [authStatus?.profile?.uid, finishThemeDemo]);
  useEffect(() => {
    if (!authStatus?.loggedIn || loading || !onboardingChecked || firstRunOpen || featureTourOpen) return;
    // A link may arrive before React mounts or while the user signs in.
    const onInvite = () => openShop('invite');
    if (localStorage.getItem('gamevault-invite')) onInvite();
    window.addEventListener('gamevault-invite', onInvite);
    return () => window.removeEventListener('gamevault-invite', onInvite);
  }, [authStatus?.loggedIn, loading, onboardingChecked, firstRunOpen, featureTourOpen, openShop]);
  const [highlightPrompt, setHighlightPrompt] = useState<{ key: number; payload: HighlightPromptPayload } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [completionSnoozes, setCompletionSnoozes] = useState<Record<string, number>>({});
  const [completionBusyGameId, setCompletionBusyGameId] = useState<number | null>(null);
  const [updateBanner, setUpdateBanner] = useState<{
    state: 'available' | 'downloading' | 'downloaded' | 'error';
    version?: string;
    percent?: number;
    message?: string;
    dismissed?: boolean;
  } | null>(null);

  useEffect(() => {
    const syncBanner = (st?: { state?: string; latestVersion?: string; percent?: number; message?: string } | null) => {
      if (!st) return;
      if (st.state === 'available' || st.state === 'downloading' || st.state === 'downloaded') {
        setUpdateBanner((prev) => ({
          state: st.state as 'available' | 'downloading' | 'downloaded',
          version: st.latestVersion ?? prev?.version,
          percent: st.percent ?? prev?.percent,
          message: undefined,
          // Always re-surface banner once download completes
          dismissed: st.state === 'downloaded' ? false : prev?.dismissed,
        }));
      } else if (st.state === 'error') {
        setUpdateBanner((prev) =>
          prev
            ? {
                ...prev,
                state: 'error',
                message: st.message || 'Không thể tải bản cập nhật.',
                dismissed: false,
              }
            : null
        );
      } else if (st.state === 'not-available') {
        setUpdateBanner(null);
      }
    };

    window.electronAPI?.getUpdateStatus?.().then(syncBanner).catch(() => {});
    const unsub = window.electronAPI?.onUpdateStatus?.(syncBanner);
    return () => {
      unsub?.();
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 4500);
  }, []);

  const [scanningLocalGames, setScanningLocalGames] = useState<boolean>(false);
  const [scanningAllSaves, setScanningAllSaves] = useState<boolean>(false);
  const [scanPreview, setScanPreview] = useState<LocalGameScanPreview | null>(null);
  const [scanReviewBusy, setScanReviewBusy] = useState<boolean>(false);

  const handleScanAndBackupAllSaves = async () => {
    if (scanningAllSaves || !window.electronAPI?.scanAndBackupAllSaves) return;
    setScanningAllSaves(true);
    try {
      const res = await window.electronAPI.scanAndBackupAllSaves();
      const parts: string[] = [];
      if (res.backedUpGames > 0) parts.push(`đã backup ${res.backedUpGames} game (${res.backedUpTitles.join(', ')})`);
      if (res.driveUploaded > 0) parts.push(`đẩy ${res.driveUploaded} bản lên Google Drive`);
      if (res.alreadyUpToDate > 0) parts.push(`${res.alreadyUpToDate} game đã có bản mới nhất`);
      if (res.noPathsFound > 0) parts.push(`${res.noPathsFound} game chưa nhận ra save (có thể chọn thủ công trong chi tiết game)`);
      showToast(`💾 Quét xong ${res.scannedGames} game offline: ${parts.join(' · ') || 'hoàn tất'}.`);
    } catch (err: any) {
      showToast(`❌ Lỗi quét & backup save: ${err?.message || 'Không xác định'}`);
    } finally {
      setScanningAllSaves(false);
    }
  };

  const handleConfirmScanReview = async (
    selected: ScannedGameCandidate[],
    dismissed: ScannedGameCandidate[]
  ) => {
    if (!scanPreview || !window.electronAPI?.importScannedGames || scanReviewBusy) return;
    setScanReviewBusy(true);
    try {
      const summary = await window.electronAPI.importScannedGames({
        selected,
        dismissed,
        scannedSources: scanPreview.scannedSources,
        detectedCount: scanPreview.detectedCount,
      });
      setScanPreview(null);
      await fetchGames();
      if (summary.importedGames > 0) {
        const hoursNote = summary.gamesWithPlaytime > 0
          ? ` (kèm ${Math.round(summary.totalPlaytimeMinutes / 60)}h giờ chơi cá nhân)`
          : '';
        showToast(`🎮 Đã thêm ${summary.importedGames} game đã chọn${hoursNote}!`);
      } else if (dismissed.length > 0) {
        showToast(`👌 Đã bỏ qua ${dismissed.length} game trên máy này.`);
      }
    } catch (err: any) {
      showToast(`❌ Lỗi lưu danh sách game: ${err?.message || 'Không xác định'}`);
    } finally {
      setScanReviewBusy(false);
    }
  };

  const handleScanLocalGames = async () => {
    if (scanningLocalGames) return;
    setScanningLocalGames(true);
    try {
      if (window.electronAPI?.previewLocalGames) {
        const preview = await window.electronAPI.previewLocalGames();
        if (preview.candidates.length > 0) {
          setScanPreview(preview);
          return;
        }
        if (preview.existingMatchedCount > 0) {
          showToast(`✅ Toàn bộ ${preview.existingMatchedCount} game quét được đã có trong thư viện.`);
        } else {
          showToast('🔍 Không có game mới ngoài thư viện hiện tại. Game ngoài Steam & Epic sẽ tự động phát hiện khi mở game.');
        }
        return;
      }

      if (!window.electronAPI?.scanLocalGames) return;
      const summary = await window.electronAPI.scanLocalGames();
      await fetchGames();
      if (summary.importedGames > 0) {
        const hoursNote = summary.gamesWithPlaytime > 0
          ? ` (kèm ${Math.round(summary.totalPlaytimeMinutes / 60)}h giờ chơi cá nhân)`
          : '';
        showToast(`🎮 Đã quét và thêm ${summary.importedGames} game${hoursNote}!`);
      } else if (summary.updatedGames > 0) {
        showToast(`✨ Đã cập nhật thông tin cho ${summary.updatedGames} game.`);
      } else if (summary.detectedCount > 0) {
        showToast(`✅ Toàn bộ ${summary.detectedCount} game quét được đã có trong thư viện.`);
      } else {
        showToast('🔍 Chưa tìm thấy game cài sẵn mới.');
      }
    } catch (err: any) {
      showToast(`❌ Lỗi quét game trên máy: ${err?.message || 'Không xác định'}`);
    } finally {
      setScanningLocalGames(false);
    }
  };

  const handleEnrichCovers = async () => {
    try {
      showToast('🔍 Đang tìm nạp ảnh bìa cho các game còn thiếu...');
      if (window.electronAPI?.enrichCovers) {
        const count = await window.electronAPI.enrichCovers(getFailedCoverUrls());
        await fetchGames();
        if (count > 0) {
          showToast(`✅ Đã tìm nạp thành công ảnh bìa cho ${count} game!`);
        } else {
          showToast('Không tìm thấy ảnh bìa mới.');
        }
      }
    } catch (err: any) {
      console.error('Enrich covers failed:', err);
      showToast(`❌ Lỗi tìm nạp ảnh bìa: ${err?.message || 'Không xác định'}`);
    }
  };

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<string>('playtime_desc');
  const [libraryLayout, setLibraryLayout] = useState<'grid' | 'timeline'>('grid');

  // Bottom "Tất cả game" section filters (in 'all' tab)
  const [allSearchQuery, setAllSearchQuery] = useState<string>('');
  const [allStatusSubFilter, setAllStatusSubFilter] = useState<string>('all');
  const [allSortBy, setAllSortBy] = useState<string>('title_asc');

  // External (Steam + on-demand Non-Steam) search — shown under the library grid when searching,
  // lets you add games played on other machines as 'Đã phá đảo' or Wishlist
  const [externalResults, setExternalResults] = useState<WishlistSearchResult[]>([]);
  const [externalSearching, setExternalSearching] = useState<boolean>(false);
  const [externalAdded, setExternalAdded] = useState<Record<string, 'backlog' | 'completed'>>({});
  const [externalError, setExternalError] = useState<string | null>(null);
  const [nonSteamExternalResults, setNonSteamExternalResults] = useState<WishlistSearchResult[]>([]);
  const [nonSteamExternalSearching, setNonSteamExternalSearching] = useState<boolean>(false);
  const [nonSteamExternalSearched, setNonSteamExternalSearched] = useState<boolean>(false);
  const nonSteamExternalSeqRef = useRef<number>(0);

  // Tracker status
  const [trackerStatus, setTrackerStatus] = useState<TrackerStatus | null>(null);
  const isGamingActive = useMemo(() => hasActiveRunningGame(trackerStatus), [trackerStatus]);

  useEffect(() => {
    document.documentElement.dataset.gvGaming = isGamingActive ? 'true' : 'false';
    return () => {
      document.documentElement.dataset.gvGaming = 'false';
    };
  }, [isGamingActive]);

  // Modals
  const [syncModalOpen, setSyncModalOpen] = useState<boolean>(false);
  const [syncModalTab, setSyncModalTab] = useState<'library' | 'drive_media' | 'local_f6'>('library');
  const [addGameModalOpen, setAddGameModalOpen] = useState<boolean>(false);
  const [wishlistModalOpen, setWishlistModalOpen] = useState<boolean>(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const [adminCoversModalOpen, setAdminCoversModalOpen] = useState<boolean>(false);
  const [bugModalOpen, setBugModalOpen] = useState<boolean>(false);
  const [bugModalTab, setBugModalTab] = useState<'bugs' | 'updates'>('bugs');
  const [postUpdateInfo, setPostUpdateInfo] = useState<PostUpdateInfo | null>(null);
  const [electricityIntroPending, setElectricityIntroPending] = useState(false);
  const [themeIntroPending, setThemeIntroPending] = useState(false);
  const [pendingPostUpdateScan, setPendingPostUpdateScan] = useState<PostUpdateScanPrompt | null>(null);
  const [pendingPostUpdateDiscordPrompt, setPendingPostUpdateDiscordPrompt] =
    useState<PostUpdateDiscordPrompt | null>(null);
  const [dismissedPostUpdateDiscordVersions, setDismissedPostUpdateDiscordVersions] =
    useState<string[]>([]);
  const [dismissedInviteIds, setDismissedInviteIds] = useState<string[]>([]);
  const [dismissedLoginDiscordUids, setDismissedLoginDiscordUids] = useState<string[]>([]);
  const [pendingLiveInviteEvent, setPendingLiveInviteEvent] =
    useState<CommunityLiveNotifyEvent | null>(null);
  const [quickInviteModalOpen, setQuickInviteModalOpen] = useState<boolean>(false);
  const [discordMeCache, setDiscordMeCache] = useState<{
    uid: string;
    discordLinked: boolean;
    discordId: string | null;
    discordInviteUrl: string | null;
    discordOAuthEnabled?: boolean;
  } | null>(null);
  const [discordLinkModal, setDiscordLinkModal] = useState<{
    open: boolean;
    reason: DiscordPromptReason;
    discordInviteUrl: string | null;
    discordOAuthEnabled?: boolean;
    initialDiscordId: string | null;
    postUpdateVersion?: string | null;
    inviteNotificationId?: string | null;
  }>({
    open: false,
    reason: 'post_update',
    discordInviteUrl: null,
    discordOAuthEnabled: false,
    initialDiscordId: null,
  });
  const checkedSessionDiscordUidRef = useRef<string | null>(null);

  const communityModalRequest = useCallback<CommunityRequest>(
    (path, method = 'GET', body) => {
      if (!window.electronAPI?.communityRequest) {
        return Promise.reject(new Error('Community API unavailable'));
      }
      const normalizedPath = path.startsWith('/api/community')
        ? path
        : `/api/community${path.startsWith('/') ? path : `/${path}`}`;
      return window.electronAPI.communityRequest(normalizedPath, method, body);
    },
    [],
  );

  useEffect(() => {
    window.electronAPI?.getPostUpdateInfo?.().then((info) => {
      if (info) {
        setPostUpdateInfo(info);
        const capturedScan = capturePostUpdateScanPrompt(info);
        if (capturedScan) {
          setPendingPostUpdateScan(capturedScan);
        }
        const captured = capturePostUpdateDiscordPrompt(info);
        if (captured) {
          setPendingPostUpdateDiscordPrompt(captured);
        }
        if (info.justUpdated) {
          let electricityIntroCompleted = false;
          try {
            electricityIntroCompleted = localStorage.getItem(ELECTRICITY_INTRO_STORAGE_KEY) === '1';
          } catch {}
          setElectricityIntroPending(!electricityIntroCompleted && shouldShowElectricityIntro(info));
          let themeIntroCompleted = false;
          try {
            themeIntroCompleted = localStorage.getItem(THEME_UPDATE_INTRO_STORAGE_KEY) === '1';
          } catch {}
          const showThemeIntro = !themeIntroCompleted && shouldShowThemeUpdateIntro(info);
          setThemeIntroPending(showThemeIntro);
          if (showThemeIntro) {
            // Preload CommunityView chunk while the intro dialog is visible so opening the shop is smooth.
            void import('./components/CommunityView.js');
          } else {
            setBugModalTab('updates');
            setBugModalOpen(true);
          }
        }
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const onDiscordChanged = (event: Event) => {
      const detail = (event as CustomEvent<CommunityDiscordChangedDetail>).detail;
      if (!detail) return;
      setDiscordMeCache((prev) =>
        prev
          ? {
              ...prev,
              discordLinked: Boolean(detail.discordLinked),
              discordId: detail.discordId ?? null,
            }
          : prev,
      );
    };
    window.addEventListener('community-discord-changed', onDiscordChanged);
    return () => window.removeEventListener('community-discord-changed', onDiscordChanged);
  }, []);

  useEffect(() => {
    if (!authStatus?.loggedIn) {
      checkedSessionDiscordUidRef.current = null;
      setDiscordMeCache(null);
      setPendingLiveInviteEvent(null);
      setDismissedLoginDiscordUids([]);
      return;
    }
    const uid = authStatus.profile?.uid || '';
    if (checkedSessionDiscordUidRef.current && checkedSessionDiscordUidRef.current !== uid) {
      checkedSessionDiscordUidRef.current = null;
      setDiscordMeCache(null);
    }
  }, [authStatus?.loggedIn, authStatus?.profile?.uid]);

  useEffect(() => {
    const uid = authStatus?.profile?.uid;
    if (
      !authStatus?.loggedIn ||
      !uid ||
      !onboardingChecked ||
      firstRunOpen ||
      bugModalOpen ||
      featureTourOpen ||
      discordLinkModal.open
    ) {
      return;
    }

    let cancelled = false;

    const evaluateWithProfile = (profile: {
      discordLinked: boolean;
      discordId: string | null;
      discordInviteUrl: string | null;
      discordOAuthEnabled?: boolean;
      pendingInviteNotification?: CommunityMeResponse['pendingInviteNotification'];
    }) => {
      if (
        shouldPromptDiscordPostUpdate({
          loggedIn: true,
          firstRunOpen,
          bugModalOpen,
          featureTourOpen,
          discordLinked: profile.discordLinked,
          pendingPostUpdatePrompt: pendingPostUpdateDiscordPrompt,
          dismissedVersions: dismissedPostUpdateDiscordVersions,
        })
      ) {
        setDiscordLinkModal({
          open: true,
          reason: 'post_update',
          discordInviteUrl: profile.discordInviteUrl ?? null,
          discordOAuthEnabled: Boolean(profile.discordOAuthEnabled),
          initialDiscordId: profile.discordId ?? null,
          postUpdateVersion: pendingPostUpdateDiscordPrompt?.version ?? null,
        });
        return;
      }

      if (
        shouldPromptDiscordForReceivedInvite({
          signedIn: true,
          discordLinked: profile.discordLinked,
          firstRunOpen,
          bugModalOpen,
          featureTourOpen,
          pendingInvite: profile.pendingInviteNotification ?? null,
          liveNotify: pendingLiveInviteEvent,
          dismissedInviteIds,
        })
      ) {
        const inviteId = createDiscordInvitePromptContextKey(
          profile.pendingInviteNotification ?? null,
        );
        setPendingLiveInviteEvent(null);
        setDiscordLinkModal({
          open: true,
          reason: 'received_invite',
          discordInviteUrl: profile.discordInviteUrl ?? null,
          discordOAuthEnabled: Boolean(profile.discordOAuthEnabled),
          initialDiscordId: profile.discordId ?? null,
          inviteNotificationId: inviteId,
        });
        return;
      }

      if (
        shouldPromptDiscordOnLogin({
          loggedIn: true,
          uid,
          firstRunOpen,
          bugModalOpen,
          featureTourOpen,
          discordLinked: profile.discordLinked,
          dismissedUids: dismissedLoginDiscordUids,
        })
      ) {
        setDiscordLinkModal({
          open: true,
          reason: 'login',
          discordInviteUrl: profile.discordInviteUrl ?? null,
          discordOAuthEnabled: Boolean(profile.discordOAuthEnabled),
          initialDiscordId: profile.discordId ?? null,
        });
      }
    };

    if (checkedSessionDiscordUidRef.current === uid && discordMeCache?.uid === uid) {
      evaluateWithProfile(discordMeCache);
      return;
    }

    if (checkedSessionDiscordUidRef.current === uid) {
      return;
    }
    checkedSessionDiscordUidRef.current = uid;
    let completed = false;

    void communityModalRequest<CommunityMeResponse>('/me')
      .then((me) => {
        if (cancelled) return;
        if (!me) {
          if (checkedSessionDiscordUidRef.current === uid) {
            checkedSessionDiscordUidRef.current = null;
          }
          return;
        }
        completed = true;
        const summary = {
          uid,
          discordLinked: Boolean(me.discordLinked || me.discordId),
          discordId: me.discordId ?? null,
          discordInviteUrl: me.discordInviteUrl ?? null,
          discordOAuthEnabled: Boolean(me.discordOAuthEnabled),
        };
        setDiscordMeCache(summary);
        evaluateWithProfile({
          ...summary,
          pendingInviteNotification: me.pendingInviteNotification ?? null,
        });
      })
      .catch(() => {
        if (!cancelled && checkedSessionDiscordUidRef.current === uid) {
          checkedSessionDiscordUidRef.current = null;
        }
      });

    return () => {
      cancelled = true;
      if (!completed && checkedSessionDiscordUidRef.current === uid) {
        checkedSessionDiscordUidRef.current = null;
      }
    };
  }, [
    authStatus?.loggedIn,
    authStatus?.profile?.uid,
    onboardingChecked,
    firstRunOpen,
    bugModalOpen,
    featureTourOpen,
    discordLinkModal.open,
    pendingPostUpdateDiscordPrompt,
    dismissedPostUpdateDiscordVersions,
    pendingLiveInviteEvent,
    dismissedInviteIds,
    dismissedLoginDiscordUids,
    discordMeCache,
    communityModalRequest,
  ]);

  // Fetch games from SQLite backend
  const fetchGames = useCallback(async () => {
    try {
      if (window.electronAPI?.getGames) {
        const fetched = await window.electronAPI.getGames({
          status: libraryLayout === 'timeline' ? undefined : (statusFilter !== 'all' ? statusFilter : undefined),
          search: searchQuery.trim() || undefined,
          sort: sortBy,
        });
        setGames(fetched || []);
      }
    } catch (err) {
      console.error('Failed to fetch games:', err);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, searchQuery, sortBy, libraryLayout]);

  // Initial load & when filters change
  useEffect(() => {
    fetchGames();
  }, [fetchGames]);

  const fetchGamesRef = useRef(fetchGames);
  fetchGamesRef.current = fetchGames;

  // Auto-sync library with Cloudflare D1 once on launch and every 1 hour (Delta Sync)
  useEffect(() => {
    const autoSync = async () => {
      try {
        if (window.electronAPI?.getAuthStatus && window.electronAPI?.syncLibrary) {
          const auth = await window.electronAPI.getAuthStatus();
          if (auth.loggedIn) {
            const res = await window.electronAPI.syncLibrary();
            if (res && (res.pulled > 0 || res.updated > 0)) {
              fetchGamesRef.current();
            }
          }
        }
      } catch (err) {
        console.warn('Auto library sync skipped:', err);
      }
    };
    void autoSync();
    const hourlyTimer = setInterval(() => {
      void autoSync();
    }, 60 * 60 * 1000);
    return () => clearInterval(hourlyTimer);
  }, []);

  // One-time setup wizard: Step 1 mandatory Google login, Step 2 storage + screenshot setup
  const [firstRunPaths, setFirstRunPaths] = useState({
    mediaBaseDir: '',
    screenshotsDir: '',
    vaultRoot: '',
    hddMode: true,
    screenshotEnabled: true,
    screenshotHotkey: 'F6',
    appStartupEnabled: true,
    fpsAutoCaptureEnabled: true,
    fpsAutoShareEnabled: true,
    autoScanGames: false,
  });
  const [hasCloudGames, setHasCloudGames] = useState<boolean>(false);

  const refreshOnboardingState = useCallback(async (knownHasGames?: boolean) => {
    try {
      const auth = window.electronAPI?.getAuthStatus
        ? await window.electronAPI.getAuthStatus()
        : null;
      if (auth) setAuthStatus(auth);

      if (!auth?.loggedIn) {
        setFirstRunOpen(true);
        return;
      }

      if (window.electronAPI?.getSettings) {
        const s = await window.electronAPI.getSettings();
        let accountHasGames = Boolean(knownHasGames);
        if (!accountHasGames && window.electronAPI?.getGames) {
          try {
            const existing = await window.electronAPI.getGames({});
            accountHasGames = Array.isArray(existing) && existing.length > 0;
          } catch {}
        }
        setHasCloudGames(accountHasGames);

        if (!s.setupCompleted) {
          setFirstRunPaths({
            mediaBaseDir: s.mediaBaseDir || '',
            screenshotsDir: s.screenshotsDir || '',
            vaultRoot: s.vaultRoot || '',
            hddMode: s.hddMode !== undefined ? s.hddMode : true,
            screenshotEnabled: s.screenshotEnabled !== undefined ? s.screenshotEnabled : true,
            screenshotHotkey: s.screenshotHotkey || 'F6',
            appStartupEnabled: s.appStartupEnabled !== undefined ? s.appStartupEnabled : false,
            fpsAutoCaptureEnabled: s.fpsAutoCaptureEnabled !== undefined ? s.fpsAutoCaptureEnabled : true,
            fpsAutoShareEnabled: s.fpsAutoShareEnabled !== undefined ? s.fpsAutoShareEnabled : true,
            // Only auto-scan by default for brand-new empty accounts; existing
            // accounts on a new PC or after re-login must not mix local games in.
            autoScanGames: !accountHasGames,
          });
          setFirstRunOpen(true);
        } else {
          setFirstRunOpen(false);
        }
      }
    } catch {
      // Setup check is best-effort
    } finally {
      setOnboardingChecked(true);
    }
  }, []);

  useEffect(() => {
    void refreshOnboardingState();
  }, [refreshOnboardingState]);

  useEffect(() => {
    if (!onboardingChecked || firstRunOpen || loading || bugModalOpen) return;
    let cancelled = false;
    const checkTour = async () => {
      try {
        if (window.electronAPI?.getTourStatus) {
          const res = await window.electronAPI.getTourStatus();
          if (!cancelled && !res?.completed) {
            setTourCanSkip(false);
            setFeatureTourOpen(true);
          }
          return;
        }
        if (!localStorage.getItem(FEATURE_TOUR_STORAGE_KEY) && !cancelled) {
          setTourCanSkip(false);
          setFeatureTourOpen(true);
        }
      } catch {
        // best-effort
      }
    };
    const timer = setTimeout(() => { void checkTour(); }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [onboardingChecked, firstRunOpen, loading, bugModalOpen, authStatus?.profile?.uid]);

  const handleFirstRunLogin = async () => {
    if (!window.electronAPI?.login) return;
    const profile = await window.electronAPI.login();
    const nextAuth: AuthStatus = {
      loggedIn: true,
      profile,
      configPresent: authStatus?.configPresent ?? true,
    };
    setAuthStatus(nextAuth);
    let syncedHasGames = false;
    try {
      if (window.electronAPI?.syncLibrary) {
        const syncRes = await window.electronAPI.syncLibrary();
        syncedHasGames = Boolean(syncRes && (syncRes.totalCount > 0 || syncRes.pulled > 0));
      }
    } catch {}
    await fetchGames();
    await refreshOnboardingState(syncedHasGames);
  };

  const handleFirstRunBrowse = async (field: 'media' | 'screenshots' | 'vault') => {
    if (!window.electronAPI?.browseFolder) return;
    const initial =
      field === 'media' ? firstRunPaths.mediaBaseDir : field === 'screenshots' ? firstRunPaths.screenshotsDir : firstRunPaths.vaultRoot;
    const chosen = await window.electronAPI.browseFolder(initial || undefined);
    if (!chosen) return;
    if (field === 'media') {
      const cleanedPrev = firstRunPaths.mediaBaseDir.trim().replace(/[\\/]+$/, '');
      const prevSep = Math.max(cleanedPrev.lastIndexOf('\\'), cleanedPrev.lastIndexOf('/'));
      const prevParent = prevSep > 0 ? cleanedPrev.slice(0, prevSep) : '';
      const prevSibling = prevParent
        ? `${/^[A-Za-z]:$/.test(prevParent) ? `${prevParent}\\` : prevParent}${prevParent.endsWith('\\') ? '' : '\\'}SaveVault`
        : '';
      const cleanedNew = chosen.trim().replace(/[\\/]+$/, '');
      const newSep = Math.max(cleanedNew.lastIndexOf('\\'), cleanedNew.lastIndexOf('/'));
      const newParent = newSep > 0 ? cleanedNew.slice(0, newSep) : cleanedNew;
      const nextSibling = /^[A-Za-z]:$/.test(newParent)
        ? `${newParent}\\SaveVault`
        : `${newParent}\\SaveVault`;
      setFirstRunPaths((p) => ({
        ...p,
        mediaBaseDir: chosen,
        vaultRoot:
          !p.vaultRoot.trim() ||
          p.vaultRoot.trim().toLowerCase() === prevSibling.toLowerCase() ||
          p.vaultRoot.trim().toLowerCase() === `${cleanedPrev}\\savevault`
            ? nextSibling
            : p.vaultRoot,
      }));
    } else if (field === 'screenshots') setFirstRunPaths((p) => ({ ...p, screenshotsDir: chosen }));
    else setFirstRunPaths((p) => ({ ...p, vaultRoot: chosen }));
  };

  const handleFirstRunComplete = async () => {
    if (!window.electronAPI?.saveSettings) return;
    const fpsAutoCaptureEnabled = firstRunPaths.fpsAutoCaptureEnabled;
    await window.electronAPI.saveSettings({
      mediaBaseDir: firstRunPaths.mediaBaseDir.trim(),
      screenshotsDir: firstRunPaths.screenshotsDir.trim(),
      vaultRoot: firstRunPaths.vaultRoot.trim(),
      hddMode: firstRunPaths.hddMode,
      screenshotEnabled: firstRunPaths.screenshotEnabled,
      screenshotHotkey: firstRunPaths.screenshotHotkey,
      appStartupEnabled: firstRunPaths.appStartupEnabled,
      fpsAutoCaptureEnabled,
      fpsAutoShareEnabled: fpsAutoCaptureEnabled && firstRunPaths.fpsAutoShareEnabled,
      setupCompleted: true,
    });

    let fpsSetupOk = false;
    if (fpsAutoCaptureEnabled) {
      try {
        const result = await setupFpsCapture();
        fpsSetupOk = result.ok;
        if (!result.ok) console.warn('[fps] First-run setup did not enable capture:', result.error);
      } catch (error) {
        console.warn('[fps] First-run setup failed:', error);
      }
    }

    let pendingScanPreview: LocalGameScanPreview | null = null;
    if (firstRunPaths.autoScanGames && window.electronAPI?.previewLocalGames) {
      try {
        const preview = await window.electronAPI.previewLocalGames();
        if (preview.candidates.length > 0) {
          pendingScanPreview = preview;
        }
        if (authStatus?.profile?.uid && postUpdateInfo?.currentVersion) {
          try {
            localStorage.setItem(
              getPostUpdateScanStorageKey(authStatus.profile.uid),
              postUpdateInfo.currentVersion,
            );
          } catch {}
        }
        setPendingPostUpdateScan(null);
      } catch (error) {
        console.warn('[scanner] First-run local game preview failed:', error);
      }
    }

    setFirstRunOpen(false);
    fetchGames();
    if (pendingScanPreview) {
      setScanPreview(pendingScanPreview);
    } else if (fpsAutoCaptureEnabled) {
      showToast(
        fpsSetupOk
          ? firstRunPaths.fpsAutoShareEnabled
            ? 'Đã bật đo FPS tự động. Kết quả hợp lệ sẽ được chia sẻ lên Cộng đồng.'
            : 'Đã bật đo FPS tự động. Kết quả được lưu trên máy này.'
          : 'Thiết lập xong; đo FPS chưa bật. Bạn có thể thử lại trong Cài đặt → Hiệu năng & Phần cứng.',
      );
    }
  };

  // Post-update local game scan (runs once per updated version after update/tour/discord modals close)
  const postUpdateScanInFlightRef = useRef<boolean>(false);
  useEffect(() => {
    const uid = authStatus?.profile?.uid;
    let completedVersionForUid: string | null = null;
    if (uid) {
      try {
        completedVersionForUid = localStorage.getItem(getPostUpdateScanStorageKey(uid));
      } catch {}
    }
    if (
      postUpdateScanInFlightRef.current ||
      !shouldPromptScanPostUpdate({
        loggedIn: Boolean(authStatus?.loggedIn),
        uid,
        onboardingChecked,
        loading,
        firstRunOpen,
        bugModalOpen,
        featureTourOpen,
        discordModalOpen: discordLinkModal.open,
        scanPreviewOpen: Boolean(scanPreview),
        pendingPostUpdateScan,
        completedVersionForUid,
      })
    ) {
      return;
    }

    const version = pendingPostUpdateScan!.version;
    postUpdateScanInFlightRef.current = true;
    try {
      localStorage.setItem(getPostUpdateScanStorageKey(uid!), version);
    } catch {}
    setPendingPostUpdateScan(null);

    if (!window.electronAPI?.previewLocalGames) {
      postUpdateScanInFlightRef.current = false;
      return;
    }
    void window.electronAPI
      .previewLocalGames()
      .then((preview) => {
        if (preview && preview.candidates.length > 0) {
          setScanPreview(preview);
        }
      })
      .catch((error) => {
        console.warn('[scanner] Post-update local game preview failed:', error);
      })
      .finally(() => {
        postUpdateScanInFlightRef.current = false;
      });
  }, [
    authStatus?.loggedIn,
    authStatus?.profile?.uid,
    onboardingChecked,
    loading,
    firstRunOpen,
    bugModalOpen,
    featureTourOpen,
    discordLinkModal.open,
    scanPreview,
    pendingPostUpdateScan,
  ]);

  // Debounced external Steam search under the library grid while typing.
  // Games already in the library (by normalized title or Steam AppID) are excluded.
  useEffect(() => {
    ++nonSteamExternalSeqRef.current;
    setNonSteamExternalResults([]);
    setNonSteamExternalSearching(false);
    setNonSteamExternalSearched(false);

    if (view !== 'library') return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setExternalResults([]);
      setExternalSearching(false);
      setExternalError(null);
      return;
    }

    setExternalSearching(true);
    setExternalError(null);
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const [ext, allLibrary] = await Promise.all([
          window.electronAPI?.searchWishlistGames
            ? window.electronAPI.searchWishlistGames(q)
            : Promise.resolve([] as WishlistSearchResult[]),
          window.electronAPI?.getGames
            ? window.electronAPI.getGames({})
            : Promise.resolve([] as Game[]),
        ]);
        if (cancelled) return;
        const libNorm = new Set((allLibrary as Game[]).map((g) => normTitle(g.title)));
        const libSteamIds = new Set(
          (allLibrary as Game[])
            .map((g) => Number(g.steam_id))
            .filter((id) => Number.isFinite(id) && id > 0)
        );
        setExternalResults(
          (ext as WishlistSearchResult[]).filter(
            (r) =>
              !libNorm.has(normTitle(r.name)) &&
              !(r.appId > 0 && libSteamIds.has(Number(r.appId)))
          )
        );
      } catch (err) {
        if (cancelled) return;
        console.error('External search failed:', err);
        setExternalResults([]);
        setExternalError('Không tìm được game trên Steam (mạng lỗi hoặc bị chặn).');
      } finally {
        if (!cancelled) setExternalSearching(false);
      }
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, view]);

  const handleSearchNonSteamExternal = async () => {
    const q = searchQuery.trim();
    if (q.length < 2 || nonSteamExternalSearching || !window.electronAPI?.searchNonSteamGames) return;
    const seq = ++nonSteamExternalSeqRef.current;
    setNonSteamExternalSearching(true);
    try {
      const [found, allLibrary] = await Promise.all([
        window.electronAPI.searchNonSteamGames(
          q,
          externalResults.map((r) => r.name)
        ),
        window.electronAPI.getGames ? window.electronAPI.getGames({}) : Promise.resolve([] as Game[]),
      ]);
      if (seq !== nonSteamExternalSeqRef.current) return;
      const libNorm = new Set((allLibrary as Game[]).map((g) => normTitle(g.title)));
      setNonSteamExternalResults(
        (found || []).filter((r) => !libNorm.has(normTitle(r.name)))
      );
      setNonSteamExternalSearched(true);
    } catch {
      if (seq !== nonSteamExternalSeqRef.current) return;
      setNonSteamExternalResults([]);
      setNonSteamExternalSearched(true);
    } finally {
      if (seq === nonSteamExternalSeqRef.current) setNonSteamExternalSearching(false);
    }
  };

  // Real-time tracker status push + fallback poll (skipped while hidden)
  useEffect(() => {
    let mounted = true;
    const checkTracker = async () => {
      try {
        if (window.electronAPI?.getTrackerStatus) {
          const status = await window.electronAPI.getTrackerStatus();
          if (mounted) setTrackerStatus(status);
        }
      } catch (err) {
        // Ignore tracker poll errors
      }
    };

    const unsubTracker = window.electronAPI?.onTrackerStatusChanged?.((status) => {
      if (mounted) setTrackerStatus(status);
    });

    void checkTracker();
    const interval = setInterval(() => {
      if (!document.hidden) {
        void checkTracker();
      }
    }, 5000);

    const onVisibilityChange = () => {
      if (!document.hidden) {
        void checkTracker();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      mounted = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubTracker?.();
    };
  }, []);

  // Real-time Event Subscriptions (Auto Game Detected & F6 Screenshot Synced)
  useEffect(() => {
    const unsubGame = window.electronAPI?.onGameAdded?.((newGame) => {
      fetchGames();
      showToast(`🎮 Đã tự động thêm game: ${newGame.title} & tạo folder E:\\Game\\${newGame.media_folder || newGame.title}`);
    });

    // Cover art resolves in the background seconds after a game is added, and
    // tracker.onSessionStarted pushes newly detected / resumed games immediately.
    // Upsert so newly auto-detected games appear in "Game chơi gần đây" right away.
    const unsubUpdated = window.electronAPI?.onGameUpdated?.((updatedGame) => {
      setGames((prev) => {
        const exists = prev.some((g) => g.id === updatedGame.id);
        return exists
          ? prev.map((g) => (g.id === updatedGame.id ? updatedGame : g))
          : [updatedGame, ...prev];
      });
      window.electronAPI?.getTrackerStatus?.().then(setTrackerStatus).catch(() => {});
    });

    const unsubShot = window.electronAPI?.onScreenshotSynced?.((info) => {
      showToast(`📸 F6 Capture: Đã đồng bộ ảnh vào "${info.gameTitle}"`);
    });

    const checkClickedInviteContext = () => {
      window.electronAPI?.consumeCommunityNotifyContext?.().then((ctx) => {
        if (!ctx || !isActionableCommunityInviteKind(ctx.kind)) return;
        const inviteKey = createDiscordInvitePromptContextKey(ctx);
        void communityModalRequest<CommunityMeResponse>('/me')
          .then((me) => {
            if (!me || me.discordLinked || me.discordId) return;
            setDiscordMeCache((prev) =>
              prev
                ? {
                    ...prev,
                    discordLinked: false,
                    discordId: null,
                    discordInviteUrl: me.discordInviteUrl ?? prev.discordInviteUrl,
                    discordOAuthEnabled:
                      me.discordOAuthEnabled ?? prev.discordOAuthEnabled,
                  }
                : null,
            );
            setDiscordLinkModal({
              open: true,
              reason: 'received_invite',
              discordInviteUrl: me.discordInviteUrl ?? null,
              discordOAuthEnabled: Boolean(me.discordOAuthEnabled),
              initialDiscordId: me.discordId ?? null,
              inviteNotificationId: inviteKey,
            });
          })
          .catch(() => {});
      }).catch(() => {});
    };

    const openCommunityNotifications = () => {
      showNotifications();
      checkClickedInviteContext();
    };

    const unsubNotify = window.electronAPI?.onCommunityNotifyOpen?.(openCommunityNotifications);
    window.electronAPI?.consumeCommunityNotifyOpen?.().then((pending) => {
      if (pending) {
        openCommunityNotifications();
      } else {
        checkClickedInviteContext();
      }
    }).catch(() => {});

    const unsubLiveNotify = window.electronAPI?.onCommunityLiveNotify?.((event) => {
      if (!isActionableCommunityInviteKind(event?.kind)) return;
      void communityModalRequest<CommunityMeResponse>('/me')
        .then((me) => {
          if (!me || me.discordLinked || me.discordId) return;
          setDiscordMeCache((prev) =>
            prev
              ? {
                  ...prev,
                  discordLinked: false,
                  discordId: null,
                  discordInviteUrl: me.discordInviteUrl ?? prev.discordInviteUrl,
                }
              : null,
          );
          setPendingLiveInviteEvent(event);
        })
        .catch(() => {});
    });

    const openHighlightPrompt = (payload: HighlightPromptPayload) => {
      setCommunitySearch(undefined);
      setProfileRequest(0);
      setDiscoverRequest(0);
      setNotificationRequest(0);
      setCommunityGame(null);
      setHighlightPrompt({ key: Date.now(), payload });
      setView('community');
    };

    const unsubHighlight = window.electronAPI?.onHighlightPrompt?.(openHighlightPrompt);
    window.electronAPI?.consumeHighlightPrompt?.().then((pending) => {
      if (pending) openHighlightPrompt(pending);
    }).catch(() => {});

    return () => {
      if (unsubGame) unsubGame();
      if (unsubUpdated) unsubUpdated();
      if (unsubShot) unsubShot();
      if (unsubNotify) unsubNotify();
      if (unsubLiveNotify) unsubLiveNotify();
      if (unsubHighlight) unsubHighlight();
    };
  }, [fetchGames, showToast, communityModalRequest, showNotifications]);

  // Global ESC key handling for library return
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (pending || view !== 'library')) {
        setView('library');
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [view, pending, setView]);

  // Calculate statistics across all loaded games
  const totalPlaytimeMinutes = useMemo(() => {
    return games.reduce((acc, g) => acc + (g.playtime_minutes || 0), 0);
  }, [games]);

  const completedGamesCount = useMemo(() => {
    return games.filter((g) => g.status === 'completed').length;
  }, [games]);

  const selectedGame = useMemo(() => {
    return games.find((g) => g.id === selectedGameId);
  }, [games, selectedGameId]);

  const { activeGameIds, activeGameTitlesLower, focusedActiveGameId, focusedActiveTitleLower } = useMemo(() => {
    const ids = new Set<number>();
    const titles = new Set<string>();
    let focusedId: number | null = null;
    let focusedTitle: string | null = null;

    if (trackerStatus?.activeGames && trackerStatus.activeGames.length > 0) {
      for (const active of trackerStatus.activeGames) {
        if (active.gameId > 0) ids.add(active.gameId);
        if (active.title) titles.add(active.title.toLowerCase());
      }
      const primary =
        trackerStatus.activeGames.find((g) => g.isFocused) || trackerStatus.activeGames[0];
      if (primary) {
        focusedId = primary.gameId > 0 ? primary.gameId : null;
        focusedTitle = primary.title ? primary.title.toLowerCase() : null;
      }
    } else if (trackerStatus?.activeGameTitle) {
      const lower = trackerStatus.activeGameTitle.toLowerCase();
      titles.add(lower);
      focusedTitle = lower;
    }

    return {
      activeGameIds: ids,
      activeGameTitlesLower: titles,
      focusedActiveGameId: focusedId,
      focusedActiveTitleLower: focusedTitle,
    };
  }, [trackerStatus?.activeGames, trackerStatus?.activeGameTitle]);

  const localInviteGames = useMemo<InviteGameOption[]>(
    () =>
      games.map((g) => ({
        gameKey:
          g.steam_id && Number(g.steam_id) > 0
            ? String(g.steam_id)
            : canonicalNonSteamGameKeyFromTitle(g.title),
        title: g.title,
        steamId: g.steam_id ?? null,
        coverUrl: g.cover_url ?? null,
        bannerUrl: g.banner_url ?? null,
        playtimeMinutes: g.playtime_minutes ?? 0,
      })),
    [games],
  );

  const activeInviteGame = useMemo<InviteGameOption | null>(() => {
    const primary =
      trackerStatus?.activeGames?.find((g) => g.isFocused) ||
      trackerStatus?.activeGames?.[0] ||
      (trackerStatus?.activeGameTitle
        ? { gameId: 0, title: trackerStatus.activeGameTitle }
        : null);
    if (!primary?.title) return null;
    const matched = games.find(
      (g) =>
        (primary.gameId > 0 && g.id === primary.gameId) ||
        g.title.toLowerCase() === primary.title.toLowerCase(),
    );
    if (matched) {
      return {
        gameKey:
          matched.steam_id && Number(matched.steam_id) > 0
            ? String(matched.steam_id)
            : canonicalNonSteamGameKeyFromTitle(matched.title),
        title: matched.title,
        steamId: matched.steam_id ?? null,
        coverUrl: matched.cover_url ?? null,
        bannerUrl: matched.banner_url ?? null,
        playtimeMinutes: matched.playtime_minutes ?? 0,
      };
    }
    return {
      gameKey: canonicalNonSteamGameKeyFromTitle(primary.title),
      title: primary.title,
    };
  }, [trackerStatus?.activeGames, trackerStatus?.activeGameTitle, games]);

  const isGameActive = useCallback(
    (game: Game): boolean => {
      return activeGameIds.has(game.id) || activeGameTitlesLower.has(game.title.toLowerCase());
    },
    [activeGameIds, activeGameTitlesLower]
  );

  const playingGames = useMemo(() => {
    const recentTimeOf = (g: Game) => {
      if (g.last_played_at) {
        const t = new Date(g.last_played_at).getTime();
        if (!isNaN(t)) return t;
      }
      if (g.updated_at) {
        const t = new Date(g.updated_at).getTime();
        if (!isNaN(t)) return t;
      }
      if (g.created_at) {
        const t = new Date(g.created_at).getTime();
        if (!isNaN(t)) return t;
      }
      return 0;
    };

    const activeRank = (g: Game): number => {
      const lower = g.title.toLowerCase();
      if (
        (focusedActiveGameId !== null && g.id === focusedActiveGameId) ||
        (focusedActiveTitleLower !== null && lower === focusedActiveTitleLower)
      ) {
        return 2;
      }
      if (activeGameIds.has(g.id) || activeGameTitlesLower.has(lower)) {
        return 1;
      }
      return 0;
    };

    return games
      .filter((g) => g.status === 'playing')
      .sort((a, b) => {
        // Active running games always first (focused game before background running games)
        const rankDiff = activeRank(b) - activeRank(a);
        if (rankDiff !== 0) return rankDiff;
        const timeDiff = recentTimeOf(b) - recentTimeOf(a);
        if (timeDiff !== 0) return timeDiff;
        return (b.playtime_minutes || 0) - (a.playtime_minutes || 0);
      });
  }, [games, activeGameIds, activeGameTitlesLower, focusedActiveGameId, focusedActiveTitleLower]);

  // Filtered & sorted list for the bottom "Tất cả game" section in the 'all' tab
  const filteredAllGames = useMemo(() => {
    const q = allSearchQuery.trim().toLowerCase();
    const recentTimeOf = (g: Game) => {
      const raw = g.last_played_at || g.updated_at || g.created_at;
      if (!raw) return 0;
      const t = new Date(raw).getTime();
      return isNaN(t) ? 0 : t;
    };

    const list = games.filter((g) => {
      if (allStatusSubFilter !== 'all' && g.status !== allStatusSubFilter) return false;
      if (q) {
        const titleMatch = (g.title || '').toLowerCase().includes(q);
        const exeMatch = (g.exe_name || '').toLowerCase().includes(q);
        if (!titleMatch && !exeMatch) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      switch (allSortBy) {
        case 'title_asc':
          return titleCollator.compare(a.title || '', b.title || '');
        case 'title_desc':
          return titleCollator.compare(b.title || '', a.title || '');
        case 'recent_played': {
          const diff = recentTimeOf(b) - recentTimeOf(a);
          return diff !== 0 ? diff : (b.playtime_minutes || 0) - (a.playtime_minutes || 0);
        }
        case 'rating_desc':
          return (
            (b.user_rating || 0) - (a.user_rating || 0) ||
            (b.playtime_minutes || 0) - (a.playtime_minutes || 0)
          );
        case 'playtime_desc':
        default:
          return (b.playtime_minutes || 0) - (a.playtime_minutes || 0);
      }
    });
  }, [games, allSearchQuery, allStatusSubFilter, allSortBy]);

  const getStatusTabInfo = (status: string) => {
    switch (status) {
      case 'playing':
        return {
          label: 'Gần đây',
          desc: 'Danh sách các tựa game bạn đang tích cực trải nghiệm',
          colorClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
        };
      case 'completed':
        return {
          label: 'Đã phá đảo',
          desc: 'Bộ sưu tập các tựa game bạn đã hoàn thành xuất sắc',
          colorClass: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
        };
      case 'backlog':
        return {
          label: 'Chờ chơi (Wishlist)',
          desc: 'Danh sách các game trong hàng đợi chuẩn bị chơi',
          colorClass: 'border-purple-500/30 bg-purple-500/10 text-purple-400',
        };
      case 'paused':
        return {
          label: 'Tạm dừng',
          desc: 'Các tựa game đang tạm hoãn, dự kiến tiếp tục sau',
          colorClass: 'border-blue-500/30 bg-blue-500/10 text-blue-400',
        };
      case 'dropped':
        return {
          label: 'Bỏ dở',
          desc: 'Các tựa game bạn đã quyết định dừng chơi',
          colorClass: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
        };
      default:
        return {
          label: 'Bộ lọc trò chơi',
          desc: 'Danh sách trò chơi theo bộ lọc hiện tại',
          colorClass: 'border-amd-border bg-amd-card text-white',
        };
    }
  };

  // Navigation handlers
  const handleSelectGame = (id: number) => {
    setView(id);
  };

  const handleBackToLibrary = () => {
    setView('library');
    fetchGames();
  };

  const [pendingDeleteCard, setPendingDeleteCard] = useState<{ id: number; title: string } | null>(null);

  const openAddGameModal = () => {
    setAddGameModalOpen(true);
  };

  const closeAddGameModal = () => {
    setAddGameModalOpen(false);
  };

  const handleGameCreated = async (created: Game) => {
    setAddGameModalOpen(false);
    await fetchGames();
    handleSelectGame(created.id);
  };

  const handleDeleteGameCard = (gameId: number, gameTitle: string) => {
    setPendingDeleteCard({ id: gameId, title: gameTitle });
  };

  const confirmDeleteGameCard = async () => {
    if (!pendingDeleteCard) return;
    const { id } = pendingDeleteCard;
    setPendingDeleteCard(null);
    if (window.electronAPI?.deleteGame) {
      await window.electronAPI.deleteGame(id);
      fetchGames();
    }
  };

  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [selectedGameIds, setSelectedGameIds] = useState<Set<number>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const toggleSelectGame = (gameId: number) => {
    setSelectedGameIds((prev) => {
      const next = new Set(prev);
      if (next.has(gameId)) next.delete(gameId);
      else next.add(gameId);
      return next;
    });
  };

  const handleBulkDeleteGames = async () => {
    if (bulkDeleting || selectedGameIds.size === 0 || !window.electronAPI?.deleteGame) return;
    setBulkDeleting(true);
    try {
      for (const id of selectedGameIds) {
        await window.electronAPI.deleteGame(id);
      }
      setSelectedGameIds(new Set());
      setBulkSelectMode(false);
      fetchGames();
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleGameUpdated = (updatedGame: Game) => {
    setGames((prev) => prev.map((g) => (g.id === updatedGame.id ? updatedGame : g)));
  };

  useEffect(() => {
    const accountKey = authStatus?.profile?.uid || 'local';
    setCompletionSnoozes(loadCompletionReminderSnoozes(accountKey));
  }, [authStatus?.profile?.uid]);

  const completionReminders = useMemo(
    () =>
      findCompletionReminderCandidates(games, {
        activeGameIds,
        snoozedUntilByGameId: completionSnoozes,
      }),
    [games, activeGameIds, completionSnoozes],
  );

  const handleSnoozeCompletionReminder = useCallback(
    (gameId: number) => {
      const accountKey = authStatus?.profile?.uid || 'local';
      setCompletionSnoozes(saveCompletionReminderSnooze(accountKey, gameId));
    },
    [authStatus?.profile?.uid],
  );

  const handleQuickCompletionStatus = useCallback(
    async (game: Game, nextStatus: 'completed' | 'paused' | 'dropped') => {
      if (!window.electronAPI?.updateGame) return;
      setCompletionBusyGameId(game.id);
      try {
        const updated = await window.electronAPI.updateGame(
          game.id,
          nextStatus === 'completed'
            ? { status: 'completed', completed_at: resolveCompletedDateIso(game) }
            : { status: nextStatus },
        );
        handleGameUpdated(updated);
        showToast(
          nextStatus === 'completed'
            ? `Đã đánh dấu "${game.title}" là Đã phá đảo!`
            : nextStatus === 'paused'
              ? `Đã chuyển "${game.title}" sang Tạm dừng (sẽ tự quay lại Gần đây khi bạn mở lại).`
              : `Đã đánh dấu "${game.title}" là Drop (Bỏ dở).`,
        );
        if (authStatus?.loggedIn) {
          window.electronAPI?.syncLibrary?.().catch(() => {});
        }
      } catch (err: any) {
        showToast(err?.message || 'Không thể cập nhật trạng thái game.');
      } finally {
        setCompletionBusyGameId(null);
      }
    },
    [authStatus?.loggedIn],
  );

  // Add a game found via external Steam search — clicking a button first
  // opens the rating/review prompt; the actual add happens on confirm.
  // 'completed' = đã phá đảo (chơi ở máy khác, không có giờ chơi tại đây)
  // 'backlog'   = thêm vào Chờ chơi (Wishlist)
  const [pendingAdd, setPendingAdd] = useState<PendingAddGame | null>(null);
  const [pendingAddBusy, setPendingAddBusy] = useState<boolean>(false);
  const [pendingAddError, setPendingAddError] = useState<string | null>(null);

  const handleAddExternal = (result: WishlistSearchResult, status: 'backlog' | 'completed') => {
    setPendingAddError(null);
    setPendingAdd({
      appId: result.appId,
      name: result.name,
      status,
      source: result.source,
      resultKey: getSearchResultKey(result),
      igdbId: result.igdbId,
      releaseYear: result.releaseYear,
      platformLabel: result.platformLabel,
      posterUrl: result.posterUrl,
      bannerUrl: result.bannerUrl,
    });
  };

  const confirmAddExternal = async (rating: number | null, notes: string) => {
    if (!pendingAdd || !window.electronAPI?.addWishlistGame) return;
    const key = getSearchResultKey(pendingAdd);
    const isNonSteam = isNonSteamSearchResult(pendingAdd);
    setPendingAddBusy(true);
    setPendingAddError(null);
    try {
      await window.electronAPI.addWishlistGame({
        title: pendingAdd.name,
        steamId: isNonSteam ? undefined : pendingAdd.appId,
        source: pendingAdd.source,
        posterUrl: pendingAdd.posterUrl,
        bannerUrl: pendingAdd.bannerUrl,
        status: pendingAdd.status,
        user_rating: rating,
        notes,
      });
      setExternalAdded((prev) => ({ ...prev, [key]: pendingAdd.status }));
      // Drop from external list — the game now lives in the library grid above
      setExternalResults((prev) => prev.filter((r) => getSearchResultKey(r) !== key));
      setNonSteamExternalResults((prev) => prev.filter((r) => getSearchResultKey(r) !== key));
      setPendingAdd(null);
      await fetchGames();
    } catch (err: any) {
      setPendingAddError(err?.message || 'Không thể thêm game vào thư viện');
    } finally {
      setPendingAddBusy(false);
    }
  };

  const handleTourSwitchView = useCallback((nextView: 'library' | 'community') => {
    setCommunitySearch(undefined);
    setCommunityGame(null);
    setView(nextView);
  }, []);

  const handleTourOpenGameDetail = useCallback((gameId: number) => {
    setView(gameId);
  }, []);

  const handleTourSetSettingsOpen = useCallback((open: boolean, tab?: 'hotkey' | 'paths') => {
    setSettingsModalOpen(open);
    if (open && tab) {
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('gv-tour-settings-tab', { detail: { tab } }));
      }, 40);
    }
  }, []);

  const handleTourSetSearchQuery = useCallback((q: string) => {
    setSearchQuery(q);
  }, []);

  const handleTourSetLibraryLayout = useCallback((layout: 'grid' | 'timeline') => {
    setLibraryLayout(layout);
  }, []);

  const handleTourClose = useCallback(() => {
    setFeatureTourOpen(false);
    void fetchGames();
  }, [fetchGames]);

  return (
    <div
      onClickCapture={replayPaperSelection} className="gv-app-shell min-h-screen bg-amd-dark text-amd-text"
      data-view={view}
      aria-busy={pending || undefined}
    >
      <ThemeBackdrop paused={isGamingActive || view === 'detail'} />
      {authStatus?.loggedIn && authStatus.profile?.uid && (
        <ChatDock key={authStatus.profile.uid} uid={authStatus.profile.uid} />
      )}
      {/* Top Navbar */}
      <Navbar
        loggedIn={Boolean(authStatus?.loggedIn)}
        userUid={authStatus?.profile?.uid}
        onOpenShop={openShop}
        onOpenCommunityPost={openCommunityPost}
        onCommunitySearch={setCommunitySearch}
        onAuthChanged={(st) => {
          setAuthStatus(st);
          void refreshOnboardingState();
        }}
        currentView={view}
        isDetailView={view === 'detail'}
        selectedGameTitle={selectedGame?.title}
        onBackToLibrary={handleBackToLibrary}
        onSelectLibraryGame={handleSelectGame}
        onOpenCommunityGame={(game) => {
          setProfileRequest(0);
          setDiscoverRequest(0);
          setCommunityGame(game);
          setCommunitySearch(undefined);
          setView('community');
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        sortBy={sortBy}
        onSortChange={setSortBy}
        totalGames={games.length}
        totalPlaytimeMinutes={totalPlaytimeMinutes}
        completedGamesCount={completedGamesCount}
        trackerStatus={trackerStatus}
        onQuickInviteActiveGame={
          authStatus?.loggedIn ? () => setQuickInviteModalOpen(true) : undefined
        }
        libraryLayout={libraryLayout}
        onLibraryLayoutChange={setLibraryLayout}
        onOpenSyncModal={(tab) => {
          if (tab) setSyncModalTab(tab);
          setSyncModalOpen(true);
        }}
        onOpenAddGameModal={openAddGameModal}
        onOpenWishlistModal={() => setWishlistModalOpen(true)}
        onOpenSettingsModal={() => {
          setSettingsInitialTab(undefined);
          setSettingsModalOpen(true);
        }}
        onOpenAdminModal={() => setAdminCoversModalOpen(true)}
        onOpenBugAndUpdateModal={(tab = 'bugs') => {
          setBugModalTab(tab);
          setBugModalOpen(true);
        }}
        onOpenNotifications={showNotifications}
        unreadCount={unreadCount}
        onOpenFeatureTour={() => {
          setTourCanSkip(true);
          setFeatureTourOpen(true);
        }}
        hasUpdateBadge={updateBanner?.state === 'downloaded' || Boolean(postUpdateInfo?.justUpdated)}
        onEnrichCovers={handleEnrichCovers}
        onScanLocalGames={handleScanLocalGames}
        scanningLocalGames={scanningLocalGames}
        onOpenCommunity={() => {
          setCommunitySearch(undefined);
          setProfileRequest(0);
          setDiscoverRequest(0);
          setCommunityGame(null);
          setNotificationRequest(0);
          setShopRequest(0);
          setView('community');
        }}
        onOpenPower={() => {
          setView('power');
        }}
        onOpenProfile={() => {
          setCommunitySearch(undefined);
          setCommunityGame(null);
          setDiscoverRequest(0);
          setProfileRequest((request) => request + 1);
          setNotificationRequest(0);
          setView('community');
        }}
      />

      {/* Main View Router */}
      <main className="mx-auto max-w-7xl">
        {view === 'library' &&
          authStatus?.loggedIn &&
          !firstRunOpen &&
          !featureTourOpen &&
          completionReminders.length > 0 && (
            <CompletionReminderBanner
              candidates={completionReminders}
              busyGameId={completionBusyGameId}
              onMarkCompleted={(game) => void handleQuickCompletionStatus(game, 'completed')}
              onMarkPaused={(game) => void handleQuickCompletionStatus(game, 'paused')}
              onMarkDropped={(game) => void handleQuickCompletionStatus(game, 'dropped')}
              onOpenDetail={(gameId) => handleSelectGame(gameId)}
              onSnooze={handleSnoozeCompletionReminder}
            />
          )}
        <React.Suspense fallback={<div role="status" aria-busy="true" className="grid min-h-[50vh] place-items-center"><Loader2 className="h-8 w-8 animate-spin text-amd-red" /></div>}>
        {view === 'community' ? (
          <CommunityView
            initialData={page.data}
            searchRequest={communitySearch}
            onBack={() => setView('library')}
            authStatus={authStatus}
            initialGame={communityGame}
            profileRequest={profileRequest}
            notificationRequest={notificationRequest}
            onUnreadCountChange={setUnreadCount}
            discoverRequest={discoverRequest}
            shopRequest={shopRequest}
            highlightPrompt={highlightPrompt}
            onLocalGame={handleSelectGame}
          />
        ) : view === 'power' ? (
          <PowerStatsView
            initialData={page.data}
            onSelectGame={handleSelectGame}
            onOpenOverlaySettings={() => {
              setSettingsInitialTab('overlay');
              setSettingsModalOpen(true);
            }}
          />
        ) : view === 'detail' ? (
          <GameDetail
            key={page.id}
            initialData={page.data}
            gameId={page.id}
            onBack={handleBackToLibrary}
            onGameUpdated={handleGameUpdated}
            onShowToast={showToast}
            onOpenCommunity={(game) => {
              setProfileRequest(0);
              setDiscoverRequest(0);
              setCommunityGame(game);
              setCommunitySearch(undefined);
              setView('community');
            }}
          />
        ) : null}
        {/* Library Grid View (kept mounted so switching tabs back is instant) */}
        <div className={view === 'library' ? 'px-6 pt-4 pb-8' : 'hidden'} hidden={view !== 'library'}>
            {loading ? (
              <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3">
                <Loader2 className="h-8 w-8 animate-spin text-amd-red" />
                <p className="text-xs text-amd-muted">Đang nạp thư viện trò chơi...</p>
              </div>
            ) : games.length === 0 && externalResults.length === 0 ? (
              /* Empty Library State */
              <div className="flex min-h-[55vh] flex-col items-center justify-center rounded-3xl border border-amd-border bg-amd-card/50 p-12 text-center backdrop-blur-sm">
                <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-amd-red/10 border border-amd-red/30 shadow-lg shadow-amd-red/10">
                  <Gamepad2 className="h-8 w-8 text-amd-red" />
                </div>
                <h3 className="text-lg font-bold text-white">Chưa có trò chơi nào trong thư viện</h3>
                <p className="mt-1.5 max-w-md text-xs text-amd-muted">
                  {searchQuery || statusFilter !== 'all'
                    ? 'Không tìm thấy trò chơi phù hợp với bộ lọc hiện tại. Thử xóa tìm kiếm hoặc chuyển tab.'
                    : 'Thêm game mới để bắt đầu theo dõi giờ chơi và ảnh chụp trên mọi GPU.'}
                </p>

                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={scanningLocalGames}
                    onClick={handleScanLocalGames}
                    className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-bold text-emerald-300 hover:border-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50 transition-all"
                  >
                    {scanningLocalGames ? (
                      <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                    ) : (
                      <Search className="h-4 w-4 text-emerald-400" />
                    )}
                    <span>{scanningLocalGames ? 'Đang quét game trên máy...' : 'Quét game trên máy'}</span>
                  </button>
                  <button
                    onClick={openAddGameModal}
                    className="flex items-center gap-2 rounded-xl border border-amd-border bg-amd-card px-4 py-2.5 text-xs font-bold text-amd-text hover:border-amd-red hover:bg-amd-card-hover transition-all"
                  >
                    <Plus className="h-4 w-4 text-amd-red" />
                    <span>Thêm game thủ công</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCommunitySearch(undefined);
                      setProfileRequest(0);
                      setCommunityGame(null);
                      setNotificationRequest(0);
                      setDiscoverRequest((request) => request + 1);
                      setView('community');
                    }}
                    className="flex items-center gap-2 rounded-xl border border-amd-red/40 bg-amd-red/10 px-4 py-2.5 text-xs font-bold text-white hover:border-amd-red hover:bg-amd-red/20 transition-all"
                  >
                    <Compass className="h-4 w-4 text-amd-red" />
                    <span>Gợi ý game (Top game)</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {libraryLayout === 'timeline' ? (
                  /* Timeline Tree / Column View */
                  <TimelineView
                    games={games}
                    onSelectGame={handleSelectGame}
                    trackerStatus={trackerStatus}
                    searchQuery={searchQuery}
                    statusFilter={statusFilter}
                  />
                ) : statusFilter !== 'all' ? (
                  /* Single Status Filter Grid View */
                  <div>
                    {/* Filter Banner */}
                    <div className="mb-6 flex items-center justify-between border-b border-amd-border pb-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amd-border bg-amd-card text-white">
                          <Gamepad2 className="h-5 w-5 text-amd-red" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h2 className="text-lg font-bold text-white">
                              {getStatusTabInfo(statusFilter).label}
                            </h2>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                                getStatusTabInfo(statusFilter).colorClass
                              }`}
                            >
                              {games.length} game
                            </span>
                          </div>
                          <p className="text-xs text-amd-muted">
                            {getStatusTabInfo(statusFilter).desc}
                          </p>
                        </div>
                      </div>

                      <button
                        onClick={() => setStatusFilter('all')}
                        className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-3.5 py-2 text-xs font-semibold text-amd-muted hover:border-amd-red hover:text-white transition-all"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        <span>Xem trang chủ (Tất cả)</span>
                      </button>
                    </div>

                    {games.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-4">
                        {games.map((game) => (
                          <GameCard
                            key={game.id}
                            game={game}
                            isActive={isGameActive(game)}
                            onSelect={handleSelectGame}
                            onDelete={handleDeleteGameCard}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-amd-border bg-amd-card/30 p-8 text-center text-xs text-amd-muted">
                        Không có trò chơi nào trong mục này.
                      </div>
                    )}
                  </div>
                ) : (
                  /* Home Page ("Tất cả" tab): Top row = Game chơi gần đây, Bottom = All games grid with search & A-Z filter */
                  <div className="gv-library-home">
                    {(() => {
                      const bulkDeleteActions = games.length > 0 ? (
                        !bulkSelectMode ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedGameIds(new Set());
                              setBulkSelectMode(true);
                            }}
                            className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-2.5 py-1 text-[11px] font-medium text-amd-muted transition-colors hover:border-amd-red/60 hover:text-white"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Chọn nhiều để xóa</span>
                          </button>
                        ) : (
                          <>
                            <span className="text-[11px] text-amd-muted">
                              Đã chọn <strong className="text-white">{selectedGameIds.size}</strong> game
                            </span>
                            <button
                              type="button"
                              disabled={bulkDeleting || selectedGameIds.size === 0}
                              onClick={() => void handleBulkDeleteGames()}
                              className="flex items-center gap-1 rounded-lg bg-amd-red px-2.5 py-1 text-[11px] font-bold text-white transition-colors hover:bg-gv-accent-deep disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>{bulkDeleting ? 'Đang xóa...' : `Xóa đã chọn (${selectedGameIds.size})`}</span>
                            </button>
                            <button
                              type="button"
                              disabled={bulkDeleting}
                              onClick={() => {
                                setBulkSelectMode(false);
                                setSelectedGameIds(new Set());
                              }}
                              className="rounded-lg border border-amd-border bg-amd-card px-2.5 py-1 text-[11px] font-medium text-amd-muted hover:text-white"
                            >
                              Hủy
                            </button>
                          </>
                        )
                      ) : null;

                      return (
                        <>
                          {/* Fallback bulk select toolbar when Recent Games row is empty */}
                          {playingGames.length === 0 && bulkDeleteActions && (
                            <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
                              {bulkDeleteActions}
                            </div>
                          )}

                          {/* Row 1: Game chơi gần đây */}
                          {playingGames.length > 0 ? (
                            <GameRowSection
                              id="section-playing"
                              title="Game chơi gần đây"
                              subtitle="Sắp xếp theo thứ tự chơi gần đây nhất"
                              icon={<Flame className="h-4 w-4 text-amd-red" />}
                              badgeLabel="Gần đây"
                              badgeColorClass="border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                              games={playingGames}
                              activeGameTitle={trackerStatus?.activeGameTitle}
                              activeGames={trackerStatus?.activeGames}
                              onSelectGame={handleSelectGame}
                              onDeleteGame={handleDeleteGameCard}
                              onFilterToThisStatus={() => setStatusFilter('playing')}
                              selectionMode={bulkSelectMode}
                              selectedGameIds={selectedGameIds}
                              onToggleSelectGame={toggleSelectGame}
                              headerActions={bulkDeleteActions}
                            />
                          ) : (
                            !searchQuery && games.length > 0 && (
                              <div className="mb-6 rounded-xl border border-dashed border-amd-border bg-amd-card/40 p-4 text-center">
                                <p className="text-xs text-amd-muted">
                                  Chưa có game nào trong danh sách Gần đây.
                                </p>
                              </div>
                            )
                          )}
                        </>
                      );
                    })()}

                    {/* Divider separating Recent Games from All Games */}
                    <div className="my-8 flex items-center gap-4">
                      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-amd-border to-amd-border" />
                      <span className="text-[11px] font-bold uppercase tracking-widest text-amd-muted">
                        Toàn bộ thư viện
                      </span>
                      <div className="h-px flex-1 bg-gradient-to-l from-transparent via-amd-border to-amd-border" />
                    </div>

                    {/* Bottom Section: All Games Grid + Search & Sort (A-Z, etc.) */}
                    <section id="section-all-games">
                      <div className="gv-library-heading mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amd-border bg-amd-card text-white">
                            <Library className="h-5 w-5 text-amd-red" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h2 className="text-lg font-bold text-white">Tất cả game</h2>
                              <span className="rounded-full border border-amd-border bg-amd-card px-2.5 py-0.5 text-xs font-bold text-amd-text">
                                {filteredAllGames.length} game
                              </span>
                            </div>
                            <p className="text-xs text-amd-muted">
                              Hiển thị toàn bộ các tựa game trong thư viện của bạn
                            </p>
                          </div>
                        </div>

                        {/* Search & Filter Toolbar */}
                        <div className="gv-library-tools flex flex-wrap items-center gap-2.5">
                          <div className="relative flex-1 sm:w-64 sm:flex-initial">
                            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-amd-muted">
                              <Search className="h-3.5 w-3.5" />
                            </div>
                            <input
                              type="text"
                              value={allSearchQuery}
                              onChange={(e) => setAllSearchQuery(e.target.value)}
                              aria-label="Tìm game trong thư viện"
                              placeholder="Tìm game trong thư viện..."
                              className="w-full rounded-lg border border-amd-border bg-amd-card py-2 pl-9 pr-8 text-xs text-amd-text placeholder-amd-muted outline-none transition-all focus:border-amd-red focus:ring-1 focus:ring-amd-red"
                            />
                            {allSearchQuery && (
                              <button
                                type="button"
                                onClick={() => setAllSearchQuery('')}
                                className="absolute inset-y-0 right-0 flex items-center pr-2.5 text-amd-muted hover:text-white"
                                title="Xóa tìm kiếm"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>

                          <select
                            value={allStatusSubFilter}
                            onChange={(e) => setAllStatusSubFilter(e.target.value)}
                            className="cursor-pointer rounded-lg border border-amd-border bg-amd-card px-2.5 py-2 text-xs text-amd-text outline-none transition-colors hover:border-amd-red focus:border-amd-red"
                            title="Lọc theo trạng thái"
                          >
                            <option value="all" className="bg-amd-card text-amd-text">Tất cả trạng thái</option>
                            <option value="playing" className="bg-amd-card text-amd-text">Gần đây</option>
                            <option value="completed" className="bg-amd-card text-amd-text">Đã phá đảo</option>
                            <option value="backlog" className="bg-amd-card text-amd-text">Chờ chơi</option>
                            <option value="paused" className="bg-amd-card text-amd-text">Tạm dừng</option>
                            <option value="dropped" className="bg-amd-card text-amd-text">Bỏ dở</option>
                          </select>

                          <div className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-2.5 py-2">
                            <SlidersHorizontal className="h-3.5 w-3.5 text-amd-muted shrink-0" />
                            <select
                              value={allSortBy}
                              onChange={(e) => setAllSortBy(e.target.value)}
                              className="cursor-pointer bg-transparent text-xs text-amd-text outline-none"
                              title="Sắp xếp danh sách"
                            >
                              <option value="title_asc" className="bg-amd-card text-amd-text">Tên (A - Z)</option>
                              <option value="title_desc" className="bg-amd-card text-amd-text">Tên (Z - A)</option>
                              <option value="playtime_desc" className="bg-amd-card text-amd-text">Thời gian chơi nhiều nhất</option>
                              <option value="recent_played" className="bg-amd-card text-amd-text">Mới chơi gần đây</option>
                              <option value="rating_desc" className="bg-amd-card text-amd-text">Điểm đánh giá cao nhất</option>
                            </select>
                          </div>

                          <button
                            type="button"
                            disabled={scanningLocalGames}
                            onClick={handleScanLocalGames}
                            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300 transition-all hover:border-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50"
                            title="Cố gắng quét game từ Steam, Epic, GOG, Riot, Xbox, Windows/GPU. Game ngoài Steam & Epic có thể không quét được sẵn và sẽ tự động phát hiện khi mở game."
                          >
                            {scanningLocalGames ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                            ) : (
                              <Search className="h-3.5 w-3.5 text-emerald-400" />
                            )}
                            <span>{scanningLocalGames ? 'Đang quét...' : 'Quét game trên máy'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={scanningAllSaves}
                            onClick={handleScanAndBackupAllSaves}
                            className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-bold text-sky-300 transition-all hover:border-sky-400 hover:bg-sky-500/20 disabled:opacity-50"
                            title="Tự quét thư mục save cho toàn bộ game offline trong thư viện, backup những game tìm thấy và đẩy lên Google Drive (game nào không tìm thấy có thể chọn thủ công sau)."
                          >
                            {scanningAllSaves ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                            ) : (
                              <HardDrive className="h-3.5 w-3.5 text-sky-400" />
                            )}
                            <span>{scanningAllSaves ? 'Đang quét save...' : 'Quét & Backup Save'}</span>
                          </button>
                        </div>
                      </div>

                      {filteredAllGames.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-4">
                          {filteredAllGames.map((game) => (
                            <GameCard
                              key={game.id}
                              game={game}
                              isActive={isGameActive(game)}
                              onSelect={handleSelectGame}
                              onDelete={handleDeleteGameCard}
                            />
                          ))}
                        </div>
                      ) : (
                        <div className="rounded-2xl border border-dashed border-amd-border bg-amd-card/30 p-8 text-center text-xs text-amd-muted">
                          <p>Không tìm thấy trò chơi nào khớp với bộ lọc hiện tại.</p>
                          {(allSearchQuery || allStatusSubFilter !== 'all') && (
                            <button
                              type="button"
                              onClick={() => {
                                setAllSearchQuery('');
                                setAllStatusSubFilter('all');
                              }}
                              className="mt-3 rounded-lg border border-amd-border bg-amd-card px-3 py-1.5 text-xs font-semibold text-white hover:border-amd-red"
                            >
                              Xóa bộ lọc
                            </button>
                          )}
                        </div>
                      )}
                    </section>
                  </div>
                )}

                {/* External Steam & On-Demand Non-Steam Results — add games played elsewhere as 'Đã phá đảo' or Wishlist */}
                {searchQuery.trim().length >= 2 && (
                  <div className="mt-8">
                    <div className="mb-3 flex items-center gap-2">
                      <Search className="h-4 w-4 text-amd-muted" />
                      <h3 className="text-sm font-bold text-white">
                        Không có trong thư viện? Kết quả trên Steam &amp; Non-Steam
                      </h3>
                      {externalSearching && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amd-muted" />
                      )}
                    </div>

                    {externalError && (
                      <div className="mb-3 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-400">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>{externalError}</span>
                      </div>
                    )}

                    {(() => {
                      const renderExternalRow = (r: WishlistSearchResult) => {
                        const rowKey = getSearchResultKey(r);
                        const isNonSteam = isNonSteamSearchResult(r);
                        const added = externalAdded[rowKey];
                        const thumb = getCatalogThumbSrc(r);
                        return (
                          <div
                            key={rowKey}
                            className={`flex items-center gap-3 rounded-xl border bg-amd-card p-2.5 transition-all ${
                              isNonSteam
                                ? 'border-amber-500/25 hover:border-amber-400/55'
                                : 'border-amd-border hover:border-amd-red/50'
                            }`}
                          >
                            <div className="h-[52px] w-[93px] shrink-0 overflow-hidden rounded-md border border-amd-border bg-amd-dark">
                              {thumb && (
                                <img
                                  src={thumb}
                                  alt={r.name}
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                  onError={(e) => handleExternalImgError(e, r)}
                                />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-sm font-bold text-white" title={r.name}>
                                  {r.name}
                                </p>
                                {isNonSteam && (
                                  <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                                    Non-Steam
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-amd-muted">
                                {isNonSteam ? formatNonSteamMeta(r) : `Steam AppID: ${r.appId}`} — chơi ở máy khác thì thêm &amp; đánh dấu đã phá đảo
                              </p>
                            </div>
                            {added ? (
                              <span className="flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-2 text-xs font-bold text-emerald-400">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Đã thêm</span>
                              </span>
                            ) : (
                              <div className="flex shrink-0 items-center gap-2">
                                <button
                                  onClick={() => {
                                    setProfileRequest(0);
                                    setDiscoverRequest(0);
                                    setCommunityGame({
                                      gameKey: isNonSteam
                                        ? canonicalNonSteamGameKeyFromTitle(r.name)
                                        : String(r.appId),
                                      title: r.name,
                                      steamId: isNonSteam ? null : r.appId,
                                      coverUrl: r.posterUrl || r.headerUrl,
                                    });
                                    setCommunitySearch(undefined);
                                    setView('community');
                                  }}
                                  className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-bold text-sky-400 transition-all hover:bg-sky-500 hover:text-white"
                                  title="Xem cộng đồng có ai chơi chưa và đọc review"
                                >
                                  <Users className="h-3.5 w-3.5" />
                                  <span>Xem review</span>
                                </button>
                                <button
                                  onClick={() => handleAddExternal(r, 'completed')}
                                  className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amd-red to-[#e02424] px-3 py-2 text-xs font-bold text-white shadow hover:brightness-110"
                                  title="Đã chơi game này (máy khác) — thêm vào thư viện với trạng thái Đã phá đảo"
                                >
                                  <Trophy className="h-3.5 w-3.5" />
                                  <span>Đã phá đảo</span>
                                </button>
                                <button
                                  onClick={() => handleAddExternal(r, 'backlog')}
                                  className="flex items-center gap-1.5 rounded-lg border border-purple-400/40 bg-purple-600/15 px-3 py-2 text-xs font-bold text-purple-300 transition-all hover:bg-purple-600 hover:text-white"
                                  title="Chưa chơi — thêm vào danh sách Chờ chơi (Wishlist)"
                                >
                                  <BookmarkPlus className="h-3.5 w-3.5" />
                                  <span>Chờ chơi</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      };
                      return (
                        <div className="space-y-4">
                          {externalResults.length > 0 ? (
                            <div className="space-y-2">
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                                  Steam
                                </span>
                                <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                                  {externalResults.length}
                                </span>
                              </div>
                              <div className="space-y-2">{externalResults.map(renderExternalRow)}</div>
                            </div>
                          ) : !externalSearching && !externalError ? (
                            <p className="text-xs text-amd-muted">
                              Không tìm thấy game nào trùng khớp trên Steam.
                            </p>
                          ) : null}

                          {window.electronAPI?.searchNonSteamGames && (
                            <div className="space-y-2 border-t border-amd-border/80 pt-3">
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                                  Non-Steam • Epic, PC, Console
                                </span>
                                {nonSteamExternalSearched && (
                                  <span className="rounded border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                                    {nonSteamExternalResults.length}
                                  </span>
                                )}
                              </div>
                              {!nonSteamExternalSearched && !nonSteamExternalSearching ? (
                                <button
                                  type="button"
                                  onClick={handleSearchNonSteamExternal}
                                  className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-300 transition-colors hover:bg-amber-500/20 hover:text-amber-200"
                                >
                                  <Search className="h-3.5 w-3.5" />
                                  <span>Tìm thêm Non-Steam (Epic, Minecraft, Console...)</span>
                                </button>
                              ) : nonSteamExternalSearching ? (
                                <div className="flex items-center gap-2 text-xs text-amber-300">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  <span>Đang tìm mục Non-Steam...</span>
                                </div>
                              ) : nonSteamExternalResults.length > 0 ? (
                                <div className="space-y-2">{nonSteamExternalResults.map(renderExternalRow)}</div>
                              ) : (
                                <p className="text-xs text-amd-muted">
                                  Không tìm thấy game Non-Steam nào trùng khớp.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </>
            )}
          </div>
        </React.Suspense>
      </main>

      {/* Sync Modal */}
      <SyncModal
        isOpen={syncModalOpen}
        initialTab={syncModalTab}
        onClose={() => setSyncModalOpen(false)}
        onSuccess={() => fetchGames()}
      />

      {/* Add Game Modal (Steam search + manual fallback) */}
      <AddGameModal
        isOpen={addGameModalOpen}
        onClose={closeAddGameModal}
        onCreated={handleGameCreated}
        onScanLocalGames={handleScanLocalGames}
        scanningLocalGames={scanningLocalGames}
      />

      <ConfirmModal
        isOpen={Boolean(pendingDeleteCard)}
        title="Xóa trò chơi khỏi thư viện"
        message={
          pendingDeleteCard
            ? `Bạn có chắc chắn muốn xóa "${pendingDeleteCard.title}" khỏi thư viện GameVault không?\n\n(Chỉ xóa dữ liệu khỏi app, không ảnh hưởng file game thực tế)`
            : ''
        }
        confirmText="Xóa khỏi thư viện"
        onConfirm={confirmDeleteGameCard}
        onCancel={() => setPendingDeleteCard(null)}
      />

      <ScanReviewModal
        isOpen={Boolean(scanPreview)}
        preview={scanPreview}
        busy={scanReviewBusy}
        onConfirm={handleConfirmScanReview}
        onCancel={() => !scanReviewBusy && setScanPreview(null)}
      />

      {/* Wishlist Search Modal ('Chờ chơi') */}
      <WishlistModal
        isOpen={wishlistModalOpen}
        onClose={() => setWishlistModalOpen(false)}
        onAdded={() => fetchGames()}
        onOpenGame={(id) => {
          setWishlistModalOpen(false);
          handleSelectGame(id);
        }}
      />

      {/* Settings & Hotkey Customization Modal */}
      <SettingsModal
        isOpen={settingsModalOpen}
        initialTab={settingsInitialTab}
        onClose={() => {
          setSettingsModalOpen(false);
          setSettingsInitialTab(undefined);
        }}
        onSaved={() => {
          fetchGames();
        }}
        onOpenSyncCenter={() => {
          setSettingsModalOpen(false);
          setSettingsInitialTab(undefined);
          setSyncModalOpen(true);
        }}
      />

      {/* Admin Game Covers Management Modal */}
      <AdminCoversModal
        isOpen={adminCoversModalOpen}
        onClose={() => setAdminCoversModalOpen(false)}
        onCoversChanged={() => fetchGames()}
      />

      {/* Bug Report & Changelog Modal */}
      {electricityIntroPending && onboardingChecked && !firstRunOpen && !loading && (
        <ElectricityIntroDialog
          onComplete={() => {
            try {
              localStorage.setItem(ELECTRICITY_INTRO_STORAGE_KEY, '1');
            } catch {}
            setElectricityIntroPending(false);
          }}
        />
      )}
      {!electricityIntroPending && themeIntroPending && onboardingChecked && !firstRunOpen && !loading && (
        <ThemeUpdateIntroDialog
          onComplete={() => {
            try {
              localStorage.setItem(THEME_UPDATE_INTRO_STORAGE_KEY, '1');
            } catch {}
            setThemeIntroPending(false);
            setBugModalOpen(false);
            if (postUpdateInfo?.justUpdated) {
              void window.electronAPI?.acknowledgePostUpdate?.(postUpdateInfo.currentVersion);
              setPostUpdateInfo((prev) => (prev ? { ...prev, justUpdated: false } : null));
            }
          }}
          onOpenShop={() => {
            // Defer one frame after dialog close so ViewTransition + CommunityView mount don't hitch.
            requestAnimationFrame(() => {
              React.startTransition(() => openShop());
            });
          }}
        />
      )}
      {themeDemo && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/15 bg-black/85 px-4 py-2 text-sm text-white shadow-2xl"
        >
          <span>
            Đang xem thử <strong>{themeDemo.name}</strong> · <b>{themeDemo.secondsLeft}s</b>
          </span>
          <button
            type="button"
            onClick={() => finishThemeDemo(true)}
            className="rounded-full bg-amd-red px-3 py-1 text-xs font-bold text-white hover:bg-amd-red-hover"
          >
            Quay lại Cửa hàng
          </button>
        </div>
      )}
      <BugAndUpdateModal
        isOpen={bugModalOpen && !electricityIntroPending && !themeIntroPending}
        initialTab={bugModalTab}
        postUpdateInfo={postUpdateInfo}
        onAcknowledgePostUpdate={(version) => {
          void window.electronAPI?.acknowledgePostUpdate?.(version);
          setPostUpdateInfo((prev) => (prev ? { ...prev, justUpdated: false } : null));
        }}
        onClose={() => setBugModalOpen(false)}
        onToast={showToast}
      />

      {/* Mandatory 2-step first-run onboarding */}
      {firstRunOpen && (
        <FirstRunSetupModal
          loggedIn={!!authStatus?.loggedIn}
          userEmail={authStatus?.profile?.email}
          mediaBaseDir={firstRunPaths.mediaBaseDir}
          screenshotsDir={firstRunPaths.screenshotsDir}
          vaultRoot={firstRunPaths.vaultRoot}
          hddMode={firstRunPaths.hddMode}
          screenshotEnabled={firstRunPaths.screenshotEnabled}
          screenshotHotkey={firstRunPaths.screenshotHotkey}
          appStartupEnabled={firstRunPaths.appStartupEnabled}
          fpsAutoCaptureEnabled={firstRunPaths.fpsAutoCaptureEnabled}
          fpsAutoShareEnabled={firstRunPaths.fpsAutoShareEnabled}
          autoScanGames={firstRunPaths.autoScanGames}
          hasCloudGames={hasCloudGames}
          onHddModeChange={(enabled) => setFirstRunPaths((p) => ({ ...p, hddMode: enabled }))}
          onScreenshotEnabledChange={(enabled) => setFirstRunPaths((p) => ({ ...p, screenshotEnabled: enabled }))}
          onScreenshotHotkeyChange={(hotkey) => setFirstRunPaths((p) => ({ ...p, screenshotHotkey: hotkey }))}
          onAppStartupChange={(enabled) => setFirstRunPaths((p) => ({ ...p, appStartupEnabled: enabled }))}
          onFpsAutoCaptureChange={(enabled) => setFirstRunPaths((p) => ({ ...p, fpsAutoCaptureEnabled: enabled }))}
          onFpsAutoShareChange={(enabled) => setFirstRunPaths((p) => ({ ...p, fpsAutoShareEnabled: enabled }))}
          onAutoScanGamesChange={(enabled) => setFirstRunPaths((p) => ({ ...p, autoScanGames: enabled }))}
          onFieldChange={(field, value) => {
            if (field === 'media') setFirstRunPaths((p) => ({ ...p, mediaBaseDir: value }));
            else if (field === 'screenshots') setFirstRunPaths((p) => ({ ...p, screenshotsDir: value }));
            else setFirstRunPaths((p) => ({ ...p, vaultRoot: value }));
          }}
          onBrowseFolder={handleFirstRunBrowse}
          onGoogleLogin={handleFirstRunLogin}
          onComplete={handleFirstRunComplete}
        />
      )}

      {/* Rating/review prompt before adding a game from external search */}
      <AddGameDetailsModal
        pending={pendingAdd}
        busy={pendingAddBusy}
        error={pendingAddError}
        onClose={() => setPendingAdd(null)}
        onConfirm={confirmAddExternal}
      />

      {/* Discord-style In-app Auto-Update Banner (downloading + ready + error) */}
      {updateBanner && !updateBanner.dismissed && (
        <div
          className={`fixed bottom-6 left-6 z-50 w-80 rounded-xl border bg-amd-card p-3.5 text-xs text-white shadow-2xl ${
            updateBanner.state === 'error' ? 'border-rose-500/40' : 'border-emerald-500/40'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-bold text-white">
                {updateBanner.state === 'downloaded'
                  ? `Bản cập nhật${
                      updateBanner.version ? ` v${updateBanner.version}` : ''
                    } đã sẵn sàng!`
                  : updateBanner.state === 'error'
                  ? `Lỗi cập nhật${updateBanner.version ? ` v${updateBanner.version}` : ''}`
                  : `Đang tải bản cập nhật${
                      updateBanner.version ? ` v${updateBanner.version}` : ''
                    }...`}
              </p>
              {updateBanner.state === 'downloaded' && (
                <p className="mt-1 text-[11px] text-amd-muted">
                  Tự cài ngầm khi thoát hẳn, hoặc khởi động lại để dùng ngay.
                </p>
              )}
              {updateBanner.state === 'error' && (
                <p className="mt-1 text-[11px] text-rose-300">
                  {updateBanner.message || 'Không thể tải bản cập nhật.'}
                </p>
              )}
              {(updateBanner.state === 'available' || updateBanner.state === 'downloading') && (
                <div className="mt-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#242838]">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${Math.max(5, updateBanner.percent ?? 0)}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-amd-muted">
                    {typeof updateBanner.percent === 'number' ? `${updateBanner.percent}%` : 'Đang chuẩn bị...'}
                  </p>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setUpdateBanner((prev) => (prev ? { ...prev, dismissed: true } : null))}
              className="text-zinc-400 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {updateBanner.state === 'error' && (
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.electronAPI?.checkForUpdates?.()}
                className="flex-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-500 transition-colors"
              >
                Thử lại
              </button>
            </div>
          )}
          {updateBanner.state === 'downloaded' && (
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.electronAPI?.installUpdate?.()}
                className="flex-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
              >
                Cập nhật &amp; Khởi động lại
              </button>
              <button
                type="button"
                onClick={() => {
                  setBugModalTab('updates');
                  setBugModalOpen(true);
                }}
                className="rounded-lg border border-amd-border bg-[#202433] px-2.5 py-1.5 text-xs font-semibold text-[#cbd5e1] hover:text-white transition-colors"
              >
                Đã fix gì?
              </button>
            </div>
          )}
        </div>
      )}

      <DiscordLinkModal
        open={discordLinkModal.open}
        reason={discordLinkModal.reason}
        discordInviteUrl={discordLinkModal.discordInviteUrl}
        discordOAuthEnabled={Boolean(discordLinkModal.discordOAuthEnabled)}
        initialDiscordId={discordLinkModal.initialDiscordId}
        request={communityModalRequest}
        openExternal={(url) => window.electronAPI?.openExternalUrl?.(url)}
        onLinked={(res) => {
          const uid = authStatus?.profile?.uid;
          if (uid) {
            setDiscordMeCache((prev) => ({
              uid,
              discordLinked: Boolean(res.discordLinked),
              discordId: res.discordId ?? null,
              discordInviteUrl: prev?.discordInviteUrl ?? discordLinkModal.discordInviteUrl,
            }));
          }
          if (discordLinkModal.postUpdateVersion) {
            setDismissedPostUpdateDiscordVersions((prev) =>
              prev.includes(discordLinkModal.postUpdateVersion!)
                ? prev
                : [...prev, discordLinkModal.postUpdateVersion!],
            );
            setPendingPostUpdateDiscordPrompt(null);
          }
          setPendingLiveInviteEvent(null);
          if (!discordLinkModal.discordInviteUrl) {
            setDiscordLinkModal((prev) => ({ ...prev, open: false }));
          }
          showToast('✅ Đã liên kết Discord thành công!');
        }}
        onClose={() => {
          if (discordLinkModal.reason === 'post_update' && discordLinkModal.postUpdateVersion) {
            setDismissedPostUpdateDiscordVersions((prev) =>
              prev.includes(discordLinkModal.postUpdateVersion!)
                ? prev
                : [...prev, discordLinkModal.postUpdateVersion!],
            );
            setPendingPostUpdateDiscordPrompt(null);
          }
          if (discordLinkModal.reason === 'received_invite' && discordLinkModal.inviteNotificationId) {
            setDismissedInviteIds((prev) =>
              prev.includes(discordLinkModal.inviteNotificationId!)
                ? prev
                : [...prev, discordLinkModal.inviteNotificationId!],
            );
          }
          if (discordLinkModal.reason === 'login' && authStatus?.profile?.uid) {
            const loginUid = authStatus.profile.uid;
            setDismissedLoginDiscordUids((prev) =>
              prev.includes(loginUid) ? prev : [...prev, loginUid],
            );
          }
          setPendingLiveInviteEvent(null);
          setDiscordLinkModal((prev) => ({ ...prev, open: false }));
        }}
      />

      <GameInviteModal
        open={quickInviteModalOpen}
        initialGame={activeInviteGame}
        localGames={localInviteGames}
        formatLocalUrl={(url) => formatDisplayUrl(url, { thumb: true, width: 160 }) || ''}
        request={communityModalRequest}
        onSent={(res, gameTitle) => {
          if (res.broadcastAll) {
            showToast(
              res.discordSent
                ? `📢 Đã gửi mời tổng @everyone cho ${gameTitle} trên Discord!`
                : `Không thể gửi mời tổng @everyone lên Discord lúc này. Vui lòng thử lại sau.`,
            );
          } else {
            showToast(
              res.discordSent
                ? `🎮 Đã mời ${res.invitedCount} người chơi ${gameTitle} qua thông báo & Discord!`
                : `🎮 Đã mời ${res.invitedCount} người chơi ${gameTitle} trong GameVault.`,
            );
          }
        }}
        onClose={() => setQuickInviteModalOpen(false)}
      />

      <FeatureTourOverlay
        isOpen={featureTourOpen}
        canSkip={tourCanSkip}
        currentView={view === 'power' ? 'library' : view}
        selectedGameId={selectedGameId}
        searchQuery={searchQuery}
        isLoggedIn={Boolean(authStatus?.loggedIn)}
        addGameModalOpen={addGameModalOpen}
        bugModalOpen={bugModalOpen}
        pausedByModal={addGameModalOpen || bugModalOpen || syncModalOpen || wishlistModalOpen || discordLinkModal.open || quickInviteModalOpen || view === 'power'}
        onSwitchView={handleTourSwitchView}
        onOpenGameDetail={handleTourOpenGameDetail}
        onSetLibraryLayout={handleTourSetLibraryLayout}
        onRefreshGames={fetchGames}
        onSetSettingsOpen={handleTourSetSettingsOpen}
        onSetSearchQuery={handleTourSetSearchQuery}
        onClose={handleTourClose}
      />

      {/* Real-time Floating Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-3 rounded-xl border border-red-500/40 bg-amd-card/95 px-4 py-3 text-sm text-white shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-3 duration-200" style={{ right: 'var(--chat-toast-right, 24px)' }}>
          <Sparkles className="h-4 w-4 text-red-400 animate-pulse" />
          <span className="font-medium">{toastMsg}</span>
          <button
            onClick={() => setToastMsg(null)}
            className="ml-2 text-zinc-400 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
