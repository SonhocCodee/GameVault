import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { clampNumber, type PowerSensorSource } from '../../shared/power.ts';
import {
  readHwinfoSensors,
  getCachedLhmSensors,
  maybeRefreshLhmSensors,
  SENSOR_TYPE_POWER,
  SENSOR_TYPE_TEMP,
  SENSOR_TYPE_USAGE,
} from './cpu-power.ts';

const require = createRequire(import.meta.url);

export interface GpuPowerReading {
  watts: number;
  source: PowerSensorSource;
  loadPct: number | null;
  tempC: number | null;
  name: string | null;
}

interface NvmlContext {
  lib: any;
  koffi: any;
  initialized: boolean;
  nvmlShutdown: any;
  nvmlDeviceGetCount_v2: any;
  nvmlDeviceGetHandleByIndex_v2: any;
  nvmlDeviceGetName: any;
  nvmlDeviceGetPowerUsage: any;
  nvmlDeviceGetUtilizationRates: any;
  nvmlDeviceGetTemperature: any;
}

interface AdlxGpuEntry {
  handle: any;
  release: any;
  name: string | null;
  isDiscrete: boolean;
}

interface AdlxContext {
  lib: any;
  koffi: any;
  ADLXTerminate: any;
  perfHandle: any;
  perfRelease: any;
  GetCurrentGPUMetrics: any;
  gpuListHandle: any;
  gpuListRelease: any;
  gpus: AdlxGpuEntry[];
  metricsProtos: {
    release: any;
    usage: any;
    temp: any;
    hotspotTemp: any;
    power: any;
    totalBoardPower: any;
  };
}

interface AdlContext {
  lib: any;
  koffi: any;
  contextHandle: any;
  mallocCb: any;
  ADL2_Main_Control_Destroy: any;
  ADL2_Adapter_NumberOfAdapters_Get: any;
  ADL2_Adapter_Active_Get: any;
  ADL2_New_QueryPMLogData_Get: any;
  ADL2_Overdrive6_CurrentPower_Get: any;
  pmLogOutputType: any;
}

interface IgclDomainState {
  handle: any;
  lastEnergyUj: bigint | null;
  lastTimestampUs: bigint | null;
  lastWatts: number | null;
}

interface IgclContext {
  lib: any;
  koffi: any;
  apiHandle: any;
  ctlClose: any;
  ctlPowerGetEnergyCounter: any;
  domains: IgclDomainState[];
  energyCounterType: any;
}

interface PdhGpuContext {
  lib: any;
  koffi: any;
  queryHandle: any;
  counterHandle: any;
  PdhCollectQueryData: any;
  PdhGetFormattedCounterArrayW: any;
  PdhCloseQuery: any;
  itemStruct: any;
  itemSize: number;
  primed: boolean;
}

const NVIDIA_SMI_MIN_INTERVAL_MS = 2000;
const NVIDIA_SMI_MISSING_BACKOFF_MS = 5 * 60_000;

/**
 * ADL SDK (`adl_defines.h`) `ADL_PMLOG_SENSORS` indices.
 */
export const ADL_PMLOG_SENSOR = {
  TEMPERATURE_EDGE: 8,
  SOC_POWER: 17,
  INFO_ACTIVITY_GFX: 19,
  ASIC_POWER: 23,
  TEMPERATURE_HOTSPOT: 27,
  TEMPERATURE_GFX: 28,
  GFX_POWER: 30,
  BOARD_POWER: 73,
} as const;

export interface AdlSensorSlot {
  supported?: number;
  value?: number;
}

/**
 * Parses `ADLPMLogDataOutput.sensors` using the official `ADL_PMLOG_SENSORS` indices.
 * Returns `null` when no positive power sensor (> 0 W) is available so callers can try Overdrive6 / other adapters.
 */
export function parseAdlPmLogSensors(
  sensors: ReadonlyArray<AdlSensorSlot | null | undefined>,
  gpuNameHint: string | null = null,
): GpuPowerReading | null {
  if (!Array.isArray(sensors) || sensors.length === 0) return null;

  const powerOrder = [
    ADL_PMLOG_SENSOR.BOARD_POWER,
    ADL_PMLOG_SENSOR.ASIC_POWER,
    ADL_PMLOG_SENSOR.GFX_POWER,
    ADL_PMLOG_SENSOR.SOC_POWER,
  ];
  let watts: number | null = null;
  for (const idx of powerOrder) {
    const slot = sensors[idx];
    const val = Number(slot?.value);
    if (slot?.supported && Number.isFinite(val) && val > 0 && val < 2000) {
      watts = val;
      break;
    }
  }
  if (watts === null) return null;

  const tempOrder = [
    ADL_PMLOG_SENSOR.TEMPERATURE_EDGE,
    ADL_PMLOG_SENSOR.TEMPERATURE_HOTSPOT,
    ADL_PMLOG_SENSOR.TEMPERATURE_GFX,
  ];
  let tempC: number | null = null;
  for (const idx of tempOrder) {
    const slot = sensors[idx];
    const val = Number(slot?.value);
    if (slot?.supported && Number.isFinite(val) && val > 0 && val < 150) {
      tempC = Math.round(val);
      break;
    }
  }

  const activitySlot = sensors[ADL_PMLOG_SENSOR.INFO_ACTIVITY_GFX];
  const activityVal = Number(activitySlot?.value);
  const loadPct =
    activitySlot?.supported && Number.isFinite(activityVal)
      ? clampNumber(activityVal, 0, 100, 0)
      : null;

  return {
    watts: Math.round(watts * 10) / 10,
    source: 'adlx',
    loadPct,
    tempC,
    name: gpuNameHint,
  };
}

