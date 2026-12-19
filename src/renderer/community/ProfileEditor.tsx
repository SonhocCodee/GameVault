import { DISCORD_ENABLED } from "../../shared/discord.ts";
import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Coins,
  ExternalLink,
  Gamepad2,
  Image as ImageIcon,
  Link2,
  Lock,
  Monitor,
  Package,
  Palette,
  RotateCcw,
  Search,
  ShoppingBag,
  Sparkles,
  Type,
  Unlink,
  User,
} from "lucide-react";
import type {
  CommunityAdapter,
  PublicProfile,
  SharedLibraryGame,
} from "../../shared/community.ts";
import { isAllowedDiscordInviteUrl } from "../../shared/discord.ts";
import {
  SHOP_LEGACY_ITEMS,
  shopItem,
  type ShopCategory,
  type ShopItem,
  type ShopLook,
  type ShopSlot,
  type ShopState,
} from "../../shared/shop.ts";
import { getShopTheme, previewShopTheme, setShopTheme } from "../shop-theme.ts";
import { communityError, qualifyCommunityUrl } from "./client.ts";
import type { CommunityDiscordChangedDetail } from "./discord-prompt.ts";
import { Avatar } from "./CommunityWidgets.tsx";
import { ShopBanner, ShopName } from "./ShopVisuals.tsx";

const PROFILE_SHOP_TABS: Array<{ id: ShopCategory; label: string; shortLabel: string; Icon: typeof Gamepad2 }> = [
  { id: "avatar", label: "Avatar", shortLabel: "Avatar", Icon: Gamepad2 },
  { id: "frame", label: "Khung avatar", shortLabel: "Khung", Icon: Package },
  { id: "banner", label: "Nền hồ sơ", shortLabel: "Nền", Icon: ImageIcon },
  { id: "name", label: "Tên RGB", shortLabel: "Tên RGB", Icon: Type },
  { id: "theme", label: "Theme app", shortLabel: "Theme", Icon: Monitor },
];

