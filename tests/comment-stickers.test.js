import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  COMMENT_STICKER_PACKS,
  commentStickerToken,
  findCommentSticker,
  parseCommentBody,
  searchCommentStickerPacks,
} from "../src/shared/comment-stickers.ts";

test("all six game packs have unique, local, decodable sticker assets", () => {
  assert.deepEqual(
    new Set(COMMENT_STICKER_PACKS.map((pack) => pack.id)),
    new Set(["sekiro", "rdr2", "ff7-remake", "resident-evil", "cyberpunk-2077", "horizon-zero-dawn"]),
  );
  assert.equal(COMMENT_STICKER_PACKS.length, 6);
  const assets = new Set();
  for (const pack of COMMENT_STICKER_PACKS) {
    assert.ok(pack.label.trim());
    assert.ok(pack.aliases.length > 0);
    assert.ok(pack.stickers.length > 0);
    const ids = new Set();
    for (const sticker of pack.stickers) {
      assert.match(sticker.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      assert.ok(!ids.has(sticker.id), `Duplicate sticker: ${pack.id}/${sticker.id}`);
      ids.add(sticker.id);
      assert.ok(sticker.label.trim());
      assert.equal(sticker.asset, `comment-stickers/${pack.id}/${sticker.id}.webp`);
      assert.ok(!assets.has(sticker.asset), `Duplicate asset: ${sticker.asset}`);
      assets.add(sticker.asset);
      const bytes = readFileSync(new URL(`../public/${sticker.asset}`, import.meta.url));
      assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
      assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
      assert.ok(bytes.length > 32, sticker.asset);
      assert.deepEqual(webpDimensions(bytes), [sticker.width, sticker.height], sticker.asset);
    }
  }
});

test("every catalog sticker survives a comment JSON round trip", () => {
  for (const pack of COMMENT_STICKER_PACKS) {
    for (const sticker of pack.stickers) {
      const token = commentStickerToken(pack.id, sticker.id);
      assert.equal(token, `[sticker:${pack.id}/${sticker.id}]`);
      const body = JSON.parse(JSON.stringify({ body: token })).body;
      assert.deepEqual(parseCommentBody(body), [{ type: "sticker", packId: pack.id, sticker }]);
      assert.equal(findCommentSticker(pack.id, sticker.id), sticker);
    }
  }
});

test("mixed comments preserve text, whitespace, order, and repeated stickers", () => {
  const pack = COMMENT_STICKER_PACKS[0];
  const sticker = pack.stickers[0];
  const token = commentStickerToken(pack.id, sticker.id);
  const image = { type: "sticker", packId: pack.id, sticker };
  assert.deepEqual(parseCommentBody(`Hay quá! ${token}\n${token} GG`), [
    { type: "text", text: "Hay quá! " }, image,
    { type: "text", text: "\n" }, image,
    { type: "text", text: " GG" },
  ]);
  assert.deepEqual(parseCommentBody(token + token), [image, image]);
  assert.deepEqual(parseCommentBody(""), []);
  assert.deepEqual(parseCommentBody("Bình luận bình thường\n "), [{ type: "text", text: "Bình luận bình thường\n " }]);
  assert.deepEqual(parseCommentBody(token), [image]);
});

test("unknown, malformed, and user-supplied URL tokens remain literal text", () => {
  const body = [
    "[sticker:missing/icon-01]",
    "[sticker:sekiro/missing]",
    "[sticker:../private/file]",
    "[sticker:https://example.test/tracker.webp]",
    "[sticker:sekiro/icon-01",
    '[sticker:sekiro/<img src=x onerror="alert(1)">]',
    '<script>alert("still text")</script>',
  ].join("\n");
  assert.deepEqual(parseCommentBody(body), [{ type: "text", text: body }]);
  assert.equal(findCommentSticker("__proto__", "constructor"), undefined);
  assert.throws(() => commentStickerToken("missing", "icon-01"), RangeError);
  assert.throws(() => commentStickerToken("sekiro", "../../private"), RangeError);

  const pack = COMMENT_STICKER_PACKS[0];
  const sticker = pack.stickers[0];
  const token = commentStickerToken(pack.id, sticker.id);
  assert.deepEqual(parseCommentBody(body + token + "[sticker:other/nope]"), [
    { type: "text", text: body },
    { type: "sticker", packId: pack.id, sticker },
    { type: "text", text: "[sticker:other/nope]" },
  ]);
});

test("pack search accepts canonical names, abbreviations, and supplied folder spellings", () => {
  for (const [query, expected] of [
    ["SÉKÍRO", "sekiro"],
    ["red redemption", "rdr2"],
    ["rdr2", "rdr2"],
    ["ff7 remake", "ff7-remake"],
    ["residen evil", "resident-evil"],
    ["cyberpunk 2077", "cyberpunk-2077"],
    ["horion", "horizon-zero-dawn"],
    ["HORIZON zero dawn", "horizon-zero-dawn"],
  ]) {
    assert.deepEqual(searchCommentStickerPacks(query).map((pack) => pack.id), [expected], query);
  }
  assert.deepEqual(searchCommentStickerPacks("   "), COMMENT_STICKER_PACKS);
  assert.deepEqual(searchCommentStickerPacks(""), COMMENT_STICKER_PACKS);
  assert.deepEqual(searchCommentStickerPacks("sekiro 2077"), []);
  assert.deepEqual(searchCommentStickerPacks("game-that-does-not-exist"), []);
});

test("helpers accept an independently loaded catalog", () => {
  const stickers = COMMENT_STICKER_PACKS[0];
  const catalog = [stickers];
  assert.equal(findCommentSticker(stickers.id, stickers.stickers[0].id, catalog), stickers.stickers[0]);
  assert.equal(commentStickerToken(stickers.id, stickers.stickers[0].id, catalog), `[sticker:${stickers.id}/${stickers.stickers[0].id}]`);
  assert.deepEqual(parseCommentBody(`[sticker:${stickers.id}/${stickers.stickers[0].id}]`, catalog), [
    { type: "sticker", packId: stickers.id, sticker: stickers.stickers[0] },
  ]);
  assert.deepEqual(searchCommentStickerPacks("sekiro", catalog), catalog);
  const emptyCatalog = [];
  assert.equal(findCommentSticker(stickers.id, stickers.stickers[0].id, emptyCatalog), undefined);
  assert.deepEqual(parseCommentBody(`[sticker:${stickers.id}/${stickers.stickers[0].id}]`, emptyCatalog), [
    { type: "text", text: `[sticker:${stickers.id}/${stickers.stickers[0].id}]` },
  ]);
  assert.throws(() => commentStickerToken(stickers.id, stickers.stickers[0].id, emptyCatalog), RangeError);
});

function webpDimensions(bytes) {
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const type = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (type === "VP8X") return [bytes.readUIntLE(start + 4, 3) + 1, bytes.readUIntLE(start + 7, 3) + 1];
    if (type === "VP8 ") return [bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff];
    if (type === "VP8L") {
      const bits = bytes.readUInt32LE(start + 1);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    offset = start + size + (size % 2);
  }
  throw new Error("WebP image header not found");
}