export function parseNvidiaSmiOutput(stdout: string): GpuPowerReading | null {
  if (!stdout || !stdout.trim()) return null;
  let best: GpuPowerReading | null = null;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(',').map((p) => p.trim());
    if (parts.length < 3) continue;
    const wattsNum = parseFloat(parts[0]);
    const loadNum = parseFloat(parts[1]);
    const tempNum = parseFloat(parts[2]);
    const name = parts.slice(3).join(', ').trim() || null;

    if (!Number.isFinite(wattsNum) || wattsNum < 0 || wattsNum > 2000) continue;
    const reading: GpuPowerReading = {
      watts: Math.round(wattsNum * 10) / 10,
      source: 'nvidia_smi',
      loadPct: Number.isFinite(loadNum) ? clampNumber(loadNum, 0, 100, 0) : null,
      tempC: Number.isFinite(tempNum) && tempNum > 0 && tempNum < 150 ? Math.round(tempNum) : null,
      name,
    };
    if (!best || reading.watts > best.watts) {
      best = reading;
    }
  }
  return best;
}

export class GpuPowerMonitor {
  private gpuNameHint: string | null = null;

  private nvmlChecked = false;
  private nvml: NvmlContext | null = null;

  private adlxChecked = false;
  private adlx: AdlxContext | null = null;

  private adlChecked = false;
  private adl: AdlContext | null = null;

  private igclChecked = false;
  private igcl: IgclContext | null = null;

  private pdhGpuChecked = false;
  private pdhGpu: PdhGpuContext | null = null;

  private loggedAdlxInitFailure = false;
  private loggedAdlInitFailure = false;

  private lastSmiPollAt = 0;
  private smiMissingUntil = 0;
  private inFlightSmi: Promise<GpuPowerReading | null> | null = null;
  private lastSmiReading: GpuPowerReading | null = null;

  constructor(gpuNameHint?: string | null) {
    this.gpuNameHint = gpuNameHint?.trim() || null;
  }

  public setGpuHint(gpuName: string | null): void {
    if (gpuName && gpuName.trim()) {
      this.gpuNameHint = gpuName.trim();
    }
  }

  private initNvml(): NvmlContext | null {
    if (this.nvmlChecked) return this.nvml;
    this.nvmlChecked = true;
    if (process.platform !== 'win32') return null;

    let koffi: any;
    try {
      koffi = require('koffi');
    } catch {
      return null;
    }

    const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
    const sysRoot = process.env['SystemRoot'] || 'C:\\Windows';
    const candidates = [
      'nvml.dll',
      path.join(pf, 'NVIDIA Corporation', 'NVSMI', 'nvml.dll'),
      path.join(sysRoot, 'System32', 'nvml.dll'),
    ];

    for (const dllPath of candidates) {
      let lib: any = null;
      try {
        lib = koffi.load(dllPath);
        const nvmlInit_v2 = lib.func('int __cdecl nvmlInit_v2()');
        const nvmlShutdown = lib.func('int __cdecl nvmlShutdown()');
        const nvmlDeviceGetCount_v2 = lib.func('int __cdecl nvmlDeviceGetCount_v2(_Out_ uint32 *deviceCount)');
        const nvmlDeviceGetHandleByIndex_v2 = lib.func('int __cdecl nvmlDeviceGetHandleByIndex_v2(uint32 index, _Out_ void **device)');
        const nvmlDeviceGetName = lib.func('int __cdecl nvmlDeviceGetName(void *device, _Out_ uint8 *name, uint32 length)');
        const nvmlDeviceGetPowerUsage = lib.func('int __cdecl nvmlDeviceGetPowerUsage(void *device, _Out_ uint32 *power)');
        const NVML_UTIL = koffi.struct('GV_NVML_UTIL', {
          gpu: 'uint32',
          memory: 'uint32',
        });
        const nvmlDeviceGetUtilizationRates = lib.func('int __cdecl nvmlDeviceGetUtilizationRates(void *device, _Out_ GV_NVML_UTIL *utilization)');
        const nvmlDeviceGetTemperature = lib.func('int __cdecl nvmlDeviceGetTemperature(void *device, int sensorType, _Out_ uint32 *temp)');

        const rc = nvmlInit_v2();
        if (rc === 0) {
          this.nvml = {
            lib,
            koffi,
            initialized: true,
            nvmlShutdown,
            nvmlDeviceGetCount_v2,
            nvmlDeviceGetHandleByIndex_v2,
            nvmlDeviceGetName,
            nvmlDeviceGetPowerUsage,
            nvmlDeviceGetUtilizationRates,
            nvmlDeviceGetTemperature,
          };
          return this.nvml;
        }
        try { lib.unload?.(); } catch {}
      } catch {
        if (lib) {
          try { lib.unload?.(); } catch {}
        }
      }
    }

    return null;
  }

  private sampleNvml(): GpuPowerReading | null {
    const ctx = this.initNvml();
    if (!ctx) return null;
    try {
      const countPtr = [0];
      if (ctx.nvmlDeviceGetCount_v2(countPtr) !== 0 || countPtr[0] <= 0) {
        return null;
      }

      let best: GpuPowerReading | null = null;
      const count = Math.min(8, countPtr[0]);
      for (let i = 0; i < count; i++) {
        const handlePtr: any[] = [null];
        if (ctx.nvmlDeviceGetHandleByIndex_v2(i, handlePtr) !== 0 || !handlePtr[0]) {
          continue;
        }
        const dev = handlePtr[0];
        const powerPtr = [0];
        if (ctx.nvmlDeviceGetPowerUsage(dev, powerPtr) !== 0) {
          continue;
        }
        const watts = Math.round((powerPtr[0] / 1000) * 10) / 10;
        if (!Number.isFinite(watts) || watts < 0 || watts > 2000) continue;

        let loadPct: number | null = null;
        try {
          const util = { gpu: 0, memory: 0 };
          if (ctx.nvmlDeviceGetUtilizationRates(dev, util) === 0) {
            loadPct = clampNumber(util.gpu, 0, 100, 0);
          }
        } catch {}

        let tempC: number | null = null;
        try {
          const tempPtr = [0];
          if (ctx.nvmlDeviceGetTemperature(dev, 0, tempPtr) === 0 && tempPtr[0] > 0 && tempPtr[0] < 150) {
            tempC = tempPtr[0];
          }
        } catch {}

        let name: string | null = this.gpuNameHint;
        try {
          const nameBuf = Buffer.alloc(96);
          if (ctx.nvmlDeviceGetName(dev, nameBuf, nameBuf.length) === 0) {
            const nullIdx = nameBuf.indexOf(0);
            const rawName = nameBuf.toString('utf8', 0, nullIdx >= 0 ? nullIdx : nameBuf.length).trim();
            if (rawName) name = rawName;
          }
        } catch {}

        const reading: GpuPowerReading = {
          watts,
          source: 'nvml',
          loadPct,
          tempC,
          name,
        };
        if (!best || reading.watts > best.watts) {
          best = reading;
        }
      }
      return best;
    } catch {
      return null;
    }
  }

