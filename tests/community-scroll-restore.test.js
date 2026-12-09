import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  hasCommunityRoute,
  resolveRouteScrollTransition,
} from "../src/renderer/community/scroll-restore.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

describe("Community scroll restoration", () => {
  test("hasCommunityRoute detects game, post, and profile detail routes", () => {
    assert.equal(hasCommunityRoute({}), false);
    assert.equal(hasCommunityRoute({ game: { gameKey: "10", title: "Game" } }), true);
    assert.equal(hasCommunityRoute({ post: "post-1" }), true);
    assert.equal(hasCommunityRoute({ profile: "uid-1" }), true);
  });

  test("saves scroll position when opening a game from Top game and restores it on Esc/back", () => {
    const enter = resolveRouteScrollTransition({
      fromRoute: {},
      toRoute: { game: { gameKey: "730", title: "CS2" } },
      savedScrollY: null,
      currentScrollY: 4800,
    });
    assert.deepEqual(enter, {
      savedScrollY: 4800,
      action: "scroll-top",
      restoreY: null,
    });

    const leave = resolveRouteScrollTransition({
      fromRoute: { game: { gameKey: "730", title: "CS2" } },
      toRoute: {},
      savedScrollY: enter.savedScrollY,
      currentScrollY: 320,
    });
    assert.deepEqual(leave, {
      savedScrollY: null,
      action: "restore",
      restoreY: 4800,
    });
  });

  test("preserves base tab scroll position across nested detail route hops", () => {
    const first = resolveRouteScrollTransition({
      fromRoute: {},
      toRoute: { game: { gameKey: "730", title: "CS2" } },
      savedScrollY: null,
      currentScrollY: 3150,
    });
    const nested = resolveRouteScrollTransition({
      fromRoute: { game: { gameKey: "730", title: "CS2" } },
      toRoute: { profile: "u-9" },
      savedScrollY: first.savedScrollY,
      currentScrollY: 600,
    });
    assert.deepEqual(nested, {
      savedScrollY: 3150,
      action: "scroll-top",
      restoreY: null,
    });

    const back = resolveRouteScrollTransition({
      fromRoute: { profile: "u-9" },
      toRoute: {},
      savedScrollY: nested.savedScrollY,
      currentScrollY: 240,
    });
    assert.deepEqual(back, {
      savedScrollY: null,
      action: "restore",
      restoreY: 3150,
    });
  });

  test("restores zero scroll when base tab started at top, and scrolls top on deep-link exit or tab switch", () => {
    const fromTop = resolveRouteScrollTransition({
      fromRoute: {},
      toRoute: { game: { gameKey: "1", title: "Test" } },
      savedScrollY: null,
      currentScrollY: 0,
    });
    assert.equal(fromTop.savedScrollY, 0);

    const backToTop = resolveRouteScrollTransition({
      fromRoute: { game: { gameKey: "1", title: "Test" } },
      toRoute: {},
      savedScrollY: fromTop.savedScrollY,
      currentScrollY: 500,
    });
    assert.deepEqual(backToTop, {
      savedScrollY: null,
      action: "restore",
      restoreY: 0,
    });

    const deepLinkBack = resolveRouteScrollTransition({
      fromRoute: { game: { gameKey: "1", title: "Test" } },
      toRoute: {},
      savedScrollY: null,
      currentScrollY: 420,
    });
    assert.deepEqual(deepLinkBack, {
      savedScrollY: null,
      action: "scroll-top",
      restoreY: null,
    });

    const tabSwitch = resolveRouteScrollTransition({
      fromRoute: { game: { gameKey: "1", title: "Test" } },
      toRoute: {},
      savedScrollY: 4800,
      currentScrollY: 420,
      resetScroll: true,
    });
    assert.deepEqual(tabSwitch, {
      savedScrollY: null,
      action: "scroll-top",
      restoreY: null,
    });
  });

  test("CommunityHub keeps base tabs mounted while detail route is open and restores scroll instantly", () => {
    const hub = fs.readFileSync(
      path.join(projectRoot, "src/renderer/community/CommunityHub.tsx"),
      "utf8",
    );
    assert.match(hub, /<div hidden=\{hasRoute\} style=\{hasRoute \? \{ display: "none" \} : undefined\}>/);
    assert.match(hub, /useLayoutEffect\(/);
    assert.match(hub, /behavior:\s*"instant"/);
    assert.match(hub, /onBack=\{\(\)\s*=>\s*closeRoute\(gameReturnTab\)\}/);
    assert.match(hub, /closeRoute\(\)/);
    assert.match(hub, /rankingsLoadedRef\.current/);
  });
});
