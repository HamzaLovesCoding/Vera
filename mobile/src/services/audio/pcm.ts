/**
 * In-memory PCM helpers. Nothing here touches the file system: the check-in's rolling 15-second
 * buffer and the quick-log recording live only in these arrays, are encoded to WAV in memory,
 * uploaded, and then zero-filled.
 */

/** Target rate for everything Vera uploads: small (32 kB/s) and plenty for speech. */
export const TARGET_SAMPLE_RATE = 16000;

/** Fixed-size circular buffer of mono 16-bit samples ("the last N seconds"). */
export class PcmRingBuffer {
  readonly sampleRate: number;
  readonly capacity: number;
  private data: Int16Array;
  private writeIndex = 0;
  private filled = 0;

  constructor(sampleRate: number, seconds: number) {
    this.sampleRate = sampleRate;
    this.capacity = Math.max(1, Math.round(sampleRate * seconds));
    this.data = new Int16Array(this.capacity);
  }

  get length(): number {
    return this.filled;
  }

  get seconds(): number {
    return this.filled / this.sampleRate;
  }

  push(samples: Int16Array): void {
    let input = samples;
    if (input.length >= this.capacity) {
      input = input.subarray(input.length - this.capacity);
      this.data.set(input);
      this.writeIndex = 0;
      this.filled = this.capacity;
      return;
    }
    const firstPart = Math.min(input.length, this.capacity - this.writeIndex);
    this.data.set(input.subarray(0, firstPart), this.writeIndex);
    if (firstPart < input.length) this.data.set(input.subarray(firstPart), 0);
    this.writeIndex = (this.writeIndex + input.length) % this.capacity;
    this.filled = Math.min(this.capacity, this.filled + input.length);
  }

  /** Copy of the most recent `maxSeconds` (oldest sample first). */
  snapshot(maxSeconds?: number): Int16Array {
    const wanted = maxSeconds === undefined ? this.filled : Math.min(this.filled, Math.round(maxSeconds * this.sampleRate));
    const out = new Int16Array(wanted);
    const start = (this.writeIndex - wanted + this.capacity) % this.capacity;
    const firstPart = Math.min(wanted, this.capacity - start);
    out.set(this.data.subarray(start, start + firstPart), 0);
    if (firstPart < wanted) out.set(this.data.subarray(0, wanted - firstPart), firstPart);
    return out;
  }

  /** Zero-fills the memory and forgets everything. */
  clear(): void {
    this.data.fill(0);
    this.writeIndex = 0;
    this.filled = 0;
  }
}

/** Growing buffer for a recording of unknown length, capped at `maxSeconds`. */
export class PcmRecorder {
  private chunks: Int16Array[] = [];
  private total = 0;
  readonly maxSamples: number;

  constructor(
    readonly sampleRate: number,
    maxSeconds: number,
  ) {
    this.maxSamples = Math.round(sampleRate * maxSeconds);
  }

  get seconds(): number {
    return this.total / this.sampleRate;
  }

  get full(): boolean {
    return this.total >= this.maxSamples;
  }

  push(samples: Int16Array): void {
    const room = this.maxSamples - this.total;
    if (room <= 0) return;
    const part = samples.length > room ? samples.slice(0, room) : samples.slice();
    this.chunks.push(part);
    this.total += part.length;
  }

  take(): Int16Array {
    const out = new Int16Array(this.total);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
      chunk.fill(0);
    }
    this.chunks = [];
    this.total = 0;
    return out;
  }

  clear(): void {
    for (const chunk of this.chunks) chunk.fill(0);
    this.chunks = [];
    this.total = 0;
  }
}

export function float32ToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/** Interleaved multi-channel -> mono (average). */
export function toMono(samples: Int16Array, channels: number): Int16Array {
  if (channels <= 1) return samples;
  const frames = Math.floor(samples.length / channels);
  const out = new Int16Array(frames);
  for (let f = 0; f < frames; f += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) sum += samples[f * channels + c];
    out[f] = Math.round(sum / channels);
  }
  return out;
}

/** Simple resampler: block average for whole-number ratios, linear interpolation otherwise. */
export function resample(samples: Int16Array, fromRate: number, toRate: number): Int16Array {
  if (fromRate === toRate || samples.length === 0) return samples;
  const ratio = fromRate / toRate;
  const outLength = Math.floor(samples.length / ratio);
  const out = new Int16Array(outLength);
  if (Number.isInteger(ratio)) {
    for (let i = 0; i < outLength; i += 1) {
      let sum = 0;
      for (let k = 0; k < ratio; k += 1) sum += samples[i * ratio + k];
      out[i] = Math.round(sum / ratio);
    }
    return out;
  }
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const left = Math.floor(pos);
    const right = Math.min(left + 1, samples.length - 1);
    const frac = pos - left;
    out[i] = Math.round(samples[left] * (1 - frac) + samples[right] * frac);
  }
  return out;
}

/** Converts one buffer from expo-audio's AudioStream into mono 16 kHz Int16 samples. */
export function normalizeStreamBuffer(
  data: ArrayBuffer,
  encoding: 'int16' | 'float32',
  channels: number,
  sampleRate: number,
): Int16Array {
  const raw = encoding === 'float32' ? float32ToInt16(new Float32Array(data)) : new Int16Array(data.slice(0));
  return resample(toMono(raw, channels), sampleRate, TARGET_SAMPLE_RATE);
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

/** 16-bit PCM WAV (RIFF) built in memory. */
export function encodeWav(samples: Int16Array, sampleRate: number, channels = 1): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // format = PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true); // byte rate
  view.setUint16(32, channels * 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i += 1) view.setInt16(44 + i * 2, samples[i], true);
  return new Uint8Array(buffer);
}

/** Overwrites a buffer after upload, so the bytes don't linger in memory. */
export function wipe(bytes: Uint8Array | Int16Array | null | undefined): void {
  if (bytes) bytes.fill(0);
}
