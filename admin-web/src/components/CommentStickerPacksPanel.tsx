import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ImagePlus, Loader2, RotateCcw, Save, ShieldAlert, Upload } from 'lucide-react';
import type { CommentStickerPack } from '../../../src/shared/comment-stickers.ts';
import {
  getAdminStickerPacks,
  qualifyAdminStickerUrl,
  saveAdminStickerPack,
  type AdminStickerUpload,
} from '../api.ts';

const COLUMNS = 3;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const MAX_REQUEST_BYTES = 4 * 1024 * 1024 - 16 * 1024;
const OUTPUT_EDGE = 256;
const WEBP_QUALITIES = [0.86, 0.76, 0.66, 0.56, 0.46, 0.36, 0.26, 0.16];

type ImportMode = 'grid' | 'files';
type StickerDraft = AdminStickerUpload & { blob: Blob; previewUrl: string };
type CropCell = {
  bitmap: ImageBitmap;
  x: number;
  y: number;
  width: number;
  height: number;
};

function slugifyGameName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(0)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fileError(files: File[], mode: ImportMode, expected: number): string | null {
  if (files.length === 0) return null;
  if (files.some((file) => !file.type.startsWith('image/'))) {
    return 'Chỉ chọn tệp ảnh PNG, JPEG, WebP, GIF hoặc định dạng ảnh trình duyệt hỗ trợ.';
  }
  const oversized = files.find((file) => file.size > MAX_SOURCE_BYTES);
  if (oversized) return `Ảnh “${oversized.name}” vượt giới hạn 12 MB.`;
  if (mode === 'grid' && files.length !== 1) {
    return 'Chế độ ảnh lưới cần đúng một ảnh sprite sheet. Chọn “Tệp ảnh riêng” để tải nhiều icon cùng lúc.';
  }
  if (mode === 'files' && files.length > expected) {
    return `Chỉ chọn tối đa ${expected} ảnh cho bộ ${expected} icon.`;
  }
  return null;
}

function makeCells(bitmaps: ImageBitmap[], mode: ImportMode, rows: number): CropCell[] {
  if (mode === 'files') {
    return bitmaps.map((bitmap) => ({
      bitmap,
      x: 0,
      y: 0,
      width: bitmap.width,
      height: bitmap.height,
    }));
  }

  const bitmap = bitmaps[0];
  if (!bitmap || bitmap.width < COLUMNS || bitmap.height < rows) {
    throw new Error(`Ảnh lưới cần rộng ít nhất ${COLUMNS} px và cao ít nhất ${rows} px.`);
  }

  const cells: CropCell[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      // Shared integer boundaries partition every source pixel exactly, including uneven dimensions.
      const x = Math.floor((column * bitmap.width) / COLUMNS);
      const right = Math.floor(((column + 1) * bitmap.width) / COLUMNS);
      const y = Math.floor((row * bitmap.height) / rows);
      const bottom = Math.floor(((row + 1) * bitmap.height) / rows);
      if (right <= x || bottom <= y) throw new Error('Kích thước ảnh không đủ để tách lưới icon này.');
      cells.push({ bitmap, x, y, width: right - x, height: bottom - y });
    }
  }
  return cells;
}

async function encodeCell(cell: CropCell, quality: number, maxEdge: number): Promise<Blob> {
  const scale = Math.min(1, maxEdge / cell.width, maxEdge / cell.height);
  const width = Math.max(1, Math.round(cell.width * scale));
  const height = Math.max(1, Math.round(cell.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(cell.bitmap, cell.x, cell.y, cell.width, cell.height, 0, 0, width, height);
  const blob = await new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('Không thể cắt ảnh; hãy thử tệp PNG hoặc JPEG khác.'))),
        'image/webp',
        quality,
      );
    } catch {
      reject(new Error('Không thể đọc ảnh để cắt. Dùng ảnh từ tệp cục bộ, không phải ảnh canvas bên ngoài.'));
    }
  });
  if (blob.type !== 'image/webp') throw new Error('Trình duyệt này chưa xuất được WebP. Hãy thử Chrome hoặc Edge mới nhất.');
  return blob;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không đọc được ảnh WebP đã cắt.'));
    reader.onload = () => {
      if (typeof reader.result !== 'string') reject(new Error('Ảnh WebP không có dữ liệu hợp lệ.'));
      else resolve(reader.result);
    };
    reader.readAsDataURL(blob);
  });
}

