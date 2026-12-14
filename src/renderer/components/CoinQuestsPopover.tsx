import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  Check,
  Coins,
  Copy,
  Gamepad2,
  Heart,
  Link2,
  Loader2,
  LogIn,
  MessageSquareText,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Trophy,
  UserRoundPlus,
  X,
} from 'lucide-react';
import { SHOP_REWARDS, type ShopState } from '../../shared/shop.js';
import type { ReferralState } from '../../shared/referrals.js';

export type ShopSubTab = 'store' | 'owned' | 'quests' | 'invite' | 'history';

interface CoinQuestsPopoverProps {
  loggedIn: boolean;
  shopState: ShopState | null;
  shopLoading: boolean;
  shopError: string;
  referralState: ReferralState | null;
  referralLoading: boolean;
  onRefresh: () => void;
  onClose: () => void;
  onOpenShop: (tab?: ShopSubTab) => void;
  onOpenCommunityPost: () => void;
  onOpenProfile: () => void;
  onOpenAddGame: () => void;
  onOpenSync: () => void;
  onSignIn: () => void;
}

const ONBOARDING_META: Array<{
  key: keyof typeof SHOP_REWARDS.onboarding;
  label: string;
  actionLabel?: string;
  action?: 'library' | 'equip' | 'community';
}> = [
  { key: 'library', label: 'Thêm game đầu tiên & đồng bộ thư viện', actionLabel: 'Đồng bộ', action: 'library' },
  { key: 'play', label: 'Chơi game đủ 15 phút lần đầu' },
  { key: 'equip', label: 'Trang bị avatar, khung hoặc nền hồ sơ', actionLabel: 'Tủ đồ', action: 'equip' },
  { key: 'community', label: 'Đăng bài hoặc bình luận hợp lệ lần đầu', actionLabel: 'Cộng đồng', action: 'community' },
  { key: 'like', label: 'Thả tim bài viết hợp lệ lần đầu', actionLabel: 'Cộng đồng', action: 'community' },
];

const formatCoins = (n: number) => `${new Intl.NumberFormat('vi-VN').format(n)} xu`;

