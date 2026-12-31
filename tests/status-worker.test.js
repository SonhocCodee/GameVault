import { test } from 'node:test';
import assert from 'node:assert/strict';
import statusWorker from '../status-worker/index.js';

const origin = 'https://gametracking.id.vn';

test('GameVault service binding handles HTTP, WebSocket upgrades and public summary requests', async () => {
  const calls = [];
  const env = {
    PROXY_AUTH_SECRET: 'test-secret',
    GAMEVAULT_API: {
      async fetch(url, init) {
        calls.push({ path: new URL(url).pathname, headers: new Headers(init.headers) });
        return Response.json({ items: [] });
      },
    },
  };
  for (const req of [
    new Request('https://api.gametracking.id.vn/api/health'),
    new Request(origin + '/api/live', { headers: { Upgrade: 'websocket' } }),
    new Request(origin + '/api/public-summary'),
  ]) {
    assert.equal((await statusWorker.fetch(req, env)).status, 200);
  }
  assert.deepEqual(calls.map(c => c.path), [
    '/api/health', '/api/live', '/api/community/rankings', '/api/community/players',
  ]);
  assert.equal(calls[1].headers.get('Upgrade'), 'websocket');
  for (const call of calls) assert.equal(call.headers.get('X-GameVault-Proxy-Auth'), 'test-secret');
});

test('all gametracking.id.vn pages share unified UI, navigation, language switcher, and security headers', async () => {
  const routes = ['/', '/privacy', '/terms', '/dashboard', '/profile'];
  for (const route of routes) {
    const res = await statusWorker.fetch(new Request(`${origin}${route}`), {});
    assert.equal(res.status, 200, `Expected 200 for ${route}`);
    assert.equal(res.headers.get('Content-Type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');

    const html = await res.text();
    for (const token of [
      'GAMEVAULT',
      'PRO',
      '--gv-bg: #0c0e13',
      '--gv-accent: #ff2a44',
      '/privacy',
      '/terms',
      '/dashboard?tab=profile',
      'btn-lang-vi',
      'btn-lang-en',
      '© 2026 GameVault',
    ]) {
      assert.ok(html.includes(token), `Expected "${token}" on route ${route}`);
    }
  }
});

test('landing page injects LANDING_REBUILD animation and points download CTA to /downloads/latest', async () => {
  const res = await statusWorker.fetch(new Request(`${origin}/`), {});
  const html = await res.text();
  assert.ok(html.includes('gv-rebuild-controls'));
  assert.ok(html.includes('/downloads/latest'));
  assert.equal(html.includes('GameVault-Web-Setup-1.0.0.exe'), false);
});

test('privacy and terms pages disclose actual codebase behavior, legal rights, and self-service deletion', async () => {
  const privacyHtml = await (await statusWorker.fetch(new Request(`${origin}/privacy`), {})).text();
  for (const expected of [
    'drive.file',
    'drive.appdata',
    'PresentMon',
    'MachineGuid',
    'SHA-256',
    'DPAPI',
    'Nghị định 13/2023/NĐ-CP',
    '/dashboard?tab=profile#delete-account',
    'DELETE /api/users/me',
  ]) {
    assert.ok(privacyHtml.includes(expected), `Privacy page missing "${expected}"`);
  }

  const termsHtml = await (await statusWorker.fetch(new Request(`${origin}/terms`), {})).text();
  for (const expected of [
    'user32.dll',
    'PresentMon',
    'GameVaultFPS',
    'không có giá trị quy đổi ra tiền mặt',
    '/dashboard?tab=profile#delete-account',
  ]) {
    assert.ok(termsHtml.includes(expected), `Terms page missing "${expected}"`);
  }
});

test('dashboard page includes self-service account deletion UI calling DELETE /api/users/me', async () => {
  const dashHtml = await (await statusWorker.fetch(new Request(`${origin}/dashboard`), {})).text();
  for (const expected of [
    'id="delete-account"',
    'id="delete-modal"',
    '/api/users/me',
    "confirm: 'DELETE'",
  ]) {
    assert.ok(dashHtml.includes(expected), `Dashboard missing "${expected}"`);
  }
});

test('/api/public-summary enforces PUBLIC_SUMMARY_RATE_LIMITER', async () => {
  const res = await statusWorker.fetch(
    new Request(`${origin}/api/public-summary`, {
      headers: { 'CF-Connecting-IP': '192.0.2.55' },
    }),
    {
      PUBLIC_SUMMARY_RATE_LIMITER: {
        limit: async ({ key }) => ({ success: key !== '192.0.2.55' }),
      },
    }
  );
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '60');
});

