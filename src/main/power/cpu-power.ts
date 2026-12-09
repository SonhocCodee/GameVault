import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import { computeEstimatedCpuWatts, clampNumber, type PowerSensorSource } from '../../shared/power.ts';
import { lookupCpuTdp } from '../../shared/cpu-tdp-presets.ts';

const require = createRequire(import.meta.url);

export interface HwinfoSensorReading {
  sensorIndex: number;
  sensorName: string;
  readingType: number;
  label: string;
  unit: string;
  value: number;
}

export interface HwinfoSnapshot {
  pollTime: bigint;
  readings: HwinfoSensorReading[];
}

export interface LhmSensorSnapshot {
  cpuPackageWatts: number | null;
  cpuLoadPct: number | null;
  gpuPowerWatts: number | null;
  gpuLoadPct: number | null;
  gpuTempC: number | null;
  acpiBatteryDischargeWatts: number | null;
  nonGpuFanCount: number | null;
  nonGpuActiveFanCount: number | null;
  collectedAt: number;
}

export interface CpuPowerReading {
  watts: number;
  source: PowerSensorSource;
  loadPct: number | null;
  freqRatio: number | null;
  tdpWatts: number;
  name: string | null;
  onBattery: boolean;
  acpiBatteryWatts: number | null;
}

interface Win32CpuBindings {
  koffi: any;
  OpenFileMappingW: any;
  MapViewOfFile: any;
  UnmapViewOfFile: any;
  CloseHandle: any;
  GetSystemTimes: any;
  GetSystemPowerStatus: any;
  CallNtPowerInformation: any;
  FILETIME: any;
  SYSTEM_POWER_STATUS: any;
  PROCESSOR_POWER_INFORMATION: any;
  procInfoSize: number;
}

let cachedBindings: Win32CpuBindings | null | undefined;

function getWin32CpuBindings(): Win32CpuBindings | null {
  if (cachedBindings !== undefined) return cachedBindings;
  if (process.platform !== 'win32') {
    cachedBindings = null;
    return null;
  }

  try {
    const koffi = require('koffi');
    const kernel32 = koffi.load('kernel32.dll');
    const powrprof = koffi.load('powrprof.dll');

    const FILETIME = koffi.struct('GV_FILETIME', {
      dwLowDateTime: 'uint32',
      dwHighDateTime: 'uint32',
    });

    const SYSTEM_POWER_STATUS = koffi.struct('GV_SYSTEM_POWER_STATUS', {
      ACLineStatus: 'uint8',
      BatteryFlag: 'uint8',
      BatteryLifePercent: 'uint8',
      SystemStatusFlag: 'uint8',
      BatteryLifeTime: 'uint32',
      BatteryFullLifeTime: 'uint32',
    });

    const PROCESSOR_POWER_INFORMATION = koffi.struct('GV_PROCESSOR_POWER_INFORMATION', {
      Number: 'uint32',
      MaxMhz: 'uint32',
      CurrentMhz: 'uint32',
      MhzLimit: 'uint32',
      MaxIdleState: 'uint32',
      CurrentIdleState: 'uint32',
    });

    const OpenFileMappingW = kernel32.func('void * __stdcall OpenFileMappingW(uint32 dwDesiredAccess, bool bInheritHandle, str16 lpName)');
    const MapViewOfFile = kernel32.func('void * __stdcall MapViewOfFile(void *hFileMappingObject, uint32 dwDesiredAccess, uint32 dwFileOffsetHigh, uint32 dwFileOffsetLow, size_t dwNumberOfBytesToMap)');
    const UnmapViewOfFile = kernel32.func('bool __stdcall UnmapViewOfFile(void *lpBaseAddress)');
    const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void *hObject)');
    const GetSystemTimes = kernel32.func(
      'bool __stdcall GetSystemTimes(_Out_ GV_FILETIME *lpIdleTime, _Out_ GV_FILETIME *lpKernelTime, _Out_ GV_FILETIME *lpUserTime)',
    );
    const GetSystemPowerStatus = kernel32.func(
      'bool __stdcall GetSystemPowerStatus(_Out_ GV_SYSTEM_POWER_STATUS *lpSystemPowerStatus)',
    );
    const CallNtPowerInformation = powrprof.func(
      'int32 __stdcall CallNtPowerInformation(int32 InformationLevel, void *InputBuffer, uint32 InputBufferLength, void *OutputBuffer, uint32 OutputBufferLength)',
    );

    cachedBindings = {
      koffi,
      OpenFileMappingW,
      MapViewOfFile,
      UnmapViewOfFile,
      CloseHandle,
      GetSystemTimes,
      GetSystemPowerStatus,
      CallNtPowerInformation,
      FILETIME,
      SYSTEM_POWER_STATUS,
      PROCESSOR_POWER_INFORMATION,
      procInfoSize: koffi.sizeof(PROCESSOR_POWER_INFORMATION),
    };
  } catch {
    cachedBindings = null;
  }

  return cachedBindings;
}

