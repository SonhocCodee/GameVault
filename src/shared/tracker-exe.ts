/** Accept a Windows filename only. Never transmit a path or command line. */
export function trackerExe(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name.length > 128 || /[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name)) return null;
  return /^.+\.exe$/i.test(name) ? name : null;
}
