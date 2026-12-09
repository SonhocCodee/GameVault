import { execFile } from 'node:child_process';
import {
  clampNumber,
  DEFAULT_SYSTEM_BASE_DESKTOP_WATTS,
  MAX_SYSTEM_BASE_WATTS,
  MIN_SYSTEM_BASE_WATTS,
  type DeviceFormFactor,
  type PowerConfig,
  type PowerSensorSource,
  type SystemBaseBreakdown,
  type SystemBaseDiskInfo,
  type SystemBaseDiskKind,
  type SystemBaseMotherboardTier,
} from '../../shared/power.ts';

export interface RawBaseBoardInfo {
  manufacturer?: string | null;
  product?: string | null;
}

export interface RawRamStickInfo {
  capacityBytes?: number | null;
  speedMhz?: number | null;
  smbiosMemoryType?: number | null;
  formFactor?: number | null;
  partNumber?: string | null;
}

export interface RawPhysicalDiskInfo {
  friendlyName?: string | null;
  mediaType?: number | null;
  busType?: number | null;
  sizeBytes?: number | null;
  pcieGen?: number | null;
}

export interface WmiSystemBaseProbeResult {
  baseBoard: RawBaseBoardInfo | null;
  pnpChipsetNames: string[];
  ramSticks: RawRamStickInfo[];
  disks: RawPhysicalDiskInfo[];
}

export interface SystemBaseDetectorOptions {
  wmiProbe?: () => Promise<WmiSystemBaseProbeResult | null>;
  platform?: string;
}

export interface SystemBaseDetectInput {
  deviceFormFactor?: DeviceFormFactor;
}

const PLACEHOLDER_BOARD_VALUES = new Set([
  'to be filled by o.e.m.',
  'default string',
  'system product name',
  'system manufacturer',
  'base board serial number',
  'not applicable',
  'none',
  'n/a',
  'unknown',
]);

// Chipset family patterns designed to match current and future generations (e.g., Z890/Z990, B860/B960M, X870E/X970E, H810M-K)
const CHIPSET_SUFFIX_BOUNDARY = '(?=[MI]?[-_\\s/)]|\\b)';
const DUAL_CHIPSET_OR_HEDT_REGEX = new RegExp(
  `\\b(X[6-9]\\d0E|X670|TRX\\d{2}|WRX\\d{2}|X299|X399|W[6-9]\\d0)${CHIPSET_SUFFIX_BOUNDARY}`,
  'i',
);
const HIGH_END_CHIPSET_REGEX = new RegExp(
  `\\b(Z[1-9]\\d{2}|X[3-9]\\d0)${CHIPSET_SUFFIX_BOUNDARY}`,
  'i',
);
const MID_RANGE_CHIPSET_REGEX = new RegExp(
  `\\b(B[1-9]\\d{2}E?|Q[1-9]\\d{2}|H[1-9][67]0)${CHIPSET_SUFFIX_BOUNDARY}`,
  'i',
);
const ENTRY_CHIPSET_REGEX = new RegExp(
  `\\b(H[1-9]10|A[1-9]\\d{2})${CHIPSET_SUFFIX_BOUNDARY}`,
  'i',
);

const EXTERNAL_OR_VIRTUAL_BUS_TYPES = new Set([7, 12, 13, 14, 15, 16]);
const EXTERNAL_OR_VIRTUAL_DISK_REGEX = /\b(USB|Card\s*Reader|Virtual\s*Disk|Msft\s*Virtual)\b/i;

const NVME_GEN5_MODEL_REGEX = /T700|T705|MP700|9100\s*PRO|PCIE\s*5|GEN\s*5/i;
const NVME_GEN4_MODEL_REGEX =
  /980\s*PRO|990\s*(PRO|EVO)|SN850|SN770|SN7100|KC3000|FURY\s*RENEGADE|P41\s*PLATINUM|P44\s*PRO|NM790|P5\s*PLUS|T500|KIOXIA.*(BG5|BG6|EG6|XG7|XG8)|(BG5|BG6|EG6|XG7|XG8).*KIOXIA|PM9A1|PM9C1|PC801|GEN\s*4/i;
