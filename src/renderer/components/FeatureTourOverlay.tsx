import React, { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  X,
  Sparkles,
  CheckCircle2,
  Camera,
  Search,
  Lock,
  ZoomIn,
  Circle,
} from 'lucide-react';

export interface TourStep {
  id: string;
  view: 'library' | 'detail' | 'community';
  communityTab?: 'feed' | 'discover' | 'monthly';
  selector: string;
  expandSelector?: string;
  readOnly?: boolean;
  badge: string;
  title: string;
  description: string;
  actionHint?: string;
  tip?: string;
}

export const FEATURE_TOUR_STORAGE_KEY = 'gv_feature_tour_v1_seen';

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'settings-hotkey',
    view: 'library',
    selector: '[data-tour="settings-hotkey-area"]',
    badge: 'Bước 1/11 • Chụp màn hình & Drive',
    title: 'Gắn phím chụp màn hình & Bấm chụp thử',
    description:
      'Chọn phím nóng chụp màn hình (F6, F9, F12...) và kiểm tra nơi lưu ảnh: ngoài ổ cứng máy, bạn có thể bật lưu thẳng lên Google Drive để tự động đồng bộ.',
    actionHint: 'Bắt buộc: Bấm phím chụp vừa chọn trên bàn phím (hoặc nút Chụp thử) để xem kết quả!',
  },
  {
    id: 'search-game',
    view: 'library',
    selector: '[data-tour="navbar-search"]',
    expandSelector: '[data-tour="navbar-search-dropdown"]',
    badge: 'Bước 2/11 • Tìm game Tutorial',
    title: 'Tìm và mở game "Tutorial"',
    description:
      'Mình vừa thêm sẵn 1 con game mẫu tên là "Tutorial" vào thư viện. Hãy gõ "Tutorial" vào ô tìm kiếm đang khoanh đỏ rồi bấm chọn vào game "Tutorial" trong danh sách để mở trang chi tiết.',
    actionHint: 'Bắt buộc: Gõ "Tutorial" rồi bấm vào game "Tutorial" trong kết quả tìm kiếm!',
  },
  {
    id: 'detail-complete-rate',
    view: 'detail',
    selector: '[data-tour="game-detail-review-box"]',
    badge: 'Bước 3/11 • Phá đảo & Chấm điểm',
    title: 'Đánh dấu "Đã phá đảo" & Chấm điểm sau khi chơi xong',
    description:
      'Khi đã phá đảo một tựa game, bạn nhớ vào trang chi tiết game đó để chuyển sang "Đã phá đảo", chấm điểm (1–10 sao) và viết cảm nhận — vừa tránh bị tự động chuyển sang Tạm dừng/Drop, vừa lưu thành tích lên Dòng thời gian và bảng xếp hạng Cộng đồng. Hãy thử thực hành ngay trên game mẫu "Tutorial" bên trái:',
    actionHint: 'Bắt buộc: Chọn "Đã phá đảo" + chấm sao + bấm "Lưu thay đổi" để mở khóa bước tiếp.',
  },
  {
    id: 'view-treeview',
    view: 'library',
    selector: '[data-tour="timeline-view-root"]',
    readOnly: true,
    badge: 'Bước 4/11 • Tree View',
    title: 'Thành quả trên Dòng thời gian (Tree View)',
    description:
      'Tất cả game bạn đánh dấu "Đã phá đảo" sẽ xếp thành cây lịch sử theo tháng/năm tại đây! Sang bước tiếp theo, chúng ta sẽ xóa game "Tutorial" để không lẫn dữ liệu mẫu.',
    tip: 'Rule tự động: Game "Đang chơi" quá 4 ngày không mở → Tạm dừng, quá 1 tuần → Drop (mở chơi lại sẽ tự xanh lại).',
  },
  {
    id: 'delete-demo-game',
    view: 'detail',
    selector: '[data-tour="game-detail-delete"]',
    badge: 'Bước 5/11 • Dọn dữ liệu mẫu',
    title: 'Xóa game "Tutorial" vừa tạo',
    description:
      'Vì "Tutorial" chỉ là game mẫu để thực hành nên hãy bấm nút "Xóa game" đang được khoanh đỏ và xác nhận xóa khỏi thư viện nhé.',
    actionHint: 'Bắt buộc: Bấm "Xóa game" → xác nhận xóa để giữ thư viện sạch sẽ.',
  },
  {
    id: 'add-game',
    view: 'library',
    selector: '[data-tour="add-game-btn"]',
    readOnly: true,
    badge: 'Bước 6/11 • Thêm game thủ công',
    title: 'Thêm nhanh game đã phá đảo hoặc game ngoài',
    description:
      'Nếu bạn có game ngoài (bản cài rời, giả lập...) hoặc muốn thêm nhanh một game bạn đã phá đảo từ trước (kèm chấm điểm sao & chọn ảnh bìa), hãy dùng nút "+ Thêm game" đang khoanh đỏ nhé.',
  },
  {
    id: 'steam-top',
    view: 'community',
    communityTab: 'feed',
    selector: '[data-tour="steam-top"]',
    readOnly: true,
    badge: 'Bước 7/11 • Top Steam',
    title: 'Top 10 Game Offline trên Steam',
    description:
      'Đây là bảng xếp hạng Top 10 game offline đang được chơi nhiều nhất trên Steam theo thời gian thực để bạn tham khảo game hot.',
  },
  {
    id: 'top-alltime',
    view: 'community',
    communityTab: 'feed',
    selector: '[data-tour="community-top-alltime"]',
    badge: 'Bước 8/11 • Top All Time',
    title: 'Mở Top Game Cộng đồng (All Time)',
    description:
      'Bấm vào tab "Top game" đang khoanh đỏ để xem bảng xếp hạng mọi thời đại dựa trên điểm đánh giá và lượt phá đảo của cộng đồng GameVault.',
    actionHint: 'Bắt buộc: Bấm vào nút tab "Top game" đang khoanh đỏ.',
  },
  {
    id: 'top-monthly',
    view: 'community',
    communityTab: 'discover',
    selector: '[data-tour="community-top-monthly"]',
    badge: 'Bước 9/11 • Top theo tháng',
    title: 'Mở Top Game theo tháng',
    description:
      'Bấm vào tab "Game tháng này" đang khoanh đỏ để xem những tựa game được cộng đồng chơi và phá đảo nhiều nhất theo từng tháng.',
    actionHint: 'Bắt buộc: Bấm vào nút tab "Game tháng này" đang khoanh đỏ.',
  },
  {
    id: 'create-post',
    view: 'community',
    communityTab: 'feed',
    selector: '[data-tour="community-post-composer"]',
    badge: 'Bước 10/11 • Đăng bài viết',
    title: 'Tự mở khung tạo bài, tìm "Tutorial" & đăng',
    description:
      'Hãy tự bấm mở khung tạo bài viết → gõ "Tutorial" vào ô tìm game để chọn game "Tutorial" (nội dung chào sân đã điền sẵn) → bấm "Đăng công khai" ở góc dưới phải!',
    actionHint: 'Bắt buộc: Mở khung tạo bài → gõ & chọn game "Tutorial" → bấm "Đăng công khai".',
  },
  {
    id: 'bug-report',
    view: 'library',
    selector: '[data-tour="bug-report-btn"]',
    badge: 'Bước 11/11 • Báo lỗi & Cập nhật',
    title: 'Báo lỗi & Xem nhật ký cập nhật',
    description:
      'Cuối cùng, nếu gặp lỗi hoặc muốn góp ý tính năng mới, bấm nút "Báo lỗi" đang khoanh đỏ để gửi phản hồi trực tiếp kèm theo dõi lịch sử các bản cập nhật.',
    actionHint: 'Bắt buộc: Bấm thử nút "Báo lỗi" đang khoanh đỏ để hoàn tất hướng dẫn.',
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
  rx: number;
}

