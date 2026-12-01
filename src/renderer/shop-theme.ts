import { useEffect } from 'react';
import { shopItem } from '../shared/shop.ts';

const eventName = 'gv-app-theme';
const key = (uid: string) => `gamevault.theme.${uid}`;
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

export function useShopTheme(uid?: string | null) {
  useEffect(() => {
    const root = document.documentElement;
    function apply(id: string | null) {
      const theme = shopItem(id, 'theme');
      if (theme) {
        root.dataset.gamevaultTheme = theme.id;
        tokens.forEach((token, index) => root.style.setProperty(`--gv-app-${token}`, theme.colors[index]));
        root.style.setProperty('--gv-app-wall', `url(${import.meta.env.BASE_URL}shop/banners.png)`);
        root.style.setProperty('--gv-app-wall-position', `${(theme.art % 2) * 100}% ${Math.floor(theme.art / 2) * 25}%`);
      } else {
        delete root.dataset.gamevaultTheme;
        [...tokens, 'wall', 'wall-position'].forEach((token) => root.style.removeProperty(`--gv-app-${token}`));
      }
    }
    apply(uid ? getShopTheme(uid) : null);
    const change = (event: Event) => {
      const detail = (event as CustomEvent<{ uid: string; itemId: string | null }>).detail;
      if (uid && detail?.uid === uid) apply(detail.itemId);
    };
    window.addEventListener(eventName, change);
    return () => {
      window.removeEventListener(eventName, change);
      apply(null);
    };
  }, [uid]);
}
