const SAMPLE_RATE = 44_100;
const DURATION_SECONDS = 0.42;
const TOTAL_SAMPLES = Math.round(SAMPLE_RATE * DURATION_SECONDS);
const TWO_PI = Math.PI * 2;

// Winmm PlaySound flags: SND_SYNC=0, SND_ASYNC=1, SND_NODEFAULT=2, SND_MEMORY=4
const SND_ASYNC = 0x0001;
const SND_NODEFAULT = 0x0002;
const SND_MEMORY = 0x0004;

interface SoundRuntime {
  koffi: any;
  playSoundW: (pszSound: unknown, hmod: unknown, fdwSound: number) => boolean;
  wavPtr: unknown;
}

let runtime: SoundRuntime | null = null;
let runtimeFailed = false;

/**
 * Synthesize a quirky, Discord-inspired 3-part bouncy pop-chime ("bloop-pluck-shimmer")
 * as a 44.1 kHz, 16-bit signed PCM mono RIFF/WAVE buffer.
 */
export function buildChatNotificationWav(): Buffer {
  const samples = new Float64Array(TOTAL_SAMPLES);

  // Note 1 (0.00s - 0.11s): Quick upward pitch-bend "bloop" (659 Hz -> 880 Hz over 28ms)
  {
    const startSample = 0;
    const endSample = Math.min(TOTAL_SAMPLES, Math.round(0.11 * SAMPLE_RATE));
    const glideEnd = 0.028;
    const attack = 0.003;
    let phase = 0;
    for (let i = startSample; i < endSample; i++) {
      const t = (i - startSample) / SAMPLE_RATE;
      const glideProgress = Math.min(1, t / glideEnd);
      const eased = 1 - (1 - glideProgress) * (1 - glideProgress);
      const freq = 659 + (880 - 659) * eased;
      phase += (TWO_PI * freq) / SAMPLE_RATE;
      const env = (t < attack ? t / attack : 1) * Math.exp(-t * 28);
      const tone = Math.sin(phase) * 0.84 + Math.sin(phase * 2) * 0.16;
      samples[i] += tone * env * 0.72;
    }
  }

  // Note 2 (0.085s - 0.23s): Quirky marimba/kalimba pop (1020 Hz -> 1109 Hz over 15ms)
  {
    const startSample = Math.round(0.085 * SAMPLE_RATE);
    const endSample = Math.min(TOTAL_SAMPLES, Math.round(0.23 * SAMPLE_RATE));
    const scoopEnd = 0.015;
    const attack = 0.0025;
    let phase = 0;
    for (let i = startSample; i < endSample; i++) {
      const t = (i - startSample) / SAMPLE_RATE;
      const scoopProgress = Math.min(1, t / scoopEnd);
      const freq = 1020 + (1109 - 1020) * scoopProgress;
      phase += (TWO_PI * freq) / SAMPLE_RATE;
      const env = (t < attack ? t / attack : 1) * Math.exp(-t * 24);
      const woodyPluck = Math.sin(phase * 3) * Math.exp(-t * 55) * 0.22;
      const tone = Math.sin(phase) * 0.85 + woodyPluck;
      samples[i] += tone * env * 0.82;
    }
  }

  // Note 3 (0.165s - 0.42s): Bright resonant chime (1318.5 Hz + soft 5th shimmer at 1975.5 Hz)
  {
    const startSample = Math.round(0.165 * SAMPLE_RATE);
    const endSample = TOTAL_SAMPLES;
    const duration = (endSample - startSample) / SAMPLE_RATE;
    const attack = 0.003;
    const fadeOutStart = Math.max(0, duration - 0.025);
    for (let i = startSample; i < endSample; i++) {
      const t = (i - startSample) / SAMPLE_RATE;
      const fadeOut = t > fadeOutStart ? Math.max(0, (duration - t) / 0.025) : 1;
      const env = (t < attack ? t / attack : 1) * Math.exp(-t * 11.5) * fadeOut;
      const fundamental = Math.sin(TWO_PI * 1318.5 * t);
      const shimmer = Math.sin(TWO_PI * 1975.5 * t) * 0.12;
      samples[i] += (fundamental + shimmer) * env * 0.88;
    }
  }

  // Find peak to normalize safely to ~0.72 of Int16 max
  let peak = 0;
  for (let i = 0; i < TOTAL_SAMPLES; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  const scale = peak > 0 ? (0.72 * 32767) / peak : 0;

  const dataByteLength = TOTAL_SAMPLES * 2;
  const wav = Buffer.alloc(44 + dataByteLength);

  // RIFF header
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataByteLength, 4);
  wav.write('WAVE', 8, 'ascii');

  // fmt chunk
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16); // PCM chunk size
  wav.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  wav.writeUInt16LE(1, 22); // NumChannels = 1 (Mono)
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28); // ByteRate
  wav.writeUInt16LE(2, 32); // BlockAlign
  wav.writeUInt16LE(16, 34); // BitsPerSample

  // data chunk
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataByteLength, 40);

  for (let i = 0; i < TOTAL_SAMPLES; i++) {
    const scaled = Math.round(samples[i] * scale);
    const clamped = Math.max(-32767, Math.min(32767, scaled));
    wav.writeInt16LE(clamped, 44 + i * 2);
  }

  return wav;
}

function ensureSoundRuntime(): SoundRuntime | null {
  if (runtime) return runtime;
  if (runtimeFailed || process.platform !== 'win32') return null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const winmm = koffi.load('winmm.dll');
    const playSoundW = winmm.func('PlaySoundW', 'bool', ['void *', 'void *', 'uint32']);
    const wav = buildChatNotificationWav();
    const wavPtr = koffi.alloc('uint8', wav.length);
    koffi.encode(wavPtr, koffi.array('uint8', wav.length), wav);
    runtime = { koffi, playSoundW, wavPtr };
    return runtime;
  } catch {
    runtimeFailed = true;
    return null;
  }
}

export function playChatNotificationSound(): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const rt = ensureSoundRuntime();
    if (!rt) return false;
    return Boolean(rt.playSoundW(rt.wavPtr, null, SND_MEMORY | SND_ASYNC | SND_NODEFAULT));
  } catch {
    return false;
  }
}

export function disposeChatSound(): void {
  const current = runtime;
  runtime = null;
  runtimeFailed = false;
  if (!current) return;
  try {
    current.playSoundW(null, null, 0);
  } catch {}
  try {
    current.koffi.free(current.wavPtr);
  } catch {}
}
