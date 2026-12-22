import { isAdminEmail } from '../../src/shared/types.ts';
import type { Env, AuthUser, UserProfile } from './types.ts';
import { jsonResponse, errorResponse, PayloadTooLargeError, readJsonBody } from './utils.ts';

export interface SessionPayload {
  uid: string;
  email: string;
  displayName?: string;
  scope?: 'user' | 'admin';
  iat: number;
  exp: number;
}

export const WEB_SESSION_COOKIE = 'gv_session';
export const ADMIN_SESSION_COOKIE = 'gv_admin_session';
export const ADMIN_SESSION_TTL_SECONDS = 4 * 3600;

function sessionUser(payload: SessionPayload): AuthUser {
  return {
    uid: payload.uid,
    email: payload.email,
    displayName: payload.displayName || payload.email,
  };
}

export function base64UrlEncode(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64url');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(str: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(str, 'base64url'));
  }
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

let cachedKey: { secret: string; key: CryptoKey } | undefined;

export async function getHmacKey(secret: string): Promise<CryptoKey> {
  if (cachedKey !== undefined && cachedKey.secret === secret) {
    return cachedKey.key;
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
  cachedKey = { secret, key };
  return key;
}

const KNOWN_INSECURE_SECRETS = new Set([
  'gamevault-session-secret-key-production-32chars-min',
  'changeme',
  'secret',
]);

export function isValidSessionSecret(secret: unknown): secret is string {
  if (typeof secret !== 'string') return false;
  const trimmed = secret.trim();
  return trimmed.length >= 32 && !KNOWN_INSECURE_SECRETS.has(trimmed);
}

export const SESSION_TTL_SECONDS = 30 * 86400;

export async function createSessionToken(
  payload: Omit<SessionPayload, 'iat' | 'exp'>,
  secret: string,
  expiresInSeconds: number = SESSION_TTL_SECONDS
): Promise<{ token: string; expiresAt: number }> {
  if (!isValidSessionSecret(secret)) {
    throw new Error('SESSION_SECRET is missing or insecure');
  }
  const now = Math.floor(Date.now() / 1000);
  const exp = now + expiresInSeconds;
  const fullPayload: SessionPayload = {
    ...payload,
    iat: now,
    exp,
  };

  const header = { alg: 'HS256', typ: 'JWT' };
  const encodedHeader = base64UrlEncode(new TextEncoder().encode(JSON.stringify(header)));
  const encodedPayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(fullPayload)));
  const data = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);

  const key = await getHmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, data);
  const encodedSignature = base64UrlEncode(signature);

  return {
    token: `${encodedHeader}.${encodedPayload}.${encodedSignature}`,
    expiresAt: exp * 1000,
  };
}

