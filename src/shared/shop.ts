import gameSets from './shop-game-sets.json' with { type: 'json' };

export const SHOP_REWARDS = {
  playSteps: [
    { minutes: 15, coins: 8 }, { minutes: 30, coins: 6 }, { minutes: 60, coins: 6 },
  ],
  postCoins: 10,
  interactionCoins: 2,
  interactionDailyCap: 10,
  weeklySteps: [{ days: 3, coins: 30 }, { days: 5, coins: 30 }],
  weeklyTopCoins: [50, 40, 30, 20, 10],
  onboarding: { library: 10, play: 15, equip: 5, community: 12, like: 8 },
  hourSteps: [
    { hours: 10, coins: 20 }, { hours: 50, coins: 40 },
    { hours: 100, coins: 60 }, { hours: 500, coins: 100 },
  ],
  daySteps: [{ days: 30, coins: 50 }, { days: 100, coins: 100 }, { days: 365, coins: 200 }],
} as const;

export const SHOP_DAY_SECONDS = 86_400;
export const SHOP_DAY_OFFSET = 7 * 3600;
export const SHOP_PLAY_WINDOW = 48 * 3600;

export const shopDayNumber = (second: number) => Math.floor((second + SHOP_DAY_OFFSET) / SHOP_DAY_SECONDS);
export const shopDayKey = (day: number) => new Date(day * SHOP_DAY_SECONDS * 1000).toISOString().slice(0, 10);

export const SHOP_PUBLIC_SLOTS = ['avatar', 'frame', 'banner', 'name'] as const;
export type ShopSlot = typeof SHOP_PUBLIC_SLOTS[number];
export type ShopCategory = ShopSlot | 'theme';
export type ShopLook = Partial<Record<ShopSlot, string>>;

export const SHOP_THEMES = [
  { id: 'neon', name: 'Phòng Máy Neon', description: 'Than chì, lưới mờ và điểm sáng hồng điện', price: 0, art: 0, colors: ['#121019', '#201727', '#302039', '#ef67c8', '#62506b', '#cab4d2', '#faf2f8'] },
  { id: 'rain-library', name: 'Thư Viện Mưa', description: 'Xanh rêu, mưa thưa và điểm nhấn ngọc', price: 360, art: 4, colors: ['#101925', '#172831', '#23393b', '#7be5be', '#4a6864', '#a8c7c0', '#f0f9f4'] },
  { id: 'retro', name: 'Hồ Sơ Retro', description: 'Giấy kem, nét mực và cam đất', price: 400, art: 6, colors: ['#f1e6d2', '#fff5e3', '#eddbc4', '#8c3a20', '#ab8f77', '#645044', '#302319'] },
  { id: 'orbital', name: 'Trạm Quỹ Đạo', description: 'Bản đồ sao, nền xanh đêm và ánh bạc', price: 460, art: 1, colors: ['#10172a', '#18243a', '#253450', '#99c8fb', '#526580', '#b4c5dd', '#eff5ff'] },
  { id: 'forge', name: 'Lò Rèn', description: 'Đá đen, kim loại và ánh hổ phách', price: 520, art: 2, colors: ['#1b1411', '#2a2019', '#3d2c21', '#ffc16f', '#725540', '#d3b49a', '#fff1e0'] },
] as const;

export interface ShopItem {
  id: string;
  category: ShopCategory;
  name: string;
  collection: string;
  price: number;
  art: number;
  colors: readonly string[];
  description?: string;
  gameSetId?: string;
  image?: string;
  video?: string;
  pattern?: string;
  frameInset?: string;
}

export const SHOP_LEGACY_ITEMS: readonly ShopItem[] = SHOP_THEMES.map(({ id, ...theme }) => ({
  ...theme, id: `theme-${id}`, category: 'theme' as const, collection: theme.name,
}));

