import type { CommunityAdapter, CommunityRequest } from '../../shared/community.ts';
import {
  isReleaseMonth, shiftReleaseMonth, type CalendarGame, type ReleaseInterest,
} from '../../shared/release-calendar.ts';

interface ReleaseResponse {
  games: CalendarGame[];
  month?: string;
}

export async function loadReleaseCalendar(request: CommunityRequest, currentMonth: string): Promise<CalendarGame[]> {
  const result = await request<ReleaseResponse>('/release-calendar?view=timeline');
  if (!result.month) return result.games;

  // Older Workers ignore the view parameter and return a single month.
  const january = `${currentMonth.slice(0, 4)}-01`;
  const months = Array.from({ length: 24 }, (_, offset) => shiftReleaseMonth(january, offset))
    .filter(isReleaseMonth);

  const monthly = await Promise.all(months.map(async month => {
    if (month === result.month) return result.games;
    const response = await request<ReleaseResponse>(`/release-calendar?month=${month}`);
    if (response.month !== month) throw new Error(`Unexpected release calendar month: ${response.month}`);
    return response.games;
  }));

  return monthly.flat();
}

const interestWrites = new WeakMap<CommunityAdapter, Map<number, Promise<ReleaseInterest>>>();

function interestPath(id: number): string {
  return `/release-calendar/${id}/interest`;
}

export async function loadReleaseInterest(api: CommunityAdapter, id: number): Promise<ReleaseInterest> {
  await interestWrites.get(api)?.get(id)?.catch(() => {});
  return api.request<ReleaseInterest>(interestPath(id));
}

export function saveReleaseInterest(api: CommunityAdapter, id: number, interested: boolean): Promise<ReleaseInterest> {
  const writes = interestWrites.get(api) ?? new Map<number, Promise<ReleaseInterest>>();
  const pending = writes.get(id);
  if (pending) return pending;

  const write = api.request<ReleaseInterest>(interestPath(id), interested ? 'PUT' : 'DELETE')
    .finally(() => { writes.delete(id); });
  writes.set(id, write);
  interestWrites.set(api, writes);
  return write;
}
