import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Flag,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import {
  type AdminCommunityPostDetail,
  type AdminCommunityReport,
  type ModerationReportAction,
  fetchAdminCommunityPostDetail,
  fetchAdminCommunityReports,
  moderateAdminCommunityReport,
  qualifyCommunityImage,
} from '../api.ts';

const PAGE_SIZE = 20;

const CARD = 'rounded-xl border border-[#262b3d] bg-[#121520]';
const BADGE = 'rounded border px-1.5 py-0.5 text-[10px] font-semibold';
const SELECT =
  'rounded-lg border border-[#262b3d] bg-[#161a26] px-2 py-1.5 ' +
  'text-xs text-white outline-none';
const BTN =
  'flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] ' +
  'font-semibold transition disabled:opacity-50';
const BTN_MUTED =
  `${BTN} border-[#333a4d] bg-[#181c2b] text-[#c6cde0] ` +
  'hover:bg-[#22273a]';
const BTN_DANGER =
  `${BTN} border-rose-500/30 bg-rose-500/10 text-rose-300 ` +
  'hover:bg-rose-500/20';
const BTN_CYAN =
  `${BTN} border-sky-500/30 bg-sky-500/10 text-sky-300 ` +
  'hover:bg-sky-500/20';

const TARGET_LABELS: Record<string, string> = {
  post: 'Bài đăng',
  comment: 'Bình luận',
  review: 'Đánh giá',
  performance: 'Hiệu năng',
};

const KIND_LABELS: Record<string, string> = {
  photo: 'Ảnh',
  thought: 'Chia sẻ',
  question: 'Hỏi đáp',
  completed: 'Hoàn thành',
  review: 'Đánh giá',
};

const STATUS_LABELS: Record<string, string> = {
  open: 'Chờ xử lý',
  hide: 'Đã ẩn',
  hidden: 'Đã ẩn',
  dismiss: 'Đã bỏ qua',
  suspend: 'Đã hạn chế',
  deleted: 'Đã xóa',
};

const ACTION_NOTICE: Record<ModerationReportAction, string> = {
  dismiss: 'Đã bỏ qua báo cáo.',
  hide: 'Đã ẩn nội dung bị báo cáo.',
  suspend: 'Đã hạn chế tài khoản tác giả.',
  delete: 'Đã xóa vĩnh viễn nội dung.',
};

function textOr(value: string | null | undefined, fallback = 'Player') {
  return value && value.trim() ? value : fallback;
}

function shortTime(value?: string | null) {
  if (!value) return '';
  return value.slice(0, 16).replace('T', ' ');
}

function shortId(value: string) {
  return value.length > 10 ? `${value.slice(0, 8)}…` : value;
}

