/**
 * The sums behind the Trends tab. Worked out on the phone, from what the person logged.
 * No native code here, so npm run check:trends can test it.
 */
import type { CheckIn, CopingStrategy, Entry, HealthDay } from '../api/types';
import { dayKey } from '../health/days';

export type Range = 7 | 28 | 84;
export type Bucket = { from: Date; to: Date; avg: number | null; n: number };
export type Count = { label: string; n: number; before: number | null };
export type PartOfDay = 'morning' | 'afternoon' | 'evening' | 'night';
export type Trends = {
  distress: { avg: number | null; n: number; before: number | null; buckets: Bucket[] };
  time: { part: PartOfDay; n: number }[];
  themes: Count[];
  triggers: Count[];
  checkins: { n: number; before: number; after: number } | null;
  coping: { strategy: CopingStrategy; tried: number; helped: number }[];
  sleep: { short: number; other: number; shortDays: number; otherDays: number } | null;
};

/** What the extractor writes when it finds no theme. */
const NOT_A_THEME = 'general reflection';
/** Below this many, an average says more about chance than about the person. */
const ENOUGH = 3;
export const SHORT_NIGHT_HOURS = 6;
const TOP = 3;

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** Local midnight `n` days from `d`. Built from the calendar, so it holds across clock changes. */
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export function partOfDay(d: Date): PartOfDay {
  const h = d.getHours();
  return h < 5 || h >= 22 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}

/** The last `days` days, today included, next to the same number of days before them. */
export function trends(data: { entries: Entry[]; checkins: CheckIn[]; health: HealthDay[] }, days: Range, now: Date): Trends {
  const end = addDays(now, 1);
  const start = addDays(end, -days);
  const beforeStart = addDays(start, -days);
  const at = data.entries.map((e) => ({ e, t: new Date(e.occurred_at) }));
  const current = at.filter(({ t }) => t >= start && t < end);
  const previous = at.filter(({ t }) => t >= beforeStart && t < start);
  // Someone who started two weeks ago has no "4 weeks before", only part of one.
  const comparable = at.some(({ t }) => t < addDays(beforeStart, 1));

  const step = days === 84 ? 7 : 1;
  const buckets = Array.from({ length: days / step }, (_, i) => {
    const from = addDays(start, i * step);
    const to = addDays(from, step);
    const xs = current.filter(({ t }) => t >= from && t < to).map(({ e }) => e.fields.distress);
    return { from, to, avg: mean(xs), n: xs.length };
  });

  const count = (pick: (e: Entry) => string[]): Count[] => {
    if (current.length < ENOUGH) return [];
    const tally = (rows: typeof at) => {
      const m = new Map<string, number>();
      for (const { e } of rows) for (const label of new Set(pick(e))) m.set(label, (m.get(label) ?? 0) + 1);
      return m;
    };
    const before = tally(previous);
    return [...tally(current)]
      .map(([label, n]) => ({ label, n, before: comparable ? (before.get(label) ?? 0) : null }))
      .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
      .slice(0, TOP);
  };

  const recentCheckins = data.checkins.filter((c) => new Date(c.created_at) >= start && new Date(c.created_at) < end);
  const rated = recentCheckins.filter((c) => c.distress_before && c.distress_after);
  const coping = new Map<CopingStrategy, { tried: number; helped: number }>();
  for (const c of recentCheckins) {
    if (!c.coping_strategy || !c.coping_rating) continue;
    const row = coping.get(c.coping_strategy) ?? { tried: 0, helped: 0 };
    row.tried++;
    if (c.coping_rating !== 'no') row.helped++;
    coping.set(c.coping_strategy, row);
  }

  return {
    distress: {
      avg: mean(current.map(({ e }) => e.fields.distress)),
      n: current.length,
      before:
        comparable && previous.length >= ENOUGH && current.length >= ENOUGH ? mean(previous.map(({ e }) => e.fields.distress)) : null,
      buckets,
    },
    time: (['morning', 'afternoon', 'evening', 'night'] as const).map((part) => ({
      part,
      n: current.filter(({ t }) => partOfDay(t) === part).length,
    })),
    themes: count((e) => (e.fields.theme && e.fields.theme !== NOT_A_THEME ? [e.fields.theme] : [])),
    triggers: count((e) => e.fields.triggers),
    checkins:
      rated.length >= ENOUGH
        ? { n: rated.length, before: mean(rated.map((c) => c.distress_before!))!, after: mean(rated.map((c) => c.distress_after!))! }
        : null,
    coping: [...coping]
      .map(([strategy, r]) => ({ strategy, ...r }))
      .filter((r) => r.helped)
      .sort((a, b) => b.helped - a.helped || a.tried - b.tried)
      .slice(0, TOP),
    sleep: afterSleep(current, data.health),
  };
}

/** Average distress on days after a short night and on the other days. Each day counts once, however much was logged on it. */
function afterSleep(rows: { e: Entry; t: Date }[], health: HealthDay[]): Trends['sleep'] {
  const byDay = new Map<string, number[]>();
  for (const { e, t } of rows) byDay.set(dayKey(t), [...(byDay.get(dayKey(t)) ?? []), e.fields.distress]);
  const short: number[] = [];
  const other: number[] = [];
  for (const h of health) {
    const day = mean(byDay.get(h.day) ?? []);
    if (day == null || h.sleep_hours == null) continue;
    (h.sleep_hours < SHORT_NIGHT_HOURS ? short : other).push(day);
  }
  if (short.length < ENOUGH || other.length < ENOUGH) return null;
  return { short: mean(short)!, other: mean(other)!, shortDays: short.length, otherDays: other.length };
}

/** The one label that came up most, or null when it's a tie or there's too little to say. */
export function leader<T extends { n: number }>(rows: T[]): T | null {
  const [a, b] = [...rows].sort((x, y) => y.n - x.n);
  return a && a.n >= ENOUGH && a.n > (b?.n ?? 0) ? a : null;
}

/** Averages are shown to one decimal, so that's what decides whether two of them differ. */
export function compare(a: number, b: number): { by: string; dir: 'higher' | 'lower' | 'same' } {
  const d = Math.round(a * 10) - Math.round(b * 10);
  return { by: (Math.abs(d) / 10).toFixed(1), dir: d > 0 ? 'higher' : d < 0 ? 'lower' : 'same' };
}
