import { useEffect, useState } from 'react';
import { shopItem, shopThemeWall } from '../shared/shop.ts';
import { DEV_SHOP_PLAYER } from './community/dev-shop.ts';

const eventName = 'gv-app-theme';
const key = (uid: string) => `${import.meta.env.DEV ? 'gamevault.dev.theme' : 'gamevault.theme'}.${uid}`;
const tokens = ['base', 'surface', 'hover', 'accent', 'border', 'muted', 'ink'];

export function getShopTheme(uid: string): string | null {
  return localStorage.getItem(key(uid));
}

export function setShopTheme(uid: string, itemId: string | null) {
  if (itemId) localStorage.setItem(key(uid), itemId);
  else localStorage.removeItem(key(uid));
  previewShopTheme(uid, itemId);
}

export function previewShopTheme(uid: string, itemId: string | null) {
  window.dispatchEvent(new CustomEvent(eventName, { detail: { uid, itemId } }));
}

export interface ThemeDemoRequest {
  uid?: string | null;
  itemId: string;
  name: string;
  durationMs?: number;
}

export const THEME_DEMO_EVENT = 'gv-theme-demo-start';

export function startMainScreenThemeDemo(detail: ThemeDemoRequest) {
  window.dispatchEvent(new CustomEvent<ThemeDemoRequest>(THEME_DEMO_EVENT, { detail }));
}

export function useShopTheme(uid?: string | null): { hasTheme: boolean; hasVideo: boolean } {
  const owner = uid || (import.meta.env.DEV ? DEV_SHOP_PLAYER.uid : null);
  const [meta, setMeta] = useState<{ hasTheme: boolean; hasVideo: boolean }>(() => {
    const initial = owner ? shopItem(getShopTheme(owner), 'theme') : undefined;
    return { hasTheme: Boolean(initial), hasVideo: Boolean(initial?.video) };
  });

  useEffect(() => {
    const root = document.documentElement;
    function apply(id: string | null) {
      const theme = shopItem(id, 'theme');
      if (theme) {
        root.dataset.gamevaultTheme = theme.id;
        if (theme.gameSetId) root.dataset.gvFinish = 'game';
        else delete root.dataset.gvFinish;
        if (theme.video) root.dataset.gvVideo = 'true';
        else delete root.dataset.gvVideo;
        setMeta({ hasTheme: true, hasVideo: Boolean(theme.video) });
        tokens.forEach((token, index) => root.style.setProperty(`--gv-app-${token}`, theme.colors[index]));
        root.style.setProperty(
          '--gv-app-wall',
          theme.image
            ? `url(${import.meta.env.BASE_URL}${theme.image})`
            : theme.gameSetId
              ? shopThemeWall(theme)
              : `url(${import.meta.env.BASE_URL}shop/banners.png)`,
        );
        root.style.setProperty(
          '--gv-app-wall-position',
          theme.image || theme.gameSetId ? 'center' : `${(theme.art % 2) * 100}% ${Math.floor(theme.art / 2) * 25}%`,
        );
      } else {
        delete root.dataset.gamevaultTheme;
        delete root.dataset.gvFinish;
        delete root.dataset.gvVideo;
        setMeta({ hasTheme: false, hasVideo: false });
        [...tokens, 'wall', 'wall-position'].forEach((token) => root.style.removeProperty(`--gv-app-${token}`));
      }
    }
    apply(owner ? getShopTheme(owner) : null);
    const change = (event: Event) => {
      const detail = (event as CustomEvent<{ uid: string; itemId: string | null }>).detail;
      if ((owner && detail?.uid === owner) || (!owner && detail?.uid === '__preview__')) {
        apply(detail.itemId);
      }
    };
    window.addEventListener(eventName, change);
    return () => {
      window.removeEventListener(eventName, change);
      apply(null);
    };
  }, [owner]);

  return meta;
}
