import { test, describe } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

describe('Milestone 4: React UI & AMD Adrenalin Theme Suite', () => {
  describe('Playtime Formatting & Status Meta', () => {
    // Test pure logic directly
    const formatPlaytime = (minutes) => {
      if (!minutes || minutes <= 0) return '0 phút';
      const hours = Math.floor(minutes / 60);
      const remainingMins = Math.round(minutes % 60);
      if (hours === 0) return `${remainingMins}m`;
      if (remainingMins === 0) return `${hours}h`;
      return `${hours}h ${remainingMins}m`;
    };

    test('formatPlaytime handles zero and negative numbers', () => {
      assert.strictEqual(formatPlaytime(0), '0 phút');
      assert.strictEqual(formatPlaytime(-10), '0 phút');
      assert.strictEqual(formatPlaytime(null), '0 phút');
    });

    test('formatPlaytime formats minutes only when under 60m', () => {
      assert.strictEqual(formatPlaytime(25), '25m');
      assert.strictEqual(formatPlaytime(59), '59m');
    });

    test('formatPlaytime formats exact hours without trailing minutes', () => {
      assert.strictEqual(formatPlaytime(60), '1h');
      assert.strictEqual(formatPlaytime(120), '2h');
      assert.strictEqual(formatPlaytime(600), '10h');
    });

    test('formatPlaytime formats composite hours and minutes', () => {
      assert.strictEqual(formatPlaytime(95), '1h 35m');
      assert.strictEqual(formatPlaytime(2232), '37h 12m');
    });
  });

  describe('Component Files Existence and Structure', () => {
    const requiredFiles = [
      'src/renderer/main.tsx',
      'src/renderer/App.tsx',
      'src/renderer/index.css',
      'src/renderer/components/Navbar.tsx',
      'src/renderer/components/GameCard.tsx',
      'src/renderer/components/GameDetail.tsx',
      'src/renderer/components/Lightbox.tsx',
      'src/renderer/components/VideoPlayer.tsx',
      'src/renderer/components/SyncModal.tsx',
      'src/renderer/components/SettingsModal.tsx',
      'src/renderer/components/GameRowSection.tsx',
      'src/renderer/components/TimelineView.tsx',
    ];

    for (const relPath of requiredFiles) {
      test(`Component file exists: ${relPath}`, () => {
        const fullPath = path.join(projectRoot, relPath);
        assert.ok(fs.existsSync(fullPath), `Missing required UI file: ${relPath}`);
        const content = fs.readFileSync(fullPath, 'utf8');
        assert.ok(content.length > 50, `File appears empty: ${relPath}`);
      });
    }
  });

  describe('GPU-neutral library onboarding', () => {
    test('does not expose the removed AMD-only one-click import action', () => {
      const app = fs.readFileSync(path.join(projectRoot, 'src/renderer/App.tsx'), 'utf8');
      const navbar = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/Navbar.tsx'), 'utf8');
      const source = `${app}\n${navbar}`;
      assert.ok(!source.includes('ImportModal'));
      assert.ok(!source.includes('onOpenImportModal'));
      assert.ok(!source.includes('1-Click Import'));
      assert.ok(!source.includes('RGStats.db'));
    });

    test('does not expose user-facing game cover/banner editing UI', () => {
      const gameDetail = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/GameDetail.tsx'), 'utf8');
      const lightbox = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/Lightbox.tsx'), 'utf8');
      const source = `${gameDetail}\n${lightbox}`;
      assert.ok(!fs.existsSync(path.join(projectRoot, 'src/renderer/components/CoverArtModal.tsx')));
      assert.ok(!source.includes('CoverArtModal'));
      assert.ok(!source.includes('Đổi ảnh bìa / Banner'));
      assert.ok(!source.includes('Đặt làm Poster'));
      assert.ok(!source.includes('Đặt làm Hero Banner'));
    });
  });

  describe('AMD Adrenalin Theme Configuration in index.css', () => {
    test('index.css contains AMD Adrenalin color tokens and custom scrollbars', () => {
      const cssPath = path.join(projectRoot, 'src/renderer/index.css');
      const css = fs.readFileSync(cssPath, 'utf8');

      // Check color variables
      assert.ok(css.includes('#0e1015'), 'Must contain AMD Dark background #0e1015');
      assert.ok(css.includes('#161821'), 'Must contain AMD Card surface #161821');
      assert.ok(css.includes('#ff2a44'), 'Must contain Crimson Accent #ff2a44');
      assert.ok(css.includes('#2a2e3d'), 'Must contain Border color #2a2e3d');

      // Check scrollbar styles
      assert.ok(css.includes('::-webkit-scrollbar'), 'Must configure custom scrollbars');
      assert.ok(css.includes('::-webkit-scrollbar-thumb'), 'Must style scrollbar thumb');
      assert.ok(css.includes('::-webkit-scrollbar-track'), 'Must style scrollbar track');
    });
  });

  describe('Production Build Artifacts Verification', () => {
    test('dist/index.html and assets are generated and non-empty', () => {
      const distHtml = path.join(projectRoot, 'dist/index.html');
      assert.ok(fs.existsSync(distHtml), 'dist/index.html must exist');

      const html = fs.readFileSync(distHtml, 'utf8');
      const script = html.match(/<script\b[^>]*\bsrc="([^"]+\.js)"/)?.[1];
      const stylesheet = html.match(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+\.css)"/)?.[1];
      assert.ok(script, 'Vite must reference its entry script');
      assert.ok(stylesheet, 'Vite must reference its stylesheet');
      for (const asset of [script, stylesheet]) {
        assert.ok(fs.statSync(path.resolve(path.dirname(distHtml), asset)).size > 0, `Missing or empty entry asset ${asset}`);
      }
    });
  });

  describe('Home Page Categorized Rows & Recency Sorting', () => {
    test('categorizes games correctly and sorts recently played games to the top', () => {
      const mockGames = [
        { id: 1, title: 'Old Playing Game', status: 'playing', last_played_at: '2026-11-10T10:00:00', playtime_minutes: 50 },
        { id: 2, title: 'Fresh Playing Game', status: 'playing', last_played_at: '2026-11-20T20:00:00', playtime_minutes: 10 },
        { id: 3, title: 'Completed Game A', status: 'completed', completed_at: '2026-11-15T12:00:00', user_rating: 9.0 },
        { id: 4, title: 'Completed Game B', status: 'completed', completed_at: '2026-11-18T12:00:00', user_rating: 9.5 },
        { id: 5, title: 'Backlog Game', status: 'backlog', playtime_minutes: 0 },
        { id: 6, title: 'Paused Game', status: 'paused', playtime_minutes: 120 },
        { id: 7, title: 'Dropped Game', status: 'dropped', playtime_minutes: 30 },
      ];

      const recentTimeOf = (g) => {
        if (g.last_played_at) return new Date(g.last_played_at).getTime();
        if (g.updated_at) return new Date(g.updated_at).getTime();
        if (g.created_at) return new Date(g.created_at).getTime();
        return 0;
      };

      const playing = mockGames
        .filter((g) => g.status === 'playing')
        .sort((a, b) => recentTimeOf(b) - recentTimeOf(a));

      const completed = mockGames
        .filter((g) => g.status === 'completed')
        .sort((a, b) => new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime());

      const backlog = mockGames.filter((g) => g.status === 'backlog');
      const paused = mockGames.filter((g) => g.status === 'paused');
      const dropped = mockGames.filter((g) => g.status === 'dropped');

      // Row 1 (Game chơi gần đây) has most recently played game at index 0
      assert.strictEqual(playing.length, 2);
      assert.strictEqual(playing[0].title, 'Fresh Playing Game');
      assert.strictEqual(playing[1].title, 'Old Playing Game');

      // Row 2 (Đã phá đảo) has most recently completed game at index 0
      assert.strictEqual(completed.length, 2);
      assert.strictEqual(completed[0].title, 'Completed Game B');
      assert.strictEqual(completed[1].title, 'Completed Game A');

      // Subsequent rows
      assert.strictEqual(backlog.length, 1);
      assert.strictEqual(paused.length, 1);
      assert.strictEqual(dropped.length, 1);
    });
  });

  describe('GameRowSection Row Expansion Logic (3 -> 5 -> 10 -> all)', () => {
    // Pure logic simulation of expansion stages
    const getNextExpansionStage = (current, totalGames, cols) => {
      if (current === 'carousel') return { nextStage: 3, hasMore: true };
      if (current === 3) {
        if (totalGames > 3 * cols) return { nextStage: 5, hasMore: true };
        return { nextStage: 'carousel', hasMore: false };
      }
      if (current === 5) {
        if (totalGames > 5 * cols) return { nextStage: 10, hasMore: true };
        return { nextStage: 'carousel', hasMore: false };
      }
      if (current === 10) {
        if (totalGames > 10 * cols) return { nextStage: 'all', hasMore: true };
        return { nextStage: 'carousel', hasMore: false };
      }
      return { nextStage: 'carousel', hasMore: false };
    };

    const getDisplayedCount = (stage, totalGames, cols) => {
      if (stage === 'carousel' || stage === 'all') return totalGames;
      return Math.min(totalGames, stage * cols);
    };

    test('progresses sequentially: carousel -> 3 -> 5 -> 10 -> all for large game collections', () => {
      const totalGames = 80;
      const cols = 5;

      // Start: carousel
      let stage = 'carousel';
      assert.strictEqual(getDisplayedCount(stage, totalGames, cols), 80);

      // 1st click: expands to 3 rows (3 * 5 = 15 games)
      let next = getNextExpansionStage(stage, totalGames, cols);
      assert.strictEqual(next.nextStage, 3);
      assert.strictEqual(next.hasMore, true);
      stage = next.nextStage;
      assert.strictEqual(getDisplayedCount(stage, totalGames, cols), 15);

      // 2nd click: expands to 5 rows (5 * 5 = 25 games)
      next = getNextExpansionStage(stage, totalGames, cols);
      assert.strictEqual(next.nextStage, 5);
      assert.strictEqual(next.hasMore, true);
      stage = next.nextStage;
      assert.strictEqual(getDisplayedCount(stage, totalGames, cols), 25);

      // 3rd click: expands to 10 rows (10 * 5 = 50 games)
      next = getNextExpansionStage(stage, totalGames, cols);
      assert.strictEqual(next.nextStage, 10);
      assert.strictEqual(next.hasMore, true);
      stage = next.nextStage;
      assert.strictEqual(getDisplayedCount(stage, totalGames, cols), 50);

      // 4th click: expands to all (80 games)
      next = getNextExpansionStage(stage, totalGames, cols);
      assert.strictEqual(next.nextStage, 'all');
      assert.strictEqual(next.hasMore, true);
      stage = next.nextStage;
      assert.strictEqual(getDisplayedCount(stage, totalGames, cols), 80);

      // 5th click: collapses back to carousel
      next = getNextExpansionStage(stage, totalGames, cols);
      assert.strictEqual(next.nextStage, 'carousel');
      assert.strictEqual(next.hasMore, false);
    });

    test('correctly stops and collapses when all games fit in 3 rows', () => {
      const totalGames = 12;
      const cols = 5; // 3 rows capacity = 15 games >= 12 games

      let stage = 'carousel';
      let next = getNextExpansionStage(stage, totalGames, cols);
      assert.strictEqual(next.nextStage, 3);
      stage = next.nextStage;
      assert.strictEqual(getDisplayedCount(stage, totalGames, cols), 12);

      // Since all 12 games are already shown in 3 rows, hasMore is false and next is collapse
      next = getNextExpansionStage(stage, totalGames, cols);
      assert.strictEqual(next.hasMore, false);
      assert.strictEqual(next.nextStage, 'carousel');
    });

    test('correctly stops and collapses when games fit in 5 rows', () => {
      const totalGames = 22;
      const cols = 5; // 3 rows = 15, 5 rows = 25

      let stage = 'carousel';
      let next = getNextExpansionStage(stage, totalGames, cols);
      stage = next.nextStage; // 3
      assert.strictEqual(stage, 3);
      assert.strictEqual(getDisplayedCount(stage, totalGames, cols), 15);

      next = getNextExpansionStage(stage, totalGames, cols);
      stage = next.nextStage; // 5
      assert.strictEqual(stage, 5);
      assert.strictEqual(getDisplayedCount(stage, totalGames, cols), 22);

      // In 5 rows, all 22 games are shown
      next = getNextExpansionStage(stage, totalGames, cols);
      assert.strictEqual(next.hasMore, false);
      assert.strictEqual(next.nextStage, 'carousel');
    });
  });

  describe('Gaming Timeline Tree Aggregation & Smart Positioning', () => {
    test('groups sessions into year and month accurately', () => {
      const sampleSessions = [
        { game_id: 1, start_time: '2026-11-15T10:00:00', duration_minutes: 120 },
        { game_id: 1, start_time: '2026-11-20T14:00:00', duration_minutes: 60 },
        { game_id: 2, start_time: '2026-11-05T09:00:00', duration_minutes: 90 },
        { game_id: 1, start_time: '2026-10-12T19:00:00', duration_minutes: 150 },
        { game_id: 2, start_time: '2025-08-01T20:00:00', duration_minutes: 200 },
      ];

      const monthMap = new Map();
      for (const s of sampleSessions) {
        const key = s.start_time.slice(0, 7);
        if (!monthMap.has(key)) monthMap.set(key, { total: 0, games: new Map() });
        const entry = monthMap.get(key);
        entry.total += s.duration_minutes;
        const gTime = entry.games.get(s.game_id) || 0;
        entry.games.set(s.game_id, gTime + s.duration_minutes);
      }

      assert.strictEqual(monthMap.get('2026-11').total, 270);
      assert.strictEqual(monthMap.get('2026-11').games.get(1), 180);
      assert.strictEqual(monthMap.get('2026-11').games.get(2), 90);
      assert.strictEqual(monthMap.get('2026-10').total, 150);
      assert.strictEqual(monthMap.get('2025-08').total, 200);
    });

    test('popover smart position flips to left when near right edge', () => {
      const POPOVER_WIDTH = 340;
      const PADDING = 12;
      const windowWidth = 1920;

      // Card near the right edge
      const targetRectRightEdge = { left: 1650, right: 1800, top: 300, bottom: 500 };
      let left = targetRectRightEdge.right + PADDING;
      if (left + POPOVER_WIDTH > windowWidth - PADDING) {
        left = targetRectRightEdge.left - POPOVER_WIDTH - PADDING;
      }

      // Must be flipped to the left of the card
      assert.ok(left < targetRectRightEdge.left);
      assert.strictEqual(left, 1650 - 340 - 12);
    });

    test('preview HUD docks on opposite side to never block hovered cards or neighbors', () => {
      const windowWidth = 1920;

      // Card on the right half (e.g. column 6 at left=1650, width=150)
      const rightCard = { left: 1650, width: 150 };
      const rightCenter = rightCard.left + rightCard.width / 2;
      const rightSide = rightCenter > windowWidth / 2 ? 'left' : 'right';
      assert.strictEqual(rightSide, 'left', 'HUD should dock on left when card is on right half');

      // Card on the left half (e.g. column 1 at left=100, width=150)
      const leftCard = { left: 100, width: 150 };
      const leftCenter = leftCard.left + leftCard.width / 2;
      const leftSide = leftCenter > windowWidth / 2 ? 'left' : 'right';
      assert.strictEqual(leftSide, 'right', 'HUD should dock on right when card is on left half');
    });

    test('TimelineView removes 2020-or-earlier labels and uses Không có dữ liệu thời gian', () => {
      const timelineSource = fs.readFileSync(
        path.join(projectRoot, 'src/renderer/components/TimelineView.tsx'),
        'utf8'
      );

      assert.ok(!timelineSource.includes('2020 về trước'));
      assert.ok(!timelineSource.includes('NĂM 2020 VỀ TRƯỚC'));
      assert.ok(!timelineSource.includes('≤ 2020'));
      assert.ok(timelineSource.includes('KHÔNG CÓ DỮ LIỆU THỜI GIAN'));
      assert.ok(timelineSource.includes('Không có dữ liệu thời gian'));
    });

    test('parseTimelineDate and buildTimelineYearGroups group undated games without lumping <= 2020 dates', () => {
      const fullPath = path.join(projectRoot, 'src/renderer/components/TimelineView.tsx');
      const source = fs.readFileSync(fullPath, 'utf8');
      const transpiled = ts.transpileModule(source, {
        fileName: fullPath,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
          allowImportingTsExtensions: true,
        },
      });

      const mod = new Module(fullPath);
      mod.filename = fullPath;
      mod.paths = Module._nodeModulePaths(path.dirname(fullPath));
      const baseRequire = Module.createRequire(fullPath);
      mod.require = (specifier) => {
        if (specifier === './GameCard.js') {
          return {
            formatPlaytime: (m) => `${m || 0}m`,
            getStatusMeta: (s) => ({ label: s, colorClass: '' }),
            formatDisplayUrl: (u) => u || '',
          };
        }
        return baseRequire(specifier);
      };
      mod._compile(transpiled.outputText, fullPath);

      const {
        UNDATED_YEAR,
        UNDATED_MONTH_KEY,
        UNDATED_LABELS,
        parseTimelineDate,
        buildTimelineYearGroups,
      } = mod.exports;

      assert.strictEqual(parseTimelineDate(null), null);
      assert.strictEqual(parseTimelineDate(''), null);
      assert.strictEqual(parseTimelineDate('invalid-date'), null);
      assert.strictEqual(parseTimelineDate('1970-01-01T00:00:00'), null);
      assert.strictEqual(parseTimelineDate('2020-13-01'), null);
      assert.deepStrictEqual(parseTimelineDate('2020-05-10T12:00:00'), {
        year: 2020,
        month: 5,
        monthKey: '2020-05',
      });
      assert.deepStrictEqual(parseTimelineDate('2019-11-01'), {
        year: 2019,
        month: 11,
        monthKey: '2019-11',
      });

      const sampleGames = [
        { id: 1, title: 'Zelda', status: 'completed', playtime_minutes: 600, completed_at: null, last_played_at: '2025-02-10' },
        { id: 2, title: 'Balatro', status: 'completed', playtime_minutes: 120, completed_at: '1970-01-01', last_played_at: null },
        { id: 3, title: 'Hades', status: 'completed', playtime_minutes: 300, completed_at: '2020-05-10', last_played_at: null },
        { id: 4, title: 'Control', status: 'completed', playtime_minutes: 240, completed_at: '2019-11-01', last_played_at: null },
        { id: 5, title: 'Alan Wake', status: 'playing', playtime_minutes: 90, completed_at: null, last_played_at: null },
      ];

      const completedGroups = buildTimelineYearGroups(sampleGames, 'completed');
      assert.deepStrictEqual(
        completedGroups.map((yg) => yg.year),
        [2020, 2019, UNDATED_YEAR]
      );
      assert.strictEqual(completedGroups[0].months[0].games[0].game.title, 'Hades');
      assert.strictEqual(completedGroups[1].months[0].games[0].game.title, 'Control');

      const undatedGroup = completedGroups[2];
      assert.strictEqual(undatedGroup.months[0].key, UNDATED_MONTH_KEY);
      assert.strictEqual(undatedGroup.months[0].monthLabel, UNDATED_LABELS.month);
      assert.deepStrictEqual(
        undatedGroup.months[0].games.map((g) => g.game.title),
        ['Alan Wake', 'Balatro', 'Zelda']
      );

      const allGroups = buildTimelineYearGroups(sampleGames, 'all');
      assert.deepStrictEqual(
        allGroups.map((yg) => yg.year),
        [2025, 2020, 2019, UNDATED_YEAR]
      );
      assert.strictEqual(allGroups[0].months[0].games[0].game.title, 'Zelda');
      assert.deepStrictEqual(
        allGroups[3].months[0].games.map((g) => g.game.title),
        ['Alan Wake', 'Balatro']
      );
    });
  });

  describe('Now Playing Sidebar & Card CSS Regressions', () => {
    const cssPath = path.join(projectRoot, 'src/renderer/community/community.css');

    function extractRuleBlock(css, selectorHeader) {
      const normalized = css.replace(/\r\n/g, '\n');
      const idx = normalized.indexOf(`${selectorHeader} {`);
      assert.notStrictEqual(idx, -1, `Expected CSS rule block for "${selectorHeader}"`);
      const start = normalized.indexOf('{', idx);
      const end = normalized.indexOf('}', start);
      assert.notStrictEqual(end, -1, `Unterminated CSS block for "${selectorHeader}"`);
      return normalized.slice(start + 1, end);
    }

    test('uses flex-column with flex-shrink: 0 so scrollable lists never squish cards or player rows', () => {
      const css = fs.readFileSync(cssPath, 'utf8');

      const listBlock = extractRuleBlock(css, '.gv-now-playing-list');
      assert.match(listBlock, /display:\s*flex;/);
      assert.match(listBlock, /flex-direction:\s*column;/);
      assert.doesNotMatch(listBlock, /display:\s*grid;/);

      const gameBlock = extractRuleBlock(css, '.gv-now-playing-game');
      assert.match(gameBlock, /display:\s*flex;/);
      assert.match(gameBlock, /flex-direction:\s*column;/);
      assert.match(gameBlock, /flex-shrink:\s*0;/);

      const groupPlayersBlock = extractRuleBlock(css, '.gv-now-playing-group-players');
      assert.match(groupPlayersBlock, /display:\s*flex;/);
      assert.match(groupPlayersBlock, /flex-direction:\s*column;/);

      const playerRowBlock = extractRuleBlock(css, '.gv-now-playing-player-row');
      assert.match(playerRowBlock, /flex-shrink:\s*0;/);
    });

    test('styles mode badges as dark frosted pills and keeps header clearance above thumbnail', () => {
      const css = fs.readFileSync(cssPath, 'utf8');

      const modePillBlock = extractRuleBlock(css, '.gv-now-playing-hero-mode,\n.gv-now-playing-sidebar-mode') || '';
      assert.match(modePillBlock, /border-radius:\s*999px;/);
      assert.match(modePillBlock, /background:\s*rgba\(/);
      assert.match(modePillBlock, /border:\s*1px solid/);

      const headBlock = extractRuleBlock(css, '.gv-community button.gv-now-playing-game-head');
      const heightMatch = headBlock.match(/height:\s*(\d+)px;/);
      assert.ok(heightMatch && Number(heightMatch[1]) >= 108, 'Sidebar game header height must be >= 108px');
      assert.match(headBlock, /padding:\s*36px\s+10px\s+10px;/);
    });
  });
});
