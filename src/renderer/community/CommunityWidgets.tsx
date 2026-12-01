import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Flag,
  HelpCircle,
  MessageSquareText,
  Star,
  Trophy,
  X,
} from "lucide-react";
import type { PostKind } from "../../shared/community.ts";
import { localProfilePresetUrl } from "./profile-presets.ts";
import { shopItem, type ShopLook } from "../../shared/shop.ts";
import { ShopAvatarArt, ShopAvatarFrame } from "./ShopVisuals.tsx";
import { minutesLabel } from "./client.ts";

export function playtimeBreakdown(
  totalMinutes: number,
  recordedMinutes?: number | null,
) {
  const total = Number.isFinite(totalMinutes) ? Math.max(0, totalMinutes) : 0;
  const recorded =
    typeof recordedMinutes === "number" && Number.isFinite(recordedMinutes)
      ? Math.min(total, Math.max(0, recordedMinutes))
      : total;
  return { total, recorded, manual: Math.max(0, total - recorded) };
}

function detailedMinutesLabel(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  const hours = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  if (!hours) return `${remainder} phút`;
  return `${hours.toLocaleString("vi-VN")} giờ${remainder ? ` ${remainder} phút` : ""}`;
}

export function PlaytimeDisplay({
  totalMinutes,
  recordedMinutes,
  showRanked = false,
  focusable = true,
}: {
  totalMinutes: number;
  recordedMinutes?: number | null;
  showRanked?: boolean;
  focusable?: boolean;
}) {
  const time = playtimeBreakdown(totalMinutes, recordedMinutes);
  const explanation = `Tổng giờ chơi: ${detailedMinutesLabel(time.total)}. App ghi nhận: ${detailedMinutesLabel(time.recorded)}. Tự thêm: ${detailedMinutesLabel(time.manual)}. Chỉ giờ app ghi nhận được tính vào bảng xếp hạng.`;
  return (
    <span className={`gv-playtime${showRanked ? " gv-playtime-ranked" : ""}`}>
      <span className="gv-playtime-value">
        {minutesLabel(showRanked ? time.recorded : time.total)}
        {time.manual > 0 && (
          <span
            className="gv-playtime-warning"
            role="img"
            tabIndex={focusable ? 0 : undefined}
            title={explanation}
            aria-label={explanation}
          >
            <CircleAlert size={13} aria-hidden="true" />
          </span>
        )}
      </span>
      {showRanked && time.manual > 0 && (
        <span className="gv-playtime-total">Tổng {minutesLabel(time.total)}</span>
      )}
    </span>
  );
}

export function Avatar({
  name,
  url,
  size = 36,
  look,
}: {
  name?: string | null;
  url?: string | null;
  size?: number;
  look?: ShopLook;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const label = (name || "P").trim();
  const initial = (label[0] || "P").toUpperCase();
  const custom = shopItem(look?.avatar, 'avatar');
  const frame = shopItem(look?.frame, 'frame');
  const portrait = custom ? <ShopAvatarArt item={custom} size={size} /> : url && !failed ? (
      <img
        className="gv-avatar"
        src={localProfilePresetUrl(url) || url}
        alt={label}
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
      />
    ) : (
    <span
      className="gv-avatar gv-avatar-fallback"
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.42)) }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
  return frame ? <ShopAvatarFrame item={frame}>{portrait}</ShopAvatarFrame> : portrait;
}

const KIND_META: Record<
  PostKind,
  { label: string; className: string; Icon: React.FC<{ size?: number }> }
> = {
  photo: { label: "Ảnh game", className: "gv-kind-photo", Icon: Camera },
  thought: { label: "Cảm nhận", className: "gv-kind-thought", Icon: MessageSquareText },
  question: { label: "Hỏi đáp", className: "gv-kind-question", Icon: HelpCircle },
  completed: { label: "Phá đảo", className: "gv-kind-completed", Icon: Trophy },
  review: { label: "Đánh giá", className: "gv-kind-review", Icon: Star },
};

export function KindBadge({ kind }: { kind: PostKind }) {
  const meta = KIND_META[kind] || KIND_META.thought;
  const Icon = meta.Icon;
  return (
    <span className={`gv-kind-badge ${meta.className}`}>
      <Icon size={12} />
      {meta.label}
    </span>
  );
}

export type MetacriticTier = "high" | "mid" | "low" | "none";

export function getMetacriticTier(score: number | null | undefined): MetacriticTier {
  if (score == null || isNaN(score)) return "none";
  if (score >= 7.5) return "high";
  if (score >= 5.0) return "mid";
  return "low";
}

export function getMetacriticVerdict(score: number | null | undefined, count = 0): string {
  if (score == null || isNaN(score) || count === 0) return "Chưa có đánh giá";
  if (score >= 8.5) return "Đánh giá xuất sắc";
  if (score >= 7.5) return "Đa số tích cực";
  if (score >= 5.0) return "Đánh giá hỗn hợp";
  return "Đa số tiêu cực";
}

export function formatScore(score: number): string {
  const rounded = Math.round(score * 10) / 10;
  return rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1);
}

