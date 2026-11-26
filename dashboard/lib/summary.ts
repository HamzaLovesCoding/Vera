// Pure functions that turn the summary endpoint's data into chart rows and plain-language
// numbers. No React here, so they are easy to test.

import { dayKey, parseDay } from "./format";
import type { DistressPair, EpisodesDay, HealthDay } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function isNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

// ---------------------------------------------------------------------------
// Episodes
// ---------------------------------------------------------------------------

/**
 * Fills in days with no entries (as zeros) so the chart shows quiet days honestly.
 * The backend already sends every day of its window, counted in its own time zone, so the
 * range ends at the latest day it sent. Only with no days at all does it end today (UTC).
 */
export function fillEpisodeDays(days: EpisodesDay[], rangeDays: number, today: Date = new Date()): EpisodesDay[] {
  const byDate = new Map<string, EpisodesDay>();
  for (const d of days) {
    const key = d.date.slice(0, 10);
    const prev = byDate.get(key);
    byDate.set(key, {
      date: key,
      checkins: (prev?.checkins ?? 0) + (isNum(d.checkins) ? d.checkins : 0),
      reflections: (prev?.reflections ?? 0) + (isNum(d.reflections) ? d.reflections : 0),
    });
  }
  const keys = Array.from(byDate.keys()).sort();
  const endKey = keys.length ? keys[keys.length - 1] : dayKey(today);
  const end = parseDay(endKey).getTime();
  let start = end - (Math.max(rangeDays, 1) - 1) * DAY_MS;
  if (keys.length && parseDay(keys[0]).getTime() < start) start = parseDay(keys[0]).getTime();
  const out: EpisodesDay[] = [];
  for (let t = start; t <= end; t += DAY_MS) {
    const key = dayKey(new Date(t));
    out.push(byDate.get(key) ?? { date: key, checkins: 0, reflections: 0 });
  }
  return out;
}

export interface EpisodeStats {
  checkins: number;
  reflections: number;
  total: number;
  days: number;
  perDay: number;
  busiest: { date: string; count: number } | null;
  recentPerDay: number | null;
  earlierPerDay: number | null;
}

export function episodeStats(days: EpisodesDay[]): EpisodeStats {
  let checkins = 0;
  let reflections = 0;
  let busiest: { date: string; count: number } | null = null;
  for (const d of days) {
    checkins += d.checkins;
    reflections += d.reflections;
    const count = d.checkins + d.reflections;
    if (count > 0 && (!busiest || count > busiest.count)) busiest = { date: d.date, count };
  }
  const total = checkins + reflections;
  const perDayOf = (slice: EpisodesDay[]) =>
    slice.length ? slice.reduce((sum, d) => sum + d.checkins + d.reflections, 0) / slice.length : null;
  const recent = days.length >= 14 ? perDayOf(days.slice(-7)) : null;
  const earlier = days.length >= 14 ? perDayOf(days.slice(-14, -7)) : null;
  return {
    checkins,
    reflections,
    total,
    days: days.length,
    perDay: days.length ? total / days.length : 0,
    busiest,
    recentPerDay: recent,
    earlierPerDay: earlier,
  };
}

// ---------------------------------------------------------------------------
// Distress before vs. after
// ---------------------------------------------------------------------------

export interface DailyDistress {
  date: string;
  before: number;
  after: number;
  /** [low, high] for the connector between the two dots. */
  range: [number, number];
  count: number;
}

export function validPairs(pairs: DistressPair[]): DistressPair[] {
  return pairs.filter((p) => isNum(p.before) && isNum(p.after));
}

/** Averages the before/after ratings per day (a day can have several check-ins). */
export function dailyDistress(pairs: DistressPair[]): DailyDistress[] {
  const groups = new Map<string, { before: number[]; after: number[] }>();
  for (const p of validPairs(pairs)) {
    const key = p.date.slice(0, 10);
    const g = groups.get(key) ?? { before: [], after: [] };
    g.before.push(p.before);
    g.after.push(p.after);
    groups.set(key, g);
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, g]) => {
      const before = mean(g.before) ?? 0;
      const after = mean(g.after) ?? 0;
      return {
        date,
        before,
        after,
        range: [Math.min(before, after), Math.max(before, after)] as [number, number],
        count: g.before.length,
      };
    });
}

export function distressDirections(pairs: DistressPair[]): { lower: number; same: number; higher: number } {
  let lower = 0;
  let same = 0;
  let higher = 0;
  for (const p of validPairs(pairs)) {
    if (p.after < p.before) lower += 1;
    else if (p.after > p.before) higher += 1;
    else same += 1;
  }
  return { lower, same, higher };
}

/** Uses the server's averages when present, otherwise computes them from the pairs. */
export function distressAverages(
  avgBefore: number | null | undefined,
  avgAfter: number | null | undefined,
  pairs: DistressPair[],
): { before: number | null; after: number | null; change: number | null } {
  const valid = validPairs(pairs);
  const before = isNum(avgBefore) ? avgBefore : mean(valid.map((p) => p.before));
  const after = isNum(avgAfter) ? avgAfter : mean(valid.map((p) => p.after));
  return { before, after, change: before !== null && after !== null ? after - before : null };
}