const NVME_GEN3_MODEL_REGEX =
  /970\s*(EVO|PRO)|\b980\b(?!\s*PRO)|SN550|SN570|SN750|\bP3\b(?!\s*PLUS)|A2000|\bNV1\b|SX8200|EX920|PM981|PM991|GEN\s*3/i;

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function encodePsScript(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function cleanBoardToken(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || PLACEHOLDER_BOARD_VALUES.has(trimmed.toLowerCase())) {
    return '';
  }
  return trimmed;
}

function formatMotherboardName(baseBoard: RawBaseBoardInfo | null | undefined): string | null {
  if (!baseBoard) return null;
  const mfg = cleanBoardToken(baseBoard.manufacturer);
  const prod = cleanBoardToken(baseBoard.product);
  if (!mfg && !prod) return null;
  if (!mfg) return prod;
  if (!prod) return mfg;
  if (prod.toLowerCase().startsWith(mfg.toLowerCase())) {
    return prod;
  }
  const shortMfg = mfg
    .replace(/\b(Inc|Corp|Corporation|Co|Ltd|ASUSTeK\s+COMPUTER)\b\.?/gi, '')
    .replace(/[.,\s]+$/g, '')
    .trim();
  return shortMfg ? `${shortMfg} ${prod}` : `${mfg} ${prod}`;
}

function matchChipsetInText(
  text: string,
): { chipset: string; tier: SystemBaseMotherboardTier; watts: number } | null {
  if (!text) return null;

  const dual = text.match(DUAL_CHIPSET_OR_HEDT_REGEX);
  if (dual?.[1]) {
    return { chipset: dual[1].toUpperCase(), tier: 'dual_chipset', watts: 24 };
  }

  const high = text.match(HIGH_END_CHIPSET_REGEX);
  if (high?.[1]) {
    return { chipset: high[1].toUpperCase(), tier: 'high_end', watts: 20 };
  }

  const mid = text.match(MID_RANGE_CHIPSET_REGEX);
  if (mid?.[1]) {
    return { chipset: mid[1].toUpperCase(), tier: 'mid_range', watts: 16 };
  }

  const entry = text.match(ENTRY_CHIPSET_REGEX);
  if (entry?.[1]) {
    return { chipset: entry[1].toUpperCase(), tier: 'entry', watts: 13 };
  }

  return null;
}

/**
 * Resolves motherboard chipset tier and estimated idle/average base wattage
 * using device form factor and future-proof chipset family patterns.
 */
export function detectChipsetAndMotherboardWatts(input: {
  baseBoard: RawBaseBoardInfo | null;
  pnpChipsetNames: string[];
  deviceFormFactor: DeviceFormFactor;
}): {
  motherboardName: string | null;
  chipset: string | null;
  motherboardTier: SystemBaseMotherboardTier;
  motherboardWatts: number;
} {
  const motherboardName = formatMotherboardName(input.baseBoard);
  const pnpNames = Array.isArray(input.pnpChipsetNames) ? input.pnpChipsetNames : [];
  const productText = cleanBoardToken(input.baseBoard?.product);

  let matched: { chipset: string; tier: SystemBaseMotherboardTier; watts: number } | null = null;
  for (const name of pnpNames) {
    matched = matchChipsetInText(String(name || ''));
    if (matched) break;
  }
  if (!matched && productText) {
    matched = matchChipsetInText(productText);
  }

  if (input.deviceFormFactor === 'handheld') {
    return {
      motherboardName,
      chipset: matched?.chipset ?? null,
      motherboardTier: 'handheld',
      motherboardWatts: 3.5,
    };
  }
  if (input.deviceFormFactor === 'laptop') {
    return {
      motherboardName,
      chipset: matched?.chipset ?? null,
      motherboardTier: 'laptop',
      motherboardWatts: 4.5,
    };
  }
  if (input.deviceFormFactor === 'mini_pc') {
    return {
      motherboardName,
      chipset: matched?.chipset ?? null,
      motherboardTier: 'mini_pc',
      motherboardWatts: 6.0,
    };
  }

  if (matched) {
    return {
      motherboardName,
      chipset: matched.chipset,
      motherboardTier: matched.tier,
      motherboardWatts: matched.watts,
    };
  }

  if (input.deviceFormFactor === 'desktop') {
    return {
      motherboardName,
      chipset: null,
      motherboardTier: 'desktop_default',
      motherboardWatts: DEFAULT_SYSTEM_BASE_DESKTOP_WATTS,
    };
  }

  return {
    motherboardName,
    chipset: null,
    motherboardTier: 'unknown',
    motherboardWatts: 10.0,
  };
}

