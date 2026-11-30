import React, { useEffect, useMemo, useState } from "react";
import { Search, Smile, X } from "lucide-react";
import type { CommunityAdapter } from "../../shared/community.ts";
import {
  COMMENT_STICKER_PACKS,
  commentStickerToken,
  parseCommentBody,
  searchCommentStickerPacks,
  type CommentSticker,
  type CommentStickerPack,
} from "../../shared/comment-stickers.ts";
import { qualifyCommunityUrl } from "./client.ts";

export interface SelectedCommentSticker {
  key: string;
  packId: string;
  sticker: CommentSticker;
}

const packCache = new WeakMap<object, Promise<CommentStickerPack[]>>();

function loadStickerPacks(api: CommunityAdapter): Promise<CommentStickerPack[]> {
  const cached = packCache.get(api);
  if (cached) return cached;

  const pending = api
    .request<{ packs: CommentStickerPack[] }>("/comment-stickers")
    .then((result) =>
      Array.isArray(result?.packs) && result.packs.length
        ? result.packs
        : COMMENT_STICKER_PACKS,
    )
    .catch((error) => {
      packCache.delete(api);
      throw error;
    });
  packCache.set(api, pending);
  return pending;
}

export function useCommentStickerPacks(
  api: CommunityAdapter,
): CommentStickerPack[] {
  const [packs, setPacks] = useState(COMMENT_STICKER_PACKS);

  useEffect(() => {
    let active = true;
    void loadStickerPacks(api)
      .then((next) => {
        if (active) setPacks(next);
      })
      .catch(() => {
        // The checked-in catalog remains available while the dynamic catalog is offline.
      });
    return () => {
      active = false;
    };
  }, [api]);

  return packs;
}

export function stickerUrl(api: CommunityAdapter, asset: string): string {
  const path = asset.startsWith("comment-stickers/")
    ? `/community/${asset}`
    : asset;
  return qualifyCommunityUrl(api.publicBase, path);
}

export function composeCommentPayload(
  text: string,
  stickers: readonly SelectedCommentSticker[],
  packs: readonly CommentStickerPack[],
): string {
  const trimmedText = text.trim();
  const tokens = stickers.map((item) =>
    commentStickerToken(item.packId, item.sticker.id, packs),
  );
  return [trimmedText, ...tokens].filter(Boolean).join(" ");
}

export function CommentBody({
  body,
  api,
  packs,
  className,
}: {
  body: string;
  api: CommunityAdapter;
  packs: readonly CommentStickerPack[];
  className?: string;
}) {
  const parts = useMemo(() => parseCommentBody(body, packs), [body, packs]);
  const isStickerOnly = useMemo(
    () =>
      parts.length > 0 &&
      parts.some((part) => part.type === "sticker") &&
      parts.every((part) => part.type === "sticker" || !part.text.trim()),
    [parts],
  );

  const renderedParts = isStickerOnly
    ? parts.filter((part) => part.type === "sticker")
    : parts;

  return (
    <span
      className={[
        "gv-comment-body-content",
        isStickerOnly ? "is-sticker-only" : "",
        className || "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {renderedParts.map((part, index) =>
        part.type === "text" ? (
          <React.Fragment key={`text-${index}`}>{part.text}</React.Fragment>
        ) : (
          <img
            key={`${part.packId}/${part.sticker.id}-${index}`}
            className="gv-comment-sticker"
            src={stickerUrl(api, part.sticker.asset)}
            alt={part.sticker.label}
            title={part.sticker.label}
            loading="lazy"
            draggable={false}
          />
        ),
      )}
    </span>
  );
}

