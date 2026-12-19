import type { CommunityAdapter } from "../../shared/community.ts";
import { localProfilePresetUrl } from "./profile-presets.ts";

export const DEFAULT_WORKER_API_BASE =
  "https://api.gametracking.id.vn";

const IGDB_PROXY_URL_RE =
  /^https:\/\/images\.igdb\.com\/igdb\/image\/upload\/(t_cover_big_2x|t_cover_big|t_1080p|t_720p)\/([a-z0-9_]{4,32}\.jpg)$/i;

export function proxyIgdbImageUrl(
  url: string,
  base: string = DEFAULT_WORKER_API_BASE,
): string | null {
  const igdbMatch = url.trim().match(IGDB_PROXY_URL_RE);
  if (!igdbMatch) return null;
  return `${base.replace(/\/$/, "")}/api/community/igdb-image/${igdbMatch[1]}/${igdbMatch[2]}`;
}

export function qualifyCommunityUrl(base: string, url: string): string {
  if (!url) return "";
  const preset = localProfilePresetUrl(url);
  if (preset) return preset;
  const proxiedIgdb = proxyIgdbImageUrl(url, base);
  if (proxiedIgdb) return proxiedIgdb;
  if (url.startsWith("/")) return `${base.replace(/\/$/, "")}${url}`;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

export function buildGameHubCoverCandidates(
  publicBase: string,
  input: {
    gameCoverUrl?: string | null;
    requirementsCoverUrl?: string | null;
    fallbackCoverUrl?: string | null;
    steamId?: number | null;
  },
): string[] {
  const candidates: string[] = [];
  const push = (raw?: string | null) => {
    if (!raw) return;
    const qualified = qualifyCommunityUrl(publicBase, raw);
    if (qualified && !candidates.includes(qualified)) {
      candidates.push(qualified);
    }
  };

  if (input.requirementsCoverUrl?.startsWith("/api/images/")) {
    push(input.requirementsCoverUrl);
  }
  push(input.gameCoverUrl);
  push(input.requirementsCoverUrl);
  push(input.fallbackCoverUrl);
  if (input.steamId && input.steamId > 0) {
    push(
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${input.steamId}/header.jpg`,
    );
  }
  return candidates;
}

export function shareUrl(
  base: string,
  kind: "game" | "post" | "profile",
  id: string,
  title?: string,
): string {
  const params = new URLSearchParams({
    [kind]: id,
  });
  if (title) params.set("title", title);
  return `${base.replace(/\/$/, "")}/community/?${params}`;
}

export function communityError(error: unknown): string {
  const message = String((error as Error)?.message || error);
  console.error("[community]", error);
  if (/top-right account menu/.test(message))
    return "Hãy đăng nhập ở góc trên bên phải của ứng dụng.";
  if (/Route not found/.test(message))
    return "Máy chủ cộng đồng chưa sẵn sàng. Hãy thử kết nối lại sau.";
  if (/Sign in|401|Chưa đăng nhập/.test(message))
    return "Bạn cần đăng nhập để thực hiện thao tác này.";
  if (/restricted|403/.test(message))
    return "Tài khoản không có quyền thực hiện thao tác này.";
  if (/Too many|429/.test(message))
    return "Bạn thao tác hơi nhanh. Hãy đợi một chút rồi thử lại.";
  if (/not found|404/.test(message)) return "Nội dung không còn khả dụng.";
  if (/Steam/.test(message))
    return "Chưa tải được dữ liệu Steam. Bạn có thể thử lại.";
  if (/snapshot|graphics context/.test(message))
    return "Phiên này chưa có đủ cấu hình và độ phân giải. Hãy đo phiên mới hoặc dùng kết quả tự khai báo.";
  if (/completed/.test(message))
    return "Hãy đánh dấu game đã hoàn thành trước khi chia sẻ kết quả.";
  if (/size|large|413/.test(message))
    return "Nội dung hoặc ảnh vượt giới hạn. Hãy chọn nội dung nhỏ hơn.";
  if (/configur|configuration/.test(message))
    return "Chưa nhận diện được file cấu hình phù hợp. Bạn có thể chọn file thủ công.";
  if (/Selected uploads changed|\b409\b/i.test(message))
    return "Xung đột tạm thời khi đăng bài. Vui lòng thử lại.";
  return "Không thực hiện được yêu cầu. Hãy kiểm tra kết nối rồi thử lại.";
}

const POST_IMAGE_BUDGET = 600 * 1024;
const SINGLE_IMAGE_BUDGET = 320 * 1024;

export async function compressCommunityImage(
  file: File,
  budget = SINGLE_IMAGE_BUDGET,
): Promise<File> {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 20 * 1024 * 1024
  )
    throw new Error("Invalid image size");
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot prepare image");
    let mime = "image/webp";
    const encode = (quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));

    // Always resample the original. Lowering quality too far blurs game HUDs.
    for (let attempt = 0; attempt < 8; attempt++) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      if (mime === "image/jpeg") {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let blob = await encode(attempt === 0 ? 0.88 : 0.83);
      if ((!blob || blob.type !== mime) && mime === "image/webp") {
        mime = "image/jpeg";
        continue;
      }
      if (!blob || blob.type !== mime) throw new Error("Cannot encode image");
      const farOverBudget = blob.size > budget * (attempt === 0 ? 1.8 : 1.4);
      for (const quality of attempt === 0 ? [0.83, 0.78] : [0.78]) {
        if (blob.size <= budget || farOverBudget) break;
        blob = await encode(quality);
        if (!blob || blob.type !== mime) throw new Error("Cannot encode image");
      }
      if (blob.size <= budget) {
        const name = mime === "image/webp" ? "screenshot.webp" : "screenshot.jpg";
        return new File([blob], name, { type: mime });
      }
      // Estimate the next dimensions from the measured bytes per pixel.
      const estimatedSize = farOverBudget && attempt === 0 ? blob.size * 0.77 : blob.size;
      scale *= Math.max(0.55, Math.min(0.93, Math.sqrt(budget / estimatedSize)));
    }
    throw new Error("Image is too large");
  } finally {
    bitmap.close();
  }
}

export async function uploadPostImages(
  api: CommunityAdapter,
  files: File[],
): Promise<string[]> {
  if (files.length > 5) throw new Error("Select at most five images");
  // Smaller inputs go first so detailed shots can use the spare bytes.
  const queue = files.map((file, index) => ({ file, index }));
  queue.sort((a, b) => a.file.size - b.file.size);
  const prepared: File[] = [];
  let remaining = POST_IMAGE_BUDGET;
  for (const [i, { file, index }] of queue.entries()) {
    const budget = Math.min(
      SINGLE_IMAGE_BUDGET,
      Math.floor(remaining / (files.length - i)),
    );
    prepared[index] = await compressCommunityImage(file, budget);
    remaining -= prepared[index].size;
  }

  const keys: string[] = [];
  try {
    for (const image of prepared) keys.push((await api.upload(image)).key);
    return keys;
  } catch (error) {
    await Promise.allSettled(
      keys.map((k) =>
        api.request(`/uploads/${encodeURIComponent(k)}`, "DELETE"),
      ),
    );
    throw error;
  }
}

export function minutesLabel(minutes: number): string {
  const m = Math.max(0, Math.round(minutes || 0));
  const hours = Math.floor(m / 60);
  const remainder = m % 60;
  const hourText = `${hours.toLocaleString("vi-VN")} giờ`;
  if (hours < 1) return `${remainder} phút`;
  if (remainder === 0) return hourText;
  return `${hourText} ${remainder} phút`;
}

export function parseCommunityDate(raw?: string | null): Date | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const iso = trimmed.includes("T")
    ? trimmed
    : `${trimmed.replace(" ", "T")}Z`;
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d : null;
}

export function formatCommunityDate(raw?: string | null): string {
  const d = parseCommunityDate(raw);
  if (!d) return "";
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatRelativeTime(raw?: string | null): string {
  const d = parseCommunityDate(raw);
  if (!d) return "";
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return "Vừa xong";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ngày trước`;
  return d.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export interface SpecRow {
  label: string;
  value: string;
}

const SPEC_LABELS: Array<[RegExp, string]> = [
  [/^(OS|Hệ điều hành)$/i, "Hệ điều hành"],
  [/^(Processor|CPU|Vi xử lý)$/i, "CPU"],
  [/^(Memory|RAM|Bộ nhớ)$/i, "RAM"],
  [/^(Graphics|Video Card|GPU|Đồ họa)$/i, "GPU"],
  [/^DirectX$/i, "DirectX"],
  [/^(Storage|Hard Drive|Disk Space|Dung lượng)$/i, "Dung lượng"],
  [/^(Network|Internet)$/i, "Mạng"],
  [/^(Sound Card|Audio)$/i, "Âm thanh"],
  [/^(Additional Notes|Notes)$/i, "Ghi chú"],
];

export function parseSteamRequirements(raw?: string | null): SpecRow[] {
  if (!raw || !raw.trim()) return [];
  const cleaned = raw
    .replace(/^(Minimum|Recommended)\s*:?\s*/i, "")
    .replace(
      /\s+(OS|Processor|Memory|Graphics|Video Card|DirectX|Storage|Hard Drive|Network|Sound Card|Additional Notes)\s*:/gi,
      "\n$1:",
    );
  const lines = cleaned
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(Minimum|Recommended):?$/i.test(l));

  const rows: SpecRow[] = [];
  for (const line of lines) {
    const match = line.match(/^([A-Za-zÀ-ỹ0-9 ]{2,28}):\s*(.+)$/);
    if (match) {
      const rawKey = match[1].trim();
      const mapped =
        SPEC_LABELS.find(([re]) => re.test(rawKey))?.[1] || rawKey;
      rows.push({ label: mapped, value: match[2].trim() });
    } else if (rows.length > 0) {
      rows[rows.length - 1].value += ` ${line}`;
    } else {
      rows.push({ label: "Thông tin", value: line });
    }
  }
  return rows;
}

/**
 * Converts IPC-returned base64 image payloads into browser File objects.
 */
export function base64ImagesToFiles(
  images: Array<{ name: string; mimeType: string; dataBase64: string }>,
): File[] {
  return images.map((img) => {
    const bin = atob(img.dataBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], img.name, { type: img.mimeType });
  });
}
