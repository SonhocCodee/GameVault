import type React from 'react';
import type { WishlistSearchResult } from '../../shared/types.js';
import { proxyIgdbImageUrl } from '../community/client.ts';

/** Returns the direct thumbnail URL first (avoiding upfront Worker proxy traffic). */
export function getCatalogThumbSrc(
  item: Pick<WishlistSearchResult, 'headerUrl' | 'posterUrl'>
): string {
  return item.headerUrl || item.posterUrl || '';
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
