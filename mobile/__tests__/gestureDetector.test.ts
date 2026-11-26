/** Badge gesture timings (docs/BLE_SPEC.md section 4): long = 2000 ms held, multi-tap gap = 400 ms. */
import { GESTURE_TIMING, GestureDetector, gestureForTapCount, type Timers } from '../src/badge/gestureDetector';
import type { Gesture } from '../src/badge/types';

/** A tiny fake clock so tests control time exactly. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id) => {
      pending.delete(id as number);
    },
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      pending.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  return { timers, advance };
}

function setup() {
  const { timers, advance } = fakeTimers();
  const seen: Gesture[] = [];
  const detector = new GestureDetector((g) => seen.push(g), GESTURE_TIMING, timers);
  const tap = (holdMs = 80) => {
    detector.pressIn();
    advance(holdMs);
    detector.pressOut();
  };
  return { detector, seen, advance, tap };
}

test('timings are the documented ones', () => {
  expect(GESTURE_TIMING).toEqual({ longPressMs: 2000, multiTapGapMs: 400, debounceMs: 25 });
});

test('one tap = single, only after the 400 ms gap', () => {
  const { seen, advance, tap } = setup();
  tap();
  advance(399);
  expect(seen).toEqual([]);
  advance(1);
  expect(seen).toEqual(['single']);
});

test('two taps = double, three = triple, four still triple', () => {
  for (const [count, expected] of [
    [2, 'double'],
    [3, 'triple'],
    [4, 'triple'],
  ] as const) {
    const { seen, advance, tap } = setup();
    for (let i = 0; i < count; i += 1) {
      tap();
      advance(250); // inside the gap
    }
    advance(400);
    expect(seen).toEqual([expected]);
  }
});

test('taps further apart than the gap are separate singles', () => {
  const { seen, advance, tap } = setup();
  tap();
  advance(450);
  tap();
  advance(450);
  expect(seen).toEqual(['single', 'single']);
});

test('long press fires at 2000 ms while still held; the release adds nothing', () => {
  const { detector, seen, advance } = setup();
  detector.pressIn();
  advance(1999);
  expect(seen).toEqual([]);
  advance(1);
  expect(seen).toEqual(['long']);
  advance(3000);
  detector.pressOut();
  advance(1000);
  expect(seen).toEqual(['long']);
});

test('a press released at 1999 ms is a tap, not a long press', () => {
  const { seen, advance, tap } = setup();
  tap(1999);
  advance(400);
  expect(seen).toEqual(['single']);
});

test('tap then hold reports only the long press', () => {
  const { detector, seen, advance, tap } = setup();
  tap();
  advance(200);
  detector.pressIn();
  advance(2000);
  detector.pressOut();
  advance(1000);
  expect(seen).toEqual(['long']);
});

test('reset() drops a gesture in progress', () => {
  const { detector, seen, advance, tap } = setup();
  tap();
  detector.reset();
  advance(1000);
  detector.pressIn();
  detector.reset();
  advance(3000);
  expect(seen).toEqual([]);
});

test('a second pressIn without release is ignored', () => {
  const { detector, seen, advance } = setup();
  detector.pressIn();
  advance(100);
  detector.pressIn();
  detector.pressOut();
  advance(400);
  expect(seen).toEqual(['single']);
});

test('tap counts map to gestures', () => {
  expect([0, 1, 2, 3, 7].map(gestureForTapCount)).toEqual([null, 'single', 'double', 'triple', 'triple']);
});
