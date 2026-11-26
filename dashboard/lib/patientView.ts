// State for one open patient view. Kept as a pure reducer so the revocation rule is testable:
// once the patient has stopped sharing, the view holds NO patient data, and data from a
// request that was still in flight can't bring it back.

import { localDayKey, zonedDayKey } from "./format";
import type { DecryptedReflection } from "./journal";
import type { AccessRequest, InsightsResponse, Summary } from "./types";

export interface PatientViewData {
  summary: Summary | null;
  summaryError: boolean;
  insights: InsightsResponse | null;
  insightsError: boolean;
  reflections: DecryptedReflection[] | null;
  reflectionsError: boolean;
  keyVersions: number[];
  keysFailed: number[];
  keysError: boolean;
}

export type PatientViewState =
  | { status: "loading"; previous: PatientViewData | null }
  | { status: "ready"; data: PatientViewData; loadedAt: number }
  | { status: "revoked" }
  | { status: "gone" }
  | { status: "error"; reason: "network" | "generic" };

export type PatientViewAction =
  | { type: "load-start" }
  | { type: "load-done"; data: PatientViewData; loadedAt: number }
  | { type: "revoked" }
  | { type: "gone" }
  | { type: "error"; reason: "network" | "generic" };

export const initialPatientViewState: PatientViewState = { status: "loading", previous: null };

export function patientViewReducer(state: PatientViewState, action: PatientViewAction): PatientViewState {
  // Revocation is final for this view: nothing can repopulate it.
  if (state.status === "revoked") return state;
  switch (action.type) {
    case "revoked":
      return { status: "revoked" };
    case "gone":
      return { status: "gone" };
    case "load-start":
      // Keep showing the previous numbers (dimmed) while refreshing, instead of flashing.
      return {
        status: "loading",
        previous: state.status === "ready" ? state.data : state.status === "loading" ? state.previous : null,
      };
    case "load-done":
      if (state.status === "gone") return state;
      return { status: "ready", data: action.data, loadedAt: action.loadedAt };
    case "error":
      return { status: "error", reason: action.reason };
    default:
      return state;
  }
}

/** True if the state holds any patient data at all (used by tests and the revoked screen). */
export function holdsPatientData(state: PatientViewState): boolean {
  return (state.status === "ready" && state.data !== null) || (state.status === "loading" && state.previous !== null);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * First day (YYYY-MM-DD) of the window on screen. The summary's own days are used when there
 * are some, so reflections cover exactly the same days, counted in the backend's time zone.
 * Without a summary, it falls back to this browser's calendar.
 */
export function windowStart(summary: Summary | null, days: number, now: Date = new Date()): string {
  const first = (summary?.episodes_by_day ?? []).map((d) => d.date.slice(0, 10)).sort()[0];
  return first ?? localDayKey(new Date(now.getTime() - (Math.max(days, 1) - 1) * DAY_MS));
}

/**
 * Keeps the reflections recorded on or after `fromDay`, counting days in `timeZone` (the
 * zone the summary used). The backend already filters with ?from=; this keeps the list
 * matching the charts even if a backend ignores that parameter.
 */
export function onOrAfterDay<T extends { recorded_at: string }>(items: T[], fromDay: string, timeZone?: string): T[] {
  return items.filter((item) => {
    const day = zonedDayKey(item.recorded_at, timeZone);
    return day === null || day >= fromDay;
  });
}

/**
 * True when the clinician's access requests show no active link for this patient, which
 * means the patient stopped sharing (or deleted their account).
 */
export function noActiveLink(requests: AccessRequest[] | null | undefined, patientId: string): boolean {
  if (!Array.isArray(requests)) return false;
  // If the backend left out patient ids we can't tell, so don't guess.
  const hasIds = requests.some((r) => typeof r.patient?.patient_id === "string");
  if (requests.length > 0 && !hasIds) return false;
  return !requests.some((r) => r.status === "active" && r.patient?.patient_id === patientId);
}
