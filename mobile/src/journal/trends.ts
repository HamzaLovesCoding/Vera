/**
 * The sums behind the Trends tab. Worked out on the phone, from what the person logged.
 * No native code here, so npm run check:trends can test it.
 *
 * This page is for the person, not their clinician (docs/DECISIONS.md D55). Each number has to help them see how
 * they've been, what to try or what to plan around. Counts of themes, every trigger and averages to one decimal are
 * on the clinician dashboard instead.
 */
import type { CheckIn, CopingStrategy, Entry, HealthDay } from '../api/types';
import { dayKey } from '../health/days';

export type Range = 7 | 28 | 84;
export type Bucket = { from: Date; to: Date; avg: number | null; n: number };
export type PartOfDay = 'morning' | 'afternoon' | 'evening' | 'night';
export type Change = 'higher' | 'lower' | 'same';
export type Distress = { avg: number | null; n: number; change: Change | null; buckets: Bucket[] };
/** The two numbers under the chart, for the whole range or for the column someone picked. */
export type During = { n: number; calmer: number; sleep: number | null };
export type Helped = {
  /** How many check-ins ended with a lower rating than they started with. */
  checkins: { lower: number; n: number } | null;
  ideas: { strategy: CopingStrategy; tried: number; helped: number }[];
};
export type Harder = {
  /** Reflections rated HARDER_FROM or more. */
  n: number;
  time: { part: PartOfDay; n: number } | null;
  situations: { label: string; n: number }[];
  shortNights: boolean;
};

/** Where the mic placed the speech it picked up. A TV, a phone and a radio are one thing here: a device. */
export type SoundSource = 'device' | 'person' | 'own' | 'unsure';
export type Sounds = { n: number; sources: { source: SoundSource; n: number }[] };

/** What helped and what was going on always cover this long, so they don't come and go with the chart's range. */
const PATTERN_DAYS = 84;
/** Below this many, a pattern says more about chance than about the person. */
const ENOUGH = 3;
const ENOUGH_HARDER = 6;
const ENOUGH_NIGHTS = 5;
const ENOUGH_SOUNDS = 5;
/** Half a step on the 1-5 scale. A smaller difference isn't worth telling someone about. */
const NOTICEABLE = 0.5;
export const HARDER_FROM = 3;
export const SHORT_NIGHT_HOURS = 6;
/**
 * Triggers left for the clinician: "feeling watched" is the experience itself, counted again from the same words,
 * "night time" repeats the time of day, and Vera doesn't tell people about missed doses (D48).
 */
const NOT_A_SITUATION = ['feeling watched', 'night time', 'missed medication'];

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** Local midnight `n` days from `d`. Built from the calendar, so it holds across clock changes. */
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const within = (iso: string, from: Date, to: Date) => new Date(iso) >= from && new Date(iso) < to;

export function partOfDay(d: Date): PartOfDay {
  const h = d.getHours();
  return h < 5 || h >= 22 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}

/** The last `days` days, today included, next to the same number of days before them. Longer ranges go by week. */
export function distress(entries: Entry[], days: Range, now: Date): Distress {
  const end = addDays(now, 1);
  const start = addDays(end, -days);
  const beforeStart = addDays(start, -days);
  const ratings = (from: Date, to: Date) => entries.filter((e) => within(e.occurred_at, from, to)).map((e) => e.fields.distress);

  const step = days === 7 ? 1 : 7;
  const buckets = Array.from({ length: days / step }, (_, i) => {
    const from = addDays(start, i * step);
    const to = addDays(from, step);
    const xs = ratings(from, to);
    return { from, to, avg: mean(xs), n: xs.length };
  });

  const current = ratings(start, end);
  const previous = ratings(beforeStart, start);
  // Someone who started two weeks ago has no "4 weeks before", only part of one.
  const comparable = entries.some((e) => new Date(e.occurred_at) < addDays(beforeStart, 1));
  const enough = comparable && current.length >= ENOUGH && previous.length >= ENOUGH;
  return { avg: mean(current), n: current.length, change: enough ? compare(mean(current)!, mean(previous)!) : null, buckets };
}

/** Calmer is every rating below HARDER_FROM, so the two parts of the page can't disagree. Sleep is the average night. */
export function during(entries: Entry[], health: HealthDay[], from: Date, to: Date): During {
  const ratings = entries.filter((e) => within(e.occurred_at, from, to)).map((e) => e.fields.distress);
  const first = dayKey(from);
  const last = dayKey(addDays(to, -1));
  const nights = health.filter((h) => h.day >= first && h.day <= last && h.sleep_hours != null).map((h) => h.sleep_hours!);
  return { n: ratings.length, calmer: ratings.filter((r) => r < HARDER_FROM).length, sleep: mean(nights) };
}

export function compare(a: number, b: number): Change {
  // Rounded first, or 3.3 - 2.8 falls just short of a half.
  const d = Math.round((a - b) * 100) / 100;
  return d >= NOTICEABLE ? 'higher' : d <= -NOTICEABLE ? 'lower' : 'same';
}

