import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  FolderOpen,
  Gamepad2,
  Loader2,
  PauseCircle,
  Plus,
  Search,
  Sparkles,
  Star,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import type { Game, GameStatus, WishlistSearchResult } from '../../shared/types.js';
import {
  formatNonSteamMeta,
  getSearchResultKey,
  isNonSteamSearchResult,
} from '../../shared/catalog-search.js';
import { getCatalogThumbSrc, handleNonSteamImgError } from '../utils/catalog-thumb.js';
import { formatUserError } from '../utils/error-messages.ts';

export interface AddGameModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (game: Game) => void;
  onScanLocalGames?: () => void | Promise<void>;
  scanningLocalGames?: boolean;
}

const STEAM_HEADER_CDN_BASE = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps';

const STATUS_DISPLAY: Record<string, string> = {
  playing: 'Đang chơi',
  completed: 'Đã phá đảo',
  backlog: 'Chờ chơi',
  paused: 'Tạm dừng',
  dropped: 'Bỏ dở',
};

const normGameTitle = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const getRatingDescriptor = (r: number | null): string => {
  if (!r || r <= 0) return 'Chưa chấm điểm';
  if (r >= 9.5) return 'Kiệt tác (Masterpiece)';
  if (r >= 8.5) return 'Cực kỳ xuất sắc (Excellent)';
  if (r >= 7.5) return 'Rất hay (Great)';
  if (r >= 6.0) return 'Khá ổn (Good)';
  if (r >= 4.5) return 'Trung bình (Average)';
  return 'Chưa ưng ý';
};

