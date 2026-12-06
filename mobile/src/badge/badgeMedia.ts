/**
 * The badge's camera frame and last 15 s of sound, fetched over Wi-Fi.
 *
 * Bluetooth is too slow for media (15 s of audio is ~480 KB), so the badge serves them on the local
 * network and tells the phone where, and with which token, over its bonded Bluetooth link
 * (docs/BADGE_BLE_SPEC.md: Media URL 0007, Media Token 0008). Nothing here is written to disk:
 * the bytes go straight to the check-in and are dropped.
 *
 * Adapted from the ML team's integrations/vera-app/badgeMedia.ts.
 */
import { b64Standard } from '../crypto/e2e';
import { usePrefs } from '../store/prefs';
import { badgeConnected, readBadgeMedia } from './ble';

const TIMEOUT_MS = 4000;

export type BadgeMedia = { wav: Uint8Array | null; jpegB64: string | null };

/** Where to fetch from: the connected badge, or the demo tools' pretend badge (simulators have no Bluetooth). */
async function source(): Promise<{ url: string; token: string } | null> {
  const p = usePrefs.getState();
  if (p.pretendBadgeUrl) return { url: p.pretendBadgeUrl.replace(/\/$/, ''), token: p.pretendBadgeToken };
  return badgeConnected() ? readBadgeMedia() : null;
}

export function badgeMediaAvailable(): boolean {
  return badgeConnected() || !!usePrefs.getState().pretendBadgeUrl;
}

async function get(url: string, token: string): Promise<Uint8Array | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { headers: { 'X-Badge-Token': token }, signal: ctl.signal });
    if (!r.ok) return null;
    return new Uint8Array(await r.arrayBuffer());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** null when there's no badge to ask or it answered with nothing; then the phone's own mic and camera are used. */
export async function fetchBadgeMedia(wantPhoto: boolean): Promise<BadgeMedia | null> {
  const src = await source();
  if (!src) return null;
  const [wav, jpeg] = await Promise.all([
    get(`${src.url}/room_audio`, src.token),
    wantPhoto ? get(`${src.url}/frame`, src.token) : Promise.resolve(null),
  ]);
  // A WAV header alone is 44 bytes: under ~0.5 s of sound isn't worth sending.
  const usableWav = wav && wav.length > 44 + 16000 ? wav : null;
  if (!usableWav && !jpeg) return null;
  return { wav: usableWav, jpegB64: jpeg ? b64Standard(jpeg) : null };
}
