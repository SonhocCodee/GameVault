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
} from 'lucide-react';
import { type AdminUserListItem, type NowPlayingPlayer, fetchAdminUsers } from '../api.ts';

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

export const UsersPanel: React.FC<{
  nowPlayingByUid?: Map<string, NowPlayingPlayer>;
}> = ({ nowPlayingByUid }) => {
  const [users, setUsers] = useState<AdminUserListItem[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [onlineCount, setOnlineCount] = useState<number>(0);
  const [onlineOnly, setOnlineOnly] = useState<boolean>(false);
  const [playingOnly, setPlayingOnly] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const visibleUsers = playingOnly
    ? users.filter((u) => Boolean(nowPlayingByUid?.get(u.uid) || u.activeGame))
    : users;
  const livePlayersCount = nowPlayingByUid?.size ?? 0;

  const loadUsers = useCallback(async (qText = query, onlyOnline = onlineOnly) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminUsers({
        query: qText.trim(),
        onlineOnly: onlyOnline,
        limit: 200,
        offset: 0,
      });
      setUsers(res.users || []);
      setTotal(res.total || 0);
      setOnlineCount(Number(res.onlineCount || 0));
    } catch (err: any) {
      setError(err?.message || 'Không tải được danh sách người dùng');
    } finally {
      setLoading(false);
    }
  }, [query, onlineOnly]);

  useEffect(() => {
    void loadUsers('', false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    void loadUsers(query, next);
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
            onClick={() => void loadUsers(query, onlineOnly)}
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

      {/* Users Table */}
      <div className="rounded-2xl border border-[#262b3d] bg-[#121520] overflow-hidden">
        {loading && users.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-[#8e95a5]">
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
            <span>Đang tải danh sách người dùng...</span>
          </div>
        ) : visibleUsers.length === 0 ? (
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
                  <th className="py-3 px-3">Thư viện &amp; Hoạt động</th>
                  <th className="py-3 px-3">Cấu hình PC</th>
                  <th className="py-3 px-4 text-right">Tham gia / Cập nhật</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e2333] text-xs">
                {visibleUsers.map((u) => {
                  const liveGame = nowPlayingByUid?.get(u.uid);
                  const effectiveGameTitle = liveGame?.title || u.activeGame || '';
                  const effectiveOnline = Boolean(u.isOnline || liveGame);
                  const initials = (u.displayName || u.email || '?')
                    .trim()
                    .slice(0, 2)
                    .toUpperCase();
                  const profiles =
                    u.hardwareProfiles && u.hardwareProfiles.length > 0
                      ? u.hardwareProfiles
                      : u.cpu || u.gpu || u.ramGb > 0
                        ? [{ machineKey: 'default', machineName: '', gpu: u.gpu, cpu: u.cpu, ramGb: u.ramGb }]
                        : [];

                  return (
                    <tr key={u.uid} className="hover:bg-[#171b29] transition-colors">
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

                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-[#262b3d] bg-[#181c2b] px-2 py-0.5 text-[11px] text-[#d3d9ea]"
                            title="Số game trong thư viện"
                          >
                            <Gamepad2 className="h-3 w-3 text-emerald-400" />
                            <span>{u.libraryCount} game</span>
                          </span>
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-[#262b3d] bg-[#181c2b] px-2 py-0.5 text-[11px] text-[#d3d9ea]"
                            title="Tổng giờ chơi đã đồng bộ"
                          >
                            <Clock className="h-3 w-3 text-amber-400" />
                            <span>{formatPlaytime(u.totalPlaytimeMinutes)}</span>
                          </span>
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-[#262b3d] bg-[#181c2b] px-2 py-0.5 text-[11px] text-[#d3d9ea]"
                            title="Số bài đánh giá"
                          >
                            <MessageSquare className="h-3 w-3 text-sky-400" />
                            <span>{u.reviewsCount} review</span>
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-3 max-w-[300px]">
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

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="text-[11px] text-[#c6cde0]">
                          {formatDateTime(u.updatedAt)}
                        </div>
                        <div className="text-[10px] text-[#6f778c]">
                          Tạo: {formatDateTime(u.createdAt)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
