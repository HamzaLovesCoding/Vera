/**
 * Preferences that belong to this phone, not to the account (kept in the secure store, never
 * sent to the server): rolling audio buffer, the earbud confirmation, the paired badge, and the
 * hidden demo scenario.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { STORAGE_KEYS } from '../storage/keys';
import { getItem, setItem } from '../storage/secureStore';

export type DevicePrefs = {
  /** Keep the last 15 s of sound in memory while the app is open (off by default). */
  rollingAudio: boolean;
  /** Set only after the explicit "Read aloud anyway" confirmation. */
  speakWhenRouteUnknown: boolean;
  badgeDeviceId: string | null;
  badgeName: string | null;
  /** Demo only: mock scenario sent with the next check-ins / quick logs. */
  demoCheckinScenario: string | null;
  demoReflectionScenario: string | null;
  /** Users (ids) who finished onboarding on this phone. */
  onboarded: string[];
  /** Users (ids) whose journal key still needs rotating after a revoke. */
  pendingRotation: string[];
  /** Set right before registering, cleared when the setup screens finish. */
  onboardingPending: boolean;
  /** When Apple Health was last shared from this phone (ms since epoch). */
  healthLastSync: number | null;
};

export const DEFAULT_PREFS: DevicePrefs = {
  rollingAudio: false,
  speakWhenRouteUnknown: false,
  badgeDeviceId: null,
  badgeName: null,
  demoCheckinScenario: null,
  demoReflectionScenario: null,
  onboarded: [],
  pendingRotation: [],
  onboardingPending: false,
  healthLastSync: null,
};

type DeviceContextValue = {
  prefs: DevicePrefs;
  loaded: boolean;
  setPrefs: (patch: Partial<DevicePrefs>) => void;
  resetPrefs: () => void;
};

const DeviceContext = createContext<DeviceContextValue | null>(null);

export function parsePrefs(raw: string | null): DevicePrefs {
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<DevicePrefs>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      onboarded: Array.isArray(parsed.onboarded) ? parsed.onboarded : [],
      pendingRotation: Array.isArray(parsed.pendingRotation) ? parsed.pendingRotation : [],
      healthLastSync: typeof parsed.healthLastSync === 'number' ? parsed.healthLastSync : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefsState] = useState<DevicePrefs>(DEFAULT_PREFS);
  const [loaded, setLoaded] = useState(false);
  const latest = useRef(prefs);

  useEffect(() => {
    let alive = true;
    void getItem(STORAGE_KEYS.device).then((raw) => {
      if (!alive) return;
      const next = parsePrefs(raw);
      latest.current = next;
      setPrefsState(next);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const setPrefs = useCallback((patch: Partial<DevicePrefs>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setPrefsState(next);
    void setItem(STORAGE_KEYS.device, JSON.stringify(next)).catch(() => undefined);
  }, []);

  const resetPrefs = useCallback(() => {
    latest.current = { ...DEFAULT_PREFS };
    setPrefsState(latest.current);
  }, []);

  const value = useMemo(() => ({ prefs, loaded, setPrefs, resetPrefs }), [prefs, loaded, setPrefs, resetPrefs]);
  return <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>;
}

export function useDevice(): DeviceContextValue {
  const ctx = useContext(DeviceContext);
  if (!ctx) throw new Error('useDevice must be used inside DeviceProvider');
  return ctx;
}
