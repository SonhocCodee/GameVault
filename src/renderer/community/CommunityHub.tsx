import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bell,
  Bookmark,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  ExternalLink,
  Gamepad2,
  MessageCircle,
  MessageSquareText,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  Shield,
  Sparkles,
  Star,
  Trash2,
  Trophy,
  UserRound,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type {
  CommunityAdapter,
  CommunitySearchRequest,
  CommunityNotification,
  CommunityPost,
  GameRanking,
  ModerationReport,
  Page,
  PublicGame,
  PublicProfile,
  SharedLibraryGame,
  SteamTopGame,
  SteamTopResponse,
} from "../../shared/community.ts";
import type { AuthStatus, Game } from "../../shared/types.ts";
import { TimelineView } from "../components/TimelineView.tsx";
import {
  base64ImagesToFiles,
  communityError,
  formatRelativeTime,
  qualifyCommunityUrl,
} from "./client.ts";
import { GameHub } from "./GameHub.tsx";
import { PostCard } from "./PostCard.tsx";
import { PostComposer } from "./PostComposer.tsx";
import { loadCommunityIdentity } from "./identity.ts";
import { mergeFeedPosts, subscribeToFeed } from "./live-feed.ts";
import {
  groupNowPlayingByGame,
  type CommunityNowPlayingSnapshot,
} from "../../shared/community-live.ts";
import { createRankingCache } from "./ranking-cache.ts";
import { PlayerBoard } from "./PlayerBoard.tsx";
import { ProfileActivity } from "./ProfileActivity.tsx";
import { AuthorChip } from "./ProfileHover.tsx";
import { ProfileEditor } from "./ProfileEditor.tsx";
import { CommunitySearch } from "./CommunitySearch.tsx";
import { FollowButton } from "./FollowButton.tsx";
import { MonthlyRankings } from "./MonthlyRankings.tsx";
import { ShopView } from "./ShopView.tsx";
import { ShopBanner, ShopName } from "./ShopVisuals.tsx";
import { shopItem, type ShopItem, type ShopStats } from "../../shared/shop.ts";
import { currentRankingMonth } from "../../shared/monthly.ts";
import { Avatar, ConfirmModal, formatScore, getMetacriticTier, PlaytimeDisplay, playtimeBreakdown, scoreTierClass } from "./CommunityWidgets.tsx";
import "./community.css";

type Tab =
  | "search"
  | "feed"
  | "now-playing"
  | "discover"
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

