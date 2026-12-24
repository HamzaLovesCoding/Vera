/** Turns Apple Health samples into one row per calendar day. No native code here, so npm run check:health can test it. */
import type { HealthDay } from '../api/types';

export type Span = { start: Date; end: Date };
export type Reading = { at: Date; value: number };
export type Samples = { asleep: Span[]; restingHr: Reading[]; hrv: Reading[]; steps: Reading[] };

/** Sleep that ends after 6 pm belongs to the next day's night. */
const NIGHT_STARTS = 18;

export const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mean = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);

/** Local midnight `days` days ago, so the first day is whole, and 6 pm the evening before for that day's sleep. */
export function healthWindow(now: Date, days: number) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return { from, sleepFrom: new Date(from.getFullYear(), from.getMonth(), from.getDate() - 1, NIGHT_STARTS) };
}

/** A watch and a phone (or a sleep app) often record the same night. Overlapping time counts once. */
function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const last = out.at(-1);
    if (last && s.start <= last.end) {
      if (s.end > last.end) last.end = s.end;
    } else out.push({ ...s });
  }
  return out;
}

export function toHealthDays({ asleep, restingHr, hrv, steps }: Samples, now: Date): HealthDay[] {
  const rows = new Map<string, { sleepMs: number; rhr: number[]; hrv: number[]; steps: number | null }>();
  const row = (d: Date) => {
    const k = dayKey(d);
    if (!rows.has(k)) rows.set(k, { sleepMs: 0, rhr: [], hrv: [], steps: null });
    return rows.get(k)!;
  };

  for (const s of merge(asleep)) {
    // A watch splits a night into many pieces, some ending before midnight. All of them count for the
    // day the person wakes up, so "day D" always means "after the night before D".
    const wakeDay = new Date(s.end.getFullYear(), s.end.getMonth(), s.end.getDate() + (s.end.getHours() >= NIGHT_STARTS ? 1 : 0));
    row(wakeDay).sleepMs += s.end.getTime() - s.start.getTime();
  }
  for (const r of restingHr) row(r.at).rhr.push(r.value);
  for (const r of hrv) row(r.at).hrv.push(r.value);
  // Today's steps aren't a day's total yet, and would look like an inactive day. They come with tomorrow's sync.
  for (const r of steps) if (dayKey(r.at) !== dayKey(now)) row(r.at).steps = Math.round(r.value);

  return [...rows.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, r]) => ({
      day,
      sleep_hours: r.sleepMs ? Math.round((r.sleepMs / 3600_000) * 100) / 100 : null,
      resting_hr: r.rhr.length ? mean(r.rhr) : null,
      hrv_ms: r.hrv.length ? mean(r.hrv) : null,
      steps: r.steps,
      // Lets the server match a 9 pm entry to this day rather than to the next one in UTC.
      utc_offset_min: -new Date(`${day}T12:00:00`).getTimezoneOffset(),
    }));
}
