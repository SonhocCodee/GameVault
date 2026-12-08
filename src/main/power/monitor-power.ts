import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import electronModule from 'electron';
import type { DatabaseSync } from 'node:sqlite';
import {
  computeMonitorBrightnessWatts,
  estimateMonitorWattsHeuristic,
  sanitizeMonitorKey,
  type MonitorProfile,
  type PowerSensorSource,
} from '../../shared/power.ts';
import { lookupMonitorPreset } from '../../shared/monitor-presets.ts';
import {
  getDb,
  getStoredMonitorProfile,
  setMonitorManualWattsDb,
  upsertMonitorProfile,
} from '../db.ts';
import { getValidSessionToken, getWorkerBaseUrl } from '../auth.ts';

const require = createRequire(import.meta.url);
const electron = (typeof electronModule === 'object' && electronModule !== null ? electronModule : {}) as any;

const DDC_POLL_INTERVAL_MS = 12_000;
const DDC_QUIET_POLL_INTERVAL_MS = 30_000;
const WMI_BRIGHTNESS_QUIET_POLL_INTERVAL_MS = 120_000;
const WM_POWERBROADCAST = 0x0218;
const PBT_POWERSETTINGCHANGE = 0x8013;
const DEVICE_NOTIFY_WINDOW_HANDLE = 0x00000000;

// GUID_CONSOLE_DISPLAY_STATE {6FE69556-704A-47A0-8F24-C28D936FDA47}
const GUID_CONSOLE_DISPLAY_STATE = Buffer.from([
  0x56, 0x95, 0xe6, 0x6f,
  0x4a, 0x70,
  0xa0, 0x47,
  0x8f, 0x24, 0xc2, 0x8d, 0x93, 0x6f, 0xda, 0x47,
]);

export type MonitorDisplayState = 'on' | 'off' | 'standby' | 'dimmed';

export interface ScreenDisplayInfo {
  id: number;
  label?: string;
  bounds: { x: number; y: number; width: number; height: number };
  size: { width: number; height: number };
  scaleFactor?: number;
  displayFrequency?: number;
  internal?: boolean;
}

export interface WmiMonitorRecord {
  instanceName: string;
  manufacturer: string;
  productCode: string;
  friendlyName: string;
  serialNumber: string;
  diagonalInches: number | null;
  isLaptopInternal: boolean;
  wmiBrightnessPct: number | null;
}

export interface DdcMonitorReading {
  index: number;
  deviceName: string;
  bounds: { left: number; top: number; right: number; bottom: number };
  ddcSupported: boolean;
  brightnessPct: number | null;
  vcpDisplayState: MonitorDisplayState | null;
}

export interface MonitorPowerSnapshot {
  monitors: MonitorProfile[];
  totalMonitorWatts: number;
  primarySource: PowerSensorSource;
  primaryBrightnessPct: number | null;
  overallDisplayState: MonitorDisplayState;
}

export interface MonitorPowerManagerOptions {
  db?: DatabaseSync;
  fetchImpl?: typeof fetch;
  getWorkerBaseUrl?: () => string;
  getAuthToken?: () => Promise<string | null>;
  wmiProvider?: () => Promise<WmiMonitorRecord[]>;
  wmiBrightnessProvider?: () => Promise<Map<string, number>>;
  ddcProvider?: (skipIndices?: Set<number>) => DdcMonitorReading[];
  screenProvider?: () => ScreenDisplayInfo[];
  activePathsProvider?: () => Set<string> | null;
  nowFn?: () => number;
}

export function decodeEdidUint16Array(values: unknown): string {
  if (!Array.isArray(values)) {
    if (typeof values === 'string') return values.replace(/\0.*$/, '').trim();
    return '';
  }
  let out = '';
  for (const v of values) {
    const code = Number(v);
    if (!Number.isFinite(code) || code <= 0) break;
    if (code >= 32 && code <= 0xffff) {
      out += String.fromCharCode(code);
    }
  }
  return out.trim();
}

export function computeDiagonalInches(
  widthCm: number | null | undefined,
  heightCm: number | null | undefined,
): number | null {
  const w = Number(widthCm);
  const h = Number(heightCm);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || w > 300 || h > 300) {
    return null;
  }
  return Math.round((Math.hypot(w, h) / 2.54) * 10) / 10;
}