test('status-worker proxies /admin/, /community/, /api/* and api.gametracking.id.vn with trusted proxy headers and Location rewrite', async (t) => {
  const originalFetch = globalThis.fetch;
  const captured = [];
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (input, init = {}) => {
    const reqUrl = typeof input === 'string' ? input : input.url;
    const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined));
    captured.push({ url: reqUrl, method: init.method || 'GET', headers, redirect: init.redirect });
    if (reqUrl.endsWith('/admin')) {
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://game-vault-worker.gamevault-son.workers.dev/admin/' },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const proxyEnv = {
    GAMEVAULT_API_URL: 'https://game-vault-worker.gamevault-son.workers.dev',
    PROXY_AUTH_SECRET: 'test-proxy-secret-value-at-least-32-chars',
  };

  const adminRedirect = await statusWorker.fetch(
    new Request(`${origin}/admin`, {
      headers: {
        'CF-Connecting-IP': '198.51.100.22',
        'X-GameVault-Client-IP': '1.2.3.4',
        'X-GameVault-Proxy-Auth': 'spoofed',
        'X-GameVault-Forwarded-Origin': 'https://evil.example',
      },
    }),
    proxyEnv
  );
  assert.equal(adminRedirect.status, 302);
  assert.equal(adminRedirect.headers.get('Location'), 'https://gametracking.id.vn/admin/');
  assert.equal(captured[0].url, 'https://game-vault-worker.gamevault-son.workers.dev/admin');
  assert.equal(captured[0].headers.get('X-GameVault-Proxy-Auth'), proxyEnv.PROXY_AUTH_SECRET);
  assert.equal(captured[0].headers.get('X-GameVault-Client-IP'), '198.51.100.22');
  assert.equal(captured[0].headers.get('X-GameVault-Forwarded-Origin'), 'https://gametracking.id.vn');

  const commRes = await statusWorker.fetch(new Request(`${origin}/community/posts?limit=5`, {
    headers: { 'CF-Connecting-IP': '198.51.100.23' },
  }), proxyEnv);
  assert.equal(commRes.status, 200);
  assert.equal(captured[1].url, 'https://game-vault-worker.gamevault-son.workers.dev/community/posts?limit=5');

  const apiHealth = await statusWorker.fetch(new Request(`${origin}/api/health`, {
    headers: { 'CF-Connecting-IP': '198.51.100.24' },
  }), proxyEnv);
  assert.equal(apiHealth.status, 200);
  assert.equal(captured[2].url, 'https://game-vault-worker.gamevault-son.workers.dev/api/health');

  const apiSubdomain = await statusWorker.fetch(new Request('https://api.gametracking.id.vn/api/leaderboard', {
    headers: { 'CF-Connecting-IP': '198.51.100.25' },
  }), proxyEnv);
  assert.equal(apiSubdomain.status, 200);
  assert.equal(captured[3].url, 'https://game-vault-worker.gamevault-son.workers.dev/api/leaderboard');
  assert.equal(captured[3].headers.get('X-GameVault-Forwarded-Origin'), 'https://api.gametracking.id.vn');
});

