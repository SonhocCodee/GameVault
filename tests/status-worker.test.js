import { test } from 'node:test';
import assert from 'node:assert/strict';
import statusWorker from '../status-worker/index.js';

const origin = 'https://gametracking.id.vn';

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

test('all web pages sync shared localStorage auth state on pageshow/storage and /profile/ renders dashboard', async () => {
  const routes = ['/', '/privacy', '/terms', '/dashboard', '/profile/'];
  for (const route of routes) {
    const res = await statusWorker.fetch(new Request(`${origin}${route}`), {});
    assert.equal(res.status, 200, `Expected 200 for ${route}`);
    const html = await res.text();
    assert.ok(html.includes('gv_dash_session_token'), `Missing gv_dash_session_token on ${route}`);
    assert.ok(html.includes('gv_admin_session_token'), `Missing gv_admin_session_token on ${route}`);
    assert.ok(html.includes('gv_web_user_cache'), `Missing gv_web_user_cache on ${route}`);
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
