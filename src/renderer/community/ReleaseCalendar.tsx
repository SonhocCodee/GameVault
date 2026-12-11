import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, CalendarClock, ChevronRight, Gamepad2 } from 'lucide-react';
import type { CommunityAdapter, PublicGame } from '../../shared/community.ts';
import { currentRankingMonth } from '../../shared/monthly.ts';
import { calendarGameIdentity, type CalendarGame, type ReleaseInterest } from '../../shared/release-calendar.ts';
import { communityError, qualifyCommunityUrl } from './client.ts';
import { loadReleaseCalendar, loadReleaseInterest, saveReleaseInterest } from './release-calendar-client.ts';
import './release-calendar.css';

interface ReleaseCalendarProps {
  api: CommunityAdapter;
  onGame: (game: PublicGame) => void;
  hidden: boolean;
  accountId: string | undefined;
  webReadOnly: boolean;
  onInterestError: (message: string) => void;
}

type ReleaseDays = Map<string | null, CalendarGame[]>;
type InterestAccess = Pick<ReleaseCalendarProps, 'accountId' | 'hidden' | 'onInterestError'>;

function groupReleases(games: CalendarGame[]) {
  const years = new Map<string, Map<string, ReleaseDays>>();
  for (const game of games) {
    if (!game.release) continue;
    const { month, day } = game.release;
    const year = month.slice(0, 4);
    const months = years.get(year) ?? new Map<string, ReleaseDays>();
    const days = months.get(month) ?? new Map<string | null, CalendarGame[]>();
    const sameDay = days.get(day) ?? [];
    sameDay.push(game);
    days.set(day, sameDay);
    months.set(month, days);
    years.set(year, months);
  }
  return years;
}

export function ReleaseCalendar({ api, onGame, hidden, accountId, webReadOnly, onInterestError }: ReleaseCalendarProps) {
  const [currentMonth] = useState(currentRankingMonth);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<ReturnType<typeof groupReleases> | 'failed'>();
  const lastGameButton = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    loadReleaseCalendar(api.request, currentMonth)
      .then(games => { if (active) setResult(groupReleases(games)); })
      .catch(() => { if (active) setResult('failed'); });
    return () => { active = false; };
  }, [api, currentMonth, reload]);

  useLayoutEffect(() => {
    if (hidden) return;
    lastGameButton.current?.focus();
    lastGameButton.current = null;
  }, [hidden]);

  function openGame(game: CalendarGame, button: HTMLButtonElement) {
    lastGameButton.current = button;
    onGame({ ...calendarGameIdentity(game), title: game.title, coverUrl: game.coverUrl, calendarRelease: game });
  }

  const years = result && result !== 'failed' ? Array.from(result) : [];
  const interestAccess = webReadOnly ? null : { accountId, hidden, onInterestError };

  return (
    <section className="gv-release" aria-labelledby="gv-release-title" hidden={hidden}>
      <h2 id="gv-release-title" className="gv-release-heading">Game sắp ra mắt</h2>

      {!result ? (
        <p className="gv-release-state" role="status">Đang tải lịch phát hành…</p>
      ) : result === 'failed' ? (
        <div className="gv-release-state" role="alert">
          Chưa tải được lịch phát hành.
          <button type="button" onClick={() => { setResult(undefined); setReload(value => value + 1); }}>Thử lại</button>
        </div>
      ) : years.length ? (
        <div className="gv-release-tree">
          {years.map(([year, months]) => (
            <details className="gv-release-year" key={year} open>
              <summary><ChevronRight size={18} aria-hidden="true" /> {year}</summary>
              <div className="gv-release-branches">
                {Array.from(months, ([month, days]) => (
                  <ReleaseMonth key={month} month={month} days={days} api={api} interestAccess={interestAccess} onGame={openGame} />
                ))}
              </div>
            </details>
          ))}
        </div>
      ) : (
        <p className="gv-release-state" role="status"><CalendarClock size={20} aria-hidden="true" /> Chưa có game nào trong lịch phát hành.</p>
      )}
    </section>
  );
}

