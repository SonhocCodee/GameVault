import type { Poe2PatchVersion } from '../shared/types.js';

const hash = (v: unknown) => typeof v === 'string' && /^[A-F0-9]{64}$/.test(v);
const size = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 512 * 1024 * 1024;

export function parsePoe2Catalog(input: unknown): Poe2PatchVersion[] | null {
  if (!Array.isArray(input) || !input.length || input.length > 500) return null;
  const builds = new Map<string, string>();
  const ids = new Set<string>();
  for (const v of input) {
    if (!v || typeof v.id !== 'string' || !/^v[0-9]{1,9}$/.test(v.id) || ids.has(v.id) ||
      typeof v.build !== 'string' || !/^[0-9]{1,12}$/.test(v.build) ||
      v.endpoint !== '/api/patches/poe2/version/' + v.id ||
      ![v.original, v.patched, v.bundle, v.delta].every(hash) ||
      ![v.payloadSize, v.patchedSize, v.deltaSize].every(size) ||
      v.payloadSize <= v.deltaSize || v.patched === v.original ||
      (builds.has(v.build) && builds.get(v.build) !== v.original)) return null;
    builds.set(v.build, v.original);
    ids.add(v.id);
  }
  return input;
}

export function selectPoe2Version(versions: Poe2PatchVersion[], indexHash: string) {
  const match = versions.find(v => v.original === indexHash || v.patched === indexHash);
  if (!match?.original) return null;
  const compatible = versions.filter(v => v.original === match.original && v.build === match.build);
  return {
    target: compatible[compatible.length - 1],
    patched: compatible.map(v => v.patched),
    bundles: versions.map(v => v.bundle),
  };
}
