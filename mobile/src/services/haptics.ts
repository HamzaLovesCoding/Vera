/**
 * Phone vibration patterns. The same pattern names are sent to the badge's haptic motor
 * (docs/BLE_SPEC.md, "Haptic command"), so the phone and the badge feel alike.
 */
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

export type HapticPattern = 'confirm' | 'cancel' | 'checkinDone' | 'attention' | 'sent' | 'tick' | 'longAck';

type Step =
  | { kind: 'impact'; style: Haptics.ImpactFeedbackStyle }
  | { kind: 'notify'; type: Haptics.NotificationFeedbackType }
  | { kind: 'select' }
  | { kind: 'wait'; ms: number };

const I = Haptics.ImpactFeedbackStyle;
const N = Haptics.NotificationFeedbackType;

/** confirm = two firm pulses (double/triple tap noticed), cancel = one soft "warning" buzz, etc. */
export const PHONE_PATTERNS: Record<HapticPattern, Step[]> = {
  confirm: [
    { kind: 'impact', style: I.Heavy },
    { kind: 'wait', ms: 150 },
    { kind: 'impact', style: I.Heavy },
  ],
  cancel: [{ kind: 'notify', type: N.Warning }],
  checkinDone: [
    { kind: 'impact', style: I.Light },
    { kind: 'wait', ms: 180 },
    { kind: 'impact', style: I.Light },
    { kind: 'wait', ms: 180 },
    { kind: 'impact', style: I.Light },
  ],
  attention: [
    { kind: 'notify', type: N.Warning },
    { kind: 'wait', ms: 250 },
    { kind: 'notify', type: N.Warning },
  ],
  sent: [{ kind: 'notify', type: N.Success }],
  tick: [{ kind: 'select' }],
  longAck: [{ kind: 'impact', style: I.Medium }],
};

let enabled = true;

/** Mirrors the patient's `haptics` setting. */
export function setHapticsEnabled(value: boolean): void {
  enabled = value;
}

export function hapticsEnabled(): boolean {
  return enabled;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Plays a pattern on the phone. Never throws; does nothing on web or when vibration is off. */
export async function playHaptic(pattern: HapticPattern, force = false): Promise<void> {
  if ((!enabled && !force) || Platform.OS === 'web') return;
  for (const step of PHONE_PATTERNS[pattern]) {
    try {
      if (step.kind === 'wait') await wait(step.ms);
      else if (step.kind === 'impact') await Haptics.impactAsync(step.style);
      else if (step.kind === 'notify') await Haptics.notificationAsync(step.type);
      else await Haptics.selectionAsync();
    } catch {
      return; // no vibration motor (simulator, some tablets)
    }
  }
}
