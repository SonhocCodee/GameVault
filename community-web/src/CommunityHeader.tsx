import React from "react";
import { Download } from "lucide-react";
import { translations, type Lang } from "./i18n";

const HOME_URL = "https://gametracking.id.vn";
const DOWNLOAD_URL = "/api/download/latest";

interface CommunityHeaderProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
}

export function CommunityHeader({ lang, onChangeLang }: CommunityHeaderProps) {
  const t = translations[lang];

  return (
    <header className="gv-web-nav">
      <div className="gv-web-nav-inner">
        <a href={`${HOME_URL}/`} className="gv-web-brand">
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
          <a href={`${HOME_URL}/`}>{t.navHome}</a>
          <a href="/community/" aria-current="page" className="is-active">
            {t.navCommunity}
          </a>
          <a href={`${HOME_URL}/privacy`}>{t.navPrivacy}</a>
          <a href={`${HOME_URL}/terms`}>{t.navTerms}</a>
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

          <a href={`${HOME_URL}/dashboard?tab=profile`} className="gv-btn-header-ghost">
            {t.navLogin}
          </a>

          <a href={DOWNLOAD_URL} className="gv-btn-primary">
            <Download size={15} />
            <span>{t.downloadExe}</span>
          </a>
        </div>
      </div>

      <nav className="gv-web-mobile-nav" aria-label="Mobile navigation">
        <a href={`${HOME_URL}/`}>{t.navHome}</a>
        <a href="/community/" aria-current="page" className="is-active">
          {t.navCommunity}
        </a>
        <a href={`${HOME_URL}/dashboard?tab=profile`}>{t.navProfileShort}</a>
        <a href={`${HOME_URL}/privacy`}>{t.navPrivacy}</a>
        <a href={`${HOME_URL}/terms`}>{t.navTerms}</a>
      </nav>
    </header>
  );
}
