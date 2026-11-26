/** Apple Health: raw samples -> one summary per day (POST /health/daily). */
import { ApiError, type Api } from '../src/api/client';
import {
  averageByDay,
  buildHealthDays,
  lastNDates,
  localDateKey,
  sleepMinutesByDay,
  totalsByDay,
} from '../src/health/aggregate';
import { AUTO_SYNC_INTERVAL_MS, autoSyncDue, syncHealth } from '../src/health/sync';
import type { HealthSource } from '../src/health/types';

const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute); // November 2026, local time

describe('sleep', () => {
  test('only "asleep" stages count; in bed and awake do not', () => {
    const map = sleepMinutesByDay([
      { start: at(19, 22), end: at(20, 7), value: 0 }, // in bed
      { start: at(19, 23), end: at(20, 3), value: 3 }, // core, 240 min
      { start: at(20, 3), end: at(20, 3, 30), value: 2 }, // awake
      { start: at(20, 3, 30), end: at(20, 6, 30), value: 5 }, // REM, 180 min
    ]);
    expect(map.get('2026-11-20')).toBe(420);
  });

  test('overlapping samples (watch + phone) are not counted twice; sleep counts for the wake-up day', () => {
    const map = sleepMinutesByDay([
      { start: at(19, 23), end: at(20, 6), value: 1 },
      { start: at(20, 1), end: at(20, 7), value: 4 },
      { start: at(20, 14), end: at(20, 14, 30), value: 1 }, // a nap
    ]);
    expect(map.get('2026-11-20')).toBe(480 + 30);
    expect(map.has('2026-11-19')).toBe(false);
  });
});

test('resting heart rate and HRV: daily averages to one decimal', () => {
  const map = averageByDay([
    { start: at(20, 8), value: 60 },
    { start: at(20, 20), value: 63 },
    { start: at(21, 8), value: 58.04 },
  ]);
  expect(map.get('2026-11-20')).toBe(61.5);
  expect(map.get('2026-11-21')).toBe(58);
});

test('steps: daily totals', () => {
  expect(totalsByDay([{ start: at(20, 0), value: 4000.4 }, { start: at(21, 0), value: 12 }]).get('2026-11-20')).toBe(4000);
});

test('days with no numbers are left out; out-of-range values become null', () => {
  const days = buildHealthDays(
    {
      sleep: new Map([['2026-11-20', 400]]),
      restingHr: new Map([
        ['2026-11-20', 61.5],
        ['2026-11-21', 300], // impossible: dropped
      ]),
      hrv: new Map(),
      steps: new Map([['2026-11-21', 8000]]),
    },
    ['2026-11-19', '2026-11-20', '2026-11-21'],
  );
  expect(days).toEqual([
    { date: '2026-11-20', sleep_minutes: 400, resting_hr: 61.5, hrv_ms: null, steps: null },
    { date: '2026-11-21', sleep_minutes: null, resting_hr: null, hrv_ms: null, steps: 8000 },
  ]);
});

test('date helpers use the local calendar', () => {
  expect(localDateKey(at(5, 23, 59))).toBe('2026-11-05');
  expect(lastNDates(3, at(1, 12))).toEqual(['2026-10-30', '2026-10-31', '2026-11-01']);
});

describe('sync', () => {
  const source = (days: Awaited<ReturnType<HealthSource['readDays']>>): HealthSource => ({
    availability: () => 'available',
    requestAccess: async () => undefined,
    readDays: async () => days,
  });
  const day = { date: '2026-11-20', sleep_minutes: 400, resting_hr: null, hrv_ms: null, steps: 1000 };

  test('uploads the summaries', async () => {
    const upload = jest.fn(async () => ({ upserted: 1 }));
    const api = { health: { upload } } as unknown as Api;
    await expect(syncHealth(api, source([day]), 30)).resolves.toEqual({ kind: 'shared', days: 1 });
    expect(upload).toHaveBeenCalledWith([day]);
  });

  test('nothing to send; sharing turned off on the server (409)', async () => {
    const upload = jest.fn(async () => {
      throw new ApiError(409, 'Health sharing is off');
    });
    const api = { health: { upload } } as unknown as Api;
    await expect(syncHealth(api, source([]), 30)).resolves.toEqual({ kind: 'nothing' });
    expect(upload).not.toHaveBeenCalled();
    await expect(syncHealth(api, source([day]), 30)).resolves.toEqual({ kind: 'sharingOff' });
  });

  test('auto sync at most every 6 hours', () => {
    const now = 1_000_000_000;
    expect(autoSyncDue(null, now)).toBe(true);
    expect(autoSyncDue(now - 1000, now)).toBe(false);
    expect(autoSyncDue(now - AUTO_SYNC_INTERVAL_MS, now)).toBe(true);
    expect(autoSyncDue(now + 60_000, now)).toBe(true); // clock moved backwards
  });
});
