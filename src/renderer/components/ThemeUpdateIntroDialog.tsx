import { useEffect, useRef, useState } from 'react';
import { Coins, Image as ImageIcon, Palette, Sparkles, Store, UserRoundPlus } from 'lucide-react';
import { compareSemver, normalizeAppVersion } from '../../shared/community-live.js';
import type { PostUpdateInfo } from '../../shared/types.js';

const THEME_INTRO_VERSION = '1.0.49';
export const THEME_UPDATE_INTRO_STORAGE_KEY = 'gv_theme_update_intro_v2_completed';
export const THEME_INTRO_SCREENSHOT_PATH = 'shop/sets/phantom-blade-zero/wallpaper.webp';

export function shouldShowThemeUpdateIntro(info: PostUpdateInfo): boolean {
  const previous = normalizeAppVersion(info.previousVersion);
  const current = normalizeAppVersion(info.currentVersion);
  if (!info.justUpdated || !previous || !current) return false;
  return compareSemver(previous, THEME_INTRO_VERSION) < 0 && compareSemver(current, THEME_INTRO_VERSION) >= 0;
}

export function ThemeUpdateIntroDialog({
  onComplete,
  onOpenShop,
}: {
  onComplete: () => void;
  onOpenShop: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [screenshotMissing, setScreenshotMissing] = useState(false);
  const screenshotUrl = `${import.meta.env.BASE_URL}${THEME_INTRO_SCREENSHOT_PATH}`;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="theme-update-intro-title"
      aria-describedby="theme-update-intro-description"
      onCancel={(event) => {
        event.preventDefault();
        onComplete();
      }}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-2xl border border-amd-border bg-amd-card p-0 text-amd-text shadow-2xl backdrop:bg-black/75"
    >
      <div className="flex max-h-[calc(100dvh-2rem-2px)] flex-col">
        <div className="min-h-0 overflow-y-auto px-5 pt-5 sm:px-7 sm:pt-7">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-red-500/35 bg-red-500/10 px-2.5 py-1 text-xs font-semibold text-red-300">
            <Sparkles aria-hidden="true" className="size-3.5" />
            <span>Cửa hàng mở cửa trở lại · Bản cập nhật mới</span>
          </div>

          <h2 id="theme-update-intro-title" className="mt-3 text-xl font-bold tracking-tight sm:text-2xl">
            Nền Phantom Blade Zero mới &amp; Mời bạn nhận xu
          </h2>
          <p id="theme-update-intro-description" className="mt-1.5 text-sm leading-relaxed text-amd-muted">
            Cửa hàng GameVault đã chính thức mở lại với bộ giao diện <strong className="text-amd-text">Phantom Blade Zero</strong> hoàn toàn mới cùng cơ chế mời bạn bè và nhiệm vụ cày xu mỗi ngày.
          </p>

          {/* Phantom Blade Zero Theme Highlight */}
          <div className="mt-4 rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 sm:p-4">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-red-500/20 text-red-300">
                <Palette aria-hidden="true" className="size-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm font-bold text-amd-text">
                    Theme Phantom Blade Zero (Thủy mặc Huyết đao)
                  </strong>
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-300">
                    <Coins aria-hidden="true" className="size-3" />
                    400 xu
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-amd-muted">
                  Video nền 1080p chuyển sắc thủy mặc, nút giấy xé nhám nhiễu hạt và phông chữ thiết kế riêng. Nền app mở khóa bằng <strong className="text-amd-text">400 xu</strong> trong Cửa hàng (kèm Avatar, Khung rồng &amp; Nền hồ sơ miễn phí).
                </p>
              </div>
            </div>
          </div>

          {/* Referral & Coin Farming Highlight */}
          <div className="mt-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 sm:p-4">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                <UserRoundPlus aria-hidden="true" className="size-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm font-bold text-amd-text">
                    Mời bạn nhận xu &amp; Cày xu nhiệm vụ
                  </strong>
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                    +400 xu / lượt mời
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-amd-muted">
                  Chia sẻ mã hoặc link mời trong tab <strong className="text-amd-text">Mời bạn bè</strong>: bạn nhận <strong className="text-amd-text">400 xu</strong> (đủ mua ngay nền Phantom Blade Zero!) và bạn mới nhận <strong className="text-amd-text">200 xu</strong> khi thêm game và chơi đủ 60 phút trong 2 ngày. Ngoài ra có thêm nhiệm vụ chơi game ngày, chuỗi tuần và thành tựu tích xu.
                </p>
              </div>
            </div>
          </div>

          {/* Store Theme Preview */}
          <div className="mt-4">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amd-muted">
              <ImageIcon aria-hidden="true" className="size-3.5" />
              <span>Xem trước nền Phantom Blade Zero</span>
            </div>
            <div className="overflow-hidden rounded-xl border border-amd-border bg-amd-dark/80">
              {!screenshotMissing ? (
                <img
                  src={screenshotUrl}
                  alt="Xem trước nền Phantom Blade Zero mới trong Cửa hàng GameVault"
                  className="block max-h-64 w-full object-cover object-center"
                  onError={() => setScreenshotMissing(true)}
                />
              ) : (
                <div className="flex aspect-[16/9] max-h-56 w-full flex-col items-center justify-center gap-2 px-4 text-center">
                  <ImageIcon aria-hidden="true" className="size-8 text-amd-muted/60" />
                  <p className="text-xs font-semibold text-amd-text">
                    Theme Phantom Blade Zero đã có mặt trong Cửa hàng
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap justify-end gap-2.5 px-5 pt-4 pb-5 sm:px-7 sm:pt-5">
          <button
            type="button"
            onClick={onComplete}
            className="min-h-10 rounded-lg border border-amd-border px-3.5 text-sm font-semibold hover:bg-amd-card-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amd-red"
          >
            Để sau
          </button>
          <button
            type="button"
            onClick={() => {
              onComplete();
              onOpenShop();
            }}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-amd-red px-4 text-sm font-bold text-white hover:bg-amd-red-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amd-red"
          >
            <Store aria-hidden="true" className="size-4" />
            <span>Mở Cửa hàng ngay</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
