import React, { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';

export interface ProgressiveImageProps {
  src?: string;
  alt: string;
  className?: string;
  placeholderClassName?: string;
  /** Defer loading until near the viewport via IntersectionObserver */
  lazyViewport?: boolean;
  /** Show a subtle empty image icon inside the waiting slot */
  showEmptyIcon?: boolean;
  /** Maximum automatic retries for slow/spinning-up HDD media (503/timeout) */
  maxRetries?: number;
  onFinalError?: () => void;
}

export const ProgressiveImage: React.FC<ProgressiveImageProps> = React.memo(({
  src,
  alt,
  className = 'h-full w-full object-cover',
  placeholderClassName = '',
  lazyViewport = true,
  showEmptyIcon = false,
  maxRetries = 2,
  onFinalError,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState<boolean>(() => !lazyViewport || typeof IntersectionObserver === 'undefined');
  const [waitingRetry, setWaitingRetry] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setWaitingRetry(false);
    setFailed(false);
    setRetryCount(0);
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, [src]);

  useEffect(() => {
    if (!lazyViewport) {
      setInView(true);
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '280px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazyViewport, src]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  const isLocalMedia = Boolean(src && src.startsWith('game-media://local/'));
  const effectiveSrc =
    src && inView
      ? retryCount > 0 && isLocalMedia
        ? `${src}${src.includes('?') ? '&' : '?'}r=${retryCount}`
        : src
      : undefined;

  const handleError = () => {
    if (isLocalMedia && retryCount < maxRetries) {
      setWaitingRetry(true);
      const delayMs = 2200 * (retryCount + 1);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => {
        setWaitingRetry(false);
        setRetryCount((c) => c + 1);
      }, delayMs);
      return;
    }
    setFailed(true);
    onFinalError?.();
  };

  return (
    <div ref={containerRef} className={`relative h-full w-full overflow-hidden bg-[#12141c] ${placeholderClassName}`}>
      {(!effectiveSrc || waitingRetry || failed) && showEmptyIcon && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-[#12141c]"
        >
          <ImageIcon className="h-5 w-5 text-white/15" />
        </div>
      )}
      {effectiveSrc && !waitingRetry && !failed && (
        <img
          src={effectiveSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={handleError}
          className={className}
        />
      )}
    </div>
  );
});
ProgressiveImage.displayName = 'ProgressiveImage';
