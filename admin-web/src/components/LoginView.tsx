import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Settings2, Loader2, AlertCircle, Globe, Info } from 'lucide-react';
import {
  exchangeGoogleIdToken,
  getAdminConfig,
  getApiBase,
  setApiBase,
} from '../api.ts';

declare global {
  interface Window {
    google?: any;
  }
}

interface LoginViewProps {
  initialError?: string | null;
  onLoggedIn: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ initialError, onLoggedIn }) => {
  const [clientId, setClientId] = useState<string>('');
  const [hasSeparateWebClientId, setHasSeparateWebClientId] = useState<boolean>(false);
  const [loadingConfig, setLoadingConfig] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(initialError || null);
  const [showOptions, setShowOptions] = useState<boolean>(false);
  const [apiBaseInput, setApiBaseInput] = useState<string>(getApiBase());
  const googleBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setError(initialError || null);
  }, [initialError]);

  const loadConfig = async () => {
    setLoadingConfig(true);
    try {
      const cfg = await getAdminConfig();
      setClientId(cfg.webGoogleClientId || '');
      setHasSeparateWebClientId(cfg.hasSeparateWebClientId);
      if (!cfg.hasSeparateWebClientId) {
        setShowOptions(true);
      }
    } catch (err: any) {
      setError(err?.message || 'Không kết nối được tới Worker API');
    } finally {
      setLoadingConfig(false);
    }
  };

  useEffect(() => {
    loadConfig();
  }, []);

  useEffect(() => {
    if (loadingConfig || !hasSeparateWebClientId || !clientId || !googleBtnRef.current) return;

    let cancelled = false;
    let observer: ResizeObserver | undefined;
    const initGsi = () => {
      if (cancelled || !window.google?.accounts?.id || !googleBtnRef.current) return false;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (response: { credential?: string }) => {
          if (!response?.credential) {
            setError('Google không trả về credential hợp lệ.');
            return;
          }
          setBusy(true);
          setError(null);
          try {
            await exchangeGoogleIdToken(response.credential);
            onLoggedIn();
          } catch (err: any) {
            setError(err?.message || 'Đăng nhập thất bại');
          } finally {
            setBusy(false);
          }
        },
      });
      const host = googleBtnRef.current;
      let previousWidth = 0;
      const render = () => {
        const width = Math.min(360, host.clientWidth);
        if (!width || width === previousWidth) return;
        previousWidth = width;
        host.replaceChildren();
        window.google.accounts.id.renderButton(host, {
          theme: 'outline', size: 'large', width, text: 'signin_with', shape: 'pill',
        });
      };
      observer = new ResizeObserver(render);
      observer.observe(host);
      render();
      return true;
    };

    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const start = () => {
      if (initGsi()) return;
      if (++attempts < 32) timer = setTimeout(start, 250);
      else setError('Không tải được nút Google. Hãy kiểm tra kết nối rồi tải lại trang.');
    };
    start();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      observer?.disconnect();
    };
  }, [loadingConfig, hasSeparateWebClientId, clientId, onLoggedIn]);

  const handleSaveApiBase = () => {
    setApiBase(apiBaseInput);
    loadConfig();
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[radial-gradient(ellipse_at_top,_rgba(245,158,11,0.08),_transparent_55%)]">
      <div className="w-full min-w-0 max-w-[432px] rounded-3xl border border-[#303344] bg-[#131620] bg-[radial-gradient(ellipse_at_top,rgba(245,158,11,0.13),transparent_60%)] px-5 py-8 sm:px-9 shadow-2xl space-y-6">
        <div className="text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-400">
            <ShieldCheck size={28} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">GameVault Admin</h1>
          <p className="mt-2 text-sm leading-6 text-slate-400">Dùng tài khoản Google có quyền quản trị.</p>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        <div>
          {loadingConfig ? (
            <div className="flex items-center gap-2 py-3 text-xs text-[#8e95a5]">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              <span>Đang tải cấu hình OAuth...</span>
            </div>
          ) : hasSeparateWebClientId && clientId ? (
            <>
              <div ref={googleBtnRef} className={busy ? 'hidden' : 'flex min-h-[40px] justify-center [color-scheme:light]'} />
              {busy && <p role="status" className="text-center text-sm text-amber-300">Đang đăng nhập…</p>}
            </>
          ) : (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-[11px] text-amber-100/90 leading-relaxed">
              <Info className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              <div className="space-y-1.5">
                <div className="font-semibold text-amber-300">
                  Chưa cấu hình Web OAuth Client ID (Client ID hiện tại là loại Desktop)
                </div>
                <ul className="list-disc pl-4 space-y-1 text-[#c2c9dc]">
                  <li>
                    <strong>Cách nhanh nhất (dùng ngay):</strong> Mở App GameVault trên máy tính → bấm <strong>Avatar → Mở Web Admin (/admin)</strong> để tự đăng nhập.
                  </li>
                  <li>
                    <strong>Để đăng nhập Google trực tiếp trên trình duyệt:</strong> vào{' '}
                    <a
                      href="https://console.cloud.google.com/apis/credentials"
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-400 underline"
                    >
                      Google Cloud Credentials
                    </a>{' '}
                    → tạo OAuth Client ID loại <strong>Web application</strong> → thêm{' '}
                    <code className="text-amber-300">https://gametracking.id.vn</code> vào{' '}
                    <strong>Authorized JavaScript origins</strong> → dán vào{' '}
                    <code className="text-amber-300">WEB_GOOGLE_CLIENT_ID</code> trong <code className="text-amber-300">wrangler.toml</code> rồi chạy <code className="text-amber-300">npm run deploy:worker</code>.
                  </li>
                </ul>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={showOptions}
            onClick={() => setShowOptions((v) => !v)}
            className="flex w-full items-center justify-between border-b border-white/10 pb-4 text-xs font-semibold text-[#b8c0d4] hover:text-white transition"
          >
            <span className="flex items-center gap-2">
              <Settings2 className="h-3.5 w-3.5 text-amber-400" />
              Cài đặt API
            </span>
            <span>{showOptions ? '▲' : '▼'}</span>
          </button>

          {showOptions && (
            <div className="rounded-xl border border-[#262b3d] bg-[#0d1018] p-3.5 space-y-3">
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-[11px] text-[#8e95a5]">
                  <Globe className="h-3 w-3" />
                  <span>Worker API URL (để trống nếu dùng cùng domain):</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={apiBaseInput}
                    onChange={(e) => setApiBaseInput(e.target.value)}
                    placeholder="https://api.gametracking.id.vn"
                    className="min-w-0 flex-1 rounded-lg border border-[#262b3d] bg-[#131620] px-2.5 py-1.5 text-[11px] text-white font-mono outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    onClick={handleSaveApiBase}
                    className="rounded-lg bg-[#262b3d] hover:bg-[#353b52] px-3 py-1.5 text-[11px] font-semibold text-white"
                  >
                    Lưu
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between pt-1 text-xs text-[#8e95a5]">
          <a href="/" className="hover:text-white transition">
            ← Trang chủ
          </a>
          <a href="/dashboard?tab=profile" className="text-sky-400 hover:text-sky-300 transition">
            Hồ sơ người chơi →
          </a>
        </div>
      </div>
    </div>
  );
};
