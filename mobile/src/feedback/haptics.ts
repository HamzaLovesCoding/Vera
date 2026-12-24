/**
 * Discreet vibration patterns, so results can be "felt" without looking.
 * The phone plays them all. The badge only gets the ones about a text or a call (DECISIONS.md D50, D52).
 *
 *   1 pulse   nothing picked up
 *   2 pulses  speech picked up, source identified
 *   3 pulses  unclear: look at the screen
 */
import * as Haptics from 'expo-haptics';

import { sendBadgeHaptic, writeHaptic } from '../badge/ble';

export type HapticPattern = 'press' | 'quiet' | 'identified' | 'unclear' | 'confirmDouble' | 'confirmTriple';

const PULSES: Record<HapticPattern, number> = {
  press: 1,
  quiet: 1,
  identified: 2,
  unclear: 3,
  confirmDouble: 2,
  confirmTriple: 3,
};

// Pattern ids written to the badge's Haptic Command characteristic.
export const BADGE_HAPTIC_IDS: Record<HapticPattern, number> = {
  press: 0x01,
  quiet: 0x02,
  identified: 0x03,
  unclear: 0x04,
  confirmDouble: 0x05,
  confirmTriple: 0x06,
};

/** How a text or call is going, for someone whose phone is in a pocket. Bytes: 0xFF, pulses, on and off in 10 ms. */
const BADGE_SIGNALS = {
  countdown: [0xff, 1, 8, 8],
  cancelled: [0xff, 1, 80, 8],
  sent: [0xff, 2, 50, 30],
  needsPhone: [0xff, 5, 15, 15],
};
export type BadgeSignal = keyof typeof BADGE_SIGNALS;

export function signalBadge(s: BadgeSignal): Promise<void> {
  return writeHaptic(BADGE_SIGNALS[s]);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function vibrate(p: HapticPattern) {
  // The badge buzzes itself for every press. An answer buzz seconds later felt like a second, unexplained one.
  if (p === 'confirmDouble' || p === 'confirmTriple') void sendBadgeHaptic(BADGE_HAPTIC_IDS[p]);
  const style = p === 'press' ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Heavy;
  for (let i = 0; i < PULSES[p]; i++) {
    await Haptics.impactAsync(style);
    if (i < PULSES[p] - 1) await wait(p.startsWith('confirm') ? 140 : 260);
  }
}
