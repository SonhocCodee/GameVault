import { useCallback, useEffect, useState } from 'react';
import {
  THEME_MOTION_EVENT,
  applyThemeMotionRoot,
  readThemeMotionPaused,
  setThemeMotionPaused,
} from './theme-motion.ts';

export function useThemeMotionPaused(): [boolean, (next: boolean) => void] {
  const [paused, setPaused] = useState<boolean>(() => readThemeMotionPaused());

  useEffect(() => {
    const sync = () => {
      const next = readThemeMotionPaused();
      setPaused(next);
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

  const update = useCallback((next: boolean) => {
    setThemeMotionPaused(next);
    setPaused(next);
  }, []);

  return [paused, update];
}