function resolveRamTypeFromSmbios(
  smbiosType: number | null | undefined,
  speedMhz: number | null | undefined,
): 'DDR5' | 'LPDDR5' | 'DDR4' | 'LPDDR4' | 'DDR3' | 'RAM' {
  switch (smbiosType) {
    case 34:
      return 'DDR5';
    case 35:
      return 'LPDDR5';
    case 26:
      return 'DDR4';
    case 29:
    case 30:
      return 'LPDDR4';
    case 24:
      return 'DDR3';
    default: {
      const spd = Number(speedMhz);
      if (Number.isFinite(spd) && spd >= 4400) return 'DDR5';
      if (Number.isFinite(spd) && spd >= 2133) return 'DDR4';
      if (Number.isFinite(spd) && spd >= 800) return 'DDR3';
      return 'RAM';
    }
  }
}

/**
 * Estimates RAM wattage from physical memory modules (type, form factor, count, capacity).
 * Guards soldered LPDDR4/LPDDR5 where SMBIOS reports individual memory chips as multiple entries.
 */
export function estimateRamPower(
  sticks: ReadonlyArray<RawRamStickInfo>,
  deviceFormFactor: DeviceFormFactor,
): {
  ramCount: number;
  ramTotalGb: number;
  ramTypeLabel: string | null;
  ramWatts: number;
} {
  const valid = (Array.isArray(sticks) ? sticks : []).filter((s) => {
    const cap = Number(s?.capacityBytes);
    return Number.isFinite(cap) && cap > 0;
  });

  if (valid.length === 0) {
    return {
      ramCount: 0,
      ramTotalGb: 0,
      ramTypeLabel: null,
      ramWatts: 0,
    };
  }

  let totalBytes = 0;
  let maxSpeedMhz = 0;
  const types: Array<ReturnType<typeof resolveRamTypeFromSmbios>> = [];
  let wattsSum = 0;
  let hasSolderedLpddr = false;
  const isMobileFormFactor =
    deviceFormFactor === 'laptop' ||
    deviceFormFactor === 'handheld' ||
    deviceFormFactor === 'mini_pc';

  for (const stick of valid) {
    const cap = Number(stick.capacityBytes);
    totalBytes += cap;
    const speed = Number(stick.speedMhz);
    if (Number.isFinite(speed) && speed > maxSpeedMhz && speed <= 20000) {
      maxSpeedMhz = Math.round(speed);
    }

    const memType = resolveRamTypeFromSmbios(stick.smbiosMemoryType, stick.speedMhz);
    types.push(memType);

    if (memType === 'LPDDR5' || memType === 'LPDDR4') {
      hasSolderedLpddr = true;
    }

    const isSodimm = stick.formFactor === 12 || (stick.formFactor !== 8 && isMobileFormFactor);
    if (isSodimm) {
      wattsSum += memType === 'DDR5' ? 1.8 : memType === 'DDR3' ? 2.0 : 1.5;
    } else {
      wattsSum += memType === 'DDR5' ? 3.0 : memType === 'DDR3' ? 3.5 : 2.5;
    }
  }

  const totalGb = totalBytes / (1024 * 1024 * 1024);
  const primaryType = types.find((t) => t !== 'RAM') ?? 'RAM';
  const ramTypeLabel =
    primaryType !== 'RAM' && maxSpeedMhz > 0
      ? `${primaryType}-${maxSpeedMhz}`
      : primaryType !== 'RAM'
        ? primaryType
        : maxSpeedMhz > 0
          ? `${maxSpeedMhz} MHz`
          : null;

  const finalWatts = hasSolderedLpddr
    ? round1(clampNumber(totalGb * 0.12, 1.5, 6.0, 2.0))
    : round1(wattsSum);

  return {
    ramCount: valid.length,
    ramTotalGb: Math.round(totalGb),
    ramTypeLabel,
    ramWatts: finalWatts,
  };
}

