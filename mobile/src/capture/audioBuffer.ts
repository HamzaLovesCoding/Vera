/**
 * In-memory audio capture. Nothing here ever touches the disk.
 *
 * Two consumers share one microphone stream:
 * - the rolling buffer: always holds the most recent 15 seconds while
 *   "Keep the last 15 seconds ready" is on, overwriting older audio, so a
 *   check-in can send what was heard *before* the button press;
 * - a capture: collects everything from start() to stop(), used by the
 *   check-in fallback (listen for the next N seconds) and by Quick log.
 *
 * Audio is downsampled to 16 kHz mono int16 (what speech models expect)
 * and packaged as WAV only at the moment it is sent.
 */
import { create } from 'zustand';

export const TARGET_RATE = 16000;
export const ROLLING_SECONDS = 15;
export const MAX_CAPTURE_SECONDS = 180;

let ring: Int16Array[] = [];
let ringSamples = 0;
let capture: Int16Array[] | null = null;
let captureSamples = 0;

type AudioState = {
  /** The stream should run while either of these is true. */
  rollingWanted: boolean;
  captureActive: boolean;
  captureOwner: symbol | null;
  /** Vera is reading a result aloud; the mic pauses (see feedback/speech.ts). */
  speechActive: boolean;
  streaming: boolean;
  bufferedSeconds: number;
  captureSeconds: number;
  setRollingWanted: (v: boolean) => void;
  setStreaming: (v: boolean) => void;
  setSpeechActive: (v: boolean) => void;
};

export const useAudio = create<AudioState>((set) => ({
  rollingWanted: false,
  captureActive: false,
  captureOwner: null,
  speechActive: false,
  streaming: false,
  bufferedSeconds: 0,
  captureSeconds: 0,
  setRollingWanted: (v) => {
    if (!v) clearRing();
    set({ rollingWanted: v, bufferedSeconds: v ? ringSamples / TARGET_RATE : 0 });
  },
  setStreaming: (v) => set({ streaming: v }),
  setSpeechActive: (v) => set({ speechActive: v }),
}));

function clearRing() {
  ring = [];
  ringSamples = 0;
}

/** Simple box-filter downsample. Good enough for speech; avoids a DSP dependency. */
function toTarget(data: ArrayBuffer, rate: number, channels: number): Int16Array {
  const src = new Int16Array(data);
  const frames = Math.floor(src.length / channels);
  const ratio = rate / TARGET_RATE;
  if (ratio <= 1 && channels === 1) return src.slice();
  const outLen = Math.floor(frames / Math.max(ratio, 1));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    let n = 0;
    for (let f = start; f < end && f < frames; f++) {
      for (let c = 0; c < channels; c++) {
        sum += src[f * channels + c];
        n++;
      }
    }
    out[i] = n ? Math.round(sum / n) : 0;
  }
  return out;
}

/** Called for every PCM buffer from the mic stream. */
export function onPcm(data: ArrayBuffer, sampleRate: number, channels: number) {
  const chunk = toTarget(data, sampleRate, channels);
  const st = useAudio.getState();
  // Private recordings must never become a later check-in snapshot.
  if (st.rollingWanted && !capture && !st.speechActive) {
    ring.push(chunk);
    ringSamples += chunk.length;
    const max = ROLLING_SECONDS * TARGET_RATE;
    while (ringSamples - (ring[0]?.length ?? 0) >= max) {
      ringSamples -= ring.shift()!.length;
    }
  }
  if (capture && captureSamples < MAX_CAPTURE_SECONDS * TARGET_RATE) {
    capture.push(chunk);
    captureSamples += chunk.length;
  }
  useAudio.setState({
    bufferedSeconds: st.rollingWanted ? Math.min(ringSamples / TARGET_RATE, ROLLING_SECONDS) : 0,
    captureSeconds: capture ? captureSamples / TARGET_RATE : 0,
  });
}

/** Last 15 seconds as WAV, or null if the rolling buffer is empty. */
export function snapshotRolling(): Uint8Array | null {
  if (!ringSamples) return null;
  const max = ROLLING_SECONDS * TARGET_RATE;
  const all = concat(ring, ringSamples);
  return wav(all.length > max ? all.subarray(all.length - max) : all);
}

export function resetAudio() {
  clearRing();
  capture = null;
  captureSamples = 0;
  useAudio.setState(useAudio.getInitialState());
}

export function startCapture(owner: symbol): boolean {
  if (capture || useAudio.getState().speechActive) return false;
  clearRing();
  capture = [];
  captureSamples = 0;
  useAudio.setState({ captureActive: true, captureOwner: owner, captureSeconds: 0, bufferedSeconds: 0 });
  return true;
}

export function stopCapture(owner: symbol): Uint8Array | null {
  if (!capture || useAudio.getState().captureOwner !== owner) return null;
  const chunks = capture;
  const n = captureSamples;
  capture = null;
  captureSamples = 0;
  useAudio.setState({ captureActive: false, captureOwner: null, captureSeconds: 0 });
  if (!chunks || !n) return null;
  return wav(concat(chunks, n));
}

// The coach's own cut-off (reality_check/coach/context.py NOISY_RMS): RMS on a 0-1 scale.
const NOISY_RMS = 0.05;

/**
 * Whether a 16-bit PCM WAV (the phone's own or the badge's) is loud enough to count as a noisy place.
 * Null if the file isn't one this can read. Worked out here, so only the yes/no leaves the phone.
 */
export function isNoisy(wavBytes: Uint8Array): boolean | null {
  const v = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const tag = (o: number) => String.fromCharCode(...wavBytes.subarray(o, o + 4));
  if (wavBytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let bits = 0;
  // The badge's WAV may carry extra chunks, so walk them instead of assuming a 44-byte header.
  for (let o = 12; o + 8 <= wavBytes.length; ) {
    const size = v.getUint32(o + 4, true);
    if (o + 8 + size > wavBytes.length) return null;
    if (tag(o) === 'fmt ') {
      if (size < 16 || v.getUint16(o + 8, true) !== 1) return null;
      bits = v.getUint16(o + 22, true);
    }
    if (tag(o) === 'data') {
      if (bits !== 16 || size % 2) return null;
      const n = size / 2;
      if (!n) return null;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const s = v.getInt16(o + 8 + i * 2, true) / 32768;
        sum += s * s;
      }
      return Math.sqrt(sum / n) >= NOISY_RMS;
    }
    o += 8 + size + (size % 2);
  }
  return null;
}

export function captureReachedLimit(): boolean {
  return captureSamples >= MAX_CAPTURE_SECONDS * TARGET_RATE;
}

function concat(chunks: Int16Array[], total: number): Int16Array {
  const out = new Int16Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

function wav(pcm: Int16Array): Uint8Array {
  const bytes = pcm.length * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, TARGET_RATE, true);
  v.setUint32(28, TARGET_RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, bytes, true);
  new Int16Array(buf, 44).set(pcm);
  return new Uint8Array(buf);
}
