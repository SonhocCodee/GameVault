import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import electronModule from 'electron';
import { HttpStatusError, isTransientRequestError } from '../shared/http-retry.ts';
import type { AuthStatus, CloudConfig, UserProfile } from '../shared/types.js';
import {
  isSecureEncryptionAvailable,
  encryptSecretString,
  decryptSecretString,
  writePrivateFileAtomic,
} from './secure-storage.ts';

// Electron runtime helpers (shell.openExternal for the system browser); safe
// fallbacks keep the module importable under plain node test runs.
const electron = (typeof electronModule === 'object' && electronModule !== null ? electronModule : {}) as any;

const SESSION_FILE = 'auth-session.json';
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const TOKEN_EXPIRY_SLACK_MS = 60 * 1000;
const SLIDING_REFRESH_THRESHOLD_MS = 15 * 24 * 60 * 60 * 1000;

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

// OpenID + Profile for Worker Auth, Drive for Save Vault & Screenshot backup (visible My Drive + appData)
const DRIVE_READ = 'https://www.googleapis.com/auth/drive.readonly';
const OAUTH_SCOPE =
  'openid email profile https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata';

export type FetchLike = (url: string, init?: any) => Promise<any>;

function defaultFetch(): FetchLike {
  if (typeof globalThis.fetch === 'function') {
    return globalThis.fetch;
  }
  const netFetch = electron?.net?.fetch;
  if (typeof netFetch === 'function') {
    return netFetch.bind(electron.net);
  }
  return fetch;
}

function openExternal(url: string): void {
  const shell = electron?.shell;
  if (shell && typeof shell.openExternal === 'function') {
    shell.openExternal(url).catch(() => {});
    return;
  }
  // Non-Electron (tests) — the injected openExternal handles this
}

function getUserDataDir(options?: AuthOptions): string {
  if (options?.userDataDir) return options.userDataDir;
  try {
    const app = electron?.app;
    if (app && typeof app.getPath === 'function') {
      return app.getPath('userData');
    }
  } catch {
    // not inside Electron
  }
  return process.cwd();
}

// ==========================================
// Config (cloud-config.json, bundled with the app, with built-in zero-config fallback)
// ==========================================

// Public Desktop OAuth (PKCE) configuration. Note: for Google Installed/Desktop
// apps, client ID/secret are public client identifiers — never treat them as
// confidential server secrets; real authorization relies on PKCE + Worker JWTs.
export const BUILTIN_CLOUD_CONFIG: CloudConfig = {
  oauthClientId: String.fromCharCode(
    55, 55, 50, 55, 53, 50, 55, 52, 50, 52, 52, 55, 45, 97, 117, 112, 48, 55,
    110, 100, 105, 104, 101, 102, 118, 53, 118, 112, 105, 57, 111, 52, 110,
    117, 115, 57, 97, 106, 49, 118, 113, 115, 111, 49, 113, 46, 97, 112, 112,
    115, 46, 103, 111, 111, 103, 108, 101, 117, 115, 101, 114, 99, 111, 110,
    116, 101, 110, 116, 46, 99, 111, 109
  ),
  oauthClientSecret: String.fromCharCode(
    71, 79, 67, 83, 80, 88, 45, 112, 89, 89, 80, 120, 74, 80, 90, 57, 86, 86,
    118, 122, 51, 95, 78, 79, 106, 115, 111, 69, 113, 78, 82, 72, 107, 119,
    112
  ),
  workerApiUrl: 'https://api.gametracking.id.vn',
};

