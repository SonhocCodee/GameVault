export const SHOP_REWARDS = {
  playMinutes: 30, playMaxMinutes: 120, playCoins: 6,
  postCoins: 10, postLimit: 1, commentCoins: 3, commentLimit: 2,
  likeGiven: 1, likeReceived: 3,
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

const collections = [
  ['arcade', 'Arcade', 'Mèo máy pixel', 'Điểm sáng chạy viền', 'Lưới arcade', ['#ff78cb', '#c793ff', '#73bbff']],
  ['orbit', 'Quỹ Đạo', 'Robot thám hiểm', 'Vệ tinh quay', 'Hành tinh xanh', ['#83c6ff', '#e0e6ff', '#c0a2ff']],
  ['ember', 'Than Hồng', 'Cáo lửa', 'Tàn lửa bay', 'Dòng dung nham', ['#ff8585', '#ffad61', '#ffe083']],
  ['abyss', 'Biển Sâu', 'Cá đèn lồng', 'Vòng bong bóng', 'Rạn san hô', ['#a4a6ff', '#7fd1ff', '#70ecc6']],
  ['rain', 'Rừng Mưa', 'Ếch áo mưa', 'Giọt nước trên lá', 'Mưa qua tán rừng', ['#b5dc7c', '#7de2aa', '#f1dc83']],
  ['frost', 'Băng Vực', 'Sói tuyết', 'Vòng tinh thể', 'Tuyết vùng cao', ['#a2e0ff', '#e4edff', '#c5acff']],
  ['dusk', 'Chạng Vạng', 'Cú đêm', 'Vòng trăng sao', 'Mây qua mái phố', ['#ffc392', '#ff9ec8', '#b3a9ff']],
  ['circuit', 'Mạch Điện', 'Bọ bán dẫn', 'Xung mạch điện', 'Tín hiệu bo mạch', ['#9eea80', '#f5e686', '#86d1ff']],
  ['void', 'Hư Không', 'Mắt tinh vân', 'Vòng nhật thực', 'Xoáy bụi sao', ['#cf9bff', '#fa8acd', '#a9a2ff']],
  ['prism', 'Lăng Kính', 'Rồng pha lê', 'Viền khúc xạ', 'Mặt kính chuyển lớp', ['#87e2ff', '#ff9ddb', '#ffe58d']],
] as const;

export const SHOP_THEMES = [
  { id: 'neon', name: 'Phòng Máy Neon', description: 'Than chì, lưới mờ và điểm sáng hồng điện', price: 320, art: 0, colors: ['#121019', '#201727', '#302039', '#ef67c8', '#62506b', '#cab4d2', '#faf2f8'] },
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
}

const tiers = [[60, 100, 120, 80], [90, 150, 180, 120], [120, 200, 240, 160]] as const;

export const SHOP_ITEMS: readonly ShopItem[] = [
  ...collections.flatMap(([id, collection, avatar, frame, banner, colors], art) =>
    SHOP_PUBLIC_SLOTS.map((category, slot) => ({
      id: `${category}-${id}`, category, collection, art, colors,
      name: [avatar, frame, banner, `RGB ${collection}`][slot],
      price: art === 0 ? 0 : tiers[art < 4 ? 0 : art < 8 ? 1 : 2][slot],
    }))),
  ...SHOP_THEMES.map(({ id, ...theme }) => ({
    ...theme, id: `theme-${id}`, category: 'theme' as const, collection: theme.name,
  })),
];

const itemsById = new Map(SHOP_ITEMS.map((item) => [item.id, item]));

export function shopItem(id?: string | null, category?: ShopCategory): ShopItem | undefined {
  if (!id) return;
  const item = itemsById.get(id);
  return item && (!category || item.category === category) ? item : undefined;
}

export interface ShopWindow { start: number; end: number }

export interface ShopStats {
  daysToFirstPurchase: number | null;
  weeklyContributors: number;
  publicPurchases: number;
  publicEquipped: number;
}

export interface ShopState {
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
