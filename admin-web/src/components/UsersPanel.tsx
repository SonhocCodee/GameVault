import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Users,
  Search,
  RefreshCw,
  Loader2,
  Cpu,
  Gamepad2,
  MessageSquare,
  Clock,
  AlertCircle,
  ShieldAlert,
} from 'lucide-react';
import {
  type AdminBanItem,
  type AdminUserListItem,
  type AdminUserSummary,
  type NowPlayingPlayer,
  fetchAdminUsers,
  fetchAdminUserDetail,
  fetchAdminBans,
  unbanAdminUser,
  rejectAdminBanAppeal,
} from '../api.ts';

function formatPlaytime(minutes: number): string {
  if (!minutes || minutes <= 0) return '0m';
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  return hours >= 10 ? `${Math.round(hours)}h` : `${hours.toFixed(1)}h`;
}

function formatDateTime(value?: string): string {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T') + 'Z';
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export type AdminUsersCache = { expires: number; request: ReturnType<typeof fetchAdminUsers> };

export const UsersPanel: React.FC<{
  cache: React.MutableRefObject<AdminUsersCache | null>;
  nowPlayingByUid?: Map<string, NowPlayingPlayer>;
}> = ({ nowPlayingByUid, cache }) => {
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState('');
  const [details, setDetails] = useState<Map<string, AdminUserListItem>>(new Map());
  const detailTicket = useRef(0);
  const toggleDetails = async (uid: string) => {
    const ticket = ++detailTicket.current;
    setError(null);
    if (expanded === uid) return setExpanded('');
    setExpanded(uid);
    if (details.has(uid)) return;
    try {
      const data = await fetchAdminUserDetail(uid);
      if (ticket === detailTicket.current) setDetails(prev => new Map(prev).set(uid, data));
    } catch (err: any) {
      if (ticket !== detailTicket.current) return;
      setExpanded('');
      setError(err?.message || 'Không tải được chi tiết người dùng');
    }
  };
  const [total, setTotal] = useState<number>(0);
  const [onlineCount, setOnlineCount] = useState<number>(0);
  const [onlineOnly, setOnlineOnly] = useState<boolean>(false);
  const [playingOnly, setPlayingOnly] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [bans, setBans] = useState<AdminBanItem[]>([]);
  const [banBusyUid, setBanBusyUid] = useState<string>('');
  const [banNote, setBanNote] = useState<string>('');
  const loadBans = useCallback(async () => {
    try {
      const res = await fetchAdminBans();
      setBans(res.bans || []);
    } catch {}
  }, []);
  useEffect(() => {
    void loadBans();
  }, [loadBans]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sequence = useRef(0);
  const liveIds = playingOnly ? JSON.stringify(Array.from(nowPlayingByUid?.keys() ?? []).sort()) : '';
  const livePlayersCount = nowPlayingByUid?.size ?? 0;

  const loadUsers = useCallback(async (qText: string, onlyOnline: boolean, refresh = false, start = 0) => {
    ++detailTicket.current;
    setExpanded('');
    setDetails(new Map());
    const ticket = ++sequence.current;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    setLoading(true);
    setError(null);
    try {
      const initial = !qText.trim() && !onlyOnline && !liveIds && start === 0;
      const cached = initial && !refresh && cache.current && cache.current.expires > Date.now()
        ? cache.current.request : null;
      const request = cached ?? fetchAdminUsers({
        query: qText.trim(),
        onlineOnly: onlyOnline,
        playingUids: liveIds ? JSON.parse(liveIds) : undefined,
        limit: 20,
        offset: start,
      });
      if (initial && !cached) {
        cache.current = { expires: Date.now() + 60_000, request };
        void request.catch(() => {
          if (cache.current?.request === request) cache.current = null;
        });
      }
      const res = await request;
      if (sequence.current !== ticket) return;
      setOffset(res.offset);
      setUsers(res.users || []);
      setTotal(res.total || 0);
      setOnlineCount(Number(res.onlineCount || 0));
    } catch (err: any) {
      if (sequence.current !== ticket) return;
      setError(err?.message || 'Không tải được danh sách người dùng');
    } finally {
      if (sequence.current === ticket) setLoading(false);
    }
  }, [cache, liveIds]);

  useEffect(() => {
    void loadUsers(query, onlineOnly);
    // Search and online changes already have dedicated event handlers.
    return () => {
      ++sequence.current;
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [loadUsers]);

  const handleSearchChange = (val: string) => {
    setQuery(val);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void loadUsers(val, onlineOnly);
    }, 300);
  };

  const handleCheckOnline = () => {
    const next = !onlineOnly;
    setOnlineOnly(next);
    void loadUsers(query, next, true);
  };

  return (
    <div className="space-y-4">
      {/* Header & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-[#262b3d] bg-[#121520] p-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400">
            <Users className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-white">Người dùng đã đăng ký</h2>
              <span className="rounded-full bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-[11px] font-bold text-sky-300">
                {total}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {onlineCount} đang online
              </span>
            </div>
            <p className="text-[11px] text-[#8e95a5]">
              Sắp xếp theo trạng thái mở app &amp; hoạt động gần nhất trên Cloudflare D1
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPlayingOnly((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
              playingOnly
                ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                : 'border-[#262b3d] bg-[#161a26] text-[#c6cde0] hover:border-emerald-500/40 hover:text-emerald-300'
            }`}
            title="Lọc người dùng đang chơi game theo thời gian thực"
          >
            <Gamepad2 className="h-3.5 w-3.5 text-emerald-400" />
            <span>Đang chơi{livePlayersCount > 0 ? ` (${livePlayersCount})` : ''}</span>
          </button>
          <button
            type="button"
            onClick={handleCheckOnline}
            disabled={loading}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
              onlineOnly
                ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                : 'border-[#262b3d] bg-[#161a26] text-[#c6cde0] hover:border-emerald-500/40 hover:text-emerald-300'
            }`}
            title="Bấm để kiểm tra và lọc những người dùng đang mở app"
          >
            <span className={`h-2 w-2 rounded-full ${onlineOnly ? 'bg-emerald-400 animate-pulse' : 'bg-emerald-400/70'}`} />
            <span>{onlineOnly ? 'Đang lọc: Online' : 'Kiểm tra Online'}</span>
          </button>
          <div className="relative flex-1 sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8e95a5]" />
            <input
              type="text"
              value={query}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Tìm tên, email hoặc uid..."
              className="w-full rounded-xl border border-[#262b3d] bg-[#161a26] pl-9 pr-3 py-2 text-xs text-white placeholder-[#6f778c] focus:border-sky-500/60 focus:outline-none"
            />
          </div>
          <button
            onClick={() => void loadUsers(query, onlineOnly, true, offset)}
            disabled={loading}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#262b3d] bg-[#161a26] text-[#8e95a5] hover:text-white disabled:opacity-50"
            title="Kiểm tra lại / Làm mới"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Banned Accounts & Unban Appeals */}
      {bans.length > 0 && (
        <div className="rounded-2xl border border-red-500/30 bg-[#17121a] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-red-400" />
              <h3 className="text-xs font-bold text-red-200">
                Tài khoản bị cấm / Yêu cầu mở khóa ({bans.filter((b) => b.active).length} đang cấm)
              </h3>
            </div>
            <input
              type="text"
              value={banNote}
              onChange={(e) => setBanNote(e.target.value)}
              placeholder="Ghi chú admin (tùy chọn)..."
              className="w-56 rounded-lg border border-red-500/30 bg-[#100d13] px-2.5 py-1 text-[11px] text-white placeholder-[#7f7488] focus:outline-none"
            />
          </div>
          <div className="space-y-2">
            {bans.map((b) => (
              <div
                key={b.uid}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#12101a] px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-white">
                      {b.displayName || b.email || b.uid}
                    </span>
                    <span className="text-[11px] text-[#8e95a5]">{b.email || b.uid}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        b.permanent
                          ? 'bg-red-700/30 text-red-200 border border-red-400/60'
                          : b.active
                          ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      }`}
                    >
                      {b.permanent ? 'CẤM VĨNH VIỄN (Tái phạm)' : b.active ? 'ĐANG CẤM' : 'ĐÃ MỞ KHÓA'}
                    </span>
                    <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-[#c6cde0]">
                      Vi phạm lần {b.offenseCount || 1}
                    </span>
                    {b.detectedExe && (
                      <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-amber-300">
                        {b.detectedExe}
                      </span>
                    )}
                  </div>
                  {b.appealMessage && (
                    <p className="text-[11px] text-[#d5cee0]">
                      Yêu cầu ({b.appealStatus}): {b.appealMessage}
                    </p>
                  )}
                </div>
                {b.active && !b.permanent ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={banBusyUid === b.uid}
                      onClick={async () => {
                        setBanBusyUid(b.uid);
                        try {
                          await unbanAdminUser(b.uid, banNote.trim() || undefined);
                          setBanNote('');
                          await loadBans();
                        } finally {
                          setBanBusyUid('');
                        }
                      }}
                      className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      Mở khóa
                    </button>
                    {b.appealStatus === 'pending' && (
                      <button
                        type="button"
                        disabled={banBusyUid === b.uid}
                        onClick={async () => {
                          setBanBusyUid(b.uid);
                          try {
                            await rejectAdminBanAppeal(b.uid, banNote.trim() || undefined);
                            setBanNote('');
                            await loadBans();
                          } finally {
                            setBanBusyUid('');
                          }
                        }}
                        className="rounded-lg border border-red-500/40 bg-red-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-red-200 hover:bg-red-500/25 disabled:opacity-50"
                      >
                        Từ chối
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Users Table */}
      <div className="rounded-2xl border border-[#262b3d] bg-[#121520] overflow-hidden">
        {loading && users.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-[#8e95a5]">
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
            <span>Đang tải danh sách người dùng...</span>
          </div>
        ) : users.length === 0 ? (
          <div className="py-14 text-center text-xs text-[#8e95a5]">
            {playingOnly
              ? 'Hiện không có người dùng nào trong danh sách đang chơi game.'
              : 'Không tìm thấy người dùng nào.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#262b3d] bg-[#161a26] text-[11px] font-semibold text-[#8e95a5]">
                  <th className="py-3 px-4">Người dùng</th>
                  <th className="py-3 px-3">Hoạt động gần nhất</th>
                  <th className="py-3 px-4 text-right">Tham gia / Cập nhật</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2333] text-xs">
                {users.map((u) => {
                  const liveGame = nowPlayingByUid?.get(u.uid);
                  const effectiveGameTitle = liveGame?.title || u.activeGame || '';
                  const effectiveOnline = Boolean(u.isOnline || liveGame);
                  const initials = (u.displayName || u.email || '?')
                    .trim()
                    .slice(0, 2)
                    .toUpperCase();
                  const detail = details.get(u.uid);
                  const profiles = detail?.hardwareProfiles ?? [];
                  const open = expanded === u.uid;

                  return (
                    <React.Fragment key={u.uid}>
                    <tr className="hover:bg-[#171b29] transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3 min-w-[220px]">
                          {u.photoUrl ? (
                            <img
                              src={u.photoUrl}
                              alt={u.displayName}
                              className="h-9 w-9 rounded-full object-cover border border-[#2c334a] shrink-0"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-500/15 border border-sky-500/30 text-[11px] font-bold text-sky-300 shrink-0">
                              {initials}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-white truncate">
                                {u.displayName || 'Chưa đặt tên'}
                              </span>
                              {effectiveOnline && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-px text-[10px] font-semibold text-emerald-300 shrink-0"
                                  title={u.activeMachine ? `Đang mở app trên ${u.activeMachine}` : 'Đang mở app'}
                                >
                                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                  Online{u.activeMachine ? ` • ${u.activeMachine}` : ''}
                                </span>
                              )}
                            </div>
                            {effectiveGameTitle && (
                              <div className="mt-0.5">
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 max-w-full truncate">
                                  <Gamepad2 className="h-3 w-3 shrink-0" />
                                  <span className="truncate">Đang chơi: {effectiveGameTitle}</span>
                                </span>
                              </div>
                            )}
                            <div className="text-[11px] text-[#9aa3ba] truncate">
                              {u.email || '—'}
                            </div>
                            <div className="text-[10px] text-[#5f677d] font-mono truncate">
                              {u.uid}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 text-[#b4bdd4]">
                        {u.lastActiveAt ? formatDateTime(u.lastActiveAt) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div>{formatDateTime(u.updatedAt)}</div>
                        <div className="text-[11px] text-[#9aa3ba]">Tham gia {formatDateTime(u.createdAt)}</div>
                        <button type="button" aria-expanded={open} disabled={loading}
                          className="mt-1 rounded-md border border-[#363d53] px-3 py-1 text-sky-300 hover:bg-[#202436]"
                          onClick={() => void toggleDetails(u.uid)}>
                          {open ? 'Thu gọn' : 'Chi tiết'}
                        </button>
                      </td>
                    </tr>
                    {open && <tr className="bg-[#161a26]">
                      {!detail ? <td colSpan={3} className="p-4" role="status">Đang tải chi tiết…</td> : <>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-[#262b3d] bg-[#181c2b] px-2 py-0.5 text-[11px] text-[#d3d9ea]"
                            title="Số game trong thư viện"
                          >
                            <Gamepad2 className="h-3 w-3 text-emerald-400" />
                            <span>{detail.libraryCount} game</span>
                          </span>
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-[#262b3d] bg-[#181c2b] px-2 py-0.5 text-[11px] text-[#d3d9ea]"
                            title="Tổng giờ chơi đã đồng bộ"
                          >
                            <Clock className="h-3 w-3 text-amber-400" />
                            <span>{formatPlaytime(detail.totalPlaytimeMinutes)}</span>
                          </span>
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-[#262b3d] bg-[#181c2b] px-2 py-0.5 text-[11px] text-[#d3d9ea]"
                            title="Số bài đánh giá"
                          >
                            <MessageSquare className="h-3 w-3 text-sky-400" />
                            <span>{detail.reviewsCount} review</span>
                          </span>
                        </div>
                      </td>

                      <td colSpan={2} className="py-3 px-3 max-w-[300px]">
                        {profiles.length > 0 ? (
                          <div className="space-y-1.5">
                            {profiles.map((hw, idx) => {
                              const parts = [
                                hw.cpu,
                                hw.gpu,
                                hw.ramGb > 0 ? `${hw.ramGb}GB RAM` : '',
                              ].filter(Boolean);
                              return (
                                <div
                                  key={hw.machineKey || idx}
                                  className="flex items-start gap-1.5 text-[11px] text-[#b4bdd4]"
                                  title={hw.lastSeenAt ? `Cập nhật: ${formatDateTime(hw.lastSeenAt)}` : undefined}
                                >
                                  <Cpu className="h-3.5 w-3.5 text-[#7c859e] shrink-0 mt-0.5" />
                                  <div className="min-w-0">
                                    {(hw.machineName || profiles.length > 1) && (
                                      <div className="flex items-center gap-1.5 mb-0.5">
                                        {hw.machineName && (
                                          <span className="text-[10px] font-semibold text-sky-300/90 truncate">
                                            {hw.machineName}
                                          </span>
                                        )}
                                        {idx === 0 && profiles.length > 1 && (
                                          <span className="rounded bg-emerald-500/15 px-1 py-px text-[9px] font-semibold text-emerald-300">
                                            Gần nhất
                                          </span>
                                        )}
                                      </div>
                                    )}
                                    <span className="line-clamp-2">{parts.join(' • ') || 'Không rõ'}</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#5f677d]">Chưa đồng bộ</span>
                        )}
                      </td>

                      </>}
                    </tr>}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {(total > 20 || offset > 0) && (
          <div className="flex items-center justify-end gap-4 border-t border-[#262b3d] p-3 text-xs">
            <span>{offset + 1}–{offset + users.length} / {total}</span>
            <button disabled={loading || !offset} className="text-sky-300 disabled:opacity-40"
              onClick={() => void loadUsers(query, onlineOnly, false, offset - 20)}>Trang trước</button>
            <button disabled={loading || offset + users.length >= total} className="text-sky-300 disabled:opacity-40"
              onClick={() => void loadUsers(query, onlineOnly, false, offset + 20)}>Trang sau</button>
          </div>
        )}
      </div>
    </div>
  );
};
