import React, { useEffect, useRef, useState } from 'react';
import type { ShopItem } from '../../shared/shop.ts';

const REMOTE_SHOP_ASSET_BASE = 'https://gametracking.id.vn/community/';

export function ThemeMotionVideo({ item, paused = false }: { item: ShopItem; paused?: boolean }) {
  const [blocked, setBlocked] = useState(true);
  const [failed, setFailed] = useState(false);
  const [useRemote, setUseRemote] = useState(
    () => typeof window !== 'undefined' && import.meta.env.PROD && window.location.protocol === 'file:',
  );
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setFailed(false);
    setUseRemote(typeof window !== 'undefined' && import.meta.env.PROD && window.location.protocol === 'file:');
  }, [item.video]);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const root = document.documentElement;
    const sync = () => setBlocked(motion.matches || document.hidden || root.dataset.gvGaming === 'true');
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-gv-gaming'] });
    document.addEventListener('visibilitychange', sync);
    motion.addEventListener('change', sync);
    sync();
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', sync);
    };
  }, []);

  const canPlay = Boolean(item.video) && !paused && !blocked && !failed;
  useEffect(() => {
    if (canPlay && !started) setStarted(true);
    const video = videoRef.current;
    if (!video) return;
    if (canPlay) void video.play().catch(() => {});
    else video.pause();
  }, [canPlay, started, item.video]);

  if (!item.video || !started || failed) return null;
  const base = import.meta.env.BASE_URL;
  const src = useRemote ? `${REMOTE_SHOP_ASSET_BASE}${item.video}` : `${base}${item.video}`;
  return <video
    className="gv-theme-motion-video"
    ref={videoRef}
    aria-hidden="true"
    hidden={!canPlay || !playing}
    tabIndex={-1}
    src={src}
    poster={item.image ? `${base}${item.image}` : undefined}
    muted
    loop
    playsInline
    onPlaying={() => setPlaying(true)}
    onPause={() => setPlaying(false)}
    onError={() => {
      if (!useRemote) {
        setPlaying(false);
        setUseRemote(true);
      } else {
        setFailed(true);
      }
    }}
  />;
}
