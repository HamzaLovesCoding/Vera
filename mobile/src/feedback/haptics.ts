/**
 * Discreet vibration patterns, so results can be "felt" without looking.
 * The same pattern ids are sent to a connected badge (docs/BADGE_BLE_SPEC.md).
 *
 *   1 pulse   nothing picked up
 *   2 pulses  speech picked up, source identified
 *   3 pulses  unclear: look at the screen
 */
import * as Haptics from 'expo-haptics';

import { sendBadgeHaptic } from '../badge/ble';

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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function vibrate(p: HapticPattern) {
  void sendBadgeHaptic(BADGE_HAPTIC_IDS[p]);
  const style = p === 'press' ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Heavy;
  for (let i = 0; i < PULSES[p]; i++) {
    await Haptics.impactAsync(style);
    if (i < PULSES[p] - 1) await wait(p.startsWith('confirm') ? 140 : 260);
  }
}
