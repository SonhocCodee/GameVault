import { NoticeCard } from "../components/AdminNotice.tsx";
import { DISCORD_ENABLED } from "../../shared/discord.ts";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  ExternalLink,
  Gamepad2,
  Link2,
  MessageCircle,
  MessageSquareText,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShoppingBag,
  Shield,
  Star,
  Trash2,
  Trophy,
  Tv,
  UserRound,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type {
  CommunityAdapter,
  CommunityConfigResponse,
  CommunitySearchRequest,
  CommunityNotification,
  CommunityPost,
  GameRanking,
  ModerationReport,
  NowPlayingInviteResponse,
  NowPlayingStreamRequestResponse,
  Page,
  PublicGame,
  PublicProfile,
  SharedLibraryGame,
  SteamTopGame,
  SteamTopResponse,
} from "../../shared/community.ts";
import type { AuthStatus, Game, WishlistSearchResult } from "../../shared/types.ts";
import { resolveNowPlayingPlayMode } from "../../shared/game-classification.ts";
import {
  formatNonSteamMeta,
  getSearchResultKey,
  isNonSteamSearchResult,
  normalizeCatalogTitle,
} from "../../shared/catalog-search.ts";
import { canonicalNonSteamGameKeyFromTitle } from "../../shared/game-identity.ts";
import { TimelineView } from "../components/TimelineView.tsx";
import {
  base64ImagesToFiles,
  communityError,
  formatRelativeTime,
  qualifyCommunityUrl,
} from "./client.ts";
import { DiscordLinkModal } from "./DiscordLinkModal.tsx";
import { formatUserError, stripIpcErrorPrefix } from "../utils/error-messages.ts";
import {
  isActionableCommunityInviteKind,
  isDiscordLinkRequiredError,
  resolveDiscordModalReasonForAction,
  shouldGateCommunityDiscordAction,
  type CommunityDiscordChangedDetail,
  type DiscordPromptReason,
  type PendingDiscordAction,
} from "./discord-prompt.ts";
import { GameInviteModal, type InviteGameOption } from "./GameInviteModal.tsx";
import { GameHub } from "./GameHub.tsx";
import { PostCard } from "./PostCard.tsx";
import { PostComposer } from "./PostComposer.tsx";
import { loadCommunityIdentity } from "./identity.ts";
import {
  createLivePostBus,
  mergeFeedPosts,
  patchPostWithLiveEvent,
  subscribeToFeed,
} from "./live-feed.ts";
import { LivePostBusContext } from "./live-post-context.ts";
import {
  groupNowPlayingByGame,
  groupRecentPlayingByGame,
  type CommunityNowPlayingSnapshot,
  type NowPlayingGameGroup,
  type RecentPlayingGameGroup,
} from "../../shared/community-live.ts";
import { resolveNowPlayingArtwork } from "./now-playing-media.ts";
import { findGameSuggestions, type GameSuggestion } from "./game-suggestions.ts";
import { createRankingCache } from "./ranking-cache.ts";
import { createTabCache, getSharedTabCache } from "./tab-cache.ts";
import { PlayerBoard } from "./PlayerBoard.tsx";
import { ProfileActivity } from "./ProfileActivity.tsx";
import { AuthorChip } from "./ProfileHover.tsx";
import { ProfileEditor } from "./ProfileEditor.tsx";
import { CommunitySearch } from "./CommunitySearch.tsx";
import { FollowButton } from "./FollowButton.tsx";
import { openChat } from "../chat/chat.ts";
import { MessageCircle as ChatIcon } from "lucide-react";
import { MonthlyRankings } from "./MonthlyRankings.tsx";
import { ReleaseCalendar } from "./ReleaseCalendar.tsx";
import { ShopView } from "./ShopView.tsx";
import { ReferralReviews } from "./ReferralReviews.tsx";
import { createDevShopAdapter, DEV_SHOP_PLAYER, readDevShopLook } from "./dev-shop.ts";
import { ShopBanner, ShopName } from "./ShopVisuals.tsx";
import { shopItem, type ShopItem, type ShopStats } from "../../shared/shop.ts";
import { currentRankingMonth } from "../../shared/monthly.ts";
import { Avatar, ConfirmModal, formatScore, getMetacriticTier, PlaytimeDisplay, playtimeBreakdown, scoreTierClass } from "./CommunityWidgets.tsx";
import { hasCommunityRoute, resolveRouteScrollTransition } from "./scroll-restore.ts";
import "./community.css";

type Tab =
  | "search"
  | "feed"
  | "now-playing"
  | "discover"
  | "releases"
  | "players"
  | "profile"
  | "notifications"
  | "shop"
  | "moderation"
  | "monthly";

type Route = {
  game?: PublicGame;
  post?: string;
  profile?: string;
};

/**
 * Public / read-only community responses may replace `uid` with an opaque `publicId`
 * (and omit Discord fields). Fall back to it (then nickname) for React keys and identity
 * comparisons so redacted players/posts never collide under an `undefined` key.
 */
function playerIdentityKey(p: {
  uid?: string | null;
  publicId?: string | null;
  nickname?: string | null;
}): string {
  return p.uid || p.publicId || p.nickname || "";
}

function isRedactedProfileId(uid: string | null | undefined): boolean {
  const id = typeof uid === "string" ? uid.trim() : "";
  return !id || id.startsWith("pub_");
}

function backLabelForTab(t: Tab): string {
  switch (t) {
    case "discover":
      return "Quay lại Top game";
    case "releases":
      return "Quay lại Game sắp ra mắt";
    case "monthly":
      return "Quay lại Game tháng này";
    case "now-playing":
      return "Quay lại Đang chơi";
    case "feed":
      return "Quay lại Bảng tin";
    case "players":
      return "Quay lại Top người chơi";
    case "profile":
      return "Quay lại Hồ sơ";
    case "search":
      return "Quay lại Tìm kiếm";
    case "notifications":
      return "Quay lại Thông báo";
    case "shop":
      return "Quay lại Cửa hàng";
    case "moderation":
      return "Quay lại Quản trị";
  }
}

const empty = <T,>(): Page<T> => ({
  items: [],
  hasMore: false,
  nextOffset: 0,
});

const NOW_PLAYING_SIDEBAR_MIN = 3;
const STEAM_TOP_SIDEBAR_MIN = 10;

function initialRoute(): Route {
  const p = new URLSearchParams(window.location.search);
  if (p.get("game"))
    return {
      game: {
        gameKey: p.get("game")!.slice(0, 100),
        title: (p.get("title") || p.get("game")!).slice(0, 160),
      },
    };
  if (p.get("post"))
    return {
      post: p.get("post")!.slice(0, 100),
    };
  if (p.get("profile"))
    return {
      profile: p.get("profile")!.slice(0, 160),
    };
  return {};
}

function fitFeedSidebar(sidebar: HTMLElement | null) {
  if (!sidebar) return;
  const desktop = window.matchMedia("(width > 1080px)");
  const layout = sidebar.parentElement;
  if (!layout) return;

  const fallbackTop = parseFloat(getComputedStyle(sidebar).top) || 16;
  const stickyHeader = document.querySelector<HTMLElement>(
    ".gv-app-shell > header, .gv-web-nav",
  );
  const getTopOffset = () => {
    if (stickyHeader) {
      const bottom = Math.ceil(stickyHeader.getBoundingClientRect().bottom);
      if (bottom > 0) return bottom + 16;
    }
    return fallbackTop;
  };

  let lastScrollY = window.scrollY;
  let currentTop: number | null = null;
  let appliedTop = "";

  const update = () => {
    const scrollY = window.scrollY;
    if (!desktop.matches) {
      if (appliedTop) {
        sidebar.style.removeProperty("top");
        appliedTop = "";
      }
      currentTop = null;
      lastScrollY = scrollY;
      return;
    }

    const maxTop = getTopOffset();
    const minTop = Math.min(maxTop, window.innerHeight - 16 - sidebar.offsetHeight);

    if (minTop >= maxTop) {
      currentTop = maxTop;
    } else if (currentTop === null || layout.getBoundingClientRect().top >= maxTop) {
      currentTop = maxTop;
    } else {
      const delta = scrollY - lastScrollY;
      currentTop = Math.max(minTop, Math.min(maxTop, currentTop - delta));
    }

    lastScrollY = scrollY;
    const nextTop = `${Math.round(currentTop)}px`;
    if (nextTop !== appliedTop) {
      sidebar.style.top = nextTop;
      appliedTop = nextTop;
    }
  };

  update();
  const observer = new ResizeObserver(update);
  observer.observe(sidebar);
  if (stickyHeader) observer.observe(stickyHeader);
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  return () => {
    observer.disconnect();
    window.removeEventListener("scroll", update);
    window.removeEventListener("resize", update);
  };
}

const STREAM_REQUESTS_ENABLED = false;

type NowPlayingActionOutcome = "sent" | "gated" | "failed";

type NowPlayingInviteCandidate = {
  uid: string;
  nickname: string;
  avatarUrl?: string | null;
  shopLook?: PublicProfile["shopLook"];
};

