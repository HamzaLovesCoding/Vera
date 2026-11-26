import type { CallOutcome } from '../services/phone';
import { S } from '../strings';

/** What the screen says after a 988 call attempt (or what would have happened in safe mode). */
export function callOutcomeText(outcome: CallOutcome, platform: string): string {
  switch (outcome) {
    case 'safe-mode':
      return platform === 'ios' ? S.safety.callSafeIos : platform === 'android' ? S.safety.callSafeAndroid : S.safety.callSafeWeb;
    case 'dialer-opened':
      return S.safety.callOpenedIos;
    case 'call-placed':
      return S.safety.callPlacedAndroid;
    case 'permission-denied-dialer-opened':
      return S.safety.callPermissionDenied;
    default:
      return S.safety.callUnavailable;
  }
}
