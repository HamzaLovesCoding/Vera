/**
 * Build-time configuration. EXPO_PUBLIC_* variables are inlined by Metro when the app is bundled,
 * so change them in .env.local (see .env.example) and restart `npx expo start`.
 */

/** Anything except an explicit "false" / "0" / "off" / "no" counts as true (fail safe). */
export function parseFlag(value: string | undefined | null, defaultValue: boolean): boolean {
  if (value === undefined || value === null || value.trim() === '') return defaultValue;
  const v = value.trim().toLowerCase();
  if (['false', '0', 'off', 'no'].includes(v)) return false;
  if (['true', '1', 'on', 'yes'].includes(v)) return true;
  return defaultValue;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** Backend origin, for example http://localhost:8000 or http://192.168.1.20:8000. */
export const API_URL = normalizeBaseUrl(process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8000');

/** All routes live under /api/v1 (docs/ARCHITECTURE.md). */
export const API_BASE = `${API_URL}/api/v1`;

/**
 * Safe mode (default ON): the 988 call and the native SMS sheet are replaced by a screen that says
 * exactly what would have happened. Only an explicit EXPO_PUBLIC_DEMO_SAFE_MODE=false turns it off.
 */
export const DEMO_SAFE_MODE = parseFlag(process.env.EXPO_PUBLIC_DEMO_SAFE_MODE, true);

/** Shows the hidden "Demo scenario" picker in the badge simulator. */
export const DEMO_TOOLS = parseFlag(process.env.EXPO_PUBLIC_DEMO_TOOLS, true);

/** The crisis line. */
export const CRISIS_NUMBER = '988';

/** Seconds of audio a check-in sends (docs/ARCHITECTURE.md: up to 15 s). */
export const CHECKIN_AUDIO_SECONDS = 15;

/** UIs show a visible "not sure" state below this confidence. */
export const CONFIDENCE_NOT_SURE = 0.6;

/** Length of the cancel window before a safety action runs. */
export const SAFETY_CANCEL_SECONDS = 5;

/** Longest voice reflection we keep in memory. */
export const QUICKLOG_MAX_SECONDS = 120;
