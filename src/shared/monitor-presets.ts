import { sanitizeMonitorKey } from './power.ts';

export interface MonitorPreset {
  monitorKeys?: readonly string[];
  namePattern?: RegExp;
  ratedWatts: number;
  label: string;
}

export const MONITOR_PRESETS: readonly MonitorPreset[] = [
  // Popular Dell / Alienware
  { monitorKeys: ['DELA1B2', 'DEL41C6', 'DELA1D1'], namePattern: /DELL\s*U2723QE|U2720Q|U2724D/i, ratedWatts: 28, label: 'Dell UltraSharp 27" IPS' },
  { namePattern: /DELL\s*U3223QE|U3224KB/i, ratedWatts: 40, label: 'Dell UltraSharp 32" 4K' },
  { namePattern: /DELL\s*S2721DGF|G2724D|AW2723DF|AW2724DM/i, ratedWatts: 34, label: 'Dell / Alienware 27" 1440p High-Hz' },
  { namePattern: /AW3423DW|AW3423DWF/i, ratedWatts: 52, label: 'Alienware 34" QD-OLED' },
  { namePattern: /AW2523HF|AW2524HF/i, ratedWatts: 26, label: 'Alienware 25" 360Hz+' },

  // LG UltraGear / UltraFine
  { namePattern: /LG.*27GP850|27GR75Q|27GS75Q|27GL850|27GN800/i, ratedWatts: 33, label: 'LG UltraGear 27" 1440p' },
  { namePattern: /LG.*27GR95QE|27GS95QE/i, ratedWatts: 42, label: 'LG UltraGear 27" OLED' },
  { namePattern: /LG.*24GN650|24GN600|24MR400/i, ratedWatts: 21, label: 'LG 24" 1080p' },
  { namePattern: /LG.*32GP850|32GR93U|32GS95UE/i, ratedWatts: 45, label: 'LG UltraGear 32"' },
  { namePattern: /LG.*34GP83A|34GN850|34WP65C/i, ratedWatts: 46, label: 'LG 34" Ultrawide' },
  { namePattern: /LG.*C2|C3|C4\s*42/i, ratedWatts: 75, label: 'LG 42" OLED TV/Monitor' },

  // ASUS ROG / TUF / ProArt
  { namePattern: /ROG.*PG27AQDM|PG27AQDP|XG27AQDMG/i, ratedWatts: 42, label: 'ASUS ROG 27" OLED' },
  { namePattern: /ROG.*PG279QM|XG27ACS|VG27AQ|VG27AQL/i, ratedWatts: 32, label: 'ASUS 27" 1440p Gaming' },
  { namePattern: /TUF.*VG249Q|VG24V|VG259Q/i, ratedWatts: 22, label: 'ASUS TUF 24-25" 1080p' },
  { namePattern: /ROG.*PG32UCDM|PG32UCDP|VG32VQ/i, ratedWatts: 48, label: 'ASUS 32" Gaming' },

  // Samsung Odyssey
  { namePattern: /ODYSSEY\s*G5|LS27AG50|LC27G5/i, ratedWatts: 30, label: 'Samsung Odyssey G5 27"' },
  { namePattern: /ODYSSEY\s*G7|LC27G7|LS28BG70|LS32BG70/i, ratedWatts: 42, label: 'Samsung Odyssey G7' },
  { namePattern: /ODYSSEY\s*OLED\s*G8|LS34BG85|LS32DG80/i, ratedWatts: 50, label: 'Samsung Odyssey OLED G8' },
  { namePattern: /ODYSSEY\s*G9|OLED\s*G9|LC49G9|LS49CG9/i, ratedWatts: 72, label: 'Samsung Odyssey G9 49"' },
  { namePattern: /ODYSSEY\s*G3|LS24AG3|LS27AG3/i, ratedWatts: 22, label: 'Samsung Odyssey G3' },

  // MSI / Gigabyte / AOC / BenQ / Acer / ViewSonic / Xiaomi
  { namePattern: /MSI.*MAG274QRF|G274QPF|MAG\s*274UPF|MPG\s*271QRX/i, ratedWatts: 34, label: 'MSI 27" Gaming' },
  { namePattern: /MSI.*G241|G244F|G255F/i, ratedWatts: 21, label: 'MSI 24-25" 1080p' },
  { namePattern: /GIGABYTE.*M27Q|G27Q|M27U|FO27Q3/i, ratedWatts: 33, label: 'Gigabyte 27" Gaming' },
  { namePattern: /GIGABYTE.*M32U|G32QC|FO32U2/i, ratedWatts: 46, label: 'Gigabyte 32"' },
  { namePattern: /AOC.*24G2|24G4|C24G1/i, ratedWatts: 21, label: 'AOC 24" 1080p Gaming' },
  { namePattern: /AOC.*Q27G3XMN|Q27G2|AG276QZD/i, ratedWatts: 36, label: 'AOC 27" 1440p' },
  { namePattern: /ZOWIE.*XL2546|XL2566|XL2411/i, ratedWatts: 26, label: 'BenQ ZOWIE Esports' },
  { namePattern: /BENQ.*EW2780|EX2710|PD2705/i, ratedWatts: 28, label: 'BenQ 27"' },
  { namePattern: /PREDATOR\s*XB27|NITRO\s*XV27|VG27/i, ratedWatts: 31, label: 'Acer 27" Gaming' },
  { namePattern: /NITRO\s*VG240|XF243Y/i, ratedWatts: 21, label: 'Acer 24" 1080p' },
  { namePattern: /VIEWSONIC.*VX27|XG27/i, ratedWatts: 30, label: 'ViewSonic 27"' },
  { namePattern: /VIEWSONIC.*VX24|XG24/i, ratedWatts: 20, label: 'ViewSonic 24"' },
  { monitorKeys: ['XMI27A1'], namePattern: /XIAOMI.*G27|A27|REDMI.*G27/i, ratedWatts: 28, label: 'Xiaomi 27"' },
  { namePattern: /XIAOMI.*34|G34WQI/i, ratedWatts: 44, label: 'Xiaomi 34" Ultrawide' },

  // Common Laptop Internal eDP Panels
  { monitorKeys: ['BOE0975', 'BOE0A32', 'AUO80ED', 'LGD06A1', 'SDC4161', 'CMN1521'], namePattern: /Integrated\s*Monitor|Internal\s*Display|eDP|Laptop\s*Display/i, ratedWatts: 7, label: 'Laptop Internal Display' },
];

export function lookupMonitorPreset(
  monitorKey: string,
  friendlyName?: string | null,
): { ratedWatts: number; label: string } | null {
  const normalizedKey = sanitizeMonitorKey(monitorKey);
  const cleanName = typeof friendlyName === 'string' ? friendlyName.trim() : '';

  if (normalizedKey) {
    for (const preset of MONITOR_PRESETS) {
      if (preset.monitorKeys && preset.monitorKeys.includes(normalizedKey)) {
        return { ratedWatts: preset.ratedWatts, label: preset.label };
      }
    }
  }

  if (cleanName) {
    for (const preset of MONITOR_PRESETS) {
      if (preset.namePattern && preset.namePattern.test(cleanName)) {
        return { ratedWatts: preset.ratedWatts, label: preset.label };
      }
    }
  }

  return null;
}
