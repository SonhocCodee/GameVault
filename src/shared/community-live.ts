import type { CommunityComment } from "./community.ts";
import type { ShopLook } from "./shop.ts";
import type { GameClassification } from "./types.ts";
import {
  normalizeGameClassification,
  resolveNowPlayingPlayMode,
  type PlayMode,
} from "./game-classification.ts";

export interface CommunityPostCreated {
  type: "post-created";
  postId: string;
  sequence: number;
}

export interface CommunityPostDeleted {
  type: "post-deleted";
  postId: string;
}

export interface CommunityPostLikeUpdated {
  type: "post-like";
  postId: string;
  likes: number;
  actorUid: string;
  liked: boolean;
}

export interface CommunityCommentCreated {
  type: "comment-created";
  postId: string;
  comment: CommunityComment;
  commentsCount?: number;
}

export interface CommunityCommentDeleted {
  type: "comment-deleted";
  postId: string;
  commentId: string;
  deletedCount?: number;
  commentsCount?: number;
}

export type CommunityLivePostEvent =
  | CommunityPostDeleted
  | CommunityPostLikeUpdated
  | CommunityCommentCreated
  | CommunityCommentDeleted;

export type CommunityBroadcastEvent =
  | { type: "admin-notice-changed" }
  | CommunityPostDeleted
  | CommunityNotifyPing
  | CommunityPostLikeUpdated
  | CommunityCommentCreated
  | CommunityCommentDeleted;

export interface CommunityNotifyPing {
  type: "notify";
  uid: string;
  kind?: string;
  gameKey?: string;
  gameTitle?: string;
}

export interface CommunityAppUpdateAnnouncement {
  type: "app-update";
  version: string;
  publishedAt: string;
}

export interface NowPlayingPlayer {
  uid: string;
  nickname: string;
  avatarUrl: string | null;
  shopLook?: ShopLook;
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl: string | null;
  bannerUrl?: string | null;
  classification?: GameClassification | null;
  playMode?: PlayMode;
  discordLinked?: boolean;
  startedAt: string;
  updatedAt: number;
}

export interface NowPlayingGameGroup {
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl: string | null;
  bannerUrl?: string | null;
  classification?: GameClassification | null;
  playMode?: PlayMode;
  players: Array<{
    uid: string;
    nickname: string;
    avatarUrl: string | null;
    shopLook?: ShopLook;
    discordLinked?: boolean;
    startedAt: string;
  }>;
}

export interface RecentPlayingPlayer {
  uid: string;
  nickname: string;
  avatarUrl: string | null;
  shopLook?: ShopLook;
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl: string | null;
  bannerUrl?: string | null;
  startedAt: string;
  endedAt: string;
  endedAtMs: number;
}

export interface RecentPlayingGameGroup {
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl: string | null;
  bannerUrl?: string | null;
  lastPlayedAt: string;
  lastPlayedAtMs: number;
  players: Array<{
    uid: string;
    nickname: string;
    avatarUrl: string | null;
    shopLook?: ShopLook;
    startedAt: string;
    endedAt: string;
  }>;
}

export interface CommunityNowPlayingSnapshot {
  type: "now-playing";
  players: NowPlayingPlayer[];
  recentPlayers?: RecentPlayingPlayer[];
  totalPlayers: number;
  totalGames: number;
}

export type CommunityLiveEvent =
  | CommunityPostCreated
  | CommunityPostDeleted
  | CommunityPostLikeUpdated
  | CommunityCommentCreated
  | CommunityCommentDeleted
  | CommunityNotifyPing
  | CommunityNowPlayingSnapshot
  | CommunityAppUpdateAnnouncement;

