import type { E2EBlob } from "./e2e";

export type PatientRow = { id: string; name: string; is_synthetic: boolean; approved_at: string; last_entry_at: string | null };
export type Grant = {
  id: string;
  status: "pending" | "active" | "revoked" | "denied";
  created_at: string;
  patient_id: string;
  patient_name: string;
  is_synthetic: boolean;
};
export type SummaryEntry = {
  id: string;
  at: string;
  type: "voice" | "vision" | "misreading" | "other";
  theme: string;
  distress: number;
  triggers: string[];
  perceived_location: string | null;
};
export type SummaryCheckIn = {
  at: string;
  distress_before: number | null;
  distress_after: number | null;
  speech_detected: boolean | null;
  source_label: string | null;
};
export type HealthDay = { day: string; sleep_hours?: number | null; resting_hr?: number | null; hrv_ms?: number | null; steps?: number | null };
export type Summary = {
  patient: { id: string; name: string; is_synthetic: boolean; analysis_enabled: boolean; health_sharing_enabled: boolean };
  window_days: number;
  /** True when entry and check-in times are in the patient's own time zone. */
  time_zone_known?: boolean;
  checkins: SummaryCheckIn[];
  entries: SummaryEntry[];
  health: HealthDay[];
};
/** help_rate: mean of the patient's "Did that help?" answers (helped 1, a little 0.5, no 0). */
export type CopingStat = { strategy: string; suggested: number; rated: number; help_rate: number | null };
export type Insights = {
  baseline_flags: { title: string; detail: string }[];
  top_triggers: { trigger: string; count: number }[];
  distress_change: number | null;
  coping?: CopingStat[];
  generated_at: string;
};
export type Toolkit = { strategies: { id: string; approved: boolean }[] };
export type Reflection = { id: string; at: string; fields: SummaryEntry; text: E2EBlob };
