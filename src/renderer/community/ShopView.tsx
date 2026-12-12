import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Coins, Gamepad2, Heart, Image, MessageSquareText, Monitor, Package, Pencil, RefreshCw, ShoppingBag, Type } from 'lucide-react';
import { SHOP_LEGACY_ITEMS, SHOP_REWARDS, shopItem, type ShopCategory, type ShopItem, type ShopLook, type ShopState } from '../../shared/shop.ts';
import type { CommunityAdapter, PublicProfile } from '../../shared/community.ts';
import { getShopTheme, previewShopTheme, setShopTheme } from '../shop-theme.ts';
import { communityError, qualifyCommunityUrl } from './client.ts';
import { Avatar } from './CommunityWidgets.tsx';
import { ShopBanner, ShopName } from './ShopVisuals.tsx';
import { ThemePreview } from './ThemePreview.tsx';
import type { CommunityTabCache } from './tab-cache.ts';

const currency = new Intl.NumberFormat('vi-VN');
const asCoins = (amount: number) => `${currency.format(amount)} xu`;
const prefix = '/shop';
const categories = [
  { id: 'avatar', label: 'Avatar', Icon: Gamepad2 },
  { id: 'frame', label: 'Khung avatar', Icon: Package },
  { id: 'banner', label: 'Nền hồ sơ', Icon: Image },
  { id: 'name', label: 'Tên RGB', Icon: Type },
  { id: 'theme', label: 'Theme app', Icon: Monitor },
] as const;
const views = [['store', 'Cửa hàng', ShoppingBag], ['owned', 'Tủ đồ', Package], ['quests', 'Nhiệm vụ', Gamepad2]] as const;
const categoryLabels = new Map<ShopCategory, string>(categories.map(({ id, label }) => [id, label]));
const transactionNames: Record<string, string> = {
  play: 'Chơi game', post: 'Đăng bài', comment: 'Bình luận', like_given: 'Thả tim',
  like_received: 'Nhận tim', reversal: 'Điều chỉnh xu',
};

function TileArt({ item, avatar }: { item: ShopItem; avatar?: string }) {
  if (item.category === 'banner' || item.category === 'theme') return <ShopBanner item={item} theme={item.category === 'theme'} />;
  if (item.category === 'name') return <ShopName itemId={item.id}>GameVault</ShopName>;
  return <Avatar size={50} look={item.category === 'avatar' ? { avatar: item.id } : { avatar, frame: item.id }} />;
}

const SHOP_ME_TTL_MS = 120_000;

