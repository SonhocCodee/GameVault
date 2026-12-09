import {
  isAllowedDiscordWebhookUrl,
  type DiscordWebhookPayload,
} from "../../src/shared/discord.ts";
import type { DiscordWebhookStatus } from "../../src/shared/community.ts";
import type { Env } from "./types.ts";

export interface DiscordWebhookSendResult {
  ok: boolean;
  status: DiscordWebhookStatus;
}

const DISCORD_WEBHOOK_TIMEOUT_MS = 6000;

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