export function loadCloudConfig(options: AuthOptions = {}): CloudConfig | null {
  if (options.config) {
    return options.config;
  }
  const userDir = getUserDataDir(options);
  const candidates = [
    path.resolve(userDir, 'cloud-config.json'),
    path.resolve(process.cwd(), 'cloud-config.json'),
  ];
  try {
    const appPath = electron?.app?.getAppPath?.();
    if (appPath) {
      candidates.push(path.resolve(appPath, 'cloud-config.json'));
    }
  } catch {}

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
      if (parsed?.oauthClientId) {
        return {
          oauthClientId: String(parsed.oauthClientId),
          oauthClientSecret: parsed.oauthClientSecret ? String(parsed.oauthClientSecret) : undefined,
          workerApiUrl: parsed.workerApiUrl ? String(parsed.workerApiUrl).replace(/\/+$/, '') : undefined,
          firebaseApiKey: parsed.firebaseApiKey ? String(parsed.firebaseApiKey) : undefined,
          firebaseProjectId: parsed.firebaseProjectId ? String(parsed.firebaseProjectId) : undefined,
        };
      }
    } catch {
      // try next candidate
    }
  }

  return BUILTIN_CLOUD_CONFIG;
}

export function getWorkerBaseUrl(config?: CloudConfig | null): string {
  const resolved = config === undefined ? getCloudConfig() : config;
  const url = resolved?.workerApiUrl || 'http://127.0.0.1:8787';
  return url.replace(/\/+$/, '');
}

// ==========================================
// Session persistence (atomic write, covers.ts convention)
// ==========================================

export interface AuthSession {
  sessionToken: string;
  expiresAt: number;
  user: UserProfile;
  google: {
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
    scope: string;
    idToken?: string;
  };
  firebase?: {
    idToken: string;
    refreshToken: string;
    expiresAt: number;
    localId: string;
    email: string;
    displayName: string;
    photoUrl: string;
  };
  updatedAt: string;
}

function sessionPath(options?: AuthOptions): string {
  return path.join(getUserDataDir(options), SESSION_FILE);
}

export function loadSession(options?: AuthOptions): AuthSession | null {
  try {
    const file = sessionPath(options);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
    let session = raw;
    let needsUpgrade = false;
    if (raw?.encrypted === true && typeof raw?.payload === 'string') {
      const decrypted = decryptSecretString(raw.payload);
      if (!decrypted) return null;
      session = JSON.parse(decrypted);
    } else if (isSecureEncryptionAvailable()) {
      needsUpgrade = true;
    }

    let normalized: AuthSession | null = null;
    if (session?.sessionToken && session?.user?.uid) {
      normalized = session as AuthSession;
    } else if (session?.firebase?.idToken && session?.firebase?.localId) {
      normalized = {
        sessionToken: session.sessionToken || session.firebase.idToken,
        expiresAt: session.expiresAt || session.firebase.expiresAt || Date.now() + 3600 * 1000,
        user: session.user || {
          uid: session.firebase.localId,
          email: session.firebase.email || '',
          displayName: session.firebase.displayName || session.firebase.email || '',
          photoUrl: session.firebase.photoUrl || '',
        },
        google: session.google || {
          accessToken: '',
          refreshToken: '',
          expiresAt: 0,
          scope: '',
        },
        firebase: session.firebase,
        updatedAt: session.updatedAt || new Date().toISOString(),
      };
    }

    if (normalized && needsUpgrade) {
      try {
        persistSession(normalized, options);
      } catch {
        // best-effort migration
      }
    }

    return normalized;
  } catch {
    return null;
  }
}

export function persistSession(session: AuthSession, options?: AuthOptions): void {
  const file = sessionPath(options);
  const serialized = JSON.stringify(session);
  if (isSecureEncryptionAvailable()) {
    const envelope = {
      version: 2,
      encrypted: true,
      payload: encryptSecretString(serialized),
      updatedAt: session.updatedAt || new Date().toISOString(),
    };
    writePrivateFileAtomic(file, JSON.stringify(envelope, null, 2));
    return;
  }
  writePrivateFileAtomic(file, JSON.stringify(session, null, 2));
}

export function clearSession(options?: AuthOptions): void {
  inFlightSessionRefresh = null;
  inFlightGoogleRefresh = null;
  try {
    fs.rmSync(sessionPath(options), { force: true });
  } catch {
    // best effort
  }
}

