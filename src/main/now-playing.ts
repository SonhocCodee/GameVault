import { NOW_PLAYING_REFRESH_MS } from '../shared/community-live.ts';
import { trackerExe } from '../shared/tracker-exe.ts';
import { normalizeGameClassification } from '../shared/game-classification.ts';
import { canonicalNonSteamGameKeyFromTitle } from '../shared/game-identity.ts';
import { isNonGameEntry } from '../shared/non-game-filter.ts';
import type { Game, GameClassification, TrackerStatus } from '../shared/types.js';
import { getAuthStatus } from './auth.ts';
import { sendCommunityNowPlaying } from './cloud-db.ts';
import { loadAppSettings } from './settings.ts';

export const DEFAULT_NOW_PLAYING_DEBOUNCE_MS = 3_000;

export function pickPrimaryNowPlayingGame(
  status: Pick<TrackerStatus, 'activeGames'> | null | undefined,
  resolveLocalGame: (gameId: number) => Game | null,
): { game: Pick<Game, 'title' | 'steam_id' | 'cover_url' | 'banner_url' | 'classification'>; startedAt?: Date } | null {
  const primary = status?.activeGames?.[0];
  if (!primary || !primary.title) return null;
  const localGame = primary.gameId > 0 ? resolveLocalGame(primary.gameId) : null;
  const parsedStart = primary.sessionStartTime ? Date.parse(primary.sessionStartTime) : NaN;
  const startedAt = Number.isFinite(parsedStart) ? new Date(parsedStart) : undefined;
  return {
    game: localGame ?? {
      title: primary.title,
      steam_id: undefined,
      cover_url: undefined,
      banner_url: undefined,
    },
    startedAt,
  };
}

export type NowPlayingPayload =
  | { playing: false }
  | {
      playing: true;
      exeName?: string;
      appVersion?: string;
      gameKey: string;
      title: string;
      steamId?: number | null;
      coverUrl?: string | null;
      bannerUrl?: string | null;
      classification?: GameClassification | null;
      startedAt?: string;
    };

export interface NowPlayingPublisherDeps {
  send: (payload: NowPlayingPayload) => Promise<void>;
  isLoggedIn: () => boolean;
  isSharingEnabled: () => boolean;
  debounceMs?: number;
  refreshMs?: number;
}

function sanitizeRemoteCoverUrl(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (/^\/api\/images\/[a-zA-Z0-9._-]+$/.test(trimmed)) return trimmed;
  return null;
}

export function buildNowPlayingPayload(
  game: Pick<Game, 'title' | 'steam_id' | 'cover_url' | 'banner_url' | 'classification'> | null | undefined,
  startedAt?: Date,
): (NowPlayingPayload & { playing: true }) | null {
  const title = typeof game?.title === 'string' ? game.title.trim() : '';
  if (!title) return null;
  const rawSteamId = game?.steam_id;
  const steamId =
    typeof rawSteamId === 'number' &&
    Number.isInteger(rawSteamId) &&
    rawSteamId > 0 &&
    rawSteamId < 2147483647
      ? rawSteamId
      : null;

  if (isNonGameEntry({ title, steamId })) {
    return null;
  }

  const gameKey = steamId ? String(steamId) : canonicalNonSteamGameKeyFromTitle(title);
  const classification = normalizeGameClassification(game?.classification);
  return {
    playing: true,
    gameKey,
    title,
    steamId,
    coverUrl: sanitizeRemoteCoverUrl(game?.cover_url),
    bannerUrl: sanitizeRemoteCoverUrl(game?.banner_url),
    ...(classification ? { classification } : {}),
    startedAt: (startedAt instanceof Date && !Number.isNaN(startedAt.getTime()) ? startedAt : new Date()).toISOString(),
  };
}

export class NowPlayingPublisher {
  private readonly deps: NowPlayingPublisherDeps;
  private readonly debounceMs: number;
  private readonly refreshMs: number;
  private publishedKey: string | null = null;
  private lastPayload: (NowPlayingPayload & { playing: true }) | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: NowPlayingPublisherDeps) {
    this.deps = deps;
    this.debounceMs = deps.debounceMs ?? DEFAULT_NOW_PLAYING_DEBOUNCE_MS;
    this.refreshMs = deps.refreshMs ?? NOW_PLAYING_REFRESH_MS;
  }

  private clearDebounce(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private clearRefresh(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private ensureRefreshTimer(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = setInterval(() => {
      if (!this.deps.isLoggedIn() || !this.deps.isSharingEnabled() || !this.lastPayload || !this.publishedKey) {
        void this.clearNow();
        return;
      }
      void this.deps.send(this.lastPayload);
    }, this.refreshMs);
    (this.refreshTimer as { unref?: () => void }).unref?.();
  }

  private async publish(payload: NowPlayingPayload & { playing: true }): Promise<void> {
    if (!this.deps.isLoggedIn() || !this.deps.isSharingEnabled()) return;
    this.publishedKey = payload.gameKey;
    this.ensureRefreshTimer();
    await this.deps.send(payload);
  }

  public syncActiveGame(
    game: Pick<Game, 'title' | 'steam_id' | 'cover_url' | 'banner_url' | 'classification'> | null | undefined,
    startedAt?: Date,
    options?: { immediate?: boolean; processName?: string | null; appVersion?: string },
  ): void {
    if (!this.deps.isLoggedIn() || !this.deps.isSharingEnabled() || !game) {
      void this.clearNow();
      return;
    }

    const payload = buildNowPlayingPayload(game, startedAt);
    if (!payload) {
      void this.clearNow();
      return;
    }

    const exe = trackerExe(options?.processName);
    if (exe) payload.exeName = exe;
    if (options?.appVersion) payload.appVersion = options.appVersion;
    if (this.publishedKey === payload.gameKey && this.lastPayload?.exeName === payload.exeName) {
      this.clearDebounce();
      this.lastPayload = payload;
      this.ensureRefreshTimer();
      return;
    }

    this.clearDebounce();
    this.lastPayload = payload;
    if (options?.immediate || this.debounceMs <= 0) {
      void this.publish(payload);
      return;
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.publish(payload);
    }, this.debounceMs);
    (this.debounceTimer as { unref?: () => void }).unref?.();
  }

  public async clearNow(): Promise<void> {
    this.clearDebounce();
    this.clearRefresh();
    const hadPublished = this.publishedKey !== null;
    this.publishedKey = null;
    this.lastPayload = null;
    if (hadPublished && this.deps.isLoggedIn()) {
      await this.deps.send({ playing: false });
    }
  }
}

let publisherInstance: NowPlayingPublisher | null = null;

export function getNowPlayingPublisher(): NowPlayingPublisher {
  if (!publisherInstance) {
    publisherInstance = new NowPlayingPublisher({
      send: sendCommunityNowPlaying,
      isLoggedIn: () => getAuthStatus().loggedIn,
      isSharingEnabled: () => loadAppSettings().shareNowPlayingEnabled !== false,
    });
  }
  return publisherInstance;
}