function classifySingleDisk(
  disk: RawPhysicalDiskInfo,
  deviceFormFactor: DeviceFormFactor,
): SystemBaseDiskInfo | null {
  const name = (disk.friendlyName || '').trim() || 'Disk';
  const busType = typeof disk.busType === 'number' && Number.isFinite(disk.busType) ? disk.busType : null;
  const mediaType =
    typeof disk.mediaType === 'number' && Number.isFinite(disk.mediaType) ? disk.mediaType : null;

  if (busType !== null && EXTERNAL_OR_VIRTUAL_BUS_TYPES.has(busType)) {
    return null;
  }
  if (EXTERNAL_OR_VIRTUAL_DISK_REGEX.test(name)) {
    return null;
  }

  const rawGen =
    typeof disk.pcieGen === 'number' && Number.isFinite(disk.pcieGen) && disk.pcieGen > 0
      ? Math.round(disk.pcieGen)
      : null;

  const isNvme = busType === 17 || /\bnvme\b/i.test(name);
  if (isNvme) {
    let kind: SystemBaseDiskKind = 'nvme';
    let pcieGen: number | null = rawGen;
    let watts = 2.5;

    if (rawGen !== null) {
      if (rawGen >= 5) {
        kind = 'nvme_gen5';
        watts = 5.0;
      } else if (rawGen === 4) {
        kind = 'nvme_gen4';
        watts = 3.0;
      } else {
        kind = 'nvme_gen3';
        watts = 2.0;
      }
    } else if (NVME_GEN5_MODEL_REGEX.test(name)) {
      kind = 'nvme_gen5';
      pcieGen = 5;
      watts = 5.0;
    } else if (NVME_GEN4_MODEL_REGEX.test(name)) {
      kind = 'nvme_gen4';
      pcieGen = 4;
      watts = 3.0;
    } else if (NVME_GEN3_MODEL_REGEX.test(name)) {
      kind = 'nvme_gen3';
      pcieGen = 3;
      watts = 2.0;
    }

    return { name, kind, pcieGen, watts };
  }

  if (mediaType === 3 || /\bhdd\b/i.test(name)) {
    const isMobile =
      deviceFormFactor === 'laptop' ||
      deviceFormFactor === 'handheld' ||
      deviceFormFactor === 'mini_pc';
    return {
      name,
      kind: isMobile ? 'hdd_25' : 'hdd_35',
      pcieGen: null,
      watts: isMobile ? 2.5 : 6.5,
    };
  }

  if (mediaType === 4 || /\bssd\b/i.test(name)) {
    return {
      name,
      kind: 'sata_ssd',
      pcieGen: null,
      watts: 1.5,
    };
  }

  return {
    name,
    kind: 'ssd',
    pcieGen: null,
    watts: 2.0,
  };
}

function formatDiskBucketLabel(kind: SystemBaseDiskKind): string {
  switch (kind) {
    case 'nvme_gen5':
      return 'NVMe Gen5';
    case 'nvme_gen4':
      return 'NVMe Gen4';
    case 'nvme_gen3':
      return 'NVMe Gen3';
    case 'nvme':
      return 'NVMe';
    case 'hdd_35':
    case 'hdd_25':
      return 'HDD';
    case 'sata_ssd':
    case 'ssd':
      return 'SSD';
  }
}

/**
 * Estimates internal storage drive wattage (NVMe Gen3/4/5, SATA SSD, HDD) while excluding external USB/virtual disks.
 */
export function estimateDisksPower(
  rawDisks: ReadonlyArray<RawPhysicalDiskInfo>,
  deviceFormFactor: DeviceFormFactor,
): {
  diskCount: number;
  diskSummary: string | null;
  diskWatts: number;
  disks: SystemBaseDiskInfo[];
} {
  const classified: SystemBaseDiskInfo[] = [];
  for (const d of Array.isArray(rawDisks) ? rawDisks : []) {
    const item = classifySingleDisk(d, deviceFormFactor);
    if (item) classified.push(item);
  }

  if (classified.length === 0) {
    return {
      diskCount: 0,
      diskSummary: null,
      diskWatts: 0,
      disks: [],
    };
  }

  const grouped = new Map<string, number>();
  let wattsSum = 0;
  for (const d of classified) {
    wattsSum += d.watts;
    const label = formatDiskBucketLabel(d.kind);
    grouped.set(label, (grouped.get(label) ?? 0) + 1);
  }

  const diskSummary = Array.from(grouped.entries())
    .map(([label, count]) => `${count}×${label}`)
    .join(' + ');

  return {
    diskCount: classified.length,
    diskSummary,
    diskWatts: round1(wattsSum),
    disks: classified,
  };
}

