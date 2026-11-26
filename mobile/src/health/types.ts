import type { HealthDay } from '../api/types';

/** Why Apple Health can or cannot be used on this phone. */
export type HealthAvailability = 'available' | 'web' | 'android' | 'device';

/** The small interface the Health screen uses; see healthkit.ios.ts and healthkit.ts. */
export interface HealthSource {
  availability(): HealthAvailability;
  /** Shows Apple's permission sheet. Resolves when the sheet closes (Apple never says what was allowed). */
  requestAccess(): Promise<void>;
  /** Daily summaries for the last `days` days, oldest first. Days with no numbers are left out. */
  readDays(days: number, now?: Date): Promise<HealthDay[]>;
}

/** How many days the first sync and each later sync cover. */
export const HEALTH_SYNC_DAYS = 30;
