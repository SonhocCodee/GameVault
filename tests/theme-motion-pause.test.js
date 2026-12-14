import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const dirname = path.dirname(__filename);
const projectRoot = path.resolve(dirname, '..');

function loadTsModule(relPath) {
  const fullPath = path.join(projectRoot, relPath);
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
  mod.require = (specifier) => baseRequire(specifier);
  mod._compile(transpiled.outputText, fullPath);
  return mod.exports;
}

function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    get size() {
      return map.size;
    },
  };
}

describe('Theme motion pause for every current & future theme', () => {
  let motion;
  let savedGlobals;
  let storage;
  let dispatched;
  let root;

  beforeEach(() => {
    savedGlobals = {
      localStorage: globalThis.localStorage,
      window: globalThis.window,
      document: globalThis.document,
      CustomEvent: globalThis.CustomEvent,
    };
    storage = createStorage();
    dispatched = [];
    root = { dataset: {} };

    const listeners = new Map();
    globalThis.localStorage = storage;
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    };
    globalThis.window = {
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
      dispatchEvent: (event) => {
        dispatched.push(event);
        for (const fn of listeners.get(event.type) || []) fn(event);
        return true;
      },
    };
    globalThis.document = { documentElement: root };

    motion = loadTsModule('src/renderer/theme-motion.ts');
  });

  afterEach(() => {
    globalThis.localStorage = savedGlobals.localStorage;
    globalThis.window = savedGlobals.window;
    globalThis.document = savedGlobals.document;
    globalThis.CustomEvent = savedGlobals.CustomEvent;
  });

  it('defaults to motion running when nothing was ever stored', () => {
    assert.equal(motion.readThemeMotionPaused(), false);
  });

  it('persists the flag, mirrors it to <html>, emits one event', () => {
    motion.setThemeMotionPaused(true);

    assert.equal(motion.readThemeMotionPaused(), true);
    assert.equal(storage.getItem('gamevault.theme.motion'), 'paused');
    assert.equal(root.dataset.gvMotion, 'paused');
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].type, motion.THEME_MOTION_EVENT);
    assert.equal(dispatched[0].detail.paused, true);

    motion.setThemeMotionPaused(false);

    assert.equal(motion.readThemeMotionPaused(), false);
    assert.equal(storage.getItem('gamevault.theme.motion'), null);
    assert.equal('gvMotion' in root.dataset, false);
    assert.equal(dispatched.at(-1).detail.paused, false);
  });

  it('restores a stored pause in a fresh session, no theme id', () => {
    motion.writeThemeMotionPaused(true);
    assert.equal(motion.readThemeMotionPaused(), true);

    motion.applyThemeMotionRoot(true);
    assert.equal(motion.readThemeMotionRoot(), true);
  });

  it('survives blocked localStorage instead of throwing', () => {
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    globalThis.localStorage = throwing;

    assert.equal(motion.readThemeMotionPaused(), false);
    assert.doesNotThrow(() => motion.writeThemeMotionPaused(true));
    assert.doesNotThrow(() => motion.setThemeMotionPaused(true));
    assert.equal(root.dataset.gvMotion, 'paused');
  });

  it('keys off the shared flag, never a per-theme whitelist', () => {
    const src = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/theme-motion.ts'),
      'utf8',
    );

    assert.ok(src.includes("'gamevault.theme.motion'"));
    assert.doesNotMatch(src, /theme-ff7-rebirth/);
    assert.doesNotMatch(src, /theme-ghost-of-tsushima/);
    assert.doesNotMatch(src, /SHOP_ITEMS/);
  });
});

describe('Theme pause rides on the shared backdrop for future themes', () => {
  it('ThemeBackdrop folds the persisted flag into effectivePaused', () => {
    const src = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/components/ThemeBackdrop.tsx'),
      'utf8',
    );

    assert.ok(src.includes('readThemeMotionPaused'));
    assert.ok(src.includes('THEME_MOTION_EVENT'));
    assert.match(
      src,
      /const effectivePaused =\s*paused \|\| docGamingPaused/,
    );
    assert.ok(src.includes('|| motionPaused;'));
    assert.match(
      src,
      /data-motion-paused=\{motionPaused \? 'true' : 'false'\}/,
    );
  });

  it('ThemeMotionVideo keeps the last frame while paused', () => {
    const src = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/components/ThemeMotionVideo.tsx'),
      'utf8',
    );

    assert.match(
      src,
      /const showFrame = playing \|\| \(!canPlay && !failed\);/,
    );
    assert.match(src, /opacity: showFrame \? 1 : 0/);
    assert.doesNotMatch(src, /opacity: canPlay && playing \? 1 : 0/);
  });

  it('index.css pauses ambient animation for the shared flag', () => {
    const css = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/index.css'),
      'utf8',
    );

    assert.match(
      css,
      /:root\[data-gv-motion='paused'\]\s+\.gv-theme-backdrop-art/,
    );
    assert.match(css, /:root\[data-gv-motion='paused'\]\s+\.animate-pulse/);
    assert.match(css, /animation-play-state:\s*paused\s*!important/);
  });

  it('exposes the toggle unconditionally in the menu and in Settings', () => {
    const badge = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/components/AuthBadge.tsx'),
      'utf8',
    );
    const settings = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/components/SettingsModal.tsx'),
      'utf8',
    );

    assert.ok(badge.includes("from '../use-theme-motion.ts'"));
    assert.ok(badge.includes('aria-pressed={motionPaused}'));
    assert.ok(badge.includes('Tạm dừng hiệu ứng nền'));
    assert.doesNotMatch(
      badge,
      /\{activeTheme !== null && \(\s*<button\s+type="button"\s+aria-pressed=\{motionPaused\}/,
    );

    assert.ok(settings.includes("from '../use-theme-motion.ts'"));
    assert.ok(settings.includes('Hiệu ứng nền theme'));
    assert.ok(settings.includes('updateThemeMotionPaused'));
  });

  it('shop preview honours the same shared switch', () => {
    const preview = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/community/ThemePreview.tsx'),
      'utf8',
    );

    assert.ok(preview.includes('useThemeMotionPaused'));
    assert.ok(preview.includes('paused={motionPaused}'));
  });

  it('covers legacy canvas themes, not only video themes', () => {
    const backdrop = fs.readFileSync(
      path.join(projectRoot, 'src/renderer/components/ThemeBackdrop.tsx'),
      'utf8',
    );

    // One pause flag gates the canvas loop and the video alike.
    assert.ok(backdrop.includes('shouldAnimateThemeBackdrop({'));
    assert.ok(backdrop.includes('paused: pausedRef.current'));
    assert.ok(backdrop.includes('cancelAnimationFrame(rafId)'));
    assert.ok(backdrop.includes('theme === \'theme-neon\''));
    assert.ok(backdrop.includes('theme === \'theme-rain-library\''));
  });
});
