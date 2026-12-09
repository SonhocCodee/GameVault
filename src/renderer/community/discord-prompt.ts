import type { PendingInviteNotificationSummary } from "../../shared/community.ts";
import type {
  CommunityLiveNotifyEvent,
  PendingCommunityNotifyContext,
} from "../../shared/types.ts";

export type DiscordPromptReason =
  | "post_update"
  | "login"
  | "invite_action"
  | "stream_request_action"
  | "received_invite"
  | "manual";

export interface PostUpdateDiscordPrompt {
  version: string;
}

export interface PendingDiscordAction {
  type: "invite" | "stream_request";
  gameKey: string;
  title: string;
  targetUids: string[];
  note?: string;
}

export interface CommunityDiscordChangedDetail {
  discordId: string | null;
  discordLinked: boolean;
  discordLinkedAt?: string | null;
}

export function isActionableCommunityInviteKind(
  kind: unknown,
): kind is "game_invite" | "stream_request" {
  return kind === "game_invite" || kind === "stream_request";
}

export function capturePostUpdateDiscordPrompt(
  info?: { justUpdated?: boolean; currentVersion?: string | null } | null,
): PostUpdateDiscordPrompt | null {
  if (!info?.justUpdated) return null;
  const version = String(info.currentVersion || "").trim() || "current";
  return { version };
}

function hasIdInCollection(
  collection: ReadonlySet<string> | readonly string[] | null | undefined,
  id: string,
): boolean {
  if (!collection || !id) return false;
  if (collection instanceof Set) return collection.has(id);
  return Array.isArray(collection) ? collection.includes(id) : false;
}

export function shouldPromptDiscordPostUpdate(input: {
  loggedIn: boolean;
  firstRunOpen: boolean;
  bugModalOpen: boolean;
  featureTourOpen: boolean;
  discordLinked: boolean;
  pendingPostUpdatePrompt: PostUpdateDiscordPrompt | null;
  dismissedVersions?: ReadonlySet<string> | readonly string[] | null;
}): boolean {
  if (!input.loggedIn) return false;
  if (input.firstRunOpen || input.bugModalOpen || input.featureTourOpen) {
    return false;
  }
  if (input.discordLinked) return false;
  const version = input.pendingPostUpdatePrompt?.version?.trim();
  if (!version) return false;
  if (hasIdInCollection(input.dismissedVersions, version)) return false;
  return true;
}

export function shouldPromptDiscordOnLogin(input: {
  loggedIn: boolean;
  uid?: string | null;
  firstRunOpen: boolean;
  bugModalOpen: boolean;
  featureTourOpen: boolean;
  discordLinked: boolean;
  dismissedUids?: ReadonlySet<string> | readonly string[] | null;
}): boolean {
  if (!input.loggedIn) return false;
  if (input.firstRunOpen || input.bugModalOpen || input.featureTourOpen) {
    return false;
  }
  if (input.discordLinked) return false;
  const uid = String(input.uid || "").trim();
  if (!uid) return false;
  if (hasIdInCollection(input.dismissedUids, uid)) return false;
  return true;
}

export function shouldGateCommunityDiscordAction(input: {
  signedIn: boolean;
  webReadOnly: boolean;
  discordLinked: boolean;
}): "sign_in" | "link_discord" | "proceed" {
  if (input.webReadOnly || !input.signedIn) return "sign_in";
  return "proceed";
}

export function createDiscordInvitePromptContextKey(
  ctx?:
    | {
        id?: string | null;
        kind?: string | null;
        gameKey?: string | null;
        createdAt?: string | null;
      }
    | null,
): string | null {
  if (!ctx) return null;
  if (typeof ctx.id === "string" && ctx.id.trim()) {
    return ctx.id.trim();
  }
  if (!isActionableCommunityInviteKind(ctx.kind)) return null;
  const gameKey = String(ctx.gameKey || "").trim();
  const createdAt = String(ctx.createdAt || "").trim();
  return `${ctx.kind}:${gameKey}:${createdAt}`;
}

export function shouldPromptDiscordForReceivedInvite(input: {
  signedIn: boolean;
  discordLinked: boolean;
  firstRunOpen?: boolean;
  bugModalOpen?: boolean;
  featureTourOpen?: boolean;
  pendingInvite?:
    | PendingInviteNotificationSummary
    | PendingCommunityNotifyContext
    | null;
  liveNotify?: CommunityLiveNotifyEvent | null;
  dismissedInviteIds?: ReadonlySet<string> | readonly string[] | null;
}): boolean {
  if (!input.signedIn || input.discordLinked) return false;
  if (input.firstRunOpen || input.bugModalOpen || input.featureTourOpen) {
    return false;
  }

  if (isActionableCommunityInviteKind(input.liveNotify?.kind)) {
    return true;
  }

  if (
    input.pendingInvite &&
    isActionableCommunityInviteKind(input.pendingInvite.kind)
  ) {
    const key = createDiscordInvitePromptContextKey(input.pendingInvite);
    if (key && hasIdInCollection(input.dismissedInviteIds, key)) {
      return false;
    }
    return true;
  }

  return false;
}

export function resolveDiscordModalReasonForAction(
  type: PendingDiscordAction["type"],
): "invite_action" | "stream_request_action" {
  return type === "invite" ? "invite_action" : "stream_request_action";
}

export function isDiscordLinkRequiredError(error: unknown): boolean {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: unknown }).code === "DISCORD_LINK_REQUIRED"
  ) {
    return true;
  }
  const message = String((error as Error)?.message || error || "");
  return /DISCORD_LINK_REQUIRED|liên kết Discord/i.test(message);
}
