import React, { useEffect, useMemo, useState } from 'react';
import { Radio, Search, RefreshCw, Gamepad2, Clock, X, Loader2 } from 'lucide-react';
import {
  groupNowPlayingByGame,
  groupRecentPlayingByGame,
  type NowPlayingGameGroup,
  type RecentPlayingGameGroup,
} from '../../../src/shared/community-live.ts';
import { resolveNowPlayingArtwork } from '../../../src/renderer/community/now-playing-media.ts';
import {
  type CommunityNowPlayingSnapshot,
  type NowPlayingWsStatus,
  type TrackerAdminData,
  trackerAdmin,
  qualifyImageUrl,
} from '../api.ts';

interface NowPlayingPanelProps {
  snapshot: CommunityNowPlayingSnapshot;
  wsStatus: NowPlayingWsStatus;
  loading: boolean;
  onRefresh: () => void;
}

function formatStartedDuration(startedAt: string, nowMs: number): string {
  const parsed = Date.parse(startedAt);
  if (!Number.isFinite(parsed)) return 'Đang chơi';
  const diffMin = Math.max(0, Math.floor((nowMs - parsed) / 60_000));
  if (diffMin < 1) return 'Vừa vào game';
  if (diffMin < 60) return `${diffMin} phút trước`;
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  return mins > 0 ? `${hours}g ${mins}p trước` : `${hours} giờ trước`;
}

