export interface PowerHardwareInventory {
  cpus: string[];
  gpus: Array<{ name: string; pciId: string | null }>;
}

interface ManufacturerPowerSpec {
  source: string;
  metrics: Array<{ kind: 'typicalBoard' | 'board' | 'base' | 'turbo' | 'tdp'; watts: number }>;
}

interface GpuPowerProfile {
  pciId: string;
  name: string;
  sku?: string;
  manufacturer: ManufacturerPowerSpec;
  benchmark?: { watts: number; workload: string; source: string };
}

export const GPU_POWER_PROFILES: readonly GpuPowerProfile[] = [
  {
    // AMD reference subsystem 1002:0E37 reported at https://www.gpumagick.com/scores/3507542
    pciId: 'PCI\\VEN_1002&DEV_747E&SUBSYS_0E371002',
    name: 'AMD Radeon RX 7800 XT (Reference)',
    manufacturer: {
      source: 'https://www.amd.com/en/products/graphics/desktops/radeon/7000-series/amd-radeon-rx-7800-xt.html',
      metrics: [{ kind: 'typicalBoard', watts: 263 }],
    },
  },
  {
    // The board SKU and Windows subsystem were reported at https://gitlab.com/CalcProgrammer1/OpenRGB/-/issues/4195
    pciId: 'PCI\\VEN_1002&DEV_747E&SUBSYS_24131458',
    name: 'Gigabyte Radeon RX 7800 XT GAMING OC 16G',
    sku: 'GV-R78XTGAMING OC-16GD',
    manufacturer: {
      source: 'https://www.gigabyte.com/Graphics-Card/GV-R78XTGAMING-OC-16GD/sp',
      metrics: [],
    },
    benchmark: {
      watts: 283,
      workload: 'Red Dead Redemption 2 · 1440p',
      source: 'https://www.gpureport.cz/recenze/439/gigabyte-rx-7800-xt-gaming-oc-16g-testy-spotreba.aspx?article=439&page=5',
    },
  },
  {
    // NITRO+ D475 is distinct from the Sapphire reference-design subsystem 475D.
    // https://www.gpumagick.com/scores/3518761
    pciId: 'PCI\\VEN_1002&DEV_747E&SUBSYS_D4751DA2',
    name: 'SAPPHIRE NITRO+ Radeon RX 7800 XT 16G',
    sku: '11330-01-20G',
    manufacturer: {
      source: 'https://www.sapphiretech.com/en/consumer/nitro-radeon-rx-7800-xt-16g-gddr6',
      metrics: [{ kind: 'board', watts: 288 }],
    },
  },
];

const INTEL_12TH_GEN_SPECS = 'https://cdrdv2-public.intel.com/754040/CPM-21-02_12thGen_QuickRefGuide_P2_v2.pdf#page=2';

const CPU_POWER_PROFILES: Record<string, ManufacturerPowerSpec> = {
  'I3-12100': { source: INTEL_12TH_GEN_SPECS, metrics: [{ kind: 'base', watts: 60 }, { kind: 'turbo', watts: 89 }] },
  'I3-12100F': { source: INTEL_12TH_GEN_SPECS, metrics: [{ kind: 'base', watts: 58 }, { kind: 'turbo', watts: 89 }] },
  'I5-12400': { source: INTEL_12TH_GEN_SPECS, metrics: [{ kind: 'base', watts: 65 }, { kind: 'turbo', watts: 117 }] },
  'I5-12400F': { source: INTEL_12TH_GEN_SPECS, metrics: [{ kind: 'base', watts: 65 }, { kind: 'turbo', watts: 117 }] },
  'I5-14400': {
    source: 'https://www.intel.com/content/www/us/en/products/sku/236788/intel-core-i5-processor-14400-20m-cache-up-to-4-70-ghz/specifications.html',
    metrics: [{ kind: 'base', watts: 65 }, { kind: 'turbo', watts: 148 }],
  },
  'I5-14600K': {
    source: 'https://www.intel.com/content/www/us/en/products/sku/236799/intel-core-i5-processor-14600k-24m-cache-up-to-5-30-ghz/specifications.html',
    metrics: [{ kind: 'base', watts: 125 }, { kind: 'turbo', watts: 181 }],
  },
  '7800X3D': {
    source: 'https://www.amd.com/en/products/processors/desktops/ryzen/7000-series/amd-ryzen-7-7800x3d.html',
    metrics: [{ kind: 'tdp', watts: 120 }],
  },
};

export function normalizeGpuPciId(value: string | null | undefined): string | null {
  // Keep hardware identifiers only. The device-instance suffix is specific to a machine.
  return value?.trim().toUpperCase()
    .match(/^PCI\\VEN_[\dA-F]{4}&DEV_[\dA-F]{4}(?:&SUBSYS_[\dA-F]{8})?(?=&|\\|$)/)?.[0] ?? null;
}

export function lookupGpuPowerProfile(pciId: string | null | undefined): GpuPowerProfile | undefined {
  const key = normalizeGpuPciId(pciId);
  return GPU_POWER_PROFILES.find((profile) => profile.pciId === key);
}

export function lookupCpuPowerSpec(name: string): ManufacturerPowerSpec | undefined {
  const normalized = name.trim().toUpperCase().replace(/\((?:R|TM)\)/g, '');
  const model = normalized.match(/\bINTEL\s+CORE\s+(I[3579]-\d{4,5}[A-Z]{0,3})\b/)?.[1]
    ?? normalized.match(/\bAMD\s+RYZEN\s+[3579]\s+(\d{4,5}[A-Z0-9]{0,4})\b/)?.[1];
  return model ? CPU_POWER_PROFILES[model] : undefined;
}