type GameSetCategory = 'avatar' | 'frame' | 'banner' | 'theme';
type GameSetMedia = 'avatar' | 'frame' | 'banner' | 'wallpaper' | 'video';
interface GameSetDef {
  id: string; title: string; steamAppId?: number; sourceUrl?: string;
  colors: string[];
  media?: GameSetMedia[];      // omitted = every media file exists
  pattern?: string;            // CSS background-image layers, used when the theme has no wallpaper
  items: Partial<Record<GameSetCategory, { name: string; price: number; description?: string; inset?: string }>>;
  extraAvatars?: Array<{ id: string; name: string; price: number; image: string; description?: string }>;
}
const GAME_SETS = gameSets as GameSetDef[];
const ALL_GAME_SET_MEDIA: readonly GameSetMedia[] = ['avatar', 'frame', 'banner', 'wallpaper', 'video'];

const gameSetMedia = { avatar: 'avatar.webp', frame: 'frame.png', banner: 'banner.webp', theme: 'wallpaper.webp' } as const;
const gameSetCategories = ['avatar', 'frame', 'banner', 'theme'] as const;

export const SHOP_GAME_ITEMS: readonly ShopItem[] = GAME_SETS.flatMap((set) => {
  const folder = `shop/sets/${set.id}`;
  const media = new Set(set.media ?? ALL_GAME_SET_MEDIA);
  const baseItems = gameSetCategories.flatMap((category): ShopItem[] => {
    const def = set.items[category];
    if (!def) return [];
    const imageKey: GameSetMedia = category === 'theme' ? 'wallpaper' : category;
    return [{
      name: def.name,
      price: def.price,
      ...(def.description ? { description: def.description } : {}),
      id: `${category}-${set.id}`,
      category,
      collection: set.title,
      gameSetId: set.id,
      art: 0,
      colors: set.colors,
      ...(media.has(imageKey) ? { image: `${folder}/${gameSetMedia[category]}` } : {}),
      ...(category === 'theme' && media.has('video') ? { video: `${folder}/wallpaper.webm` } : {}),
      ...(category === 'theme' && set.pattern ? { pattern: set.pattern } : {}),
      ...(category === 'frame' && def.inset ? { frameInset: def.inset } : {}),
    }];
  });
  const extras: ShopItem[] = (set.extraAvatars ?? []).map((extra) => ({
    id: extra.id,
    category: 'avatar',
    name: extra.name,
    collection: set.title,
    gameSetId: set.id,
    price: extra.price,
    art: 0,
    colors: set.colors,
    image: `${folder}/${extra.image}`,
    ...(extra.description ? { description: extra.description } : {}),
  }));
  return [...baseItems, ...extras];
});

/** CSS background-image for a game theme that has no wallpaper yet. */
export function shopThemeWall(item: Pick<ShopItem, 'colors' | 'pattern'>): string {
  const [base, surface, hover, accent] = item.colors;
  return [
    item.pattern,
    `radial-gradient(ellipse 70% 55% at 85% 0%, ${accent}24, transparent 70%)`,
    `radial-gradient(ellipse 65% 60% at 0% 100%, ${hover}, transparent 72%)`,
    `linear-gradient(165deg, ${surface}, ${base} 62%)`,
  ].filter(Boolean).join(', ');
}

export const SHOP_ITEMS: readonly ShopItem[] = [...SHOP_LEGACY_ITEMS, ...SHOP_GAME_ITEMS];
const itemsById = new Map(SHOP_ITEMS.map((item) => [item.id, item]));

export function shopItem(id?: string | null, category?: ShopCategory): ShopItem | undefined {
  if (!id) return;
  const item = itemsById.get(id);
  return item && (!category || item.category === category) ? item : undefined;
}

export interface ShopWindow { start: number; end: number }

export interface ShopStats {
  coinsIssued: number;
  coinsSpent: number;
  referralsPaid: number;
  referralsReturning: number;
  daysToFirstPurchase: number | null;
  weeklyContributors: number;
  publicPurchases: number;
  publicEquipped: number;
}

export interface ShopState {
  missions?: { weeklyDays: number; totalMinutes: number; activeDays: number; onboarding: string[] };
  day: string;
  balance: number;
  owned: string[];
  look: ShopLook;
  playMinutes: number;
  posts: number;
  comments: number;
  received: number;
  given: number;
  history: { id: string; reason: string; amount: number; createdAt: string; itemId: string | null }[];
}