export const CoinQuestsPopover: React.FC<CoinQuestsPopoverProps> = ({
  loggedIn,
  shopState,
  shopLoading,
  shopError,
  referralState,
  referralLoading,
  onRefresh,
  onClose,
  onOpenShop,
  onOpenCommunityPost,
  onOpenProfile,
  onOpenAddGame,
  onOpenSync,
  onSignIn,
}) => {
  const [copyNotice, setCopyNotice] = useState<string>('');
  const [copyError, setCopyError] = useState<string>('');

  useEffect(() => {
    if (!copyNotice && !copyError) return;
    const t = window.setTimeout(() => {
      setCopyNotice('');
      setCopyError('');
    }, 2400);
    return () => window.clearTimeout(t);
  }, [copyNotice, copyError]);

  const copyText = async (value: string, label: string) => {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(value);
      setCopyNotice(`Đã sao chép ${label}`);
    } catch {
      setCopyError(`Hãy sao chép thủ công: ${value}`);
    }
  };

  const minutes = shopState?.playMinutes ?? 0;
  const postDone = Boolean(shopState?.posts);
  const interactionEarned = Math.min(
    SHOP_REWARDS.interactionDailyCap,
    ((shopState?.comments ?? 0) + (shopState?.given ?? 0)) * SHOP_REWARDS.interactionCoins,
  );
  const interactionMaxSteps = Math.floor(SHOP_REWARDS.interactionDailyCap / SHOP_REWARDS.interactionCoins);
  const interactionSteps = Math.min(
    interactionMaxSteps,
    Math.floor(interactionEarned / SHOP_REWARDS.interactionCoins),
  );
  const interactionDone = interactionEarned >= SHOP_REWARDS.interactionDailyCap;
  const dailyEarned = SHOP_REWARDS.playSteps.reduce(
    (sum, step) => sum + (minutes >= step.minutes ? step.coins : 0),
    (postDone ? SHOP_REWARDS.postCoins : 0) + interactionEarned,
  );
  const dailyMax = SHOP_REWARDS.playSteps.reduce<number>(
    (sum, step) => sum + step.coins,
    SHOP_REWARDS.postCoins + SHOP_REWARDS.interactionDailyCap,
  );
  const weeklyDays = shopState?.missions?.weeklyDays ?? 0;
  const completedOnboarding = new Set(shopState?.missions?.onboarding ?? []);
  const pendingOnboarding = ONBOARDING_META.filter((item) => !completedOnboarding.has(item.key));

  const nextPlayStep = SHOP_REWARDS.playSteps.find((s) => minutes < s.minutes);
  const maxPlayTarget = SHOP_REWARDS.playSteps[SHOP_REWARDS.playSteps.length - 1].minutes;
  const playBarTarget = nextPlayStep ? nextPlayStep.minutes : maxPlayTarget;
  const playBarPercent = Math.min(100, Math.round((minutes / playBarTarget) * 100));

  const handleOnboardingAction = (action?: 'library' | 'equip' | 'community') => {
    onClose();
    if (action === 'library') onOpenSync();
    else if (action === 'equip') onOpenShop('owned');
    else if (action === 'community') onOpenCommunityPost();
  };

  return (
    <div
      role="dialog"
      aria-label="Nhiệm vụ kiếm xu"
      className="gv-coin-popover absolute right-0 top-full z-50 mt-2 w-[min(430px,calc(100vw-1.5rem))] max-h-[calc(100vh-5.5rem)] overflow-y-auto rounded-xl border border-amd-border bg-amd-dark p-3.5 text-amd-text shadow-2xl shadow-black/75"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-amd-border/80 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/35 bg-amber-500/15 text-amber-400">
            <Coins className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-amd-text tabular-nums">
                {loggedIn ? formatCoins(shopState?.balance ?? 0) : 'Kiếm xu GameVault'}
              </span>
              {loggedIn && (
                <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300 tabular-nums">
                  Hôm nay {dailyEarned}/{dailyMax} xu
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-amd-muted">
              Làm nhiệm vụ &amp; mời bạn bè để đổi Theme, Avatar, Khung
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {loggedIn && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={shopLoading}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-amd-border bg-amd-card text-amd-muted transition hover:border-amd-red hover:text-amd-text disabled:opacity-50"
              title="Làm mới tiến trình nhiệm vụ"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${shopLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-amd-border bg-amd-card text-amd-muted transition hover:border-amd-red hover:text-amd-text"
            title="Đóng"
            aria-label="Đóng cửa sổ nhiệm vụ"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {!loggedIn ? (
        <div className="mt-3 rounded-lg border border-amd-border bg-amd-card p-3.5 text-center">
          <p className="text-xs font-semibold text-amd-text">
            Đăng nhập Google để tích xu &amp; mở khóa bộ sưu tập Theme
          </p>
          <p className="mt-1 text-[11px] text-amd-muted">
            Chơi game mỗi ngày nhận tối đa {dailyMax} xu, mời bạn bè nhận +400 xu/lượt.
          </p>
          <div className="mt-3 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onSignIn();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amd-red px-3.5 py-1.5 text-xs font-bold text-white transition hover:brightness-110"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Đăng nhập ngay</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenShop('store');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-dark px-3 py-1.5 text-xs font-semibold text-amd-text transition hover:border-amd-red"
            >
              <ShoppingBag className="h-3.5 w-3.5 text-amber-400" />
              <span>Xem Cửa hàng</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {shopError && (
            <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300">
              {shopError}
            </p>
          )}

          {/* Section 1: Daily Missions */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-amd-text">Nhiệm vụ hôm nay</h3>
              <span className="text-[10px] text-amd-muted">Làm mới lúc 00:00 (VN)</span>
            </div>

            {/* Playtime daily milestone bar */}
            <div className="rounded-lg border border-amd-border bg-amd-card p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Gamepad2 className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="truncate text-xs font-semibold text-amd-text">
                    Chơi game hôm nay
                  </span>
                </div>
                <span className="shrink-0 text-[11px] font-bold text-amber-300 tabular-nums">
                  {minutes}/{playBarTarget} phút
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-amd-dark">
                <div
                  className="h-full rounded-full bg-amber-400 transition-all duration-300"
                  style={{ width: `${playBarPercent}%` }}
                />
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                {SHOP_REWARDS.playSteps.map((step) => {
                  const done = minutes >= step.minutes;
                  return (
                    <div
                      key={step.minutes}
                      className={`flex items-center justify-center gap-1 rounded border px-1.5 py-1 text-[10px] font-bold tabular-nums ${
                        done
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-amd-border bg-amd-dark/70 text-amd-muted'
                      }`}
                    >
                      {done && <Check className="h-2.5 w-2.5 shrink-0" />}
                      <span>{step.minutes}p</span>
                      <span className={done ? 'text-emerald-200' : 'text-amber-300'}>+{step.coins}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Community daily post task */}
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amd-border bg-amd-card px-2.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                    postDone
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-sky-500/35 bg-sky-500/10 text-sky-300'
                  }`}
                >
                  {postDone ? <Check className="h-3.5 w-3.5" /> : <MessageSquareText className="h-3.5 w-3.5" />}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-amd-text">
                    Đăng bài cộng đồng
                  </div>
                  <div className="text-[10px] text-amd-muted">
                    {postDone ? 'Đã nhận thưởng hôm nay' : 'Kèm ảnh và chọn game tương ứng'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-[11px] font-bold tabular-nums ${postDone ? 'text-emerald-300' : 'text-amber-300'}`}>
                  +{SHOP_REWARDS.postCoins} xu
                </span>
                {!postDone && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCommunityPost();
                    }}
                    className="rounded-md bg-sky-500/20 border border-sky-500/40 px-2 py-1 text-[10px] font-bold text-sky-300 transition hover:bg-sky-500 hover:text-white"
                  >
                    Đăng bài
                  </button>
                )}
              </div>
            </div>

            {/* Like & comment daily cap task */}
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amd-border bg-amd-card px-2.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                    interactionDone
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {interactionDone ? <Check className="h-3.5 w-3.5" /> : <Heart className="h-3.5 w-3.5" />}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-amd-text">
                    Thả tim &amp; bình luận ({interactionSteps}/{interactionMaxSteps} lượt)
                  </div>
                  <div className="text-[10px] text-amd-muted">
                    {interactionDone
                      ? `Đã đạt tối đa ${SHOP_REWARDS.interactionDailyCap} xu hôm nay`
                      : `+${SHOP_REWARDS.interactionCoins} xu mỗi lượt · Tối đa ${SHOP_REWARDS.interactionDailyCap} xu/ngày`}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-[11px] font-bold tabular-nums ${interactionDone ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {interactionEarned}/{SHOP_REWARDS.interactionDailyCap} xu
                </span>
                {!interactionDone && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCommunityPost();
                    }}
                    className="rounded-md bg-rose-500/20 border border-rose-500/40 px-2 py-1 text-[10px] font-bold text-rose-300 transition hover:bg-rose-500 hover:text-white"
                  >
                    Cộng đồng
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Weekly */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-amd-text">Tuần này</h3>
              <span className="text-[10px] text-amd-muted">Chơi ≥ 15 phút/ngày</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {SHOP_REWARDS.weeklySteps.map(({ days, coins }) => {
                const done = weeklyDays >= days;
                const val = Math.min(weeklyDays, days);
                return (
                  <div
                    key={days}
                    className={`rounded-lg border p-2 ${
                      done ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-amd-border bg-amd-card'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span className="flex items-center gap-1 font-semibold text-amd-text">
                        {done ? <Check className="h-3 w-3 text-emerald-400" /> : <CalendarDays className="h-3 w-3 text-amd-muted" />}
                        {days} ngày
                      </span>
                      <span className={`font-bold tabular-nums ${done ? 'text-emerald-300' : 'text-amber-300'}`}>
                        +{coins} xu
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-amd-dark">
                      <div
                        className={`h-full rounded-full transition-all ${done ? 'bg-emerald-400' : 'bg-amber-400'}`}
                        style={{ width: `${Math.round((val / days) * 100)}%` }}
                      />
                    </div>
                    <div className="mt-1 text-[10px] text-amd-muted tabular-nums">
                      {val}/{days} ngày
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[10px] text-amd-muted">
              Top 5 giờ chơi tuần: {SHOP_REWARDS.weeklyTopCoins.map((c, i) => `Top ${i + 1} +${c}`).join(' · ')} xu
            </p>
          </section>

          {/* Section 3: Referral Invite Box */}
          <section className="rounded-lg border border-amber-400/30 bg-amber-500/5 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <UserRoundPlus className="h-4 w-4 text-amber-400" />
                <h3 className="text-xs font-bold text-amd-text">Mời bạn bè nhận xu</h3>
              </div>
              <span className="text-[10px] font-bold text-amber-300">
                Bạn +400 xu · Bạn mới +200 xu
              </span>
            </div>

            {referralLoading && !referralState ? (
              <div className="mt-2 flex items-center gap-2 text-[11px] text-amd-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Đang tải mã mời...</span>
              </div>
            ) : referralState?.code ? (
              <div className="mt-2 space-y-2">
                <div className="flex items-center gap-1.5">
                  <code className="flex-1 truncate rounded-md border border-amd-border bg-amd-dark px-2.5 py-1 text-xs font-bold tracking-wider text-amber-300">
                    {referralState.code}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText(referralState.code, 'mã mời')}
                    className="inline-flex items-center gap-1 rounded-md border border-amd-border bg-amd-card px-2 py-1 text-[11px] font-semibold text-amd-text transition hover:border-amber-400"
                    title="Sao chép mã giới thiệu"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Mã</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        `https://gametracking.id.vn/invite/${referralState.code}`,
                        'link mời',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 border border-amber-400/40 px-2.5 py-1 text-[11px] font-bold text-amber-200 transition hover:bg-amber-500/30"
                    title="Sao chép link mời bạn bè"
                  >
                    <Link2 className="h-3 w-3" />
                    <span>Link mời</span>
                  </button>
                </div>
                {copyNotice && (
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                    <Check className="h-3 w-3" /> {copyNotice}
                  </p>
                )}
                {copyError && (
                  <p className="text-[11px] text-red-300">{copyError}</p>
                )}
              </div>
            ) : null}

            <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-amd-muted">
              <span>
                {referralState
                  ? `${referralState.total} lượt mời · ${new Intl.NumberFormat('vi-VN').format(referralState.earned)} xu đã nhận`
                  : 'Chia sẻ mã hoặc nhập mã từ bạn bè'}
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenShop('invite');
                }}
                className="inline-flex items-center gap-1 font-bold text-amber-300 hover:underline"
              >
                <span>Nhập mã &amp; chi tiết</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          </section>

          {/* Section 4: Incomplete Onboarding Quests (compact) */}
          {pendingOnboarding.length > 0 && (
            <section className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold text-amd-text">
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  <span>Làm quen ({5 - pendingOnboarding.length}/5)</span>
                </h3>
              </div>
              <div className="space-y-1">
                {pendingOnboarding.slice(0, 3).map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-2 rounded-lg border border-amd-border bg-amd-card px-2.5 py-1.5"
                  >
                    <span className="truncate text-[11px] text-amd-text">{item.label}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-bold text-amber-300 tabular-nums">
                        +{SHOP_REWARDS.onboarding[item.key]} xu
                      </span>
                      {item.action && item.actionLabel && (
                        <button
                          type="button"
                          onClick={() => handleOnboardingAction(item.action)}
                          className="rounded border border-amd-border bg-amd-dark px-1.5 py-0.5 text-[10px] font-semibold text-amd-text transition hover:border-amd-red"
                        >
                          {item.actionLabel}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Footer CTA */}
          <div className="flex items-center justify-between gap-2 border-t border-amd-border/80 pt-2.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenShop('quests');
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-amd-muted transition hover:text-amd-text"
            >
              <Trophy className="h-3.5 w-3.5 text-amber-400" />
              <span>Thành tựu &amp; tất cả nhiệm vụ</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenShop('store');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amd-red px-3 py-1.5 text-xs font-bold text-white transition hover:brightness-110"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>Mở Cửa hàng</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