export function CommentSelectedStickers({
  api,
  stickers,
  onRemove,
  disabled,
}: {
  api: CommunityAdapter;
  stickers: readonly SelectedCommentSticker[];
  onRemove: (key: string) => void;
  disabled?: boolean;
}) {
  if (!stickers.length) return null;

  return (
    <div
      className="gv-comment-selected-stickers"
      aria-label="Icon đã chọn"
    >
      {stickers.map((item) => (
        <div key={item.key} className="gv-comment-selected-chip">
          <img
            src={stickerUrl(api, item.sticker.asset)}
            alt={item.sticker.label}
            title={item.sticker.label}
            draggable={false}
          />
          <button
            type="button"
            className="gv-comment-selected-remove"
            aria-label={`Xóa ${item.sticker.label}`}
            title="Xóa icon"
            disabled={disabled}
            onClick={() => onRemove(item.key)}
          >
            <X size={11} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function CommentStickerToggle({
  open,
  onToggle,
  disabled,
  packCount,
}: {
  open: boolean;
  onToggle: () => void;
  disabled?: boolean;
  packCount: number;
}) {
  return (
    <button
      type="button"
      className={
        open
          ? "gv-comment-sticker-toggle is-open"
          : "gv-comment-sticker-toggle"
      }
      aria-expanded={open}
      aria-controls="gv-comment-sticker-picker"
      title={open ? "Đóng bảng icon" : `Thả icon (${packCount} bộ game)`}
      aria-label="Thả icon"
      disabled={disabled || packCount === 0}
      onClick={onToggle}
    >
      <Smile size={16} aria-hidden="true" />
      <span>Icon</span>
    </button>
  );
}

export function CommentStickerPicker({
  api,
  packs,
  open,
  onClose,
  onSelectSticker,
  limitError,
  disabled,
}: {
  api: CommunityAdapter;
  packs: readonly CommentStickerPack[];
  open: boolean;
  onClose: () => void;
  onSelectSticker: (packId: string, sticker: CommentSticker) => void;
  limitError?: string;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [selectedPackId, setSelectedPackId] = useState(packs[0]?.id || "");
  const matchingPacks = useMemo(
    () => searchCommentStickerPacks(query, packs),
    [packs, query],
  );
  const selectedPack =
    packs.find((pack) => pack.id === selectedPackId) || matchingPacks[0];

  useEffect(() => {
    if (!packs.some((pack) => pack.id === selectedPackId)) {
      setSelectedPackId(packs[0]?.id || "");
    }
  }, [packs, selectedPackId]);

  if (!open) return null;

  return (
    <section
      id="gv-comment-sticker-picker"
      className="gv-comment-sticker-picker"
      aria-label="Chọn icon cho bình luận"
    >
      <div className="gv-comment-sticker-picker-top">
        <div className="gv-comment-sticker-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              const next = searchCommentStickerPacks(event.target.value, packs);
              if (next.length && !next.some((pack) => pack.id === selectedPackId)) {
                setSelectedPackId(next[0].id);
              }
            }}
            placeholder="Tìm bộ icon theo game..."
            aria-label="Tìm bộ icon theo game"
          />
          {query && (
            <button
              type="button"
              className="gv-comment-sticker-search-clear"
              aria-label="Xóa tìm kiếm"
              onClick={() => setQuery("")}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>
        <button
          type="button"
          className="gv-comment-sticker-close"
          aria-label="Đóng bảng chọn icon"
          title="Đóng"
          onClick={onClose}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div
        className="gv-comment-sticker-packs"
        role="tablist"
        aria-label="Bộ icon"
      >
        {matchingPacks.map((pack) => {
          const isSelected = pack.id === selectedPack?.id;
          return (
            <button
              key={pack.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={
                isSelected
                  ? "gv-comment-sticker-pack is-selected"
                  : "gv-comment-sticker-pack"
              }
              onClick={() => setSelectedPackId(pack.id)}
            >
              {pack.label}
            </button>
          );
        })}
        {!matchingPacks.length && (
          <span className="gv-comment-sticker-empty">
            Không tìm thấy bộ icon phù hợp.
          </span>
        )}
      </div>

      {selectedPack && (
        <>
          <div className="gv-comment-sticker-heading">
            <strong>{selectedPack.label}</strong>
            <span>{selectedPack.stickers.length} icon</span>
          </div>
          <div
            className="gv-comment-sticker-grid"
            aria-label={`Icon ${selectedPack.label}`}
          >
            {selectedPack.stickers.map((sticker) => (
              <button
                key={sticker.id}
                type="button"
                className="gv-comment-sticker-option"
                title={sticker.label}
                aria-label={`Thả ${sticker.label}`}
                disabled={disabled}
                onClick={() => onSelectSticker(selectedPack.id, sticker)}
              >
                <img
                  src={stickerUrl(api, sticker.asset)}
                  alt=""
                  loading="lazy"
                  draggable={false}
                />
                <span>{sticker.label.split(" · ").at(-1)}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {limitError && (
        <p className="gv-error" role="alert">
          {limitError}
        </p>
      )}
    </section>
  );
}
