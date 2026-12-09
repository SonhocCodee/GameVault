import {
  DEFAULT_WORKER_API_BASE,
  qualifyCommunityUrl,
} from "./client.ts";

export interface InviteMediaGameInput {
  coverUrl?: string | null;
  bannerUrl?: string | null;
  steamId?: number | null;
}

export function resolveInviteDisplayUrl(
  raw?: string | null,
  publicBase: string = DEFAULT_WORKER_API_BASE,
  formatLocalUrl?: (url: string) => string,
): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return "";
  const qualified = qualifyCommunityUrl(publicBase, trimmed);
  if (qualified) return qualified;
  if (trimmed.startsWith("game-media://") || trimmed.startsWith("data:")) {
    return trimmed;
  }
  if (formatLocalUrl) {
    return formatLocalUrl(trimmed) || "";
  }
  return "";
}

export function buildInviteGameImageCandidates(
  game: InviteMediaGameInput,
  publicBase: string = DEFAULT_WORKER_API_BASE,
  formatLocalUrl?: (url: string) => string,
): string[] {
  const candidates: string[] = [];
  const push = (url: string) => {
    if (url && !candidates.includes(url)) {
      candidates.push(url);
    }
  };
  push(resolveInviteDisplayUrl(game.coverUrl, publicBase, formatLocalUrl));
  push(resolveInviteDisplayUrl(game.bannerUrl, publicBase, formatLocalUrl));
  if (
    typeof game.steamId === "number" &&
    Number.isInteger(game.steamId) &&
    game.steamId > 0 &&
    game.steamId < 2147483647
  ) {
    push(
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${game.steamId}/header.jpg`,
    );
    push(
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${game.steamId}/library_600x900_2x.jpg`,
    );
  }
  return candidates;
}
