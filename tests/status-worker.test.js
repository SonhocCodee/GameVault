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
