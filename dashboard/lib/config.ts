// Settings for the dashboard. NEXT_PUBLIC_* values are fixed when `npm run build` runs.

/** Base URL of the Vera backend, without a trailing slash. */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");

/** Every backend route lives under this prefix (see docs/ARCHITECTURE.md). */
export const API_PREFIX = "/api/v1";

/** Sign out automatically after this long without keyboard, mouse or touch activity. */
export const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * While a patient view is open and visible, re-check every so often that the patient
 * still shares with this clinician. The check reads the clinician's own access requests,
 * which hold no patient data and add nothing to the patient's audit log.
 */
export const ACCESS_RECHECK_MS = 30 * 1000;

/** Date ranges the clinician can pick for a patient view (days). */
export const RANGE_OPTIONS = [30, 60, 90] as const;
export const DEFAULT_RANGE_DAYS = 60;

/** Below this sleep length (minutes), a day counts as "short sleep" in the descriptive comparison. */
export const SHORT_SLEEP_MINUTES = 6 * 60;

/** How many reflections to show before "Show more". */
export const REFLECTIONS_PAGE_SIZE = 15;

/** Theme small multiples: how many themes get their own chart. */
export const MAX_THEME_CHARTS = 6;
