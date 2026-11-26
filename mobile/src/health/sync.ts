/**
 * Reads Apple Health and uploads daily summaries. Used by the Health screen
 * ("Share the latest days") and by a quiet background sync when the app opens.
 */
import { ApiError, type Api } from '../api/client';
import type { HealthSource } from './types';

export type SyncResult = { kind: 'shared'; days: number } | { kind: 'nothing' } | { kind: 'sharingOff' };

/** Auto-sync at most this often while sharing is on. */
export const AUTO_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;

export async function syncHealth(api: Api, source: HealthSource, days: number): Promise<SyncResult> {
  const summaries = await source.readDays(days);
  if (summaries.length === 0) return { kind: 'nothing' };
  try {
    await api.health.upload(summaries);
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) return { kind: 'sharingOff' };
    throw err;
  }
  return { kind: 'shared', days: summaries.length };
}

export function autoSyncDue(lastSync: number | null, now: number = Date.now()): boolean {
  return lastSync === null || now - lastSync >= AUTO_SYNC_INTERVAL_MS || now < lastSync;
}
