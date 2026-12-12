import { useEffect, useRef, useState } from 'react';
import { Gift, Image as ImageIcon, Palette, Sparkles, Store } from 'lucide-react';
import { compareSemver, normalizeAppVersion } from '../../shared/community-live.js';
import type { PostUpdateInfo } from '../../shared/types.js';

const THEME_INTRO_VERSION = '1.0.46';
export const THEME_UPDATE_INTRO_STORAGE_KEY = 'gv_theme_update_intro_v1_completed';
export const THEME_INTRO_SCREENSHOT_PATH = 'shop/intro/theme-store-preview.png';

const NEW_GAME_THEMES = [
  { id: 'elden-ring', game: 'Elden Ring', name: 'Ánh vàng Erdtree', accent: '#d8b56a' },
  { id: 'cyberpunk-2077', game: 'Cyberpunk 2077', name: 'Night City', accent: '#f3e600' },
  { id: 'black-myth-wukong', game: 'Black Myth: Wukong', name: 'Mây vàng Thiên Mệnh', accent: '#e0a43c' },
  { id: 'persona-5-royal', game: 'Persona 5 Royal', name: 'Phantom Thieves', accent: '#ff3b3f' },
  { id: 'hollow-knight', game: 'Hollow Knight', name: 'Linh hồn Hallownest', accent: '#c9d8ec' },
] as const;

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
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-xs font-semibold text-amber-300">
            <Sparkles aria-hidden="true" className="size-3.5" />
            <span>Bản cập nhật mới · Giao diện &amp; Cửa hàng</span>
          </div>

          <h2 id="theme-update-intro-title" className="mt-3 text-xl font-bold tracking-tight sm:text-2xl">
            5 Theme Game mới &amp; Quà tặng miễn phí FF7 Rebirth + Ghost of Tsushima
          </h2>
          <p id="theme-update-intro-description" className="mt-1.5 text-sm leading-relaxed text-amd-muted">
            Trải nghiệm giao diện nút bấm, bảng điều khiển và màu sắc thiết kế riêng theo từng tựa game ngay trong Cửa hàng GameVault.
          </p>

          {/* Free Gift Banner */}
          <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 sm:p-4">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                <Gift aria-hidden="true" className="size-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm font-bold text-amd-text">
                    Tặng miễn phí trọn bộ FF7 Rebirth &amp; Ghost of Tsushima
                  </strong>
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                    Free 0 xu
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-amd-muted">
                  Bao gồm Avatar, Khung avatar, Nền hồ sơ và Theme động — kèm giao diện nút và thanh điều hướng vừa được tinh chỉnh lại sắc nét hơn.
                </p>
              </div>
            </div>
          </div>

          {/* 5 New Themes */}
          <div className="mt-4">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amd-muted">
              <Palette aria-hidden="true" className="size-3.5" />
              <span>5 bộ Theme mới trong Cửa hàng</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {NEW_GAME_THEMES.map((theme) => (
                <div
                  key={theme.id}
                  className="flex items-center gap-2.5 rounded-lg border border-amd-border bg-amd-dark/70 px-3 py-2"
                >
                  <span
                    aria-hidden="true"
                    className="size-3 shrink-0 rounded-full ring-2 ring-white/15"
                    style={{ backgroundColor: theme.accent }}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-amd-text">{theme.game}</div>
                    <div className="truncate text-[11px] text-amd-muted">{theme.name}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Store Theme Screenshot Frame */}
          <div className="mt-4">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amd-muted">
              <ImageIcon aria-hidden="true" className="size-3.5" />
              <span>Ảnh giới thiệu Theme trong Cửa hàng</span>
            </div>
            <div className="overflow-hidden rounded-xl border border-amd-border bg-amd-dark/80">
              {!screenshotMissing ? (
                <img
                  src={screenshotUrl}
                  alt="Ảnh chụp màn hình giới thiệu theme mới trong Cửa hàng GameVault"
                  className="block max-h-64 w-full object-cover object-center"
                  onError={() => setScreenshotMissing(true)}
                />
              ) : (
                <div className="flex aspect-[16/9] max-h-56 w-full flex-col items-center justify-center gap-2 px-4 text-center">
                  <ImageIcon aria-hidden="true" className="size-8 text-amd-muted/60" />
                  <p className="text-xs font-semibold text-amd-text">
                    Khung ảnh chụp màn hình giới thiệu Theme trong Cửa hàng
                  </p>
                  <p className="max-w-md text-[11px] text-amd-muted">
                    Đặt ảnh tại <code className="rounded bg-white/5 px-1.5 py-0.5 text-amd-text">public/{THEME_INTRO_SCREENSHOT_PATH}</code> để hiển thị tự động khi phát hành.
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
