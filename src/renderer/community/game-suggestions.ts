import type { CommunityAdapter, GameRanking } from "../../shared/community.ts";
import type { CommunityTabCache } from "./tab-cache.ts";

export type GameSuggestion = Pick<GameRanking,
  "gameKey" | "title" | "coverUrl" | "steamId" | "reviewCount" | "averageScore">;

export async function findGameSuggestions(
  api: CommunityAdapter,
  cache: CommunityTabCache,
  query: string,
): Promise<GameSuggestion[]> {
  const term = query.trim().toLowerCase();
  if (term.length < 2) return [];
  const { items } = await cache.read("ranking:suggestions",
    () => api.request<{ items: GameSuggestion[] }>("/game-suggestions"),
    { ttlMs: 180_000 },
  );
  const pubg = /^(pubg|bubg|bupg|bugb)(\s+.*)?$/.test(term);
  return items.filter(game => pubg
    ? game.steamId === 578080 || game.gameKey === "578080" || game.title.toLowerCase().includes("pubg")
    : game.title.toLowerCase().includes(term)
  ).slice(0, 6);
}
