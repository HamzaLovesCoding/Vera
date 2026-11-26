// Pure logic behind the patient view: the revoked state can't be undone, the access re-check
// reads link statuses correctly, and the chart helpers describe the data honestly.

import { describe, expect, it } from "vitest";
import { normalizeInviteCode } from "@/lib/invite";
import {
  holdsPatientData,
  initialPatientViewState,
  noActiveLink,
  onOrAfterDay,
  patientViewReducer,
  windowStart,
  type PatientViewData,
  type PatientViewState,
} from "@/lib/patientView";
import {
  distressAverages,
  fillEpisodeDays,
  healthRows,
  sleepEpisodeComparison,
  themeTrends,
} from "@/lib/summary";
import type { AccessRequest, EpisodesDay, Summary } from "@/lib/types";

const DATA: PatientViewData = {
  summary: null,
  summaryError: false,
  insights: { disabled: true },
  insightsError: false,
  reflections: [],
  reflectionsError: false,
  keyVersions: [1],
  keysFailed: [],
  keysError: false,
};

function run(actions: Parameters<typeof patientViewReducer>[1][]): PatientViewState {
  return actions.reduce(patientViewReducer, initialPatientViewState);
}

describe("patient view state", () => {
  it("drops all data when access ends, and stays that way", () => {
    const state = run([
      { type: "load-done", data: DATA, loadedAt: 1 },
      { type: "revoked" },
      // A request that was still in flight finishes after the revoke:
      { type: "load-done", data: DATA, loadedAt: 2 },
      { type: "load-start" },
    ]);
    expect(state).toEqual({ status: "revoked" });
    expect(holdsPatientData(state)).toBe(false);
  });

  it("keeps the previous numbers on screen while refreshing", () => {
    const state = run([{ type: "load-done", data: DATA, loadedAt: 1 }, { type: "load-start" }, { type: "load-start" }]);
    expect(state).toEqual({ status: "loading", previous: DATA });
  });

  it("ignores late data once the patient is gone", () => {
    const state = run([{ type: "gone" }, { type: "load-done", data: DATA, loadedAt: 1 }]);
    expect(state.status).toBe("gone");
    expect(holdsPatientData(state)).toBe(false);
  });
});

describe("access re-check", () => {
  const request = (patient_id: string | undefined, status: string): AccessRequest => ({
    id: `r-${patient_id}-${status}`,
    status,
    requested_at: "2026-11-01T10:00:00Z",
    patient: patient_id ? { patient_id, display_name: "Name", is_synthetic: true } : null,
  });

  it("finds the active link", () => {
    expect(noActiveLink([request("p1", "revoked"), request("p1", "active")], "p1")).toBe(false);
  });

  it("treats a revoked, denied or missing link as stopped sharing", () => {
    expect(noActiveLink([request("p1", "revoked")], "p1")).toBe(true);
    expect(noActiveLink([request("p2", "active")], "p1")).toBe(true);
    expect(noActiveLink([], "p1")).toBe(true);
  });

  it("doesn't guess when it can't tell", () => {
    expect(noActiveLink([request(undefined, "active")], "p1")).toBe(false);
    expect(noActiveLink(null, "p1")).toBe(false);
  });
});

describe("window start", () => {
  it("uses the first day the summary covers", () => {
    const summary = {
      episodes_by_day: [
        { date: "2026-10-02", checkins: 0, reflections: 0 },
        { date: "2026-10-01", checkins: 1, reflections: 0 },
      ],
    } as unknown as Summary;
    expect(windowStart(summary, 60)).toBe("2026-10-01");
  });

  it("falls back to this browser's calendar", () => {
    expect(windowStart(null, 3, new Date(2026, 10, 26, 9, 0))).toBe("2026-11-24");
  });
});

describe("reflections in the window", () => {
  const items = [
    { id: "a", recorded_at: "2026-10-01T06:30:00Z" }, // Sep 30, 11:30 PM in Los Angeles
    { id: "b", recorded_at: "2026-10-01T08:00:00Z" }, // Oct 1, 1:00 AM in Los Angeles
    { id: "c", recorded_at: "not a date" },
  ];

  it("counts days in the summary's time zone", () => {
    expect(onOrAfterDay(items, "2026-10-01", "America/Los_Angeles").map((i) => i.id)).toEqual(["b", "c"]);
    expect(onOrAfterDay(items, "2026-10-01", "UTC").map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
});

describe("invite codes", () => {
  it("accepts the shapes people type", () => {
    expect(normalizeInviteCode("abcd-efgh")).toBe("ABCD-EFGH");
    expect(normalizeInviteCode(" AB CD EF GH ")).toBe("ABCD-EFGH");
    expect(normalizeInviteCode("ABCDEFGH")).toBe("ABCD-EFGH");
  });

  it("rejects codes with the wrong length", () => {
    expect(normalizeInviteCode("ABCD-EFG")).toBeNull();
    expect(normalizeInviteCode("ABCD-EFGHJ")).toBeNull();
    expect(normalizeInviteCode("")).toBeNull();
  });
});

describe("summary helpers", () => {
  const day = (date: string, checkins: number, reflections = 0): EpisodesDay => ({ date, checkins, reflections });

  it("keeps the backend's window and fills gaps with zeros", () => {
    const filled = fillEpisodeDays([day("2026-11-20", 1), day("2026-11-23", 2)], 4, new Date("2026-11-30T12:00:00Z"));
    expect(filled.map((d) => d.date)).toEqual(["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"]);
    expect(filled.map((d) => d.checkins)).toEqual([1, 0, 0, 2]);
  });

  it("shows empty days ending today when there is no data", () => {
    const filled = fillEpisodeDays([], 3, new Date("2026-11-26T12:00:00Z"));
    expect(filled.map((d) => d.date)).toEqual(["2026-11-24", "2026-11-25", "2026-11-26"]);
  });

  it("uses the server's distress averages when it sends them", () => {
    const pairs = [{ date: "2026-11-01", before: 5, after: 1 }];
    expect(distressAverages(3.5, 2.25, pairs)).toEqual({ before: 3.5, after: 2.25, change: -1.25 });
    expect(distressAverages(null, null, pairs)).toEqual({ before: 5, after: 1, change: -4 });
  });

  it("compares sleep on exact minutes, not rounded hours", () => {
    const days = ["01", "02", "03", "04", "05", "06"].map((d, i) => day(`2026-11-${d}`, i < 3 ? 3 : 1));
    const health = days.map((d, i) => ({
      date: d.date,
      sleep_minutes: i < 3 ? 359 : 480,
      resting_hr: null,
      hrv_ms: null,
      steps: null,
    }));
    const result = sleepEpisodeComparison(healthRows(days, health), 360);
    expect(result).toEqual({ shortDays: 3, shortAverage: 3, otherDays: 3, otherAverage: 1 });
  });

  it("folds themes beyond the top ones into Other", () => {
    const rows = [
      { week_start: "2026-11-02", theme: "Work", count: 3 },
      { week_start: "2026-11-16", theme: "Family", count: 2 },
      { week_start: "2026-11-16", theme: "Sleep", count: 1 },
    ];
    const trends = themeTrends(rows, 2, "Other themes");
    expect(trends.weeks).toEqual(["2026-11-02", "2026-11-09", "2026-11-16"]);
    expect(trends.series.map((s) => [s.theme, s.counts])).toEqual([
      ["Work", [3, 0, 0]],
      ["Family", [0, 0, 2]],
    ]);
    expect(trends.other).toEqual({ theme: "Other themes", counts: [0, 0, 1], total: 1 });
  });
});
