// node --experimental-transform-types scripts/check-events.mjs
import assert from 'node:assert/strict';

import { BadgeEventTracker, parseButtonEvent } from '../src/badge/events.ts';
import { isNoisy, onPcm, resetAudio, snapshotRolling, startCapture, stopCapture, useAudio } from '../src/capture/audioBuffer.ts';

const bytes = Uint8Array.of(0, 1, 2, 7, 0, 0x40, 0xe2, 1, 0).subarray(1);
assert.deepEqual(parseButtonEvent(bytes), { code: 2, seq: 7, uptime: 123456 });
const events = new BadgeEventTracker();
for (const packet of [bytes.slice(0, 4), bytes.slice(0, 7), Uint8Array.of(...bytes, 0), bytes.with(0, 2), bytes.with(1, 5)]) {
  assert.equal(events.accept('A', packet), null);
}
assert.equal(events.accept('A', bytes), 'double');
assert.equal(events.accept('B', bytes), 'double');
assert.equal(events.accept('A', bytes), null);
assert.equal(events.accept('A', Uint8Array.of(1, 3, 7, 0, 1, 0, 0, 0)), 'triple');
assert.equal(events.accept('A', Uint8Array.of(1, 1, 255, 255, 2, 0, 0, 0)), 'single');
assert.equal(events.accept('A', Uint8Array.of(1, 4, 0, 0, 3, 0, 0, 0)), 'long');

useAudio.getState().setRollingWanted(true);
const first = Symbol();
const second = Symbol();
onPcm(new ArrayBuffer(32000), 16000, 1);
assert.equal(useAudio.getState().bufferedSeconds, 1);
assert.equal(startCapture(first), true);
assert.equal(snapshotRolling(), null);
onPcm(new ArrayBuffer(32000), 16000, 1);
assert.equal(snapshotRolling(), null);
assert.equal(startCapture(second), false);
assert.equal(stopCapture(second), null);
const wav = stopCapture(first);
assert.ok(wav);
assert.equal(isNoisy(wav), false);
assert.equal(isNoisy(wav.slice(0, 20)), null);
assert.equal(isNoisy(wav.with(16, 8)), null);
assert.equal(isNoisy(wav.slice(0, -1)), null);
assert.equal(startCapture(second), true);
assert.equal(stopCapture(first), null);
onPcm(new ArrayBuffer(32000), 16000, 1);
assert.equal(useAudio.getState().captureSeconds, 1);
resetAudio();
assert.equal(snapshotRolling(), null);
assert.equal(stopCapture(second), null);
assert.equal(useAudio.getState().captureOwner, null);
assert.equal(useAudio.getState().rollingWanted, false);
console.log('Badge events and audio reset passed.');