  private async sampleNvidiaSmi(): Promise<GpuPowerReading | null> {
    if (process.platform !== 'win32') return null;
    // Skip nvidia-smi unless GPU hint looks like NVIDIA or no hint is available
    if (this.gpuNameHint && !/nvidia|geforce|rtx|gtx|quadro/i.test(this.gpuNameHint)) {
      return null;
    }

    const now = Date.now();
    if (now < this.smiMissingUntil) {
      return null;
    }
    if (this.inFlightSmi) {
      return this.inFlightSmi;
    }
    if (now - this.lastSmiPollAt < NVIDIA_SMI_MIN_INTERVAL_MS && this.lastSmiReading) {
      return this.lastSmiReading;
    }

    this.lastSmiPollAt = now;
    this.inFlightSmi = new Promise<GpuPowerReading | null>((resolve) => {
      const child = execFile(
        'nvidia-smi',
        ['--query-gpu=power.draw,utilization.gpu,temperature.gpu,name', '--format=csv,noheader,nounits'],
        { timeout: 2500, windowsHide: true },
        (err, stdout) => {
          if (err) {
            const code = (err as any)?.code;
            if (code === 'ENOENT' || /not recognized|cannot find/i.test(err.message || '')) {
              this.smiMissingUntil = Date.now() + NVIDIA_SMI_MISSING_BACKOFF_MS;
            }
            resolve(this.lastSmiReading);
            return;
          }
          const parsed = parseNvidiaSmiOutput(String(stdout || ''));
          if (parsed) {
            this.lastSmiReading = parsed;
          }
          resolve(parsed);
        },
      );
      child.stderr?.resume();
    }).finally(() => {
      this.inFlightSmi = null;
    });

    return this.inFlightSmi;
  }

  private initAdlx(): AdlxContext | null {
    if (this.adlxChecked) return this.adlx;
    this.adlxChecked = true;
    if (process.platform !== 'win32') return null;
    if (this.gpuNameHint && /nvidia/i.test(this.gpuNameHint) && !/amd|radeon/i.test(this.gpuNameHint)) {
      return null;
    }

    let koffi: any;
    try {
      koffi = require('koffi');
    } catch {
      return null;
    }

    const sysRoot = process.env['SystemRoot'] || 'C:\\Windows';
    const candidates = ['amdadlx64.dll', path.join(sysRoot, 'System32', 'amdadlx64.dll')];

    for (const dllPath of candidates) {
      let lib: any = null;
      let initialized = false;
      let ADLXTerminate: any = null;
      let gpuListHandle: any = null;
      let gpuListRelease: any = null;
      let perfHandle: any = null;
      let perfRelease: any = null;
      const gpus: AdlxGpuEntry[] = [];

      try {
        lib = koffi.load(dllPath);
        const ADLXInitialize = lib.func('int __cdecl ADLXInitialize(uint64 version, _Out_ void **ppSystem)');
        ADLXTerminate = lib.func('int __cdecl ADLXTerminate()');

        const sysOut: any[] = [null];
        const ver = 1n << 48n; // ADLX 1.0.0.0 — accepted by all ADLX 1.x / 2.x drivers
        let rc = ADLXInitialize(ver, sysOut);
        if (rc !== 0 || !sysOut[0]) {
          try {
            const ADLXInitIncompat = lib.func(
              'int __cdecl ADLXInitializeWithIncompatibleDriver(uint64 version, _Out_ void **ppSystem)',
            );
            rc = ADLXInitIncompat(ver, sysOut);
          } catch {}
        }
        if (rc !== 0 || !sysOut[0]) {
          if (!this.loggedAdlxInitFailure) {
            this.loggedAdlxInitFailure = true;
            console.warn(`[GpuPower] ADLX init failed (${dllPath}): rc=${rc}`);
          }
          try { lib.unload?.(); } catch {}
          continue;
        }
        initialized = true;

        const sys = sysOut[0];
        const sysVtbl = koffi.decode(koffi.decode(sys, 'void *'), koffi.array('void *', 12));
        const GetGPUs = koffi.decode(sysVtbl[1], koffi.proto('int __stdcall GV_ADLX_GetGPUs(void *pThis, _Out_ void **ppGPUs)'));
        const GetPerf = koffi.decode(
          sysVtbl[9],
          koffi.proto('int __stdcall GV_ADLX_GetPerf(void *pThis, _Out_ void **ppPerf)'),
        );

        const gpusOut: any[] = [null];
        const perfOut: any[] = [null];
        if (GetGPUs(sys, gpusOut) !== 0 || !gpusOut[0] || GetPerf(sys, perfOut) !== 0 || !perfOut[0]) {
          throw new Error('ADLX GetGPUs/GetPerf failed');
        }

        gpuListHandle = gpusOut[0];
        const gpuListVtbl = koffi.decode(koffi.decode(gpuListHandle, 'void *'), koffi.array('void *', 13));
        gpuListRelease = koffi.decode(gpuListVtbl[1], koffi.proto('long __stdcall GV_ADLX_ListRelease(void *pThis)'));
        const ListSize = koffi.decode(gpuListVtbl[3], koffi.proto('uint32 __stdcall GV_ADLX_ListSize(void *pThis)'));
        const ListAt = koffi.decode(
          gpuListVtbl[11],
          koffi.proto('int __stdcall GV_ADLX_ListAt(void *pThis, uint32 loc, _Out_ void **ppItem)'),
        );

        perfHandle = perfOut[0];
        const perfVtbl = koffi.decode(koffi.decode(perfHandle, 'void *'), koffi.array('void *', 20));
        perfRelease = koffi.decode(perfVtbl[1], koffi.proto('long __stdcall GV_ADLX_PerfRelease(void *pThis)'));
        const GetCurrentGPUMetrics = koffi.decode(
          perfVtbl[18],
          koffi.proto('int __stdcall GV_ADLX_GetCurrentGPUMetrics(void *pThis, void *pGPU, _Out_ void **ppMetrics)'),
        );

        const count = Math.min(16, Number(ListSize(gpuListHandle)) || 0);
        for (let i = 0; i < count; i++) {
          const gpuOut: any[] = [null];
          if (ListAt(gpuListHandle, i, gpuOut) !== 0 || !gpuOut[0]) continue;
          const hGpu = gpuOut[0];
          const gpuVtbl = koffi.decode(koffi.decode(hGpu, 'void *'), koffi.array('void *', 10));
          const gpuRelease = koffi.decode(gpuVtbl[1], koffi.proto('long __stdcall GV_ADLX_GpuRelease(void *pThis)'));
          const gpuTypeFn = koffi.decode(gpuVtbl[5], koffi.proto('int __stdcall GV_ADLX_GpuType(void *pThis, _Out_ int *type)'));
          const gpuNameFn = koffi.decode(
            gpuVtbl[7],
            koffi.proto('int __stdcall GV_ADLX_GpuName(void *pThis, _Out_ const char **name)'),
          );

          const typeOut = [0];
          const nameOut: any[] = [null];
          const isDiscrete = gpuTypeFn(hGpu, typeOut) === 0 && typeOut[0] === 2;
          const name = gpuNameFn(hGpu, nameOut) === 0 && typeof nameOut[0] === 'string' && nameOut[0].trim()
            ? nameOut[0].trim()
            : null;
          gpus.push({ handle: hGpu, release: gpuRelease, name, isDiscrete });
        }

        if (gpus.length === 0) {
          throw new Error('ADLX found no GPUs');
        }

        this.adlx = {
          lib,
          koffi,
          ADLXTerminate,
          perfHandle,
          perfRelease,
          GetCurrentGPUMetrics,
          gpuListHandle,
          gpuListRelease,
          gpus,
          metricsProtos: {
            release: koffi.proto('long __stdcall GV_ADLX_MRelease(void *pThis)'),
            usage: koffi.proto('int __stdcall GV_ADLX_MUsage(void *pThis, _Out_ double *data)'),
            temp: koffi.proto('int __stdcall GV_ADLX_MTemp(void *pThis, _Out_ double *data)'),
            hotspotTemp: koffi.proto('int __stdcall GV_ADLX_MHotspot(void *pThis, _Out_ double *data)'),
            power: koffi.proto('int __stdcall GV_ADLX_MPower(void *pThis, _Out_ double *data)'),
            totalBoardPower: koffi.proto('int __stdcall GV_ADLX_MTbp(void *pThis, _Out_ double *data)'),
          },
        };
        return this.adlx;
      } catch (err) {
        if (!this.loggedAdlxInitFailure) {
          this.loggedAdlxInitFailure = true;
          console.warn(`[GpuPower] ADLX load/init error (${dllPath}):`, err instanceof Error ? err.message : String(err));
        }
        for (const g of gpus) {
          try { g.release(g.handle); } catch {}
        }
        if (perfHandle && perfRelease) {
          try { perfRelease(perfHandle); } catch {}
        }
        if (gpuListHandle && gpuListRelease) {
          try { gpuListRelease(gpuListHandle); } catch {}
        }
        if (initialized && ADLXTerminate) {
          try { ADLXTerminate(); } catch {}
        }
        if (lib) {
          try { lib.unload?.(); } catch {}
        }
      }
    }

    return null;
  }