export const COMMUNITY_LIVE_PATH = "/api/community/live";
export const COMMUNITY_NOW_PLAYING_PATH = "/api/community/now-playing";
export const COMMUNITY_LIVE_REPLAY_LIMIT = 30;
export const COMMUNITY_POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const APP_RELEASE_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const NOW_PLAYING_TTL_MS = 25 * 60 * 1000;
export const NOW_PLAYING_REFRESH_MS = 15 * 60 * 1000;
export const NOW_PLAYING_MAX_ENTRIES = 200;
export const RECENT_PLAYING_TTL_MS = 24 * 60 * 60 * 1000;
export const RECENT_PLAYING_MAX_ENTRIES = 200;

export function normalizeAppVersion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^v/i, "");
  if (!trimmed || trimmed.length > 40) return null;
  return APP_RELEASE_VERSION_RE.test(trimmed) ? trimmed : null;
}

export function compareSemver(a: string, b: string): number {
  const normA = normalizeAppVersion(a);
  const normB = normalizeAppVersion(b);
  if (!normA || !normB) return 0;

  const dashA = normA.indexOf("-");
  const dashB = normB.indexOf("-");
  const coreA = (dashA === -1 ? normA : normA.slice(0, dashA)).split(".").map(Number);
  const coreB = (dashB === -1 ? normB : normB.slice(0, dashB)).split(".").map(Number);

  for (let i = 0; i < 3; i += 1) {
    const diff = coreA[i] - coreB[i];
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }

  const preA = dashA === -1 ? null : normA.slice(dashA + 1);
  const preB = dashB === -1 ? null : normB.slice(dashB + 1);
  if (preA === null && preB === null) return 0;
  if (preA === null) return 1;
  if (preB === null) return -1;

  const idsA = preA.split(".");
  const idsB = preB.split(".");
  const len = Math.max(idsA.length, idsB.length);
  for (let i = 0; i < len; i += 1) {
    const partA = idsA[i];
    const partB = idsB[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    const isNumA = /^\d+$/.test(partA);
    const isNumB = /^\d+$/.test(partB);
    if (isNumA && isNumB) {
      const nA = Number(partA);
      const nB = Number(partB);
      if (nA !== nB) return nA > nB ? 1 : -1;
    } else if (isNumA !== isNumB) {
      return isNumA ? -1 : 1;
    } else if (partA !== partB) {
      return partA > partB ? 1 : -1;
    }
  }
  return 0;
}

function normalizeSteamId(value?: number | null): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value < 2147483647
    ? value
    : null;
}

function normalizePlayMode(value: unknown): PlayMode | undefined {
  return value === "online" || value === "offline" ? value : undefined;
}

function isKnownClassification(
  value: GameClassification | null | undefined,
): boolean {
  return value === "online" || value === "hybrid" || value === "offline";
}

