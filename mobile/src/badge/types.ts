/** The four badge gestures (docs/ARCHITECTURE.md, "Badge button events"). */
export type Gesture = 'single' | 'long' | 'double' | 'triple';

export const GESTURES: readonly Gesture[] = ['single', 'long', 'double', 'triple'];

/** One-byte event codes shared by the BLE badge and the app. */
export const EVENT_CODE: Record<Gesture, number> = {
  single: 0x01,
  long: 0x02,
  double: 0x03,
  triple: 0x04,
};

export const GESTURE_BY_CODE: Record<number, Gesture> = {
  0x01: 'single',
  0x02: 'long',
  0x03: 'double',
  0x04: 'triple',
};

export type BadgeEventSource = 'badge' | 'simulator';

/** What every input (on-screen simulator or real BLE badge) puts on the BadgeEvent stream. */
export type BadgeEvent = {
  gesture: Gesture;
  source: BadgeEventSource;
  /** Phone clock (ms since epoch) when the app received the event. */
  receivedAt: number;
  /** BLE only: the badge's sequence number. */
  seq?: number;
  /** BLE only: how old the event was when it arrived, if the badge clock is known. */
  ageMs?: number | null;
};

/** Is this gesture one of the two safety actions (text trusted contact / call 988)? */
export function isSafetyGesture(g: Gesture): boolean {
  return g === 'double' || g === 'triple';
}
