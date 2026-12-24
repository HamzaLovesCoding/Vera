/**
 * Calling 988 and texting the trusted contact.
 *
 * CALLING — platform rules differ (see docs/DECISIONS.md):
 * - Android: with the CALL_PHONE permission the app can place the call
 *   directly (Intent.ACTION_CALL). If the permission is refused we fall back
 *   to opening the dialer with 988 filled in.
 * - iOS: Apple does not let apps place calls without the user confirming.
 *   Opening tel:988 shows the system "Call 988?" prompt; one more tap calls.
 *
 * TEXTING — to all 1-3 trusted contacts at once, one of two ways:
 * - If the person turned it on, Vera's server sends it from Vera's own number.
 *   Nobody taps Send, so it works with the phone locked. The location passes
 *   through the server and isn't kept there.
 * - Otherwise, or if that fails, the phone's own Messages app opens with
 *   everything filled in. iOS has no way for an app to send from the person's
 *   number without them tapping Send, and it only opens on an unlocked phone.
 */
import * as IntentLauncher from 'expo-intent-launcher';
import * as Location from 'expo-location';
import * as SMS from 'expo-sms';
import { AppState, Linking, PermissionsAndroid, Platform } from 'react-native';

import { api } from '../api/client';
import type { AlertContact, AlertOut, SafetyContacts } from '../api/types';
import { S } from '../copy/strings';
import { signalBadge } from '../feedback/haptics';

export const CRISIS_NUMBER = '988';

/** Triple tap: place the call (Android) or bring up the confirm prompt (iOS). */
export async function call988(): Promise<boolean> {
  if (Platform.OS === 'android') {
    const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CALL_PHONE);
    if (granted === PermissionsAndroid.RESULTS.GRANTED) {
      try {
        await IntentLauncher.startActivityAsync('android.intent.action.CALL', { data: `tel:${CRISIS_NUMBER}` });
        return true;
      } catch {
        // fall through to the dialer
      }
    }
  }
  return openDialer988();
}

/** On-screen buttons: open the dialer with 988 ready. */
export async function openDialer988(): Promise<boolean> {
  try {
    await Linking.openURL(`tel:${CRISIS_NUMBER}`);
    return true;
  } catch {
    return false;
  }
}

export async function text988(): Promise<boolean> {
  try {
    await Linking.openURL(`sms:${CRISIS_NUMBER}`);
    return true;
  } catch {
    return false;
  }
}

export type LatLng = { latitude: number; longitude: number };

/** Asked when the user saves contacts with location on, so it never pops up mid-alert. */
export async function askLocationPermission(): Promise<boolean> {
  try {
    return (await Location.requestForegroundPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/** Older than this and it could send someone to the wrong place, so the text says there's no location. */
const LOCATION_MAX_AGE_MS = 10 * 60_000;

/** Never throws, and takes 6 seconds at most. Usually null on a locked phone: iOS only shares it while Vera is open. */
export async function currentLocation(): Promise<LatLng | null> {
  const find = async () => {
    const open = AppState.currentState === 'active';
    const perm = await (open ? Location.requestForegroundPermissionsAsync() : Location.getForegroundPermissionsAsync());
    return perm.granted ? Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }) : null;
  };
  const pos = await Promise.race([find().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
  const best = pos ?? (await Location.getLastKnownPositionAsync({ maxAge: LOCATION_MAX_AGE_MS }).catch(() => null));
  return best ? { latitude: best.coords.latitude, longitude: best.coords.longitude } : null;
}

export function alertBody(message: string, loc: LatLng | null, includeLocation: boolean, now = new Date()): string {
  const time = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (!includeLocation) return S.safety.alertBody(message, null, time, false);
  const map = loc ? `https://maps.google.com/?q=${loc.latitude.toFixed(5)},${loc.longitude.toFixed(5)}` : null;
  return S.safety.alertBody(message, map, time, true);
}

/** Asks Vera's server to text everyone. `unsent` is whoever it couldn't text, which is everyone if it can't be reached. */
export async function sendFromVera(s: SafetyContacts, loc: LatLng | null): Promise<{ unsent: AlertContact[]; practice: boolean }> {
  try {
    const r = await api.post<AlertOut>(
      '/safety/alert',
      { ...loc, utc_offset_min: -new Date().getTimezoneOffset() },
      { timeoutMs: 12_000, beforeSignOut: () => signalBadge('needsPhone') },
    );
    return { unsent: s.contacts.filter((c) => r.unsent.includes(c.phone)), practice: r.practice };
  } catch {
    return { unsent: s.contacts, practice: false };
  }
}

/** What became of the Messages sheet. Android opens the app and can't say whether the text was sent. */
export type MessagesResult = 'sent' | 'cancelled' | 'handed_off' | 'unavailable';

export async function openMessages(s: SafetyContacts, to: AlertContact[], loc: LatLng | null): Promise<MessagesResult> {
  if (!(await SMS.isAvailableAsync())) return 'unavailable';
  const { result } = await SMS.sendSMSAsync(to.map((c) => c.phone), alertBody(s.message, loc, s.include_location));
  return result === 'unknown' ? 'handed_off' : result;
}

export function joinNames(contacts: { name: string }[]): string {
  const n = contacts.map((c) => c.name);
  if (n.length <= 1) return n[0] ?? '';
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}
