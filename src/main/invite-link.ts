/** Treat protocol requests as untrusted input. Only pass the code to the UI. */
export function inviteFromArgs(args: readonly string[]): string | null {
  for (const arg of args) {
    const match = /^gamevault:\/\/invite\/(GV-[A-Z0-9]{8})\/?$/i.exec(arg);
    if (match) return match[1].toUpperCase();
  }
  return null;
}
