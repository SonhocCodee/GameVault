import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalGameKey,
  canonicalNonSteamGameKey,
  canonicalNonSteamGameKeyFromTitle,
  canonicalNonSteamGameTitle,
  isValidSteamId,
  normalizeTitleForDedup,
} from "../src/shared/game-identity.ts";
import { isNonGameEntry } from "../src/shared/non-game-filter.ts";

test("non-Steam titles keep stable keys across case and punctuation changes", () => {
  assert.equal(canonicalNonSteamGameKeyFromTitle("VALORANT"), "t_valorant");
  assert.equal(canonicalNonSteamGameKeyFromTitle("Valorant"), "t_valorant");
  assert.equal(canonicalNonSteamGameKeyFromTitle("A Game: Definitive Edition"), "t_agamedefinitiveedition");
});

test("League of Legends aliases converge, including short Vietnamese and Riot client variants", () => {
  assert.equal(canonicalNonSteamGameKeyFromTitle("League of Legends"), "t_leagueoflegends");
  assert.equal(canonicalNonSteamGameKeyFromTitle("Liên Minh Huyền Thoại"), "t_leagueoflegends");
  assert.equal(canonicalNonSteamGameKeyFromTitle("Liên Minh"), "t_leagueoflegends");
  assert.equal(canonicalNonSteamGameKeyFromTitle("LMHT"), "t_leagueoflegends");
  assert.equal(canonicalNonSteamGameKeyFromTitle("League of Legends (TM) Client"), "t_leagueoflegends");
  assert.equal(canonicalNonSteamGameKey("t_linminhhuynthoi"), "t_leagueoflegends");
  assert.equal(canonicalNonSteamGameTitle("t_linminhhuynthoi", "Liên Minh Huyền Thoại"), "League of Legends");
});

test("FC Online aliases converge on t_fconline", () => {
  assert.equal(canonicalNonSteamGameKeyFromTitle("FC Online"), "t_fconline");
  assert.equal(canonicalNonSteamGameKeyFromTitle("FC ONLINE"), "t_fconline");
  assert.equal(canonicalNonSteamGameKeyFromTitle("FC Online Vietnam"), "t_fconline");
  assert.equal(canonicalNonSteamGameKeyFromTitle("FC Online VN"), "t_fconline");
  assert.equal(canonicalNonSteamGameKeyFromTitle("EA Sports FC Online"), "t_fconline");
  assert.equal(canonicalNonSteamGameKeyFromTitle("FIFA Online 4"), "t_fconline");
  assert.equal(canonicalNonSteamGameKey("t_easportsfconline"), "t_fconline");
  assert.equal(canonicalNonSteamGameKey("t_fconlinevietnam"), "t_fconline");
  assert.equal(canonicalNonSteamGameTitle("t_fconlinevietnam", "FC Online Vietnam"), "FC Online");
});

test("non-game filter blocks BattlEye, Skype, Local AI Host, and Game PP without false positives", () => {
  assert.equal(isNonGameEntry({ gameKey: "t_tslgamebe", title: "Tsl Game_BE" }), true);
  assert.equal(isNonGameEntry({ gameKey: "t_skypeforbusiness", title: "Skype for Business" }), true);
  assert.equal(
    isNonGameEntry({
      gameKey: "t_localaihostformicrosoft365andplatformx64",
      title: "Local AI Host for Microsoft 365 and Platform x64.",
    }),
    true,
  );
  assert.equal(isNonGameEntry({ gameKey: "t_gamepp", title: "Game PP" }), true);
  assert.equal(isNonGameEntry({ gameKey: "t_wpsspreadsheets", title: "WPS Spreadsheets" }), true);
  assert.equal(canonicalNonSteamGameKeyFromTitle("StarCraft II: Battle Chest"), "t_starcraftii");
  assert.equal(canonicalNonSteamGameKey("t_starcraftiibattlechest"), "t_starcraftii");
  assert.equal(isNonGameEntry({ gameKey: "t_cube", title: "Cube" }), false);
  assert.equal(isNonGameEntry({ gameKey: "578080", title: "PUBG: BATTLEGROUNDS", steamId: 578080 }), false);
});

test("Teamfight Tactics and TFT aliases converge on t_teamfighttactics", () => {
  assert.equal(canonicalNonSteamGameKeyFromTitle("Teamfight Tactics"), "t_teamfighttactics");
  assert.equal(canonicalNonSteamGameKeyFromTitle("Team Fight Tactics"), "t_teamfighttactics");
  assert.equal(canonicalNonSteamGameKeyFromTitle("TFT"), "t_teamfighttactics");
  assert.equal(canonicalNonSteamGameKeyFromTitle("Đấu Trường Chân Lý"), "t_teamfighttactics");
  assert.equal(canonicalNonSteamGameKeyFromTitle("DTCL"), "t_teamfighttactics");
  assert.equal(canonicalNonSteamGameKey("t_tft"), "t_teamfighttactics");
  assert.equal(canonicalNonSteamGameTitle("t_tft", "TFT"), "Teamfight Tactics");
});

test("canonicalGameKey strips s_ prefix and respects valid Steam IDs and known non-Steam overrides", () => {
  assert.equal(isValidSteamId(3764200), 3764200);
  assert.equal(isValidSteamId(2147483647), null);
  assert.equal(isValidSteamId(0), null);
  assert.deepEqual(canonicalGameKey("s_3764200"), { gameKey: "3764200", steamId: 3764200 });
  assert.deepEqual(canonicalGameKey("3764200", { title: "Resident Evil Requiem" }), { gameKey: "3764200", steamId: 3764200 });
  assert.deepEqual(canonicalGameKey("t_residentevilrequiem", { title: "Resident Evil Requiem", steamId: 3764200 }), { gameKey: "3764200", steamId: 3764200 });
  assert.deepEqual(canonicalGameKey("1361330", { title: "FC Online", steamId: 1361330 }), { gameKey: "t_fconline", steamId: null });
});

test("normalizeTitleForDedup merges punctuation and trailing edition noise without merging remasters or sequels", () => {
  assert.equal(normalizeTitleForDedup("Resident Evil 7: Biohazard"), "residentevil7biohazard");
  assert.equal(normalizeTitleForDedup("Resident Evil 7 Biohazard Gold Edition"), "residentevil7biohazard");
  assert.equal(normalizeTitleForDedup("Resident Evil Requiem"), "residentevilrequiem");
  assert.equal(normalizeTitleForDedup("Resident Evil: Requiem Deluxe Edition"), "residentevilrequiem");
  assert.notEqual(normalizeTitleForDedup("Resident Evil 2"), normalizeTitleForDedup("Resident Evil 3"));
  assert.notEqual(normalizeTitleForDedup("Dark Souls"), normalizeTitleForDedup("Dark Souls Remastered"));
});
