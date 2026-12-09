import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Gamepad2,
  HelpCircle,
  Link2,
  Loader2,
  Radio,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import type {
  CommunityMeResponse,
  CommunityRequest,
  DiscordLinkResponse,
  DiscordOAuthStartResponse,
} from "../../shared/community.ts";
import {
  isAllowedDiscordInviteUrl,
  isValidDiscordId,
  normalizeDiscordId,
} from "../../shared/discord.ts";
import type {
  CommunityDiscordChangedDetail,
  DiscordPromptReason,
} from "./discord-prompt.ts";

export interface DiscordLinkModalProps {
  open: boolean;
  reason: DiscordPromptReason;
  discordInviteUrl: string | null;
  discordOAuthEnabled?: boolean;
  initialDiscordId?: string | null;
  pendingActionLabel?: string | null;
  request: CommunityRequest;
  openExternal?: (url: string) => Promise<boolean | void> | void;
  onLinked: (res: DiscordLinkResponse) => Promise<void> | void;
  onSkipAndContinue?: () => Promise<void> | void;
  onClose: () => void;
}

const OAUTH_POLL_INTERVAL_MS = 2500;
const OAUTH_POLL_MAX_MS = 120_000;

function getModalCopy(
  reason: DiscordPromptReason,
  pendingActionLabel?: string | null,
): { badge: string; title: string; subtitle: string } {
  switch (reason) {
    case "post_update":
      return {
        badge: "Cập nhật mới • Discord",
        title: "Liên kết Discord nhanh (1 click)",
        subtitle:
          "Liên kết Discord để nhận @mention khi có bạn bè rủ chơi game online hoặc yêu cầu xem stream. Không bắt buộc — bạn vẫn mời chơi được ngay.",
      };
    case "login":
      return {
        badge: "Kết nối Discord",
        title: "Liên kết Discord & vào nhóm cộng đồng",
        subtitle:
          "Liên kết Discord 1-click để nhận @mention khi bạn bè mời chơi hoặc yêu cầu stream. Không bắt buộc — bạn có thể để sau.",
      };
    case "invite_action":
      return {
        badge: "Liên kết Discord (tùy chọn)",
        title: "Liên kết Discord để nhận @mention",
        subtitle: pendingActionLabel
          ? `Bạn có thể liên kết nhanh trước khi "${pendingActionLabel}" hoặc bấm gửi ngay.`
          : "Liên kết nhanh tài khoản Discord để bạn bè dễ @mention hơn.",
      };
    case "stream_request_action":
      return {
        badge: "Liên kết Discord (tùy chọn)",
        title: "Liên kết Discord để nhận @mention",
        subtitle: pendingActionLabel
          ? `Bạn có thể liên kết nhanh trước khi "${pendingActionLabel}" hoặc bấm gửi ngay.`
          : "Liên kết nhanh tài khoản Discord để bạn bè dễ @mention hơn.",
      };
    case "received_invite":
      return {
        badge: "Bạn có lời mời / yêu cầu mới",
        title: "Liên kết Discord để nhận @mention",
        subtitle:
          "Bạn vừa nhận được lời mời chơi hoặc yêu cầu stream từ cộng đồng. Liên kết nhanh Discord để không bỏ lỡ thông báo trên kênh chung.",
      };
    case "manual":
    default:
      return {
        badge: "Cài đặt Discord",
        title: "Liên kết tài khoản Discord",
        subtitle:
          "Liên kết Discord để bạn bè có thể @mention trực tiếp bạn khi mời chơi hoặc yêu cầu stream trên kênh Discord GameVault.",
      };
  }
}

