import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Gamepad2, RefreshCw, Search } from 'lucide-react';
import { currentRankingMonth, MONTHLY_TIMEZONE } from '../../../src/shared/monthly.ts';
import {
  isReleaseMonth, isReleaseYear, releaseDateLabel, releaseMonthLabel, shiftReleaseMonth,
  type AdminReleaseCalendarResponse, type ReleaseCalendarPeriod, type ReleaseCandidate, type ReleaseVisibility,
} from '../../../src/shared/release-calendar.ts';
import { fetchReleaseCandidates, getApiBase, refreshReleaseCandidates, updateReleaseVisibility } from '../api.ts';

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400';
const controls = `min-h-10 rounded-lg border border-[#363d53] bg-[#10131d] px-3 text-sm text-[#e7eaf3] ${focus} disabled:opacity-50`;
const button = `${controls} inline-flex items-center justify-center gap-2 font-medium hover:enabled:bg-[#242a3b]`;
const statusLabels = { all: 'Tất cả', pending: 'Chờ duyệt', published: 'Đã duyệt', hidden: 'Đã ẩn' };
const statusColors = { pending: 'text-amber-200', published: 'text-emerald-300', hidden: 'text-[#a5adc2]' };
const suggestionLabels = { publisher: 'Nhà phát hành lớn', steam: 'Hạng cao trên Steam', interest: 'Được quan tâm trên IGDB' };
const steamWishlistUrl = 'https://store.steampowered.com/search/?filter=popularwishlist&ignore_preferences=1&cc=us';
const yearOptions = Array.from({ length: 200 }, (_, index) => String(1900 + index));
const monthOptions = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));
const updateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: MONTHLY_TIMEZONE });

type QueueFilters = { search: string; status: ReleaseVisibility | 'all' };
type QueueNotice = { kind: 'load' | 'refresh' | 'save' | 'success'; text: string };
const emptyFilters: QueueFilters = { search: '', status: 'all' };

export default function ReleaseCalendarPanel() {
  const currentMonth = currentRankingMonth();
  const [month, setMonth] = useState(currentRankingMonth);
  const [mode, setMode] = useState<'month' | 'year'>('month');
  const [filters, setFilters] = useState(emptyFilters);
  const [saving, setSaving] = useState<number | null>(null);
  const [year, monthNumber] = month.split('-');
  const byYear = mode === 'year';
  const scope = byYear ? year : month;
  const previous = shiftReleaseMonth(month, byYear ? -12 : -1);
  const next = shiftReleaseMonth(month, byYear ? 12 : 1);
  const savingGame = saving !== null;

  return (
    <section className="space-y-5 scheme-dark" aria-labelledby="release-admin-title">
      <div>
        <h2 id="release-admin-title" className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-white">
          <CalendarDays size={22} className="shrink-0 text-amber-400" aria-hidden="true" /> Lịch phát hành
        </h2>
        <p className="mt-1.5 text-sm text-[#a5adc2]">Game có lịch phát hành sẽ hiện trên app sau khi được duyệt.</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2a3044] bg-[#151925] p-3 sm:p-4">
        <div role="group" aria-label="Chọn kỳ phát hành" className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <button type="button" className={`${button} w-10 px-0`} aria-label={byYear ? 'Năm trước' : 'Tháng trước'} disabled={savingGame || !isReleaseMonth(previous)} onClick={() => setMonth(previous)}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          {!byYear && (
            <select className={`${controls} min-w-0 flex-1 font-semibold sm:flex-none`} aria-label="Tháng phát hành" value={monthNumber} disabled={savingGame} onChange={event => setMonth(`${year}-${event.target.value}`)}>
              {monthOptions.map(option => <option key={option} value={option}>Tháng {Number(option)}</option>)}
            </select>
          )}
          <select className={`${controls} min-w-0 font-semibold ${byYear ? 'flex-1 sm:flex-none' : ''}`} aria-label="Năm phát hành" value={year} disabled={savingGame} onChange={event => setMonth(`${event.target.value}-${monthNumber}`)}>
            {yearOptions.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
          <button type="button" className={`${button} w-10 px-0`} aria-label={byYear ? 'Năm sau' : 'Tháng sau'} disabled={savingGame || !isReleaseMonth(next)} onClick={() => setMonth(next)}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} disabled={savingGame || scope === (byYear ? currentMonth.slice(0, 4) : currentMonth)} onClick={() => setMonth(currentMonth)}>
            {byYear ? 'Năm nay' : 'Tháng này'}
          </button>
          <select className={controls} aria-label="Chế độ xem lịch" value={mode} disabled={savingGame} onChange={event => setMode(event.target.value === 'year' ? 'year' : 'month')}>
            <option value="month">Theo tháng</option>
            <option value="year">Cả năm</option>
          </select>
        </div>
      </div>
      <ReleaseQueue key={scope} scope={scope} filters={filters} setFilters={setFilters} saving={saving} setSaving={setSaving} />
    </section>
  );
}

