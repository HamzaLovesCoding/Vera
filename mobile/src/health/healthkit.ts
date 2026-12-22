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

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** One row per day for the last `days` days. */
export async function readHealthDays(days = 30): Promise<HealthDay[]> {
  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - days * 86400_000);
  const filter = { date: { startDate, endDate } };

  const [sleep, rhr, hrv, steps] = await Promise.all([
    queryCategorySamples(SLEEP, { limit: 0, filter }).catch(() => []),
    queryQuantitySamples(RHR, { limit: 0, filter, unit: 'count/min' }).catch(() => []),
    queryQuantitySamples(HRV, { limit: 0, filter, unit: 'ms' }).catch(() => []),
    // Statistics (not raw samples) so iPhone + Watch steps aren't double-counted.
    queryStatisticsCollectionForQuantity(STEPS, ['cumulativeSum'], startDate, { day: 1 }, { filter, unit: 'count' }).catch(
      () => [],
    ),
  ]);

  const rows = new Map<string, { sleep: number; rhr: number[]; hrv: number[]; steps: number | null }>();
  const row = (k: string) => {
    if (!rows.has(k)) rows.set(k, { sleep: 0, rhr: [], hrv: [], steps: null });
    return rows.get(k)!;
  };

  for (const s of sleep) {
    const v = s.value as number;
    if (v === CategoryValueSleepAnalysis.inBed || v === CategoryValueSleepAnalysis.awake) continue;
    const hours = (new Date(s.endDate).getTime() - new Date(s.startDate).getTime()) / 3600_000;
    // Credit sleep to the day you wake up, so "day D" means "after the night before D".
    row(dayKey(new Date(s.endDate))).sleep += hours;
  }
  for (const s of rhr) row(dayKey(new Date(s.startDate))).rhr.push(s.quantity);
  for (const s of hrv) row(dayKey(new Date(s.startDate))).hrv.push(s.quantity);
  for (const s of steps) {
    if (s.startDate && s.sumQuantity) row(dayKey(new Date(s.startDate))).steps = s.sumQuantity.quantity;
  }

  return [...rows.entries()].map(([day, r]) => ({
    day,
    sleep_hours: r.sleep ? Math.round(r.sleep * 100) / 100 : null,
    resting_hr: r.rhr.length ? Math.round(mean(r.rhr)) : null,
    hrv_ms: r.hrv.length ? Math.round(mean(r.hrv)) : null,
    steps: r.steps != null ? Math.round(r.steps) : null,
  }));
}

export async function syncHealth(days = 30): Promise<number> {
  const token = useSession.getState().token;
  const rows = await readHealthDays(days);
  if (!token || token !== useSession.getState().token) throw new Error('session_changed');
  if (rows.length) await api.post('/health/daily', { days: rows });
  return rows.length;
}
