export interface CpuTdpPreset {
  pattern: RegExp;
  tdpWatts: number;
  isMobile: boolean;
}

export const CPU_TDP_PRESETS: readonly CpuTdpPreset[] = [
  // Intel Mobile HX / H / P / U (checked before desktop non-K rules)
  { pattern: /\b(i[579]-\d{4,5}HX|Core\s*Ultra\s*[79]\s*\d{3}HX)\b/i, tdpWatts: 55, isMobile: true },
  { pattern: /\b(i[579]-\d{4,5}H[K]?|Core\s*Ultra\s*[579]\s*\d{3}H)\b/i, tdpWatts: 45, isMobile: true },
  { pattern: /\bi[3579]-\d{4,5}P\b/i, tdpWatts: 28, isMobile: true },
  { pattern: /\b(i[3579]-\d{4,5}U|Core\s*Ultra\s*[57]\s*\d{3}[UV])\b/i, tdpWatts: 15, isMobile: true },

  // Intel Desktop K / KF / KS / Ultra K & non-K
  { pattern: /\b(i9-14900K[FS]?|i9-13900K[FS]?|i9-12900K[FS]?|Core\s*Ultra\s*9\s*285K)\b/i, tdpWatts: 125, isMobile: false },
  { pattern: /\b(i7-14700K[F]?|i7-13700K[F]?|i7-12700K[F]?|Core\s*Ultra\s*7\s*265K[F]?)\b/i, tdpWatts: 125, isMobile: false },
  { pattern: /\b(i5-14600K[F]?|i5-13600K[F]?|i5-12600K[F]?|Core\s*Ultra\s*5\s*245K[F]?)\b/i, tdpWatts: 125, isMobile: false },
  { pattern: /\bi[3579]-\d{4,5}K[FS]?\b/i, tdpWatts: 125, isMobile: false },
  { pattern: /\b(i9-14900[F]?|i9-13900[F]?|i9-12900[F]?|i7-14700[F]?|i7-13700[F]?|i7-12700[F]?|Core\s*Ultra\s*7\s*265[F]?)\b/i, tdpWatts: 65, isMobile: false },
  { pattern: /\b(i5-14400[F]?|i5-13400[F]?|i5-12400[F]?|i5-11400[F]?|i5-10400[F]?|i3-14100[F]?|i3-13100[F]?|i3-12100[F]?)\b/i, tdpWatts: 65, isMobile: false },

  // AMD Ryzen Mobile HX / HS / H / U / AI (checked before desktop rules)
  { pattern: /\bRyzen\s*[79]\s*\d{4}HX\b/i, tdpWatts: 55, isMobile: true },
  { pattern: /\b(Ryzen\s*[579]\s*\d{4}H[S]?|Ryzen\s*AI\s*[79]\s*HX)\b/i, tdpWatts: 45, isMobile: true },
  { pattern: /\b(Ryzen\s*[357]\s*\d{4}U|Ryzen\s*AI\s*[57]\s*\d{3})\b/i, tdpWatts: 28, isMobile: true },

  // AMD Ryzen Threadripper
  { pattern: /Threadripper/i, tdpWatts: 280, isMobile: false },

  // AMD Ryzen 9000 / 7000 / 5000 / 3000 Desktop
  { pattern: /\b(Ryzen\s*9\s*9950X|Ryzen\s*9\s*7950X|Ryzen\s*9\s*7900X|Ryzen\s*9\s*5950X|Ryzen\s*9\s*5900X)\b/i, tdpWatts: 170, isMobile: false },
  { pattern: /\b(Ryzen\s*9\s*9900X|Ryzen\s*9\s*7950X3D|Ryzen\s*9\s*7900X3D|Ryzen\s*7\s*9800X3D|Ryzen\s*7\s*7800X3D|Ryzen\s*7\s*5800X3D)\b/i, tdpWatts: 120, isMobile: false },
  { pattern: /\bRyzen\s*[57]\s*\d{4}X3D\b/i, tdpWatts: 120, isMobile: false },
  { pattern: /\b(Ryzen\s*7\s*7700X|Ryzen\s*5\s*7600X|Ryzen\s*7\s*5800X|Ryzen\s*7\s*3700X|Ryzen\s*7\s*3800X)\b/i, tdpWatts: 105, isMobile: false },
  { pattern: /\b(Ryzen\s*7\s*9700X|Ryzen\s*7\s*7700|Ryzen\s*5\s*9600X|Ryzen\s*5\s*7600|Ryzen\s*5\s*7500F|Ryzen\s*5\s*5600|Ryzen\s*5\s*3600)\b/i, tdpWatts: 65, isMobile: false },
  { pattern: /\bRyzen\s*[3579]\s*\d{4}G[E]?\b/i, tdpWatts: 65, isMobile: false },
];

export function lookupCpuTdp(cpuName: string | null | undefined): {
  tdpWatts: number;
  isMobile: boolean;
  matched: boolean;
} {
  const clean = typeof cpuName === 'string' ? cpuName.trim() : '';
  if (clean) {
    for (const preset of CPU_TDP_PRESETS) {
      if (preset.pattern.test(clean)) {
        return {
          tdpWatts: preset.tdpWatts,
          isMobile: preset.isMobile,
          matched: true,
        };
      }
    }
    // Generic mobile suffix heuristic when exact model isn't listed
    if (/\b\d{4,5}(HX|H|HK|HS|P|U|Y|G7|G4)\b/i.test(clean) || /\bMobile\b/i.test(clean)) {
      const isU = /\b\d{4,5}U\b/i.test(clean);
      return {
        tdpWatts: isU ? 20 : 28,
        isMobile: true,
        matched: false,
      };
    }
  }
  return {
    tdpWatts: 65,
    isMobile: false,
    matched: false,
  };
}