  private sampleAdlx(): GpuPowerReading | null {
    const adlx = this.initAdlx();
    if (!adlx) return null;

    let best: (GpuPowerReading & { isDiscrete: boolean }) | null = null;
    try {
      for (const gpu of adlx.gpus) {
        const mOut: any[] = [null];
        if (adlx.GetCurrentGPUMetrics(adlx.perfHandle, gpu.handle, mOut) !== 0 || !mOut[0]) {
          continue;
        }
        const m = mOut[0];
        let mRelease: any = null;
        try {
          const mVtbl = adlx.koffi.decode(adlx.koffi.decode(m, 'void *'), adlx.koffi.array('void *', 12));
          mRelease = adlx.koffi.decode(mVtbl[1], adlx.metricsProtos.release);
          const mUsage = adlx.koffi.decode(mVtbl[4], adlx.metricsProtos.usage);
          const mTemp = adlx.koffi.decode(mVtbl[7], adlx.metricsProtos.temp);
          const mHotspot = adlx.koffi.decode(mVtbl[8], adlx.metricsProtos.hotspotTemp);
          const mPower = adlx.koffi.decode(mVtbl[9], adlx.metricsProtos.power);
          const mTbp = adlx.koffi.decode(mVtbl[10], adlx.metricsProtos.totalBoardPower);

          let watts: number | null = null;
          const tbpOut = [0];
          if (mTbp(m, tbpOut) === 0 && Number.isFinite(tbpOut[0]) && tbpOut[0] >= 0 && tbpOut[0] < 2000) {
            watts = tbpOut[0];
          }
          if (watts === null || watts === 0) {
            const pwrOut = [0];
            if (mPower(m, pwrOut) === 0 && Number.isFinite(pwrOut[0]) && pwrOut[0] > 0 && pwrOut[0] < 2000) {
              watts = pwrOut[0];
            }
          }

          let loadPct: number | null = null;
          const usageOut = [0];
          if (mUsage(m, usageOut) === 0 && Number.isFinite(usageOut[0])) {
            loadPct = clampNumber(Math.round(usageOut[0]), 0, 100, 0);
          }

          let tempC: number | null = null;
          const tempOut = [0];
          if (mTemp(m, tempOut) === 0 && Number.isFinite(tempOut[0]) && tempOut[0] > 0 && tempOut[0] < 150) {
            tempC = Math.round(tempOut[0]);
          } else if (mHotspot(m, tempOut) === 0 && Number.isFinite(tempOut[0]) && tempOut[0] > 0 && tempOut[0] < 150) {
            tempC = Math.round(tempOut[0]);
          }

          if (watts === null) continue;
          if (watts === 0 && loadPct === null && tempC === null) continue;

          const candidate = {
            watts: Math.round(watts * 10) / 10,
            source: 'adlx' as const,
            loadPct,
            tempC,
            name: gpu.name || this.gpuNameHint,
            isDiscrete: gpu.isDiscrete,
          };

          if (
            !best ||
            (candidate.isDiscrete && !best.isDiscrete) ||
            (candidate.isDiscrete === best.isDiscrete && candidate.watts > best.watts)
          ) {
            best = candidate;
          }
        } finally {
          if (mRelease) {
            try { mRelease(m); } catch {}
          }
        }
      }
    } catch {
      return null;
    }

    if (!best) return null;
    return {
      watts: best.watts,
      source: best.source,
      loadPct: best.loadPct,
      tempC: best.tempC,
      name: best.name,
    };
  }

