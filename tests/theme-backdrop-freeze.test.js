import { describe, it, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function loadTsxModuleWithMockReact(relPath, reactMock) {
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

  mod.require = (specifier) => {
    // The legacy canvas tests mount the backdrop and leave video playback to the renderer.
    if (specifier === './ThemeMotionVideo.tsx') return { ThemeMotionVideo: () => null };
    if (specifier === 'react' && reactMock) {
      return reactMock;
    }
    if (specifier === 'react/jsx-runtime' && reactMock) {
      return {
        jsx: (type, props, key) => ({ type, props: props || {}, key }),
        jsxs: (type, props, key) => ({ type, props: props || {}, key }),
        Fragment: Symbol.for('react.fragment'),
      };
    }
    if (specifier.startsWith('.') && specifier.endsWith('.js')) {
      const candidateJs = path.resolve(path.dirname(fullPath), specifier);
      if (!fs.existsSync(candidateJs)) {
        const candidateTs = candidateJs.replace(/\.js$/, '.ts');
        if (fs.existsSync(candidateTs)) {
          return baseRequire(candidateTs);
        }
      }
    }
    return baseRequire(specifier);
  };

  mod._compile(transpiled.outputText, fullPath);
  return mod.exports;
}

function createReactHookHarness() {
  let states = [];
  let refs = [];
  let effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let effectIdx = 0;
  let currentComponent = null;
  let currentProps = null;
  let lastTree = null;
  let mounted = false;

  function depsEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }

  function assignDomRefs(node, domNodes) {
    if (!node || typeof node !== 'object') return;
    const props = node.props || {};
    if (node.type === 'canvas' && props.ref && typeof props.ref === 'object') {
      props.ref.current = domNodes.canvas;
    }
    if (node.type === 'div' && props.className === 'gv-theme-backdrop-art' && props.ref && typeof props.ref === 'object') {
      props.ref.current = domNodes.art;
    }
    const children = props.children;
    if (Array.isArray(children)) {
      for (const child of children) assignDomRefs(child, domNodes);
    } else if (children && typeof children === 'object') {
      assignDomRefs(children, domNodes);
    }
  }

  function runRender(domNodes) {
    stateIdx = 0;
    refIdx = 0;
    effectIdx = 0;
    const pendingEffects = [];

    const hookReact = {
      useState(init) {
        const idx = stateIdx++;
        if (!(idx in states)) {
          states[idx] = typeof init === 'function' ? init() : init;
        }
        const setState = (next) => {
          const val = typeof next === 'function' ? next(states[idx]) : next;
          if (!Object.is(states[idx], val)) {
            states[idx] = val;
            if (mounted) runRender(domNodes);
          }
        };
        return [states[idx], setState];
      },
      useRef(init) {
        const idx = refIdx++;
        if (!(idx in refs)) {
          refs[idx] = { current: init };
        }
        return refs[idx];
      },
      useEffect(fn, deps) {
        const idx = effectIdx++;
        const prev = effects[idx];
        const shouldRun = !prev || deps === undefined || !depsEqual(prev.deps, deps);
        pendingEffects.push({ idx, fn, deps, shouldRun, prevCleanup: prev?.cleanup });
      },
    };
    hookReact.default = hookReact;

    lastTree = currentComponent(currentProps);
    assignDomRefs(lastTree, domNodes);

    for (const eff of pendingEffects) {
      if (eff.shouldRun) {
        if (typeof eff.prevCleanup === 'function') {
          eff.prevCleanup();
        }
        const cleanup = eff.fn();
        effects[eff.idx] = { deps: eff.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
      }
    }
  }

  return {
    reactMock: {
      useState: (...args) => activeHarnessHooks.useState(...args),
      useRef: (...args) => activeHarnessHooks.useRef(...args),
      useEffect: (...args) => activeHarnessHooks.useEffect(...args),
    },
    mount(Component, props, domNodes) {
      states = [];
      refs = [];
      effects = [];
      currentComponent = Component;
      currentProps = props;
      mounted = true;
      // Install active hook handlers bound to this render cycle
      const renderWithHooks = () => {
        stateIdx = 0;
        refIdx = 0;
        effectIdx = 0;
        const pendingEffects = [];
        activeHarnessHooks = {
          useState(init) {
            const idx = stateIdx++;
            if (!(idx in states)) {
              states[idx] = typeof init === 'function' ? init() : init;
            }
            const setState = (next) => {
              const val = typeof next === 'function' ? next(states[idx]) : next;
              if (!Object.is(states[idx], val)) {
                states[idx] = val;
                if (mounted) renderWithHooks();
              }
            };
            return [states[idx], setState];
          },
          useRef(init) {
            const idx = refIdx++;
            if (!(idx in refs)) refs[idx] = { current: init };
            return refs[idx];
          },
          useEffect(fn, deps) {
            const idx = effectIdx++;
            const prev = effects[idx];
            const shouldRun = !prev || deps === undefined || !depsEqual(prev.deps, deps);
            pendingEffects.push({ idx, fn, deps, shouldRun, prevCleanup: prev?.cleanup });
          },
        };
        lastTree = currentComponent(currentProps);
        assignDomRefs(lastTree, domNodes);
        for (const eff of pendingEffects) {
          if (eff.shouldRun) {
            if (typeof eff.prevCleanup === 'function') eff.prevCleanup();
            const cleanup = eff.fn();
            effects[eff.idx] = { deps: eff.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
          }
        }
      };
      this._rerender = renderWithHooks;
      renderWithHooks();
      return lastTree;
    },
    update(props) {
      currentProps = props;
      this._rerender();
      return lastTree;
    },
    getTree() {
      return lastTree;
    },
    unmount() {
      mounted = false;
      for (const eff of effects) {
        if (typeof eff?.cleanup === 'function') eff.cleanup();
      }
      effects = [];
    },
  };
}

let activeHarnessHooks = null;

function createMockDomEnvironment(options = {}) {
  const windowListeners = new Map();
  const docListeners = new Map();
  const mutationObservers = [];
  const rafQueue = new Map();
  let nextRafId = 1;
  const cancelledRafIds = [];
  const artStyles = new Map();
  let clearRectCount = 0;
  let fillRectCount = 0;

  const addListener = (map, type, fn) => {
    if (!map.has(type)) map.set(type, new Set());
    map.get(type).add(fn);
  };
  const removeListener = (map, type, fn) => {
    map.get(type)?.delete(fn);
  };

  const ctx2d = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    setTransform: () => {},
    clearRect: () => {
      clearRectCount++;
    },
    fillRect: () => {
      fillRectCount++;
    },
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    ellipse: () => {},
    rect: () => {},
    clip: () => {},
    fill: () => {},
    stroke: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
  };

  const canvasNode = {
    width: 0,
    height: 0,
    style: {},
    getContext: (type) => (type === '2d' ? ctx2d : null),
  };

  const artNode = {
    style: {
      setProperty: (k, v) => artStyles.set(k, v),
      getPropertyValue: (k) => artStyles.get(k) || '',
    },
  };

  const docElement = {
    dataset: {
      gamevaultTheme: options.theme ?? 'theme-neon',
      gvGaming: options.gvGaming ?? 'false',
    },
  };

  const mockDocument = {
    hidden: Boolean(options.hidden),
    documentElement: docElement,
    addEventListener: (type, fn) => addListener(docListeners, type, fn),
    removeEventListener: (type, fn) => removeListener(docListeners, type, fn),
  };

  const mockWindow = {
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 720,
    matchMedia: () => ({ matches: Boolean(options.reducedMotion) }),
    addEventListener: (type, fn) => addListener(windowListeners, type, fn),
    removeEventListener: (type, fn) => removeListener(windowListeners, type, fn),
  };

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      mutationObservers.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      if (!this.disconnected) this.cb([]);
    }
  }

  return {
    domNodes: { canvas: canvasNode, art: artNode },
    mockDocument,
    mockWindow,
    MockMutationObserver,
    mockRaf: (cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    mockCancelRaf: (id) => {
      if (id) cancelledRafIds.push(id);
      rafQueue.delete(id);
    },
    flushNextRaf: (now = 1000) => {
      const first = rafQueue.entries().next();
      if (first.done) return false;
      const [id, cb] = first.value;
      rafQueue.delete(id);
      cb(now);
      return true;
    },
    getPendingRafCount: () => rafQueue.size,
    getCancelledRafIds: () => cancelledRafIds,
    getClearRectCount: () => clearRectCount,
    getArtStyles: () => artStyles,
    dispatchWindowEvent: (type, event = {}) => {
      for (const fn of windowListeners.get(type) || []) fn(event);
    },
    dispatchDocumentEvent: (type, event = {}) => {
      for (const fn of docListeners.get(type) || []) fn(event);
    },
    triggerMutations: () => {
      for (const obs of mutationObservers) obs.trigger();
    },
    getCanvasSize: () => ({ width: canvasNode.width, height: canvasNode.height }),
  };
}