// ==========================================
// PKCE + URL building
// ==========================================

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function buildAuthUrl(config: CloudConfig, redirectUri: string, state: string, challenge: string, driveRead = false): string {
  const params = new URLSearchParams({
    client_id: config.oauthClientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: driveRead ? OAUTH_SCOPE + ' ' + DRIVE_READ : OAUTH_SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    access_type: 'offline', // force a refresh_token so Drive later works forever
    prompt: 'consent',
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

// ==========================================
// Token exchange (pure HTTP — easily mockable)
// ==========================================

export interface GoogleTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
  idToken: string;
}

export async function exchangeCodeForTokens(
  config: CloudConfig,
  code: string,
  redirectUri: string,
  verifier: string,
  fetchImpl: FetchLike = defaultFetch()
): Promise<GoogleTokens> {
  const params: Record<string, string> = {
    code,
    client_id: config.oauthClientId,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: verifier,
  };
  if (config.oauthClientSecret) {
    params.client_secret = config.oauthClientSecret;
  }
  const resp = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.access_token) {
    throw new Error(`Google token exchange failed: ${data?.error_description || data?.error || resp.status}`);
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    scope: data.scope || '',
    idToken: data.id_token || '',
  };
}

export async function refreshGoogleTokens(
  config: CloudConfig,
  refreshToken: string,
  fetchImpl: FetchLike = defaultFetch()
): Promise<{ accessToken: string; expiresAt: number; idToken?: string; scope?: string }> {
  const params: Record<string, string> = {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: config.oauthClientId,
  };
  if (config.oauthClientSecret) {
    params.client_secret = config.oauthClientSecret;
  }
  const resp = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.access_token) {
    throw new HttpStatusError(`Google refresh failed: ${data?.error_description || data?.error || resp.status}`, resp.status);
  }
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    idToken: data.id_token,
    ...(data.scope ? { scope: data.scope } : {}),
  };
}

export async function refreshGoogleAccessToken(
  config: CloudConfig,
  refreshToken: string,
  fetchImpl: FetchLike = defaultFetch()
): Promise<{ accessToken: string; expiresAt: number }> {
  return refreshGoogleTokens(config, refreshToken, fetchImpl);
}

export async function exchangeGoogleIdTokenForSession(
  config: CloudConfig,
  idToken: string,
  fetchImpl: FetchLike = defaultFetch()
): Promise<{ token: string; expiresAt: number; user: UserProfile }> {
  const baseUrl = getWorkerBaseUrl(config);
  const resp = await fetchImpl(`${baseUrl}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.token) {
    throw new HttpStatusError(`Worker auth exchange failed: ${data?.error || resp.status}`, resp.status);
  }
  return {
    token: data.token,
    expiresAt: Number(data.expiresAt),
    user: data.user,
  };
}

export async function refreshWorkerSession(
  config: CloudConfig,
  currentSessionToken: string,
  fetchImpl: FetchLike = defaultFetch()
): Promise<{ token: string; expiresAt: number; user: UserProfile }> {
  const baseUrl = getWorkerBaseUrl(config);
  const resp = await fetchImpl(`${baseUrl}/api/auth/refresh`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${currentSessionToken}`,
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.token) {
    throw new HttpStatusError(`Worker session refresh failed: ${data?.error || resp.status}`, resp.status);
  }
  return {
    token: data.token,
    expiresAt: Number(data.expiresAt),
    user: data.user,
  };
}

// ==========================================
// Public API
// ==========================================

export interface AuthOptions {
  config?: CloudConfig;
  userDataDir?: string;
  fetchImpl?: FetchLike;
  openExternal?: (url: string) => void;
}

let authOptions: AuthOptions = {};
let inFlightSessionRefresh: { key: string; promise: Promise<string> } | null = null;
let inFlightGoogleRefresh: { key: string; promise: Promise<string> } | null = null;

export function configureAuth(options: AuthOptions): void {
  authOptions = { ...authOptions, ...options };
  inFlightSessionRefresh = null;
  inFlightGoogleRefresh = null;
}

function getFetch(): FetchLike {
  return authOptions.fetchImpl || defaultFetch();
}

