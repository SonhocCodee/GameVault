import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { CheckCircle2, Download, Monitor, Sparkles, X } from "lucide-react";
import type { CommunityAdapter } from "../../src/shared/community.ts";
import { retryTransientRead } from "../../src/shared/http-retry.ts";
import { NoticeDialog, useAdminNotice } from "../../src/renderer/components/AdminNotice.tsx";
import { CommunityHub } from "../../src/renderer/community/CommunityHub.tsx";
import { CommunityHeader } from "./CommunityHeader.tsx";
import { translations, type Lang } from "./i18n.ts";
import { getHomeBaseUrl } from "./webAuth.ts";
import "./index.css";

const DOWNLOAD_URL = "/api/download/latest";
const langKey = "gamevault.web.lang";

async function publicRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const send = () => fetch(`/api/community${path}`, {
    method,
    ...(body !== undefined
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const response = method === "GET" ? await retryTransientRead(send) : await send();
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || `Request failed (${response.status})`);
  }
  return result as T;
}

function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem(langKey);
    return saved === "en" ? "en" : "vi";
  });
  const [appModalOpen, setAppModalOpen] = useState(false);
  const notice = useAdminNotice(publicRequest);
  const homeBase = getHomeBaseUrl();
  const t = translations[lang];

  const handleChangeLang = (next: Lang) => {
    setLang(next);
    localStorage.setItem(langKey, next);
    document.documentElement.lang = next;
  };

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (!appModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAppModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [appModalOpen]);

  const api = useMemo<CommunityAdapter>(
    () => ({
      publicBase: window.location.origin,
      request: publicRequest,
      upload: async () => {
        setAppModalOpen(true);
        throw new Error(t.uploadDisabledMsg);
      },
      signIn: async () => {
        setAppModalOpen(true);
      },
    }),
    [t.uploadDisabledMsg],
  );

  return (
    <div className="gv-web-shell">
      <NoticeDialog account="web" notice={notice} english={lang === "en"} />
      <CommunityHeader lang={lang} onChangeLang={handleChangeLang} />

      <main className="gv-social-main">
        <div className="gv-web-container">
          <section className="gv-social-masthead" aria-label={t.communityTitle}>
            <div className="gv-social-masthead-copy">
              <div className="gv-live-pill">
                <span className="gv-live-dot" />
                <span>{t.liveBadge}</span>
              </div>
              <h1 className="gv-social-title">{t.communityTitle}</h1>
              <p className="gv-social-subtitle">{t.communitySubtitle}</p>
            </div>

            <div className="gv-social-masthead-actions">
              <button
                type="button"
                className="gv-btn-secondary"
                onClick={() => setAppModalOpen(true)}
              >
                <Monitor size={15} />
                <span>{t.postInAppCta}</span>
              </button>
              <a href={DOWNLOAD_URL} className="gv-btn-primary">
                <Download size={15} />
                <span>{t.downloadAppCta}</span>
              </a>
            </div>
          </section>
        </div>

        <CommunityHub api={api} webReadOnly={true} />
      </main>

      {appModalOpen && (
        <div
          className="gv-app-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gv-app-modal-title"
          onClick={() => setAppModalOpen(false)}
        >
          <div
            className="gv-app-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="gv-app-modal-head">
              <span className="gv-app-modal-badge">
                <Sparkles size={13} />
                <span>{t.appModalBadge}</span>
              </span>
              <button
                type="button"
                className="gv-app-modal-close"
                aria-label={t.appModalClose}
                onClick={() => setAppModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <h2 id="gv-app-modal-title" className="gv-app-modal-title">
              {t.appModalTitle}
            </h2>
            <p className="gv-app-modal-desc">{t.appModalDesc}</p>

            <ul className="gv-app-modal-list">
              {t.appModalBullets.map((item) => (
                <li key={item}>
                  <CheckCircle2 size={15} className="gv-app-modal-check" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <div className="gv-app-modal-actions">
              <a href={DOWNLOAD_URL} className="gv-btn-primary">
                <Download size={15} />
                <span>{t.appModalDownload}</span>
              </a>
              <a href={`${homeBase}/`} className="gv-btn-secondary">
                {t.appModalHome}
              </a>
              <button
                type="button"
                className="gv-btn-ghost"
                onClick={() => setAppModalOpen(false)}
              >
                {t.appModalClose}
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="gv-web-footer">
        <div className="gv-web-footer-inner">
          <span>{t.footerText}</span>
          <div className="gv-web-footer-links">
            <a href={`${homeBase}/`}>{t.footerHome}</a>
            <a href="/community/">{t.footerCommunity}</a>
            <a href={`${homeBase}/dashboard?tab=profile#delete-account`}>
              {t.footerAccount}
            </a>
            <a href={`${homeBase}/privacy`}>{t.footerPrivacy}</a>
            <a href={`${homeBase}/terms`}>{t.footerTerms}</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
