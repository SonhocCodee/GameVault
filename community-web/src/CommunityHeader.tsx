import React, { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { translations, type Lang } from "./i18n";
import {
  cleanupLegacyWebAuthStorage,
  fetchWebAuthSession,
  getHomeBaseUrl,
  signOutWebAuth,
  subscribeWebAuth,
  type WebAuthUser,
} from "./webAuth";

const DOWNLOAD_URL = "/api/download/latest";

interface CommunityHeaderProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
}

export function CommunityHeader({ lang, onChangeLang }: CommunityHeaderProps) {
  const t = translations[lang];
  const homeBase = getHomeBaseUrl();
  const [authUser, setAuthUser] = useState<WebAuthUser | null>(null);

  useEffect(() => {
    cleanupLegacyWebAuthStorage();
    let cancelled = false;
    const sync = () => {
      void fetchWebAuthSession().then((user) => {
        if (!cancelled) setAuthUser(user);
      });
    };
    sync();
    const unsubscribe = subscribeWebAuth(sync);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const handleSignOut = () => {
    setAuthUser(null);
    void signOutWebAuth();
  };

  const initial = (authUser?.displayName || "G").trim().charAt(0).toUpperCase() || "G";
  const hasAvatar = Boolean(
    authUser?.avatarUrl &&
      (authUser.avatarUrl.startsWith("https://") || authUser.avatarUrl.startsWith("/")),
  );

  return (
    <header className="gv-web-nav">
      <div className="gv-web-nav-inner">
        <a href={`${homeBase}/`} className="gv-web-brand">
          <div className="gv-web-logo">GV</div>
          <div>
            <div className="gv-web-brand-title">
              <span>GAMEVAULT</span>
              <span className="gv-web-pro">PRO</span>
            </div>
            <div className="gv-web-brand-sub">{t.brandSubtitle}</div>
          </div>
        </a>

        <nav className="gv-web-links" aria-label="Primary">
          <a href={`${homeBase}/`}>{t.navHome}</a>
          <a href="/community/" aria-current="page" className="is-active">
            {t.navCommunity}
          </a>
          <a href={`${homeBase}/privacy`}>{t.navPrivacy}</a>
          <a href={`${homeBase}/terms`}>{t.navTerms}</a>
        </nav>

        <div className="gv-web-actions">
          <div className="gv-lang-switch" role="group" aria-label="Language">
            <button
              type="button"
              id="btn-lang-vi"
              className={`gv-lang-btn ${lang === "vi" ? "active" : ""}`}
              onClick={() => onChangeLang("vi")}
            >
              VI
            </button>
            <button
              type="button"
              id="btn-lang-en"
              className={`gv-lang-btn ${lang === "en" ? "active" : ""}`}
              onClick={() => onChangeLang("en")}
            >
              EN
            </button>
          </div>

          {authUser ? (
            <div className="gv-web-user-group">
              <a
                href={`${homeBase}/dashboard?tab=profile`}
                className="gv-btn-user-pill"
                title={authUser.email || authUser.displayName}
              >
                {hasAvatar ? (
                  <img src={authUser.avatarUrl} alt="" className="gv-web-user-avatar" />
                ) : (
                  <span className="gv-web-user-initial">{initial}</span>
                )}
                <span className="gv-web-user-name">{authUser.displayName}</span>
              </a>
              {authUser.isAdmin && (
                <a href={`${homeBase}/admin/`} className="gv-btn-admin-pill">
                  Admin
                </a>
              )}
              <button
                type="button"
                className="gv-btn-header-signout"
                onClick={handleSignOut}
              >
                {t.signOut}
              </button>
            </div>
          ) : (
            <a href={`${homeBase}/dashboard?tab=profile`} className="gv-btn-header-ghost">
              {t.navLogin}
            </a>
          )}

          <a href={DOWNLOAD_URL} className="gv-btn-primary">
            <Download size={15} />
            <span>{t.downloadExe}</span>
          </a>
        </div>
      </div>

      <nav className="gv-web-mobile-nav" aria-label="Mobile navigation">
        <a href={`${homeBase}/`}>{t.navHome}</a>
        <a href="/community/" aria-current="page" className="is-active">
          {t.navCommunity}
        </a>
        <a href={`${homeBase}/dashboard?tab=profile`}>
          {authUser ? authUser.displayName : t.navProfileShort}
        </a>
        <a href={`${homeBase}/privacy`}>{t.navPrivacy}</a>
        <a href={`${homeBase}/terms`}>{t.navTerms}</a>
      </nav>
    </header>
  );
}
