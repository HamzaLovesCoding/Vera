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
 * TEXTING — sent from the phone's own Messages app, to all 1-3 alert
 * contacts at once, so it comes from the user's number. Neither iOS nor
 * Android lets an app send a text without the user tapping Send (Google Play
 * restricts SEND_SMS to default SMS apps), so the compose sheet opens with
 * everything filled in. Location goes straight from the phone to the
 * contacts; Vera's server never sees it.
 *
 * Optional: with "Send without opening Messages" on, the server sends through
 * Twilio instead (no tap needed). Anyone it couldn't reach gets the normal
 * compose sheet.
 */
import * as IntentLauncher from 'expo-intent-launcher';
import * as Location from 'expo-location';
import * as SMS from 'expo-sms';
import { Linking, PermissionsAndroid, Platform } from 'react-native';

import { api } from '../api/client';
import type { AlertOut, SafetyContacts } from '../api/types';
import { S } from '../copy/strings';
import { usePrefs } from '../store/prefs';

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

type LatLng = { latitude: number; longitude: number };

/** Asked when the user saves contacts with location on, so it never pops up mid-alert. */
export async function askLocationPermission(): Promise<boolean> {
  try {
    return (await Location.requestForegroundPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

async function currentLocation(): Promise<LatLng | null> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((r) => setTimeout(() => r(null), 6000)),
    ]);
    if (pos) return { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
    const last = await Location.getLastKnownPositionAsync();
    return last ? { latitude: last.coords.latitude, longitude: last.coords.longitude } : null;
  } catch {
    return null;
  }
}

export function alertBody(message: string, loc: LatLng | null, includeLocation: boolean, now = new Date()): string {
  const time = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (!includeLocation) return S.safety.alertBody(message, null, time, false);
  const map = loc ? `https://maps.google.com/?q=${loc.latitude.toFixed(5)},${loc.longitude.toFixed(5)}` : null;
  return S.safety.alertBody(message, map, time, true);
}

export type AlertResult =
  | { kind: 'sent' } // sent by the server, or the user tapped Send (iOS reports this)
  | { kind: 'cancelled' } // the user closed the Messages sheet without sending
  | { kind: 'handed_off' } // Android: Messages opened; it doesn't say whether they sent it
  | { kind: 'unavailable' };

export async function sendTrustedAlert(s: SafetyContacts): Promise<AlertResult> {
  const loc = s.include_location ? await currentLocation() : null;
  let phones = s.contacts.map((c) => c.phone);

  if (usePrefs.getState().alertViaServer) {
    try {
      const r = await api.post<AlertOut>('/safety/alert', loc ?? {});
      if (r.sent && r.unsent.length === 0) return { kind: 'sent' };
      if (r.unsent.length) phones = r.unsent;
    } catch {
      // Server unreachable: send from the phone instead.
    }
  }

  if (!(await SMS.isAvailableAsync())) return { kind: 'unavailable' };
  const { result } = await SMS.sendSMSAsync(phones, alertBody(s.message, loc, s.include_location));
  if (result === 'sent') return { kind: 'sent' };
  if (result === 'cancelled') return { kind: 'cancelled' };
  return { kind: 'handed_off' };
}

export function joinNames(contacts: { name: string }[]): string {
  const n = contacts.map((c) => c.name);
  if (n.length <= 1) return n[0] ?? '';
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}
