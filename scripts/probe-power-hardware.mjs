import os from 'node:os';
import { computePowerAggregate } from '../src/shared/power.ts';
import { GpuPowerMonitor } from '../src/main/power/gpu-power.ts';
import { CpuPowerMonitor } from '../src/main/power/cpu-power.ts';
import { MonitorPowerManager } from '../src/main/power/monitor-power.ts';

async function main() {
  const cpuName = os.cpus()?.[0]?.model || null;
  const gpu = new GpuPowerMonitor();
  const cpu = new CpuPowerMonitor(cpuName);
  const monitor = new MonitorPowerManager({
    // Keep hardware probe purely local & fast without mutating cloud cache
    fetchImpl: async () => new Response('{"found":false}', { status: 200 }),
    getAuthToken: async () => null,
  });

  try {
    // Prime delta-based sensors (GetSystemTimes, IGCL energy counter)
    await Promise.all([gpu.sample(), cpu.sample(), monitor.refreshMonitors(true)]);
    await new Promise((r) => setTimeout(r, 250));

    const [gpuReading, cpuReading, monitorSnapshot] = await Promise.all([
      gpu.sample(),
      cpu.sample(),
      monitor.sample(),
    ]);

    const aggregate = computePowerAggregate({
      gpuWatts: gpuReading.watts,
      cpuWatts: cpuReading.watts,
      monitorWatts: monitorSnapshot.totalMonitorWatts,
      psuEfficiencyEnabled: false,
      psuEfficiency: 0.85,
    });

    const summary = {
      platform: process.platform,
      arch: process.arch,
      timestamp: new Date().toISOString(),
      gpu: gpuReading,
      cpu: cpuReading,
      monitors: monitorSnapshot.monitors,
      monitorSummary: {
        count: monitorSnapshot.monitors.length,
        totalMonitorWatts: monitorSnapshot.totalMonitorWatts,
        primarySource: monitorSnapshot.primarySource,
        primaryBrightnessPct: monitorSnapshot.primaryBrightnessPct,
        overallDisplayState: monitorSnapshot.overallDisplayState,
      },
      aggregate,
    };

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    gpu.dispose();
    cpu.dispose();
    monitor.dispose();
  }
}

main().catch((err) => {
  console.error('[probe-power-hardware] Failed:', err);
  process.exitCode = 1;
});