function normalizeToken(value: string): string {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function extractSteamIdFromMediaUrl(url?: string | null): number | null {
  const raw = String(url || "").trim();
  if (!raw) return null;
  const coverMatch = /cover_(\d{2,10})_(?:poster|banner|hero)\b/i.exec(raw);
  if (coverMatch) {
    return normalizeSteamId(Number(coverMatch[1]));
  }
  const steamMatch = /\/steam\/apps\/(\d{2,10})\//i.exec(raw);
  if (steamMatch) {
    return normalizeSteamId(Number(steamMatch[1]));
  }
  return null;
}

function extractShortPrefixSuffixToken(title: string): string | null {
  const match = /^[A-Za-z0-9]{2,6}\s*:\s*(.{5,})$/.exec(String(title || "").trim());
  if (!match) return null;
  const token = normalizeToken(match[1]);
  return token.length >= 6 ? token : null;
}

type NowPlayingIdentityLike = {
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl?: string | null;
  bannerUrl?: string | null;
};

/**
 * Collapses legacy `t_*` non-Steam entries into their canonical Steam entry when
 * they share an embedded Steam AppID in media URLs, an exact cover URL, or an
 * unambiguous short-prefix title (e.g. "Task Bar Hero" -> "TBH: Task Bar Hero").
 */
export function normalizeNowPlayingSnapshotEntries<
  T extends NowPlayingIdentityLike,
  U extends NowPlayingIdentityLike = T,
>(
  livePlayers: readonly T[],
  recentPlayers: readonly U[] = [],
): { players: T[]; recentPlayers: U[] } {
  type CanonicalMeta = {
    gameKey: string;
    steamId: number;
    title: string;
    coverUrl: string | null;
    bannerUrl: string | null;
  };
  const bySteamId = new Map<number, CanonicalMeta>();
  const coverCandidates = new Map<string, number | null>();
  const suffixCandidates = new Map<string, number | null>();

  const registerCandidate = (
    map: Map<string, number | null>,
    key: string,
    steamId: number,
  ) => {
    if (!key) return;
    const prev = map.get(key);
    if (prev === undefined) map.set(key, steamId);
    else if (prev !== steamId) map.set(key, null);
  };

  const all: NowPlayingIdentityLike[] = [...livePlayers, ...recentPlayers];
  for (const item of all) {
    const steamId = normalizeSteamId(item?.steamId);
    if (!steamId) continue;
    const canonicalKey = String(steamId);
    const existing = bySteamId.get(steamId);
    const coverUrl = item.coverUrl ? String(item.coverUrl).trim() : null;
    const bannerUrl = item.bannerUrl ? String(item.bannerUrl).trim() : null;
    if (!existing) {
      bySteamId.set(steamId, {
        gameKey: canonicalKey,
        steamId,
        title: String(item.title || "").trim(),
        coverUrl,
        bannerUrl,
      });
    } else {
      if (!existing.coverUrl && coverUrl) existing.coverUrl = coverUrl;
      if (!existing.bannerUrl && bannerUrl) existing.bannerUrl = bannerUrl;
      if (!existing.title && item.title) existing.title = String(item.title).trim();
    }
    if (coverUrl) {
      registerCandidate(coverCandidates, coverUrl.toLowerCase(), steamId);
    }
    const suffixToken = extractShortPrefixSuffixToken(item.title);
    if (suffixToken) {
      registerCandidate(suffixCandidates, suffixToken, steamId);
    }
  }

  if (bySteamId.size === 0) {
    return { players: [...livePlayers], recentPlayers: [...recentPlayers] };
  }

  const rewrite = <E extends NowPlayingIdentityLike>(item: E): E => {
    const rawKey = String(item?.gameKey || "").trim();
    const validSteamId = normalizeSteamId(item?.steamId);
    if (validSteamId) return item;
    if (!rawKey.toLowerCase().startsWith("t_")) return item;

    let matchedSteamId =
      extractSteamIdFromMediaUrl(item.coverUrl) ||
      extractSteamIdFromMediaUrl(item.bannerUrl);
    if (!matchedSteamId && item.coverUrl) {
      matchedSteamId = coverCandidates.get(String(item.coverUrl).trim().toLowerCase()) ?? null;
    }
    if (!matchedSteamId && item.title) {
      const token = normalizeToken(item.title);
      if (token.length >= 6) {
        matchedSteamId = suffixCandidates.get(token) ?? null;
      }
    }
    if (!matchedSteamId) return item;

    const canonical = bySteamId.get(matchedSteamId);
    const canonicalKey = String(matchedSteamId);
    return {
      ...item,
      gameKey: canonicalKey,
      steamId: matchedSteamId,
      title: canonical?.title || item.title,
      coverUrl: item.coverUrl || canonical?.coverUrl || null,
      bannerUrl: item.bannerUrl || canonical?.bannerUrl || null,
    };
  };

  return {
    players: livePlayers.map(rewrite),
    recentPlayers: recentPlayers.map(rewrite),
  };
}

export function groupNowPlayingByGame(
  players: readonly NowPlayingPlayer[],
): NowPlayingGameGroup[] {
  const normalizedPlayers = normalizeNowPlayingSnapshotEntries(players).players;
  const groups = new Map<
    string,
    NowPlayingGameGroup & { latestUpdatedAt: number; explicitPlayMode?: PlayMode }
  >();

  for (const player of normalizedPlayers) {
    const rawKey = String(player?.gameKey || "").trim();
    if (!rawKey || !player?.uid || !player?.title) continue;
    const mapKey = rawKey.toLowerCase();
    const existing = groups.get(mapKey);
    const validSteamId = normalizeSteamId(player.steamId);
    const playerUpdatedAt = Number.isFinite(player.updatedAt) ? player.updatedAt : 0;
    const playerClassification =
      player.classification === null
        ? null
        : normalizeGameClassification(player.classification) ?? undefined;
    const playerPlayMode = normalizePlayMode(player.playMode);
    const playerEntry = {
      uid: player.uid,
      nickname: player.nickname,
      avatarUrl: player.avatarUrl ?? null,
      shopLook: player.shopLook,
      ...(player.discordLinked !== undefined
        ? { discordLinked: Boolean(player.discordLinked) }
        : {}),
      startedAt: player.startedAt,
    };

    if (!existing) {
      groups.set(mapKey, {
        gameKey: rawKey,
        title: player.title,
        steamId: validSteamId,
        coverUrl: player.coverUrl || null,
        bannerUrl: player.bannerUrl || null,
        ...(playerClassification !== undefined
          ? { classification: playerClassification }
          : {}),
        explicitPlayMode: playerPlayMode,
        playMode:
          playerPlayMode ??
          resolveNowPlayingPlayMode({
            gameKey: rawKey,
            title: player.title,
            steamId: validSteamId,
            classification: playerClassification,
          }),
        latestUpdatedAt: playerUpdatedAt,
        players: [playerEntry],
      });
      continue;
    }

    if (!existing.coverUrl && player.coverUrl) {
      existing.coverUrl = player.coverUrl;
    }
    if (!existing.bannerUrl && player.bannerUrl) {
      existing.bannerUrl = player.bannerUrl;
    }
    if (!existing.steamId && validSteamId) {
      existing.steamId = validSteamId;
    }
    if (
      playerClassification !== undefined &&
      (existing.classification === undefined ||
        (!isKnownClassification(existing.classification) &&
          isKnownClassification(playerClassification)))
    ) {
      existing.classification = playerClassification;
    }
    if (!existing.explicitPlayMode && playerPlayMode) {
      existing.explicitPlayMode = playerPlayMode;
    }
    existing.playMode =
      existing.explicitPlayMode ??
      resolveNowPlayingPlayMode({
        gameKey: existing.gameKey,
        title: existing.title,
        steamId: existing.steamId,
        classification: existing.classification,
      });
    if (playerUpdatedAt > existing.latestUpdatedAt) {
      existing.latestUpdatedAt = playerUpdatedAt;
    }
    const existingPlayerIdx = existing.players.findIndex(
      (entry) => entry.uid === player.uid,
    );
    if (existingPlayerIdx === -1) {
      existing.players.push(playerEntry);
    } else if (
      existing.players[existingPlayerIdx].discordLinked === undefined &&
      player.discordLinked !== undefined
    ) {
      existing.players[existingPlayerIdx].discordLinked = Boolean(
        player.discordLinked,
      );
    }
  }

  return Array.from(groups.values())
    .map((group) => {
      group.players.sort((a, b) => {
        if (a.startedAt !== b.startedAt) return a.startedAt < b.startedAt ? 1 : -1;
        return a.nickname.localeCompare(b.nickname, "vi");
      });
      return group;
    })
    .sort((a, b) => {
      if (a.players.length !== b.players.length) {
        return b.players.length - a.players.length;
      }
      if (a.latestUpdatedAt !== b.latestUpdatedAt) {
        return b.latestUpdatedAt - a.latestUpdatedAt;
      }
      return a.title.localeCompare(b.title, "vi");
    })
    .map(
      ({ latestUpdatedAt: _latest, explicitPlayMode: _explicit, ...group }) =>
        group,
    );
}

/**
 * Groups recent (<= 24h) sessions by game, omitting any user currently live in that same game.
 */
export function groupRecentPlayingByGame(
  recentPlayers: readonly RecentPlayingPlayer[] = [],
  livePlayers: readonly NowPlayingPlayer[] = [],
  nowMs = Date.now(),
): RecentPlayingGameGroup[] {
  const normalized = normalizeNowPlayingSnapshotEntries(livePlayers, recentPlayers);
  const livePairSet = new Set<string>();
  for (const player of normalized.players) {
    const rawKey = String(player?.gameKey || "").trim();
    if (!rawKey || !player?.uid) continue;
    livePairSet.add(`${player.uid}|${rawKey.toLowerCase()}`);
  }

  const groups = new Map<string, RecentPlayingGameGroup>();

  for (const player of normalized.recentPlayers) {
    const rawKey = String(player?.gameKey || "").trim();
    if (!rawKey || !player?.uid || !player?.title) continue;
    if (!Number.isFinite(player.endedAtMs)) continue;
    if (nowMs - player.endedAtMs > RECENT_PLAYING_TTL_MS) continue;

    const mapKey = rawKey.toLowerCase();
    if (livePairSet.has(`${player.uid}|${mapKey}`)) continue;

    const validSteamId = normalizeSteamId(player.steamId);
    const existing = groups.get(mapKey);

    if (!existing) {
      groups.set(mapKey, {
        gameKey: rawKey,
        title: player.title,
        steamId: validSteamId,
        coverUrl: player.coverUrl || null,
        bannerUrl: player.bannerUrl || null,
        lastPlayedAt: player.endedAt,
        lastPlayedAtMs: player.endedAtMs,
        players: [
          {
            uid: player.uid,
            nickname: player.nickname,
            avatarUrl: player.avatarUrl ?? null,
            shopLook: player.shopLook,
            startedAt: player.startedAt,
            endedAt: player.endedAt,
          },
        ],
      });
      continue;
    }

    if (!existing.coverUrl && player.coverUrl) {
      existing.coverUrl = player.coverUrl;
    }
    if (!existing.bannerUrl && player.bannerUrl) {
      existing.bannerUrl = player.bannerUrl;
    }
    if (!existing.steamId && validSteamId) {
      existing.steamId = validSteamId;
    }
    if (player.endedAtMs > existing.lastPlayedAtMs) {
      existing.lastPlayedAtMs = player.endedAtMs;
      existing.lastPlayedAt = player.endedAt;
    }
    const existingPlayerIdx = existing.players.findIndex(
      (entry) => entry.uid === player.uid,
    );
    if (existingPlayerIdx === -1) {
      existing.players.push({
        uid: player.uid,
        nickname: player.nickname,
        avatarUrl: player.avatarUrl ?? null,
        shopLook: player.shopLook,
        startedAt: player.startedAt,
        endedAt: player.endedAt,
      });
    } else if (existing.players[existingPlayerIdx].endedAt < player.endedAt) {
      existing.players[existingPlayerIdx] = {
        uid: player.uid,
        nickname: player.nickname,
        avatarUrl: player.avatarUrl ?? null,
        shopLook: player.shopLook,
        startedAt: player.startedAt,
        endedAt: player.endedAt,
      };
    }
  }

  return Array.from(groups.values())
    .map((group) => {
      group.players.sort((a, b) => {
        if (a.endedAt !== b.endedAt) return a.endedAt < b.endedAt ? 1 : -1;
        return a.nickname.localeCompare(b.nickname, "vi");
      });
      return group;
    })
    .sort((a, b) => {
      if (a.lastPlayedAtMs !== b.lastPlayedAtMs) {
        return b.lastPlayedAtMs - a.lastPlayedAtMs;
      }
      if (a.players.length !== b.players.length) {
        return b.players.length - a.players.length;
      }
      return a.title.localeCompare(b.title, "vi");
    });
}
