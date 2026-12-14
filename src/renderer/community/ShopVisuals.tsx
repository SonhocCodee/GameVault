import React, { useEffect, useRef } from 'react';
import { shopItem, shopThemeWall, type ShopItem } from '../../shared/shop.ts';
import './shop.css';

const assets = `${import.meta.env.BASE_URL}shop/`;
let motionObserver: IntersectionObserver | undefined;

function useVisibleMotion() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      node.dataset.play = 'true';
      return;
    }
    motionObserver ??= new IntersectionObserver((entries) => {
      entries.forEach(({ target, isIntersecting }) => { (target as HTMLElement).dataset.play = String(isIntersecting); });
    });
    motionObserver.observe(node);
    return () => motionObserver?.unobserve(node);
  }, []);
  return ref;
}

export function bannerArtStyle(item: ShopItem): React.CSSProperties {
  if (item.image) return { backgroundImage: `url(${import.meta.env.BASE_URL}${item.image})`, backgroundPosition: 'center', backgroundSize: 'cover' };
  if (item.gameSetId) return { backgroundImage: shopThemeWall(item), backgroundPosition: 'center', backgroundSize: 'cover' };
  const { art } = item;
  return {
    backgroundImage: `url(${assets}banners.png)`,
    backgroundPosition: `${(art % 2) * 100}% ${Math.floor(art / 2) * 25}%`,
  };
}

function colors(item: ShopItem): React.CSSProperties {
  return { '--shop-a': item.colors[0], '--shop-b': item.colors[1], '--shop-c': item.colors[2] } as React.CSSProperties;
}

export function ShopAvatarArt({ item, size }: { item: ShopItem; size: number }) {
  return <span aria-hidden="true" className="gv-avatar gv-shop-avatar-art" style={{
    width: size, height: size,
    ...(item.image ? bannerArtStyle(item) : {
      backgroundImage: `url(${assets}avatars.png)`,
      backgroundPosition: `${(item.art % 5) * 25}% ${Math.floor(item.art / 5) * 100}%`,
    }),
  }} />;
}

export function ShopAvatarFrame({ item, children }: { item: ShopItem; children: React.ReactNode }) {
  const ref = useVisibleMotion();
  if (item.image) return <span className="gv-shop-frame">
    {children}
    <span
      className="gv-shop-frame-image"
      aria-hidden="true"
      style={{ ...bannerArtStyle(item), ...(item.frameInset ? { inset: item.frameInset } : {}) }}
    />
  </span>;
  return <span ref={ref} className="gv-shop-frame gv-shop-motion" data-art={item.art} style={colors(item)}>
    <span className="gv-shop-frame-ink" aria-hidden="true" />
    {children}
  </span>;
}

export function ShopBanner({ item, theme = false }: { item: ShopItem; theme?: boolean }) {
  const ref = useVisibleMotion();
  const still = theme || Boolean(item.image);
  return <span ref={ref} className={`gv-shop-banner gv-shop-motion${still ? ' gv-shop-banner-static' : ''}`} data-art={item.art} aria-hidden="true" style={still ? undefined : colors(item)}>
    <span className="gv-shop-banner-art" style={bannerArtStyle(item)} />
    {!still && <span className="gv-shop-banner-flow" />}
  </span>;
}

function AnimatedName({ item, children }: { item: ShopItem; children: React.ReactNode }) {
  const ref = useVisibleMotion();
  return <span className="gv-shop-rgb gv-shop-motion" ref={ref} style={colors(item)}>{children}</span>;
}

export function ShopName({ itemId, children }: { itemId?: string; children: React.ReactNode }) {
  const item = shopItem(itemId, 'name');
  return item ? <AnimatedName item={item}>{children}</AnimatedName> : <>{children}</>;
}
