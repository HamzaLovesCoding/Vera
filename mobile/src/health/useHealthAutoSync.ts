/**
 * Quietly shares the last week of Apple Health summaries when the app opens or comes back to
 * the foreground, at most every few hours, and only while health sharing is on. Failures are
 * silent: the Health screen has a manual "Share the latest days" button.
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { useDevice } from '../state/device';
import { useSession } from '../state/session';
import { healthSource } from './healthkit';
import { autoSyncDue, syncHealth } from './sync';

const AUTO_SYNC_DAYS = 7;

export function useHealthAutoSync() {
  const { api, settings, status } = useSession();
  const { prefs, loaded, setPrefs } = useDevice();
  const running = useRef(false);
  const enabled = status === 'signedIn' && loaded && (settings?.health_sharing_enabled ?? false);
  const lastSync = prefs.healthLastSync;

  useEffect(() => {
    if (!enabled || healthSource.availability() !== 'available') return;

    const maybeSync = () => {
      if (running.current || !autoSyncDue(lastSync)) return;
      running.current = true;
      syncHealth(api, healthSource, AUTO_SYNC_DAYS)
        .then((result) => {
          if (result.kind !== 'sharingOff') setPrefs({ healthLastSync: Date.now() });
        })
        .catch(() => undefined)
        .finally(() => {
          running.current = false;
        });
    };

    maybeSync();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') maybeSync();
    });
    return () => sub.remove();
  }, [enabled, lastSync, api, setPrefs]);
}