export const ModerationPanel: React.FC = () => {
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [reports, setReports] = useState<AdminCommunityReport[]>([]);
  const [reportStatus, setReportStatus] = useState('open');
  const [reportsMore, setReportsMore] = useState(false);
  const [reportsNext, setReportsNext] = useState(0);
  const [reportsLoading, setReportsLoading] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminCommunityPostDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadReports = useCallback(
    async (offset = 0) => {
      setReportsLoading(true);
      setError(null);
      try {
        const res = await fetchAdminCommunityReports({
          status: reportStatus,
          limit: PAGE_SIZE,
          offset,
        });
        setReports((prev) =>
          offset === 0 ? res.items : [...prev, ...res.items],
        );
        setReportsMore(res.hasMore);
        setReportsNext(res.nextOffset);
      } catch (err: any) {
        setError(err?.message || 'Không tải được danh sách báo cáo.');
      } finally {
        setReportsLoading(false);
      }
    },
    [reportStatus],
  );

  useEffect(() => {
    void loadReports(0);
  }, [loadReports]);

  useEffect(() => {
    if (!detailId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDetailId(null);
        setDetail(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [detailId]);

  const openDetail = useCallback(async (id: string) => {
    setDetailId(id);
    setDetailLoading(true);
    setError(null);
    try {
      setDetail(await fetchAdminCommunityPostDetail(id));
    } catch (err: any) {
      setDetail(null);
      setError(err?.message || 'Không tải được chi tiết bài đăng.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const closeDetail = () => {
    setDetailId(null);
    setDetail(null);
  };

  const moderateReport = async (
    report: AdminCommunityReport,
    action: ModerationReportAction,
  ) => {
    if (
      action === 'delete' &&
      !window.confirm('Xóa vĩnh viễn nội dung bị báo cáo?')
    )
      return;
    if (
      action === 'suspend' &&
      !window.confirm('Hạn chế tài khoản tác giả?')
    )
      return;
    setBusy(`${report.id}:${action}`);
    setError(null);
    setNotice(null);
    try {
      await moderateAdminCommunityReport(report.id, action);
      setNotice(ACTION_NOTICE[action]);
      if (detailId === report.targetId) {
        if (action === 'delete') closeDetail();
        else void openDetail(report.targetId);
      }
      await loadReports(0);
    } catch (err: any) {
      setError(err?.message || 'Không xử lý được báo cáo.');
    } finally {
      setBusy(null);
    }
  };

  const reportBusy = (id: string, action: string) =>
    busy === `${id}:${action}`;

  return (
    <section className="space-y-4">
      <div
        className={`${CARD} flex flex-wrap items-center justify-between ` +
          'gap-3 p-3.5'}
      >
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-rose-400" />
          <div>
            <h2 className="text-sm font-bold text-white">
              Kiểm duyệt cộng đồng
            </h2>
            <p className="text-[11px] text-[#8e95a5]">
              Chỉ tải nội dung bị báo cáo. Nội dung bị báo nhiều lần
              hiện 1 thẻ; xử lý 1 lần là xong.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadReports(0)}
          disabled={reportsLoading}
          className={BTN_MUTED}
          title="Làm mới"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${
              reportsLoading ? 'animate-spin' : ''
            }`}
          />
          <span className="hidden sm:inline">Làm mới</span>
        </button>
      </div>

      {(notice || error) && (
        <div
          className={
            'flex items-center justify-between gap-3 rounded-xl border ' +
            'px-4 py-2.5 text-xs ' +
            (error
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300')
          }
        >
          <div className="flex items-center gap-2">
            {error ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{error || notice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setNotice(null);
            }}
            className="hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[#8e95a5]">
          <Flag className="h-4 w-4 text-amber-400" />
          <span>
            <b className="text-white">{reports.length}</b>{' '}
            {reportStatus === 'open' ? 'nội dung bị báo cáo' : 'báo cáo'}
          </span>
        </div>
        <label
          className={
            'flex items-center gap-2 text-[11px] text-[#8e95a5]'
          }
        >
          Trạng thái
          <select
            value={reportStatus}
            onChange={(event) => setReportStatus(event.target.value)}
            className={SELECT}
          >
            <option value="open">Chờ xử lý</option>
            <option value="handled">Đã xử lý</option>
            <option value="all">Tất cả</option>
          </select>
        </label>
      </div>

      {reportsLoading && reports.length === 0 ? (
        <div
          className={`${CARD} flex items-center justify-center gap-2 ` +
            'py-12 text-xs text-[#8e95a5]'}
        >
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          <span>Đang tải báo cáo...</span>
        </div>
      ) : reports.length === 0 ? (
        <div
          className={`${CARD} px-4 py-12 text-center text-xs ` +
            'text-[#8e95a5]'}
        >
          {reportStatus === 'open'
            ? 'Không có báo cáo nào đang chờ xử lý.'
            : 'Không có báo cáo nào trong mục này.'}
        </div>
      ) : (
        <div className="space-y-2">
          {reports.map((report) => {
            const reportCount =
              report.reportCount || report.openReports || 1;
            return (
              <article
                key={report.id}
                className={`${CARD} space-y-2.5 p-3.5`}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`${BADGE} border-amber-500/30 ` +
                      'bg-amber-500/10 text-amber-300'}
                  >
                    {TARGET_LABELS[report.targetType] ||
                      report.targetType}
                  </span>
                  {reportCount > 1 && (
                    <span
                      className={`${BADGE} border-rose-500/30 ` +
                        'bg-rose-500/10 text-rose-300'}
                    >
                      {reportCount} báo cáo
                    </span>
                  )}
                  {report.targetHidden && (
                    <span
                      className={`${BADGE} border-zinc-600 ` +
                        'bg-zinc-700/30 text-zinc-300'}
                    >
                      Nội dung đã ẩn
                    </span>
                  )}
                  <span
                    className="ml-auto font-mono text-[10px] text-[#6f778c]"
                    title={report.id}
                  >
                    #{shortId(report.id)}
                  </span>
                  <span
                    className={`${BADGE} border-[#333a4d] ` +
                      'bg-[#181c2b] text-[#c6cde0]'}
                  >
                    {STATUS_LABELS[report.status] || report.status}
                  </span>
                </div>

                <div className="text-xs">
                  <span className="font-semibold text-amber-300">
                    {reportCount > 1 ? 'Lý do mới nhất: ' : 'Lý do: '}
                  </span>
                  <span className="text-[#e2e8f0]">{report.reason}</span>
                </div>

                {reportCount > 1 && (
                  <p className="text-[10px] text-[#8e95a5]">
                    Xử lý 1 lần sẽ đóng tất cả {reportCount} báo cáo
                    trên nội dung này.
                  </p>
                )}

                <div
                  className="flex flex-wrap items-center gap-2 text-[10px]
                    text-[#8e95a5]"
                >
                  <span>
                    Tác giả:{' '}
                    <b className="text-[#c6cde0]">
                      {textOr(report.targetAuthor, report.targetUid)}
                    </b>
                  </span>
                  <span>•</span>
                  <span>
                    Người báo:{' '}
                    <b className="text-[#c6cde0]">
                      {textOr(report.reporter, 'Ẩn danh')}
                    </b>
                  </span>
                  <span>•</span>
                  <span>{shortTime(report.createdAt)}</span>
                </div>

                <p
                  className="max-h-28 overflow-y-auto whitespace-pre-line
                    rounded-lg border border-[#262b3d] bg-[#0b0d13]
                    p-2.5 text-xs text-[#c6cde0]"
                >
                  {report.targetBody ||
                    'Nội dung đã bị xóa hoặc không còn tồn tại.'}
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    className={BTN_MUTED}
                    disabled={!!busy}
                    onClick={() => void moderateReport(report, 'dismiss')}
                  >
                    {reportBusy(report.id, 'dismiss') && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    Bỏ qua
                  </button>
                  <button
                    type="button"
                    className={BTN_CYAN}
                    disabled={!!busy || report.targetHidden}
                    onClick={() => void moderateReport(report, 'hide')}
                  >
                    {reportBusy(report.id, 'hide') ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5" />
                    )}
                    Ẩn nội dung
                  </button>
                  <button
                    type="button"
                    className={BTN_DANGER}
                    disabled={!!busy}
                    onClick={() => void moderateReport(report, 'delete')}
                  >
                    {reportBusy(report.id, 'delete') ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Xóa vĩnh viễn
                  </button>
                  <button
                    type="button"
                    className={BTN_DANGER}
                    disabled={!!busy}
                    onClick={() => void moderateReport(report, 'suspend')}
                  >
                    {reportBusy(report.id, 'suspend') ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <UserX className="h-3.5 w-3.5" />
                    )}
                    Hạn chế tác giả
                  </button>
                  {report.targetType === 'post' &&
                    report.status !== 'deleted' && (
                      <button
                        type="button"
                        className={BTN_MUTED}
                        onClick={() => void openDetail(report.targetId)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Xem chi tiết
                      </button>
                    )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {reportsMore && (
        <button
          type="button"
          className={`${BTN_MUTED} w-full justify-center py-2`}
          disabled={reportsLoading}
          onClick={() => void loadReports(reportsNext)}
        >
          {reportsLoading && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          )}
          Xem thêm báo cáo
        </button>
      )}

      {detailId && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center
            bg-black/75 p-4 backdrop-blur-sm"
          onClick={closeDetail}
        >
          <div
            className="mt-6 max-h-[85vh] w-full max-w-3xl overflow-y-auto
              rounded-2xl border border-[#262b3d] bg-[#121520] p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Chi tiết bài bị báo cáo
                </h3>
                <p className="mt-0.5 text-[11px] text-[#8e95a5]">
                  Chỉ tải đúng bài này, không tải danh sách cộng đồng.
                </p>
              </div>
              <button
                type="button"
                className={BTN_MUTED}
                onClick={closeDetail}
              >
                <X className="h-3.5 w-3.5" />
                Đóng
              </button>
            </div>

            {detailLoading ? (
              <div
                className="flex h-48 items-center justify-center gap-2
                  text-xs text-[#8e95a5]"
              >
                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                <span>Đang tải chi tiết...</span>
              </div>
            ) : !detail ? (
              <p className="mt-5 text-xs text-[#8e95a5]">
                Không tải được nội dung. Bài có thể đã bị xóa.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`${BADGE} border-sky-500/30 ` +
                      'bg-sky-500/10 text-sky-300'}
                  >
                    {KIND_LABELS[detail.post.kind] || detail.post.kind}
                  </span>
                  {detail.post.hidden && (
                    <span
                      className={`${BADGE} border-zinc-600 ` +
                        'bg-zinc-700/30 text-zinc-300'}
                    >
                      Đã ẩn
                    </span>
                  )}
                  <span
                    className={`${BADGE} border-[#333a4d] ` +
                      'bg-[#181c2b] text-[#c6cde0]'}
                  >
                    {detail.post.likes} tim • {detail.post.comments} bình luận
                  </span>
                </div>

                <div>
                  <h4 className="text-sm font-bold text-white">
                    {textOr(detail.post.title, 'Bài đăng cộng đồng')}
                  </h4>
                  <p className="mt-0.5 text-[11px] text-[#8e95a5]">
                    {textOr(detail.post.nickname)} •{' '}
                    {shortTime(detail.post.createdAt)}
                  </p>
                </div>

                <p className="whitespace-pre-line text-xs text-[#e2e8f0]">
                  {detail.post.body}
                </p>

                {detail.post.images.length > 0 && (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {detail.post.images.map((image) => (
                      <a
                        key={image}
                        href={qualifyCommunityImage(image)}
                        target="_blank"
                        rel="noreferrer"
                        className="block overflow-hidden rounded-lg border
                          border-[#262b3d] bg-[#0b0d13]"
                      >
                        <img
                          src={qualifyCommunityImage(image)}
                          alt=""
                          className="aspect-video w-full object-cover"
                        />
                      </a>
                    ))}
                  </div>
                )}

                <div>
                  <div
                    className="mb-1.5 text-[11px] font-bold uppercase
                      tracking-wider text-[#8e95a5]"
                  >
                    Báo cáo trên bài này ({detail.reports.length})
                  </div>
                  {detail.reports.length === 0 ? (
                    <p className="text-xs text-[#8e95a5]">
                      Chưa có báo cáo nào.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {detail.reports.map((report) => (
                        <li
                          key={report.id}
                          className="rounded-lg border border-[#262b3d]
                            bg-[#161a26] p-2 text-[11px]"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[#e2e8f0]">
                              {report.reason}
                            </span>
                            <span
                              className="ml-auto text-[10px] text-[#8e95a5]"
                            >
                              {STATUS_LABELS[report.status] || report.status}
                            </span>
                          </div>
                          <div className="mt-1 text-[10px] text-[#8e95a5]">
                            {textOr(report.reporter, 'Ẩn danh')} •{' '}
                            {shortTime(report.createdAt)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <div
                    className="mb-1.5 flex items-center gap-1.5 text-[11px]
                      font-bold uppercase tracking-wider text-[#8e95a5]"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Bình luận ({detail.comments.length})
                  </div>
                  {detail.comments.length === 0 ? (
                    <p className="text-xs text-[#8e95a5]">
                      Chưa có bình luận nào.
                    </p>
                  ) : (
                    <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                      {detail.comments.map((comment) => (
                        <li
                          key={comment.id}
                          className="rounded-lg border border-[#262b3d]
                            bg-[#161a26] p-2 text-[11px]"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-[#c6cde0]">
                              {textOr(comment.nickname, comment.uid)}
                            </span>
                            {comment.hidden && (
                              <span
                                className={`${BADGE} border-zinc-600 ` +
                                  'bg-zinc-700/30 text-zinc-300'}
                              >
                                Đã ẩn
                              </span>
                            )}
                            <span
                              className="ml-auto text-[10px] text-[#8e95a5]"
                            >
                              {shortTime(comment.createdAt)}
                            </span>
                          </div>
                          <p
                            className="mt-1 whitespace-pre-line
                              text-[#e2e8f0]"
                          >
                            {comment.body}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