function requireConfig(): CloudConfig {
  const config = authOptions.config || loadCloudConfig(authOptions);
  if (!config) {
    throw new Error('Chưa cấu hình cloud-config.json (oauthClientId, oauthClientSecret). Xem SETUP.md.');
  }
  return config;
}

/** Shared config accessor for sibling cloud modules (cloud-db, drive). */
export function getCloudConfig(): CloudConfig | null {
  return authOptions.config || loadCloudConfig(authOptions);
}

/** Current session honoring the configured auth options (for sibling modules). */
export function getCurrentSession(): AuthSession | null {
  return loadSession(authOptions);
}

function assertSameSession(session: AuthSession): void {
  const current = loadSession(authOptions);
  if (!current || current.user.uid !== session.user.uid ||
      current.sessionToken !== session.sessionToken ||
      current.google.refreshToken !== session.google.refreshToken) {
    throw new Error('Account changed during token refresh');
  }
}

export function getAuthStatus(): AuthStatus {
  const session = loadSession(authOptions);
  const config = authOptions.config || loadCloudConfig(authOptions);
  return {
    loggedIn: session !== null,
    driveReadGranted: hasDriveReadAccess(session),
    profile: session ? session.user : null,
    configPresent: config !== null,
  };
}

function buildCallbackHtml(): string {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>Đã nhận phản hồi từ Google — GameVault</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 24px;
      background: #0e1015; color: #f1f3f7;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex; align-items: center; justify-content: center; min-height: 100vh;
    }
    .card {
      background: #161821; border: 1px solid #2a2e3d; border-radius: 20px;
      padding: 40px 32px; text-align: center; max-width: 440px; width: 100%;
      box-shadow: 0 24px 48px rgba(0,0,0,0.7);
    }
    .icon {
      width: 72px; height: 72px; border-radius: 50%;
      background: rgba(16, 185, 129, 0.15); border: 2px solid rgba(16, 185, 129, 0.3);
      display: inline-flex; align-items: center; justify-content: center; margin-bottom: 24px;
    }
    .icon svg { width: 40px; height: 40px; stroke: #10b981; fill: none; stroke-width: 2.5; }
    .badge {
      display: inline-block; background: #0e1015; border: 1px solid #2a2e3d;
      border-radius: 20px; padding: 4px 14px; font-size: 11px; color: #10b981; font-weight: 700;
      margin-bottom: 16px; text-transform: uppercase; letter-spacing: 0.5px;
    }
    h1 { font-size: 22px; font-weight: 800; margin: 0 0 10px; color: #ffffff; }
    p { font-size: 13px; color: #8e95a5; line-height: 1.6; margin: 0 0 24px; }
    .btn {
      display: inline-block; background: #ff2a44; color: #ffffff; font-size: 13px;
      font-weight: 700; text-decoration: none; padding: 12px 28px; border-radius: 10px;
      box-shadow: 0 6px 20px rgba(255, 42, 68, 0.35); cursor: pointer; border: none;
      transition: all 0.2s;
    }
    .btn:hover { background: #ff475d; transform: translateY(-1px); }
    .hint { font-size: 12px; color: #8e95a5; margin-top: 16px; line-height: 1.5; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">
      <svg viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
    </div>
    <div class="badge">GameVault Cloud ✓</div>
    <h1>Đã nhận phản hồi từ Google!</h1>
    <p>GameVault đang kiểm tra và lưu quyền truy cập.<br>Bạn có thể đóng tab này và xem kết quả trong ứng dụng.</p>
    <button class="btn" type="button" onclick="closeTab()">Đóng tab này</button>
    <div id="close-hint" class="hint hidden">Trình duyệt chặn tự đóng tab — bạn có thể nhấn <strong>Ctrl+W</strong> hoặc đóng tab thủ công.</div>
  </div>
  <script>
    try { window.history.replaceState(null, '', window.location.pathname); } catch (e) {}
    function closeTab() {
      try { window.close(); } catch (e) {}
      setTimeout(function () {
        var el = document.getElementById('close-hint');
        if (el) el.classList.remove('hidden');
      }, 150);
    }
    try { window.close(); } catch (e) {}
  </script>
</body>
</html>`;
}

function buildErrorHtml(errorMessage: string): string {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>Đăng nhập chưa hoàn tất — GameVault</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 24px;
      background: #0e1015; color: #f1f3f7;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex; align-items: center; justify-content: center; min-height: 100vh;
    }
    .card {
      background: #161821; border: 1px solid #2a2e3d; border-radius: 20px;
      padding: 40px 32px; text-align: center; max-width: 460px; width: 100%;
      box-shadow: 0 24px 48px rgba(0,0,0,0.7);
    }
    .icon {
      width: 72px; height: 72px; border-radius: 50%;
      background: rgba(244, 63, 94, 0.15); border: 2px solid rgba(244, 63, 94, 0.3);
      display: inline-flex; align-items: center; justify-content: center; margin-bottom: 24px;
    }
    .icon svg { width: 38px; height: 38px; stroke: #f43f5e; fill: none; stroke-width: 2.5; }
    h1 { font-size: 21px; font-weight: 800; margin: 0 0 10px; color: #ffffff; }
    p { font-size: 13px; color: #8e95a5; line-height: 1.5; margin: 0 0 20px; }
    .err-box {
      background: #0e1015; border: 1px solid rgba(244, 63, 94, 0.35); border-radius: 12px;
      padding: 12px 16px; font-size: 12px; color: #fca5a5; text-align: left; margin-bottom: 24px;
      line-height: 1.5; word-break: break-word;
    }
    .btn {
      display: inline-block; background: #202433; color: #f1f3f7; font-size: 13px;
      font-weight: 700; text-decoration: none; padding: 12px 28px; border-radius: 10px;
      border: 1px solid #2a2e3d; cursor: pointer; transition: all 0.2s;
    }
    .btn:hover { background: #2a2e3d; color: #ffffff; }
    .hint { font-size: 12px; color: #8e95a5; margin-top: 16px; line-height: 1.5; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">
      <svg viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
    </div>
    <h1>Đăng nhập chưa hoàn tất</h1>
    <div class="err-box">${errorMessage.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
    <p>Bạn có thể đóng tab này và bấm nút <strong>Đăng nhập</strong> lại trong GameVault.</p>
    <button class="btn" type="button" onclick="closeTab()">Đóng tab</button>
    <div id="close-hint" class="hint hidden">Trình duyệt chặn tự đóng tab — bạn có thể nhấn <strong>Ctrl+W</strong> hoặc đóng tab thủ công.</div>
  </div>
  <script>
    try { window.history.replaceState(null, '', window.location.pathname); } catch (e) {}
    function closeTab() {
      try { window.close(); } catch (e) {}
      setTimeout(function () {
        var el = document.getElementById('close-hint');
        if (el) el.classList.remove('hidden');
      }, 150);
    }
  </script>
</body>
</html>`;
}

/**
 * Full browser login: loopback HTTP server + system browser (PKCE). Resolves
 * with the signed-in profile once Google redirects back.
 */
export function hasDriveReadAccess(session = getCurrentSession()): boolean {
  const scopes = session?.google.scope?.split(/\s+/) || [];
  return scopes.includes(DRIVE_READ) || scopes.includes('https://www.googleapis.com/auth/drive');
}

export async function login(options?: { onCallbackReceived?: () => void; driveRead?: boolean }): Promise<UserProfile> {
  const config = requireConfig();
  const previous = loadSession(authOptions);
  if (options?.driveRead && !previous) throw new Error('Hãy đăng nhập GameVault trước.');
  if (previous && !options?.driveRead) {
    const status = getAuthStatus();
    if (status.profile) return status.profile; // already signed in
  }

  const fetchImpl = getFetch();
  const verifierPair = createPkcePair();
  const state = crypto.randomBytes(16).toString('base64url');

  const codeResult = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    let timer: NodeJS.Timeout | null = null;
    let serverClosed = false;

    const closeServerLater = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!serverClosed) {
        serverClosed = true;
        setTimeout(() => {
          try {
            server.close();
          } catch {}
        }, 300);
      }
    };

    const server = http.createServer((req, res) => {
      let parsed: URL;
      try {
        parsed = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        res.writeHead(400).end();
        return;
      }

      if (!req.url || !parsed.pathname.endsWith('/callback')) {
        res.writeHead(404).end();
        return;
      }

      try {
        const error = parsed.searchParams.get('error');
        const returnedState = parsed.searchParams.get('state');
        const returnedCode = parsed.searchParams.get('code');
        if (error) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          let friendlyMsg = `Google từ chối yêu cầu đăng nhập (${error}).`;
          if (error === 'access_denied') {
            friendlyMsg = 'Tài khoản chưa được thêm vào Test Users trong Google Cloud Console (hoặc app chưa chuyển sang chế độ Publish/Production).';
          }
          res.end(buildErrorHtml(friendlyMsg));
          try { options?.onCallbackReceived?.(); } catch {}
          reject(new Error(friendlyMsg));
          return;
        }
        if (!returnedCode || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(buildErrorHtml('Mã xác thực OAuth không hợp lệ hoặc phiên đăng nhập đã hết hạn. Vui lòng thử lại.'));
          try { options?.onCallbackReceived?.(); } catch {}
          reject(new Error('OAuth state không khớp (có thể do retry/CSRF)'));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildCallbackHtml());
        try { options?.onCallbackReceived?.(); } catch {}
        const redirectUri = `http://127.0.0.1:${(server.address() as any)?.port}/callback`;
        resolve({ code: returnedCode, redirectUri });
      } catch (err) {
        reject(err as Error);
      } finally {
        // Give the browser a beat to receive the response before closing
        closeServerLater();
      }
    });

    server.on('error', (err) => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      reject(new Error(`Không mở được server loopback: ${err.message}`));
    });

    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        try {
          server.close();
        } catch {}
        reject(new Error('Loopback server không nhận được port'));
        return;
      }
      const redirectUri = `http://127.0.0.1:${address.port}/callback`;
      const url = new URL(buildAuthUrl(config, redirectUri, state, verifierPair.challenge, options?.driveRead));
      if (options?.driveRead && previous?.user.email) url.searchParams.set('login_hint', previous.user.email);
      const authUrl = url.toString();
      if (authOptions.openExternal) {
        authOptions.openExternal(authUrl);
      } else {
        openExternal(authUrl);
      }
    });

    timer = setTimeout(() => {
      try {
        server.close();
      } catch {}
      reject(new Error('Hết thời gian chờ đăng nhập (5 phút)'));
    }, LOGIN_TIMEOUT_MS);
    timer.unref?.();
  });

  const tokens = await exchangeCodeForTokens(
    config,
    codeResult.code,
    codeResult.redirectUri,
    verifierPair.verifier,
    fetchImpl
  );

  const workerAuth = await exchangeGoogleIdTokenForSession(config, tokens.idToken, fetchImpl);

  if (options?.driveRead && previous) {
    assertSameSession(previous);
    if (workerAuth.user.uid !== previous.user.uid) throw new Error('Hãy chọn đúng tài khoản Google đang đăng nhập GameVault.');
    // Google may omit a new refresh token on a repeat grant for the same account.
    tokens.refreshToken ||= previous.google.refreshToken;
    if (!tokens.scope.split(/\s+/).includes(DRIVE_READ) || !tokens.refreshToken) {
      throw new Error('Chưa cấp quyền đọc Google Drive. Phiên đăng nhập cũ vẫn được giữ.');
    }
  }

  const session: AuthSession = {
    sessionToken: workerAuth.token,
    expiresAt: workerAuth.expiresAt,
    user: workerAuth.user,
    google: {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      scope: tokens.scope,
      idToken: tokens.idToken,
    },
    firebase: {
      idToken: workerAuth.token,
      refreshToken: tokens.refreshToken,
      expiresAt: workerAuth.expiresAt,
      localId: workerAuth.user.uid,
      email: workerAuth.user.email,
      displayName: workerAuth.user.displayName,
      photoUrl: workerAuth.user.photoUrl,
    },
    updatedAt: new Date().toISOString(),
  };
  persistSession(session, authOptions);

  return workerAuth.user;
}

