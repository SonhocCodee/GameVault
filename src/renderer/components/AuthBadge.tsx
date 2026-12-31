import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  LogIn,
  LogOut,
  Cpu,
  ChevronDown,
  Loader2,
  User,
  ShieldCheck,
  Globe,
  Settings,
  RefreshCw,
  Monitor,
  Check,
  Palette,
  Zap,
  FolderSync,
  Gamepad2,
  Sparkles,
  BookmarkPlus,
  Pause,
  Play,
  Bug,
  HardDrive,
} from 'lucide-react';
import { type AuthStatus, type HardwareInfo, isAdminEmail } from '../../shared/types.js';
import { type PublicProfile } from '../../shared/community.js';
import { SHOP_ITEMS } from '../../shared/shop.js';
import { readDevShopLook } from '../community/dev-shop.ts';
import { Avatar } from '../community/CommunityWidgets.js';
import { getShopTheme, setShopTheme } from '../shop-theme.js';
import { useThemeMotionPaused } from '../use-theme-motion.ts';
import { formatUserError } from '../utils/error-messages.ts';

interface AuthBadgeProps {
  shopUid?: string;
  ownedItems?: readonly string[];
  onRefreshShop?: () => void;
  onOpenSettingsModal?: () => void;
  onChanged?: (status: AuthStatus) => void;
  onOpenAdminModal?: () => void;
  onOpenProfile?: () => void;
  onOpenSyncModal?: (tab?: 'library' | 'drive_media' | 'local_f6') => void;
  onScanLocalGames?: () => void | Promise<void>;
  scanningLocalGames?: boolean;
  onScanAndBackupAllSaves?: () => void | Promise<void>;
  scanningAllSaves?: boolean;
  onEnrichCovers?: () => void | Promise<void>;
  onOpenWishlistModal?: () => void;
  onOpenBugAndUpdateModal?: (tab?: 'bugs' | 'updates') => void;
  hasUpdateBadge?: boolean;
}

/**
 * Navbar identity widget: "Đăng nhập" button when logged out (opens the system
 * browser via OAuth loopback), avatar + dropdown when logged in.
 */