export function buildMonitorKey(
  manufacturer: string,
  productCode: string,
  friendlyName: string,
): { monitorKey: string; isSynthetic: boolean } {
  const mfg = (manufacturer || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
  const prod = (productCode || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
  const combined = sanitizeMonitorKey(`${mfg}${prod}`);
  if (combined) {
    return { monitorKey: combined, isSynthetic: false };
  }

  const fromName = sanitizeMonitorKey(
    (friendlyName || '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32),
  );
  if (fromName) {
    return { monitorKey: fromName, isSynthetic: false };
  }

  return { monitorKey: 'VIRTUAL_DISPLAY', isSynthetic: true };
}

const KNOWN_DUMMY_OR_VIRTUAL_KEYS = new Set([
  'BBC0104', // HDP-V104 HDMI dummy plug
  'TMV0000', // TeamViewer Virtual
  'MTT1337', // Virtual Display Driver
  'PSC0001', // Parsec VDD
  'LNX0000',
]);

const DUMMY_OR_VIRTUAL_NAME_PATTERNS: readonly RegExp[] = [
  /\bHDP[-_\s]?V\d+/i,
  /\b(HDMI|DP|VGA|DVI)?[\s_-]*DUMMY(\s*PLUG)?\b/i,
  /\b(HEADLESS|GHOST\s*DISPLAY|VIRTUAL\s*DISPLAY|PARSEC\s*VDD|IDD\s*SAMPLE|SPACEDESK|SUNSHINE\s*VIRTUAL|VDD\s*BY\s*MTT|SUDOMAKER)\b/i,
];

/**
 * Normalizes a WMI `InstanceName` or Windows `QueryDisplayConfig` target device path
 * so both formats match (e.g. `display\xmi27a1\7&224dc68&1&uid264`).
 */
export function normalizeDisplayDevicePath(raw: string): string {
  if (typeof raw !== 'string') return '';
  let normalized = raw.trim().toLowerCase();
  if (!normalized) return '';
  normalized = normalized.replace(/^\\\\[?.]\\/, '');
  normalized = normalized.replace(/#\{[0-9a-f-]+\}$/i, '');
  normalized = normalized.replace(/#/g, '\\');
  normalized = normalized.replace(/_\d+$/, '');
  return normalized;
}

/**
 * Detects known HDMI/DP dummy plugs and virtual display adapters so they are excluded from power draw.
 */
export function isDummyOrVirtualMonitor(
  wmi: Pick<WmiMonitorRecord, 'manufacturer' | 'productCode' | 'friendlyName' | 'instanceName'>,
): boolean {
  const { monitorKey } = buildMonitorKey(wmi.manufacturer, wmi.productCode, wmi.friendlyName);
  if (KNOWN_DUMMY_OR_VIRTUAL_KEYS.has(monitorKey)) {
    return true;
  }
  const friendly = (wmi.friendlyName || '').trim();
  const instance = (wmi.instanceName || '').trim();
  for (const pattern of DUMMY_OR_VIRTUAL_NAME_PATTERNS) {
    if ((friendly && pattern.test(friendly)) || (instance && pattern.test(instance))) {
      return true;
    }
  }
  return false;
}

function encodePsScript(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function isInternalVideoOutput(tech: number): boolean {
  // D3DKMDT_VIDEO_OUTPUT_TECHNOLOGY: 7 = LVDS, 11 = DisplayPortEmbedded, 13 = UDIEmbedded, 0x80000000 = Internal
  return tech === 7 || tech === 11 || tech === 13 || tech === 0x80000000 || tech === -2147483648;
}

export function parseWmiMonitorJson(jsonStr: string): WmiMonitorRecord[] {
  if (!jsonStr || !jsonStr.trim()) return [];
  let raw: any;
  try {
    raw = JSON.parse(jsonStr.trim());
  } catch {
    return [];
  }

  const ids = Array.isArray(raw?.ids) ? raw.ids : raw?.ids ? [raw.ids] : [];
  const params = Array.isArray(raw?.params) ? raw.params : raw?.params ? [raw.params] : [];
  const conn = Array.isArray(raw?.conn) ? raw.conn : raw?.conn ? [raw.conn] : [];
  const bright = Array.isArray(raw?.bright) ? raw.bright : raw?.bright ? [raw.bright] : [];

  const paramsByInst = new Map<string, any>();
  for (const p of params) {
    if (p?.InstanceName) paramsByInst.set(String(p.InstanceName).toLowerCase(), p);
  }
  const connByInst = new Map<string, number>();
  for (const c of conn) {
    if (c?.InstanceName && c?.VideoOutputTechnology != null) {
      connByInst.set(String(c.InstanceName).toLowerCase(), Number(c.VideoOutputTechnology));
    }
  }
  const brightByInst = new Map<string, number>();
  for (const b of bright) {
    if (b?.InstanceName && b?.CurrentBrightness != null) {
      const pct = Number(b.CurrentBrightness);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        brightByInst.set(String(b.InstanceName).toLowerCase(), Math.round(pct));
      }
    }
  }

  const results: WmiMonitorRecord[] = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (!id) continue;
    const instanceName = String(id.InstanceName || `WMI_${i}`);
    const keyLower = instanceName.toLowerCase();
    const manufacturer = decodeEdidUint16Array(id.ManufacturerName);
    const productCode = decodeEdidUint16Array(id.ProductCodeID);
    const friendlyName = decodeEdidUint16Array(id.UserFriendlyName);
    const serialNumber = decodeEdidUint16Array(id.SerialNumberID);

    const param = paramsByInst.get(keyLower);
    const diagonalInches = param
      ? computeDiagonalInches(param.MaxHorizontalImageSize, param.MaxVerticalImageSize)
      : null;

    const tech = connByInst.get(keyLower);
    const wmiBrightnessPct = brightByInst.has(keyLower) ? brightByInst.get(keyLower)! : null;
    const isLaptopInternal =
      (tech !== undefined && isInternalVideoOutput(tech)) || wmiBrightnessPct !== null;

    results.push({
      instanceName,
      manufacturer,
      productCode,
      friendlyName: friendlyName || `${manufacturer} ${productCode}`.trim() || 'Display',
      serialNumber,
      diagonalInches,
      isLaptopInternal,
      wmiBrightnessPct,
    });
  }

  return results;
}

async function queryWmiMonitorsFromPowerShell(): Promise<WmiMonitorRecord[]> {
  if (process.platform !== 'win32') return [];

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$ids = @(Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorID | Where-Object { $_.Active -ne $false })
$params = @(Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorBasicDisplayParams)
$conn = @(Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorConnectionParams)
$bright = @(Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorBrightness)
[pscustomobject]@{
  ids = @($ids | ForEach-Object {
    [ordered]@{
      InstanceName = "$($_.InstanceName)"
      ManufacturerName = $_.ManufacturerName
      ProductCodeID = $_.ProductCodeID
      UserFriendlyName = $_.UserFriendlyName
      SerialNumberID = $_.SerialNumberID
    }
  })
  params = @($params | ForEach-Object {
    [ordered]@{
      InstanceName = "$($_.InstanceName)"
      MaxHorizontalImageSize = [int]$_.MaxHorizontalImageSize
      MaxVerticalImageSize = [int]$_.MaxVerticalImageSize
    }
  })
  conn = @($conn | ForEach-Object {
    [ordered]@{
      InstanceName = "$($_.InstanceName)"
      VideoOutputTechnology = [int64]$_.VideoOutputTechnology
    }
  })
  bright = @($bright | ForEach-Object {
    [ordered]@{
      InstanceName = "$($_.InstanceName)"
      CurrentBrightness = [int]$_.CurrentBrightness
    }
  })
} | ConvertTo-Json -Depth 4 -Compress
`.trim();

  const encoded = encodePsScript(psScript);
  return new Promise<WmiMonitorRecord[]>((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: 10000, windowsHide: true },
      (err, stdout) => {
        if (err && !stdout) {
          resolve([]);
          return;
        }
        resolve(parseWmiMonitorJson(String(stdout || '')));
      },
    );
    child.stderr?.resume();
  });
}

async function queryWmiBrightnessOnlyFromPowerShell(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (process.platform !== 'win32') return map;

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$bright = @(Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorBrightness)
@($bright | ForEach-Object {
  [ordered]@{
    InstanceName = "$($_.InstanceName)"
    CurrentBrightness = [int]$_.CurrentBrightness
  }
}) | ConvertTo-Json -Depth 3 -Compress
`.trim();

  const encoded = encodePsScript(psScript);
  return new Promise<Map<string, number>>((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: 6000, windowsHide: true },
      (err, stdout) => {
        if (err && !stdout) {
          resolve(map);
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout || '').trim() || '[]');
          const rows = Array.isArray(parsed) ? parsed : [parsed];
          for (const r of rows) {
            if (r?.InstanceName && r?.CurrentBrightness != null) {
              const pct = Number(r.CurrentBrightness);
              if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
                map.set(String(r.InstanceName).toLowerCase(), Math.round(pct));
              }
            }
          }
        } catch {}
        resolve(map);
      },
    );
    child.stderr?.resume();
  });
}

interface Win32DdcBindings {
  koffi: any;
  EnumDisplayMonitors: any;
  GetMonitorInfoW: any;
  GetNumberOfPhysicalMonitorsFromHMONITOR: any;
  GetPhysicalMonitorsFromHMONITOR: any;
  GetMonitorBrightness: any;
  GetVCPFeatureAndVCPFeatureReply: any;
  DestroyPhysicalMonitors: any;
  MONITORENUMPROC: any;
  MONITORINFOEXW: any;
  PHYSICAL_MONITOR: any;
  monitorInfoSize: number;
}

let cachedDdcBindings: Win32DdcBindings | null | undefined;