const FILE_MAP_READ = 0x0004;
const HWINFO_SM2_NAMES = ['Global\\HWiNFO_SENS_SM2', 'HWiNFO_SENS_SM2'] as const;
const HWINFO_HEADER_SIZE = 44;
const MAX_HWINFO_MAP_BYTES = 4 * 1024 * 1024;
const SENSOR_TYPE_TEMP = 1;
const SENSOR_TYPE_FAN = 3;
const SENSOR_TYPE_POWER = 5;
const SENSOR_TYPE_USAGE = 7;

function readNullTerminatedAscii(buf: Buffer, start: number, maxLen: number): string {
  if (start < 0 || start >= buf.length) return '';
  const endLimit = Math.min(buf.length, start + maxLen);
  let end = start;
  while (end < endLimit && buf[end] !== 0) {
    end++;
  }
  return buf.toString('latin1', start, end).trim();
}

/**
 * Parses a raw HWiNFO Shared Memory (`HWiNFO_SENSORS_SHARED_MEM2`) buffer.
 * Exported for deterministic unit testing and shared CPU/GPU telemetry.
 */
export function parseHwinfoSharedMemoryBuffer(buf: Buffer): HwinfoSnapshot | null {
  if (!buf || buf.length < HWINFO_HEADER_SIZE) return null;

  const sig = buf.readUInt32LE(0);
  // 'HWiS' or 'SiWH' multi-char literal depending on compiler packing
  if (sig !== 0x53695748 && sig !== 0x48576953) {
    return null;
  }

  const pollTime = buf.readBigInt64LE(12);
  const sensorOffset = buf.readUInt32LE(20);
  const sensorSize = buf.readUInt32LE(24);
  const sensorCount = buf.readUInt32LE(28);
  const readingOffset = buf.readUInt32LE(32);
  const readingSize = buf.readUInt32LE(36);
  const readingCount = buf.readUInt32LE(40);

  if (
    sensorSize < 264 ||
    sensorCount > 512 ||
    readingSize < 316 ||
    readingCount > 8192
  ) {
    return null;
  }

  const sensorsEnd = sensorOffset + sensorSize * sensorCount;
  const readingsEnd = readingOffset + readingSize * readingCount;
  if (sensorsEnd > buf.length || readingsEnd > buf.length) {
    return null;
  }

  const sensorNames: string[] = [];
  for (let i = 0; i < sensorCount; i++) {
    const base = sensorOffset + i * sensorSize;
    const userLabel = readNullTerminatedAscii(buf, base + 136, 128);
    const origLabel = readNullTerminatedAscii(buf, base + 8, 128);
    sensorNames.push(userLabel || origLabel);
  }

  const readings: HwinfoSensorReading[] = [];
  for (let i = 0; i < readingCount; i++) {
    const base = readingOffset + i * readingSize;
    const readingType = buf.readUInt32LE(base);
    const sensorIndex = buf.readUInt32LE(base + 4);
    const origLabel = readNullTerminatedAscii(buf, base + 12, 128);
    const userLabel = readNullTerminatedAscii(buf, base + 140, 128);
    const unit = readNullTerminatedAscii(buf, base + 268, 16);
    const value = buf.readDoubleLE(base + 284);
    if (!Number.isFinite(value)) continue;

    readings.push({
      sensorIndex,
      sensorName: sensorNames[sensorIndex] || '',
      readingType,
      label: userLabel || origLabel,
      unit,
      value,
    });
  }

  return { pollTime, readings };
}

