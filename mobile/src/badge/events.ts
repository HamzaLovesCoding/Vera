/**
 * One event stream for badge presses, whether they come from the on-screen
 * simulator or a real badge over Bluetooth. Screens never care which.
 * Event codes match docs/BADGE_BLE_SPEC.md.
 */
export type BadgeGesture = 'single' | 'double' | 'triple' | 'long';

export const GESTURE_CODES: Record<number, BadgeGesture> = { 1: 'single', 2: 'double', 3: 'triple', 4: 'long' };

type Listener = (g: BadgeGesture, source: 'simulator' | 'ble') => void;
const listeners = new Set<Listener>();

export function onBadgeGesture(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function emitBadgeGesture(g: BadgeGesture, source: 'simulator' | 'ble') {
  listeners.forEach((l) => l(g, source));
}

/**
 * Turns raw press/release into gestures, exactly like the badge firmware does
 * (see the spec's "Gesture timing" section):
 * - held >= 2000 ms            -> long (fires while still held)
 * - taps < 400 ms apart        -> counted; 1 = single, 2 = double, 3 = triple
 * - a 3rd tap fires immediately; otherwise wait 400 ms after the last release
 */
export const LONG_PRESS_MS = 2000;
export const MULTI_TAP_GAP_MS = 400;

export class PressPatternDetector {
  private count = 0;
  private longTimer: ReturnType<typeof setTimeout> | null = null;
  private tapTimer: ReturnType<typeof setTimeout> | null = null;
  private longFired = false;

  constructor(
    private emit: (g: BadgeGesture) => void,
    private onHoldProgress?: (holding: boolean) => void,
  ) {}

  pressIn() {
    if (this.tapTimer) clearTimeout(this.tapTimer);
    this.longFired = false;
    this.onHoldProgress?.(true);
    this.longTimer = setTimeout(() => {
      this.longFired = true;
      this.count = 0;
      this.onHoldProgress?.(false);
      this.emit('long');
    }, LONG_PRESS_MS);
  }

  pressOut() {
    if (this.longTimer) clearTimeout(this.longTimer);
    this.onHoldProgress?.(false);
    if (this.longFired) return;
    this.count += 1;
    if (this.count >= 3) {
      this.count = 0;
      this.emit('triple');
      return;
    }
    this.tapTimer = setTimeout(() => {
      const n = this.count;
      this.count = 0;
      this.emit(n === 2 ? 'double' : 'single');
    }, MULTI_TAP_GAP_MS);
  }

  dispose() {
    if (this.longTimer) clearTimeout(this.longTimer);
    if (this.tapTimer) clearTimeout(this.tapTimer);
  }
}