function getWin32DdcBindings(): Win32DdcBindings | null {
  if (cachedDdcBindings !== undefined) return cachedDdcBindings;
  if (process.platform !== 'win32') {
    cachedDdcBindings = null;
    return null;
  }

  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const dxva2 = koffi.load('dxva2.dll');

    const RECT = koffi.struct('GV_MON_RECT', {
      left: 'int32',
      top: 'int32',
      right: 'int32',
      bottom: 'int32',
    });

    const MONITORINFOEXW = koffi.struct('GV_MONITORINFOEXW', {
      cbSize: 'uint32',
      rcMonitor: RECT,
      rcWork: RECT,
      dwFlags: 'uint32',
      szDevice: koffi.array('char16_t', 32, 'String'),
    });

    const PHYSICAL_MONITOR = koffi.struct('GV_PHYSICAL_MONITOR', {
      hPhysicalMonitor: 'void *',
      szPhysicalMonitorDescription: koffi.array('char16_t', 128, 'String'),
    });

    const MONITORENUMPROC = koffi.proto(
      'bool __stdcall GV_MONITORENUMPROC(void *hMonitor, void *hdcMonitor, void *lprcMonitor, uintptr_t dwData)',
    );

    const EnumDisplayMonitors = user32.func(
      'bool __stdcall EnumDisplayMonitors(void *hdc, void *lprcClip, GV_MONITORENUMPROC *lpfnEnum, uintptr_t dwData)',
    );
    const GetMonitorInfoW = user32.func(
      'bool __stdcall GetMonitorInfoW(void *hMonitor, _Inout_ GV_MONITORINFOEXW *lpmi)',
    );

    const GetNumberOfPhysicalMonitorsFromHMONITOR = dxva2.func(
      'bool __stdcall GetNumberOfPhysicalMonitorsFromHMONITOR(void *hMonitor, _Out_ uint32 *pdwNumberOfPhysicalMonitors)',
    );
    const GetPhysicalMonitorsFromHMONITOR = dxva2.func(
      'bool __stdcall GetPhysicalMonitorsFromHMONITOR(void *hMonitor, uint32 dwPhysicalMonitorArraySize, _Out_ GV_PHYSICAL_MONITOR *pPhysicalMonitorArray)',
    );
    const GetMonitorBrightness = dxva2.func(
      'bool __stdcall GetMonitorBrightness(void *hMonitor, _Out_ uint32 *pdwMinimumBrightness, _Out_ uint32 *pdwCurrentBrightness, _Out_ uint32 *pdwMaximumBrightness)',
    );
    const GetVCPFeatureAndVCPFeatureReply = dxva2.func(
      'bool __stdcall GetVCPFeatureAndVCPFeatureReply(void *hMonitor, uint8 bVCPCode, _Out_ uint32 *pvct, _Out_ uint32 *pdwCurrentValue, _Out_ uint32 *pdwMaximumValue)',
    );
    const DestroyPhysicalMonitors = dxva2.func(
      'bool __stdcall DestroyPhysicalMonitors(uint32 dwPhysicalMonitorArraySize, GV_PHYSICAL_MONITOR *pPhysicalMonitorArray)',
    );

    cachedDdcBindings = {
      koffi,
      EnumDisplayMonitors,
      GetMonitorInfoW,
      GetNumberOfPhysicalMonitorsFromHMONITOR,
      GetPhysicalMonitorsFromHMONITOR,
      GetMonitorBrightness,
      GetVCPFeatureAndVCPFeatureReply,
      DestroyPhysicalMonitors,
      MONITORENUMPROC,
      MONITORINFOEXW,
      PHYSICAL_MONITOR,
      monitorInfoSize: koffi.sizeof(MONITORINFOEXW),
    };
  } catch {
    cachedDdcBindings = null;
  }

  return cachedDdcBindings;
}

/**
 * Queries DDC/CI brightness and optional VCP 0xD6 display state for all physical monitors.
 * Always unregisters the EnumDisplayMonitors koffi callback and destroys physical monitor handles in `finally`.
 */
export function queryDdcCiMonitors(skipIndices?: Set<number>): DdcMonitorReading[] {
  const win = getWin32DdcBindings();
  if (!win) return [];

  const hMonitors: any[] = [];
  let enumCb: any = null;
  try {
    enumCb = win.koffi.register((hMonitor: any) => {
      if (hMonitor) hMonitors.push(hMonitor);
      return true;
    }, win.koffi.pointer(win.MONITORENUMPROC));
    win.EnumDisplayMonitors(null, null, enumCb, 0);
  } catch {
    return [];
  } finally {
    if (enumCb) {
      try {
        win.koffi.unregister(enumCb);
      } catch {}
    }
  }

  const results: DdcMonitorReading[] = [];
  for (let idx = 0; idx < hMonitors.length; idx++) {
    const hMon = hMonitors[idx];
    let deviceName = `DISPLAY${idx + 1}`;
    let bounds = { left: 0, top: 0, right: 0, bottom: 0 };

    try {
      const mi = {
        cbSize: win.monitorInfoSize,
        rcMonitor: { left: 0, top: 0, right: 0, bottom: 0 },
        rcWork: { left: 0, top: 0, right: 0, bottom: 0 },
        dwFlags: 0,
        szDevice: '',
      };
      if (win.GetMonitorInfoW(hMon, mi)) {
        deviceName = String(mi.szDevice || deviceName).trim();
        bounds = { ...mi.rcMonitor };
      }
    } catch {}

    if (skipIndices?.has(idx)) {
      results.push({
        index: idx,
        deviceName,
        bounds,
        ddcSupported: false,
        brightnessPct: null,
        vcpDisplayState: null,
      });
      continue;
    }

    let numPhys = 0;
    let physArr: any[] = [];
    let ddcSupported = false;
    let brightnessPct: number | null = null;
    let vcpDisplayState: MonitorDisplayState | null = null;

    try {
      const countPtr = [0];
      if (!win.GetNumberOfPhysicalMonitorsFromHMONITOR(hMon, countPtr) || countPtr[0] <= 0) {
        results.push({ index: idx, deviceName, bounds, ddcSupported: false, brightnessPct: null, vcpDisplayState: null });
        continue;
      }

      numPhys = Math.min(4, countPtr[0]);
      physArr = new Array(numPhys).fill(null).map(() => ({
        hPhysicalMonitor: null,
        szPhysicalMonitorDescription: '',
      }));

      if (!win.GetPhysicalMonitorsFromHMONITOR(hMon, numPhys, physArr)) {
        numPhys = 0;
        results.push({ index: idx, deviceName, bounds, ddcSupported: false, brightnessPct: null, vcpDisplayState: null });
        continue;
      }

      for (const phys of physArr) {
        if (!phys?.hPhysicalMonitor) continue;
        const minPtr = [0];
        const curPtr = [0];
        const maxPtr = [0];
        if (win.GetMonitorBrightness(phys.hPhysicalMonitor, minPtr, curPtr, maxPtr)) {
          const min = minPtr[0];
          const cur = curPtr[0];
          const max = maxPtr[0];
          if (max > min && cur >= min && cur <= max) {
            ddcSupported = true;
            brightnessPct = Math.round(((cur - min) / (max - min)) * 100);
          } else if (max === min && max > 0) {
            ddcSupported = true;
            brightnessPct = 100;
          }
        }

        // Optional VCP 0xD6 Power Mode: 1=On, 2=Standby, 3=Suspend, 4=Off, 5=Power Off
        try {
          const pvct = [0];
          const curVcp = [0];
          const maxVcp = [0];
          if (win.GetVCPFeatureAndVCPFeatureReply(phys.hPhysicalMonitor, 0xd6, pvct, curVcp, maxVcp)) {
            const code = curVcp[0];
            if (code === 1) vcpDisplayState = 'on';
            else if (code === 2 || code === 3) vcpDisplayState = 'standby';
            else if (code === 4 || code === 5) vcpDisplayState = 'off';
          }
        } catch {}

        if (ddcSupported) break;
      }
    } catch {
      ddcSupported = false;
      brightnessPct = null;
    } finally {
      if (numPhys > 0 && physArr.length > 0) {
        try {
          win.DestroyPhysicalMonitors(numPhys, physArr);
        } catch {}
      }
    }

    results.push({
      index: idx,
      deviceName,
      bounds,
      ddcSupported,
      brightnessPct,
      vcpDisplayState,
    });
  }

  return results;
}

interface Win32DisplayConfigBindings {
  GetDisplayConfigBufferSizes: any;
  QueryDisplayConfig: any;
  DisplayConfigGetDeviceInfo: any;
  GV_QDC_TARGET_DEVICE_NAME: any;
  targetDeviceNameSize: number;
}

