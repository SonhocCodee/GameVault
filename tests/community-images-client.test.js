import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compressCommunityImage,
  uploadPostImages,
} from "../src/renderer/community/client.ts";

const photo = { size: 5000000, type: "image/jpeg" };

function mockCanvas(t, webp = true) {
  const closed = [];
  const context = {
    fillRect() {},
    drawImage(bitmap) {
      this.bitmap = bitmap;
    },
  };
  globalThis.createImageBitmap = async (file) => ({
    width: 2560,
    height: 1440,
    size: file.size,
    close: () => closed.push(file),
  });
  globalThis.document = {
    createElement: () => ({
      getContext: () => context,
      toBlob(callback, type, quality) {
        if (!webp && type === "image/webp") return callback(null);
        const bytes = Math.min(context.bitmap.size, this.width * this.height * quality / 6);
        callback(new Blob([new Uint8Array(bytes)], { type }));
      },
    }),
  };
  t.after(() => {
    delete globalThis.createImageBitmap;
    delete globalThis.document;
  });
  return closed;
}

test("a single shot retains more detail than five shots under the shared cap", async (t) => {
  const closed = mockCanvas(t);
  const single = await compressCommunityImage(photo);
  assert.equal(single.type, "image/webp");
  assert.ok(single.size > 120 * 1024 && single.size <= 320 * 1024);
  const keys = await uploadPostImages(
    { upload: async (file) => ({ key: file.size }) },
    Array(5).fill(photo),
  );
  assert.equal(keys.length, 5);
  assert.ok(keys.reduce((sum, size) => sum + size, 0) <= 600 * 1024);
  assert.equal(closed.length, 6);
});

test("a small trailing image gives earlier shots extra room without changing order", async (t) => {
  mockCanvas(t, false);
  const keys = await uploadPostImages(
    { upload: async (file) => {
      assert.equal(file.type, "image/jpeg");
      return { key: file.size };
    } },
    [photo, photo, photo, photo, { ...photo, size: 1000 }],
  );
  assert.equal(keys[4], 1000);
  assert.ok(keys[0] > 120 * 1024);
  assert.ok(keys.reduce((sum, size) => sum + size, 0) <= 600 * 1024);
});

test("invalid batches never begin uploading", async (t) => {
  mockCanvas(t);
  const api = { upload: t.mock.fn() };
  await assert.rejects(uploadPostImages(api, Array(6).fill(photo)), /five/);
  await assert.rejects(uploadPostImages(api, [photo, { ...photo, size: 25e6 }]), /size/);
  assert.equal(api.upload.mock.callCount(), 0);
});
