import type { CommunityAdapter, PublicProfile } from '../../shared/community.ts';
import type { ReferralState } from '../../shared/referrals.ts';
import { SHOP_GAME_ITEMS, SHOP_ITEMS, SHOP_PUBLIC_SLOTS, shopItem, type ShopLook, type ShopSlot, type ShopState } from '../../shared/shop.ts';

export const DEV_SHOP_PLAYER: PublicProfile = {
  uid: 'gamevault-dev-player', nickname: 'Người chơi thử', bio: '', shareLibrary: false,
};

const lookKey = (uid: string) => `gamevault.dev.shop.${uid}`;

export function readDevShopLook(uid: string, storage: Storage): ShopLook {
  const look: ShopLook = {};
  try {
    const saved = JSON.parse(storage.getItem(lookKey(uid)) ?? '{}');
    for (const slot of SHOP_PUBLIC_SLOTS) {
      if (shopItem(saved?.[slot], slot)) look[slot] = saved[slot];
    }
  } catch { /* A fresh local wardrobe works even if browser storage is unavailable. */ }
  return look;
}

export function createDevShopAdapter(api: CommunityAdapter, uid: string, storage: Storage): CommunityAdapter {
  const items = SHOP_GAME_ITEMS.map((item) => ({ ...item, price: 0 }));
  const owned = SHOP_ITEMS.map((item) => item.id);
  let unsavedLook: ShopLook | undefined;
  const currentLook = () => unsavedLook ?? readDevShopLook(uid, storage);
  const referrals: ReferralState = {
    code: 'GV-DEMO1234', eligibleUntil: new Date(Date.now() + 7 * 86400000).toISOString(),
    incoming: null, outgoing: [], total: 0, earned: 0,
  };

  function snapshot(): ShopState {
    return {
      day: new Date().toISOString().slice(0, 10), balance: 0, owned, look: currentLook(),
      playMinutes: 0, posts: 0, comments: 0, received: 0, given: 0, history: [],
    };
  }

  return {
    ...api,
    async request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
      if (path === '/shop/catalog' && method === 'GET') return { enabled: true, items } as T;
      if (path === '/shop/me' && method === 'GET') return snapshot() as T;
      if (path === '/shop/referrals') {
        if (method === 'POST') {
          if (referrals.incoming) throw new Error('Bạn đã xác nhận mã giới thiệu.');
          referrals.incoming = {
            name: 'Bạn chơi thử', status: 'pending', minutes: 0, days: 0, hasGame: false,
            createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 14 * 86400000).toISOString(),
          };
        }
        return { ...referrals } as T;
      }
      if (path === '/shop/purchase' && method === 'POST') return snapshot() as T;
      if (path === '/shop/equip' && method === 'PUT') {
        const { slot, itemId } = (body ?? {}) as { slot: ShopSlot; itemId: string | null };
        if (!SHOP_PUBLIC_SLOTS.includes(slot) || (itemId !== null && !shopItem(itemId, slot))) {
          throw new Error('Trang bị thử không hợp lệ.');
        }
        const look = { ...currentLook() };
        if (itemId === null) delete look[slot];
        else look[slot] = itemId;
        try {
          storage.setItem(lookKey(uid), JSON.stringify(look));
          unsavedLook = undefined;
        } catch { unsavedLook = look; }
        return snapshot() as T;
      }
      return api.request<T>(path, method, body);
    },
  };
}
