import type { CommunityAdapter, GameRanking, Page } from "../../shared/community.ts";

const RANKING_CACHE_MS = 60_000;
const MAX_ENTRIES = 32;

export function createRankingCache(api: CommunityAdapter) {
  type Result = Page<GameRanking>;
  type Entry = { result: Promise<Result>; expiresAt: number };
  const entries = new Map<string, Entry>();
  return {
    clear: () => entries.clear(),
    read(path: string, refresh = false): Promise<Result> {
      const existing = entries.get(path);
      if (!refresh && existing && existing.expiresAt > Date.now()) return existing.result;
      entries.delete(path);
      const result = api.request<Result>(path);
      const entry = { result, expiresAt: Infinity };
      entries.set(path, entry);
      if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
      void result.then(
        () => { entry.expiresAt = Date.now() + RANKING_CACHE_MS; },
        () => { if (entries.get(path) === entry) entries.delete(path); },
      );
      return result;
    },
  };
}
