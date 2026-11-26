/**
 * Pure helpers that turn raw Apple Health samples into one summary per day
 * (the shape POST /health/daily expects). No HealthKit imports here so the
 * logic runs in Jest and on every platform.
 */
import type { HealthDay } from '../api/types';
import { localDay } from '../util/format';

/** HKCategoryValueSleepAnalysis values that mean "asleep" (unspecified, core, deep, REM). */
export const ASLEEP_VALUES: ReadonlySet<number> = new Set([1, 3, 4, 5]);

/** Value limits the backend accepts (backend/app/schemas.py HealthDayIn). */
export const LIMITS = {
  sleepMinutes: [0, 1440],
  restingHr: [20, 250],
  hrvMs: [0, 500],
  steps: [0, 300000],
} as const;

export type SleepSample = { start: Date; end: Date; value: number };
export type PointSample = { start: Date; value: number };

/** YYYY-MM-DD in the phone's local time zone. */
export const localDateKey = localDay;

/** Local midnight at the start of `date`'s day. */
export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** The last `count` local dates, oldest first, ending with today. */
export function lastNDates(count: number, now: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    out.push(localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
  }
  return out;
}

/**
 * Minutes asleep per day. Overlapping samples (for example a watch and the
 * phone both recording the same night) are merged first so time is not
 * counted twice. Each sleep stretch counts for the day you woke up.
 */
export function sleepMinutesByDay(samples: readonly SleepSample[]): Map<string, number> {
  const intervals = samples
    .filter((s) => ASLEEP_VALUES.has(s.value) && s.end.getTime() > s.start.getTime())
    .map((s) => [s.start.getTime(), s.end.getTime()] as [number, number])
    .sort((a, b) => a[0] - b[0]);

  const merged: [number, number][] = [];
  for (const [start, end] of intervals) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const byDay = new Map<string, number>();
  for (const [start, end] of merged) {
    const key = localDateKey(new Date(end));
    byDay.set(key, (byDay.get(key) ?? 0) + (end - start) / 60000);
  }
  for (const [key, minutes] of byDay) {
    byDay.set(key, Math.min(LIMITS.sleepMinutes[1], Math.round(minutes)));
  }
  return byDay;
}

/** Average of point samples (resting heart rate, HRV) per local day, to one decimal. */
export function averageByDay(samples: readonly PointSample[]): Map<string, number> {
  const sums = new Map<string, { total: number; count: number }>();
  for (const s of samples) {
    if (!Number.isFinite(s.value)) continue;
    const key = localDateKey(s.start);
    const entry = sums.get(key) ?? { total: 0, count: 0 };
    entry.total += s.value;
    entry.count += 1;
    sums.set(key, entry);
  }
  const out = new Map<string, number>();
  for (const [key, { total, count }] of sums) {
    out.set(key, Math.round((total / count) * 10) / 10);
  }
  return out;
}

/** Daily totals (steps) keyed by the local day each bucket starts on. */
export function totalsByDay(buckets: readonly PointSample[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of buckets) {
    if (!Number.isFinite(b.value)) continue;
    const key = localDateKey(b.start);
    out.set(key, (out.get(key) ?? 0) + b.value);
  }
  for (const [key, value] of out) out.set(key, Math.round(value));
  return out;
}

function inRange(value: number | undefined, [min, max]: readonly [number, number]): number | null {
  if (value === undefined || !Number.isFinite(value)) return null;
  return value >= min && value <= max ? value : null;
}

export type DailyMaps = {
  sleep: Map<string, number>;
  restingHr: Map<string, number>;
  hrv: Map<string, number>;
  steps: Map<string, number>;
};

/**
 * One HealthDay per date that has at least one number. Values the backend
 * would reject (out of range) are sent as null instead of failing the upload.
 */
export function buildHealthDays(maps: DailyMaps, dates: readonly string[]): HealthDay[] {
  const out: HealthDay[] = [];
  for (const date of dates) {
    const day: HealthDay = {
      date,
      sleep_minutes: inRange(maps.sleep.get(date), LIMITS.sleepMinutes),
      resting_hr: inRange(maps.restingHr.get(date), LIMITS.restingHr),
      hrv_ms: inRange(maps.hrv.get(date), LIMITS.hrvMs),
      steps: inRange(maps.steps.get(date), LIMITS.steps),
    };
    if (day.sleep_minutes !== null || day.resting_hr !== null || day.hrv_ms !== null || day.steps !== null) {
      out.push(day);
    }
  }
  return out;
}
