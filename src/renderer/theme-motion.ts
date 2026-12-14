const STORAGE_KEY = 'gamevault.theme.motion';
const PAUSED_VALUE = 'paused';

/** Window event fired whenever the theme motion pause flag changes. */
export const THEME_MOTION_EVENT = 'gv-theme-motion';

/** `<html>` dataset key (`data-gv-motion`) read by the CSS motion guards. */
export const THEME_MOTION_DATASET_KEY = 'gvMotion';

function storageOf(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readThemeMotionPaused(): boolean {
  try {
    return (storageOf()?.getItem(STORAGE_KEY) ?? null) === PAUSED_VALUE;
  } catch {
    return false;
  }
}

export function writeThemeMotionPaused(paused: boolean): void {
  try {
    const storage = storageOf();
    if (!storage) return;
    if (paused) storage.setItem(STORAGE_KEY, PAUSED_VALUE);
    else storage.removeItem(STORAGE_KEY);
  } catch {
    /* storage is optional; the root attribute still carries the state */
  }
}

export function applyThemeMotionRoot(paused: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (paused) root.dataset[THEME_MOTION_DATASET_KEY] = PAUSED_VALUE;
  else delete root.dataset[THEME_MOTION_DATASET_KEY];
}

export function readThemeMotionRoot(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  return root.dataset[THEME_MOTION_DATASET_KEY] === PAUSED_VALUE;
}

export function setThemeMotionPaused(paused: boolean): void {
  writeThemeMotionPaused(paused);
  applyThemeMotionRoot(paused);
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(THEME_MOTION_EVENT, { detail: { paused } }),
  );
}
