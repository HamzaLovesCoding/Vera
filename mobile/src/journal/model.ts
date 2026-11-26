/** Journal helpers: filtering, the before/after chart data, and a small in-memory cache. */
import type { CheckIn, JournalItem, Reflection, ReflectionType } from '../api/types';
import { formatDate } from '../util/format';

export type KindFilter = 'all' | 'checkin' | 'reflection';
export type TypeFilter = 'all' | ReflectionType;

export function filterJournal(items: JournalItem[], kind: KindFilter, type: TypeFilter): JournalItem[] {
  return items.filter((entry) => {
    if (kind !== 'all' && entry.kind !== kind) return false;
    if (type !== 'all') return entry.kind === 'reflection' && entry.item.type === type;
    return true;
  });
}

/** Check-ins that have both ratings, oldest first, at most `max` of the newest. */
export function distressPairs(items: JournalItem[], max = 12): { label: string; before: number; after: number }[] {
  const pairs = items
    .filter((e): e is { kind: 'checkin'; at: string; item: CheckIn } => e.kind === 'checkin')
    .filter((e) => e.item.distress_before !== null && e.item.distress_after !== null)
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
    .map((e) => ({ label: formatDate(e.at), before: e.item.distress_before as number, after: e.item.distress_after as number }));
  return pairs.slice(-max);
}

// The edit screen reads the reflection the journal list already loaded (there is no GET by id).
const cache = new Map<string, Reflection>();

export function rememberReflections(items: JournalItem[]): void {
  for (const e of items) if (e.kind === 'reflection') cache.set(e.item.id, e.item);
}

export function cachedReflection(id: string): Reflection | null {
  return cache.get(id) ?? null;
}

export function forgetReflection(id: string): void {
  cache.delete(id);
}

export function clearJournalCache(): void {
  cache.clear();
}
