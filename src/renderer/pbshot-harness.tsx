import { replayPaperSelection } from './paper-selection';
import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './community/community.css';
import { Flame, Gamepad2, Library, Users, Zap, Trash2, ArrowLeft, SlidersHorizontal, Search } from 'lucide-react';
import { GameRowSection } from './components/GameRowSection';
import { CommunitySearch } from './community/CommunitySearch';
import { shopItem, shopThemeWall } from '../shared/shop';

const theme = shopItem('theme-phantom-blade-zero', 'theme')!;
const params = new URLSearchParams(location.search);
const scenario = params.get('case') ?? 'library';
const plain = params.get('plain') === '1';
const themed = params.get('theme') !== 'off';
const root = document.documentElement;
if (themed) {
  root.dataset.gamevaultTheme = theme.id;
  root.dataset.gvFinish = 'game';
  ['base', 'surface', 'hover', 'accent', 'border', 'muted', 'ink'].forEach((token, index) => {
    root.style.setProperty(`--gv-app-${token}`, theme.colors[index]);
  });
  root.style.setProperty('--gv-app-wall', shopThemeWall(theme));
  root.style.setProperty('--gv-app-wall-position', 'center');
}

const makeGame = (id: number, title: string) => ({
  id,
  title,
  status: 'playing',
  playtime_minutes: 120 * id,
  cover_url: '/shop/sets/phantom-blade-zero/wallpaper.webp',
  user_rating: 8.5,
  fps_avg: 120,
  fps_1pct_low: 90,
}) as any;

const games = [
  makeGame(1, 'Phantom Blade Zero'),
  makeGame(2, 'Eclipse Protocol'),
  makeGame(3, 'Blade of the Ashen Moon'),
];

