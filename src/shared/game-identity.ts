/**
 * Shared identity rules for games that do not have a stable Steam app ID.
 * Unknown titles keep the existing title-derived key; known aliases converge
 * on one community identity.
 */
export interface NonSteamGameIdentity {
  gameKey: string;
  title: string;
  titleAliases: readonly string[];
  keyAliases?: readonly string[];
}

export const NON_STEAM_GAME_IDENTITIES: readonly NonSteamGameIdentity[] = [
  {
    gameKey: "t_leagueoflegends",
    title: "League of Legends",
    titleAliases: [
      "League of Legends",
      "Liên Minh Huyền Thoại",
      "Liên Minh",
      "LMHT",
      "LoL",
      "League of Legends (TM) Client",
      "LeagueClient",
      "LeagueClientUx",
    ],
    // This is the title key created by older GameVault builds before aliases
    // were canonicalized.
    keyAliases: [
      "t_linminhhuynthoi",
      "t_linminh",
      "t_lienminh",
      "t_lmht",
      "t_leagueoflegendstmclient",
      "t_leagueclient",
      "t_leagueclientux",
    ],
  },
  {
    gameKey: "t_valorant",
    title: "VALORANT",
    titleAliases: ["VALORANT", "VALORANT-Win64-Shipping"],
    keyAliases: ["t_valorantwin64shipping"],
  },
  {
    gameKey: "t_roblox",
    title: "Roblox",
    titleAliases: ["Roblox", "Roblox Player", "RobloxPlayerBeta"],
  },
  {
    gameKey: "t_fconline",
    title: "FC Online",
    titleAliases: [
      "FC Online",
      "FC Online Vietnam",
      "FC Online VN",
      "EA Sports FC Online",
      "EA SPORTS FC Online",
      "EA Sports FC Online Vietnam",
      "EA SPORTS FC Online Vietnam",
      "FIFA Online 4",
      "FIFA Online 4 Vietnam",
    ],
    keyAliases: [
      "t_easportsfconline",
      "t_fifaonline4",
      "t_fconlinevietnam",
      "t_fconlinevn",
      "t_easportsfconlinevietnam",
      "t_fifaonline4vietnam",
    ],
  },
  {
    gameKey: "t_fortnite",
    title: "Fortnite",
    titleAliases: ["Fortnite", "Fortnite Battle Royale"],
    keyAliases: ["t_fortnitebattleroyale"],
  },
  {
    gameKey: "t_teamfighttactics",
    title: "Teamfight Tactics",
    titleAliases: [
      "Teamfight Tactics",
      "Team Fight Tactics",
      "TFT",
      "Đấu Trường Chân Lý",
      "DTCL",
    ],
    keyAliases: [
      "t_tft",
      "t_teamfighttactics",
      "t_dtcl",
      "t_dautruongchanly",
    ],
  },
  {
    gameKey: "t_starcraftii",
    title: "StarCraft II",
    titleAliases: [
      "StarCraft II",
      "StarCraft II: Battle Chest",
      "StarCraft II: Wings of Liberty",
      "StarCraft II: Heart of the Swarm",
      "StarCraft II: Legacy of the Void",
    ],
    keyAliases: ["t_starcraftiibattlechest", "t_starcraft2"],
  },
];

function legacyTitleToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function unicodeTitleToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const identityByKey = new Map<string, NonSteamGameIdentity>();
for (const identity of NON_STEAM_GAME_IDENTITIES) {
  identityByKey.set(identity.gameKey.toLowerCase(), identity);
  for (const alias of identity.keyAliases || []) {
    identityByKey.set(alias.toLowerCase(), identity);
  }
  for (const title of identity.titleAliases) {
    identityByKey.set(`t_${legacyTitleToken(title)}`, identity);
    identityByKey.set(`t_${unicodeTitleToken(title)}`, identity);
  }
}

/** Preserve the historic fallback key for non-Steam titles. */
export function canonicalNonSteamGameKeyFromTitle(title: string): string {
  const key = `t_${legacyTitleToken(String(title || ""))}`;
  return identityByKey.get(key)?.gameKey || key;
}

/** Map an existing title-derived key to its registered community identity. */
export function canonicalNonSteamGameKey(gameKey: string): string {
  const key = String(gameKey || "").trim();
  return identityByKey.get(key.toLowerCase())?.gameKey || key;
}

export function canonicalNonSteamGameTitle(gameKey: string, fallback: string): string {
  return identityByKey.get(String(gameKey || "").trim().toLowerCase())?.title || fallback;
}

export function findNonSteamIdentityByTitle(title: string): NonSteamGameIdentity | null {
  const clean = String(title || "").trim();
  if (!clean) return null;
  const legacy = `t_${legacyTitleToken(clean)}`;
  const unicode = `t_${unicodeTitleToken(clean)}`;
  return identityByKey.get(legacy) || identityByKey.get(unicode) || null;
}

export function isSameNonSteamIdentity(titleA: string, titleB: string): boolean {
  const idA = findNonSteamIdentityByTitle(titleA);
  const idB = findNonSteamIdentityByTitle(titleB);
  return Boolean(idA && idB && idA.gameKey === idB.gameKey);
}

/** Build the matching CASE expression used by D1 grouping and joins. */
export function canonicalNonSteamGameKeySql(expression: string): string {
  const aliases = [...identityByKey.entries()]
    .filter(([alias, identity]) => alias !== identity.gameKey.toLowerCase())
    .sort(([a], [b]) => a.localeCompare(b));
  if (!aliases.length) return expression;

  const cases = aliases
    .map(([alias, identity]) => `WHEN '${alias}' THEN '${identity.gameKey}'`)
    .join(" ");
  return `CASE LOWER(TRIM(${expression})) ${cases} ELSE ${expression} END`;
}

/** Canonical display title for a known identity, with the original as fallback. */
export function canonicalNonSteamGameTitleSql(
  keyExpression: string,
  titleExpression: string,
): string {
  const identities = [...new Map(
    NON_STEAM_GAME_IDENTITIES.map((identity) => [identity.gameKey, identity]),
  ).values()];
  const cases = identities
    .map((identity) => {
      const key = identity.gameKey.replace(/'/g, "''");
      const title = identity.title.replace(/'/g, "''");
      return `WHEN '${key}' THEN '${title}'`;
    })
    .join(" ");
  return `CASE LOWER(TRIM(${keyExpression})) ${cases} ELSE ${titleExpression} END`;
}