  private initAdl(): AdlContext | null {
    if (this.adlChecked) return this.adl;
    this.adlChecked = true;
    if (process.platform !== 'win32') return null;
    if (this.gpuNameHint && /nvidia/i.test(this.gpuNameHint) && !/amd|radeon/i.test(this.gpuNameHint)) {
      return null;
    }

    let koffi: any;
    try {
      koffi = require('koffi');
    } catch {
      return null;
    }

    for (const dllName of ['atiadlxx.dll', 'atiadlxy.dll']) {
      let lib: any = null;
      let mallocCb: any = null;
      try {
        const kernel32 = koffi.load('kernel32.dll');
        const GetProcessHeap = kernel32.func('void * __stdcall GetProcessHeap()');
        const HeapAlloc = kernel32.func('void * __stdcall HeapAlloc(void *hHeap, uint32 dwFlags, size_t dwBytes)');
        const hHeap = GetProcessHeap();

        lib = koffi.load(dllName);
        const ADL_MAIN_MALLOC_CALLBACK = koffi.proto('void * __stdcall ADL_MAIN_MALLOC_CALLBACK(int size)');
        mallocCb = koffi.register((size: number) => HeapAlloc(hHeap, 0x08, Math.max(1, size)), koffi.pointer(ADL_MAIN_MALLOC_CALLBACK));

        const ADL2_Main_Control_Create = lib.func(
          'int __cdecl ADL2_Main_Control_Create(ADL_MAIN_MALLOC_CALLBACK *callback, int iEnumConnectedAdapters, _Out_ void **context)',
        );
        const ADL2_Main_Control_Destroy = lib.func('int __cdecl ADL2_Main_Control_Destroy(void *context)');
        const ADL2_Adapter_NumberOfAdapters_Get = lib.func('int __cdecl ADL2_Adapter_NumberOfAdapters_Get(void *context, _Out_ int *lpNumAdapters)');
        const ADL2_Adapter_Active_Get = lib.func('int __cdecl ADL2_Adapter_Active_Get(void *context, int iAdapterIndex, _Out_ int *lpStatus)');
        const ADL2_Overdrive6_CurrentPower_Get = lib.func(
          'int __cdecl ADL2_Overdrive6_CurrentPower_Get(void *context, int iAdapterIndex, int iPowerType, _Out_ int *lpCurrentValue)',
        );

        const ADLSingleSensorData = koffi.struct('GV_ADLSingleSensorData', {
          supported: 'int',
          value: 'int',
        });
        const ADLPMLogDataOutput = koffi.struct('GV_ADLPMLogDataOutput', {
          size: 'int',
          sensors: koffi.array(ADLSingleSensorData, 256),
        });
        const ADL2_New_QueryPMLogData_Get = lib.func(
          'int __cdecl ADL2_New_QueryPMLogData_Get(void *context, int iAdapterIndex, _Inout_ GV_ADLPMLogDataOutput *lpPMLogDataOutput)',
        );

        const ctxPtr: any[] = [null];
        if (ADL2_Main_Control_Create(mallocCb, 1, ctxPtr) === 0 && ctxPtr[0]) {
          this.adl = {
            lib,
            koffi,
            contextHandle: ctxPtr[0],
            mallocCb,
            ADL2_Main_Control_Destroy,
            ADL2_Adapter_NumberOfAdapters_Get,
            ADL2_Adapter_Active_Get,
            ADL2_New_QueryPMLogData_Get,
            ADL2_Overdrive6_CurrentPower_Get,
            pmLogOutputType: ADLPMLogDataOutput,
          };
          return this.adl;
        }
      } catch (err) {
        if (!this.loggedAdlInitFailure) {
          this.loggedAdlInitFailure = true;
          console.warn(`[GpuPower] ADL2 load/init error (${dllName}):`, err instanceof Error ? err.message : String(err));
        }
      }
      if (mallocCb) {
        try { koffi.unregister(mallocCb); } catch {}
      }
      if (lib) {
        try { lib.unload?.(); } catch {}
      }
    }

    return null;
  }

  private sampleAdl(): GpuPowerReading | null {
    const adl = this.initAdl();
    if (!adl) return null;
    try {
      const numPtr = [0];
      if (adl.ADL2_Adapter_NumberOfAdapters_Get(adl.contextHandle, numPtr) !== 0 || numPtr[0] <= 0) {
        return null;
      }

      const count = Math.min(64, numPtr[0]);
      const outputSize = adl.koffi.sizeof(adl.pmLogOutputType);
      let best: GpuPowerReading | null = null;

      for (let i = 0; i < count; i++) {
        const activePtr = [0];
        if (adl.ADL2_Adapter_Active_Get(adl.contextHandle, i, activePtr) !== 0 || activePtr[0] === 0) {
          continue;
        }

        let candidate: GpuPowerReading | null = null;
        const sensors = new Array(256).fill(null).map(() => ({ supported: 0, value: 0 }));
        const pmOut = { size: outputSize, sensors };
        if (adl.ADL2_New_QueryPMLogData_Get(adl.contextHandle, i, pmOut) === 0) {
          candidate = parseAdlPmLogSensors(pmOut.sensors, this.gpuNameHint);
        }

        // Overdrive 6 fallback (value in 1/256 Watts)
        if (!candidate) {
          try {
            const odPowerPtr = [0];
            if (adl.ADL2_Overdrive6_CurrentPower_Get(adl.contextHandle, i, 0, odPowerPtr) === 0 && odPowerPtr[0] > 0) {
              const watts = Math.round((odPowerPtr[0] / 256) * 10) / 10;
              if (watts >= 0 && watts < 2000) {
                candidate = {
                  watts,
                  source: 'adlx',
                  loadPct: null,
                  tempC: null,
                  name: this.gpuNameHint,
                };
              }
            }
          } catch {}
        }

        if (candidate && (!best || candidate.watts > best.watts)) {
          best = candidate;
        }
      }
      return best;
    } catch {
      return null;
    }
  }

