import React, { useEffect, useRef, useState } from 'react';
import { shopItem } from '../../shared/shop.ts';
import type { TrackerStatus } from '../../shared/types.js';
import { ThemeMotionVideo } from './ThemeMotionVideo.tsx';
import {
  THEME_MOTION_EVENT,
  applyThemeMotionRoot,
  readThemeMotionPaused,
} from '../theme-motion.ts';

type ThemeId = 'theme-neon' | 'theme-rain-library' | 'theme-retro' | 'theme-orbital' | 'theme-forge';

export interface ThemeBackdropProps {
  paused?: boolean;
}

export function hasActiveRunningGame(
  status: Pick<TrackerStatus, 'isTracking' | 'activeGames' | 'activeGameTitle'> | null | undefined,
): boolean {
  return (
    Boolean(status?.isTracking) ||
    Boolean(status?.activeGames?.some((g) => g.trackingPlaytime !== false)) ||
    (!status?.activeGames && Boolean(status?.activeGameTitle))
  );
}

export function shouldAnimateThemeBackdrop(input: {
  theme: string | null;
  paused: boolean;
  documentHidden: boolean;
  reducedMotion: boolean;
}): boolean {
  return Boolean(input.theme) && !input.paused && !input.documentHidden && !input.reducedMotion;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  hue?: string;
}

interface Ripple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  len: number;
  life: number;
  maxLife: number;
}

function legacyTheme(id?: string): ThemeId | null {
  if (
    id === 'theme-neon' ||
    id === 'theme-rain-library' ||
    id === 'theme-retro' ||
    id === 'theme-orbital' ||
    id === 'theme-forge'
  ) {
    return id;
  }
  return null;
}

function readGamingPaused(): boolean {
  return document.documentElement.dataset.gvGaming === 'true';
}