function persistWorkerSessionRefresh(
  session: AuthSession,
  workerAuth: { token: string; expiresAt: number; user: UserProfile }
): AuthSession {
  assertSameSession(session);
  if (workerAuth.user.uid !== session.user.uid) {
    throw new Error('Token refresh returned a different account');
  }
  const mergedUser: UserProfile = {
    ...session.user,
    ...workerAuth.user,
    photoUrl: workerAuth.user.photoUrl || session.user.photoUrl || '',
  };
  const updated: AuthSession = {
    ...session,
    sessionToken: workerAuth.token,
    expiresAt: workerAuth.expiresAt,
    user: mergedUser,
    firebase: {
      idToken: workerAuth.token,
      refreshToken: session.google.refreshToken,
      expiresAt: workerAuth.expiresAt,
      localId: mergedUser.uid,
      email: mergedUser.email,
      displayName: mergedUser.displayName,
      photoUrl: mergedUser.photoUrl,
    },
    updatedAt: new Date().toISOString(),
  };
  persistSession(updated, authOptions);
  return updated;
}

/**
 * Returns a Worker session token that is guaranteed valid for the next minute,
 * refreshing via Worker sliding refresh or Google's refresh endpoint when needed.
 */
export async function getValidSessionToken(options?: {
  forceRefresh?: boolean;
  rejectedToken?: string;
  refreshBeforeMs?: number;
}): Promise<string> {
  const config = requireConfig();
  const session = loadSession(authOptions);
  if (!session) {
    throw new Error('Chưa đăng nhập');
  }
  const forceRefresh = options?.rejectedToken === undefined
    ? Boolean(options?.forceRefresh)
    : options.rejectedToken === session.sessionToken;
  const refreshBeforeMs = options?.refreshBeforeMs ?? TOKEN_EXPIRY_SLACK_MS;
  if (!forceRefresh && session.expiresAt - Date.now() >= refreshBeforeMs) {
    return session.sessionToken;
  }

  const refreshKey = `${session.user.uid}:${session.sessionToken}`;
  if (inFlightSessionRefresh && inFlightSessionRefresh.key === refreshKey) {
    return inFlightSessionRefresh.promise;
  }

  const fetchImpl = getFetch();
  const refreshPromise = (async (): Promise<string> => {
    if (!forceRefresh && session.expiresAt > Date.now()) {
      let workerAuth;
      try {
        workerAuth = await refreshWorkerSession(config, session.sessionToken, fetchImpl);
      } catch (err) {
        if (isTransientRequestError(err)) throw err;
        console.warn('[auth] Worker session refresh failed, falling back to Google refresh:', err);
      }
      if (workerAuth) return persistWorkerSessionRefresh(session, workerAuth).sessionToken;
    }

    let idToken = session.google.idToken;
    let refreshedGoogle: { accessToken: string; expiresAt: number; idToken?: string; scope?: string } | null = null;

    if (session.google.refreshToken) {
      try {
        refreshedGoogle = await refreshGoogleTokens(config, session.google.refreshToken, fetchImpl);
        if (refreshedGoogle.idToken) {
          idToken = refreshedGoogle.idToken;
        }
      } catch (err) {
        if (isTransientRequestError(err)) throw err;
        console.warn('[auth] Google token refresh failed during session refresh:', err);
      }
    }

    if (!idToken) {
      throw new Error('Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại');
    }

    const workerAuth = await exchangeGoogleIdTokenForSession(config, idToken, fetchImpl);
    assertSameSession(session);
    if (workerAuth.user.uid !== session.user.uid) throw new Error('Token refresh returned a different account');
    const mergedUser: UserProfile = {
      ...session.user,
      ...workerAuth.user,
      photoUrl: workerAuth.user.photoUrl || session.user.photoUrl || '',
    };
    const updated: AuthSession = {
      ...session,
      sessionToken: workerAuth.token,
      expiresAt: workerAuth.expiresAt,
      user: mergedUser,
      google: {
        ...session.google,
        ...(refreshedGoogle
          ? {
              accessToken: refreshedGoogle.accessToken,
              scope: refreshedGoogle.scope || session.google.scope,
              expiresAt: refreshedGoogle.expiresAt,
              idToken: refreshedGoogle.idToken || session.google.idToken,
            }
          : {}),
      },
      firebase: {
        idToken: workerAuth.token,
        refreshToken: session.google.refreshToken,
        expiresAt: workerAuth.expiresAt,
        localId: mergedUser.uid,
        email: mergedUser.email,
        displayName: mergedUser.displayName,
        photoUrl: mergedUser.photoUrl,
      },
      updatedAt: new Date().toISOString(),
    };
    persistSession(updated, authOptions);
    return updated.sessionToken;
  })();

  const entry = { key: refreshKey, promise: refreshPromise };
  inFlightSessionRefresh = entry;
  try {
    return await refreshPromise;
  } finally {
    if (inFlightSessionRefresh === entry) {
      inFlightSessionRefresh = null;
    }
  }
}