type EditorSection = "customize" | "account";
type OwnershipFilter = "all" | "owned";
type BannerSource = "shop" | "game";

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
      size={48}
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
  discordInviteUrl,
  blockedSection,
  onOpenExternal,
  onOpenShop,
  onOpenDiscordModal,
  onDiscordChanged,
  onSaved,
  onCancel,
  onBusyChange,
}: {
  api: CommunityAdapter;
  me: PublicProfile;
  items?: ShopItem[];
  games?: SharedLibraryGame[];
  desktop?: boolean;
  discordInviteUrl?: string | null;
  blockedSection?: React.ReactNode;
  onOpenExternal?: (url: string) => Promise<boolean | void> | void;
  onOpenShop?: () => void;
  onOpenDiscordModal?: () => void;
  onDiscordChanged?: () => Promise<void> | void;
  onSaved: () => Promise<void>;
  onCancel: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [section, setSection] = useState<EditorSection>("customize");
  const [nickname, setNickname] = useState(me.nickname);
  const [bio, setBio] = useState(me.bio);
  const [category, setCategory] = useState<ShopCategory>("avatar");
  const [ownershipFilter, setOwnershipFilter] = useState<OwnershipFilter>("all");
  const [bannerSource, setBannerSource] = useState<BannerSource>(() =>
    me.bannerGameKey ? "game" : "shop",
  );
  const [gameSearch, setGameSearch] = useState("");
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
  const filteredGameBanners = useMemo(() => {
    const q = gameSearch.trim().toLowerCase();
    if (!q) return gameBanners.slice(0, 60);
    return gameBanners
      .filter((game) => game.title.toLowerCase().includes(q))
      .slice(0, 60);
  }, [gameBanners, gameSearch]);

  const draftGameBannerEntry = useMemo(
    () =>
      draftGameBanner
        ? gameBanners.find((item) => item.gameKey === draftGameBanner)
        : undefined,
    [draftGameBanner, gameBanners],
  );
  const draftGameBannerArt = useMemo(() => {
    const art = draftGameBannerEntry?.bannerUrl || draftGameBannerEntry?.coverUrl || "";
    return qualifyCommunityUrl(api.publicBase, art);
  }, [api.publicBase, draftGameBannerEntry]);

  const [pendingBuy, setPendingBuy] = useState<ShopItem | null>(null);
  const [buying, setBuying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shopNotice, setShopNotice] = useState("");
  const [discordState, setDiscordState] = useState<{
    discordId: string | null;
    discordLinked: boolean;
  }>(() => ({
    discordId: me.discordId ?? null,
    discordLinked: Boolean(me.discordLinked || me.discordId),
  }));
  const [unlinkingDiscord, setUnlinkingDiscord] = useState(false);

  useEffect(() => {
    setDiscordState({
      discordId: me.discordId ?? null,
      discordLinked: Boolean(me.discordLinked || me.discordId),
    });
  }, [me.discordId, me.discordLinked]);

  useEffect(() => {
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<CommunityDiscordChangedDetail>).detail;
      if (!detail) return;
      setDiscordState({
        discordId: detail.discordId ?? null,
        discordLinked: Boolean(detail.discordLinked),
      });
    };
    window.addEventListener("community-discord-changed", onChanged);
    return () => window.removeEventListener("community-discord-changed", onChanged);
  }, []);

  const handleUnlinkDiscord = async () => {
    if (unlinkingDiscord || busy || buying) return;
    setUnlinkingDiscord(true);
    setError("");
    try {
      await api.request("/me/discord", "DELETE");
      setDiscordState({ discordId: null, discordLinked: false });
      window.dispatchEvent(
        new CustomEvent<CommunityDiscordChangedDetail>("community-discord-changed", {
          detail: { discordId: null, discordLinked: false, discordLinkedAt: null },
        }),
      );
      await onDiscordChanged?.();
    } catch (err) {
      setError(communityError(err));
    } finally {
      setUnlinkingDiscord(false);
    }
  };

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

  const owned = useMemo(() => new Set(shopState?.owned || []), [shopState?.owned]);
  const balance = shopState?.balance ?? 0;
  const shopEnabled = items.length > 0;
  const visibleTabs = PROFILE_SHOP_TABS.filter(({ id }) => desktop || id !== "theme");
  const selectedId =
    category === "theme"
      ? draftTheme
      : category === "banner" && draftGameBanner
        ? `game:${draftGameBanner}`
        : draftLook[category] || null;

  const allCategoryItems = useMemo(
    () =>
      [
        ...items,
        ...SHOP_LEGACY_ITEMS.filter(
          (item) => owned.has(item.id) || item.id === selectedId,
        ),
      ].filter((item) => item.category === category),
    [category, items, owned, selectedId],
  );

  const ownedCount = useMemo(
    () =>
      allCategoryItems.filter(
        (item) => owned.has(item.id) || (!item.gameSetId && item.id === selectedId),
      ).length,
    [allCategoryItems, owned, selectedId],
  );

  const visibleCategoryItems = useMemo(() => {
    if (ownershipFilter === "owned") {
      return allCategoryItems.filter(
        (item) => owned.has(item.id) || (!item.gameSetId && item.id === selectedId),
      );
    }
    return allCategoryItems;
  }, [allCategoryItems, owned, ownershipFilter, selectedId]);

  const baseAvatarUrl = me.defaultAvatarUrl || (!me.avatarPreset ? me.avatarUrl : "") || undefined;
  const baseBannerUrl = qualifyCommunityUrl(
    api.publicBase,
    me.defaultBannerUrl || (!me.bannerPreset ? me.bannerUrl : "") || "",
  );
  const activeBannerItem = shopItem(draftLook.banner, "banner");
  const activeAvatarItem = shopItem(draftLook.avatar, "avatar");
  const activeFrameItem = shopItem(draftLook.frame, "frame");
  const activeNameItem = shopItem(draftLook.name, "name");
  const activeThemeItem = shopItem(draftTheme ?? undefined, "theme");

  const dirtySlots = useMemo(() => {
    const changed: string[] = [];
    if ((draftLook.avatar || null) !== (initialLook.avatar || null)) changed.push("Avatar");
    if ((draftLook.frame || null) !== (initialLook.frame || null)) changed.push("Khung");
    if (
      (draftLook.banner || null) !== (initialLook.banner || null) ||
      draftGameBanner !== (me.bannerGameKey || null)
    ) {
      changed.push("Nền hồ sơ");
    }
    if ((draftLook.name || null) !== (initialLook.name || null)) changed.push("Tên RGB");
    if (desktop && me.uid && draftTheme !== initialTheme) changed.push("Theme app");
    if (nickname !== me.nickname || bio !== me.bio) changed.push("Thông tin");
    return changed;
  }, [
    bio,
    desktop,
    draftGameBanner,
    draftLook.avatar,
    draftLook.banner,
    draftLook.frame,
    draftLook.name,
    draftTheme,
    initialLook.avatar,
    initialLook.banner,
    initialLook.frame,
    initialLook.name,
    initialTheme,
    me.bannerGameKey,
    me.bio,
    me.nickname,
    me.uid,
    nickname,
  ]);

  const isSlotDirty = (slot: ShopCategory) => {
    if (slot === "theme") return Boolean(desktop && me.uid && draftTheme !== initialTheme);
    if (slot === "banner") {
      return (
        (draftLook.banner || null) !== (initialLook.banner || null) ||
        draftGameBanner !== (me.bannerGameKey || null)
      );
    }
    return (draftLook[slot] || null) !== (initialLook[slot] || null);
  };

  const resetChanges = () => {
    setNickname(me.nickname);
    setBio(me.bio);
    setDraftLook({ ...initialLook });
    setDraftGameBanner(me.bannerGameKey || null);
    setDraftTheme(initialTheme);
    if (desktop && me.uid) previewShopTheme(me.uid, initialTheme);
    setPendingBuy(null);
    setShopNotice("");
    setError("");
  };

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
        setShopNotice(`Đã mua ${item.name} và trang bị thử. Nhấn "Lưu thay đổi" để áp dụng.`);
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

  const loadoutSummary: Array<{
    slot: ShopCategory;
    label: string;
    value: string;
    active: boolean;
  }> = [
    {
      slot: "avatar",
      label: "Avatar",
      value: activeAvatarItem?.name || "Mặc định",
      active: Boolean(activeAvatarItem),
    },
    {
      slot: "frame",
      label: "Khung",
      value: activeFrameItem?.name || "Không khung",
      active: Boolean(activeFrameItem),
    },
    {
      slot: "banner",
      label: "Nền hồ sơ",
      value: activeBannerItem?.name || draftGameBannerEntry?.title || "Mặc định",
      active: Boolean(activeBannerItem || draftGameBannerEntry),
    },
    {
      slot: "name",
      label: "Tên RGB",
      value: activeNameItem?.name || "Mặc định",
      active: Boolean(activeNameItem),
    },
    ...(desktop
      ? [
          {
            slot: "theme" as const,
            label: "Theme app",
            value: activeThemeItem?.name || "Mặc định",
            active: Boolean(activeThemeItem),
          },
        ]
      : []),
  ];

  return (
    <form className="gv-profile-studio-form" onSubmit={(event) => void save(event)}>
      <fieldset className="gv-profile-studio-layout" disabled={busy || buying}>
        {/* Left Sticky Column: Live Card Preview + Active Loadout */}
        <aside className="gv-profile-studio-preview" aria-label="Xem trước hồ sơ">
          <div className="gv-profile-preview-card">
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

            {bio.trim() && (
              <p className="gv-profile-preview-bio">{bio.trim()}</p>
            )}
          </div>

          <div className="gv-profile-loadout-box">
            <div className="gv-profile-loadout-head">
              <span>Đang trang bị</span>
              {shopState && (
                <span className="gv-profile-shop-balance" title="Số dư xu hiện tại">
                  <Coins size={13} /> {asCoins(balance)}
                </span>
              )}
            </div>
            <div className="gv-profile-loadout-list">
              {loadoutSummary.map((entry) => {
                const dirty = isSlotDirty(entry.slot);
                return (
                  <button
                    key={entry.slot}
                    type="button"
                    className={`gv-profile-loadout-item ${
                      section === "customize" && category === entry.slot ? "is-focused" : ""
                    } ${dirty ? "is-dirty" : ""}`}
                    onClick={() => {
                      setSection("customize");
                      setCategory(entry.slot);
                      setPendingBuy(null);
                      setShopNotice("");
                    }}
                  >
                    <span className="gv-profile-loadout-label">
                      {entry.label}
                      {dirty && <span className="gv-profile-dirty-dot" title="Chưa lưu" />}
                    </span>
                    <span className={`gv-profile-loadout-val ${entry.active ? "is-set" : ""}`}>
                      {entry.value}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Right Workspace Column */}
        <div className="gv-profile-studio-workspace">
          {shopEnabled && (
            <div className="gv-profile-mode-tabs" role="tablist" aria-label="Mục chỉnh sửa">
              <button
                type="button"
                role="tab"
                aria-selected={section === "customize"}
                className={`gv-profile-mode-tab ${section === "customize" ? "active" : ""}`}
                onClick={() => setSection("customize")}
              >
                <Palette size={15} />
                Trang trí &amp; Giao diện
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={section === "account"}
                className={`gv-profile-mode-tab ${section === "account" ? "active" : ""}`}
                onClick={() => setSection("account")}
              >
                <User size={15} />
                Thông tin &amp; Tài khoản
                {(nickname !== me.nickname || bio !== me.bio) && (
                  <span className="gv-profile-dirty-dot" aria-hidden="true" />
                )}
              </button>
            </div>
          )}

          {section === "customize" && shopEnabled ? (
            <div className="gv-profile-customize-pane">
              {/* Slot Sub-tabs */}
              <div className="gv-chip-row gv-profile-slot-tabs" aria-label="Chọn loại trang bị">
                {visibleTabs.map(({ id, shortLabel, Icon }) => {
                  const dirty = isSlotDirty(id);
                  return (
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
                      <Icon size={14} />
                      <span>{shortLabel}</span>
                      {dirty && <span className="gv-profile-dirty-dot" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>

              {/* Sticky Inline Purchase Prompt (always visible near top of workspace) */}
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

              {/* Banner Source Switcher vs Ownership Filter */}
              <div className="gv-profile-filter-bar">
                {category === "banner" ? (
                  <div className="gv-profile-segmented" role="group" aria-label="Nguồn nền hồ sơ">
                    <button
                      type="button"
                      className={bannerSource === "shop" ? "active" : ""}
                      onClick={() => setBannerSource("shop")}
                    >
                      Từ Cửa hàng
                    </button>
                    <button
                      type="button"
                      className={bannerSource === "game" ? "active" : ""}
                      onClick={() => setBannerSource("game")}
                    >
                      Ảnh bìa Game ({gameBanners.length})
                    </button>
                  </div>
                ) : (
                  <span className="gv-profile-filter-hint">
                    {category === "theme"
                      ? "Nhấn để xem thử trực tiếp trên giao diện app"
                      : "Nhấn vật phẩm đã có để trang bị, hoặc vật phẩm khóa để mua"}
                  </span>
                )}

                {!(category === "banner" && bannerSource === "game") && (
                  <div className="gv-profile-segmented" role="group" aria-label="Lọc vật phẩm">
                    <button
                      type="button"
                      className={ownershipFilter === "all" ? "active" : ""}
                      onClick={() => setOwnershipFilter("all")}
                    >
                      Tất cả ({allCategoryItems.length})
                    </button>
                    <button
                      type="button"
                      className={ownershipFilter === "owned" ? "active" : ""}
                      onClick={() => setOwnershipFilter("owned")}
                    >
                      Đã có ({ownedCount})
                    </button>
                  </div>
                )}
              </div>

              {category === "banner" && bannerSource === "game" ? (
                <div className="gv-profile-game-pane">
                  {gameBanners.length === 0 ? (
                    <p className="gv-muted" style={{ fontSize: 12 }}>
                      Thư viện chưa có game kèm ảnh bìa. Đồng bộ thư viện rồi mở lại để chọn nền theo game.
                    </p>
                  ) : (
                    <>
                      <div className="gv-profile-game-search">
                        <Search size={14} aria-hidden="true" />
                        <input
                          type="search"
                          value={gameSearch}
                          onChange={(e) => setGameSearch(e.target.value)}
                          placeholder="Tìm game trong thư viện..."
                          aria-label="Tìm game làm nền hồ sơ"
                        />
                      </div>
                      <div className="gv-profile-preset-grid gv-banner-presets">
                        {filteredGameBanners.map((game) => {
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
                      {filteredGameBanners.length === 0 && (
                        <p className="gv-muted" style={{ fontSize: 12 }}>
                          Không tìm thấy game phù hợp với "{gameSearch}".
                        </p>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <div
                  className={`gv-profile-preset-grid gv-profile-shop-grid ${
                    category === "banner" || category === "name" || category === "theme"
                      ? "gv-banner-presets"
                      : "gv-shop-avatar-grid"
                  }`}
                >
                  {/* Default / Unequip Tile */}
                  <button
                    type="button"
                    className={`gv-profile-preset gv-profile-shop-tile gv-profile-default-tile ${
                      selectedId === null ? "is-selected" : ""
                    }`}
                    aria-pressed={selectedId === null}
                    onClick={() => selectSlotItem(category, null)}
                  >
                    <div className="gv-profile-shop-art gv-profile-default-art">
                      <Sparkles size={18} aria-hidden="true" />
                    </div>
                    <span className="gv-preset-name">Mặc định</span>
                    {selectedId === null && (
                      <Check className="gv-preset-check" size={16} aria-hidden="true" />
                    )}
                  </button>

                  {visibleCategoryItems.map((item) => {
                    const isOwned =
                      owned.has(item.id) || (!item.gameSetId && item.id === selectedId);
                    const isSelected = selectedId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`gv-profile-preset gv-profile-shop-tile ${
                          isSelected ? "is-selected" : ""
                        } ${!isOwned ? "is-locked" : ""}`}
                        title={
                          isOwned
                            ? item.name
                            : `${item.name} — ${asCoins(item.price)} (Nhấn để mua)`
                        }
                        aria-pressed={isSelected}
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
              )}
            </div>
          ) : (
            <div className="gv-profile-account-pane gv-stack">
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

              {DISCORD_ENABLED && <div className="gv-card-subtle gv-stack-sm" role="region" aria-label="Liên kết Discord">
                <div className="gv-top" style={{ gap: 10 }}>
                  <div className="gv-stack-sm" style={{ gap: 4 }}>
                    <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                      <Link2 size={14} className="gv-text-cyan" />
                      Liên kết Discord
                    </strong>
                    {discordState.discordLinked && discordState.discordId ? (
                      <span className="gv-muted" style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#6ee7b7" }}>
                        <CheckCircle2 size={13} />
                        Đã liên kết: <code style={{ fontFamily: "monospace", color: "#fff" }}>{discordState.discordId}</code>
                      </span>
                    ) : (
                      <span className="gv-muted">
                        Chưa liên kết — liên kết Discord 1-click để nhận @mention khi mời chơi hoặc yêu cầu stream.
                      </span>
                    )}
                  </div>
                  <div className="gv-actions">
                    {(() => {
                      const validInvite = isAllowedDiscordInviteUrl(
                        discordInviteUrl ?? me.discordInviteUrl,
                      );
                      if (!validInvite) return null;
                      return (
                        <button
                          type="button"
                          disabled={unlinkingDiscord}
                          onClick={() => {
                            if (onOpenExternal) {
                              void onOpenExternal(validInvite);
                            } else if (typeof window !== "undefined") {
                              window.open(validInvite, "_blank", "noopener,noreferrer");
                            }
                          }}
                        >
                          <ExternalLink size={13} />
                          Vào nhóm Discord
                        </button>
                      );
                    })()}
                    {onOpenDiscordModal && (
                      <button
                        type="button"
                        disabled={unlinkingDiscord}
                        onClick={onOpenDiscordModal}
                      >
                        <Link2 size={13} />
                        {discordState.discordLinked ? "Đổi Discord" : "Liên kết Discord"}
                      </button>
                    )}
                    {discordState.discordLinked && (
                      <button
                        type="button"
                        className="gv-btn-danger"
                        disabled={unlinkingDiscord}
                        onClick={() => void handleUnlinkDiscord()}
                      >
                        <Unlink size={13} />
                        {unlinkingDiscord ? "Đang hủy..." : "Hủy liên kết"}
                      </button>
                    )}
                  </div>
                </div>
              </div>}

              {blockedSection}
            </div>
          )}
        </div>
      </fieldset>

      {error && (
        <p className="gv-error" role="alert" style={{ margin: "0 22px" }}>
          {error}
        </p>
      )}

      <div className="gv-profile-studio-footer">
        <div className="gv-profile-dirty-summary">
          {dirtySlots.length > 0 ? (
            <>
              <span>
                Chưa lưu: <strong>{dirtySlots.join(", ")}</strong>
              </span>
              <button
                type="button"
                className="gv-profile-reset-btn"
                disabled={busy || buying}
                onClick={resetChanges}
              >
                <RotateCcw size={13} /> Hoàn tác
              </button>
            </>
          ) : (
            <span className="gv-muted">Chưa có thay đổi</span>
          )}
        </div>
        <div className="gv-modal-actions" style={{ marginTop: 0 }}>
          <button type="button" disabled={busy || buying} onClick={onCancel}>
            Hủy
          </button>
          <button type="submit" className="gv-primary" disabled={busy || buying}>
            {busy ? "Đang lưu…" : "Lưu thay đổi"}
          </button>
        </div>
      </div>
    </form>
  );
}
