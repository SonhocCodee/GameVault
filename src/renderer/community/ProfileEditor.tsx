import React, { useEffect, useMemo, useState } from "react";
import { Check, Coins, Gamepad2, Image as ImageIcon, Lock, Monitor, Package, ShoppingBag, Type } from "lucide-react";
import type {
  CommunityAdapter,
  PublicProfile,
  SharedLibraryGame,
} from "../../shared/community.ts";
import { shopItem, type ShopCategory, type ShopItem, type ShopLook, type ShopSlot, type ShopState } from "../../shared/shop.ts";
import { getShopTheme, previewShopTheme, setShopTheme } from "../shop-theme.ts";
import { communityError, qualifyCommunityUrl } from "./client.ts";
import { Avatar } from "./CommunityWidgets.tsx";
import { ShopBanner, ShopName } from "./ShopVisuals.tsx";

const PROFILE_SHOP_TABS: Array<{ id: ShopCategory; label: string; Icon: typeof Gamepad2 }> = [
  { id: "avatar", label: "Avatar", Icon: Gamepad2 },
  { id: "frame", label: "Khung động", Icon: Package },
  { id: "banner", label: "Nền hồ sơ", Icon: ImageIcon },
  { id: "name", label: "Tên RGB", Icon: Type },
  { id: "theme", label: "Theme app", Icon: Monitor },
];

const currency = new Intl.NumberFormat("vi-VN");
const asCoins = (amount: number) => `${currency.format(amount)} xu`;

function ShopSlotTile({ item }: { item: ShopItem }) {
  if (item.category === "banner" || item.category === "theme") {
    return <ShopBanner item={item} theme={item.category === "theme"} />;
  }
  if (item.category === "name") {
    return (
      <span className="gv-profile-shop-name-tile">
        <ShopName itemId={item.id}>GameVault</ShopName>
      </span>
    );
  }
  return (
    <Avatar
      size={46}
      look={item.category === "avatar" ? { avatar: item.id } : { frame: item.id }}
    />
  );
}

