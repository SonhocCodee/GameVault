const fs = require('fs');
const path = require('path');

const statusDir = __dirname;
const pagesDir = path.join(statusDir, 'pages');
const publicWebDir = path.resolve(statusDir, '..', '..', 'public-web');

const HOME_HTML = fs
  .readFileSync(path.join(pagesDir, 'index.html'), 'utf8')
  .replace(/\r?\n?<!-- GV_REBUILD_START -->[\s\S]*?<!-- GV_REBUILD_END -->\r?\n?/g, '\n');
const PRIVACY_HTML = fs.readFileSync(path.join(pagesDir, 'privacy.html'), 'utf8');
const TERMS_HTML = fs.readFileSync(path.join(pagesDir, 'terms.html'), 'utf8');
const INVITE_HTML = fs.readFileSync(path.join(pagesDir, 'invite.html'), 'utf8');
const LANDING_REBUILD = fs.readFileSync(path.join(statusDir, 'landing-rebuild.html'), 'utf8');

if (fs.existsSync(publicWebDir)) {
  fs.writeFileSync(path.join(publicWebDir, 'index.html'), HOME_HTML);
  fs.writeFileSync(path.join(publicWebDir, 'privacy.html'), PRIVACY_HTML);
  fs.writeFileSync(path.join(publicWebDir, 'terms.html'), TERMS_HTML);
  const privacySub = path.join(publicWebDir, 'privacy');
  const termsSub = path.join(publicWebDir, 'terms');
  if (fs.existsSync(privacySub)) fs.writeFileSync(path.join(privacySub, 'index.html'), PRIVACY_HTML);
  if (fs.existsSync(termsSub)) fs.writeFileSync(path.join(termsSub, 'index.html'), TERMS_HTML);
}

