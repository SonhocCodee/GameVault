export interface WebAuthUser {
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  isAdmin: boolean;
}

export const AUTH_SYNC_CHANNEL = "gv_auth_sync";

const LEGACY_WEB_AUTH_STORAGE_KEYS = [
  "gv_dash_session_token",
  "gv_admin_session_token",
  "gv_web_user_cache",
  "gv_admin_cf_token",
  "gv_dash_cf_token",
] as const;

/**
 * Removes legacy localStorage values that used to store bearer tokens, cached user
 * profiles or Cloudflare API tokens. Web auth now relies on HttpOnly cookies only.
 */
export function cleanupLegacyWebAuthStorage(): void {
  try {
    if (typeof localStorage === "undefined") return;
    for (const key of LEGACY_WEB_AUTH_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function getHomeBaseUrl(hostname?: string): string {
  const host = (
    hostname ??
    (typeof window !== "undefined" ? window.location.hostname : "")
  ).toLowerCase();
  return host === "gametracking.id.vn" ? "" : "https://gametracking.id.vn";
}

interface WebAuthSessionPayload {
  authenticated?: boolean;
  isAdmin?: boolean;
  user?: {
    email?: string | null;
    displayName?: string | null;
  } | null;
}

export async function fetchWebAuthSession(
  fetchImpl: typeof fetch = fetch,
): Promise<WebAuthUser | null> {
  try {
    const res = await fetchImpl("/api/auth/session", {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as WebAuthSessionPayload | null;
    if (!data || !data.authenticated) return null;
    const email = data.user?.email || "";
    return {
      uid: "",
      email,
      displayName: data.user?.displayName || email || "GameVault User",
      avatarUrl: "",
      isAdmin: Boolean(data.isAdmin),
    };
  } catch {
    return null;
  }
}

export async function signOutWebAuth(
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    await fetchImpl("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    });
  } catch {
    // ignore network errors so the UI can still sign out locally
  }
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
      channel.postMessage({ type: "signed-out" });
      channel.close();
    }
  } catch {
    // ignore broadcast errors
  }
}

export function subscribeWebAuth(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  let channel: BroadcastChannel | null = null;
  const onMessage = () => onChange();
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
      channel.addEventListener("message", onMessage);
    }
  } catch {
    channel = null;
  }
  const onPageShow = () => onChange();
  const onFocus = () => onChange();
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("focus", onFocus);
  return () => {
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("focus", onFocus);
    try {
      channel?.close();
    } catch {
      // ignore close errors
    }
  };
}
