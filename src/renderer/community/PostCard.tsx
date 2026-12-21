import React, { useEffect, useMemo, useState } from "react";
import { ShopBanner, ShopName } from "./ShopVisuals.tsx";
import { shopItem } from "../../shared/shop.ts";
import { useProfileHover } from "./ProfileHover.tsx";
import {
  Bookmark,
  Crown,
  Eye,
  EyeOff,
  Flag,
  Heart,
  MessageCircle,
  Pencil,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type {
  CommunityAdapter,
  CommunityComment,
  CommunityPost,
  Page,
  PublicGame,
  PublicProfile,
} from "../../shared/community.ts";
import {
  communityError,
  formatCommunityDate,
  formatRelativeTime,
  minutesLabel,
  qualifyCommunityUrl,
} from "./client.ts";
import {
  Avatar,
  ConfirmModal,
  formatScore,
  ImageLightbox,
  KindBadge,
  ReportModal,
  scoreTierClass,
} from "./CommunityWidgets.tsx";
import {
  applyLiveCommentCreatedToPage,
  applyLiveCommentDeletedFromPage,
  mergeCommentPages,
} from "./live-feed.ts";
import { useLivePostBus } from "./live-post-context.ts";
import {
  CommentBody,
  CommentSelectedStickers,
  CommentStickerPicker,
  CommentStickerToggle,
  composeCommentPayload,
  useCommentStickerPacks,
  type SelectedCommentSticker,
} from "./CommentStickerContent.tsx";
import type { CommentSticker } from "../../shared/comment-stickers.ts";

export function PostCard({
  post,
  api,
  me,
  onChanged,
  onGame,
  onProfile,
  onToast,
  expanded = false,
  hideSave = false,
  webReadOnly = false,
}: {
  post: CommunityPost;
  api: CommunityAdapter;
  me: PublicProfile | null;
  onChanged: () => void;
  onGame: (game: PublicGame) => void;
  onProfile: (uid: string) => void;
  onToast?: (msg: string) => void;
  expanded?: boolean;
  hideSave?: boolean;
  webReadOnly?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(expanded);
  const postLook = import.meta.env.DEV && me?.uid && post.uid === me.uid ? me.shopLook : post.shopLook;
  const authorHover = useProfileHover({
    nickname: post.nickname,
    avatarUrl: post.avatarUrl,
    shopLook: postLook,
  });
  const stickerPacks = useCommentStickerPacks(api);
  const livePostBus = useLivePostBus();
  const [comments, setComments] = useState<Page<CommunityComment>>({
    items: [],
    hasMore: false,
    nextOffset: 0,
  });
  const [text, setText] = useState("");
  const [selectedStickers, setSelectedStickers] = useState<
    SelectedCommentSticker[]
  >([]);
  const [stickerPickerOpen, setStickerPickerOpen] = useState(false);
  const [stickerLimitError, setStickerLimitError] = useState("");
  const [replyTarget, setReplyTarget] = useState<{
    id: string;
    rootId: string;
    nickname: string;
  } | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyStickers, setReplyStickers] = useState<SelectedCommentSticker[]>(
    [],
  );
  const [replyStickerOpen, setReplyStickerOpen] = useState(false);
  const [replyStickerLimitError, setReplyStickerLimitError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.body);
  const [draftSpoiler, setDraftSpoiler] = useState(post.spoiler);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    type: "post" | "comment";
    id: string;
  } | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const validImages = post.images
    .map((url, index) => ({
      url,
      index,
      src: qualifyCommunityUrl(api.publicBase, url),
    }))
    .filter(
      (item): item is { url: string; index: number; src: string } =>
        Boolean(item.src),
    );
  const lightboxImages = validImages.map((item) => item.src);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      if (!me) {
        await api.signIn();
        return;
      }
      await work();
    } catch (e) {
      setError(communityError(e));
    } finally {
      setBusy(false);
    }
  };

  const loadComments = async (more = false) => {
    try {
      const next = await api.request<Page<CommunityComment>>(
        `/posts/${post.id}/comments?offset=${more ? comments.nextOffset : 0}`,
      );
      setComments((prev) =>
        more
          ? {
              ...next,
              items: mergeCommentPages(prev.items, next.items),
            }
          : next,
      );
    } catch (e) {
      setError(communityError(e));
    }
  };

  useEffect(() => {
    if (commentsOpen) void loadComments();
  }, [commentsOpen, post.id]);

  useEffect(() => {
    if (!commentsOpen || !livePostBus) return;
    const unsubscribeEvents = livePostBus.subscribe(post.id, (event) => {
      if (event.type === "comment-created") {
        setComments((prev) =>
          applyLiveCommentCreatedToPage(prev, event.comment),
        );
      } else if (event.type === "comment-deleted") {
        setComments((prev) =>
          applyLiveCommentDeletedFromPage(prev, event.commentId),
        );
        setReplyTarget((current) =>
          current &&
          (current.id === event.commentId || current.rootId === event.commentId)
            ? null
            : current,
        );
      }
    });
    const unsubscribeReconnect = livePostBus.subscribeReconnect(() => {
      void loadComments();
    });
    return () => {
      unsubscribeEvents();
      unsubscribeReconnect();
    };
  }, [commentsOpen, livePostBus, post.id]);

  useEffect(() => {
    setRevealed(false);
    setLightboxIndex(null);
  }, [post.id, post.spoiler]);

  const coverUrl = post.coverUrl
    ? qualifyCommunityUrl(api.publicBase, post.coverUrl)
    : "";

  const commentThreads = useMemo(() => {
    const byId = new Set(comments.items.map((c) => c.id));
    const repliesByParent = new Map<string, CommunityComment[]>();
    const roots: CommunityComment[] = [];
    for (const item of comments.items) {
      if (item.parentId && byId.has(item.parentId)) {
        const list = repliesByParent.get(item.parentId) ?? [];
        list.push(item);
        repliesByParent.set(item.parentId, list);
      } else {
        roots.push(item);
      }
    }
    return { roots, repliesByParent };
  }, [comments.items]);

  const startReply = (comment: CommunityComment, rootId: string) => {
    if (!me) {
      void api.signIn().catch((e) => setError(communityError(e)));
      return;
    }
    setReplyTarget({ id: comment.id, rootId, nickname: comment.nickname });
    setReplyText(comment.id !== rootId ? `@${comment.nickname} ` : "");
    setReplyStickers([]);
    setReplyStickerOpen(false);
    setReplyStickerLimitError("");
    setStickerPickerOpen(false);
  };

  const deleteComment = (commentId: string) =>
    void run(async () => {
      const res = await api.request<{
        deletedCount?: number;
        commentsCount?: number;
      }>(`/comments/${commentId}`, "DELETE");
      if (replyTarget?.id === commentId || replyTarget?.rootId === commentId) {
        setReplyTarget(null);
      }
      if (typeof res?.commentsCount === "number" && livePostBus) {
        livePostBus.emit({
          type: "comment-deleted",
          postId: post.id,
          commentId,
          deletedCount: res.deletedCount,
          commentsCount: res.commentsCount,
        });
      } else {
        await loadComments();
        onChanged();
      }
    });

  const reportComment = (commentId: string) =>
    me
      ? setReportTarget({ type: "comment", id: commentId })
      : void api.signIn().catch((e) => setError(communityError(e)));

  const authorBanner = shopItem(postLook?.banner, "banner");
  const cardClass = authorBanner
    ? "gv-post-card gv-post-card-has-banner"
    : "gv-post-card";
  return (
    <article className={cardClass}>
      {authorBanner && (
        <div className="gv-post-banner-glow" aria-hidden="true">
          <ShopBanner item={authorBanner} />
        </div>
      )}
      <header className="gv-post-header">
        <div className="gv-post-author">
          <button
            type="button"
            className="gv-post-avatar-btn"
            aria-label={`Mở hồ sơ ${post.nickname}`}
            {...authorHover.trigger}
            onClick={(event) => {
              authorHover.trigger.onClick?.(event);
              onProfile(post.uid);
            }}
          >
            <Avatar
              name={post.nickname}
              url={post.avatarUrl}
              look={postLook}
              size={38}
            />
          </button>
          {authorHover.preview}
          <div className="gv-post-identity">
            <div className="gv-post-identity-row">
              <button
                className="gv-link"
                style={{ padding: 0, fontWeight: 700, color: "var(--gv-text)" }}
                {...authorHover.trigger}
                onClick={(event) => {
                  authorHover.trigger.onClick?.(event);
                  onProfile(post.uid);
                }}
              >
                <ShopName itemId={postLook?.name}>{post.nickname}</ShopName>
              </button>
              {post.gameKey && post.title && (
                <button
                  type="button"
                  className="gv-game-chip gv-post-game"
                  onClick={() => onGame(post)}
                  title={post.title}
                >
                  {coverUrl && <img src={coverUrl} alt="" loading="lazy" />}
                  <span>{post.title}</span>
                </button>
              )}
              <KindBadge kind={post.kind} />
              {post.kind === "review" && post.reviewScore != null && (
                <span className={`gv-score-pill ${scoreTierClass(post.reviewScore)}`}>
                  <Star size={12} />
                  {formatScore(post.reviewScore)}/10
                </span>
              )}
              {post.reviewDropped && (
                <span className="gv-pill gv-pill-accent">Đã bỏ game</span>
              )}
            </div>
            <div className="gv-muted" style={{ fontSize: 12 }} title={formatCommunityDate(post.createdAt)}>
              {formatRelativeTime(post.createdAt)}
              {post.playtimeMinutes != null && post.playtimeMinutes >= 0
                ? ` · Tổng thời gian chơi: ${minutesLabel(post.playtimeMinutes)}`
                : ""}
              {post.edited ? " · Đã chỉnh sửa" : ""}
            </div>
          </div>
        </div>
      </header>

      {post.spoiler && !revealed && !editing ? (
        <div className={`gv-spoiler-box${post.images.length ? " gv-spoiler-preview" : ""}`}>
          {post.images.length > 0 && (
            <div className="gv-spoiler-media" aria-hidden="true">
              {post.images.map((url) => {
                const src = qualifyCommunityUrl(api.publicBase, url);
                return src ? <img key={url} src={src} alt="" loading="lazy" draggable={false} /> : null;
              })}
            </div>
          )}
          <div className="gv-spoiler-warning">
            <EyeOff size={24} aria-hidden="true" />
            <strong>Cảnh báo spoiler</strong>
            <span>Bài viết tiết lộ nội dung game. Chỉ mở khi bạn sẵn sàng xem.</span>
            <button type="button" onClick={() => setRevealed(true)}>
              <Eye size={14} />
              Hiện nội dung{post.images.length ? " và ảnh" : ""}
            </button>
          </div>
        </div>
      ) : (
        <>
          {editing ? (
            <form
              className="gv-stack"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await api.request(`/posts/${post.id}`, "PUT", {
                    body: draft,
                    spoiler: draftSpoiler,
                  });
                  setEditing(false);
                  onChanged();
                  onToast?.("Đã cập nhật bài viết.");
                });
              }}
            >
              <textarea
                rows={4}
                maxLength={4000}
                required
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="gv-top">
                <label className="gv-check">
                  <input
                    type="checkbox"
                    checked={draftSpoiler}
                    onChange={(e) => setDraftSpoiler(e.target.checked)}
                  />
                  Có spoiler
                </label>
                <div className="gv-actions">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setDraft(post.body);
                    }}
                  >
                    Hủy
                  </button>
                  <button className="gv-primary" disabled={busy || !draft.trim()}>
                    Lưu thay đổi
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <p className="gv-post-body">{post.body}</p>
          )}

          {validImages.length > 0 && (
            <div className="gv-images" data-count={validImages.length}>
              {validImages.map(({ url, index, src }, idx) => (
                <button
                  key={url}
                  type="button"
                  className="gv-img-btn"
                  onClick={() => setLightboxIndex(idx)}
                >
                  <img
                    src={src}
                    loading="lazy"
                    alt={
                      post.title
                        ? `${post.title} — ảnh ${index + 1} của ${post.nickname}`
                        : `Ảnh ${index + 1} của ${post.nickname}`
                    }
                  />
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {error && (
        <p role="alert" className="gv-error">
          {error}
        </p>
      )}

      <footer className="gv-post-footer">
        <div className="gv-actions">
          <button
            type="button"
            disabled={busy}
            aria-pressed={post.liked}
            aria-label={post.liked ? "Bỏ tim" : "Thả tim"}
            onClick={() =>
              void run(async () => {
                const res = await api.request<{
                  likes?: number;
                  liked?: boolean;
                }>(
                  `/posts/${post.id}/like`,
                  post.liked ? "DELETE" : "PUT",
                );
                if (typeof res?.likes === "number" && livePostBus && me?.uid) {
                  livePostBus.emit({
                    type: "post-like",
                    postId: post.id,
                    likes: res.likes,
                    actorUid: me.uid,
                    liked: res.liked ?? !post.liked,
                  });
                } else {
                  onChanged();
                }
              })
            }
          >
            <Heart size={15} />
            {post.likes}
          </button>

          <button
            type="button"
            aria-expanded={commentsOpen}
            onClick={() => setCommentsOpen(!commentsOpen)}
          >
            <MessageCircle size={15} />
            {post.comments} bình luận
          </button>

          {!hideSave && !webReadOnly && (
            <button
              type="button"
              disabled={busy}
              aria-pressed={post.saved}
              onClick={() =>
                void run(async () => {
                  await api.request(
                    `/posts/${post.id}/save`,
                    post.saved ? "DELETE" : "PUT",
                  );
                  onChanged();
                })
              }
            >
              <Bookmark size={15} />
              {post.saved ? "Đã lưu" : "Lưu"}
            </button>
          )}
        </div>

        <div className="gv-actions">
          {me?.uid === post.uid ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  post.kind === "review" ? onGame(post) : setEditing(!editing)
                }
              >
                <Pencil size={14} />
                Sửa
              </button>
              <button
                type="button"
                className="gv-btn-danger"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={14} />
                Xóa
              </button>
            </>
          ) : (
            <button
              type="button"
              className="gv-icon-btn"
              title="Báo cáo bài viết"
              onClick={() =>
                me
                  ? setReportTarget({ type: "post", id: post.id })
                  : void api.signIn().catch((e) => setError(communityError(e)))
              }
            >
              <Flag size={14} />
            </button>
          )}
        </div>
      </footer>

      {commentsOpen && (
        <section className="gv-comments" aria-label="Bình luận">
          {comments.items.length === 0 ? (
            <p className="gv-muted">Chưa có bình luận nào. Hãy là người đầu tiên!</p>
          ) : (
            <div className="gv-comment-list">
              {commentThreads.roots.map((c) => {
                const replies = commentThreads.repliesByParent.get(c.id) ?? [];
                const isReplyingHere = replyTarget?.rootId === c.id;
                const hasRepliesOrComposer = replies.length > 0 || isReplyingHere;
                return (
                  <div className="gv-comment-thread" key={c.id}>
                    <CommentNode
                      comment={c}
                      api={api}
                      me={me}
                      busy={busy}
                      hasThreadBelow={hasRepliesOrComposer}
                      stickerPacks={stickerPacks}
                      onProfile={onProfile}
                      onReply={(target) => startReply(target, c.id)}
                      onDelete={deleteComment}
                      onReport={reportComment}
                    />
                    {hasRepliesOrComposer && (
                      <div className="gv-comment-replies">
                        {replies.map((reply, idx) => {
                          const isLast =
                            idx === replies.length - 1 && !isReplyingHere;
                          return (
                            <div
                              key={reply.id}
                              className={`gv-comment-reply-branch${isLast ? " is-last" : ""}`}
                            >
                              <CommentNode
                                comment={reply}
                                api={api}
                                me={me}
                                busy={busy}
                                isReply
                                stickerPacks={stickerPacks}
                                onProfile={onProfile}
                                onReply={(target) => startReply(target, c.id)}
                                onDelete={deleteComment}
                                onReport={reportComment}
                              />
                            </div>
                          );
                        })}
                        {isReplyingHere && replyTarget && (
                          <div className="gv-comment-reply-branch is-last is-composer">
                            <div className="gv-comment-reply-composer-wrap">
                              <div className="gv-comment-replying-bar">
                                <span>
                                  Đang trả lời <strong>{replyTarget.nickname}</strong>
                                </span>
                                <button
                                  type="button"
                                  className="gv-link gv-comment-reply-cancel"
                                  onClick={() => {
                                    setReplyTarget(null);
                                    setReplyText("");
                                    setReplyStickers([]);
                                    setReplyStickerOpen(false);
                                    setReplyStickerLimitError("");
                                  }}
                                >
                                  <X size={13} />
                                  Hủy
                                </button>
                              </div>
                              <CommentComposer
                                api={api}
                                stickerPacks={stickerPacks}
                                text={replyText}
                                setText={setReplyText}
                                selectedStickers={replyStickers}
                                setSelectedStickers={setReplyStickers}
                                stickerPickerOpen={replyStickerOpen}
                                setStickerPickerOpen={(open) => {
                                  setReplyStickerOpen(open);
                                  if (open) setStickerPickerOpen(false);
                                }}
                                stickerLimitError={replyStickerLimitError}
                                setStickerLimitError={setReplyStickerLimitError}
                                busy={busy}
                                placeholder={`Trả lời ${replyTarget.nickname}...`}
                                autoFocus
                                onSubmit={(payload) =>
                                  void run(async () => {
                                    const res = await api.request<{
                                      id: string;
                                      comment?: CommunityComment;
                                      commentsCount?: number;
                                    }>(
                                      `/posts/${post.id}/comments`,
                                      "POST",
                                      {
                                        body: payload,
                                        parentId: replyTarget.id,
                                      },
                                    );
                                    setReplyTarget(null);
                                    setReplyText("");
                                    setReplyStickers([]);
                                    setReplyStickerLimitError("");
                                    setReplyStickerOpen(false);
                                    if (res?.comment && livePostBus) {
                                      livePostBus.emit({
                                        type: "comment-created",
                                        postId: post.id,
                                        comment: res.comment,
                                        commentsCount: res.commentsCount,
                                      });
                                    } else {
                                      await loadComments();
                                      onChanged();
                                    }
                                  })
                                }
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {comments.hasMore && (
            <button type="button" onClick={() => void loadComments(true)}>
              Xem thêm bình luận
            </button>
          )}

          {me ? (
            <CommentComposer
              api={api}
              stickerPacks={stickerPacks}
              text={text}
              setText={setText}
              selectedStickers={selectedStickers}
              setSelectedStickers={setSelectedStickers}
              stickerPickerOpen={stickerPickerOpen}
              setStickerPickerOpen={(open) => {
                setStickerPickerOpen(open);
                if (open) setReplyStickerOpen(false);
              }}
              stickerLimitError={stickerLimitError}
              setStickerLimitError={setStickerLimitError}
              busy={busy}
              placeholder="Viết bình luận của bạn..."
              onSubmit={(payload) =>
                void run(async () => {
                  const res = await api.request<{
                    id: string;
                    comment?: CommunityComment;
                    commentsCount?: number;
                  }>(`/posts/${post.id}/comments`, "POST", {
                    body: payload,
                  });
                  setText("");
                  setSelectedStickers([]);
                  setStickerLimitError("");
                  setStickerPickerOpen(false);
                  if (res?.comment && livePostBus) {
                    livePostBus.emit({
                      type: "comment-created",
                      postId: post.id,
                      comment: res.comment,
                      commentsCount: res.commentsCount,
                    });
                  } else {
                    await loadComments();
                    onChanged();
                  }
                })
              }
            />
          ) : (
            <div>
              <button
                type="button"
                onClick={() =>
                  void api.signIn().catch((e) => setError(communityError(e)))
                }
              >
                {webReadOnly ? "Mở ứng dụng GameVault để bình luận" : "Đăng nhập để bình luận"}
              </button>
            </div>
          )}
        </section>
      )}

      <ConfirmModal
        open={confirmDelete}
        title="Xóa bài viết"
        message="Bài viết và các ảnh đính kèm sẽ bị xóa vĩnh viễn khỏi cộng đồng."
        confirmLabel="Xóa bài"
        danger
        busy={busy}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() =>
          void run(async () => {
            await api.request(`/posts/${post.id}`, "DELETE");
            setConfirmDelete(false);
            onChanged();
            onToast?.("Đã xóa bài viết.");
          })
        }
      />

      <ReportModal
        open={!!reportTarget}
        title={
          reportTarget?.type === "comment"
            ? "Báo cáo bình luận"
            : "Báo cáo bài viết"
        }
        busy={busy}
        onCancel={() => setReportTarget(null)}
        onSubmit={(reason) => {
          if (!reportTarget) return;
          void run(async () => {
            await api.request("/reports", "POST", {
              targetType: reportTarget.type,
              targetId: reportTarget.id,
              reason,
            });
            setReportTarget(null);
            onToast?.("Đã gửi báo cáo cho quản trị viên.");
          });
        }}
      />

      <ImageLightbox
        images={lightboxImages}
        index={lightboxIndex}
        onIndexChange={setLightboxIndex}
        alt={post.title || post.nickname}
        onClose={() => setLightboxIndex(null)}
      />
    </article>
  );
}

function CommentNode({
  comment,
  api,
  me,
  busy,
  isReply = false,
  hasThreadBelow = false,
  stickerPacks,
  onProfile,
  onReply,
  onDelete,
  onReport,
}: {
  comment: CommunityComment;
  api: CommunityAdapter;
  me: PublicProfile | null;
  busy: boolean;
  isReply?: boolean;
  hasThreadBelow?: boolean;
  stickerPacks: ReturnType<typeof useCommentStickerPacks>;
  onProfile: (uid: string) => void;
  onReply: (comment: CommunityComment) => void;
  onDelete: (commentId: string) => void;
  onReport: (commentId: string) => void;
}) {
  const commentLook = import.meta.env.DEV && me?.uid && comment.uid === me.uid ? me.shopLook : comment.shopLook;
  const hover = useProfileHover({
    nickname: comment.nickname,
    avatarUrl: comment.avatarUrl,
    shopLook: commentLook,
  });
  const banner = shopItem(commentLook?.banner, "banner");
  const isVip = Boolean(comment.vipTier && comment.vipTier > 0);
  const hasAnimatedFrame = Boolean(banner || isVip);
  const bannerStyle = banner
    ? ({
        "--comment-a": banner.colors[0],
        "--comment-b": banner.colors[1],
        "--comment-c": banner.colors[2],
      } as React.CSSProperties)
    : undefined;

  return (
    <div className={`gv-comment-row${isReply ? " is-reply" : ""}`}>
      <div className="gv-comment-avatar-col">
        <button
          type="button"
          className={`gv-comment-avatar-btn${isVip ? " is-vip-avatar" : ""}`}
          aria-label={`Mở hồ sơ ${comment.nickname}`}
          {...hover.trigger}
          onClick={(event) => {
            hover.trigger.onClick?.(event);
            onProfile(comment.uid);
          }}
        >
          <Avatar
            name={comment.nickname}
            url={comment.avatarUrl}
            look={commentLook}
            size={isReply ? 26 : 32}
          />
          {isVip && (
            <span
              className="gv-vip-crown-badge gv-comment-vip-crown"
              aria-hidden="true"
            >
              <Crown size={9} />
            </span>
          )}
        </button>
        {hover.preview}
        {hasThreadBelow && (
          <span className="gv-comment-spine" aria-hidden="true" />
        )}
      </div>

      <div className="gv-comment-main">
        <div
          className={`gv-comment-bubble${hasAnimatedFrame ? " is-vip-frame" : ""}${banner ? " has-shop-banner" : ""}${isVip ? " is-vip-tier" : ""}`}
          style={bannerStyle}
        >
          {hasAnimatedFrame && (
            <div className="gv-comment-banner-bg" aria-hidden="true">
              {banner ? (
                <ShopBanner item={banner} />
              ) : (
                <span className="gv-comment-vip-aurora" />
              )}
              <span className="gv-comment-banner-scrim" />
            </div>
          )}
          <div className="gv-comment-bubble-inner">
            <div className="gv-comment-header">
              <button
                type="button"
                className="gv-link gv-comment-author-name"
                {...hover.trigger}
                onClick={(event) => {
                  hover.trigger.onClick?.(event);
                  onProfile(comment.uid);
                }}
              >
                <ShopName itemId={commentLook?.name}>
                  {comment.nickname}
                </ShopName>
              </button>
              {isVip && (
                <span className="gv-vip-pill gv-comment-vip-pill">
                  <Sparkles size={9} /> VIP
                </span>
              )}
            </div>
            <div className="gv-post-body gv-comment-body">
              <CommentBody
                body={comment.body}
                api={api}
                packs={stickerPacks}
              />
            </div>
          </div>
        </div>

        <div className="gv-comment-actions">
          <span className="gv-comment-time">
            {formatRelativeTime(comment.createdAt)}
          </span>
          <button
            type="button"
            className="gv-link gv-comment-action-btn"
            disabled={busy}
            onClick={() => onReply(comment)}
          >
            Trả lời
          </button>
          {me?.uid === comment.uid ? (
            <button
              type="button"
              className="gv-link gv-comment-action-btn is-danger"
              disabled={busy}
              onClick={() => onDelete(comment.id)}
            >
              Xóa
            </button>
          ) : (
            <button
              type="button"
              className="gv-link gv-comment-action-btn"
              disabled={busy}
              onClick={() => onReport(comment.id)}
            >
              Báo cáo
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function CommentComposer({
  api,
  stickerPacks,
  text,
  setText,
  selectedStickers,
  setSelectedStickers,
  stickerPickerOpen,
  setStickerPickerOpen,
  stickerLimitError,
  setStickerLimitError,
  busy,
  placeholder,
  autoFocus = false,
  onSubmit,
}: {
  api: CommunityAdapter;
  stickerPacks: ReturnType<typeof useCommentStickerPacks>;
  text: string;
  setText: (value: string) => void;
  selectedStickers: SelectedCommentSticker[];
  setSelectedStickers: React.Dispatch<
    React.SetStateAction<SelectedCommentSticker[]>
  >;
  stickerPickerOpen: boolean;
  setStickerPickerOpen: (open: boolean) => void;
  stickerLimitError: string;
  setStickerLimitError: (msg: string) => void;
  busy: boolean;
  placeholder: string;
  autoFocus?: boolean;
  onSubmit: (payload: string) => void;
}) {
  return (
    <form
      className="gv-comment-inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        const payload = composeCommentPayload(
          text,
          selectedStickers,
          stickerPacks,
        );
        if (!payload.trim()) return;
        onSubmit(payload);
      }}
    >
      <CommentSelectedStickers
        api={api}
        stickers={selectedStickers}
        disabled={busy}
        onRemove={(key) => {
          setSelectedStickers((prev) =>
            prev.filter((item) => item.key !== key),
          );
          setStickerLimitError("");
        }}
      />
      <div className="gv-comment-input-row">
        <input
          maxLength={1500}
          value={text}
          autoFocus={autoFocus}
          onChange={(e) => {
            setText(e.target.value);
            if (stickerLimitError) setStickerLimitError("");
          }}
          placeholder={placeholder}
          aria-label={placeholder}
        />
        <CommentStickerToggle
          open={stickerPickerOpen}
          onToggle={() => setStickerPickerOpen(!stickerPickerOpen)}
          disabled={busy}
          packCount={stickerPacks.length}
        />
        <button
          className="gv-primary"
          disabled={busy || (!text.trim() && selectedStickers.length === 0)}
        >
          Gửi
        </button>
      </div>
      <CommentStickerPicker
        api={api}
        packs={stickerPacks}
        open={stickerPickerOpen}
        onClose={() => setStickerPickerOpen(false)}
        limitError={stickerLimitError}
        disabled={busy}
        onSelectSticker={(packId: string, sticker: CommentSticker) => {
          const candidate: SelectedCommentSticker = {
            key: `${packId}/${sticker.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            packId,
            sticker,
          };
          const nextStickers = [...selectedStickers, candidate];
          const nextBody = composeCommentPayload(
            text,
            nextStickers,
            stickerPacks,
          );
          if (nextBody.length > 1500) {
            setStickerLimitError("Bình luận đã đạt giới hạn 1.500 ký tự.");
            return;
          }
          setSelectedStickers(nextStickers);
          setStickerLimitError("");
        }}
      />
    </form>
  );
}