const workerScript = `const HOME_HTML = ${JSON.stringify(HOME_HTML)};
const INVITE_HTML = ${JSON.stringify(INVITE_HTML)};
const PRIVACY_HTML = ${JSON.stringify(PRIVACY_HTML)};
const TERMS_HTML = ${JSON.stringify(TERMS_HTML)};
const LANDING_REBUILD = ${JSON.stringify(LANDING_REBUILD)};

const DEFAULT_API_URL = 'https://game-vault-worker.gamevault-son.workers.dev';
const DEFAULT_CF_ACCOUNT_ID = '56aee61715618184fb5702ec502aa333';
const DEFAULT_CF_D1_ID = '2f252069-15b0-4957-a6d2-c31be05f7344';
const DEFAULT_CF_WORKER_NAME = 'game-vault-worker';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function htmlResponse(html, extraHeaders = {}) {
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      ...extraHeaders,
    },
  });
}

function buildTrustedProxyHeaders(request, env, origin, baseHeaders = {}) {
  const headers = new Headers(baseHeaders);
  headers.delete('host');
  headers.delete('x-gamevault-client-ip');
  headers.delete('x-gamevault-proxy-auth');
  headers.delete('x-gamevault-forwarded-origin');
  headers.delete('x-internal-client-ip');
  if (env?.PROXY_AUTH_SECRET) {
    headers.set('X-GameVault-Proxy-Auth', env.PROXY_AUTH_SECRET);
    const clientIp = request.headers.get('CF-Connecting-IP');
    if (clientIp) {
      headers.set('X-GameVault-Client-IP', clientIp);
    }
    if (origin) {
      headers.set('X-GameVault-Forwarded-Origin', origin);
    }
  }
  return headers;
}

async function proxyToGameVault(request, env, apiUrl, url) {
  const upstreamUrl = new URL(url.pathname + url.search, apiUrl);
  const headers = buildTrustedProxyHeaders(request, env, url.origin, request.headers);

  if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
    return fetch(upstreamUrl.toString(), {
      method: request.method,
      headers,
    });
  }

  const upstreamRes = await fetch(upstreamUrl.toString(), {
    method: request.method,
    headers,
    body: (request.method === 'GET' || request.method === 'HEAD') ? undefined : request.body,
    redirect: 'manual',
  });

  const outHeaders = new Headers(upstreamRes.headers);
  const location = outHeaders.get('Location');
  if (location && location.startsWith(apiUrl)) {
    outHeaders.set('Location', url.origin + location.slice(apiUrl.length));
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: outHeaders,
  });
}

async function fetchJsonWithTiming(url, init = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, init);
    const latencyMs = Date.now() - started;
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, latencyMs, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - started,
      error: err?.message || 'Network error',
      data: null,
    };
  }
}

async function verifyAdminSession(apiUrl, authHeader, request, env, origin) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Chưa đăng nhập' };
  }
  const res = await fetchJsonWithTiming(\`\${apiUrl}/api/admin/me\`, {
    headers: buildTrustedProxyHeaders(request, env, origin, { Authorization: authHeader }),
  });
  if (!res.ok || !res.data?.isAdmin) {
    return {
      ok: false,
      status: res.status === 401 ? 401 : 403,
      error: 'Chỉ tài khoản Admin mới được xem trang quản trị server',
    };
  }
  return { ok: true, admin: res.data };
}

async function fetchCloudflareMetrics(cfToken, accountId, d1Id, workerName) {
  if (!cfToken) return { configured: false };

  const headers = {
    Authorization: \`Bearer \${cfToken}\`,
    'Content-Type': 'application/json',
  };

  const d1Promise = fetchJsonWithTiming(
    \`https://api.cloudflare.com/client/v4/accounts/\${accountId}/d1/database/\${d1Id}\`,
    { headers }
  );

  const now = new Date();
  const since = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const until = now.toISOString();
  const gqlQuery = {
    query: \`query($accountTag: string!, $since: Time!, $until: Time!, $scriptName: string!) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          workersInvocationsAdaptive(
            limit: 100,
            filter: { datetime_geq: $since, datetime_leq: $until, scriptName: $scriptName }
          ) {
            sum { requests errors subrequests }
            quantiles { cpuTimeP50 }
          }
        }
      }
    }\`,
    variables: {
      accountTag: accountId,
      since,
      until,
      scriptName: workerName,
    },
  };

  const gqlPromise = fetchJsonWithTiming('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers,
    body: JSON.stringify(gqlQuery),
  });

  const [d1Res, gqlRes] = await Promise.all([d1Promise, gqlPromise]);

  const d1 = d1Res.ok && d1Res.data?.success ? d1Res.data.result : null;
  const d1Error = !d1 ? (d1Res.data?.errors?.[0]?.message || d1Res.error || \`HTTP \${d1Res.status}\`) : null;

  let workerMetrics = null;
  let workerError = null;
  if (gqlRes.ok && gqlRes.data?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive) {
    const rows = gqlRes.data.data.viewer.accounts[0].workersInvocationsAdaptive;
    let requests = 0;
    let errors = 0;
    let subrequests = 0;
    let cpuSum = 0;
    let cpuCount = 0;
    for (const r of rows) {
      requests += Number(r?.sum?.requests || 0);
      errors += Number(r?.sum?.errors || 0);
      subrequests += Number(r?.sum?.subrequests || 0);
      if (r?.quantiles?.cpuTimeP50 != null) {
        cpuSum += Number(r.quantiles.cpuTimeP50);
        cpuCount++;
      }
    }
    workerMetrics = {
      requests24h: requests,
      errors24h: errors,
      subrequests24h: subrequests,
      cpuTimeP50Ms: cpuCount > 0 ? Math.round((cpuSum / cpuCount / 1000) * 100) / 100 : 0,
    };
  } else {
    workerError = gqlRes.data?.errors?.[0]?.message || gqlRes.error || \`HTTP \${gqlRes.status}\`;
  }

  return {
    configured: true,
    d1: d1
      ? {
          name: d1.name,
          uuid: d1.uuid,
          numTables: d1.num_tables,
          region: d1.running_in_region,
          databaseSizeBytes: Number(d1.file_size || 0),
          readQueries24h: Number(d1.read_queries_24h || 0),
          writeQueries24h: Number(d1.write_queries_24h || 0),
          rowsRead24h: Number(d1.rows_read_24h || 0),
          rowsWritten24h: Number(d1.rows_written_24h || 0),
        }
      : null,
    d1Error,
    worker: workerMetrics,
    workerError,
  };
}

function renderHtml(apiUrl) {
  return \`<!DOCTYPE html>
<html lang="vi" class="scroll-smooth">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Đăng nhập &amp; Hồ sơ - GameVault</title>
  <meta name="description" content="Đăng nhập bằng Google để xem thư viện game, thống kê giờ chơi, cấu hình PC và quản lý hoặc xóa tài khoản GameVault." />
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet" />
  <script src="https://accounts.google.com/gsi/client" async defer></script>
  <style>
    :root {
      --gv-bg: #0c0e13;
      --gv-surface: #13161f;
      --gv-surface-2: #191d28;
      --gv-accent: #ff2a44;
      --gv-accent-hover: #e11d48;
      --gv-border: rgba(255, 255, 255, 0.08);
    }
    html { color-scheme: dark; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background-color: var(--gv-bg);
      color: #f1f3f7;
    }
    .gv-glow {
      background: radial-gradient(ellipse 75% 45% at 50% 0%, rgba(255, 42, 68, 0.16) 0%, rgba(14, 165, 233, 0.06) 45%, rgba(12, 14, 19, 0) 75%);
    }
    .gv-card {
      background-color: var(--gv-surface);
      border: 1px solid var(--gv-border);
    }
    .gv-tab {
      padding: 9px 16px;
      border-radius: 10px;
      border: 1px solid var(--gv-border);
      background: var(--gv-surface);
      color: #94a3b8;
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
      transition: 0.15s all;
    }
    .gv-tab:hover { color: #fff; border-color: rgba(255, 255, 255, 0.16); }
    .gv-tab.active {
      background: var(--gv-accent);
      border-color: var(--gv-accent);
      color: #fff;
      box-shadow: 0 4px 14px rgba(255, 42, 68, 0.28);
    }
    .gv-bar { height: 7px; border-radius: 999px; background: #090b10; overflow: hidden; margin-top: 10px; border: 1px solid var(--gv-border); }
    .gv-bar > i { display: block; height: 100%; background: #10b981; transition: width 0.3s ease; }
    .gv-bar.warn > i { background: #f59e0b; }
    .gv-bar.danger > i { background: #ef4444; }
    .gv-bar.ok > i { background: #10b981; }
    code {
      background: #090b10;
      padding: 1px 6px;
      border-radius: 5px;
      font-size: 0.85em;
      color: #e2e8f0;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
  </style>
</head>
<body class="min-h-screen flex flex-col antialiased selection:bg-[#ff2a44]/40 selection:text-white">

  <!-- Unified Header -->
  <header class="border-b border-white/[0.08] bg-[#0c0e13]/85 backdrop-blur-md sticky top-0 z-50">
    <div class="max-w-6xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
      <a href="/" class="flex items-center gap-3 group shrink-0">
        <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-[#ff2a44] to-[#be123c] flex items-center justify-center font-black text-sm text-white shadow-lg shadow-[#ff2a44]/30">
          GV
        </div>
        <div>
          <div class="flex items-center gap-1.5">
            <span class="font-extrabold text-base tracking-wide text-white">GAMEVAULT</span>
            <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ff2a44]/15 text-[#ff5c70] border border-[#ff2a44]/35">PRO</span>
          </div>
          <div class="text-[11px] text-slate-400 hidden sm:block">Permanent Playtime &amp; Media</div>
        </div>
      </a>

      <nav class="hidden md:flex items-center gap-1 text-sm font-semibold" aria-label="Primary">
        <a href="/" class="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors" data-i18n="navHome">Trang chủ</a>
        <a href="\${apiUrl}/community/" class="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors" data-i18n="navCommunity">Cộng đồng ↗</a>
        <a href="/privacy" class="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors" data-i18n="navPrivacy">Bảo mật</a>
        <a href="/terms" class="px-3 py-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors" data-i18n="navTerms">Điều khoản</a>
      </nav>

      <div class="flex items-center gap-2">
        <div class="inline-flex bg-[#13161f] border border-white/[0.08] rounded-lg p-0.5" role="group" aria-label="Language">
          <button type="button" id="btn-lang-vi" onclick="setLang('vi')" class="px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm">
            VI
          </button>
          <button type="button" id="btn-lang-en" onclick="setLang('en')" class="px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white">
            EN
          </button>
        </div>

        <a id="nav-auth-pill" href="/dashboard?tab=profile" aria-current="page" class="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#ff2a44]/40 bg-[#ff2a44]/15 text-white text-xs font-semibold transition-all max-w-[190px]">
          <span id="nav-auth-pill-label" class="truncate" data-i18n="navLogin">Đăng nhập / Hồ sơ</span>
        </a>

        <button id="logout-btn" type="button" class="hidden px-3 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all cursor-pointer" data-i18n="btnSignOut">
          Đăng xuất
        </button>

        <a id="admin-portal-link" class="hidden px-3 py-1.5 rounded-lg border border-white/10 bg-[#191d28] hover:bg-[#222736] text-slate-200 text-xs font-semibold transition-all" href="\${apiUrl}/admin/">
          Admin Covers ↗
        </a>

        <a href="/downloads/latest" class="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-[#ff2a44]/30">
          <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
          <span data-i18n="navDownload">Tải về</span>
        </a>
      </div>
    </div>
    <nav class="md:hidden border-t border-white/[0.06] bg-[#0c0e13]/95 px-5 py-2 flex items-center gap-2 overflow-x-auto text-xs font-semibold" aria-label="Mobile navigation">
      <a href="/" class="px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0" data-i18n="navHome">Trang chủ</a>
      <a href="\${apiUrl}/community/" class="px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0" data-i18n="navCommunity">Cộng đồng ↗</a>
      <a id="nav-auth-mobile" href="/dashboard?tab=profile" aria-current="page" class="px-2.5 py-1 rounded-md bg-white/[0.07] text-white shrink-0" data-i18n="navProfileShort">Hồ sơ</a>
      <a href="/privacy" class="px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0" data-i18n="navPrivacy">Bảo mật</a>
      <a href="/terms" class="px-2.5 py-1 rounded-md text-slate-400 hover:text-white shrink-0" data-i18n="navTerms">Điều khoản</a>
    </nav>
  </header>

  <main class="flex-1 gv-glow">
    <div class="max-w-6xl mx-auto px-5 py-8 sm:py-10">
      <div class="flex flex-wrap items-center gap-2 mb-6" role="tablist">
        <button type="button" class="gv-tab active" id="tab-btn-profile" data-tab="profile" data-i18n="tabProfile">Đăng nhập / Hồ sơ</button>
        <button type="button" class="gv-tab" id="tab-btn-intro" data-tab="intro" data-i18n="tabIntro">Giới thiệu &amp; BXH</button>
        <button type="button" class="gv-tab hidden" id="admin-tab-btn" data-tab="admin" data-i18n="tabAdmin">Quản trị Server</button>
      </div>

      <div id="delete-success-banner" class="hidden mb-6 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 text-emerald-200 text-sm">
        <div class="font-bold text-white mb-1" data-i18n="delDoneTitle">Tài khoản GameVault đã được xóa vĩnh viễn khỏi máy chủ.</div>
        <p class="text-xs sm:text-sm text-emerald-200/90" data-i18n-html="delDoneDesc">
          Toàn bộ dữ liệu thư viện đồng bộ, phiên chơi, đánh giá, bài đăng cộng đồng và hồ sơ thiết bị trên máy chủ đã bị xóa. Nếu bạn đang mở ứng dụng Desktop, hãy bấm <strong>Đăng xuất</strong> trong app, và có thể thu hồi quyền Google bất kỳ lúc nào tại <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" class="underline font-semibold text-white">myaccount.google.com/permissions</a>.
        </p>
      </div>

      <!-- TAB 1: PROFILE / LOGIN -->
      <section id="tab-profile">
        <div class="p-6 sm:p-8 rounded-2xl gv-card">
          <div id="auth-guest">
            <div class="max-w-lg mx-auto my-4 p-6 sm:p-8 rounded-2xl bg-gradient-to-b from-[#ff2a44]/[0.09] to-[#13161f]/60 border border-[#ff2a44]/30 text-center">
              <div class="w-12 h-12 rounded-2xl bg-[#ff2a44]/15 border border-[#ff2a44]/35 text-[#ff6b7d] inline-grid place-items-center mb-4">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
              </div>
              <h1 class="text-xl sm:text-2xl font-extrabold text-white mb-2" data-i18n="loginTitle">Đăng nhập tài khoản GameVault</h1>
              <p class="text-slate-400 text-xs sm:text-sm leading-relaxed mb-5" data-i18n="loginDesc">
                Đăng nhập bằng tài khoản Google đã liên kết với ứng dụng GameVault để xem thư viện game, tổng giờ chơi, cấu hình PC hoặc xóa vĩnh viễn tài khoản của bạn.
              </p>

              <div id="google-btn-wrap" class="flex justify-center my-4 min-h-[44px]">
                <button type="button" id="google-custom-btn" onclick="triggerGoogleLogin()" class="inline-flex items-center justify-center gap-2.5 bg-white text-[#1f1f1f] border border-[#747775] rounded-full px-6 py-2.5 text-sm font-semibold cursor-pointer shadow hover:bg-slate-100 transition-all">
                  <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/></svg>
                  <span data-i18n="googleBtnLabel">Đăng nhập bằng Google</span>
                </button>
              </div>
              <p id="google-note" class="text-xs text-slate-400" data-i18n-html="loginLegalNote">
                Xem <a href="/privacy" class="text-[#ff6b7d] underline">Chính sách bảo mật</a> &amp; <a href="/terms" class="text-[#ff6b7d] underline">Điều khoản dịch vụ</a> trước khi đăng nhập.
              </p>
              <p id="auth-error" class="text-xs sm:text-sm text-red-400 font-semibold mt-3"></p>
            </div>
          </div>

          <div id="auth-profile" class="hidden space-y-6">
            <div id="profile-warning" class="hidden p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2">
              <span id="profile-warning-text"></span>
              <button type="button" onclick="loadUserProfile()" class="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 text-xs font-bold cursor-pointer" data-i18n="retryBtn">Thử lại</button>
            </div>
            <div class="flex flex-wrap items-center gap-4">
              <img id="p-avatar" class="w-14 h-14 rounded-full object-cover border-2 border-[#ff2a44] bg-[#090b10]" alt="Avatar" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <strong id="p-name" class="text-lg sm:text-xl text-white">—</strong>
                  <span id="p-admin-badge" class="hidden text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">Admin</span>
                </div>
                <div class="text-xs sm:text-sm text-slate-400 truncate mt-0.5" id="p-email">—</div>
                <div class="text-xs text-sky-400 mt-1" id="p-hw"></div>
              </div>
            </div>

            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div class="p-4 rounded-xl bg-[#191d28] border border-white/[0.08]">
                <div class="text-xs text-slate-400 mb-1" data-i18n="statTotalGames">Tổng game</div>
                <strong id="p-total-games" class="text-xl font-extrabold text-white">0</strong>
              </div>
              <div class="p-4 rounded-xl bg-[#191d28] border border-white/[0.08]">
                <div class="text-xs text-slate-400 mb-1" data-i18n="statCompleted">Phá đảo</div>
                <strong id="p-completed" class="text-xl font-extrabold text-emerald-400">0</strong>
              </div>
              <div class="p-4 rounded-xl bg-[#191d28] border border-white/[0.08]">
                <div class="text-xs text-slate-400 mb-1" data-i18n="statPlaying">Đang chơi</div>
                <strong id="p-playing" class="text-xl font-extrabold text-sky-400">0</strong>
              </div>
              <div class="p-4 rounded-xl bg-[#191d28] border border-white/[0.08]">
                <div class="text-xs text-slate-400 mb-1" data-i18n="statTotalHours">Tổng giờ chơi</div>
                <strong id="p-hours" class="text-xl font-extrabold text-white">0h</strong>
              </div>
            </div>

            <div>
              <h2 class="text-sm font-bold text-white mb-3" data-i18n="topGamesHeading">Game chơi nhiều nhất</h2>
              <div class="flex flex-col gap-2.5" id="p-games"></div>
            </div>

            <!-- Self-Service Permanent Account Deletion -->
            <div id="delete-account" class="pt-6 border-t border-white/[0.08] scroll-mt-24">
              <div class="p-5 sm:p-6 rounded-2xl bg-red-950/20 border border-red-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div class="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30 mb-2" data-i18n="dangerBadge">
                    Vùng nguy hiểm · Quyền xóa dữ liệu
                  </div>
                  <h2 class="text-base sm:text-lg font-bold text-white mb-1" data-i18n="dangerTitle">Xóa vĩnh viễn tài khoản GameVault</h2>
                  <p class="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl" data-i18n="dangerDesc">
                    Hành động này sẽ xóa ngay lập tức và không thể khôi phục toàn bộ dữ liệu trên máy chủ GameVault: hồ sơ tài khoản, thư viện game đồng bộ, phiên chơi, cấu hình thiết bị, đánh giá, bài đăng/bình luận/ảnh cộng đồng, lượt theo dõi, vật phẩm shop và báo lỗi. Dữ liệu cục bộ trên PC và tệp sao lưu trên Google Drive cá nhân của bạn không bị tự động xóa.
                  </p>
                </div>
                <button type="button" id="open-delete-modal-btn" onclick="openDeleteModal()" class="shrink-0 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-red-600/25 cursor-pointer" data-i18n="openDeleteBtn">
                  Xóa tài khoản vĩnh viễn
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- TAB 2: INTRO / LANDING -->
      <section id="tab-intro" class="hidden space-y-5">
        <div class="p-6 sm:p-8 rounded-2xl bg-gradient-to-br from-[#ff2a44]/15 via-[#13161f] to-sky-500/[0.08] border border-[#ff2a44]/25">
          <h2 class="text-xl sm:text-2xl font-extrabold text-white mb-2" data-i18n="introHeroTitle">GameVault — Thư viện game &amp; Theo dõi thời gian chơi</h2>
          <p class="text-slate-300 text-sm leading-relaxed max-w-3xl" data-i18n="introHeroDesc">
            Tự động nhận diện game đang chơi trên Windows, ghi nhận chính xác từng phiên chơi, đồng bộ thư viện nhiều máy qua Cloud, chấm điểm, đánh giá và kết nối cộng đồng game thủ.
          </p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-1.5" data-i18n="introCard1Title">Theo dõi tự động</h3>
            <p class="text-slate-400 text-xs sm:text-sm leading-relaxed" data-i18n="introCard1Desc">Tự phát hiện game đang chạy, thống kê giờ chơi theo ngày/tháng, FPS và cấu hình phần cứng.</p>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-1.5" data-i18n="introCard2Title">Đồng bộ nhiều máy</h3>
            <p class="text-slate-400 text-xs sm:text-sm leading-relaxed" data-i18n="introCard2Desc">Lưu trạng thái phá đảo, ghi chú, ảnh bìa và lịch sử phiên chơi an toàn trên Cloudflare.</p>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-1.5" data-i18n="introCard3Title">Cộng đồng &amp; BXH</h3>
            <p class="text-slate-400 text-xs sm:text-sm leading-relaxed" data-i18n="introCard3Desc">Bảng xếp hạng Top Game, Top Người chơi, đánh giá &amp; chia sẻ khoảnh khắc trong game.</p>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-3" data-i18n="topCommunityGames">Top Game Cộng đồng</h3>
            <div class="flex flex-col gap-2.5" id="c-games"></div>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <h3 class="text-base font-bold text-white mb-3" data-i18n="topCommunityPlayers">Top Người chơi (Giờ chơi)</h3>
            <div class="flex flex-col gap-2.5" id="c-players"></div>
          </div>
        </div>
      </section>

      <!-- TAB 3: ADMIN SERVER MONITOR (Strict Admin Only) -->
      <section id="tab-admin" class="hidden space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#191d28] border border-white/[0.08] text-xs font-semibold text-slate-200">
            <span class="w-2 h-2 rounded-full bg-slate-400" id="health-dot"></span>
            <span id="health-text">Đang kiểm tra server...</span>
          </span>
          <button type="button" id="admin-refresh-btn" class="px-4 py-2 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-xs sm:text-sm font-semibold text-slate-200 transition-all" data-i18n="adminRefresh">Làm mới số liệu Server</button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="p-5 rounded-2xl gv-card">
            <div class="text-xs text-slate-400 mb-1.5">D1 Rows Written (24h / Free 100k)</div>
            <div class="text-2xl font-extrabold text-white" id="m-written">—</div>
            <div class="gv-bar" id="b-written"><i style="width:0%"></i></div>
            <div class="text-xs text-slate-400 mt-2" id="s-written">Đang tải...</div>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <div class="text-xs text-slate-400 mb-1.5">D1 Rows Read (24h / Free 5M)</div>
            <div class="text-2xl font-extrabold text-white" id="m-read">—</div>
            <div class="gv-bar ok" id="b-read"><i style="width:0%"></i></div>
            <div class="text-xs text-slate-400 mt-2" id="s-read">Đang tải...</div>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <div class="text-xs text-slate-400 mb-1.5">D1 Storage (Free 5 GB)</div>
            <div class="text-2xl font-extrabold text-white" id="m-size">—</div>
            <div class="gv-bar ok" id="b-size"><i style="width:0%"></i></div>
            <div class="text-xs text-slate-400 mt-2" id="s-size">Đang tải...</div>
          </div>
          <div class="p-5 rounded-2xl gv-card">
            <div class="text-xs text-slate-400 mb-1.5">Worker Invocations (24h / Free 100k)</div>
            <div class="text-2xl font-extrabold text-white" id="m-req">—</div>
            <div class="gv-bar ok" id="b-req"><i style="width:0%"></i></div>
            <div class="text-xs text-slate-400 mt-2" id="s-req">Đang tải...</div>
          </div>
        </div>

        <div id="admin-db-box" class="p-5 rounded-2xl gv-card">
          <h3 class="text-base font-bold text-white mb-2">Thống kê nội bộ GameVault D1</h3>
          <div class="text-sm text-slate-400" id="admin-db-text">—</div>
        </div>

        <div id="cf-setup-box" class="hidden p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-sm text-amber-100">
          <strong>Chưa gắn Cloudflare API Token (Read-only):</strong> Để xem trực tiếp số liệu D1 &amp; Worker, dán API Token quyền đọc (<em>D1:Read + Account Analytics:Read</em>) vào đây hoặc đặt secret <code>CF_API_TOKEN</code> trên Worker.
          <div class="flex flex-wrap items-center gap-2 mt-3 max-w-xl">
            <input id="cf-token-input" class="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-white/10 bg-[#090b10] text-slate-100 text-xs sm:text-sm" type="password" placeholder="Dán Cloudflare API Token (Read-only)..." />
            <button type="button" id="cf-token-save" class="px-4 py-2 rounded-lg bg-[#ff2a44] hover:bg-[#e11d48] text-white font-bold text-xs sm:text-sm">Lưu Token</button>
            <button type="button" id="cf-token-clear" class="hidden px-3 py-2 rounded-lg bg-[#191d28] border border-white/10 text-slate-200 text-xs sm:text-sm">Xóa</button>
          </div>
        </div>
      </section>
    </div>
  </main>

  <!-- Delete Confirmation Modal -->
  <div id="delete-modal" class="fixed inset-0 z-[100] hidden bg-black/80 backdrop-blur-sm items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="delete-modal-title" onclick="closeDeleteModal()">
    <div class="max-w-md w-full rounded-2xl bg-[#13161f] border border-red-500/40 p-6 shadow-2xl" onclick="event.stopPropagation()">
      <h3 id="delete-modal-title" class="text-lg font-extrabold text-white mb-2" data-i18n="modalTitle">Xác nhận xóa tài khoản vĩnh viễn</h3>
      <p class="text-xs sm:text-sm text-slate-300 leading-relaxed mb-4" data-i18n-html="modalDesc">
        Mọi dữ liệu trên máy chủ GameVault của bạn sẽ bị xóa vĩnh viễn ngay lập tức và <strong>không thể khôi phục</strong>. Nhập chính xác chữ <code>DELETE</code> bên dưới để tiếp tục:
      </p>
      <input id="delete-confirm-input" type="text" autocomplete="off" spellcheck="false" placeholder="DELETE" class="w-full px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#090b10] text-white text-sm font-mono tracking-wider focus:outline-none focus:border-red-500 mb-3" />
      <p id="delete-modal-error" class="text-xs text-red-400 font-semibold mb-3 hidden"></p>
      <div class="flex items-center justify-end gap-2.5">
        <button type="button" onclick="closeDeleteModal()" class="px-4 py-2 rounded-xl bg-[#191d28] hover:bg-[#222736] border border-white/10 text-slate-200 text-xs sm:text-sm font-semibold" data-i18n="modalCancel">Hủy</button>
        <button type="button" id="confirm-delete-btn" onclick="submitAccountDeletion()" disabled class="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold transition-all" data-i18n="modalConfirm">Xác nhận xóa vĩnh viễn</button>
      </div>
    </div>
  </div>

  <!-- Unified Footer -->
  <footer class="border-t border-white/[0.06] bg-[#0c0e13] py-8 text-slate-500 text-xs sm:text-sm">
    <div class="max-w-6xl mx-auto px-5 flex flex-col sm:flex-row items-center justify-between gap-4">
      <div data-i18n="footerCopy">© 2026 GameVault. Lưu giữ kỷ niệm &amp; thời gian chơi game bền vững.</div>
      <div class="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
        <a href="/" class="hover:text-slate-300 transition-colors" data-i18n="navHome">Trang chủ</a>
        <a href="/downloads/latest" class="hover:text-slate-300 transition-colors" data-i18n="navDownload">Tải về</a>
        <a href="/dashboard?tab=profile#delete-account" class="text-slate-300 transition-colors" data-i18n="footerAccount">Hồ sơ &amp; Xóa tài khoản</a>
        <a href="\${apiUrl}/community/" class="hover:text-slate-300 transition-colors" data-i18n="navCommunity">Cộng đồng ↗</a>
        <a href="/privacy" class="hover:text-slate-300 transition-colors" data-i18n="navPrivacy">Bảo mật</a>
        <a href="/terms" class="hover:text-slate-300 transition-colors" data-i18n="navTerms">Điều khoản</a>
        <a href="mailto:son62320@gmail.com" class="hover:text-slate-300 transition-colors" data-i18n="footerContact">Liên hệ</a>
      </div>
    </div>
  </footer>

  <script>
    const API_URL = \${JSON.stringify(apiUrl)};
    const LS_SESSION = 'gv_dash_session_token';
    const LS_ADMIN_SESSION = 'gv_admin_session_token';
    const LS_USER_CACHE = 'gv_web_user_cache';
    const LS_CF_TOKEN = 'gv_dash_cf_token';
    const REFRESH_THRESHOLD_SEC = 15 * 86400;
    let isAdminUser = false;
    let activeUserName = '';
    let activeUserAvatar = '';
    let activeUserEmail = '';
    let refreshInFlight = null;
    let gsiReady = false;
    let currentLang = localStorage.getItem('gamevault.web.lang') === 'en' ? 'en' : 'vi';

    const enDict = {
      docTitle: 'Sign in & Profile - GameVault',
      navHome: 'Home',
      navCommunity: 'Community ↗',
      navProfileShort: 'Profile',
      navPrivacy: 'Privacy',
      navTerms: 'Terms',
      navLogin: 'Sign in / Profile',
      navDownload: 'Download',
      btnSignOut: 'Sign out',
      retryBtn: 'Retry',
      tabProfile: 'Sign in / Profile',
      tabIntro: 'Overview & Rankings',
      tabAdmin: 'Server Admin',
      loginTitle: 'Sign in to your GameVault Account',
      loginDesc: 'Sign in with the Google account linked to GameVault to inspect your game library, playtime stats, PC hardware profiles, or permanently delete your account.',
      googleBtnLabel: 'Sign in with Google',
      loginLegalNote: 'Review our <a href="/privacy" class="text-[#ff6b7d] underline">Privacy Policy</a> &amp; <a href="/terms" class="text-[#ff6b7d] underline">Terms of Service</a> before signing in.',
      statTotalGames: 'Total Games',
      statCompleted: 'Completed',
      statPlaying: 'Playing',
      statTotalHours: 'Total Hours',
      topGamesHeading: 'Most Played Games',
      dangerBadge: 'Danger Zone · Data Erasure',
      dangerTitle: 'Permanently Delete GameVault Account',
      dangerDesc: 'This permanently and irreversibly erases all of your server-side GameVault data: account profile, synced library, playtime sessions, hardware profiles, ratings, community posts/comments/images, follows, shop records, and bug reports. Local PC data and files in your personal Google Drive are not automatically erased.',
      openDeleteBtn: 'Delete Account Permanently',
      modalTitle: 'Confirm Permanent Account Deletion',
      modalDesc: 'All of your GameVault server records will be permanently deleted right away and <strong>cannot be undone</strong>. Type <code>DELETE</code> below to proceed:',
      modalCancel: 'Cancel',
      modalConfirm: 'Delete Permanently',
      modalDeleting: 'Deleting account...',
      delDoneTitle: 'Your GameVault account has been permanently deleted.',
      delDoneDesc: 'All server-side library sync records, sessions, ratings, community content, and hardware profiles have been erased. Remember to click <strong>Sign out</strong> in the Desktop app if it is open, and you can revoke Google permissions anytime at <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" class="underline font-semibold text-white">myaccount.google.com/permissions</a>.',
      introHeroTitle: 'GameVault — Game Library & Playtime Tracker',
      introHeroDesc: 'Automatically detect running Windows games, record accurate sessions, sync across multiple PCs, rate games, and connect with the community.',
      introCard1Title: 'Auto Tracking',
      introCard1Desc: 'Detects active games, tracks daily/monthly hours, FPS metrics, and PC hardware specs.',
      introCard2Title: 'Multi-PC Sync',
      introCard2Desc: 'Safely syncs completion status, notes, covers, and session history on Cloudflare.',
      introCard3Title: 'Community & Leaderboards',
      introCard3Desc: 'Top Games, Top Players leaderboards, game reviews, and screenshot sharing.',
      topCommunityGames: 'Top Community Games',
      topCommunityPlayers: 'Top Players (Playtime)',
      adminRefresh: 'Refresh Server Metrics',
      footerCopy: '© 2026 GameVault. Permanent Playtime & Gaming Memories.',
      footerAccount: 'Profile & Delete Account',
      footerContact: 'Contact'
    };

    const viTitle = document.title;
    const $ = (id) => document.getElementById(id);
    const fmtNum = (n) => Number(n || 0).toLocaleString('en-US');
    const fmtMb = (bytes) => (Number(bytes || 0) / (1024 * 1024)).toFixed(2) + ' MB';
    const fmtHours = (mins) => (Number(mins || 0) / 60).toFixed(1) + 'h';
    function msg(key, viText, enText) {
      return currentLang === 'en' ? (enText || enDict[key] || viText) : viText;
    }

    function setLang(lang) {
      currentLang = lang;
      localStorage.setItem('gamevault.web.lang', lang);
      document.documentElement.lang = lang;
      document.title = lang === 'en' ? enDict.docTitle : viTitle;
      document.querySelectorAll('[data-i18n]').forEach((el) => {
        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.textContent;
        const key = el.getAttribute('data-i18n');
        el.textContent = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;
      });
      document.querySelectorAll('[data-i18n-html]').forEach((el) => {
        if (el.dataset.gvVi === undefined) el.dataset.gvVi = el.innerHTML;
        const key = el.getAttribute('data-i18n-html');
        el.innerHTML = lang === 'en' ? (enDict[key] || el.dataset.gvVi) : el.dataset.gvVi;
      });
      const viBtn = $('btn-lang-vi');
      const enBtn = $('btn-lang-en');
      if (lang === 'vi') {
        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';
        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';
      } else {
        enBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all bg-[#191d28] text-white shadow-sm';
        viBtn.className = 'px-2.5 py-1 rounded-md text-xs font-bold transition-all text-slate-400 hover:text-white';
      }
      syncSignedInChrome();
    }

    function decodeJwtPayload(token) {
      if (!token || typeof token !== 'string') return null;
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      try {
        let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const p = JSON.parse(new TextDecoder().decode(bytes));
        if (!p || typeof p.uid !== 'string' || !p.uid.trim()) return null;
        if (!Number.isSafeInteger(p.exp) || p.exp <= Math.floor(Date.now() / 1000)) return null;
        return p;
      } catch {
        return null;
      }
    }

    function getSessionToken() {
      const d = localStorage.getItem(LS_SESSION);
      const a = localStorage.getItem(LS_ADMIN_SESSION);
      const raw = d || a;
      if (!raw) return null;
      const payload = decodeJwtPayload(raw);
      if (!payload) {
        clearWebSession(false);
        return null;
      }
      if (!d) localStorage.setItem(LS_SESSION, raw);
      if (!a) localStorage.setItem(LS_ADMIN_SESSION, raw);
      return raw;
    }

    function saveSessionToken(token) {
      if (!token || typeof token !== 'string') return;
      const clean = token.trim();
      localStorage.setItem(LS_SESSION, clean);
      localStorage.setItem(LS_ADMIN_SESSION, clean);
    }

    function readUserCache(expectedUid) {
      try {
        const parsed = JSON.parse(localStorage.getItem(LS_USER_CACHE) || 'null');
        if (!parsed || typeof parsed !== 'object') return null;
        if (expectedUid && parsed.uid && parsed.uid !== expectedUid) return null;
        return parsed;
      } catch {
        return null;
      }
    }

    function saveUserCache(info) {
      try {
        localStorage.setItem(LS_USER_CACHE, JSON.stringify({
          uid: info.uid || '',
          email: info.email || '',
          displayName: info.displayName || 'GameVault User',
          avatarUrl: info.avatarUrl || '',
          isAdmin: Boolean(info.isAdmin),
          updatedAt: Date.now(),
        }));
      } catch {}
    }

    function clearWebSession(disableGisAutoSelect = true) {
      localStorage.removeItem(LS_SESSION);
      localStorage.removeItem(LS_ADMIN_SESSION);
      localStorage.removeItem(LS_USER_CACHE);
      isAdminUser = false;
      activeUserName = '';
      activeUserAvatar = '';
      activeUserEmail = '';
      if (disableGisAutoSelect) {
        try { window.google?.accounts?.id?.disableAutoSelect?.(); } catch {}
      }
    }

    function syncSignedInChrome() {
      const token = getSessionToken();
      const pill = $('nav-auth-pill');
      const mobileLink = $('nav-auth-mobile');
      if (token && activeUserName) {
        $('tab-btn-profile').textContent = (currentLang === 'vi' ? 'Hồ sơ: ' : 'Profile: ') + activeUserName;
        if (pill) {
          pill.className = 'hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-[#191d28] hover:bg-[#222736] text-white text-xs font-semibold transition-all max-w-[190px]';
          pill.title = activeUserEmail || activeUserName;
          const initial = escapeHtml((activeUserName || 'G').trim().charAt(0).toUpperCase() || 'G');
          const avatarHtml = activeUserAvatar && (activeUserAvatar.startsWith('https://') || activeUserAvatar.startsWith('/'))
            ? '<img src="' + escapeHtml(activeUserAvatar) + '" alt="" class="w-5 h-5 rounded-full object-cover border border-[#ff2a44]/60 shrink-0" />'
            : '<span class="w-5 h-5 rounded-full bg-[#ff2a44]/25 text-[#ff8594] text-[10px] font-bold inline-flex items-center justify-center shrink-0">' + initial + '</span>';
          pill.innerHTML = avatarHtml + '<span class="truncate">' + escapeHtml(activeUserName) + '</span>';
        }
        if (mobileLink) mobileLink.textContent = activeUserName;
      } else {
        $('tab-btn-profile').textContent = msg('tabProfile', 'Đăng nhập / Hồ sơ', 'Sign in / Profile');
        if (pill) {
          pill.className = 'hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#ff2a44]/40 bg-[#ff2a44]/15 text-white text-xs font-semibold transition-all max-w-[190px]';
          pill.removeAttribute('title');
          pill.innerHTML = '<span class="truncate">' + escapeHtml(msg('navLogin', 'Đăng nhập / Hồ sơ', 'Sign in / Profile')) + '</span>';
        }
        if (mobileLink) mobileLink.textContent = msg('navProfileShort', 'Hồ sơ', 'Profile');
      }
    }

    async function maybeRefreshSessionInBackground(token) {
      const payload = decodeJwtPayload(token);
      if (!payload || refreshInFlight) return;
      const remaining = payload.exp - Math.floor(Date.now() / 1000);
      if (remaining > REFRESH_THRESHOLD_SEC) return;
      refreshInFlight = (async () => {
        try {
          const res = await fetch(API_URL + '/api/auth/refresh', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
          });
          if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data?.token && decodeJwtPayload(data.token)) {
              saveSessionToken(data.token);
            }
          }
        } catch {}
        finally {
          refreshInFlight = null;
        }
      })();
    }

    function escapeHtml(s) {
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }

    function setBar(barId, pct) {
      const el = $(barId);
      if (!el) return;
      const clamped = Math.max(0, Math.min(100, pct));
      el.firstElementChild.style.width = clamped + '%';
      el.classList.remove('ok', 'warn', 'danger');
      el.classList.add(clamped >= 80 ? 'danger' : clamped >= 50 ? 'warn' : 'ok');
    }

    function switchTab(name) {
      if (name === 'admin' && !isAdminUser) name = 'profile';
      for (const t of ['intro', 'profile', 'admin']) {
        const tabEl = $('tab-' + t);
        if (tabEl) tabEl.classList.toggle('hidden', t !== name);
      }
      document.querySelectorAll('.gv-tab').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === name);
      });
      if (name === 'admin' && isAdminUser) {
        loadAdminServerStatus();
      }
    }

    document.querySelectorAll('.gv-tab').forEach((btn) => {
      btn.onclick = () => switchTab(btn.dataset.tab);
    });

    function openDeleteModal() {
      $('delete-confirm-input').value = '';
      $('confirm-delete-btn').disabled = true;
      $('confirm-delete-btn').textContent = msg('modalConfirm', 'Xác nhận xóa vĩnh viễn', 'Delete Permanently');
      $('delete-modal-error').classList.add('hidden');
      $('delete-modal-error').textContent = '';
      const modal = $('delete-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      setTimeout(() => $('delete-confirm-input').focus(), 20);
    }

    function closeDeleteModal() {
      const modal = $('delete-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    $('delete-confirm-input').addEventListener('input', (e) => {
      const val = String(e.target.value || '').trim().toUpperCase();
      $('confirm-delete-btn').disabled = val !== 'DELETE';
    });

    async function submitAccountDeletion() {
      const token = getSessionToken();
      if (!token) return;
      const btn = $('confirm-delete-btn');
      const errEl = $('delete-modal-error');
      errEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = msg('modalDeleting', 'Đang xóa tài khoản...', 'Deleting account...');

      try {
        const res = await fetch(API_URL + '/api/users/me', {
          method: 'DELETE',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ confirm: 'DELETE' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          errEl.textContent = data?.error || ('HTTP ' + res.status);
          errEl.classList.remove('hidden');
          btn.disabled = false;
          btn.textContent = msg('modalConfirm', 'Xác nhận xóa vĩnh viễn', 'Delete Permanently');
          return;
        }
        clearWebSession(true);
        closeDeleteModal();
        $('delete-success-banner').classList.remove('hidden');
        await loadUserProfile();
      } catch (err) {
        errEl.textContent = err?.message || 'Network error';
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = msg('modalConfirm', 'Xác nhận xóa vĩnh viễn', 'Delete Permanently');
      }
    }

    async function loadPublicCommunity() {
      try {
        const res = await fetch('/api/public-summary');
        const data = await res.json();
        const games = data.topGames || [];
        $('c-games').innerHTML = games.length
          ? games.map((g, i) =>
            '<div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#191d28] border border-white/[0.08]">' +
              '<div class="flex items-center gap-2.5 min-w-0">' +
                '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#ff2a44]/15 text-[#ff6b7d] border border-[#ff2a44]/35 shrink-0">#' + (i + 1) + '</span>' +
                (g.coverUrl ? '<img class="w-9 h-12 rounded object-cover bg-[#090b10] shrink-0" src="' + escapeHtml(g.coverUrl.startsWith('/') ? API_URL + g.coverUrl : g.coverUrl) + '" alt="" />' : '') +
                '<div class="min-w-0">' +
                  '<div class="truncate font-semibold text-xs sm:text-sm text-white">' + escapeHtml(g.title) + '</div>' +
                  '<div class="text-[11px] text-slate-400">' + fmtHours(g.totalMinutes) + ' · ' + g.players + ' players</div>' +
                '</div>' +
              '</div>' +
              (g.averageScore ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 shrink-0">' + Number(g.averageScore).toFixed(1) + '★</span>' : '') +
            '</div>'
          ).join('')
          : '<div class="text-xs text-slate-400">—</div>';

        const players = data.topPlayers || [];
        $('c-players').innerHTML = players.length
          ? players.map((p, i) =>
            '<div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#191d28] border border-white/[0.08]">' +
              '<div class="flex items-center gap-2.5 min-w-0">' +
                '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#ff2a44]/15 text-[#ff6b7d] border border-[#ff2a44]/35 shrink-0">#' + (i + 1) + '</span>' +
                '<div class="min-w-0">' +
                  '<div class="truncate font-semibold text-xs sm:text-sm text-white">' + escapeHtml(p.nickname) + '</div>' +
                  '<div class="text-[11px] text-slate-400">' + p.completedGames + '/' + p.totalGames + ' completed</div>' +
                '</div>' +
              '</div>' +
              '<strong class="text-xs sm:text-sm text-sky-400 shrink-0">' + fmtHours(p.totalMinutes) + '</strong>' +
            '</div>'
          ).join('')
          : '<div class="text-xs text-slate-400">—</div>';
      } catch {}
    }

    async function loadAdminServerStatus() {
      const token = getSessionToken();
      if (!token || !isAdminUser) return;
      const cfToken = localStorage.getItem(LS_CF_TOKEN) || '';
      if (cfToken) {
        $('cf-token-input').value = cfToken;
        $('cf-token-clear').classList.remove('hidden');
      } else {
        $('cf-token-clear').classList.add('hidden');
      }

      const headers = { Authorization: 'Bearer ' + token };
      if (cfToken) headers['X-CF-Token'] = cfToken;

      const res = await fetch('/api/status', { headers });
      if (!res.ok) return;
      const data = await res.json();

      if (data.health?.ok) {
        $('health-dot').className = 'w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#10b981]';
        $('health-text').textContent = 'Worker Online · ' + data.health.latencyMs + 'ms';
      } else {
        $('health-dot').className = 'w-2 h-2 rounded-full bg-red-500';
        $('health-text').textContent = 'Worker Error (' + (data.health?.status || 'offline') + ')';
      }

      const cf = data.cloudflare;
      if (!cf?.configured || (!cf.d1 && !cf.worker)) {
        $('cf-setup-box').classList.remove('hidden');
        $('s-written').textContent = cf?.d1Error ? 'CF Token Error: ' + cf.d1Error : 'Missing CF Token';
        $('s-read').textContent = 'Missing CF Token';
        $('s-size').textContent = 'Missing CF Token';
        $('s-req').textContent = 'Missing CF Token';
      } else {
        $('cf-setup-box').classList.add('hidden');
      }

      if (cf?.d1) {
        const d1 = cf.d1;
        $('m-written').textContent = fmtNum(d1.rowsWritten24h);
        setBar('b-written', (d1.rowsWritten24h / 100000) * 100);
        $('s-written').textContent = fmtNum(d1.writeQueries24h) + ' writes · ' + ((d1.rowsWritten24h / 100000) * 100).toFixed(1) + '%';

        $('m-read').textContent = fmtNum(d1.rowsRead24h);
        setBar('b-read', (d1.rowsRead24h / 5000000) * 100);
        $('s-read').textContent = fmtNum(d1.readQueries24h) + ' reads · ' + ((d1.rowsRead24h / 5000000) * 100).toFixed(2) + '%';

        $('m-size').textContent = fmtMb(d1.databaseSizeBytes);
        setBar('b-size', (d1.databaseSizeBytes / (5 * 1024 * 1024 * 1024)) * 100);
        $('s-size').textContent = d1.numTables + ' tables · ' + (d1.region || 'APAC');
      }

      if (cf?.worker) {
        const w = cf.worker;
        $('m-req').textContent = fmtNum(w.requests24h);
        setBar('b-req', (w.requests24h / 100000) * 100);
        $('s-req').textContent = w.errors24h + ' errors · CPU p50 ' + w.cpuTimeP50Ms + 'ms';
      } else if (cf?.configured && cf?.workerError) {
        $('s-req').textContent = 'Analytics: ' + cf.workerError;
      }

      if (data.admin?.stats) {
        const a = data.admin.stats;
        $('admin-db-text').textContent =
          'Covers: ' + a.totalCovers + ' (Cloud: ' + a.cloudCovers + ', Missing: ' + a.missingCovers + ') · Library rows: ' + a.libraryGamesCount + ' · Reviews: ' + a.reviewsCount + ' · Images in D1: ' + a.storedImagesCount;
      }
    }

    async function loadUserProfile() {
      const token = getSessionToken();
      if (!token) {
        clearWebSession(false);
        $('admin-tab-btn').classList.add('hidden');
        $('admin-portal-link').classList.add('hidden');
        $('auth-guest').classList.remove('hidden');
        $('auth-profile').classList.add('hidden');
        $('logout-btn').classList.add('hidden');
        $('profile-warning').classList.add('hidden');
        syncSignedInChrome();
        return;
      }

      const jwtPayload = decodeJwtPayload(token);
      const cached = readUserCache(jwtPayload?.uid);
      activeUserName = cached?.displayName || jwtPayload?.displayName || jwtPayload?.email || 'GameVault User';
      activeUserEmail = cached?.email || jwtPayload?.email || '';
      activeUserAvatar = cached?.avatarUrl || '';
      isAdminUser = Boolean(cached?.isAdmin);

      $('auth-guest').classList.add('hidden');
      $('auth-profile').classList.remove('hidden');
      $('logout-btn').classList.remove('hidden');
      $('profile-warning').classList.add('hidden');
      $('p-name').textContent = activeUserName;
      $('p-email').textContent = activeUserEmail || ('UID: ' + (jwtPayload?.uid || '—'));
      if (activeUserAvatar) {
        $('p-avatar').src = activeUserAvatar.startsWith('/') ? API_URL + activeUserAvatar : activeUserAvatar;
      } else {
        $('p-avatar').removeAttribute('src');
      }
      $('admin-tab-btn').classList.toggle('hidden', !isAdminUser);
      $('admin-portal-link').classList.toggle('hidden', !isAdminUser);
      $('p-admin-badge').classList.toggle('hidden', !isAdminUser);
      syncSignedInChrome();

      const headers = { Authorization: 'Bearer ' + token };
      try {
        const [libRes, meRes] = await Promise.all([
          fetch(API_URL + '/api/library', { headers }),
          fetch(API_URL + '/api/community/me', { headers }),
        ]);

        if (libRes.status === 401 || meRes.status === 401) {
          clearWebSession(true);
          $('auth-error').textContent = currentLang === 'vi'
            ? 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.'
            : 'Your session expired. Please sign in again.';
          return loadUserProfile();
        }

        if (!libRes.ok && !meRes.ok) {
          $('profile-warning-text').textContent = currentLang === 'vi'
            ? 'Tạm thời không tải được đầy đủ dữ liệu từ máy chủ (HTTP ' + libRes.status + '). Phiên đăng nhập của bạn vẫn được giữ nguyên.'
            : 'Temporarily unable to load full server data (HTTP ' + libRes.status + '). Your session is still active.';
          $('profile-warning').classList.remove('hidden');
          return;
        }

        const lib = libRes.ok ? await libRes.json() : null;
        const me = meRes.ok ? await meRes.json() : null;
        isAdminUser = Boolean(me?.isAdmin);

        if (!libRes.ok || !meRes.ok) {
          const failedCode = !libRes.ok ? libRes.status : meRes.status;
          $('profile-warning-text').textContent = currentLang === 'vi'
            ? 'Một số dữ liệu tạm thời chưa tải được (HTTP ' + failedCode + ').'
            : 'Some profile data could not be loaded right now (HTTP ' + failedCode + ').';
          $('profile-warning').classList.remove('hidden');
        }

        $('admin-tab-btn').classList.toggle('hidden', !isAdminUser);
        $('admin-portal-link').classList.toggle('hidden', !isAdminUser);
        $('p-admin-badge').classList.toggle('hidden', !isAdminUser);

        activeUserName = me?.nickname || jwtPayload?.displayName || jwtPayload?.email || 'GameVault User';
        activeUserEmail = jwtPayload?.email || activeUserEmail || ('UID: ' + (me?.uid || '—'));
        activeUserAvatar = me?.avatarUrl ? (me.avatarUrl.startsWith('/') ? API_URL + me.avatarUrl : me.avatarUrl) : '';

        saveUserCache({
          uid: me?.uid || jwtPayload?.uid,
          email: activeUserEmail,
          displayName: activeUserName,
          avatarUrl: activeUserAvatar,
          isAdmin: isAdminUser,
        });
        syncSignedInChrome();

        $('p-name').textContent = activeUserName;
        $('p-email').textContent = activeUserEmail || ('UID: ' + (me?.uid || '—'));
        if (activeUserAvatar) {
          $('p-avatar').src = activeUserAvatar;
        } else {
          $('p-avatar').removeAttribute('src');
        }

        if (me?.uid) {
          fetch(API_URL + '/api/users/' + encodeURIComponent(me.uid)).then(r => r.ok ? r.json() : null).then(u => {
            if (u && (u.gpu || u.cpu || u.ramGb)) {
              $('p-hw').textContent = [u.cpu, u.gpu, u.ramGb ? u.ramGb + 'GB RAM' : ''].filter(Boolean).join(' · ');
            }
          }).catch(() => {});
        }

        if (lib) {
          const st = lib?.stats || {};
          $('p-total-games').textContent = fmtNum(st.total || 0);
          $('p-completed').textContent = fmtNum(st.completed || 0);
          $('p-playing').textContent = fmtNum(st.playing || 0);
          $('p-hours').textContent = fmtHours(st.totalPlaytimeMinutes || 0);

          const topGames = (lib?.games || [])
            .slice()
            .sort((a, b) => (b.playtimeMinutes || 0) - (a.playtimeMinutes || 0))
            .slice(0, 6);

          $('p-games').innerHTML = topGames.length
            ? topGames.map(g =>
              '<div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#191d28] border border-white/[0.08]">' +
                '<div class="flex items-center gap-2.5 min-w-0">' +
                  (g.coverUrl ? '<img class="w-9 h-12 rounded object-cover bg-[#090b10] shrink-0" src="' + escapeHtml(g.coverUrl.startsWith('/') ? API_URL + g.coverUrl : g.coverUrl) + '" alt="" />' : '') +
                  '<div class="min-w-0">' +
                    '<div class="truncate font-semibold text-xs sm:text-sm text-white">' + escapeHtml(g.title) + '</div>' +
                    '<div class="text-[11px] text-slate-400">' + escapeHtml(g.status || 'backlog') + '</div>' +
                  '</div>' +
                '</div>' +
                '<strong class="text-xs sm:text-sm text-white shrink-0">' + fmtHours(g.playtimeMinutes) + '</strong>' +
              '</div>'
            ).join('')
            : '<div class="text-xs text-slate-400">—</div>';
        }

        void maybeRefreshSessionInBackground(token);
      } catch (err) {
        $('profile-warning-text').textContent = (currentLang === 'vi'
          ? 'Lỗi kết nối máy chủ: '
          : 'Network error while refreshing profile: ') + (err?.message || 'Network error');
        $('profile-warning').classList.remove('hidden');
      }
    }

    async function initGoogleSignIn() {
      try {
        let clientId = '772752742447-4qhtfeqmelvqd4poeb73kb0teukj7puv.apps.googleusercontent.com';
        try {
          const res = await fetch(API_URL + '/api/admin/config');
          const cfg = await res.json();
          if (cfg?.webGoogleClientId) clientId = cfg.webGoogleClientId;
        } catch {}

        const render = () => {
          if (!window.google?.accounts?.id) return false;
          try {
            window.google.accounts.id.initialize({
              client_id: clientId,
              callback: async (resp) => {
                if (!resp?.credential) return;
                $('delete-success-banner').classList.add('hidden');
                $('auth-error').textContent = currentLang === 'vi' ? 'Đang xác thực tài khoản Google...' : 'Signing in with Google...';
                try {
                  const authRes = await fetch(API_URL + '/api/auth/google', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ idToken: resp.credential }),
                  });
                  const data = await authRes.json();
                  if (!authRes.ok || !data?.token) {
                    $('auth-error').textContent = data?.error || 'Google sign-in failed';
                    return;
                  }
                  saveSessionToken(data.token);
                  if (data.user) {
                    saveUserCache({
                      uid: data.user.uid,
                      email: data.user.email,
                      displayName: data.user.displayName,
                      avatarUrl: data.user.photoUrl || '',
                      isAdmin: false,
                    });
                  }
                  $('auth-error').textContent = '';
                  await loadUserProfile();
                } catch (err) {
                  $('auth-error').textContent = (err?.message || err);
                }
              },
            });
            $('google-btn-wrap').innerHTML = '';
            window.google.accounts.id.renderButton($('google-btn-wrap'), {
              theme: 'filled_black',
              size: 'large',
              width: 300,
              text: 'signin_with',
              shape: 'pill',
              logo_alignment: 'left',
            });
            gsiReady = true;
            return true;
          } catch (e) {
            return false;
          }
        };

        if (!render()) {
          const t = setInterval(() => { if (render()) clearInterval(t); }, 200);
          setTimeout(() => clearInterval(t), 8000);
        }
      } catch {}
    }

    function triggerGoogleLogin() {
      if (window.google?.accounts?.id && gsiReady) {
        try { window.google.accounts.id.prompt(); } catch {}
      } else {
        $('auth-error').textContent = currentLang === 'vi'
          ? 'Đang tải nút đăng nhập Google, vui lòng đợi giây lát hoặc tải lại trang.'
          : 'Google Sign-In is still loading. Please wait a moment or reload the page.';
      }
    }

    $('admin-refresh-btn').onclick = () => loadAdminServerStatus();
    $('cf-token-save').onclick = () => {
      const v = $('cf-token-input').value.trim();
      if (v) localStorage.setItem(LS_CF_TOKEN, v);
      loadAdminServerStatus();
    };
    $('cf-token-clear').onclick = () => {
      localStorage.removeItem(LS_CF_TOKEN);
      $('cf-token-input').value = '';
      loadAdminServerStatus();
    };
    $('logout-btn').onclick = () => {
      clearWebSession(true);
      loadUserProfile();
      switchTab('profile');
    };

    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    const urlToken = searchParams.get('token') || searchParams.get('session') || hashParams.get('token');
    if (urlToken && decodeJwtPayload(urlToken.trim())) {
      saveSessionToken(urlToken.trim());
      const cleanHash = hashParams.has('token') ? '' : (window.location.hash || '');
      window.history.replaceState({}, document.title, window.location.pathname + cleanHash);
    }

    const hash = window.location.hash.toLowerCase();
    let initialTab = 'profile';
    if (searchParams.get('tab') === 'intro' || hash === '#intro') {
      initialTab = 'intro';
    } else if (searchParams.get('tab') === 'admin' || hash === '#admin') {
      initialTab = 'admin';
    }

    setLang(currentLang);
    switchTab(initialTab);
    loadPublicCommunity();
    loadUserProfile();
    initGoogleSignIn();

    window.addEventListener('pageshow', (event) => {
      if (event.persisted) {
        loadUserProfile();
      } else {
        syncSignedInChrome();
      }
    });
    window.addEventListener('storage', (e) => {
      if (!e.key || e.key === LS_SESSION || e.key === LS_ADMIN_SESSION || e.key === LS_USER_CACHE) {
        loadUserProfile();
      }
    });
  </script>
</body>
</html>\`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const apiUrl = (env.GAMEVAULT_API_URL || DEFAULT_API_URL).replace(/\\/+$/, '');
    const accountId = env.CF_ACCOUNT_ID || DEFAULT_CF_ACCOUNT_ID;
    const d1Id = env.CF_D1_ID || DEFAULT_CF_D1_ID;
    const workerName = env.CF_WORKER_NAME || DEFAULT_CF_WORKER_NAME;
    const hostname = url.hostname.toLowerCase();

    if (hostname === 'api.gametracking.id.vn') {
      return proxyToGameVault(request, env, apiUrl, url);
    }

    if (url.pathname === '/api/public-summary') {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (env.PUBLIC_SUMMARY_RATE_LIMITER && !(await env.PUBLIC_SUMMARY_RATE_LIMITER.limit({ key: ip })).success) {
        const response = json({ error: 'Too many requests. Please wait and retry.' }, 429);
        response.headers.set('Retry-After', '60');
        return response;
      }
      const proxyHeaders = buildTrustedProxyHeaders(request, env, url.origin);
      const [gamesRes, playersRes] = await Promise.all([
        fetchJsonWithTiming(\`\${apiUrl}/api/community/rankings?limit=6\`, { headers: proxyHeaders }),
        fetchJsonWithTiming(\`\${apiUrl}/api/community/players?limit=5&sort=hours\`, { headers: proxyHeaders }),
      ]);
      return json({
        topGames: gamesRes.data?.items || [],
        topPlayers: playersRes.data?.items || [],
      });
    }

    if (url.pathname === '/api/status') {
      const authCheck = await verifyAdminSession(apiUrl, request.headers.get('Authorization') || '', request, env, url.origin);
      if (!authCheck.ok) {
        return json({ error: authCheck.error }, authCheck.status);
      }

      const cfToken = env.CF_API_TOKEN || request.headers.get('X-CF-Token') || '';
      const proxyHeaders = buildTrustedProxyHeaders(request, env, url.origin);
      const [health, cf] = await Promise.all([
        fetchJsonWithTiming(\`\${apiUrl}/api/health\`, { headers: proxyHeaders }),
        fetchCloudflareMetrics(cfToken, accountId, d1Id, workerName),
      ]);

      return json({
        checkedAt: new Date().toISOString(),
        apiUrl,
        health,
        cloudflare: cf,
        admin: authCheck.admin,
      });
    }

    if (
      url.pathname === '/admin' ||
      url.pathname.startsWith('/admin/') ||
      url.pathname === '/community' ||
      url.pathname.startsWith('/community/') ||
      url.pathname === '/status' ||
      url.pathname === '/status/' ||
      url.pathname === '/health' ||
      url.pathname.startsWith('/api/')
    ) {
      return proxyToGameVault(request, env, apiUrl, url);
    }

    if (url.pathname.startsWith('/invite/')) {
      const invite = /^[/]invite[/](GV-[A-Z0-9]{8})[/]?$/i.exec(url.pathname);
      if (!invite) return new Response('Mã giới thiệu không hợp lệ.', { status: 404 });
      return htmlResponse(INVITE_HTML.replaceAll('__CODE__', invite[1].toUpperCase()), {
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
      });
    }

    if (url.pathname.startsWith('/downloads/')) {
      try {
        const relRes = await fetch('https://api.github.com/repos/SonhocCodee/GameVault/releases/latest', {
          headers: { 'User-Agent': 'GameVault-Landing/1.0', Accept: 'application/vnd.github+json' },
          cf: { cacheTtl: 300, cacheEverything: true },
        });
        if (relRes.ok) {
          const rel = await relRes.json();
          const assets = Array.isArray(rel?.assets) ? rel.assets : [];
          const setupAsset =
            assets.find((a) => /^GameVault-Setup-.*\\.exe$/i.test(String(a?.name || ''))) ||
            assets.find((a) => /^GameVault-Web-Setup-.*\\.exe$/i.test(String(a?.name || '')));
          if (setupAsset?.browser_download_url) {
            return Response.redirect(setupAsset.browser_download_url, 302);
          }
        }
      } catch {}
      return Response.redirect('https://github.com/SonhocCodee/GameVault/releases/latest', 302);
    }

    if (url.pathname === '/privacy' || url.pathname === '/privacy/') {
      return htmlResponse(PRIVACY_HTML);
    }
    if (url.pathname === '/terms' || url.pathname === '/terms/') {
      return htmlResponse(TERMS_HTML);
    }
    if (url.pathname === '/dashboard' || url.pathname === '/dashboard/' || url.pathname === '/profile' || url.pathname === '/profile/') {
      return htmlResponse(renderHtml(''), { 'Cache-Control': 'no-store' });
    }
    const home = url.pathname === '/'
      ? HOME_HTML.replace('</body>', () => LANDING_REBUILD + '</body>')
      : HOME_HTML;
    return htmlResponse(home);
  },
};
`;

const outPath = path.join(statusDir, 'index.js');
fs.writeFileSync(outPath, workerScript);
console.log('Successfully bundled', outPath, 'Length:', workerScript.length);