  private initIgcl(): IgclContext | null {
    if (this.igclChecked) return this.igcl;
    this.igclChecked = true;
    if (process.platform !== 'win32') return null;

    let koffi: any;
    try {
      koffi = require('koffi');
    } catch {
      return null;
    }

    let lib: any = null;
    try {
      lib = koffi.load('ControlLib.dll');
      const ctl_init_args_t = koffi.struct('GV_ctl_init_args_t', {
        Size: 'uint32',
        Version: 'uint8',
        AppVersion: 'uint32',
        flags: 'uint32',
        SupportedVersion: 'uint32',
        ApplicationUID: koffi.array('uint8', 16),
      });
      const ctl_power_energy_counter_t = koffi.struct('GV_ctl_power_energy_counter_t', {
        Size: 'uint32',
        Version: 'uint8',
        energy: 'uint64',
        timestamp: 'uint64',
      });

      const ctlInit = lib.func('int __cdecl ctlInit(_Inout_ GV_ctl_init_args_t *pInitDesc, _Out_ void **phAPIHandle)');
      const ctlClose = lib.func('int __cdecl ctlClose(void *hAPIHandle)');
      const ctlEnumerateDevices = lib.func('int __cdecl ctlEnumerateDevices(void *hAPIHandle, _Inout_ uint32 *pCount, _Out_ void **phDevices)');
      const ctlEnumPowerDomains = lib.func('int __cdecl ctlEnumPowerDomains(void *hDeviceAdapter, _Inout_ uint32 *pCount, _Out_ void **phPower)');
      const ctlPowerGetEnergyCounter = lib.func(
        'int __cdecl ctlPowerGetEnergyCounter(void *hPower, _Inout_ GV_ctl_power_energy_counter_t *pEnergyCounter)',
      );

      const initArgs = {
        Size: koffi.sizeof(ctl_init_args_t),
        Version: 0,
        AppVersion: 0x00010000,
        flags: 0,
        SupportedVersion: 0,
        ApplicationUID: new Array(16).fill(0),
      };
      const apiPtr: any[] = [null];
      if (ctlInit(initArgs, apiPtr) !== 0 || !apiPtr[0]) {
        try { lib.unload?.(); } catch {}
        return null;
      }

      const apiHandle = apiPtr[0];
      const devCount = [0];
      if (ctlEnumerateDevices(apiHandle, devCount, null) !== 0 || devCount[0] <= 0) {
        try { ctlClose(apiHandle); } catch {}
        try { lib.unload?.(); } catch {}
        return null;
      }
      const nDevs = Math.min(8, devCount[0]);
      const devHandles = new Array(nDevs).fill(null);
      if (ctlEnumerateDevices(apiHandle, devCount, devHandles) !== 0) {
        try { ctlClose(apiHandle); } catch {}
        try { lib.unload?.(); } catch {}
        return null;
      }

      const domains: IgclDomainState[] = [];
      for (const dev of devHandles) {
        if (!dev) continue;
        const domCount = [0];
        if (ctlEnumPowerDomains(dev, domCount, null) !== 0 || domCount[0] <= 0) continue;
        const nDoms = Math.min(8, domCount[0]);
        const domHandles = new Array(nDoms).fill(null);
        if (ctlEnumPowerDomains(dev, domCount, domHandles) !== 0) continue;
        for (const hDom of domHandles) {
          if (hDom) {
            domains.push({
              handle: hDom,
              lastEnergyUj: null,
              lastTimestampUs: null,
              lastWatts: null,
            });
          }
        }
      }

      if (domains.length === 0) {
        try { ctlClose(apiHandle); } catch {}
        try { lib.unload?.(); } catch {}
        return null;
      }

      this.igcl = {
        lib,
        koffi,
        apiHandle,
        ctlClose,
        ctlPowerGetEnergyCounter,
        domains,
        energyCounterType: ctl_power_energy_counter_t,
      };
      return this.igcl;
    } catch {
      if (lib) {
        try { lib.unload?.(); } catch {}
      }
      return null;
    }
  }

  private sampleIgcl(): GpuPowerReading | null {
    const igcl = this.initIgcl();
    if (!igcl) return null;

    try {
      const structSize = igcl.koffi.sizeof(igcl.energyCounterType);
      let bestWatts: number | null = null;

      for (const dom of igcl.domains) {
        const counter = {
          Size: structSize,
          Version: 0,
          energy: 0n,
          timestamp: 0n,
        };
        if (igcl.ctlPowerGetEnergyCounter(dom.handle, counter) !== 0) continue;
        const curEnergy = BigInt(counter.energy);
        const curTs = BigInt(counter.timestamp);

        if (dom.lastEnergyUj !== null && dom.lastTimestampUs !== null && curTs > dom.lastTimestampUs && curEnergy >= dom.lastEnergyUj) {
          const dEnergy = Number(curEnergy - dom.lastEnergyUj); // microjoules
          const dTime = Number(curTs - dom.lastTimestampUs); // microseconds
          if (dTime > 0) {
            const watts = dEnergy / dTime; // uJ / us === W
            if (Number.isFinite(watts) && watts >= 0 && watts <= 1000) {
              dom.lastWatts = Math.round(watts * 10) / 10;
            }
          }
        }

        dom.lastEnergyUj = curEnergy;
        dom.lastTimestampUs = curTs;

        if (dom.lastWatts !== null && (bestWatts === null || dom.lastWatts > bestWatts)) {
          bestWatts = dom.lastWatts;
        }
      }

      if (bestWatts !== null) {
        return {
          watts: bestWatts,
          source: 'igcl',
          loadPct: null,
          tempC: null,
          name: this.gpuNameHint,
        };
      }
    } catch {}

    return null;
  }

