import { execFile } from 'node:child_process';
import { normalizeGpuPciId, type PowerHardwareInventory } from '../../shared/hardware-power-specs.ts';

const INVENTORY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[pscustomobject]@{
  cpus = @(Get-CimInstance Win32_Processor | ForEach-Object { $_.Name })
  gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
    if ($_.PNPDeviceID -like 'PCI\*') {
      [pscustomobject]@{ name = $_.Name; pciId = $_.PNPDeviceID }
    }
  })
} | ConvertTo-Json -Depth 3 -Compress`;

export async function getPowerHardwareInventory(): Promise<PowerHardwareInventory> {
  if (process.platform !== 'win32') return { cpus: [], gpus: [] };

  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', INVENTORY_SCRIPT],
      { encoding: 'utf8', timeout: 10_000, windowsHide: true },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        try {
          const result = JSON.parse(stdout) as PowerHardwareInventory;
          resolve({
            cpus: result.cpus.map((name) => name.trim()).filter(Boolean),
            gpus: result.gpus.map((gpu) => ({
              name: gpu.name?.trim() || 'GPU',
              pciId: normalizeGpuPciId(gpu.pciId),
            })),
          });
        } catch (parseError) {
          reject(parseError);
        }
      },
    );
  });
}
