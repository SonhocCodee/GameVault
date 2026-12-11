export type FrameLimitRequest =
  | { unit: 'fps' | 'ms'; value: number }
  | { unit: 'off' };

export interface FrameLimitStatus {
  status: 'unsupported' | 'no-exe' | 'missing' | 'stopped' | 'ready' | 'error';
  exeName?: string;
  fps?: number;
  inherited?: boolean;
  nativeFrametimeLimit?: boolean;
  detectionDisabled?: boolean;
}

export type FrameLimitResult =
  | { ok: true; snapshot: FrameLimitStatus }
  | { ok: false; reason: 'unavailable' | 'invalid' | 'permission' | 'changed' | 'save' | 'reload' };

export function toFrameLimitFps(request: FrameLimitRequest): number | null {
  if (request?.unit === 'off') return 0;
  if ((request?.unit !== 'fps' && request?.unit !== 'ms') ||
      typeof request.value !== 'number' || !Number.isFinite(request.value) || request.value <= 0) {
    return null;
  }
  const fps = Math.round((request.unit === 'ms' ? 1000 / request.value : request.value) * 100) / 100;
  return fps >= 1 && fps <= 1000 ? fps : null;
}
