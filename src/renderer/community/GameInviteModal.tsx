import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Check,
  Clock,
  Gamepad2,
  Loader2,
  Megaphone,
  Search,
  Send,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type {
  CommunityRequest,
  GameRanking,
  InviteSuggestedPlayer,
  InviteSuggestionsResponse,
  Page,
  SendCommunityInviteResponse,
} from "../../shared/community.ts";
import { canonicalNonSteamGameKeyFromTitle } from "../../shared/game-identity.ts";
import {
  DEFAULT_WORKER_API_BASE,
  qualifyCommunityUrl,
} from "./client.ts";
import {
  buildInviteGameImageCandidates,
  resolveInviteDisplayUrl,
} from "./invite-media.ts";

export { buildInviteGameImageCandidates, resolveInviteDisplayUrl };

export interface InviteGameOption {
  gameKey: string;
  title: string;
  steamId?: number | null;
  coverUrl?: string | null;
  bannerUrl?: string | null;
  playtimeMinutes?: number;
}

export interface GameInviteModalProps {
  open: boolean;
  initialGame?: InviteGameOption | null;
  localGames?: InviteGameOption[];
  publicBase?: string;
  formatLocalUrl?: (url: string) => string;
  request: CommunityRequest;
  onSent?: (res: SendCommunityInviteResponse, gameTitle: string) => void;
  onClose: () => void;
}