export function ProfileEditor({
  api,
  me,
  items = [],
  games = [],
  desktop = typeof window !== "undefined" && "electronAPI" in window,
  onOpenShop,
  onSaved,
  onCancel,
  onBusyChange,
}: {
  api: CommunityAdapter;
  me: PublicProfile;
  items?: ShopItem[];
  games?: SharedLibraryGame[];
  desktop?: boolean;
  onOpenShop?: () => void;
  onSaved: () => Promise<void>;
  onCancel: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [nickname, setNickname] = useState(me.nickname);
  const [bio, setBio] = useState(me.bio);
  const [category, setCategory] = useState<ShopCategory>("avatar");
  const [shopState, setShopState] = useState<ShopState | null>(null);
  const [initialLook, setInitialLook] = useState<ShopLook>(() => ({ ...(me.shopLook || {}) }));
  const [draftLook, setDraftLook] = useState<ShopLook>(() => ({ ...(me.shopLook || {}) }));
  const [initialTheme] = useState<string | null>(() => (desktop && me.uid ? getShopTheme(me.uid) : null));
  const [draftTheme, setDraftTheme] = useState<string | null>(initialTheme);
  const [draftGameBanner, setDraftGameBanner] = useState<string | null>(
    () => me.bannerGameKey || null,
  );
  const gameBanners = useMemo(
    () => games.filter((game) => game.bannerUrl || game.coverUrl),
    [games],
  );
  const draftGameBannerArt = useMemo(() => {
    const game = draftGameBanner
      ? gameBanners.find((item) => item.gameKey === draftGameBanner)
      : undefined;
    const art = game?.bannerUrl || game?.coverUrl || "";
    return qualifyCommunityUrl(api.publicBase, art);
  }, [api.publicBase, draftGameBanner, gameBanners]);
  const [pendingBuy, setPendingBuy] = useState<ShopItem | null>(null);
  const [buying, setBuying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shopNotice, setShopNotice] = useState("");

  useEffect(() => {
    return () => {
      if (desktop && me.uid) previewShopTheme(me.uid, getShopTheme(me.uid));
    };
  }, [desktop, me.uid]);

  useEffect(() => {
    if (!items.length) return;
    let alive = true;
    void api
      .request<ShopState>("/shop/me")
      .then((next) => {
        if (!alive) return;
        setShopState(next);
        setInitialLook({ ...(next.look || {}) });
        setDraftLook((prev) => ({ ...(next.look || {}), ...prev }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [api, items.length]);

  const owned = new Set(shopState?.owned || []);
  const balance = shopState?.balance ?? 0;
  const shopEnabled = items.length > 0;
  const visibleTabs = PROFILE_SHOP_TABS.filter(({ id }) => desktop || id !== "theme");
  const categoryItems = items.filter((item) => item.category === category);
  const selectedId =
    category === "theme"
      ? draftTheme
      : category === "banner" && draftGameBanner
        ? `game:${draftGameBanner}`
        : draftLook[category] || null;

  const baseAvatarUrl = me.defaultAvatarUrl || (!me.avatarPreset ? me.avatarUrl : "") || undefined;
  const baseBannerUrl = qualifyCommunityUrl(
    api.publicBase,
    me.defaultBannerUrl || (!me.bannerPreset ? me.bannerUrl : "") || "",
  );
  const activeBannerItem = shopItem(draftLook.banner, "banner");

  const selectSlotItem = (slot: ShopCategory, itemId: string | null) => {
    setPendingBuy(null);
    setShopNotice("");
    setError("");
    if (slot === "theme") {
      setDraftTheme(itemId);
      if (desktop && me.uid) previewShopTheme(me.uid, itemId);
      return;
    }
    if (slot === "banner") setDraftGameBanner(null);
    setDraftLook((prev) => {
      const next = { ...prev };
      if (itemId) next[slot] = itemId;
      else delete next[slot];
      return next;
    });
  };

  const selectGameBanner = (gameKey: string) => {
    setPendingBuy(null);
    setShopNotice("");
    setError("");
    setDraftGameBanner(gameKey);
    setDraftLook((prev) => {
      const next = { ...prev };
      delete next.banner;
      return next;
    });
  };

  const handleBuy = async (item: ShopItem) => {
    if (buying || busy) return;
    setBuying(true);
    setError("");
    setShopNotice("");
    try {
      const next = await api.request<ShopState>("/shop/purchase", "POST", { itemId: item.id });
      setShopState(next);
      setPendingBuy(null);
      if (item.category === "theme") {
        setDraftTheme(item.id);
        if (desktop && me.uid) previewShopTheme(me.uid, item.id);
        setShopNotice(`Đã mua ${item.name}. Nhấn "Lưu thay đổi" để giữ theme này.`);
      } else {
        const slot = item.category;
        if (slot === "banner") setDraftGameBanner(null);
        setDraftLook((prev) => ({
          ...prev,
          [slot]: item.id,
        }));
        setShopNotice(`Đã mua ${item.name}. Nhấn "Lưu thay đổi" để áp dụng lên hồ sơ.`);
      }
    } catch (err) {
      setError(communityError(err));
    } finally {
      setBuying(false);
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || buying) return;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      await api.request("/me", "PUT", {
        nickname,
        bio,
        avatarPreset: null,
        bannerPreset: null,
        bannerGameKey: draftGameBanner,
      });

      if (shopEnabled) {
        const slots: ShopSlot[] = ["avatar", "frame", "banner", "name"];
        for (const slot of slots) {
          const nextId = draftLook[slot] || null;
          const prevId = initialLook[slot] || null;
          if (nextId !== prevId) {
            await api.request<ShopState>("/shop/equip", "PUT", {
              slot,
              itemId: nextId,
            });
          }
        }
        if (desktop && me.uid && draftTheme !== initialTheme) {
          setShopTheme(me.uid, draftTheme);
        }
      }

      await onSaved();
    } catch (err) {
      setError(communityError(err));
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  return (
    <form className="gv-stack" onSubmit={(event) => void save(event)}>
      <fieldset className="gv-profile-editor-fields gv-stack" disabled={busy || buying}>
        <div className="gv-profile-media-preview">
          <div className="gv-profile-cover-preview">
            {activeBannerItem ? (
              <ShopBanner item={activeBannerItem} />
            ) : draftGameBannerArt ? (
              <img src={draftGameBannerArt} alt="Xem trước nền theo game" />
            ) : (
              baseBannerUrl && <img src={baseBannerUrl} alt="Xem trước ảnh bìa" />
            )}
          </div>
          <div className="gv-profile-avatar-preview gv-profile-avatar-preview-shop">
            <Avatar
              size={68}
              name={nickname || "P"}
              url={baseAvatarUrl}
              look={{ avatar: draftLook.avatar, frame: draftLook.frame }}
            />
          </div>
          <div className="gv-profile-name-preview">
            <ShopName itemId={draftLook.name}>{nickname || "Người chơi"}</ShopName>
          </div>
        </div>

        {shopEnabled && (
          <>
            <div className="gv-profile-shop-header">
              <div className="gv-chip-row" aria-label="Chọn loại trang bị cửa hàng">
                {visibleTabs.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    className={`gv-chip ${category === id ? "active" : ""}`}
                    aria-pressed={category === id}
                    onClick={() => {
                      setCategory(id);
                      setPendingBuy(null);
                      setShopNotice("");
                    }}
                  >
                    <Icon size={14} /> {label}
                  </button>
                ))}
              </div>
              {shopState && (
                <span className="gv-profile-shop-balance" title="Số dư xu hiện tại">
                  <Coins size={14} /> {asCoins(balance)}
                </span>
              )}
            </div>

            <fieldset className="gv-profile-editor-fields gv-stack-sm">
              <legend className="gv-profile-picker-legend">
                Trang bị từ Cửa hàng (nhấn vật phẩm bị khóa để mua)
              </legend>

              {category === "banner" && (
                <div className="gv-profile-game-block">
                  <span className="gv-profile-picker-legend">
                    Nền theo game — dùng ảnh bìa game trong thư viện của bạn
                  </span>
                  {gameBanners.length === 0 ? (
                    <p className="gv-muted" style={{ fontSize: 12 }}>
                      Thư viện chưa có game kèm ảnh bìa. Đồng bộ thư viện rồi mở lại để chọn nền theo game.
                    </p>
                  ) : (
                    <div className="gv-profile-game-banners-scroll">
                      <div className="gv-profile-preset-grid gv-banner-presets">
                        {gameBanners.slice(0, 60).map((game) => {
                          const isSelected = draftGameBanner === game.gameKey;
                          const art = qualifyCommunityUrl(
                            api.publicBase,
                            game.bannerUrl || game.coverUrl || "",
                          );
                          return (
                            <button
                              key={game.gameKey}
                              type="button"
                              className={`gv-profile-preset gv-profile-game-tile ${
                                isSelected ? "is-selected" : ""
                              }`}
                              title={game.title}
                              aria-pressed={isSelected}
                              onClick={() => selectGameBanner(game.gameKey)}
                            >
                              <img src={art} alt="" loading="lazy" />
                              <span className="gv-preset-name">{game.title}</span>
                              {isSelected && (
                                <Check
                                  className="gv-preset-check"
                                  size={16}
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <label className="gv-profile-default-choice">
                <input
                  type="radio"
                  name={`profile-shop-${category}`}
                  checked={selectedId === null}
                  onChange={() => selectSlotItem(category, null)}
                />
                Dùng mặc định (không trang bị)
              </label>

              <div className={`gv-profile-preset-grid gv-profile-shop-grid ${category === "banner" || category === "name" || category === "theme" ? "gv-banner-presets" : "gv-shop-avatar-grid"}`}>
                {categoryItems.map((item) => {
                  const isOwned = owned.has(item.id);
                  const isSelected = selectedId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`gv-profile-preset gv-profile-shop-tile ${isSelected ? "is-selected" : ""} ${!isOwned ? "is-locked" : ""}`}
                      title={isOwned ? item.name : `${item.name} — ${asCoins(item.price)} (Nhấn để mua)`}
                      onClick={() => {
                        if (isOwned) {
                          selectSlotItem(category, item.id);
                        } else {
                          setPendingBuy(item);
                          setShopNotice("");
                          setError("");
                        }
                      }}
                    >
                      <div className="gv-profile-shop-art">
                        <ShopSlotTile item={item} />
                      </div>
                      <span className="gv-preset-name">{item.name}</span>
                      {!isOwned ? (
                        <span className="gv-profile-lock-badge">
                          <Lock size={11} aria-hidden="true" />
                          {asCoins(item.price)}
                        </span>
                      ) : isSelected ? (
                        <Check className="gv-preset-check" size={16} aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {pendingBuy && (
                <div className="gv-profile-buy-prompt" role="region" aria-label="Xác nhận mua vật phẩm">
                  <div className="gv-profile-buy-info">
                    <strong>{pendingBuy.name}</strong> đang bị khóa — Giá{" "}
                    <b>{asCoins(pendingBuy.price)}</b> (Số dư: <b>{asCoins(balance)}</b>)
                  </div>
                  <div className="gv-profile-buy-actions">
                    {balance >= pendingBuy.price ? (
                      <button
                        type="button"
                        className="gv-primary"
                        disabled={buying}
                        onClick={() => void handleBuy(pendingBuy)}
                      >
                        <ShoppingBag size={14} />
                        {buying ? "Đang mua…" : `Mua ngay (${asCoins(pendingBuy.price)})`}
                      </button>
                    ) : (
                      <>
                        <span className="gv-muted">
                          Thiếu {asCoins(pendingBuy.price - balance)}.
                        </span>
                        {onOpenShop && (
                          <button type="button" className="gv-primary" onClick={onOpenShop}>
                            <ShoppingBag size={14} /> Mở Cửa hàng
                          </button>
                        )}
                      </>
                    )}
                    <button type="button" onClick={() => setPendingBuy(null)}>
                      Đóng
                    </button>
                  </div>
                </div>
              )}

              {shopNotice && (
                <p className="gv-shop-feedback" role="status">
                  <Check size={15} /> {shopNotice}
                </p>
              )}
            </fieldset>
          </>
        )}

        <label>
          Biệt danh hiển thị
          <input
            required
            maxLength={60}
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
          />
        </label>
        <label>
          Giới thiệu ngắn
          <textarea
            rows={3}
            maxLength={300}
            value={bio}
            onChange={(event) => setBio(event.target.value)}
            placeholder="Thể loại game yêu thích, cấu hình PC, gu chơi..."
          />
        </label>
      </fieldset>
      {error && (
        <p className="gv-error" role="alert">
          {error}
        </p>
      )}
      <div className="gv-modal-actions">
        <button type="button" disabled={busy || buying} onClick={onCancel}>
          Hủy
        </button>
        <button type="submit" className="gv-primary" disabled={busy || buying}>
          {busy ? "Đang lưu…" : "Lưu thay đổi"}
        </button>
      </div>
    </form>
  );
}