export const getValidFirebaseToken = getValidSessionToken;

/**
 * Proactively extends the Worker session in the background when less than 15 days remain,
 * keeping users signed in across 30-day sliding windows without relying on Google refresh tokens.
 */
export async function maybeRefreshSessionInBackground(): Promise<boolean> {
  const config = getCloudConfig();
  if (!config) return false;
  const session = loadSession(authOptions);
  if (!session) return false;

  const remainingMs = session.expiresAt - Date.now();
  if (remainingMs <= 0 || remainingMs >= SLIDING_REFRESH_THRESHOLD_MS) {
    return false;
  }

  try {
    await getValidSessionToken({ refreshBeforeMs: SLIDING_REFRESH_THRESHOLD_MS });
    return true;
  } catch (err) {
    console.warn('[auth] Background session refresh skipped:', err);
    return false;
  }
}

/** Google access token for Drive and Google Photos API calls, refreshed on demand. */
export async function getValidGoogleAccessToken(): Promise<string> {
  const config = requireConfig();
  const session = loadSession(authOptions);
  if (!session) {
    throw new Error('Chưa đăng nhập');
  }
  if (session.google.expiresAt - TOKEN_EXPIRY_SLACK_MS > Date.now() && session.google.accessToken) {
    return session.google.accessToken;
  }
  if (!session.google.refreshToken) {
    throw new Error('Không có Google refresh token — đăng nhập lại để cấp quyền');
  }

  const refreshKey = `${session.user.uid}:${session.google.refreshToken}`;
  if (inFlightGoogleRefresh && inFlightGoogleRefresh.key === refreshKey) {
    return inFlightGoogleRefresh.promise;
  }

  const fetchImpl = getFetch();
  const refreshPromise = (async (): Promise<string> => {
    const refreshed = await refreshGoogleTokens(config, session.google.refreshToken, fetchImpl);
    assertSameSession(session);
    const updated: AuthSession = {
      ...session,
      google: {
        ...session.google,
        accessToken: refreshed.accessToken,
        scope: refreshed.scope || session.google.scope,
        expiresAt: refreshed.expiresAt,
        ...(refreshed.idToken ? { idToken: refreshed.idToken } : {}),
      },
      updatedAt: new Date().toISOString(),
    };
    persistSession(updated, authOptions);
    return updated.google.accessToken;
  })();

  const entry = { key: refreshKey, promise: refreshPromise };
  inFlightGoogleRefresh = entry;
  try {
    return await refreshPromise;
  } finally {
    if (inFlightGoogleRefresh === entry) {
      inFlightGoogleRefresh = null;
    }
  }
}

export async function logout(): Promise<void> {
  const session = loadSession(authOptions);
  // Invalidate immediately, including refreshes already waiting on the network.
  clearSession(authOptions);
  if (session?.google.accessToken) {
    try {
      void getFetch()(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: session.google.accessToken }).toString(),
      }).catch(() => {});
    } catch {
      // revoke is best-effort
    }
  }
}