let cachedDisplayConfigBindings: Win32DisplayConfigBindings | null | undefined;

function getWin32DisplayConfigBindings(): Win32DisplayConfigBindings | null {
  if (cachedDisplayConfigBindings !== undefined) return cachedDisplayConfigBindings;
  if (process.platform !== 'win32') {
    cachedDisplayConfigBindings = null;
    return null;
  }

  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');

    const LUID = koffi.struct('GV_QDC_LUID', {
      LowPart: 'uint32',
      HighPart: 'int32',
    });
    const RATIONAL = koffi.struct('GV_QDC_RATIONAL', {
      Numerator: 'uint32',
      Denominator: 'uint32',
    });
    const PATH_SOURCE_INFO = koffi.struct('GV_QDC_PATH_SOURCE_INFO', {
      adapterId: LUID,
      id: 'uint32',
      modeInfoIdx: 'uint32',
      statusFlags: 'uint32',
    });
    const PATH_TARGET_INFO = koffi.struct('GV_QDC_PATH_TARGET_INFO', {
      adapterId: LUID,
      id: 'uint32',
      modeInfoIdx: 'uint32',
      outputTechnology: 'uint32',
      rotation: 'uint32',
      scaling: 'uint32',
      refreshRate: RATIONAL,
      scanLineOrdering: 'uint32',
      targetAvailable: 'int32',
      statusFlags: 'uint32',
    });
    const PATH_INFO = koffi.struct('GV_QDC_PATH_INFO', {
      sourceInfo: PATH_SOURCE_INFO,
      targetInfo: PATH_TARGET_INFO,
      flags: 'uint32',
    });
    const DEVICE_HEADER = koffi.struct('GV_QDC_DEVICE_HEADER', {
      type: 'uint32',
      size: 'uint32',
      adapterId: LUID,
      id: 'uint32',
    });
    const GV_QDC_TARGET_DEVICE_NAME = koffi.struct('GV_QDC_TARGET_DEVICE_NAME', {
      header: DEVICE_HEADER,
      flags: 'uint32',
      outputTechnology: 'uint32',
      edidManufactureId: 'uint16',
      edidProductCodeId: 'uint16',
      connectorInstance: 'uint32',
      monitorFriendlyDeviceName: koffi.array('char16_t', 64, 'String'),
      monitorDevicePath: koffi.array('char16_t', 128, 'String'),
    });

    const GetDisplayConfigBufferSizes = user32.func(
      'int32 __stdcall GetDisplayConfigBufferSizes(uint32 flags, _Out_ uint32 *numPathArrayElements, _Out_ uint32 *numModeInfoArrayElements)',
    );
    const QueryDisplayConfig = user32.func(
      'int32 __stdcall QueryDisplayConfig(uint32 flags, _Inout_ uint32 *numPathArrayElements, _Out_ GV_QDC_PATH_INFO *pathArray, _Inout_ uint32 *numModeInfoArrayElements, _Out_ uint8 *modeInfoArray, void *currentTopologyId)',
    );
    const DisplayConfigGetDeviceInfo = user32.func(
      'int32 __stdcall DisplayConfigGetDeviceInfo(_Inout_ GV_QDC_TARGET_DEVICE_NAME *requestPacket)',
    );

    cachedDisplayConfigBindings = {
      GetDisplayConfigBufferSizes,
      QueryDisplayConfig,
      DisplayConfigGetDeviceInfo,
      GV_QDC_TARGET_DEVICE_NAME,
      targetDeviceNameSize: koffi.sizeof(GV_QDC_TARGET_DEVICE_NAME),
    };
  } catch {
    cachedDisplayConfigBindings = null;
  }

  return cachedDisplayConfigBindings;
}

/**
 * Queries Windows `QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS)` for currently active output target device paths.
 * Returns `null` when unavailable or if paths cannot be resolved so callers can fall back safely.
 */
export function queryActiveDisplayPaths(): Set<string> | null {
  const win = getWin32DisplayConfigBindings();
  if (!win) return null;

  const QDC_ONLY_ACTIVE_PATHS = 0x00000002;
  const DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME = 2;
  const ERROR_INSUFFICIENT_BUFFER = 122;

  try {
    const numPaths = [0];
    const numModes = [0];
    let paths: any[] = [];

    for (let attempt = 0; attempt < 2; attempt++) {
      if (win.GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, numPaths, numModes) !== 0) {
        return null;
      }
      const pathCount = Math.max(0, Math.min(64, numPaths[0]));
      if (pathCount === 0) {
        return new Set<string>();
      }

      paths = Array.from({ length: pathCount }, () => ({
        sourceInfo: { adapterId: { LowPart: 0, HighPart: 0 }, id: 0, modeInfoIdx: 0, statusFlags: 0 },
        targetInfo: {
          adapterId: { LowPart: 0, HighPart: 0 },
          id: 0,
          modeInfoIdx: 0,
          outputTechnology: 0,
          rotation: 0,
          scaling: 0,
          refreshRate: { Numerator: 0, Denominator: 0 },
          scanLineOrdering: 0,
          targetAvailable: 0,
          statusFlags: 0,
        },
        flags: 0,
      }));
      const modesBuf = Buffer.alloc(Math.max(1, numModes[0]) * 64);

      const rc = win.QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, numPaths, paths, numModes, modesBuf, null);
      if (rc === 0) {
        break;
      }
      if (rc === ERROR_INSUFFICIENT_BUFFER && attempt === 0) {
        continue;
      }
      return null;
    }

    const activeCount = Math.min(paths.length, numPaths[0]);
    const activeSet = new Set<string>();
    for (let i = 0; i < activeCount; i++) {
      const target = paths[i]?.targetInfo;
      if (!target) continue;
      const req = {
        header: {
          type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
          size: win.targetDeviceNameSize,
          adapterId: target.adapterId,
          id: target.id,
        },
        flags: 0,
        outputTechnology: 0,
        edidManufactureId: 0,
        edidProductCodeId: 0,
        connectorInstance: 0,
        monitorFriendlyDeviceName: '',
        monitorDevicePath: '',
      };
      if (win.DisplayConfigGetDeviceInfo(req) === 0 && req.monitorDevicePath) {
        const normalized = normalizeDisplayDevicePath(req.monitorDevicePath);
        if (normalized) {
          activeSet.add(normalized);
        }
      }
    }

    if (activeCount > 0 && activeSet.size === 0) {
      return null;
    }
    return activeSet;
  } catch {
    return null;
  }
}

export class MonitorPowerManager {
  private dbOverride: DatabaseSync | undefined;
  private fetchImpl: typeof fetch;
  private workerBaseUrlFn: () => string;
  private getAuthTokenFn: () => Promise<string | null>;
  private wmiProvider: () => Promise<WmiMonitorRecord[]>;
  private wmiBrightnessProvider: () => Promise<Map<string, number>>;
  private ddcProvider: (skipIndices?: Set<number>) => DdcMonitorReading[];
  private screenProvider: () => ScreenDisplayInfo[];
  private activePathsProvider: () => Set<string> | null;
  private nowFn: () => number;
  private quietMode = false;

  private monitors: MonitorProfile[] = [];
  private monitorOverrides: Record<string, number> = {};
  private hasExplicitOverrides = false;
  private ddcUnsupportedByInstance = new Map<string, boolean>();
  private lastDdcPollAt = 0;
  private lastWmiBrightnessPollAt = 0;
  private displayStateFromHook: MonitorDisplayState = 'on';
  private powerSettingHandle: any = null;
  private hookedWindow: any = null;
  private powerMonitorListenersAttached = false;
  private topologyListenersAttached = false;
  private queriedWorkerKeys = new Set<string>();
  private uploadedWorkerKeys = new Set<string>();
  private refreshPromise: Promise<MonitorProfile[]> | null = null;
  private initialized = false;

