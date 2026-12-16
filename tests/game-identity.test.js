import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalNonSteamGameKey,
  canonicalNonSteamGameKeyFromTitle,
  canonicalNonSteamGameTitle,
} from "../src/shared/game-identity.ts";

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
  assert.equal(canonicalNonSteamGameKeyFromTitle("EA Sports FC Online"), "t_fconline");
  assert.equal(canonicalNonSteamGameKeyFromTitle("FIFA Online 4"), "t_fconline");
  assert.equal(canonicalNonSteamGameKey("t_easportsfconline"), "t_fconline");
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