test('all web pages clean up legacy localStorage auth keys and sync cookie session on pageshow/storage and /profile/ renders dashboard', async () => {
  const routes = ['/', '/privacy', '/terms', '/dashboard', '/profile/'];
  for (const route of routes) {
    const res = await statusWorker.fetch(new Request(`${origin}${route}`), {});
    assert.equal(res.status, 200, `Expected 200 for ${route}`);
    const html = await res.text();
    assert.ok(html.includes('/api/auth/session'), `Missing /api/auth/session on ${route}`);
    assert.ok(html.includes("credentials: 'include'"), `Missing credentials include on ${route}`);
    assert.ok(html.includes('localStorage.removeItem'), `Missing legacy localStorage cleanup on ${route}`);
    assert.equal(
      /localStorage\.(getItem|setItem)\((['"])(gv_dash_session_token|gv_admin_session_token|gv_web_user_cache|gv_admin_cf_token|gv_dash_cf_token)\2/.test(html),
      false,
      `Legacy auth token localStorage read/write still present on ${route}`
    );
    assert.equal(html.includes('cdn.tailwindcss.com'), false, `Tailwind CDN still present on ${route}`);
    assert.ok(html.includes('pageshow'), `Missing pageshow listener on ${route}`);
    assert.ok(html.includes('storage'), `Missing storage listener on ${route}`);
  }
});

test('landing rebuild animation skips replay on back_forward or repeat session visits', async () => {
  const res = await statusWorker.fetch(new Request(`${origin}/`), {});
  const html = await res.text();
  assert.ok(html.includes('gv_landing_rebuild_seen'));
  assert.ok(html.includes('back_forward'));
});

test('dashboard fixes delete modal bug, removes target=_blank on community links, and preserves session on transient errors', async () => {
  const dashHtml = await (await statusWorker.fetch(new Request(`${origin}/dashboard`), {})).text();
  assert.equal(dashHtml.includes('i18n[currentLang]'), false);
  assert.equal(dashHtml.includes('/community/" target="_blank"'), false);
  assert.ok(dashHtml.includes('/api/auth/refresh'));
  assert.ok(dashHtml.includes('profile-warning'));
  assert.ok(dashHtml.includes('libRes.status === 401 || meRes.status === 401'));
});

test('all HTML pages drop Tailwind CDN and Tailwind-based pages reference the static compiled stylesheet', async () => {
  const routes = ['/', '/privacy', '/terms', '/dashboard', '/profile/', '/invite/GV-12345678'];
  for (const route of routes) {
    const res = await statusWorker.fetch(new Request(`${origin}${route}`), {});
    const html = await res.text();
    assert.equal(html.includes('cdn.tailwindcss.com'), false, `Tailwind CDN still present on ${route}`);
    assert.equal(html.includes('__TW_HASH__'), false, `Unreplaced __TW_HASH__ on ${route}`);
    if (route !== '/invite/GV-12345678') {
      assert.ok(html.includes('/assets/status-tailwind.css?v='), `Missing static stylesheet link on ${route}`);
    }
  }
});

test('GET /assets/status-tailwind.css serves immutable compiled Tailwind CSS', async () => {
  const res = await statusWorker.fetch(new Request(`${origin}/assets/status-tailwind.css`), {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'text/css; charset=utf-8');
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  const css = await res.text();
  assert.ok(css.includes('tailwindcss v4'), 'Expected compiled Tailwind v4 CSS');
  assert.ok(css.includes('--tw-'), 'Expected Tailwind utilities');
  assert.ok(css.includes('.flex'), 'Expected compiled utility classes');
  assert.ok(css.includes('.text-slate-400'), 'Expected project utility classes compiled');
  assert.ok(css.length > 10000, 'Expected non-trivial compiled CSS');
});

test('every HTML route returns a strict per-request nonce CSP matching script tags', async () => {
  const routes = ['/', '/privacy', '/terms', '/dashboard', '/profile/', '/invite/GV-12345678'];
  for (const route of routes) {
    const res = await statusWorker.fetch(new Request(`${origin}${route}`), {});
    assert.equal(res.status, 200, `Expected 200 for ${route}`);
    const csp = res.headers.get('Content-Security-Policy') || '';
    assert.ok(csp.includes("default-src 'self'"), `Missing default-src on ${route}`);
    const nonceMatch = csp.match(/'nonce-([^']+)'/);
    assert.ok(nonceMatch, `Missing nonce in CSP on ${route}`);
    assert.ok(csp.includes("script-src 'self' 'nonce-" + nonceMatch[1] + "' https://accounts.google.com/gsi/client https://static.cloudflareinsights.com"), `Unexpected script-src on ${route}`);
    assert.ok(csp.includes("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style"), `Unexpected style-src on ${route}`);
    assert.ok(csp.includes("font-src 'self' https://fonts.gstatic.com data:"), `Unexpected font-src on ${route}`);
    assert.ok(csp.includes("img-src 'self' data: blob: https:"), `Unexpected img-src on ${route}`);
    assert.ok(csp.includes("connect-src 'self' https://api.gametracking.id.vn https://game-vault-worker.gamevault-son.workers.dev https://accounts.google.com https://oauth2.googleapis.com https://cloudflareinsights.com"), `Unexpected connect-src on ${route}`);
    assert.ok(csp.includes("frame-src https://accounts.google.com"), `Unexpected frame-src on ${route}`);
    assert.ok(csp.includes("object-src 'none'"), `Missing object-src none on ${route}`);
    assert.ok(csp.includes("base-uri 'self'"), `Missing base-uri self on ${route}`);
    assert.ok(csp.includes("frame-ancestors 'self'"), `Missing frame-ancestors self on ${route}`);
    assert.ok(csp.includes("form-action 'self'"), `Missing form-action self on ${route}`);

    const html = await res.text();
    const scriptTags = html.match(/<script\b[^>]*>/gi) || [];
    assert.ok(scriptTags.length > 0, `Expected script tags on ${route}`);
    for (const tag of scriptTags) {
      assert.ok(tag.includes(`nonce="${nonceMatch[1]}"`), `Script tag missing matching nonce on ${route}: ${tag}`);
    }
  }

  const res1 = await statusWorker.fetch(new Request(`${origin}/dashboard`), {});
  const res2 = await statusWorker.fetch(new Request(`${origin}/dashboard`), {});
  const nonce1 = (res1.headers.get('Content-Security-Policy').match(/'nonce-([^']+)'/) || [])[1];
  const nonce2 = (res2.headers.get('Content-Security-Policy').match(/'nonce-([^']+)'/) || [])[1];
  assert.ok(nonce1 && nonce2);
  assert.notEqual(nonce1, nonce2, 'Expected per-request random nonce');
});

test('HTML pages contain no inline onclick handlers', async () => {
  const routes = ['/', '/privacy', '/terms', '/dashboard', '/invite/GV-12345678'];
  for (const route of routes) {
    const html = await (await statusWorker.fetch(new Request(`${origin}${route}`), {})).text();
    assert.equal(/\sonclick\s*=/i.test(html), false, `Found inline onclick on ${route}`);
  }
});

test('/dashboard uses cookie session auth and has no X-CF-Token or cf token storage', async () => {
  const dashHtml = await (await statusWorker.fetch(new Request(`${origin}/dashboard`), {})).text();
  assert.ok(dashHtml.includes('/api/auth/session'));
  assert.ok(dashHtml.includes('/api/auth/logout'));
  assert.ok(dashHtml.includes('/api/auth/google'));
  assert.ok(dashHtml.includes('/api/auth/refresh'));
  assert.ok(dashHtml.includes("credentials: 'include'"));
  assert.equal(dashHtml.includes('X-CF-Token'), false);
  assert.equal(dashHtml.includes('gv_dash_cf_token'), false);
  assert.equal(dashHtml.includes('cf-token-input'), false);
  assert.equal(dashHtml.includes('cf-token-save'), false);
  assert.equal(dashHtml.includes('cf-token-clear'), false);
  assert.equal(dashHtml.includes('Authorization'), false);
  assert.equal(/localStorage\.(getItem|setItem)\([^)]*gv_(dash_session_token|admin_session_token|web_user_cache|dash_cf_token)/.test(dashHtml), false);
  assert.ok(dashHtml.includes('npx wrangler secret put CF_API_TOKEN'));
  assert.ok(dashHtml.includes('addEventListener'));
});

test('/api/status forwards Cookie to /api/admin/me and ignores X-CF-Token', async (t) => {
  const originalFetch = globalThis.fetch;
  const captured = [];
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (input, init = {}) => {
    const reqUrl = typeof input === 'string' ? input : input.url;
    const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined));
    captured.push({ url: reqUrl, method: init.method || 'GET', headers });
    if (reqUrl.endsWith('/api/admin/me')) {
      return new Response(JSON.stringify({ user: { uid: 'u1' }, isAdmin: true, stats: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (reqUrl.endsWith('/api/health')) {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // Cloudflare API should not be called when env.CF_API_TOKEN is absent
    if (reqUrl.includes('api.cloudflare.com')) {
      return new Response(JSON.stringify({ success: false }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const env = {
    GAMEVAULT_API_URL: 'https://game-vault-worker.gamevault-son.workers.dev',
    PROXY_AUTH_SECRET: 'test-proxy-secret-value-at-least-32-chars',
  };

  const res = await statusWorker.fetch(
    new Request(`${origin}/api/status`, {
      headers: {
        Cookie: 'gv_session=abc123; gv_admin_session=def456',
        'X-CF-Token': 'attacker-supplied-token',
        'CF-Connecting-IP': '203.0.113.9',
      },
    }),
    env
  );
  assert.equal(res.status, 200);
  const adminCall = captured.find((c) => c.url.endsWith('/api/admin/me'));
  assert.ok(adminCall, 'Expected /api/admin/me call');
  assert.equal(adminCall.headers.get('Cookie'), 'gv_session=abc123; gv_admin_session=def456');
  assert.equal(adminCall.headers.get('Authorization'), null);
  assert.equal(adminCall.headers.get('X-GameVault-Proxy-Auth'), env.PROXY_AUTH_SECRET);
  assert.equal(captured.some((c) => c.url.includes('api.cloudflare.com')), false, 'X-CF-Token must not be used to call Cloudflare API');

  const data = await res.json();
  assert.equal(data.cloudflare.configured, false);
  assert.equal(data.admin.isAdmin, true);

  // Without Cookie or Authorization -> 401 and no upstream admin call
  const capturedCount = captured.length;
  const unauth = await statusWorker.fetch(new Request(`${origin}/api/status`, {
    headers: { 'X-CF-Token': 'attacker-supplied-token' },
  }), env);
  assert.equal(unauth.status, 401);
  assert.equal(captured.length, capturedCount, 'Unauthenticated /api/status must not call upstream');

  // Authorization bearer still forwarded alongside Cookie support
  const bearerRes = await statusWorker.fetch(new Request(`${origin}/api/status`, {
    headers: {
      Cookie: 'gv_admin_session=def456',
      Authorization: 'Bearer legacy-token',
    },
  }), env);
  assert.equal(bearerRes.status, 200);
  const bearerCall = captured.find((c) => c.url.endsWith('/api/admin/me') && c.headers.get('Authorization') === 'Bearer legacy-token');
  assert.ok(bearerCall, 'Expected Authorization header to be forwarded');
  assert.equal(bearerCall.headers.get('Cookie'), 'gv_admin_session=def456');
});