  private sampleHwinfoGpu(): GpuPowerReading | null {
    const hwinfo = readHwinfoSensors();
    if (!hwinfo) return null;

    let powerW: number | null = null;
    let loadPct: number | null = null;
    let tempC: number | null = null;
    let sensorName: string | null = null;

    for (const r of hwinfo.readings) {
      const isGpu = /gpu/i.test(r.sensorName) || /gpu/i.test(r.label);
      if (!isGpu) continue;
      if (r.readingType === SENSOR_TYPE_POWER && (r.unit === 'W' || r.unit === '')) {
        if (/gpu\s*(power|package|chip|total|asic)/i.test(r.label) && !/limit|rail|fan/i.test(r.label)) {
          if (powerW === null && Number.isFinite(r.value) && r.value >= 0 && r.value <= 2000) {
            powerW = r.value;
            sensorName = r.sensorName || this.gpuNameHint;
          }
        }
      } else if (r.readingType === SENSOR_TYPE_USAGE && /gpu\s*(core|d3d\s*3d)\s*load|gpu\s*utilization/i.test(r.label)) {
        if (loadPct === null) loadPct = clampNumber(r.value, 0, 100, 0);
      } else if (r.readingType === SENSOR_TYPE_TEMP && /gpu\s*(temperature|core|edge)/i.test(r.label)) {
        if (tempC === null && r.value > 0 && r.value < 150) tempC = Math.round(r.value);
      }
    }

    if (powerW === null) return null;
    return {
      watts: Math.round(powerW * 10) / 10,
      source: 'hwinfo',
      loadPct,
      tempC,
      name: sensorName || this.gpuNameHint,
    };
  }

  private initPdhGpu(): PdhGpuContext | null {
    if (this.pdhGpuChecked) return this.pdhGpu;
    this.pdhGpuChecked = true;
    if (process.platform !== 'win32') return null;

    let koffi: any;
    try {
      koffi = require('koffi');
    } catch {
      return null;
    }

    let lib: any = null;
    let queryHandle: any = null;
    let PdhCloseQuery: any = null;
    try {
      lib = koffi.load('pdh.dll');
      const PdhOpenQueryW = lib.func('uint32 __stdcall PdhOpenQueryW(void *szDataSource, uintptr dwUserData, _Out_ void **phQuery)');
      const PdhAddEnglishCounterW = lib.func(
        'uint32 __stdcall PdhAddEnglishCounterW(void *hQuery, str16 szFullCounterPath, uintptr dwUserData, _Out_ void **phCounter)',
      );
      const PdhCollectQueryData = lib.func('uint32 __stdcall PdhCollectQueryData(void *hQuery)');
      const PdhGetFormattedCounterArrayW = lib.func(
        'uint32 __stdcall PdhGetFormattedCounterArrayW(void *hCounter, uint32 dwFormat, _Inout_ uint32 *lpdwBufferSize, _Out_ uint32 *lpdwItemCount, void *ItemBuffer)',
      );
      PdhCloseQuery = lib.func('uint32 __stdcall PdhCloseQuery(void *hQuery)');

      const qOut: any[] = [null];
      if (PdhOpenQueryW(null, 0, qOut) !== 0 || !qOut[0]) {
        try { lib.unload?.(); } catch {}
        return null;
      }
      queryHandle = qOut[0];

      const cOut: any[] = [null];
      if (PdhAddEnglishCounterW(queryHandle, '\\GPU Engine(*)\\Utilization Percentage', 0, cOut) !== 0 || !cOut[0]) {
        try { PdhCloseQuery(queryHandle); } catch {}
        try { lib.unload?.(); } catch {}
        return null;
      }

      const itemStruct = koffi.struct('GV_PDH_FMT_COUNTERVALUE_ITEM_W', {
        szName: 'str16',
        CStatus: 'uint32',
        doubleValue: 'double',
      });
      const primed = PdhCollectQueryData(queryHandle) === 0;

      this.pdhGpu = {
        lib,
        koffi,
        queryHandle,
        counterHandle: cOut[0],
        PdhCollectQueryData,
        PdhGetFormattedCounterArrayW,
        PdhCloseQuery,
        itemStruct,
        itemSize: koffi.sizeof(itemStruct),
        primed,
      };
      return this.pdhGpu;
    } catch {
      if (queryHandle && PdhCloseQuery) {
        try { PdhCloseQuery(queryHandle); } catch {}
      }
      if (lib) {
        try { lib.unload?.(); } catch {}
      }
      return null;
    }
  }

  private samplePdhGpuLoad(): number | null {
    const pdh = this.initPdhGpu();
    if (!pdh) return null;

    const PDH_FMT_DOUBLE = 0x00000200;
    const PDH_MORE_DATA = 0x800007d2;
    try {
      if (pdh.PdhCollectQueryData(pdh.queryHandle) !== 0) return null;
      if (!pdh.primed) {
        pdh.primed = true;
        return null;
      }

      const bufSize = [0];
      const itemCount = [0];
      let rc = pdh.PdhGetFormattedCounterArrayW(pdh.counterHandle, PDH_FMT_DOUBLE, bufSize, itemCount, null);
      if (rc !== PDH_MORE_DATA || bufSize[0] <= 0 || itemCount[0] <= 0) {
        return null;
      }

      const buf = Buffer.alloc(bufSize[0]);
      rc = pdh.PdhGetFormattedCounterArrayW(pdh.counterHandle, PDH_FMT_DOUBLE, bufSize, itemCount, buf);
      if (rc !== 0) return null;

      // Aggregate per (luid, engtype) like Windows Task Manager and take the highest active engine
      const byLuidEngine = new Map<string, number>();
      const n = Math.min(2048, itemCount[0]);
      for (let i = 0; i < n; i++) {
        const item = pdh.koffi.decode(buf, i * pdh.itemSize, pdh.itemStruct);
        if (item.CStatus !== 0 || !Number.isFinite(item.doubleValue) || item.doubleValue <= 0) continue;
        const name = String(item.szName || '');
        const luidMatch = name.match(/luid_0x[0-9a-f]+_0x[0-9a-f]+/i)?.[0] || 'gpu0';
        const engMatch = name.match(/engtype_([a-z0-9_]+)/i)?.[1] || 'other';
        const key = `${luidMatch}:${engMatch}`;
        byLuidEngine.set(key, (byLuidEngine.get(key) ?? 0) + item.doubleValue);
      }

      let maxPct = 0;
      for (const pct of byLuidEngine.values()) {
        if (pct > maxPct) maxPct = pct;
      }
      return clampNumber(Math.round(maxPct), 0, 100, 0);
    } catch {
      return null;
    }
  }