export function CommunityHub({
  searchRequest,
  onBackToLibrary,
  api,
  games = [],
  onAdd,
  embedded = false,
  shellAuth,
  initialGame,
  profileRequest = 0,
  notificationRequest = 0,
  onUnreadCountChange,
  discoverRequest = 0,
  shopRequest = 0,
  highlightPrompt,
  onLocalGame,
  webReadOnly = false,
}: {
  searchRequest?: CommunitySearchRequest;
  onBackToLibrary?: () => void;
  api: CommunityAdapter;
  games?: SharedLibraryGame[];
  onAdd?: (g: PublicGame) => Promise<void>;
  embedded?: boolean;
  shellAuth?: AuthStatus | null;
  initialGame?: PublicGame | null;
  profileRequest?: number;
  notificationRequest?: number;
  onUnreadCountChange?: (count: number) => void;
  discoverRequest?: number;
  shopRequest?: number;
  highlightPrompt?: { key: number; payload: import("../../shared/types.js").HighlightPromptPayload } | null;
  onLocalGame?: (id: number) => void;
  webReadOnly?: boolean;
}) {
  const [tab, setTab] = useState<Tab>(
    profileRequest
      ? "profile"
      : notificationRequest
        ? "notifications"
        : discoverRequest
          ? "discover"
          : shopRequest
            ? "shop"
            : "feed",
  );
  const [route, setRoute] = useState<Route>(() =>
    initialGame ? { game: initialGame } : embedded ? {} : initialRoute(),
  );
  const [me, setMe] = useState<PublicProfile | null>(null);
  const [catalogPending, setCatalogPending] = useState(embedded);
  const [shopCatalog, setShopCatalog] = useState<ShopItem[]>([]);
  const [shopChanging, setShopChanging] = useState(false);
  const [shopStats, setShopStats] = useState<ShopStats | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [toastVariant, setToastVariant] = useState<"success" | "warning">("success");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (msg: string, variant: "success" | "warning" = "success") => {
      setToast(msg);
      setToastVariant(variant);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(null), 3500);
    },
    [],
  );

  const [discordInviteUrl, setDiscordInviteUrl] = useState<string | null>(null);
  const [discordOAuthEnabled, setDiscordOAuthEnabled] = useState(false);
  const [discordModal, setDiscordModal] = useState<{
    open: boolean;
    reason: DiscordPromptReason;
  }>({ open: false, reason: "manual" });
  const [pendingDiscordAction, setPendingDiscordAction] =
    useState<PendingDiscordAction | null>(null);
  const [inviteModal, setInviteModal] = useState<{
    open: boolean;
    initialGame: InviteGameOption | null;
  }>({ open: false, initialGame: null });
  const [inviteChooser, setInviteChooser] = useState<{
    gameKey: string;
    title: string;
  } | null>(null);
  const [inviteChooserUid, setInviteChooserUid] = useState<string | null>(null);
  const [inviteChooserSending, setInviteChooserSending] = useState(false);
  const inviteChooserSendingRef = useRef(false);
  const [sendingActivityKey, setSendingActivityKey] = useState<string | null>(null);

  const [feed, setFeed] = useState<Page<CommunityPost>>(empty());
  const [saved, setSaved] = useState(false);
  const [following, setFollowing] = useState(false);
  const [postQuery, setPostQuery] = useState("");
  const [searchVersion, setSearchVersion] = useState(0);
  const [playerQuery, setPlayerQuery] = useState("");
  const [followingOnly, setFollowingOnly] = useState(false);
  const [people, setPeople] = useState<Page<PublicProfile>>(empty());
  const [peopleLoading, setPeopleLoading] = useState(false);
  const peopleSequence = useRef(0);
  const feedSequence = useRef(0);
  const [kind, setKind] = useState("");
  const [loading, setLoading] = useState(() => !hasCommunityRoute(route) && (tab === "feed" || tab === "discover"));
  const [steamTopOffline, setSteamTopOffline] = useState<SteamTopGame[]>([]);
  const [steamTopOnline, setSteamTopOnline] = useState<SteamTopGame[]>([]);
  const [steamTopMode, setSteamTopMode] = useState<"offline" | "online">("offline");
  const [steamTopLimit, setSteamTopLimit] = useState(STEAM_TOP_SIDEBAR_MIN);
  const [nowPlayingSidebarLimit, setNowPlayingSidebarLimit] = useState(
    NOW_PLAYING_SIDEBAR_MIN,
  );
  const [steamTopLoading, setSteamTopLoading] = useState(false);
  const [steamTopError, setSteamTopError] = useState(false);
  const steamTopLoadedRef = useRef(false);
  const [composer, setComposer] = useState(false);
  const [composerKind, setComposerKind] = useState<"thought" | "photo" | "question" | "completed">("thought");
  const [composerGame, setComposerGame] = useState<PublicGame | undefined>(undefined);
  const [composerFiles, setComposerFiles] = useState<File[]>([]);
  const [composerInitialBody, setComposerInitialBody] = useState<string>("");
  const [composerSessionKey, setComposerSessionKey] = useState<number>(0);

  const [query, setQuery] = useState("");
  const [gameQuery, setGameQuery] = useState("");
  const [quickGameQuery, setQuickGameQuery] = useState("");
  const [quickGameResults, setQuickGameResults] = useState<GameSuggestion[]>([]);
  const [quickSteamResults, setQuickSteamResults] = useState<WishlistSearchResult[]>([]);
  const [quickGameLoading, setQuickGameLoading] = useState(false);
  const [quickGameOpen, setQuickGameOpen] = useState(false);
  const quickSearchRef = useRef<HTMLDivElement | null>(null);
  const quickSearchSeq = useRef(0);
  const [sort, setSort] = useState("hours");
  const [classification, setClassification] = useState<
    "all" | "offline" | "online"
  >("offline");
  const [rankings, setRankings] = useState<Page<GameRanking>>(empty());
  const [monthlyMonth, setMonthlyMonth] = useState(currentRankingMonth);
  const [gameReturnTab, setGameReturnTab] = useState<Tab>("discover");
  const [nowPlaying, setNowPlaying] = useState<CommunityNowPlayingSnapshot>({
    type: "now-playing",
    players: [],
    recentPlayers: [],
    totalPlayers: 0,
    totalGames: 0,
  });
  const [nowPlayingLoaded, setNowPlayingLoaded] = useState(false);
  const [nowPlayingLoading, setNowPlayingLoading] = useState(false);
  const [nowPlayingQuery, setNowPlayingQuery] = useState("");
  const nowPlayingGroups = useMemo(
    () => groupNowPlayingByGame(nowPlaying.players),
    [nowPlaying.players],
  );
  const inviteChooserGroup = useMemo(
    () =>
      inviteChooser
        ? nowPlayingGroups.find(
            (g) =>
              g.gameKey.toLowerCase() === inviteChooser.gameKey.toLowerCase(),
          ) ?? null
        : null,
    [inviteChooser, nowPlayingGroups],
  );
  const inviteChooserPlayers = useMemo<NowPlayingInviteCandidate[]>(() => {
    if (!inviteChooserGroup) return [];
    const selfUid = me?.uid;
    const result: NowPlayingInviteCandidate[] = [];
    for (const p of inviteChooserGroup.players) {
      const uid = typeof p.uid === "string" ? p.uid.trim() : "";
      if (
        !uid ||
        (selfUid && (uid === selfUid || playerIdentityKey(p) === selfUid))
      ) {
        continue;
      }
      result.push({
        uid,
        nickname: p.nickname,
        avatarUrl: p.avatarUrl,
        shopLook: p.shopLook,
      });
    }
    return result;
  }, [inviteChooserGroup, me?.uid]);
  const inviteChooserSelected = inviteChooserUid
    ? inviteChooserPlayers.find((p) => p.uid === inviteChooserUid) ?? null
    : null;
  const inviteChooserSelectedStale =
    Boolean(inviteChooserUid) && !inviteChooserSelected;
  const inviteChooserTitle =
    inviteChooserGroup?.title || inviteChooser?.title || "";
  const recentPlayingGroups = useMemo(
    () =>
      groupRecentPlayingByGame(
        nowPlaying.recentPlayers ?? [],
        nowPlaying.players,
      ),
    [nowPlaying.recentPlayers, nowPlaying.players],
  );

  const [publicProfile, setProfile] = useState<PublicProfile | null>(null);
  const profile = useMemo(
    () => import.meta.env.DEV && me?.uid && publicProfile?.uid === me.uid
      ? { ...publicProfile, shopLook: me.shopLook }
      : publicProfile,
    [publicProfile, me?.uid, me?.shopLook],
  );
  const [profilePosts, setProfilePosts] = useState<Page<CommunityPost>>(empty());
  const [profilePostsLoading, setProfilePostsLoading] = useState(false);
  const [profileReviews, setProfileReviews] = useState<Page<CommunityPost>>(empty());
  const [profileReviewsLoading, setProfileReviewsLoading] = useState(false);
  const [profileComments, setProfileComments] = useState<Page<{ id: string; postId: string; body: string; createdAt: string; gameTitle?: string | null; spoiler?: boolean }>>(empty());
  const [profileCommentsLoading, setProfileCommentsLoading] = useState(false);
  const [singlePost, setSinglePost] = useState<CommunityPost | null>(null);
  const [singlePostLoading, setSinglePostLoading] = useState(false);
  const [collapsedTreeGroups, setCollapsedTreeGroups] = useState<Record<string, boolean>>({});
  const [blocked, setBlocked] = useState<Array<{ uid: string; nickname: string }>>([]);
  const [notifications, setNotifications] = useState<Page<CommunityNotification>>(empty());
  const [reports, setReports] = useState<Page<ModerationReport>>(empty());
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [confirmSuspendId, setConfirmSuspendId] = useState<string | null>(null);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSubTab, setProfileSubTab] = useState<"activity" | "games">("activity");
  const [publicProfileSubTab, setPublicProfileSubTab] = useState<"completed" | "reviews" | "games" | "activity" | "comments">("completed");

  const rankingSequence = useRef(0);
  const singlePostSequence = useRef(0);
  const profilePostsSequence = useRef(0);
  const profileReviewsSequence = useRef(0);
  const profileCommentsSequence = useRef(0);
  const identitySequence = useRef(0);
  const rankingsLoadedRef = useRef<{ api: CommunityAdapter; key: string; loadedAt: number } | null>(null);
  const feedLoadedRef = useRef<{ api: CommunityAdapter; key: string } | null>(null);
  const peopleLoadedRef = useRef<{ api: CommunityAdapter; key: string; loadedAt: number } | null>(null);
  const notificationsLoadedAtRef = useRef<number>(0);
  const notificationsDirtyRef = useRef<boolean>(false);
  const blocksLoadedRef = useRef<string | null>(null);
  const reportsLoadedAtRef = useRef<number>(0);
  const loadNotificationsRef = useRef<(more?: boolean, force?: boolean) => Promise<void>>(async () => {});
  const tabCache = useMemo(
    () => (api.publicBase ? getSharedTabCache(`${api.publicBase}|${me?.uid ?? "guest"}`) : createTabCache()),
    [api.publicBase, me?.uid],
  );
  const rankingCache = useMemo(() => createRankingCache(api, tabCache), [api, tabCache]);
  const currentCache = useRef(tabCache);
  currentCache.current = tabCache;
  const meUidRef = useRef<string | undefined>(me?.uid);
  meUidRef.current = me?.uid;
  const meRef = useRef<PublicProfile | null>(me);
  meRef.current = me;
  const blockedUidsRef = useRef<Set<string>>(new Set());
  blockedUidsRef.current = useMemo(
    () => new Set(blocked.map((b) => b.uid)),
    [blocked],
  );
  const livePostBus = useMemo(() => createLivePostBus(), []);
  const routeRef = useRef<Route>(route);
  routeRef.current = route;
  const savedScrollYRef = useRef<number | null>(null);
  const pendingScrollRestoreRef = useRef<number | null>(null);
  const hasRoute = hasCommunityRoute(route);
  const [identityUnavailable, setIdentityUnavailable] = useState(false);
  const [identityExpired, setIdentityExpired] = useState(false);

  const loadMe = useCallback(async () => {
    if (webReadOnly) {
      setMe(null);
      setIdentityUnavailable(false);
      setIdentityExpired(false);
      setChecking(false);
      return;
    }
    setChecking(true);
    const ticket = ++identitySequence.current;
    const identity = await loadCommunityIdentity(
      api.request,
      embedded ? shellAuth : undefined,
    );
    if (ticket !== identitySequence.current) return;
    const nextProfile = import.meta.env.DEV && identity.profile
      ? { ...identity.profile, shopLook: readDevShopLook(identity.profile.uid, window.localStorage) }
      : identity.profile;
    setMe(nextProfile);
    if (identity.profile?.discordInviteUrl !== undefined) {
      setDiscordInviteUrl(identity.profile.discordInviteUrl ?? null);
    }
    if (identity.profile?.discordOAuthEnabled !== undefined) {
      setDiscordOAuthEnabled(Boolean(identity.profile.discordOAuthEnabled));
    }
    if (embedded) {
      window.dispatchEvent(new CustomEvent("community-profile-changed", { detail: nextProfile }));
    }
    setIdentityUnavailable(identity.state === "unavailable");
    setIdentityExpired(!!identity.expired);
    setChecking(identity.state === "checking");
  }, [api, embedded, shellAuth, webReadOnly]);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  useEffect(() => {
    if (webReadOnly) return;
    let alive = true;
    const configCache = api.publicBase ? getSharedTabCache("config:" + api.publicBase) : createTabCache();
    void configCache.read("config", () => api.request<CommunityConfigResponse>("/config"), { ttlMs: 300_000 })
      .then((cfg) => {
        if (!alive) return;
        setDiscordInviteUrl(cfg?.discordInviteUrl ?? null);
        setDiscordOAuthEnabled(Boolean(cfg?.discordOAuthEnabled));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [api, webReadOnly]);

  useEffect(() => {
    const onDiscordChanged = (event: Event) => {
      const detail = (event as CustomEvent<CommunityDiscordChangedDetail>).detail;
      if (!detail) return;
      setMe((prev) =>
        prev
          ? {
              ...prev,
              discordId: detail.discordId,
              discordLinked: Boolean(detail.discordLinked),
              discordLinkedAt: detail.discordLinkedAt ?? null,
            }
          : prev,
      );
    };
    window.addEventListener("community-discord-changed", onDiscordChanged);
    return () => {
      window.removeEventListener("community-discord-changed", onDiscordChanged);
    };
  }, []);

  const shopUid = me?.uid ?? (import.meta.env.DEV ? DEV_SHOP_PLAYER.uid : undefined);
  const shopApi = useMemo(() => import.meta.env.DEV && shopUid
    ? createDevShopAdapter(api, shopUid, window.localStorage)
    : api, [api, shopUid]);

  const loadShopCatalog = useCallback(async (force = false) => {
    const catalog = await tabCache.read(
      "shop:catalog",
      () => shopApi.request<{ enabled: boolean; items: ShopItem[] }>("/shop/catalog"),
      { ttlMs: 180_000, refresh: force },
    );
    setShopCatalog(catalog.enabled && Array.isArray(catalog.items) ? catalog.items : []);
  }, [shopApi, tabCache]);

  useEffect(() => {
    if (!checking && (import.meta.env.DEV || !webReadOnly)) void loadShopCatalog(false).catch(() => {}).finally(() => setCatalogPending(false));
  }, [loadShopCatalog, webReadOnly, checking]);

  const bannerFor = (person: PublicProfile) => {
    const equipped = shopItem(person.shopLook?.banner, 'banner');
    if (equipped) return <ShopBanner item={equipped} />;
    const src = qualifyCommunityUrl(api.publicBase, person.bannerUrl ?? '');
    return src ? <img src={src} alt="" /> : null;
  };

  useEffect(() => {
    const updated = () => void loadMe();
    window.addEventListener("community-auth-changed", updated);
    return () => window.removeEventListener("community-auth-changed", updated);
  }, [loadMe]);

  const changePage = useCallback((update: () => void) => {
    if (embedded) React.startTransition(update);
    else update();
  }, [embedded]);

  const navigate = useCallback((next: Route, options?: { resetScroll?: boolean }) => {
    const transition = resolveRouteScrollTransition({
      fromRoute: routeRef.current,
      toRoute: next,
      savedScrollY: savedScrollYRef.current,
      currentScrollY: window.scrollY,
      resetScroll: options?.resetScroll,
    });
    savedScrollYRef.current = transition.savedScrollY;
    if (transition.action === "restore" && transition.restoreY !== null) {
      pendingScrollRestoreRef.current = transition.restoreY;
    } else if (transition.action === "scroll-top") {
      pendingScrollRestoreRef.current = 0;
    }
    routeRef.current = next;
    changePage(() => {
      setRoute(next);
      setError("");
    });
    if (embedded) {
      return;
    }
    const params = new URLSearchParams();
    if (next.game) {
      params.set("game", next.game.gameKey);
      params.set("title", next.game.title);
    }
    if (next.post) params.set("post", next.post);
    if (next.profile) params.set("profile", next.profile);
    window.history.pushState(
      null,
      "",
      `${window.location.pathname}${params.size ? "?" + params : ""}`,
    );
  }, [embedded, changePage]);

  const switchTab = useCallback((t: Tab) => {
    const stayingOnSameBase = !hasCommunityRoute(routeRef.current) && t === tab;
    changePage(() => setTab(t));
    navigate({}, { resetScroll: true });
    setNotice("");
    if (stayingOnSameBase) {
      pendingScrollRestoreRef.current = null;
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, [changePage, navigate, tab]);

  const closeRoute = useCallback((fallbackTab?: Tab) => {
    if (fallbackTab && fallbackTab !== tab) {
      switchTab(fallbackTab);
      return;
    }
    navigate({});
  }, [navigate, switchTab, tab]);

  useEffect(() => {
    if (embedded) return;
    const pop = () => {
      const next = initialRoute();
      const transition = resolveRouteScrollTransition({
        fromRoute: routeRef.current,
        toRoute: next,
        savedScrollY: savedScrollYRef.current,
        currentScrollY: window.scrollY,
      });
      savedScrollYRef.current = transition.savedScrollY;
      if (transition.action === "restore" && transition.restoreY !== null) {
        pendingScrollRestoreRef.current = transition.restoreY;
      } else if (transition.action === "scroll-top") {
        pendingScrollRestoreRef.current = 0;
      }
      routeRef.current = next;
      setRoute(next);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [embedded]);

  useEffect(() => {
    if (!hasRoute) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (embedded && document.querySelector('[data-view]')?.getAttribute('data-view') !== 'community') return;
      const dialogs = document.querySelectorAll('[role="dialog"], .gv-modal-backdrop, .lightbox-overlay');
      if ([...dialogs].some((el) => !el.closest('[hidden]'))) return;
      e.preventDefault();
      e.stopPropagation();
      closeRoute();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [hasRoute, closeRoute]);

  useLayoutEffect(() => {
    if (pendingScrollRestoreRef.current === null) return;
    const targetY = pendingScrollRestoreRef.current;
    pendingScrollRestoreRef.current = null;
    window.scrollTo({ top: targetY, behavior: "instant" as ScrollBehavior });
    let rafId = 0;
    if (targetY > 0) {
      rafId = window.requestAnimationFrame(() => {
        if (Math.abs(window.scrollY - targetY) > 2) {
          window.scrollTo({ top: targetY, behavior: "instant" as ScrollBehavior });
        }
      });
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [hasRoute, route.game?.gameKey, route.post, route.profile, tab]);

  const signIn = async () => {
    setError("");
    try {
      await api.signIn();
      await loadMe();
    } catch (e) {
      setError(communityError(e));
    }
  };

  const openExternalUrl = useCallback(async (url: string) => {
    const apiExt =
      typeof window !== "undefined"
        ? (window as unknown as {
            electronAPI?: { openExternalUrl?: (target: string) => Promise<boolean> };
          }).electronAPI?.openExternalUrl
        : undefined;
    if (apiExt) {
      return apiExt(url);
    }
    if (typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    return true;
  }, []);

  const executeNowPlayingAction = useCallback(
    async (action: PendingDiscordAction): Promise<NowPlayingActionOutcome> => {
      if (action.type === "invite" && action.targetUids.length !== 1) return "failed";
      const actionKey = `${action.type}:${action.gameKey}:${action.targetUids.join(",")}`;
      setSendingActivityKey(actionKey);
      setError("");
      try {
        const endpoint =
          action.type === "invite"
            ? "/now-playing/invite"
            : "/now-playing/stream-request";
        const res = await api.request<
          NowPlayingInviteResponse | NowPlayingStreamRequestResponse
        >(endpoint, "POST", {
          gameKey: action.gameKey,
          title: action.title,
          targetUids: action.targetUids,
          ...(action.note ? { note: action.note } : {}),
        });
        if (!DISCORD_ENABLED) {
          showToast(action.type === "invite"
            ? `Đã gửi lời mời chơi ${action.title} qua tin nhắn.`
            : `Đã gửi yêu cầu stream ${action.title} qua tin nhắn.`);
        } else if (action.type === "invite") {
          if (res.webhookStatus === "not_configured") {
            showToast(
              `Đã gửi lời mời chơi ${action.title} trong GameVault (Discord webhook chưa được cấu hình).`,
              "warning",
            );
          } else if (res.webhookStatus === "failed") {
            showToast(
              `Đã gửi lời mời chơi ${action.title} trong GameVault, nhưng gửi Discord webhook thất bại.`,
              "warning",
            );
          } else {
            showToast(
              `Đã gửi lời mời chơi ${action.title} qua thông báo & Discord!`,
            );
          }
        } else if (res.webhookStatus === "not_configured") {
          showToast(
            "Chưa cấu hình Discord webhook trên máy chủ — không thể gửi yêu cầu stream lên Discord.",
            "warning",
          );
        } else if (res.webhookStatus === "failed") {
          showToast(
            "Gửi yêu cầu stream qua Discord webhook thất bại. Vui lòng thử lại sau.",
            "warning",
          );
        } else {
          showToast(
            `Đã gửi yêu cầu stream ${action.title} lên kênh Discord!`,
          );
        }
        return "sent";
      } catch (err) {
        if (DISCORD_ENABLED && isDiscordLinkRequiredError(err)) {
          setMe((prev) => (prev ? { ...prev, discordLinked: false } : prev));
          setPendingDiscordAction(action);
          setDiscordModal({
            open: true,
            reason: resolveDiscordModalReasonForAction(action.type),
          });
          void loadMe();
          return "gated";
        }
        const rawMsg = stripIpcErrorPrefix(
          String((err as Error)?.message || err || ""),
        );
        if (
          /không còn trong trận|thoát game|mời chơi chỉ áp dụng|yêu cầu stream chỉ áp dụng|Không thể gửi thông báo|liên kết Discord|thao tác hơi nhanh/i.test(
            rawMsg,
          )
        ) {
          showToast(rawMsg, "warning");
        } else {
          showToast(communityError(err), "warning");
        }
        return "failed";
      } finally {
        setSendingActivityKey((curr) => (curr === actionKey ? null : curr));
      }
    },
    [api, loadMe, showToast],
  );

  const openProactiveInviteModal = useCallback(
    (initialGame: InviteGameOption | null = null) => {
      if (webReadOnly || !meRef.current) {
        void signIn();
        return;
      }
      setInviteModal({ open: true, initialGame });
    },
    [webReadOnly],
  );

  const openNowPlayingInviteChooser = (gameKey: string, title: string) => {
    if (webReadOnly || !meRef.current) {
      void signIn();
      return;
    }
    if (inviteChooserSendingRef.current) return;
    setInviteChooserUid(null);
    setInviteChooser({ gameKey, title });
  };

  const closeNowPlayingInviteChooser = useCallback(() => {
    if (inviteChooserSendingRef.current) return;
    setInviteChooser(null);
    setInviteChooserUid(null);
  }, []);

  useEffect(() => {
    if (!inviteChooser) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !inviteChooserSendingRef.current && !discordModal.open) {
        e.preventDefault();
        e.stopPropagation();
        setInviteChooser(null);
        setInviteChooserUid(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [inviteChooser, discordModal.open]);

  const handleNowPlayingActionClick = useCallback(
    (action: PendingDiscordAction): Promise<NowPlayingActionOutcome> => {
      if (action.type === "invite" && action.targetUids.length !== 1) {
        return Promise.resolve("failed");
      }
      const gate = shouldGateCommunityDiscordAction({
        signedIn: Boolean(meRef.current),
        webReadOnly,
        discordLinked: Boolean(meRef.current?.discordLinked),
      });
      if (gate === "sign_in") {
        void signIn();
        return Promise.resolve("failed");
      }
      if (DISCORD_ENABLED && gate === "link_discord") {
        setPendingDiscordAction(action);
        setDiscordModal({
          open: true,
          reason: resolveDiscordModalReasonForAction(action.type),
        });
        return Promise.resolve("gated");
      }
      return executeNowPlayingAction(action);
    },
    [executeNowPlayingAction, webReadOnly],
  );

  const sendNowPlayingInvite = useCallback(
    async (target: NowPlayingInviteCandidate) => {
      if (inviteChooserSendingRef.current || !inviteChooser) return;
      inviteChooserSendingRef.current = true;
      setInviteChooserSending(true);
      let outcome: NowPlayingActionOutcome | undefined;
      try {
        outcome = await handleNowPlayingActionClick({
          type: "invite",
          gameKey: inviteChooser.gameKey,
          title: inviteChooser.title,
          targetUids: [target.uid],
        });
      } finally {
        inviteChooserSendingRef.current = false;
        setInviteChooserSending(false);
      }
      if (outcome !== "failed") {
        setInviteChooser(null);
        setInviteChooserUid(null);
      }
    },
    [handleNowPlayingActionClick, inviteChooser],
  );

  const loadSteamTop = useCallback(
    async (force = false) => {
      if (steamTopLoadedRef.current && !force) return;
      steamTopLoadedRef.current = true;
      const hadCached = Boolean(!force && tabCache.peek<SteamTopResponse>("steam:top"));
      if (!hadCached) setSteamTopLoading(true);
      setSteamTopError(false);
      try {
        const res = await tabCache.read(
          "steam:top",
          () => api.request<SteamTopResponse>("/steam-top"),
          { ttlMs: 300_000, refresh: force },
        );
        const offline = Array.isArray(res?.offline)
          ? res.offline
          : Array.isArray(res?.items)
            ? res.items
            : [];
        const online = Array.isArray(res?.online) ? res.online : [];
        setSteamTopOffline(offline);
        setSteamTopOnline(online);
      } catch {
        steamTopLoadedRef.current = false;
        setSteamTopError(true);
      } finally {
        setSteamTopLoading(false);
      }
    },
    [api, tabCache],
  );

  useEffect(() => {
    if (!checking && tab === "feed" && !hasRoute) {
      void loadSteamTop();
    }
  }, [tab, hasRoute, loadSteamTop, checking]);

  const feedFilters = useMemo(() => {
    const params = new URLSearchParams();
    if (saved) params.set("saved", "true");
    if (following) params.set("following", "true");
    if (postQuery) params.set("q", postQuery);
    if (kind) params.set("kind", kind);
    params.set("excludeKind", "review");
    return params.toString();
  }, [saved, following, postQuery, kind]);
  const feedScope = useMemo(() => ({
    active: false,
    received: new Map<string, CommunityPost>(),
    pending: new Set<string>(),
  }), [api, feedFilters, me?.uid, searchVersion]);

  useEffect(() => {
    feedScope.active = true;
    return () => { feedScope.active = false; };
  }, [feedScope]);

  const addNewFeedPost = useCallback(async (postId: string) => {
    if (!feedScope.active || !postId || feedScope.received.has(postId) || feedScope.pending.has(postId)) return;
    feedScope.pending.add(postId);
    try {
      const post = await api.request<CommunityPost>(`/posts/${encodeURIComponent(postId)}?${feedFilters}`);
      if (!feedScope.active || post.id !== postId) return;
      feedScope.received.set(post.id, post);
      if (feedScope.received.size > 64) feedScope.received.delete(feedScope.received.keys().next().value!);
      setFeed((previous) => ({
        ...previous,
        items: mergeFeedPosts(previous.items, [post]),
      }));
    } catch {
      // A post can be hidden, blocked, or outside the active feed filters.
    } finally {
      feedScope.pending.delete(postId);
    }
  }, [api, feedFilters, feedScope]);

  const addNewFeedPostRef = useRef(addNewFeedPost);
  addNewFeedPostRef.current = addNewFeedPost;
  const livePostEnabledRef = useRef(false);
  livePostEnabledRef.current = Boolean(feedLoadedRef.current) && tab === "feed" && !hasRoute && !saved;

  const loadNowPlaying = useCallback(async () => {
    setNowPlayingLoading(true);
    try {
      const snapshot = await api.request<CommunityNowPlayingSnapshot>("/now-playing");
      if (snapshot && Array.isArray(snapshot.players)) {
        setNowPlaying(snapshot);
        setNowPlayingLoaded(true);
      }
    } catch {
      // Live presence is best-effort
    } finally {
      setNowPlayingLoading(false);
    }
  }, [api]);

  const liveFeedActive = Boolean(api.publicBase);

  useEffect(() => {
    return livePostBus.subscribeAll((event) => {
      if (event.type === "post-deleted") {
        setFeed((previous) =>
          previous.items.some((post) => post.id === event.postId)
            ? { ...previous, items: previous.items.filter((post) => post.id !== event.postId) }
            : previous,
        );
        setProfilePosts((previous) =>
          previous.items.some((post) => post.id === event.postId)
            ? { ...previous, items: previous.items.filter((post) => post.id !== event.postId) }
            : previous,
        );
        setProfileReviews((previous) =>
          previous.items.some((post) => post.id === event.postId)
            ? { ...previous, items: previous.items.filter((post) => post.id !== event.postId) }
            : previous,
        );
        setSinglePost((previous) => (previous?.id === event.postId ? null : previous));
        return;
      }

      const viewerUid = meUidRef.current;
      if (
        (event.type === "post-like" && viewerUid && event.actorUid === viewerUid) ||
        (event.type === "comment-created" && viewerUid && event.comment.uid === viewerUid)
      ) {
        tabCache.invalidate("shop:me");
      }

      const patchList = (items: CommunityPost[]) => {
        let changed = false;
        const next = items.map((post) => {
          const updated = patchPostWithLiveEvent(post, event, viewerUid);
          if (updated !== post) changed = true;
          return updated;
        });
        return changed ? next : items;
      };

      setFeed((previous) => {
        const items = patchList(previous.items);
        return items === previous.items ? previous : { ...previous, items };
      });
      setProfilePosts((previous) => {
        const items = patchList(previous.items);
        return items === previous.items ? previous : { ...previous, items };
      });
      setProfileReviews((previous) => {
        const items = patchList(previous.items);
        return items === previous.items ? previous : { ...previous, items };
      });
      setSinglePost((previous) =>
        previous ? patchPostWithLiveEvent(previous, event, viewerUid) : previous,
      );
    });
  }, [livePostBus, tabCache]);

  useEffect(() => {
    if (!liveFeedActive || !api.publicBase) return;
    let postNotifyRefreshTimer: number | undefined;
    const unsubscribe = subscribeToFeed(api.publicBase, {
      onPost: (postId) => {
        currentCache.current.invalidate("feed:");
        if (meUidRef.current) {
          notificationsDirtyRef.current = true;
          if (postNotifyRefreshTimer === undefined) {
            postNotifyRefreshTimer = window.setTimeout(() => {
              postNotifyRefreshTimer = undefined;
              if (meUidRef.current) void loadNotificationsRef.current(false, true);
            }, 1_500);
          }
        }
        if (livePostEnabledRef.current) {
          void addNewFeedPostRef.current(postId);
        } else {
          feedLoadedRef.current = null;
        }
      },
      onReconnect: () => {
        currentCache.current.invalidate("feed:");
        if (!livePostEnabledRef.current) {
          feedLoadedRef.current = null;
        }
        if (meUidRef.current && notificationsDirtyRef.current) {
          void loadNotificationsRef.current(false, true);
        }
        livePostBus.emitReconnect();
      },
      onPostDeleted: (postId) => {
        currentCache.current.invalidate("feed:");
        livePostBus.emit({ type: "post-deleted", postId });
      },
      onPostLike: (event) => {
        currentCache.current.invalidate("feed:");
        livePostBus.emit(event);
      },
      onCommentCreated: (event) => {
        if (blockedUidsRef.current.has(event.comment.uid)) return;
        currentCache.current.invalidate("feed:");
        livePostBus.emit(event);
      },
      onCommentDeleted: (event) => {
        currentCache.current.invalidate("feed:");
        livePostBus.emit(event);
      },
      onNotify: (uid, notifyEvent) => {
        if (!meUidRef.current || uid !== meUidRef.current) return;
        notificationsDirtyRef.current = true;
        void loadNotificationsRef.current(false, true);
        if (
          !embedded &&
          !webReadOnly &&
          DISCORD_ENABLED && !meRef.current?.discordLinked &&
          isActionableCommunityInviteKind(notifyEvent?.kind)
        ) {
          setPendingDiscordAction(null);
          setDiscordModal({ open: true, reason: "received_invite" });
        }
      },
      onNowPlaying: (snapshot) => {
        setNowPlaying((previous) => {
          const prevBanners = new Map<string, string>();
          const prevCovers = new Map<string, string>();
          for (const prevPlayer of [
            ...previous.players,
            ...(previous.recentPlayers ?? []),
          ]) {
            const k = prevPlayer.gameKey.toLowerCase();
            if (prevPlayer.bannerUrl && !prevBanners.has(k)) {
              prevBanners.set(k, prevPlayer.bannerUrl);
            }
            if (prevPlayer.coverUrl && !prevCovers.has(k)) {
              prevCovers.set(k, prevPlayer.coverUrl);
            }
          }
          const mergeMedia = <
            T extends {
              gameKey: string;
              coverUrl: string | null;
              bannerUrl?: string | null;
            },
          >(
            list: T[],
          ): T[] =>
            list.map((p) => {
              const k = p.gameKey.toLowerCase();
              const bannerUrl = p.bannerUrl || prevBanners.get(k) || null;
              const coverUrl = p.coverUrl || prevCovers.get(k) || null;
              if (
                bannerUrl === (p.bannerUrl ?? null) &&
                coverUrl === (p.coverUrl ?? null)
              ) {
                return p;
              }
              return { ...p, bannerUrl, coverUrl };
            });
          return {
            ...snapshot,
            players: mergeMedia(snapshot.players),
            recentPlayers: mergeMedia(snapshot.recentPlayers ?? []),
          };
        });
        setNowPlayingLoaded(true);
      },
    });
    return () => {
      if (postNotifyRefreshTimer !== undefined) {
        window.clearTimeout(postNotifyRefreshTimer);
      }
      unsubscribe();
    };
  }, [api.publicBase, liveFeedActive, livePostBus]);

  useEffect(() => {
    if (hasRoute) return;
    if ((tab === "now-playing" || (tab === "feed" && !api.publicBase)) && !nowPlayingLoaded) {
      void loadNowPlaying();
    }
  }, [tab, hasRoute, api.publicBase, nowPlayingLoaded, loadNowPlaying]);

  const loadFeed = useCallback(
    async (more = false, refresh = false) => {
      const ticket = ++feedSequence.current;
      const receivedAtStart = new Set(feedScope.received.keys());
      setLoading(true);
      if (!more) setFeed(empty());
      try {
        const params = new URLSearchParams(feedFilters);
        params.set("limit", "10");
        const cursor = more ? feed.items.at(-1) : undefined;
        if (cursor) {
          params.set("beforeAt", cursor.createdAt);
          params.set("beforeId", cursor.id);
        }
        const path = `/posts?${params}`;
        const read = () => api.request<Page<CommunityPost>>(path);
        const next = more || identityUnavailable ? await read()
          : await tabCache.read("feed:" + path, read, { ttlMs: 30_000, refresh });
        if (ticket !== feedSequence.current) return;
        const newPosts = [...feedScope.received.values()].filter((post) => !receivedAtStart.has(post.id));
        setFeed((previous) => ({
          ...next,
          items: mergeFeedPosts(more ? previous.items : [], next.items, newPosts),
        }));
      } catch (e) {
        if (ticket !== feedSequence.current) return;
        if (!more) feedLoadedRef.current = null;
        setError(communityError(e));
        if (!more) {
          const newPosts = [...feedScope.received.values()].filter((post) => !receivedAtStart.has(post.id));
          setFeed({ ...empty<CommunityPost>(), items: mergeFeedPosts(newPosts) });
        }
      } finally {
        if (ticket === feedSequence.current) setLoading(false);
      }
    },
    [api, feedFilters, feedScope, feed.items, tabCache, identityUnavailable],
  );

  const feedKey = `${feedFilters}|${searchVersion}|${me?.uid ?? ""}`;
  useEffect(() => {
    if (checking || tab !== "feed" || hasRoute) return;
    if (feedLoadedRef.current?.api === api && feedLoadedRef.current.key === feedKey) return;
    feedLoadedRef.current = { api, key: feedKey };
    void loadFeed();
  }, [api, tab, feedKey, hasRoute, checking]);

  const loadSinglePost = useCallback(async () => {
    if (!route.post) {
      setSinglePost(null);
      setSinglePostLoading(false);
      return;
    }
    const ticket = ++singlePostSequence.current;
    setSinglePost(null);
    setSinglePostLoading(true);
    setError("");
    try {
      const post = await api.request<CommunityPost>(
        `/posts/${encodeURIComponent(route.post)}`,
      );
      if (ticket === singlePostSequence.current) setSinglePost(post);
    } catch (e) {
      if (ticket === singlePostSequence.current) {
        setSinglePost(null);
        setError(communityError(e));
      }
    } finally {
      if (ticket === singlePostSequence.current) setSinglePostLoading(false);
    }
  }, [api, route.post]);

  useEffect(() => {
    void loadSinglePost();
    return () => {
      singlePostSequence.current++;
    };
  }, [loadSinglePost, me?.uid]);

  useEffect(() => {
    if (!route.profile) {
      setProfilePosts(empty());
      setProfilePostsLoading(false);
      return;
    }

    const ticket = ++profilePostsSequence.current;
    setProfilePosts(empty());
    setProfilePostsLoading(true);
    const params = new URLSearchParams({
      uid: route.profile,
      excludeKind: "review",
      limit: "10",
    });
    void api
      .request<Page<CommunityPost>>(`/posts?${params}`)
      .then((next) => {
        if (ticket === profilePostsSequence.current) setProfilePosts(next);
      })
      .catch((e) => {
        if (ticket === profilePostsSequence.current) setError(communityError(e));
      })
      .finally(() => {
        if (ticket === profilePostsSequence.current) setProfilePostsLoading(false);
      });
    return () => {
      profilePostsSequence.current++;
    };
  }, [api, route.profile, me?.uid]);

  useEffect(() => {
    if (!route.profile) {
      setProfileReviews(empty());
      setProfileReviewsLoading(false);
      return;
    }

    const ticket = ++profileReviewsSequence.current;
    setProfileReviews(empty());
    setProfileReviewsLoading(true);
    const params = new URLSearchParams({ uid: route.profile, kind: "review" });
    void api
      .request<Page<CommunityPost>>(`/posts?${params}`)
      .then((next) => {
        if (ticket === profileReviewsSequence.current) setProfileReviews(next);
      })
      .catch((e) => {
        if (ticket === profileReviewsSequence.current) setError(communityError(e));
      })
      .finally(() => {
        if (ticket === profileReviewsSequence.current) setProfileReviewsLoading(false);
      });
    return () => {
      profileReviewsSequence.current++;
    };
  }, [api, route.profile]);

  useEffect(() => {
    setPublicProfileSubTab("completed");
    setCollapsedTreeGroups({});
    if (!route.profile) {
      setProfileComments(empty());
      setProfileCommentsLoading(false);
      return;
    }
    const ticket = ++profileCommentsSequence.current;
    setProfileComments(empty());
    setProfileCommentsLoading(true);
    void api
      .request<Page<{ id: string; postId: string; body: string; createdAt: string; gameTitle?: string | null; spoiler?: boolean }>>(
        `/profiles/${encodeURIComponent(route.profile)}/comments`,
      )
      .then((next) => {
        if (ticket === profileCommentsSequence.current) setProfileComments(next);
      })
      .catch(() => {
        if (ticket === profileCommentsSequence.current) setProfileComments(empty());
      })
      .finally(() => {
        if (ticket === profileCommentsSequence.current) setProfileCommentsLoading(false);
      });
    return () => {
      profileCommentsSequence.current++;
    };
  }, [api, route.profile]);

  const refreshPost = async (id: string) => {
    tabCache.invalidate("feed:");
    tabCache.invalidate("shop:me");
    try {
      const latest = await api.request<CommunityPost>(`/posts/${id}`);
      setFeed((previous) => ({
        ...previous,
        items: previous.items.map((p) => (p.id === id ? latest : p)),
      }));
    } catch (e) {
      if (/not found/.test(String((e as Error).message)))
        setFeed((previous) => ({
          ...previous,
          items: previous.items.filter((p) => p.id !== id),
        }));
      else setError(communityError(e));
    }
  };

  const refreshSinglePost = async (id: string) => {
    tabCache.invalidate("feed:");
    tabCache.invalidate("shop:me");
    try {
      const latest = await api.request<CommunityPost>(`/posts/${id}`);
      setSinglePost(latest);
      setFeed((previous) => ({
        ...previous,
        items: previous.items.map((p) => (p.id === id ? latest : p)),
      }));
    } catch (e) {
      if (/not found/.test(String((e as Error).message))) {
        setSinglePost(null);
        setFeed((previous) => ({
          ...previous,
          items: previous.items.filter((p) => p.id !== id),
        }));
      } else setError(communityError(e));
    }
  };

  const refreshProfilePost = async (id: string) => {
    tabCache.invalidate("feed:");
    tabCache.invalidate("shop:me");
    try {
      const latest = await api.request<CommunityPost>(`/posts/${id}`);
      setProfilePosts((previous) => ({
        ...previous,
        items: previous.items.map((p) => (p.id === id ? latest : p)),
      }));
    } catch (e) {
      if (/not found/.test(String((e as Error).message))) {
        setProfilePosts((previous) => ({
          ...previous,
          items: previous.items.filter((p) => p.id !== id),
        }));
      } else setError(communityError(e));
    }
  };

  const loadMoreProfilePosts = async () => {
    if (!route.profile || profilePostsLoading || !profilePosts.hasMore) return;
    const cursor = profilePosts.items.at(-1);
    if (!cursor) return;
    const ticket = ++profilePostsSequence.current;
    setProfilePostsLoading(true);
    const params = new URLSearchParams({
      uid: route.profile,
      excludeKind: "review",
      limit: "10",
      beforeAt: cursor.createdAt,
      beforeId: cursor.id,
    });
    try {
      const next = await api.request<Page<CommunityPost>>(`/posts?${params}`);
      if (ticket === profilePostsSequence.current) {
        setProfilePosts((previous) => ({
          ...next,
          items: mergeFeedPosts(previous.items, next.items),
        }));
      }
    } catch (e) {
      if (ticket === profilePostsSequence.current) setError(communityError(e));
    } finally {
      if (ticket === profilePostsSequence.current) setProfilePostsLoading(false);
    }
  };

  const refreshProfileReview = async (id: string) => {
    try {
      const latest = await api.request<CommunityPost>(`/posts/${id}`);
      setProfileReviews((previous) => ({
        ...previous,
        items: previous.items.map((post) => (post.id === id ? latest : post)),
      }));
    } catch (e) {
      if (/not found/.test(String((e as Error).message))) {
        setProfileReviews((previous) => ({
          ...previous,
          items: previous.items.filter((post) => post.id !== id),
        }));
      } else setError(communityError(e));
    }
  };

  const loadMoreProfileReviews = async () => {
    if (!route.profile || profileReviewsLoading || !profileReviews.hasMore) return;
    const ticket = ++profileReviewsSequence.current;
    setProfileReviewsLoading(true);
    const params = new URLSearchParams({
      uid: route.profile,
      kind: "review",
      offset: String(profileReviews.nextOffset),
    });
    try {
      const next = await api.request<Page<CommunityPost>>(`/posts?${params}`);
      if (ticket === profileReviewsSequence.current) {
        setProfileReviews((previous) => ({
          ...next,
          items: [...previous.items, ...next.items],
        }));
      }
    } catch (e) {
      if (ticket === profileReviewsSequence.current) setError(communityError(e));
    } finally {
      if (ticket === profileReviewsSequence.current) setProfileReviewsLoading(false);
    }
  };

  const loadRankings = async (more = false, refresh = false) => {
    const ticket = ++rankingSequence.current;
    setLoading(true);
    setError("");
    try {
      const path = `/rankings?sort=${sort}&classification=${classification}&q=${encodeURIComponent(gameQuery)}&offset=${more ? rankings.nextOffset : 0}`;
      const p = checking || identityUnavailable
        ? await api.request<Page<GameRanking>>(path)
        : await rankingCache.read(path, refresh);
      if (ticket !== rankingSequence.current) return;
      if (!more) {
        rankingsLoadedRef.current = { api, key: rankingsKey, loadedAt: Date.now() };
      }
      setRankings(
        more
          ? {
              ...p,
              items: [...rankings.items, ...p.items],
            }
          : p,
      );
    } catch (e) {
      if (ticket === rankingSequence.current) {
        if (!more) rankingsLoadedRef.current = null;
        setRankings(empty());
        setError(communityError(e));
      }
    } finally {
      if (ticket === rankingSequence.current) setLoading(false);
    }
  };

  useEffect(() => {
    const q = quickGameQuery.trim();
    const ticket = ++quickSearchSeq.current;
    if (q.length < 2 || checking || !quickGameOpen) {
      setQuickGameResults([]);
      setQuickSteamResults([]);
      setQuickGameLoading(false);
      return;
    }
    setQuickGameResults([]);
    setQuickSteamResults([]);
    setQuickGameLoading(true);
    const searchSteam =
      typeof window !== "undefined"
        ? (window as unknown as {
            electronAPI?: {
              searchWishlistGames?: (query: string) => Promise<WishlistSearchResult[]>;
            };
          }).electronAPI?.searchWishlistGames
        : undefined;

    const timer = setTimeout(() => {
      void Promise.allSettled([
        identityUnavailable ? Promise.resolve([]) : findGameSuggestions(api, tabCache, q),
        searchSteam ? searchSteam(q) : Promise.resolve([]),
      ])
        .then(([communityRes, steamRes]) => {
          if (ticket !== quickSearchSeq.current) return;
          const communityItems =
            communityRes.status === "fulfilled"
              ? communityRes.value.map((g) =>
                  g.steamId === 578080 || /\bpubg\b/i.test(g.title)
                    ? { ...g, title: "Game Chó Rách" }
                    : g,
                )
              : [];
          setQuickGameResults(communityItems);

          const steamItems = (steamRes.status === "fulfilled" ? steamRes.value || [] : []).map((s) =>
            s.appId === 578080 || /\bpubg\b/i.test(s.name)
              ? { ...s, name: "Game Chó Rách" }
              : s,
          );
          const existingKeys = new Set(communityItems.map((g) => g.gameKey));
          const existingSteamIds = new Set(
            communityItems.map((g) => g.steamId).filter((id): id is number => Boolean(id && id > 0)),
          );
          const existingNormTitles = new Set(
            communityItems.map((g) => normalizeCatalogTitle(g.title)).filter(Boolean),
          );
          setQuickSteamResults(
            steamItems
              .filter((s) => {
                if (!isNonSteamSearchResult(s)) {
                  return !existingKeys.has(String(s.appId)) && !existingSteamIds.has(s.appId);
                }
                const nonSteamKey = canonicalNonSteamGameKeyFromTitle(s.name);
                return (
                  !existingKeys.has(nonSteamKey) &&
                  !existingNormTitles.has(normalizeCatalogTitle(s.name))
                );
              })
              .slice(0, 6),
          );
        })
        .finally(() => {
          if (ticket === quickSearchSeq.current) setQuickGameLoading(false);
        });
    }, 220);
    return () => clearTimeout(timer);
  }, [api, checking, identityUnavailable, tabCache, quickGameQuery, quickGameOpen]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (quickSearchRef.current && !quickSearchRef.current.contains(e.target as Node)) {
        setQuickGameOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  const rankingsKey = `${sort}|${classification}|${gameQuery}|${me?.uid ?? ""}`;
  useEffect(() => {
    if (checking || tab !== "discover" || hasRoute) return;
    if (
      rankingsLoadedRef.current?.api === api &&
      rankingsLoadedRef.current.key === rankingsKey &&
      Date.now() - rankingsLoadedRef.current.loadedAt < 180_000
    ) {
      return;
    }
    rankingsLoadedRef.current = { api, key: rankingsKey, loadedAt: Date.now() };
    setRankings(empty());
    void loadRankings();
  }, [api, tab, rankingsKey, hasRoute, checking]);

  useEffect(() => () => {
    rankingSequence.current++;
    feedSequence.current++;
    peopleSequence.current++;
  }, []);

  useEffect(() => {
    if (route.profile && !isRedactedProfileId(route.profile)) {
      let active = true;
      setProfile(null);
      setLoading(true);
      void api
        .request<PublicProfile>(
          `/profiles/${encodeURIComponent(route.profile)}`,
        )
        .then((next) => { if (active) setProfile(next); })
        .catch((e) => {
          if (!active) return;
          setProfile(null);
          setError(communityError(e));
        })
        .finally(() => { if (active) setLoading(false); });
      return () => { active = false; };
    }
  }, [api, route.profile, me?.uid]);

  useEffect(() => {
    const blocksScopeKey = me?.uid ? `${api.publicBase}|${me.uid}` : "";
    if (tab === "profile" && me && blocksLoadedRef.current !== blocksScopeKey) {
      void api
        .request<{ items: Array<{ uid: string; nickname: string }> }>("/blocks")
        .then((r) => {
          blocksLoadedRef.current = blocksScopeKey;
          setBlocked(r.items);
        })
        .catch((e) => setError(communityError(e)));
    }
  }, [tab, me?.uid, api]);

  const loadNotifications = async (more = false, force = false) => {
    try {
      const p = !more
        ? await tabCache.read(
            "notifications:0",
            () => api.request<Page<CommunityNotification>>("/notifications?offset=0"),
            { ttlMs: 120_000, refresh: force },
          )
        : await api.request<Page<CommunityNotification>>(
            `/notifications?offset=${notifications.nextOffset}`,
          );
      notificationsLoadedAtRef.current = Date.now();
      if (!more) notificationsDirtyRef.current = false;
      setNotifications(
        more
          ? {
              ...p,
              items: [...notifications.items, ...p.items],
            }
          : p,
      );
    } catch (e) {
      setError(communityError(e));
    }
  };
  loadNotificationsRef.current = loadNotifications;

  const loadReports = async (more = false, force = false) => {
    try {
      const p = !more
        ? await tabCache.read(
            "moderation:reports:0",
            () => api.request<Page<ModerationReport>>("/admin/reports?offset=0"),
            { ttlMs: 60_000, refresh: force },
          )
        : await api.request<Page<ModerationReport>>(
            `/admin/reports?offset=${reports.nextOffset}`,
          );
      reportsLoadedAtRef.current = Date.now();
      setReports(
        more
          ? {
              ...p,
              items: [...reports.items, ...p.items],
            }
          : p,
      );
    } catch (e) {
      setError(communityError(e));
    }
  };

  useEffect(() => {
    if (me && !identityUnavailable) {
      void loadNotifications(false, false).catch(() => {});
    }
  }, [me?.uid, identityUnavailable, api]);

  useEffect(() => {
    if (notificationRequest > 0) setTab("notifications");
  }, [notificationRequest]);

  useEffect(() => {
    if (!highlightPrompt?.key) return;
    let cancelled = false;
    const { payload } = highlightPrompt;
    void (async () => {
      const rawImages =
        (await window.electronAPI?.readHighlightImages?.(payload.imagePaths)) || [];
      if (cancelled) return;
      const files: File[] = base64ImagesToFiles(rawImages);
      const matched = games.find(
        (g) =>
          (payload.steamId && g.steamId === payload.steamId) ||
          g.title.trim().toLowerCase() === payload.gameTitle.trim().toLowerCase(),
      );
      savedScrollYRef.current = null;
      pendingScrollRestoreRef.current = 0;
      routeRef.current = {};
      setRoute({});
      setTab("feed");
      setComposerGame(matched);
      setComposerFiles(files);
      setComposerKind("photo");
      setComposerSessionKey(highlightPrompt.key);
      setComposer(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [highlightPrompt, games]);

  useEffect(() => {
    if (
      tab === "notifications" &&
      me &&
      (notificationsDirtyRef.current || Date.now() - notificationsLoadedAtRef.current >= 120_000)
    ) {
      void loadNotifications(false, notificationsDirtyRef.current);
    }
    if (
      tab === "moderation" &&
      me?.isAdmin &&
      Date.now() - reportsLoadedAtRef.current >= 60_000
    ) {
      void loadReports(false, true);
    }
  }, [tab, me?.uid, api]);

  const unreadCount = useMemo(
    () => notifications.items.filter((n) => !n.read).length,
    [notifications.items],
  );
  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [onUnreadCountChange, unreadCount]);

  const onGame = (g: PublicGame) => {
    if (!hasCommunityRoute(routeRef.current)) {
      setGameReturnTab(tab);
    }
    navigate({ game: g });
  };
  const onProfile = useCallback((uid: string) => {
    // Redacted/public ids (or missing uids) must not be requested as /profiles/pub_...
    if (isRedactedProfileId(uid)) return;
    navigate({ profile: uid.trim() });
  }, [navigate]);

  // The state initializers already applied the first shell request.
  const shellRequest = useMemo(() => ({
    initialGame, profileRequest, notificationRequest, discoverRequest, shopRequest,
  }), [initialGame, profileRequest, notificationRequest, discoverRequest, shopRequest]);
  const lastShellRequest = useRef(shellRequest);
  useEffect(() => {
    if (!embedded || lastShellRequest.current === shellRequest) return;
    lastShellRequest.current = shellRequest;
    if (initialGame) {
      setGameReturnTab("discover");
      navigate({ game: initialGame }, { resetScroll: true });
    } else {
      switchTab(profileRequest ? "profile" : notificationRequest ? "notifications" : discoverRequest ? "discover" : shopRequest ? "shop" : "feed");
    }
  }, [embedded, shellRequest, switchTab, navigate]);

  useEffect(() => {
    const onOpenComposer = () => {
      try { sessionStorage.removeItem("gv_pending_open_composer"); } catch { /* ignore */ }
      switchTab("feed");
      setComposerKind("thought");
      setComposerInitialBody("");
      setComposerGame(undefined);
      setComposerSessionKey((k) => k + 1);
      setComposer(true);
    };
    try {
      if (sessionStorage.getItem("gv_pending_open_composer") === "1") {
        onOpenComposer();
      }
    } catch { /* ignore */ }
    window.addEventListener("gv-open-community-composer", onOpenComposer);
    return () => {
      window.removeEventListener("gv-open-community-composer", onOpenComposer);
    };
  }, [games, steamTopOffline, steamTopOnline]);

  const searchCommunity = (request: CommunitySearchRequest) => {
    setSearchVersion((version) => version + 1);
    setSaved(false);
    setFollowing(false);
    setError("");
    if (request.scope === "posts") {
      setPostQuery(request.query);
      switchTab("feed");
    } else {
      setFollowingOnly(false);
      setPlayerQuery(request.query);
      switchTab("search");
    }
  };

  useEffect(() => {
    if (searchRequest) searchCommunity(searchRequest);
  }, [searchRequest]);

  const loadPeople = async (more = false) => {
    const ticket = ++peopleSequence.current;
    setPeopleLoading(true);
    try {
      const params = new URLSearchParams({ q: playerQuery, offset: String(more ? people.nextOffset : 0) });
      if (followingOnly) params.set("following", "true");
      const next = await api.request<Page<PublicProfile>>(`/profiles?${params}`);
      if (ticket === peopleSequence.current) setPeople(more ? { ...next, items: [...people.items, ...next.items] } : next);
    } catch (e) {
      if (ticket === peopleSequence.current) {
        if (!more) peopleLoadedRef.current = null;
        setError(communityError(e));
      }
    } finally {
      if (ticket === peopleSequence.current) setPeopleLoading(false);
    }
  };
  const peopleKey = `${playerQuery}|${searchVersion}|${followingOnly}|${me?.uid ?? ""}`;
  useEffect(() => {
    if (checking || tab !== "search" || hasRoute) return;
    if (
      peopleLoadedRef.current?.api === api &&
      peopleLoadedRef.current.key === peopleKey &&
      Date.now() - peopleLoadedRef.current.loadedAt < 120_000
    ) {
      return;
    }
    peopleLoadedRef.current = { api, key: peopleKey, loadedAt: Date.now() };
    setPeople(empty());
    void loadPeople();
  }, [api, tab, peopleKey, hasRoute, checking]);

  const followControl = (person: PublicProfile, update: (next: PublicProfile) => void) => (
    <div className="gv-actions">
      {!webReadOnly && me && person.uid !== me.uid && (
        <button type="button" className="gv-button" onClick={() => openChat(person)}>
          <ChatIcon size={15} /> Nhắn tin
        </button>
      )}
      <FollowButton key={person.uid} api={api} profile={person} myUid={me?.uid} onSignIn={() => void signIn()}
        onError={setError} onChanged={(next) => { update(next); void loadMe(); }} />
    </div>
  );

  const renderRankingCard = (g: GameRanking, rank: number, isPodium: boolean) => {
    const poster = g.coverUrl ? qualifyCommunityUrl(api.publicBase, g.coverUrl) : "";
    const rawBanner =
      g.bannerUrl ||
      (g.steamId
        ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${g.steamId}/header.jpg`
        : "");
    const banner = rawBanner ? qualifyCommunityUrl(api.publicBase, rawBanner) : "";
    const podiumTierClass =
      rank === 1 ? "gv-pill-amber" : rank === 2 ? "gv-pill-cyan" : "gv-pill-accent";

    return (
      <button
        type="button"
        key={g.gameKey}
        className={`gv-game-row ${isPodium ? `is-podium rank-${rank}` : ""}`}
        onClick={() => onGame(g)}
      >
        {(banner || poster) && (
          <img
            src={banner || poster}
            alt=""
            loading="lazy"
            className={`gv-row-backdrop ${!banner ? "is-blur" : ""}`}
            onError={(e) => {
              const img = e.currentTarget;
              if (poster && img.src !== poster && !img.dataset.posterFallback) {
                img.dataset.posterFallback = "1";
                img.classList.add("is-blur");
                img.src = poster;
                return;
              }
              img.style.display = "none";
            }}
          />
        )}
        <div className="gv-row-backdrop-fade" />

        <div className="gv-game-row-left">
          <div className="gv-game-row-rank">
            {isPodium ? (
              <span className={`gv-pill ${podiumTierClass}`}>
                <Trophy size={13} /> #{rank}
              </span>
            ) : (
              <span className="gv-pill gv-rank-badge">#{rank}</span>
            )}
          </div>

          {poster ? (
            <img
              className={`gv-game-row-poster ${isPodium ? "is-lg" : ""}`}
              src={poster}
              alt=""
              loading="lazy"
            />
          ) : (
            <div className={`gv-game-row-poster ${isPodium ? "is-lg" : ""}`} />
          )}

          <div className="gv-game-row-info">
            <h3 className={`gv-game-row-title ${isPodium ? "is-lg" : ""}`}>{g.title}</h3>
            <div className="gv-row-meta">
              <span
                className={`gv-mode-tag ${
                  g.classification === "online"
                    ? "is-online"
                    : g.classification === "offline" || g.classification === "hybrid"
                      ? "is-offline"
                      : ""
                }`}
              >
                <span className="gv-mode-dot" />
                {g.classification === "online"
                  ? "Online"
                  : g.classification === "offline" || g.classification === "hybrid"
                    ? "Offline"
                    : "Chưa phân loại"}
              </span>
              <span className="gv-row-reviews">
                <MessageSquareText size={12} />
                {g.reviewCount > 0
                  ? `${g.reviewCount} đánh giá · Bấm để xem review`
                  : "Bấm để xem thông tin & đánh giá"}
                <ChevronRight size={13} />
              </span>
            </div>
          </div>
        </div>

        <div className="gv-game-row-right">
          <div className="gv-row-stats">
            <div className="gv-row-stat">
              <span className="gv-row-stat-label">Giờ tính top</span>
              <span className="gv-row-stat-value">
                <PlaytimeDisplay
                  totalMinutes={g.totalMinutes}
                  recordedMinutes={g.recordedMinutes}
                  showRanked
                  focusable={false}
                />
              </span>
            </div>
            <div className="gv-row-stat">
              <span className="gv-row-stat-label">Người chơi</span>
              <span className="gv-row-stat-value">{g.players}</span>
            </div>
            <div className="gv-row-stat">
              <span className="gv-row-stat-label">Phá đảo</span>
              <span className="gv-row-stat-value">{g.completedPlayers}</span>
            </div>
          </div>
          {g.averageScore != null ? (
            <div
              className={`gv-rank-score gv-meta-${getMetacriticTier(g.averageScore)}`}
              title="Điểm đánh giá trung bình từ cộng đồng (thang 10)"
            >
              <div className="gv-rank-score-value">
                {formatScore(g.averageScore)}
              </div>
            </div>
          ) : (
            <div
              className="gv-rank-score gv-meta-none"
              title="Chưa có điểm đánh giá"
            >
              <div className="gv-rank-score-value">--</div>
            </div>
          )}
        </div>
      </button>
    );
  };

  return (
    <LivePostBusContext.Provider value={livePostBus}>
    <div className="gv-community">
      {onBackToLibrary && <div className="gv-library-return"><button type="button" className="gv-link" onClick={onBackToLibrary}>
        <ArrowLeft size={15} /> Quay lại thư viện
      </button></div>}
      {!embedded && <CommunitySearch onSearch={searchCommunity} />}
      {/* Header Shell */}
      <header className="gv-header-shell">
        <nav className="gv-nav-bar" aria-label="Khu vực cộng đồng">
          {(webReadOnly
            ? ([
                ["feed", "Bảng tin", MessageCircle],
                ["now-playing", "Đang chơi", Radio],
                ["discover", "Top game", Compass],
                ["monthly", "Game tháng này", CalendarDays],
                ["players", "Top người chơi", Trophy],
                ...(import.meta.env.DEV && shopCatalog.length ? [["shop", "Cửa hàng", ShoppingBag] as const] : []),
              ] as const)
            : ([
                ["feed", "Bảng tin", MessageCircle],
                ["now-playing", "Đang chơi", Radio],
                ["monthly", "Game tháng này", CalendarDays],
                ["discover", "Top game", Compass],
                ["players", "Top người chơi", Trophy],
                ["releases", "Sắp ra mắt", CalendarClock],
                ["profile", "Hồ sơ", UserRound],
                ...(catalogPending || shopCatalog.length ? [["shop", "Cửa hàng", ShoppingBag]] : []),
                ...(me?.isAdmin ? [["moderation", "Quản trị", Shield]] : []),
              ] as const)
          ).map(([id, label, Icon]) => (
            <button
              type="button"
              key={id as string}
              style={id === "shop" && !shopCatalog.length ? { visibility: "hidden" } : undefined}
              aria-pressed={
                tab === id && !hasRoute
              }
              onClick={() => switchTab(id as Tab)}
            >
              <Icon size={15} />
              {label as string}
              {id === "now-playing" && (
                <span className="gv-pill gv-pill-emerald gv-nav-count"
                  aria-hidden={!nowPlaying.totalPlayers} title={String(nowPlaying.totalPlayers)}>
                  <span className="gv-live-dot" />
                  {nowPlaying.totalPlayers > 99 ? "99+" : nowPlaying.totalPlayers}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* Quick Game Review Search */}
        {tab !== "shop" && <div className="gv-quick-game-search" ref={quickSearchRef}>
          <form
            className="gv-quick-game-search-form"
            onSubmit={(e) => {
              e.preventDefault();
              const q = quickGameQuery.trim();
              if (!q) return;
              if (quickGameResults.length === 1) {
                setQuickGameOpen(false);
                onGame(quickGameResults[0]);
                return;
              }
              setQuickGameOpen(false);
              setQuery(q);
              setGameQuery(q);
              setSort("score");
              switchTab("discover");
            }}
          >
            <Search size={15} className="gv-quick-game-search-icon" />
            <input
              type="search"
              maxLength={80}
              value={quickGameQuery}
              onFocus={() => setQuickGameOpen(true)}
              onChange={(e) => {
                setQuickGameQuery(e.target.value);
                setQuickGameOpen(true);
              }}
              placeholder="Tìm game để xem điểm & review..."
              aria-label="Tìm nhanh game để xem điểm và đánh giá"
            />
            {quickGameQuery && (
              <button
                type="button"
                className="gv-quick-game-clear"
                onClick={() => {
                  setQuickGameQuery("");
                  setQuickGameResults([]);
                  setQuickSteamResults([]);
                }}
                aria-label="Xóa tìm kiếm"
              >
                <X size={13} />
              </button>
            )}
          </form>

          {quickGameOpen && quickGameQuery.trim().length >= 2 && (
            <div className="gv-quick-game-dropdown" role="listbox" aria-label="Kết quả tìm game">
              {quickGameLoading ? (
                <div className="gv-quick-game-empty">Đang tìm game…</div>
              ) : quickGameResults.length === 0 && quickSteamResults.length === 0 ? (
                <div className="gv-quick-game-empty">
                  Không thấy &ldquo;{quickGameQuery.trim()}&rdquo;. Nhấn Enter để tìm trong Top game.
                </div>
              ) : (
                <>
                  {quickGameResults.map((g) => {
                    const thumb = g.coverUrl ? qualifyCommunityUrl(api.publicBase, g.coverUrl) : "";
                    return (
                      <button
                        key={g.gameKey}
                        type="button"
                        className="gv-quick-game-item"
                        onClick={() => {
                          setQuickGameOpen(false);
                          onGame(g);
                        }}
                      >
                        {thumb ? (
                          <img src={thumb} alt="" className="gv-quick-game-thumb" loading="lazy" />
                        ) : (
                          <div className="gv-quick-game-thumb" />
                        )}
                        <div className="gv-quick-game-meta">
                          <span className="gv-quick-game-title">{g.title}</span>
                          <span className="gv-quick-game-sub">
                            {g.reviewCount > 0 ? `${g.reviewCount} đánh giá` : "Xem thông tin & đánh giá"}
                          </span>
                        </div>
                        {g.averageScore != null ? (
                          <span className={`gv-rank-score-mini gv-meta-${getMetacriticTier(g.averageScore)}`}>
                            {formatScore(g.averageScore)}/10
                          </span>
                        ) : (
                          <span className="gv-pill">Chưa chấm</span>
                        )}
                      </button>
                    );
                  })}
                  {quickSteamResults.map((s) => {
                    const isNonSteam = isNonSteamSearchResult(s);
                    const thumb = s.headerUrl || s.posterUrl || "";
                    return (
                    <button
                      key={getSearchResultKey(s)}
                      type="button"
                      className="gv-quick-game-item"
                      onClick={() => {
                        setQuickGameOpen(false);
                        onGame({
                          gameKey: isNonSteam
                            ? canonicalNonSteamGameKeyFromTitle(s.name)
                            : String(s.appId),
                          title: s.name,
                          steamId: isNonSteam ? null : s.appId,
                          coverUrl: s.posterUrl || s.headerUrl,
                        });
                      }}
                    >
                      {thumb && (
                        <img
                          src={thumb}
                          alt=""
                          className="gv-quick-game-thumb"
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                        />
                      )}
                      <div className="gv-quick-game-meta">
                        <span className="gv-quick-game-title">{s.name}</span>
                        <span className="gv-quick-game-sub">
                          {isNonSteam
                            ? `${formatNonSteamMeta(s)} · Xem cộng đồng & review`
                            : "Steam · Xem cộng đồng & review"}
                        </span>
                      </div>
                      <span
                        className="gv-pill"
                        style={
                          isNonSteam
                            ? {
                                background: "rgba(245, 158, 11, 0.16)",
                                borderColor: "rgba(245, 158, 11, 0.45)",
                                color: "#fcd34d",
                              }
                            : undefined
                        }
                      >
                        {isNonSteam ? "Non-Steam" : "Steam"}
                      </span>
                    </button>
                    );
                  })}
                </>
              )}
            </div>
          )}
        </div>}

        {!embedded && !webReadOnly && (
          <div className="gv-actions">
            {checking ? (
              <span className="gv-muted">Đang kết nối…</span>
            ) : me ? (
              <button
                type="button"
                className="gv-card-subtle"
                style={{ padding: "5px 12px", borderRadius: 999 }}
                onClick={() => switchTab("profile")}
              >
                <Avatar name={me.nickname} url={me.avatarUrl} look={me.shopLook} size={26} />
                <span style={{ fontWeight: 700, fontSize: 13 }}>{me.nickname}</span>
              </button>
            ) : (
              <button
                type="button"
                className="gv-primary"
                onClick={() => void signIn()}
              >
                Đăng nhập Google
              </button>
            )}
          </div>
        )}
      </header>

      {identityUnavailable && (
        <div role="status" className="gv-notice">
          <span>
            {identityExpired
              ? "Phiên tài khoản cần làm mới. Hãy đăng xuất rồi đăng nhập lại ở góc trên bên phải."
              : "Máy chủ cộng đồng đang kết nối lại. Trạng thái đăng nhập trên app vẫn được giữ."}
          </span>
          <button type="button" onClick={() => void loadMe()}>
            Kết nối lại
          </button>
        </div>
      )}

      {error && (
        <div className="gv-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setError("");
              if (route.game) navigate(route);
              else if (route.post) void loadSinglePost();
              else if (tab === "discover") void loadRankings(false, true);
              else void loadFeed(false, true);
            }}
          >
            Thử lại
          </button>
        </div>
      )}

      {notice && (
        <div className="gv-notice" role="status">
          <span>{notice}</span>
        </div>
      )}

      {/* ROUTE: GAME HUB */}
      {tab === "releases" && <ReleaseCalendar api={api} onGame={onGame} hidden={hasRoute}
        accountId={me?.uid} webReadOnly={webReadOnly} onInterestError={message => showToast(message, "warning")} />}
      {route.game ? (
        <GameHub
          key={route.game.gameKey}
          api={api}
          game={route.game}
          me={me}
          onBack={() => closeRoute(gameReturnTab)}
          backLabel={backLabelForTab(gameReturnTab)}
          onGame={onGame}
          onProfile={onProfile}
          onAdd={onAdd}
          localGame={games.find((g) => g.gameKey === route.game!.gameKey)}
          onLocalGame={onLocalGame}
          onToast={showToast}
          webReadOnly={webReadOnly}
        />
      ) : route.profile ? (
        /* ROUTE: PUBLIC PROFILE (Discord / Threads / Facebook Style) */
        <section className="gv-stack">
          <div>
            <button
              type="button"
              className="gv-link"
              onClick={() => closeRoute()}
            >
              <ArrowLeft size={15} />
              Quay lại
            </button>
          </div>

          {profile && (
            <div className="gv-profile-hero">
              <div className="gv-profile-banner">
                {bannerFor(profile)}
                <div className="gv-profile-banner-fade" />
              </div>

              <div className="gv-profile-body">
                <div className="gv-profile-top-row">
                  <div className="gv-profile-avatar-wrap">
                    <Avatar
                      name={profile.nickname}
                      url={profile.avatarUrl}
                      look={profile.shopLook}
                      size={84}
                    />
                  </div>
                  <div className="gv-actions">
                    {followControl(profile, setProfile)}
                    {me && me.uid !== profile.uid && (
                      <button
                        type="button"
                        className="gv-btn-danger"
                        onClick={() =>
                          void api
                            .request(
                              `/blocks/${encodeURIComponent(profile.uid)}`,
                              "PUT",
                            )
                            .then(() => {
                              rankingCache.clear();
                              tabCache.clear();
                              rankingsLoadedRef.current = null;
                              feedLoadedRef.current = null;
                              peopleLoadedRef.current = null;
                              blocksLoadedRef.current = null;
                              showToast("Đã chặn tài khoản này.");
                              switchTab("feed");
                            })
                            .catch((e) => setError(communityError(e)))
                        }
                      >
                        Chặn
                      </button>
                    )}
                  </div>
                </div>

                <div className="gv-stack-sm">
                  <div className="gv-actions" style={{ gap: 10 }}>
                    <h2 style={{ fontSize: 24 }}><ShopName itemId={profile.shopLook?.name}>{profile.nickname}</ShopName></h2>
                  </div>
                  <p style={{ color: "#cbd5e1", fontSize: 14 }}>
                    {profile.bio || "Thành viên cộng đồng GameVault"}
                  </p>
                </div>

                <p className="gv-muted">{profile.followersCount ?? 0} người theo dõi · Đang theo dõi {profile.followingCount ?? 0}</p>
                {profile.shareLibrary && (
                  <div className="gv-profile-stats-row">
                    <span className="gv-pill gv-pill-amber">
                      <Trophy size={13} />
                      {profile.completedGames ?? 0} đã phá đảo
                    </span>
                    <span className="gv-pill">
                      <Gamepad2 size={13} />
                      {profile.totalGames ?? profile.games?.length ?? 0} game
                    </span>
                    <span className="gv-pill gv-pill-cyan" title="Tổng thời gian tất cả game, kể cả game treo máy">
                      <Clock size={13} />
                      <PlaytimeDisplay
                        totalMinutes={profile.totalMinutes ?? 0}
                        recordedMinutes={profile.recordedMinutes}
                      />
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {(() => {
            const completedGamesList = (profile?.games || []).filter((g) => g.status === "completed");
            const treeGroups = [
              { id: "100h", label: "100+ giờ", items: completedGamesList.filter((g) => g.playtimeMinutes >= 6000) },
              { id: "50h", label: "50 – 100 giờ", items: completedGamesList.filter((g) => g.playtimeMinutes >= 3000 && g.playtimeMinutes < 6000) },
              { id: "10h", label: "10 – 50 giờ", items: completedGamesList.filter((g) => g.playtimeMinutes >= 600 && g.playtimeMinutes < 3000) },
              { id: "under10h", label: "Dưới 10 giờ", items: completedGamesList.filter((g) => g.playtimeMinutes < 600) },
            ].filter((grp) => grp.items.length > 0);
            return (
              <>
          <div className="gv-chip-row">
            <button
              type="button"
              className={`gv-chip ${publicProfileSubTab === "completed" ? "active" : ""}`}
              onClick={() => setPublicProfileSubTab("completed")}
            >
              <Trophy size={13} style={{ color: "#fbbf24" }} />
              Đã phá đảo ({completedGamesList.length})
            </button>
            <button
              type="button"
              className={`gv-chip ${publicProfileSubTab === "reviews" ? "active" : ""}`}
              onClick={() => setPublicProfileSubTab("reviews")}
            >
              Đánh giá ({profileReviews.items.length})
            </button>
            <button
              type="button"
              className={`gv-chip ${publicProfileSubTab === "games" ? "active" : ""}`}
              onClick={() => setPublicProfileSubTab("games")}
            >
              Thư viện game ({profile?.games?.length || 0})
            </button>
            <button
              type="button"
              className={`gv-chip ${publicProfileSubTab === "activity" ? "active" : ""}`}
              onClick={() => setPublicProfileSubTab("activity")}
            >
              Bài viết ({profilePosts.items.length})
            </button>
            <button
              type="button"
              className={`gv-chip ${publicProfileSubTab === "comments" ? "active" : ""}`}
              onClick={() => setPublicProfileSubTab("comments")}
            >
              Bình luận ({profileComments.items.length})
            </button>
          </div>

          {publicProfileSubTab === "completed" ? (
            !profile?.shareLibrary ? (
              <div className="gv-empty">
                <p>Người chơi này không chia sẻ thư viện game.</p>
              </div>
            ) : completedGamesList.length === 0 ? (
              <div className="gv-empty">
                <p>Người chơi này chưa có game đã phá đảo nào.</p>
              </div>
            ) : (
              <TimelineView
                games={(profile.games || []).map((g, idx): Game => ({
                  id: idx + 1,
                  title: g.title,
                  status: (g.status as Game["status"]) || "completed",
                  playtime_minutes: g.playtimeMinutes || 0,
                  recorded_playtime_minutes: g.recordedPlaytimeMinutes || 0,
                  completed_at: g.completedAt ?? null,
                  last_played_at: g.lastPlayed ?? null,
                  user_rating: g.userScore ?? undefined,
                  cover_url: g.coverUrl ? qualifyCommunityUrl(api.publicBase, g.coverUrl) : undefined,
                  banner_url: g.bannerUrl ? qualifyCommunityUrl(api.publicBase, g.bannerUrl) : undefined,
                  steam_id: g.steamId ?? undefined,
                  created_at: "",
                  updated_at: "",
                }))}
                onSelectGame={(gameId) => {
                  const target = (profile.games || [])[gameId - 1];
                  if (target) onGame(target);
                }}
                publicProfileMode
              />
            )
          ) : publicProfileSubTab === "activity" ? (
            <div className="gv-stack">
              {profilePostsLoading && (
                <p className="gv-muted" role="status">
                  Đang tải bài viết…
                </p>
              )}
              {!profilePostsLoading && profilePosts.items.length === 0 ? (
                <div className="gv-empty">
                  <p>Người chơi này chưa đăng bài viết nào.</p>
                </div>
              ) : (
                <div className="gv-feed-grid">
                  {profilePosts.items.map((p) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      api={api}
                      me={me}
                      onChanged={() => void refreshProfilePost(p.id)}
                      onGame={onGame}
                      onProfile={onProfile}
                      onToast={showToast}
                      webReadOnly={webReadOnly}
                    />
                  ))}
                </div>
              )}
              {profilePosts.hasMore && (
                <button
                  type="button"
                  className="gv-pager"
                  disabled={profilePostsLoading}
                  onClick={() => void loadMoreProfilePosts()}
                >
                  Xem thêm bài viết
                </button>
              )}
            </div>
          ) : publicProfileSubTab === "reviews" ? (
            <div className="gv-stack">
              {profileReviewsLoading && (
                <p className="gv-muted" role="status">
                  Đang tải đánh giá…
                </p>
              )}
              {!profileReviewsLoading && profileReviews.items.length === 0 && (
                <div className="gv-empty">
                  <p>Người chơi này chưa có đánh giá nào.</p>
                </div>
              )}
              {profileReviews.items.length > 0 && (
                <div className="gv-feed-grid">
                  {profileReviews.items.map((post) => (
                    <PostCard
                      key={post.id}
                      post={post}
                      api={api}
                      me={me}
                      onChanged={() => void refreshProfileReview(post.id)}
                      onGame={onGame}
                      onProfile={onProfile}
                      onToast={showToast}
                      webReadOnly={webReadOnly}
                    />
                  ))}
                </div>
              )}
              {profileReviews.hasMore && (
                <button
                  type="button"
                  className="gv-pager"
                  disabled={profileReviewsLoading}
                  onClick={() => void loadMoreProfileReviews()}
                >
                  Xem thêm đánh giá
                </button>
              )}
            </div>
          ) : profile?.shareLibrary ? (
            profile.games?.length ? (
              <div className="gv-profile-games-grid">
                {profile.games.map((g) => {
                  const img = g.coverUrl
                    ? qualifyCommunityUrl(api.publicBase, g.coverUrl)
                    : "";
                  return (
                    <button
                      type="button"
                      className="gv-profile-game-card"
                      key={g.gameKey}
                      onClick={() => onGame(g)}
                    >
                      {img ? (
                        <img
                          className="gv-poster-sm"
                          src={img}
                          alt=""
                          loading="lazy"
                        />
                      ) : (
                        <div className="gv-poster-sm" />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <strong
                          style={{
                            display: "block",
                            fontSize: 13,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {g.title}
                        </strong>
                        <span className="gv-muted" style={{ fontSize: 12 }}>
                          <PlaytimeDisplay
                            totalMinutes={g.playtimeMinutes}
                            recordedMinutes={g.recordedPlaytimeMinutes}
                            focusable={false}
                          /> ·{" "}
                          {g.status === "completed"
                            ? "Đã phá đảo"
                            : g.status === "playing"
                              ? "Gần đây"
                              : g.status === "backlog"
                                ? "Chờ chơi"
                                : g.status === "dropped"
                                  ? "Đã bỏ"
                                  : "Tạm dừng"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="gv-empty">
                <p>Chưa có game nào được chia sẻ.</p>
              </div>
            )
          ) : publicProfileSubTab === "comments" ? (
            <div className="gv-stack">
              {profileCommentsLoading && (
                <p className="gv-muted" role="status">
                  Đang tải bình luận…
                </p>
              )}
              {!profileCommentsLoading && profileComments.items.length === 0 && (
                <div className="gv-empty">
                  <p>Người chơi này chưa có bình luận nào.</p>
                </div>
              )}
              {profileComments.items.length > 0 && (
                <div className="gv-stack" style={{ gap: 10 }}>
                  {profileComments.items.map((c) => (
                    <div
                      key={c.id}
                      className="gv-card"
                      style={{
                        padding: "12px 14px",
                        borderRadius: 12,
                        border: "1px solid rgba(148, 163, 184, 0.14)",
                        background: "rgba(15, 23, 42, 0.55)",
                      }}
                    >
                      <div className="gv-actions" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                        <div className="gv-actions" style={{ gap: 10 }}>
                          <AuthorChip
                            author={{
                              nickname: profile?.nickname || "Người chơi",
                              avatarUrl: profile?.avatarUrl,
                              shopLook: profile?.shopLook,
                            }}
                            avatarSize={28}
                            onOpen={() => profile && onProfile(profile.uid)}
                          />
                          <span className="gv-muted" style={{ fontSize: 12 }}>
                            {c.gameTitle
                              ? `Trong bài viết về ${c.gameTitle}`
                              : "Bình luận"}{" "}
                            ·{" "}
                            {new Date(c.createdAt).toLocaleDateString("vi-VN")}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="gv-button"
                          style={{ padding: "3px 10px", fontSize: 12 }}
                          onClick={() => navigate({ post: c.postId })}
                        >
                          Xem bài viết
                        </button>
                      </div>
                      <p style={{ margin: 0, fontSize: 13.5, color: "#e2e8f0", whiteSpace: "pre-wrap" }}>
                        {c.body}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="gv-empty">
              <p>Người chơi này đang giữ riêng tư thư viện.</p>
            </div>
          )}
              </>
            );
          })()}
        </section>
      ) : route.post ? (
        /* ROUTE: SINGLE POST */
        <section className="gv-stack">
          <div>
            <button
              type="button"
              className="gv-link"
              onClick={() => closeRoute()}
            >
              <ArrowLeft size={15} />
              {backLabelForTab(tab)}
            </button>
          </div>
          <div className="gv-feed-main">
            {singlePostLoading && !singlePost && (
              <p role="status" className="gv-muted">
                Đang tải bài viết…
              </p>
            )}
            {!singlePostLoading && !singlePost && (
              <div className="gv-empty">
                <h3>Không tìm thấy bài viết</h3>
                <p>Bài viết có thể đã bị xóa hoặc bạn không có quyền xem.</p>
              </div>
            )}
            {singlePost && (
              <div className="gv-feed-grid">
                <PostCard
                  key={singlePost.id}
                  post={singlePost}
                  api={api}
                  me={me}
                  onChanged={() => void refreshSinglePost(singlePost.id)}
                  onGame={onGame}
                  onProfile={onProfile}
                  onToast={showToast}
                  expanded
                  webReadOnly={webReadOnly}
                />
              </div>
            )}
          </div>
        </section>
      ) : null}

      <div hidden={hasRoute} style={hasRoute ? { display: "none" } : undefined}>
      {tab === "search" ? (
        <section className="gv-stack">
          <div className="gv-top"><h2>{followingOnly ? "Người chơi bạn đang theo dõi" : playerQuery ? `Người chơi: ${playerQuery}` : "Tìm người chơi để theo dõi"}</h2></div>
          {peopleLoading && <p role="status" className="gv-muted">Đang tìm người chơi…</p>}
          {!peopleLoading && !people.items.length && <p className="gv-empty">Không tìm thấy người chơi phù hợp. Hãy thử biệt danh khác.</p>}
          <div className="gv-stack-sm">{people.items.map((person) => <div key={person.uid} className="gv-player-search-row">
            <div className="gv-player-search-identity">
              <AuthorChip
                author={person}
                avatarSize={40}
                onOpen={() => onProfile(person.uid)}
              />
              <span className="gv-muted">
                {person.bio || "Thành viên GameVault"}
              </span>
            </div>
            {followControl(person, (next) => setPeople((current) => ({ ...current, items: current.items.map((p) => p.uid === next.uid ? next : p) })))}
          </div>)}</div>
          {people.hasMore && <button disabled={peopleLoading} onClick={() => void loadPeople(true)}>Xem thêm người chơi</button>}
        </section>
      ) : tab === "feed" ? (
        /* TAB: BẢNG TIN (Kiểu mạng xã hội — chỉ bài đăng của người chơi, review nằm trong từng game) */
        <section className="gv-stack">
          {postQuery && <div className="gv-top"><h2>Bài viết về {postQuery}</h2>
            <button type="button" onClick={() => setPostQuery("")}><X size={14} /> Xóa tìm kiếm</button></div>}
          <div className="gv-fb-composer-bar">
            <div className="gv-actions">
              <Avatar
                name={me?.nickname || "P"}
                url={me?.avatarUrl}
                look={me?.shopLook}
                size={40}
              />
              <button
                type="button"
                className="gv-fb-prompt"
                onClick={() => {
                  if (!me) return void signIn();
                  setComposerKind("thought");
                  setComposer(true);
                }}
              >
                {me
                  ? `${me.nickname} ơi, bạn đang chơi game gì? Chia sẻ khoảnh khắc hoặc cảm nhận...`
                  : webReadOnly
                    ? "Muốn đăng bài, khoe ảnh game hay thảo luận? Mở ứng dụng GameVault trên Windows để đăng bài..."
                    : "Đăng nhập để chia sẻ bài viết, ảnh chụp và thảo luận cùng cộng đồng..."}
              </button>
            </div>
          </div>

          <div className="gv-feed-controls" role="group" aria-label="Bộ lọc bài viết">
            {!webReadOnly && (
              <select
                className="gv-feed-select"
                aria-label="Phạm vi bài viết"
                value={saved ? "saved" : following ? "following" : "latest"}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next === "saved" || next === "following") {
                    if (!me) return void signIn();
                    setSaved(next === "saved");
                    setFollowing(next === "following");
                    return;
                  }
                  setSaved(false);
                  setFollowing(false);
                }}
              >
                <option value="latest">Mới nhất</option>
                <option value="saved">Đã lưu</option>
                <option value="following">Đang theo dõi</option>
              </select>
            )}
            <select
              className="gv-feed-select"
              aria-label="Loại bài viết"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="">Tất cả bài đăng</option>
              <option value="photo">Ảnh game</option>
              <option value="thought">Cảm nhận</option>
              <option value="question">Hỏi đáp</option>
              <option value="completed">Phá đảo</option>
            </select>
            <button
              type="button"
              className="gv-feed-refresh"
              onClick={() => void loadFeed(false, true)}
              disabled={loading}
              aria-label="Làm mới bảng tin"
              title="Làm mới bảng tin"
            >
              <RefreshCw
                size={15}
                className={loading ? "gv-spin" : undefined}
                aria-hidden="true"
              />
            </button>
          </div>

              {composer && me && (
                <PostComposer
                  key={`${composerKind}:${composerSessionKey}`}
                  api={api}
                  game={composerGame}
                  games={games}
                  initialFiles={composerFiles}
                  initialKind={composerKind}
                  initialBody={composerInitialBody}
                  onPosted={(postId) => {
                    setComposer(false);
                    setComposerGame(undefined);
                    setComposerFiles([]);
                    setComposerInitialBody("");
                    tabCache.invalidate("shop:me");
                    showToast("Đã đăng bài lên bảng tin!");
                    void addNewFeedPost(postId);
                  }}
                  onCancel={() => {
                    setComposer(false);
                    setComposerGame(undefined);
                    setComposerFiles([]);
                    setComposerInitialBody("");
                  }}
                />
              )}

          <div className="gv-feed-layout">
            <div className="gv-feed-main">
              {loading && feed.items.length === 0 && (
                <p role="status" className="gv-muted">
                  Đang tải bài viết…
                </p>
              )}

              {!loading && feed.items.length === 0 && (
                <div className="gv-empty">
                  <h3>
                    {postQuery ? "Không tìm thấy bài viết phù hợp" : following ? "Chưa có bài viết từ người bạn theo dõi" : saved ? "Chưa có bài viết đã lưu" : "Chưa có bài viết nào"}
                  </h3>
                  <p>
                    {following ? "Tìm người chơi ở thanh trên rồi nhấn Theo dõi để xem bài mới của họ tại đây." : postQuery ? "Hãy thử tên game khác hoặc xóa tìm kiếm." : "Hãy chọn một game từ thư viện hoặc Top game để chia sẻ khoảnh khắc, cảm nhận đầu tiên!"}
                  </p>
                  <div className="gv-actions">
                    {me && (
                      <button
                        type="button"
                        className="gv-primary"
                        onClick={() => setComposer(true)}
                      >
                        <Plus size={15} /> Đăng bài đầu tiên
                      </button>
                    )}
                    <button type="button" onClick={() => switchTab("discover")}>
                      Khám phá Top game
                    </button>
                  </div>
                </div>
              )}

              <div className="gv-feed-grid">
                {feed.items.map((p) => (
                  <PostCard
                    key={p.id}
                    post={p}
                    api={api}
                    me={me}
                    onChanged={() => void refreshPost(p.id)}
                    onGame={onGame}
                    onProfile={onProfile}
                    onToast={showToast}
                    webReadOnly={webReadOnly}
                  />
                ))}
              </div>

              {feed.hasMore && (
                <button
                  type="button"
                  className="gv-pager"
                  disabled={loading}
                  onClick={() => void loadFeed(true)}
                >
                  {loading ? "Đang tải thêm…" : "Xem thêm bài viết"}
                </button>
              )}
            </div>

            {(() => {
              const activeSteamTop =
                steamTopMode === "offline" ? steamTopOffline : steamTopOnline;
              const maxSteamTop = activeSteamTop.length;
              const visibleSteamTop = activeSteamTop.slice(0, steamTopLimit);
              const canExpandSteamTop = steamTopLimit < maxSteamTop;
              const canCollapseSteamTop = steamTopLimit > STEAM_TOP_SIDEBAR_MIN;
              const showSidebarRecent =
                nowPlayingGroups.length === 0 &&
                recentPlayingGroups.length > 0;
              const sidebarGroups = showSidebarRecent
                ? recentPlayingGroups
                : nowPlayingGroups;
              const maxSidebarPlayers = sidebarGroups.length;
              const canExpandPlayers =
                nowPlayingSidebarLimit < maxSidebarPlayers;
              const canCollapsePlayers =
                nowPlayingSidebarLimit > NOW_PLAYING_SIDEBAR_MIN;
              return (
                <aside
                  ref={fitFeedSidebar}
                  className="gv-feed-sidebar"
                  aria-label="Hoạt động trực tiếp và Top game Steam"
                >
                  {(() => {
                    const sidebarItems: Array<{
                      group: NowPlayingGameGroup | RecentPlayingGameGroup;
                      mode: "live" | "recent";
                    }> = showSidebarRecent
                      ? recentPlayingGroups.map((group) => ({
                          group,
                          mode: "recent" as const,
                        }))
                      : nowPlayingGroups.map((group) => ({
                          group,
                          mode: "live" as const,
                        }));
                    const visibleSidebarItems = sidebarItems.slice(
                      0,
                      nowPlayingSidebarLimit,
                    );

                    return (
                      <div className="gv-now-playing-card">
                        <div className="gv-now-playing-header">
                          <div>
                            <h3 className="gv-now-playing-title">
                              {showSidebarRecent ? (
                                <>
                                  <Clock size={14} className="gv-text-cyan" /> Chơi gần đây
                                </>
                              ) : (
                                <>
                                  <span className="gv-live-dot" /> Đang chơi
                                </>
                              )}
                            </h3>
                            <p className="gv-now-playing-sub">
                              {nowPlaying.totalPlayers > 0
                                ? `${nowPlaying.totalPlayers} người · ${nowPlaying.totalGames} game`
                                : showSidebarRecent
                                  ? `Trong 24 giờ qua · ${recentPlayingGroups.length} game`
                                  : "Trực tiếp từ GameVault"}
                            </p>
                          </div>
                          <div className="gv-now-playing-header-actions">
                            <button
                              type="button"
                              className="gv-now-playing-all"
                              onClick={() => switchTab("now-playing")}
                            >
                              Xem tất cả
                            </button>
                          </div>
                        </div>

                        {sidebarItems.length === 0 ? (
                          <p className="gv-now-playing-empty">
                            Chưa có ai đang chơi game. Mở game trong GameVault để hiện tại đây.
                          </p>
                        ) : (
                          <div className="gv-now-playing-list">
                            {visibleSidebarItems.map(({ group, mode }) => {
                              const art = resolveNowPlayingArtwork(group, api.publicBase);
                              const liveGroup =
                                mode === "live" ? (group as NowPlayingGameGroup) : null;
                              const playMode = liveGroup
                                ? liveGroup.playMode ??
                                  resolveNowPlayingPlayMode({
                                    gameKey: liveGroup.gameKey,
                                    title: liveGroup.title,
                                    steamId: liveGroup.steamId,
                                    classification: liveGroup.classification,
                                  })
                                : null;
                              const otherPlayers = liveGroup
                                ? liveGroup.players.filter((p) => playerIdentityKey(p) !== me?.uid)
                                : [];
                              const sidebarActionType =
                                playMode === "online" ? "invite" : "stream_request";
                              const sidebarActionKey = liveGroup
                                ? `${sidebarActionType}:${liveGroup.gameKey}:${otherPlayers.map((p) => playerIdentityKey(p)).join(",")}`
                                : "";
                              const sidebarBusy =
                                Boolean(sidebarActionKey) &&
                                sendingActivityKey === sidebarActionKey;
                              const sidebarInviteSending =
                                inviteChooserSending &&
                                Boolean(liveGroup) &&
                                inviteChooser?.gameKey.toLowerCase() ===
                                  liveGroup?.gameKey.toLowerCase();
                              return (
                                <div className="gv-now-playing-game" key={`${mode}-${group.gameKey}`}>
                                  <button
                                    type="button"
                                    className="gv-now-playing-game-head"
                                    onClick={() =>
                                      onGame({
                                        gameKey: group.gameKey,
                                        title: group.title,
                                        steamId: group.steamId,
                                        coverUrl: group.coverUrl,
                                      })
                                    }
                                  >
                                    {art.backdropUrl ? (
                                      <img
                                        src={art.backdropUrl}
                                        alt=""
                                        aria-hidden="true"
                                        className={`gv-now-playing-game-backdrop ${art.blurBackdrop ? "is-blur" : ""}`}
                                        loading="lazy"
                                        onError={(e) => {
                                          const img = e.currentTarget;
                                          if (
                                            art.posterUrl &&
                                            img.src !== art.posterUrl &&
                                            !img.dataset.posterFallback
                                          ) {
                                            img.dataset.posterFallback = "1";
                                            img.classList.add("is-blur");
                                            img.src = art.posterUrl;
                                            return;
                                          }
                                          img.style.display = "none";
                                        }}
                                      />
                                    ) : (
                                      <div className="gv-now-playing-game-fallback" aria-hidden="true" />
                                    )}
                                    <div className="gv-now-playing-game-scrim" aria-hidden="true" />
                                    {mode === "live" && playMode && (
                                      <span
                                        className={`gv-mode-tag gv-now-playing-sidebar-mode ${
                                          playMode === "online" ? "is-online" : "is-offline"
                                        }`}
                                      >
                                        <span className="gv-mode-dot" />
                                        {playMode === "online" ? "Online" : "Offline"}
                                      </span>
                                    )}
                                    <span
                                      className={`gv-now-playing-count ${
                                        mode === "recent" ? "is-recent" : ""
                                      }`}
                                    >
                                      {mode === "live" ? (
                                        <span className="gv-live-dot" />
                                      ) : (
                                        <Clock size={11} />
                                      )}
                                      {group.players.length}
                                    </span>
                                    <div className="gv-now-playing-game-lockup">
                                      {art.cardPosterUrl ? (
                                        <img
                                          src={art.cardPosterUrl}
                                          alt=""
                                          className="gv-now-playing-thumb"
                                          loading="lazy"
                                          onError={(e) => {
                                            e.currentTarget.style.display = "none";
                                          }}
                                        />
                                      ) : !art.backdropUrl ? (
                                        <div className="gv-now-playing-thumb-fallback" aria-hidden="true">
                                          <Gamepad2 size={18} />
                                        </div>
                                      ) : null}
                                      <span className="gv-now-playing-game-title">{group.title}</span>
                                    </div>
                                  </button>
                                  <div className="gv-now-playing-players">
                                    {group.players.slice(0, 4).map((p) => {
                                      const timestamp =
                                        "endedAt" in p && typeof p.endedAt === "string"
                                          ? p.endedAt
                                          : p.startedAt;
                                      return (
                                        <button
                                          key={playerIdentityKey(p)}
                                          type="button"
                                          className="gv-now-playing-player-chip"
                                          onClick={() => onProfile(p.uid)}
                                          title={`${p.nickname} · ${formatRelativeTime(timestamp)}`}
                                        >
                                          <Avatar
                                            name={p.nickname}
                                            url={p.avatarUrl}
                                            look={p.shopLook}
                                            size={20}
                                          />
                                          <span className="gv-now-playing-player-name">
                                            <ShopName itemId={p.shopLook?.name}>{p.nickname}</ShopName>
                                          </span>
                                        </button>
                                      );
                                    })}
                                    {group.players.length > 4 && (
                                      <button
                                        type="button"
                                        className="gv-now-playing-more"
                                        onClick={() => switchTab("now-playing")}
                                      >
                                        +{group.players.length - 4}
                                      </button>
                                    )}
                                  </div>
                                  {mode === "live" && liveGroup && (otherPlayers.length === 0 || playMode === "online" || STREAM_REQUESTS_ENABLED) && (
                                    <div className="gv-now-playing-sidebar-footer">
                                      {otherPlayers.length > 0 ? (
                                        <button
                                          type="button"
                                          disabled={playMode === "online" ? sidebarInviteSending : sidebarBusy}
                            aria-busy={playMode === "online" ? sidebarInviteSending : sidebarBusy}
                            aria-haspopup={playMode === "online" ? "dialog" : undefined}
                                          className={`gv-now-playing-action-btn is-compact ${
                                            playMode === "online" ? "is-invite" : "is-stream"
                                          }`}
                                          onClick={() =>
                                            playMode === "online"
                                              ? openNowPlayingInviteChooser(liveGroup.gameKey, liveGroup.title)
                                              : handleNowPlayingActionClick({
                                                  type: sidebarActionType,
                                                  gameKey: liveGroup.gameKey,
                                                  title: liveGroup.title,
                                                  targetUids: otherPlayers.map((p) => p.uid).filter(Boolean),
                                                })
                                          }
                                        >
                                          {playMode === "online" ? (
                                            <Send size={12} />
                                          ) : (
                                            <Tv size={12} />
                                          )}
                                          <span>
                                            {playMode === "online"
                                              ? sidebarInviteSending
                                                ? "Đang gửi..."
                                                : "Mời chơi"
                                              : sidebarBusy
                                                ? "Đang gửi..."
                                                : "Yêu cầu stream"}
                                          </span>
                                        </button>
                                      ) : (
                                        <span className="gv-now-playing-self-note">
                                          Bạn đang chơi
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {sidebarItems.length > 0 && (
                          <div
                            className={`gv-now-playing-footer${canCollapsePlayers ? " is-sticky" : ""}`}
                          >
                            {canExpandPlayers && (
                              <button
                                type="button"
                                className="gv-now-playing-more-btn"
                                onClick={() =>
                                  setNowPlayingSidebarLimit(maxSidebarPlayers)
                                }
                              >
                                Xem thêm game (+
                                {maxSidebarPlayers - nowPlayingSidebarLimit})
                              </button>
                            )}
                            {canCollapsePlayers && (
                              <button
                                type="button"
                                className="gv-now-playing-collapse-btn"
                                onClick={() =>
                                  setNowPlayingSidebarLimit(
                                    NOW_PLAYING_SIDEBAR_MIN,
                                  )
                                }
                              >
                                Thu gọn
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="gv-steam-top-card">
                    <div className="gv-steam-top-header">
                      <div>
                        <h3 className="gv-steam-top-title">
                          <Gamepad2 size={16} /> Top Game Steam
                        </h3>
                        <p className="gv-steam-top-sub">
                          Đang chơi nhiều nhất trên Steam
                        </p>
                      </div>
                      <button
                        type="button"
                        className="gv-steam-top-refresh"
                        title="Làm mới bảng xếp hạng Steam"
                        disabled={steamTopLoading}
                        onClick={() => void loadSteamTop(true)}
                      >
                        <RefreshCw size={13} />
                      </button>
                    </div>

                    <div className="gv-steam-top-tabs" role="tablist" aria-label="Chế độ chơi Top Steam">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={steamTopMode === "offline"}
                        className={`gv-steam-top-tab ${steamTopMode === "offline" ? "is-active" : ""}`}
                        onClick={() => {
                          setSteamTopMode("offline");
                          setSteamTopLimit(STEAM_TOP_SIDEBAR_MIN);
                        }}
                      >
                        <WifiOff size={13} />
                        Offline
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={steamTopMode === "online"}
                        className={`gv-steam-top-tab ${steamTopMode === "online" ? "is-active" : ""}`}
                        onClick={() => {
                          setSteamTopMode("online");
                          setSteamTopLimit(STEAM_TOP_SIDEBAR_MIN);
                        }}
                      >
                        <Wifi size={13} />
                        Online
                      </button>
                    </div>

                    {steamTopLoading && activeSteamTop.length === 0 ? (
                      <div className="gv-steam-top-list">
                        {Array.from({ length: 6 }).map((_, idx) => (
                          <div key={idx} className="gv-steam-top-skeleton" />
                        ))}
                      </div>
                    ) : steamTopError && activeSteamTop.length === 0 ? (
                      <div className="gv-stack">
                        <p className="gv-muted">Không tải được bảng xếp hạng Steam.</p>
                        <button
                          type="button"
                          onClick={() => void loadSteamTop(true)}
                        >
                          Thử lại
                        </button>
                      </div>
                    ) : activeSteamTop.length === 0 ? (
                      <p className="gv-muted">
                        Chưa có dữ liệu game {steamTopMode === "offline" ? "Offline" : "Online"}.
                      </p>
                    ) : (
                      <div className="gv-steam-top-list">
                        {visibleSteamTop.map((g) => (
                          <button
                            type="button"
                            key={g.steamId}
                            className="gv-steam-top-item"
                            title={`${g.title} — ${g.currentPlayers.toLocaleString()} người đang chơi`}
                            onClick={() =>
                              onGame({
                                gameKey: g.gameKey,
                                title: g.title,
                                steamId: g.steamId,
                                coverUrl: null,
                              })
                            }
                          >
                            <span className={`gv-steam-top-rank ${g.rank <= 3 ? `top-${g.rank}` : ""}`}>
                              #{g.rank}
                            </span>
                            {g.coverUrl ? (
                              <img
                                src={g.coverUrl}
                                alt=""
                                className="gv-steam-top-thumb"
                                loading="lazy"
                              />
                            ) : (
                              <div className="gv-steam-top-thumb" />
                            )}
                            <span className="gv-steam-top-name">{g.title}</span>
                            <span className="gv-steam-top-players">
                              <span className="gv-steam-top-dot" />
                              {g.currentPlayers >= 1000
                                ? `${(g.currentPlayers / 1000).toFixed(1)}K`
                                : g.currentPlayers}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {(canExpandSteamTop || canCollapseSteamTop) && (
                      <div
                        className={`gv-steam-top-footer${canCollapseSteamTop ? " is-sticky" : ""}`}
                      >
                        {canExpandSteamTop && (
                          <button
                            type="button"
                            className="gv-steam-top-more"
                            onClick={() => setSteamTopLimit(maxSteamTop)}
                          >
                            Xem thêm game (+{maxSteamTop - steamTopLimit})
                          </button>
                        )}
                        {canCollapseSteamTop && (
                          <button
                            type="button"
                            className="gv-steam-top-collapse"
                            onClick={() =>
                              setSteamTopLimit(STEAM_TOP_SIDEBAR_MIN)
                            }
                          >
                            Thu gọn
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </aside>
              );
            })()}
          </div>
        </section>
      ) : tab === "now-playing" ? (
        /* TAB: ĐANG CHƠI TRỰC TIẾP */
        <section className="gv-stack">
          <div className="gv-top">
            <div>
              <h2 className="gv-actions" style={{ gap: 10 }}>
                <span className="gv-live-dot" />
                Đang chơi trong cộng đồng
              </h2>
              <p className="gv-muted">
                {nowPlaying.totalPlayers > 0
                  ? `${nowPlaying.totalPlayers} người chơi đang mở ${nowPlaying.totalGames} game (cập nhật thời gian thực).`
                  : recentPlayingGroups.length > 0
                    ? `Hiện chưa có ai đang mở game — hiển thị ${recentPlayingGroups.length} game được chơi trong 24 giờ qua.`
                    : "Theo dõi mọi người trong cộng đồng đang mở game gì ngay lúc này."}
              </p>
            </div>
            <div className="gv-now-playing-head-actions">
              {nowPlaying.totalPlayers > 0 && (
                <div className="gv-now-playing-summary" aria-label="Thống kê trực tiếp">
                  <span className="gv-pill gv-pill-emerald">
                    <span className="gv-live-dot" />
                    {nowPlaying.totalPlayers} người chơi
                  </span>
                  <span className="gv-pill gv-pill-cyan">
                    <Gamepad2 size={13} />
                    {nowPlaying.totalGames} game
                  </span>
                </div>
              )}
              {!webReadOnly && (
                <button
                  type="button"
                  className="gv-primary"
                  onClick={() => openProactiveInviteModal(null)}
                  title="Chọn game và mời bạn bè qua tin nhắn"
                >
                  <Send size={15} />
                  Mời chơi
                </button>
              )}
              {DISCORD_ENABLED && (me?.discordInviteUrl ?? discordInviteUrl) &&
                (webReadOnly || !me || me.discordLinked) && (
                  <button
                    type="button"
                    onClick={() =>
                      void openExternalUrl(
                        (me?.discordInviteUrl ?? discordInviteUrl)!,
                      )
                    }
                    title="Mở nhóm Discord GameVault"
                  >
                    <ExternalLink size={15} />
                    Nhóm Discord
                  </button>
                )}
              <button
                type="button"
                disabled={nowPlayingLoading}
                onClick={() => void loadNowPlaying()}
              >
                <RefreshCw size={15} className={nowPlayingLoading ? "gv-spin" : undefined} />
                Làm mới
              </button>
            </div>
          </div>

          {DISCORD_ENABLED && !webReadOnly && me && !me.discordLinked && (
            <div
              className="gv-card-subtle"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "10px 14px",
              }}
            >
              <span className="gv-muted" style={{ fontSize: 13 }}>
                Liên kết Discord để nhận <code>@mention</code> khi có người mời chơi hoặc yêu cầu stream.
              </span>
              <div className="gv-actions" style={{ gap: 8 }}>
                {(me.discordInviteUrl ?? discordInviteUrl) && (
                  <button
                    type="button"
                    onClick={() =>
                      void openExternalUrl(
                        (me.discordInviteUrl ?? discordInviteUrl)!,
                      )
                    }
                  >
                    <ExternalLink size={14} />
                    Vào nhóm Discord
                  </button>
                )}
                <button
                  type="button"
                  className="gv-primary"
                  onClick={() =>
                    setDiscordModal({ open: true, reason: "manual" })
                  }
                >
                  <Link2 size={14} />
                  Liên kết Discord
                </button>
              </div>
            </div>
          )}

          <div className="gv-topgames-toolbar">
            <div className="gv-topgames-search">
              <Search size={15} className="gv-topgames-search-icon" />
              <input
                maxLength={80}
                value={nowPlayingQuery}
                onChange={(e) => setNowPlayingQuery(e.target.value)}
                placeholder="Lọc theo tên game hoặc người chơi..."
                aria-label="Lọc theo tên game hoặc người chơi đang chơi"
              />
              {nowPlayingQuery && (
                <button
                  type="button"
                  className="gv-topgames-clear"
                  aria-label="Xóa bộ lọc"
                  onClick={() => setNowPlayingQuery("")}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {(() => {
            const q = nowPlayingQuery.trim().toLowerCase();
            const filterGroups = <
              T extends { title: string; players: Array<{ nickname: string }> },
            >(
              list: T[],
            ): T[] => {
              if (!q) return list;
              return list
                .map((group) => {
                  if (group.title.toLowerCase().includes(q)) return group;
                  const matchedPlayers = group.players.filter((p) =>
                    p.nickname.toLowerCase().includes(q),
                  );
                  return matchedPlayers.length
                    ? { ...group, players: matchedPlayers }
                    : null;
                })
                .filter((group): group is T => group !== null);
            };

            const filteredLiveGroups = filterGroups(nowPlayingGroups);
            const filteredRecentGroups = filterGroups(recentPlayingGroups);

            if (
              nowPlayingLoading &&
              !nowPlayingLoaded &&
              filteredLiveGroups.length === 0 &&
              filteredRecentGroups.length === 0
            ) {
              return (
                <div className="gv-stack">
                  <p className="gv-muted" role="status">
                    Đang tải danh sách game đang chơi…
                  </p>
                  <div className="gv-now-playing-grid" aria-hidden="true">
                    {[0, 1, 2].map((idx) => (
                      <div key={idx} className="gv-now-playing-skeleton-card">
                        <div className="gv-now-playing-skeleton-hero" />
                        <div className="gv-now-playing-skeleton-body">
                          <div className="gv-now-playing-skeleton-row" />
                          <div className="gv-now-playing-skeleton-row" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            }

            if (filteredLiveGroups.length === 0 && filteredRecentGroups.length === 0) {
              return (
                <div className="gv-now-playing-empty-state">
                  <div className="gv-now-playing-empty-icon">
                    <Gamepad2 size={24} className="gv-text-cyan" />
                  </div>
                  <p>
                    {q
                      ? `Không thấy game hoặc người chơi nào khớp "${nowPlayingQuery.trim()}".`
                      : "Hiện chưa có ai đang chơi game. Hãy mở một game trong GameVault để xuất hiện tại đây!"}
                  </p>
                  {!webReadOnly && (
                    <button
                      type="button"
                      className="gv-primary"
                      onClick={() => openProactiveInviteModal(null)}
                    >
                      <Send size={15} />
                      Mời bạn chơi game
                    </button>
                  )}
                </div>
              );
            }

            const renderNowPlayingCard = (
              group: NowPlayingGameGroup | RecentPlayingGameGroup,
              mode: "live" | "recent",
            ) => {
              const art = resolveNowPlayingArtwork(group, api.publicBase);
              const recentBadgeTime =
                mode === "recent" && "lastPlayedAt" in group
                  ? formatRelativeTime(group.lastPlayedAt) || "Vừa chơi"
                  : "";
              const liveGroup =
                mode === "live" ? (group as NowPlayingGameGroup) : null;
              const playMode = liveGroup
                ? liveGroup.playMode ??
                  resolveNowPlayingPlayMode({
                    gameKey: liveGroup.gameKey,
                    title: liveGroup.title,
                    steamId: liveGroup.steamId,
                    classification: liveGroup.classification,
                  })
                : null;
              const otherPlayers = liveGroup
                ? liveGroup.players.filter((p) => playerIdentityKey(p) !== me?.uid)
                : [];
              const cardActionType =
                playMode === "online" ? "invite" : "stream_request";
              const cardActionKey = liveGroup
                ? `${cardActionType}:${liveGroup.gameKey}:${otherPlayers.map((p) => playerIdentityKey(p)).join(",")}`
                : "";
              const cardBusy =
                Boolean(cardActionKey) && sendingActivityKey === cardActionKey;
              const cardInviteSending =
                inviteChooserSending &&
                Boolean(liveGroup) &&
                inviteChooser?.gameKey.toLowerCase() ===
                  liveGroup?.gameKey.toLowerCase();
              return (
                <article
                  className="gv-now-playing-group-card"
                  key={`${mode}-${group.gameKey}`}
                >
                  <button
                    type="button"
                    className="gv-now-playing-hero"
                    onClick={() =>
                      onGame({
                        gameKey: group.gameKey,
                        title: group.title,
                        steamId: group.steamId,
                        coverUrl: group.coverUrl,
                      })
                    }
                  >
                    {art.backdropUrl ? (
                      <img
                        src={art.backdropUrl}
                        alt=""
                        aria-hidden="true"
                        className={`gv-now-playing-hero-bg ${art.blurBackdrop ? "is-blur" : ""}`}
                        loading="lazy"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (
                            art.posterUrl &&
                            img.src !== art.posterUrl &&
                            !img.dataset.posterFallback
                          ) {
                            img.dataset.posterFallback = "1";
                            img.classList.add("is-blur");
                            img.src = art.posterUrl;
                            return;
                          }
                          img.style.display = "none";
                        }}
                      />
                    ) : (
                      <div className="gv-now-playing-hero-fallback" aria-hidden="true">
                        <Gamepad2 size={36} />
                      </div>
                    )}
                    <div className="gv-now-playing-hero-scrim" aria-hidden="true" />
                    {mode === "live" && playMode && (
                      <span
                        className={`gv-mode-tag gv-now-playing-hero-mode ${
                          playMode === "online" ? "is-online" : "is-offline"
                        }`}
                      >
                        <span className="gv-mode-dot" />
                        {playMode === "online" ? "Online" : "Offline"}
                      </span>
                    )}
                    <span
                      className={`gv-now-playing-hero-live ${
                        mode === "recent" ? "is-recent" : ""
                      }`}
                    >
                      {mode === "live" ? (
                        <>
                          <span className="gv-live-dot" />
                          {group.players.length} đang chơi
                        </>
                      ) : (
                        <>
                          <Clock size={12} />
                          {recentBadgeTime}
                        </>
                      )}
                    </span>
                    <div className="gv-now-playing-hero-content">
                      {art.cardPosterUrl && (
                        <img
                          src={art.cardPosterUrl}
                          alt=""
                          className="gv-now-playing-hero-poster"
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                        />
                      )}
                      <div className="gv-now-playing-hero-meta">
                        <h3>{group.title}</h3>
                        <span className="gv-now-playing-hero-cta">
                          Xem trang game
                          <ChevronRight size={14} />
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="gv-now-playing-card-body">
                    {mode === "live" && liveGroup && (otherPlayers.length === 0 || playMode === "online" || STREAM_REQUESTS_ENABLED) && (
                      <div className="gv-now-playing-card-actions">
                        {otherPlayers.length > 0 ? (
                          <button
                            type="button"
                            disabled={playMode === "online" ? cardInviteSending : cardBusy}
                            aria-busy={playMode === "online" ? cardInviteSending : cardBusy}
                            aria-haspopup={playMode === "online" ? "dialog" : undefined}
                            className={`gv-now-playing-action-btn ${
                              playMode === "online" ? "is-invite" : "is-stream"
                            }`}
                            onClick={() =>
                              playMode === "online"
                                ? openNowPlayingInviteChooser(liveGroup.gameKey, liveGroup.title)
                                : handleNowPlayingActionClick({
                                    type: cardActionType,
                                    gameKey: liveGroup.gameKey,
                                    title: liveGroup.title,
                                    targetUids: otherPlayers.map((p) => p.uid).filter(Boolean),
                                  })
                            }
                          >
                            {playMode === "online" ? (
                              <Send size={14} />
                            ) : (
                              <Tv size={14} />
                            )}
                            <span>
                              {playMode === "online"
                                ? cardInviteSending
                                  ? "Đang gửi..."
                                  : "Mời chơi"
                                : cardBusy
                                  ? "Đang gửi..."
                                  : otherPlayers.length > 1
                                    ? `Yêu cầu stream (${otherPlayers.length})`
                                    : "Yêu cầu stream"}
                            </span>
                          </button>
                        ) : (
                          <div className="gv-actions" style={{ gap: 8, width: "100%", justifyContent: "space-between" }}>
                            <span className="gv-now-playing-self-note">
                              Bạn đang chơi
                            </span>
                            {!webReadOnly && (
                              <button
                                type="button"
                                className="gv-now-playing-action-btn is-invite"
                                style={{ width: "auto", padding: "6px 12px" }}
                                onClick={() =>
                                  openProactiveInviteModal({
                                    gameKey: liveGroup.gameKey,
                                    title: liveGroup.title,
                                    steamId: liveGroup.steamId ?? null,
                                    coverUrl:
                                      art.posterUrl || liveGroup.coverUrl || null,
                                    bannerUrl:
                                      art.bannerUrl || liveGroup.bannerUrl || null,
                                  })
                                }
                              >
                                <Send size={13} />
                                <span>Mời thêm bạn</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    <div
                      className={`gv-now-playing-group-players ${
                        group.players.length > 4 ? "is-scrollable" : ""
                      }`}
                    >
                      {group.players.map((p) => {
                        const isRecentPlayer =
                          "endedAt" in p && typeof p.endedAt === "string";
                        const relativeTime = formatRelativeTime(
                          isRecentPlayer ? (p.endedAt as string) : p.startedAt,
                        );
                        const canIndividualAct =
                          (playMode === "online" || STREAM_REQUESTS_ENABLED) &&
                          mode === "live" &&
                          otherPlayers.length > 1 &&
                          Boolean(p.uid) &&
                          p.uid !== me?.uid;
                        const rowActionKey =
                          canIndividualAct && liveGroup
                            ? `${cardActionType}:${liveGroup.gameKey}:${playerIdentityKey(p)}`
                            : "";
                        const rowBusy =
                          Boolean(rowActionKey) &&
                          sendingActivityKey === rowActionKey;
                        return (
                          <div key={playerIdentityKey(p)} className="gv-now-playing-player-row">
                            <button
                              type="button"
                              className="gv-now-playing-player-main"
                              onClick={() => onProfile(p.uid)}
                              title={
                                isRecentPlayer
                                  ? `Chơi gần đây · ${relativeTime || "Vừa chơi"}`
                                  : relativeTime
                                    ? `Bắt đầu ${relativeTime}`
                                    : "Đang chơi"
                              }
                            >
                              <div className="gv-now-playing-avatar-wrap">
                                <Avatar
                                  name={p.nickname}
                                  url={p.avatarUrl}
                                  look={p.shopLook}
                                  size={36}
                                />
                                {mode === "live" && (
                                  <span className="gv-now-playing-avatar-dot" aria-hidden="true" />
                                )}
                              </div>
                              <div className="gv-now-playing-player-info">
                                <strong>
                                  <ShopName itemId={p.shopLook?.name}>{p.nickname}</ShopName>
                                </strong>
                              </div>
                              <span className="gv-now-playing-since">
                                <Clock size={12} />
                                {relativeTime || (mode === "live" ? "Đang chơi" : "Vừa chơi")}
                              </span>
                              {!canIndividualAct && (
                                <ChevronRight
                                  size={14}
                                  className="gv-now-playing-row-arrow"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                            {!webReadOnly && me && p.uid && p.uid !== me.uid && (
                              <button type="button" className="gv-now-playing-row-action" title={`Nhắn tin cho ${p.nickname}`}
                                onClick={() => openChat(p)}><ChatIcon size={16} /></button>
                            )}
                            {canIndividualAct && liveGroup && (
                              <button
                                type="button"
                                disabled={rowBusy}
                                className={`gv-now-playing-row-action ${
                                  playMode === "online" ? "is-invite" : "is-stream"
                                }`}
                                title={
                                  playMode === "online"
                                    ? `Mời ${p.nickname} chơi`
                                    : `Yêu cầu ${p.nickname} stream`
                                }
                                aria-label={
                                  playMode === "online"
                                    ? `Mời chơi ${p.nickname}`
                                    : `Yêu cầu stream ${p.nickname}`
                                }
                                onClick={() =>
                                  handleNowPlayingActionClick({
                                    type: cardActionType,
                                    gameKey: liveGroup.gameKey,
                                    title: liveGroup.title,
                                    targetUids: [p.uid],
                                  })
                                }
                              >
                                {playMode === "online" ? (
                                  <Send size={12} />
                                ) : (
                                  <Tv size={12} />
                                )}
                                <span>
                                  {rowBusy
                                    ? "..."
                                    : playMode === "online"
                                      ? "Mời chơi"
                                      : "Yêu cầu stream"}
                                </span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            };

            return (
              <div className="gv-stack">
                {filteredLiveGroups.length > 0 ? (
                  <div className="gv-now-playing-grid">
                    {filteredLiveGroups.map((group) =>
                      renderNowPlayingCard(group, "live"),
                    )}
                  </div>
                ) : (
                  <div className="gv-now-playing-fallback-banner" role="status">
                    <Clock size={15} />
                    <span>
                      Hiện chưa có ai đang mở game · Đang hiển thị các game chơi trong 24 giờ qua
                    </span>
                  </div>
                )}

                {filteredRecentGroups.length > 0 && (
                  <>
                    {filteredLiveGroups.length > 0 && (
                      <div className="gv-now-playing-section-head">
                        <h3>
                          <Clock size={15} />
                          Chơi gần đây (24 giờ qua)
                        </h3>
                        <span>{filteredRecentGroups.length} game</span>
                      </div>
                    )}
                    <div className="gv-now-playing-grid">
                      {filteredRecentGroups.map((group) =>
                        renderNowPlayingCard(group, "recent"),
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })()}
        </section>
      ) : tab === "players" ? (
        /* TAB: TOP NGƯỜI CHƠI */
        <PlayerBoard
          api={api}
          myUid={me?.uid}
          onProfile={onProfile}
          onGame={onGame}
          onShareLibrary={() => switchTab("profile")}
          cache={tabCache}
        />
      ) : tab === "discover" ? (
        /* TAB: TOP GAME */
        <section className="gv-stack">
          <div className="gv-top">
            <div>
              <h2>Top game cộng đồng</h2>
              <p className="gv-muted">
                Chọn bất kỳ game nào để xem điểm số, đánh giá từ người chơi, thông tin Steam và hiệu năng FPS.
              </p>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadRankings(false, true)}
            >
              <RefreshCw size={15} />
              Làm mới
            </button>
          </div>

          {DISCORD_ENABLED && !webReadOnly && me && !me.discordLinked && (
            <div
              className="gv-card-subtle"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "10px 14px",
              }}
            >
              <span className="gv-muted" style={{ fontSize: 13 }}>
                Liên kết Discord để nhận <code>@mention</code> khi có người mời chơi hoặc yêu cầu stream.
              </span>
              <div className="gv-actions" style={{ gap: 8 }}>
                {(me.discordInviteUrl ?? discordInviteUrl) && (
                  <button
                    type="button"
                    onClick={() =>
                      void openExternalUrl(
                        (me.discordInviteUrl ?? discordInviteUrl)!,
                      )
                    }
                  >
                    <ExternalLink size={14} />
                    Vào nhóm Discord
                  </button>
                )}
                <button
                  type="button"
                  className="gv-primary"
                  onClick={() =>
                    setDiscordModal({ open: true, reason: "manual" })
                  }
                >
                  <Link2 size={14} />
                  Liên kết Discord
                </button>
              </div>
            </div>
          )}

          <div className="gv-topgames-toolbar">
            <form
              className="gv-topgames-search"
              onSubmit={(e) => {
                e.preventDefault();
                setGameQuery(query.trim());
              }}
            >
              <Search size={15} className="gv-topgames-search-icon" />
              <input
                maxLength={80}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm tên game trong cộng đồng..."
                aria-label="Tìm tên game trong cộng đồng"
              />
              {gameQuery && (
                <button
                  type="button"
                  className="gv-topgames-clear"
                  aria-label="Xóa từ khóa tìm kiếm"
                  onClick={() => {
                    setQuery("");
                    setGameQuery("");
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </form>

            <div className="gv-topgames-filters">
              <div className="gv-filter-group">
                <span className="gv-filter-label">Sắp xếp theo</span>
                <div className="gv-chip-row">
                  {(
                    [
                      ["hours", "Giờ app ghi nhận", Clock],
                      ["score", "Điểm đánh giá cao", Star],
                      ["completed", "Nhiều người phá đảo", Trophy],
                      ["players", "Nhiều người chơi", Users],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <button
                      type="button"
                      key={id}
                      className={`gv-chip ${sort === id ? "active" : ""}`}
                      aria-pressed={sort === id}
                      onClick={() => setSort(id)}
                    >
                      <Icon size={13} />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gv-filter-group">
                <span className="gv-filter-label">Chế độ chơi</span>
                <div
                  className="gv-segmented"
                  role="group"
                  aria-label="Phân loại chế độ chơi"
                >
                  {(
                    [
                      ["offline", "Offline", WifiOff],
                      ["online", "Online", Wifi],
                      ["all", "Tất cả", null],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <button
                      type="button"
                      key={id}
                      className={`gv-segment ${classification === id ? "is-active" : ""}`}
                      aria-pressed={classification === id}
                      onClick={() => setClassification(id)}
                    >
                      {Icon && <Icon size={13} />}
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {loading && rankings.items.length === 0 && (
            <p className="gv-muted" role="status">
              Đang tải bảng xếp hạng game…
            </p>
          )}

          {rankings.items.length > 0 && (
            <div className="gv-game-list">
              {rankings.items.map((g, index) =>
                renderRankingCard(g, index + 1, !gameQuery && index < 3),
              )}
            </div>
          )}

          {!loading && !error && rankings.items.length === 0 && (
            <div className="gv-empty">
              <Gamepad2 size={20} className="gv-text-cyan" />
              <p>
                {sort === "score"
                  ? "Chưa có game nào được chấm điểm phù hợp bộ lọc."
                  : gameQuery || classification !== "all"
                    ? "Không tìm thấy game phù hợp với bộ lọc hiện tại."
                    : "Chưa có game nào trong danh sách."}
              </p>
            </div>
          )}

          {rankings.hasMore && (
            <button
              type="button"
              className="gv-pager"
              disabled={loading}
              onClick={() => void loadRankings(true)}
            >
              Xem thêm game
            </button>
          )}
        </section>
      ) : tab === "shop" && shopCatalog.length ? (
        <ShopView key={shopUid ?? 'guest'} api={shopApi} user={me ?? (import.meta.env.DEV ? DEV_SHOP_PLAYER : null)} desktop={embedded} items={shopCatalog} cache={import.meta.env.DEV ? undefined : tabCache} onEquip={(look) => {
          setMe((previous) => previous?.uid === me?.uid && previous ? { ...previous, shopLook: look } : previous);
          if (embedded && me) {
            window.dispatchEvent(new CustomEvent("community-profile-changed", { detail: { ...me, shopLook: look } }));
          }
          setFeed((previous) => ({ ...previous, items: previous.items.map((post) => (me?.uid && post.uid === me.uid) ? { ...post, shopLook: look } : post) }));
        }} />
      ) : tab === "profile" ? (
        /* TAB: HỒ SƠ CÁ NHÂN (Discord / Threads / Facebook Profile Style) */
        me ? (
          <section className="gv-stack">
            <div className="gv-profile-hero">
              <div className="gv-profile-banner">
                {bannerFor(me)}
                <div className="gv-profile-banner-fade" />
              </div>

              <div className="gv-profile-body">
                <div className="gv-profile-top-row">
                  <div className="gv-profile-avatar-wrap">
                    <Avatar
                      name={me.nickname}
                      url={me.avatarUrl}
                      look={me.shopLook}
                      size={88}
                    />
                  </div>
                  <div className="gv-actions">
                    <button
                      type="button"
                      className="gv-primary"
                      onClick={() => setEditProfileOpen(true)}
                    >
                      <Pencil size={14} />
                      Chỉnh sửa hồ sơ
                    </button>
                    <button
                      type="button"
                      onClick={() => onProfile(me.uid)}
                      title="Xem dưới góc nhìn người khác"
                    >
                      <ExternalLink size={14} />
                      Xem công khai
                    </button>
                  </div>
                </div>

                {me.suspended && (
                  <p className="gv-error">
                    Tài khoản đang bị hạn chế đăng nội dung.
                  </p>
                )}

                <div className="gv-stack-sm">
                  <div className="gv-actions" style={{ gap: 10 }}>
                    <h2 style={{ fontSize: 24 }}><ShopName itemId={me.shopLook?.name}>{me.nickname}</ShopName></h2>
                  </div>
                  <p style={{ color: "#cbd5e1", fontSize: 14 }}>
                    {me.bio || "Chưa có giới thiệu. Bấm \"Chỉnh sửa hồ sơ\" để thêm mô tả cá nhân hoặc cấu hình PC của bạn."}
                  </p>
                </div>

                <div className="gv-actions">
                  <span className="gv-muted">{me.followersCount ?? 0} người theo dõi</span>
                  <button type="button" className="gv-link" onClick={() => { setFollowingOnly(true); setPlayerQuery(""); switchTab("search"); }}>
                    Đang theo dõi {me.followingCount ?? 0}
                  </button>
                </div>
                <div className="gv-profile-stats-row">
                  <span className="gv-pill gv-pill-emerald">
                    <CheckCircle2 size={13} />
                    {embedded ? games.filter((g) => g.status === "completed").length : me.completedGames ?? 0} đã phá đảo
                  </span>
                  <span className="gv-pill">
                    <Gamepad2 size={13} />
                    {embedded ? games.filter((g) => g.playtimeMinutes > 0 || ["playing", "completed", "paused", "dropped"].includes(g.status)).length : me.playedGames ?? 0} game đã chơi
                  </span>
                  <span className="gv-pill gv-pill-cyan" title="Tổng thời gian tất cả game, kể cả game treo máy">
                    <Clock size={13} />
                    <PlaytimeDisplay
                      totalMinutes={embedded ? games.reduce((s, g) => s + (g.playtimeMinutes || 0), 0) : me.totalMinutes ?? 0}
                      recordedMinutes={embedded
                        ? games.reduce((s, g) => s + playtimeBreakdown(g.playtimeMinutes, g.recordedPlaytimeMinutes).recorded, 0)
                        : me.recordedMinutes}
                    />
                  </span>
                  <span className="gv-pill">
                    <Gamepad2 size={13} />
                    {embedded ? games.length : me.totalGames ?? 0} game trong thư viện
                  </span>
                </div>
              </div>
            </div>

            <div className="gv-chip-row">
              <button
                type="button"
                className={`gv-chip ${profileSubTab === "activity" ? "active" : ""}`}
                onClick={() => setProfileSubTab("activity")}
              >
                Lịch sử hoạt động
              </button>
              <button
                type="button"
                className={`gv-chip ${profileSubTab === "games" ? "active" : ""}`}
                onClick={() => setProfileSubTab("games")}
              >
                Thư viện của tôi ({games.length})
              </button>
            </div>

            {profileSubTab === "activity" ? (
              <ProfileActivity
                key={me.uid}
                api={api}
                me={me}
                onGame={onGame}
                onProfile={onProfile}
                onPost={(post) => navigate({ post })}
                onToast={showToast}
              />
            ) : games.length > 0 ? (
              <div className="gv-profile-games-grid">
                {[...games]
                  .sort((a, b) => (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0))
                  .map((g) => {
                    const img = g.coverUrl
                      ? qualifyCommunityUrl(api.publicBase, g.coverUrl)
                      : "";
                    return (
                      <button
                        type="button"
                        className="gv-profile-game-card"
                        key={g.gameKey}
                        onClick={() => onGame(g)}
                      >
                        {img ? (
                          <img
                            className="gv-poster-sm"
                            src={img}
                            alt=""
                            loading="lazy"
                          />
                        ) : (
                          <div className="gv-poster-sm" />
                        )}
                        <div style={{ minWidth: 0 }}>
                          <strong
                            style={{
                              display: "block",
                              fontSize: 13,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {g.title}
                          </strong>
                          <span className="gv-muted" style={{ fontSize: 12 }}>
                            <PlaytimeDisplay
                              totalMinutes={g.playtimeMinutes}
                              recordedMinutes={g.recordedPlaytimeMinutes}
                              focusable={false}
                            /> ·{" "}
                            {g.status === "completed"
                              ? "Đã phá đảo"
                              : g.status === "playing"
                                ? "Gần đây"
                                : g.status === "backlog"
                                  ? "Chờ chơi"
                                  : g.status === "dropped"
                                    ? "Đã bỏ"
                                    : "Tạm dừng"}
                          </span>
                        </div>
                      </button>
                    );
                  })}
              </div>
            ) : (
              <div className="gv-empty">
                <p>Chưa có game nào trong thư viện.</p>
              </div>
            )}

            {/* Edit profile and account settings */}
            {editProfileOpen && (
              <div
                className="gv-modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-labelledby="gv-edit-profile-title"
                onClick={() => { if (!profileSaving) setEditProfileOpen(false); }}
              >
                <div
                  className="gv-modal gv-modal-profile"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="gv-modal-head">
                    <div className="gv-modal-title">
                      <Settings size={18} className="gv-text-cyan" />
                      <h3 id="gv-edit-profile-title">Cá nhân hóa hồ sơ</h3>
                    </div>
                    <button
                      type="button"
                      className="gv-icon-btn"
                      disabled={profileSaving}
                      onClick={() => { if (!profileSaving) setEditProfileOpen(false); }}
                      aria-label="Đóng"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <ProfileEditor
                    api={shopApi}
                    me={me}
                    items={shopCatalog}
                    games={games}
                    desktop={embedded}
                    discordInviteUrl={me?.discordInviteUrl ?? discordInviteUrl}
                    blockedSection={
                      <>
                        <div
                          className="gv-stack-sm"
                          style={{
                            paddingTop: 14,
                            borderTop: "1px solid var(--gv-border)",
                          }}
                        >
                          <h3>Tài khoản đã chặn ({blocked.length})</h3>
                          {blocked.length ? (
                            blocked.map((b) => (
                              <div className="gv-top" key={b.uid}>
                                <span>{b.nickname || "Người chơi"}</span>
                                <button
                                  type="button"
                                  className="gv-link"
                                  onClick={() =>
                                    void api
                                      .request(
                                        `/blocks/${encodeURIComponent(b.uid)}`,
                                        "DELETE",
                                      )
                                      .then(() => {
                                        rankingCache.clear();
                                        tabCache.clear();
                                        rankingsLoadedRef.current = null;
                                        feedLoadedRef.current = null;
                                        peopleLoadedRef.current = null;
                                        setBlocked(
                                          blocked.filter((x) => x.uid !== b.uid),
                                        );
                                        showToast("Đã bỏ chặn.");
                                      })
                                      .catch((e) => setError(communityError(e)))
                                  }
                                >
                                  Bỏ chặn
                                </button>
                              </div>
                            ))
                          ) : (
                            <p className="gv-muted">Chưa chặn tài khoản nào.</p>
                          )}
                        </div>

                        <div
                          className="gv-stack-sm"
                          style={{
                            paddingTop: 14,
                            borderTop: "1px solid var(--gv-border)",
                          }}
                        >
                          <h3>Dọn dẹp dữ liệu cộng đồng</h3>
                          <div className="gv-actions">
                            <button
                              type="button"
                              onClick={() =>
                                void api
                                  .request("/uploads", "DELETE")
                                  .then(() =>
                                    showToast("Đã dọn các ảnh nháp chưa đăng."),
                                  )
                                  .catch((e) => setError(communityError(e)))
                              }
                            >
                              Dọn ảnh nháp
                            </button>
                            <button
                              type="button"
                              className="gv-btn-danger"
                              onClick={() => {
                                setEditProfileOpen(false);
                                setConfirmWipe(true);
                              }}
                            >
                              <Trash2 size={14} />
                              Xóa toàn bộ dữ liệu cộng đồng
                            </button>
                          </div>
                        </div>
                      </>
                    }
                    onOpenExternal={openExternalUrl}
                    onOpenShop={() => {
                      setEditProfileOpen(false);
                      switchTab("shop");
                    }}
                    onOpenDiscordModal={() => {
                      setPendingDiscordAction(null);
                      setDiscordModal({ open: true, reason: "manual" });
                    }}
                    onDiscordChanged={async () => {
                      await loadMe();
                      showToast("Đã hủy liên kết Discord.");
                    }}
                    onBusyChange={setProfileSaving}
                    onCancel={() => setEditProfileOpen(false)}
                    onSaved={async () => {
                      await loadMe();
                      setEditProfileOpen(false);
                      showToast("Đã cập nhật hồ sơ.");
                    }}
                  />
                </div>
              </div>
            )}

            <ConfirmModal
              open={confirmWipe}
              title="Xóa toàn bộ dữ liệu cộng đồng"
              message="Tất cả bài viết, ảnh cộng đồng, đánh giá và báo cáo FPS bạn đã đăng sẽ bị xóa vĩnh viễn. Thư viện riêng trên máy và Cloud Sync cá nhân không bị xóa."
              confirmLabel="Xóa dữ liệu cộng đồng"
              danger
              busy={loading}
              onCancel={() => setConfirmWipe(false)}
              onConfirm={() => {
                setLoading(true);
                void api
                  .request("/me", "DELETE")
                  .then(() => {
                    setConfirmWipe(false);
                    showToast("Đã xóa dữ liệu cộng đồng.");
                    return loadMe();
                  })
                  .catch((e) => setError(communityError(e)))
                  .finally(() => setLoading(false));
              }}
            />
          </section>
        ) : (
          <div className="gv-empty">
            <h3>Đăng nhập để thiết lập hồ sơ cộng đồng</h3>
            <p>Tạo biệt danh, cập nhật ảnh hồ sơ và xem lịch sử bài viết.</p>
            <button
              type="button"
              className="gv-primary"
              onClick={() => void signIn()}
            >
              Đăng nhập Google
            </button>
          </div>
        )
      ) : tab === "notifications" ? (
        /* TAB: THÔNG BÁO */
        me ? (
          <section className="gv-stack">
            <div className="gv-top">
              <div>
                <h2>Thông báo</h2>
                <p className="gv-muted">
                  Tương tác trên bài của bạn và bài mới từ người bạn theo dõi.
                </p>
              </div>
              <div className="gv-actions">
                <button type="button" onClick={() => void loadNotifications(false, true)}>
                  <RefreshCw size={14} /> Làm mới
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void api
                      .request("/notifications/read", "PUT")
                      .then(() => {
                        notificationsDirtyRef.current = false;
                        notificationsLoadedAtRef.current = Date.now();
                        setNotifications((previous) => {
                          const updated = {
                            ...previous,
                            items: previous.items.map((item) => ({ ...item, read: true })),
                          };
                          tabCache.set("notifications:0", updated, 120_000);
                          return updated;
                        });
                        showToast("Đã đánh dấu tất cả là đã đọc.");
                      })
                      .catch((e) => setError(communityError(e)))
                  }
                >
                  Đánh dấu đã đọc
                </button>
              </div>
            </div>

            <NoticeCard />
            {notifications.items.length ? (
              <div className="gv-rank-list">
                {notifications.items.map((n) => (
                  <button
                    type="button"
                    className="gv-card-subtle"
                    key={n.id}
                    style={{
                      textAlign: "left",
                      justifyContent: "space-between",
                      borderColor: !n.read ? "rgba(56, 189, 248, 0.45)" : undefined,
                    }}
                    onClick={() => {
                      if (isActionableCommunityInviteKind(n.kind)) {
                        if (DISCORD_ENABLED && !me?.discordLinked) {
                          setPendingDiscordAction(null);
                          setDiscordModal({ open: true, reason: "received_invite" });
                          return;
                        }
                        if (n.gameKey) {
                          onGame({
                            gameKey: n.gameKey,
                            title: n.gameTitle || n.gameKey,
                            steamId: n.steamId ?? null,
                          });
                        }
                        return;
                      }
                      if (n.kind === 'game_release' && n.gameKey) {
                        onGame({ gameKey: n.gameKey, title: n.gameTitle || n.gameKey, steamId: n.steamId });
                      } else if (n.postId) {
                        navigate({ post: n.postId });
                      }
                    }}
                  >
                    <span
                      className="gv-actions"
                      style={{ gap: 10, minWidth: 0 }}
                    >
                      <Avatar
                        name={n.nickname}
                        url={n.avatarUrl}
                        look={n.shopLook}
                        size={34}
                      />
                      <span style={{ textAlign: "left" }}>
                        <ShopName itemId={n.shopLook?.name}>
                          <strong>{n.kind === 'game_release' ? n.gameTitle || 'Game bạn quan tâm' : n.nickname}</strong>
                        </ShopName>{" "}
                        {n.kind === "game_release"
                          ? "đã phát hành"
                          : n.kind === "like"
                          ? "đã thả tim bài viết của bạn"
                          : n.kind === "new_post"
                            ? "vừa đăng bài mới"
                            : n.kind === "game_invite"
                              ? n.gameTitle
                                ? `mời bạn chơi ${n.gameTitle}`
                                : "mời bạn chơi game online"
                              : n.kind === "stream_request"
                                ? n.gameTitle
                                  ? `yêu cầu bạn stream ${n.gameTitle}`
                                  : "yêu cầu bạn stream game"
                                : "đã bình luận bài viết của bạn"}
                        {n.note ? ` — "${n.note}"` : ""}
                      </span>
                    </span>
                    <span className="gv-actions">
                      <span className="gv-muted" style={{ fontSize: 12 }}>
                        {formatRelativeTime(n.createdAt)}
                      </span>
                      {!n.read && <span className="gv-pill gv-pill-cyan">Mới</span>}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="gv-empty">
                <p>Chưa có thông báo mới.</p>
              </div>
            )}

            {notifications.hasMore && (
              <button
                type="button"
                className="gv-pager"
                onClick={() => void loadNotifications(true)}
              >
                Xem thêm thông báo
              </button>
            )}
          </section>
        ) : (
          <div className="gv-empty">
            <p>Đăng nhập để xem thông báo tương tác.</p>
            <button
              type="button"
              className="gv-primary"
              onClick={() => void signIn()}
            >
              Đăng nhập Google
            </button>
          </div>
        )
      ) : tab === "moderation" && me?.isAdmin ? (
        /* TAB: QUẢN TRỊ */
        <section className="gv-stack">
          <div className="gv-top">
            <div>
              <h2>Báo cáo cần xử lý</h2>
              <p className="gv-muted">Kiểm duyệt nội dung được cộng đồng báo cáo.</p>
            </div>
            {!import.meta.env.DEV && <button type="button" disabled={shopChanging} onClick={() => {
              setShopChanging(true);
              void api.request('/shop/admin/config', 'PUT', { enabled: !shopCatalog.length })
                .then(() => loadShopCatalog(true)).catch((e) => setError(communityError(e))).finally(() => setShopChanging(false));
            }}>{shopCatalog.length ? 'Đóng cửa hàng' : 'Mở cửa hàng'}</button>}
            {!import.meta.env.DEV && shopCatalog.length > 0 && <button type="button" onClick={() => {
              void api.request<ShopStats>('/shop/admin/stats').then(setShopStats).catch((e) => setError(communityError(e)));
            }}>Thống kê cửa hàng</button>}
            <button type="button" onClick={() => void loadReports(false, true)}>
              <RefreshCw size={14} /> Làm mới
            </button>
          </div>

          {!import.meta.env.DEV && <ReferralReviews api={api} />}
          {shopStats && <div className="gv-card gv-stack-sm">
            <strong>Hoạt động cửa hàng</strong>
            <span>14 ngày qua · Đã phát {shopStats.coinsIssued} xu · Đã tiêu {shopStats.coinsSpent} xu</span>
            <span>{shopStats.referralsReturning}/{shopStats.referralsPaid} người nhận thưởng mời bạn trong 14 ngày qua đã quay lại chơi ít nhất 15 phút vào ngày khác</span>
            <span>{shopStats.weeklyContributors} người đăng bài hoặc bình luận trong 7 ngày qua</span>
            <span>Thời gian trung bình đến lần mua đầu trong 14 ngày qua {shopStats.daysToFirstPurchase === null ? '· Chưa có lượt mua' : `· ${shopStats.daysToFirstPurchase} ngày`}</span>
            <span>{shopStats.publicEquipped}/{shopStats.publicPurchases} món công khai mua trong 14 ngày qua đã được trang bị</span>
          </div>}

          {reports.items.length ? (
            <div className="gv-stack">
              {reports.items.map((r) => (
                <article className="gv-card gv-stack-sm" key={r.id}>
                  <div className="gv-top">
                    <span className="gv-pill gv-pill-amber">{r.targetType}</span>
                    <span className="gv-muted">{formatRelativeTime(r.createdAt)}</span>
                  </div>
                  <strong>Lý do: {r.reason}</strong>
                  <p className="gv-post-body">{r.targetBody}</p>
                  <div className="gv-actions">
                    <button
                      type="button"
                      onClick={() =>
                        void api
                          .request(`/admin/reports/${r.id}`, "PUT", {
                            action: "dismiss",
                          })
                          .then(() => loadReports(false, true))
                          .catch((e) => setError(communityError(e)))
                      }
                    >
                      Bỏ qua
                    </button>
                    <button
                      type="button"
                      className="gv-btn-cyan"
                      onClick={() =>
                        void api
                          .request(`/admin/reports/${r.id}`, "PUT", {
                            action: "hide",
                          })
                          .then(() => loadReports(false, true))
                          .catch((e) => setError(communityError(e)))
                      }
                    >
                      Ẩn nội dung
                    </button>
                    {(r.targetType === 'post' || r.targetType === 'comment') && <button type="button" onClick={() => {
                      if (!window.confirm('Thu hồi xu thưởng từ nội dung gian lận này?')) return;
                      void api.request<{ reversed: number }>('/shop/admin/reverse', 'POST', { kind: r.targetType, targetId: r.targetId })
                        .then(({ reversed }) => showToast(`Đã đảo ${reversed} giao dịch thưởng.`)).catch((e) => setError(communityError(e)));
                    }}>Thu hồi xu</button>}
                    <button
                      type="button"
                      className="gv-btn-danger"
                      onClick={() => setConfirmSuspendId(r.id)}
                    >
                      Hạn chế tác giả
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="gv-empty">
              <p>Không có báo cáo nào đang chờ xử lý.</p>
            </div>
          )}

          <ConfirmModal
            open={!!confirmSuspendId}
            title="Hạn chế tài khoản tác giả"
            message="Nội dung bị báo cáo sẽ bị ẩn và tác giả sẽ bị khóa quyền đăng nội dung công khai."
            confirmLabel="Hạn chế tài khoản"
            danger
            onCancel={() => setConfirmSuspendId(null)}
            onConfirm={() => {
              if (!confirmSuspendId) return;
              void api
                .request(`/admin/reports/${confirmSuspendId}`, "PUT", {
                  action: "suspend",
                })
                .then(() => {
                  setConfirmSuspendId(null);
                  showToast("Đã xử lý và hạn chế tài khoản.");
                  return loadReports(false, true);
                })
                .catch((e) => setError(communityError(e)));
            }}
          />

          {reports.hasMore && (
            <button
              type="button"
              className="gv-pager"
              onClick={() => void loadReports(true)}
            >
              Xem thêm báo cáo
            </button>
          )}
        </section>
      ) : tab === "monthly" ? (
        <div>
          <MonthlyRankings api={api} onGame={onGame} month={monthlyMonth} onMonthChange={setMonthlyMonth} cache={tabCache} />
        </div>
      ) : null}
      </div>

      {!webReadOnly && (
        <DiscordLinkModal
          open={DISCORD_ENABLED && discordModal.open}
          reason={discordModal.reason}
          discordInviteUrl={me?.discordInviteUrl ?? discordInviteUrl}
          discordOAuthEnabled={Boolean(
            me?.discordOAuthEnabled ?? discordOAuthEnabled,
          )}
          initialDiscordId={me?.discordId ?? null}
          pendingActionLabel={
            pendingDiscordAction
              ? pendingDiscordAction.type === "invite"
                ? `Mời chơi ${pendingDiscordAction.title}`
                : `Yêu cầu stream ${pendingDiscordAction.title}`
              : null
          }
          request={api.request}
          openExternal={openExternalUrl}
          onSkipAndContinue={
            pendingDiscordAction
              ? async () => {
                  const queued = pendingDiscordAction;
                  setDiscordModal((prev) => ({ ...prev, open: false }));
                  setPendingDiscordAction(null);
                  await executeNowPlayingAction(queued);
                }
              : undefined
          }
          onLinked={async (res) => {
            const inviteUrlNow = me?.discordInviteUrl ?? discordInviteUrl;
            if (!inviteUrlNow) {
              setDiscordModal((prev) => ({ ...prev, open: false }));
            }
            setMe((prev) =>
              prev
                ? {
                    ...prev,
                    discordId: res.discordId,
                    discordLinked: Boolean(res.discordLinked),
                    discordLinkedAt: res.discordLinkedAt ?? null,
                  }
                : prev,
            );
            await loadMe();
            const queued = pendingDiscordAction;
            setPendingDiscordAction(null);
            if (queued) {
              await executeNowPlayingAction(queued);
            } else {
              showToast("Đã liên kết Discord thành công!");
            }
          }}
          onClose={() => {
            setDiscordModal((prev) => ({ ...prev, open: false }));
            setPendingDiscordAction(null);
          }}
        />
      )}

      {inviteChooser && (
        <div
          className="gv-invite-chooser"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gv-invite-chooser-title"
          onMouseDown={(e) => {
            if (
              e.target === e.currentTarget &&
              !inviteChooserSending
            ) {
              closeNowPlayingInviteChooser();
            }
          }}
        >
          <div className="gv-invite-chooser-panel">
            <div className="gv-invite-chooser-head">
              <div className="gv-invite-chooser-heading">
                <span className="gv-invite-chooser-icon" aria-hidden="true">
                  <Send size={16} />
                </span>
                <div>
                  <h3 id="gv-invite-chooser-title">
                    Mời chơi {inviteChooserTitle || "game này"}
                  </h3>
                  <p className="gv-muted">
                    Chọn một người chơi đang chơi game này để gửi lời mời.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="gv-icon-btn"
                disabled={inviteChooserSending}
                aria-label="Đóng"
                onClick={closeNowPlayingInviteChooser}
              >
                <X size={15} />
              </button>
            </div>

            <div className="gv-invite-chooser-body">
              {!inviteChooserGroup ? (
                <p className="gv-invite-chooser-alert" role="alert">
                  Game này hiện không còn ai đang chơi. Danh sách người nhận đã thay đổi, vui lòng đóng và thử lại.
                </p>
              ) : inviteChooserPlayers.length === 0 ? (
                <p className="gv-invite-chooser-alert" role="alert">
                  Hiện không còn người chơi nào khác đang chơi game này để mời.
                </p>
              ) : (
                <div
                  className="gv-invite-chooser-list"
                  role="radiogroup"
                  aria-label={`Người chơi đang chơi ${inviteChooserTitle}`}
                >
                  {inviteChooserPlayers.map((p) => {
                    const selected = inviteChooserUid === p.uid;
                    return (
                      <button
                        key={p.uid}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={inviteChooserSending}
                        className={`gv-invite-chooser-player ${selected ? "is-selected" : ""}`}
                        onClick={() => {
                          if (!inviteChooserSending) setInviteChooserUid(p.uid);
                        }}
                      >
                        <Avatar
                          name={p.nickname}
                          url={p.avatarUrl}
                          look={p.shopLook}
                          size={30}
                        />
                        <span className="gv-invite-chooser-player-name">
                          <ShopName itemId={p.shopLook?.name}>{p.nickname}</ShopName>
                        </span>
                        <span className="gv-invite-chooser-check" aria-hidden="true">
                          {selected ? <CheckCircle2 size={16} /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {inviteChooserSelectedStale && inviteChooserPlayers.length > 0 && (
                <p className="gv-invite-chooser-alert" role="alert">
                  Người chơi đã chọn không còn đang chơi game này. Vui lòng chọn người khác.
                </p>
              )}
            </div>

            <div className="gv-invite-chooser-footer">
              <button
                type="button"
                disabled={inviteChooserSending}
                onClick={closeNowPlayingInviteChooser}
              >
                Hủy
              </button>
              <button
                type="button"
                className="gv-primary"
                disabled={
                  inviteChooserSending ||
                  !inviteChooserGroup ||
                  !inviteChooserSelected
                }
                aria-busy={inviteChooserSending}
                onClick={() => {
                  if (inviteChooserSelected) {
                    void sendNowPlayingInvite(inviteChooserSelected);
                  }
                }}
              >
                {inviteChooserSending ? (
                  <>
                    <RefreshCw size={14} className="gv-spin" />
                    <span>Đang gửi...</span>
                  </>
                ) : (
                  <>
                    <Send size={14} />
                    <span>Gửi lời mời</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {!webReadOnly && (
        <GameInviteModal
          open={inviteModal.open}
          initialGame={inviteModal.initialGame}
          localGames={(games.length ? games : me?.games || []).map((g) => ({
            gameKey: g.gameKey,
            title: g.title,
            steamId: g.steamId ?? null,
            coverUrl: g.coverUrl ?? null,
            bannerUrl: g.bannerUrl ?? null,
            playtimeMinutes: g.playtimeMinutes ?? 0,
          }))}
          publicBase={api.publicBase}
          request={api.request}
          onSent={(res, gameTitle) => {
            if (!DISCORD_ENABLED) {
              showToast(`Đã gửi lời mời chơi ${gameTitle} qua tin nhắn cho ${res.invitedCount} người.`);
            } else if (res.broadcastAll) {
              showToast(
                res.discordSent
                  ? `Đã gửi mời tổng @everyone cho ${gameTitle} trên Discord!`
                  : `Không thể gửi mời tổng @everyone lên Discord lúc này. Vui lòng thử lại sau.`,
              );
            } else {
              showToast(
                res.discordSent
                  ? `Đã mời ${res.invitedCount} người chơi ${gameTitle} qua thông báo & Discord!`
                  : `Đã mời ${res.invitedCount} người chơi ${gameTitle} trong GameVault.`,
              );
            }
          }}
          onClose={() => setInviteModal({ open: false, initialGame: null })}
        />
      )}

      {toast && (
        <div
          className={`gv-toast ${toastVariant === "warning" ? "is-warning" : ""}`}
          role="status"
        >
          {toastVariant === "warning" ? (
            <AlertTriangle size={16} />
          ) : (
            <CheckCircle2 size={16} />
          )}
          <span>{toast}</span>
        </div>
      )}
    </div>
    </LivePostBusContext.Provider>
  );
}
