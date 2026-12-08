import type { Env, AuthUser, UserProfile } from './types.ts';
import { jsonResponse, errorResponse, PayloadTooLargeError, readJsonBody } from './utils.ts';

export interface SessionPayload {
  uid: string;
  email: string;
  displayName?: string;
  iat: number;
  exp: number;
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

export async function getHmacKey(secret: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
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

export async function authenticate(request: Request, env: Env): Promise<AuthUser | null> {
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (!authHeader) return null;

  const [scheme, token] = authHeader.split(' ');
  if (scheme !== 'Bearer' || !token) return null;

  const payload = await verifySessionToken(token, env.SESSION_SECRET);
  if (!payload) return null;

  return {
    uid: payload.uid,
    email: payload.email,
    displayName: payload.displayName || payload.email,
  };
}

export function isAdminUser(user: AuthUser | null, env?: Env): boolean {
  if (!user || !user.email) return false;
  const configured = env?.ADMIN_EMAILS
    ? env.ADMIN_EMAILS.split(',').map(s => s.trim().toLowerCase())
    : [];
  const allowed = new Set(['son6232000@gmail.com', ...configured]);
  return allowed.has(user.email.toLowerCase().trim());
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
    },
    env.SESSION_SECRET
  );

  return jsonResponse({
    token,
    expiresAt,
    user,
  }, 200, { 'Cache-Control': 'no-store' });
}

export async function handleRefreshSession(request: Request, env: Env): Promise<Response> {
  if (!isValidSessionSecret(env.SESSION_SECRET)) {
    return errorResponse('Authentication service misconfigured', 500);
  }

  const authUser = await authenticate(request, env);
  if (!authUser) {
    return errorResponse('Invalid or expired session token', 401, { 'Cache-Control': 'no-store' });
  }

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
    },
    env.SESSION_SECRET
  );

  return jsonResponse(
    {
      token,
      expiresAt,
      user,
    },
    200,
    { 'Cache-Control': 'no-store' }
  );
}