/**
 * Reads HWiNFO Shared Memory if HWiNFO64 is running with Shared Memory enabled.
 * Always unmaps view and closes handle immediately inside `try/finally`.
 */
export function readHwinfoSensors(): HwinfoSnapshot | null {
  const win = getWin32CpuBindings();
  if (!win) return null;

  for (const name of HWINFO_SM2_NAMES) {
    let hMap: any = null;
    let viewPtr: any = null;
    try {
      hMap = win.OpenFileMappingW(FILE_MAP_READ, false, name);
      if (!hMap) continue;
      const addr = BigInt(win.koffi.address(hMap));
      if (addr === 0n) continue;

      viewPtr = win.MapViewOfFile(hMap, FILE_MAP_READ, 0, 0, 0);
      if (!viewPtr || BigInt(win.koffi.address(viewPtr)) === 0n) continue;

      const headerArr = win.koffi.decode(viewPtr, win.koffi.array('uint8', HWINFO_HEADER_SIZE));
      const headerBuf = Buffer.from(headerArr);
      const sig = headerBuf.readUInt32LE(0);
      if (sig !== 0x53695748 && sig !== 0x48576953) continue;

      const sensorOffset = headerBuf.readUInt32LE(20);
      const sensorSize = headerBuf.readUInt32LE(24);
      const sensorCount = headerBuf.readUInt32LE(28);
      const readingOffset = headerBuf.readUInt32LE(32);
      const readingSize = headerBuf.readUInt32LE(36);
      const readingCount = headerBuf.readUInt32LE(40);

      if (
        sensorSize < 264 ||
        sensorCount > 512 ||
        readingSize < 316 ||
        readingCount > 8192
      ) {
        continue;
      }

      const totalBytes = Math.max(
        HWINFO_HEADER_SIZE,
        sensorOffset + sensorSize * sensorCount,
        readingOffset + readingSize * readingCount,
      );
      if (totalBytes > MAX_HWINFO_MAP_BYTES) continue;

      const fullArr = win.koffi.decode(viewPtr, win.koffi.array('uint8', totalBytes));
      return parseHwinfoSharedMemoryBuffer(Buffer.from(fullArr));
    } catch {
      // Ignore HWiNFO read errors and fall back cleanly
    } finally {
      if (viewPtr) {
        try {
          win.UnmapViewOfFile(viewPtr);
        } catch {}
      }
      if (hMap) {
        try {
          win.CloseHandle(hMap);
        } catch {}
      }
    }
  }

  return null;
}

const LHM_PROBE_INTERVAL_MS = 60_000;
const LHM_UNAVAILABLE_BACKOFF_MS = 15 * 60_000;
let cachedLhmSnapshot: LhmSensorSnapshot | null = null;
let lastLhmProbeAt = 0;
let inFlightLhmProbe: Promise<LhmSensorSnapshot | null> | null = null;
let lhmAvailable: boolean | null = null;
let lhmQuietMode = false;

export type LhmProbeRunner = (options: {
  includeBattery: boolean;
}) => Promise<{ sensors: any[]; batteryDischargeWatts: number | null } | null>;

let customLhmProbeRunner: LhmProbeRunner | null = null;
let customNowFn: () => number = () => Date.now();

export function setLhmProbeQuietMode(active: boolean): void {
  lhmQuietMode = Boolean(active);
}

export function configureLhmProbeForTests(opts: {
  runner?: LhmProbeRunner | null;
  nowFn?: (() => number) | null;
}): void {
  if ('runner' in opts) {
    customLhmProbeRunner = opts.runner ?? null;
  }
  if ('nowFn' in opts) {
    customNowFn = opts.nowFn ?? (() => Date.now());
  }
}

export function resetLhmProbeStateForTests(): void {
  cachedLhmSnapshot = null;
  lastLhmProbeAt = 0;
  inFlightLhmProbe = null;
  lhmAvailable = null;
  lhmQuietMode = false;
  customLhmProbeRunner = null;
  customNowFn = () => Date.now();
}

