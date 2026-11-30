import stickerPacks from "./comment-sticker-packs.json" with { type: "json" };

export interface CommentSticker {
  id: string;
  label: string;
  asset: string;
  width: number;
  height: number;
}

export interface CommentStickerPack {
  id: string;
  label: string;
  aliases: string[];
  stickers: CommentSticker[];
}

export type CommentBodyPart =
  | { type: "text"; text: string }
  | { type: "sticker"; packId: string; sticker: CommentSticker };

export const COMMENT_STICKER_PACKS: CommentStickerPack[] = stickerPacks;

export function findCommentSticker(
  packId: string,
  stickerId: string,
  packs: readonly CommentStickerPack[] = COMMENT_STICKER_PACKS,
): CommentSticker | undefined {
  return packs.find((pack) => pack.id === packId)?.stickers.find((sticker) => sticker.id === stickerId);
}

export function commentStickerToken(
  packId: string,
  stickerId: string,
  packs: readonly CommentStickerPack[] = COMMENT_STICKER_PACKS,
): string {
  if (!findCommentSticker(packId, stickerId, packs)) {
    throw new RangeError("Unknown comment sticker");
  }
  return `[sticker:${packId}/${stickerId}]`;
}

/** Resolve only catalog entries. Unknown tokens remain ordinary comment text. */
export function parseCommentBody(
  body: string,
  packs: readonly CommentStickerPack[] = COMMENT_STICKER_PACKS,
): CommentBodyPart[] {
  const parts: CommentBodyPart[] = [];
  const tokens = /\[sticker:([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-z0-9]+(?:-[a-z0-9]+)*)\]/g;
  let cursor = 0;

  for (const match of body.matchAll(tokens)) {
    const sticker = findCommentSticker(match[1], match[2], packs);
    if (!sticker) continue;
    const index = match.index;
    if (index > cursor) parts.push({ type: "text", text: body.slice(cursor, index) });
    parts.push({ type: "sticker", packId: match[1], sticker });
    cursor = index + match[0].length;
  }

  if (cursor < body.length) parts.push({ type: "text", text: body.slice(cursor) });
  return parts;
}

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function searchCommentStickerPacks(
  query: string,
  packs: readonly CommentStickerPack[] = COMMENT_STICKER_PACKS,
): CommentStickerPack[] {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  return packs.filter((pack) => {
    const keywords = normalizeSearch([pack.id, pack.label, ...pack.aliases].join(" "));
    return words.every((word) => keywords.includes(word));
  });
}
