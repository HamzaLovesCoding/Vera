/** In-memory audio: rolling 15 s buffer, recorder cap, conversions and the WAV header. */
import {
  PcmRecorder,
  PcmRingBuffer,
  TARGET_SAMPLE_RATE,
  encodeWav,
  float32ToInt16,
  normalizeStreamBuffer,
  resample,
  toMono,
  wipe,
} from '../src/services/audio/pcm';
import { placeholderPng, placeholderWav } from '../src/services/audio/placeholder';

const seq = (from: number, n: number) => Int16Array.from({ length: n }, (_, i) => from + i);

describe('rolling buffer ("the last 15 seconds")', () => {
  test('keeps only the newest samples, oldest first', () => {
    const ring = new PcmRingBuffer(10, 1); // capacity 10 samples
    ring.push(seq(0, 4));
    expect(Array.from(ring.snapshot())).toEqual([0, 1, 2, 3]);
    ring.push(seq(4, 9)); // 13 pushed in total, wraps around
    expect(ring.length).toBe(10);
    expect(Array.from(ring.snapshot())).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(Array.from(ring.snapshot(0.3))).toEqual([10, 11, 12]);
  });

  test('one huge push keeps its tail; clear() zero-fills', () => {
    const ring = new PcmRingBuffer(10, 1);
    ring.push(seq(100, 25));
    expect(Array.from(ring.snapshot())).toEqual(Array.from(seq(115, 10)));
    ring.clear();
    expect(ring.length).toBe(0);
    expect(ring.snapshot()).toHaveLength(0);
  });

  test('15 s at 16 kHz', () => {
    const ring = new PcmRingBuffer(TARGET_SAMPLE_RATE, 15);
    for (let i = 0; i < 20; i += 1) ring.push(new Int16Array(TARGET_SAMPLE_RATE)); // 20 s of audio
    expect(ring.seconds).toBe(15);
  });
});

describe('recorder (quick log)', () => {
  test('caps at maxSeconds; take() hands over and wipes the chunks', () => {
    const rec = new PcmRecorder(10, 1);
    const chunk = seq(1, 6);
    rec.push(chunk);
    rec.push(seq(7, 6));
    expect(rec.full).toBe(true);
    expect(rec.seconds).toBe(1);
    const out = rec.take();
    expect(Array.from(out)).toEqual(Array.from(seq(1, 10)));
    expect(rec.seconds).toBe(0);
    expect(Array.from(chunk)).toEqual(Array.from(seq(1, 6))); // the caller's array is not touched
  });
});

describe('conversions', () => {
  test('float32 -> int16 clamps', () => {
    expect(Array.from(float32ToInt16(Float32Array.from([0, 1, -1, 2, -2, 0.5])))).toEqual([0, 32767, -32768, 32767, -32768, 16384]);
  });

  test('stereo -> mono averages', () => {
    expect(Array.from(toMono(Int16Array.from([10, 20, -4, 4]), 2))).toEqual([15, 0]);
  });

  test('48 kHz -> 16 kHz (block average) and 44.1 kHz -> 16 kHz (linear)', () => {
    expect(resample(new Int16Array(48000), 48000, 16000)).toHaveLength(16000);
    expect(Array.from(resample(Int16Array.from([3, 3, 3, 9, 9, 9]), 48000, 16000))).toEqual([3, 9]);
    expect(resample(new Int16Array(44100), 44100, 16000)).toHaveLength(16000);
  });

  test('stream buffers end up mono 16 kHz int16', () => {
    const stereo48k = new Float32Array(48000 * 2 * 0.1);
    expect(normalizeStreamBuffer(stereo48k.buffer, 'float32', 2, 48000)).toHaveLength(1600);
    const mono16k = Int16Array.from([1, 2, 3, 4]);
    expect(Array.from(normalizeStreamBuffer(mono16k.buffer, 'int16', 1, 16000))).toEqual([1, 2, 3, 4]);
  });
});

describe('WAV encoding', () => {
  test('44-byte RIFF header, 16-bit PCM mono', () => {
    const wav = encodeWav(Int16Array.from([0, -1, 256]), 16000);
    const view = new DataView(wav.buffer);
    const ascii = (o: number, n: number) => String.fromCharCode(...wav.slice(o, o + n));
    expect(wav).toHaveLength(44 + 6);
    expect(ascii(0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 6);
    expect(ascii(8, 8)).toBe('WAVEfmt ');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe('data');
    expect(view.getInt16(46, true)).toBe(-1);
    expect(view.getInt16(48, true)).toBe(256);
  });

  test('wipe() zero-fills after upload', () => {
    const wav = encodeWav(seq(1, 10), 16000);
    wipe(wav);
    expect(wav.every((b) => b === 0)).toBe(true);
    expect(() => wipe(null)).not.toThrow();
  });

  test('demo media for the web preview is generated in memory', () => {
    const wav = placeholderWav(1.5);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(wav.length).toBe(44 + 16000 * 1.5 * 2);
    const png = placeholderPng();
    expect(Array.from(png.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });
});