const InviteGameThumb: React.FC<{
  game: Pick<InviteGameOption, "title" | "coverUrl" | "bannerUrl" | "steamId">;
  publicBase: string;
  formatLocalUrl?: (url: string) => string;
  className: string;
  iconClassName: string;
}> = ({ game, publicBase, formatLocalUrl, className, iconClassName }) => {
  const candidates = useMemo(
    () => buildInviteGameImageCandidates(game, publicBase, formatLocalUrl),
    [game.coverUrl, game.bannerUrl, game.steamId, publicBase, formatLocalUrl],
  );
  const candidatesKey = candidates.join("|");
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [candidatesKey]);

  const src = candidates[idx] || "";
  if (!src) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center bg-amd-card text-amd-muted ${className}`}
      >
        <Gamepad2 className={iconClassName} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={game.title}
      onError={() => setIdx((prev) => prev + 1)}
      className={`shrink-0 object-cover ${className}`}
    />
  );
};

const InvitePlayerAvatar: React.FC<{
  nickname: string;
  avatarUrl?: string | null;
  publicBase: string;
}> = ({ nickname, avatarUrl, publicBase }) => {
  const src = useMemo(
    () => (avatarUrl ? qualifyCommunityUrl(publicBase, avatarUrl) : ""),
    [avatarUrl, publicBase],
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-amd-border bg-amd-card text-xs font-bold text-white">
        {(nickname || "P").slice(0, 1).toUpperCase()}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={nickname}
      onError={() => setFailed(true)}
      className="h-8 w-8 shrink-0 rounded-full border border-amd-border object-cover"
    />
  );
};

const QUICK_NOTES = [
  "Vào làm vài ván!",
  "Thiếu người đánh rank!",
  "Ai rảnh vào chơi cùng!",
];

function formatMinutesLabel(minutes?: number): string {
  const m = Number(minutes || 0);
  if (!Number.isFinite(m) || m <= 0) return "";
  if (m < 60) return `${Math.round(m)}p`;
  const h = Math.round((m / 60) * 10) / 10;
  return `${h % 1 === 0 ? h.toFixed(0) : h}h`;
}

export const GameInviteModal: React.FC<GameInviteModalProps> = ({
  open,
  initialGame = null,
  localGames = [],
  publicBase = DEFAULT_WORKER_API_BASE,
  formatLocalUrl,
  request,
  onSent,
  onClose,
}) => {
  const [selectedGame, setSelectedGame] = useState<InviteGameOption | null>(
    initialGame,
  );
  const [pickingGame, setPickingGame] = useState(!initialGame);
  const [gameQuery, setGameQuery] = useState("");
  const [remoteGames, setRemoteGames] = useState<InviteGameOption[]>([]);
  const [loadingGames, setLoadingGames] = useState(false);

  const [inviteMode, setInviteMode] = useState<"targets" | "broadcast">(
    "targets",
  );
  const [playerQuery, setPlayerQuery] = useState("");
  const [suggestions, setSuggestions] = useState<InviteSuggestionsResponse>({
    gameKey: null,
    matchedPlayers: [],
    otherPlayers: [],
  });
  const [loadingPlayers, setLoadingPlayers] = useState(false);
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const gameSeqRef = useRef(0);
  const playerSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setSelectedGame(initialGame || null);
    setPickingGame(!initialGame);
    setGameQuery("");
    setRemoteGames([]);
    setInviteMode("targets");
    setPlayerQuery("");
    setSelectedUids([]);
    setNote("");
    setSending(false);
    setError(null);
  }, [open, initialGame]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sending) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, sending, onClose]);

  useEffect(() => {
    if (!open || !pickingGame) return;
    const q = gameQuery.trim();
    const seq = ++gameSeqRef.current;
    const timer = window.setTimeout(() => {
      setLoadingGames(true);
      const params = new URLSearchParams({
        sort: "players",
        classification: "all",
        limit: "8",
      });
      if (q) params.set("q", q);
      void request<Page<GameRanking>>(`/rankings?${params.toString()}`)
        .then((res) => {
          if (seq !== gameSeqRef.current) return;
          const items = Array.isArray(res?.items) ? res.items : [];
          setRemoteGames(
            items.map((item) => ({
              gameKey: item.gameKey,
              title: item.title,
              steamId: item.steamId ?? null,
              coverUrl: item.coverUrl ?? null,
              bannerUrl: null,
            })),
          );
        })
        .catch(() => {
          if (seq === gameSeqRef.current) setRemoteGames([]);
        })
        .finally(() => {
          if (seq === gameSeqRef.current) setLoadingGames(false);
        });
    }, q ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [open, pickingGame, gameQuery, request]);

  useEffect(() => {
    if (!open) return;
    const seq = ++playerSeqRef.current;
    const q = playerQuery.trim();
    const timer = window.setTimeout(() => {
      setLoadingPlayers(true);
      const params = new URLSearchParams({ limit: "20" });
      if (selectedGame?.gameKey) params.set("gameKey", selectedGame.gameKey);
      if (q) params.set("q", q);
      void request<InviteSuggestionsResponse>(
        `/invite/suggestions?${params.toString()}`,
      )
        .then((res) => {
          if (seq !== playerSeqRef.current) return;
          setSuggestions({
            gameKey: res?.gameKey ?? null,
            matchedPlayers: Array.isArray(res?.matchedPlayers)
              ? res.matchedPlayers
              : [],
            otherPlayers: Array.isArray(res?.otherPlayers)
              ? res.otherPlayers
              : [],
          });
        })
        .catch(() => {
          if (seq === playerSeqRef.current) {
            setSuggestions({
              gameKey: selectedGame?.gameKey ?? null,
              matchedPlayers: [],
              otherPlayers: [],
            });
          }
        })
        .finally(() => {
          if (seq === playerSeqRef.current) setLoadingPlayers(false);
        });
    }, q ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [open, selectedGame?.gameKey, playerQuery, request]);

  const mergedGameOptions = useMemo(() => {
    const q = gameQuery.trim().toLowerCase();
    const seen = new Set<string>();
    const result: InviteGameOption[] = [];

    const sortedLocal = [...localGames].sort(
      (a, b) => (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0),
    );
    for (const g of sortedLocal) {
      if (!g?.gameKey || !g?.title) continue;
      if (q && !g.title.toLowerCase().includes(q)) continue;
      const keyLower = g.gameKey.toLowerCase();
      if (seen.has(keyLower)) continue;
      seen.add(keyLower);
      result.push(g);
      if (result.length >= 10) break;
    }

    for (const g of remoteGames) {
      if (!g?.gameKey || !g?.title) continue;
      const keyLower = g.gameKey.toLowerCase();
      if (seen.has(keyLower)) continue;
      seen.add(keyLower);
      result.push(g);
      if (result.length >= 16) break;
    }

    return result;
  }, [localGames, remoteGames, gameQuery]);

  if (!open) return null;

  const selectedUidSet = new Set(selectedUids);

  const togglePlayer = (uid: string) => {
    setError(null);
    setSelectedUids((prev) => {
      if (prev.includes(uid)) return prev.filter((id) => id !== uid);
      if (prev.length >= 15) {
        setError("Chỉ có thể chọn tối đa 15 người trong 1 lời mời.");
        return prev;
      }
      return [...prev, uid];
    });
  };

  const selectAllMatched = () => {
    setError(null);
    const matchedUids = suggestions.matchedPlayers
      .map((p) => p.uid)
      .slice(0, 15);
    setSelectedUids((prev) => {
      const next = new Set(prev);
      for (const uid of matchedUids) {
        if (next.size >= 15) break;
        next.add(uid);
      }
      return Array.from(next);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    if (!selectedGame) {
      setError("Vui lòng chọn game muốn mời chơi.");
      return;
    }
    if (inviteMode === "targets" && selectedUids.length === 0) {
      setError(
        "Hãy chọn ít nhất 1 người chơi hoặc chuyển sang chế độ Mời tổng (@everyone).",
      );
      return;
    }
    setError(null);
    setSending(true);
    try {
      const trimmedNote = note.trim();
      const isPublicUrl = (value?: string | null): value is string => {
        const trimmed = typeof value === "string" ? value.trim() : "";
        return Boolean(
          trimmed && (/^https:\/\//i.test(trimmed) || trimmed.startsWith("/")),
        );
      };
      const publicCoverUrl = isPublicUrl(selectedGame.coverUrl)
        ? selectedGame.coverUrl.trim()
        : undefined;
      const publicBannerUrl = isPublicUrl(selectedGame.bannerUrl)
        ? selectedGame.bannerUrl.trim()
        : undefined;
      const res = await request<SendCommunityInviteResponse>(
        "/invites/send",
        "POST",
        {
          gameKey: selectedGame.gameKey,
          title: selectedGame.title,
          ...(selectedGame.steamId ? { steamId: selectedGame.steamId } : {}),
          ...(publicCoverUrl ? { coverUrl: publicCoverUrl } : {}),
          ...(publicBannerUrl ? { bannerUrl: publicBannerUrl } : {}),
          broadcastAll: inviteMode === "broadcast",
          ...(inviteMode === "targets" ? { targetUids: selectedUids } : {}),
          ...(trimmedNote ? { note: trimmedNote } : {}),
        },
      );
      onSent?.(res, selectedGame.title);
      onClose();
    } catch (err: unknown) {
      const msg = String((err as Error)?.message || err || "")
        .replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/i, "")
        .trim();
      setError(
        msg || "Không thể gửi lời mời lúc này. Vui lòng thử lại sau.",
      );
    } finally {
      setSending(false);
    }
  };

  const renderPlayerRow = (
    p: InviteSuggestedPlayer,
    highlightMatched = false,
  ) => {
    const checked = selectedUidSet.has(p.uid);
    const playtime = formatMinutesLabel(p.playtimeMinutes);
    return (
      <button
        key={p.uid}
        type="button"
        onClick={() => togglePlayer(p.uid)}
        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
          checked
            ? "border-sky-500/60 bg-sky-500/15"
            : "border-amd-border bg-amd-dark/70 hover:border-[#384463] hover:bg-amd-dark"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <InvitePlayerAvatar
            nickname={p.nickname}
            avatarUrl={p.avatarUrl}
            publicBase={publicBase}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-xs font-bold text-white">
                {p.nickname}
              </span>
              {p.isPlaying && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {p.playingGameTitle || "Đang chơi"}
                </span>
              )}
              {p.discordLinked && (
                <span className="rounded-full border border-[#5865F2]/35 bg-[#5865F2]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#a5b4fc]">
                  Discord
                </span>
              )}
            </div>
            {highlightMatched && playtime && (
              <div className="mt-0.5 flex items-center gap-1 text-[10px] text-amd-muted">
                <Clock className="h-2.5 w-2.5" />
                <span>Đã chơi {playtime}</span>
              </div>
            )}
          </div>
        </div>
        <span
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
            checked
              ? "border-sky-400 bg-sky-500 text-white"
              : "border-amd-border bg-amd-card text-transparent"
          }`}
        >
          <Check className="h-3.5 w-3.5" />
        </span>
      </button>
    );
  };

  const customQueryTitle = gameQuery.trim();
  const hasExactGameMatch = mergedGameOptions.some(
    (g) => g.title.toLowerCase() === customQueryTitle.toLowerCase(),
  );

  const modalNode = (
    <div
      className="fixed inset-0 z-[9500] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gv-game-invite-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !sending) {
          onClose();
        }
      }}
    >
      <div className="my-auto w-full max-w-xl overflow-hidden rounded-2xl border border-amd-border bg-amd-dark text-amd-text shadow-2xl shadow-black/70">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-amd-border bg-amd-card px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/40 bg-sky-500/15 text-sky-400">
              <Send className="h-5 w-5" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                Mời chơi game
              </span>
              <h2
                id="gv-game-invite-title"
                className="mt-1 text-base font-bold text-white"
              >
                Rủ bạn bè hoặc cả nhóm vào chơi cùng
              </h2>
            </div>
          </div>
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-amd-muted transition-colors hover:bg-[#202433] hover:text-white disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-6">
          {/* Step 1: Game Picker */}
          <div className="rounded-xl border border-amd-border bg-amd-card p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-white">
                1. Chọn game muốn mời
              </span>
              {selectedGame && !pickingGame && (
                <button
                  type="button"
                  onClick={() => setPickingGame(true)}
                  className="text-[11px] font-semibold text-sky-400 hover:text-sky-300"
                >
                  Đổi game
                </button>
              )}
            </div>

            {selectedGame && !pickingGame ? (
              <div className="flex items-center gap-3 rounded-xl border border-sky-500/35 bg-amd-dark/80 p-2.5">
                <InviteGameThumb
                  game={selectedGame}
                  publicBase={publicBase}
                  formatLocalUrl={formatLocalUrl}
                  className="h-11 w-16 rounded-lg border border-amd-border"
                  iconClassName="h-5 w-5"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold text-white">
                    {selectedGame.title}
                  </div>
                  <div className="text-[11px] text-amd-muted">
                    Tự động gợi ý người chơi cùng game này bên dưới
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-amd-muted" />
                  <input
                    type="text"
                    maxLength={80}
                    value={gameQuery}
                    onChange={(e) => setGameQuery(e.target.value)}
                    placeholder="Tìm tên game (vd: League of Legends, VALORANT...)"
                    className="w-full rounded-xl border border-amd-border bg-amd-dark py-2 pl-8 pr-3 text-xs text-white placeholder-[#6b7280] outline-none focus:border-sky-500"
                  />
                </div>
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {loadingGames && mergedGameOptions.length === 0 ? (
                    <div className="flex items-center gap-2 py-3 text-xs text-amd-muted">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Đang tìm game...</span>
                    </div>
                  ) : (
                    mergedGameOptions.map((g) => (
                      <button
                        key={g.gameKey}
                        type="button"
                        onClick={() => {
                          setSelectedGame(g);
                          setPickingGame(false);
                          setSelectedUids([]);
                          setError(null);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg border border-amd-border/80 bg-amd-dark/70 px-2.5 py-1.5 text-left transition hover:border-sky-500/50 hover:bg-amd-dark"
                      >
                        <InviteGameThumb
                          game={g}
                          publicBase={publicBase}
                          formatLocalUrl={formatLocalUrl}
                          className="h-8 w-12 rounded"
                          iconClassName="h-4 w-4"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">
                          {g.title}
                        </span>
                      </button>
                    ))
                  )}
                  {customQueryTitle && !hasExactGameMatch && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedGame({
                          gameKey: canonicalNonSteamGameKeyFromTitle(
                            customQueryTitle,
                          ),
                          title: customQueryTitle,
                        });
                        setPickingGame(false);
                        setSelectedUids([]);
                        setError(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg border border-dashed border-sky-500/40 bg-sky-500/10 px-3 py-2 text-left text-xs font-semibold text-sky-300 hover:bg-sky-500/15"
                    >
                      <Gamepad2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Mời chơi "{customQueryTitle}"</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Step 2: Mode Switch & Targets / Broadcast */}
          <div className="rounded-xl border border-amd-border bg-amd-card p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-white">
                2. Chọn người nhận lời mời
              </span>
              <div className="inline-flex rounded-lg border border-amd-border bg-amd-dark p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setInviteMode("targets");
                    setError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                    inviteMode === "targets"
                      ? "bg-sky-500 text-white"
                      : "text-amd-muted hover:text-white"
                  }`}
                >
                  <Users className="h-3 w-3" />
                  <span>Chọn người ({selectedUids.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInviteMode("broadcast");
                    setError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                    inviteMode === "broadcast"
                      ? "bg-amber-500 text-black"
                      : "text-amd-muted hover:text-white"
                  }`}
                >
                  <Megaphone className="h-3 w-3" />
                  <span>Mời tổng (@everyone)</span>
                </button>
              </div>
            </div>

            {inviteMode === "targets" ? (
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-amd-muted" />
                  <input
                    type="text"
                    maxLength={60}
                    value={playerQuery}
                    onChange={(e) => setPlayerQuery(e.target.value)}
                    placeholder="Tìm tên người chơi trong cộng đồng..."
                    className="w-full rounded-xl border border-amd-border bg-amd-dark py-2 pl-8 pr-3 text-xs text-white placeholder-[#6b7280] outline-none focus:border-sky-500"
                  />
                </div>

                {loadingPlayers ? (
                  <div className="flex items-center gap-2 py-4 text-xs text-amd-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Đang tìm gợi ý người chơi...</span>
                  </div>
                ) : (
                  <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
                    {suggestions.matchedPlayers.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300">
                            <Sparkles className="h-3 w-3" />
                            Gợi ý — Cùng chơi{" "}
                            {selectedGame?.title || "game này"} (
                            {suggestions.matchedPlayers.length})
                          </span>
                          <button
                            type="button"
                            onClick={selectAllMatched}
                            className="text-[11px] font-semibold text-sky-400 hover:text-sky-300"
                          >
                            Chọn tất cả gợi ý
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {suggestions.matchedPlayers.map((p) =>
                            renderPlayerRow(p, true),
                          )}
                        </div>
                      </div>
                    )}

                    {suggestions.otherPlayers.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-amd-muted">
                          Thành viên cộng đồng ({suggestions.otherPlayers.length})
                        </div>
                        <div className="space-y-1.5">
                          {suggestions.otherPlayers.map((p) =>
                            renderPlayerRow(p, false),
                          )}
                        </div>
                      </div>
                    )}

                    {suggestions.matchedPlayers.length === 0 &&
                      suggestions.otherPlayers.length === 0 && (
                        <p className="py-3 text-center text-xs text-amd-muted">
                          Không tìm thấy thành viên nào phù hợp. Bạn có thể chuyển sang{" "}
                          <button
                            type="button"
                            onClick={() => setInviteMode("broadcast")}
                            className="font-bold text-amber-400 underline"
                          >
                            Mời tổng (@everyone)
                          </button>{" "}
                          trên kênh Discord.
                        </p>
                      )}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
                <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="space-y-1">
                  <p className="font-bold text-white">
                    Tag @everyone trên kênh Discord GameVault
                  </p>
                  <p className="text-[11px] leading-relaxed text-amber-200/90">
                    Tin nhắn chỉ gắn thẻ <code>@everyone</code> vào kênh Discord cộng đồng — không gửi thông báo trong app hay Windows làm phiền người khác (chỉ người được chọn đích danh ở tab Chọn người mới nhận thông báo trong app; giới hạn 1 lần / 2 phút).
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Step 3: Optional Note */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_NOTES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNote(preset)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    note === preset
                      ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                      : "border-amd-border bg-amd-card text-amd-muted hover:text-white"
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Lời nhắn thêm (tùy chọn, tối đa 200 ký tự)..."
              className="w-full rounded-xl border border-amd-border bg-amd-card px-3.5 py-2 text-xs text-white placeholder-[#6b7280] outline-none focus:border-sky-500"
            />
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

          <div className="flex items-center justify-end gap-2.5 border-t border-amd-border/70 pt-3">
            <button
              type="button"
              disabled={sending}
              onClick={onClose}
              className="rounded-xl border border-amd-border bg-amd-card px-4 py-2 text-xs font-semibold text-[#cbd5e1] transition hover:bg-[#202433] hover:text-white disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={
                sending ||
                !selectedGame ||
                (inviteMode === "targets" && selectedUids.length === 0)
              }
              className={`inline-flex items-center gap-2 rounded-xl px-5 py-2 text-xs font-bold shadow-lg transition disabled:cursor-not-allowed disabled:opacity-50 ${
                inviteMode === "broadcast"
                  ? "bg-amber-500 text-black hover:brightness-110"
                  : "bg-sky-500 text-white hover:brightness-110"
              }`}
            >
              {sending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Đang gửi...</span>
                </>
              ) : inviteMode === "broadcast" ? (
                <>
                  <Megaphone className="h-3.5 w-3.5" />
                  <span>Gửi mời tổng (@everyone)</span>
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  <span>
                    Gửi lời mời
                    {selectedUids.length > 0 ? ` (${selectedUids.length})` : ""}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalNode, document.body)
    : modalNode;
};