/**
 * Combines Motherboard + RAM + Disk hardware probes into a deterministic System Base power breakdown.
 */
export function estimateSystemBaseHardware(
  probe: WmiSystemBaseProbeResult | null,
  deviceFormFactor: DeviceFormFactor,
): SystemBaseBreakdown {
  const mobo = detectChipsetAndMotherboardWatts({
    baseBoard: probe?.baseBoard ?? null,
    pnpChipsetNames: probe?.pnpChipsetNames ?? [],
    deviceFormFactor,
  });
  const ram = estimateRamPower(probe?.ramSticks ?? [], deviceFormFactor);
  const storage = estimateDisksPower(probe?.disks ?? [], deviceFormFactor);

  return {
    motherboardName: mobo.motherboardName,
    chipset: mobo.chipset,
    motherboardTier: mobo.motherboardTier,
    motherboardWatts: mobo.motherboardWatts,
    ramCount: ram.ramCount,
    ramTotalGb: ram.ramTotalGb,
    ramTypeLabel: ram.ramTypeLabel,
    ramWatts: ram.ramWatts,
    diskCount: storage.diskCount,
    diskSummary: storage.diskSummary,
    diskWatts: storage.diskWatts,
    disks: storage.disks,
    estimatedTotalWatts: round1(mobo.motherboardWatts + ram.ramWatts + storage.diskWatts),
  };
}

/**
 * Resolves effective System Base (Mainboard + RAM + SSD/HDD) wattage and sensor source
 * from PowerConfig and hardware breakdown.
 */
export function resolveSystemBasePower(
  powerConfig: PowerConfig,
  breakdown: SystemBaseBreakdown | null,
): { watts: number; source: PowerSensorSource; detail: SystemBaseBreakdown | null } {
  if (!powerConfig.systemBaseEnabled) {
    return { watts: 0, source: 'unavailable', detail: breakdown };
  }

  if (powerConfig.systemBaseWattsOverride !== null && powerConfig.systemBaseWattsOverride !== undefined) {
    const clamped = clampNumber(
      powerConfig.systemBaseWattsOverride,
      MIN_SYSTEM_BASE_WATTS,
      MAX_SYSTEM_BASE_WATTS,
      DEFAULT_SYSTEM_BASE_DESKTOP_WATTS,
    );
    const watts = round1(clamped);
    return {
      watts,
      source: watts > 0 ? 'manual' : 'unavailable',
      detail: breakdown,
    };
  }

  if (!breakdown) {
    return { watts: 0, source: 'unavailable', detail: null };
  }

  const watts = round1(Math.max(0, breakdown.estimatedTotalWatts));
  return {
    watts,
    source: watts > 0 ? 'estimated' : 'unavailable',
    detail: breakdown,
  };
}