export const NowPlayingPanel: React.FC<NowPlayingPanelProps> = ({
  snapshot,
  wsStatus,
  loading,
  onRefresh,
}) => {
  const [query, setQuery] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tracker, setTracker] = useState<TrackerAdminData>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (saving) return;
    let current = true;
    trackerAdmin().then(data => {
      if (current) {
        setTracker(data);
        setError('');
      }
    }).catch(() => {
      if (current) setError('Không tải được thông tin file chạy. Hãy thử làm mới.');
    });
    return () => { current = false; };
  }, [snapshot.players, nowMs, saving]);

  async function changeRule(exeName: string, blocked: boolean) {
    const message = blocked
      ? `Ngừng tính giờ cho mọi file tên “${exeName}” trên tất cả máy đã cập nhật? Game khác trùng tên file cũng bị ảnh hưởng. Lịch sử chơi vẫn được giữ.`
      : `Bỏ chặn “${exeName}” trên tất cả máy?`;
    if (!window.confirm(message)) return;
    setSaving(true);
    try {
      setTracker(await trackerAdmin({ exeName, blocked }));
      setError('');
    } catch {
      window.alert('Không lưu được thay đổi. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const groups = useMemo(
    () => groupNowPlayingByGame(snapshot.players),
    [snapshot.players],
  );
  const recentGroups = useMemo(
    () => groupRecentPlayingByGame(snapshot.recentPlayers ?? [], snapshot.players),
    [snapshot.recentPlayers, snapshot.players],
  );

  const filterGroups = <
    T extends { title: string; gameKey: string; players: Array<{ nickname: string; uid: string }> },
  >(
    list: T[],
  ): T[] => {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list
      .map((group) => {
        if (
          group.title.toLowerCase().includes(q) ||
          group.gameKey.toLowerCase().includes(q)
        ) {
          return group;
        }
        const matchedPlayers = group.players.filter(
          (p) =>
            p.nickname.toLowerCase().includes(q) ||
            p.uid.toLowerCase().includes(q),
        );
        return matchedPlayers.length ? { ...group, players: matchedPlayers } : null;
      })
      .filter((g): g is T => g !== null);
  };

  const filteredGroups = useMemo(() => filterGroups(groups), [groups, query]);
  const filteredRecentGroups = useMemo(() => filterGroups(recentGroups), [recentGroups, query]);

  const statusBadge =
    wsStatus === 'live'
      ? {
          cls: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
          dot: 'bg-emerald-400 animate-pulse',
          label: 'WebSocket LIVE',
        }
      : wsStatus === 'reconnecting'
        ? {
            cls: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
            dot: 'bg-amber-400 animate-pulse',
            label: 'Đang kết nối lại...',
          }
        : {
            cls: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
            dot: 'bg-sky-400',
            label: 'Đang kết nối...',
          };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#262b3d] bg-[#121520] p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <Radio className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-white">Đang chơi trực tiếp</h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusBadge.dot}`} />
                {statusBadge.label}
              </span>
              <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                {snapshot.totalPlayers} người · {snapshot.totalGames} game
              </span>
            </div>
            <p className="text-[11px] text-[#8e95a5] mt-0.5">
              Cập nhật tức thì từ Durable Object WebSocket (0 D1 writes) — tự hết hạn sau 25 phút nếu mất kết nối
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8e95a5]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm tên game, nickname hoặc uid..."
              className="w-full rounded-xl border border-[#262b3d] bg-[#161a26] pl-9 pr-8 py-2 text-xs text-white placeholder-[#6f778c] focus:border-emerald-500/60 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8e95a5] hover:text-white"
                aria-label="Xóa tìm kiếm"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => { setNowMs(Date.now()); onRefresh(); }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#262b3d] bg-[#161a26] px-3 py-2 text-xs font-semibold text-[#c6cde0] hover:border-emerald-500/40 hover:text-white disabled:opacity-50"
            title="Đồng bộ lại snapshot từ server"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
      {!!tracker?.blocked.length && (
        <details className="rounded-xl border border-[#262b3d] bg-[#121520] p-3 text-xs text-[#c6cde0]">
          <summary className="cursor-pointer font-semibold">File bị chặn theo dõi ({tracker.blocked.length})</summary>
          <div className="mt-3 flex flex-wrap gap-2">
            {tracker.blocked.map(name => (
              <button key={name} type="button" disabled={saving} onClick={() => changeRule(name, false)}
                className="break-all rounded-lg bg-[#1e2333] px-2 py-1.5 font-mono hover:bg-[#262b3d]">
                {name} <span className="font-sans text-emerald-300">Bỏ chặn</span>
              </button>
            ))}
          </div>
        </details>
      )}
      {filteredGroups.length === 0 && filteredRecentGroups.length === 0 ? (
        <div className="rounded-2xl border border-[#262b3d] bg-[#121520] px-6 py-14 text-center space-y-2">
          <Gamepad2 className="h-8 w-8 text-emerald-400/70 mx-auto" />
          <p className="text-sm font-semibold text-white">
            {query.trim()
              ? `Không tìm thấy game hoặc người chơi khớp "${query.trim()}"`
              : 'Hiện chưa có ai đang chơi game'}
          </p>
          <p className="text-xs text-[#8e95a5] max-w-lg mx-auto">
            Khi người dùng mở game trên GameVault (đã bật tùy chọn chia sẻ trong Cài đặt), tên game và người chơi sẽ tự động xuất hiện ngay tại đây sau ~15 giây.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredGroups.length === 0 && filteredRecentGroups.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-[#262b3d] bg-[#121520] px-3.5 py-2.5 text-xs text-[#9aa4bd]">
              <Clock className="h-3.5 w-3.5 text-sky-400 shrink-0" />
              <span>Hiện chưa có ai đang mở game — đang hiển thị các game chơi trong 24 giờ qua</span>
            </div>
          )}

          {(() => {
            const renderCard = (
              group: NowPlayingGameGroup | RecentPlayingGameGroup,
              mode: 'live' | 'recent',
            ) => {
              const art = resolveNowPlayingArtwork(group, '', (url) => qualifyImageUrl(url));
              return (
                <div
                  key={`${mode}-${group.gameKey}`}
                  className="rounded-2xl border border-[#262b3d] bg-[#121520] overflow-hidden flex flex-col"
                >
                  <div className="relative h-36 w-full overflow-hidden border-b border-[#1e2333] bg-[#0d1018] flex items-end p-3.5">
                    {art.backdropUrl ? (
                      <img
                        src={art.backdropUrl}
                        alt=""
                        aria-hidden="true"
                        className={`absolute inset-0 h-full w-full object-cover ${
                          art.blurBackdrop ? 'blur-md scale-110 opacity-75' : ''
                        }`}
                        loading="lazy"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (
                            art.posterUrl &&
                            img.src !== art.posterUrl &&
                            !img.dataset.posterFallback
                          ) {
                            img.dataset.posterFallback = '1';
                            img.classList.add('blur-md', 'scale-110', 'opacity-75');
                            img.src = art.posterUrl;
                            return;
                          }
                          img.style.display = 'none';
                        }}
                      />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#111521] text-[#3a4258]">
                        <Gamepad2 className="h-9 w-9" />
                      </div>
                    )}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-b from-[#0a0c12]/20 via-[#0c0e16]/55 to-[#121520]/95"
                    />

                    {mode === 'live' ? (
                      <span className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1.5 rounded-full bg-[#0b0e16]/80 backdrop-blur-sm border border-emerald-500/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        {group.players.length} đang chơi
                      </span>
                    ) : (
                      <span className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1.5 rounded-full bg-[#0b0e16]/80 backdrop-blur-sm border border-slate-500/40 px-2.5 py-0.5 text-[11px] font-bold text-slate-200">
                        <Clock className="h-3 w-3 text-sky-400" />
                        {'lastPlayedAt' in group ? formatStartedDuration(group.lastPlayedAt, nowMs) : 'Gần đây'}
                      </span>
                    )}

                    <div className="relative z-10 flex items-end gap-3 w-full min-w-0">
                      {art.cardPosterUrl && (
                        <img
                          src={art.cardPosterUrl}
                          alt={group.title}
                          className="h-20 w-14 rounded-lg object-cover border border-white/20 shadow-lg shrink-0 bg-[#0d1018]"
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <h3
                          className="text-base font-bold text-white line-clamp-2 leading-snug drop-shadow"
                          title={group.title}
                        >
                          {group.title}
                        </h3>
                        <div className="mt-1 text-[11px] font-mono text-[#9ca5bc] truncate">
                          {group.steamId ? `Steam ${group.steamId}` : group.gameKey}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-[#1e2333] p-2">
                    {group.players.map((p) => {
                      const avatar = qualifyImageUrl(p.avatarUrl);
                      const info = mode === 'live' ? tracker?.players.find(row =>
                        row.uid === p.uid && row.gameKey === group.gameKey && row.startedAt === p.startedAt
                      ) : undefined;
                      const exe = info?.exeName;
                      const blocked = exe && tracker?.blocked.includes(exe.toLowerCase());
                      const initials = (p.nickname || '?').trim().slice(0, 2).toUpperCase();
                      const ts =
                        'endedAt' in p && typeof p.endedAt === 'string'
                          ? p.endedAt
                          : p.startedAt;
                      return (
                        <div
                          key={p.uid}
                          className="flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 hover:bg-[#171b29] transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {avatar ? (
                              <img
                                src={avatar}
                                alt={p.nickname}
                                className="h-8 w-8 rounded-full object-cover border border-[#2c334a] shrink-0"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-500/15 border border-sky-500/30 text-[10px] font-bold text-sky-300 shrink-0">
                                {initials}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate">
                                {p.nickname}
                              </div>
                              <div className="text-[10px] font-mono text-[#5f677d] truncate">
                                {p.uid}
                              </div>
                              {mode === 'live' && tracker && (
                                <div className="mt-1 text-[11px] text-[#aeb8d0]">
                                  <div className="truncate font-mono text-sky-300" title={exe || undefined}>
                                    {exe || 'Chưa rõ file chạy'}
                                  </div>
                                  {info?.appVersion && <span>GameVault {info.appVersion}</span>}
                                  {exe && (
                                    <button type="button" disabled={saving} onClick={() => changeRule(exe, !blocked)}
                                      className={`ml-1.5 font-semibold hover:underline ${blocked ? 'text-emerald-300' : 'text-amber-300'}`}>
                                      {blocked ? 'Bỏ chặn' : 'Chặn file'}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>

                          <span className="inline-flex items-center gap-1 rounded-md border border-[#262b3d] bg-[#161a26] px-2 py-0.5 text-[10px] font-medium text-[#b4bdd4] shrink-0">
                            <Clock className={`h-3 w-3 ${mode === 'live' ? 'text-emerald-400' : 'text-sky-400'}`} />
                            {formatStartedDuration(ts, nowMs)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            };

            return (
              <>
                {filteredGroups.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {filteredGroups.map((group) => renderCard(group, 'live'))}
                  </div>
                )}

                {filteredRecentGroups.length > 0 && (
                  <div className="space-y-3">
                    {filteredGroups.length > 0 && (
                      <div className="flex items-center justify-between border-t border-[#262b3d] pt-4">
                        <div className="flex items-center gap-2 text-xs font-bold text-white">
                          <Clock className="h-4 w-4 text-sky-400" />
                          <span>Chơi gần đây (24 giờ qua)</span>
                        </div>
                        <span className="text-[11px] text-[#8e95a5]">
                          {filteredRecentGroups.length} game
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                      {filteredRecentGroups.map((group) => renderCard(group, 'recent'))}
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
};