  public async sample(): Promise<GpuPowerReading> {
    // 1. NVIDIA NVML (direct user-mode DLL)
    const nvml = this.sampleNvml();
    if (nvml) return nvml;

    // 2. NVIDIA nvidia-smi async fallback (throttled >= 2s)
    const smi = await this.sampleNvidiaSmi();
    if (smi) return smi;

    // 3. AMD ADLX (amdadlx64.dll — required for RDNA 4 / RX 9070 series & modern Adrenalin)
    const adlx = this.sampleAdlx();
    if (adlx) return adlx;

    // 4. AMD ADL2 fallback (atiadlxx.dll)
    const adl = this.sampleAdl();
    if (adl) return adl;

    // 4. Intel IGCL (ControlLib.dll)
    const igcl = this.sampleIgcl();
    if (igcl) return igcl;

    // 5. Optional HWiNFO Shared Memory
    const hwinfo = this.sampleHwinfoGpu();
    if (hwinfo) return hwinfo;

    // 6. Cached LHM / OHM WMI GPU Power Sensor (never blocks 1s tick)
    void maybeRefreshLhmSensors(false);
    const lhm = getCachedLhmSensors();
    if (lhm && lhm.gpuPowerWatts !== null) {
      return {
        watts: Math.round(lhm.gpuPowerWatts * 10) / 10,
        source: 'lhm_wmi',
        loadPct: lhm.gpuLoadPct,
        tempC: lhm.gpuTempC !== null ? Math.round(lhm.gpuTempC) : null,
        name: this.gpuNameHint,
      };
    }

    // 7. Clean fallback when no GPU power telemetry source is available (e.g. AMD PRO Edition)
    const estTdp = this.estimateGpuTdpFromName(this.gpuNameHint);
    if (estTdp > 0) {
      const loadPct = lhm?.gpuLoadPct ?? this.samplePdhGpuLoad();
      const effectiveLoad = loadPct ?? 0;
      const idle = Math.max(5, estTdp * 0.08);
      const estW = idle + (estTdp - idle) * (effectiveLoad / 100);
      return {
        watts: Math.round(estW * 10) / 10,
        source: 'estimated',
        loadPct,
        tempC: lhm?.gpuTempC !== null && lhm?.gpuTempC !== undefined ? Math.round(lhm.gpuTempC) : null,
        name: this.gpuNameHint,
      };
    }

    return {
      watts: 0,
      source: 'unavailable',
      loadPct: null,
      tempC: null,
      name: this.gpuNameHint,
    };
  }

  private estimateGpuTdpFromName(name: string | null): number {
    if (!name) return 0;
    if (/5090/i.test(name)) return 550;
    if (/4090|7900\s*xtx/i.test(name)) return 400;
    if (/5080/i.test(name)) return 360;
    if (/4080|3090|7900\s*xt|6900|6950/i.test(name)) return 320;
    if (/9070\s*xt|5070\s*ti/i.test(name)) return 300;
    if (/4070\s*ti|3080|7800|6800/i.test(name)) return 260;
    if (/9070|5070/i.test(name)) return 230;
    if (/4070|3070|7700|6700/i.test(name)) return 200;
    if (/9060\s*xt|5060\s*ti/i.test(name)) return 180;
    if (/9060|5060|4060|3060|7600|6600|arc\s*a7/i.test(name)) return 150;
    if (/3050|1660|1650|6500|6400/i.test(name)) return 90;
    if (/radeon\(tm\)\s*graphics|uhd\s*graphics|iris|vega/i.test(name)) return 15;
    return 0;
  }

  public dispose(): void {
    if (this.nvml) {
      try {
        if (this.nvml.initialized) this.nvml.nvmlShutdown();
      } catch {}
      try {
        this.nvml.lib.unload?.();
      } catch {}
      this.nvml = null;
      this.nvmlChecked = false;
    }

    if (this.adlx) {
      for (const g of this.adlx.gpus) {
        try { g.release(g.handle); } catch {}
      }
      try { this.adlx.perfRelease(this.adlx.perfHandle); } catch {}
      try { this.adlx.gpuListRelease(this.adlx.gpuListHandle); } catch {}
      try { this.adlx.ADLXTerminate(); } catch {}
      try { this.adlx.lib.unload?.(); } catch {}
      this.adlx = null;
      this.adlxChecked = false;
    }

    if (this.adl) {
      try {
        if (this.adl.contextHandle) {
          this.adl.ADL2_Main_Control_Destroy(this.adl.contextHandle);
        }
      } catch {}
      try {
        if (this.adl.mallocCb) {
          this.adl.koffi.unregister(this.adl.mallocCb);
        }
      } catch {}
      try {
        this.adl.lib.unload?.();
      } catch {}
      this.adl = null;
      this.adlChecked = false;
    }

    if (this.igcl) {
      try {
        if (this.igcl.apiHandle) {
          this.igcl.ctlClose(this.igcl.apiHandle);
        }
      } catch {}
      try {
        this.igcl.lib.unload?.();
      } catch {}
      this.igcl = null;
      this.igclChecked = false;
    }

    if (this.pdhGpu) {
      try {
        if (this.pdhGpu.queryHandle) {
          this.pdhGpu.PdhCloseQuery(this.pdhGpu.queryHandle);
        }
      } catch {}
      try {
        this.pdhGpu.lib.unload?.();
      } catch {}
      this.pdhGpu = null;
      this.pdhGpuChecked = false;
    }
  }
}
