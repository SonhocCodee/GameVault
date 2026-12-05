import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Camera,
  EyeOff,
  HelpCircle,
  ImagePlus,
  MessageSquareText,
  Search,
  Send,
  Trophy,
  X,
} from "lucide-react";
import type {
  CommunityAdapter,
  PostKind,
  PublicGame,
} from "../../shared/community.ts";
import {
  base64ImagesToFiles,
  communityError,
  qualifyCommunityUrl,
  uploadPostImages,
} from "./client.ts";
import { ConfirmModal } from "./CommunityWidgets.tsx";

const SPOILER_REMINDER_KEY = "gamevault.community.spoiler-reminder.v1";

const COMPOSER_KINDS: Array<{
  id: PostKind;
  label: string;
  Icon: React.FC<{ size?: number }>;
}> = [
  { id: "thought", label: "Cảm nhận", Icon: MessageSquareText },
  { id: "photo", label: "Ảnh game", Icon: Camera },
  { id: "question", label: "Hỏi đáp", Icon: HelpCircle },
  { id: "completed", label: "Vừa phá đảo", Icon: Trophy },
];

export function PostComposer({
  api,
  game,
  games = [],
  initialFiles = [],
  initialKind,
  initialBody = "",
  tourRequireTutorial = false,
  onPosted,
  onCancel,
}: {
  api: CommunityAdapter;
  game?: PublicGame;
  games?: PublicGame[];
  initialFiles?: File[];
  initialKind?: PostKind;
  initialBody?: string;
  tourRequireTutorial?: boolean;
  onPosted: (postId: string) => void;
  onCancel?: () => void;
}) {
  const [selected, setSelected] = useState<PublicGame | undefined>(game);
  const [gameFilter, setGameFilter] = useState("");
  const [remoteGames, setRemoteGames] = useState<PublicGame[]>([]);
  const [body, setBody] = useState(initialBody);

  useEffect(() => {
    if (tourRequireTutorial) {
      window.dispatchEvent(new CustomEvent("gv-tour-post-composer-opened"));
    }
  }, [tourRequireTutorial]);
  const [kind, setKind] = useState<PostKind>(
    initialKind || (initialFiles.length ? "photo" : "thought"),
  );
  const [spoiler, setSpoiler] = useState(false);
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [showSpoilerReminder, setShowSpoilerReminder] = useState(false);
  const spoilerHelpId = useId();
  const [reminderSeen, setReminderSeen] = useState(() => {
    try {
      return localStorage.getItem(SPOILER_REMINDER_KEY) === "seen";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (game) {
      setSelected(game);
      return;
    }
    const q = gameFilter.trim();
    if (q.length < 2) {
      setRemoteGames([]);
      return;
    }
    const timer = setTimeout(() => {
      void api
        .request<{ items: PublicGame[] }>(`/search?q=${encodeURIComponent(q)}`)
        .then((res) => setRemoteGames(res.items || []))
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [api, game, gameFilter]);

  const pickerGames = useMemo(() => {
    const q = gameFilter.trim().toLowerCase();
    if (tourRequireTutorial) {
      if (q.length < 2 || !"tutorial".includes(q)) {
        return [];
      }
      return [{ gameKey: "t_tutorial", title: "Tutorial" } as PublicGame];
    }
    const localFiltered = q
      ? games.filter((g) => g.title.toLowerCase().includes(q))
      : games;
    const seen = new Set(localFiltered.map((g) => g.gameKey));
    const merged = [...localFiltered];
    for (const rg of remoteGames) {
      if (!seen.has(rg.gameKey)) {
        seen.add(rg.gameKey);
        merged.push(rg);
      }
    }
    return merged.slice(0, 24);
  }, [games, remoteGames, gameFilter, tourRequireTutorial]);

  const previews = useMemo(
    () => files.map((f) => ({ file: f, url: URL.createObjectURL(f) })),
    [files],
  );
  useEffect(() => {
    return () => {
      previews.forEach((p) => URL.revokeObjectURL(p.url));
    };
  }, [previews]);

  const addFiles = (incoming: File[]) => {
    if (busy) return;
    const valid = incoming.filter((f) =>
      ["image/jpeg", "image/png", "image/webp"].includes(f.type),
    );
    if (valid.length !== incoming.length) {
      setError("Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP.");
    }
    const next = [...files, ...valid].slice(0, 3);
    if (files.length + valid.length > 3) {
      setError("Chỉ chọn tối đa 3 ảnh cho mỗi bài viết.");
    } else if (valid.length === incoming.length) {
      setError("");
    }
    setFiles(next);
    if (next.length > 0 && kind === "thought" && !body.trim()) {
      setKind("photo");
    }
  };

  const canSubmit = !busy && Boolean(body.trim()) && (!tourRequireTutorial || Boolean(selected));

  const publish = async () => {
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError("");
    let keys: string[] = [];
    try {
      keys = await uploadPostImages(api, files);
      const postPayload = {
        ...(selected || { gameKey: "", title: "" }),
        kind,
        body,
        spoiler,
        imageKeys: keys,
      };
      let res: { id: string };
      try {
        res = await api.request<{ id: string }>("/posts", "POST", postPayload);
      } catch (firstErr) {
        const msg = String((firstErr as Error)?.message || firstErr);
        if (!keys.length || !/Selected uploads changed|\b409\b/i.test(msg)) throw firstErr;
        await new Promise((resolve) => setTimeout(resolve, 350));
        res = await api.request<{ id: string }>("/posts", "POST", postPayload);
      }
      const { id } = res;
      setReminderSeen(true);
      try {
        localStorage.setItem(SPOILER_REMINDER_KEY, "seen");
      } catch {
        // Posting still works when browser storage is unavailable.
      }
      setBody("");
      setFiles([]);
      onPosted(id);
    } catch (err) {
      await Promise.allSettled(
        keys.map((k) => api.request(`/uploads/${k}`, "DELETE")),
      );
      setError(communityError(err));
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    if (!reminderSeen) {
      setShowSpoilerReminder(true);
      return;
    }
    void publish();
  };

  const hasDesktopPicker =
    typeof window !== "undefined" && Boolean(window.electronAPI?.pickPostImages);

  const pickDesktopImages = async () => {
    if (busy || !window.electronAPI?.pickPostImages) return;
    if (files.length >= 3) {
      setError("Chỉ chọn tối đa 3 ảnh cho mỗi bài viết.");
      return;
    }
    try {
      const picked = await window.electronAPI.pickPostImages(
        selected?.title,
        Math.max(1, 3 - files.length),
      );
      if (!picked?.length) return;
      addFiles(base64ImagesToFiles(picked));
    } catch (err) {
      setError(communityError(err));
    }
  };

  return (
    <form className="gv-card gv-stack" data-tour="community-post-composer-open" onSubmit={submit}>
      <div className="gv-top">
        <h3>Chia sẻ trải nghiệm game</h3>
        {onCancel && (
          <button type="button" className="gv-icon-btn" onClick={onCancel} aria-label="Đóng">
            <X size={16} />
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="gv-error">
          {error}
        </p>
      )}

      {!game ? (
        <div className="gv-stack-sm">
          <label>
            {tourRequireTutorial
              ? "Gắn game cho bài viết"
              : "Gắn game cho bài viết (tuỳ chọn)"}
            <div style={{ position: "relative" }}>
              <input
                value={gameFilter}
                onChange={(e) => setGameFilter(e.target.value)}
                placeholder="Tìm game trong thư viện hoặc trên Steam..."
              />
            </div>
          </label>
          {selected && (
            <div className="gv-actions">
              <span className="gv-pill gv-pill-cyan">
                Đã chọn: {selected.title}
              </span>
              <button
                type="button"
                className="gv-link"
                onClick={() => setSelected(undefined)}
              >
                Đổi game
              </button>
            </div>
          )}
          {!selected && (
            <div className="gv-game-picker-list">
              {pickerGames.map((g) => {
                const thumb = g.coverUrl
                  ? qualifyCommunityUrl(api.publicBase, g.coverUrl)
                  : "";
                const isTutorialItem = g.title.trim().toLowerCase() === "tutorial";
                const lockedOut = tourRequireTutorial && !isTutorialItem;
                return (
                  <button
                    key={g.gameKey}
                    type="button"
                    disabled={lockedOut}
                    style={
                      tourRequireTutorial && isTutorialItem
                        ? { borderColor: "#ff2a44", background: "rgba(255,42,68,0.14)" }
                        : lockedOut
                          ? { opacity: 0.4, cursor: "not-allowed" }
                          : undefined
                    }
                    className="gv-game-pick-item"
                    onClick={() => {
                      setSelected(g);
                      if (isTutorialItem) {
                        window.dispatchEvent(new CustomEvent("gv-tour-post-game-selected"));
                      }
                    }}
                  >
                    {thumb && <img src={thumb} alt="" loading="lazy" />}
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {g.title}
                    </span>
                  </button>
                );
              })}
              {pickerGames.length === 0 && (
                <p className="gv-muted">
                  {tourRequireTutorial
                    ? 'Hãy nhập chữ "Tutorial" vào ô tìm kiếm phía trên để tìm và chọn game.'
                    : "Nhập ít nhất 2 ký tự để tìm game từ cơ sở dữ liệu / Steam."}
                </p>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="gv-actions">
          <span className="gv-game-chip">
            {game.coverUrl &&
              qualifyCommunityUrl(api.publicBase, game.coverUrl) && (
                <img
                  src={qualifyCommunityUrl(api.publicBase, game.coverUrl)}
                  alt=""
                />
              )}
            <strong>{game.title}</strong>
          </span>
        </div>
      )}

      <div className="gv-stack-sm">
        <span className="gv-muted" style={{ fontSize: 12, fontWeight: 600 }}>
          Chủ đề bài viết
        </span>
        <div className="gv-chip-row">
          {COMPOSER_KINDS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className={`gv-chip ${kind === id ? "active" : ""}`}
              onClick={() => setKind(id)}
            >
              <Icon size={13} />
              {label}
            </button>
          ))}
        </div>
      </div>

      <label>
        Nội dung
        <textarea
          required
          maxLength={4000}
          rows={4}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Kể về khoảnh khắc ấn tượng, cảm nhận sau khi phá đảo hoặc hỏi cộng đồng..."
        />
      </label>

      <div className="gv-stack-sm">
        <label
          className={`gv-dropzone${dragOver ? " gv-dropzone-active" : ""}`}
          onClick={(e) => {
            if (!hasDesktopPicker) return;
            e.preventDefault();
            void pickDesktopImages();
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = busy ? "none" : "copy";
            setDragOver(!busy);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragOver(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragOver(false);
            addFiles(Array.from(e.dataTransfer.files));
          }}
        >
          <ImagePlus size={20} />
          <span>
            Chọn hoặc kéo thả tối đa 3 ảnh (tự động nén gọn trước khi đăng)
          </span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={busy}
            style={{ display: "none" }}
            onChange={(e) => {
              addFiles(Array.from(e.target.files || []));
              e.currentTarget.value = "";
            }}
          />
        </label>

        {previews.length > 0 && (
          <div className="gv-thumb-grid">
            {previews.map((p, idx) => (
              <div className="gv-thumb-card" key={`${p.file.name}-${idx}`}>
                <img src={p.url} alt={p.file.name} />
                <button
                  type="button"
                  className="gv-thumb-remove"
                  aria-label="Xóa ảnh"
                  onClick={() =>
                    setFiles(files.filter((_, i) => i !== idx))
                  }
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="gv-top">
        <div className="gv-stack-sm gv-spoiler-option">
          <label className="gv-check">
            <input
              type="checkbox"
              checked={spoiler}
              disabled={busy}
              aria-describedby={spoilerHelpId}
              onChange={(e) => setSpoiler(e.target.checked)}
            />
            <EyeOff size={14} />
            Cảnh báo tiết lộ nội dung (Spoiler)
          </label>
          <p id={spoilerHelpId} className="gv-muted">
            Có tình tiết, cốt truyện hoặc kết thúc game? Hãy đánh dấu spoiler.
            Ảnh sẽ được làm mờ; người xem phải bấm để mở nội dung và ảnh.
          </p>
        </div>

        <div className="gv-actions">
          {onCancel && (
            <button type="button" disabled={busy} onClick={onCancel}>
              Hủy
            </button>
          )}
          <button
            className="gv-primary"
            disabled={!canSubmit}
          >
            <Send size={15} />
            {busy ? "Đang đăng…" : "Đăng công khai"}
          </button>
        </div>
      </div>
      <ConfirmModal
        open={showSpoilerReminder}
        title="Nhớ đánh dấu spoiler trước khi đăng"
        message="Nếu bài viết hoặc ảnh tiết lộ tình tiết, cốt truyện hay kết thúc game, hãy bật cảnh báo Spoiler. Ảnh sẽ được làm mờ và người xem phải bấm để mở. Có spoiler mà không đánh dấu thì bạn là con quất!"
        confirmLabel="Đã kiểm tra, đăng bài"
        busy={busy}
        onCancel={() => setShowSpoilerReminder(false)}
        onConfirm={() => {
          setShowSpoilerReminder(false);
          void publish();
        }}
      />
    </form>
  );
}
