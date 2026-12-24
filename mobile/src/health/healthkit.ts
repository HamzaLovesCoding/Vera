/**
 * Apple Health (HealthKit) reads: sleep, resting heart rate, HRV, daily steps.
 * Read-only: Vera never writes to Health. Android (Health Connect) is not
 * implemented in this prototype; isHealthAvailable() returns false there.
 *
 * Uses @kingstinct/react-native-healthkit (maintained, New Architecture).
 * See docs/DECISIONS.md for why not react-native-health.
 */
import {
  CategoryValueSleepAnalysis,
  isHealthDataAvailable,
  queryCategorySamples,
  queryQuantitySamples,
  queryStatisticsCollectionForQuantity,
  requestAuthorization,
} from '@kingstinct/react-native-healthkit';
import { Platform } from 'react-native';

import { api } from '../api/client';
import { useSession } from '../store/session';
import type { HealthDay } from '../api/types';
import { healthWindow, toHealthDays } from './days';

const SLEEP = 'HKCategoryTypeIdentifierSleepAnalysis' as const;
const RHR = 'HKQuantityTypeIdentifierRestingHeartRate' as const;
const HRV = 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN' as const;
const STEPS = 'HKQuantityTypeIdentifierStepCount' as const;

export function isHealthAvailable(): boolean {
  try {
    return Platform.OS === 'ios' && isHealthDataAvailable();
  } catch {
    return false;
  }
}

export async function requestHealthPermission(): Promise<void> {
  // HealthKit never says whether *read* access was granted (privacy by design);
  // denied types just return no samples.
  await requestAuthorization({ toRead: [SLEEP, RHR, HRV, STEPS] });
}

/** One row per day for the last `days` days. Throws if Apple Health can't be read, so a failed read never looks like missing days. */
export async function readHealthDays(days = 30, now = new Date()): Promise<HealthDay[]> {
  const { from, sleepFrom } = healthWindow(now, days);
  const filter = { date: { startDate: from, endDate: now } };

  const [sleep, rhr, hrv, steps] = await Promise.all([
    queryCategorySamples(SLEEP, { limit: 0, filter: { date: { startDate: sleepFrom, endDate: now } } }),
    queryQuantitySamples(RHR, { limit: 0, filter, unit: 'count/min' }),
    queryQuantitySamples(HRV, { limit: 0, filter, unit: 'ms' }),
    // Statistics (not raw samples) so iPhone + Watch steps aren't double-counted. Each day's bucket starts at
    // the time of day of the date passed here, so it has to be midnight.
    queryStatisticsCollectionForQuantity(STEPS, ['cumulativeSum'], from, { day: 1 }, { filter, unit: 'count' }),
  ]);

  return toHealthDays(
    {
      asleep: sleep
        .filter((s) => s.value !== CategoryValueSleepAnalysis.inBed && s.value !== CategoryValueSleepAnalysis.awake)
        .map((s) => ({ start: new Date(s.startDate), end: new Date(s.endDate) })),
      restingHr: rhr.map((s) => ({ at: new Date(s.startDate), value: s.quantity })),
      hrv: hrv.map((s) => ({ at: new Date(s.startDate), value: s.quantity })),
      steps: steps.flatMap((s) => (s.startDate && s.sumQuantity ? [{ at: new Date(s.startDate), value: s.sumQuantity.quantity }] : [])),
    },
    now,
  );
}

export async function syncHealth(days = 30): Promise<number> {
  const token = useSession.getState().token;
  const rows = await readHealthDays(days).catch(() => {
    throw new Error('health_unreadable');
  });
  if (!token || token !== useSession.getState().token) throw new Error('session_changed');
  if (rows.length) await api.post('/health/daily', { days: rows });
  return rows.length;
}

const STALE_MS = 3600_000;
let last = { token: '', at: 0 };

/**
 * Called whenever the app comes to the front, so the clinician's charts don't stop at the last time someone
 * pressed Sync. Quiet on failure: the Apple Health screen shows errors. Demo accounts are skipped, so
 * opening one on a real phone can't mix that phone's health data into the made-up data.
 */
export async function syncHealthIfStale(): Promise<void> {
  const { token, user } = useSession.getState();
  if (!token || !user?.health_sharing_enabled || user.is_synthetic || !isHealthAvailable()) return;
  if (last.token === token && Date.now() - last.at < STALE_MS) return;
  last = { token, at: Date.now() };
  await syncHealth().catch(() => {
    last = { token: '', at: 0 };
  });
}
