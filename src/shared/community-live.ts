import type { ShopLook } from "./shop.ts";

export interface CommunityPostCreated {
  type: "post-created";
  postId: string;
  sequence: number;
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
  startedAt: string;
  updatedAt: number;
}

export interface NowPlayingGameGroup {
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl: string | null;
  players: Array<{
    uid: string;
    nickname: string;
    avatarUrl: string | null;
    shopLook?: ShopLook;
    startedAt: string;
  }>;
}

export interface CommunityNowPlayingSnapshot {
  type: "now-playing";
  players: NowPlayingPlayer[];
  totalPlayers: number;
  totalGames: number;
}

export const COMMUNITY_LIVE_PATH = "/api/community/live";
export const COMMUNITY_NOW_PLAYING_PATH = "/api/community/now-playing";
export const COMMUNITY_LIVE_REPLAY_LIMIT = 30;
export const COMMUNITY_POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const NOW_PLAYING_TTL_MS = 25 * 60 * 1000;
export const NOW_PLAYING_REFRESH_MS = 15 * 60 * 1000;
export const NOW_PLAYING_MAX_ENTRIES = 200;

export function groupNowPlayingByGame(
  players: readonly NowPlayingPlayer[],
): NowPlayingGameGroup[] {
  const groups = new Map<
    string,
    NowPlayingGameGroup & { latestUpdatedAt: number }
  >();

  for (const player of players) {
    const rawKey = String(player?.gameKey || "").trim();
    if (!rawKey || !player?.uid || !player?.title) continue;
    const mapKey = rawKey.toLowerCase();
    const existing = groups.get(mapKey);
    const validSteamId =
      typeof player.steamId === "number" &&
      Number.isInteger(player.steamId) &&
      player.steamId > 0 &&
      player.steamId < 2147483647
        ? player.steamId
        : null;
    const playerUpdatedAt = Number.isFinite(player.updatedAt) ? player.updatedAt : 0;

    if (!existing) {
      groups.set(mapKey, {
        gameKey: rawKey,
        title: player.title,
        steamId: validSteamId,
        coverUrl: player.coverUrl || null,
        latestUpdatedAt: playerUpdatedAt,
        players: [
          {
            uid: player.uid,
            nickname: player.nickname,
            avatarUrl: player.avatarUrl ?? null,
            shopLook: player.shopLook,
            startedAt: player.startedAt,
          },
        ],
      });
      continue;
    }

    if (!existing.coverUrl && player.coverUrl) {
      existing.coverUrl = player.coverUrl;
    }
    if (!existing.steamId && validSteamId) {
      existing.steamId = validSteamId;
    }
    if (playerUpdatedAt > existing.latestUpdatedAt) {
      existing.latestUpdatedAt = playerUpdatedAt;
    }
    if (!existing.players.some((entry) => entry.uid === player.uid)) {
      existing.players.push({
        uid: player.uid,
        nickname: player.nickname,
        avatarUrl: player.avatarUrl ?? null,
        shopLook: player.shopLook,
        startedAt: player.startedAt,
      });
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
    .map(({ latestUpdatedAt: _latest, ...group }) => group);
}
