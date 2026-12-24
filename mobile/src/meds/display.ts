import { S } from '../copy/strings';
import { timeLabel } from '../ui/dates';
import { atMinutes } from './schedule';

/** Weeks start on Monday, as in the journal. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** 0 = Sunday. January 4, 2026 was one. */
export const weekday = (d: number, style: 'long' | 'short' | 'narrow') =>
  new Date(2026, 0, 4 + d).toLocaleDateString(undefined, { weekday: style });

export const minutesLabel = (m: number) => timeLabel(atMinutes(m));
export const daysLabel = (days: number[]) =>
  days.length === 7 ? S.meds.everyDay : WEEK.filter((d) => days.includes(d)).map((d) => weekday(d, 'short')).join(', ');