async function defaultWmiSystemBaseProbe(): Promise<WmiSystemBaseProbeResult | null> {
  if (process.platform !== 'win32') return null;

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$mb = Get-CimInstance Win32_BaseBoard | Select-Object -First 1 Manufacturer, Product
$chipsets = @(Get-PnpDevice -Status OK | Where-Object { $_.InstanceId -like 'PCI\\*' -and $_.FriendlyName -match 'Chipset|LPC|eSPI|SMBus' } | ForEach-Object { "$($_.FriendlyName)" })
$ram = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
  [ordered]@{
    capacityBytes = [double]$_.Capacity
    speedMhz = if ($_.Speed -ne $null) { [int]$_.Speed } else { $null }
    smbiosMemoryType = if ($_.SMBIOSMemoryType -ne $null) { [int]$_.SMBIOSMemoryType } else { $null }
    formFactor = if ($_.FormFactor -ne $null) { [int]$_.FormFactor } else { $null }
    partNumber = "$($_.PartNumber)".Trim()
  }
})
$genByDiskName = @{}
Get-PnpDevice -Class DiskDrive -Status OK | ForEach-Object {
  $fn = "$($_.FriendlyName)".Trim()
  if ($fn) {
    $parentId = (Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName 'DEVPKEY_Device_Parent').Data
    if ($parentId) {
      $spd = (Get-PnpDeviceProperty -InstanceId $parentId -KeyName 'DEVPKEY_PciDevice_CurrentLinkSpeed').Data
      if ($spd -ne $null) {
        $genByDiskName[$fn.ToLowerInvariant()] = [int]$spd
      }
    }
  }
}
$disks = @(Get-CimInstance -Namespace root\\Microsoft\\Windows\\Storage -ClassName MSFT_PhysicalDisk | ForEach-Object {
  $fn = "$($_.FriendlyName)".Trim()
  $gen = if ($fn -and $genByDiskName.ContainsKey($fn.ToLowerInvariant())) { $genByDiskName[$fn.ToLowerInvariant()] } else { $null }
  [ordered]@{
    friendlyName = $fn
    mediaType = if ($_.MediaType -ne $null) { [int]$_.MediaType } else { $null }
    busType = if ($_.BusType -ne $null) { [int]$_.BusType } else { $null }
    sizeBytes = if ($_.Size -ne $null) { [double]$_.Size } else { $null }
    pcieGen = $gen
  }
})
if ($disks.Count -eq 0) {
  $disks = @(Get-CimInstance Win32_DiskDrive | ForEach-Object {
    $fn = "$($_.Model)".Trim()
    $iface = "$($_.InterfaceType)".ToUpperInvariant()
    $bus = if ($iface -eq 'USB') { 7 } elseif ($fn -match 'NVME') { 17 } else { 11 }
    $gen = if ($fn -and $genByDiskName.ContainsKey($fn.ToLowerInvariant())) { $genByDiskName[$fn.ToLowerInvariant()] } else { $null }
    [ordered]@{
      friendlyName = $fn
      mediaType = if ($fn -match 'SSD|NVME') { 4 } else { $null }
      busType = $bus
      sizeBytes = if ($_.Size -ne $null) { [double]$_.Size } else { $null }
      pcieGen = $gen
    }
  })
}
[pscustomobject]@{
  baseBoard = if ($mb) { [ordered]@{ manufacturer = "$($mb.Manufacturer)".Trim(); product = "$($mb.Product)".Trim() } } else { $null }
  pnpChipsetNames = @($chipsets)
  ramSticks = @($ram)
  disks = @($disks)
} | ConvertTo-Json -Depth 4 -Compress
`.trim();

  const encoded = encodePsScript(psScript);
  return new Promise<WmiSystemBaseProbeResult | null>((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        try {
          if (err && !stdout) {
            resolve(null);
            return;
          }
          const raw = JSON.parse(String(stdout || '').trim() || '{}');
          const pnpChipsetNames = Array.isArray(raw?.pnpChipsetNames)
            ? raw.pnpChipsetNames.map((s: unknown) => String(s || ''))
            : raw?.pnpChipsetNames
              ? [String(raw.pnpChipsetNames)]
              : [];
          const ramSticks = Array.isArray(raw?.ramSticks)
            ? raw.ramSticks
            : raw?.ramSticks && typeof raw.ramSticks === 'object'
              ? [raw.ramSticks]
              : [];
          const disks = Array.isArray(raw?.disks)
            ? raw.disks
            : raw?.disks && typeof raw.disks === 'object'
              ? [raw.disks]
              : [];
          resolve({
            baseBoard: raw?.baseBoard && typeof raw.baseBoard === 'object' ? raw.baseBoard : null,
            pnpChipsetNames,
            ramSticks,
            disks,
          });
        } catch {
          resolve(null);
        }
      },
    );
    child.stderr?.resume();
  });
}

export class SystemBaseDetector {
  private readonly platform: string;
  private readonly wmiProbeFn: () => Promise<WmiSystemBaseProbeResult | null>;
  private probePromise: Promise<WmiSystemBaseProbeResult | null> | null = null;

  constructor(options: SystemBaseDetectorOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.wmiProbeFn = options.wmiProbe ?? defaultWmiSystemBaseProbe;
  }

  private getProbeData(): Promise<WmiSystemBaseProbeResult | null> {
    if (this.platform !== 'win32') {
      return Promise.resolve(null);
    }
    if (!this.probePromise) {
      this.probePromise = Promise.resolve()
        .then(() => this.wmiProbeFn())
        .catch(() => null);
    }
    return this.probePromise;
  }

  public async detect(input: SystemBaseDetectInput = {}): Promise<SystemBaseBreakdown | null> {
    const probe = await this.getProbeData();
    if (!probe) return null;
    return estimateSystemBaseHardware(probe, input.deviceFormFactor ?? 'unknown');
  }
}