// ---------------------------------------------------------------------------
// Themes by week
// ---------------------------------------------------------------------------

export interface ThemeSeries {
  theme: string;
  total: number;
  /** One count per entry in `weeks`. */
  counts: number[];
}

export interface ThemeTrends {
  weeks: string[];
  series: ThemeSeries[];
  /** Everything outside the top themes, folded together. */
  other: ThemeSeries | null;
}

export function themeTrends(
  rows: { week_start: string; theme: string; count: number }[],
  maxThemes: number,
  otherLabel: string,
): ThemeTrends {
  const valid = rows.filter((r) => r.theme && isNum(r.count) && r.count > 0);
  if (valid.length === 0) return { weeks: [], series: [], other: null };
  const weekKeys = Array.from(new Set(valid.map((r) => r.week_start.slice(0, 10)))).sort();
  // Fill missing weeks between the first and last so gaps show as zero.
  const weeks: string[] = [];
  const first = parseDay(weekKeys[0]).getTime();
  const last = parseDay(weekKeys[weekKeys.length - 1]).getTime();
  for (let t = first; t <= last; t += 7 * DAY_MS) weeks.push(dayKey(new Date(t)));
  for (const w of weekKeys) if (!weeks.includes(w)) weeks.push(w);
  weeks.sort();
  const index = new Map(weeks.map((w, i) => [w, i]));

  const byTheme = new Map<string, number[]>();
  for (const r of valid) {
    const counts = byTheme.get(r.theme) ?? new Array<number>(weeks.length).fill(0);
    counts[index.get(r.week_start.slice(0, 10)) ?? 0] += r.count;
    byTheme.set(r.theme, counts);
  }
  const all = Array.from(byTheme.entries())
    .map(([theme, counts]) => ({ theme, counts, total: counts.reduce((a, b) => a + b, 0) }))
    // Most frequent first; ties alphabetical so the order is stable.
    .sort((a, b) => b.total - a.total || a.theme.localeCompare(b.theme));
  const top = all.slice(0, maxThemes);
  const rest = all.slice(maxThemes);
  let other: ThemeSeries | null = null;
  if (rest.length) {
    const counts = new Array<number>(weeks.length).fill(0);
    for (const s of rest) s.counts.forEach((c, i) => (counts[i] += c));
    other = { theme: otherLabel, counts, total: counts.reduce((a, b) => a + b, 0) };
  }
  return { weeks, series: top, other };
}

// ---------------------------------------------------------------------------
// Health overlay
// ---------------------------------------------------------------------------

export type HealthMetric = "sleepHours" | "restingHr" | "hrv" | "steps";

export interface HealthRow {
  date: string;
  episodes: number;
  /** Exact minutes, for comparisons; sleepHours is rounded for display. */
  sleepMinutes: number | null;
  sleepHours: number | null;
  restingHr: number | null;
  hrv: number | null;
  steps: number | null;
}

export function hasHealthData(days: HealthDay[] | null | undefined): boolean {
  return (days ?? []).some(
    (d) => isNum(d.sleep_minutes) || isNum(d.resting_hr) || isNum(d.hrv_ms) || isNum(d.steps),
  );
}

/** Lines health metrics up with the episode days (same dates, same order). */
export function healthRows(episodeDays: EpisodesDay[], health: HealthDay[]): HealthRow[] {
  const byDate = new Map(health.map((h) => [h.date.slice(0, 10), h]));
  return episodeDays.map((d) => {
    const h = byDate.get(d.date);
    return {
      date: d.date,
      episodes: d.checkins + d.reflections,
      sleepMinutes: h && isNum(h.sleep_minutes) ? h.sleep_minutes : null,
      sleepHours: h && isNum(h.sleep_minutes) ? Math.round((h.sleep_minutes / 60) * 10) / 10 : null,
      restingHr: h && isNum(h.resting_hr) ? h.resting_hr : null,
      hrv: h && isNum(h.hrv_ms) ? h.hrv_ms : null,
      steps: h && isNum(h.steps) ? h.steps : null,
    };
  });
}

export function metricStats(rows: HealthRow[], metric: HealthMetric): { average: number; min: number; max: number; days: number } | null {
  const values = rows.map((r) => r[metric]).filter(isNum);
  if (values.length === 0) return null;
  return {
    average: mean(values) ?? 0,
    min: Math.min(...values),
    max: Math.max(...values),
    days: values.length,
  };
}

/**
 * Descriptive comparison: episodes per day on days with short sleep vs. other days.
 * Returns null unless both groups have at least `minDays` days, to avoid tiny-sample noise.
 */
export function sleepEpisodeComparison(
  rows: HealthRow[],
  shortSleepMinutes: number,
  minDays = 3,
): { shortDays: number; shortAverage: number; otherDays: number; otherAverage: number } | null {
  const short: number[] = [];
  const other: number[] = [];
  for (const r of rows) {
    if (!isNum(r.sleepMinutes)) continue;
    (r.sleepMinutes < shortSleepMinutes ? short : other).push(r.episodes);
  }
  if (short.length < minDays || other.length < minDays) return null;
  return {
    shortDays: short.length,
    shortAverage: mean(short) ?? 0,
    otherDays: other.length,
    otherAverage: mean(other) ?? 0,
  };
}
