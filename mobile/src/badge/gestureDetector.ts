/**
 * Turns raw button presses into the four Vera gestures. The on-screen badge uses this class, and
 * docs/hardware/ has the same state machine for the real badge (gesture detection happens on the
 * badge; see docs/BLE_SPEC.md, "Gesture detection").
 *
 * Timing rules:
 * - Long press: the button is held for LONG_PRESS_MS (2000 ms). It fires while the button is still
 *   down, so the user feels/sees it at the 2-second mark and knows they can let go.
 * - A press released before 2000 ms is a tap.
 * - After a tap, the detector waits MULTI_TAP_GAP_MS (400 ms) for the next press. When that gap
 *   passes with no new press, it reports 1 tap = single, 2 taps = double, 3 or more taps = triple.
 * - A long press that starts mid-sequence (tap, then hold) cancels the pending taps and reports
 *   only the long press.
 */
import type { Gesture } from './types';

export const GESTURE_TIMING = {
  longPressMs: 2000,
  multiTapGapMs: 400,
  /** Firmware only: a contact must be stable this long to count (on-screen touches don't bounce). */
  debounceMs: 25,
} as const;

export type GestureTiming = { longPressMs: number; multiTapGapMs: number };

export type Timers = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const defaultTimers: Timers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export type DetectorSnapshot = {
  pressed: boolean;
  pressStartedAt: number | null;
  tapCount: number;
};

export function gestureForTapCount(count: number): Gesture | null {
  if (count <= 0) return null;
  if (count === 1) return 'single';
  if (count === 2) return 'double';
  return 'triple';
}

export class GestureDetector {
  private pressed = false;
  private pressStartedAt: number | null = null;
  private tapCount = 0;
  private longFired = false;
  private longTimer: unknown = null;
  private gapTimer: unknown = null;

  constructor(
    private readonly onGesture: (gesture: Gesture) => void,
    private readonly timing: GestureTiming = GESTURE_TIMING,
    private readonly timers: Timers = defaultTimers,
    private readonly onChange?: (snapshot: DetectorSnapshot) => void,
  ) {}

  snapshot(): DetectorSnapshot {
    return { pressed: this.pressed, pressStartedAt: this.pressStartedAt, tapCount: this.tapCount };
  }

  pressIn(): void {
    if (this.pressed) return;
    this.pressed = true;
    this.pressStartedAt = this.timers.now();
    this.clearGap();
    this.longTimer = this.timers.setTimeout(() => this.onLongTimer(), this.timing.longPressMs);
    this.notify();
  }

  pressOut(): void {
    if (!this.pressed) return;
    this.pressed = false;
    this.pressStartedAt = null;
    this.clearLong();
    if (this.longFired) {
      // The long press was already reported while the button was held.
      this.longFired = false;
      this.notify();
      return;
    }
    this.tapCount += 1;
    this.gapTimer = this.timers.setTimeout(() => this.onGapTimer(), this.timing.multiTapGapMs);
    this.notify();
  }

  /** Drops any press in progress without reporting it (for example when the screen closes). */
  reset(): void {
    this.clearLong();
    this.clearGap();
    this.pressed = false;
    this.pressStartedAt = null;
    this.tapCount = 0;
    this.longFired = false;
    this.notify();
  }

  private onLongTimer(): void {
    this.longTimer = null;
    if (!this.pressed) return;
    this.longFired = true;
    this.tapCount = 0;
    this.notify();
    this.onGesture('long');
  }

  private onGapTimer(): void {
    this.gapTimer = null;
    const gesture = gestureForTapCount(this.tapCount);
    this.tapCount = 0;
    this.notify();
    if (gesture) this.onGesture(gesture);
  }

  private clearLong(): void {
    if (this.longTimer !== null) this.timers.clearTimeout(this.longTimer);
    this.longTimer = null;
  }

  private clearGap(): void {
    if (this.gapTimer !== null) this.timers.clearTimeout(this.gapTimer);
    this.gapTimer = null;
  }

  private notify(): void {
    this.onChange?.(this.snapshot());
  }
}
