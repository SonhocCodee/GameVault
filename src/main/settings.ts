import path from 'node:path';
import fs from 'node:fs';
import { exec, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { getDb, getDbDir, getSetting, setSetting } from './db.ts';
import { DEFAULT_SCREENSHOTS_DIR, DEFAULT_MEDIA_DIR } from './sync-screenshots.ts';
import { SETTING_VAULT_ROOT, DEFAULT_VAULT_ROOT, setVaultRoot, deriveVaultRootFromMediaDir } from './save-manager.ts';
import { encryptSecretString, decryptSecretString } from './secure-storage.ts';
import {
  DEFAULT_OVERLAY_CONFIG,
  DEFAULT_POWER_CONFIG,
  DEFAULT_PSU_EFFICIENCY,
  sanitizeOverlayConfig,
  sanitizePowerConfig,
} from '../shared/power.ts';
import type { AppSettings, AppSettingsPatch, OverlayConfig, PlaytimeWatchStatus } from '../shared/types.js';

const execAsync = promisify(exec);

/**
 * Runs a PowerShell script safely through cmd.exe's quoting hell: a raw
 * `-Command "..."` gets its multi-line script mangled by cmd.exe (exits 0
 * while executing nothing). Base64-encoded UTF-16LE passes through untouched.
 */
async function runPowerShellScript(psCmd: string): Promise<string> {
  const encoded = Buffer.from(psCmd, 'utf16le').toString('base64');
  const { stdout } = await execAsync(`powershell.exe -NoProfile -EncodedCommand ${encoded}`);
  return stdout;
}

export const DEFAULT_HOTKEY_NAME = 'F6';
export const DEFAULT_HOTKEY_VK = 0x75; // VK_F6

export const VK_MAP: Record<string, number> = {
  'F1': 0x70,
  'F2': 0x71,
  'F3': 0x72,
  'F4': 0x73,
  'F5': 0x74,
  'F6': 0x75,
  'F7': 0x76,
  'F8': 0x77,
  'F9': 0x78,
  'F10': 0x79,
  'F11': 0x7A,
  'F12': 0x7B,
  'PrintScreen': 0x2C,
  'ScrollLock': 0x91,
  'Pause': 0x13,
  'Insert': 0x2D,
  'Delete': 0x2E,
  'Home': 0x24,
  'End': 0x23,
  'PageUp': 0x21,
  'PageDown': 0x22,
};

/**
 * Loads all app settings from SQLite app_settings table with fallbacks.
 */
export function loadAppSettings(customDb?: DatabaseSync): AppSettings {
  const screenshotEnabledStr = getSetting('screenshot_enabled', customDb);
  const screenshotHotkey = getSetting('screenshot_hotkey', customDb) || DEFAULT_HOTKEY_NAME;
  const screenshotHotkeyVkStr = getSetting('screenshot_hotkey_vk', customDb);
  const screenshotsDir = getSetting('screenshots_dir', customDb) || DEFAULT_SCREENSHOTS_DIR;
  const mediaBaseDir = getSetting('media_base_dir', customDb) || DEFAULT_MEDIA_DIR;
  const storedVaultRoot = getSetting(SETTING_VAULT_ROOT, customDb);
  const vaultRoot = storedVaultRoot || deriveVaultRootFromMediaDir(mediaBaseDir);
  const autoDetectStr = getSetting('auto_detect_games', customDb);
  const pollIntervalStr = getSetting('poll_interval_seconds', customDb);
  const amdWatcherStr = getSetting('amd_watcher_enabled', customDb);
  const autoEnrichStr = getSetting('auto_enrich_covers', customDb);
  const closeToTrayStr = getSetting('close_to_tray', customDb);
  const autoUpdateBgStr = getSetting('auto_update_in_background', customDb);
  const appStartupStr = getSetting('app_startup_enabled', customDb);
  const setupCompletedStr = getSetting('setup_completed', customDb);
  const fpsAutoCaptureStr = getSetting('fps_auto_capture_enabled', customDb);
  const fpsAutoShareStr = getSetting('fps_auto_share_enabled', customDb);
  const playtimeWatchStr = getSetting('playtime_watch_enabled', customDb);
  const hddModeStr = getSetting('hdd_mode', customDb);
  const communityNotifyStr = getSetting('community_notify_enabled', customDb);
  const communityNotifyIntervalStr = getSetting('community_notify_interval_min', customDb);
  const shareNowPlayingStr = getSetting('share_now_playing_enabled', customDb);
  const highlightCaptureStr = getSetting('highlight_capture_enabled', customDb);
  const autoBackupSavesStr = getSetting('auto_backup_saves', customDb);
  const autoDriveSyncStr = getSetting('auto_drive_sync_enabled', customDb);
  const googleApiKey = decryptSecretString(getSetting('google_api_key', customDb) || '');
  const googleCseId = getSetting('google_cse_id', customDb) || '';

  // Cloud & Dual Image Storage
  const provider = getSetting('image_storage_provider', customDb) || 'cloudflare_r2';
  const customS3Enabled = getSetting('custom_s3_enabled', customDb) === 'true';
  const customS3Endpoint = getSetting('custom_s3_endpoint', customDb) || '';
  const customS3Bucket = getSetting('custom_s3_bucket', customDb) || '';
  const customS3AccessKeyId = getSetting('custom_s3_access_key_id', customDb) || '';
  const customS3SecretAccessKey = decryptSecretString(getSetting('custom_s3_secret_access_key', customDb) || '');
  const customS3Region = getSetting('custom_s3_region', customDb) || 'auto';
  const customS3PublicUrlBase = getSetting('custom_s3_public_url_base', customDb) || '';
  const googlePhotosAlbumId = getSetting('google_photos_album_id', customDb) || '';

  const vk = screenshotHotkeyVkStr
    ? parseInt(screenshotHotkeyVkStr, 10)
    : (VK_MAP[screenshotHotkey] || DEFAULT_HOTKEY_VK);

  let rawOverlay: unknown = null;
  const overlayJsonStr = getSetting('overlay_config_json', customDb);
  if (overlayJsonStr) {
    try {
      rawOverlay = JSON.parse(overlayJsonStr);
    } catch {
      rawOverlay = null;
    }
  }
  const overlayConfig = sanitizeOverlayConfig(rawOverlay, VK_MAP, DEFAULT_OVERLAY_CONFIG);

  const psuEffEnabledStr = getSetting('power_psu_efficiency_enabled', customDb);
  const psuEffStr = getSetting('power_psu_efficiency', customDb);
  const cpuTdpOverrideStr = getSetting('power_cpu_tdp_override', customDb);
  const systemBaseEnabledStr = getSetting('power_system_base_enabled', customDb);
  const systemBaseWattsOverrideStr = getSetting('power_system_base_watts_override', customDb);
  const fanLedEnabledStr = getSetting('power_fan_led_enabled', customDb);
  const fanLedWattsOverrideStr = getSetting('power_fan_led_watts_override', customDb);
  const monitorOverridesJsonStr = getSetting('power_monitor_overrides_json', customDb);
  const customRateEnabledStr = getSetting('electricity_custom_rate_enabled', customDb);
  const customRateVndStr = getSetting('electricity_custom_rate_vnd', customDb);
  const serverRateVndStr = getSetting('electricity_server_rate_vnd', customDb);
  const serverSourceLabel = getSetting('electricity_server_source_label', customDb);
  const serverUpdatedAt = getSetting('electricity_server_updated_at', customDb);

  let rawMonitorOverrides: unknown = {};
  if (monitorOverridesJsonStr) {
    try {
      rawMonitorOverrides = JSON.parse(monitorOverridesJsonStr);
    } catch {
      rawMonitorOverrides = {};
    }
  }

  const powerConfig = sanitizePowerConfig({
    psuEfficiencyEnabled:
      psuEffEnabledStr === null ? DEFAULT_POWER_CONFIG.psuEfficiencyEnabled : psuEffEnabledStr === 'true',
    psuEfficiency:
      psuEffStr !== null ? parseFloat(psuEffStr) : DEFAULT_POWER_CONFIG.psuEfficiency,
    cpuTdpOverrideWatts:
      cpuTdpOverrideStr !== null && cpuTdpOverrideStr !== '' ? parseFloat(cpuTdpOverrideStr) : null,
    systemBaseEnabled:
      systemBaseEnabledStr === null
        ? DEFAULT_POWER_CONFIG.systemBaseEnabled
        : systemBaseEnabledStr === 'true',
    systemBaseWattsOverride:
      systemBaseWattsOverrideStr !== null && systemBaseWattsOverrideStr !== ''
        ? parseFloat(systemBaseWattsOverrideStr)
        : null,
    fanLedEnabled:
      fanLedEnabledStr === null ? DEFAULT_POWER_CONFIG.fanLedEnabled : fanLedEnabledStr === 'true',
    fanLedWattsOverride:
      fanLedWattsOverrideStr !== null && fanLedWattsOverrideStr !== ''
        ? parseFloat(fanLedWattsOverrideStr)
        : null,
    monitorOverrides: rawMonitorOverrides,
    pricing: {
      serverRateVndPerKwh:
        serverRateVndStr !== null
          ? parseFloat(serverRateVndStr)
          : DEFAULT_POWER_CONFIG.pricing.serverRateVndPerKwh,
      serverSourceLabel: serverSourceLabel || DEFAULT_POWER_CONFIG.pricing.serverSourceLabel,
      serverUpdatedAt: serverUpdatedAt || null,
      customRateEnabled:
        customRateEnabledStr === null
          ? DEFAULT_POWER_CONFIG.pricing.customRateEnabled
          : customRateEnabledStr === 'true',
      customRateVndPerKwh:
        customRateVndStr !== null && customRateVndStr !== '' ? parseFloat(customRateVndStr) : null,
    },
  });

  return {
    screenshotEnabled: screenshotEnabledStr === null ? true : screenshotEnabledStr === 'true',
    screenshotHotkey,
    screenshotHotkeyVk: vk,
    screenshotsDir,
    mediaBaseDir,
    vaultRoot,
    autoDetectGames: autoDetectStr === null ? true : autoDetectStr === 'true',
    pollIntervalSeconds: pollIntervalStr ? parseInt(pollIntervalStr, 10) : 5,
    amdWatcherEnabled: amdWatcherStr === null ? true : amdWatcherStr === 'true',
    autoEnrichCovers: autoEnrichStr === null ? true : autoEnrichStr === 'true',
    // Close-to-tray defaults ON: the tracker only records while the app runs,
    // so silently quitting on window close would silently drop playtime
    closeToTray: closeToTrayStr === null ? true : closeToTrayStr === 'true',
    autoUpdateInBackground: autoUpdateBgStr === null ? true : autoUpdateBgStr === 'true',
    appStartupEnabled: appStartupStr === null ? true : appStartupStr === 'true',
    setupCompleted: setupCompletedStr === null ? false : setupCompletedStr === 'true',
    fpsAutoCaptureEnabled: fpsAutoCaptureStr === null ? true : fpsAutoCaptureStr === 'true',
    fpsAutoShareEnabled: fpsAutoShareStr === null ? true : fpsAutoShareStr === 'true',
    // Watchdog defaults ON: installed from first run, keeps counting playtime
    // while GameVault itself is closed
    playtimeWatchEnabled: playtimeWatchStr === null ? true : playtimeWatchStr === 'true',
    // HDD Mode defaults ON: buffers screenshots to protect spinning HDD drives.
    // When disabled (SSD mode), saves directly to game media folder to minimize SSD wear.
    hddMode: hddModeStr === null ? true : hddModeStr === 'true',
    communityNotifyEnabled: communityNotifyStr === null ? true : communityNotifyStr === 'true',
    communityNotifyIntervalMinutes: communityNotifyIntervalStr
      ? Math.min(60, Math.max(5, parseInt(communityNotifyIntervalStr, 10) || 10))
      : 10,
    shareNowPlayingEnabled: shareNowPlayingStr === null ? true : shareNowPlayingStr === 'true',
    highlightCaptureEnabled: highlightCaptureStr === null ? true : highlightCaptureStr === 'true',
    autoBackupSaves: autoBackupSavesStr === null ? true : autoBackupSavesStr === 'true',
    // Google Drive auto-sync defaults OFF for everyone: users opt in explicitly
    // while keeping local save backups and manual Drive buttons available.
    autoDriveSyncEnabled: autoDriveSyncStr === 'true',
    googleApiKey,
    googleCseId,
    imageStorageProvider: provider === 'cloudflare_r2' ? 'cloudflare_r2' : (provider === 'google_photos' ? 'google_photos' : 'google_drive'),
    googlePhotosAlbumId,
    customS3Config: {
      enabled: customS3Enabled,
      endpoint: customS3Endpoint,
      bucket: customS3Bucket,
      accessKeyId: customS3AccessKeyId,
      secretAccessKey: customS3SecretAccessKey,
      region: customS3Region,
      publicUrlBase: customS3PublicUrlBase,
    },
    overlayConfig,
    powerConfig,
  };
}

export const MASK_SECRET = '••••••••';

export function maskSettingsSecrets(settings: AppSettings): AppSettings {
  const copy: AppSettings = JSON.parse(JSON.stringify(settings));
  if (copy.customS3Config && copy.customS3Config.secretAccessKey) {
    copy.customS3Config.hasSecretKey = true;
    copy.customS3Config.secretAccessKey = MASK_SECRET;
  }
  if (copy.googleApiKey) {
    copy.googleApiKey = MASK_SECRET;
  }
  return copy;
}

export async function testStorageConnection(
  settings: Partial<AppSettings>,
  fetchImpl: typeof fetch = fetch,
  googleAccessToken?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const provider = settings?.imageStorageProvider || 'google_drive';

  if (provider === 'google_drive' || provider === 'google_photos') {
    if (!googleAccessToken) {
      return { ok: false, error: 'Chưa đăng nhập tài khoản Google' };
    }
    try {
      const res = await fetchImpl('https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&pageSize=1', {
        headers: { Authorization: `Bearer ${googleAccessToken}` },
      });
      if (res.ok) {
        return { ok: true };
      }
      return { ok: false, error: `Google Drive connection test failed: HTTP ${res.status}` };
    } catch (err: any) {
      return { ok: false, error: err.message || 'fetch failed: network offline' };
    }
  }

  // Cloudflare R2 / Custom S3
  if (settings?.customS3Config?.enabled) {
    const s3 = settings.customS3Config;
    if (!s3.endpoint || !s3.bucket || !s3.accessKeyId) {
      return { ok: false, error: 'Vui lòng điền đủ Endpoint, Bucket và Access Key ID' };
    }
    try {
      // Lightweight test probe using HEAD/GET or simple fetch to endpoint
      const cleanEndpoint = s3.endpoint.replace(/\/+$/, '');
      const res = await fetchImpl(`${cleanEndpoint}/${s3.bucket}`, { method: 'HEAD' });
      // S3 HEAD on bucket usually returns 200, 403 (needs auth) or 404 (wrong bucket)
      if (res.status === 404) {
        return { ok: false, error: `Bucket "${s3.bucket}" không tồn tại (HTTP 404)` };
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err.message || 'Không thể kết nối tới S3 Endpoint' };
    }
  }

  // Default shared R2
  return { ok: true };
}

/**
 * Saves updated settings to SQLite app_settings.
 */
export function saveAppSettings(patch: AppSettingsPatch, customDb?: DatabaseSync): AppSettings {
  if (patch.screenshotEnabled !== undefined) {
    setSetting('screenshot_enabled', patch.screenshotEnabled ? 'true' : 'false', customDb);
  }
  if (patch.screenshotHotkey !== undefined) {
    setSetting('screenshot_hotkey', patch.screenshotHotkey, customDb);
    const vk = VK_MAP[patch.screenshotHotkey] || (patch.screenshotHotkeyVk || DEFAULT_HOTKEY_VK);
    setSetting('screenshot_hotkey_vk', String(vk), customDb);
  }
  if (patch.screenshotHotkeyVk !== undefined && !patch.screenshotHotkey) {
    setSetting('screenshot_hotkey_vk', String(patch.screenshotHotkeyVk), customDb);
  }
  const prevMediaBaseDir = getSetting('media_base_dir', customDb) || DEFAULT_MEDIA_DIR;
  const prevVaultRoot = getSetting(SETTING_VAULT_ROOT, customDb);

  if (patch.screenshotsDir !== undefined) {
    setSetting('screenshots_dir', patch.screenshotsDir, customDb);
  }
  if (patch.mediaBaseDir !== undefined) {
    setSetting('media_base_dir', patch.mediaBaseDir, customDb);
  }
  if (patch.vaultRoot !== undefined) {
    if (!customDb) {
      try {
        setVaultRoot(patch.vaultRoot);
      } catch {}
    }
    setSetting(SETTING_VAULT_ROOT, patch.vaultRoot, customDb);
  } else if (patch.mediaBaseDir !== undefined) {
    const prevDerived = deriveVaultRootFromMediaDir(prevMediaBaseDir);
    const prevNested = path.join(path.resolve(prevMediaBaseDir), 'SaveVault');
    const normalizedPrevVault = prevVaultRoot ? path.resolve(prevVaultRoot) : '';
    const shouldFollowMedia =
      !prevVaultRoot ||
      normalizedPrevVault.toLowerCase() === path.resolve(prevDerived).toLowerCase() ||
      normalizedPrevVault.toLowerCase() === path.resolve(prevNested).toLowerCase();
    if (shouldFollowMedia) {
      const nextSiblingVault = deriveVaultRootFromMediaDir(patch.mediaBaseDir);
      if (!customDb) {
        try {
          setVaultRoot(nextSiblingVault);
        } catch {}
      }
      setSetting(SETTING_VAULT_ROOT, nextSiblingVault, customDb);
    }
  }
  if (patch.autoDetectGames !== undefined) {
    setSetting('auto_detect_games', patch.autoDetectGames ? 'true' : 'false', customDb);
  }
  if (patch.pollIntervalSeconds !== undefined) {
    setSetting('poll_interval_seconds', String(patch.pollIntervalSeconds), customDb);
  }
  if (patch.amdWatcherEnabled !== undefined) {
    setSetting('amd_watcher_enabled', patch.amdWatcherEnabled ? 'true' : 'false', customDb);
  }
  if (patch.autoEnrichCovers !== undefined) {
    setSetting('auto_enrich_covers', patch.autoEnrichCovers ? 'true' : 'false', customDb);
  }
  if (patch.closeToTray !== undefined) {
    setSetting('close_to_tray', patch.closeToTray ? 'true' : 'false', customDb);
  }
  if (patch.autoUpdateInBackground !== undefined) {
    setSetting('auto_update_in_background', patch.autoUpdateInBackground ? 'true' : 'false', customDb);
  }
  if (patch.appStartupEnabled !== undefined) {
    setSetting('app_startup_enabled', patch.appStartupEnabled ? 'true' : 'false', customDb);
  }
  if (patch.setupCompleted !== undefined) {
    setSetting('setup_completed', patch.setupCompleted ? 'true' : 'false', customDb);
  }
  if (patch.fpsAutoCaptureEnabled !== undefined) {
    setSetting('fps_auto_capture_enabled', patch.fpsAutoCaptureEnabled ? 'true' : 'false', customDb);
  }
  if (patch.fpsAutoShareEnabled !== undefined) {
    setSetting('fps_auto_share_enabled', patch.fpsAutoShareEnabled ? 'true' : 'false', customDb);
  }
  if (patch.playtimeWatchEnabled !== undefined) {
    setSetting('playtime_watch_enabled', patch.playtimeWatchEnabled ? 'true' : 'false', customDb);
  }
  if (patch.hddMode !== undefined) {
    setSetting('hdd_mode', patch.hddMode ? 'true' : 'false', customDb);
  }
  if (patch.communityNotifyEnabled !== undefined) {
    setSetting('community_notify_enabled', patch.communityNotifyEnabled ? 'true' : 'false', customDb);
  }
  if (patch.communityNotifyIntervalMinutes !== undefined) {
    const minutes = Math.min(60, Math.max(5, Math.round(patch.communityNotifyIntervalMinutes) || 10));
    setSetting('community_notify_interval_min', String(minutes), customDb);
  }
  if (patch.shareNowPlayingEnabled !== undefined) {
    setSetting('share_now_playing_enabled', patch.shareNowPlayingEnabled ? 'true' : 'false', customDb);
  }
  if (patch.highlightCaptureEnabled !== undefined) {
    setSetting('highlight_capture_enabled', patch.highlightCaptureEnabled ? 'true' : 'false', customDb);
  }
  if (patch.autoBackupSaves !== undefined) {
    setSetting('auto_backup_saves', patch.autoBackupSaves ? 'true' : 'false', customDb);
  }
  if (patch.autoDriveSyncEnabled !== undefined) {
    setSetting('auto_drive_sync_enabled', patch.autoDriveSyncEnabled ? 'true' : 'false', customDb);
  }
  if (patch.googleApiKey !== undefined) {
    const apiKey = (patch.googleApiKey || '').trim();
    if (apiKey === '') {
      setSetting('google_api_key', '', customDb);
    } else if (apiKey !== MASK_SECRET) {
      setSetting('google_api_key', encryptSecretString(apiKey), customDb);
    }
  }
  if (patch.googleCseId !== undefined) {
    setSetting('google_cse_id', patch.googleCseId, customDb);
  }

  // Cloud & Dual Image Storage
  if (patch.imageStorageProvider !== undefined) {
    const val = patch.imageStorageProvider === 'cloudflare_r2'
      ? 'cloudflare_r2'
      : (patch.imageStorageProvider === 'google_photos' ? 'google_photos' : 'google_drive');
    setSetting('image_storage_provider', val, customDb);
  }
  if (patch.googlePhotosAlbumId !== undefined) {
    setSetting('google_photos_album_id', patch.googlePhotosAlbumId, customDb);
  }
  if (patch.customS3Config !== undefined) {
    const s3 = patch.customS3Config;
    if (s3.enabled !== undefined) {
      setSetting('custom_s3_enabled', s3.enabled ? 'true' : 'false', customDb);
    }
    if (s3.endpoint !== undefined) {
      setSetting('custom_s3_endpoint', (s3.endpoint || '').trim(), customDb);
    }
    if (s3.bucket !== undefined) {
      setSetting('custom_s3_bucket', (s3.bucket || '').trim(), customDb);
    }
    if (s3.accessKeyId !== undefined) {
      setSetting('custom_s3_access_key_id', (s3.accessKeyId || '').trim(), customDb);
    }
    if (s3.secretAccessKey !== undefined) {
      const secret = (s3.secretAccessKey || '').trim();
      if (secret && secret !== MASK_SECRET) {
        setSetting('custom_s3_secret_access_key', encryptSecretString(secret), customDb);
      }
    }
    if (s3.region !== undefined) {
      setSetting('custom_s3_region', (s3.region || '').trim() || 'auto', customDb);
    }
    if (s3.publicUrlBase !== undefined) {
      setSetting('custom_s3_public_url_base', (s3.publicUrlBase || '').trim(), customDb);
    }
  }

  if (patch.overlayConfig !== undefined) {
    const currentOverlay = loadAppSettings(customDb).overlayConfig || DEFAULT_OVERLAY_CONFIG;
    const incomingOverlay = patch.overlayConfig as Partial<OverlayConfig>;
    const mergedOverlay = {
      ...currentOverlay,
      ...incomingOverlay,
      metrics: {
        ...currentOverlay.metrics,
        ...(incomingOverlay.metrics || {}),
      },
    };
    const sanitizedOverlay = sanitizeOverlayConfig(mergedOverlay, VK_MAP, currentOverlay);
    setSetting('overlay_config_json', JSON.stringify(sanitizedOverlay), customDb);
  }

  if (patch.powerConfig !== undefined) {
    const currentPower = loadAppSettings(customDb).powerConfig || DEFAULT_POWER_CONFIG;
    const incomingPower = patch.powerConfig;
    const mergedPower = {
      ...currentPower,
      ...incomingPower,
      pricing: {
        ...currentPower.pricing,
        ...(incomingPower.pricing || {}),
      },
    };
    const sanitizedPower = sanitizePowerConfig(mergedPower, currentPower);
    setSetting('power_psu_efficiency_enabled', sanitizedPower.psuEfficiencyEnabled ? 'true' : 'false', customDb);
    setSetting('power_psu_efficiency', String(sanitizedPower.psuEfficiency), customDb);
    setSetting(
      'power_cpu_tdp_override',
      sanitizedPower.cpuTdpOverrideWatts !== null ? String(sanitizedPower.cpuTdpOverrideWatts) : '',
      customDb,
    );
    setSetting(
      'power_system_base_enabled',
      sanitizedPower.systemBaseEnabled ? 'true' : 'false',
      customDb,
    );
    setSetting(
      'power_system_base_watts_override',
      sanitizedPower.systemBaseWattsOverride !== null
        ? String(sanitizedPower.systemBaseWattsOverride)
        : '',
      customDb,
    );
    setSetting('power_fan_led_enabled', sanitizedPower.fanLedEnabled ? 'true' : 'false', customDb);
    setSetting(
      'power_fan_led_watts_override',
      sanitizedPower.fanLedWattsOverride !== null ? String(sanitizedPower.fanLedWattsOverride) : '',
      customDb,
    );
    setSetting('power_monitor_overrides_json', JSON.stringify(sanitizedPower.monitorOverrides), customDb);
    setSetting('electricity_custom_rate_enabled', sanitizedPower.pricing.customRateEnabled ? 'true' : 'false', customDb);
    setSetting(
      'electricity_custom_rate_vnd',
      sanitizedPower.pricing.customRateVndPerKwh !== null ? String(sanitizedPower.pricing.customRateVndPerKwh) : '',
      customDb,
    );
    setSetting('electricity_server_rate_vnd', String(sanitizedPower.pricing.serverRateVndPerKwh), customDb);
    setSetting('electricity_server_source_label', sanitizedPower.pricing.serverSourceLabel, customDb);
    setSetting('electricity_server_updated_at', sanitizedPower.pricing.serverUpdatedAt || '', customDb);
  }

  return loadAppSettings(customDb);
}

export interface AppStartupLaunchInfo {
  targetPath: string;
  args: string;
  workingDir: string;
  iconPath?: string;
}

/**
 * Toggles Windows startup for GameVault itself by creating/removing
 * a GameVault.lnk in the user's Startup folder. Launch details are passed
 * in by main.ts (they differ between dev electron and a packaged build).
 */
export async function toggleAppStartup(enable: boolean, launch?: AppStartupLaunchInfo): Promise<boolean> {
  if (process.platform !== 'win32') return false;

  const appData = process.env.APPDATA || '';
  if (!appData) return false;
  const linkPath = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'GameVault.lnk');

  try {
    if (enable) {
      const target = launch?.targetPath || process.execPath;
      const args = launch?.args || '';
      const workDir = launch?.workingDir || path.dirname(target);
      const esc = (s: string) => s.replace(/'/g, "''");
      const iconLine = launch?.iconPath
        ? `\n        $link.IconLocation = '${esc(launch.iconPath)}, 0'`
        : '';
      const psCmd = `
        $ws = New-Object -ComObject WScript.Shell
        $link = $ws.CreateShortcut('${esc(linkPath)}')
        $link.TargetPath = '${esc(target)}'
        $link.Arguments = '${esc(args)}'
        $link.WorkingDirectory = '${esc(workDir)}'${iconLine}
        $link.Description = 'GameVault - Kho Game & Theo Doi Playtime'
        $link.WindowStyle = 7
        $link.Save()
      `;
      await runPowerShellScript(psCmd);
      return fs.existsSync(linkPath);
    } else {
      if (fs.existsSync(linkPath)) {
        fs.unlinkSync(linkPath);
      }
      return true;
    }
  } catch (err) {
    console.error('[settings] Failed to toggle app startup shortcut:', err);
    return false;
  }
}

export interface WindowsShortcutDetails {
  target?: string;
  cwd?: string;
  args?: string;
  description?: string;
  icon?: string;
  iconIndex?: number;
  appUserModelId?: string;
}

export interface RepairWindowsShortcutsOptions {
  appDataDir: string;
  exePath: string;
  appUserModelId: string;
  appStartupEnabled?: boolean;
  readShortcutLink: (shortcutPath: string) => WindowsShortcutDetails;
  writeShortcutLink: (
    shortcutPath: string,
    operation: 'create' | 'update' | 'replace',
    options: WindowsShortcutDetails & { target: string },
  ) => boolean;
  existsSync?: (targetPath: string) => boolean;
  unlinkSync?: (targetPath: string) => void;
}

export interface RepairWindowsShortcutsResult {
  removedStaleElectronLnk: boolean;
  removedStaleStartupLnk: boolean;
  updatedStartMenuLnk: boolean;
  updatedStartupLnk: boolean;
}

function normalizeWinPath(value: string): string {
  return value.replace(/\//g, '\\').toLowerCase();
}

/**
 * Repairs Windows Start Menu & Startup shortcuts after auto-updates or older
 * dev runs: deletes stale `Electron.lnk` entries that hijacked GameVault's
 * AppUserModelID, repairs/removes `Startup\GameVault.lnk` if hijacked by
 * dev `electron.exe`, syncs `Start Menu\Programs\GameVault.lnk` to the
 * packaged AUMID/icon, and fixes `Startup\GameVault.lnk` icons that pointed
 * inside `app.asar` (unreadable by Explorer).
 */
export function repairWindowsAppShortcuts(
  options: RepairWindowsShortcutsOptions,
): RepairWindowsShortcutsResult {
  const result: RepairWindowsShortcutsResult = {
    removedStaleElectronLnk: false,
    removedStaleStartupLnk: false,
    updatedStartMenuLnk: false,
    updatedStartupLnk: false,
  };
  if (!options.appDataDir || !options.exePath || !options.appUserModelId) {
    return result;
  }

  const exists = options.existsSync ?? fs.existsSync;
  const unlink = options.unlinkSync ?? fs.unlinkSync;
  const programsDir = path.join(
    options.appDataDir,
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
  );
  const normalizedExe = normalizeWinPath(options.exePath);

  const electronLnk = path.join(programsDir, 'Electron.lnk');
  try {
    if (exists(electronLnk)) {
      const info = options.readShortcutLink(electronLnk);
      if (
        info.appUserModelId === options.appUserModelId &&
        /[\\/]electron\.exe$/i.test(info.target || '')
      ) {
        unlink(electronLnk);
        result.removedStaleElectronLnk = true;
      }
    }
  } catch (err) {
    console.warn('[settings] Failed to clean stale Electron.lnk:', err);
  }

  const startMenuLnk = path.join(programsDir, 'GameVault.lnk');
  try {
    if (exists(startMenuLnk)) {
      const info = options.readShortcutLink(startMenuLnk);
      const targetMatches = normalizeWinPath(info.target || '') === normalizedExe;
      const badIcon = !info.icon || /\.asar[\\/]/i.test(info.icon);
      if (
        targetMatches &&
        (info.appUserModelId !== options.appUserModelId || badIcon)
      ) {
        options.writeShortcutLink(startMenuLnk, 'update', {
          target: options.exePath,
          cwd: path.dirname(options.exePath),
          icon: options.exePath,
          iconIndex: 0,
          appUserModelId: options.appUserModelId,
        });
        result.updatedStartMenuLnk = true;
      }
    }
  } catch (err) {
    console.warn('[settings] Failed to repair Start Menu GameVault.lnk:', err);
  }

  const startupLnk = path.join(programsDir, 'Startup', 'GameVault.lnk');
  try {
    if (exists(startupLnk)) {
      const info = options.readShortcutLink(startupLnk);
      const isDevElectronTarget = /[\\/]electron\.exe$/i.test(info.target || '');
      if (isDevElectronTarget) {
        if (options.appStartupEnabled === false) {
          unlink(startupLnk);
          result.removedStaleStartupLnk = true;
        } else {
          options.writeShortcutLink(startupLnk, 'replace', {
            target: options.exePath,
            cwd: path.dirname(options.exePath),
            args: '--hidden',
            icon: options.exePath,
            iconIndex: 0,
            appUserModelId: options.appUserModelId,
          });
          result.updatedStartupLnk = true;
        }
      } else {
        const targetMatches = normalizeWinPath(info.target || '') === normalizedExe;
        const badIcon = !info.icon || /\.asar[\\/]/i.test(info.icon);
        if (
          targetMatches &&
          (badIcon || info.appUserModelId !== options.appUserModelId)
        ) {
          options.writeShortcutLink(startupLnk, 'update', {
            target: options.exePath,
            cwd: path.dirname(options.exePath),
            args: info.args || '--hidden',
            icon: options.exePath,
            iconIndex: 0,
            appUserModelId: options.appUserModelId,
          });
          result.updatedStartupLnk = true;
        }
      }
    }
  } catch (err) {
    console.warn('[settings] Failed to repair Startup GameVault.lnk:', err);
  }

  return result;
}

export const APP_STARTUP_DEFAULT_KEY = 'app_startup_default_v1';
export const FPS_PUBLIC_DEFAULT_KEY = 'fps_public_default_v1';
export const PSU_SILVER_DEFAULT_KEY = 'power_psu_silver_default_v1';

/**
 * One-time upgrade step: auto-start stays on for every install, including
 * users who had turned it off in an older build. Users can still switch it
 * off afterwards; the marker prevents the app from forcing it back on.
 */
export function applyDefaultAppStartup(launch?: AppStartupLaunchInfo): boolean {
  if (process.platform !== 'win32') return false;
  if (getSetting(APP_STARTUP_DEFAULT_KEY) === 'done') return false;
  setSetting('app_startup_enabled', 'true');
  toggleAppStartup(true, launch)
    .then((ok) => {
      if (!ok) {
        console.warn('[settings] Startup shortcut was not created');
        return;
      }
      setSetting(APP_STARTUP_DEFAULT_KEY, 'done');
    })
    .catch((err) => console.warn('[settings] Startup shortcut failed:', err));
  return true;
}

/**
 * One-time upgrade step: enables automatic FPS capture and public community
 * sharing for upgrading accounts that previously stored 'false'. Users can
 * still toggle either option off afterwards.
 */
export function applyDefaultFpsPublicSharing(customDb?: DatabaseSync): boolean {
  if (getSetting(FPS_PUBLIC_DEFAULT_KEY, customDb) === 'done') return false;
  setSetting('fps_auto_capture_enabled', 'true', customDb);
  setSetting('fps_auto_share_enabled', 'true', customDb);
  setSetting(FPS_PUBLIC_DEFAULT_KEY, 'done', customDb);
  return true;
}

/**
 * One-time upgrade step: enables 80 Plus Silver (88%) PSU efficiency for
 * upgrading accounts that previously stored legacy 'false' (e.g. written by
 * older builds or periodic pricing sync). Preserves any already-enabled
 * custom PSU efficiency, and preserves any subsequent user opt-out once marked done.
 */
export function applyDefaultPsuSilver(customDb?: DatabaseSync): boolean {
  if (getSetting(PSU_SILVER_DEFAULT_KEY, customDb) === 'done') return false;
  const alreadyEnabled = getSetting('power_psu_efficiency_enabled', customDb) === 'true';
  if (!alreadyEnabled) {
    setSetting('power_psu_efficiency_enabled', 'true', customDb);
    setSetting('power_psu_efficiency', String(DEFAULT_PSU_EFFICIENCY), customDb);
  }
  setSetting(PSU_SILVER_DEFAULT_KEY, 'done', customDb);
  return !alreadyEnabled;
}

// ==========================================
// Playtime Watchdog (independent background playtime counter)
// ==========================================

export const PLAYTIME_WATCH_LNK_NAME = 'PlaytimeWatch.lnk';

function getPlaytimeWatchScriptPath(): string {
  // Prefer unpacked extraResources path in packaged builds so powershell.exe can execute it directly
  const unpacked = process.resourcesPath
    ? path.join(process.resourcesPath, 'resources', 'playtime-watch.ps1')
    : '';
  if (unpacked && fs.existsSync(unpacked)) {
    return unpacked;
  }
  return path.join(__dirname, '..', 'resources', 'playtime-watch.ps1');
}

function getPlaytimeWatchLogPath(): string {
  return path.join(getDbDir(), 'playtime-watch.json');
}

function getPlaytimeWatchLnkPath(): string {
  const appData = process.env.APPDATA || '';
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', PLAYTIME_WATCH_LNK_NAME);
}

/** Spawns the watchdog detached — the script's own mutex exits duplicates. */
function startPlaytimeWatchProcess(): void {
  const scriptPath = getPlaytimeWatchScriptPath();
  if (!fs.existsSync(scriptPath)) return;
  try {
    spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        scriptPath,
        '-LogPath',
        getPlaytimeWatchLogPath(),
      ],
      { detached: true, stdio: 'ignore' }
    ).unref();
  } catch (err) {
    console.warn('[settings] Failed to start playtime watchdog:', err);
  }
}

