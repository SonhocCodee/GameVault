import type { CommunityAdapter, SharedLibraryGame } from "../../shared/community.ts";
import type { Game } from "../../shared/types.ts";

export function gameToPublic(game: Game): SharedLibraryGame {
  return {
    gameKey:
      game.steam_id && game.steam_id > 0
        ? String(game.steam_id)
        : `t_${game.title.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
    title: game.title,
    steamId: game.steam_id && game.steam_id > 0 ? game.steam_id : null,
    coverUrl: game.cover_url,
    bannerUrl: game.banner_url,
    status: game.status,
    playtimeMinutes: game.playtime_minutes,
    recordedPlaytimeMinutes: game.recorded_playtime_minutes ?? game.playtime_minutes,
    localGameId: game.id,
  };
}

const COMMUNITY_PROFILE_SYNC_COOLDOWN_MS = 3 * 60 * 1000;
let lastCommunityProfileSyncAt = 0;

export function createDesktopAdapter(publicBase: string): CommunityAdapter {
  return {
    publicBase,
    request: async <T,>(
      path: string,
      method = "GET",
      body?: unknown,
    ): Promise<T> => {
      if (method === "GET" && path === "/me") {
        const now = Date.now();
        if (now - lastCommunityProfileSyncAt >= COMMUNITY_PROFILE_SYNC_COOLDOWN_MS) {
          lastCommunityProfileSyncAt = now;
          void window.electronAPI.syncLibrary?.().catch(() => {});
        }
      }
      return window.electronAPI.communityRequest!<T>(
        `/api/community${path}`,
        method,
        body,
      );
    },
    upload: async (file: File) =>
      window.electronAPI.communityUploadImage!(
        await file.arrayBuffer(),
        file.type,
      ),
    signIn: async () => {
      if (!document.querySelector("[data-navbar-sign-in]")) {
        document.querySelector<HTMLButtonElement>('[aria-label="Menu tài khoản"]')?.click();
      }
      document
        .querySelector<HTMLButtonElement>("[data-navbar-sign-in]")
        ?.focus();
      throw new Error("Use the top-right account menu to sign in");
    },
  };
}
