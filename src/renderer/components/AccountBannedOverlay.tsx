import React, { useState } from 'react';
import { ShieldAlert, Send, RefreshCw, LogOut, CheckCircle2, Clock, XCircle } from 'lucide-react';
import type { AccountBanStatus } from '../../shared/types.js';
import { PUBG_BAN_WARNING_MESSAGE } from '../../shared/banned-games.js';
import { formatUserError } from '../utils/error-messages.ts';

interface AccountBannedOverlayProps {
  status: AccountBanStatus;
  loggedIn: boolean;
  onRefresh: () => Promise<void>;
  onSubmitAppeal: (message: string) => Promise<{ ok: boolean; error?: string }>;
  onLogout: () => void;
}

export const AccountBannedOverlay: React.FC<AccountBannedOverlayProps> = ({
  status,
  loggedIn,
  onRefresh,
  onSubmitAppeal,
  onLogout,
}) => {
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const appeal = status.appeal;
  const hasPendingAppeal = appeal?.status === 'pending';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const trimmed = message.trim();
    if (trimmed.length < 10) {
      setError('Vui lòng nhập lý do ít nhất 10 ký tự.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await onSubmitAppeal(trimmed);
      if (res.ok) {
        setMessage('');
        setSuccess('Đã gửi yêu cầu mở khóa. Vui lòng chờ admin duyệt.');
      } else {
        setError(formatUserError(res.error, 'Không thể gửi yêu cầu mở khóa.'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/95 p-4 backdrop-blur-md"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="account-banned-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-red-500/40 bg-[#12131c] p-6 shadow-2xl shadow-red-950/50">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-red-500/40 bg-red-500/15 text-red-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="account-banned-title" className="text-lg font-bold text-red-300">
              {status.permanent ? 'Tài khoản bị cấm vĩnh viễn' : 'Tài khoản bị cấm'}
            </h2>
            <p className="mt-1.5 text-sm font-semibold leading-relaxed text-white">
              {status.message || PUBG_BAN_WARNING_MESSAGE}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#a6aec4]">
              Hệ thống phát hiện PUBG đang chạy trên máy
              {status.detectedExe ? ` (${status.detectedExe})` : ''}. Tài khoản của bạn đã bị khóa
              trên GameVault và bản Việt hóa Path of Exile 2 sẽ bị gỡ bỏ / thu hồi quyền sử dụng.
            </p>
            {status.poe2Revoked && (
              <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>Đã tự động gỡ bản Việt hóa Path of Exile 2 khỏi máy.</span>
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 border-t border-white/10 pt-4">
          {!loggedIn ? (
            <p className="text-xs text-[#9ca3af]">
              Vui lòng xóa PUBG khỏi máy tính hoặc gỡ cài đặt GameVault để tiếp tục.
            </p>
          ) : status.permanent ? (
            <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-3.5 text-xs text-red-200">
              <div className="flex items-center gap-2 font-semibold text-red-300">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>Vi phạm tái diễn — Cấm vĩnh viễn</span>
              </div>
              <p className="mt-1.5 leading-relaxed text-red-100/90">
                Tài khoản của bạn đã tái phạm chơi PUBG sau khi được mở khóa. Theo quy định,
                tài khoản bị cấm vĩnh viễn và không thể gửi yêu cầu mở khóa.
              </p>
            </div>
          ) : hasPendingAppeal ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-100">
              <div className="flex items-center gap-2 font-semibold text-amber-300">
                <Clock className="h-4 w-4 shrink-0" />
                <span>Yêu cầu mở khóa đang chờ admin duyệt</span>
              </div>
              <p className="mt-1.5 whitespace-pre-wrap text-amber-100/90">{appeal.message}</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              {appeal?.status === 'rejected' && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
                  <div className="flex items-center gap-1.5 font-semibold text-red-300">
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>Yêu cầu trước đó đã bị từ chối</span>
                  </div>
                  {appeal.adminNote && (
                    <p className="mt-1 text-red-100/90">Ghi chú admin: {appeal.adminNote}</p>
                  )}
                </div>
              )}
              <label className="block text-xs font-medium text-[#d1d5db]">
                Gửi yêu cầu mở khóa tài khoản (chỉ áp dụng lần đầu — tái phạm sẽ bị cấm vĩnh viễn):
              </label>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Cam kết đã gỡ PUBG và xin mở lại tài khoản..."
                className="w-full resize-none rounded-xl border border-white/15 bg-[#0b0d14] px-3 py-2 text-xs text-white placeholder-[#6b7280] focus:border-red-400/60 focus:outline-none"
              />
              {error && <p className="text-xs text-red-400">{error}</p>}
              {success && <p className="text-xs text-emerald-400">{success}</p>}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{submitting ? 'Đang gửi...' : 'Gửi yêu cầu mở khóa tài khoản'}</span>
              </button>
            </form>
          )}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2 pt-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#d1d5db] transition hover:bg-white/10 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Kiểm tra lại trạng thái</span>
          </button>
          {loggedIn && (
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-[#d1d5db] transition hover:bg-white/10"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Đăng xuất</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
