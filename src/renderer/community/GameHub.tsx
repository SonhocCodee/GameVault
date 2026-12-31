import { VietnamesePatch, hasVietnamesePatch } from "../components/VietnamesePatch.tsx";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GraphicsConfigBlock } from "./GraphicsConfigBlock.tsx";
import { formatUserError } from "../utils/error-messages.ts";
import {
  Languages,
  ArrowLeft,
  Bell,
  BookmarkPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Crown,
  Eye,
  ExternalLink,
  Flag,
  Gauge,
  Images,
  Loader2,
  MessageSquareText,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  Users,
  X,
  XCircle,
} from "lucide-react";
import type {
  CommunityAdapter,
  CommunityPost,
  CommunityReview,
  Page,
  PerformanceReport,
  PerformancePreview,
  PublicGame,
  PublicProfile,
  SharedLibraryGame,
  SteamRequirements,
} from "../../shared/community.ts";
import { releaseDateLabel, type ReleaseInterest } from "../../shared/release-calendar.ts";
import { loadReleaseInterest, saveReleaseInterest } from "./release-calendar-client.ts";
import type { FpsStatus, HardwareInfo } from "../../shared/types.js";
import { setupFpsCapture } from "../fps-setup.js";
import {
  buildGameHubCoverCandidates,
  communityError,
  formatRelativeTime,
  minutesLabel,
  parseSteamRequirements,
  qualifyCommunityUrl,
} from "./client.ts";
import { GamePlayers } from "./GamePlayers.tsx";
import { patchPostWithLiveEvent } from "./live-feed.ts";
import { useLivePostBus } from "./live-post-context.ts";
import { PostCard } from "./PostCard.tsx";
import { PostComposer } from "./PostComposer.tsx";
import { AuthorChip, useProfileHover } from "./ProfileHover.tsx";
import { ShopBanner, ShopName } from "./ShopVisuals.tsx";
import { shopItem } from "../../shared/shop.ts";
import {
  Avatar,
  ConfirmModal,
  ImageLightbox,
  formatScore,
  getMetacriticTier,
  getMetacriticVerdict,
  ReportModal,
  scoreTierClass,
} from "./CommunityWidgets.tsx";

const emptyPage = <T,>(): Page<T> => ({
  items: [],
  hasMore: false,
  nextOffset: 0,
});

type HubTab = "vietnamese" | "overview" | "reviews" | "posts" | "players" | "specs" | "interest";

