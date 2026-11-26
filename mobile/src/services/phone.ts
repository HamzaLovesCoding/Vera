/**
 * Calling and texting 988. In safe mode (EXPO_PUBLIC_DEMO_SAFE_MODE=true, the default) nothing is
 * dialled: the functions return 'safe-mode' and the screen says exactly what would have happened.
 * The real side effects are injected, so tests can prove that safe mode never reaches them.
 */
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, PermissionsAndroid, Platform } from 'react-native';

import { CRISIS_NUMBER, DEMO_SAFE_MODE } from '../config';
import { openSmsComposer } from './sms';

export type CallOutcome =
  | 'safe-mode'
  | 'dialer-opened' // iOS (and web): the system shows 988 ready; the person presses Call
  | 'call-placed' // Android with CALL_PHONE: the call starts straight away
  | 'permission-denied-dialer-opened' // Android without CALL_PHONE: dialer with 988 ready
  | 'unavailable';

export type TextOutcome = 'safe-mode' | 'opened' | 'unavailable';

export type PhoneDeps = {
  platform: string;
  safeMode: boolean;
  openUrl: (url: string) => Promise<unknown>;
  /** Android only: asks for CALL_PHONE, resolves true when granted. */
  requestCallPermission: () => Promise<boolean>;
  /** Android only: ACTION_CALL with the tel: URI. */
  startCallIntent: (telUri: string) => Promise<unknown>;
  /** Opens the SMS compose sheet with `to` filled in. */
  openSms: (to: string, body: string) => Promise<'opened' | 'unavailable'>;
};

export async function callNumber(deps: PhoneDeps, number: string = CRISIS_NUMBER): Promise<CallOutcome> {
  if (deps.safeMode) return 'safe-mode';
  const tel = `tel:${number}`;
  if (deps.platform === 'android') {
    let granted = false;
    try {
      granted = await deps.requestCallPermission();
    } catch {
      granted = false;
    }
    if (granted) {
      try {
        await deps.startCallIntent(tel);
        return 'call-placed';
      } catch {
        // fall through to the dialer
      }
    }
    try {
      await deps.openUrl(tel);
      return 'permission-denied-dialer-opened';
    } catch {
      return 'unavailable';
    }
  }
  try {
    await deps.openUrl(tel);
    return 'dialer-opened';
  } catch {
    return 'unavailable';
  }
}

export async function textNumber(deps: PhoneDeps, number: string = CRISIS_NUMBER, body = ''): Promise<TextOutcome> {
  if (deps.safeMode) return 'safe-mode';
  const viaComposer = await deps.openSms(number, body);
  if (viaComposer === 'opened') return 'opened';
  try {
    await deps.openUrl(`sms:${number}`);
    return 'opened';
  } catch {
    return 'unavailable';
  }
}

export function defaultPhoneDeps(safeMode: boolean = DEMO_SAFE_MODE): PhoneDeps {
  return {
    platform: Platform.OS,
    safeMode,
    openUrl: (url) => Linking.openURL(url),
    requestCallPermission: async () => {
      if (Platform.OS !== 'android') return false;
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
      return result === PermissionsAndroid.RESULTS.GRANTED;
    },
    startCallIntent: (telUri) => IntentLauncher.startActivityAsync('android.intent.action.CALL', { data: telUri }),
    openSms: (to, body) => openSmsComposer(to, body),
  };
}
