import React, { useEffect } from 'react';
import { Check, X } from 'lucide-react';
import type { ShopItem } from '../../shared/shop.ts';
import { ThemeMotionVideo } from '../components/ThemeMotionVideo.tsx';
import { useThemeMotionPaused } from '../use-theme-motion.ts';
import { bannerArtStyle } from './ShopVisuals.tsx';
import './shop.css';

function themeVars(item: ShopItem): React.CSSProperties {
  const [base, surface, hover, accent, border, muted, ink] = item.colors;
  return {
    '--pv-base': base,
    '--pv-surface': surface,
    '--pv-hover': hover,
    '--pv-accent': accent,
    '--pv-border': border,
    '--pv-muted': muted,
    '--pv-ink': ink,
  } as React.CSSProperties;
}

export function ThemePreview({
  item,
  owned,
  equipped,
  disabled,
  onClose,
  onAction,
}: {
  item: ShopItem;
  owned: boolean;
  equipped: boolean;
  disabled: boolean;
  onClose: () => void;
  onAction: () => void;
}) {
  const [motionPaused] = useThemeMotionPaused();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const label = owned ? (equipped ? 'Đang dùng' : 'Trang bị') :
    `Mua · ${item.price} xu`;

  return (
    <div
      className="gv-theme-preview"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gv-theme-preview-title"
      onClick={onClose}
    >
      <div
        className="gv-theme-preview-panel"
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="gv-theme-preview-stage"
          data-theme={item.id}
          data-finish={item.gameSetId ? 'game' : undefined}
          data-video={item.video ? 'true' : undefined}
          style={themeVars(item)}
        >
          <span
            className="gv-theme-preview-wall"
            style={bannerArtStyle(item)}
            aria-hidden="true"
          />
          {item.video && (
            <ThemeMotionVideo
              key={item.id}
              item={item}
              paused={motionPaused}
            />
          )}
          <span className="gv-theme-preview-glow" aria-hidden="true" />
          <span className="gv-theme-preview-scrim" aria-hidden="true" />
          <div className="gv-theme-preview-shell">
            <header>
              <span className="gv-theme-preview-brand">
                <i aria-hidden="true" />GameVault
              </span>
              <nav aria-hidden="true">
                <span className="is-active">Bảng tin</span>
                <span>Top game</span>
                <span>Cửa hàng</span>
              </nav>
              <span className="gv-theme-preview-wallet">1.250 xu</span>
            </header>
            <div className="gv-theme-preview-body">
              <article className="gv-theme-preview-post">
                <span className="gv-theme-preview-author">
                  <i aria-hidden="true" />
                  <span>
                    <strong>Người chơi</strong>
                    <em>2 phút trước</em>
                  </span>
                </span>
                <p>Vừa phá đảo Phantom Blade Zero. Theme này nhìn ổn chứ?</p>
                <span className="gv-theme-preview-media" aria-hidden="true" />
                <span className="gv-theme-preview-meta">
                  <span>Thích</span><span>Bình luận</span><span>Chia sẻ</span>
                </span>
              </article>
              <aside className="gv-theme-preview-side">
                <div className="gv-theme-preview-card">
                  <strong>Top Online</strong>
                  <span className="gv-theme-preview-row is-first">
                    <b>1</b><span>League of Legends</span><em>6,8</em>
                  </span>
                  <span className="gv-theme-preview-row">
                    <b>2</b><span>VALORANT</span><em>4,0</em>
                  </span>
                  <span className="gv-theme-preview-row">
                    <b>3</b><span>FC Online</span><em>1,1</em>
                  </span>
                </div>
                <div className="gv-theme-preview-card">
                  <strong>Nhiệm vụ</strong>
                  <span className="gv-theme-preview-row">
                    <b>+</b><span>Chơi game 30 phút</span><em>6 xu</em>
                  </span>
                  <span className="gv-theme-preview-row">
                    <b>+</b><span>Đăng một bài viết</span><em>10 xu</em>
                  </span>
                </div>
                <span className="gv-theme-preview-cta">Trang bị ngay</span>
              </aside>
            </div>
          </div>
        </div>
        <div className="gv-theme-preview-bar">
          <div>
            <strong id="gv-theme-preview-title">{item.name}</strong>
            <span>{item.description ?? item.collection}</span>
          </div>
          <div className="gv-theme-preview-buttons">
            <button type="button" className="gv-link" onClick={onClose}>
              <X size={15} /> Đóng
            </button>
            <button
              type="button"
              className="gv-primary"
              disabled={disabled}
              onClick={onAction}
            >
              {label}
              {owned && !equipped && <Check size={15} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
