import type { GameClassification } from "./types.ts";
import {
  canonicalNonSteamGameKey,
  findNonSteamIdentityByTitle,
} from "./game-identity.ts";

export type PlayMode = "online" | "offline";

export const ONLINE_NON_STEAM_GAME_KEYS: ReadonlySet<string> = new Set([
  "t_leagueoflegends",
  "t_valorant",
  "t_roblox",
  "t_fconline",
  "t_fortnite",
]);

const ONLINE_ONLY_STEAM_IDS: ReadonlySet<number> = new Set([
  730,     // Counter-Strike 2
  570,     // Dota 2
  578080,  // PUBG: BATTLEGROUNDS
  1172470, // Apex Legends
  2357570, // Overwatch 2
  381210,  // Dead by Daylight
  440,     // Team Fortress 2
  359550,  // Tom Clancy's Rainbow Six Siege
  252490,  // Rust
  230410,  // Warframe
  1085660, // Destiny 2
  1203220, // NARAKA: BLADEPOINT
  2767030, // Marvel Rivals
  2507950, // Delta Force
  252950,  // Rocket League
  1172620, // Sea of Thieves
  1407200, // World of Tanks
  552990,  // World of Warships
  236390,  // War Thunder
  238960,  // Path of Exile
  1599340, // Lost Ark
  761890,  // Albion Online
  582660,  // Black Desert
  291550,  // Brawlhalla
  1097150, // Fall Guys
  438100,  // VRChat
  221100,  // DayZ
]);

const ONLINE_ONLY_NORMALIZED_TITLES: ReadonlySet<string> = new Set([
  "valorant",
  "leagueoflegends",
  "lienminhhuyenthoai",
  "teamfighttactics",
  "tft",
  "roblox",
  "fconline",
  "easportsfconline",
  "fifaonline4",
  "fortnite",
  "genshinimpact",
  "honkaistarrail",
  "wutheringwaves",
  "zenlesszonezero",
  "overwatch",
  "overwatch2",
  "counterstrike2",
  "counterstrikeglobaloffensive",
  "cs2",
  "csgo",
  "dota2",
  "apexlegends",
  "pubg",
  "pubgbattlegrounds",
  "pubgmobile",
  "freefire",
  "crossfire",
  "dotkich",
  "audition",
  "worldofwarcraft",
  "finalfantasyxiv",
  "ffxiv",
  "guildwars2",
  "arenabreakout",
  "arenabreakoutinfinite",
  "escapefromtarkov",
  "marvelrivals",
  "deltaforce",
  "narakabladepoint",
  "warframe",
  "destiny2",
  "deadbydaylight",
  "rainbowsixsiege",
  "tomclancysrainbowsixsiege",
  "rocketleague",
  "brawlhalla",
  "fallguys",
  "rust",
  "dayz",
  "warthunder",
  "worldoftanks",
  "worldofwarships",
  "albiononline",
  "lostark",
  "pathofexile",
  "blackdesert",
  "blackdesertonline",
  "seaofthieves",
  "vrchat",
  "teamfortress2",
]);

function normalizeTitleForOnlineCheck(title?: string | null): string {
  return String(title || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseSteamIdFromGameKey(gameKey?: string | null): number | undefined {
  const raw = String(gameKey || "").trim();
  if (!raw) return undefined;
  const match = raw.match(/^(?:s_)?(\d+)$/i);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 2147483647
    ? parsed
    : undefined;
}

export function normalizeGameClassification(
  value: unknown,
): GameClassification | null {
  if (
    value === "online" ||
    value === "hybrid" ||
    value === "offline" ||
    value === "unknown"
  ) {
    return value;
  }
  return null;
}

/**
 * Classifies a Now Playing game as online ("Mời chơi") vs offline ("Yêu cầu stream").
 * Hybrid titles align with `resolveReminderGameKind` and `CommunityHub` Top Games,
 * grouping under offline unless explicitly reclassified to `'online'` in `game_metadata`.
 */
export function resolveNowPlayingPlayMode(input: {
  gameKey?: string | null;
  title?: string | null;
  steamId?: number | null;
  classification?: GameClassification | null;
}): PlayMode {
  if (input.classification === "online") return "online";
  if (input.classification === "offline" || input.classification === "hybrid") {
    return "offline";
  }

  const rawKey = String(input.gameKey || "").trim();
  if (rawKey) {
    const canonicalKey = canonicalNonSteamGameKey(rawKey).toLowerCase();
    if (ONLINE_NON_STEAM_GAME_KEYS.has(canonicalKey)) {
      return "online";
    }
  }

  const identity = findNonSteamIdentityByTitle(input.title || "");
  if (identity && ONLINE_NON_STEAM_GAME_KEYS.has(identity.gameKey)) {
    return "online";
  }

  const resolvedSteamId =
    typeof input.steamId === "number" &&
    Number.isInteger(input.steamId) &&
    input.steamId > 0 &&
    input.steamId < 2147483647
      ? input.steamId
      : parseSteamIdFromGameKey(rawKey);
  if (
    resolvedSteamId !== undefined &&
    ONLINE_ONLY_STEAM_IDS.has(resolvedSteamId)
  ) {
    return "online";
  }

  const normalizedTitle = normalizeTitleForOnlineCheck(input.title);
  if (normalizedTitle && ONLINE_ONLY_NORMALIZED_TITLES.has(normalizedTitle)) {
    return "online";
  }

  return "offline";
}