export function scoreTierClass(score: number): string {
  if (score >= 7.5) return "gv-score-high";
  if (score >= 5) return "gv-score-mid";
  return "gv-score-low";
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Xác nhận",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="gv-modal-backdrop" role="dialog" aria-modal="true" onClick={onCancel}>
      <div className="gv-modal gv-modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="gv-modal-head">
          <div className="gv-modal-title">
            <AlertTriangle size={18} className={danger ? "gv-text-danger" : "gv-text-accent"} />
            <h3>{title}</h3>
          </div>
          <button type="button" className="gv-icon-btn" onClick={onCancel} aria-label="Đóng">
            <X size={16} />
          </button>
        </div>
        <p className="gv-modal-body-text">{message}</p>
        <div className="gv-modal-actions">
          <button type="button" disabled={busy} onClick={onCancel}>
            Hủy
          </button>
          <button
            type="button"
            disabled={busy}
            className={danger ? "gv-btn-danger" : "gv-primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const REPORT_PRESETS = [
  "Spoiler chưa gắn cảnh báo",
  "Spam hoặc quảng cáo",
  "Công kích / ngôn từ không phù hợp",
  "Thông tin sai lệch / giả mạo FPS",
];

export function ReportModal({
  open,
  title = "Báo cáo nội dung",
  busy = false,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  title?: string;
  busy?: boolean;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  if (!open) return null;
  return (
    <div className="gv-modal-backdrop" role="dialog" aria-modal="true" onClick={onCancel}>
      <div className="gv-modal gv-modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="gv-modal-head">
          <div className="gv-modal-title">
            <Flag size={18} className="gv-text-amber" />
            <h3>{title}</h3>
          </div>
          <button type="button" className="gv-icon-btn" onClick={onCancel} aria-label="Đóng">
            <X size={16} />
          </button>
        </div>
        <form
          className="gv-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reason.trim()) return;
            onSubmit(reason.trim().slice(0, 500));
          }}
        >
          <div className="gv-chip-row">
            {REPORT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`gv-chip ${reason === preset ? "active" : ""}`}
                onClick={() => setReason(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <label>
            Chi tiết lý do
            <textarea
              required
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Mô tả ngắn vấn đề của nội dung này..."
            />
          </label>
          <div className="gv-modal-actions">
            <button type="button" disabled={busy} onClick={onCancel}>
              Hủy
            </button>
            <button type="submit" className="gv-primary" disabled={busy || !reason.trim()}>
              {busy ? "Đang gửi…" : "Gửi báo cáo"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ImageLightbox({
  src,
  images,
  index = null,
  onIndexChange,
  alt,
  onClose,
}: {
  src?: string | null;
  images?: string[];
  index?: number | null;
  onIndexChange?: (next: number) => void;
  alt?: string;
  onClose: () => void;
}) {
  const list = images && images.length > 0 ? images : src ? [src] : [];
  const hasGallery = Boolean(images && images.length > 0);
  const currentIndex = hasGallery
    ? index !== null && index >= 0 && index < list.length
      ? index
      : -1
    : src
      ? 0
      : -1;
  const activeSrc = currentIndex >= 0 ? list[currentIndex] : null;
  const canNavigate = list.length > 1 && Boolean(onIndexChange);

  useEffect(() => {
    if (!activeSrc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (canNavigate && e.key === "ArrowLeft") {
        e.preventDefault();
        onIndexChange?.((currentIndex - 1 + list.length) % list.length);
      } else if (canNavigate && e.key === "ArrowRight") {
        e.preventDefault();
        onIndexChange?.((currentIndex + 1) % list.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSrc, canNavigate, currentIndex, list.length, onClose, onIndexChange]);

  if (!activeSrc) return null;

  const goPrev = (e: React.MouseEvent) => {
    e.stopPropagation();
    onIndexChange?.((currentIndex - 1 + list.length) % list.length);
  };

  const goNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    onIndexChange?.((currentIndex + 1) % list.length);
  };

  const lightboxNode = (
    <div
      className="gv-modal-backdrop gv-lightbox"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      {list.length > 1 && (
        <div className="gv-lightbox-counter" onClick={(e) => e.stopPropagation()}>
          {currentIndex + 1} / {list.length}
        </div>
      )}
      <button
        type="button"
        className="gv-lightbox-close"
        onClick={onClose}
        aria-label="Đóng ảnh"
      >
        <X size={20} />
      </button>

      {canNavigate && (
        <button
          type="button"
          className="gv-lightbox-nav gv-lightbox-prev"
          onClick={goPrev}
          aria-label="Ảnh trước"
        >
          <ChevronLeft size={24} />
        </button>
      )}

      <div className="gv-lightbox-stage" onClick={(e) => e.stopPropagation()}>
        <img
          className="gv-lightbox-img"
          src={activeSrc}
          alt={
            list.length > 1
              ? `${alt || "Ảnh phóng to"} (${currentIndex + 1}/${list.length})`
              : alt || "Ảnh phóng to"
          }
        />
      </div>

      {canNavigate && (
        <button
          type="button"
          className="gv-lightbox-nav gv-lightbox-next"
          onClick={goNext}
          aria-label="Ảnh tiếp theo"
        >
          <ChevronRight size={24} />
        </button>
      )}

      {canNavigate && (
        <div className="gv-lightbox-thumbs" onClick={(e) => e.stopPropagation()}>
          {list.map((url, idx) => (
            <button
              key={`${url}-${idx}`}
              type="button"
              className={`gv-lightbox-thumb${idx === currentIndex ? " is-active" : ""}`}
              onClick={() => onIndexChange?.(idx)}
              aria-label={`Xem ảnh ${idx + 1}`}
            >
              <img src={url} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(lightboxNode, document.body)
    : lightboxNode;
}