function ReleaseMonth({ month, days, api, interestAccess, onGame }: {
  month: string;
  days: ReleaseDays;
  api: CommunityAdapter;
  interestAccess: InterestAccess | null;
  onGame: (game: CalendarGame, button: HTMLButtonElement) => void;
}) {
  return (
    <details className="gv-release-month" open>
      <summary><ChevronRight size={16} aria-hidden="true" /> Tháng {Number(month.slice(5))}</summary>
      <ul className="gv-release-days" role="list">
        {Array.from(days, ([day, games]) => (
          <li key={day ?? 'month-only'} className="gv-release-day">
            <p className="gv-release-day-label">
              {day ? <time dateTime={day}>{day.slice(8)}/{day.slice(5, 7)}</time> : 'Chưa chốt ngày'}
            </p>
            <ul className="gv-release-games" role="list">
              {games.map(game => (
                <li key={game.igdbId}>
                  <div className="gv-release-game">
                    <ReleaseBackdrop game={game} publicBase={api.publicBase} />
                    <button type="button" className="gv-release-game-link" onClick={event => onGame(game, event.currentTarget)}>
                      <ReleasePoster src={game.coverUrl && qualifyCommunityUrl(api.publicBase, game.coverUrl)} />
                      <span className="gv-release-game-copy">
                        <span className="gv-release-row-title">{game.title}</span>
                        {game.releasedAt && <span className="gv-release-game-platforms">Đã phát hành</span>}
                        {game.platformDates.length > 0 && <span className="gv-release-game-platforms">{game.platformDates.map(date => date.platform).join(' · ')}</span>}
                      </span>
                      <ChevronRight className="gv-release-game-open" size={16} aria-hidden="true" />
                    </button>
                    {interestAccess && !game.releasedAt && (
                      <ReleaseInterestButton key={interestAccess.accountId ?? ''} game={game} api={api} access={interestAccess} />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ReleaseInterestButton({ game, api, access }: { game: CalendarGame; api: CommunityAdapter; access: InterestAccess }) {
  const { accountId, hidden, onInterestError } = access;
  const [status, setStatus] = useState<ReleaseInterest | null>();
  const [loading, setLoading] = useState(Boolean(accountId));
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!accountId || hidden) return;
    let active = true;
    setLoading(true);
    loadReleaseInterest(api, game.igdbId)
      .then(value => { if (active) setStatus(value); })
      .catch(() => { if (active) setStatus(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId, api, game.igdbId, hidden, reload]);

  async function toggle() {
    if (!accountId) {
      await api.signIn().catch(() => onInterestError('Đăng nhập để nhận thông báo khi game phát hành.'));
      return;
    }
    if (!status) {
      setReload(value => value + 1);
      return;
    }

    setSaving(true);
    try {
      setStatus(await saveReleaseInterest(api, game.igdbId, !status.interested));
    } catch (error) {
      onInterestError(communityError(error));
    } finally {
      setSaving(false);
    }
  }

  if (status?.releasedAt) return null;
  const label = status === null ? 'Thử lại' : status?.interested ? 'Đang theo dõi' : 'Quan tâm';
  return (
    <button type="button" className="gv-release-interest" aria-label={`${label} ${game.title}`}
      aria-pressed={Boolean(status?.interested)} disabled={loading || saving} onClick={() => void toggle()}>
      <Bell size={15} aria-hidden="true" /> {label}
    </button>
  );
}

function ReleaseBackdrop({ game, publicBase }: { game: CalendarGame; publicBase: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  const artwork = [game.artworkUrl, ...(game.screenshotUrls ?? [])]
    .map(url => url && qualifyCommunityUrl(publicBase, url))
    .find(url => url && !failed.includes(url));
  const src = artwork || (game.coverUrl && qualifyCommunityUrl(publicBase, game.coverUrl));
  if (!src || failed.includes(src)) return null;

  return (
    <>
      <img className={`gv-row-backdrop${artwork ? '' : ' gv-release-cover-backdrop'}`} src={src} alt="" loading="lazy" decoding="async"
        onError={() => setFailed(previous => [...previous, src])} />
      <span className="gv-row-backdrop-fade" aria-hidden="true" />
    </>
  );
}

function ReleasePoster({ src }: { src: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="gv-release-poster">
      {src && failed !== src ? <img src={src} alt="" loading="lazy" onError={() => setFailed(src)} /> : <Gamepad2 aria-hidden="true" />}
    </span>
  );
}
