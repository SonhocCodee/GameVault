import React, { useEffect, useMemo, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import type { WishlistSearchResult } from '../../shared/types.js';
import { isNonSteamSearchResult } from '../../shared/catalog-search.js';
import { proxyIgdbImageUrl } from '../community/client.ts';
import { getCatalogThumbSrc, getSteamThumbFallbacks } from '../utils/catalog-thumb.js';

interface CatalogThumbProps {
  item: Pick<WishlistSearchResult, 'name' | 'appId' | 'source' | 'headerUrl' | 'posterUrl'>;
  className?: string;
}

/**
 * Search-result thumbnail with:
 * - Animated skeleton placeholder while loading (no flat black rectangle)
 * - Fast multi-CDN fallback for Steam (Akamai -> Cloudflare -> Fastly -> capsules)
 * - Worker proxy fallback for IGDB Non-Steam images
 * - Subtle Gamepad icon fallback if every source fails
 */
export const CatalogThumb: React.FC<CatalogThumbProps> = ({ item, className = '' }) => {
  const isNonSteam = isNonSteamSearchResult(item);

  const candidates = useMemo(() => {
    const primary = getCatalogThumbSrc(item);
    if (isNonSteam) {
      if (!primary) return [];
      const proxied = proxyIgdbImageUrl(primary);
      return proxied && proxied !== primary ? [primary, proxied] : [primary];
    }
    const list: string[] = [];
    if (primary) list.push(primary);
    if (typeof item.appId === 'number' && item.appId > 0) {
      for (const url of getSteamThumbFallbacks(item.appId)) {
        if (!list.includes(url)) list.push(url);
      }
    }
    return list;
  }, [isNonSteam, item.appId, item.headerUrl, item.posterUrl]);

  const candidatesKey = candidates.join('|');
  const [attemptIndex, setAttemptIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setAttemptIndex(0);
    setLoaded(false);
  }, [candidatesKey]);

  const currentSrc = candidates[attemptIndex];
  const failedAll = !currentSrc;

  return (
    <div
      className={`relative shrink-0 overflow-hidden bg-amd-dark ${className}`}
    >
      {!loaded && !failedAll && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#1b2030] via-[#252c40] to-[#141824] animate-pulse"
        >
          <Gamepad2 className="h-4 w-4 text-amd-muted/40" />
        </div>
      )}
      {failedAll ? (
        <div
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center bg-[#151924] text-amd-muted/50"
        >
          <Gamepad2 className="h-4 w-4" />
        </div>
      ) : (
        <img
          src={currentSrc}
          alt={item.name}
          decoding="async"
          className={`h-full w-full object-cover transition-opacity duration-200 ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false);
            setAttemptIndex((prev) => prev + 1);
          }}
        />
      )}
    </div>
  );
};
