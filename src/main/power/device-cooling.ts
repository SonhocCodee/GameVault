import { execFile } from 'node:child_process';
import os from 'node:os';
import {
  clampNumber,
  DEFAULT_FAN_LED_WATTS,
  MAX_FAN_LED_WATTS,
  MIN_FAN_LED_WATTS,
  type DeviceFormFactor,
  type PowerConfig,
  type PowerSensorSource,
} from '../../shared/power.ts';
import { lookupCpuTdp } from '../../shared/cpu-tdp-presets.ts';
import {
  getCachedLhmSensors,
  readHwinfoSensors,
  readWin32SystemPowerStatus,
  SENSOR_TYPE_FAN,
} from './cpu-power.ts';

export interface CoolingDeviceSignals {
  platform: string;
  chassisTypes: number[];
  pcSystemType: number | null;
  hasBattery: boolean;
  hasUpsOnlyBattery?: boolean;
  hasInternalDisplay: boolean;
  isMobileCpu: boolean;
  hwinfoNonGpuFanCount: number | null;
  hwinfoNonGpuActiveFanCount: number | null;
  lhmNonGpuFanCount: number | null;
  lhmNonGpuActiveFanCount: number | null;
}

export interface CoolingDetectionResult {
  deviceFormFactor: DeviceFormFactor;
  hasDiscreteFans: boolean;
  reason: string;
  detectedAt: string;
}

export interface WmiBatteryInfo {
  name?: string | null;
  caption?: string | null;
  description?: string | null;
  Name?: string | null;
  Caption?: string | null;
  Description?: string | null;
}

export interface WmiCoolingProbeResult {
  chassisTypes: number[];
  pcSystemType: number | null;
  batteries?: WmiBatteryInfo[];
  hasUpsOnlyBattery?: boolean;
}

export interface DeviceCoolingDetectorOptions {
  wmiProbe?: () => Promise<WmiCoolingProbeResult | null>;
  platform?: string;
  readSystemPowerStatus?: () => { onBattery: boolean; hasBattery: boolean };
  readHwinfoFanStats?: () => { count: number | null; activeCount: number | null };
  readLhmFanStats?: () => { count: number | null; activeCount: number | null };
}

export interface DeviceCoolingDetectInput {
  cpuName?: string | null;
  hasInternalDisplay?: boolean;
}

const HANDHELD_CHASSIS_TYPES = new Set<number>([11]);
const MOBILE_CHASSIS_TYPES = new Set<number>([8, 9, 10, 12, 14, 30, 31, 32]);
const COMPACT_MINI_AIO_CHASSIS_TYPES = new Set<number>([13, 15, 24, 35, 36]);
const DESKTOP_CHASSIS_TYPES = new Set<number>([3, 4, 5, 6, 7, 17, 23]);