  private onSuspendHandler = () => {
    this.displayStateFromHook = 'standby';
  };
  private onResumeHandler = () => {
    this.displayStateFromHook = 'on';
  };
  private onUnlockHandler = () => {
    if (this.displayStateFromHook === 'off' || this.displayStateFromHook === 'standby') {
      this.displayStateFromHook = 'on';
    }
  };
  private onTopologyChangeHandler = () => {
    this.ddcUnsupportedByInstance.clear();
    void this.refreshMonitors(true);
  };

  constructor(options: MonitorPowerManagerOptions = {}) {
    this.dbOverride = options.db;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.workerBaseUrlFn = options.getWorkerBaseUrl ?? (() => getWorkerBaseUrl());
    this.getAuthTokenFn =
      options.getAuthToken ??
      (async () => {
        try {
          return await getValidSessionToken();
        } catch {
          return null;
        }
      });
    this.wmiProvider = options.wmiProvider ?? queryWmiMonitorsFromPowerShell;
    this.wmiBrightnessProvider = options.wmiBrightnessProvider ?? queryWmiBrightnessOnlyFromPowerShell;
    this.ddcProvider = options.ddcProvider ?? queryDdcCiMonitors;
    this.screenProvider = options.screenProvider ?? (() => this.readElectronDisplays());
    this.activePathsProvider =
      options.activePathsProvider ?? (options.wmiProvider ? () => null : queryActiveDisplayPaths);
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  public setQuietMode(active: boolean): void {
    this.quietMode = Boolean(active);
  }

  public isQuietMode(): boolean {
    return this.quietMode;
  }

  private getActiveDb(): DatabaseSync | null {
    if (this.dbOverride) return this.dbOverride;
    try {
      return getDb();
    } catch {
      return null;
    }
  }

  public useDatabase(db: DatabaseSync): void {
    this.dbOverride = db;
  }

  public setMonitorOverrides(overrides: Record<string, number>): void {
    this.hasExplicitOverrides = true;
    const normalized: Record<string, number> = {};
    for (const [rawKey, rawVal] of Object.entries(overrides || {})) {
      const key = sanitizeMonitorKey(rawKey);
      const val = Number(rawVal);
      if (!key || !Number.isFinite(val) || val <= 0) continue;
      normalized[key] = Math.min(500, Math.max(3, Math.round(val * 10) / 10));
    }
    this.monitorOverrides = normalized;
    this.recomputeMonitorValues();
  }

  public getDisplayState(): MonitorDisplayState {
    return this.displayStateFromHook;
  }

  public setDisplayState(state: MonitorDisplayState): void {
    this.displayStateFromHook = state;
    this.recomputeMonitorValues();
  }

  private readElectronDisplays(): ScreenDisplayInfo[] {
    try {
      const scr = electron?.screen;
      if (scr && typeof scr.getAllDisplays === 'function') {
        const list = scr.getAllDisplays();
        if (Array.isArray(list)) {
          return list.map((d: any) => ({
            id: Number(d.id) || 0,
            label: typeof d.label === 'string' ? d.label : undefined,
            bounds: d.bounds || { x: 0, y: 0, width: 1920, height: 1080 },
            size: d.size || { width: 1920, height: 1080 },
            scaleFactor: Number(d.scaleFactor) || 1,
            displayFrequency: Number(d.displayFrequency) || 60,
            internal: Boolean(d.internal),
          }));
        }
      }
    } catch {}
    return [];
  }

  public attachPowerMonitorListeners(): void {
    if (!this.powerMonitorListenersAttached) {
      const pm = electron?.powerMonitor;
      if (pm && typeof pm.on === 'function') {
        pm.on('suspend', this.onSuspendHandler);
        pm.on('resume', this.onResumeHandler);
        pm.on('unlock-screen', this.onUnlockHandler);
        this.powerMonitorListenersAttached = true;
      }
    }

    if (!this.topologyListenersAttached) {
      const scr = electron?.screen;
      if (scr && typeof scr.on === 'function') {
        scr.on('display-added', this.onTopologyChangeHandler);
        scr.on('display-removed', this.onTopologyChangeHandler);
        scr.on('display-metrics-changed', this.onTopologyChangeHandler);
        this.topologyListenersAttached = true;
      }
    }
  }

  public attachWindowPowerHook(browserWindow: any): void {
    this.detachWindowPowerHook();
    if (!browserWindow || process.platform !== 'win32') return;
    if (typeof browserWindow.hookWindowMessage !== 'function' || typeof browserWindow.getNativeWindowHandle !== 'function') {
      return;
    }

    try {
      const koffi = require('koffi');
      const user32 = koffi.load('user32.dll');
      const kernel32 = koffi.load('kernel32.dll');
      const RegisterPowerSettingNotification = user32.func(
        'void * __stdcall RegisterPowerSettingNotification(uintptr_t hRecipient, uint8 *PowerSettingGuid, uint32 Flags)',
      );
      const RtlMoveMemory = kernel32.func(
        'void __stdcall RtlMoveMemory(_Out_ uint8 *Destination, uintptr_t Source, size_t Length)',
      );

      const hwndBuf: Buffer = browserWindow.getNativeWindowHandle();
      if (!hwndBuf || hwndBuf.length < 4) return;
      const hwndAddr = hwndBuf.length >= 8 ? hwndBuf.readBigUInt64LE(0) : BigInt(hwndBuf.readUInt32LE(0));
      if (hwndAddr === 0n) return;

      const handle = RegisterPowerSettingNotification(hwndAddr, GUID_CONSOLE_DISPLAY_STATE, DEVICE_NOTIFY_WINDOW_HANDLE);
      if (handle && BigInt(koffi.address(handle)) !== 0n) {
        this.powerSettingHandle = handle;
      }

      browserWindow.hookWindowMessage(WM_POWERBROADCAST, (wParamBuf: Buffer, lParamBuf: Buffer) => {
        try {
          if (!Buffer.isBuffer(wParamBuf) || wParamBuf.length < 4) return;
          const wParam = wParamBuf.readUInt32LE(0);
          if (wParam !== PBT_POWERSETTINGCHANGE) return;
          if (!Buffer.isBuffer(lParamBuf) || lParamBuf.length < 4) return;
          const lParamAddr =
            lParamBuf.length >= 8 ? lParamBuf.readBigUInt64LE(0) : BigInt(lParamBuf.readUInt32LE(0));
          if (lParamAddr === 0n) return;

          const payload = Buffer.alloc(24);
          RtlMoveMemory(payload, lParamAddr, 24);
          if (!payload.subarray(0, 16).equals(GUID_CONSOLE_DISPLAY_STATE)) return;
          const dataLen = payload.readUInt32LE(16);
          if (dataLen < 4) return;
          const stateVal = payload.readUInt32LE(20);
          if (stateVal === 0) this.setDisplayState('off');
          else if (stateVal === 1) this.setDisplayState('on');
          else if (stateVal === 2) this.setDisplayState('dimmed');
        } catch {}
      });

      this.hookedWindow = browserWindow;
    } catch {}
  }

  public detachWindowPowerHook(): void {
    if (this.hookedWindow) {
      try {
        if (typeof this.hookedWindow.isDestroyed === 'function' && !this.hookedWindow.isDestroyed()) {
          this.hookedWindow.unhookWindowMessage?.(WM_POWERBROADCAST);
        }
      } catch {}
      this.hookedWindow = null;
    }
    if (this.powerSettingHandle) {
      try {
        const koffi = require('koffi');
        const user32 = koffi.load('user32.dll');
        const UnregisterPowerSettingNotification = user32.func(
          'bool __stdcall UnregisterPowerSettingNotification(void *Handle)',
        );
        UnregisterPowerSettingNotification(this.powerSettingHandle);
      } catch {}
      this.powerSettingHandle = null;
    }
  }

  private resolveMonitorRatedWatts(params: {
    monitorKey: string;
    friendlyName: string;
    manufacturer: string;
    productCode: string;
    diagonalInches: number | null;
    widthPx: number | null;
    heightPx: number | null;
    refreshHz: number | null;
    isLaptopInternal: boolean;
    isSynthetic: boolean;
  }): {
    estimatedWatts: number;
    manualWatts: number | null;
    effectiveRatedWatts: number;
    source: 'manual' | 'cloud_cache' | 'preset' | 'heuristic';
    ddcSupportedCached: boolean | null;
  } {
    const db = this.getActiveDb();
    const stored = !params.isSynthetic && db ? getStoredMonitorProfile(params.monitorKey, db) : null;

    const overrideFromConfig =
      typeof this.monitorOverrides[params.monitorKey] === 'number' &&
      Number.isFinite(this.monitorOverrides[params.monitorKey])
        ? this.monitorOverrides[params.monitorKey]
        : null;
    const manualWatts = this.hasExplicitOverrides
      ? overrideFromConfig
      : (overrideFromConfig ?? (stored?.manual_watts ?? null));

    let estimatedWatts = 24;
    let baseSource: 'cloud_cache' | 'preset' | 'heuristic' = 'heuristic';

    const preset = lookupMonitorPreset(params.monitorKey, params.friendlyName);
    if (preset) {
      estimatedWatts = preset.ratedWatts;
      baseSource = 'preset';
    } else if (stored && stored.source === 'cloud_cache' && Number.isFinite(stored.estimated_watts)) {
      estimatedWatts = stored.estimated_watts;
      baseSource = 'cloud_cache';
    } else {
      estimatedWatts = estimateMonitorWattsHeuristic({
        diagonalInches: params.diagonalInches,
        widthPx: params.widthPx,
        heightPx: params.heightPx,
        refreshHz: params.refreshHz,
        isLaptopInternal: params.isLaptopInternal,
      });
      baseSource = 'heuristic';
    }

    // Persist local profile if non-synthetic
    if (!params.isSynthetic && db) {
      try {
        upsertMonitorProfile(
          {
            monitorKey: params.monitorKey,
            friendlyName: params.friendlyName,
            manufacturer: params.manufacturer,
            productCode: params.productCode,
            diagonalInches: params.diagonalInches,
            widthPx: params.widthPx,
            heightPx: params.heightPx,
            refreshHz: params.refreshHz,
            estimatedWatts,
            ...(overrideFromConfig !== null ? { manualWatts: overrideFromConfig } : {}),
            source: baseSource,
          },
          db,
        );
      } catch {}
    }

    // Non-blocking cloud lookup & heuristic upload (only for real EDID keys)
    if (!params.isSynthetic && baseSource === 'heuristic') {
      void this.syncMonitorWithWorker({
        monitorKey: params.monitorKey,
        friendlyName: params.friendlyName,
        manufacturer: params.manufacturer,
        diagonalInches: params.diagonalInches,
        widthPx: params.widthPx,
        heightPx: params.heightPx,
        refreshHz: params.refreshHz,
        estimatedWatts,
        source: baseSource,
      });
    }

    const ddcSupportedCached =
      stored?.ddc_supported === 1 ? true : stored?.ddc_supported === 0 ? false : null;

    return {
      estimatedWatts,
      manualWatts,
      effectiveRatedWatts: manualWatts ?? estimatedWatts,
      source: manualWatts !== null ? 'manual' : baseSource,
      ddcSupportedCached,
    };
  }

  private async syncMonitorWithWorker(info: {
    monitorKey: string;
    friendlyName: string;
    manufacturer: string;
    diagonalInches: number | null;
    widthPx: number | null;
    heightPx: number | null;
    refreshHz: number | null;
    estimatedWatts: number;
    source: 'preset' | 'heuristic';
  }): Promise<void> {
    if (!this.fetchImpl) return;
    if (this.queriedWorkerKeys.has(info.monitorKey)) return;
    this.queriedWorkerKeys.add(info.monitorKey);

    try {
      const baseUrl = this.workerBaseUrlFn().replace(/\/+$/, '');
      if (!baseUrl) return;

      const getResp = await this.fetchImpl(`${baseUrl}/api/monitors/${encodeURIComponent(info.monitorKey)}`, {
        method: 'GET',
        signal: AbortSignal.timeout(4000),
      });

      if (getResp.ok) {
        const data = (await getResp.json()) as any;
        const mon = data?.monitor;
        const cloudWatts = Number(mon?.rated_watts ?? mon?.ratedWatts);
        if (data?.found && Number.isFinite(cloudWatts) && cloudWatts >= 3 && cloudWatts <= 500) {
          const db = this.getActiveDb();
          if (db) {
            try {
              upsertMonitorProfile(
                {
                  monitorKey: info.monitorKey,
                  friendlyName: info.friendlyName,
                  manufacturer: info.manufacturer,
                  diagonalInches: info.diagonalInches,
                  widthPx: info.widthPx,
                  heightPx: info.heightPx,
                  refreshHz: info.refreshHz,
                  estimatedWatts: cloudWatts,
                  source: 'cloud_cache',
                },
                db,
              );
            } catch {}
          }
          for (const m of this.monitors) {
            if (m.monitorKey === info.monitorKey) {
              m.estimatedWatts = cloudWatts;
              if (m.manualWatts === null) {
                m.effectiveRatedWatts = cloudWatts;
                m.source = 'cloud_cache';
              }
            }
          }
          this.recomputeMonitorValues();
          return;
        }
      }

      // Not found in Worker catalog -> upload heuristic once when authenticated
      if (this.uploadedWorkerKeys.has(info.monitorKey)) return;
      const token = await this.getAuthTokenFn();
      if (!token) return;
      this.uploadedWorkerKeys.add(info.monitorKey);

      await this.fetchImpl(`${baseUrl}/api/monitors/cache`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          monitorKey: info.monitorKey,
          manufacturer: info.manufacturer,
          modelName: info.friendlyName,
          diagonalInches: info.diagonalInches,
          widthPx: info.widthPx,
          heightPx: info.heightPx,
          refreshHz: info.refreshHz,
          ratedWatts: info.estimatedWatts,
          source: info.source,
        }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // Non-blocking best-effort cloud cache sync
    }
  }

  public async refreshMonitors(force: boolean = false): Promise<MonitorProfile[]> {
    if (this.refreshPromise && !force) return this.refreshPromise;
    if (force) {
      this.ddcUnsupportedByInstance.clear();
    }

    const task = (async (): Promise<MonitorProfile[]> => {
      const [wmiList, displays] = await Promise.all([
        this.wmiProvider().catch(() => [] as WmiMonitorRecord[]),
        Promise.resolve(this.screenProvider()),
      ]);
      const activePaths = (() => {
        try {
          return this.activePathsProvider();
        } catch {
          return null;
        }
      })();

      const filteredWmi = wmiList.filter((wmi) => {
        if (isDummyOrVirtualMonitor(wmi)) {
          return false;
        }
        if (activePaths !== null && activePaths.size > 0) {
          const normalizedInstance = normalizeDisplayDevicePath(wmi.instanceName);
          if (!normalizedInstance || !activePaths.has(normalizedInstance)) {
            return false;
          }
        }
        return true;
      });

      const nowIso = new Date().toISOString();
      const matchedDisplayIndices = new Set<number>();
      const profiles: MonitorProfile[] = [];

      const matchDisplay = (wmi: WmiMonitorRecord): ScreenDisplayInfo | null => {
        // 1. Match internal laptop display
        if (wmi.isLaptopInternal) {
          const idx = displays.findIndex((d, i) => !matchedDisplayIndices.has(i) && d.internal);
          if (idx >= 0) {
            matchedDisplayIndices.add(idx);
            return displays[idx];
          }
        }
        // 2. Match by friendly name / label
        const cleanName = wmi.friendlyName.toLowerCase().trim();
        if (cleanName) {
          const idx = displays.findIndex(
            (d, i) =>
              !matchedDisplayIndices.has(i) &&
              d.label &&
              (d.label.toLowerCase().includes(cleanName) || cleanName.includes(d.label.toLowerCase())),
          );
          if (idx >= 0) {
            matchedDisplayIndices.add(idx);
            return displays[idx];
          }
        }
        // 3. Fallback positional unmatched display
        const idx = displays.findIndex((_, i) => !matchedDisplayIndices.has(i));
        if (idx >= 0) {
          matchedDisplayIndices.add(idx);
          return displays[idx];
        }
        return null;
      };

      for (let i = 0; i < filteredWmi.length; i++) {
        const wmi = filteredWmi[i];
        const disp = matchDisplay(wmi);
        // When DisplayConfig active paths are unavailable, skip unmatched WMI monitors if Electron reports active desktop displays
        if (activePaths === null && displays.length > 0 && disp === null) {
          continue;
        }
        const { monitorKey, isSynthetic } = buildMonitorKey(
          wmi.manufacturer,
          wmi.productCode,
          wmi.friendlyName,
        );
        const widthPx = disp?.size?.width ?? null;
        const heightPx = disp?.size?.height ?? null;
        const refreshHz = disp?.displayFrequency ?? null;
        const isLaptopInternal = Boolean(wmi.isLaptopInternal || disp?.internal);

        const resolved = this.resolveMonitorRatedWatts({
          monitorKey,
          friendlyName: wmi.friendlyName,
          manufacturer: wmi.manufacturer,
          productCode: wmi.productCode,
          diagonalInches: wmi.diagonalInches,
          widthPx,
          heightPx,
          refreshHz,
          isLaptopInternal,
          isSynthetic,
        });

        const brightnessPct = wmi.wmiBrightnessPct ?? null;
        const displayState = this.displayStateFromHook;
        const liveWatts =
          Math.round(
            computeMonitorBrightnessWatts(resolved.effectiveRatedWatts, brightnessPct, displayState) * 10,
          ) / 10;

        profiles.push({
          instanceId: wmi.instanceName || `WMI_${i}`,
          monitorKey,
          friendlyName: wmi.friendlyName,
          manufacturer: wmi.manufacturer,
          productCode: wmi.productCode,
          diagonalInches: wmi.diagonalInches,
          widthPx,
          heightPx,
          refreshHz,
          estimatedWatts: resolved.estimatedWatts,
          manualWatts: resolved.manualWatts,
          effectiveRatedWatts: resolved.effectiveRatedWatts,
          source: resolved.source,
          brightnessPct,
          ddcSupported: isLaptopInternal ? false : resolved.ddcSupportedCached,
          displayState,
          liveWatts,
          isLaptopInternal,
          isSynthetic,
          updatedAt: nowIso,
        });
      }

      // Fallback only when WMI itself returned nothing (e.g., virtual display or non-Windows environment)
      if (wmiList.length === 0) {
        if (displays.length > 0) {
          for (let i = 0; i < displays.length; i++) {
            const disp = displays[i];
            const friendlyName = disp.label?.trim() || `Display ${i + 1}`;
            const { monitorKey } = buildMonitorKey('', '', friendlyName);
            const isSynthetic = true;
            const widthPx = disp.size?.width ?? null;
            const heightPx = disp.size?.height ?? null;
            const refreshHz = disp.displayFrequency ?? null;
            const isLaptopInternal = Boolean(disp.internal);

            const resolved = this.resolveMonitorRatedWatts({
              monitorKey,
              friendlyName,
              manufacturer: '',
              productCode: '',
              diagonalInches: null,
              widthPx,
              heightPx,
              refreshHz,
              isLaptopInternal,
              isSynthetic,
            });

            profiles.push({
              instanceId: `SCREEN_${disp.id || i}`,
              monitorKey,
              friendlyName,
              manufacturer: '',
              productCode: '',
              diagonalInches: null,
              widthPx,
              heightPx,
              refreshHz,
              estimatedWatts: resolved.estimatedWatts,
              manualWatts: resolved.manualWatts,
              effectiveRatedWatts: resolved.effectiveRatedWatts,
              source: resolved.source,
              brightnessPct: null,
              ddcSupported: null,
              displayState: this.displayStateFromHook,
              liveWatts:
                Math.round(
                  computeMonitorBrightnessWatts(
                    resolved.effectiveRatedWatts,
                    null,
                    this.displayStateFromHook,
                  ) * 10,
                ) / 10,
              isLaptopInternal,
              isSynthetic,
              updatedAt: nowIso,
            });
          }
        } else {
          // Headless fallback (no WMI & no Electron screen)
          const est = estimateMonitorWattsHeuristic({
            diagonalInches: 24,
            widthPx: 1920,
            heightPx: 1080,
            refreshHz: 60,
            isLaptopInternal: false,
          });
          profiles.push({
            instanceId: 'VIRTUAL_DEFAULT_0',
            monitorKey: 'VIRTUAL_DISPLAY',
            friendlyName: 'Default Display',
            manufacturer: '',
            productCode: '',
            diagonalInches: 24,
            widthPx: 1920,
            heightPx: 1080,
            refreshHz: 60,
            estimatedWatts: est,
            manualWatts: this.monitorOverrides['VIRTUAL_DISPLAY'] ?? null,
            effectiveRatedWatts: this.monitorOverrides['VIRTUAL_DISPLAY'] ?? est,
            source: this.monitorOverrides['VIRTUAL_DISPLAY'] != null ? 'manual' : 'heuristic',
            brightnessPct: null,
            ddcSupported: false,
            displayState: this.displayStateFromHook,
            liveWatts:
              Math.round(
                computeMonitorBrightnessWatts(
                  this.monitorOverrides['VIRTUAL_DISPLAY'] ?? est,
                  null,
                  this.displayStateFromHook,
                ) * 10,
              ) / 10,
            isLaptopInternal: false,
            isSynthetic: true,
            updatedAt: nowIso,
          });
        }
      }

      this.monitors = profiles;
      this.initialized = true;
      this.pollDdcAndBrightness(true);
      return this.getMonitorsSnapshot();
    })();

    this.refreshPromise = task.finally(() => {
      if (this.refreshPromise === task) {
        this.refreshPromise = null;
      }
    });

    return this.refreshPromise;
  }

  private pollDdcAndBrightness(force: boolean = false): void {
    if (this.monitors.length === 0) return;
    const now = this.nowFn();
    const ddcInterval = this.quietMode ? DDC_QUIET_POLL_INTERVAL_MS : DDC_POLL_INTERVAL_MS;
    if (!force && now - this.lastDdcPollAt < ddcInterval) return;
    this.lastDdcPollAt = now;

    // Build skip index set for monitors already marked unsupported (until topology change)
    const skipIndices = new Set<number>();
    this.monitors.forEach((m, idx) => {
      if (m.isLaptopInternal || this.ddcUnsupportedByInstance.get(m.instanceId) === true) {
        skipIndices.add(idx);
      }
    });

    if (skipIndices.size < this.monitors.length) {
      let ddcReadings: DdcMonitorReading[] = [];
      try {
        ddcReadings = this.ddcProvider(skipIndices);
      } catch {
        ddcReadings = [];
      }

      if (ddcReadings.length > 0) {
        const db = this.getActiveDb();
        for (let i = 0; i < this.monitors.length; i++) {
          const mon = this.monitors[i];
          if (mon.isLaptopInternal) continue;
          const ddc = ddcReadings[i];
          if (!ddc) continue;

          mon.ddcSupported = ddc.ddcSupported;
          if (!ddc.ddcSupported) {
            this.ddcUnsupportedByInstance.set(mon.instanceId, true);
          } else {
            this.ddcUnsupportedByInstance.delete(mon.instanceId);
            if (ddc.brightnessPct !== null) {
              mon.brightnessPct = ddc.brightnessPct;
            }
          }

          if (ddc.vcpDisplayState && this.displayStateFromHook === 'on') {
            mon.displayState = ddc.vcpDisplayState;
          }

          if (!mon.isSynthetic && db) {
            try {
              upsertMonitorProfile(
                {
                  monitorKey: mon.monitorKey,
                  friendlyName: mon.friendlyName,
                  manufacturer: mon.manufacturer,
                  productCode: mon.productCode,
                  diagonalInches: mon.diagonalInches,
                  widthPx: mon.widthPx,
                  heightPx: mon.heightPx,
                  refreshHz: mon.refreshHz,
                  estimatedWatts: mon.estimatedWatts,
                  source: mon.source === 'manual' ? 'heuristic' : mon.source,
                  ddcSupported: ddc.ddcSupported,
                },
                db,
              );
            } catch {}
          }
        }
      }
    }

    // For laptop internal displays, refresh WmiMonitorBrightness asynchronously at >= 12s cadence (120s in quiet mode)
    const hasInternal = this.monitors.some((m) => m.isLaptopInternal);
    const wmiInterval = this.quietMode ? WMI_BRIGHTNESS_QUIET_POLL_INTERVAL_MS : DDC_POLL_INTERVAL_MS;
    if (hasInternal && (force || now - this.lastWmiBrightnessPollAt >= wmiInterval)) {
      this.lastWmiBrightnessPollAt = now;
      void this.wmiBrightnessProvider()
        .then((map) => {
          if (map.size === 0) return;
          for (const m of this.monitors) {
            if (!m.isLaptopInternal) continue;
            const pct = map.get(m.instanceId.toLowerCase());
            if (pct !== undefined) {
              m.brightnessPct = pct;
            }
          }
          this.recomputeMonitorValues();
        })
        .catch(() => {});
    }

    this.recomputeMonitorValues();
  }

  private recomputeMonitorValues(): void {
    const nowIso = new Date().toISOString();
    const db = this.getActiveDb();
    for (const mon of this.monitors) {
      if (this.displayStateFromHook !== 'on') {
        mon.displayState = this.displayStateFromHook;
      } else if (mon.displayState !== 'off' && mon.displayState !== 'standby') {
        mon.displayState = 'on';
      }

      if (mon.monitorKey in this.monitorOverrides) {
        mon.manualWatts = this.monitorOverrides[mon.monitorKey];
        mon.effectiveRatedWatts = mon.manualWatts;
        mon.source = 'manual';
      } else {
        mon.manualWatts = null;
        const preset = lookupMonitorPreset(mon.monitorKey, mon.friendlyName);
        if (preset) {
          mon.estimatedWatts = preset.ratedWatts;
          mon.source = 'preset';
        } else {
          const stored = !mon.isSynthetic && db ? getStoredMonitorProfile(mon.monitorKey, db) : null;
          if (stored && stored.source === 'cloud_cache' && Number.isFinite(stored.estimated_watts)) {
            mon.estimatedWatts = stored.estimated_watts;
            mon.source = 'cloud_cache';
          } else {
            mon.source = 'heuristic';
          }
        }
        mon.effectiveRatedWatts = mon.estimatedWatts;
      }

      mon.liveWatts =
        Math.round(
          computeMonitorBrightnessWatts(
            mon.effectiveRatedWatts,
            mon.brightnessPct,
            mon.displayState,
          ) * 10,
        ) / 10;
      mon.updatedAt = nowIso;
    }
  }

  public setManualWatts(monitorKey: string, watts: number | null): MonitorProfile[] {
    const key = sanitizeMonitorKey(monitorKey);
    if (!key) return this.getMonitorsSnapshot();
    if (watts !== null && (!Number.isFinite(watts) || watts <= 0)) {
      return this.getMonitorsSnapshot();
    }

    const clampedWatts =
      watts === null ? null : Math.min(500, Math.max(3, Math.round(watts * 10) / 10));

    if (clampedWatts === null) {
      delete this.monitorOverrides[key];
    } else {
      this.monitorOverrides[key] = clampedWatts;
    }

    const db = this.getActiveDb();
    if (db) {
      try {
        setMonitorManualWattsDb(key, clampedWatts, db);
      } catch {}
    }

    for (const mon of this.monitors) {
      if (mon.monitorKey === key) {
        mon.manualWatts = clampedWatts;
      }
    }
    this.recomputeMonitorValues();
    return this.getMonitorsSnapshot();
  }

  public getMonitorsSnapshot(): MonitorProfile[] {
    return this.monitors.map((m) => ({ ...m }));
  }

  public async sample(): Promise<MonitorPowerSnapshot> {
    if (!this.initialized) {
      await this.refreshMonitors(false);
    } else {
      this.pollDdcAndBrightness(false);
    }

    const snapshotMonitors = this.getMonitorsSnapshot();
    const totalMonitorWatts =
      Math.round(snapshotMonitors.reduce((acc, m) => acc + (m.liveWatts || 0), 0) * 10) / 10;

    const first = snapshotMonitors[0] ?? null;
    const overallDisplayState: MonitorDisplayState =
      this.displayStateFromHook !== 'on'
        ? this.displayStateFromHook
        : snapshotMonitors.some((m) => m.displayState === 'on')
          ? 'on'
          : (first?.displayState ?? 'on');

    const primarySource: PowerSensorSource = first ? first.source : 'unavailable';

    return {
      monitors: snapshotMonitors,
      totalMonitorWatts,
      primarySource,
      primaryBrightnessPct: first?.brightnessPct ?? null,
      overallDisplayState,
    };
  }

  public dispose(): void {
    this.detachWindowPowerHook();
    if (this.powerMonitorListenersAttached) {
      const pm = electron?.powerMonitor;
      if (pm && typeof pm.removeListener === 'function') {
        pm.removeListener('suspend', this.onSuspendHandler);
        pm.removeListener('resume', this.onResumeHandler);
        pm.removeListener('unlock-screen', this.onUnlockHandler);
      }
      this.powerMonitorListenersAttached = false;
    }
    if (this.topologyListenersAttached) {
      const scr = electron?.screen;
      if (scr && typeof scr.removeListener === 'function') {
        scr.removeListener('display-added', this.onTopologyChangeHandler);
        scr.removeListener('display-removed', this.onTopologyChangeHandler);
        scr.removeListener('display-metrics-changed', this.onTopologyChangeHandler);
      }
      this.topologyListenersAttached = false;
    }
  }
}