interface ReleaseQueueProps {
  scope: string;
  filters: QueueFilters;
  setFilters: React.Dispatch<React.SetStateAction<QueueFilters>>;
  saving: number | null;
  setSaving: React.Dispatch<React.SetStateAction<number | null>>;
}

function ReleaseQueue({ scope, filters, setFilters, saving, setSaving }: ReleaseQueueProps) {
  const period = useMemo<ReleaseCalendarPeriod>(() => isReleaseYear(scope) ? { year: scope } : { month: scope }, [scope]);
  const byYear = 'year' in period;
  const scopeLabel = byYear ? `Năm ${period.year}` : releaseMonthLabel(period.month);
  const [data, setData] = useState<AdminReleaseCalendarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [notice, setNotice] = useState<QueueNotice | null>(null);
  const activeRequest = useRef<AbortController | null>(null);

  const refresh = useCallback(async (signal: AbortSignal, ifStale: boolean) => {
    setRefreshing(true);
    setNotice(null);
    try {
      const result = await refreshReleaseCandidates(period, { ifStale, signal });
      if (signal.aborted) return;
      setData(result);
      if (!ifStale) setNotice({ kind: 'success', text: 'Đã cập nhật đề xuất.' });
    } catch (error) {
      if (!signal.aborted) setNotice({ kind: 'refresh', text: (error as Error).message });
    } finally {
      if (!signal.aborted) setRefreshing(false);
    }
  }, [period]);

  useEffect(() => {
    const request = new AbortController();
    activeRequest.current = request;
    fetchReleaseCandidates(period, request.signal)
      .then(result => {
        if (request.signal.aborted) return;
        setData(result);
        // Older responses may omit needsRefresh. An uninitialized period still needs a sync.
        if (result.needsRefresh ?? (result.lastRefreshedAt == null)) {
          void refresh(request.signal, true);
        }
      })
      .catch(error => {
        if (!request.signal.aborted) setNotice({ kind: 'load', text: (error as Error).message });
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [period, refresh, loadAttempt]);

  function retryLoad() {
    setNotice(null);
    setLoading(true);
    setLoadAttempt(attempt => attempt + 1);
  }

  function refreshNow() {
    const request = activeRequest.current;
    if (request) void refresh(request.signal, false);
  }

  async function changeVisibility(game: ReleaseCandidate, visibility: 'published' | 'hidden') {
    setSaving(game.igdbId);
    setNotice(null);
    try {
      const result = await updateReleaseVisibility(game.igdbId, visibility);
      setData(current => current && {
        ...current,
        games: current.games.map(item => item.igdbId === game.igdbId ? { ...item, visibility: result.visibility } : item),
      });
      setNotice({ kind: 'success', text: visibility === 'published' ? `Đã cho hiện ${game.title} trên app.` : `Đã ẩn ${game.title} khỏi app.` });
    } catch (error) {
      setNotice({ kind: 'save', text: (error as Error).message });
    } finally {
      setSaving(null);
    }
  }

  const games = data?.games ?? [];
  const search = filters.search.trim().toLocaleLowerCase('vi');
  const counts = { all: games.length, pending: 0, published: 0, hidden: 0 };
  for (const game of games) counts[game.visibility]++;
  const visibleGames = games
    .filter(game => (filters.status === 'all' || game.visibility === filters.status) &&
      [game.title, ...game.publishers].some(value => value.toLocaleLowerCase('vi').includes(search)))
    .sort((left, right) => (left.release?.day ?? '9999').localeCompare(right.release?.day ?? '9999'));
  const groups = new Map<string, ReleaseCandidate[]>();
  for (const game of visibleGames) {
    const group = byYear ? game.release?.month ?? '' : scope;
    const entries = groups.get(group);
    if (entries) entries.push(game);
    else groups.set(group, [game]);
  }

  const awaitingGames = loading || (refreshing && !games.length);
  const busy = loading || refreshing || saving !== null;
  const failure = notice !== null && notice.kind !== 'success';

  return (
    <div className="rounded-xl border border-[#2a3044] bg-[#121520]">
      <div className="space-y-3 border-b border-[#2a3044] p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="relative w-full sm:max-w-80">
            <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#a5adc2]" aria-hidden="true" />
            <input className={`${controls} w-full pl-9 placeholder:text-[#a5adc2]`} type="search" aria-label="Tìm game hoặc nhà phát hành" placeholder="Tìm game hoặc nhà phát hành" value={filters.search} onChange={event => setFilters(current => ({ ...current, search: event.target.value }))} />
          </label>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {data?.lastRefreshedAt != null && !refreshing && (
              <div className="text-xs text-[#a5adc2]">
                <time dateTime={new Date(data.lastRefreshedAt).toISOString()}>
                  Cập nhật lúc {updateTime.format(data.lastRefreshedAt)}
                </time>
                {data.steamAvailable === false && <p>Hạng Steam chưa được cập nhật</p>}
              </div>
            )}
            <button type="button" className={button} disabled={busy || notice?.kind === 'load'} onClick={refreshNow}>
              <RefreshCw size={15} className={refreshing ? 'motion-safe:animate-spin' : undefined} aria-hidden="true" />
              {refreshing ? 'Đang đồng bộ…' : 'Đồng bộ lại'}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div role="group" aria-label="Lọc trạng thái" className="flex flex-wrap gap-1">
            {(Object.keys(statusLabels) as QueueFilters['status'][]).map(status => (
              <button key={status} type="button" aria-pressed={filters.status === status} onClick={() => setFilters(current => ({ ...current, status }))}
                className={`flex min-h-9 items-center gap-1.5 rounded-lg border px-2 text-sm ${focus} ${filters.status === status ? 'border-amber-400/35 bg-amber-400/10 font-semibold text-amber-200' : 'border-transparent text-[#c6cde0] hover:bg-[#242a3b]'}`}>
                {statusLabels[status]}
                {!awaitingGames && data && <span className="tabular-nums opacity-80">{counts[status]}</span>}
              </button>
            ))}
          </div>
          <a className={`inline-flex min-h-9 items-center gap-1.5 rounded px-2 text-xs text-sky-300 hover:underline ${focus}`} href={steamWishlistUrl} target="_blank" rel="noreferrer">
            Top Wishlists Steam <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      </div>
      {notice && (
        <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[#2a3044] px-4 py-3 text-sm ${failure ? 'text-rose-200' : 'text-emerald-200'}`}>
          <p role={failure ? 'alert' : 'status'}>{notice.kind === 'load' ? 'Không tải được lịch. ' : notice.kind === 'refresh' ? 'Không đồng bộ được đề xuất. ' : ''}{notice.text}</p>
          {notice.kind === 'load' && <button type="button" className={button} onClick={retryLoad}>Thử tải lại</button>}
        </div>
      )}
      <p role="status" className="sr-only">
        {awaitingGames ? (refreshing ? `${scopeLabel}: đang đồng bộ đề xuất.` : `Đang tải ${scopeLabel}.`) : data ? `${visibleGames.length} game · ${scopeLabel}` : ''}
      </p>
      <div aria-busy={awaitingGames}>
        {awaitingGames ? (
          <div className="px-4 py-5">
            <p className="text-sm text-[#c6cde0]">{refreshing ? 'Đang lấy đề xuất cho' : 'Đang tải'} {scopeLabel.toLocaleLowerCase('vi')}…</p>
            <div aria-hidden="true" className="mt-4 space-y-3 motion-safe:animate-pulse">
              {[1, 2].map(row => <div key={row} className="h-16 rounded-lg bg-[#1e2434]" />)}
            </div>
          </div>
        ) : data && !visibleGames.length ? (
          <div className="flex flex-col items-start gap-2 px-4 py-8 sm:px-5">
            <p className="font-medium text-[#e7eaf3]">
              {games.length ? 'Không có game khớp bộ lọc.' : notice?.kind === 'refresh' ? `${scopeLabel} chưa có dữ liệu.` : `${scopeLabel} chưa có game được đề xuất.`}
            </p>
            {games.length > 0 && <button type="button" className={button} onClick={() => setFilters(emptyFilters)}>Xóa bộ lọc</button>}
          </div>
        ) : (
          [...groups].map(([group, entries]) => (
            <div key={group} className="border-[#2a3044] [&+&]:border-t">
              {byYear && <h3 className="border-b border-[#2a3044] bg-[#191e2d] px-4 py-2.5 text-sm font-semibold text-[#e7eaf3] sm:px-5">{group ? releaseMonthLabel(group) : 'Chưa chốt lịch'}</h3>}
              <ul className="divide-y divide-[#252b3d]" aria-label={byYear && group ? releaseMonthLabel(group) : scopeLabel}>
                {entries.map(game => <ReleaseRow key={game.igdbId} game={game} grouped={byYear} busy={busy} saving={saving === game.igdbId} onVisibilityChange={changeVisibility} />)}
              </ul>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

interface ReleaseRowProps {
  game: ReleaseCandidate;
  grouped: boolean;
  busy: boolean;
  saving: boolean;
  onVisibilityChange: (game: ReleaseCandidate, visibility: 'published' | 'hidden') => Promise<void>;
}

function ReleaseRow({ game, grouped, busy, saving, onVisibilityChange }: ReleaseRowProps) {
  const release = game.release;
  const releaseDay = release?.day;
  const platformNames = [...new Set(game.platformDates.map(date => date.platform))];
  const showDetails = game.summary || game.steamRank !== null || game.suggestedBy || game.steamUrl || game.sourceUrl;
  const GameHeading = grouped ? 'h4' : 'h3';

  return (
    <li className="grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-4 hover:bg-[#171b28] sm:grid-cols-[5rem_3.5rem_minmax(0,1fr)_auto] sm:gap-4 sm:px-5">
      <div className="col-span-2 flex items-baseline gap-2 sm:col-span-1 sm:block sm:border-r sm:border-[#2a3044] sm:py-1 sm:pr-2">
        {releaseDay ? (
          <time dateTime={releaseDay} aria-label={releaseDateLabel(release)} className="flex items-baseline gap-1.5 tabular-nums sm:block">
            <span className="text-lg leading-none font-semibold text-[#f1f3fa] sm:text-2xl">{releaseDay.slice(-2)}</span>
            <span className="text-xs text-[#a5adc2] sm:mt-1.5 sm:block">Thg {Number(releaseDay.slice(5, 7))}/{releaseDay.slice(0, 4)}</span>
          </time>
        ) : (
          <span className="text-sm text-[#c6cde0]">{release ? 'Chưa chốt ngày' : 'Chưa chốt lịch'}</span>
        )}
      </div>
      <div className="grid aspect-[3/4] w-full place-items-center overflow-hidden rounded-md bg-[#202538] text-[#a5adc2]">
        {game.coverUrl ? <img className="h-full w-full object-cover" src={`${getApiBase()}${game.coverUrl}`} alt="" loading="lazy" /> : <Gamepad2 size={21} aria-hidden="true" />}
      </div>
      <div className="min-w-0">
        <GameHeading className="wrap-break-word text-base leading-snug font-semibold text-white">{game.title}</GameHeading>
        {game.publishers.length > 0 && <p className="mt-1 text-sm text-[#c6cde0]">{game.publishers.join(', ')}</p>}
        {platformNames.length > 0 && <p className="mt-1 text-xs text-[#a5adc2]">{platformNames.join(' · ')}</p>}
        {showDetails && (
          <details className="group mt-1 max-w-[68ch]">
            <summary className={`inline-flex min-h-8 cursor-pointer list-none items-center gap-1 rounded text-sm font-medium text-[#b4c7e3] hover:text-white ${focus} [&::-webkit-details-marker]:hidden`}>
              Chi tiết <span className="sr-only">{game.title}</span><ChevronDown size={14} className="group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="space-y-2 pb-1 text-sm text-[#c6cde0]">
              {game.summary && <p className="leading-relaxed">{game.summary}</p>}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {game.steamRank !== null && <a className="font-medium text-sky-300 hover:underline" href={steamWishlistUrl} target="_blank" rel="noreferrer">Steam Wishlist #{game.steamRank}</a>}
                {game.suggestedBy && (game.suggestedBy !== 'steam' || game.steamRank === null) && <span>{suggestionLabels[game.suggestedBy]}</span>}
                {game.steamUrl && <a className="inline-flex items-center gap-1 text-sky-300 hover:underline" href={game.steamUrl} target="_blank" rel="noreferrer">Steam <ExternalLink size={12} aria-hidden="true" /></a>}
                {game.sourceUrl && <a className="inline-flex items-center gap-1 text-sky-300 hover:underline" href={game.sourceUrl} target="_blank" rel="noreferrer">IGDB <ExternalLink size={12} aria-hidden="true" /></a>}
              </div>
            </div>
          </details>
        )}
      </div>
      <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:min-w-44 sm:justify-end">
        <span role={saving ? 'status' : undefined} className={`mr-auto text-xs font-semibold sm:mr-1 ${saving ? 'text-[#c6cde0]' : statusColors[game.visibility]}`}>
          {saving ? 'Đang lưu…' : game.visibility === 'published' ? (release ? 'Đang hiện' : 'Đã duyệt · Chờ lịch') : statusLabels[game.visibility]}
        </span>
        {game.visibility !== 'hidden' && (
          <button type="button" className={button} aria-label={`Ẩn ${game.title}`} disabled={busy} onClick={() => void onVisibilityChange(game, 'hidden')}>Ẩn</button>
        )}
        {game.visibility !== 'published' && release && (
          <button type="button" className={`min-h-10 rounded-lg bg-amber-400 px-3 text-sm font-semibold text-[#181204] hover:enabled:bg-amber-300 disabled:opacity-50 ${focus}`}
            aria-label={game.visibility === 'pending' ? `Duyệt ${game.title}` : `Hiện lại ${game.title}`} disabled={busy} onClick={() => void onVisibilityChange(game, 'published')}>
            {game.visibility === 'pending' ? 'Duyệt' : 'Hiện lại'}
          </button>
        )}
      </div>
    </li>
  );
}
