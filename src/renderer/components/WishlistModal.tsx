import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Loader2, BookmarkPlus, AlertCircle, Gamepad2, CheckCircle2, Trophy } from 'lucide-react';
import type { Game, WishlistSearchResult } from '../../shared/types.js';
import {
  formatNonSteamMeta,
  getSearchResultKey,
  isNonSteamSearchResult,
} from '../../shared/catalog-search.js';
import { getCatalogThumbSrc, handleNonSteamImgError } from '../utils/catalog-thumb.js';
import { formatUserError } from '../utils/error-messages.ts';
import { AddGameDetailsModal, type PendingAddGame } from './AddGameDetailsModal.js';

const WISHLIST_STATUS_LABELS: Record<string, string> = {
  playing: 'Đang chơi',
  completed: 'Đã phá đảo',
  backlog: 'Chờ chơi',
  paused: 'Tạm dừng',
  dropped: 'Bỏ dở',
};

const normWishlistTitle = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface WishlistModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called after a game was successfully added so the library can refresh. */
  onAdded?: (gameTitle: string) => void;
  /** Optional: open the newly added game's detail view. */
  onOpenGame?: (gameId: number) => void;
}

type AddStatus = 'backlog' | 'completed';

// Steam CDN asset fallbacks — walk down the capsule chain before hiding
// (all on the verified-working Fastly CDN)
const steamImgFallbacks = (appId: number): string[] => [
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_231x87.jpg`,
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_sm_120.jpg`,
];

const handleSteamImgError = (e: React.SyntheticEvent<HTMLImageElement>, appId: number) => {
  const img = e.currentTarget;
  const step = Number(img.dataset.fbStep || '0');
  const fallbacks = steamImgFallbacks(appId);
  if (step + 1 < fallbacks.length) {
    img.dataset.fbStep = String(step + 1);
    img.src = fallbacks[step + 1];
  } else {
    img.style.visibility = 'hidden';
  }
};

const handleSearchImgError = (
  e: React.SyntheticEvent<HTMLImageElement>,
  item: Pick<WishlistSearchResult, 'source' | 'appId'>
) => {
  if (isNonSteamSearchResult(item)) {
    handleNonSteamImgError(e);
    return;
  }
  handleSteamImgError(e, item.appId);
};

/**
 * Search the live Steam catalogue and add the picked game as a wishlist
 * or self-declared completed entry. Wishlist games carry only cover &
 * banner URLs — no E:\Game media folder is created until the game actually
 * runs and GameVault auto-promotes it to 'Đang chơi'.
 */