function StickerPreview({ pack }: { pack: CommentStickerPack }) {
  if (!pack.stickers.length) {
    return <p className="mt-3 text-xs text-[#8e95a5]">Bộ này chưa có icon nào.</p>;
  }
  return (
    <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-9">
      {pack.stickers.slice(0, 18).map((sticker) => (
        <figure key={sticker.id} className="min-w-0 overflow-hidden rounded-lg border border-[#262b3d] bg-[#0b0d13] p-1.5">
          <div className="flex aspect-square items-center justify-center rounded-md bg-[#161a26] p-1">
            <img
              src={qualifyAdminStickerUrl(pack.id, sticker.id, sticker.asset)}
              alt={sticker.label}
              loading="lazy"
              className="max-h-full max-w-full object-contain"
            />
          </div>
          <figcaption className="mt-1 truncate text-center text-[10px] text-[#8e95a5]" title={sticker.label}>
            {sticker.label}
          </figcaption>
        </figure>
      ))}
      {pack.stickers.length > 18 && (
        <p className="col-span-full text-center text-[11px] text-[#8e95a5]">+{pack.stickers.length - 18} icon khác</p>
      )}
    </div>
  );
}

export const CommentStickerPacksPanel: React.FC = () => {
  const [packs, setPacks] = useState<CommentStickerPack[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [createMode, setCreateMode] = useState(false);
  const [gameName, setGameName] = useState('');
  const [rows, setRows] = useState<3 | 6 | 9>(3);
  const [mode, setMode] = useState<ImportMode>('grid');
  const [files, setFiles] = useState<File[]>([]);
  const [drafts, setDrafts] = useState<StickerDraft[]>([]);
  const [previewKey, setPreviewKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<string[]>([]);
  const generationRef = useRef(0);

  const selectedPack = packs.find((pack) => pack.id === selectedId) ?? null;
  const cleanGameName = createMode ? gameName.trim() : selectedPack?.label ?? '';
  const targetId = createMode ? slugifyGameName(cleanGameName) : selectedPack?.id ?? '';
  const expectedCount = COLUMNS * rows;
  const sourceError = fileError(files, mode, expectedCount);
  const currentKey = JSON.stringify({
    id: targetId,
    label: cleanGameName,
    mode,
    rows,
    files: files.map((file) => [file.name, file.size, file.lastModified]),
  });
  const previewIsCurrent = drafts.length === expectedCount && previewKey === currentKey;
  const idCollision = createMode && packs.some((pack) => pack.id === targetId);

  const clearPreview = () => {
    previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    previewUrlsRef.current = [];
    setDrafts([]);
    setPreviewKey('');
    setConfirmOverwrite(false);
  };

  useEffect(() => {
    let active = true;
    void getAdminStickerPacks()
      .then((result) => {
        if (!active) return;
        setPacks(result);
        setSelectedId(result[0]?.id ?? '');
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Không tải được danh sách bộ icon.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => () => {
    generationRef.current += 1;
    previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  useEffect(() => {
    if (!createMode && selectedPack) {
      setRows(selectedPack.stickers.length === 27 ? 9 : selectedPack.stickers.length === 18 ? 6 : 3);
      clearPreview();
    }
  }, [selectedId, createMode]);

  const eligibleFiles = useMemo(() => !sourceError && files.length > 0, [sourceError, files]);
  const canGenerate = eligibleFiles && (mode === 'grid' ? files.length === 1 : files.length === expectedCount);
  const existingPack = !createMode && Boolean(selectedPack);
  const canSave = previewIsCurrent && Boolean(targetId && cleanGameName) && !idCollision && !sourceError;

  const acceptFiles = (nextFiles: File[]) => {
    setError('');
    setMessage('');
    clearPreview();
    const validation = fileError(nextFiles, mode, expectedCount);
    if (validation) {
      setFiles([]);
      setError(validation);
      return;
    }
    setFiles(nextFiles);
  };

  const generatePreview = async () => {
    if (!canGenerate || sourceError) return;
    setGenerating(true);
    setError('');
    setMessage('');
    clearPreview();
    const generation = ++generationRef.current;
    const bitmaps: ImageBitmap[] = [];
    try {
      for (const file of files) {
        try {
          bitmaps.push(await createImageBitmap(file, { imageOrientation: 'from-image' }));
        } catch {
          throw new Error(`Không đọc được “${file.name}”. Hãy dùng một ảnh PNG, JPEG hoặc WebP hợp lệ.`);
        }
      }
      const cells = makeCells(bitmaps, mode, rows);
      if (cells.length !== expectedCount) {
        throw new Error(`Lưới tạo được ${cells.length}/${expectedCount} ô; hãy kiểm tra số ảnh hoặc kích thước sprite sheet.`);
      }

      let encoded: Blob[] = [];
      let quality = WEBP_QUALITIES[WEBP_QUALITIES.length - 1];
      let maxEdge = OUTPUT_EDGE;
      let total = Number.POSITIVE_INFINITY;
      for (const nextQuality of WEBP_QUALITIES) {
        quality = nextQuality;
        encoded = [];
        for (let index = 0; index < cells.length; index += 1) {
          setProgress(`Đang nén ${index + 1}/${cells.length}…`);
          encoded.push(await encodeCell(cells[index], quality, maxEdge));
        }
        total = encoded.reduce((sum, blob) => sum + 24 + 4 * Math.ceil(blob.size / 3), 0);
        if (total <= MAX_REQUEST_BYTES) break;
      }

      for (let edge = 224; total > MAX_REQUEST_BYTES && edge >= 80; edge -= 32) {
        maxEdge = edge;
        encoded = [];
        for (let index = 0; index < cells.length; index += 1) {
          setProgress(`Đang tối ưu dung lượng ${index + 1}/${cells.length}…`);
          encoded.push(await encodeCell(cells[index], quality, maxEdge));
        }
        total = encoded.reduce((sum, blob) => sum + 24 + 4 * Math.ceil(blob.size / 3), 0);
      }
      if (total > MAX_REQUEST_BYTES) throw new Error('Bộ icon vẫn vượt 4 MB sau khi nén. Hãy chọn ảnh nhẹ hơn hoặc giảm số chi tiết nền.');
      if (generation !== generationRef.current) return;

      const label = cleanGameName;
      const nextDrafts: StickerDraft[] = encoded.map((blob, index) => {
        const previous = selectedPack?.stickers[index];
        const id = previous?.id ?? `sticker-${String(index + 1).padStart(2, '0')}`;
        const scale = Math.min(1, maxEdge / cells[index].width, maxEdge / cells[index].height);
        const width = Math.max(1, Math.round(cells[index].width * scale));
        const height = Math.max(1, Math.round(cells[index].height * scale));
        const previewUrl = URL.createObjectURL(blob);
        previewUrlsRef.current.push(previewUrl);
        return { id, label: previous?.label ?? `${label} · ${String(index + 1).padStart(2, '0')}`, width, height, blob, previewUrl, imageDataUrl: '' };
      });
      setDrafts(nextDrafts);
      setPreviewKey(currentKey);
      setMessage(`Đã cắt ${cells.length} icon WebP · ${maxEdge} px tối đa · ${formatBytes(encoded.reduce((sum, blob) => sum + blob.size, 0))} tổng ảnh · chất lượng ${Math.round(quality * 100)}%.`);
    } catch (reason) {
      if (generation === generationRef.current) setError(reason instanceof Error ? reason.message : 'Không thể cắt bộ icon.');
    } finally {
      bitmaps.forEach((bitmap) => bitmap.close());
      if (generation === generationRef.current) {
        setGenerating(false);
        setProgress('');
      }
    }
  };

  const savePack = async () => {
    if (!canSave || saving) return;
    const packId = targetId;
    const label = cleanGameName;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const stickers = await Promise.all(drafts.map(async ({ id, label: stickerLabel, width, height, blob }) => ({
        id,
        label: stickerLabel,
        width,
        height,
        imageDataUrl: await blobToDataUrl(blob),
      })));
      const request = {
        pack: {
          id: packId,
          label,
          aliases: selectedPack?.aliases ?? [],
          stickers,
        },
      };
      const requestBytes = new TextEncoder().encode(JSON.stringify(request)).byteLength;
      if (requestBytes >= 4 * 1024 * 1024) throw new Error('Dữ liệu tải lên cần nhỏ hơn 4 MB. Hãy giảm chất lượng hoặc chọn icon ít chi tiết hơn.');
      const result = await saveAdminStickerPack(request.pack);
      setPacks(result.packs ?? []);
      setSelectedId(packId);
      setCreateMode(false);
      setGameName('');
      setConfirmOverwrite(false);
      setMessage(`Đã lưu bộ “${label}” với ${stickers.length} icon.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không lưu được bộ icon.');
    } finally {
      setSaving(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (generating || saving) return;
    acceptFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <section className="space-y-4" aria-busy={loading || generating || saving}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">Bộ icon bình luận</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-[#aeb6ca]">
            Cắt sprite sheet hoặc tải nhiều icon cùng lúc. Icon được nén WebP tối đa 256 × 256 px; mỗi ảnh nguồn tối đa 12 MB và cả bộ dưới 4 MB.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200">
          <ShieldAlert className="h-3.5 w-3.5" />
          Chỉ tải lên khi lưu
        </span>
      </div>

      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</p>}
      {message && <p role="status" className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">{message}</p>}

      <div className="grid gap-4 xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.6fr)]">
        <div className="space-y-3 rounded-xl border border-[#262b3d] bg-[#121520] p-4">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="sticker-pack" className="text-xs font-semibold text-[#c6cde0]">Game / bộ icon</label>
            <button
              type="button"
              onClick={() => {
                clearPreview();
                setCreateMode((value) => !value);
                setGameName('');
                setError('');
                setMessage('');
              }}
              disabled={loading || generating || saving}
              className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 disabled:opacity-50"
            >
              {createMode ? 'Chọn bộ hiện có' : '+ Tạo bộ mới'}
            </button>
          </div>

          {createMode ? (
            <div>
              <label htmlFor="sticker-game-name" className="mb-1 block text-[11px] text-[#8e95a5]">Tên game</label>
              <input
                id="sticker-game-name"
                value={gameName}
                maxLength={80}
                onChange={(event) => { clearPreview(); setGameName(event.target.value); setMessage(''); }}
                placeholder="VD: Cyberpunk 2077"
                className="w-full rounded-lg border border-[#30364b] bg-[#0b0d13] px-3 py-2 text-sm text-white outline-none transition focus:border-amber-400"
              />
              <p className="mt-1 break-all font-mono text-[10px] text-[#8e95a5]">
                Mã bộ ổn định: {targetId || 'nhập tên game để tạo mã'}
              </p>
              {idCollision && <p role="alert" className="mt-1 text-[11px] text-red-300">Mã này đã tồn tại. Chọn bộ hiện có để cập nhật.</p>}
            </div>
          ) : (
            <div>
              <select
                id="sticker-pack"
                value={selectedId}
                onChange={(event) => { clearPreview(); setSelectedId(event.target.value); setError(''); setMessage(''); }}
                disabled={loading || !packs.length || generating || saving}
                className="w-full rounded-lg border border-[#30364b] bg-[#0b0d13] px-3 py-2 text-sm text-white outline-none focus:border-amber-400 disabled:opacity-60"
              >
                {!packs.length && <option value="">{loading ? 'Đang tải bộ icon…' : 'Chưa có bộ icon'}</option>}
                {packs.map((pack) => <option key={pack.id} value={pack.id}>{pack.label} · {pack.stickers.length} icon</option>)}
              </select>
              {selectedPack && (
                <p className="mt-1 text-[10px] text-[#8e95a5]">Mã bộ: <span className="font-mono">{selectedPack.id}</span> · icon trong sheet sẽ được thay theo vị trí, icon ngoài sheet vẫn được giữ.</p>
              )}
            </div>
          )}

          <fieldset className="space-y-2">
            <legend className="mb-1 text-[11px] font-semibold text-[#c6cde0]">Cách đọc ảnh</legend>
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#262b3d] bg-[#0e1119] p-2.5">
              <input
                type="radio"
                name="sticker-import-mode"
                checked={mode === 'grid'}
                onChange={() => { clearPreview(); setMode('grid'); setFiles([]); setError(''); }}
                disabled={generating || saving}
                className="mt-0.5 accent-amber-400"
              />
              <span><span className="block text-xs font-semibold text-white">Ảnh sprite sheet dạng lưới</span><span className="text-[10px] text-[#8e95a5]">Một ảnh chứa toàn bộ icon, cắt theo hàng và cột.</span></span>
            </label>
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#262b3d] bg-[#0e1119] p-2.5">
              <input
                type="radio"
                name="sticker-import-mode"
                checked={mode === 'files'}
                onChange={() => { clearPreview(); setMode('files'); setFiles([]); setError(''); }}
                disabled={generating || saving}
                className="mt-0.5 accent-amber-400"
              />
              <span><span className="block text-xs font-semibold text-white">Nhiều tệp icon riêng</span><span className="text-[10px] text-[#8e95a5]">Chọn đúng {expectedCount} ảnh để giữ nguyên thứ tự.</span></span>
            </label>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 text-[11px] font-semibold text-[#c6cde0]">Số ô cắt</legend>
            <div className="grid grid-cols-2 gap-2">
              {([3, 6, 9] as const).map((count) => (
                <label key={count} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs transition ${rows === count ? 'border-amber-400/50 bg-amber-500/10 text-amber-100' : 'border-[#262b3d] bg-[#0e1119] text-[#aeb6ca]'}`}>
                  <input
                    type="radio"
                    name="sticker-grid-rows"
                    checked={rows === count}
                    onChange={() => { clearPreview(); setRows(count); }}
                    disabled={generating || saving}
                    className="accent-amber-400"
                  />
                  3 × {count} · {COLUMNS * count} icon
                </label>
              ))}
            </div>
            <p className="text-[10px] leading-4 text-[#8e95a5]">Lưới mặc định 3 × 3. Chọn số hàng đúng theo sprite sheet; có thể tải 9, 18 hoặc 27 icon.</p>
          </fieldset>

          <div
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
            className="rounded-xl border border-dashed border-[#454d67] bg-[#0e1119] p-4 text-center transition-colors hover:border-amber-400/60"
          >
            <ImagePlus className="mx-auto h-7 w-7 text-amber-300" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-white">Thả ảnh vào đây</p>
            <p className="mt-1 text-[10px] text-[#8e95a5]">
              {mode === 'grid' ? 'Chọn một sprite sheet' : `Chọn ${expectedCount} tệp ảnh`}; mỗi ảnh tối đa 12 MB.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={generating || saving}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#343b52] bg-[#191e2b] px-3 py-1.5 text-xs font-semibold text-[#e2e8f0] hover:border-amber-400/40 hover:text-amber-100 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" /> Chọn ảnh
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              aria-label="Chọn sprite sheet hoặc các ảnh icon"
              onChange={(event) => { acceptFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="min-w-0 truncate text-[#aeb6ca]" title={files.map((file) => file.name).join(', ')}>
              {files.length ? `${files.length} ảnh · ${formatBytes(files.reduce((sum, file) => sum + file.size, 0))}` : 'Chưa chọn ảnh'}
            </span>
            {files.length > 0 && <button type="button" onClick={() => acceptFiles([])} disabled={generating || saving} className="shrink-0 text-[#9da6bd] hover:text-white">Bỏ ảnh</button>}
          </div>

          <button
            type="button"
            onClick={() => void generatePreview()}
            disabled={!canGenerate || generating || saving || loading || idCollision || !targetId}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-3 py-2.5 text-sm font-bold text-black transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
            {generating ? progress || 'Đang xử lý…' : `Tách & xem trước ${expectedCount} icon`}
          </button>
        </div>

        <div className="space-y-4">
          {selectedPack && !createMode && (
            <div className="rounded-xl border border-[#262b3d] bg-[#121520] p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-white">{selectedPack.label}</h3>
                  <p className="mt-0.5 text-[10px] text-[#8e95a5]">Bộ icon hiện có · {selectedPack.stickers.length} biểu cảm</p>
                </div>
                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-200">Server</span>
              </div>
              <StickerPreview pack={selectedPack} />
            </div>
          )}

          <div className="rounded-xl border border-[#262b3d] bg-[#121520] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">Xem trước lưới cắt</h3>
                <p className="mt-0.5 text-[10px] text-[#8e95a5]">{previewIsCurrent ? `${drafts.length}/${expectedCount} icon sẵn sàng · thứ tự trái sang phải, trên xuống dưới.` : `Cần tạo đúng ${expectedCount} icon để xem và lưu.`}</p>
              </div>
              {previewIsCurrent && <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300"><Check className="h-3.5 w-3.5" /> Đã kiểm tra</span>}
            </div>

            {previewIsCurrent ? (
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-9" aria-label={`${drafts.length} icon đã cắt`}>
                {drafts.map((sticker, index) => (
                  <figure key={sticker.id} className="min-w-0 overflow-hidden rounded-lg border border-[#262b3d] bg-[#0b0d13] p-1.5">
                    <div className="flex aspect-square items-center justify-center rounded-md bg-[#161a26] p-1">
                      <img src={sticker.previewUrl} alt={sticker.label} className="max-h-full max-w-full object-contain" />
                    </div>
                    <figcaption className="mt-1 truncate text-center text-[10px] text-[#8e95a5]" title={sticker.label}>{String(index + 1).padStart(2, '0')}</figcaption>
                  </figure>
                ))}
              </div>
            ) : (
              <div className="mt-3 flex min-h-52 items-center justify-center rounded-lg border border-dashed border-[#30364b] bg-[#0e1119] px-4 text-center text-xs text-[#8e95a5]">
                Chọn ảnh, cắt lưới và kiểm tra đủ {expectedCount} icon trước khi tải lên.
              </div>
            )}

            {existingPack && !confirmOverwrite && (
              <p className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[11px] leading-5 text-amber-100/90">
                Khi xác nhận, bộ hiện có sẽ được thay bằng toàn bộ {expectedCount} icon trong bản xem trước.
              </p>
            )}
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              {confirmOverwrite && (
                <button type="button" onClick={() => setConfirmOverwrite(false)} disabled={saving} className="rounded-lg border border-[#343b52] px-3 py-2 text-xs font-semibold text-[#c6cde0] hover:text-white disabled:opacity-50">Quay lại</button>
              )}
              <button
                type="button"
                onClick={() => existingPack && !confirmOverwrite ? setConfirmOverwrite(true) : void savePack()}
                disabled={!canSave || saving || loading}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50 ${confirmOverwrite ? 'bg-red-500 text-white hover:bg-red-400' : 'bg-amber-500 text-black hover:bg-amber-400'}`}
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : confirmOverwrite ? <ShieldAlert className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
                {saving ? 'Đang tải lên…' : confirmOverwrite ? `Xác nhận thay ${expectedCount} icon` : existingPack ? 'Lưu thay thế bộ hiện có' : `Tạo bộ ${expectedCount} icon`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