export const DiscordLinkModal: React.FC<DiscordLinkModalProps> = ({
  open,
  reason,
  discordInviteUrl,
  discordOAuthEnabled = false,
  initialDiscordId,
  pendingActionLabel,
  request,
  openExternal,
  onLinked,
  onSkipAndContinue,
  onClose,
}) => {
  const validInviteUrl = useMemo(
    () => isAllowedDiscordInviteUrl(discordInviteUrl),
    [discordInviteUrl],
  );
  const [discordIdInput, setDiscordIdInput] = useState(
    () => initialDiscordId || "",
  );
  const [manualOpen, setManualOpen] = useState(() => !discordOAuthEnabled);
  const [guideOpen, setGuideOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [oauthStarting, setOauthStarting] = useState(false);
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const [oauthAuthorizeUrl, setOauthAuthorizeUrl] = useState<string | null>(
    null,
  );
  const [oauthChecking, setOauthChecking] = useState(false);
  const [linkedResult, setLinkedResult] = useState<DiscordLinkResponse | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const oauthCompletedRef = useRef(false);
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;

  useEffect(() => {
    if (!open) return;
    setDiscordIdInput(initialDiscordId || "");
    setManualOpen(!discordOAuthEnabled);
    setGuideOpen(false);
    setError(null);
    setSubmitting(false);
    setOauthStarting(false);
    setOauthWaiting(false);
    setOauthAuthorizeUrl(null);
    setOauthChecking(false);
    setLinkedResult(null);
    oauthCompletedRef.current = false;
  }, [open, initialDiscordId, reason, discordOAuthEnabled]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting && !oauthStarting) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, submitting, oauthStarting, onClose]);

  const openUrl = useCallback(
    async (targetUrl: string) => {
      if (openExternal) {
        await openExternal(targetUrl);
      } else if (typeof window !== "undefined") {
        window.open(targetUrl, "_blank", "noopener,noreferrer");
      }
    },
    [openExternal],
  );

  const checkOAuthLinked = useCallback(
    async (showNotLinkedYetError = false): Promise<boolean> => {
      if (oauthCompletedRef.current) return true;
      setOauthChecking(true);
      try {
        const meRes = await request<CommunityMeResponse>("/me");
        const linkedId = normalizeDiscordId(meRes?.discordId);
        if (linkedId && meRes?.discordLinked) {
          if (oauthCompletedRef.current) return true;
          oauthCompletedRef.current = true;
          setOauthWaiting(false);
          const linkedPayload: DiscordLinkResponse = {
            success: true,
            discordId: linkedId,
            discordLinked: true,
            discordLinkedAt: meRes.discordLinkedAt ?? null,
          };
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent<CommunityDiscordChangedDetail>(
                "community-discord-changed",
                {
                  detail: {
                    discordId: linkedId,
                    discordLinked: true,
                    discordLinkedAt: meRes.discordLinkedAt ?? null,
                  },
                },
              ),
            );
          }
          await onLinkedRef.current(linkedPayload);
          if (validInviteUrl) {
            setLinkedResult(linkedPayload);
          } else {
            onClose();
          }
          return true;
        }
        if (showNotLinkedYetError) {
          setError(
            "Chưa thấy xác nhận từ Discord — hãy bấm 'Ủy quyền (Authorize)' trên trình duyệt rồi thử kiểm tra lại.",
          );
        }
        return false;
      } catch {
        if (showNotLinkedYetError) {
          setError("Không kiểm tra được trạng thái liên kết. Vui lòng thử lại.");
        }
        return false;
      } finally {
        setOauthChecking(false);
      }
    },
    [request, validInviteUrl, onClose],
  );

  useEffect(() => {
    if (!open || !oauthWaiting) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - startedAt > OAUTH_POLL_MAX_MS) {
        window.clearInterval(timer);
        setOauthWaiting(false);
        return;
      }
      void checkOAuthLinked(false);
    }, OAUTH_POLL_INTERVAL_MS);

    const onFocus = () => {
      void checkOAuthLinked(false);
    };
    const onMessage = (event: MessageEvent) => {
      if (
        event.data &&
        typeof event.data === "object" &&
        (event.data as { type?: unknown }).type === "gamevault-discord-linked"
      ) {
        void checkOAuthLinked(false);
      }
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("message", onMessage);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("message", onMessage);
    };
  }, [open, oauthWaiting, checkOAuthLinked]);

  if (!open) return null;

  const trimmedInput = discordIdInput.trim();
  const normalizedId = normalizeDiscordId(trimmedInput);
  const hasInput = trimmedInput.length > 0;
  const idValid = isValidDiscordId(trimmedInput);
  const copy = getModalCopy(reason, pendingActionLabel);

  const handleStartOAuth = async () => {
    if (oauthStarting || submitting) return;
    setError(null);
    setOauthStarting(true);
    try {
      const res = await request<DiscordOAuthStartResponse>(
        "/me/discord/oauth/start",
        "POST",
      );
      if (!res?.authorizeUrl) {
        throw new Error("Không tạo được liên kết đăng nhập Discord.");
      }
      setOauthAuthorizeUrl(res.authorizeUrl);
      setOauthWaiting(true);
      await openUrl(res.authorizeUrl);
    } catch (err: unknown) {
      const msg = String((err as Error)?.message || err || "")
        .replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/i, "")
        .trim();
      setError(
        msg ||
          "Không thể mở trang liên kết Discord. Bạn có thể nhập Discord User ID thủ công bên dưới.",
      );
      setManualOpen(true);
    } finally {
      setOauthStarting(false);
    }
  };

  const handleOpenInvite = async () => {
    if (!validInviteUrl) return;
    setError(null);
    try {
      await openUrl(validInviteUrl);
    } catch {
      // Non-fatal
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || oauthStarting) return;
    setError(null);

    if (!normalizedId) {
      setError(
        "Discord User ID phải gồm 17–20 chữ số (không nhập @username hay tên hiển thị).",
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await request<DiscordLinkResponse>("/me/discord", "PUT", {
        discordId: normalizedId,
      });
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent<CommunityDiscordChangedDetail>(
            "community-discord-changed",
            {
              detail: {
                discordId: res.discordId ?? normalizedId,
                discordLinked: Boolean(res.discordLinked ?? true),
                discordLinkedAt: res.discordLinkedAt ?? null,
              },
            },
          ),
        );
      }
      await onLinked(res);
      if (validInviteUrl) {
        setLinkedResult(res);
      } else {
        onClose();
      }
    } catch (err: unknown) {
      const msg = String((err as Error)?.message || err || "")
        .replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/i, "")
        .trim();
      setError(
        msg ||
          "Không thể liên kết Discord lúc này. Vui lòng kiểm tra kết nối và thử lại.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const ReasonIcon =
    reason === "post_update"
      ? Sparkles
      : reason === "received_invite"
        ? BellRing
        : reason === "stream_request_action"
          ? Radio
          : reason === "invite_action"
            ? Gamepad2
            : Link2;

  const modalNode = (
    <div
      className="fixed inset-0 z-[9500] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gv-discord-link-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting && !oauthStarting) {
          onClose();
        }
      }}
    >
      <div className="my-auto w-full max-w-lg overflow-hidden rounded-2xl border border-amd-border bg-amd-dark text-amd-text shadow-2xl shadow-black/70">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-amd-border bg-amd-card px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#5865F2]/40 bg-[#5865F2]/15 text-[#8ea1ff]">
              <ReasonIcon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1 rounded-full border border-[#5865F2]/35 bg-[#5865F2]/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#a5b4fc]">
                {copy.badge}
              </span>
              <h2
                id="gv-discord-link-title"
                className="mt-1.5 text-base font-bold text-white"
              >
                {copy.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting || oauthStarting}
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-amd-muted transition-colors hover:bg-[#202433] hover:text-white disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        {linkedResult ? (
          <div className="space-y-4 p-6">
            <div className="flex items-start gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-bold text-white">
                  Đã liên kết Discord thành công!
                </h3>
                {linkedResult.discordId && (
                  <p className="text-[11px] text-emerald-200">
                    Discord ID:{" "}
                    <code className="font-mono text-white">
                      {linkedResult.discordId}
                    </code>
                  </p>
                )}
                <p className="text-xs leading-relaxed text-[#cbd5e1]">
                  Nếu bạn chưa vào nhóm Discord GameVault, bấm nút bên dưới để
                  vào kênh chung nhận <code>@mention</code> khi có lời mời chơi
                  hoặc yêu cầu stream.
                </p>
              </div>
            </div>

            {validInviteUrl && (
              <button
                type="button"
                onClick={() => void handleOpenInvite()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-4 py-3 text-sm font-bold text-white shadow-lg shadow-[#5865F2]/25 transition hover:bg-[#4752c4]"
              >
                <ExternalLink className="h-4 w-4" />
                <span>Tham gia nhóm Discord GameVault</span>
              </button>
            )}

            <div className="flex items-center justify-end border-t border-amd-border/70 pt-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-amd-red px-5 py-2 text-xs font-bold text-white transition hover:brightness-110"
              >
                Hoàn tất
              </button>
            </div>
          </div>
        ) : (
        <div className="space-y-4 p-6">
          <p className="text-xs leading-relaxed text-[#cbd5e1]">
            {copy.subtitle}
          </p>

          {/* 1-Click Discord OAuth */}
          {discordOAuthEnabled ? (
            <div className="rounded-xl border border-[#5865F2]/35 bg-[#5865F2]/10 p-4 space-y-3">
              {!oauthWaiting ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-white">
                      Liên kết tự động 1 click
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#cbd5e1]">
                      Bấm nút bên cạnh → chọn <strong>Ủy quyền</strong> trên Discord, không cần copy ID.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={oauthStarting || submitting}
                    onClick={() => void handleStartOAuth()}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#5865F2] px-4 py-2.5 text-xs font-bold text-white shadow-lg shadow-[#5865F2]/25 transition hover:bg-[#4752c4] disabled:opacity-60"
                  >
                    {oauthStarting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Đang mở Discord...</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5" />
                        <span>Liên kết bằng Discord (1 click)</span>
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Loader2 className="h-4 w-4 animate-spin text-[#8ea1ff]" />
                    <span>Đang chờ bạn bấm Ủy quyền trên trình duyệt...</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {oauthAuthorizeUrl && (
                      <button
                        type="button"
                        onClick={() => void openUrl(oauthAuthorizeUrl)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-3 py-1.5 text-[11px] font-semibold text-[#e2e8f0] hover:text-white"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Mở lại trang Discord</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={oauthChecking}
                      onClick={() => void checkOAuthLinked(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#5865F2] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#4752c4] disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${oauthChecking ? "animate-spin" : ""}`}
                      />
                      <span>Kiểm tra ngay</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                Liên kết 1-click chưa được bật trên máy chủ — bạn có thể nhập Discord User ID bên dưới hoặc bỏ qua để dùng ngay.
              </span>
            </div>
          )}

          {/* Join Discord Group (simple 1-row button, no checkbox) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amd-border bg-amd-card px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-white">
                Nhóm Discord GameVault
              </div>
              <div className="text-[11px] text-amd-muted">
                {validInviteUrl
                  ? "Vào kênh chung để thấy thông báo mời chơi & @mention."
                  : "Link nhóm Discord chưa được cấu hình — bạn vẫn có thể lưu Discord User ID ngay."}
              </div>
            </div>
            {validInviteUrl && (
              <button
                type="button"
                onClick={() => void handleOpenInvite()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#5865F2]/40 bg-[#5865F2]/15 px-3.5 py-2 text-xs font-bold text-[#a5b4fc] transition hover:bg-[#5865F2]/25 hover:text-white"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Tham gia nhóm Discord</span>
              </button>
            )}
          </div>

          {/* Collapsible Manual Discord ID fallback */}
          <div className="rounded-xl border border-amd-border bg-amd-card">
            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-[#cbd5e1] hover:text-white"
            >
              <span>Hoặc nhập Discord User ID thủ công (nâng cao)</span>
              {manualOpen ? (
                <ChevronUp className="h-4 w-4 text-amd-muted" />
              ) : (
                <ChevronDown className="h-4 w-4 text-amd-muted" />
              )}
            </button>

            {manualOpen && (
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="space-y-3 border-t border-amd-border/70 px-4 py-3"
              >
                <div className="flex gap-2">
                  <input
                    id="gv-discord-user-id"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={24}
                    value={discordIdInput}
                    onChange={(e) => {
                      setDiscordIdInput(e.target.value);
                      setError(null);
                    }}
                    placeholder="Discord User ID (17–20 chữ số)"
                    className={`min-w-0 flex-1 rounded-xl border bg-amd-dark px-3 py-2 font-mono text-xs text-white placeholder-[#6b7280] outline-none transition-colors ${
                      hasInput
                        ? idValid
                          ? "border-emerald-500/60 focus:border-emerald-400"
                          : "border-rose-500/60 focus:border-rose-400"
                        : "border-amd-border focus:border-[#5865F2]"
                    }`}
                  />
                  <button
                    type="submit"
                    disabled={submitting || oauthStarting || !idValid}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amd-red px-4 py-2 text-xs font-bold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submitting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                    <span>{submitting ? "Đang lưu..." : "Lưu ID"}</span>
                  </button>
                </div>

                {hasInput && (
                  <p
                    className={`flex items-center gap-1.5 text-[11px] font-medium ${
                      idValid ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {idValid ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>ID hợp lệ ({normalizedId?.length} chữ số)</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Phải gồm đúng 17–20 chữ số (không nhập @username).
                        </span>
                      </>
                    )}
                  </p>
                )}

                <div>
                  <button
                    type="button"
                    onClick={() => setGuideOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    <span>
                      {guideOpen
                        ? "Ẩn hướng dẫn lấy Discord ID"
                        : "Xem cách lấy Discord User ID (3 bước)"}
                    </span>
                  </button>
                  {guideOpen && (
                    <ol className="mt-2 list-decimal space-y-1 rounded-lg border border-amd-border/80 bg-amd-dark/70 p-2.5 pl-6 text-[11px] leading-relaxed text-amd-muted">
                      <li>
                        Discord → <strong>Cài đặt (⚙️)</strong> →{" "}
                        <strong>Nâng cao (Advanced)</strong> → bật{" "}
                        <strong>Developer Mode</strong>.
                      </li>
                      <li>Chuột phải vào tên/avatar của bạn trong Discord.</li>
                      <li>
                        Chọn <strong>Copy User ID</strong> rồi dán vào ô trên.
                      </li>
                    </ol>
                  )}
                </div>
              </form>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 border-t border-amd-border/70 pt-3">
            <button
              type="button"
              disabled={submitting || oauthStarting}
              onClick={onClose}
              className="rounded-xl border border-amd-border bg-amd-card px-4 py-2 text-xs font-semibold text-[#cbd5e1] transition-colors hover:bg-[#202433] hover:text-white disabled:opacity-50"
            >
              Để sau
            </button>
            {onSkipAndContinue && pendingActionLabel && (
              <button
                type="button"
                disabled={submitting || oauthStarting}
                onClick={() => void onSkipAndContinue()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amd-red px-4 py-2 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Bỏ qua & gửi ngay</span>
              </button>
            )}
          </div>
        </div>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalNode, document.body)
    : modalNode;
};