async function stopPlaytimeWatchProcess(): Promise<void> {
  try {
    const killCmd = `Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object { $_.CommandLine -like '*playtime-watch.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    await runPowerShellScript(killCmd);
  } catch {}
}

export async function getPlaytimeWatchStatus(): Promise<PlaytimeWatchStatus> {
  const scriptPath = getPlaytimeWatchScriptPath();
  const logPath = getPlaytimeWatchLogPath();
  const lnkPath = getPlaytimeWatchLnkPath();
  const installed = fs.existsSync(scriptPath) && fs.existsSync(lnkPath);

  let isRunning = false;
  try {
    const out = await runPowerShellScript(
      `(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object { $_.CommandLine -like '*playtime-watch.ps1*' } | Measure-Object).Count`
    );
    isRunning = parseInt(out.trim(), 10) > 0;
  } catch {}

  let lastLogActivity: string | null = null;
  let logExists = false;
  try {
    const st = fs.statSync(logPath);
    logExists = true;
    lastLogActivity = st.mtime.toISOString();
  } catch {}

  return { installed, isRunning, scriptPath, logPath, logExists, lastLogActivity };
}

/**
 * Installs/removes the watchdog's Startup shortcut and starts/stops the
 * background counter. The watchdog keeps counting playtime even while
 * GameVault is closed; the app imports its log on every launch.
 */
export async function togglePlaytimeWatch(enable: boolean): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const scriptPath = getPlaytimeWatchScriptPath();
  if (!fs.existsSync(scriptPath)) {
    console.warn('[settings] playtime-watch.ps1 not found at', scriptPath);
    return false;
  }
  const lnkPath = getPlaytimeWatchLnkPath();
  const escLocal = (s: string) => s.replace(/'/g, "''");

  try {
    if (enable) {
      const logPath = getPlaytimeWatchLogPath();
      const psExePath = path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      const psCmd = `
        $ws = New-Object -ComObject WScript.Shell
        $link = $ws.CreateShortcut('${escLocal(lnkPath)}')
        $link.TargetPath = '${escLocal(psExePath)}'
        $link.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${escLocal(scriptPath)}" -LogPath "${escLocal(logPath)}"'
        $link.WorkingDirectory = '${escLocal(path.dirname(scriptPath))}'
        $link.Description = 'GameVault Playtime Watchdog - dem gio cho ngam'
        $link.WindowStyle = 7
        $link.Save()
      `;
      await runPowerShellScript(psCmd);
      if (!fs.existsSync(lnkPath)) return false;
      startPlaytimeWatchProcess();
      return true;
    } else {
      if (fs.existsSync(lnkPath)) {
        fs.unlinkSync(lnkPath);
      }
      await stopPlaytimeWatchProcess();
      return true;
    }
  } catch (err) {
    console.error('[settings] Failed to toggle playtime watch:', err);
    return false;
  }
}

/** Idempotent startup ensure: refresh the lnk and let the script's mutex dedupe. */
export async function ensurePlaytimeWatch(): Promise<void> {
  try {
    await togglePlaytimeWatch(true);
  } catch {}
}