export function ShopView({ api, user, desktop, items, onEquip, cache }: {
  api: CommunityAdapter;
  user: PublicProfile | null;
  desktop: boolean;
  items: ShopItem[];
  onEquip: (look: ShopLook) => void;
  cache?: CommunityTabCache;
}) {
  const uid = user?.uid;
  const shopCacheKey = uid ? `shop:me:${uid}` : '';
  const initialShopState = cache && shopCacheKey ? (cache.peek<ShopState>(shopCacheKey) ?? null) : null;
  const [view, setView] = useState<typeof views[number][0]>('store');
  const [category, setCategory] = useState<ShopCategory>('avatar');
  const [selectedSet, setSelectedSet] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [previewSelected, setPreviewSelected] = useState(true);
  const [state, setState] = useState<ShopState | null>(initialShopState);
  const [activeTheme, setActiveTheme] = useState<string | null>(() => desktop && uid ? getShopTheme(uid) : null);
  const [testingTheme, setTestingTheme] = useState(false);
  const [preview, setPreview] = useState<ShopItem | null>(null);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(uid && !initialShopState));
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const snapshotVersion = useRef(0);
  const mutating = useRef(false);
  const mountedRef = useRef(true);

  const loadShopState = async (force = false) => {
    if (!uid || mutating.current) return;
    if (!force && cache && shopCacheKey) {
      const cached = cache.peek<ShopState>(shopCacheKey);
      if (cached) {
        setState(cached);
        setError('');
        setLoading(false);
        return;
      }
    }
    const version = ++snapshotVersion.current;
    setLoading(true);
    try {
      const loader = () => api.request<ShopState>(`${prefix}/me`);
      const next = cache && shopCacheKey
        ? await cache.read(shopCacheKey, loader, { ttlMs: SHOP_ME_TTL_MS, refresh: force })
        : await loader();
      if (mountedRef.current && version === snapshotVersion.current) {
        setState(next);
        setError('');
      }
    } catch (e) {
      if (mountedRef.current && version === snapshotVersion.current) setError(communityError(e));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
    if (desktop) {
      void window.electronAPI?.shopPlayPending?.().then((value) => {
        if (mountedRef.current) setPending(value);
      }).catch(() => {});
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    if (uid) {
      void loadShopState(false);
    } else {
      setLoading(false);
    }
    return () => {
      mountedRef.current = false;
      if (desktop && uid) previewShopTheme(uid, getShopTheme(uid));
    };
  }, [api, cache, desktop, uid]);

  const filters = categories.filter(({ id }) => desktop || id !== 'theme');
  const owned = new Set(state?.owned);
  const visibleSetItems = items.filter((entry) => entry.gameSetId && (desktop || entry.category !== 'theme'));
  const setIds = [...new Set(visibleSetItems.map((entry) => entry.gameSetId as string))];
  const activeSetId = selectedSet && setIds.includes(selectedSet) ? selectedSet : setIds[0];
  const setItems = visibleSetItems.filter((entry) => entry.gameSetId === activeSetId);
  const setCover = setItems.find((entry) => entry.category === 'banner') ?? setItems.find((entry) => entry.category === 'theme') ?? setItems[0];
  const setAvatar = setItems.find((entry) => entry.category === 'avatar')?.id;
  const catalog = view === 'store'
    ? setItems
    : [...items, ...SHOP_LEGACY_ITEMS].filter((entry) => entry.category === category && owned.has(entry.id));
  const item = catalog.find((entry) => entry.id === selected) ?? catalog[0];
  const equippedLook = state?.look ?? user?.shopLook;
  const look = item && item.category !== 'theme' && previewSelected
    ? { ...equippedLook, [item.category]: item.id }
    : equippedLook ?? {};
  const banner = shopItem(look.banner, 'banner');
  const baseBanner = qualifyCommunityUrl(api.publicBase, user?.bannerUrl ?? '');
  const isOwned = !!item && owned.has(item.id);
  const isEquipped = !!item && (item.category === 'theme' ? activeTheme === item.id : state?.look[item.category] === item.id);
  const missing = Math.max(0, (item?.price ?? 0) - (state?.balance ?? 0));

  function resetThemePreview() {
    if (testingTheme && uid) previewShopTheme(uid, getShopTheme(uid));
    setTestingTheme(false);
  }

  function choose(next: ShopItem) {
    resetThemePreview();
    setPreview(null);
    setSelected(next.id);
    setFeedback('');
    setPreviewSelected(true);
  }

  async function action(entry: ShopItem) {
    if (mutating.current) return;
    const ownedNow = owned.has(entry.id);
    const equippedNow = entry.category === 'theme'
      ? activeTheme === entry.id
      : state?.look[entry.category] === entry.id;
    mutating.current = true;
    snapshotVersion.current++;
    setFeedback('');
    setError('');
    setBusy(true);
    try {
      if (!uid) {
        await api.signIn();
      } else if (!ownedNow) {
        const next = await api.request<ShopState>(`${prefix}/purchase`, 'POST', { itemId: entry.id });
        setState(next);
        if (cache && shopCacheKey) cache.set(shopCacheKey, next, SHOP_ME_TTL_MS);
        setFeedback(`Đã mua ${entry.name}. Bạn có thể trang bị ngay.`);
      } else if (entry.category === 'theme') {
        const next = equippedNow ? null : entry.id;
        setShopTheme(uid, next);
        setActiveTheme(next);
        setTestingTheme(false);
        setFeedback(equippedNow ? 'Đã dùng lại theme mặc định.' : `Đã áp dụng ${entry.name}.`);
      } else {
        const next = await api.request<ShopState>(`${prefix}/equip`, 'PUT', { slot: entry.category, itemId: equippedNow ? null : entry.id });
        setState(next);
        if (cache && shopCacheKey) cache.set(shopCacheKey, next, SHOP_ME_TTL_MS);
        setPreviewSelected(false);
        onEquip(next.look);
        setFeedback(equippedNow ? 'Đã tháo trang bị.' : `Đã trang bị ${entry.name}.`);
      }
    } catch (e) {
      setError(communityError(e));
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  }

  const tasks = [
    { name: 'Chơi game', Icon: Gamepad2, value: state?.playMinutes ?? 0, max: SHOP_REWARDS.playMaxMinutes, unit: ' phút', reward: '+6 xu mỗi 30 phút' },
    { name: 'Đăng bài', Icon: Pencil, value: state?.posts ?? 0, max: SHOP_REWARDS.postLimit, unit: ' bài', reward: '+10 xu' },
    { name: 'Bình luận', Icon: MessageSquareText, value: state?.comments ?? 0, max: SHOP_REWARDS.commentLimit, unit: ' bài khác nhau', reward: '+3 xu mỗi bài' },
  ];

  return <section className="gv-shop" aria-labelledby="shop-title">
    <header className="gv-shop-heading">
      <h2 id="shop-title">Cửa hàng GameVault</h2>
      <div className="gv-actions">
        {state && <span className="gv-shop-wallet" aria-label={`Số dư ${asCoins(state.balance)}`}><Coins size={18} />{asCoins(state.balance)}</span>}
        {uid && <button type="button" className="gv-shop-refresh" disabled={loading || busy} onClick={() => void loadShopState(true)}><RefreshCw size={15} /> Làm mới</button>}
      </div>
    </header>
    {import.meta.env.DEV && <p className="gv-muted">Bản dev · Tất cả trang bị đã mở miễn phí để thử.</p>}
    <nav className="gv-shop-views" aria-label="Cửa hàng và nhiệm vụ">
      {views.map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => {
        resetThemePreview(); setPreview(null); setView(id); setSelected(null); setPreviewSelected(true); setFeedback('');
      }}><Icon size={17} />{label}</button>)}
    </nav>
    {error && <p className="gv-error" role="alert">{error}</p>}
    {loading && <p className="gv-muted" role="status">Đang cập nhật ví xu…</p>}
    {feedback && <p className="gv-shop-feedback" role="status"><Check size={16} />{feedback}</p>}
    {view === 'quests' ? <div className="gv-shop-quests">
      <div>
        <h3>Nhiệm vụ hằng ngày</h3>
        <p className="gv-muted">Tự cộng xu khi hoàn thành. Làm mới lúc 00:00 giờ Việt Nam.</p>
        {pending && <p className="gv-muted" role="status"><RefreshCw size={15} /> Giờ chơi đang chờ đồng bộ</p>}
        {tasks.map(({ name, Icon, value, max, unit, reward }) => <div className="gv-shop-task" key={name}>
          <Icon size={19} /><div><strong>{name}</strong><progress value={value} max={max} aria-label={name} /><span>{value}/{max}{unit}</span></div>
          <b>{reward}</b>
        </div>)}
        <div className="gv-shop-task"><Heart size={19} /><div><strong>Thả tim và nhận tim</strong><span>{state?.given ?? 0} đã thả · {state?.received ?? 0} đã nhận hôm nay</span></div><b>+1 / +3 xu</b></div>
        {!uid && <button className="gv-primary" type="button" onClick={() => void api.signIn().catch((e) => setError(communityError(e)))}>Đăng nhập để tích xu</button>}
      </div>
      {state && <div className="gv-shop-history">
        <h3>Lịch sử xu</h3>
        {state.history.length === 0 && <p className="gv-muted">Giao dịch sẽ xuất hiện khi bạn kiếm hoặc dùng xu.</p>}
        {state.history.map((entry) => <div key={entry.id}><span>{transactionNames[entry.reason] ?? shopItem(entry.itemId)?.name ?? 'Mua trang bị'}</span><b>{entry.amount > 0 ? '+' : ''}{asCoins(entry.amount)}</b></div>)}
      </div>}
    </div> : <>
      {view === 'owned' && <div className="gv-shop-filters" aria-label="Loại trang bị">
        {filters.map(({ id, label, Icon }) => <button type="button" key={id} aria-pressed={category === id} onClick={() => {
          resetThemePreview(); setCategory(id); setSelected(null); setPreview(null); setPreviewSelected(true); setFeedback('');
        }}><Icon size={15} />{label}</button>)}
      </div>}
      {view === 'store' && setIds.length > 1 && <div className="gv-shop-filters" aria-label="Bộ theo trò chơi">
        {setIds.map((id) => <button type="button" key={id} aria-pressed={activeSetId === id} onClick={() => {
          resetThemePreview(); setPreview(null); setSelectedSet(id); setSelected(null); setPreviewSelected(true); setFeedback('');
        }}>{visibleSetItems.find((e) => e.gameSetId === id)?.collection}</button>)}
      </div>}
      {item ? <div className="gv-shop-layout">
        <div className="gv-shop-products">
          {view === 'store' && setCover && <header className="gv-shop-set-cover">
            <ShopBanner item={setCover} theme={setCover.category === 'theme'} />
            <h3>{setCover.collection}</h3>
          </header>}
          <div className="gv-shop-catalog" aria-label="Danh sách trang bị">
          {catalog.map((entry) => <button type="button" key={entry.id} className="gv-shop-tile" aria-pressed={item.id === entry.id} onClick={() => choose(entry)}>
            <span className="gv-shop-tile-art"><TileArt item={entry} avatar={view === 'store' ? setAvatar : undefined} /></span>
            <span className="gv-shop-tile-caption">
              {view === 'store' && <small>{categoryLabels.get(entry.category)}</small>}
              <strong>{entry.name}</strong><span>{import.meta.env.DEV && view === 'store' ? 'Miễn phí' : owned.has(entry.id) ? 'Đã sở hữu' : entry.price === 0 ? 'Miễn phí' : asCoins(entry.price)}</span>
            </span>
          </button>)}
          </div>
        </div>
        <aside className="gv-shop-preview" aria-label="Xem thử trang bị">
          <div className="gv-shop-profile-preview">
            {item.category === 'theme' ? <ShopBanner item={item} theme /> : banner ? <ShopBanner item={banner} /> : baseBanner ? <img src={baseBanner} alt="" /> : <span className="gv-shop-preview-base" />}
            {item.category !== 'theme' && <div className="gv-shop-preview-person">
              <Avatar name={user?.nickname} url={user?.avatarUrl} look={look} size={52} />
              <strong><ShopName itemId={look.name}>{user?.nickname ?? 'Người chơi'}</ShopName></strong>
            </div>}
          </div>
          <div className="gv-shop-preview-info">
            <h3>{item.name}</h3>
            <p className="gv-muted">{item.description ?? item.collection}</p>
            {item.category === 'theme' && <button type="button" className="gv-link" onClick={() => setPreview(item)}>
              <Monitor size={15} /> Xem trước giao diện
            </button>}
            {uid && desktop && item.category === 'theme' && <button type="button" className="gv-link" onClick={() => {
              if (testingTheme) resetThemePreview();
              else { previewShopTheme(uid, item.id); setTestingTheme(true); }
            }}>{testingTheme ? 'Kết thúc xem thử' : 'Xem thử toàn ứng dụng'}</button>}
            <button className="gv-primary gv-shop-action" type="button" disabled={busy || (!!uid && !isOwned && (!state || missing > 0))} onClick={() => void action(item)}>
              {!uid ? 'Đăng nhập để mua' : isEquipped ? 'Tháo trang bị' : isOwned ? 'Trang bị' : `Mua · ${asCoins(item.price)}`}<ChevronRight size={16} />
            </button>
            {uid && state && !isOwned && missing > 0 && <button className="gv-link" type="button" onClick={() => { resetThemePreview(); setView('quests'); }}>Còn thiếu {asCoins(missing)} · Xem nhiệm vụ</button>}
          </div>
        </aside>
      </div> : <div className="gv-shop-empty">
        <Package size={25} /><p>{view === 'store' ? 'Cửa hàng chưa có bộ trang bị.' : uid ? 'Bạn chưa sở hữu trang bị loại này.' : 'Đăng nhập để xem tủ đồ.'}</p>
        {view === 'owned' && <button className="gv-primary" type="button" onClick={() => setView('store')}>Xem cửa hàng</button>}
      </div>}
    </>}
    {preview && <ThemePreview
      item={preview}
      owned={owned.has(preview.id)}
      equipped={activeTheme === preview.id}
      disabled={busy || (!!uid && !owned.has(preview.id) &&
        (!state || preview.price > state.balance))}
      onClose={() => setPreview(null)}
      onAction={() => {
        const target = preview;
        setPreview(null);
        void action(target);
      }}
    />}
  </section>;
}