function encodePsScript(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export function isUpsBatteryEntry(row: WmiBatteryInfo | null | undefined): boolean {
  if (!row || typeof row !== 'object') return false;
  const text = `${row.name ?? row.Name ?? ''} ${row.caption ?? row.Caption ?? ''} ${row.description ?? row.Description ?? ''}`;
  return /\bups\b/i.test(text);
}

/**
 * Pure fail-safe classifier distinguishing discrete-fan desktops from laptops,
 * handhelds, mini-PCs/AIOs, and unknown chassis.
 */
export function classifyDeviceCooling(signals: CoolingDeviceSignals): CoolingDetectionResult {
  const detectedAt = new Date().toISOString();

  if (signals.platform !== 'win32') {
    return {
      deviceFormFactor: 'unknown',
      hasDiscreteFans: false,
      reason: 'non_windows',
      detectedAt,
    };
  }

  const chassis = Array.isArray(signals.chassisTypes)
    ? signals.chassisTypes.filter((n) => typeof n === 'number' && Number.isFinite(n))
    : [];

  if (chassis.some((c) => HANDHELD_CHASSIS_TYPES.has(c))) {
    return {
      deviceFormFactor: 'handheld',
      hasDiscreteFans: false,
      reason: 'handheld_chassis',
      detectedAt,
    };
  }

  if (chassis.some((c) => MOBILE_CHASSIS_TYPES.has(c))) {
    return {
      deviceFormFactor: 'laptop',
      hasDiscreteFans: false,
      reason: 'mobile_chassis',
      detectedAt,
    };
  }

  if (signals.pcSystemType === 2) {
    return {
      deviceFormFactor: 'laptop',
      hasDiscreteFans: false,
      reason: 'pc_system_type_mobile',
      detectedAt,
    };
  }

  if (signals.hasInternalDisplay === true) {
    return {
      deviceFormFactor: 'laptop',
      hasDiscreteFans: false,
      reason: 'internal_display',
      detectedAt,
    };
  }

  if (chassis.some((c) => COMPACT_MINI_AIO_CHASSIS_TYPES.has(c))) {
    return {
      deviceFormFactor: 'mini_pc',
      hasDiscreteFans: false,
      reason: 'mini_pc_or_aio_chassis',
      detectedAt,
    };
  }

  if (signals.isMobileCpu === true) {
    return {
      deviceFormFactor: 'laptop',
      hasDiscreteFans: false,
      reason: 'mobile_cpu',
      detectedAt,
    };
  }

  const hasDesktopChassis = chassis.some((c) => DESKTOP_CHASSIS_TYPES.has(c));

  if (signals.hasBattery === true) {
    if (!(hasDesktopChassis && signals.hasUpsOnlyBattery === true)) {
      return {
        deviceFormFactor: 'laptop',
        hasDiscreteFans: false,
        reason: 'battery_present',
        detectedAt,
      };
    }
  }

  if (!hasDesktopChassis) {
    return {
      deviceFormFactor: 'unknown',
      hasDiscreteFans: false,
      reason: 'unknown_chassis',
      detectedAt,
    };
  }

  const anyActiveNonGpuFan =
    (signals.hwinfoNonGpuActiveFanCount !== null && signals.hwinfoNonGpuActiveFanCount > 0) ||
    (signals.lhmNonGpuActiveFanCount !== null && signals.lhmNonGpuActiveFanCount > 0);

  const hwinfoReportsAllZero =
    signals.hwinfoNonGpuFanCount !== null &&
    signals.hwinfoNonGpuFanCount >= 2 &&
    signals.hwinfoNonGpuActiveFanCount === 0;

  const lhmReportsAllZero =
    signals.lhmNonGpuFanCount !== null &&
    signals.lhmNonGpuFanCount >= 2 &&
    signals.lhmNonGpuActiveFanCount === 0;

  if (
    !anyActiveNonGpuFan &&
    (hwinfoReportsAllZero || (signals.hwinfoNonGpuFanCount === null && lhmReportsAllZero))
  ) {
    return {
      deviceFormFactor: 'desktop',
      hasDiscreteFans: false,
      reason: 'all_fans_zero_rpm',
      detectedAt,
    };
  }

  return {
    deviceFormFactor: 'desktop',
    hasDiscreteFans: true,
    reason: anyActiveNonGpuFan ? 'desktop_chassis_and_fans_verified' : 'desktop_chassis_verified',
    detectedAt,
  };
}

/**
 * Resolves effective Fan LED wattage and sensor source from user config and
 * hardware cooling detection. Strictly blocks non-desktop devices in both
 * automatic and manual modes.
 */
export function resolveFanLedPower(
  powerConfig: PowerConfig,
  detection: CoolingDetectionResult,
): { watts: number; source: PowerSensorSource } {
  if (!powerConfig.fanLedEnabled) {
    return { watts: 0, source: 'unavailable' };
  }

  if (
    detection.deviceFormFactor === 'laptop' ||
    detection.deviceFormFactor === 'handheld' ||
    detection.deviceFormFactor === 'mini_pc'
  ) {
    return { watts: 0, source: 'unavailable' };
  }

  if (powerConfig.fanLedWattsOverride !== null && powerConfig.fanLedWattsOverride !== undefined) {
    const clamped = clampNumber(
      powerConfig.fanLedWattsOverride,
      MIN_FAN_LED_WATTS,
      MAX_FAN_LED_WATTS,
      DEFAULT_FAN_LED_WATTS,
    );
    const watts = Math.round(clamped * 10) / 10;
    return {
      watts,
      source: watts > 0 ? 'manual' : 'unavailable',
    };
  }

  if (!detection.hasDiscreteFans) {
    return { watts: 0, source: 'unavailable' };
  }

  return {
    watts: DEFAULT_FAN_LED_WATTS,
    source: 'estimated',
  };
}

export function readHwinfoFanStats(): { count: number | null; activeCount: number | null } {
  const snap = readHwinfoSensors();
  if (!snap) {
    return { count: null, activeCount: null };
  }

  let count = 0;
  let activeCount = 0;
  for (const r of snap.readings) {
    if (r.readingType !== SENSOR_TYPE_FAN) continue;
    if (/gpu/i.test(r.sensorName) || /gpu/i.test(r.label)) continue;
    if (!Number.isFinite(r.value) || r.value < 0) continue;
    count++;
    if (r.value > 0) activeCount++;
  }
  return { count, activeCount };
}

function readCachedLhmFanStats(): { count: number | null; activeCount: number | null } {
  const lhm = getCachedLhmSensors();
  if (!lhm) {
    return { count: null, activeCount: null };
  }
  return {
    count: lhm.nonGpuFanCount,
    activeCount: lhm.nonGpuActiveFanCount,
  };
}

async function defaultWmiCoolingProbe(): Promise<WmiCoolingProbeResult | null> {
  if (process.platform !== 'win32') return null;

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$enc = @(Get-CimInstance Win32_SystemEnclosure | ForEach-Object { $_.ChassisTypes }) | Where-Object { $_ -ne $null } | ForEach-Object { [int]$_ }
$cs = Get-CimInstance Win32_ComputerSystem | Select-Object -First 1 PCSystemType
$bats = @(Get-CimInstance Win32_Battery | ForEach-Object {
  [ordered]@{
    Name = "$($_.Name)"
    Caption = "$($_.Caption)"
    Description = "$($_.Description)"
  }
})
[pscustomobject]@{
  chassisTypes = @($enc)
  pcSystemType = if ($cs -and $cs.PCSystemType -ne $null) { [int]$cs.PCSystemType } else { $null }
  batteries = @($bats)
} | ConvertTo-Json -Depth 4 -Compress
`.trim();

  const encoded = encodePsScript(psScript);

  return new Promise<WmiCoolingProbeResult | null>((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: 6000, windowsHide: true },
      (err, stdout) => {
        try {
          if (err && !stdout) {
            resolve(null);
            return;
          }
          const raw = JSON.parse(String(stdout || '').trim() || '{}');
          const rawChassis = Array.isArray(raw?.chassisTypes)
            ? raw.chassisTypes
            : raw?.chassisTypes != null
              ? [raw.chassisTypes]
              : [];
          const chassisTypes = rawChassis
            .map((v: unknown) => Number(v))
            .filter((n: number) => Number.isFinite(n));

          const pcSystemType =
            raw?.pcSystemType != null && Number.isFinite(Number(raw.pcSystemType))
              ? Number(raw.pcSystemType)
              : null;

          const rawBats = Array.isArray(raw?.batteries)
            ? raw.batteries
            : raw?.batteries && typeof raw.batteries === 'object'
              ? [raw.batteries]
              : [];

          const batteries: WmiBatteryInfo[] = rawBats.filter(
            (b: unknown): b is WmiBatteryInfo => Boolean(b && typeof b === 'object'),
          );

          resolve({
            chassisTypes,
            pcSystemType,
            batteries,
          });
        } catch {
          resolve(null);
        }
      },
    );
    child.stderr?.resume();
  });
}

export class DeviceCoolingDetector {
  private readonly platform: string;
  private readonly wmiProbeFn: () => Promise<WmiCoolingProbeResult | null>;
  private readonly readSystemPowerStatusFn: () => { onBattery: boolean; hasBattery: boolean };
  private readonly readHwinfoFanStatsFn: () => { count: number | null; activeCount: number | null };
  private readonly readLhmFanStatsFn: () => { count: number | null; activeCount: number | null };
  private wmiProbePromise: Promise<WmiCoolingProbeResult | null> | null = null;

  constructor(options: DeviceCoolingDetectorOptions = {}) {
    this.platform = options.platform ?? process.platform;
    this.wmiProbeFn = options.wmiProbe ?? defaultWmiCoolingProbe;
    this.readSystemPowerStatusFn = options.readSystemPowerStatus ?? readWin32SystemPowerStatus;
    this.readHwinfoFanStatsFn = options.readHwinfoFanStats ?? readHwinfoFanStats;
    this.readLhmFanStatsFn = options.readLhmFanStats ?? readCachedLhmFanStats;
  }

  private getWmiData(): Promise<WmiCoolingProbeResult | null> {
    if (this.platform !== 'win32') {
      return Promise.resolve(null);
    }
    if (!this.wmiProbePromise) {
      this.wmiProbePromise = Promise.resolve()
        .then(() => this.wmiProbeFn())
        .catch(() => null);
    }
    return this.wmiProbePromise;
  }

  public async detect(input: DeviceCoolingDetectInput = {}): Promise<CoolingDetectionResult> {
    const wmi = await this.getWmiData();
    const sysPower = this.readSystemPowerStatusFn();
    const cpuName = input.cpuName ?? (os.cpus()?.[0]?.model || null);
    const isMobileCpu = lookupCpuTdp(cpuName).isMobile;
    const hwinfoFans = this.readHwinfoFanStatsFn();
    const lhmFans = this.readLhmFanStatsFn();

    const batteries = Array.isArray(wmi?.batteries) ? wmi.batteries : [];
    const hasUpsOnlyBattery =
      wmi?.hasUpsOnlyBattery !== undefined
        ? Boolean(wmi.hasUpsOnlyBattery)
        : batteries.length > 0 && batteries.every((b) => isUpsBatteryEntry(b));
    const hasNonUpsWmiBattery = batteries.length > 0 && !hasUpsOnlyBattery;

    return classifyDeviceCooling({
      platform: this.platform,
      chassisTypes: wmi?.chassisTypes ?? [],
      pcSystemType: wmi?.pcSystemType ?? null,
      hasBattery: sysPower.hasBattery || hasNonUpsWmiBattery,
      hasUpsOnlyBattery,
      hasInternalDisplay: Boolean(input.hasInternalDisplay),
      isMobileCpu,
      hwinfoNonGpuFanCount: hwinfoFans.count,
      hwinfoNonGpuActiveFanCount: hwinfoFans.activeCount,
      lhmNonGpuFanCount: lhmFans.count,
      lhmNonGpuActiveFanCount: lhmFans.activeCount,
    });
  }
}