function Header({ view }: { view: 'library' | 'community' }) {
  const isLibrary = view === 'library';
  return (
    <header className="sticky top-0 z-30 border-b border-amd-border bg-amd-dark/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-nowrap items-center justify-between gap-3 px-6 py-3">
        <div className="flex shrink-0 items-center gap-3 xl:gap-4">
          <button className="flex items-center gap-3 text-left group cursor-pointer">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amd-red to-[#990018] shadow-md shadow-amd-red/30 transition-transform group-hover:scale-105">
              <Gamepad2 className="h-5 w-5 text-white" />
            </div>
            <div className="hidden xl:block">
              <div className="flex items-center gap-1.5">
                <span className="text-lg font-black tracking-wider text-amd-text">GAMEVAULT</span>
                <span className="rounded bg-amd-red/20 px-1.5 py-0.2 text-[9px] font-bold uppercase tracking-wider text-amd-red border border-amd-red/30">
                  PRO
                </span>
              </div>
              <p className="text-[10px] font-medium text-amd-muted">
                Permanent Playtime &amp; Media
              </p>
            </div>
          </button>

          <nav className="flex items-center whitespace-nowrap rounded-lg border border-amd-border bg-amd-card p-1">
            <button
              aria-pressed={isLibrary}
              data-hover-target="nav-library"
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                isLibrary
                  ? 'bg-amd-red text-white shadow-sm shadow-amd-red/30'
                  : 'text-amd-muted hover:bg-[#202433] hover:text-amd-text'
              }`}
            >
              <Library className="h-3.5 w-3.5" />
              <span>Thư viện</span>
            </button>
            <button
              aria-pressed={!isLibrary}
              data-hover-target="nav-community"
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all ${
                !isLibrary
                  ? 'gv-community-tab-active bg-sky-500 text-white shadow-sm shadow-sky-500/30'
                  : 'text-amd-muted hover:bg-[#202433] hover:text-amd-text'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Cộng đồng</span>
            </button>
            <button className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-all text-amd-muted hover:bg-[#202433] hover:text-amd-text">
              <Zap className="h-3.5 w-3.5" />
              <span>Điện năng</span>
            </button>
          </nav>
        </div>

        {view === 'community' ? (
          <div className="min-w-0 flex-1 basis-72">
            <CommunitySearch onSearch={() => {}} />
          </div>
        ) : (
          <div className="relative min-w-[160px] flex-1 max-w-xl">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-amd-muted">
              <Search className="h-4 w-4" />
            </div>
            <input
              type="text"
              placeholder="Tìm game..."
              className="w-full rounded-lg border border-amd-border bg-amd-card py-2 pl-10 pr-9 text-xs text-amd-text placeholder-amd-muted outline-none transition-all focus:border-amd-red focus:ring-1 focus:ring-amd-red"
            />
          </div>
        )}
      </div>
    </header>
  );
}

function LibraryPage() {
  return (
    <div className="px-6 py-8">
      <div className="gv-library-home">
        <div className="gv-bulk-actions mb-4 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            data-hover-target="bulk-delete"
            className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-3 py-1.5 text-xs font-semibold text-amd-muted transition-colors hover:border-amd-red/60 hover:text-white"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Chọn nhiều để xóa</span>
          </button>
        </div>

        <GameRowSection
          id="section-playing"
          title="Game chơi gần đây"
          subtitle="Sắp xếp theo thứ tự chơi gần đây nhất"
          icon={<Flame className="h-4 w-4 text-amd-red" />}
          badgeLabel="Gần đây"
          badgeColorClass="border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
          games={games}
          onSelectGame={() => {}}
          onDeleteGame={() => {}}
          onFilterToThisStatus={() => {}}
        />

        <div className="my-8 flex items-center gap-4">
          <div className="h-px flex-1 bg-gradient-to-r from-transparent via-amd-border to-amd-border" />
          <span className="text-[11px] font-bold uppercase tracking-widest text-amd-muted">
            Toàn bộ thư viện
          </span>
          <div className="h-px flex-1 bg-gradient-to-l from-transparent via-amd-border to-amd-border" />
        </div>

        <section id="section-all-games">
          <div className="gv-library-heading mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amd-border bg-amd-card text-white">
                <Library className="h-5 w-5 text-amd-red" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-white">Tất cả game</h2>
                  <span className="rounded-full border border-amd-border bg-amd-card px-2.5 py-0.5 text-xs font-bold text-amd-text">
                    3 game
                  </span>
                </div>
                <p className="text-xs text-amd-muted">
                  Hiển thị toàn bộ các tựa game trong thư viện của bạn
                </p>
              </div>
            </div>

            <div className="gv-library-tools flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 sm:w-64 sm:flex-initial">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-amd-muted">
                  <Search className="h-3.5 w-3.5" />
                </div>
                <input
                  type="text"
                  placeholder="Tìm game trong thư viện..."
                  className="w-full rounded-lg border border-amd-border bg-amd-card py-2 pl-9 pr-8 text-xs text-amd-text placeholder-amd-muted outline-none transition-all focus:border-amd-red focus:ring-1 focus:ring-amd-red"
                />
              </div>

              <select
                className="cursor-pointer rounded-lg border border-amd-border bg-amd-card px-2.5 py-2 text-xs text-amd-text outline-none transition-colors hover:border-amd-red focus:border-amd-red"
                title="Lọc theo trạng thái"
              >
                <option>Tất cả trạng thái</option>
                <option>Gần đây</option>
              </select>

              <div className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-2.5 py-2">
                <SlidersHorizontal className="h-3.5 w-3.5 text-amd-muted shrink-0" />
                <select className="cursor-pointer bg-transparent text-xs text-amd-text outline-none" title="Sắp xếp danh sách">
                  <option>Tên (A - Z)</option>
                  <option>Thời gian chơi nhiều nhất</option>
                </select>
              </div>

              <button
                type="button"
                data-hover-target="scan-local"
                className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-300 transition-all hover:border-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5 text-emerald-400" />
                <span>Quét game trên máy</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function CommunityPage() {
  return (
    <div className="gv-community">
      <div className="gv-library-return">
        <button className="flex items-center gap-1.5 rounded-lg border border-amd-border bg-amd-card px-3.5 py-2 text-xs font-semibold text-amd-muted hover:border-amd-red hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Về thư viện</span>
        </button>
      </div>
      <CommunitySearch onSearch={() => {}} />
      <h1>Cộng đồng GameVault</h1>
    </div>
  );
}

function App() {
  const view = scenario === 'community' ? 'community' : 'library';
  return (
    <div onClickCapture={replayPaperSelection} className="gv-app-shell min-h-screen bg-amd-dark text-amd-text">
      {!plain && (
        <div className="gv-theme-backdrop" data-art="image">
          <div className="gv-theme-backdrop-art" />
          <div className="gv-theme-backdrop-vignette" />
        </div>
      )}
      <Header view={view} />
      <main className="mx-auto max-w-7xl">
        {scenario === 'community' ? <CommunityPage /> : <LibraryPage />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