export const AuthBadge: React.FC<AuthBadgeProps> = ({
  shopUid, ownedItems, onRefreshShop,
  onChanged,
  onOpenAdminModal,
  onOpenProfile,
  onOpenSettingsModal,
  onOpenSyncModal,
  onScanLocalGames,
  scanningLocalGames = false,
  onScanAndBackupAllSaves,
  scanningAllSaves = false,
  onEnrichCovers,
  onOpenWishlistModal,
  onOpenBugAndUpdateModal,
  hasUpdateBadge = false,
}) => {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [communityProfile, setCommunityProfile] = useState<PublicProfile | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [hwModalOpen, setHwModalOpen] = useState<boolean>(false);
  const [detectedHw, setDetectedHw] = useState<HardwareInfo | null>(null);
  const [detectingHw, setDetectingHw] = useState<boolean>(false);
  const [hwSaved, setHwSaved] = useState<boolean>(false);
  const [activeTheme, setActiveTheme] = useState<string | null>(null);
  const [motionPaused, setMotionPaused] = useThemeMotionPaused();
  const ownedThemes = !import.meta.env.DEV && shopUid && shopUid === status?.profile?.uid && ownedItems ? ownedItems :
    SHOP_ITEMS.filter((item) => item.category === 'theme' && (import.meta.env.DEV || item.price === 0)).map((item) => item.id);
  const menuRef = useRef<HTMLDivElement>(null);

  const formatVram = (vramMb: number): string => {
    if (!vramMb || vramMb <= 0) return '';
    return vramMb >= 1024 ? `${(vramMb / 1024).toFixed(vramMb % 1024 === 0 ? 0 : 1)} GB` : `${vramMb} MB`;
  };

  const loadCommunityProfile = async () => {
    try {
      const me = await window.electronAPI.communityRequest?.<PublicProfile>('/api/community/me', 'GET');
      if (me) setCommunityProfile(import.meta.env.DEV
        ? { ...me, shopLook: readDevShopLook(me.uid, window.localStorage) }
        : me);
    } catch {
      // community profile is optional
    }
  };

  const refresh = async () => {
    try {
      const next = await window.electronAPI.getAuthStatus();
      setStatus(next);
      onChanged?.(next);
      if (next?.loggedIn) {
        void loadCommunityProfile();
      } else {
        setCommunityProfile(null);
      }
    } catch {
      // auth status is optional
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const changed = () => void refresh();
    const profileChanged = (event: Event) => {
      const detail = (event as CustomEvent<PublicProfile | null>).detail;
      if (detail) {
        setCommunityProfile(detail);
      } else {
        void loadCommunityProfile();
      }
    };
    window.addEventListener('community-auth-changed', changed);
    window.addEventListener('community-profile-changed', profileChanged);
    return () => {
      window.removeEventListener('community-auth-changed', changed);
      window.removeEventListener('community-profile-changed', profileChanged);
    };
  }, []);

  useEffect(() => {
    const uid = status?.profile?.uid;
    if (!uid) {
      setActiveTheme(null);
      return;
    }
    setActiveTheme(getShopTheme(uid));
    const onThemeChange = (event: Event) => {
      const detail = (event as CustomEvent<{ uid: string; itemId: string | null }>).detail;
      if (detail?.uid === uid) setActiveTheme(detail.itemId);
    };
    window.addEventListener('gv-app-theme', onThemeChange);
    return () => window.removeEventListener('gv-app-theme', onThemeChange);
  }, [status?.profile?.uid]);

  useEffect(() => {
    const uid = status?.profile?.uid;
    if (import.meta.env.DEV || !menuOpen || !uid) return;
    if (shopUid === uid) onRefreshShop?.();
  }, [menuOpen, status?.profile?.uid, shopUid, onRefreshShop]);

  useEffect(() => {
    if (!menuOpen) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [menuOpen]);

  const openHwModal = async () => {
    setMenuOpen(false);
    setHwModalOpen(true);
    setHwSaved(false);
    setError(null);
    setDetectingHw(true);
    try {
      const [localRes, syncRes] = await Promise.allSettled([
        window.electronAPI.getHardwareInfo?.(false) ?? Promise.resolve(null),
        window.electronAPI.syncMyHardwareProfile?.(false) ?? Promise.resolve(null),
      ]);
      const local = localRes.status === 'fulfilled' ? localRes.value : null;
      if (local) setDetectedHw(local);
      if (syncRes.status === 'fulfilled' && syncRes.value) setHwSaved(true);
    } finally {
      setDetectingHw(false);
    }
  };

  const handleDetectHw = async () => {
    if (!window.electronAPI?.getHardwareInfo) return;
    setDetectingHw(true);
    setHwSaved(false);
    setError(null);
    try {
      const local = await window.electronAPI.getHardwareInfo(true);
      setDetectedHw(local);
      const synced = await window.electronAPI.syncMyHardwareProfile?.(true);
      if (synced) setHwSaved(true);
    } catch (err: any) {
      setError(formatUserError(err, 'Không thể nhận diện cấu hình phần cứng.'));
    } finally {
      setDetectingHw(false);
    }
  };

  const handleLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      await window.electronAPI.login();
      await refresh();
    } catch (err: any) {
      let msg = formatUserError(err, 'Đăng nhập Google thất bại hoặc đã bị hủy. Vui lòng thử lại.');
      if (msg.includes('access_denied') || msg.includes('Google trả về lỗi: access_denied')) {
        msg = 'Tài khoản chưa được cấp quyền (nếu app đang ở chế độ Testing trên Google Cloud, cần thêm email vào Test Users, hoặc chuyển app sang Publish/Production).';
      }
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    try {
      await window.electronAPI.logout();
      setMenuOpen(false);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const profile = status?.profile;
  const displayName = communityProfile?.nickname || profile?.displayName || 'Tài khoản';
  const avatarUrl = communityProfile?.avatarUrl || profile?.photoUrl;
  const hasTools = Boolean(
    onOpenSyncModal ||
    onScanLocalGames ||
    onScanAndBackupAllSaves ||
    onEnrichCovers ||
    onOpenWishlistModal ||
    onOpenBugAndUpdateModal,
  );

  return (
    <>
      {!status ? (
        <div className="h-8 w-8 animate-pulse rounded-full bg-amd-border" />
      ) : (
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Menu tài khoản"
            aria-expanded={menuOpen}
            className="relative flex items-center gap-2 rounded-lg border border-amd-border bg-amd-card py-1 pl-1 pr-2 transition hover:border-sky-400"
          >
            {hasUpdateBadge && (
              <span
                className="pointer-events-none absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-amd-dark"
                title="Có bản cập nhật mới"
              />
            )}
            {profile ? (
              <Avatar
                name={displayName}
                url={avatarUrl}
                look={communityProfile?.shopLook}
                size={24}
              />
            ) : (
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amd-border">
                <User className="h-3.5 w-3.5 text-amd-muted" />
              </span>
            )}
            <span className="hidden min-[1250px]:inline max-w-16 2xl:max-w-28 truncate text-xs font-semibold text-amd-text">{displayName}</span>
            <ChevronDown className="h-3 w-3 text-amd-muted" />
          </button>
          {menuOpen && (
            <div className="gv-account-menu absolute right-0 top-full z-50 mt-1 w-64 max-h-[calc(100vh-5rem)] overflow-y-auto rounded-xl border border-amd-border bg-amd-card p-1.5 shadow-2xl">
              <div className="px-2.5 py-1.5 text-[10px] text-amd-muted border-b border-amd-border/60 mb-1">
                <div className="font-semibold text-amd-text truncate">{profile ? displayName : 'Khách'}</div>
                <div className="truncate">{profile?.email}</div>
              </div>
              {onOpenSettingsModal && <button onClick={() => { setMenuOpen(false); onOpenSettingsModal(); }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-amd-text hover:bg-amd-dark">
                <Settings className="h-3.5 w-3.5" /> Cài đặt
              </button>}
              {!profile && <button data-navbar-sign-in onClick={handleLogin} disabled={busy}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-amd-text hover:bg-amd-dark disabled:opacity-50">
                <LogIn className="h-3.5 w-3.5" /> {busy ? 'Đang đăng nhập…' : 'Đăng nhập Google'}
              </button>}
              {profile && <>
              {onOpenProfile && (
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenProfile();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-amd-text transition hover:bg-amd-dark hover:text-white"
                >
                  <User className="h-3.5 w-3.5" />
                  Trang cá nhân
                </button>
              )}
              {isAdminEmail(profile.email) && onOpenAdminModal && (
                <>
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenAdminModal();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-amber-400 font-semibold transition hover:bg-amber-500/10 hover:text-amber-300"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Quản trị Bìa Game
                  </button>
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      window.electronAPI.openAdminWebPortal?.();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-sky-400 font-semibold transition hover:bg-sky-500/10 hover:text-sky-300"
                  >
                    <Globe className="h-3.5 w-3.5" />
                    Mở Web Admin (/admin)
                  </button>
                </>
              )}
              <button
                onClick={openHwModal}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-amd-muted transition hover:bg-amd-dark hover:text-white"
              >
                <Cpu className="h-3.5 w-3.5" />
                Cấu hình máy của tôi
              </button>
              </>}
              {hasTools && (
                <div className="my-1 border-t border-amd-border/60 pt-1">
                  <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-amd-muted">
                    <Zap className="h-3 w-3 text-amber-400" />
                    Công cụ
                  </div>
                  {onOpenSyncModal && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenSyncModal('library');
                        }}
                        title="Đồng bộ Thư viện Cloud, Drive Media & F6"
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amd-text transition hover:bg-amd-dark hover:text-sky-400"
                      >
                        <Zap className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                        <span className="truncate">Trung tâm Đồng bộ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenSyncModal('local_f6');
                        }}
                        title="Cut ảnh sang HDD E & đẩy lên Google Drive"
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amd-text transition hover:bg-amd-dark hover:text-amber-400"
                      >
                        <FolderSync className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span className="truncate">Gom ảnh (C: ➔ E: &amp; G:)</span>
                      </button>
                    </>
                  )}
                  {onScanLocalGames && (
                    <button
                      type="button"
                      disabled={scanningLocalGames}
                      onClick={async () => {
                        setMenuOpen(false);
                        await onScanLocalGames();
                      }}
                      title="Steam, Epic... (game ngoài tự bắt khi mở)"
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amd-text transition hover:bg-amd-dark hover:text-amd-red disabled:opacity-50"
                    >
                      {scanningLocalGames ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amd-red" />
                      ) : (
                        <Gamepad2 className="h-3.5 w-3.5 shrink-0 text-amd-red" />
                      )}
                      <span className="truncate">
                        {scanningLocalGames ? 'Đang quét game trên máy...' : 'Quét game trên máy'}
                      </span>
                    </button>
                  )}
                  {onScanAndBackupAllSaves && (
                    <button
                      type="button"
                      disabled={scanningAllSaves}
                      onClick={async () => {
                        setMenuOpen(false);
                        await onScanAndBackupAllSaves();
                      }}
                      title="Tự quét thư mục save cho toàn bộ game offline, backup và đẩy lên Google Drive"
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amd-text transition hover:bg-amd-dark hover:text-sky-400 disabled:opacity-50"
                    >
                      {scanningAllSaves ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
                      ) : (
                        <HardDrive className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      )}
                      <span className="truncate">
                        {scanningAllSaves ? 'Đang quét save...' : 'Quét & Backup Save'}
                      </span>
                    </button>
                  )}
                  {onEnrichCovers && (
                    <button
                      type="button"
                      onClick={async () => {
                        setMenuOpen(false);
                        await onEnrichCovers();
                      }}
                      title="Tự động tải ảnh game còn thiếu"
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amd-text transition hover:bg-amd-dark hover:text-amber-400"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span className="truncate">Tìm nạp ảnh bìa (Enrich)</span>
                    </button>
                  )}
                  {onOpenWishlistModal && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenWishlistModal();
                      }}
                      title="Thêm game chờ chơi hoặc đã phá đảo"
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amd-text transition hover:bg-amd-dark hover:text-purple-400"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                      <span className="truncate">Thêm game từ Steam</span>
                    </button>
                  )}
                  {onOpenBugAndUpdateModal && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenBugAndUpdateModal('bugs');
                        }}
                        title="Báo lỗi (Bug)"
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amd-text transition hover:bg-amd-dark hover:text-amd-red"
                      >
                        <Bug className="h-3.5 w-3.5 shrink-0 text-amd-red" />
                        <span className="truncate">Báo lỗi (Bug)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenBugAndUpdateModal('updates');
                        }}
                        title="Xem nhật ký bản mới & kiểm tra update"
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amd-text transition hover:bg-amd-dark hover:text-emerald-400"
                      >
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span className="truncate">Cập nhật &amp; Đã fix gì</span>
                      </button>
                    </>
                  )}
                </div>
              )}
              {profile && <>
              <div className="my-1 border-t border-amd-border/60 pt-1">
                <details className="group/themes">
                  <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-amd-muted hover:bg-amd-dark">
                    <Palette className="h-3 w-3" />
                    Đổi nhanh theme
                    <ChevronDown className="ml-auto h-3.5 w-3.5 group-open/themes:rotate-180" />
                  </summary>
                  <div className="max-h-[min(12rem,30vh)] overflow-y-auto overscroll-contain">
                    <button
                      type="button"
                      onClick={() => {
                        setShopTheme(profile.uid, null);
                        setActiveTheme(null);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs text-amd-text transition hover:bg-amd-dark"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/25 bg-[#14151a]" />
                        <span className="truncate">Mặc định</span>
                      </span>
                      {activeTheme === null && <Check className="h-3.5 w-3.5 shrink-0 text-sky-400" />}
                    </button>
                    {SHOP_ITEMS.filter((item) => item.category === 'theme' && ownedThemes.includes(item.id)).map((t) => {
                      const id = t.id;
                      const selected = activeTheme === id;
                      return (
                        <button
                          key={id}
                          aria-pressed={selected}
                          type="button"
                          onClick={() => {
                            setShopTheme(profile.uid, id);
                            setActiveTheme(id);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs text-amd-text transition hover:bg-amd-dark"
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full border"
                              style={{ backgroundColor: t.colors[3], borderColor: t.colors[4] }}
                            />
                            <span className="truncate">{t.name}</span>
                          </span>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0 text-sky-400" />}
                        </button>
                      );
                    })}
                  </div>
                </details>
                <button
                  type="button"
                  aria-pressed={motionPaused}
                  onClick={() => setMotionPaused(!motionPaused)}
                  title="Áp dụng cho mọi theme, kể cả theme ra mắt sau này"
                  className="mt-1 flex w-full items-center justify-between gap-2 rounded-lg border border-amd-border/60 px-2.5 py-1.5 text-xs text-amd-text transition hover:bg-amd-dark"
                >
                  <span className="flex items-center gap-2 truncate">
                    {motionPaused ? (
                      <Play className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <Pause className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    )}
                    <span className="truncate">
                      {motionPaused
                        ? 'Bật lại hiệu ứng nền'
                        : 'Tạm dừng hiệu ứng nền'}
                    </span>
                  </span>
                  <span
                    className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-amd-muted"
                  >
                    {motionPaused ? 'Đang dừng' : 'Đang chạy'}
                  </span>
                </button>
              </div>
              <button
                onClick={handleLogout}
                disabled={busy}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-amd-muted transition hover:bg-red-500/10 hover:text-red-400 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
                Đăng xuất
              </button>
              </>}
            </div>
          )}
        </div>
      )}

      {/* Hardware profile modal */}
        {hwModalOpen && createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-md animate-in fade-in duration-150">
          <div className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-amd-border bg-amd-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Cpu className="h-5 w-5 text-sky-400" />
                <span>Cấu hình máy của tôi</span>
              </h3>
              <button
                type="button"
                onClick={handleDetectHw}
                disabled={detectingHw}
                title="Quét lại phần cứng máy hiện tại và điền vào form"
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${detectingHw ? 'animate-spin' : ''}`} />
                {detectingHw ? 'Đang quét…' : 'Tự nhận diện'}
              </button>
            </div>
            <p className="text-xs text-amd-muted">
              Tự động nhận diện chính xác theo phần cứng máy đang đăng nhập (không cho chỉnh sửa thủ công) để gắn vào review & kết quả đo FPS.
            </p>
            <div className="rounded-xl border border-amd-border bg-amd-dark/80 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between text-amd-muted font-semibold">
                <span className="flex items-center gap-1.5 text-sky-300">
                  <Monitor className="h-3.5 w-3.5" />
                  Phần cứng máy hiện tại
                </span>
                {hwSaved && (
                  <span className="text-[10px] font-semibold text-emerald-400">Đã đồng bộ cloud ✓</span>
                )}
              </div>
              {detectingHw && !detectedHw ? (
                <div className="flex items-center gap-2 py-2 text-amd-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                  Đang đọc CPU, GPU, RAM, màn hình…
                </div>
              ) : detectedHw ? (
                <div className="space-y-2 text-[#e5e7eb]">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-amd-muted">Card đồ họa (GPU)</div>
                    <div className="font-semibold text-white">
                      {detectedHw.gpus.length > 0
                        ? detectedHw.gpus.map((g) => `${g.name}${g.vram_mb ? ` (${formatVram(g.vram_mb)})` : ''}`).join(' + ')
                        : 'Không rõ'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-amd-muted">CPU</div>
                    <div className="font-semibold text-white">
                      {detectedHw.cpu_name || 'Không rõ'}
                      {detectedHw.cpu_cores ? <span className="font-normal text-amd-muted"> ({detectedHw.cpu_cores} nhân / {detectedHw.cpu_threads} luồng)</span> : null}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-amd-muted">RAM</div>
                      <div className="font-mono font-semibold text-white">{detectedHw.ram_gb ? `${detectedHw.ram_gb} GB` : '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-amd-muted">Màn hình</div>
                      <div className="font-mono font-semibold text-white">
                        {detectedHw.display?.width
                          ? `${detectedHw.display.width}×${detectedHw.display.height}${detectedHw.display.refresh_hz ? ` @ ${detectedHw.display.refresh_hz}Hz` : ''}`
                          : '—'}
                      </div>
                    </div>
                  </div>
                  {detectedHw.os_name && (
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-amd-muted">Hệ điều hành</div>
                      <div className="text-[11px] text-[#9ca3af]">{detectedHw.os_name}</div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-amd-muted">Không đọc được thông tin phần cứng.</div>
              )}
            </div>
            {error && <p className="text-xs text-red-400">{error}</p>}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => setHwModalOpen(false)}
                className="rounded-lg border border-amd-border bg-amd-dark px-4 py-1.5 text-xs font-semibold text-white hover:border-sky-400"
              >
                Đóng
              </button>
            </div>
          </div>
          </div>,
          document.body,
        )}

      {/* Login error toast */}
      {error && !hwModalOpen && (
        <div className="fixed bottom-20 right-6 z-50 max-w-sm rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300 shadow-2xl">
          {error}
        </div>
      )}
    </>
  );
};
