import type { Env } from './types.ts';

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS, HEAD',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Image-Kind, X-Game-Key, X-Cover-Type, X-Game-Title, X-Steam-Id',
  'Access-Control-Max-Age': '86400',
};

const BASE_CORS_METHODS = 'GET, POST, PUT, DELETE, OPTIONS, HEAD';
const BASE_CORS_HEADERS = 'Content-Type, Authorization, X-Image-Kind, X-Game-Key, X-Cover-Type, X-Game-Title, X-Steam-Id';
const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://gametracking.id.vn',
  'https://api.gametracking.id.vn',
  'https://game-vault-worker.gamevault-son.workers.dev',
]);

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

export function isTrustedProxyRequest(request: Request, env?: Env): boolean {
  const secret = typeof env?.PROXY_AUTH_SECRET === 'string' ? env.PROXY_AUTH_SECRET.trim() : '';
  if (secret.length < 32) return false;
  const provided = request.headers.get('X-GameVault-Proxy-Auth') || '';
  if (!provided) return false;
  return timingSafeEqualStrings(provided, secret);
}

export function isAllowedOrigin(origin: string, env?: Env): boolean {
  if (!origin || typeof origin !== 'string') return false;
  const trimmed = origin.trim();
  if (DEFAULT_ALLOWED_ORIGINS.has(trimmed)) return true;

  if (env?.ALLOWED_ORIGINS) {
    for (const entry of env.ALLOWED_ORIGINS.split(',')) {
      const candidate = entry.trim().replace(/\/+$/, '');
      if (candidate && candidate === trimmed) return true;
    }
  }

  if (env?.ENVIRONMENT !== 'production') {
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(trimmed)) {
      return true;
    }
  }

  return false;
}

export function getClientIp(request: Request, env?: Env): string {
  if (env && isTrustedProxyRequest(request, env)) {
    const forwardedIp = (request.headers.get('X-GameVault-Client-IP') || '').trim();
    if (forwardedIp && forwardedIp.length <= 64 && !/[\r\n\x00-\x1f\x7f]/.test(forwardedIp)) {
      return forwardedIp;
    }
  }
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

export function getPublicOrigin(request: Request, env?: Env): string {
  if (env && isTrustedProxyRequest(request, env)) {
    const forwardedOrigin = (request.headers.get('X-GameVault-Forwarded-Origin') || '').trim();
    if (forwardedOrigin) {
      try {
        const parsed = new URL(forwardedOrigin);
        if (parsed.protocol === 'https:' && parsed.origin === forwardedOrigin && isAllowedOrigin(parsed.origin, env)) {
          return parsed.origin;
        }
      } catch {
        // Fall back to request URL origin
      }
    }
  }
  return new URL(request.url).origin;
}

export function isPublicAssetCorsPath(pathname: string, method: string): boolean {
  const upper = method.toUpperCase();
  if (upper !== 'GET' && upper !== 'HEAD' && upper !== 'OPTIONS') return false;
  return (
    pathname.startsWith('/api/images/') ||
    pathname.startsWith('/api/community/images/') ||
    pathname.startsWith('/api/community/igdb-image/') ||
    pathname.startsWith('/api/community/comment-stickers/')
  );
}

export function buildCorsHeaders(
  request: Request,
  env: Env | undefined,
  pathname: string
): { allowed: boolean; headers: Record<string, string> } {
  if (isPublicAssetCorsPath(pathname, request.method)) {
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Max-Age': '86400',
      },
    };
  }

  const origin = request.headers.get('Origin');
  if (!origin) {
    return { allowed: true, headers: {} };
  }

  if (isAllowedOrigin(origin, env)) {
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': BASE_CORS_METHODS,
        'Access-Control-Allow-Headers': BASE_CORS_HEADERS,
        'Access-Control-Max-Age': '86400',
        'Vary': 'Origin',
      },
    };
  }

  return {
    allowed: false,
    headers: {
      'Vary': 'Origin',
    },
  };
}

export function applySecurityHeaders(
  headers: Headers,
  url: URL,
  pathname: string,
  isHtml: boolean
): void {
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  if (url.protocol === 'https:' && !headers.has('Strict-Transport-Security')) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (isHtml && (pathname === '/admin' || pathname.startsWith('/admin/'))) {
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Cache-Control', 'no-store');
    if (!headers.has('Content-Security-Policy')) {
      headers.set(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' wss: https://api.gametracking.id.vn https://game-vault-worker.gamevault-son.workers.dev https://accounts.google.com https://cloudflareinsights.com; frame-src https://accounts.google.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
      );
    }
  }
  if (isHtml && (pathname === '/community' || pathname.startsWith('/community/'))) {
    if (!headers.has('Content-Security-Policy')) {
      headers.set(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' https:; connect-src 'self' wss: https://api.gametracking.id.vn https://game-vault-worker.gamevault-son.workers.dev https://cloudflareinsights.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'"
      );
    }
  }
  if (
    pathname.startsWith('/api/admin/') ||
    pathname.startsWith('/api/auth/') ||
    pathname.startsWith('/api/library') ||
    pathname.startsWith('/api/logs') ||
    pathname.startsWith('/api/bugs') ||
    pathname.startsWith('/api/users/me')
  ) {
    if (!headers.has('Cache-Control')) {
      headers.set('Cache-Control', 'private, no-store');
    }
  }
}

export function jsonResponse(data: unknown, status = 200, extraHeaders: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });
}

export function errorResponse(message: string, status = 400, extraHeaders: HeadersInit = {}): Response {
  return jsonResponse({ error: message }, status, extraHeaders);
}

export class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload too large');
  }
}

export class StorageCapacityError extends Error {
  constructor() {
    super('Image storage capacity reached');
  }
}

export async function readBoundedBody(message: Request | Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(message.headers.get('Content-Length')) > maxBytes) {
    throw new PayloadTooLargeError();
  }
  if (!message.body) return new Uint8Array();

  const reader = message.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const bytes = await readBoundedBody(request, maxBytes);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

export async function readOptionalJsonBody(request: Request, maxBytes: number): Promise<any> {
  const bytes = await readBoundedBody(request, maxBytes);
  if (bytes.byteLength === 0) return {};
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