/** Only what helped more often than not, and more than once. The clinician sees every idea and its score. */
export function helped(checkins: CheckIn[], now: Date): Helped {
  const end = addDays(now, 1);
  const recent = checkins.filter((c) => within(c.created_at, addDays(end, -PATTERN_DAYS), end));
  const rated = recent.filter((c) => c.distress_before && c.distress_after);
  const lower = rated.filter((c) => c.distress_after! < c.distress_before!).length;

  const ideas = new Map<CopingStrategy, { tried: number; helped: number }>();
  for (const c of recent) {
    if (!c.coping_strategy || !c.coping_rating) continue;
    const row = ideas.get(c.coping_strategy) ?? { tried: 0, helped: 0 };
    row.tried++;
    if (c.coping_rating !== 'no') row.helped++;
    ideas.set(c.coping_strategy, row);
  }
  return {
    checkins: rated.length >= ENOUGH && lower * 2 > rated.length ? { lower, n: rated.length } : null,
    ideas: [...ideas]
      .map(([strategy, r]) => ({ strategy, ...r }))
      .filter((r) => r.helped >= 2 && r.helped * 2 > r.tried)
      .sort((a, b) => b.helped - a.helped || a.tried - b.tried)
      .slice(0, 3),
  };
}

const SOURCE: Record<string, SoundSource> = {
  tv: 'device',
  phone_speaker: 'device',
  radio_music: 'device',
  person_nearby: 'person',
  next_room: 'person',
  user: 'own',
};

/** Every check-in where the mic picked up speech, so the rows add up to the total and "not sure" isn't hidden. */
export function sounds(checkins: CheckIn[], now: Date): Sounds | null {
  const end = addDays(now, 1);
  const speech = checkins.filter((c) => c.speech_detected && within(c.created_at, addDays(end, -PATTERN_DAYS), end));
  if (speech.length < ENOUGH_SOUNDS) return null;
  const tally = new Map<SoundSource, number>();
  for (const c of speech) {
    const source = c.own_voice ? 'own' : (SOURCE[c.source_label ?? ''] ?? 'unsure');
    tally.set(source, (tally.get(source) ?? 0) + 1);
  }
  const last = (s: SoundSource) => (s === 'unsure' ? 1 : 0);
  return {
    n: speech.length,
    sources: [...tally].map(([source, n]) => ({ source, n })).sort((a, b) => last(a.source) - last(b.source) || b.n - a.n || a.source.localeCompare(b.source)),
  };
}

/** What was going on around the reflections rated moderate or more, so calm days don't count towards a pattern. */
export function harder(entries: Entry[], health: HealthDay[], now: Date): Harder {
  const end = addDays(now, 1);
  const recent = entries.filter((e) => within(e.occurred_at, addDays(end, -PATTERN_DAYS), end));
  const hard = recent.filter((e) => e.fields.distress >= HARDER_FROM);
  const shortNights = harderAfterShortNights(recent, health);
  if (hard.length < ENOUGH_HARDER) return { n: hard.length, time: null, situations: [], shortNights };

  const parts = new Map<PartOfDay, number>();
  const labels = new Map<string, number>();
  for (const e of hard) {
    const part = partOfDay(new Date(e.occurred_at));
    parts.set(part, (parts.get(part) ?? 0) + 1);
    for (const label of new Set(e.fields.triggers)) labels.set(label, (labels.get(label) ?? 0) + 1);
  }
  const [first, second] = [...parts].sort((a, b) => b[1] - a[1]);
  // Clearly ahead, not just first: one more evening than afternoon isn't a pattern.
  const stands = first[1] >= hard.length * 0.4 && first[1] - (second?.[1] ?? 0) >= 2;
  return {
    n: hard.length,
    time: stands ? { part: first[0], n: first[1] } : null,
    situations: [...labels]
      .map(([label, n]) => ({ label, n }))
      .filter((r) => r.n >= hard.length / 3 && !NOT_A_SITUATION.includes(r.label) && !(shortNights && r.label === 'poor sleep'))
      .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
      .slice(0, 2),
    shortNights,
  };
}

/** Whether days after a short night were rated noticeably higher. Each day counts once, however much was logged on it. */
function harderAfterShortNights(entries: Entry[], health: HealthDay[]): boolean {
  const byDay = new Map<string, number[]>();
  for (const e of entries) {
    const day = dayKey(new Date(e.occurred_at));
    byDay.set(day, [...(byDay.get(day) ?? []), e.fields.distress]);
  }
  const short: number[] = [];
  const other: number[] = [];
  for (const h of health) {
    const day = mean(byDay.get(h.day) ?? []);
    if (day == null || h.sleep_hours == null) continue;
    (h.sleep_hours < SHORT_NIGHT_HOURS ? short : other).push(day);
  }
  return short.length >= ENOUGH_NIGHTS && other.length >= ENOUGH_NIGHTS && compare(mean(short)!, mean(other)!) === 'higher';
}
