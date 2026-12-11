import { canonicalNonSteamGameKeyFromTitle } from './game-identity.ts';

export type ReleaseVisibility = 'pending' | 'published' | 'hidden';

export interface ReleaseDate {
  month: string;
  day: string | null;
  platform: string;
  region: string | null;
}

export interface CalendarGame {
  igdbId: number;
  title: string;
  summary: string | null;
  coverUrl: string | null;
  artworkUrl?: string | null;
  screenshotUrls?: string[];
  sourceUrl: string | null;
  steamUrl: string | null;
  genres: string[];
  developers: string[];
  publishers: string[];
  release: ReleaseDate | null;
  platformDates: ReleaseDate[];
  releasedAt?: string | null;
}

export interface ReleaseInterest {
  interested: boolean;
  releasedAt: string | null;
}

export function calendarGameIdentity(game: Pick<CalendarGame, 'title' | 'steamUrl'>) {
  const match = /^https:\/\/store\.steampowered\.com\/app\/(\d+)(?:\/[^?#]*)?$/i.exec(game.steamUrl ?? '');
  const id = Number(match?.[1]);
  const steamId = Number.isSafeInteger(id) && id > 0 && id < 2147483647 ? id : null;
  return { steamId, gameKey: steamId ? String(steamId) : canonicalNonSteamGameKeyFromTitle(game.title) };
}

export interface ReleaseCandidate extends CalendarGame {
  visibility: ReleaseVisibility;
  hypes: number;
  steamRank: number | null;
  suggestedBy: 'publisher' | 'steam' | 'interest' | null;
}

export type ReleaseCalendarPeriod = { month: string } | { year: string };

export type ReleaseCalendarResponse<T = CalendarGame> = ReleaseCalendarPeriod & {
  games: T[];
};

export type AdminReleaseCalendarResponse = ReleaseCalendarResponse<ReleaseCandidate> & {
  lastRefreshedAt: number | null;
  needsRefresh: boolean;
  steamAvailable: boolean | null;
};

export function isReleaseYear(value: string): boolean {
  return /^(19\d{2}|20\d{2})$/.test(value);
}

export function isReleaseMonth(value: string): boolean {
  return /^(19\d{2}|20\d{2})-(0[1-9]|1[0-2])$/.test(value);
}

export function shiftReleaseMonth(month: string, direction: number): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + direction, 1)).toISOString().slice(0, 7);
}

export function releaseMonthLabel(month: string): string {
  const [year, number] = month.split('-');
  return `Tháng ${Number(number)}/${year}`;
}

export function releaseDateLabel(release: ReleaseDate | null): string {
  if (!release) return 'Chưa chốt lịch';
  if (!release.day) return `${releaseMonthLabel(release.month)} · Chưa chốt ngày`;
  return release.day.split('-').reverse().join('/');
}
