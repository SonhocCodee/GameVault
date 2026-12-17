/**
 * Shared non-game title and key filtering used by both the Electron main process
 * and the Cloudflare Worker to keep anti-cheat bootstrappers, crash reporters,
 * launchers, runtimes, and desktop apps out of libraries and cover catalogs.
 */

export const NON_GAME_TITLE_REGEX =
  /^(?:antigravity(?:\s*-?\s*x\s*64)?|m\s*remote\s*ng|putty(?:\s*ng)?|ultra\s*viewer(?:[_\s]*desktop)?|visual\s*studio\s*code|cursor|windsurf|google\s*drive.*|riot\s*client.*|league\s*client.*|ubisoft\s*(?:connect|game\s*launcher|anti-?cheat\s*launcher).*|easy\s*anti-?cheat.*|battleye\s*(?:launcher|service|anti-?cheat).*|.*_be(?:\.exe)?|riot\s*vanguard.*|(?:ea|nprotect|xigncode\d*|wellbia|ricochet|punkbuster)\s*anti-?cheat.*|bootstrap\s*packaged\s*game|nwjs|crash\s*report(?:ing|er)?(?:\s*(?:send\s*utility|client|handler).*)?|.*bssndrpt(?:\.exe)?.*|unity\s*crash\s*handler.*|unreal\s*crash\s*reporter.*|bugsplat.*|heartbeat(?:\s+.*)?|.*_game_live|.*linkneverdie(?:\.com)?.*|_{1,3}\s*start\s*game(?:\s*\+\s*create\s*shortcut)?|microsoft\s*(?:word|excel|powerpoint|outlook|onenote|teams|edge|office|365).*|local\s*ai\s*host.*|skype(?:\s+for\s+business)?|game\s*pp(?:\s+.*)?|one\s*note|windows\s*media\s*player|wps\s*(?:office|spreadsheets|writer|presentation).*|discord.*|spotify|vlc|ollama|crosshair(?:\s*v\d+)?)$/i;

export const BLOCKED_NON_GAME_KEYS = new Set<string>([
  't_easyanticheatbootstrappereos',
  't_easyanticheat',
  't_easyanticheateos',
  't_easyanticheatlauncher',
  't_easyanticheatsetup',
  't_bootstrappackagedgame',
  't_crashreportingsendutilitybssndrptexe',
  't_bssndrpt',
  't_bssndrpt64',
  't_crashreportclient',
  't_crashreporter',
  't_unitycrashhandler',
  't_unitycrashhandler64',
  't_linkneverdiecomlauncher',
  't_startgamecreateshortcut',
  't_ubisoftanticheatlauncher',
  't_ubisoftconnect',
  't_ubisoftgamelauncher',
  't_battleyelauncher',
  't_tslgamebe',
  't_nwjs',
  't_microsoftpowerpoint',
  't_microsoftexcel',
  't_microsoftword',
  't_onenote',
  't_windowsmediaplayer',
  't_skypeforbusiness',
  't_skype',
  't_gamepp',
  't_localaihostformicrosoft365andplatformx64',
  't_wpsspreadsheets',
  't_wpsoffice',
  't_wpswriter',
  't_wpspresentation',
  't_riotclient',
  't_leagueclient',
]);

export const NON_GAME_KEY_PATTERN =
  /^t_(?:easyanticheat|ubisoftanticheat|battleyelauncher|bootstrappackagedgame|crashreporting|crashreportclient|unitycrashhandler|bssndrpt|bugsplat|skype|gamepp|localaihost|wps(?:office|spreadsheets|writer|presentation))/i;

const NON_GAME_KEY_SUBSTRING_PATTERN = /^t_.*(?:linkneverdie|bssndrpt)/i;

export function isNonGameTitle(title?: string | null): boolean {
  const clean = String(title || '').trim();
  return clean.length > 0 && NON_GAME_TITLE_REGEX.test(clean);
}

export function isNonGameKey(gameKey?: string | null): boolean {
  const k = String(gameKey || '').trim().toLowerCase();
  if (!k.startsWith('t_')) return false;
  return (
    BLOCKED_NON_GAME_KEYS.has(k) ||
    NON_GAME_KEY_PATTERN.test(k) ||
    NON_GAME_KEY_SUBSTRING_PATTERN.test(k)
  );
}

export function isNonGameEntry(entry: {
  gameKey?: string | null;
  title?: string | null;
  steamId?: number | null;
}): boolean {
  const sid = entry.steamId != null ? Number(entry.steamId) : null;
  if (sid != null && Number.isFinite(sid) && sid > 0 && sid < 2147483647) {
    return false;
  }
  return isNonGameKey(entry.gameKey) || isNonGameTitle(entry.title);
}
