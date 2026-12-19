// Re-enable alongside DISCORD_ENABLED=true on the Worker.
export const DISCORD_ENABLED = false;
export const DISCORD_ID_RE = /^\d{17,20}$/;

const DISCORD_WEBHOOK_PATH_RE =
  /^\/api(?:\/v\d+)?\/webhooks\/\d{17,20}\/[A-Za-z0-9._-]+$/;
const DISCORD_INVITE_GG_PATH_RE = /^\/[A-Za-z0-9-]+$/;
const DISCORD_INVITE_COM_PATH_RE = /^\/invite\/[A-Za-z0-9-]+$/;

const DISCORD_INVITE_GG_HOSTS = new Set(["discord.gg", "www.discord.gg"]);
const DISCORD_INVITE_COM_HOSTS = new Set([
  "discord.com",
  "www.discord.com",
  "ptb.discord.com",
  "canary.discord.com",
]);
const DISCORD_WEBHOOK_HOSTS = new Set([
  "discord.com",
  "ptb.discord.com",
  "canary.discord.com",
]);

export interface DiscordWebhookParticipant {
  uid?: string;
  nickname: string;
  discordId?: string | null;
  avatarUrl?: string | null;
}

export interface DiscordActivityWebhookInput {
  gameTitle: string;
  gameKey?: string | null;
  steamId?: number | null;
  coverUrl?: string | null;
  bannerUrl?: string | null;
  brandIconUrl?: string | null;
  communityUrl?: string | null;
  broadcastAll?: boolean;
  isDirectMessage?: boolean;
  sender: DiscordWebhookParticipant;
  recipients: readonly DiscordWebhookParticipant[];
  note?: string | null;
}

export interface DiscordWebhookEmbed {
  title?: string;
  url?: string;
  description?: string;
  color?: number;
  author?: {
    name: string;
    icon_url?: string;
    url?: string;
  };
  thumbnail?: { url: string };
  image?: { url: string };
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  footer?: { text: string; icon_url?: string };
  timestamp?: string;
}

export interface DiscordWebhookPayload {
  username?: string;
  avatar_url?: string;
  content: string;
  allowed_mentions: {
    parse: Array<"everyone">;
    users: string[];
  };
  embeds?: DiscordWebhookEmbed[];
}

export type DiscordBotMessagePayload = Pick<
  DiscordWebhookPayload,
  "content" | "embeds" | "allowed_mentions"
>;

export function normalizeDiscordId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return DISCORD_ID_RE.test(trimmed) ? trimmed : null;
}

export function isValidDiscordId(value: unknown): value is string {
  return normalizeDiscordId(value) !== null;
}

export function isAllowedDiscordInviteUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  if (DISCORD_INVITE_GG_HOSTS.has(host)) {
    if (!DISCORD_INVITE_GG_PATH_RE.test(parsed.pathname)) return null;
  } else if (DISCORD_INVITE_COM_HOSTS.has(host)) {
    if (!DISCORD_INVITE_COM_PATH_RE.test(parsed.pathname)) return null;
  } else {
    return null;
  }
  const normalized = parsed.toString();
  return normalized.length <= 200 ? normalized : null;
}

export function isAllowedDiscordWebhookUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (parsed.hash) return null;
  const host = parsed.hostname.toLowerCase();
  if (!DISCORD_WEBHOOK_HOSTS.has(host)) return null;
  if (!DISCORD_WEBHOOK_PATH_RE.test(parsed.pathname)) return null;
  return `${parsed.origin}${parsed.pathname}`;
}

export function plainDiscordText(value: string, maxLen = 120): string {
  const limit = Number.isFinite(maxLen) ? Math.max(0, Math.floor(maxLen)) : 120;
  return String(value ?? "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit)
    .trim()
    .replace(/@/g, "@\u200b");
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) {
    return true;
  }
  if (h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) {
    return true;
  }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function sanitizeDiscordAssetUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (isPrivateOrLocalHostname(parsed.hostname)) return null;
  if (parsed.pathname.toLowerCase().endsWith(".svg")) return null;
  const normalized = parsed.toString();
  return normalized.length <= 500 ? normalized : null;
}

