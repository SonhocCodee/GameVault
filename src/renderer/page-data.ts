import type { ElectronAPI } from '../shared/types.js';

export const POWER_DASHBOARD_OPTIONS = { days: 90, months: 12 };

export function loadPower(api: ElectronAPI) {
  return Promise.all([
    api?.getLivePowerSnapshot?.().catch(() => null),
    api?.getPowerStats?.(POWER_DASHBOARD_OPTIONS).catch(() => null),
  ]);
}

export function loadDetail(api: ElectronAPI, id: number) {
  return Promise.all([
    api?.getGameById?.(id).catch(() => null) ?? null,
    api?.getSessions?.(id).catch(() => []) ?? [],
  ]);
}

export async function loadCommunity(api: ElectronAPI) {
  try {
    const [base, games] = await Promise.all([api.getCommunityBaseUrl!(), api.getGames()]);
    return { base, games, error: null };
  } catch (error) {
    return { base: '', games: [], error };
  }
}

export type Page =
  | { view: 'library' }
  | { view: 'detail'; id: number; data: ReturnType<typeof loadDetail> }
  | { view: 'power'; data: ReturnType<typeof loadPower> }
  | { view: 'community'; data: ReturnType<typeof loadCommunity> };
