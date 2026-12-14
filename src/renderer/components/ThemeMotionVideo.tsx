import React, { useEffect, useRef, useState } from 'react';
import type { ShopItem } from '../../shared/shop.ts';

const REMOTE_SHOP_ASSET_BASE = 'https://gametracking.id.vn/community/';

function enforceMute(video: HTMLVideoElement | null) {
  if (!video) return;
  video.defaultMuted = true;
  video.muted = true;
  video.volume = 0;
  if (!video.hasAttribute('muted')) {
    video.setAttribute('muted', '');
  }
}

export function ThemeMotionVideo({ item, paused = false }: { item: ShopItem; paused?: boolean }) {
  const isProdFile = typeof window !== 'undefined' && import.meta.env.PROD && window.location.protocol === 'file:';
  const [blocked, setBlocked] = useState(true);
  const [failed, setFailed] = useState(false);
  const [useRemote, setUseRemote] = useState(() => isProdFile);
  const [cachedSrc, setCachedSrc] = useState<string | null>(null);
  const [resolvingCache, setResolvingCache] = useState(() => Boolean(isProdFile && item.video && window.electronAPI?.shopResolveVideo));
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setFailed(false);
    setPlaying(false);
    setCachedSrc(null);
    setUseRemote(isProdFile);

    if (!item.video || !isProdFile || !window.electronAPI?.shopResolveVideo) {
      setResolvingCache(false);
      return;
    }

    let cancelled = false;
    setResolvingCache(true);
    void window.electronAPI
      .shopResolveVideo(item.video)
      .then((localUrl) => {
        if (cancelled) return;
        if (localUrl) setCachedSrc(localUrl);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setResolvingCache(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item.video, isProdFile]);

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

  const base = import.meta.env.BASE_URL;
  const src = cachedSrc ?? (useRemote ? `${REMOTE_SHOP_ASSET_BASE}${item.video}` : `${base}${item.video}`);
  const canPlay = Boolean(item.video) && !paused && !blocked && !failed && !resolvingCache;
  useEffect(() => {
    if (canPlay && !started) setStarted(true);
    const video = videoRef.current;
    if (!video) return;
    enforceMute(video);
    if (canPlay) void video.play().catch(() => {});
    else video.pause();
  }, [canPlay, started, src]);

  if (!item.video || !started || failed || resolvingCache) return null;
  const showFrame = playing || (!canPlay && !failed);
  return <video
    className="gv-theme-motion-video"
    ref={(el) => {
      videoRef.current = el;
      enforceMute(el);
    }}
    aria-hidden="true"
    style={{ opacity: showFrame ? 1 : 0, pointerEvents: 'none' }}
    tabIndex={-1}
    src={src}
    poster={item.image ? `${base}${item.image}` : undefined}
    preload="auto"
    muted
    loop
    playsInline
    disablePictureInPicture
    disableRemotePlayback
    onLoadStart={(e) => enforceMute(e.currentTarget)}
    onLoadedMetadata={(e) => enforceMute(e.currentTarget)}
    onPlay={(e) => enforceMute(e.currentTarget)}
    onPlaying={(e) => {
      enforceMute(e.currentTarget);
      setPlaying(true);
    }}
    onVolumeChange={(e) => enforceMute(e.currentTarget)}
    onPause={() => setPlaying(false)}
    onError={() => {
      if (cachedSrc) {
        setCachedSrc(null);
      } else if (!useRemote) {
        setPlaying(false);
        setUseRemote(true);
      } else {
        setFailed(true);
      }
    }}
  />;
}
