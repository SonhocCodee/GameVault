import { createTabCache } from "./tab-cache.ts";
import type { CommunityAdapter, GameRanking, Page } from "../../shared/community.ts";

const RANKING_CACHE_MS = 60_000;

export function createRankingCache(api: CommunityAdapter, cache = createTabCache()) {
  return {
    clear: () => cache.invalidate("ranking:"),
    read(path: string, refresh = false) {
      return cache.read("ranking:" + path, () => api.request<Page<GameRanking>>(path), {
        ttlMs: RANKING_CACHE_MS, refresh,
      });
    },
  };
}