export function escapeDiscordText(value: string, maxLen = 120): string {
  const limit = Number.isFinite(maxLen) ? Math.max(0, Math.floor(maxLen)) : 120;
  const normalized = String(value ?? "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit)
    .trim();

  return normalized
    .replace(/[\\<>*_~`|]/g, "\\$&")
    .replace(/@/g, "@\u200b");
}

function trimSafeEscaped(escaped: string, maxLen: number): string {
  if (escaped.length <= maxLen) return escaped;
  let cut = escaped.slice(0, maxLen);
  let backslashes = 0;
  for (let i = cut.length - 1; i >= 0 && cut[i] === "\\"; i -= 1) {
    backslashes += 1;
  }
  if (backslashes % 2 === 1) {
    cut = cut.slice(0, -1);
  }
  return cut.trimEnd();
}

export function formatDiscordRecipient(input: {
  discordId?: string | null;
  nickname: string;
}): { text: string; discordId: string | null } {
  const normalizedId = normalizeDiscordId(input.discordId);
  if (normalizedId) {
    return {
      text: `<@${normalizedId}>`,
      discordId: normalizedId,
    };
  }
  const escapedName =
    trimSafeEscaped(escapeDiscordText(input.nickname || "", 60), 120) ||
    "Player";
  return {
    text: `**${escapedName}**`,
    discordId: null,
  };
}

function packDiscordRecipients(
  items: readonly { text: string; discordId: string | null }[],
  maxLen: number,
  prioritizeLinkedOnOverflow = false,
): { text: string; discordIds: string[] } {
  if (items.length === 0) {
    return { text: "**người đang chơi**", discordIds: [] };
  }

  const fullText = items.map((item) => item.text).join(", ");
  if (fullText.length <= maxLen) {
    return {
      text: fullText,
      discordIds: items
        .map((item) => item.discordId)
        .filter((id): id is string => Boolean(id)),
    };
  }

  const ordered = prioritizeLinkedOnOverflow
    ? [
        ...items.filter((item) => item.discordId !== null),
        ...items.filter((item) => item.discordId === null),
      ]
    : items;

  const includedTexts: string[] = [];
  const includedDiscordIds: string[] = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i];
    const remainingAfter = ordered.length - (i + 1);
    const suffix =
      remainingAfter > 0 ? `, và ${remainingAfter} người khác` : "";
    const prefix = includedTexts.length > 0 ? `${includedTexts.join(", ")}, ` : "";
    const candidate = `${prefix}${item.text}${suffix}`;
    if (candidate.length <= maxLen) {
      includedTexts.push(item.text);
      if (item.discordId) includedDiscordIds.push(item.discordId);
      continue;
    }

    if (includedTexts.length === 0) {
      const budget = Math.max(1, maxLen - suffix.length);
      const fallback = trimSafeEscaped(item.text, budget);
      return {
        text: `${fallback}${suffix}`.slice(0, maxLen),
        discordIds:
          item.discordId && fallback === item.text ? [item.discordId] : [],
      };
    }
    break;
  }

  const remaining = ordered.length - includedTexts.length;
  const suffix = remaining > 0 ? `, và ${remaining} người khác` : "";
  return {
    text: `${includedTexts.join(", ")}${suffix}`.slice(0, maxLen),
    discordIds: includedDiscordIds,
  };
}

function buildDiscordActivityPayload(
  mode: "invite" | "stream_request",
  input: DiscordActivityWebhookInput,
): DiscordWebhookPayload {
  const plainSenderName =
    plainDiscordText(input.sender?.nickname || "", 60) || "Player";
  const senderName =
    trimSafeEscaped(escapeDiscordText(input.sender?.nickname || "", 60), 120) ||
    "Player";
  const senderDisplay = `**${senderName}**`;

  const formattedRecipients = (input.recipients || []).map((recipient) =>
    formatDiscordRecipient({
      discordId: recipient.discordId,
      nickname: recipient.nickname,
    }),
  );

  const plainGameTitle =
    plainDiscordText(input.gameTitle || "", 120) || "Game";
  const safeTitle =
    trimSafeEscaped(escapeDiscordText(input.gameTitle || "", 120), 200) ||
    "Game";
  const safeNote = trimSafeEscaped(escapeDiscordText(input.note || "", 200), 400);

  const steamId =
    typeof input.steamId === "number" &&
    Number.isInteger(input.steamId) &&
    input.steamId > 0
      ? input.steamId
      : null;

  const safeBrandIcon = sanitizeDiscordAssetUrl(input.brandIconUrl);
  const safeAuthorIcon =
    sanitizeDiscordAssetUrl(input.sender?.avatarUrl) || safeBrandIcon;
  const safeBannerUrl = sanitizeDiscordAssetUrl(input.bannerUrl);
  const safeCoverUrl = sanitizeDiscordAssetUrl(input.coverUrl);
  const safeCommunityUrl = sanitizeDiscordAssetUrl(input.communityUrl);
  const steamStoreUrl = steamId
    ? `https://store.steampowered.com/app/${steamId}`
    : null;
  const safeActionUrl = safeCommunityUrl || steamStoreUrl;
  const mainImageUrl = safeBannerUrl || safeCoverUrl;
  const thumbUrl =
    safeCoverUrl && mainImageUrl && safeCoverUrl !== mainImageUrl
      ? safeCoverUrl
      : null;

  const isInvite = mode === "invite";
  const isBroadcastAll = isInvite && input.broadcastAll === true;
  const isDirectMessage = !isBroadcastAll && input.isDirectMessage === true;

  let content: string;
  let uniqueValidDiscordIds: string[] = [];
  let fields: Array<{ name: string; value: string; inline?: boolean }>;

  if (isBroadcastAll) {
    content = `📢 @everyone — ${senderDisplay} đang rủ mọi người vào chơi **${safeTitle}**!`.slice(
      0,
      2000,
    );
    fields = [
      {
        name: "Trạng thái",
        value: "📢 Mời tổng cả nhóm • Ai rảnh vào chơi cùng!",
        inline: false,
      },
      {
        name: "Đối tượng",
        value: "👥 Tất cả thành viên trong nhóm Discord",
        inline: false,
      },
    ];
  } else if (isDirectMessage) {
    content = (
      isInvite
        ? `🎮 ${senderDisplay} mời bạn vào trận **${safeTitle}**!`
        : `📺 ${senderDisplay} muốn xem bạn stream **${safeTitle}**!`
    ).slice(0, 2000);
    const senderRecipient = formatDiscordRecipient({
      discordId: input.sender?.discordId,
      nickname: input.sender?.nickname || "Player",
    });
    fields = [
      {
        name: "Người mời",
        value: senderRecipient.text,
        inline: false,
      },
      {
        name: isInvite ? "Trạng thái" : "Yêu cầu",
        value: isInvite
          ? "🟢 Mời chơi cùng qua GameVault"
          : "🟣 Mời bật stream Discord",
        inline: false,
      },
    ];
    if (formattedRecipients.length > 1) {
      fields.push({
        name: "Cùng được mời",
        value: packDiscordRecipients(formattedRecipients, 1024).text,
        inline: false,
      });
    }
  } else {
    const contentPrefix = isInvite
      ? `🎮 ${senderDisplay} mời `
      : `📺 ${senderDisplay} muốn xem `;
    const contentSuffix = isInvite
      ? ` vào trận **${safeTitle}**!`
      : ` stream **${safeTitle}**!`;
    const contentRecipientBudget = Math.max(
      0,
      2000 - contentPrefix.length - contentSuffix.length,
    );
    const contentRecipients = packDiscordRecipients(
      formattedRecipients,
      contentRecipientBudget,
      true,
    );
    content = `${contentPrefix}${contentRecipients.text}${contentSuffix}`.slice(
      0,
      2000,
    );

    const seenDiscordIds = new Set<string>();
    for (const id of contentRecipients.discordIds) {
      if (!seenDiscordIds.has(id)) {
        seenDiscordIds.add(id);
        uniqueValidDiscordIds.push(id);
        if (uniqueValidDiscordIds.length >= 100) break;
      }
    }

    const targetFieldValue = packDiscordRecipients(formattedRecipients, 1024).text;
    fields = [
      {
        name: isInvite ? "Trạng thái" : "Yêu cầu",
        value: isInvite
          ? "🟢 Đang mở game • Mời vào trận"
          : "🟣 Đang mở game • Mời bật stream Discord",
        inline: false,
      },
      {
        name: isInvite ? "Người được mời" : "Đang chơi",
        value: targetFieldValue,
        inline: false,
      },
    ];
  }

  return {
    username: "GameVault",
    ...(safeBrandIcon ? { avatar_url: safeBrandIcon } : {}),
    content,
    allowed_mentions: {
      parse: isBroadcastAll ? ["everyone"] : [],
      users: isBroadcastAll || isDirectMessage ? [] : uniqueValidDiscordIds,
    },
    embeds: [
      {
        author: {
          name: `${plainSenderName} • ${
            isBroadcastAll
              ? "Mời tổng cả nhóm"
              : isInvite
                ? "Mời chơi cùng"
                : "Yêu cầu mở stream"
          }`.slice(0, 256),
          ...(safeAuthorIcon ? { icon_url: safeAuthorIcon } : {}),
          ...(safeCommunityUrl ? { url: safeCommunityUrl } : {}),
        },
        title: (isInvite
          ? `🎮 ${plainGameTitle}`
          : `📺 ${plainGameTitle}`
        ).slice(0, 256),
        ...(safeActionUrl ? { url: safeActionUrl } : {}),
        ...(safeNote
          ? { description: `> 💬 "${safeNote}"`.slice(0, 4096) }
          : {}),
        color: isBroadcastAll ? 0xf59e0b : isInvite ? 0x0ea5e9 : 0xa855f7,
        ...(thumbUrl ? { thumbnail: { url: thumbUrl } } : {}),
        fields,
        ...(mainImageUrl ? { image: { url: mainImageUrl } } : {}),
        footer: {
          text: steamId
            ? "GameVault • Cộng đồng Đang chơi • Steam"
            : "GameVault • Cộng đồng Đang chơi",
          ...(safeBrandIcon ? { icon_url: safeBrandIcon } : {}),
        },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export function buildDiscordInviteWebhookPayload(
  input: DiscordActivityWebhookInput,
): DiscordWebhookPayload {
  return buildDiscordActivityPayload("invite", input);
}

export function buildDiscordStreamRequestWebhookPayload(
  input: DiscordActivityWebhookInput,
): DiscordWebhookPayload {
  return buildDiscordActivityPayload("stream_request", input);
}

export function buildDiscordDirectMessagePayload(
  mode: "invite" | "stream_request",
  input: DiscordActivityWebhookInput,
): DiscordBotMessagePayload {
  const { username: _username, avatar_url: _avatarUrl, ...payload } =
    buildDiscordActivityPayload(mode, {
      ...input,
      broadcastAll: false,
      isDirectMessage: true,
    });
  return payload;
}
