// Number and date formatting. Dates without a time ("2026-11-03") are treated as calendar
// days in UTC so they never shift by a day in the clinician's time zone.

const LOCALE = "en-US";

const dayShort = new Intl.DateTimeFormat(LOCALE, { month: "short", day: "numeric", timeZone: "UTC" });
const dayLong = new Intl.DateTimeFormat(LOCALE, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const dayWithWeekday = new Intl.DateTimeFormat(LOCALE, {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const dateTime = new Intl.DateTimeFormat(LOCALE, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const timeOnly = new Intl.DateTimeFormat(LOCALE, { hour: "numeric", minute: "2-digit" });

/** Parses "YYYY-MM-DD" (or a longer ISO string) to a UTC Date for the calendar day. */
export function parseDay(day: string): Date {
  return new Date(`${day.slice(0, 10)}T00:00:00Z`);
}

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * YYYY-MM-DD of an ISO timestamp in a given IANA time zone (this browser's zone if none, or if
 * the browser doesn't know that zone). Null for an unreadable timestamp.
 */
export function zonedDayKey(iso: string, timeZone?: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const options: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" };
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { ...options, timeZone }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", options).formatToParts(date);
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** YYYY-MM-DD for the day it is in this browser's own time zone. */
export function localDayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "Nov 3" */
export function formatDayShort(day: string): string {
  const d = parseDay(day);
  return Number.isNaN(d.getTime()) ? day : dayShort.format(d);
}

/** "Nov 3, 2026" */
export function formatDayLong(day: string): string {
  const d = parseDay(day);
  return Number.isNaN(d.getTime()) ? day : dayLong.format(d);
}

/** "Tue, Nov 3" */
export function formatDayWithWeekday(day: string): string {
  const d = parseDay(day);
  return Number.isNaN(d.getTime()) ? day : dayWithWeekday.format(d);
}

/** A timestamp in the clinician's local time: "Nov 3, 2026, 9:41 PM". */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateTime.format(d);
}

/** A timestamp's calendar date in local time: "Nov 3, 2026". */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(LOCALE, { month: "short", day: "numeric", year: "numeric" }).format(d);
}

export function formatTime(date: Date): string {
  return timeOnly.format(date);
}

/** Rounds for display: formatNumber(3.456, 1) -> "3.5". */
export function formatNumber(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "";
  return value.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Whole numbers with separators: 12,840 */
export function formatInteger(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "";
  return Math.round(value).toLocaleString(LOCALE);
}

/** Compact axis ticks: 12,000 -> "12K" */
export function formatCompact(value: number): string {
  if (Math.abs(value) >= 10_000) {
    return `${formatNumber(value / 1000, value % 1000 === 0 ? 0 : 1)}K`;
  }
  return formatInteger(value);
}

/** Signed with a real minus sign, which screen readers read as "minus": "−0.8", "+0.3", "0.0". */
export function formatSigned(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "";
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return formatNumber(0, digits);
  const text = formatNumber(Math.abs(rounded), digits);
  return rounded < 0 ? `−${text}` : `+${text}`;
}

const listFormat = new Intl.ListFormat(LOCALE, { style: "long", type: "conjunction" });

/** Joins items as "a, b, and c" using the browser's own list wording. */
export function joinList(items: string[]): string {
  return listFormat.format(items);
}