const empty = <T,>(): Page<T> => ({
  items: [],
  hasMore: false,
  nextOffset: 0,
});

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
  discoverRequest = 0,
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
  discoverRequest?: number;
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
          : "feed",
  );
  const [route, setRoute] = useState<Route>(() =>
    initialGame ? { game: initialGame } : embedded ? {} : initialRoute(),
  );
  const [me, setMe] = useState<PublicProfile | null>(null);
  const [shopCatalog, setShopCatalog] = useState<ShopItem[]>([]);
  const [shopChanging, setShopChanging] = useState(false);
  const [shopStats, setShopStats] = useState<ShopStats | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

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
  const [loading, setLoading] = useState(false);
  const [steamTopOffline, setSteamTopOffline] = useState<SteamTopGame[]>([]);
  const [steamTopOnline, setSteamTopOnline] = useState<SteamTopGame[]>([]);
  const [steamTopMode, setSteamTopMode] = useState<"offline" | "online">("offline");
  const [steamTopLimit, setSteamTopLimit] = useState(10);
  const [steamTopLoading, setSteamTopLoading] = useState(false);
  const [steamTopError, setSteamTopError] = useState(false);
  const steamTopLoadedRef = useRef(false);
  const [composer, setComposer] = useState(false);
  const [composerKind, setComposerKind] = useState<"thought" | "photo" | "question" | "completed">("thought");
  const [composerGame, setComposerGame] = useState<PublicGame | undefined>(undefined);
  const [composerFiles, setComposerFiles] = useState<File[]>([]);
  const [composerInitialBody, setComposerInitialBody] = useState<string>("");
  const [composerSessionKey, setComposerSessionKey] = useState<number>(0);
  const [tourComposerArmed, setTourComposerArmed] = useState<boolean>(false);

  const [query, setQuery] = useState("");
  const [gameQuery, setGameQuery] = useState("");
  const [quickGameQuery, setQuickGameQuery] = useState("");
  const [quickGameResults, setQuickGameResults] = useState<GameRanking[]>([]);
  const [quickSteamResults, setQuickSteamResults] = useState<Array<{ appId: number; name: string; headerUrl: string }>>([]);
  const [quickGameLoading, setQuickGameLoading] = useState(false);
  const [quickGameOpen, setQuickGameOpen] = useState(false);
  const quickSearchRef = useRef<HTMLDivElement | null>(null);
  const quickSearchSeq = useRef(0);
  const [sort, setSort] = useState("hours");
  const [classification, setClassification] = useState<
    "all" | "offline" | "online"
  >("all");
  const [rankings, setRankings] = useState<Page<GameRanking>>(empty());
  const rankingCache = useMemo(() => createRankingCache(api), [api, me?.uid]);
  const [monthlyMonth, setMonthlyMonth] = useState(currentRankingMonth);
  const [gameReturnTab, setGameReturnTab] = useState<"discover" | "monthly" | "now-playing">("discover");
  const [nowPlaying, setNowPlaying] = useState<CommunityNowPlayingSnapshot>({
    type: "now-playing",
    players: [],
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

  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [profileReviews, setProfileReviews] = useState<Page<CommunityPost>>(empty());
  const [profileReviewsLoading, setProfileReviewsLoading] = useState(false);
  const [profileComments, setProfileComments] = useState<Page<{ id: string; postId: string; body: string; createdAt: string; gameTitle?: string | null; spoiler?: boolean }>>(empty());
  const [profileCommentsLoading, setProfileCommentsLoading] = useState(false);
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
  const profileReviewsSequence = useRef(0);
  const profileCommentsSequence = useRef(0);
  const identitySequence = useRef(0);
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
    setMe(identity.profile);
    if (embedded) {
      window.dispatchEvent(new CustomEvent("community-profile-changed", { detail: identity.profile }));
    }
    setIdentityUnavailable(identity.state === "unavailable");
    setIdentityExpired(!!identity.expired);
    setChecking(identity.state === "checking");
  }, [api, embedded, shellAuth, webReadOnly]);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  const loadShopCatalog = useCallback(async () => {
    const catalog = await api.request<{ enabled: boolean; items: ShopItem[] }>("/shop/catalog");
    setShopCatalog(catalog.enabled && Array.isArray(catalog.items) ? catalog.items : []);
  }, [api]);

  useEffect(() => {
    if (!webReadOnly) void loadShopCatalog().catch(() => {});
  }, [loadShopCatalog, webReadOnly]);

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

  const navigate = (next: Route) => {
    setRoute(next);
    setError("");
    if (embedded) {
      window.scrollTo({ top: 0 });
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
    window.scrollTo({ top: 0 });
  };

  useEffect(() => {
    if (embedded) return;
    const pop = () => setRoute(initialRoute());
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [embedded]);

  useEffect(() => {
    if (!route.game && !route.post && !route.profile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], .gv-modal-backdrop, .lightbox-overlay')) return;
      e.preventDefault();
      e.stopPropagation();
      navigate({});
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [route.game, route.post, route.profile]);

  const signIn = async () => {
    setError("");
    try {
      await api.signIn();
      await loadMe();
    } catch (e) {
      setError(communityError(e));
    }
  };

  const loadSteamTop = useCallback(
    async (force = false) => {
      if (steamTopLoadedRef.current && !force) return;
      steamTopLoadedRef.current = true;
      setSteamTopLoading(true);
      setSteamTopError(false);
      try {
        const res = await api.request<SteamTopResponse>("/steam-top");
        const offline = Array.isArray(res?.offline)
          ? res.offline
          : Array.isArray(res?.items)
            ? res.items
            : [];
        const online = Array.isArray(res?.online) ? res.online : [];
        setSteamTopOffline(offline);
        setSteamTopOnline(online);
      } catch {
        setSteamTopError(true);
      } finally {
        setSteamTopLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (tab === "feed" && !route.post) {
      void loadSteamTop();
    }
  }, [tab, route.post, loadSteamTop]);

  const feedFilters = useMemo(() => {
    const params = new URLSearchParams();
    if (!route.profile && saved) params.set("saved", "true");
    if (!route.profile && following) params.set("following", "true");
    if (!route.profile && postQuery) params.set("q", postQuery);
    if (!route.profile && kind) params.set("kind", kind);
    if (route.profile) params.set("uid", route.profile);
    if (!route.post) params.set("excludeKind", "review");
    return params.toString();
  }, [route.profile, route.post, saved, following, postQuery, kind]);
  const feedScope = useMemo(() => ({
    active: false,
    received: new Map<string, CommunityPost>(),
    pending: new Set<string>(),
  }), [api, feedFilters, route.game, route.post, tab, me?.uid, searchVersion]);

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
  livePostEnabledRef.current = tab === "feed" && !saved;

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

  const liveFeedActive =
    (tab === "feed" || tab === "now-playing") &&
    !route.game &&
    !route.post &&
    !route.profile &&
    Boolean(api.publicBase);

  useEffect(() => {
    if (!liveFeedActive || !api.publicBase) return;
    return subscribeToFeed(api.publicBase, {
      onPost: (postId) => {
        if (livePostEnabledRef.current) {
          void addNewFeedPostRef.current(postId);
        }
      },
      onNowPlaying: (snapshot) => {
        setNowPlaying(snapshot);
        setNowPlayingLoaded(true);
      },
    });
  }, [api.publicBase, liveFeedActive]);

  useEffect(() => {
    if (route.game || route.post || route.profile) return;
    if ((tab === "now-playing" || (tab === "feed" && !api.publicBase)) && !nowPlayingLoaded) {
      void loadNowPlaying();
    }
  }, [tab, route.game, route.post, route.profile, api.publicBase, nowPlayingLoaded, loadNowPlaying]);

  const loadFeed = useCallback(
    async (more = false) => {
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
        const next = route.post
          ? {
              items: [
                await api.request<CommunityPost>(
                  `/posts/${encodeURIComponent(route.post)}`,
                ),
              ],
              hasMore: false,
              nextOffset: 1,
            }
          : await api.request<Page<CommunityPost>>(`/posts?${params}`);
        if (ticket !== feedSequence.current) return;
        const newPosts = [...feedScope.received.values()].filter((post) => !receivedAtStart.has(post.id));
        setFeed((previous) => ({
          ...next,
          items: mergeFeedPosts(more ? previous.items : [], next.items, newPosts),
        }));
      } catch (e) {
        if (ticket !== feedSequence.current) return;
        setError(communityError(e));
        if (!more) {
          const newPosts = [...feedScope.received.values()].filter((post) => !receivedAtStart.has(post.id));
          setFeed({ ...empty<CommunityPost>(), items: mergeFeedPosts(newPosts) });
        }
      } finally {
        if (ticket === feedSequence.current) setLoading(false);
      }
    },
    [api, route.post, feedFilters, feedScope, feed.items],
  );

  useEffect(() => {
    if (!route.game && (tab === "feed" || route.post || route.profile))
      void loadFeed();
    return () => { feedSequence.current++; };
  }, [api, saved, following, postQuery, searchVersion, kind, route.post, route.profile, route.game, tab, me?.uid]);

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
        setRankings(empty());
        setError(communityError(e));
      }
    } finally {
      if (ticket === rankingSequence.current) setLoading(false);
    }
  };

  useEffect(() => {
    const q = quickGameQuery.trim();
    if (q.length < 2) {
      setQuickGameResults([]);
      setQuickSteamResults([]);
      setQuickGameLoading(false);
      return;
    }
    const ticket = ++quickSearchSeq.current;
    setQuickGameLoading(true);
    const searchSteam =
      typeof window !== "undefined"
        ? (window as unknown as {
            electronAPI?: {
              searchWishlistGames?: (query: string) => Promise<Array<{ appId: number; name: string; headerUrl: string }>>;
            };
          }).electronAPI?.searchWishlistGames
        : undefined;

    const timer = setTimeout(() => {
      const path = `/rankings?sort=score&classification=all&q=${encodeURIComponent(q)}&limit=6`;
      void Promise.allSettled([
        checking || identityUnavailable ? api.request<Page<GameRanking>>(path) : rankingCache.read(path),
        searchSteam ? searchSteam(q) : Promise.resolve([]),
      ])
        .then(([communityRes, steamRes]) => {
          if (ticket !== quickSearchSeq.current) return;
          const communityItems =
            communityRes.status === "fulfilled"
              ? (communityRes.value.items || []).slice(0, 6).map((g) =>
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
          setQuickSteamResults(
            steamItems
              .filter((s) => !existingKeys.has(String(s.appId)) && !existingSteamIds.has(s.appId))
              .slice(0, 5),
          );
        })
        .finally(() => {
          if (ticket === quickSearchSeq.current) setQuickGameLoading(false);
        });
    }, 220);
    return () => clearTimeout(timer);
  }, [api, checking, identityUnavailable, rankingCache, quickGameQuery]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (quickSearchRef.current && !quickSearchRef.current.contains(e.target as Node)) {
        setQuickGameOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  useEffect(() => {
    if (tab === "discover" && !route.game && !route.profile && !route.post) {
      setRankings(empty());
      void loadRankings();
    }
    return () => {
      rankingSequence.current++;
    };
  }, [api, tab, sort, classification, gameQuery, route.game, route.profile, route.post, me?.uid]);

  useEffect(() => {
    if (route.profile) {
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
    if (tab === "profile" && me)
      void api
        .request<{ items: Array<{ uid: string; nickname: string }> }>("/blocks")
        .then((r) => setBlocked(r.items))
        .catch((e) => setError(communityError(e)));
  }, [tab, me?.uid, api]);

  const loadNotifications = async (more = false) => {
    try {
      const p = await api.request<Page<CommunityNotification>>(
        `/notifications?offset=${more ? notifications.nextOffset : 0}`,
      );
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

  const loadReports = async (more = false) => {
    try {
      const p = await api.request<Page<ModerationReport>>(
        `/admin/reports?offset=${more ? reports.nextOffset : 0}`,
      );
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
      void api
        .request<Page<CommunityNotification>>("/notifications?offset=0")
        .then(setNotifications)
        .catch(() => {});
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
    if (tab === "notifications" && me) void loadNotifications();
    if (tab === "moderation" && me?.isAdmin) void loadReports();
  }, [tab, me?.uid, api]);

  const unreadCount = useMemo(
    () => notifications.items.filter((n) => !n.read).length,
    [notifications.items],
  );

  const switchTab = (t: Tab) => {
    setTab(t);
    navigate({});
    setNotice("");
  };

  const onGame = (g: PublicGame) => {
    setGameReturnTab(
      tab === "monthly" ? "monthly" : tab === "now-playing" ? "now-playing" : "discover",
    );
    navigate({ game: g });
  };
  const onProfile = (uid: string) => navigate({ profile: uid });

  useEffect(() => {
    if (!embedded) return;
    if (initialGame) navigate({ game: initialGame });
    else switchTab(profileRequest ? "profile" : notificationRequest ? "notifications" : discoverRequest ? "discover" : "feed");
  }, [embedded, initialGame, profileRequest, notificationRequest, discoverRequest]);

  useEffect(() => {
    const onTourSwitch = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: Tab }>).detail;
      if (detail?.tab) {
        switchTab(detail.tab);
      }
    };
    const onTourArmComposer = (e: Event) => {
      const detail = (e as CustomEvent<{ body?: string }>).detail;
      switchTab("feed");
      setComposer(false);
      setComposerGame(undefined);
      setComposerInitialBody(detail?.body || "Xin chào mọi người, mình là người mới!");
      setTourComposerArmed(true);
    };
    const onTourOpenComposer = (e: Event) => {
      const detail = (e as CustomEvent<{ body?: string }>).detail;
      switchTab("feed");
      setComposerKind("thought");
      setComposerInitialBody(detail?.body || "Xin chào mọi người, mình là người mới!");
      setComposerGame(undefined);
      setComposerSessionKey((k) => k + 1);
      setComposer(true);
    };
    const onTourCloseComposer = () => {
      setTourComposerArmed(false);
      setComposer(false);
      setComposerInitialBody("");
      setComposerGame(undefined);
    };
    window.addEventListener("gv-tour-switch-tab", onTourSwitch);
    window.addEventListener("gv-tour-arm-composer", onTourArmComposer);
    window.addEventListener("gv-tour-open-composer", onTourOpenComposer);
    window.addEventListener("gv-tour-close-composer", onTourCloseComposer);
    return () => {
      window.removeEventListener("gv-tour-switch-tab", onTourSwitch);
      window.removeEventListener("gv-tour-arm-composer", onTourArmComposer);
      window.removeEventListener("gv-tour-open-composer", onTourOpenComposer);
      window.removeEventListener("gv-tour-close-composer", onTourCloseComposer);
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
      if (ticket === peopleSequence.current) setError(communityError(e));
    } finally {
      if (ticket === peopleSequence.current) setPeopleLoading(false);
    }
  };
  useEffect(() => {
    if (tab === "search" && !route.profile) { setPeople(empty()); void loadPeople(); }
    return () => { peopleSequence.current++; };
  }, [api, tab, playerQuery, searchVersion, followingOnly, route.profile, me?.uid]);

  const followControl = (person: PublicProfile, update: (next: PublicProfile) => void) => (
    <FollowButton key={person.uid} api={api} profile={person} myUid={me?.uid} onSignIn={() => void signIn()}
      onError={setError} onChanged={(next) => { update(next); void loadMe(); }} />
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
              ] as const)
            : ([
                ["feed", "Bảng tin", MessageCircle],
                ["now-playing", "Đang chơi", Radio],
                ["discover", "Top game", Compass],
                ["players", "Top người chơi", Trophy],
                ["profile", "Hồ sơ", UserRound],
                ["notifications", "Thông báo", Bell],
                ["monthly", "Game tháng này", CalendarDays],
                ...(shopCatalog.length ? [["shop", "Cửa hàng", ShoppingBag]] : []),
                ...(me?.isAdmin ? [["moderation", "Quản trị", Shield]] : []),
              ] as const)
          ).map(([id, label, Icon]) => (
            <button
              type="button"
              key={id as string}
              data-tour={
                id === "discover"
                  ? "community-top-alltime"
                  : id === "monthly"
                    ? "community-top-monthly"
                    : undefined
              }
              aria-pressed={
                tab === id && !route.game && !route.profile && !route.post
              }
              onClick={() => switchTab(id as Tab)}
            >
              <Icon size={15} />
              {label as string}
              {id === "now-playing" && nowPlaying.totalPlayers > 0 && (
                <span className="gv-pill gv-pill-emerald">
                  <span className="gv-live-dot" />
                  {nowPlaying.totalPlayers}
                </span>
              )}
              {id === "notifications" && unreadCount > 0 && (
                <span className="gv-pill gv-pill-accent">{unreadCount}</span>
              )}
            </button>
          ))}
        </nav>

        {/* Quick Game Review Search */}
        <div className="gv-quick-game-search" ref={quickSearchRef}>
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
                            {g.players > 0 ? ` · ${g.players} người chơi` : ""}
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
                  {quickSteamResults.map((s) => (
                    <button
                      key={`steam_${s.appId}`}
                      type="button"
                      className="gv-quick-game-item"
                      onClick={() => {
                        setQuickGameOpen(false);
                        onGame({
                          gameKey: String(s.appId),
                          title: s.name,
                          steamId: s.appId,
                          coverUrl: s.headerUrl,
                        });
                      }}
                    >
                      <img
                        src={s.headerUrl}
                        alt=""
                        className="gv-quick-game-thumb"
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                      <div className="gv-quick-game-meta">
                        <span className="gv-quick-game-title">{s.name}</span>
                        <span className="gv-quick-game-sub">Steam · Xem cộng đồng &amp; review</span>
                      </div>
                      <span className="gv-pill">Steam</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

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
              else if (tab === "discover") void loadRankings(false, true);
              else void loadFeed();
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
      {route.game ? (
        <GameHub
          key={route.game.gameKey}
          api={api}
          game={route.game}
          me={me}
          onBack={() => switchTab(gameReturnTab)}
          backLabel={
            gameReturnTab === "monthly"
              ? "Quay lại Game tháng này"
              : gameReturnTab === "now-playing"
                ? "Quay lại Đang chơi"
                : undefined
          }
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
              onClick={() => switchTab("players")}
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
              Bài viết ({feed.items.length})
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
            <div className="gv-feed-grid">
              {feed.items.length === 0 ? (
                <div className="gv-empty">
                  <p>Người chơi này chưa đăng bài viết nào.</p>
                </div>
              ) : (
                feed.items.map((p) => (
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
                ))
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
      ) : tab === "search" ? (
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
      ) : tab === "feed" || route.post ? (
        /* TAB: BẢNG TIN (Kiểu mạng xã hội — chỉ bài đăng của người chơi, review nằm trong từng game) */
        <section className="gv-stack">
          {!route.post && postQuery && <div className="gv-top"><h2>Bài viết về {postQuery}</h2>
            <button type="button" onClick={() => setPostQuery("")}><X size={14} /> Xóa tìm kiếm</button></div>}
          {!route.post && (
            <>
              <div className="gv-fb-composer-bar" data-tour="community-post-composer">
                <div className="gv-actions" style={{ gap: 12 }}>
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
                <div className="gv-top" style={{ paddingTop: 8, borderTop: "1px solid rgba(42, 46, 61, 0.55)" }}>
                  <div className="gv-chip-row">
                    {(
                      [
                        ["photo", "Ảnh game"],
                        ["thought", "Cảm nhận"],
                        ["question", "Hỏi đáp"],
                        ["completed", "Vừa phá đảo"],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        type="button"
                        key={k}
                        className="gv-chip"
                        onClick={() => {
                          if (!me) return void signIn();
                          setComposerKind(k);
                          setComposer(true);
                        }}
                      >
                        + {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadFeed()}
                    disabled={loading}
                  >
                    <RefreshCw size={14} />
                    Làm mới
                  </button>
                </div>
              </div>

              <div className="gv-top">
                <div className="gv-chip-row">
                  <button
                    type="button"
                    className={`gv-chip ${!saved && !following ? "active" : ""}`}
                    onClick={() => { setSaved(false); setFollowing(false); }}
                  >
                    <Sparkles size={12} /> Mới nhất
                  </button>
                  {!webReadOnly && (
                    <>
                      <button
                        type="button"
                        className={`gv-chip ${saved ? "active" : ""}`}
                        onClick={() => { if (!me) return void signIn(); setSaved(true); setFollowing(false); }}
                      >
                        <Bookmark size={12} /> Đã lưu
                      </button>
                      <button type="button" className={`gv-chip ${following ? "active" : ""}`}
                        onClick={() => { if (!me) return void signIn(); setFollowing(true); setSaved(false); }}>
                        <Users size={12} /> Đang theo dõi
                      </button>
                    </>
                  )}
                </div>

                <div className="gv-chip-row">
                  {[
                    ["", "Tất cả bài đăng"],
                    ["photo", "Ảnh game"],
                    ["thought", "Cảm nhận"],
                    ["question", "Hỏi đáp"],
                    ["completed", "Phá đảo"],
                  ].map(([id, label]) => (
                    <button
                      type="button"
                      key={id || "all"}
                      className={`gv-chip ${kind === id ? "active" : ""}`}
                      onClick={() => setKind(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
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
                  tourRequireTutorial={tourComposerArmed}
                  onPosted={(postId) => {
                    setTourComposerArmed(false);
                    setComposer(false);
                    setComposerGame(undefined);
                    setComposerFiles([]);
                    setComposerInitialBody("");
                    showToast("Đã đăng bài lên bảng tin!");
                    window.dispatchEvent(new CustomEvent("gv-tour-post-published"));
                    void addNewFeedPost(postId);
                  }}
                  onCancel={() => {
                    setComposer(false);
                    setComposerGame(undefined);
                    setComposerFiles([]);
                    if (!tourComposerArmed) setComposerInitialBody("");
                  }}
                />
              )}
            </>
          )}

          {route.post && (
            <div>
              <button
                type="button"
                className="gv-link"
                onClick={() => switchTab("feed")}
              >
                <ArrowLeft size={15} />
                Quay lại bảng tin
              </button>
            </div>
          )}

          <div className={!route.post ? "gv-feed-layout" : "gv-feed-main"}>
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
                    expanded={!!route.post}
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

            {!route.post && (() => {
              const activeSteamTop =
                steamTopMode === "offline" ? steamTopOffline : steamTopOnline;
              const maxSteamTop = Math.min(activeSteamTop.length, 30);
              const visibleSteamTop = activeSteamTop.slice(0, steamTopLimit);
              const canExpandSteamTop = steamTopLimit < maxSteamTop;
              const canCollapseSteamTop = steamTopLimit > 10;
              return (
                <aside className="gv-feed-sidebar" aria-label="Hoạt động trực tiếp và Top game Steam" data-tour="steam-top">
                  <div className="gv-now-playing-card">
                    <div className="gv-now-playing-header">
                      <div>
                        <h3 className="gv-now-playing-title">
                          <span className="gv-live-dot" /> Đang chơi
                        </h3>
                        <p className="gv-now-playing-sub">
                          {nowPlaying.totalPlayers > 0
                            ? `${nowPlaying.totalPlayers} người · ${nowPlaying.totalGames} game`
                            : "Trực tiếp từ GameVault"}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="gv-now-playing-all"
                        onClick={() => switchTab("now-playing")}
                      >
                        Xem tất cả
                      </button>
                    </div>

                    {nowPlayingGroups.length === 0 ? (
                      <p className="gv-now-playing-empty">
                        Chưa có ai đang chơi game. Mở game trong GameVault để hiện tại đây.
                      </p>
                    ) : (
                      <div className="gv-now-playing-list">
                        {nowPlayingGroups.slice(0, 5).map((group) => {
                          const cover = group.coverUrl
                            ? qualifyCommunityUrl(api.publicBase, group.coverUrl)
                            : "";
                          return (
                            <div className="gv-now-playing-game" key={group.gameKey}>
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
                                {cover ? (
                                  <img
                                    src={cover}
                                    alt=""
                                    className="gv-now-playing-thumb"
                                    loading="lazy"
                                  />
                                ) : (
                                  <div className="gv-now-playing-thumb" />
                                )}
                                <span className="gv-now-playing-game-title">{group.title}</span>
                                <span className="gv-now-playing-count">
                                  {group.players.length}
                                </span>
                              </button>
                              <div className="gv-now-playing-players">
                                {group.players.slice(0, 4).map((p) => (
                                  <button
                                    key={p.uid}
                                    type="button"
                                    className="gv-now-playing-player-chip"
                                    onClick={() => onProfile(p.uid)}
                                    title={`${p.nickname} · ${formatRelativeTime(p.startedAt)}`}
                                  >
                                    <Avatar
                                      name={p.nickname}
                                      url={p.avatarUrl}
                                      look={p.shopLook}
                                      size={18}
                                    />
                                    <span className="gv-now-playing-player-name">
                                      <ShopName itemId={p.shopLook?.name}>{p.nickname}</ShopName>
                                    </span>
                                  </button>
                                ))}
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
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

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
                          setSteamTopLimit(10);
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
                          setSteamTopLimit(10);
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
                      <div className="gv-steam-top-footer">
                        {canExpandSteamTop && (
                          <button
                            type="button"
                            className="gv-steam-top-more"
                            onClick={() =>
                              setSteamTopLimit((n) => Math.min(maxSteamTop, n + 10))
                            }
                          >
                            Xem thêm game (+{Math.min(10, maxSteamTop - steamTopLimit)})
                          </button>
                        )}
                        {canCollapseSteamTop && (
                          <button
                            type="button"
                            className="gv-steam-top-collapse"
                            onClick={() => setSteamTopLimit(10)}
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
                  : "Theo dõi mọi người trong cộng đồng đang mở game gì ngay lúc này."}
              </p>
            </div>
            <button
              type="button"
              disabled={nowPlayingLoading}
              onClick={() => void loadNowPlaying()}
            >
              <RefreshCw size={15} />
              Làm mới
            </button>
          </div>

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
            const filteredGroups = q
              ? nowPlayingGroups
                  .map((group) => {
                    const gameMatches = group.title.toLowerCase().includes(q);
                    if (gameMatches) return group;
                    const matchedPlayers = group.players.filter((p) =>
                      p.nickname.toLowerCase().includes(q),
                    );
                    return matchedPlayers.length
                      ? { ...group, players: matchedPlayers }
                      : null;
                  })
                  .filter((group): group is NonNullable<typeof group> => group !== null)
              : nowPlayingGroups;

            if (nowPlayingLoading && !nowPlayingLoaded && filteredGroups.length === 0) {
              return (
                <p className="gv-muted" role="status">
                  Đang tải danh sách game đang chơi…
                </p>
              );
            }

            if (filteredGroups.length === 0) {
              return (
                <div className="gv-empty">
                  <Gamepad2 size={22} className="gv-text-cyan" />
                  <p>
                    {q
                      ? `Không thấy game hoặc người chơi nào khớp "${nowPlayingQuery.trim()}".`
                      : "Hiện chưa có ai đang chơi game. Hãy mở một game trong GameVault để xuất hiện tại đây!"}
                  </p>
                </div>
              );
            }

            return (
              <div className="gv-now-playing-grid">
                {filteredGroups.map((group) => {
                  const cover = group.coverUrl
                    ? qualifyCommunityUrl(api.publicBase, group.coverUrl)
                    : "";
                  return (
                    <article className="gv-now-playing-group-card" key={group.gameKey}>
                      <button
                        type="button"
                        className="gv-now-playing-group-head"
                        onClick={() =>
                          onGame({
                            gameKey: group.gameKey,
                            title: group.title,
                            steamId: group.steamId,
                            coverUrl: group.coverUrl,
                          })
                        }
                      >
                        {cover ? (
                          <img
                            src={cover}
                            alt=""
                            className="gv-now-playing-group-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="gv-now-playing-group-cover" />
                        )}
                        <div className="gv-now-playing-group-meta">
                          <h3>{group.title}</h3>
                          <span className="gv-pill gv-pill-emerald">
                            <span className="gv-live-dot" />
                            {group.players.length} người đang chơi
                          </span>
                        </div>
                      </button>

                      <div className="gv-now-playing-group-players">
                        {group.players.map((p) => (
                          <button
                            key={p.uid}
                            type="button"
                            className="gv-now-playing-player-row"
                            onClick={() => onProfile(p.uid)}
                          >
                            <Avatar
                              name={p.nickname}
                              url={p.avatarUrl}
                              look={p.shopLook}
                              size={32}
                            />
                            <div className="gv-now-playing-player-info">
                              <strong>
                                <ShopName itemId={p.shopLook?.name}>{p.nickname}</ShopName>
                              </strong>
                              <span className="gv-muted">
                                Bắt đầu {formatRelativeTime(p.startedAt)}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </article>
                  );
                })}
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
        />
      ) : tab === "discover" ? (
        /* TAB: TOP GAME */
        <section className="gv-stack" data-tour="community-discover-panel">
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
                      ["all", "Tất cả", null],
                      ["offline", "Offline", WifiOff],
                      ["online", "Online", Wifi],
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
        <ShopView key={me?.uid ?? 'guest'} api={api} user={me} desktop={embedded} items={shopCatalog} onEquip={(look) => {
          setMe((previous) => {
            if (!previous) return previous;
            const next = { ...previous, shopLook: look };
            if (embedded) {
              window.dispatchEvent(new CustomEvent("community-profile-changed", { detail: next }));
            }
            return next;
          });
          setFeed((previous) => ({ ...previous, items: previous.items.map((post) => post.uid === me?.uid ? { ...post, shopLook: look } : post) }));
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
                  className="gv-modal"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="gv-modal-head">
                    <div className="gv-modal-title">
                      <Settings size={18} className="gv-text-cyan" />
                      <h3 id="gv-edit-profile-title">Chỉnh sửa hồ sơ</h3>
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
                    api={api}
                    me={me}
                    items={shopCatalog}
                    games={games}
                    desktop={embedded}
                    onOpenShop={() => {
                      setEditProfileOpen(false);
                      switchTab("shop");
                    }}
                    onBusyChange={setProfileSaving}
                    onCancel={() => setEditProfileOpen(false)}
                    onSaved={async () => {
                      await loadMe();
                      setEditProfileOpen(false);
                      showToast("Đã cập nhật hồ sơ.");
                    }}
                  />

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
                <button type="button" onClick={() => void loadNotifications()}>
                  <RefreshCw size={14} /> Làm mới
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void api
                      .request("/notifications/read", "PUT")
                      .then(() => {
                        showToast("Đã đánh dấu tất cả là đã đọc.");
                        return loadNotifications();
                      })
                      .catch((e) => setError(communityError(e)))
                  }
                >
                  Đánh dấu đã đọc
                </button>
              </div>
            </div>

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
                    onClick={() => navigate({ post: n.postId })}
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
                          <strong>{n.nickname}</strong>
                        </ShopName>{" "}
                        {n.kind === "like"
                          ? "đã thả tim bài viết của bạn"
                          : n.kind === "new_post"
                            ? "vừa đăng bài mới"
                            : "đã bình luận bài viết của bạn"}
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
            <button type="button" disabled={shopChanging} onClick={() => {
              setShopChanging(true);
              void api.request('/shop/admin/config', 'PUT', { enabled: !shopCatalog.length })
                .then(loadShopCatalog).catch((e) => setError(communityError(e))).finally(() => setShopChanging(false));
            }}>{shopCatalog.length ? 'Đóng cửa hàng' : 'Mở cửa hàng'}</button>
            {shopCatalog.length > 0 && <button type="button" onClick={() => {
              void api.request<ShopStats>('/shop/admin/stats').then(setShopStats).catch((e) => setError(communityError(e)));
            }}>Thống kê cửa hàng</button>}
            <button type="button" onClick={() => void loadReports()}>
              <RefreshCw size={14} /> Làm mới
            </button>
          </div>

          {shopStats && <div className="gv-card gv-stack-sm">
            <strong>Hoạt động cửa hàng</strong>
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
                          .then(() => loadReports())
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
                          .then(() => loadReports())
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
                  return loadReports();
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
        <div data-tour="community-monthly-panel">
          <MonthlyRankings api={api} onGame={onGame} month={monthlyMonth} onMonthChange={setMonthlyMonth} />
        </div>
      ) : null}

      {toast && (
        <div className="gv-toast" role="status">
          <CheckCircle2 size={16} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
