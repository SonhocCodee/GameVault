import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Search, Check, ChevronRight, Coins, Gamepad2, History, Image, Monitor, Package, RefreshCw, ShoppingBag, Sparkles, Target, Type, UserRoundPlus } from 'lucide-react';
import { SHOP_LEGACY_ITEMS, shopItem, type ShopCategory, type ShopItem, type ShopLook, type ShopState } from '../../shared/shop.ts';
import { ShopMissions } from './ShopMissions.tsx';
import { ShopReferrals, inviteKey, storedInvite } from './ShopReferrals.tsx';
import type { CommunityAdapter, PublicProfile } from '../../shared/community.ts';
import { getShopTheme, previewShopTheme, setShopTheme, startMainScreenThemeDemo } from '../shop-theme.ts';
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
const views = [
  ['store', 'Cửa hàng', ShoppingBag], ['owned', 'Tủ đồ', Package], ['quests', 'Kiếm xu', Gamepad2],
  ['invite', 'Mời bạn bè', UserRoundPlus], ['history', 'Lịch sử xu', History],
] as const;
const categoryLabels = new Map<ShopCategory, string>(categories.map(({ id, label }) => [id, label]));
const transactionNames: Record<string, string> = {
  play: 'Chơi game', post: 'Đăng bài', comment: 'Bình luận', like_given: 'Thả tim',
  like_received: 'Nhận tim', reversal: 'Điều chỉnh xu',
  weekly: 'Nhiệm vụ tuần', milestone: 'Thành tựu', onboarding: 'Làm quen với GameVault',
  referral_inviter: 'Mời bạn thành công', referral_invitee: 'Thưởng nhận lời mời',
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
  const [invite, setInvite] = useState(storedInvite);
  const [refresh, setRefresh] = useState(0);
  const [view, setView] = useState<typeof views[number][0]>(() => {
    if (invite) return 'invite';
    try {
      const pendingTab = sessionStorage.getItem('gv_pending_shop_tab');
      sessionStorage.removeItem('gv_pending_shop_tab');
      if (pendingTab && views.some(([id]) => id === pendingTab)) {
        return pendingTab as typeof views[number][0];
      }
    } catch { /* ignore */ }
    return 'store';
  });
  const goalKey = `gamevault.shop.goal.${uid}`;
  const [goalId, setGoalId] = useState(() => {
    try { return localStorage.getItem(goalKey); } catch { return null; }
  });
  const [rewardMessage, setRewardMessage] = useState('');
  const [category, setCategory] = useState<ShopCategory>('avatar');
  const [query, setQuery] = useState('');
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
  const dismissInvite = useCallback(() => {
    setInvite('');
    try { localStorage.removeItem(inviteKey); } catch { /* Session-only dismissal. */ }
  }, []);

  useEffect(() => {
    const onOpenTab = (event: Event) => {
      const nextTab = (event as CustomEvent<string>).detail;
      if (typeof nextTab === 'string' && views.some(([id]) => id === nextTab)) {
        try { sessionStorage.removeItem('gv_pending_shop_tab'); } catch { /* ignore */ }
        setView(nextTab as typeof views[number][0]);
      }
    };
    window.addEventListener('gv-open-shop-tab', onOpenTab);
    return () => window.removeEventListener('gv-open-shop-tab', onOpenTab);
  }, []);

  useEffect(() => {
    if (state) {
      window.dispatchEvent(new CustomEvent('gv-shop-state', { detail: state }));
    }
  }, [state]);

  useEffect(() => {
    const openInvite = (event: Event) => {
      const code = (event as CustomEvent<string>).detail;
      if (typeof code !== 'string' || !code) return;
      if (desktop && uid) previewShopTheme(uid, getShopTheme(uid));
      setTestingTheme(false);
      setPreview(null);
      setInvite(code);
      setView('invite');
      setFeedback('');
    };
    window.addEventListener(inviteKey, openInvite);
    return () => window.removeEventListener(inviteKey, openInvite);
  }, [desktop, uid]);

  useEffect(() => {
    if (!uid || !state) return;
    const key = `gamevault.shop.referral-notice.${uid}`;
    const entries = state.history.filter(entry => entry.reason.startsWith('referral_') && entry.amount > 0);
    if (!entries.length) return;
    try {
      const last = localStorage.getItem(key);
      const index = entries.findIndex(entry => entry.id === last);
      const recent = index < 0 ? entries : entries.slice(0, index);
      if (recent.length) {
        setRewardMessage(`Bạn đã nhận ${asCoins(recent.reduce((sum, entry) => sum + entry.amount, 0))} từ chương trình mời bạn bè.`);
        localStorage.setItem(key, entries[0].id);
      }
    } catch { /* The wallet history remains available without local storage. */ }
  }, [state, uid]);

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
  const goal = items.find(entry => entry.id === goalId && !owned.has(entry.id) && entry.price > 0);
  const visibleSetItems = items.filter((entry) => entry.gameSetId && (desktop || entry.category !== 'theme'));
  const setIds = [...new Set(visibleSetItems.map((entry) => entry.gameSetId as string))];
  const bundles = setIds.map(id => {
    const entries = visibleSetItems.filter(entry => entry.gameSetId === id);
    const cover = entries.find(entry => entry.category === 'banner') ?? entries.find(entry => entry.category === 'theme') ?? entries[0];
    const remaining = entries.filter(entry => entry.price > 0 && !owned.has(entry.id));
    return { id, entries, cover, remaining, price: remaining.reduce((sum, entry) => sum + entry.price, 0) };
  });
  const bundle = bundles.find(group => group.id === selectedSet);
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = bundles.filter(({ cover, id }) => terms.every(term =>
    (cover.collection + ' ' + id).toLowerCase().includes(term)));
  const setItems = bundle?.entries ?? [];
  const setCover = bundle?.cover;
  const isSetEntryEquipped = (entry: ShopItem) =>
    entry.category === 'theme' ? activeTheme === entry.id : state?.look[entry.category] === entry.id;
  const setCategories = [...new Set(setItems.map((entry) => entry.category))];
  const wearingSet = setCategories.length > 0 && setCategories.every((cat) =>
    setItems.some((entry) => entry.category === cat && isSetEntryEquipped(entry)));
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

  async function action(entry: ShopItem, wholeSet = false) {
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
      } else if (wholeSet && bundle && !bundle.price) {
        resetThemePreview();
        const equippedCats = new Set(bundle.entries.filter(isSetEntryEquipped).map((p) => p.category));
        for (const part of bundle.entries) {
          if (equippedCats.has(part.category)) continue;
          equippedCats.add(part.category);
          if (part.category === 'theme') {
            setShopTheme(uid, part.id);
            setActiveTheme(part.id);
          } else {
            const next = await api.request<ShopState>(`${prefix}/equip`, 'PUT', { slot: part.category, itemId: part.id });
            setState(next);
            if (cache && shopCacheKey) cache.set(shopCacheKey, next, SHOP_ME_TTL_MS);
            onEquip(next.look);
          }
        }
        setPreviewSelected(false);
        setFeedback(`Đã trang bị bộ ${entry.collection}.`);
      } else if (wholeSet || !ownedNow) {
        const next = await api.request<ShopState>(`${prefix}/purchase`, 'POST', wholeSet && bundle
          ? { setId: bundle.id, includeTheme: desktop, maxPrice: bundle.price }
          : { itemId: entry.id });
        setState(next);
        if (cache && shopCacheKey) cache.set(shopCacheKey, next, SHOP_ME_TTL_MS);
        setFeedback(`Đã mua ${wholeSet ? entry.collection : entry.name}. Bạn có thể trang bị ngay.`);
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

  function toggleGoal(entry: ShopItem) {
    const next = goalId === entry.id ? null : entry.id;
    setGoalId(next);
    try {
      if (next) localStorage.setItem(goalKey, next);
      else localStorage.removeItem(goalKey);
    } catch { /* Keep the goal in memory when storage is unavailable. */ }
    resetThemePreview();
    setFeedback(next ? 'Đã đặt mục tiêu tiết kiệm trên thiết bị này.' : 'Đã bỏ mục tiêu tiết kiệm.');
    if (next) setView('quests');
  }

  return <section className="gv-shop" aria-labelledby="shop-title">
    <header className="gv-shop-heading">
      <h2 id="shop-title">Cửa hàng GameVault</h2>
      <div className="gv-actions">
        {state && <span className="gv-shop-wallet" aria-label={`Số dư ${asCoins(state.balance)}`}><Coins size={18} />{asCoins(state.balance)}</span>}
        {uid && <button type="button" className="gv-shop-refresh" disabled={loading || busy} onClick={() => {
          setRefresh(n => n + 1);
          void loadShopState(true);
        }}><RefreshCw size={15} /> Làm mới</button>}
      </div>
    </header>
    {import.meta.env.DEV && <p className="gv-muted">Bản dev · Trang bị miễn phí. Mã mời chỉ dùng để thử trên máy này.</p>}
    <nav className="gv-shop-views" aria-label="Cửa hàng và nhiệm vụ">
      {views.map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => {
        resetThemePreview(); setPreview(null); setView(id); setSelectedSet(null); setSelected(null); setPreviewSelected(true); setFeedback('');
      }}><Icon size={17} />{label}</button>)}
    </nav>
    {error && <p className="gv-error" role="alert">{error}</p>}
    {loading && <p className="gv-muted" role="status">Đang cập nhật ví xu…</p>}
    {feedback && <p className="gv-shop-feedback" role="status"><Check size={16} />{feedback}</p>}
    {rewardMessage && <div className="gv-shop-feedback" role="status"><Coins size={16} />{rewardMessage}
      <button type="button" onClick={() => setRewardMessage('')}>Đóng</button></div>}
    {!uid && ['invite', 'quests', 'history'].includes(view) &&
      <button className="gv-primary" type="button" onClick={() => void api.signIn().catch((e) => setError(communityError(e)))}>Đăng nhập để tích xu</button>}
    {view === 'invite' ? uid && <ShopReferrals api={api} desktop={desktop} invite={invite} refresh={refresh}
      onDismiss={dismissInvite} onAccepted={() => void loadShopState(true)} />
    : view === 'quests' ? <ShopMissions state={state} pending={pending} goal={goal} onOpenGoal={entry => {
      setSelectedSet(entry.gameSetId ?? null); choose(entry); setView('store');
    }} />
    : view === 'history' ? state && <div className="gv-shop-history">
      {!state.history.length && <p className="gv-muted">Giao dịch sẽ xuất hiện khi bạn kiếm hoặc dùng xu.</p>}
      {state.history.map(entry => <div key={entry.id}>
        <span>{transactionNames[entry.reason] ?? shopItem(entry.itemId)?.name ?? 'Mua trang bị'}</span>
        <time className="gv-muted" dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString('vi-VN')}</time>
        <b>{entry.amount > 0 ? '+' : ''}{asCoins(entry.amount)}</b>
      </div>)}
    </div> : <>
      {view === 'owned' && <div className="gv-shop-filters" aria-label="Loại trang bị">
        {filters.map(({ id, label, Icon }) => <button type="button" key={id} aria-pressed={category === id} onClick={() => {
          resetThemePreview(); setCategory(id); setSelected(null); setPreview(null); setPreviewSelected(true); setFeedback('');
        }}><Icon size={15} />{label}</button>)}
      </div>}
      {view === 'store' && !bundle ? <>
        <div className="gv-bundle-tools">
          <label><Search size={17} /><input type="search" placeholder="Tìm bộ theo tên game…" aria-label="Tìm bộ theo tên game"
            value={query} onChange={event => setQuery(event.target.value)} /></label>
          <span aria-live="polite">{matches.length} bộ</span>
        </div>
        <div className="gv-bundles">
          {matches.map(({ id, entries, cover, price }) => (
            <button type="button" key={id} className="gv-bundle" onClick={() => {
              setSelectedSet(id); setSelected(null); setPreviewSelected(true); setFeedback('');
            }}>
              <span className="gv-bundle-art"><ShopBanner item={cover} theme={cover.category === 'theme'} /></span>
              <strong>{cover.collection}</strong>
              <span className="gv-bundle-meta">{entries.length} món
                <b>{price ? asCoins(price) : entries.every(e => !e.price) || import.meta.env.DEV ? 'Miễn phí' : 'Đã sở hữu'}</b>
                <ChevronRight size={16} />
              </span>
            </button>
          ))}
        </div>
        {!matches.length && <div className="gv-shop-empty">Không tìm thấy bộ phù hợp.
          <button type="button" onClick={() => setQuery('')}>Xóa tìm kiếm</button></div>}
      </> : item ? <>
        {view === 'store' && bundle && <div className="gv-bundle-tools">
          <button type="button" onClick={() => {
            resetThemePreview(); setSelectedSet(null); setSelected(null); setFeedback('');
          }}><ArrowLeft size={16} /> Tất cả bộ</button>
          <span>{setItems.length} món{bundle.price > 0 && bundle.remaining.length < setItems.length
            ? ` · Chỉ tính ${bundle.remaining.length} món còn thiếu` : ''}</span>
          {uid && state && bundle.price > state.balance && <span>Thiếu {asCoins(bundle.price - state.balance)}</span>}
          <button type="button" className="gv-primary" disabled={busy || (!!uid && (!state || wearingSet || bundle.price > state.balance))}
            onClick={() => void action(item, true)}>
            {!uid ? 'Đăng nhập' : wearingSet ? 'Đang trang bị cả bộ' : bundle.price
              ? `Mua cả bộ · ${asCoins(bundle.price)}` : 'Trang bị cả bộ'}
          </button>
        </div>}
        <div className="gv-shop-layout">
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
            {desktop && item.category === 'theme' && <button type="button" className="gv-link" onClick={() => {
              resetThemePreview();
              startMainScreenThemeDemo({ uid, itemId: item.id, name: item.name, durationMs: 10_000 });
            }}><Sparkles size={15} /> Xem thử trên màn hình chính (10s)</button>}
            <button className="gv-primary gv-shop-action" type="button" disabled={busy || (!!uid && !isOwned && (!state || missing > 0))} onClick={() => void action(item)}>
              {!uid ? 'Đăng nhập để mua' : isEquipped ? 'Tháo trang bị' : isOwned ? 'Trang bị' : `${view === 'store' ? 'Mua lẻ' : 'Mua'} · ${asCoins(item.price)}`}<ChevronRight size={16} />
            </button>
            {uid && state && !isOwned && missing > 0 && <button className="gv-link" type="button" onClick={() => { resetThemePreview(); setView('quests'); }}>Còn thiếu {asCoins(missing)} · Xem nhiệm vụ</button>}
            {uid && state && !isOwned && item.category === 'theme' && item.price > 0 &&
              <button className="gv-link" type="button" onClick={() => toggleGoal(item)}>
                <Target size={15} /> {goalId === item.id ? 'Bỏ mục tiêu' : 'Đặt làm mục tiêu tiết kiệm'}
              </button>}
          </div>
        </aside>
      </div></> : <div className="gv-shop-empty">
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
