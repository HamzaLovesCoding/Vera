import type { CheckIn, JournalType } from '../api/types';
import { S } from '../copy/strings';
import type { IconName } from '../ui/components';

export const TYPE_ICON: Record<JournalType, IconName> = {
  voice: 'ear-outline',
  vision: 'eye-outline',
  misreading: 'chatbubbles-outline',
  other: 'leaf-outline',
};

/** Themes and triggers are stored in lower case so they can be counted. This is only for show. */
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What a saved check-in picked up. No sound result isn't the same as no speech, so it says which. */
export function heard(c: CheckIn): string {
  if (c.speech_detected == null) return S.journal.soundNone;
  if (!c.speech_detected) return S.journal.speechNone;
  const src = c.source_label ? S.sources[c.source_label] : undefined;
  return src && c.source_label !== 'unknown' && c.source_label !== 'none' ? S.journal.speechFrom(src) : S.journal.speechUnsure;
}

/** Which heading an item goes under: this week, last week, earlier this month, then by month. Weeks start on Monday. */
export function periodLabel(d: Date, now: Date): string {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const lastMonday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7);
  if (d >= monday) return S.journal.thisWeek;
  if (d >= lastMonday) return S.journal.lastWeek;
  const sameYear = d.getFullYear() === now.getFullYear();
  if (sameYear && d.getMonth() === now.getMonth()) return S.journal.earlierThisMonth;
  return d.toLocaleDateString(undefined, sameYear ? { month: 'long' } : { month: 'long', year: 'numeric' });
}