export async function verifySessionToken(token: string, secret: string): Promise<SessionPayload | null> {
  if (!isValidSessionSecret(secret)) return null;
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  try {
    const headerJson = new TextDecoder().decode(base64UrlDecode(encodedHeader));
    const header = JSON.parse(headerJson) as { alg?: unknown; typ?: unknown };
    if (!header || header.alg !== 'HS256' || (header.typ !== undefined && header.typ !== 'JWT')) {
      return null;
    }

    const key = await getHmacKey(secret);
    const data = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
    const signature = base64UrlDecode(encodedSignature);

    const isValid = await crypto.subtle.verify('HMAC', key, signature, data);
    if (!isValid) return null;

    const payloadJson = new TextDecoder().decode(base64UrlDecode(encodedPayload));
    const payload = JSON.parse(payloadJson) as SessionPayload;

    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(payload.exp) || payload.exp <= nowSec) {
      return null; // Expired token
    }

    if (typeof payload.uid !== 'string' || !payload.uid.trim()) return null;

    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('Cookie') || '';
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    const rawValue = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

export function buildCookieHeader(
  name: string,
  value: string,
  maxAgeSeconds: number,
  isHttps: boolean
): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}${isHttps ? '; Secure' : ''}`;
}

export function isHttpsRequest(request: Request, env: Env): boolean {
  let protocol = '';
  try {
    protocol = new URL(request.url).protocol;
  } catch {
    protocol = '';
  }
  if (protocol === 'https:') return true;
  if (env.ENVIRONMENT === 'production') return true;
  return (request.headers.get('X-GameVault-Forwarded-Origin') || '').startsWith('https://');
}

export async function authenticate(request: Request, env: Env): Promise<AuthUser | null> {
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (authHeader) {
    const [scheme, token] = authHeader.split(' ');
    if (scheme !== 'Bearer' || !token) return null;

    const payload = await verifySessionToken(token, env.SESSION_SECRET);
    if (!payload) return null;

    return sessionUser(payload);
  }

  const cookies = parseCookies(request);
  const pathname = new URL(request.url).pathname;
  const isAdminRoute = pathname.startsWith('/api/admin/') || pathname.startsWith('/api/community/admin/');
  const token = isAdminRoute ? cookies[ADMIN_SESSION_COOKIE] : cookies[WEB_SESSION_COOKIE];
  if (!token) return null;

  const payload = await verifySessionToken(token, env.SESSION_SECRET);
  if (!payload) return null;

  if (isAdminRoute) {
    if (payload.scope !== 'admin') return null;
  } else if (payload.scope === 'admin') {
    return null;
  }

  return sessionUser(payload);
}

export function isAdminUser(user: AuthUser | null, env?: Env): boolean {
  if (!user || !user.email) return false;
  const configured = env?.ADMIN_EMAILS
    ? env.ADMIN_EMAILS.split(',').map(s => s.trim().toLowerCase())
    : [];
  return isAdminEmail(user.email) || configured.includes(user.email.toLowerCase().trim());
}

export async function verifyGoogleIdToken(
  idToken: string,
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<{ uid: string; email: string; displayName: string; photoUrl: string } | null> {
  if (!idToken || typeof idToken !== 'string') return null;

  // Mock support for automated testing only (never allowed in production)
  if (env.ENVIRONMENT !== 'production' && env.ALLOW_MOCK_AUTH === 'true' && idToken.startsWith('mock:')) {
    const jsonStr = idToken.slice(5);
    try {
      const parsed = JSON.parse(jsonStr);
      return {
        uid: String(parsed.uid || 'mock-user'),
        email: String(parsed.email || 'mock@example.com'),
        displayName: String(parsed.displayName || 'Mock User'),
        photoUrl: String(parsed.photoUrl || ''),
      };
    } catch {
      const parts = idToken.split(':');
      return {
        uid: parts[1] || 'mock-user',
        email: parts[2] || 'mock@example.com',
        displayName: parts[3] || 'Mock User',
        photoUrl: parts.slice(4).join(':') || '',
      };
    }
  }

  const endpoint =
    (env.GOOGLE_TOKENINFO_URL || 'https://oauth2.googleapis.com/tokeninfo') +
    `?id_token=${encodeURIComponent(idToken)}`;

  try {
    const resp = await fetchImpl(endpoint, { signal: AbortSignal.timeout(5000) });
    if (!resp.ok) return null;

    const data = (await resp.json()) as Record<string, any>;
    if (!data || typeof data.sub !== 'string' || !data.sub.trim()) return null;

    const allowedClientIds = [env.GOOGLE_CLIENT_ID, env.WEB_GOOGLE_CLIENT_ID]
      .filter((v): v is string => Boolean(v && v.trim()))
      .flatMap((v) => v.split(',').map((s) => s.trim()))
      .filter(Boolean);

    if (!allowedClientIds.includes(data.aud)) {
      return null;
    }

    const validIssuers = ['accounts.google.com', 'https://accounts.google.com'];
    if (!validIssuers.includes(data.iss)) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = Number(data.exp);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowSec) {
      return null;
    }

    if (typeof data.email !== 'string' || !data.email.trim() ||
        (data.email_verified !== true && data.email_verified !== 'true')) {
      return null;
    }

    return {
      uid: String(data.sub),
      email: String(data.email || ''),
      displayName: String(data.name || data.email || ''),
      photoUrl: String(data.picture || ''),
    };
  } catch {
    return null;
  }
}

export async function handleGoogleAuth(request: Request, env: Env): Promise<Response> {
  if (!isValidSessionSecret(env.SESSION_SECRET)) {
    return errorResponse('Authentication service misconfigured', 500);
  }
  let body: any;
  try {
    body = await readJsonBody(request, 16 * 1024);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return errorResponse(error.message, 413);
    return errorResponse('Invalid JSON body', 400);
  }

  const { idToken } = body || {};
  if (typeof idToken !== 'string' || !idToken || idToken.length > 8192) {
    return errorResponse('Invalid idToken in request body', 400);
  }

  const googleUser = await verifyGoogleIdToken(idToken, env);
  if (!googleUser) {
    return errorResponse('Invalid or expired Google ID token', 401);
  }

  // Return the stored profile in the same D1 statement that updates the identity.
  const userRow = await env.DB.prepare(
    `INSERT INTO users (uid, email, display_name, photo_url, created_at, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
     ON CONFLICT(uid) DO UPDATE SET
       email = excluded.email,
       display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE users.display_name END,
       photo_url = COALESCE(excluded.photo_url, users.photo_url),
       updated_at = datetime('now')
     RETURNING display_name AS displayName, photo_url AS photoUrl, gpu, cpu, ram_gb AS ramGb`
  )
    .bind(googleUser.uid, googleUser.email, googleUser.displayName, googleUser.photoUrl)
    .first<UserProfile>();

  const user: UserProfile = {
    uid: googleUser.uid,
    email: googleUser.email,
    displayName: userRow?.displayName || googleUser.displayName,
    photoUrl: userRow?.photoUrl || googleUser.photoUrl,
    gpu: userRow?.gpu || '',
    cpu: userRow?.cpu || '',
    ramGb: userRow?.ramGb || 0,
  };

  const { token, expiresAt } = await createSessionToken(
    {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      scope: 'user',
    },
    env.SESSION_SECRET
  );

  const https = isHttpsRequest(request, env);
  const response = jsonResponse({
    token,
    expiresAt,
    user,
  }, 200, { 'Cache-Control': 'no-store' });
  response.headers.append(
    'Set-Cookie',
    buildCookieHeader(WEB_SESSION_COOKIE, token, SESSION_TTL_SECONDS, https)
  );
  await appendAdminCookieIfAdmin(response, user, env, https);

  return response;
}

async function getRefreshToken(request: Request): Promise<string | null> {
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (authHeader) {
    const [scheme, token] = authHeader.split(' ');
    return scheme === 'Bearer' && token ? token : null;
  }
  return parseCookies(request)[WEB_SESSION_COOKIE] || null;
}

async function appendAdminCookieIfAdmin(
  response: Response,
  user: { uid: string; email: string; displayName: string },
  env: Env,
  https: boolean
): Promise<void> {
  if (!isAdminUser(user, env)) return;
  const adminToken = await createSessionToken(
    { uid: user.uid, email: user.email, displayName: user.displayName, scope: 'admin' },
    env.SESSION_SECRET,
    ADMIN_SESSION_TTL_SECONDS
  );
  response.headers.append(
    'Set-Cookie',
    buildCookieHeader(ADMIN_SESSION_COOKIE, adminToken.token, ADMIN_SESSION_TTL_SECONDS, https)
  );
}

export async function handleRefreshSession(request: Request, env: Env): Promise<Response> {
  if (!isValidSessionSecret(env.SESSION_SECRET)) {
    return errorResponse('Authentication service misconfigured', 500);
  }

  const rawToken = await getRefreshToken(request);
  const payload = rawToken ? await verifySessionToken(rawToken, env.SESSION_SECRET) : null;
  if (!payload || payload.scope === 'admin') {
    return errorResponse('Invalid or expired session token', 401, { 'Cache-Control': 'no-store' });
  }
  const authUser = sessionUser(payload);

  let userRow: (Partial<UserProfile> & { suspended?: number }) | null = null;
  try {
    userRow = await env.DB.prepare(
      `SELECT u.display_name AS displayName, u.photo_url AS photoUrl, u.gpu, u.cpu, u.ram_gb AS ramGb,
              COALESCE(cp.suspended, 0) AS suspended
       FROM users u
       LEFT JOIN community_profiles cp ON cp.uid = u.uid
       WHERE u.uid = ?`
    )
      .bind(authUser.uid)
      .first<UserProfile & { suspended?: number }>();
  } catch {
    userRow = await env.DB.prepare(
      `SELECT display_name AS displayName, photo_url AS photoUrl, gpu, cpu, ram_gb AS ramGb FROM users WHERE uid = ?`
    )
      .bind(authUser.uid)
      .first<UserProfile>();
  }

  if (!userRow) {
    return errorResponse('Account not found', 401, { 'Cache-Control': 'no-store' });
  }
  if (Number(userRow.suspended) === 1) {
    return errorResponse('Account is suspended', 403, { 'Cache-Control': 'no-store' });
  }

  const user: UserProfile = {
    uid: authUser.uid,
    email: authUser.email,
    displayName: userRow?.displayName || authUser.displayName || authUser.email,
    photoUrl: userRow?.photoUrl || '',
    gpu: userRow?.gpu || '',
    cpu: userRow?.cpu || '',
    ramGb: userRow?.ramGb || 0,
  };

  const { token, expiresAt } = await createSessionToken(
    {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      scope: 'user',
    },
    env.SESSION_SECRET
  );

  const https = isHttpsRequest(request, env);
  const response = jsonResponse(
    {
      token,
      expiresAt,
      user,
    },
    200,
    { 'Cache-Control': 'no-store' }
  );
  response.headers.append(
    'Set-Cookie',
    buildCookieHeader(WEB_SESSION_COOKIE, token, SESSION_TTL_SECONDS, https)
  );
  await appendAdminCookieIfAdmin(response, user, env, https);
  return response;
}

export async function handleGetSession(request: Request, env: Env): Promise<Response> {
  const user = await authenticate(request, env);
  let isAdmin = false;

  if (user) {
    isAdmin = isAdminUser(user, env);
  } else {
    const cookies = parseCookies(request);
    const adminCookie = cookies[ADMIN_SESSION_COOKIE];
    if (adminCookie) {
      const payload = await verifySessionToken(adminCookie, env.SESSION_SECRET);
      if (payload && payload.scope === 'admin') {
        const adminUser = sessionUser(payload);
        if (isAdminUser(adminUser, env)) {
          isAdmin = true;
        }
      }
    }
  }

  return jsonResponse(
    {
      authenticated: Boolean(user),
      user: user ? { displayName: user.displayName, email: user.email } : null,
      isAdmin,
    },
    200,
    { 'Cache-Control': 'private, no-store' }
  );
}

export async function handleLogout(request: Request, env: Env): Promise<Response> {
  const https = isHttpsRequest(request, env);
  const response = jsonResponse({ ok: true }, 200, { 'Cache-Control': 'no-store' });
  response.headers.append('Set-Cookie', buildCookieHeader(WEB_SESSION_COOKIE, '', 0, https));
  response.headers.append('Set-Cookie', buildCookieHeader(ADMIN_SESSION_COOKIE, '', 0, https));
  return response;
}
