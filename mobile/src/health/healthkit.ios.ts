/**
 * Apple Health on iPhone via @kingstinct/react-native-healthkit (read only).
 * Reads sleep, resting heart rate, HRV (SDNN) and steps, then hands raw
 * samples to the pure helpers in aggregate.ts. Not compiled or run on a
 * device by the agent that wrote it: test on a real iPhone.
 */
import {
  isHealthDataAvailable,
  queryCategorySamples,
  queryQuantitySamples,
  queryStatisticsCollectionForQuantity,
  requestAuthorization,
} from '@kingstinct/react-native-healthkit';
import { averageByDay, buildHealthDays, lastNDates, sleepMinutesByDay, startOfLocalDay, totalsByDay } from './aggregate';
import type { HealthSource } from './types';

const SLEEP = 'HKCategoryTypeIdentifierSleepAnalysis' as const;
const RESTING_HR = 'HKQuantityTypeIdentifierRestingHeartRate' as const;
const HRV = 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN' as const;
const STEPS = 'HKQuantityTypeIdentifierStepCount' as const;

function safeAvailable(): boolean {
  try {
    return isHealthDataAvailable();
  } catch {
    return false;
  }
}

export const healthSource: HealthSource = {
  availability: () => (safeAvailable() ? 'available' : 'device'),

  requestAccess: async () => {
    // Read only: Vera never writes to Apple Health.
    await requestAuthorization({ toRead: [SLEEP, RESTING_HR, HRV, STEPS] });
  },

  readDays: async (days: number, now: Date = new Date()) => {
    const dates = lastNDates(days, now);
    const from = startOfLocalDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)));
    // Sleep that ended on the first day may have started the evening before.
    const sleepFrom = new Date(from.getTime() - 18 * 60 * 60 * 1000);
    const to = now;

    const [sleep, resting, hrv, steps] = await Promise.all([
      queryCategorySamples(SLEEP, {
        limit: 0,
        ascending: true,
        filter: { date: { startDate: sleepFrom, endDate: to } },
      }),
      queryQuantitySamples(RESTING_HR, {
        limit: 0,
        ascending: true,
        unit: 'count/min',
        filter: { date: { startDate: from, endDate: to } },
      }),
      queryQuantitySamples(HRV, {
        limit: 0,
        ascending: true,
        unit: 'ms',
        filter: { date: { startDate: from, endDate: to } },
      }),
      // Apple's statistics query de-duplicates steps counted by both phone and watch.
      queryStatisticsCollectionForQuantity(STEPS, ['cumulativeSum'], from, { day: 1 }, {
        unit: 'count',
        filter: { date: { startDate: from, endDate: to } },
      }),
    ]);

    return buildHealthDays(
      {
        sleep: sleepMinutesByDay(
          sleep.map((s) => ({ start: new Date(s.startDate), end: new Date(s.endDate), value: Number(s.value) })),
        ),
        restingHr: averageByDay(resting.map((s) => ({ start: new Date(s.startDate), value: s.quantity }))),
        hrv: averageByDay(hrv.map((s) => ({ start: new Date(s.startDate), value: s.quantity }))),
        steps: totalsByDay(
          steps
            .filter((b) => b.startDate && b.sumQuantity)
            .map((b) => ({ start: new Date(b.startDate as Date), value: b.sumQuantity?.quantity ?? NaN })),
        ),
      },
      dates,
    );
  },
};
