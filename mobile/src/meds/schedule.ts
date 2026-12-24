/** When medication is due, and which notifications that means. No native code here, so npm run check:meds can test it. */
import { dayKey } from '../health/days';

export type Medication = {
  id: string;
  name: string;
  /** In the person's own words, e.g. "1 tablet, with food". Vera never interprets it. */
  amount: string;
  /** Minutes after midnight. */
  times: number[];
  /** 0 = Sunday. All seven means every day. */
  days: number[];
  remind: boolean;
};
export type Dose = { key: string; med: Medication; time: number };
/** For each day, the doses marked as taken and the minute they were marked. */
export type Log = Record<string, Record<string, number>>;
/** One repeating notification. weekday: 1 = Sunday, or missing for every day. */
export type Slot = { id: string; time: number; weekday?: number };

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
/** iOS keeps an app's 64 soonest notifications and silently drops the rest. */
export const MAX_SLOTS = 64;

export const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();
/** For showing a time of day. The date is any day without a clock change. */
export const atMinutes = (m: number) => new Date(2026, 0, 1, Math.floor(m / 60), m % 60);

export function dosesOn(meds: Medication[], date: Date): Dose[] {
  return meds
    .filter((med) => med.days.includes(date.getDay()))
    .flatMap((med) => med.times.map((time) => ({ key: `${med.id}@${time}`, med, time })))
    .sort((a, b) => a.time - b.time || a.med.name.localeCompare(b.med.name));
}

/** How long after its time a dose still counts as due now. */
const DUE_FOR = 60;

/** What to show first: what's due now, else what's next, else null. Older unmarked doses never block the next one. */
export function upNext(doses: Dose[], taken: Record<string, number>, now: Date): { due: boolean; doses: Dose[] } | null {
  const at = minutesOf(now);
  const open = doses.filter((d) => taken[d.key] == null);
  const first = open.find((d) => d.time <= at && at - d.time < DUE_FOR) ?? open.find((d) => d.time > at);
  return first ? { due: first.time <= at, doses: open.filter((d) => d.time === first.time) } : null;
}

/** One notification per time, however many medications share it, so nobody gets four buzzes at 8 am. */
export function slotsFor(meds: Medication[]): Slot[] {
  const byTime = new Map<number, Set<number>>();
  for (const med of meds) {
    if (!med.remind) continue;
    for (const time of med.times) {
      const days = byTime.get(time) ?? new Set();
      med.days.forEach((d) => days.add(d));
      byTime.set(time, days);
    }
  }
  return [...byTime]
    .sort(([a], [b]) => a - b)
    .flatMap(([time, days]) =>
      days.size === 7 ? [{ id: `${time}`, time }] : [...days].sort().map((d) => ({ id: `${time}.${d + 1}`, time, weekday: d + 1 })),
    );
}

/** Marks a dose as taken, or takes the mark off again. Only today's marks are kept. */
export function toggle(log: Log, key: string, now: Date): Log {
  const today = dayKey(now);
  const { [key]: was, ...rest } = log[today] ?? {};
  return { [today]: was == null ? { ...rest, [key]: minutesOf(now) } : rest };
}
