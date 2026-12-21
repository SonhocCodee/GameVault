import type React from 'react';
import type { WishlistSearchResult } from '../../shared/types.js';
import { isNonSteamSearchResult } from '../../shared/catalog-search.js';
import { proxyIgdbImageUrl } from '../community/client.ts';

/**
 * Multi-CDN fallback chain for Steam search thumbnails.
 * Akamai and Cloudflare respond consistently faster in regions where
 * shared.fastly.steamstatic.com stalls or times out.
 */
export function getSteamThumbFallbacks(appId: number): string[] {
  return [
    `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
    `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`,
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
    `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_231x87.jpg`,
    `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_sm_120.jpg`,
  ];
}

/** Returns the direct thumbnail URL first (avoiding upfront Worker proxy traffic). */
export function getCatalogThumbSrc(
  item: Pick<WishlistSearchResult, 'headerUrl' | 'posterUrl'> &
    Partial<Pick<WishlistSearchResult, 'source' | 'appId'>>
): string {
  const raw = item.headerUrl || item.posterUrl || '';
  if (
    !isNonSteamSearchResult(item as WishlistSearchResult) &&
    typeof item.appId === 'number' &&
    item.appId > 0 &&
    /shared\.fastly\.steamstatic\.com\/store_item_assets\/steam\/apps\/\d+\/header\.jpg/i.test(raw)
  ) {
    return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${item.appId}/header.jpg`;
  }
  return raw;
}

/** Falls back to the Worker IGDB image proxy once if direct images.igdb.com fails. */
export function handleNonSteamImgError(
  e: React.SyntheticEvent<HTMLImageElement>
): void {
  const img = e.currentTarget;
  if (img.dataset.igdbProxyTried !== '1') {
    const proxied = proxyIgdbImageUrl(img.src);
    if (proxied && proxied !== img.src) {
      img.dataset.igdbProxyTried = '1';
      img.src = proxied;
      return;
    }
  }
  img.style.visibility = 'hidden';
}