export interface FeatureTourOverlayProps {
  isOpen: boolean;
  canSkip: boolean;
  currentView: 'library' | 'detail' | 'community';
  selectedGameId: number | null;
  searchQuery: string;
  isLoggedIn: boolean;
  addGameModalOpen: boolean;
  bugModalOpen: boolean;
  pausedByModal?: boolean;
  onSwitchView: (view: 'library' | 'community') => void;
  onOpenGameDetail: (gameId: number) => void;
  onSetLibraryLayout: (layout: 'grid' | 'timeline') => void;
  onRefreshGames: () => Promise<void>;
  onSetSettingsOpen?: (open: boolean, tab?: 'hotkey' | 'paths') => void;
  onSetSearchQuery?: (q: string) => void;
  onClose: () => void;
}

export const FeatureTourOverlay: React.FC<FeatureTourOverlayProps> = ({
  isOpen,
  canSkip,
  currentView,
  selectedGameId,
  searchQuery,
  isLoggedIn,
  addGameModalOpen,
  bugModalOpen,
  pausedByModal = false,
  onSwitchView,
  onOpenGameDetail,
  onSetLibraryLayout,
  onRefreshGames,
  onSetSettingsOpen,
  onSetSearchQuery,
  onClose,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);
  const [viewport, setViewport] = useState({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  // Step 1: Hotkey & capture state
  const [activeHotkey, setActiveHotkey] = useState<string>('F6');
  const [captureFlash, setCaptureFlash] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [capturedPreview, setCapturedPreview] = useState<{
    dataUrl: string;
    hotkey: string;
    targetDir: string;
    isFallback?: boolean;
  } | null>(null);

  // Step 2 -> 5: Temporary "Tutorial" game lifecycle
  const [demoGameId, setDemoGameId] = useState<number | null>(null);
  const demoGameIdRef = useRef<number | null>(null);
  demoGameIdRef.current = demoGameId;
  const ensuringTutorialRef = useRef(false);

  // Step 3 checklist state
  const [detailSavedCompleted, setDetailSavedCompleted] = useState(false);
  const [detailSavedRated, setDetailSavedRated] = useState(false);

  // Step 5: Demo game deleted state
  const [demoDeleted, setDemoDeleted] = useState(false);

  // Step 6-11 interaction gates
  const [openedAddGame, setOpenedAddGame] = useState(false);
  const [interactedSteamTop, setInteractedSteamTop] = useState(false);
  const [clickedTopAllTime, setClickedTopAllTime] = useState(false);
  const [clickedTopMonthly, setClickedTopMonthly] = useState(false);
  const [postComposerOpened, setPostComposerOpened] = useState(false);
  const [postTutorialSelected, setPostTutorialSelected] = useState(false);
  const [postPublished, setPostPublished] = useState(false);
  const [openedBugModal, setOpenedBugModal] = useState(false);

  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0];

  // Reset all tour state on open
  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
      setZoomedImage(null);
      setCapturedPreview(null);
      setDemoGameId(null);
      demoGameIdRef.current = null;
      ensuringTutorialRef.current = false;
      setDetailSavedCompleted(false);
      setDetailSavedRated(false);
      setDemoDeleted(false);
      setOpenedAddGame(false);
      setInteractedSteamTop(false);
      setClickedTopAllTime(false);
      setClickedTopMonthly(false);
      setPostComposerOpened(false);
      setPostTutorialSelected(false);
      setPostPublished(false);
      setOpenedBugModal(false);
      window.electronAPI?.getSettings?.().then((s) => {
        if (s?.screenshotHotkey) setActiveHotkey(s.screenshotHotkey);
      }).catch(() => {});
    }
  }, [isOpen]);

  // Ensure the temporary "Tutorial" game exists when reaching Step 2
  const ensureTutorialGame = useCallback(async (): Promise<number | null> => {
    if (demoGameIdRef.current !== null) return demoGameIdRef.current;
    if (ensuringTutorialRef.current || !window.electronAPI?.getGames || !window.electronAPI?.createGame) {
      return demoGameIdRef.current;
    }
    ensuringTutorialRef.current = true;
    try {
      const existingList = await window.electronAPI.getGames({});
      const existing = existingList.find((g) => g.title.trim().toLowerCase() === 'tutorial');
      if (existing) {
        setDemoGameId(existing.id);
        demoGameIdRef.current = existing.id;
        return existing.id;
      }
      const created = await window.electronAPI.createGame({
        title: 'Tutorial',
        steam_id: -1,
        status: 'playing',
        playtime_minutes: 60,
      });
      await onRefreshGames();
      setDemoGameId(created.id);
      demoGameIdRef.current = created.id;
      return created.id;
    } catch (err) {
      console.error('Failed to ensure Tutorial demo game:', err);
      return null;
    } finally {
      ensuringTutorialRef.current = false;
    }
  }, [onRefreshGames]);

  // Step 2 auto-advance: as soon as user searches "Tutorial" and clicks it to open its GameDetail, jump straight to Step 3!
  useEffect(() => {
    if (!isOpen || step?.id !== 'search-game') return;
    if (currentView === 'detail' && demoGameIdRef.current !== null && selectedGameId === demoGameIdRef.current) {
      onSetSearchQuery?.('');
      setStepIndex(2); // Step 3 (detail-complete-rate)
    }
  }, [isOpen, step?.id, currentView, selectedGameId, onSetSearchQuery]);

  // Track modal opens for Steps 6 & 11
  useEffect(() => {
    if (!isOpen) return;
    if (step?.id === 'add-game' && addGameModalOpen) {
      setOpenedAddGame(true);
    }
    if (step?.id === 'bug-report' && bugModalOpen) {
      setOpenedBugModal(true);
    }
  }, [isOpen, step?.id, addGameModalOpen, bugModalOpen]);

  // Listen to global app events for step gating
  useEffect(() => {
    const onHotkeyChanged = (e: Event) => {
      const hk = (e as CustomEvent<{ hotkey?: string }>).detail?.hotkey;
      if (hk) setActiveHotkey(hk);
    };
    const onDetailSaved = (e: Event) => {
      const d = (e as CustomEvent<{ gameId?: number; status?: string; user_rating?: number | null }>).detail;
      if (!d) return;
      if (demoGameIdRef.current !== null && d.gameId !== demoGameIdRef.current) return;
      setDetailSavedCompleted(d.status === 'completed');
      setDetailSavedRated(Boolean(d.user_rating && d.user_rating > 0));
    };
    const onDemoDeleted = (e: Event) => {
      const d = (e as CustomEvent<{ gameId?: number }>).detail;
      if (demoGameIdRef.current !== null && d?.gameId === demoGameIdRef.current) {
        setDemoDeleted(true);
        setDemoGameId(null);
        demoGameIdRef.current = null;
        setStepIndex((curr) => (TOUR_STEPS[curr]?.id === 'delete-demo-game' ? curr + 1 : curr));
      }
    };
    const onPostComposerOpened = () => {
      setPostComposerOpened(true);
    };
    const onPostGameSelected = () => {
      setPostTutorialSelected(true);
    };
    const onPostPublished = () => {
      setPostPublished(true);
    };
    window.addEventListener('gv-tour-hotkey-changed', onHotkeyChanged);
    window.addEventListener('gv-tour-detail-saved', onDetailSaved);
    window.addEventListener('gv-tour-demo-deleted', onDemoDeleted);
    window.addEventListener('gv-tour-post-composer-opened', onPostComposerOpened);
    window.addEventListener('gv-tour-post-game-selected', onPostGameSelected);
    window.addEventListener('gv-tour-post-published', onPostPublished);
    return () => {
      window.removeEventListener('gv-tour-hotkey-changed', onHotkeyChanged);
      window.removeEventListener('gv-tour-detail-saved', onDetailSaved);
      window.removeEventListener('gv-tour-demo-deleted', onDemoDeleted);
      window.removeEventListener('gv-tour-post-composer-opened', onPostComposerOpened);
      window.removeEventListener('gv-tour-post-game-selected', onPostGameSelected);
      window.removeEventListener('gv-tour-post-published', onPostPublished);
    };
  }, []);

  // Click listeners on spotlighted community elements (Steps 7, 8, 9)
  useEffect(() => {
    if (!isOpen || !step) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (step.id === 'steam-top' && target.closest('[data-tour="steam-top"]')) {
        setInteractedSteamTop(true);
      }
      if (step.id === 'top-alltime' && target.closest('[data-tour="community-top-alltime"]')) {
        setClickedTopAllTime(true);
      }
      if (step.id === 'top-monthly' && target.closest('[data-tour="community-top-monthly"]')) {
        setClickedTopMonthly(true);
      }
    };
    document.addEventListener('click', onDocClick, true);
    return () => document.removeEventListener('click', onDocClick, true);
  }, [isOpen, step, searchQuery]);

  // Orchestrate view, layout, modal, and composer per step
  useEffect(() => {
    if (!isOpen || !step) return;

    if (step.id === 'settings-hotkey') {
      onSwitchView('library');
      onSetLibraryLayout('grid');
      onSetSettingsOpen?.(true, 'hotkey');
      return;
    }
    onSetSettingsOpen?.(false);

    if (step.id === 'search-game') {
      onSetLibraryLayout('grid');
      onSwitchView('library');
      void ensureTutorialGame();
      return;
    }

    if (step.id === 'detail-complete-rate') {
      if (demoGameIdRef.current !== null && (currentView !== 'detail' || selectedGameId !== demoGameIdRef.current)) {
        onSetSearchQuery?.('');
        onOpenGameDetail(demoGameIdRef.current);
      }
      return;
    }

    if (step.id === 'view-treeview') {
      onSetLibraryLayout('timeline');
      onSwitchView('library');
      return;
    }

    if (step.id === 'delete-demo-game') {
      if (demoGameIdRef.current !== null) {
        onOpenGameDetail(demoGameIdRef.current);
      } else {
        setDemoDeleted(true);
      }
      return;
    }

    if (step.id === 'add-game' || step.id === 'bug-report') {
      onSetLibraryLayout('grid');
      onSwitchView('library');
      return;
    }

    if (step.view === 'community') {
      onSwitchView('community');
      if (step.id === 'create-post') {
        setPostComposerOpened(false);
        setPostTutorialSelected(false);
        setPostPublished(false);
        const timer = setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('gv-tour-arm-composer', {
              detail: { body: 'Xin chào mọi người, mình là người mới!' },
            })
          );
        }, 120);
        return () => clearTimeout(timer);
      } else {
        window.dispatchEvent(new CustomEvent('gv-tour-close-composer'));
        if (step.communityTab) {
          const timer = setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('gv-tour-switch-tab', { detail: { tab: step.communityTab } })
            );
          }, 80);
          return () => clearTimeout(timer);
        }
      }
    }
  }, [
    isOpen,
    stepIndex,
    step,
    ensureTutorialGame,
    onSwitchView,
    onOpenGameDetail,
    onSetLibraryLayout,
    onSetSettingsOpen,
    onSetSearchQuery,
  ]);

  const triggerTestCapture = useCallback(async () => {
    if (capturing) return;
    setCapturing(true);
    setCaptureFlash(true);
    setTimeout(() => setCaptureFlash(false), 180);
    try {
      if (window.electronAPI?.testCaptureScreenshot) {
        const res = await window.electronAPI.testCaptureScreenshot();
        setCapturedPreview({
          dataUrl: res.dataUrl,
          hotkey: activeHotkey || res.hotkey,
          targetDir: res.targetDir,
        });
        return;
      }
      throw new Error('testCaptureScreenshot unavailable');
    } catch {
      let targetDir = 'Thư mục game / Google Drive';
      try {
        const s = await window.electronAPI?.getSettings?.();
        if (s?.mediaBaseDir) targetDir = s.mediaBaseDir;
      } catch {}
      setCapturedPreview({
        dataUrl: '',
        hotkey: activeHotkey,
        targetDir,
        isFallback: true,
      });
    } finally {
      setCapturing(false);
    }
  }, [capturing, activeHotkey]);

  // Listen for real hotkey press during Step 1 (capture phase)
  useEffect(() => {
    if (!isOpen || step?.id !== 'settings-hotkey') return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-listening-hotkey="true"]')) {
        return;
      }
      const normalized = e.key === ' ' ? 'Space' : e.key;
      const target = activeHotkey.toLowerCase();
      const match =
        normalized.toLowerCase() === target ||
        (target === 'printscreen' && (e.key === 'PrintScreen' || e.code === 'PrintScreen'));
      if (match) {
        e.preventDefault();
        e.stopPropagation();
        void triggerTestCapture();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, step?.id, activeHotkey, triggerTestCapture]);

  const resolveTargetElement = useCallback((): HTMLElement | null => {
    if (!step) return null;
    if (step.id === 'search-game' && searchQuery.trim().length >= 4) {
      const tutorialRow = document.querySelector('[data-tour="tour-tutorial-item"]') as HTMLElement | null;
      if (tutorialRow) {
        const tr = tutorialRow.getBoundingClientRect();
        if (tr.width > 0 && tr.height > 0) return tutorialRow;
      }
    } else if (step.id === 'top-alltime' && clickedTopAllTime) {
      const panel = document.querySelector('[data-tour="community-discover-panel"]') as HTMLElement | null;
      if (panel) return panel;
    } else if (step.id === 'top-monthly' && clickedTopMonthly) {
      const panel = document.querySelector('[data-tour="community-monthly-panel"]') as HTMLElement | null;
      if (panel) return panel;
    } else if (step.id === 'create-post') {
      const openComposer = document.querySelector('[data-tour="community-post-composer-open"]') as HTMLElement | null;
      if (openComposer) return openComposer;
    }
    return document.querySelector(step.selector) as HTMLElement | null;
  }, [step, searchQuery, clickedTopAllTime, clickedTopMonthly, postComposerOpened]);

  const measureTarget = useCallback(() => {
    if (!isOpen || !step) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });

    const el = resolveTargetElement();
    if (!el) {
      setTargetRect(null);
      return;
    }

    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) {
      setTargetRect(null);
      return;
    }

    const isBigPanel =
      el.dataset.tour === 'community-discover-panel' ||
      el.dataset.tour === 'community-monthly-panel' ||
      el.dataset.tour === 'timeline-view-root';

    if (!isBigPanel && (r.top < 12 || r.bottom > window.innerHeight - 12)) {
      el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    }

    const updated = el.getBoundingClientRect();
    const pad = 5;
    const clampedTop = Math.max(2, updated.top - pad);
    const clampedBottom = isBigPanel
      ? Math.min(window.innerHeight - 4, updated.bottom + pad)
      : updated.bottom + pad;
    const left = updated.left;
    const right = updated.right;
    const computedRadius = parseFloat(window.getComputedStyle(el).borderRadius || '12') || 12;
    const width = right - left;
    const height = Math.max(32, clampedBottom - clampedTop);
    const rx = Math.min(Math.round(computedRadius) + pad, Math.round(height / 2));

    setTargetRect({
      top: clampedTop,
      left: Math.max(2, left - pad),
      width: width + pad * 2,
      height,
      rx,
    });
  }, [isOpen, step, resolveTargetElement]);

  useEffect(() => {
    if (!isOpen || pausedByModal) return;
    setTargetRect(null);
    let cancelled = false;
    let attempts = 0;
    let resizeObs: ResizeObserver | null = null;
    let mutObs: MutationObserver | null = null;
    const settleTimers: ReturnType<typeof setTimeout>[] = [];

    const attachAndMeasure = (el: HTMLElement) => {
      measureTarget();
      if (typeof ResizeObserver !== 'undefined') {
        resizeObs = new ResizeObserver(() => {
          if (!cancelled) measureTarget();
        });
        resizeObs.observe(el);
      }
      if (step.expandSelector && typeof MutationObserver !== 'undefined') {
        mutObs = new MutationObserver(() => {
          if (!cancelled) requestAnimationFrame(measureTarget);
        });
        mutObs.observe(el, { childList: true, subtree: true });
      }
      settleTimers.push(setTimeout(() => !cancelled && measureTarget(), 150));
      settleTimers.push(setTimeout(() => !cancelled && measureTarget(), 360));
    };

    const tryMeasure = () => {
      if (cancelled) return;
      const el = resolveTargetElement();
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          attachAndMeasure(el);
          return;
        }
      }
      attempts += 1;
      if (attempts < 25) {
        settleTimers.push(setTimeout(tryMeasure, 80));
      } else {
        setTargetRect(null);
      }
    };

    settleTimers.push(setTimeout(tryMeasure, 80));
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);

    return () => {
      cancelled = true;
      settleTimers.forEach(clearTimeout);
      resizeObs?.disconnect();
      mutObs?.disconnect();
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [isOpen, pausedByModal, step, currentView, measureTarget]);

  const finishAndPersist = useCallback(
    async (markCompleted: boolean) => {
      if (step?.id === 'settings-hotkey') {
        window.dispatchEvent(new CustomEvent('gv-tour-save-settings'));
      }
      onSetSettingsOpen?.(false);
      onSetSearchQuery?.('');
      window.dispatchEvent(new CustomEvent('gv-tour-close-composer'));

      if (demoGameIdRef.current !== null && window.electronAPI?.deleteGame) {
        try {
          await window.electronAPI.deleteGame(demoGameIdRef.current);
        } catch {}
        setDemoGameId(null);
        demoGameIdRef.current = null;
      }

      onSetLibraryLayout('grid');
      await onRefreshGames();

      if (markCompleted) {
        try {
          await window.electronAPI?.markTourCompleted?.();
          localStorage.setItem(FEATURE_TOUR_STORAGE_KEY, '1');
        } catch {}
      }

      onSwitchView('library');
      onClose();
    },
    [
      step?.id,
      onSetSettingsOpen,
      onSetSearchQuery,
      onSetLibraryLayout,
      onRefreshGames,
      onSwitchView,
      onClose,
    ]
  );

  // Step completion gating (when canSkip is true, every step is freely skippable!)
  const stepActionDone = (() => {
    switch (step?.id) {
      case 'settings-hotkey':
        return Boolean(capturedPreview);
      case 'search-game':
        return currentView === 'detail' && demoGameIdRef.current !== null && selectedGameId === demoGameIdRef.current;
      case 'detail-complete-rate':
        return detailSavedCompleted && detailSavedRated;
      case 'view-treeview':
        return true;
      case 'delete-demo-game':
        return demoDeleted;
      case 'add-game':
      case 'steam-top':
        return true;
      case 'top-alltime':
        return clickedTopAllTime;
      case 'top-monthly':
        return clickedTopMonthly;
      case 'create-post':
        return postPublished || !isLoggedIn;
      case 'bug-report':
        return openedBugModal;
      default:
        return true;
    }
  })();

  const isStepUnlocked = canSkip || stepActionDone;

  const handleNext = useCallback(async () => {
    if (!isStepUnlocked) return;
    if (step?.id === 'settings-hotkey') {
      window.dispatchEvent(new CustomEvent('gv-tour-save-settings'));
    }
    if (step?.id === 'search-game') {
      const id = await ensureTutorialGame();
      onSetSearchQuery?.('');
      if (id !== null) onOpenGameDetail(id);
      setStepIndex((i) => i + 1);
      return;
    }
    if (stepIndex < TOUR_STEPS.length - 1) {
      setStepIndex((i) => i + 1);
    } else {
      await finishAndPersist(true);
    }
  }, [
    isStepUnlocked,
    step?.id,
    stepIndex,
    ensureTutorialGame,
    onSetSearchQuery,
    onOpenGameDetail,
    finishAndPersist,
  ]);

  const handlePrev = useCallback(() => {
    if (stepIndex > 0) {
      setStepIndex((i) => i - 1);
    }
  }, [stepIndex]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (zoomedImage) {
        if (e.key === 'Escape') setZoomedImage(null);
        return;
      }
      // First-time mandatory users CANNOT close the tour with ESC
      if (e.key === 'Escape' && canSkip && !pausedByModal) {
        void finishAndPersist(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, zoomedImage, canSkip, pausedByModal, finishAndPersist]);

  if (!isOpen || !step) return null;

  if (pausedByModal) {
    return createPortal(
      <div
        data-tour-card
        className="fixed bottom-5 right-5 z-[132] flex items-center gap-3 rounded-xl border border-[#2a2e3d] bg-[#161822]/95 px-4 py-2.5 text-xs text-white shadow-2xl backdrop-blur-md"
      >
        <Sparkles className="h-3.5 w-3.5 text-[#ff5c72]" />
        <span className="text-[#b8bfce]">
          Đang xem <strong className="text-white">{step.title}</strong> — đóng hộp thoại để bấm <strong className="text-white">Tiếp</strong>.
        </span>
        {canSkip && (
          <button
            type="button"
            onClick={() => void finishAndPersist(false)}
            className="rounded-md border border-[#2a2e3d] px-2 py-1 text-[11px] font-semibold text-[#8e95a5] hover:text-white"
          >
            Đóng tour
          </button>
        )}
      </div>,
      document.body
    );
  }

  let cardStyle: React.CSSProperties;
  const cardWidth = Math.min(410, viewport.w - 32);

  const isCurrentReadOnly = Boolean(
    step.readOnly ||
      (step.id === 'top-alltime' && clickedTopAllTime) ||
      (step.id === 'top-monthly' && clickedTopMonthly)
  );

  if (step.id === 'search-game') {
    cardStyle = { top: 88, left: 20, width: cardWidth };
  } else if (
    step.id === 'settings-hotkey' ||
    step.id === 'delete-demo-game' ||
    (step.id === 'top-alltime' && clickedTopAllTime) ||
    (step.id === 'top-monthly' && clickedTopMonthly)
  ) {
    cardStyle = { bottom: 20, right: 20, width: Math.min(430, viewport.w - 32) };
  } else if (step.id === 'detail-complete-rate' || step.id === 'view-treeview') {
    cardStyle = { top: 84, right: 20, width: cardWidth };
  } else if (step.id === 'create-post') {
    cardStyle = { top: 14, right: 16, width: Math.min(365, viewport.w - 32) };
  } else if (!targetRect) {
    cardStyle = {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: cardWidth,
    };
  } else {
    const gap = 14;
    const estH = 260;
    const spaceBelow = viewport.h - (targetRect.top + targetRect.height);
    const spaceLeft = targetRect.left;
    const spaceRight = viewport.w - (targetRect.left + targetRect.width);

    let top = targetRect.top + targetRect.height + gap;
    let left = targetRect.left + targetRect.width / 2 - cardWidth / 2;

    if (spaceBelow >= estH + gap) {
      top = targetRect.top + targetRect.height + gap;
    } else if (spaceLeft >= cardWidth + gap) {
      left = targetRect.left - cardWidth - gap;
      top = Math.min(Math.max(16, targetRect.top), viewport.h - estH - 16);
    } else if (spaceRight >= cardWidth + gap) {
      left = targetRect.left + targetRect.width + gap;
      top = Math.min(Math.max(16, targetRect.top), viewport.h - estH - 16);
    } else {
      top = Math.max(16, viewport.h - estH - 20);
      left = Math.max(16, viewport.w - cardWidth - 20);
    }

    left = Math.max(16, Math.min(left, viewport.w - cardWidth - 16));
    top = Math.max(16, Math.min(top, viewport.h - 200));
    cardStyle = { top, left, width: cardWidth };
  }

  return createPortal(
    <div className="fixed inset-0 z-[130] pointer-events-none select-none">
      {captureFlash && (
        <div className="fixed inset-0 z-[145] bg-white/80 pointer-events-none animate-out fade-out duration-200" />
      )}

      {/* 4-panel click-through backdrop */}
      {targetRect ? (
        <>
          <div
            className="fixed left-0 top-0 right-0 bg-[#06080d]/72 pointer-events-auto transition-all duration-150"
            style={{ height: Math.max(0, targetRect.top) }}
          />
          <div
            className="fixed left-0 bottom-0 right-0 bg-[#06080d]/72 pointer-events-auto transition-all duration-150"
            style={{ top: targetRect.top + targetRect.height }}
          />
          <div
            className="fixed left-0 bg-[#06080d]/72 pointer-events-auto transition-all duration-150"
            style={{
              top: targetRect.top,
              height: targetRect.height,
              width: Math.max(0, targetRect.left),
            }}
          />
          <div
            className="fixed right-0 bg-[#06080d]/72 pointer-events-auto transition-all duration-150"
            style={{
              top: targetRect.top,
              height: targetRect.height,
              left: targetRect.left + targetRect.width,
            }}
          />
          {isCurrentReadOnly && (
            <div
              className="fixed pointer-events-auto cursor-default"
              style={{
                top: targetRect.top,
                left: targetRect.left,
                width: targetRect.width,
                height: targetRect.height,
              }}
            />
          )}
        </>
      ) : (
        <div className="fixed inset-0 bg-[#06080d]/75 pointer-events-auto" />
      )}

      {/* Unified SVG highlight ring */}
      {targetRect && (
        <svg
          className="fixed inset-0 h-full w-full pointer-events-none"
          width={viewport.w}
          height={viewport.h}
        >
          <rect
            x={targetRect.left - 3}
            y={targetRect.top - 3}
            width={targetRect.width + 6}
            height={targetRect.height + 6}
            rx={targetRect.rx + 3}
            ry={targetRect.rx + 3}
            fill="none"
            stroke="rgba(255, 42, 68, 0.28)"
            strokeWidth={6}
          />
          <rect
            x={targetRect.left}
            y={targetRect.top}
            width={targetRect.width}
            height={targetRect.height}
            rx={targetRect.rx}
            ry={targetRect.rx}
            fill="none"
            stroke="#ff2a44"
            strokeWidth={2}
          />
        </svg>
      )}

      {/* Guide Card */}
      <div
        data-tour-card
        className="fixed z-[132] pointer-events-auto max-h-[calc(100vh-32px)] overflow-y-auto rounded-2xl border border-[#2a2e3d] bg-[#161822]/98 p-4 text-white shadow-2xl backdrop-blur-md select-text"
        style={cardStyle}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ff2a44]/40 bg-[#ff2a44]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#ff5c72]">
            <Sparkles className="h-3 w-3" />
            {step.badge}
          </span>
          {canSkip ? (
            <button
              type="button"
              onClick={() => void finishAndPersist(false)}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#8e95a5] transition hover:bg-[#202433] hover:text-white"
              title="Đóng hướng dẫn (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <span className="text-[10px] font-semibold text-amber-300/80">
              Hướng dẫn lần đầu
            </span>
          )}
        </div>

        <h3 className="text-sm font-bold text-white leading-snug">{step.title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-[#b8bfce]">{step.description}</p>

        {step.actionHint && (
          <div
            className={`mt-2 rounded-xl border px-3 py-2 text-[11px] font-medium leading-relaxed ${
              stepActionDone
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-sky-500/30 bg-sky-500/10 text-sky-200'
            }`}
          >
            {stepActionDone ? 'Đã hoàn thành thao tác! Bấm Tiếp để sang bước kế tiếp.' : step.actionHint}
          </div>
        )}

        {step.tip && (
          <div className="mt-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
            {step.tip}
          </div>
        )}

        {/* STEP 1: Live Hotkey Capture & Result */}
        {step.id === 'settings-hotkey' && (
          <div className="mt-3 rounded-xl border border-[#2a2e3d] bg-[#0e1015] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] text-[#b8bfce]">
                Phím hiện tại:{' '}
                <code className="rounded bg-[#ff2a44]/20 border border-[#ff2a44]/40 px-1.5 py-0.5 font-mono font-bold text-[#ff5c72]">
                  {activeHotkey}
                </code>
              </div>
              <button
                type="button"
                onClick={() => void triggerTestCapture()}
                disabled={capturing}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 transition disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{capturing ? 'Đang chụp...' : `Chụp thử (${activeHotkey})`}</span>
              </button>
            </div>

            {capturedPreview && (
              <div className="space-y-1.5 animate-in fade-in duration-150">
                {capturedPreview.dataUrl ? (
                  <button
                    type="button"
                    onClick={() => setZoomedImage(capturedPreview.dataUrl)}
                    className="group relative block w-full overflow-hidden rounded-lg border border-emerald-500/40"
                    title="Bấm để phóng to ảnh vừa chụp"
                  >
                    <img
                      src={capturedPreview.dataUrl}
                      alt="Kết quả chụp thử"
                      className="h-28 w-full object-cover object-top"
                    />
                    <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-[10px] text-white opacity-0 group-hover:opacity-100 transition">
                      <ZoomIn className="h-3 w-3" /> Phóng to
                    </span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>Đã nhận phím chụp [{capturedPreview.hotkey}] thành công!</span>
                  </div>
                )}
                <p className="text-[10px] text-[#8e95a5] truncate" title={capturedPreview.targetDir}>
                  Lưu thật vào: <strong className="text-zinc-300">{capturedPreview.targetDir || 'Thư mục game / Google Drive'}</strong>
                </p>
              </div>
            )}
          </div>
        )}

        {/* STEP 2: Quick Fill "Tutorial" */}
        {step.id === 'search-game' && (
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await ensureTutorialGame();
                onSetSearchQuery?.('Tutorial');
                setTimeout(() => {
                  window.dispatchEvent(new CustomEvent('gv-tour-open-search'));
                }, 40);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-[#2a2e3d] bg-[#202433] px-3 py-1.5 text-[11px] font-semibold text-white hover:border-[#ff2a44] transition"
            >
              <Search className="h-3.5 w-3.5 text-[#ff2a44]" />
              <span>Điền thử: Tutorial</span>
            </button>
            {searchQuery.trim().toLowerCase() === 'tutorial' && (
              <span className="text-[11px] text-sky-300 font-medium">
                Giờ hãy bấm vào dòng &ldquo;Tutorial&rdquo; ở bên phải!
              </span>
            )}
          </div>
        )}

        {/* STEP 3: Live Checklist inside GameDetail */}
        {step.id === 'detail-complete-rate' && (
          <div className="mt-2.5 rounded-xl border border-[#2a2e3d] bg-[#0e1015] p-3 space-y-1.5 text-[11px]">
            <div className={`flex items-center gap-2 ${detailSavedCompleted ? 'text-emerald-400 font-semibold' : 'text-[#8e95a5]'}`}>
              {detailSavedCompleted ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
              <span>Chọn trạng thái &ldquo;🏆 Đã phá đảo&rdquo; và Lưu</span>
            </div>
            <div className={`flex items-center gap-2 ${detailSavedRated ? 'text-emerald-400 font-semibold' : 'text-[#8e95a5]'}`}>
              {detailSavedRated ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
              <span>Chấm điểm cá nhân (1–10 sao) và bấm Lưu thay đổi</span>
            </div>
          </div>
        )}

        {/* STEP 10: Live Checklist for Post Creation */}
        {step.id === 'create-post' && (
          <div className="mt-2.5 rounded-xl border border-[#2a2e3d] bg-[#0e1015] p-3 space-y-1.5 text-[11px]">
            <div className={`flex items-center gap-2 ${postComposerOpened ? 'text-emerald-400 font-semibold' : 'text-[#8e95a5]'}`}>
              {postComposerOpened ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
              <span>Bấm mở khung tạo bài viết</span>
            </div>
            <div className={`flex items-center gap-2 ${postTutorialSelected ? 'text-emerald-400 font-semibold' : 'text-[#8e95a5]'}`}>
              {postTutorialSelected ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
              <span>Gõ &ldquo;Tutorial&rdquo; và chọn game</span>
            </div>
            <div className={`flex items-center gap-2 ${postPublished ? 'text-emerald-400 font-semibold' : 'text-[#8e95a5]'}`}>
              {postPublished ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
              <span>Bấm &ldquo;Đăng công khai&rdquo;</span>
            </div>
          </div>
        )}

        {/* Progress & Navigation */}
        <div className="mt-3.5 flex items-center justify-between gap-2 pt-2.5 border-t border-[#2a2e3d]/70">
          <div className="flex items-center gap-1">
            {TOUR_STEPS.map((s, idx) =>
              canSkip ? (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStepIndex(idx)}
                  aria-label={`Chuyển tới bước ${idx + 1}`}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === stepIndex
                      ? 'w-4 bg-[#ff2a44]'
                      : idx < stepIndex
                        ? 'w-1.5 bg-emerald-400/70'
                        : 'w-1.5 bg-[#2a2e3d] hover:bg-[#3c4257]'
                  }`}
                />
              ) : (
                <span
                  key={s.id}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === stepIndex
                      ? 'w-4 bg-[#ff2a44]'
                      : idx < stepIndex
                        ? 'w-1.5 bg-emerald-400/70'
                        : 'w-1.5 bg-[#2a2e3d]'
                  }`}
                />
              )
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {canSkip && (
              <button
                type="button"
                onClick={() => void finishAndPersist(false)}
                className="px-2 py-1 text-[11px] font-semibold text-[#8e95a5] transition hover:text-white"
              >
                Đóng
              </button>
            )}

            {stepIndex > 0 && step.id !== 'delete-demo-game' && (
              <button
                type="button"
                onClick={handlePrev}
                className="flex items-center gap-1 rounded-lg border border-[#2a2e3d] bg-[#202433] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:border-[#3c4257]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Trước</span>
              </button>
            )}

            <button
              type="button"
              disabled={!isStepUnlocked}
              onClick={() => void handleNext()}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                isStepUnlocked
                  ? 'bg-[#ff2a44] text-white shadow-sm shadow-[#ff2a44]/30 hover:brightness-110'
                  : 'bg-[#2a2e3d] text-[#8e95a5] cursor-not-allowed'
              }`}
              title={!isStepUnlocked ? 'Hãy thực hiện thao tác hướng dẫn để mở khóa' : undefined}
            >
              {!isStepUnlocked ? (
                <>
                  <Lock className="h-3 w-3" />
                  <span>Làm theo để tiếp</span>
                </>
              ) : stepIndex === TOUR_STEPS.length - 1 ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Hoàn tất</span>
                </>
              ) : (
                <>
                  <span>
                    {canSkip && !stepActionDone
                      ? `Bỏ qua (${stepIndex + 1}/${TOUR_STEPS.length})`
                      : `Tiếp (${stepIndex + 1}/${TOUR_STEPS.length})`}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {zoomedImage && (
        <div
          className="fixed inset-0 z-[140] pointer-events-auto flex items-center justify-center bg-black/90 p-6 backdrop-blur-sm"
          onClick={() => setZoomedImage(null)}
        >
          <button
            type="button"
            onClick={() => setZoomedImage(null)}
            className="absolute right-6 top-6 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            title="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={zoomedImage}
            alt="Xem chi tiết"
            className="max-h-[90vh] max-w-[92vw] rounded-xl border border-[#2a2e3d] object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>,
    document.body
  );
};