export const ThemeBackdrop: React.FC<ThemeBackdropProps> = ({ paused = false }) => {
  const [themeId, setThemeId] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.dataset.gamevaultTheme : undefined,
  );
  const theme = legacyTheme(themeId);
  const shopTheme = shopItem(themeId, 'theme');
  const gameTheme = shopTheme?.gameSetId ? shopTheme : undefined;
  const [docGamingPaused, setDocGamingPaused] = useState<boolean>(() =>
    typeof document !== 'undefined' ? readGamingPaused() : false,
  );
  const [motionPaused, setMotionPaused] = useState<boolean>(() =>
    typeof document !== 'undefined' ? readThemeMotionPaused() : false,
  );
  const effectivePaused = paused || docGamingPaused || motionPaused;
  const pausedRef = useRef<boolean>(effectivePaused);
  pausedRef.current = effectivePaused;

  useEffect(() => {
    const sync = () => {
      const next = readThemeMotionPaused();
      setMotionPaused(next);
      applyThemeMotionRoot(next);
    };
    sync();
    window.addEventListener(THEME_MOTION_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(THEME_MOTION_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const artRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<{ pause: () => void; resume: () => void } | null>(null);

  useEffect(() => {
    const sync = () => {
      setThemeId(document.documentElement.dataset.gamevaultTheme);
      setDocGamingPaused(readGamingPaused());
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-gamevault-theme', 'data-gv-gaming'],
    });
    window.addEventListener('gv-app-theme', sync);
    return () => {
      observer.disconnect();
      window.removeEventListener('gv-app-theme', sync);
    };
  }, []);

  useEffect(() => {
    if (!theme) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let lastTime = performance.now();
    let gridOffset = 0;
    let clock = 0;
    let shootTimer = 1.5;
    let hasRenderedStaticFrame = false;

    const mouse = { x: -9999, y: -9999, nx: 0, ny: 0, active: false };
    const particles: Particle[] = [];
    const ripples: Ripple[] = [];
    const shooters: ShootingStar[] = [];
    const neonColors = ['#ff66d9', '#6be0ff', '#c793ff'];

    const initParticles = () => {
      particles.length = 0;
      ripples.length = 0;
      shooters.length = 0;
      const count =
        theme === 'theme-rain-library' ? 145 :
        theme === 'theme-orbital' ? 120 :
        theme === 'theme-forge' ? 95 :
        theme === 'theme-neon' ? 70 : 55;

      for (let i = 0; i < count; i++) {
        if (theme === 'theme-rain-library') {
          const depth = 0.5 + Math.random() * 0.9;
          particles.push({
            x: Math.random() * (width + 200) - 100,
            y: Math.random() * height,
            vx: -1.8 * depth,
            vy: 11 * depth,
            size: 14 * depth,
            alpha: 0.24 + 0.36 * (depth - 0.5),
            phase: Math.random() * Math.PI * 2,
          });
        } else if (theme === 'theme-forge') {
          particles.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: (Math.random() - 0.5) * 0.9,
            vy: -1.3 - Math.random() * 2.4,
            size: 1.6 + Math.random() * 3.2,
            alpha: 0.5 + Math.random() * 0.5,
            phase: Math.random() * Math.PI * 2,
          });
        } else if (theme === 'theme-orbital') {
          particles.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: (Math.random() - 0.5) * 0.18,
            vy: (Math.random() - 0.5) * 0.18,
            size: 1.1 + Math.random() * 2.4,
            alpha: 0.4 + Math.random() * 0.6,
            phase: Math.random() * Math.PI * 2,
          });
        } else if (theme === 'theme-neon') {
          particles.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: (Math.random() - 0.5) * 0.5,
            vy: -0.5 - Math.random() * 0.9,
            size: 1.8 + Math.random() * 2.8,
            alpha: 0.45 + Math.random() * 0.5,
            phase: Math.random() * Math.PI * 2,
            hue: neonColors[i % neonColors.length],
          });
        } else {
          particles.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: 0.2 + Math.random() * 0.35,
            vy: -0.2 + (Math.random() - 0.5) * 0.25,
            size: 1.8 + Math.random() * 3,
            alpha: 0.22 + Math.random() * 0.28,
            phase: Math.random() * Math.PI * 2,
          });
        }
      }
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initParticles();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (pausedRef.current) return;
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.active = true;
      mouse.nx = (e.clientX / Math.max(1, width) - 0.5) * 2;
      mouse.ny = (e.clientY / Math.max(1, height) - 0.5) * 2;
      if (artRef.current && !reducedMotion) {
        artRef.current.style.setProperty('--gv-mx', `${(-mouse.nx * 14).toFixed(1)}px`);
        artRef.current.style.setProperty('--gv-my', `${(-mouse.ny * 10).toFixed(1)}px`);
      }
    };

    const onMouseLeave = () => {
      mouse.active = false;
    };

    const drawNeon = (dt: number) => {
      const horizonY = height * 0.56;
      const centerX = width * 0.5 + mouse.nx * 22;
      gridOffset = (gridOffset + dt * 0.55) % 1;

      // Retro synthwave sun at horizon
      const sunR = Math.min(width, height) * 0.16;
      const sunY = horizonY - sunR * 0.35;
      const sunGrad = ctx.createLinearGradient(centerX, sunY - sunR, centerX, horizonY);
      sunGrad.addColorStop(0, 'rgba(255, 214, 107, 0.55)');
      sunGrad.addColorStop(0.5, 'rgba(255, 92, 184, 0.45)');
      sunGrad.addColorStop(1, 'rgba(199, 147, 255, 0.18)');

      ctx.save();
      ctx.beginPath();
      ctx.arc(centerX, sunY, sunR, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = sunGrad;
      ctx.fillRect(centerX - sunR, sunY - sunR, sunR * 2, sunR * 2);
      // Horizontal scanline cutouts on lower half of sun
      ctx.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 6; i++) {
        const y = sunY + (i / 6) * sunR;
        const h = 2 + i * 1.4;
        ctx.fillRect(centerX - sunR, y, sunR * 2, h);
      }
      ctx.restore();

      // Horizon aura
      const glow = ctx.createRadialGradient(centerX, horizonY, 8, centerX, horizonY, width * 0.52);
      glow.addColorStop(0, 'rgba(255, 92, 184, 0.34)');
      glow.addColorStop(0.45, 'rgba(107, 224, 255, 0.14)');
      glow.addColorStop(1, 'rgba(18, 16, 25, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, horizonY - height * 0.4, width, height * 0.8);

      // Perspective 3D neon grid
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, horizonY, width, height - horizonY);
      ctx.clip();

      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(255, 102, 217, 0.48)';
      const rows = 14;
      for (let i = 0; i < rows; i++) {
        const t = (i + gridOffset) / rows;
        const y = horizonY + Math.pow(t, 2.2) * (height - horizonY);
        ctx.globalAlpha = Math.min(1, t * 1.2) * 0.72;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      const cols = 18;
      ctx.strokeStyle = 'rgba(107, 224, 255, 0.42)';
      for (let i = -cols; i <= cols; i++) {
        const bottomX = centerX + (i / cols) * width * 1.45;
        ctx.globalAlpha = Math.max(0.14, 0.55 - Math.abs(i / cols) * 0.3);
        ctx.beginPath();
        ctx.moveTo(centerX, horizonY);
        ctx.lineTo(bottomX, height);
        ctx.stroke();
      }
      ctx.restore();

      // Neon particles + subtle cursor attraction
      for (const p of particles) {
        if (mouse.active) {
          const dx = mouse.x - p.x;
          const dy = mouse.y - p.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 160 && dist > 1) {
            p.x += (dx / dist) * 0.45;
            p.y += (dy / dist) * 0.45;
          }
        }
        p.x += p.vx * (dt * 60);
        p.y += p.vy * (dt * 60);
        p.phase += dt * 2.5;
        if (p.y < -10) { p.y = height + 10; p.x = Math.random() * width; }
        if (p.x < -10) p.x = width + 10;
        if (p.x > width + 10) p.x = -10;
        const pulse = 0.65 + 0.35 * Math.sin(p.phase);
        ctx.globalAlpha = p.alpha * pulse;
        ctx.fillStyle = p.hue || '#ff66d9';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const drawRain = (dt: number) => {
      ctx.lineCap = 'round';
      for (const p of particles) {
        p.x += p.vx * (dt * 60);
        p.y += p.vy * (dt * 60);
        if (p.y > height - 20) {
          if (Math.random() < 0.25 && ripples.length < 28) {
            ripples.push({
              x: p.x,
              y: height - 10 - Math.random() * 60,
              r: 2,
              maxR: 18 + Math.random() * 24,
              alpha: 0.45,
            });
          }
          p.y = -30;
          p.x = Math.random() * (width + 200) - 100;
        }
        ctx.globalAlpha = p.alpha;
        ctx.strokeStyle = '#8ef5d0';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + p.vx * 1.6, p.y + p.size);
        ctx.stroke();
      }

      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += dt * 42;
        rp.alpha -= dt * 0.75;
        if (rp.alpha <= 0 || rp.r >= rp.maxR) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = rp.alpha;
        ctx.strokeStyle = '#8ef5d0';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.32, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    const drawOrbital = (dt: number) => {
      // Rotating orbital rings in upper right
      const ox = width * 0.78 + mouse.nx * 16;
      const oy = height * 0.28 + mouse.ny * 12;
      ctx.save();
      ctx.translate(ox, oy);
      ctx.strokeStyle = 'rgba(153, 200, 251, 0.22)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 3; i++) {
        ctx.save();
        ctx.rotate(clock * (0.12 - i * 0.04) + i * 0.7);
        ctx.beginPath();
        ctx.ellipse(0, 0, 120 + i * 75, 42 + i * 26, 0.3, 0, Math.PI * 2);
        ctx.stroke();
        // Orbiting satellite dot
        const angle = clock * (0.55 - i * 0.14) + i * 2;
        const sx = Math.cos(angle) * (120 + i * 75);
        const sy = Math.sin(angle) * (42 + i * 26);
        ctx.fillStyle = '#bfe0ff';
        ctx.globalAlpha = 0.8;
        ctx.beginPath();
        ctx.arc(sx, sy, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();

      // Twinkling stars + interactive constellation near mouse
      for (const p of particles) {
        p.x += p.vx * (dt * 60);
        p.y += p.vy * (dt * 60);
        p.phase += dt * 1.8;
        if (p.x < 0) p.x = width;
        if (p.x > width) p.x = 0;
        if (p.y < 0) p.y = height;
        if (p.y > height) p.y = 0;
        const twinkle = 0.45 + 0.55 * Math.sin(p.phase);
        ctx.globalAlpha = p.alpha * twinkle;
        ctx.fillStyle = '#e0eeff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();

        if (mouse.active) {
          const dist = Math.hypot(mouse.x - p.x, mouse.y - p.y);
          if (dist < 145) {
            ctx.globalAlpha = (1 - dist / 145) * 0.45;
            ctx.strokeStyle = '#99c8fb';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(mouse.x, mouse.y);
            ctx.stroke();
          }
        }
      }

      // Shooting stars
      shootTimer -= dt;
      if (shootTimer <= 0) {
        shootTimer = 2.4 + Math.random() * 3.5;
        shooters.push({
          x: Math.random() * width * 0.75 + width * 0.15,
          y: Math.random() * height * 0.35,
          vx: -520 - Math.random() * 240,
          vy: 210 + Math.random() * 140,
          len: 95 + Math.random() * 70,
          life: 0,
          maxLife: 0.75,
        });
      }
      for (let i = shooters.length - 1; i >= 0; i--) {
        const s = shooters[i];
        s.life += dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (s.life >= s.maxLife) {
          shooters.splice(i, 1);
          continue;
        }
        const a = Math.sin((s.life / s.maxLife) * Math.PI);
        const norm = Math.hypot(s.vx, s.vy);
        const tx = s.x - (s.vx / norm) * s.len;
        const ty = s.y - (s.vy / norm) * s.len;
        const grad = ctx.createLinearGradient(s.x, s.y, tx, ty);
        grad.addColorStop(0, `rgba(224, 240, 255, ${a})`);
        grad.addColorStop(1, 'rgba(153, 200, 251, 0)');
        ctx.globalAlpha = 1;
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    };

    const drawForge = (dt: number) => {
      const heat = ctx.createLinearGradient(0, height * 0.48, 0, height);
      heat.addColorStop(0, 'rgba(255, 193, 111, 0)');
      heat.addColorStop(1, 'rgba(255, 108, 36, 0.34)');
      ctx.fillStyle = heat;
      ctx.fillRect(0, height * 0.48, width, height * 0.52);

      for (const p of particles) {
        p.phase += dt * 3.2;
        p.x += (p.vx + Math.sin(p.phase) * 0.55) * (dt * 60);
        p.y += p.vy * (dt * 60);
        if (p.y < -10) {
          p.y = height + 10;
          p.x = Math.random() * width;
        }
        const flicker = 0.55 + 0.45 * Math.sin(p.phase * 1.9);
        ctx.globalAlpha = p.alpha * flicker;
        ctx.fillStyle = p.size > 2.5 ? '#ffd080' : '#ff7b3b';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const drawRetro = (dt: number) => {
      // Soft diagonal warm sunbeams
      ctx.save();
      for (let i = 0; i < 3; i++) {
        const bx = width * (0.2 + i * 0.28) + Math.sin(clock * 0.3 + i) * 30;
        const grad = ctx.createLinearGradient(bx, 0, bx + 180, height);
        grad.addColorStop(0, 'rgba(255, 228, 180, 0.20)');
        grad.addColorStop(1, 'rgba(255, 228, 180, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(bx - 50, 0);
        ctx.lineTo(bx + 70, 0);
        ctx.lineTo(bx + 260, height);
        ctx.lineTo(bx + 80, height);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      for (const p of particles) {
        p.phase += dt * 1.3;
        p.x += p.vx * (dt * 60);
        p.y += (p.vy + Math.sin(p.phase) * 0.16) * (dt * 60);
        if (p.x > width + 10) p.x = -10;
        if (p.y < -10) p.y = height + 10;
        if (p.y > height + 10) p.y = -10;
        ctx.globalAlpha = p.alpha * (0.65 + 0.35 * Math.sin(p.phase));
        ctx.fillStyle = '#8c3a20';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const renderFrame = (now: number, forceStaticZeroDt = false) => {
      const dt = forceStaticZeroDt ? 0 : Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      clock += dt;

      ctx.clearRect(0, 0, width, height);

      if (theme === 'theme-neon') drawNeon(dt);
      else if (theme === 'theme-rain-library') drawRain(dt);
      else if (theme === 'theme-forge') drawForge(dt);
      else if (theme === 'theme-orbital') drawOrbital(dt);
      else drawRetro(dt);

      ctx.globalAlpha = 1;
      hasRenderedStaticFrame = true;
    };

    const drawFrame = (now: number) => {
      renderFrame(now, false);
      if (
        shouldAnimateThemeBackdrop({
          theme,
          paused: pausedRef.current,
          documentHidden: document.hidden,
          reducedMotion,
        })
      ) {
        rafId = requestAnimationFrame(drawFrame);
      } else {
        rafId = 0;
      }
    };

    const onVisibility = () => {
      cancelAnimationFrame(rafId);
      rafId = 0;
      if (
        shouldAnimateThemeBackdrop({
          theme,
          paused: pausedRef.current,
          documentHidden: document.hidden,
          reducedMotion,
        })
      ) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const pauseAnimation = () => {
      cancelAnimationFrame(rafId);
      rafId = 0;
      if (!hasRenderedStaticFrame) {
        renderFrame(performance.now(), true);
      }
    };

    const resumeAnimation = () => {
      if (
        rafId === 0 &&
        shouldAnimateThemeBackdrop({
          theme,
          paused: pausedRef.current,
          documentHidden: document.hidden,
          reducedMotion,
        })
      ) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    resize();
    controllerRef.current = { pause: pauseAnimation, resume: resumeAnimation };
    window.addEventListener('resize', resize);
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);
    document.addEventListener('visibilitychange', onVisibility);

    if (pausedRef.current || reducedMotion) {
      renderFrame(performance.now(), true);
    } else if (
      shouldAnimateThemeBackdrop({
        theme,
        paused: pausedRef.current,
        documentHidden: document.hidden,
        reducedMotion,
      })
    ) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(drawFrame);
    }

    return () => {
      controllerRef.current = null;
      cancelAnimationFrame(rafId);
      rafId = 0;
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', onMouseLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [theme]);

  useEffect(() => {
    pausedRef.current = effectivePaused;
    if (!theme) return;
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (effectivePaused) {
      ctrl.pause();
    } else {
      ctrl.resume();
    }
  }, [effectivePaused, theme]);

  if (!theme && !gameTheme) return null;

  return (
    <div
      className="gv-theme-backdrop"
      data-paused={effectivePaused ? 'true' : 'false'}
      data-motion-paused={motionPaused ? 'true' : 'false'}
      data-video={gameTheme?.video ? 'true' : undefined}
      data-art={gameTheme && !gameTheme.video ? (gameTheme.image ? 'image' : 'pattern') : undefined}
      aria-hidden="true"
    >
      <div ref={artRef} className="gv-theme-backdrop-art" />
      {theme && <canvas ref={canvasRef} className="gv-theme-backdrop-canvas" />}
      {gameTheme?.video && <ThemeMotionVideo key={gameTheme.id} item={gameTheme} paused={effectivePaused} />}
      <div className="gv-theme-backdrop-scrim" />
      <div className="gv-theme-backdrop-vignette" />
    </div>
  );
};
