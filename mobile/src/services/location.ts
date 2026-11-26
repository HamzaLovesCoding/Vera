/** One-shot location for the trusted-contact text. Never tracks in the background. */
import * as Location from 'expo-location';

export type Coords = { lat: number | null; lon: number | null; accuracy_m: number | null };

export const NO_COORDS: Coords = { lat: null, lon: null, accuracy_m: null };

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

export async function locationPermissionGranted(): Promise<boolean> {
  try {
    return (await Location.getForegroundPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/** Shows the system prompt (used once, right after the trusted contact is saved). */
export async function requestLocationPermission(): Promise<boolean> {
  try {
    return (await Location.requestForegroundPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/**
 * Best-effort position. It never asks for permission (a system prompt must not cover the Cancel
 * button during the countdown) and gives up after `timeoutMs`.
 */
export async function getCoordsQuietly(timeoutMs = 4000): Promise<Coords> {
  if (!(await locationPermissionGranted())) return NO_COORDS;
  try {
    const fresh = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), timeoutMs);
    const pos = fresh ?? (await withTimeout(Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 }), 1000));
    if (!pos) return NO_COORDS;
    const accuracy = pos.coords.accuracy;
    return {
      lat: round(pos.coords.latitude, 5),
      lon: round(pos.coords.longitude, 5),
      accuracy_m: typeof accuracy === 'number' && accuracy >= 0 ? Math.min(Math.round(accuracy), 100000) : null,
    };
  } catch {
    return NO_COORDS;
  }
}