function encodePsScript(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export interface LhmProbeOptions {
  onBattery?: boolean;
  hasBattery?: boolean;
}

/**
 * Probes LibreHardwareMonitor / OpenHardwareMonitor WMI + Win32_Battery at most
 * once every 60 seconds asynchronously (backing off to 15m on desktops without
 * LHM/OHM and suppressing background spawns during Gaming Quiet Mode).
 * NEVER spawns `powershell.exe` on 1s ticks.
 */
export function maybeRefreshLhmSensors(
  force: boolean = false,
  options: LhmProbeOptions = {},
): Promise<LhmSensorSnapshot | null> {
  if (process.platform !== 'win32' && !customLhmProbeRunner) {
    return Promise.resolve(null);
  }
  const now = customNowFn();
  const onBattery =
    options.onBattery !== undefined
      ? Boolean(options.onBattery)
      : !customLhmProbeRunner
        ? readWin32SystemPowerStatus().onBattery
        : false;
  const includeBattery =
    options.hasBattery !== undefined
      ? options.hasBattery
      : !customLhmProbeRunner
        ? readWin32SystemPowerStatus().hasBattery
        : true;

  if (!force) {
    if (lhmQuietMode && lhmAvailable !== true && !onBattery) {
      return Promise.resolve(cachedLhmSnapshot);
    }
    const effectiveInterval =
      lhmAvailable === false && !onBattery ? LHM_UNAVAILABLE_BACKOFF_MS : LHM_PROBE_INTERVAL_MS;
    if (lastLhmProbeAt > 0 && now - lastLhmProbeAt < effectiveInterval) {
      return Promise.resolve(cachedLhmSnapshot);
    }
  }
  if (inFlightLhmProbe) return inFlightLhmProbe;

  lastLhmProbeAt = now;

  const parseRawProbeResult = (raw: any): LhmSensorSnapshot | null => {
    const list = Array.isArray(raw?.sensors) ? raw.sensors : [];
    lhmAvailable = list.length > 0;

    let cpuPackageWatts: number | null = null;
    let cpuLoadPct: number | null = null;
    let gpuPowerWatts: number | null = null;
    let gpuLoadPct: number | null = null;
    let gpuTempC: number | null = null;
    let fanCount = 0;
    let activeFanCount = 0;

    for (const s of list) {
      const name = String(s?.Name || '');
      const parent = String(s?.Parent || '');
      const type = String(s?.SensorType || '');
      const val = Number(s?.Value);
      if (!Number.isFinite(val)) continue;

      if (type === 'Power') {
        if (/cpu\s*package|package|cpu\s*ppt/i.test(name) && !/gpu/i.test(name) && !/gpu/i.test(parent)) {
          if (cpuPackageWatts === null && val >= 0 && val <= 1000) cpuPackageWatts = val;
        } else if (/gpu/i.test(name) || /gpu/i.test(parent)) {
          if (/power|package|core|chip|total/i.test(name) && gpuPowerWatts === null && val >= 0 && val <= 1500) {
            gpuPowerWatts = val;
          }
        }
      } else if (type === 'Load') {
        if (/cpu\s*total/i.test(name) && cpuLoadPct === null) {
          cpuLoadPct = clampNumber(val, 0, 100, 0);
        } else if (/gpu\s*core/i.test(name) && gpuLoadPct === null) {
          gpuLoadPct = clampNumber(val, 0, 100, 0);
        }
      } else if (type === 'Temperature') {
        if (/gpu\s*core/i.test(name) && gpuTempC === null && val > 0 && val < 150) {
          gpuTempC = val;
        }
      } else if (type === 'Fan') {
        if (!/gpu/i.test(name) && !/gpu/i.test(parent) && val >= 0) {
          fanCount++;
          if (val > 0) activeFanCount++;
        }
      }
    }

    const batt =
      raw?.batteryDischargeWatts != null && Number.isFinite(Number(raw.batteryDischargeWatts))
        ? Number(raw.batteryDischargeWatts)
        : null;
    const nonGpuFanCount = list.length > 0 ? fanCount : null;
    const nonGpuActiveFanCount = list.length > 0 ? activeFanCount : null;

    if (
      cpuPackageWatts === null &&
      cpuLoadPct === null &&
      gpuPowerWatts === null &&
      gpuLoadPct === null &&
      gpuTempC === null &&
      batt === null &&
      nonGpuFanCount === null
    ) {
      cachedLhmSnapshot = null;
      return null;
    }

    cachedLhmSnapshot = {
      cpuPackageWatts,
      cpuLoadPct,
      gpuPowerWatts,
      gpuLoadPct,
      gpuTempC,
      acpiBatteryDischargeWatts: batt,
      nonGpuFanCount,
      nonGpuActiveFanCount,
      collectedAt: customNowFn(),
    };
    return cachedLhmSnapshot;
  };

  if (customLhmProbeRunner) {
    inFlightLhmProbe = Promise.resolve()
      .then(() => customLhmProbeRunner!({ includeBattery }))
      .then((raw) => {
        if (!raw) {
          lhmAvailable = false;
          cachedLhmSnapshot = null;
          return null;
        }
        return parseRawProbeResult(raw);
      })
      .catch(() => {
        lhmAvailable = false;
        cachedLhmSnapshot = null;
        return null;
      })
      .finally(() => {
        inFlightLhmProbe = null;
      });
    return inFlightLhmProbe;
  }

  const batteryBlock = includeBattery
    ? `
$bs = Get-CimInstance -Namespace root\\wmi -ClassName BatteryStatus | Select-Object -First 1
if ($bs -and $bs.Discharging -and $bs.DischargeRate -gt 0 -and $bs.DischargeRate -lt 300000) {
  $battW = [math]::Round($bs.DischargeRate / 1000.0, 2)
}`
    : '';

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$sensors = @()
foreach ($ns in @('root\\LibreHardwareMonitor', 'root\\OpenHardwareMonitor')) {
  $rows = @(Get-CimInstance -Namespace $ns -ClassName Sensor)
  if ($rows.Count -gt 0) {
    $sensors = $rows | Where-Object { $_.SensorType -in @('Power', 'Load', 'Temperature', 'Fan') } | ForEach-Object {
      [ordered]@{
        Name = "$($_.Name)"
        Parent = "$($_.Parent)"
        SensorType = "$($_.SensorType)"
        Value = [double]$_.Value
      }
    }
    break
  }
}
$battW = $null${batteryBlock}
[pscustomobject]@{
  sensors = @($sensors)
  batteryDischargeWatts = $battW
} | ConvertTo-Json -Depth 4 -Compress
`.trim();

  const encoded = encodePsScript(psScript);
  inFlightLhmProbe = new Promise<LhmSensorSnapshot | null>((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: 6000, windowsHide: true },
      (err, stdout) => {
        try {
          if (err && !stdout) {
            lhmAvailable = false;
            cachedLhmSnapshot = null;
            resolve(null);
            return;
          }
          const raw = JSON.parse(String(stdout || '').trim() || '{}');
          resolve(parseRawProbeResult(raw));
        } catch {
          lhmAvailable = false;
          cachedLhmSnapshot = null;
          resolve(null);
        }
      },
    );
    child.stderr?.resume();
  }).finally(() => {
    inFlightLhmProbe = null;
  });

  return inFlightLhmProbe;
}

export function getCachedLhmSensors(): LhmSensorSnapshot | null {
  if (!cachedLhmSnapshot) return null;
  // Consider cached LHM data valid up to 90s between 60s background polls
  if (customNowFn() - cachedLhmSnapshot.collectedAt > 90_000) return null;
  return cachedLhmSnapshot;
}

function fileTimeToBigInt(ft: { dwLowDateTime: number; dwHighDateTime: number }): bigint {
  return (BigInt(ft.dwHighDateTime >>> 0) << 32n) | BigInt(ft.dwLowDateTime >>> 0);
}

export function readWin32SystemPowerStatus(): { onBattery: boolean; hasBattery: boolean } {
  const win = getWin32CpuBindings();
  if (!win) return { onBattery: false, hasBattery: false };
  try {
    const status = {
      ACLineStatus: 255,
      BatteryFlag: 255,
      BatteryLifePercent: 255,
      SystemStatusFlag: 0,
      BatteryLifeTime: 0,
      BatteryFullLifeTime: 0,
    };
    if (win.GetSystemPowerStatus(status)) {
      const hasBattery = (status.BatteryFlag & 128) === 0 && status.BatteryFlag !== 255;
      return { onBattery: status.ACLineStatus === 0, hasBattery };
    }
  } catch {}
  return { onBattery: false, hasBattery: false };
}

export class CpuPowerMonitor {
  private cpuName: string | null = null;
  private tdpOverrideWatts: number | null = null;
  private prevTimes: { idle: bigint; kernel: bigint; user: bigint } | null = null;
  private prevOsCpus: Array<{ idle: number; total: number }> | null = null;
  private startupProbeScheduled = false;

  constructor(cpuName?: string | null, tdpOverrideWatts?: number | null) {
    this.cpuName = cpuName ?? (os.cpus()?.[0]?.model || null);
    this.tdpOverrideWatts = tdpOverrideWatts ?? null;
  }

  public setCpuHint(cpuName: string | null): void {
    if (cpuName && cpuName.trim()) {
      this.cpuName = cpuName.trim();
    }
  }

  public setTdpOverride(watts: number | null): void {
    this.tdpOverrideWatts =
      watts !== null && Number.isFinite(watts) && watts > 0 ? watts : null;
  }

  private sampleSystemLoadPct(): number {
    const win = getWin32CpuBindings();
    if (win) {
      try {
        const idle = { dwLowDateTime: 0, dwHighDateTime: 0 };
        const kernel = { dwLowDateTime: 0, dwHighDateTime: 0 };
        const user = { dwLowDateTime: 0, dwHighDateTime: 0 };
        if (win.GetSystemTimes(idle, kernel, user)) {
          const curIdle = fileTimeToBigInt(idle);
          const curKernel = fileTimeToBigInt(kernel);
          const curUser = fileTimeToBigInt(user);
          const prev = this.prevTimes;
          this.prevTimes = { idle: curIdle, kernel: curKernel, user: curUser };

          if (prev) {
            const idleDelta = curIdle - prev.idle;
            const kernelDelta = curKernel - prev.kernel;
            const userDelta = curUser - prev.user;
            const totalDelta = kernelDelta + userDelta;
            if (totalDelta > 0n) {
              const busyDelta = totalDelta > idleDelta ? totalDelta - idleDelta : 0n;
              const pct = Number((busyDelta * 10000n) / totalDelta) / 100;
              return clampNumber(pct, 0, 100, 0);
            }
          }
        }
      } catch {}
    }

    // Fallback using Node's os.cpus()
    const cpus = os.cpus();
    const cur = cpus.map((c) => {
      const t = c.times;
      const total = t.user + t.nice + t.sys + t.idle + t.irq;
      return { idle: t.idle, total };
    });
    const prev = this.prevOsCpus;
    this.prevOsCpus = cur;
    if (prev && prev.length === cur.length) {
      let idleSum = 0;
      let totalSum = 0;
      for (let i = 0; i < cur.length; i++) {
        idleSum += Math.max(0, cur[i].idle - prev[i].idle);
        totalSum += Math.max(0, cur[i].total - prev[i].total);
      }
      if (totalSum > 0) {
        return clampNumber(((totalSum - idleSum) / totalSum) * 100, 0, 100, 0);
      }
    }

    return 0;
  }

  private sampleFreqRatio(): number {
    const win = getWin32CpuBindings();
    const cpuCount = Math.min(256, Math.max(1, os.cpus().length || 1));
    if (win) {
      try {
        const bufSize = win.procInfoSize * cpuCount;
        const outBuf = Buffer.alloc(bufSize);
        const status = win.CallNtPowerInformation(11, null, 0, outBuf, bufSize);
        if (status === 0) {
          let ratioSum = 0;
          let count = 0;
          for (let i = 0; i < cpuCount; i++) {
            const offset = i * win.procInfoSize;
            const maxMhz = outBuf.readUInt32LE(offset + 4);
            const currentMhz = outBuf.readUInt32LE(offset + 8);
            if (maxMhz > 0 && currentMhz > 0) {
              ratioSum += currentMhz / maxMhz;
              count++;
            }
          }
          if (count > 0) {
            return clampNumber(ratioSum / count, 0.2, 1.35, 1.0);
          }
        }
      } catch {}
    }
    return 1.0;
  }

  private readSystemPowerStatus(): { onBattery: boolean; hasBattery: boolean } {
    return readWin32SystemPowerStatus();
  }

  public async sample(): Promise<CpuPowerReading> {
    const resolvedName = this.cpuName || os.cpus()?.[0]?.model || null;
    const preset = lookupCpuTdp(resolvedName);
    const tdpWatts = this.tdpOverrideWatts ?? preset.tdpWatts;
    const loadPct = this.sampleSystemLoadPct();
    const freqRatio = this.sampleFreqRatio();
    const { onBattery, hasBattery } = this.readSystemPowerStatus();

    // 1. HWiNFO Shared Memory
    const hwinfo = readHwinfoSensors();
    if (hwinfo) {
      let packagePower: number | null = null;
      let fallbackCpuPower: number | null = null;
      let hwinfoLoad: number | null = null;

      for (const r of hwinfo.readings) {
        if (r.readingType === SENSOR_TYPE_POWER && (r.unit === 'W' || r.unit === '')) {
          if (/^cpu\s*package\s*power$|^cpu\s*ppt$/i.test(r.label)) {
            packagePower = r.value;
          } else if (/cpu\s*(package|ppt|power)/i.test(r.label) && !/gpu/i.test(r.label)) {
            if (fallbackCpuPower === null) fallbackCpuPower = r.value;
          }
        } else if (r.readingType === SENSOR_TYPE_USAGE && /total\s*cpu\s*usage/i.test(r.label)) {
          hwinfoLoad = clampNumber(r.value, 0, 100, loadPct);
        }
      }

      const watts = packagePower ?? fallbackCpuPower;
      if (watts !== null && Number.isFinite(watts) && watts >= 0 && watts <= 1000) {
        return {
          watts: Math.round(watts * 10) / 10,
          source: 'hwinfo',
          loadPct: hwinfoLoad ?? Math.round(loadPct * 10) / 10,
          freqRatio: Math.round(freqRatio * 100) / 100,
          tdpWatts,
          name: resolvedName,
          onBattery,
          acpiBatteryWatts: null,
        };
      }
    }

    // 2. LibreHardwareMonitor / OpenHardwareMonitor WMI (never spawns on 1s tick — 60s/15m async cadence)
    if (!this.startupProbeScheduled) {
      this.startupProbeScheduled = true;
      void maybeRefreshLhmSensors(false, { onBattery, hasBattery });
    } else {
      void maybeRefreshLhmSensors(false, { onBattery, hasBattery });
    }

    const lhm = getCachedLhmSensors();
    if (lhm && lhm.cpuPackageWatts !== null) {
      return {
        watts: Math.round(lhm.cpuPackageWatts * 10) / 10,
        source: 'lhm_wmi',
        loadPct: lhm.cpuLoadPct ?? Math.round(loadPct * 10) / 10,
        freqRatio: Math.round(freqRatio * 100) / 100,
        tdpWatts,
        name: resolvedName,
        onBattery,
        acpiBatteryWatts: lhm.acpiBatteryDischargeWatts,
      };
    }

    // 3. Zero-driver TDP + GetSystemTimes load + CallNtPowerInformation freq ratio estimation
    const estimatedWatts = computeEstimatedCpuWatts({
      tdpWatts,
      loadPct,
      freqRatio,
    });

    return {
      watts: Math.round(estimatedWatts * 10) / 10,
      source: 'estimated',
      loadPct: Math.round(loadPct * 10) / 10,
      freqRatio: Math.round(freqRatio * 100) / 100,
      tdpWatts,
      name: resolvedName,
      onBattery,
      acpiBatteryWatts: onBattery ? (lhm?.acpiBatteryDischargeWatts ?? null) : null,
    };
  }

  public dispose(): void {
    this.prevTimes = null;
    this.prevOsCpus = null;
  }
}

export { SENSOR_TYPE_FAN, SENSOR_TYPE_POWER, SENSOR_TYPE_TEMP, SENSOR_TYPE_USAGE };