describe('R2: Freeze UI Animations While Gaming Suite', () => {
  let themeMod;
  let savedGlobals = null;

  before(() => {
    themeMod = loadTsxModuleWithMockReact('src/renderer/components/ThemeBackdrop.tsx');
  });

  afterEach(() => {
    if (savedGlobals) {
      globalThis.document = savedGlobals.document;
      globalThis.window = savedGlobals.window;
      globalThis.MutationObserver = savedGlobals.MutationObserver;
      globalThis.requestAnimationFrame = savedGlobals.requestAnimationFrame;
      globalThis.cancelAnimationFrame = savedGlobals.cancelAnimationFrame;
      savedGlobals = null;
    }
  });

  function installGlobals(env) {
    savedGlobals = {
      document: globalThis.document,
      window: globalThis.window,
      MutationObserver: globalThis.MutationObserver,
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
    };
    globalThis.document = env.mockDocument;
    globalThis.window = env.mockWindow;
    globalThis.MutationObserver = env.MockMutationObserver;
    globalThis.requestAnimationFrame = env.mockRaf;
    globalThis.cancelAnimationFrame = env.mockCancelRaf;
  }

  describe('hasActiveRunningGame', () => {
    it('returns true for active tracking or non-lobby activeGames, false for lobby-only or empty/null', () => {
      assert.equal(themeMod.hasActiveRunningGame(null), false);
      assert.equal(themeMod.hasActiveRunningGame(undefined), false);
      assert.equal(themeMod.hasActiveRunningGame({ isTracking: false, activeGames: [] }), false);

      // Lobby-only process (e.g. LeagueClientUx.exe with trackingPlaytime: false) must NOT trigger gaming freeze
      assert.equal(
        themeMod.hasActiveRunningGame({
          isTracking: false,
          activeGames: [
            { gameId: 1, title: 'League of Legends', exeName: 'LeagueClientUx.exe', trackingPlaytime: false },
          ],
        }),
        false,
      );

      assert.equal(
        themeMod.hasActiveRunningGame({
          isTracking: true,
          activeGames: [],
        }),
        true,
      );

      assert.equal(
        themeMod.hasActiveRunningGame({
          isTracking: false,
          activeGames: [
            { gameId: 1, title: 'League of Legends', exeName: 'LeagueClientUx.exe', trackingPlaytime: false },
            { gameId: 2, title: 'Elden Ring', exeName: 'eldenring.exe', trackingPlaytime: true },
          ],
        }),
        true,
      );

      // activeGames entry with omitted trackingPlaytime defaults to active game
      assert.equal(
        themeMod.hasActiveRunningGame({
          isTracking: false,
          activeGames: [{ gameId: 3, title: 'Sekiro', exeName: 'sekiro.exe' }],
        }),
        true,
      );
    });
  });

  describe('shouldAnimateThemeBackdrop', () => {
    it('returns true only when theme is set, not paused, not documentHidden, and not reducedMotion', () => {
      assert.equal(
        themeMod.shouldAnimateThemeBackdrop({
          theme: 'theme-neon',
          paused: false,
          documentHidden: false,
          reducedMotion: false,
        }),
        true,
      );

      assert.equal(
        themeMod.shouldAnimateThemeBackdrop({
          theme: null,
          paused: false,
          documentHidden: false,
          reducedMotion: false,
        }),
        false,
      );

      // Critical invariant: visibilitychange (documentHidden === false) must NOT resume while paused === true
      assert.equal(
        themeMod.shouldAnimateThemeBackdrop({
          theme: 'theme-neon',
          paused: true,
          documentHidden: false,
          reducedMotion: false,
        }),
        false,
      );

      assert.equal(
        themeMod.shouldAnimateThemeBackdrop({
          theme: 'theme-neon',
          paused: false,
          documentHidden: true,
          reducedMotion: false,
        }),
        false,
      );

      assert.equal(
        themeMod.shouldAnimateThemeBackdrop({
          theme: 'theme-neon',
          paused: false,
          documentHidden: false,
          reducedMotion: true,
        }),
        false,
      );
    });
  });

  describe('ThemeBackdrop runtime pause/resume & static render mechanics', () => {
    it('cancels rAF, ignores mousemove/visibilitychange while paused, preserves particle setup, and resumes cleanly', () => {
      const env = createMockDomEnvironment({ theme: 'theme-neon', hidden: false, reducedMotion: false });
      installGlobals(env);

      const harness = createReactHookHarness();
      const instrumentedMod = loadTsxModuleWithMockReact(
        'src/renderer/components/ThemeBackdrop.tsx',
        harness.reactMock,
      );

      const tree1 = harness.mount(instrumentedMod.ThemeBackdrop, { paused: false }, env.domNodes);
      assert.equal(tree1.props['data-paused'], 'false');
      assert.equal(env.getPendingRafCount(), 1, 'should schedule initial rAF when active');

      // Advance one animation frame
      assert.equal(env.flushNextRaf(16), true);
      assert.equal(env.getClearRectCount(), 1);
      assert.equal(env.getPendingRafCount(), 1);

      // Mousemove updates parallax inline CSS vars when not paused
      env.dispatchWindowEvent('mousemove', { clientX: 960, clientY: 540 });
      assert.ok(env.getArtStyles().has('--gv-mx'));
      assert.ok(env.getArtStyles().has('--gv-my'));
      const mxBeforePause = env.getArtStyles().get('--gv-mx');

      // Track canvas resize count: if [theme] effect re-ran on pause, canvas.width would be reassigned / resize re-invoked
      let resizeReassignments = 0;
      let widthVal = env.domNodes.canvas.width;
      Object.defineProperty(env.domNodes.canvas, 'width', {
        get: () => widthVal,
        set: (v) => {
          resizeReassignments++;
          widthVal = v;
        },
        configurable: true,
      });

      // Pause due to active game
      const tree2 = harness.update({ paused: true });
      assert.equal(tree2.props['data-paused'], 'true');
      assert.equal(env.getPendingRafCount(), 0, 'must cancel rAF immediately on pause');
      assert.ok(env.getCancelledRafIds().length >= 1);
      assert.equal(resizeReassignments, 0, '[theme] setup effect must NOT re-run when paused changes');

      // Mousemove while paused must NOT mutate inline styles
      env.dispatchWindowEvent('mousemove', { clientX: 100, clientY: 100 });
      assert.equal(env.getArtStyles().get('--gv-mx'), mxBeforePause);

      // visibilitychange while paused must NOT restart rAF mid-game
      env.mockDocument.hidden = true;
      env.dispatchDocumentEvent('visibilitychange');
      env.mockDocument.hidden = false;
      env.dispatchDocumentEvent('visibilitychange');
      assert.equal(env.getPendingRafCount(), 0, 'onVisibility must NOT resume rAF while paused');

      // Resume when game exits
      const tree3 = harness.update({ paused: false });
      assert.equal(tree3.props['data-paused'], 'false');
      assert.equal(resizeReassignments, 0, '[theme] setup effect must NOT re-run on resume');
      assert.equal(env.getPendingRafCount(), 1, 'should resume rAF scheduling once unpaused');

      // Mousemove resumes updating parallax
      env.dispatchWindowEvent('mousemove', { clientX: 100, clientY: 100 });
      assert.notEqual(env.getArtStyles().get('--gv-mx'), mxBeforePause);

      harness.unmount();
      assert.equal(env.getPendingRafCount(), 0);
    });

    it('renders one dt = 0 static frame without scheduling rAF when mounted initially paused', () => {
      const env = createMockDomEnvironment({ theme: 'theme-orbital', hidden: false, reducedMotion: false });
      installGlobals(env);

      const harness = createReactHookHarness();
      const instrumentedMod = loadTsxModuleWithMockReact(
        'src/renderer/components/ThemeBackdrop.tsx',
        harness.reactMock,
      );

      const tree = harness.mount(instrumentedMod.ThemeBackdrop, { paused: true }, env.domNodes);
      assert.equal(tree.props['data-paused'], 'true');
      assert.equal(env.getClearRectCount(), 1, 'must perform one static render at dt = 0');
      assert.equal(env.getPendingRafCount(), 0, 'must NOT schedule rAF when initially paused');

      // Also verify data-gv-gaming MutationObserver pauses an unpaused prop instance
      harness.update({ paused: false });
      assert.equal(env.getPendingRafCount(), 1);
      env.mockDocument.documentElement.dataset.gvGaming = 'true';
      env.triggerMutations();
      assert.equal(harness.getTree().props['data-paused'], 'true');
      assert.equal(env.getPendingRafCount(), 0);

      harness.unmount();
    });
  });

  describe('CSS & Renderer Integration Contracts', () => {
    it('index.css pauses backdrop and ambient animations under gaming state without removing backdrop styles', () => {
      const indexCss = fs.readFileSync(path.join(projectRoot, 'src/renderer/index.css'), 'utf8');

      assert.match(indexCss, /\.gv-theme-backdrop\[data-paused='true'\]\s+\.gv-theme-backdrop-art/);
      assert.match(indexCss, /:root\[data-gv-gaming='true'\]\s+\.gv-theme-backdrop-art/);
      assert.match(indexCss, /animation-play-state:\s*paused\s*!important/);
      assert.match(indexCss, /:root\[data-gv-gaming='true'\]\s+\.gv-shop-rgb/);
      assert.match(indexCss, /:root\[data-gv-gaming='true'\]\s+\.gv-live-dot/);
      assert.match(indexCss, /:root\[data-gv-gaming='true'\]\s+\.gv-comment-vip-aurora/);
      assert.match(indexCss, /:root\[data-gv-gaming='true'\]\s+\.animate-pulse/);
    });

    it('ThemeBackdrop.tsx keeps effectivePaused out of [theme] init deps and handles static dt = 0 render', () => {
      const src = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/ThemeBackdrop.tsx'), 'utf8');
      assert.match(src, /\},\s*\[theme\]\);/);
      assert.match(src, /\},\s*\[effectivePaused,\s*theme\]\);/);
      assert.match(src, /renderFrame\(performance\.now\(\),\s*true\)/);
      assert.doesNotMatch(src, /\},\s*\[theme,\s*effectivePaused\]\);/);
    });

    it('App.tsx and Navbar.tsx wire data-gv-gaming, onTrackerStatusChanged, hidden poll skipping, and isSyncingMediaRef', () => {
      const appSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/App.tsx'), 'utf8');
      const navbarSrc = fs.readFileSync(path.join(projectRoot, 'src/renderer/components/Navbar.tsx'), 'utf8');

      assert.ok(appSrc.includes('hasActiveRunningGame(trackerStatus)'));
      assert.ok(appSrc.includes("document.documentElement.dataset.gvGaming = isGamingActive ? 'true' : 'false'"));
      assert.ok(appSrc.includes('<ThemeBackdrop paused={isGamingActive || view === \'detail\'} />'));
      assert.ok(appSrc.includes('onTrackerStatusChanged'));
      assert.ok(appSrc.includes('if (!document.hidden)'));
      assert.ok(appSrc.includes('consumeCommunityNotifyOpen'));

      assert.ok(navbarSrc.includes('isSyncingMediaRef'));
      assert.ok(navbarSrc.includes("document.documentElement.dataset.gvGaming === 'true'"));
      assert.ok(navbarSrc.includes('!isSyncingMediaRef.current'));
    });
  });
});