export const WishlistModal: React.FC<WishlistModalProps> = ({ isOpen, onClose, onAdded, onOpenGame }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<WishlistSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [nonSteamResults, setNonSteamResults] = useState<WishlistSearchResult[]>([]);
  const [nonSteamSearching, setNonSteamSearching] = useState(false);
  const [nonSteamSearched, setNonSteamSearched] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<Record<string, AddStatus>>({});
  const [lastAdded, setLastAdded] = useState<{ title: string; status: AddStatus } | null>(null);
  const [pendingAdd, setPendingAdd] = useState<PendingAddGame | null>(null);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [existingGames, setExistingGames] = useState<Game[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRequestRef = useRef(0);
  const nonSteamRequestRef = useRef(0);

  const runSearch = async (q: string, requestId: number) => {
    const clean = q.trim();
    try {
      if (window.electronAPI?.searchWishlistGames) {
        const found = await window.electronAPI.searchWishlistGames(clean);
        if (requestId !== searchRequestRef.current) return;
        setResults(found || []);
        setSearched(true);
      }
    } catch (err) {
      if (requestId !== searchRequestRef.current) return;
      console.error('Wishlist search failed:', err);
      setResults([]);
      setSearched(true);
    } finally {
      if (requestId === searchRequestRef.current) setSearching(false);
    }
  };

  // Debounced live search while typing (Steam-only; Non-Steam is on-demand)
  useEffect(() => {
    const requestId = ++searchRequestRef.current;
    ++nonSteamRequestRef.current;
    if (!isOpen) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setResults([]);
    setSearched(false);
    setNonSteamResults([]);
    setNonSteamSearching(false);
    setNonSteamSearched(false);
    setAddError(null);
    if (query.trim().length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    debounceRef.current = setTimeout(() => {
      runSearch(query, requestId);
    }, 350);
    return () => {
      ++searchRequestRef.current;
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, isOpen]);

  // Reset state when the modal opens
  useEffect(() => {
    if (isOpen) {
      ++nonSteamRequestRef.current;
      setQuery('');
      setResults([]);
      setSearched(false);
      setNonSteamResults([]);
      setNonSteamSearching(false);
      setNonSteamSearched(false);
      setAddError(null);
      setAddingKey(null);
      setAddedKeys({});
      setLastAdded(null);
      setPendingAdd(null);
      setPendingError(null);
      window.electronAPI?.getGames?.({}).then((list) => {
        setExistingGames(Array.isArray(list) ? list : []);
      }).catch(() => {});
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSearchNonSteam = async () => {
    const clean = query.trim();
    if (clean.length < 2 || nonSteamSearching || !window.electronAPI?.searchNonSteamGames) return;
    const reqId = ++nonSteamRequestRef.current;
    setNonSteamSearching(true);
    try {
      const found = await window.electronAPI.searchNonSteamGames(
        clean,
        results.map((r) => r.name)
      );
      if (reqId !== nonSteamRequestRef.current) return;
      setNonSteamResults(found || []);
      setNonSteamSearched(true);
    } catch {
      if (reqId !== nonSteamRequestRef.current) return;
      setNonSteamResults([]);
      setNonSteamSearched(true);
    } finally {
      if (reqId === nonSteamRequestRef.current) setNonSteamSearching(false);
    }
  };

  // Clicking an add button first opens the rating/review prompt; the actual
  // add happens when the user confirms in AddGameDetailsModal.
  const handlePick = (result: WishlistSearchResult, status: AddStatus) => {
    setPendingAdd({
      appId: result.appId,
      name: result.name,
      status,
      source: result.source,
      resultKey: getSearchResultKey(result),
      igdbId: result.igdbId,
      releaseYear: result.releaseYear,
      platformLabel: result.platformLabel,
      posterUrl: result.posterUrl,
      bannerUrl: result.bannerUrl,
    });
    setPendingError(null);
  };

  const handleConfirmAdd = async (rating: number | null, notes: string) => {
    if (!pendingAdd || !window.electronAPI?.addWishlistGame) return;
    const key = getSearchResultKey(pendingAdd);
    const isNonSteam = isNonSteamSearchResult(pendingAdd);
    setAddingKey(key);
    setPendingError(null);
    try {
      const created = await window.electronAPI.addWishlistGame({
        title: pendingAdd.name,
        steamId: isNonSteam ? undefined : pendingAdd.appId,
        source: pendingAdd.source,
        posterUrl: pendingAdd.posterUrl,
        bannerUrl: pendingAdd.bannerUrl,
        status: pendingAdd.status,
        user_rating: rating,
        notes,
      });
      setAddedKeys((prev) => ({ ...prev, [key]: pendingAdd.status }));
      setLastAdded({ title: pendingAdd.name, status: pendingAdd.status });
      setPendingAdd(null);
      onAdded?.(created.title || pendingAdd.name);
      // Briefly show success on the row, then close and jump to the new game
      setTimeout(() => {
        onOpenGame?.(created.id);
      }, 700);
    } catch (err: any) {
      setPendingError(formatUserError(err, 'Không thể thêm game vào thư viện'));
    } finally {
      setAddingKey(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-amd-border bg-amd-card shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-amd-border px-6 py-4">
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <BookmarkPlus className="h-5 w-5 text-purple-400" />
            <span>Thêm game từ Steam &amp; Non-Steam</span>
          </h3>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-amd-muted hover:text-white"
            title="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search Bar */}
        <div className="space-y-3 border-b border-amd-border px-6 py-4">
          <div className="relative">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-amd-muted">
              <Search className="h-4 w-4" />
            </div>
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm game Steam hoặc Non-Steam... (VD: Elden Ring, Alan Wake 2, Minecraft)"
              className="w-full rounded-lg border border-amd-border bg-amd-dark py-2.5 pl-10 pr-9 text-sm text-white placeholder-amd-muted outline-none transition-all focus:border-purple-400 focus:ring-1 focus:ring-purple-400"
            />
            {searching && (
              <Loader2 className="absolute inset-y-0 right-3 my-auto h-4 w-4 animate-spin text-purple-400" />
            )}
          </div>
          <p className="text-[10px] text-amd-muted">
            Thêm game muốn chơi hoặc đã phá đảo trước khi dùng GameVault. Game chưa cài vẫn thêm được vào thư viện.
          </p>
        </div>

        {/* Results */}
        <div className="min-h-[200px] flex-1 overflow-y-auto px-6 py-4">
          {addError && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-400">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{addError}</span>
            </div>
          )}

          {lastAdded && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Đã thêm "{lastAdded.title}"
                {lastAdded.status === 'completed'
                  ? ' với trạng thái Đã phá đảo 🏆'
                  : ' vào Chờ chơi (Wishlist) — ảnh bìa & banner đã được tải'}
                .
              </span>
            </div>
          )}

          {query.trim().length < 2 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-purple-400/30 bg-purple-400/10">
                <BookmarkPlus className="h-7 w-7 text-purple-400" />
              </div>
              <p className="text-sm font-bold text-white">Tìm game chờ chơi hoặc đã phá đảo</p>
              <p className="mt-1 max-w-sm text-xs text-amd-muted">
                Nhập ít nhất 2 ký tự để tìm trên Steam, sau đó có thể bấm tìm thêm mục Non-Steam (Epic, PC, Console).
              </p>
            </div>
          ) : searching && results.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10">
              <Loader2 className="h-7 w-7 animate-spin text-purple-400" />
              <p className="mt-2 text-xs text-amd-muted">Đang tìm kiếm trên Steam...</p>
            </div>
          ) : (() => {
            const renderResultRow = (r: WishlistSearchResult) => {
              const rowKey = getSearchResultKey(r);
              const isNonSteam = isNonSteamSearchResult(r);
              const added = addedKeys[rowKey];
              const isAdding = addingKey === rowKey;
              const thumb = getCatalogThumbSrc(r);
              const existing = existingGames.find(
                (g) =>
                  (!isNonSteam && Number(g.steam_id) > 0 && Number(g.steam_id) === Number(r.appId)) ||
                  (normWishlistTitle(g.title) !== '' && normWishlistTitle(g.title) === normWishlistTitle(r.name))
              );
              return (
                <div
                  key={rowKey}
                  className={`flex items-center gap-3 rounded-xl border bg-amd-dark p-2.5 transition-all ${
                    isNonSteam
                      ? 'border-amber-500/25 hover:border-amber-400/55'
                      : 'border-amd-border hover:border-purple-400/50'
                  }`}
                >
                  <div className="h-[52px] w-[93px] shrink-0 overflow-hidden rounded-md border border-amd-border bg-amd-card">
                    {thumb && (
                      <img
                        src={thumb}
                        alt={r.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                        onError={(e) => handleSearchImgError(e, r)}
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-sm font-bold text-white" title={r.name}>
                        {r.name}
                      </p>
                      {isNonSteam && (
                        <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                          Non-Steam
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-amd-muted">
                      {isNonSteam ? formatNonSteamMeta(r) : `Steam AppID: ${r.appId}`}
                    </p>
                  </div>
                  {existing ? (
                    <span className="flex shrink-0 items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-xs font-bold text-sky-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Đã có ({WISHLIST_STATUS_LABELS[existing.status] || existing.status})</span>
                    </span>
                  ) : added ? (
                    <span className="flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-3 py-2 text-xs font-bold text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{added === 'completed' ? 'Đã phá đảo' : 'Đã thêm'}</span>
                    </span>
                  ) : (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        onClick={() => handlePick(r, 'completed')}
                        disabled={isAdding}
                        className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amd-red to-[#e02424] px-3 py-2 text-xs font-bold text-white shadow hover:brightness-110 disabled:opacity-60"
                        title="Đã chơi game này (máy khác) — thêm vào thư viện với trạng thái Đã phá đảo"
                      >
                        <Trophy className="h-3.5 w-3.5" />
                        <span>Đã phá đảo</span>
                      </button>
                      <button
                        onClick={() => handlePick(r, 'backlog')}
                        disabled={isAdding}
                        className="flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-2 text-xs font-bold text-white shadow hover:brightness-110 disabled:opacity-60"
                      >
                        {isAdding ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <BookmarkPlus className="h-3.5 w-3.5" />
                        )}
                        <span>Chờ chơi</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            };
            return (
              <div className="space-y-4">
                {results.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                        Steam
                      </span>
                      <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                        {results.length}
                      </span>
                    </div>
                    <div className="space-y-2">{results.map(renderResultRow)}</div>
                  </div>
                ) : searched ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-amd-border bg-amd-dark/60 py-6 text-center">
                    <Gamepad2 className="mb-2 h-6 w-6 text-amd-muted" />
                    <p className="text-xs font-bold text-white">Không tìm thấy trên Steam</p>
                    <p className="mt-0.5 text-[11px] text-amd-muted">
                      Thử tìm trong mục Non-Steam bên dưới nếu game phát hành trên Epic, PC riêng hoặc Console.
                    </p>
                  </div>
                ) : null}

                {window.electronAPI?.searchNonSteamGames && (
                  <div className="space-y-2 border-t border-amd-border pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                        Non-Steam • Epic, PC, Console
                      </span>
                      {nonSteamSearched && (
                        <span className="rounded border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                          {nonSteamResults.length}
                        </span>
                      )}
                    </div>
                    {!nonSteamSearched && !nonSteamSearching ? (
                      <button
                        type="button"
                        onClick={handleSearchNonSteam}
                        className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-bold text-amber-300 transition-colors hover:bg-amber-500/20 hover:text-amber-200"
                      >
                        <Search className="h-3.5 w-3.5" />
                        <span>Tìm thêm Non-Steam (Epic, Minecraft, Console...)</span>
                      </button>
                    ) : nonSteamSearching ? (
                      <div className="flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amd-dark px-3 py-3 text-xs text-amber-300">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Đang tìm mục Non-Steam...</span>
                      </div>
                    ) : nonSteamResults.length > 0 ? (
                      <div className="space-y-2">{nonSteamResults.map(renderResultRow)}</div>
                    ) : (
                      <p className="text-xs text-amd-muted">
                        Không tìm thấy kết quả Non-Steam cho "{query.trim()}".
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

        {/* Rating/review prompt before the actual add */}
        <AddGameDetailsModal
          pending={pendingAdd}
          busy={addingKey !== null}
          error={pendingError}
          onClose={() => setPendingAdd(null)}
          onConfirm={handleConfirmAdd}
        />
    </div>
  );
};
