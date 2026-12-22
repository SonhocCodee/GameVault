/**
 * Shared definitions and matchers for permanently banned games (PUBG).
 * Used by both the Electron desktop app (process detection, scanner, cleanup)
 * and the Cloudflare Worker (search/discovery exclusion, library sync blocking).
 */

export const PUBG_BAN_WARNING_MESSAGE =
  'Bạn đang chơi game rác (PUBG). Vui lòng xóa game hoặc xóa app.';

export const PUBG_STEAM_IDS: ReadonlySet<number> = new Set([
  578080, // PUBG: BATTLEGROUNDS
  622590, // PUBG: Test Server
  750170, // PUBG: Experimental Server
]);

export const PUBG_GAME_KEYS: ReadonlySet<string> = new Set([
  '578080',
  's_578080',
  '622590',
  's_622590',
  '750170',
  's_750170',
  't_pubg',
  't_pubgbattlegrounds',
  't_playerunknownsbattlegrounds',
]);

export const PUBG_EXE_NAMES: ReadonlySet<string> = new Set([
  'tslgame.exe',
  'tslgame_be.exe',
  'tslgame_zk.exe',
  'execpubg.exe',
  'pubg.exe',
]);

const PUBG_TITLE_RE = /\b(?:pubg|playerunknown'?s?\s*battlegrounds)\b/i;
const PUBG_PATH_RE = /\\(?:pubg|tslgame|battlegrounds|pubg\s*battlegrounds)(?:\\|$)/i;

function getExeBasename(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const parts = s.split(/[\\/]/);
  return (parts[parts.length - 1] || '').toLowerCase();
}

export function isBannedPubgProcess(
  exeName?: string | null,
  exePath?: string | null,
): boolean {
  const base = getExeBasename(exeName) || getExeBasename(exePath);
  if (!base) return false;
  if (PUBG_EXE_NAMES.has(base)) return true;

  if (exePath && typeof exePath === 'string') {
    const normalizedPath = exePath.replace(/\//g, '\\').toLowerCase();
    if (
      PUBG_PATH_RE.test(normalizedPath) &&
      base.endsWith('.exe') &&
      !/^(?:uninstall|unins\d*|setup|vc_redist|dxsetup|crashreporter)/i.test(base)
    ) {
      return true;
    }
  }
  return false;
}

export function isBannedPubgGame(input: {
  gameKey?: string | null;
  steamId?: number | null;
  title?: string | null;
  exeName?: string | null;
  exePath?: string | null;
}): boolean {
  const rawKey = String(input.gameKey || '').trim().toLowerCase();
  if (rawKey && PUBG_GAME_KEYS.has(rawKey)) return true;

  if (
    typeof input.steamId === 'number' &&
    Number.isInteger(input.steamId) &&
    PUBG_STEAM_IDS.has(input.steamId)
  ) {
    return true;
  }

  if (rawKey) {
    const m = rawKey.match(/^(?:s_)?(\d+)$/);
    if (m && PUBG_STEAM_IDS.has(Number(m[1]))) return true;
  }

  const title = String(input.title || '').trim();
  if (title && PUBG_TITLE_RE.test(title)) return true;

  if (isBannedPubgProcess(input.exeName, input.exePath)) return true;

  return false;
}
