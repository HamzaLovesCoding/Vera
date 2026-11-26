// Shapes of the backend's JSON, taken from docs/ARCHITECTURE.md (the shared contract).

export type Role = "patient" | "clinician";

export interface User {
  id: string;
  email: string;
  display_name: string;
  role: Role;
  is_synthetic: boolean;
}

export interface AuthParams {
  kdf_salt: string;
  opslimit: number;
  memlimit: number;
  alg: string;
}

export interface RegisterBody {
  email: string;
  password_auth_key: string;
  role: Role;
  display_name: string;
  kdf_salt: string;
  public_key: string;
  encrypted_private_key: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  /** Seconds until the token expires (sent by the backend, not fixed by the contract). */
  expires_in?: number;
  user: User;
}

export interface LoginResponse extends TokenResponse {
  kdf_salt: string;
  public_key: string;
  encrypted_private_key: string;
}

/**
 * The contract only says "the clinician's requests with status". The field names below are
 * the ones the backend sends; everything is optional so a missing field never breaks the page.
 */
export type AccessStatus = "pending" | "active" | "denied" | "revoked" | string;

export interface AccessRequest {
  id: string;
  status: AccessStatus;
  requested_at?: string | null;
  approved_at?: string | null;
  denied_at?: string | null;
  revoked_at?: string | null;
  patient?: { patient_id?: string; display_name?: string | null; is_synthetic?: boolean } | null;
}

export interface PatientLink {
  patient_id: string;
  display_name: string;
  is_synthetic: boolean;
  linked_since: string;
}

export interface EpisodesDay {
  date: string;
  checkins: number;
  reflections: number;
}

export interface DistressPair {
  date: string;
  before: number;
  after: number;
}

export interface Summary {
  patient: {
    patient_id?: string;
    display_name?: string;
    is_synthetic?: boolean;
    linked_since?: string;
    analysis_enabled?: boolean;
    health_sharing_enabled?: boolean;
  };
  /** Extras the backend sends beyond the contract: the range and the time zone days follow. */
  days?: number;
  timezone?: string;
  episodes_by_day: EpisodesDay[];
  distress: {
    avg_before: number | null;
    avg_after: number | null;
    pairs: DistressPair[];
  };
  top_triggers: { trigger: string; count: number }[];
  themes_by_week: { week_start: string; theme: string; count: number }[];
  health_by_day: HealthDay[];
}

export interface HealthDay {
  date: string;
  sleep_minutes: number | null;
  resting_hr: number | null;
  hrv_ms: number | null;
  steps: number | null;
}

export interface Insights {
  baseline_flags: string[];
  top_triggers: string[];
  /** Average (after - before) across check-ins; negative means distress went down. */
  distress_change: number | null;
  generated_at: string | null;
}

export type InsightsResponse = Insights | { disabled: true };

export type ReflectionType = "voice" | "vision" | "misreading" | "other";

export interface Reflection {
  id: string;
  patient_id?: string;
  recorded_at: string;
  text_ciphertext: string | null;
  key_version: number | null;
  type: ReflectionType | string | null;
  theme: string | null;
  distress_before: number | null;
  distress_after: number | null;
  extracted_distress: number | null;
  triggers: string[] | null;
  voice_location: "outside" | "inside" | "unsure" | null;
  risk_flag: boolean | null;
  edited_at?: string | null;
  created_at?: string | null;
}

export interface KeyGrant {
  key_version: number;
  sealed_key: string;
}
