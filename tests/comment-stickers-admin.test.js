import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/src/index.ts";
import { COMMENT_STICKER_PACKS } from "../src/shared/comment-stickers.ts";
import { createTestSessionToken, createTestWorkerEnv } from "./test-helpers-cloudflare.js";

async function fixture(t) {
  const { env, d1 } = await createTestWorkerEnv();
  t.after(() => d1.sqlite.close());
  const adminToken = await createTestSessionToken({
    uid: "sticker-admin",
    email: "son6232000@gmail.com",
    displayName: "Sticker admin",
  });
  const userToken = await createTestSessionToken({
    uid: "sticker-user",
    email: "player@example.test",
    displayName: "Player",
  });
  const call = (path, method = "GET", body, token = "") => worker.fetch(
    new Request(`https://example.com${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
    env,
  );
  return { call, adminToken, userToken, d1 };
}

function bundledSticker(packIndex = 0, stickerIndex = 0) {
  const sticker = COMMENT_STICKER_PACKS[packIndex].stickers[stickerIndex];
  const bytes = readFileSync(new URL(`../public/${sticker.asset}`, import.meta.url));
  return {
    width: sticker.width,
    height: sticker.height,
    imageDataUrl: `data:image/webp;base64,${bytes.toString("base64")}`,
    bytes,
  };
}

function uploadPack(id, label, stickers) {
  return { pack: { id, label, aliases: ["test pack"], stickers } };
}

test("public sticker catalog includes bundled packs without an admin upload", async (t) => {
  const { call } = await fixture(t);
  const response = await call("/api/community/comment-stickers");
  assert.equal(response.status, 200);
  const { packs } = await response.json();
  assert.deepEqual(packs.map((pack) => pack.id), COMMENT_STICKER_PACKS.map((pack) => pack.id));
  assert.ok(packs.every((pack) => pack.stickers.length > 0));
});

test("pack upload requires administrator access", async (t) => {
  const { call, adminToken, userToken } = await fixture(t);
  const source = bundledSticker();
  const pack = uploadPack("players", "Player stickers", [{ id: "wave", label: "Wave", ...source }]);
  assert.equal((await call("/api/admin/comment-stickers", "POST", pack)).status, 401);
  assert.equal((await call("/api/admin/comment-stickers", "POST", pack, userToken)).status, 403);
  assert.equal((await call("/api/admin/comment-stickers", "POST", pack, adminToken)).status, 200);
});

test("the admin-only pack list is authenticated and keeps bundled assets loadable", async (t) => {
  const { call, adminToken, userToken } = await fixture(t);
  assert.equal((await call("/api/admin/comment-stickers")).status, 401);
  assert.equal((await call("/api/admin/comment-stickers", "GET", undefined, userToken)).status, 403);
  const response = await call("/api/admin/comment-stickers", "GET", undefined, adminToken);
  assert.equal(response.status, 200);
  const { packs } = await response.json();
  assert.equal(packs.length, COMMENT_STICKER_PACKS.length);
  assert.equal(packs[0].stickers[0].asset, COMMENT_STICKER_PACKS[0].stickers[0].asset);
});

test("admin uploads publish versioned WebP assets through the shared public catalog", async (t) => {
  const { call, adminToken, d1 } = await fixture(t);
  const first = bundledSticker();
  const upload = await call("/api/admin/comment-stickers", "POST", uploadPack("players", "Player stickers", [
    { id: "wave", label: "Wave", width: first.width, height: first.height, imageDataUrl: first.imageDataUrl },
  ]), adminToken);
  assert.equal(upload.status, 200);
  const firstPack = (await upload.json()).packs.find((pack) => pack.id === "players");
  const firstAsset = firstPack.stickers[0].asset;
  assert.match(firstAsset, /^\/api\/community\/comment-stickers\/players\/[a-f0-9]{32}\/wave$/);

  const catalogResponse = await call("/api/community/comment-stickers");
  assert.equal(catalogResponse.status, 200);
  const catalog = (await catalogResponse.json()).packs;
  assert.equal(catalog.length, COMMENT_STICKER_PACKS.length + 1);
  assert.equal(catalog.find((pack) => pack.id === "players").stickers[0].asset, firstAsset);
  assert.deepEqual(
    catalog.filter((pack) => COMMENT_STICKER_PACKS.some((item) => item.id === pack.id)).map((pack) => pack.id),
    COMMENT_STICKER_PACKS.map((pack) => pack.id),
  );

  const imageResponse = await call(firstAsset);
  assert.equal(imageResponse.status, 200);
  assert.equal(imageResponse.headers.get("Content-Type"), "image/webp");
  assert.equal(imageResponse.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()), first.bytes);

  const replacement = bundledSticker(1, 0);
  const replacementResponse = await call("/api/admin/comment-stickers", "POST", uploadPack("players", "Player emotes", [
    { id: "gg", label: "GG", width: replacement.width, height: replacement.height, imageDataUrl: replacement.imageDataUrl },
  ]), adminToken);
  assert.equal(replacementResponse.status, 200);
  const currentPack = (await (await call("/api/community/comment-stickers")).json()).packs.find((pack) => pack.id === "players");
  assert.equal(currentPack.label, "Player emotes");
  assert.equal(currentPack.stickers[0].id, "gg");
  assert.deepEqual(currentPack.stickers.map((sticker) => sticker.id), ["gg", "wave"]);
  assert.notEqual(currentPack.stickers[0].asset, firstAsset);
  assert.equal(currentPack.stickers[1].asset, firstAsset, "omitted stickers keep their previous versioned asset");
  assert.equal((await call(firstAsset)).status, 200, "older immutable URLs remain available");

  const stored = d1.sqlite.prepare("SELECT COUNT(*) AS n FROM image_store WHERE key LIKE 'community-stickers:players:%'").get();
  assert.equal(stored.n, 2);
});

test("updating part of a bundled pack preserves the old IDs and other comment sticker assets", async (t) => {
  const { call, adminToken } = await fixture(t);
  const source = bundledSticker(0, 0);
  const body = uploadPack("sekiro", "Sekiro: Shadows Die Twice", [
    { id: "wolf-laugh", label: "Wolf · Cười", width: source.width, height: source.height, imageDataUrl: source.imageDataUrl },
  ]);
  const response = await call("/api/admin/comment-stickers", "POST", body, adminToken);
  assert.equal(response.status, 200);
  const current = (await response.json()).packs.find((pack) => pack.id === "sekiro");
  assert.equal(current.stickers.length, COMMENT_STICKER_PACKS[0].stickers.length);
  assert.deepEqual(current.stickers.map((sticker) => sticker.id), COMMENT_STICKER_PACKS[0].stickers.map((sticker) => sticker.id));
  assert.match(current.stickers[0].asset, /^\/api\/community\/comment-stickers\/sekiro\/[a-f0-9]{32}\/wolf-laugh$/);
  assert.equal(current.stickers[1].asset, COMMENT_STICKER_PACKS[0].stickers[1].asset);
  const publicCatalog = (await (await call("/api/community/comment-stickers")).json()).packs;
  assert.equal(publicCatalog.find((pack) => pack.id === "sekiro").stickers.length, 9);
});

test("upload validation rejects unsafe identifiers, spoofed images, and mismatched dimensions", async (t) => {
  const { call, adminToken, d1 } = await fixture(t);
  const source = bundledSticker();
  const validSticker = { id: "wave", label: "Wave", width: source.width, height: source.height, imageDataUrl: source.imageDataUrl };
  const invalid = [
    uploadPack("../players", "Bad id", [validSticker]),
    uploadPack("players", "Spoof", [{ ...validSticker, imageDataUrl: "data:image/webp;base64,PHNjcmlwdD4=" }]),
    uploadPack("players", "Wrong dimensions", [{ ...validSticker, width: validSticker.width + 1 }]),
    uploadPack("players", "Duplicate sticker id", [validSticker, { ...validSticker, label: "Another" }]),
    uploadPack("players", "Too many stickers", Array.from({ length: 28 }, (_, index) => ({ ...validSticker, id: `wave-${index}` }))),
  ];
  for (const payload of invalid) {
    assert.equal((await call("/api/admin/comment-stickers", "POST", payload, adminToken)).status, 400);
  }
  const badType = await worker.fetch(new Request("https://example.com/api/admin/comment-stickers", {
    method: "POST",
    headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "text/plain" },
    body: "{}",
  }), { DB: { prepare: () => { throw new Error("Unexpected database call"); } }, SESSION_SECRET: "test-worker-session-secret-key-1234567890" });
  assert.equal(badType.status, 415);
  const before = d1.sqlite.prepare("SELECT COUNT(*) AS n FROM image_store").get().n;
  assert.equal(before, 0);
});

test("body and individual WebP size limits apply before storage", async (t) => {
  const { call, adminToken, d1 } = await fixture(t);
  const body = await call("/api/admin/comment-stickers", "POST", "x".repeat(8 * 1024 * 1024 + 1), adminToken);
  assert.equal(body.status, 413);

  const oversizedBase64 = "A".repeat(409604);
  const response = await call("/api/admin/comment-stickers", "POST", uploadPack("players", "Player pack", [
    { id: "oversized", label: "Too large", width: 1, height: 1, imageDataUrl: `data:image/webp;base64,${oversizedBase64}` },
  ]), adminToken);
  assert.equal(response.status, 413);
  assert.equal(d1.sqlite.prepare("SELECT COUNT(*) AS n FROM image_store").get().n, 0);
});