export function GameHub({
  api,
  game,
  me,
  onBack,
  backLabel = "Quay lại Top game",
  onGame,
  onProfile,
  onAdd,
  localGame,
  onLocalGame,
  onToast,
  webReadOnly = false,
}: {
  api: CommunityAdapter;
  game: PublicGame;
  me: PublicProfile | null;
  onBack: () => void;
  backLabel?: string;
  onGame: (g: PublicGame) => void;
  onProfile: (uid: string) => void;
  onAdd?: (g: PublicGame) => Promise<void>;
  localGame?: SharedLibraryGame;
  onLocalGame?: (id: number) => void;
  onToast?: (msg: string) => void;
  webReadOnly?: boolean;
}) {
  const showVietnamese = !webReadOnly && hasVietnamesePatch(game.title, game.steamId);
  const [hubTab, setHubTab] = useState<HubTab>("overview");
  const [steamRequirements, setRequirements] = useState<SteamRequirements | null>(
    null,
  );
  const [interest, setInterest] = useState<ReleaseInterest | null>(null);
  const [interestBusy, setInterestBusy] = useState(false);
  const calendar = game.calendarRelease;
  const upcoming = Boolean(calendar && !calendar.releasedAt && !interest?.releasedAt && steamRequirements?.comingSoon !== false);
  const requirements = useMemo<SteamRequirements | null>(() => {
    if (!calendar) return steamRequirements;
    const images = calendar.screenshotUrls?.length ? calendar.screenshotUrls : calendar.artworkUrl ? [calendar.artworkUrl] : [];
    return {
      gameKey: game.gameKey,
      title: game.title,
      minimum: null,
      recommended: null,
      fetchedAt: '',
      available: false,
      ...steamRequirements,
      coverUrl: steamRequirements?.coverUrl || calendar.coverUrl,
      description: steamRequirements?.description || calendar.summary,
      genres: steamRequirements?.genres?.length ? steamRequirements.genres : calendar.genres,
      developers: steamRequirements?.developers?.length ? steamRequirements.developers : calendar.developers,
      releaseDate: steamRequirements?.releaseDate || releaseDateLabel(calendar.release),
      sourceUrl: steamRequirements?.sourceUrl || calendar.steamUrl || calendar.sourceUrl,
      screenshots: steamRequirements?.screenshots?.length ? steamRequirements.screenshots : images.map(url => ({ thumbnail: url, full: url })),
      source: steamRequirements?.source ?? (calendar.steamUrl ? 'steam' : 'igdb'),
    };
  }, [calendar, game.gameKey, game.title, steamRequirements]);
  const [steamError, setSteamError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [activeShotIndex, setActiveShotIndex] = useState(0);

  const [reports, setReports] = useState<Page<PerformanceReport>>(emptyPage());
  const [localPreview, setLocalPreview] = useState<PerformancePreview | null>(null);
  const [localHardware, setLocalHardware] = useState<HardwareInfo | null>(null);
  const [localFpsStatus, setLocalFpsStatus] = useState<FpsStatus | null>(null);
  const [localAutoCaptureEnabled, setLocalAutoCaptureEnabled] = useState(true);
  const [localAutoShareEnabled, setLocalAutoShareEnabled] = useState(false);
  const [localPreviewLoading, setLocalPreviewLoading] = useState(false);
  const [localPreviewError, setLocalPreviewError] = useState("");
  const [settingUpLocalFps, setSettingUpLocalFps] = useState(false);
  const [reviews, setReviews] = useState<Page<CommunityReview>>(emptyPage());
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [reviewsError, setReviewsError] = useState("");
  const [posts, setPosts] = useState<Page<CommunityPost>>(emptyPage());

  // Performance filter state
  const [gpu, setGpu] = useState("");
  const [resolution, setResolution] = useState("");
  const [preset, setPreset] = useState("");

  // Review composer state
  const [reviewFormOpen, setReviewFormOpen] = useState(false);
  const [score, setScore] = useState(8);
  const [review, setReview] = useState("");
  const [reviewSpoiler, setReviewSpoiler] = useState(false);
  const [dropped, setDropped] = useState(false);
  const [confirmDeleteReview, setConfirmDeleteReview] = useState(false);

  // Post composer state
  const [postComposerOpen, setPostComposerOpen] = useState(false);

  // Report modal state
  const [reportTarget, setReportTarget] = useState<{
    type: "review" | "performance";
    id: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [playersRevision, setPlayersRevision] = useState(0);
  const [failedCoverUrls, setFailedCoverUrls] = useState<string[]>([]);
  const loadSequence = useRef(0);
  const autoSyncedPerfKeys = useRef<Set<string>>(new Set());
  const livePostBus = useLivePostBus();
  const meUidRef = useRef<string | undefined>(me?.uid);
  meUidRef.current = me?.uid;

  useEffect(() => {
    if (!livePostBus) return;
    return livePostBus.subscribeAll((event) => {
      if (event.type === "post-deleted") {
        setPosts((previous) =>
          previous.items.some((post) => post.id === event.postId)
            ? { ...previous, items: previous.items.filter((post) => post.id !== event.postId) }
            : previous,
        );
        return;
      }
      setPosts((previous) => {
        let changed = false;
        const items = previous.items.map((post) => {
          const updated = patchPostWithLiveEvent(post, event, meUidRef.current);
          if (updated !== post) changed = true;
          return updated;
        });
        return changed ? { ...previous, items } : previous;
      });
    });
  }, [livePostBus]);

  const resolvedSteamId = requirements?.steamId || game.steamId;
  const coverCandidates = useMemo(
    () =>
      buildGameHubCoverCandidates(api.publicBase, {
        gameCoverUrl: game.coverUrl,
        requirementsCoverUrl: requirements?.coverUrl,
        fallbackCoverUrl: requirements?.fallbackCoverUrl,
        steamId: resolvedSteamId,
      }),
    [
      api.publicBase,
      game.coverUrl,
      requirements?.coverUrl,
      requirements?.fallbackCoverUrl,
      resolvedSteamId,
    ],
  );
  const effectiveCoverImg = useMemo(
    () => coverCandidates.find((u) => !failedCoverUrls.includes(u)) || "",
    [coverCandidates, failedCoverUrls],
  );

  const qualifiedGameCover = game.coverUrl
    ? qualifyCommunityUrl(api.publicBase, game.coverUrl)
    : "";
  const resolvedCoverUrl =
    (requirements?.coverUrl?.startsWith("/api/images/") &&
      requirements.coverUrl) ||
    (game.coverUrl && !failedCoverUrls.includes(qualifiedGameCover)
      ? game.coverUrl
      : undefined) ||
    requirements?.coverUrl ||
    requirements?.fallbackCoverUrl ||
    null;

  const activeGame: PublicGame = {
    ...game,
    title:
      requirements?.title && requirements.title !== game.gameKey
        ? requirements.title
        : game.title,
    steamId: resolvedSteamId,
    coverUrl: resolvedCoverUrl,
  };

  const base = `/games/${encodeURIComponent(game.gameKey)}`;

  async function toggleInterest() {
    if (!calendar) return;
    if (!me) {
      void api.signIn().catch(error => setError(communityError(error)));
      return;
    }
    setInterestBusy(true);
    setError('');
    try {
      const result = await saveReleaseInterest(api, calendar.igdbId, !interest?.interested);
      setInterest(result);
      if (result.releasedAt) await load();
    } catch (error) {
      setError(communityError(error));
    } finally {
      setInterestBusy(false);
    }
  }

  const loadLocalPerformance = useCallback(async () => {
    const gameId = localGame?.localGameId;
    if (!gameId || !window.electronAPI?.getPerformancePreview) {
      setLocalPreview(null);
      setLocalFpsStatus(null);
      return;
    }

    setLocalPreviewLoading(true);
    setLocalPreviewError("");
    try {
      const statusPromise = window.electronAPI.getFpsStatus
        ? window.electronAPI.getFpsStatus().catch(() => null)
        : Promise.resolve(null);
      const settingsPromise = window.electronAPI.getSettings
        ? window.electronAPI.getSettings().catch(() => null)
        : Promise.resolve(null);
      const hardwarePromise = window.electronAPI.getHardwareInfo
        ? window.electronAPI.getHardwareInfo().catch(() => null)
        : Promise.resolve(null);
      const [preview, status, settings, hw] = await Promise.all([
        window.electronAPI.getPerformancePreview(gameId),
        statusPromise,
        settingsPromise,
        hardwarePromise,
      ]);
      setLocalPreview(preview);
      setLocalFpsStatus(status);
      if (hw) setLocalHardware(hw);
      if (settings) {
        setLocalAutoCaptureEnabled(settings.fpsAutoCaptureEnabled);
        setLocalAutoShareEnabled(settings.fpsAutoShareEnabled);
      }
    } catch (e) {
      setLocalPreviewError(communityError(e));
    } finally {
      setLocalPreviewLoading(false);
    }
  }, [localGame?.localGameId]);

  useEffect(() => {
    void loadLocalPerformance();
  }, [loadLocalPerformance]);

  const autoSelectedLocalReport = useMemo(() => {
    const items = (localPreview?.reports || []).filter(
      (r) => Number.isFinite(r.fpsAverage) && r.fpsAverage > 0 && (r.samples || 0) >= 10,
    );
    if (items.length === 0) return null;
    return (
      items.find((r) => r.snapshotAvailable && r.cpu && r.gpu && r.ramGb > 0 && r.graphics.width && r.graphics.height) ||
      items.find((r) => r.snapshotAvailable && r.cpu && r.gpu && r.ramGb > 0) ||
      items[0]
    );
  }, [localPreview]);

  // Tự động chọn phiên FPS đo được và đồng bộ lên trang game cộng đồng khi dữ liệu thay đổi
  useEffect(() => {
    const gameId = localGame?.localGameId;
    if (
      loading ||
      !me?.uid ||
      !gameId ||
      !localAutoShareEnabled ||
      !autoSelectedLocalReport ||
      !window.electronAPI?.syncGamePerformance
    ) {
      return;
    }
    const alreadySynced = reports.items.some(
      (r) =>
        r.uid === me.uid &&
        Math.abs(r.fpsAverage - autoSelectedLocalReport.fpsAverage) < 0.05 &&
        r.measuredAt === autoSelectedLocalReport.measuredAt,
    );
    if (alreadySynced) return;
    const syncKey = `${game.gameKey}:${autoSelectedLocalReport.sessionId}:${autoSelectedLocalReport.fpsAverage}:${autoSelectedLocalReport.measuredAt}`;
    if (autoSyncedPerfKeys.current.has(syncKey)) return;
    autoSyncedPerfKeys.current.add(syncKey);

    let cancelled = false;
    void window.electronAPI
      .syncGamePerformance(gameId)
      .then((res) => {
        if (!cancelled && res?.synced) {
          return api
            .request<Page<PerformanceReport>>(`${base}/performance`)
            .then((next) => {
              if (!cancelled) setReports(next);
            });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    api,
    autoSelectedLocalReport,
    base,
    game.gameKey,
    loading,
    localAutoShareEnabled,
    localGame?.localGameId,
    me?.uid,
    reports.items,
  ]);

  // Tự tải lại FPS đo cục bộ khi game được cập nhật (ví dụ vừa xong phiên chơi hoặc vừa đồng bộ AMD)
  useEffect(() => {
    const gameId = localGame?.localGameId;
    if (!gameId || !window.electronAPI?.onGameUpdated) return;
    return window.electronAPI.onGameUpdated((updatedGame) => {
      if (updatedGame?.id === gameId) {
        void loadLocalPerformance();
      }
    });
  }, [loadLocalPerformance, localGame?.localGameId]);

  const enableLocalFps = async () => {
    if (!window.electronAPI?.saveSettings) return;
    setSettingUpLocalFps(true);
    setLocalPreviewError("");
    try {
      const result = await setupFpsCapture();
      if (!result.ok) {
        setLocalPreviewError(formatUserError(result.error, "Không thể bật đo FPS."));
        return;
      }
      await window.electronAPI.saveSettings({ fpsAutoCaptureEnabled: true });
      setLocalAutoCaptureEnabled(true);
      onToast?.("Đã bật đo FPS. Phiên chơi tiếp theo sẽ được lưu sau khi thoát game.");
      const status = await window.electronAPI.getFpsStatus?.();
      if (status) setLocalFpsStatus(status);
    } catch (e) {
      setLocalPreviewError(communityError(e));
    } finally {
      setSettingUpLocalFps(false);
    }
  };

  const toggleLocalAutoShare = async (enabled: boolean) => {
    if (!window.electronAPI?.saveSettings) return;
    const previous = localAutoShareEnabled;
    setLocalAutoShareEnabled(enabled);
    try {
      await window.electronAPI.saveSettings({ fpsAutoShareEnabled: enabled });
    } catch (e) {
      setLocalAutoShareEnabled(previous);
      setLocalPreviewError(communityError(e));
    }
  };

  const load = useCallback(async () => {
    const ticket = ++loadSequence.current;
    setLoading(true);
    setError("");
    setSteamError("");
    setReviewsLoading(true);
    setReviewsError("");
    const reqQuery = game.title ? `?title=${encodeURIComponent(game.title)}` : "";
    const details = api.request<SteamRequirements>(`${base}/requirements${reqQuery}`);
    const releaseStatus = calendar ? loadReleaseInterest(api, calendar.igdbId) : Promise.resolve(null);
    const hasLaunched = !calendar || calendar.releasedAt
      ? Promise.resolve(true)
      : Promise.allSettled([details, releaseStatus]).then(([info, status]) =>
        (info.status === 'fulfilled' && info.value.comingSoon === false) ||
        (status.status === 'fulfilled' && Boolean(status.value?.releasedAt)),
      );
    const results = await Promise.allSettled([
      details,
      hasLaunched.then(launched => launched ? api.request<Page<PerformanceReport>>(`${base}/performance`) : emptyPage<PerformanceReport>()),
      hasLaunched.then(launched => launched ? api.request<Page<CommunityReview>>(`${base}/reviews`) : emptyPage<CommunityReview>()).then(
        (value) => {
          if (ticket === loadSequence.current) {
            setReviews(value);
            setReviewsLoading(false);
          }
          return value;
        },
        (reason) => {
          if (ticket === loadSequence.current) {
            setReviewsError(communityError(reason));
            setReviewsLoading(false);
          }
          throw reason;
        },
      ),
      hasLaunched.then(launched => launched ? api.request<Page<CommunityPost>>(
        `/posts?gameKey=${encodeURIComponent(game.gameKey)}&excludeKind=review`,
      ) : emptyPage<CommunityPost>()),
      releaseStatus,
    ]);
    if (ticket !== loadSequence.current) return;
    if (results[0].status === "fulfilled") setRequirements(results[0].value);
    else {
      setRequirements(null);
      setSteamError(communityError(results[0].reason));
    }
    if (results[1].status === "fulfilled") setReports(results[1].value);
    else setError(communityError(results[1].reason));
    if (results[3].status === "fulfilled") setPosts(results[3].value);
    else setError(communityError(results[3].reason));
    if (results[4].status === 'fulfilled') setInterest(results[4].value);
    setLoading(false);
    setPlayersRevision((value) => value + 1);
  }, [api, base, calendar, game.gameKey, game.title, me?.uid]);

  useEffect(() => {
    setHubTab("overview");
    setReports(emptyPage());
    setReviews(emptyPage());
    setPosts(emptyPage());
    setRequirements(null);
    setGpu("");
    setResolution("");
    setPreset("");
    setReviewFormOpen(false);
    setPostComposerOpen(false);
    void load();
    return () => { loadSequence.current++; };
  }, [load]);

  useEffect(() => {
    if (!upcoming && hubTab === 'interest') setHubTab('overview');
  }, [upcoming, hubTab]);

  useEffect(() => {
    if (!upcoming || !calendar) return;
    let active = true;
    const timer = setInterval(() => {
      void loadReleaseInterest(api, calendar.igdbId).then(status => {
        if (!active || !status.releasedAt) return;
        setInterest(status);
        void load();
      }).catch(() => {});
    }, 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [api, calendar, load, upcoming]);

  const myReview = useMemo(
    () => reviews.items.find((r) => r.uid === me?.uid) || null,
    [reviews.items, me?.uid],
  );

  useEffect(() => {
    if (myReview) {
      setScore(myReview.score);
      setReview(myReview.review);
      setReviewSpoiler(myReview.spoiler);
      setDropped(myReview.dropped);
    }
  }, [myReview]);

  const refreshPost = async (id: string) => {
    try {
      const latest = await api.request<CommunityPost>(`/posts/${id}`);
      setPosts((previous) => ({
        ...previous,
        items: previous.items.map((p) => (p.id === id ? latest : p)),
      }));
    } catch (e) {
      if (/not found/.test(String((e as Error).message))) {
        setPosts((previous) => ({
          ...previous,
          items: previous.items.filter((p) => p.id !== id),
        }));
        const current = await api.request<Page<CommunityReview>>(
          `${base}/reviews`,
        );
        setReviews(current);
      } else setError(communityError(e));
    }
  };

  const loadPerformance = async (
    more = false,
    overrides?: { gpu?: string; resolution?: string; preset?: string },
  ) => {
    setBusy(true);
    try {
      const activeGpu = overrides?.gpu ?? gpu;
      const activeRes = overrides?.resolution ?? resolution;
      const activePreset = overrides?.preset ?? preset;
      const params = new URLSearchParams({
        offset: String(more ? reports.nextOffset : 0),
      });
      if (activeGpu) params.set("gpu", activeGpu);
      if (activeRes) {
        const [w, h] = activeRes.split("x");
        params.set("width", w);
        params.set("height", h);
      }
      if (activePreset) params.set("preset", activePreset);
      const next = await api.request<Page<PerformanceReport>>(
        `${base}/performance?${params}`,
      );
      setReports(
        more
          ? {
              ...next,
              items: [...reports.items, ...next.items],
            }
          : next,
      );
    } catch (e) {
      setError(communityError(e));
    } finally {
      setBusy(false);
    }
  };

  const minSpecs = useMemo(
    () => parseSteamRequirements(requirements?.minimum),
    [requirements?.minimum],
  );
  const recSpecs = useMemo(
    () => parseSteamRequirements(requirements?.recommended),
    [requirements?.recommended],
  );

  const perfStats = useMemo(() => {
    const items = reports.items;
    if (!items.length) return null;
    const avg =
      items.reduce((acc, r) => acc + r.fpsAverage, 0) / items.length;
    const min = Math.min(...items.map((r) => r.fpsAverage));
    const max = Math.max(...items.map((r) => r.fpsAverage));
    const verified = items.filter((r) => r.source === "presentmon").length;
    return { count: items.length, avg, min, max, verified };
  }, [reports.items]);

  const reviewStats = useMemo(() => {
    const items = reviews.items;
    if (!items.length) return null;
    const avg = items.reduce((acc, r) => acc + r.score, 0) / items.length;
    const dropCount = items.filter((r) => r.dropped).length;
    return { count: items.length, avg, dropCount };
  }, [reviews.items]);

  useEffect(() => {
    setFailedCoverUrls([]);
  }, [game.gameKey]);

  return (
    <section className="gv-stack">
      <div className="gv-top">
        <button type="button" className="gv-link" onClick={onBack}>
          <ArrowLeft size={16} />
          {backLabel}
        </button>
        <div className="gv-actions">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={15} />
            Làm mới
          </button>
          {!upcoming && onAdd && !localGame && (
            <button
              type="button"
              className="gv-primary"
              onClick={() =>
                void onAdd(activeGame)
                  .then(() => {
                    setNotice("Đã thêm game vào danh sách Chờ chơi.");
                    onToast?.("Đã thêm vào Chờ chơi.");
                  })
                  .catch((e) => setError(communityError(e)))
              }
            >
              <BookmarkPlus size={15} />
              Thêm vào Chờ chơi
            </button>
          )}
          {!upcoming && localGame?.localGameId && onLocalGame && (
            <button
              type="button"
              className="gv-btn-cyan"
              onClick={() => onLocalGame(localGame.localGameId!)}
            >
              Mở trong thư viện
            </button>
          )}
        </div>
      </div>

      {/* Hero Header */}
      <div className="gv-game-hero">
        {effectiveCoverImg ? (
          <img
            key={effectiveCoverImg}
            className="gv-game-hero-cover"
            src={effectiveCoverImg}
            alt={`Ảnh bìa ${activeGame.title}`}
            onError={() => {
              setFailedCoverUrls((prev) =>
                prev.includes(effectiveCoverImg)
                  ? prev
                  : [...prev, effectiveCoverImg],
              );
            }}
          />
        ) : (
          <div
            className="gv-game-hero-cover"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#6b7386",
            }}
          >
            No Cover
          </div>
        )}

        <div className="gv-stack" style={{ justifyContent: "space-between" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 28, fontWeight: 800 }}>{activeGame.title}</h1>

            {/* Compact Community Rating Showcase */}
            {upcoming ? <span className="gv-pill gv-pill-amber">Sắp ra mắt</span> : <div
              className="gv-meta-rating-card"
              role="button"
              tabIndex={0}
              onClick={() => setHubTab("reviews")}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setHubTab("reviews");
                }
              }}
              title="Nhấn để xem chi tiết các đánh giá cộng đồng"
            >
              <div className="gv-meta-score-box-wrap">
                <div
                  className={`gv-meta-score-badge gv-meta-${getMetacriticTier(reviewStats?.avg)}`}
                >
                  {reviewStats && reviewStats.count > 0
                    ? formatScore(reviewStats.avg)
                    : "--"}
                </div>
                <div className="gv-meta-score-details">
                  <div className="gv-meta-stats-row">
                    <span className="gv-meta-count">
                      <strong>{reviewStats?.count ?? 0}</strong> đánh giá
                    </span>
                    {reviewStats && reviewStats.dropCount > 0 && (
                      <>
                        <span className="gv-meta-sep">·</span>
                        <span className="gv-meta-drop">
                          {reviewStats.dropCount} bỏ dở
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>}
          </div>

          {requirements?.description && (
            <p style={{ color: "#d4d8e4", fontSize: 14, margin: "4px 0 8px 0", lineHeight: 1.5 }}>
              {requirements.description}
            </p>
          )}

          <div className="gv-actions" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {requirements?.genres?.map((g) => (
              <span key={g} className="gv-pill">
                {g}
              </span>
            ))}
            {!!requirements?.developers?.length && (
              <span className="gv-muted" style={{ fontSize: 13 }}>
                · Phát triển: <strong style={{ color: "#cbd5e1" }}>{requirements.developers.join(", ")}</strong>
              </span>
            )}
            {requirements?.releaseDate && (
              <span className="gv-muted" style={{ fontSize: 13 }}>
                · Phát hành: <strong style={{ color: "#cbd5e1" }}>{requirements.releaseDate}</strong>
              </span>
            )}
            {requirements?.sourceUrl && (
              <a
                className="gv-pill gv-pill-cyan"
                href={requirements.sourceUrl}
                target="_blank"
                rel="noreferrer"
                style={{ marginLeft: 4 }}
              >
                {requirements.source === "igdb" ? "IGDB" : "Steam Store"} <ExternalLink size={11} />
              </a>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="gv-error">
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div role="status" className="gv-notice">
          <span>{notice}</span>
        </div>
      )}

      {/* GameHub Sub-navigation */}
      <div className="gv-nav-bar" role="tablist" aria-label="Chi tiết game cộng đồng">
        <button
          type="button"
          role="tab"
          aria-pressed={hubTab === "overview"}
          onClick={() => setHubTab("overview")}
        >
          <Sparkles size={15} />
          Tổng quan
        </button>
        {!upcoming && <>
        <button
          type="button"
          role="tab"
          aria-pressed={hubTab === "reviews"}
          onClick={() => setHubTab("reviews")}
        >
          <Star size={15} />
          Đánh giá ({reviews.items.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-pressed={hubTab === "posts"}
          onClick={() => setHubTab("posts")}
        >
          <MessageSquareText size={15} />
          Bài viết & Ảnh ({posts.items.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-pressed={hubTab === "players"}
          onClick={() => setHubTab("players")}
        >
          <Users size={15} />
          Người chơi
        </button>
        </>}
        <button
          type="button"
          role="tab"
          aria-pressed={hubTab === "specs"}
          onClick={() => setHubTab("specs")}
        >
          <Cpu size={15} />
          {upcoming ? 'Cấu hình' : `Cấu hình & FPS (${reports.items.length})`}
        </button>
        {showVietnamese && <button type="button" role="tab" aria-pressed={hubTab === "vietnamese"} onClick={() => setHubTab("vietnamese")}>
          <Languages size={15} /> Việt hóa
        </button>}
        {upcoming && <button type="button" role="tab" aria-pressed={hubTab === "interest"} onClick={() => setHubTab("interest")}>
          <Bell size={15} />
          Quan tâm{interest?.interested ? ' · Đang theo dõi' : ''}
        </button>}
      </div>

      {showVietnamese && hubTab === "vietnamese" && <VietnamesePatch />}
      {upcoming && hubTab === "interest" && (
        <section className="gv-card gv-stack" aria-label="Thông báo phát hành">
          <div className="gv-top">
            <div>
              <h2>Thông báo phát hành</h2>
              <p className="gv-muted">{interest?.interested ? 'GameVault sẽ gửi thông báo khi game phát hành.' : 'Bấm Quan tâm để nhận thông báo khi game phát hành.'}</p>
            </div>
            {!webReadOnly && <button type="button" className={interest?.interested ? undefined : 'gv-primary'} disabled={loading || interestBusy}
              aria-pressed={Boolean(interest?.interested)} onClick={() => void toggleInterest()}>
              <Bell size={15} />
              {interestBusy ? 'Đang lưu…' : !me ? 'Đăng nhập để quan tâm' : interest?.interested ? 'Bỏ quan tâm' : 'Quan tâm'}
            </button>}
          </div>
        </section>
      )}

      {/* TAB 0: TỔNG QUAN (THÔNG TIN + ĐIỂM + ĐÁNH GIÁ ĐẦU, FPS Ở CUỐI) */}
      {hubTab === "overview" && (
        <div className="gv-stack">
          {!!requirements?.screenshots?.length && (() => {
            const shots = requirements.screenshots;
            const safeIdx = Math.min(activeShotIndex, shots.length - 1);
            const current = shots[safeIdx];
            const currentFull = qualifyCommunityUrl(api.publicBase, current.full) || current.full;
            const prevShot = (e: React.MouseEvent) => {
              e.stopPropagation();
              setActiveShotIndex((safeIdx - 1 + shots.length) % shots.length);
            };
            const nextShot = (e: React.MouseEvent) => {
              e.stopPropagation();
              setActiveShotIndex((safeIdx + 1) % shots.length);
            };
            return (
              <div className="gv-card gv-stack">
                <div className="gv-top">
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Images size={17} style={{ color: "var(--gv-cyan)" }} />
                    <h2>Hình ảnh trong game</h2>
                  </div>
                  <span className="gv-muted" style={{ fontSize: 12 }}>
                    {safeIdx + 1} / {shots.length} · {calendar && !steamRequirements?.screenshots?.length ? "IGDB" : requirements.source === "igdb" ? "IGDB" : "Steam"}
                  </span>
                </div>
                <div className="gv-gallery-showcase">
                  <div
                    className="gv-gallery-stage"
                    onClick={() => setLightboxSrc(currentFull)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setLightboxSrc(currentFull);
                      } else if (e.key === "ArrowLeft" && shots.length > 1) {
                        setActiveShotIndex((safeIdx - 1 + shots.length) % shots.length);
                      } else if (e.key === "ArrowRight" && shots.length > 1) {
                        setActiveShotIndex((safeIdx + 1) % shots.length);
                      }
                    }}
                    title="Bấm để phóng to ảnh"
                  >
                    <img
                      src={currentFull}
                      alt={`${activeGame.title} screenshot ${safeIdx + 1}`}
                    />
                    {shots.length > 1 && (
                      <>
                        <button
                          type="button"
                          className="gv-gallery-nav-btn prev"
                          onClick={prevShot}
                          aria-label="Ảnh trước"
                        >
                          <ChevronLeft size={22} />
                        </button>
                        <button
                          type="button"
                          className="gv-gallery-nav-btn next"
                          onClick={nextShot}
                          aria-label="Ảnh tiếp theo"
                        >
                          <ChevronRight size={22} />
                        </button>
                      </>
                    )}
                  </div>
                  {shots.length > 1 && (
                    <div className="gv-gallery-rail" aria-label="Danh sách ảnh trong game">
                      {shots.map((shot, idx) => {
                        const thumb = qualifyCommunityUrl(api.publicBase, shot.thumbnail) || shot.thumbnail;
                        return (
                          <button
                            key={`${shot.full}-${idx}`}
                            type="button"
                            className={`gv-gallery-rail-item${idx === safeIdx ? " active" : ""}`}
                            onClick={() => setActiveShotIndex(idx)}
                            aria-current={idx === safeIdx ? "true" : undefined}
                            title={`Ảnh ${idx + 1}`}
                          >
                            <img
                              src={thumb}
                              alt={`${activeGame.title} thumbnail ${idx + 1}`}
                              loading="lazy"
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* 1. Đánh giá nổi bật từ người chơi */}
          {!upcoming && <div className="gv-card gv-stack">
            <div className="gv-top">
              <div>
                <h2>Đánh giá từ người chơi</h2>
                <p className="gv-muted">
                  {reviewStats
                    ? `Điểm trung bình ${formatScore(reviewStats.avg)}/10 từ ${reviewStats.count} người chơi${reviewStats.dropCount > 0 ? ` (${reviewStats.dropCount} đã bỏ game)` : ""}.`
                    : "Chưa có đánh giá nào cho game này."}
                </p>
              </div>
              <div className="gv-actions">
                <button
                  type="button"
                  className="gv-primary"
                  onClick={() => {
                    if (!me) {
                      void api.signIn().catch((e) => setError(communityError(e)));
                      return;
                    }
                    setHubTab("reviews");
                    setReviewFormOpen(true);
                  }}
                >
                  {myReview ? (
                    <>
                      <Pencil size={15} /> Sửa đánh giá
                    </>
                  ) : (
                    <>
                      <Star size={15} /> Viết đánh giá
                    </>
                  )}
                </button>
                {reviews.items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHubTab("reviews")}
                  >
                    Xem tất cả ({reviews.items.length})
                    <ChevronRight size={15} />
                  </button>
                )}
              </div>
            </div>

            {reviewsLoading && <p role="status" className="gv-muted">Đang tải đánh giá…</p>}
            {reviewsError && (
              <div role="alert" className="gv-error">
                <span>{reviewsError}</span>
                <button type="button" onClick={() => void load()}>Thử lại</button>
              </div>
            )}
            {reviews.items.length === 0 && !reviewsLoading && !reviewsError ? (
              <div className="gv-empty">
                <p>Chưa có đánh giá nào. Hãy là người đầu tiên chia sẻ cảm nhận!</p>
              </div>
            ) : (
              <div className="gv-stack">
                {reviews.items.slice(0, 3).map((r) => (
                  <ReviewItem
                    key={r.id}
                    review={r}
                    me={me}
                    publicBase={api.publicBase}
                    onProfile={onProfile}
                    onEdit={
                      me?.uid === r.uid
                        ? () => {
                            setHubTab("reviews");
                            setReviewFormOpen(true);
                          }
                        : undefined
                    }
                    onReport={() =>
                      me
                        ? setReportTarget({ type: "review", id: r.id })
                        : void api
                            .signIn()
                            .catch((e) => setError(communityError(e)))
                    }
                  />
                ))}
              </div>
            )}
          </div>}

          {/* 2. Yêu cầu cấu hình từ Steam */}
          <div className="gv-card gv-stack">
            <div className="gv-top">
              <div>
                <h2>Yêu cầu cấu hình từ Steam</h2>
                <p className="gv-muted">
                  Thông số chính thức từ trang cửa hàng Steam.
                </p>
              </div>
              {requirements?.fetchedAt && (
                <span className="gv-muted" style={{ fontSize: 12 }}>
                  Cập nhật:{" "}
                  {new Date(requirements.fetchedAt).toLocaleDateString("vi-VN")}
                </span>
              )}
            </div>

            {steamError ? (
              <div className="gv-empty">
                <p>{steamError}</p>
                <button type="button" onClick={() => void load()}>
                  Thử lại
                </button>
              </div>
            ) : (
              <div className="gv-spec-grid">
                <div className="gv-card-subtle gv-stack-sm">
                  <span className="gv-pill gv-pill-amber" style={{ width: "fit-content" }}>
                    Cấu hình Tối thiểu
                  </span>
                  {minSpecs.length > 0 ? (
                    <div className="gv-spec-table">
                      {minSpecs.map((row, idx) => (
                        <div className="gv-spec-item" key={idx}>
                          <span className="gv-spec-key">{row.label}</span>
                          <span className="gv-spec-val">{row.value}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="gv-muted">
                      {loading
                        ? "Đang tải từ Steam…"
                        : "Steam chưa cung cấp cấu hình tối thiểu."}
                    </p>
                  )}
                </div>

                <div className="gv-card-subtle gv-stack-sm">
                  <span className="gv-pill gv-pill-emerald" style={{ width: "fit-content" }}>
                    Cấu hình Đề nghị
                  </span>
                  {recSpecs.length > 0 ? (
                    <div className="gv-spec-table">
                      {recSpecs.map((row, idx) => (
                        <div className="gv-spec-item" key={idx}>
                          <span className="gv-spec-key">{row.label}</span>
                          <span className="gv-spec-val">{row.value}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="gv-muted">
                      {loading
                        ? "Đang tải từ Steam…"
                        : "Steam chưa công bố cấu hình đề nghị."}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 3. Mục FPS thực tế ở cuối */}
          {!upcoming && <div className="gv-card gv-stack">
            <div className="gv-top">
              <div>
                <h2>FPS & cấu hình thực tế</h2>
                <p className="gv-muted">
                  Phiên đo trên máy bạn và báo cáo từ người chơi khác.
                </p>
              </div>
              <div className="gv-actions">
                <button
                  type="button"
                  onClick={() => setHubTab("specs")}
                >
                  Lọc &amp; Xem tất cả ({reports.items.length})
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>

            {autoSelectedLocalReport &&
              !reports.items.some((item) => item.uid && item.uid === me?.uid) &&
              (() => {
                const r = autoSelectedLocalReport;
                return (
                  <div className="gv-stack-sm">
                    <div className="gv-perf-section-label">Phiên đo trên máy bạn (đang chờ đồng bộ)</div>
                    <article className="gv-perf-card">
                      <div className="gv-stack-sm">
                        <div className="gv-actions" style={{ gap: 10 }}>
                          <Avatar
                            name={me?.nickname || "Bạn"}
                            url={me?.avatarUrl}
                            look={me?.shopLook}
                            size={36}
                          />
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 14, color: "#f1f3f7" }}>
                              <ShopName itemId={me?.shopLook?.name}>
                                {me?.nickname || "Máy của bạn"}
                              </ShopName>
                            </div>
                            <div className="gv-actions" style={{ gap: 6, marginTop: 2 }}>
                              <span className="gv-pill gv-pill-cyan">Máy bạn · Tự chọn đồng bộ</span>
                              <span className="gv-pill gv-pill-emerald">Tự đo</span>
                              <span className="gv-muted" style={{ fontSize: 12 }}>
                                {new Date(r.measuredAt).toLocaleString("vi-VN")}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>
                          <Monitor size={14} style={{ display: "inline", marginRight: 6 }} />
                          {r.gpu || localHardware?.gpus?.map((g) => g.name).filter(Boolean).join(" / ") || "GPU chưa nhận diện"} ·{" "}
                          {r.cpu || localHardware?.cpu_name || "CPU chưa nhận diện"} ·{" "}
                          {(r.ramGb > 0 ? r.ramGb : localHardware?.ram_gb || 0) > 0
                            ? `${r.ramGb > 0 ? r.ramGb : localHardware?.ram_gb} GB RAM`
                            : "RAM chưa nhận diện"}
                        </div>
                        <div className="gv-actions" style={{ gap: 6 }}>
                          <span className="gv-pill gv-pill-cyan">
                            {r.graphics.width && r.graphics.height
                              ? `${r.graphics.width}×${r.graphics.height}${r.graphics.source === "display" ? " (màn hình)" : ""}`
                              : localHardware?.display?.width && localHardware?.display?.height
                                ? `${localHardware.display.width}×${localHardware.display.height} (Màn hình)`
                                : "Chưa nhận diện độ phân giải"}
                          </span>
                          <span className="gv-pill">{r.graphics.preset || "Mức đồ họa chưa nhận diện"}</span>
                        </div>
                      </div>
                      <div className="gv-fps-box">
                        <div className="gv-fps-big">{r.fpsAverage.toFixed(1)}</div>
                        <div className="gv-muted" style={{ fontSize: 11 }}>AVG FPS</div>
                        <div className="gv-muted" style={{ fontSize: 11, marginTop: 4 }}>
                          1% Low: {r.fpsLow != null ? r.fpsLow.toFixed(1) : "—"}
                        </div>
                      </div>
                    </article>
                  </div>
                );
              })()}

            {reports.items.length > 0 ? (
              <div className="gv-stack">
                {reports.items.slice(0, 5).map((r) => (
                  <article className="gv-perf-card" key={r.id}>
                    <div className="gv-stack-sm">
                      <div className="gv-actions" style={{ gap: 10 }}>
                        {r.uid ? (
                          <AuthorChip
                            author={{
                              nickname: r.nickname || "Người chơi",
                              avatarUrl: r.avatarUrl,
                              shopLook: r.shopLook,
                            }}
                            avatarSize={36}
                            onOpen={() => onProfile(r.uid!)}
                            suffix={r.uid === me?.uid ? " (Bạn)" : undefined}
                          />
                        ) : (
                          <>
                            <Avatar
                              name={r.nickname}
                              url={r.avatarUrl}
                              size={36}
                            />
                            <span className="gv-perf-author">{r.nickname}</span>
                          </>
                        )}
                      </div>
                      <div className="gv-perf-hw-row">
                        <span className="gv-perf-hw-chip">
                          <Monitor size={13} />
                          <span>{r.gpu || "GPU chưa nhận diện"}</span>
                        </span>
                        <span className="gv-perf-hw-chip">
                          <span>{r.cpu || "CPU chưa nhận diện"}</span>
                        </span>
                        <span className="gv-perf-hw-chip">
                          <span>{r.ramGb > 0 ? `${r.ramGb} GB RAM` : "RAM chưa nhận diện"}</span>
                        </span>
                      </div>
                      <div className="gv-actions" style={{ gap: 6, flexWrap: "wrap" }}>
                        {r.graphics.width && r.graphics.height ? (
                          <span className="gv-pill gv-pill-cyan">
                            {r.graphics.width}×{r.graphics.height}
                            {r.graphics.source === "display" ? " (màn hình)" : ""}
                          </span>
                        ) : null}
                        {r.graphics.preset ? (
                          <span className="gv-pill">{r.graphics.preset}</span>
                        ) : null}
                        {r.graphics.upscaling && r.graphics.upscaling !== "Off" && (
                          <span className="gv-pill">Upscaling: {r.graphics.upscaling}</span>
                        )}
                        {r.graphics.frameGeneration && r.graphics.frameGeneration !== "Off" && (
                          <span className="gv-pill">FG: {r.graphics.frameGeneration}</span>
                        )}
                        {r.graphics.rayTracing && r.graphics.rayTracing !== "Off" && (
                          <span className="gv-pill">RT: {r.graphics.rayTracing}</span>
                        )}
                      </div>
                      <GraphicsConfigBlock graphics={r.graphics} localGameId={localGame?.localGameId} />
                    </div>
                    <div className="gv-fps-box">
                      <div className="gv-fps-big">{r.fpsAverage.toFixed(1)}</div>
                      <div className="gv-fps-label">AVG FPS</div>
                      {r.fpsLow != null && (
                        <div className="gv-fps-low">
                          1% Low: {r.fpsLow.toFixed(1)}
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              !loading && (
                <div className="gv-empty">
                  <p>Chưa có báo cáo cộng đồng cho game này. Phiên đo trên máy bạn sẽ hiện riêng khi có dữ liệu.</p>
                </div>
              )
            )}
          </div>}
        </div>
      )}

      {/* TAB 1: CẤU HÌNH & HIỆU NĂNG THẬT */}
      {hubTab === "specs" && (
        <div className="gv-stack">
          <div className="gv-card gv-stack">
            <div className="gv-top">
              <div>
                <h2>Yêu cầu cấu hình từ Steam</h2>
                <p className="gv-muted">
                  Thông số chính thức từ trang cửa hàng Steam.
                </p>
              </div>
              {requirements?.fetchedAt && (
                <span className="gv-muted" style={{ fontSize: 12 }}>
                  Cập nhật:{" "}
                  {new Date(requirements.fetchedAt).toLocaleDateString("vi-VN")}
                </span>
              )}
            </div>

            {steamError ? (
              <div className="gv-empty">
                <p>{steamError}</p>
                <button type="button" onClick={() => void load()}>
                  Thử lại
                </button>
              </div>
            ) : (
              <div className="gv-spec-grid">
                <div className="gv-card-subtle gv-stack-sm">
                  <span className="gv-pill gv-pill-amber" style={{ width: "fit-content" }}>
                    Cấu hình Tối thiểu
                  </span>
                  {minSpecs.length > 0 ? (
                    <div className="gv-spec-table">
                      {minSpecs.map((row, idx) => (
                        <div className="gv-spec-item" key={idx}>
                          <span className="gv-spec-key">{row.label}</span>
                          <span className="gv-spec-val">{row.value}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="gv-muted">
                      {loading
                        ? "Đang tải từ Steam…"
                        : "Steam chưa cung cấp cấu hình tối thiểu."}
                    </p>
                  )}
                </div>

                <div className="gv-card-subtle gv-stack-sm">
                  <span className="gv-pill gv-pill-emerald" style={{ width: "fit-content" }}>
                    Cấu hình Đề nghị
                  </span>
                  {recSpecs.length > 0 ? (
                    <div className="gv-spec-table">
                      {recSpecs.map((row, idx) => (
                        <div className="gv-spec-item" key={idx}>
                          <span className="gv-spec-key">{row.label}</span>
                          <span className="gv-spec-val">{row.value}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="gv-muted">
                      {loading
                        ? "Đang tải từ Steam…"
                        : "Steam chưa công bố cấu hình đề nghị."}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {!upcoming && <>
          {localGame?.localGameId && (
            <section className="gv-stack">
              <div className="gv-top">
                <div>
                  <h2>FPS đo trên máy bạn</h2>
                  <p className="gv-muted">
                    App tự động quét từ PresentMon / AMD GameReport, tự chọn phiên đại diện và đồng bộ lên Cộng đồng khi có dữ liệu mới.
                  </p>
                </div>
                <div className="gv-actions">
                  {localFpsStatus && (
                    <span className={`gv-pill ${localAutoCaptureEnabled && localFpsStatus.ready ? "gv-pill-emerald" : "gv-pill-amber"}`}>
                      {!localAutoCaptureEnabled
                        ? "Đo FPS đang tắt"
                        : localFpsStatus.taskStale
                          ? "Cần bật lại tác vụ đo FPS"
                          : localFpsStatus.ready
                            ? "Đo FPS sẵn sàng"
                            : "Cần thiết lập"}
                    </span>
                  )}
                  {(!localAutoCaptureEnabled || !localFpsStatus?.ready) && (
                    <button
                      type="button"
                      className="gv-btn-cyan"
                      disabled={settingUpLocalFps}
                      onClick={() => void enableLocalFps()}
                    >
                      {settingUpLocalFps ? <Loader2 size={14} className="animate-spin" /> : <Gauge size={14} />}
                      {settingUpLocalFps ? "Đang bật đo..." : "Bật đo FPS"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="gv-icon-btn"
                    aria-label="Tải lại các phiên FPS trên máy"
                    title="Tải lại các phiên FPS trên máy"
                    disabled={localPreviewLoading}
                    onClick={() => void loadLocalPerformance()}
                  >
                    <RefreshCw size={15} className={localPreviewLoading ? "animate-spin" : ""} />
                  </button>
                </div>
              </div>

              <label className="gv-check">
                <input
                  type="checkbox"
                  checked={localAutoShareEnabled}
                  disabled={!localAutoCaptureEnabled}
                  onChange={(e) => void toggleLocalAutoShare(e.target.checked)}
                />
                <span>Tự chia sẻ FPS và cấu hình nhận diện được lên Cộng đồng sau mỗi phiên hợp lệ</span>
              </label>

              {localPreviewLoading ? (
                <p className="gv-muted" role="status">Đang tải các phiên đã đo…</p>
              ) : localPreviewError ? (
                <div className="gv-error" role="alert">
                  <span>{localPreviewError}</span>
                  <button type="button" onClick={() => void loadLocalPerformance()}>Thử lại</button>
                </div>
              ) : localPreview?.reports.length ? (
                <div className="gv-stack" style={{ maxHeight: 420, overflowY: "auto" }}>
                  {localPreview.reports.map((r) => (
                    <article className="gv-perf-card" key={r.sessionId}>
                      <div className="gv-stack-sm">
                        <div className="gv-actions" style={{ gap: 8 }}>
                          <span className="gv-muted" style={{ fontSize: 12 }}>
                            {new Date(r.measuredAt).toLocaleString("vi-VN")}
                          </span>
                          <span className="gv-pill gv-pill-emerald">Tự đo</span>
                          {autoSelectedLocalReport?.sessionId === r.sessionId && (
                            <span className="gv-pill gv-pill-cyan">
                              <CheckCircle2 size={11} /> Tự chọn đồng bộ Cộng đồng
                            </span>
                          )}
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>
                          <Monitor size={14} style={{ display: "inline", marginRight: 6 }} />
                          {r.gpu || localHardware?.gpus?.map((g) => g.name).filter(Boolean).join(" / ") || "GPU chưa nhận diện"} ·{" "}
                          {r.cpu || localHardware?.cpu_name || "CPU chưa nhận diện"} ·{" "}
                          {(r.ramGb > 0 ? r.ramGb : localHardware?.ram_gb || 0) > 0
                            ? `${r.ramGb > 0 ? r.ramGb : localHardware?.ram_gb} GB RAM`
                            : "RAM chưa nhận diện"}
                        </div>
                        <div className="gv-actions" style={{ gap: 6 }}>
                          <span className="gv-pill gv-pill-cyan">
                            {r.graphics.width && r.graphics.height
                              ? `${r.graphics.width}×${r.graphics.height}${r.graphics.source === "display" ? " (màn hình)" : ""}`
                              : localHardware?.display?.width && localHardware?.display?.height
                                ? `${localHardware.display.width}×${localHardware.display.height} (Màn hình)`
                                : "Chưa nhận diện độ phân giải"}
                          </span>
                          <span className="gv-pill">{r.graphics.preset || "Mức đồ họa chưa nhận diện"}</span>
                          <span className="gv-pill">
                            {r.graphics.source === "config"
                              ? "Đọc từ file cấu hình"
                              : r.graphics.source === "manual"
                                ? "Người chơi khai báo"
                                : r.graphics.source === "display"
                                  ? "Độ phân giải màn hình"
                                  : "Chưa nhận diện cấu hình"}
                          </span>
                          {r.graphics.upscaling && <span className="gv-pill">Upscaling: {r.graphics.upscaling}</span>}
                          {r.graphics.frameGeneration && <span className="gv-pill">FG: {r.graphics.frameGeneration}</span>}
                          {r.graphics.rayTracing && <span className="gv-pill">RT: {r.graphics.rayTracing}</span>}
                        </div>
                        <GraphicsConfigBlock graphics={r.graphics} localGameId={localGame?.localGameId} />
                      </div>
                      <div className="gv-fps-box">
                        <div className="gv-fps-big">{r.fpsAverage.toFixed(1)}</div>
                        <div className="gv-muted" style={{ fontSize: 11 }}>AVG FPS</div>
                        <div className="gv-muted" style={{ fontSize: 11, marginTop: 4 }}>
                          1% low: {r.fpsLow != null ? r.fpsLow.toFixed(1) : "—"}
                        </div>
                        <div className="gv-muted" style={{ fontSize: 10, marginTop: 4 }}>
                          {r.samples.toLocaleString("vi-VN")} frames
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="gv-empty">
                  <h3>Chưa có phiên FPS trên máy này</h3>
                  <p>
                    Bật đo rồi chơi và thoát game. FPS và cấu hình sẽ được lưu theo phiên; thiết lập nào không đọc được sẽ được đánh dấu chưa nhận diện.
                  </p>
                  {localFpsStatus?.taskStale && (
                    <p className="gv-muted">
                      Tác vụ đo nền đang trỏ sai thư mục dữ liệu. Bấm “Bật đo FPS” để đăng ký lại
                      (Windows hỏi UAC một lần).
                    </p>
                  )}
                  {!localFpsStatus?.ready && !localFpsStatus?.taskStale && (
                    <p className="gv-muted">Windows sẽ hỏi quyền UAC một lần để tạo tác vụ đo nền.</p>
                  )}
                </div>
              )}
            </section>
          )}

          <div className="gv-card gv-stack">
            <div className="gv-top">
              <div>
                <h2>Báo cáo FPS từ Cộng đồng</h2>
                <p className="gv-muted">
                  Tự động đồng bộ phiên FPS mới nhất của người chơi khi có dữ liệu: FPS, 1% low, phần cứng và thiết lập nhận diện được.
                </p>
              </div>
              <button
                type="button"
                className="gv-icon-btn"
                title="Tải lại báo cáo Cộng đồng"
                aria-label="Tải lại báo cáo Cộng đồng"
                disabled={busy}
                onClick={() => void loadPerformance()}
              >
                <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
              </button>
            </div>

            {perfStats && (
              <div className="gv-perf-summary">
                <div className="gv-stat-box">
                  <span className="gv-muted">Số báo cáo</span>
                  <div className="gv-stat-val">{perfStats.count}</div>
                </div>
                <div className="gv-stat-box">
                  <span className="gv-muted">FPS trung bình</span>
                  <div className="gv-stat-val gv-text-emerald">
                    {perfStats.avg.toFixed(1)} FPS
                  </div>
                </div>
                <div className="gv-stat-box">
                  <span className="gv-muted">Khoảng FPS</span>
                  <div className="gv-stat-val">
                    {perfStats.min.toFixed(0)} – {perfStats.max.toFixed(0)}
                  </div>
                </div>
                <div className="gv-stat-box">
                  <span className="gv-muted">Đo bằng PresentMon</span>
                  <div className="gv-stat-val gv-text-cyan">
                    {perfStats.verified}/{perfStats.count}
                  </div>
                </div>
              </div>
            )}

            <form
              className="gv-card-subtle gv-stack-sm"
              onSubmit={(e) => {
                e.preventDefault();
                void loadPerformance();
              }}
            >
              <div className="gv-spec-form">
                <label>
                  Lọc theo GPU
                  <input
                    maxLength={100}
                    value={gpu}
                    onChange={(e) => setGpu(e.target.value)}
                    placeholder="RTX 3060, RX 6600 XT..."
                  />
                </label>
                <label>
                  Độ phân giải
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                  >
                    <option value="">Tất cả</option>
                    {["1280x720", "1920x1080", "2560x1440", "3840x2160"].map(
                      (r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  Mức đồ họa
                  <select
                    value={preset}
                    onChange={(e) => setPreset(e.target.value)}
                  >
                    <option value="">Tất cả</option>
                    {["Low", "Medium", "High", "Ultra", "Custom"].map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="gv-actions" style={{ alignSelf: "end" }}>
                  <button type="submit" className="gv-btn-cyan" disabled={busy}>
                    Lọc
                  </button>
                  {(gpu || resolution || preset) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setGpu("");
                        setResolution("");
                        setPreset("");
                        void loadPerformance(false, {
                          gpu: "",
                          resolution: "",
                          preset: "",
                        });
                      }}
                    >
                      Xóa lọc
                    </button>
                  )}
                </div>
              </div>
            </form>

            {reports.items.length > 0 ? (
              <div className="gv-stack">
                {reports.items.map((r) => (
                  <article className="gv-perf-card" key={r.id}>
                    <div className="gv-stack-sm" style={{ gap: 10 }}>
                      <div className="gv-actions" style={{ gap: 12 }}>
                        <AuthorChip
                          author={{
                            nickname: r.nickname || "Người chơi",
                            avatarUrl: r.avatarUrl,
                            shopLook: r.shopLook,
                          }}
                          avatarSize={40}
                          onOpen={() => onProfile(r.uid!)}
                          suffix={r.uid === me?.uid ? " (Bạn)" : undefined}
                        />
                      </div>

                      <div className="gv-perf-hw-row">
                        <span className="gv-perf-hw-chip">
                          <Monitor size={13} />
                          <span>{r.gpu || "GPU chưa nhận diện"}</span>
                        </span>
                        <span className="gv-perf-hw-chip">
                          <span>{r.cpu || "CPU chưa nhận diện"}</span>
                        </span>
                        <span className="gv-perf-hw-chip">
                          <span>{r.ramGb > 0 ? `${r.ramGb} GB RAM` : "RAM chưa nhận diện"}</span>
                        </span>
                      </div>

                      <div className="gv-actions" style={{ gap: 6, flexWrap: "wrap" }}>
                        {r.graphics.width && r.graphics.height ? (
                          <span className="gv-pill gv-pill-cyan">
                            {r.graphics.width}×{r.graphics.height}
                            {r.graphics.source === "display" ? " (màn hình)" : ""}
                          </span>
                        ) : null}
                        {r.graphics.preset ? (
                          <span className="gv-pill">{r.graphics.preset}</span>
                        ) : null}
                        {r.graphics.upscaling && r.graphics.upscaling !== "Off" && (
                          <span className="gv-pill">
                            Upscaling: {r.graphics.upscaling}
                          </span>
                        )}
                        {r.graphics.frameGeneration && r.graphics.frameGeneration !== "Off" && (
                          <span className="gv-pill">
                            FG: {r.graphics.frameGeneration}
                          </span>
                        )}
                        {r.graphics.rayTracing && r.graphics.rayTracing !== "Off" && (
                          <span className="gv-pill">
                            RT: {r.graphics.rayTracing}
                          </span>
                        )}
                      </div>

                      <GraphicsConfigBlock graphics={r.graphics} localGameId={localGame?.localGameId} />

                      {r.notes && <p className="gv-muted">{r.notes}</p>}

                      {me?.uid === r.uid && (
                        <div className="gv-actions">
                          <button
                            type="button"
                            className="gv-link"
                            style={{ color: "#fda4af" }}
                            onClick={() =>
                              void api
                                .request(`${base}/performance`, "DELETE")
                                .then(() => {
                                  onToast?.("Đã gỡ kết quả của bạn.");
                                  return loadPerformance();
                                })
                                .catch((e) => setError(communityError(e)))
                            }
                          >
                            <Trash2 size={12} /> Gỡ kết quả của tôi
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="gv-fps-box">
                      <div className="gv-fps-big">
                        {r.fpsAverage.toFixed(1)}
                      </div>
                      <div className="gv-fps-label">
                        AVG FPS
                      </div>
                      {r.fpsLow != null && (
                        <div className="gv-fps-low">
                          1% Low: {r.fpsLow.toFixed(1)}
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              !loading && (
                <div className="gv-empty">
                  <h3>Chưa có báo cáo cộng đồng</h3>
                  <p>
                    Báo cáo FPS và cấu hình sẽ xuất hiện khi người chơi bật tự chia sẻ hoặc gửi báo cáo thủ công.
                  </p>
                </div>
              )
            )}

            {reports.hasMore && (
              <button
                type="button"
                className="gv-pager"
                onClick={() => void loadPerformance(true)}
              >
                Xem thêm cấu hình
              </button>
            )}
          </div>
          </>}
        </div>
      )}

      {/* TAB 2: ĐÁNH GIÁ & CHẤM ĐIỂM */}
      {!upcoming && hubTab === "reviews" && (
        <div className="gv-card gv-stack">
          <div className="gv-top">
            <div className="gv-stack-sm">
              <h2>Đánh giá từ người chơi</h2>
              {reviewStats ? (
                <div className="gv-review-summary-bar">
                  <span className={`gv-review-score-capsule ${scoreTierClass(reviewStats.avg)}`}>
                    <Star size={12} fill="currentColor" />
                    {formatScore(reviewStats.avg)}/10
                  </span>
                  <span className="gv-muted">
                    {reviewStats.count} người chơi đánh giá
                    {reviewStats.dropCount > 0 ? ` · ${reviewStats.dropCount} đã bỏ game` : ""}
                  </span>
                </div>
              ) : (
                <p className="gv-muted">Chưa có đánh giá nào cho game này.</p>
              )}
            </div>
            <button
              type="button"
              className={reviewFormOpen ? "gv-review-close-btn" : "gv-primary"}
              onClick={() =>
                me
                  ? setReviewFormOpen(!reviewFormOpen)
                  : void api.signIn().catch((e) => setError(communityError(e)))
              }
            >
              {reviewFormOpen ? (
                <>
                  <X size={15} /> Đóng
                </>
              ) : myReview ? (
                <>
                  <Pencil size={15} /> Sửa đánh giá của tôi
                </>
              ) : (
                <>
                  <Star size={15} /> Viết đánh giá
                </>
              )}
            </button>
          </div>

          {reviewFormOpen && me && (
            <form
              className="gv-review-composer gv-stack"
              onSubmit={(e) => {
                e.preventDefault();
                setBusy(true);
                void api
                  .request(`${base}/reviews`, "POST", {
                    title: activeGame.title,
                    coverUrl: activeGame.coverUrl,
                    score,
                    review,
                    spoiler: reviewSpoiler,
                    dropped,
                    playtimeMinutes: localGame?.playtimeMinutes ?? 0,
                  })
                  .then(() => {
                    setReviewFormOpen(false);
                    onToast?.("Đã đăng đánh giá công khai.");
                    return load();
                  })
                  .catch((e) => setError(communityError(e)))
                  .finally(() => setBusy(false));
              }}
            >
              <div className="gv-review-score-section">
                <div className="gv-review-score-head">
                  <span className="gv-review-field-label">Chấm điểm của bạn</span>
                  <span className={`gv-review-score-readout ${scoreTierClass(score)}`}>
                    <Star size={13} fill="currentColor" />
                    <strong>{formatScore(score)}</strong>
                    <span className="gv-review-score-denom">/10</span>
                    <span className="gv-review-score-verdict">· {scoreVerdict(score)}</span>
                  </span>
                </div>
                <div className="gv-score-picker">
                  <div className="gv-score-grid" role="group" aria-label="Chọn điểm từ 1 đến 10">
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => {
                      const isActive = Math.floor(score) === n;
                      return (
                        <button
                          key={n}
                          type="button"
                          className={`gv-score-btn ${isActive ? `is-active ${scoreTierClass(score)}` : ""}`}
                          aria-pressed={isActive}
                          onClick={() => {
                            const hasHalf = score % 1 !== 0 && n < 10;
                            setScore(hasHalf ? n + 0.5 : n);
                          }}
                        >
                          {n}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className={`gv-score-half-btn ${score % 1 !== 0 ? "is-active" : ""}`}
                    disabled={score >= 10}
                    aria-pressed={score % 1 !== 0}
                    title="Cộng thêm 0.5 điểm"
                    onClick={() => {
                      if (score >= 10) return;
                      const baseInt = Math.floor(score);
                      setScore(score % 1 !== 0 ? baseInt : baseInt + 0.5);
                    }}
                  >
                    +0.5
                  </button>
                </div>
              </div>

              <div className="gv-stack-sm">
                <div className="gv-review-field-head">
                  <label htmlFor="gv-review-textarea" className="gv-review-field-label">
                    Cảm nhận chi tiết
                  </label>
                  <span className="gv-review-char-count">{review.length}/4000</span>
                </div>
                <textarea
                  id="gv-review-textarea"
                  className="gv-review-textarea"
                  required
                  rows={4}
                  maxLength={4000}
                  value={review}
                  onChange={(e) => setReview(e.target.value)}
                  placeholder="Điểm hay, điểm dở, cốt truyện, gameplay, tối ưu... Ai nên chơi game này?"
                />
              </div>

              <div className="gv-review-composer-footer">
                <div className="gv-review-toggle-row">
                  <label className={`gv-toggle-pill ${reviewSpoiler ? "is-active is-amber" : ""}`}>
                    <input
                      type="checkbox"
                      className="gv-sr-only"
                      checked={reviewSpoiler}
                      onChange={(e) => setReviewSpoiler(e.target.checked)}
                    />
                    <ShieldAlert size={14} />
                    <span>Có spoiler</span>
                  </label>
                  <label className={`gv-toggle-pill ${dropped ? "is-active is-danger" : ""}`}>
                    <input
                      type="checkbox"
                      className="gv-sr-only"
                      checked={dropped}
                      onChange={(e) => setDropped(e.target.checked)}
                    />
                    <XCircle size={14} />
                    <span>Tôi đã bỏ game này</span>
                  </label>
                </div>

                <div className="gv-actions">
                  {myReview && (
                    <button
                      type="button"
                      className="gv-btn-danger"
                      disabled={busy}
                      onClick={() => setConfirmDeleteReview(true)}
                    >
                      <Trash2 size={14} /> Xóa đánh giá
                    </button>
                  )}
                  <button
                    type="submit"
                    className="gv-primary"
                    disabled={busy || !review.trim()}
                  >
                    {busy ? "Đang lưu…" : "Đăng đánh giá"}
                  </button>
                </div>
              </div>
            </form>
          )}

          {reviewsLoading && <p role="status" className="gv-muted">Đang tải đánh giá…</p>}
          {reviewsError && (
            <div role="alert" className="gv-error">
              <span>{reviewsError}</span>
              <button type="button" onClick={() => void load()}>Thử lại</button>
            </div>
          )}
          {reviews.items.length === 0 && !reviewsLoading && !reviewsError ? (
            <div className="gv-empty">
              <p>Chưa có đánh giá nào. Hãy là người đầu tiên chia sẻ cảm nhận!</p>
            </div>
          ) : (
            <div className="gv-stack">
              {reviews.items.map((r) => (
                <ReviewItem
                  key={r.id}
                  review={r}
                  me={me}
                  publicBase={api.publicBase}
                  onProfile={onProfile}
                  onEdit={
                    me?.uid === r.uid ? () => setReviewFormOpen(true) : undefined
                  }
                  onReport={() =>
                    me
                      ? setReportTarget({ type: "review", id: r.id })
                      : void api
                          .signIn()
                          .catch((e) => setError(communityError(e)))
                  }
                />
              ))}
            </div>
          )}

          {reviews.hasMore && (
            <button
              type="button"
              className="gv-pager"
              onClick={() =>
                void api
                  .request<Page<CommunityReview>>(
                    `${base}/reviews?offset=${reviews.nextOffset}`,
                  )
                  .then((p) =>
                    setReviews({
                      ...p,
                      items: [...reviews.items, ...p.items],
                    }),
                  )
                  .catch((e) => setError(communityError(e)))
              }
            >
              Xem thêm đánh giá
            </button>
          )}
        </div>
      )}

      {/* TAB 3: BÀI VIẾT & ẢNH */}
      {!upcoming && hubTab === "posts" && (
        <div className="gv-stack">
          <div className="gv-top">
            <div>
              <h2>Bài viết và ảnh về {activeGame.title}</h2>
              <p className="gv-muted">
                Khoảnh khắc, câu hỏi và cảm nhận của cộng đồng.
              </p>
            </div>
            <button
              type="button"
              className="gv-primary"
              onClick={() =>
                me
                  ? setPostComposerOpen(!postComposerOpen)
                  : void api.signIn().catch((e) => setError(communityError(e)))
              }
            >
              {postComposerOpen ? (
                <>
                  <X size={15} /> Đóng
                </>
              ) : (
                <>
                  <Plus size={15} /> Đăng bài về game này
                </>
              )}
            </button>
          </div>

          {postComposerOpen && me && (
            <PostComposer
              api={api}
              game={activeGame}
              onPosted={() => {
                setPostComposerOpen(false);
                onToast?.("Đã đăng bài viết mới.");
                void load();
              }}
              onCancel={() => setPostComposerOpen(false)}
            />
          )}

          {posts.items.length === 0 && !loading ? (
            <div className="gv-empty">
              <p>Chưa có bài viết nào cho game này.</p>
            </div>
          ) : (
            <div className="gv-feed-grid">
              {posts.items.map((p) => (
                <PostCard
                  key={p.id}
                  post={p}
                  api={api}
                  me={me}
                  onChanged={() => void refreshPost(p.id)}
                  onGame={onGame}
                  onProfile={onProfile}
                  onToast={onToast}
                  webReadOnly={webReadOnly}
                />
              ))}
            </div>
          )}

          {posts.hasMore && (
            <button
              type="button"
              className="gv-pager"
              onClick={() =>
                void api
                  .request<Page<CommunityPost>>(
                    `/posts?gameKey=${encodeURIComponent(game.gameKey)}&excludeKind=review&offset=${posts.nextOffset}`,
                  )
                  .then((p) =>
                    setPosts({
                      ...p,
                      items: [...posts.items, ...p.items],
                    }),
                  )
                  .catch((e) => setError(communityError(e)))
              }
            >
              Xem thêm bài viết
            </button>
          )}
        </div>
      )}

      {/* TAB 4: NGƯỜI CHƠI */}
      {!upcoming && hubTab === "players" && (
        <div className="gv-card">
          <GamePlayers
            key={playersRevision}
            api={api}
            gameKey={game.gameKey}
            myUid={me?.uid}
            onProfile={onProfile}
            localGame={localGame}
          />
        </div>
      )}

      <ConfirmModal
        open={confirmDeleteReview}
        title="Xóa đánh giá của bạn"
        message="Đánh giá này sẽ bị xóa khỏi trang game và Bảng tin cộng đồng."
        confirmLabel="Xóa đánh giá"
        danger
        busy={busy}
        onCancel={() => setConfirmDeleteReview(false)}
        onConfirm={() => {
          setBusy(true);
          void api
            .request(`${base}/reviews`, "DELETE")
            .then(() => {
              setReview("");
              setConfirmDeleteReview(false);
              setReviewFormOpen(false);
              onToast?.("Đã xóa đánh giá.");
              return load();
            })
            .catch((e) => setError(communityError(e)))
            .finally(() => setBusy(false));
        }}
      />

      <ImageLightbox
        src={lightboxSrc}
        alt={activeGame.title}
        onClose={() => setLightboxSrc(null)}
      />

      <ReportModal
        open={!!reportTarget}
        title={
          reportTarget?.type === "performance"
            ? "Báo cáo cấu hình / FPS"
            : "Báo cáo đánh giá"
        }
        busy={busy}
        onCancel={() => setReportTarget(null)}
        onSubmit={(reason) => {
          if (!reportTarget) return;
          setBusy(true);
          void api
            .request("/reports", "POST", {
              targetType: reportTarget.type,
              targetId: reportTarget.id,
              reason,
            })
            .then(() => {
              setReportTarget(null);
              onToast?.("Đã gửi báo cáo.");
            })
            .catch((e) => setError(communityError(e)))
            .finally(() => setBusy(false));
        }}
      />
    </section>
  );
}

function scoreVerdict(score: number): string {
  if (score >= 9.5) return "Tuyệt phẩm";
  if (score >= 8.5) return "Xuất sắc";
  if (score >= 7.5) return "Rất hay";
  if (score >= 6.5) return "Khá hay";
  if (score >= 5.5) return "Ổn";
  if (score >= 4) return "Trung bình";
  return "Tệ";
}

function ReviewItem({
  review,
  me,
  publicBase,
  onProfile,
  onEdit,
  onReport,
}: {
  review: CommunityReview;
  me: PublicProfile | null;
  publicBase?: string;
  onProfile: (uid: string) => void;
  onEdit?: () => void;
  onReport: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const isVip = Boolean(review.vipTier && review.vipTier > 0);
  const vipTier = review.vipTier || (isVip ? 1 : 0);

  const bannerRaw = review.bannerUrl;
  const banner = bannerRaw ? qualifyCommunityUrl(publicBase || "", bannerRaw) : "";
  const [bannerFailed, setBannerFailed] = useState(false);
  useEffect(() => setBannerFailed(false), [banner]);
  const equippedBanner = shopItem(review.shopLook?.banner, "banner");
  const avatarUrl = review.avatarUrl ? qualifyCommunityUrl(publicBase || "", review.avatarUrl) : undefined;
  const { trigger, preview } = useProfileHover({ ...review, avatarUrl });
  const openProfile = (event: React.MouseEvent<HTMLButtonElement>) => {
    trigger.onClick?.(event);
    onProfile(review.uid);
  };

  return (
    <article className={`gv-review-card ${isVip ? `is-vip vip-tier-${vipTier}` : ""}`}>
      {/* Full-card Banner Backdrop */}
      {equippedBanner ? (
        <div className="gv-review-backdrop" aria-hidden="true">
          <ShopBanner item={equippedBanner} />
        </div>
      ) : banner && !bannerFailed ? (
        <img
          className="gv-review-backdrop"
          src={banner}
          alt=""
          loading="lazy"
          onError={() => setBannerFailed(true)}
        />
      ) : (
        <div className="gv-review-backdrop-fallback" />
      )}
      <div className="gv-review-backdrop-fade" />

      <div className="gv-review-inner">
        <div className="gv-review-header">
          <div className="gv-review-author">
            <button
              type="button"
              className={`gv-review-avatar-frame ${isVip ? `vip-frame-tier-${vipTier}` : ""}`}
              {...trigger}
              onClick={openProfile}
              aria-label={`Mở hồ sơ ${review.nickname}`}
              title={review.nickname}
            >
              <Avatar
                name={review.nickname}
                url={avatarUrl}
                look={review.shopLook}
                size={42}
              />
              {isVip && (
                <span className="gv-vip-crown-badge">
                  <Crown size={10} />
                </span>
              )}
            </button>

            <div className="gv-review-user-info">
              <div className="gv-review-name-row">
                <button
                  type="button"
                  className="gv-review-user-name"
                  {...trigger}
                  onClick={openProfile}
                >
                  <ShopName itemId={review.shopLook?.name}>{review.nickname}</ShopName>
                </button>
                {preview}

                {isVip && (
                  <span className="gv-vip-pill">
                    <Sparkles size={9} /> VIP
                  </span>
                )}

                <span className={`gv-review-score-capsule ${scoreTierClass(review.score)}`}>
                  <Star size={12} fill="currentColor" />
                  {formatScore(review.score)}/10
                </span>

                {review.dropped && (
                  <span className="gv-review-status-pill gv-pill-dropped">
                    <XCircle size={11} /> Đã bỏ game
                  </span>
                )}
              </div>

              <div className="gv-review-meta-row">
                {review.playtimeMinutes > 0 && (
                  <span className="gv-review-meta-item">
                    <Clock size={11} />
                    {minutesLabel(review.playtimeMinutes)}
                  </span>
                )}
                {review.playtimeMinutes > 0 && <span className="gv-review-meta-dot">·</span>}
                <span className="gv-review-meta-item">
                  {formatRelativeTime(review.updatedAt)}
                </span>
              </div>
            </div>
          </div>

          <div className="gv-review-top-actions">
            {onEdit && (
              <button
                type="button"
                className="gv-review-btn-action"
                onClick={onEdit}
                title="Sửa đánh giá"
              >
                <Pencil size={11} /> Sửa
              </button>
            )}
            {me?.uid !== review.uid && (
              <button
                type="button"
                className="gv-review-btn-action"
                onClick={onReport}
                title="Báo cáo đánh giá"
              >
                <Flag size={11} /> Báo cáo
              </button>
            )}
          </div>
        </div>

        <div className="gv-review-content">
          {review.spoiler && !revealed ? (
            <div className="gv-review-spoiler-box">
              <div className="gv-review-spoiler-text">
                <ShieldAlert size={15} />
                <span>Đánh giá này có tiết lộ nội dung game (Spoiler).</span>
              </div>
              <button
                type="button"
                className="gv-review-btn-reveal"
                onClick={() => setRevealed(true)}
              >
                <Eye size={12} /> Xem nội dung
              </button>
            </div>
          ) : (
            <p className="gv-review-text">{review.review}</p>
          )}
        </div>
      </div>
    </article>
  );
}