const steamImgFallbacks = (appId: number): string[] => [
  `${STEAM_HEADER_CDN_BASE}/${appId}/header.jpg`,
  `${STEAM_HEADER_CDN_BASE}/${appId}/capsule_231x87.jpg`,
  `${STEAM_HEADER_CDN_BASE}/${appId}/capsule_sm_120.jpg`,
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

const handleSearchResultImgError = (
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
 * Modal thêm game vào thư viện ('Đang chơi'):
 * - Tìm kiếm trực tiếp qua Steam API khi gõ tên game để lấy đúng tên, AppID và ảnh bìa/banner.
 * - Hỗ trợ chọn file .exe trên máy để tự động đọc PE VersionInfo / steam_appid và nhận diện đúng game.
 * - Vẫn hỗ trợ thêm thủ công (game ngoài Steam) nếu không chọn kết quả từ Steam.
 */
export const AddGameModal: React.FC<AddGameModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  onScanLocalGames,
  scanningLocalGames = false,
}) => {
  const [title, setTitle] = useState('');
  const [exeName, setExeName] = useState('');
  const [exePath, setExePath] = useState<string | null>(null);
  const [exeDetectedNote, setExeDetectedNote] = useState<string | null>(null);
  const [status, setStatus] = useState<GameStatus>('playing');
  const [userRating, setUserRating] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [selectedSteam, setSelectedSteam] = useState<WishlistSearchResult | null>(null);
  const [steamResults, setSteamResults] = useState<WishlistSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [nonSteamResults, setNonSteamResults] = useState<WishlistSearchResult[]>([]);
  const [nonSteamSearching, setNonSteamSearching] = useState(false);
  const [nonSteamSearched, setNonSteamSearched] = useState(false);
  const [browsingExe, setBrowsingExe] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existingGames, setExistingGames] = useState<Game[]>([]);

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRequestRef = useRef(0);
  const nonSteamRequestRef = useRef(0);

  // Reset all state cleanly whenever modal opens/closes
  useEffect(() => {
    ++searchRequestRef.current;
    ++nonSteamRequestRef.current;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }

    if (isOpen) {
      setTitle('');
      setExeName('');
      setExePath(null);
      setExeDetectedNote(null);
      setStatus('playing');
      setUserRating(null);
      setNotes('');
      setSelectedSteam(null);
      setSteamResults([]);
      setSearching(false);
      setSearched(false);
      setNonSteamResults([]);
      setNonSteamSearching(false);
      setNonSteamSearched(false);
      setBrowsingExe(false);
      setSubmitting(false);
      setError(null);

      window.electronAPI?.getGames?.({}).then((list) => {
        setExistingGames(Array.isArray(list) ? list : []);
      }).catch(() => {});

      // Defer focus slightly to avoid Chromium Windows modal focus lock
      const focusTimer = setTimeout(() => {
        titleInputRef.current?.focus();
      }, 20);
      return () => clearTimeout(focusTimer);
    }
  }, [isOpen]);

  // Debounced live Steam search as user types
  useEffect(() => {
    const requestId = ++searchRequestRef.current;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }

    ++nonSteamRequestRef.current;
    setNonSteamResults([]);
    setNonSteamSearching(false);
    setNonSteamSearched(false);

    if (!isOpen) return;

    // Skip search while a Steam entry is already locked in
    if (selectedSteam) {
      setSearching(false);
      return;
    }

    const clean = title.trim();
    if (clean.length < 2) {
      setSteamResults([]);
      setSearched(false);
      setSearching(false);
      return;
    }

    if (!window.electronAPI?.searchWishlistGames) {
      setSearching(false);
      return;
    }

    setSearching(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const found = await window.electronAPI.searchWishlistGames!(clean);
        if (requestId !== searchRequestRef.current) return;
        setSteamResults(found || []);
        setSearched(true);
      } catch {
        if (requestId !== searchRequestRef.current) return;
        setSteamResults([]);
        setSearched(true);
      } finally {
        if (requestId === searchRequestRef.current) {
          setSearching(false);
        }
      }
    }, 200);

    return () => {
      ++searchRequestRef.current;
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [title, isOpen, selectedSteam]);

  if (!isOpen) return null;

  const findDuplicateGame = (gameTitle: string, steamAppId?: number | null): Game | undefined => {
    const norm = normGameTitle(gameTitle);
    return existingGames.find((g) => {
      if (steamAppId && steamAppId > 0 && Number(g.steam_id) === Number(steamAppId)) {
        return true;
      }
      return Boolean(norm) && normGameTitle(g.title) === norm;
    });
  };

  const duplicateMatch = findDuplicateGame(
    title.trim(),
    selectedSteam && !isNonSteamSearchResult(selectedSteam) ? selectedSteam.appId : null
  );

  const handlePickSteam = (item: WishlistSearchResult) => {
    const isNonSteam = isNonSteamSearchResult(item);
    const dup = findDuplicateGame(item.name, isNonSteam ? null : item.appId);
    if (dup) {
      setError(`"${dup.title}" đã có trong thư viện (${STATUS_DISPLAY[dup.status] || dup.status}). Hãy mở game đó trong Thư viện để chỉnh sửa.`);
      return;
    }
    setSelectedSteam(item);
    setTitle(item.name);
    setSteamResults([]);
    setSearched(false);
    ++nonSteamRequestRef.current;
    setNonSteamResults([]);
    setNonSteamSearching(false);
    setNonSteamSearched(false);
    setError(null);
  };

  const handleClearSteam = () => {
    setSelectedSteam(null);
    setSteamResults([]);
    setSearched(false);
    ++nonSteamRequestRef.current;
    setNonSteamResults([]);
    setNonSteamSearching(false);
    setNonSteamSearched(false);
    setTimeout(() => titleInputRef.current?.focus(), 0);
  };

  const handleSearchNonSteam = async () => {
    const clean = title.trim();
    if (clean.length < 2 || nonSteamSearching || !window.electronAPI?.searchNonSteamGames) return;
    const reqId = ++nonSteamRequestRef.current;
    setNonSteamSearching(true);
    try {
      const found = await window.electronAPI.searchNonSteamGames(
        clean,
        steamResults.map((r) => r.name)
      );
      if (reqId !== nonSteamRequestRef.current) return;
      setNonSteamResults(found || []);
      setNonSteamSearched(true);
    } catch {
      if (reqId !== nonSteamRequestRef.current) return;
      setNonSteamResults([]);
      setNonSteamSearched(true);
    } finally {
      if (reqId === nonSteamRequestRef.current) {
        setNonSteamSearching(false);
      }
    }
  };

  const handleBrowseExe = async () => {
    if (!window.electronAPI?.browseGameExe || browsingExe || submitting) return;
    setBrowsingExe(true);
    setError(null);
    try {
      const res = await window.electronAPI.browseGameExe();
      if (!res) return;

      setExeName(res.exeName);
      setExePath(res.exePath);

      const hasDetectedTitle =
        Boolean(res.detectedTitle) && res.detectedTitle !== 'Unknown Game';

      if (res.detectedSteamId && res.detectedSteamId > 0) {
        const displayName = hasDetectedTitle
          ? res.detectedTitle
          : res.exeName.replace(/\.exe$/i, '');
        setSelectedSteam({
          appId: res.detectedSteamId,
          name: displayName,
          headerUrl: `${STEAM_HEADER_CDN_BASE}/${res.detectedSteamId}/header.jpg`,
        });
        setTitle(displayName);
        setSteamResults([]);
        setSearched(false);
        setExeDetectedNote(`Đã nhận diện từ .exe (Steam AppID ${res.detectedSteamId})`);
      } else if (hasDetectedTitle) {
        setSelectedSteam(null);
        setTitle(res.detectedTitle);
        setExeDetectedNote(`Đã nhận diện tên game từ .exe: "${res.detectedTitle}" — hãy chọn kết quả Steam bên dưới nếu có`);
      } else {
        setExeDetectedNote(`Đã chọn ${res.exeName}`);
      }
    } catch (err: any) {
      setError(formatUserError(err, 'Không thể đọc thông tin file .exe'));
    } finally {
      setBrowsingExe(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Vui lòng nhập tên hoặc chọn game từ Steam / file .exe');
      return;
    }

    const dup = findDuplicateGame(
      cleanTitle,
      selectedSteam && !isNonSteamSearchResult(selectedSteam) ? selectedSteam.appId : null
    );
    if (dup) {
      setError(`"${dup.title}" đã có trong thư viện (${STATUS_DISPLAY[dup.status] || dup.status}). Không thể thêm trùng hoặc đánh giá lại từ đây.`);
      return;
    }

    if (!window.electronAPI?.createGame) return;

    setSubmitting(true);
    setError(null);

    try {
      let coverUrl: string | null = null;
      let bannerUrl: string | null = null;
      const pickedNonSteam = Boolean(selectedSteam && isNonSteamSearchResult(selectedSteam));
      let resolvedSteamId: number = pickedNonSteam ? -1 : (selectedSteam?.appId ?? -1);

      if (window.electronAPI.searchSteamCovers) {
        try {
          const covers = await window.electronAPI.searchSteamCovers(
            cleanTitle,
            pickedNonSteam ? undefined : selectedSteam?.appId,
            pickedNonSteam
              ? {
                  source: 'igdb',
                  posterUrl: selectedSteam?.posterUrl ?? null,
                  bannerUrl: selectedSteam?.bannerUrl ?? null,
                }
              : undefined
          );
          coverUrl = covers.posterUrl || covers.poster || null;
          bannerUrl = covers.bannerUrl || covers.banner || null;
          if (!pickedNonSteam && resolvedSteamId <= 0 && covers.appId && covers.appId > 0) {
            resolvedSteamId = covers.appId;
          }
        } catch {
          // Offline / lookup timeout — still allow creating the game
        }
      }

      if (pickedNonSteam) {
        if (!coverUrl) coverUrl = selectedSteam?.posterUrl || selectedSteam?.headerUrl || null;
        if (!bannerUrl) bannerUrl = selectedSteam?.bannerUrl || selectedSteam?.headerUrl || null;
      }

      const created = await window.electronAPI.createGame({
        title: cleanTitle,
        exe_name: exeName.trim() || null,
        exe_path: exePath || null,
        steam_id: resolvedSteamId,
        cover_url: coverUrl,
        banner_url: bannerUrl,
        status,
        user_rating: status === 'completed' ? userRating : null,
        notes: status === 'completed' && notes.trim() ? notes.trim() : null,
        playtime_minutes: 0,
      });

      onCreated(created);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/UNIQUE constraint/i.test(msg)) {
        setError(`"${cleanTitle}" đã có trong thư viện của bạn.`);
      } else {
        setError(formatUserError(err, 'Lỗi khi tạo trò chơi'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-lg rounded-2xl border border-amd-border bg-amd-card p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-amd-border pb-3">
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <Plus className="h-5 w-5 text-amd-red" />
            <span>Thêm trò chơi mới</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1 text-amd-muted hover:text-white disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-400">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {onScanLocalGames && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs">
            <div className="min-w-0">
              <p className="font-bold text-emerald-300">Có game đã cài sẵn trên máy?</p>
              <p className="text-[11px] text-amd-muted">
                Cố gắng quét từ Steam, Epic, GOG, Riot, Xbox &amp; Windows/GPU. Game ngoài Steam &amp; Epic có thể không quét được sẵn — app sẽ tự động phát hiện khi bạn mở game (như Discord).
              </p>
            </div>
            <button
              type="button"
              disabled={scanningLocalGames || submitting}
              onClick={() => {
                onClose();
                void onScanLocalGames();
              }}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-600/25 px-3 py-1.5 font-bold text-emerald-200 transition-colors hover:bg-emerald-600 hover:text-white disabled:opacity-50"
            >
              {scanningLocalGames ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>Quét tự động</span>
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4 text-xs">
          {/* File .exe picker (auto-detects game name & Steam AppID) */}
          <div>
            <label className="mb-1 block font-semibold text-amd-muted">
              File thực thi .exe (chọn để tự nhận diện game & theo dõi giờ chơi):
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={exeName}
                onChange={(e) => {
                  setExeName(e.target.value);
                  setExePath(null);
                  setExeDetectedNote(null);
                }}
                placeholder="Ví dụ: Cyberpunk2077.exe, eldenring.exe"
                className="min-w-0 flex-1 rounded-lg border border-amd-border bg-amd-dark px-3 py-2 font-mono text-white outline-none focus:border-amd-red"
              />
              <button
                type="button"
                onClick={handleBrowseExe}
                disabled={browsingExe || submitting}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-amd-border bg-[#1e2230] px-3 py-2 font-semibold text-white transition-colors hover:border-amd-red hover:bg-[#262b3d] disabled:opacity-50"
              >
                {browsingExe ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5 text-amd-red" />
                )}
                <span>Chọn file .exe</span>
              </button>
            </div>
            {exeDetectedNote && (
              <p className="mt-1.5 text-[11px] text-emerald-400">{exeDetectedNote}</p>
            )}
          </div>

          {/* Selected Game Preview */}
          {selectedSteam ? (() => {
            const selectedIsNonSteam = isNonSteamSearchResult(selectedSteam);
            const selectedThumb = getCatalogThumbSrc(selectedSteam);
            return (
            <div className={`rounded-xl border p-3 ${
              selectedIsNonSteam
                ? 'border-amber-500/40 bg-amber-500/10'
                : 'border-emerald-500/35 bg-emerald-500/10'
            }`}>
              <div className="flex items-center gap-3">
                <div className="h-12 w-24 shrink-0 overflow-hidden rounded-lg border border-amd-border bg-amd-dark">
                  {selectedThumb && (
                    <img
                      src={selectedThumb}
                      alt={selectedSteam.name}
                      onError={(e) => handleSearchResultImgError(e, selectedSteam)}
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className={`flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide ${
                    selectedIsNonSteam ? 'text-amber-300' : 'text-emerald-400'
                  }`}>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {selectedIsNonSteam
                        ? `NON-STEAM (${formatNonSteamMeta(selectedSteam)})`
                        : `Đã liên kết Steam (AppID: ${selectedSteam.appId})`}
                    </span>
                  </div>
                  <p className="truncate text-sm font-bold text-white">{selectedSteam.name}</p>
                </div>
                <button
                  type="button"
                  onClick={handleClearSteam}
                  disabled={submitting}
                  className="rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1 text-[11px] font-semibold text-amd-muted hover:text-white"
                >
                  Đổi
                </button>
              </div>
            </div>
            );
          })() : (
            <div>
              <label className="mb-1 flex items-center justify-between font-semibold text-amd-muted">
                <span>Tìm trên Steam hoặc nhập tên game (*):</span>
                {searching && (
                  <span className="flex items-center gap-1 text-[11px] text-amd-red">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>Đang tìm Steam...</span>
                  </span>
                )}
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-amd-muted" />
                <input
                  ref={titleInputRef}
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Gõ tên game (Steam, Epic, Minecraft, Valorant...)..."
                  className="w-full rounded-lg border border-amd-border bg-amd-dark py-2 pl-9 pr-3 text-white outline-none focus:border-amd-red"
                />
              </div>

              {/* Steam (Primary) + On-demand Non-Steam Dropdown */}
              {title.trim().length >= 2 &&
                (steamResults.length > 0 || nonSteamResults.length > 0 || nonSteamSearching || nonSteamSearched || searched) && (() => {
                const renderRow = (item: WishlistSearchResult) => {
                  const isNonSteam = isNonSteamSearchResult(item);
                  const dup = findDuplicateGame(item.name, isNonSteam ? null : item.appId);
                  const thumb = getCatalogThumbSrc(item);
                  return (
                    <button
                      key={getSearchResultKey(item)}
                      type="button"
                      disabled={Boolean(dup)}
                      onClick={() => handlePickSteam(item)}
                      className={`flex w-full items-center gap-3 rounded-lg p-1.5 text-left transition-colors ${
                        dup ? 'opacity-65 cursor-not-allowed bg-amd-card/60' : 'hover:bg-[#1e2230]'
                      }`}
                    >
                      <div className="h-9 w-16 shrink-0 overflow-hidden rounded border border-amd-border bg-amd-card">
                        {thumb && (
                          <img
                            src={thumb}
                            alt={item.name}
                            onError={(e) => handleSearchResultImgError(e, item)}
                            className="h-full w-full object-cover"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate font-semibold text-white">{item.name}</p>
                          {isNonSteam && (
                            <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
                              Non-Steam
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-amd-muted">
                          {isNonSteam ? formatNonSteamMeta(item) : `Steam AppID: ${item.appId}`}
                        </p>
                      </div>
                      {dup ? (
                        <span className="shrink-0 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                          Đã có ({STATUS_DISPLAY[dup.status] || dup.status})
                        </span>
                      ) : (
                        <span className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                          isNonSteam
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-amd-red/15 text-amd-red'
                        }`}>
                          Chọn
                        </span>
                      )}
                    </button>
                  );
                };
                return (
                  <div className="mt-2 max-h-64 space-y-2 overflow-y-auto rounded-xl border border-amd-border bg-amd-dark p-1.5">
                    {steamResults.length > 0 ? (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-sky-400">
                          <span>Steam</span>
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px]">{steamResults.length}</span>
                        </div>
                        {steamResults.map(renderRow)}
                      </div>
                    ) : searched && !searching ? (
                      <p className="px-2 py-1.5 text-[11px] text-amd-muted">
                        Không thấy trên Steam.
                      </p>
                    ) : null}

                    {window.electronAPI?.searchNonSteamGames && (
                      <div className="space-y-1.5 border-t border-amd-border/80 pt-2">
                        <div className="flex items-center justify-between px-2 text-[10px] font-bold uppercase tracking-wider text-amber-400">
                          <span>Non-Steam • Epic, PC, Console</span>
                          {nonSteamSearched && (
                            <span className="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[9px]">
                              {nonSteamResults.length}
                            </span>
                          )}
                        </div>
                        {!nonSteamSearched && !nonSteamSearching ? (
                          <div className="px-1 pb-1">
                            <button
                              type="button"
                              onClick={handleSearchNonSteam}
                              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-bold text-amber-300 transition-colors hover:bg-amber-500/20 hover:text-amber-200"
                            >
                              <Search className="h-3.5 w-3.5" />
                              <span>Tìm thêm Non-Steam (Epic, Minecraft, Console...)</span>
                            </button>
                          </div>
                        ) : nonSteamSearching ? (
                          <div className="flex items-center gap-2 px-2 py-1.5 text-[11px] text-amber-300">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Đang tìm mục Non-Steam...</span>
                          </div>
                        ) : nonSteamResults.length > 0 ? (
                          nonSteamResults.map(renderRow)
                        ) : (
                          <p className="px-2 pb-1 text-[11px] text-amd-muted">
                            Không thấy game Non-Steam phù hợp — bạn vẫn có thể bấm "Thêm vào Thư viện" để thêm thủ công.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {searched && !searching && steamResults.length === 0 && nonSteamSearched && nonSteamResults.length === 0 && title.trim().length >= 2 && (
                <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amd-muted">
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  <span>Vẫn có thể bấm "Thêm vào Thư viện" để tự thêm thủ công.</span>
                </p>
              )}
            </div>
          )}

          <div>
            <label className="mb-1.5 block font-semibold text-amd-muted">Trạng thái ban đầu:</label>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {[
                {
                  value: 'playing' as GameStatus,
                  label: 'Gần đây',
                  icon: Gamepad2,
                  activeClass: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-400',
                },
                {
                  value: 'backlog' as GameStatus,
                  label: 'Wishlist (Chờ chơi)',
                  icon: BookmarkPlus,
                  activeClass: 'border-purple-500/60 bg-purple-500/15 text-purple-400',
                },
                {
                  value: 'completed' as GameStatus,
                  label: 'Đã phá đảo',
                  icon: Trophy,
                  activeClass: 'border-amber-500/60 bg-amber-500/15 text-amber-400',
                },
                {
                  value: 'paused' as GameStatus,
                  label: 'Tạm dừng',
                  icon: PauseCircle,
                  activeClass: 'border-sky-500/60 bg-sky-500/15 text-sky-400',
                },
                {
                  value: 'dropped' as GameStatus,
                  label: 'Bỏ dở',
                  icon: XCircle,
                  activeClass: 'border-rose-500/60 bg-rose-500/15 text-rose-400',
                },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = status === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setStatus(opt.value)}
                    disabled={submitting}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-left text-[11px] font-semibold transition-colors ${
                      active
                        ? opt.activeClass
                        : 'border-amd-border bg-amd-dark text-amd-muted hover:border-[#3b4156] hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {status === 'completed' && (
            <div className="space-y-2.5 rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-amber-300">
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                  <span>Điểm đánh giá (tuỳ chọn):</span>
                </span>
                <div className="flex items-center gap-2">
                  <span className={`text-sm font-black ${userRating && userRating > 0 ? 'text-amber-400' : 'text-amd-muted'}`}>
                    {userRating && userRating > 0 ? `${userRating} / 10` : 'Chưa chấm'}
                  </span>
                  {userRating && userRating > 0 && (
                    <button
                      type="button"
                      onClick={() => setUserRating(null)}
                      className="text-[10px] text-amd-muted underline hover:text-amd-red"
                    >
                      (Xóa)
                    </button>
                  )}
                </div>
              </div>

              {/* 10-Star Interactive Picker */}
              <div className="flex items-center justify-between gap-0.5 py-0.5">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((star) => (
                  <button
                    key={star}
                    type="button"
                    disabled={submitting}
                    onClick={() => setUserRating(star)}
                    className="p-0.5 transition-transform hover:scale-125 focus:outline-none"
                    title={`Chấm ${star} điểm`}
                  >
                    <Star
                      className={`h-5 w-5 ${
                        userRating !== null && userRating >= star
                          ? 'fill-amber-400 text-amber-400'
                          : 'text-amd-border hover:text-amber-300'
                      }`}
                    />
                  </button>
                ))}
              </div>

              {/* Smooth 0.5-step Slider */}
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min="1"
                  max="10"
                  step="0.5"
                  disabled={submitting}
                  value={userRating && userRating > 0 ? userRating : 7.5}
                  onChange={(e) => setUserRating(parseFloat(e.target.value))}
                  className="h-1.5 flex-1 cursor-pointer appearance-none rounded bg-amd-dark accent-amber-400 outline-none"
                />
                <span className="shrink-0 text-[10px] font-medium italic text-amd-muted">
                  {getRatingDescriptor(userRating)}
                </span>
              </div>

              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ghi chú / cảm nhận về game (không bắt buộc)..."
                className="w-full resize-none rounded-lg border border-amd-border bg-amd-dark px-2.5 py-1.5 text-white outline-none focus:border-amber-400"
              />
            </div>
          )}

          {duplicateMatch && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                Game <strong>{duplicateMatch.title}</strong> đã có trong thư viện ({STATUS_DISPLAY[duplicateMatch.status] || duplicateMatch.status}). Hãy mở game đó trong Thư viện để cập nhật trạng thái hoặc điểm đánh giá.
              </span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-amd-border pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-amd-border bg-amd-dark px-3 py-1.5 font-semibold text-amd-muted hover:text-white disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting || Boolean(duplicateMatch)}
              className="flex items-center gap-1.5 rounded-lg bg-amd-red px-4 py-1.5 font-bold text-white shadow hover:brightness-110 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              <span>{submitting ? 'Đang lấy thông tin & thêm...' : 'Thêm vào Thư viện'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
