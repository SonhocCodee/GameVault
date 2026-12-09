import type { NowPlayingGameGroup } from "../../shared/community-live.ts";
import { qualifyCommunityUrl } from "./client.ts";

export interface NowPlayingArtwork {
  posterUrl: string;
  bannerUrl: string;
  backdropUrl: string;
  cardPosterUrl: string;
  blurBackdrop: boolean;
}

const LANDSCAPE_GAME_ART_RE =
  /(?:^|\/)(?:header|capsule_\d+x\d+|library_hero|page_bg_generated[^/]*)\.(?:jpe?g|png|webp)(?:[?#].*)?$/i;

export function isLandscapeGameArtUrl(url: string): boolean {
  if (!url || typeof url !== "string") return false;
  return LANDSCAPE_GAME_ART_RE.test(url.trim());
}

export function resolveNowPlayingArtwork(
  group: Pick<NowPlayingGameGroup, "coverUrl" | "bannerUrl" | "steamId">,
  publicBase: string,
  qualifyUrl?: (url: string) => string,
): NowPlayingArtwork {
  const qualify = (raw: string) =>
    qualifyUrl ? qualifyUrl(raw) : qualifyCommunityUrl(publicBase, raw);

  const rawCover = typeof group.coverUrl === "string" ? group.coverUrl.trim() : "";
  const posterUrl = rawCover ? qualify(rawCover) : "";

  const rawBanner = typeof group.bannerUrl === "string" ? group.bannerUrl.trim() : "";
  const explicitBannerUrl = rawBanner ? qualify(rawBanner) : "";

  const steamId =
    typeof group.steamId === "number" &&
    Number.isInteger(group.steamId) &&
    group.steamId > 0 &&
    group.steamId < 2147483647
      ? group.steamId
      : null;

  const isLandscapeCover = Boolean(posterUrl && isLandscapeGameArtUrl(posterUrl));
  const bannerUrl =
    explicitBannerUrl ||
    (steamId
      ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${steamId}/header.jpg`
      : isLandscapeCover
        ? posterUrl
        : "");

  const backdropUrl = bannerUrl || posterUrl;
  const blurBackdrop = !bannerUrl && Boolean(posterUrl);
  const cardPosterUrl = posterUrl && !isLandscapeCover ? posterUrl : "";

  return {
    posterUrl,
    bannerUrl,
    backdropUrl,
    cardPosterUrl,
    blurBackdrop,
  };
}
