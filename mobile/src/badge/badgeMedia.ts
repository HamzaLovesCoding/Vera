/**
 * The badge's camera frame and last 15 s of sound, fetched over Wi-Fi.
 *
 * Bluetooth is too slow for media (15 s of audio is ~480 KB), so the badge serves them on the local
 * network and tells the phone where, and with which token, over its bonded Bluetooth link
 * (docs/BADGE_BLE_SPEC.md: Media URL 0007, Media Token 0008, Media Key 0009). Nothing here is written to
 * disk: the bytes go straight to the check-in and are dropped.
 *
 * The badge encrypts both with XChaCha20-Poly1305 under the Media Key, which only travels over Bluetooth.
 * Anything that doesn't decrypt is treated as no media, never shown or sent on, so a device pretending to be
 * the badge on the Wi-Fi can't slip its own sound or photo into a check-in.
 *
 * Adapted from the ML team's integrations/vera-app/badgeMedia.ts.
 */
import sodium from 'react-native-libsodium';

import { b64Standard } from '../crypto/e2e';
import { usePrefs } from '../store/prefs';
import { badgeConnected, readBadgeMedia, useBadgeBle } from './ble';

const TIMEOUT_MS = 4000;

export type BadgeMedia = {
  wav: Promise<Uint8Array | null>;
  jpegB64: Promise<string | null> | null;
};

/** Where to fetch from: the connected badge, or the demo tools' pretend badge (simulators have no Bluetooth). */
async function source(): Promise<{ url: string; token: string; key: Uint8Array | null } | null> {
  const p = usePrefs.getState();
  if (p.pretendBadgeUrl) return { url: p.pretendBadgeUrl.replace(/\/$/, ''), token: p.pretendBadgeToken, key: hexKey(p.pretendBadgeKey) };
  return badgeConnected() ? readBadgeMedia() : null;
}

export function badgeMediaAvailable(): boolean {
  return badgeConnected() || !!usePrefs.getState().pretendBadgeUrl;
}

function hexKey(hex: string): Uint8Array | null {
  // react-native-libsodium's native build has no from_hex (only the web build does).
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  return Uint8Array.from({ length: 32 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

/** Same layout as badge_server.seal: 24-byte nonce, then ciphertext; `what` is bound in as additional data. */
function open(blob: Uint8Array | null, what: 'frame' | 'room_audio', key: Uint8Array): Uint8Array | null {
  if (!blob || blob.length <= 24 + 16) return null;
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, blob.subarray(24), `vera-badge|${what}`, blob.subarray(0, 24), key);
  } catch {
    return null;
  }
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

/**
 * Can the phone reach the badge's sound and photo? Runs right after connecting, so iOS asks to pair and to use
 * the local network then, and not in the middle of someone's first check-in.
 */
export async function checkBadgeMedia() {
  const { info } = useBadgeBle.getState();
  if (!info?.hasMic && !info?.hasCamera) return;
  useBadgeBle.setState({ media: 'checking' });
  const src = await readBadgeMedia();
  const media = !src?.key ? 'not_paired' : (await get(`${src.url}/health`, src.token)) ? 'ok' : 'unreachable';
  if (badgeConnected()) useBadgeBle.setState({ media });
}

/** Share one badge lookup so the audio and optional frame can arrive independently. */
export function fetchBadgeMedia(wantPhoto: boolean): BadgeMedia {
  const badge = source().catch(() => null);
  const wav = badge.then(async (src) => {
    if (!src?.key) return null;
    const audio = open(await get(`${src.url}/room_audio`, src.token), 'room_audio', src.key);
    // A WAV header alone is 44 bytes: under ~0.5 s of sound isn't worth sending.
    return audio && audio.length > 44 + 16000 ? audio : null;
  });
  const jpegB64 = wantPhoto ? badge.then(async (src) => {
    if (!src?.key) return null;
    const jpeg = open(await get(`${src.url}/frame`, src.token), 'frame', src.key);
    return jpeg ? b64Standard(jpeg) : null;
  }) : null;
  return { wav, jpegB64 };
}
