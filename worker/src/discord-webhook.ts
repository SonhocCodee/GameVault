import {
  DISCORD_ID_RE,
  isAllowedDiscordWebhookUrl,
  normalizeDiscordId,
  type DiscordBotMessagePayload,
  type DiscordWebhookPayload,
} from "../../src/shared/discord.ts";
import type { DiscordWebhookStatus } from "../../src/shared/community.ts";
import type { Env } from "./types.ts";

export interface DiscordWebhookSendResult {
  ok: boolean;
  status: DiscordWebhookStatus;
}

export interface DiscordDmBatchResult extends DiscordWebhookSendResult {
  deliveredCount: number;
  failedCount: number;
}

const DISCORD_WEBHOOK_TIMEOUT_MS = 6000;
const DISCORD_BOT_API_BASE = "https://discord.com/api/v10";

function getDiscordBotToken(env: Env): string | null {
  const raw = typeof env.DISCORD_BOT_TOKEN === "string" ? env.DISCORD_BOT_TOKEN.trim() : "";
  return raw.length >= 20 ? raw : null;
}

export function isDiscordBotConfigured(env: Env): boolean {
  return getDiscordBotToken(env) !== null;
}

export async function sendDiscordWebhook(
  env: Env,
  payload: DiscordWebhookPayload,
): Promise<DiscordWebhookSendResult> {
  const webhookUrl = isAllowedDiscordWebhookUrl(env.DISCORD_WEBHOOK_URL);
  if (!webhookUrl) {
    return { ok: false, status: "not_configured" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCORD_WEBHOOK_TIMEOUT_MS);
  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "GameVault-Worker/1.0",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (response.ok) {
      return { ok: true, status: "sent" };
    }
    console.warn("[discord-webhook] Delivery failed", response.status);
    return { ok: false, status: "failed" };
  } catch {
    console.warn("[discord-webhook] Delivery error");
    return { ok: false, status: "failed" };
  } finally {
    clearTimeout(timer);
  }
}

async function discordBotFetchJson(
  botToken: string,
  path: string,
  body: unknown,
): Promise<{ ok: boolean; status: number; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCORD_WEBHOOK_TIMEOUT_MS);
  try {
    const response = await fetch(`${DISCORD_BOT_API_BASE}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
        "User-Agent": "GameVault-Worker/1.0",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = response.ok ? await response.json().catch(() => null) : null;
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendDiscordDirectMessages(
  env: Env,
  targets: readonly { discordId: string; payload: DiscordBotMessagePayload }[],
): Promise<DiscordDmBatchResult> {
  const botToken = getDiscordBotToken(env);
  if (!botToken) {
    return { ok: false, status: "not_configured", deliveredCount: 0, failedCount: 0 };
  }

  const seenIds = new Set<string>();
  const uniqueTargets: Array<{ discordId: string; payload: DiscordBotMessagePayload }> = [];
  for (const target of targets) {
    const normalizedId = normalizeDiscordId(target?.discordId);
    if (!normalizedId || seenIds.has(normalizedId)) continue;
    seenIds.add(normalizedId);
    uniqueTargets.push({ discordId: normalizedId, payload: target.payload });
    if (uniqueTargets.length >= 15) break;
  }

  if (uniqueTargets.length === 0) {
    return { ok: false, status: "not_configured", deliveredCount: 0, failedCount: 0 };
  }

  const outcomes = await Promise.allSettled(
    uniqueTargets.map(async (target) => {
      const dmChannelRes = await discordBotFetchJson(botToken, "/users/@me/channels", {
        recipient_id: target.discordId,
      });
      if (!dmChannelRes.ok) {
        console.warn("[discord-dm] Failed to open DM channel", dmChannelRes.status);
        return false;
      }
      const channelId =
        typeof dmChannelRes.data?.id === "string" ? dmChannelRes.data.id.trim() : "";
      if (!DISCORD_ID_RE.test(channelId)) {
        console.warn("[discord-dm] Invalid DM channel id");
        return false;
      }
      const sendRes = await discordBotFetchJson(
        botToken,
        `/channels/${channelId}/messages`,
        target.payload,
      );
      if (!sendRes.ok) {
        console.warn("[discord-dm] Failed to deliver DM", sendRes.status);
        return false;
      }
      return true;
    }),
  );

  let deliveredCount = 0;
  let failedCount = 0;
  for (const outcome of outcomes) {
    if (outcome.status === "fulfilled" && outcome.value) {
      deliveredCount += 1;
    } else {
      failedCount += 1;
    }
  }

  return {
    ok: deliveredCount > 0,
    status: deliveredCount > 0 ? "sent" : "failed",
    deliveredCount,
    failedCount,
  };
}
