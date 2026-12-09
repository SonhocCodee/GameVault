export const DASH_TOKEN_KEY = "gv_dash_session_token";
export const ADMIN_TOKEN_KEY = "gv_admin_session_token";
export const WEB_USER_CACHE_KEY = "gv_web_user_cache";

export interface WebAuthUser {
  uid: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  isAdmin: boolean;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function decodeJwtPayload(
  token: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): { uid: string; email?: string; displayName?: string; exp: number } | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (!payload || typeof payload.uid !== "string" || !payload.uid.trim()) {
      return null;
    }
    if (!Number.isSafeInteger(payload.exp) || payload.exp <= nowSec) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function getHomeBaseUrl(hostname?: string): string {
  const host = (
    hostname ??
    (typeof window !== "undefined" ? window.location.hostname : "")
  ).toLowerCase();
  return host === "gametracking.id.vn" ? "" : "https://gametracking.id.vn";
}

function defaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // ignore
  }
  return null;
}

export function readWebAuthUser(
  storage: StorageLike | null = defaultStorage(),
  nowSec: number = Math.floor(Date.now() / 1000),
): WebAuthUser | null {
  if (!storage) return null;
  const dashToken = storage.getItem(DASH_TOKEN_KEY);
  const adminToken = storage.getItem(ADMIN_TOKEN_KEY);
  const raw = dashToken || adminToken;
  if (!raw) return null;

  const trimmed = raw.trim();
  const payload = decodeJwtPayload(trimmed, nowSec);
  if (!payload) {
    storage.removeItem(DASH_TOKEN_KEY);
    storage.removeItem(ADMIN_TOKEN_KEY);
    storage.removeItem(WEB_USER_CACHE_KEY);
    return null;
  }

  if (!dashToken) storage.setItem(DASH_TOKEN_KEY, trimmed);
  if (!adminToken) storage.setItem(ADMIN_TOKEN_KEY, trimmed);

  let cache: Partial<WebAuthUser> | null = null;
  try {
    const parsed = JSON.parse(storage.getItem(WEB_USER_CACHE_KEY) || "null");
    if (parsed && (!parsed.uid || parsed.uid === payload.uid)) {
      cache = parsed;
    }
  } catch {
    // ignore malformed cache
  }

  return {
    uid: payload.uid,
    email: cache?.email || payload.email || "",
    displayName:
      cache?.displayName || payload.displayName || payload.email || "GameVault User",
    avatarUrl: cache?.avatarUrl || "",
    isAdmin: Boolean(cache?.isAdmin),
  };
}

export function signOutWebAuth(
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  storage.removeItem(DASH_TOKEN_KEY);
  storage.removeItem(ADMIN_TOKEN_KEY);
  storage.removeItem(WEB_USER_CACHE_KEY);
}

export function subscribeWebAuth(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (
      !event.key ||
      event.key === DASH_TOKEN_KEY ||
      event.key === ADMIN_TOKEN_KEY ||
      event.key === WEB_USER_CACHE_KEY
    ) {
      onChange();
    }
  };
  const onPageShow = () => onChange();
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onPageShow);
  };
}
