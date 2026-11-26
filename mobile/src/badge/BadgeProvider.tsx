/**
 * The single BadgeEvent stream. Both the on-screen simulator and the real BLE badge feed it;
 * this provider decides what each gesture does (docs/ARCHITECTURE.md, "Badge button events"),
 * plays the matching vibration on the phone and the badge, and keeps the BLE link alive.
 */
import { useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { hapticsEnabled, playHaptic, type HapticPattern } from '../services/haptics';
import { useDevice } from '../state/device';
import { useSession } from '../state/session';
import { S } from '../strings';
import { createBadgeClient, type BadgeClient, type BadgeStatus } from './bleClient';
import { dispatchBadgeEvent, type Interceptor } from './dispatch';
import type { HapticPatternName } from './protocol';
import type { BadgeEvent, BadgeEventSource, Gesture } from './types';

const BADGE_PATTERN: Partial<Record<HapticPattern, HapticPatternName>> = {
  confirm: 'confirm',
  cancel: 'cancel',
  checkinDone: 'checkinDone',
  attention: 'attention',
  sent: 'sent',
};

const ACK_PATTERN: Record<Gesture, HapticPattern> = {
  single: 'tick',
  long: 'longAck',
  double: 'confirm',
  triple: 'confirm',
};

type BadgeContextValue = {
  client: BadgeClient;
  status: BadgeStatus;
  lastEvent: BadgeEvent | null;
  /** Feed a gesture into the stream (the on-screen simulator uses this). */
  emit: (gesture: Gesture, source?: BadgeEventSource) => void;
  /** Returns an unregister function. The newest interceptor runs first. */
  registerInterceptor: (fn: Interceptor) => () => void;
  /** Phone vibration + the same pattern on the badge, when connected. */
  feedback: (pattern: HapticPattern) => void;
  notice: string | null;
  clearNotice: () => void;
};

const BadgeContext = createContext<BadgeContextValue | null>(null);

export function BadgeProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { status: sessionStatus } = useSession();
  const { prefs, loaded } = useDevice();
  const client = useMemo(() => createBadgeClient(), []);
  const [status, setStatus] = useState<BadgeStatus>(client.getStatus());
  const [lastEvent, setLastEvent] = useState<BadgeEvent | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const interceptors = useRef<Interceptor[]>([]);
  const signedIn = useRef(false);
  signedIn.current = sessionStatus === 'signedIn';
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => client.subscribeStatus(setStatus), [client]);
  useEffect(() => () => client.destroy(), [client]);

  // Reconnect to the paired badge when the app opens.
  const triedAutoConnect = useRef(false);
  useEffect(() => {
    if (!loaded || triedAutoConnect.current || !client.supported || !prefs.badgeDeviceId) return;
    triedAutoConnect.current = true;
    void client.connect(prefs.badgeDeviceId, prefs.badgeName).catch(() => undefined);
  }, [loaded, client, prefs.badgeDeviceId, prefs.badgeName]);

  const feedback = useCallback(
    (pattern: HapticPattern) => {
      void playHaptic(pattern);
      const badgePattern = BADGE_PATTERN[pattern];
      if (badgePattern && hapticsEnabled() && statusRef.current.state === 'connected') {
        void client.sendHaptic(badgePattern).catch(() => undefined);
      }
    },
    [client],
  );

  const handle = useCallback(
    (event: BadgeEvent) => {
      if (!signedIn.current) return;
      setLastEvent(event);
      const result = dispatchBadgeEvent(event, interceptors.current);
      if (result.kind === 'stale') {
        setNotice(S.safety.staleSkipped);
        feedback('attention');
        return;
      }
      if (result.kind === 'intercepted') return;
      feedback(ACK_PATTERN[event.gesture]);
      router.push({ pathname: result.route, params: { source: event.source } });
    },
    [feedback, router],
  );

  useEffect(
    () =>
      client.onButtonEvent((e) =>
        handle({ gesture: e.gesture, source: 'badge', receivedAt: e.receivedAt, seq: e.seq, ageMs: e.ageMs }),
      ),
    [client, handle],
  );

  const emit = useCallback(
    (gesture: Gesture, source: BadgeEventSource = 'simulator') => handle({ gesture, source, receivedAt: Date.now() }),
    [handle],
  );

  const registerInterceptor = useCallback((fn: Interceptor) => {
    interceptors.current = [...interceptors.current, fn];
    return () => {
      interceptors.current = interceptors.current.filter((f) => f !== fn);
    };
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  const value = useMemo(
    () => ({ client, status, lastEvent, emit, registerInterceptor, feedback, notice, clearNotice }),
    [client, status, lastEvent, emit, registerInterceptor, feedback, notice, clearNotice],
  );
  return <BadgeContext.Provider value={value}>{children}</BadgeContext.Provider>;
}

export function useBadge(): BadgeContextValue {
  const ctx = useContext(BadgeContext);
  if (!ctx) throw new Error('useBadge must be used inside BadgeProvider');
  return ctx;
}

/** Registers an interceptor for as long as the calling screen is mounted (and `active`). */
export function useBadgeInterceptor(fn: Interceptor, active = true): void {
  const { registerInterceptor } = useBadge();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    return registerInterceptor((event) => ref.current(event));
  }, [active, registerInterceptor]);
}
