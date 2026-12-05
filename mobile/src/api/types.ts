// Mirrors backend/app/schemas.py and backend/ml_client.py.
import type { E2EBlob, KeyBackup } from '../crypto/e2e';

export type User = {
  id: string;
  email: string;
  role: 'patient' | 'clinician';
  display_name: string;
  is_synthetic: boolean;
  analysis_enabled: boolean;
  health_sharing_enabled: boolean;
  journal_key_version: number;
  public_key: string | null;
};

export type AuthOut = { token: string; user: User; keys: KeyBackup };

export type AudioResult = {
  speech_detected: boolean;
  transcript: string;
  source_label: string;
  own_voice: boolean;
  confidence: number;
};
export type ContextResult = {
  neutral_reading: string;
  directed_at_user: 'yes' | 'no' | 'unclear';
  threat: 'none' | 'unclear' | 'possible';
  confidence: number;
};
export type VisionResult = {
  description: string;
  objects: { label: string; confidence: number }[];
  confidence: number;
  models_agree: boolean;
};
export type AnalyzeOut = {
  audio: AudioResult | null;
  context: ContextResult | null;
  vision: VisionResult | null;
  unavailable: ('audio' | 'context' | 'vision')[];
};

export type JournalType = 'voice' | 'vision' | 'misreading' | 'other';
export type Extraction = {
  type: JournalType;
  theme: string;
  distress: number;
  triggers: string[];
  risk_flag: boolean;
};
export type EntryFields = Extraction & {
  perceived_location?: 'outside' | 'inside' | 'unsure' | null;
  extracted_by: 'ml' | 'user' | 'ml_edited';
};
export type Entry = {
  id: string;
  occurred_at: string;
  created_at: string;
  updated_at: string;
  fields: EntryFields;
  text: E2EBlob;
  /** The latest check-in in the 2 hours before this entry, if any. */
  latest_checkin?: CheckIn | null;
  is_synthetic: boolean;
};

export type CheckIn = {
  id: string;
  created_at: string;
  distress_before: number | null;
  distress_after: number | null;
  speech_detected: boolean | null;
  source_label: string | null;
  own_voice: boolean | null;
  threat: string | null;
  vision_confident: boolean | null;
  grounding_completed: boolean;
  transcript: E2EBlob | null;
  is_synthetic: boolean;
};

export type Grant = {
  id: string;
  status: 'pending' | 'active' | 'revoked' | 'denied';
  created_at: string;
  approved_at: string | null;
  ended_at: string | null;
  clinician_id: string;
  clinician_name: string;
  clinician_email: string;
  clinician_public_key: string | null;
};

export type AuditEvent = { id: string; clinician_name: string; action: string; resource: string; at: string };
export type AlertContact = { name: string; phone: string };
/** The 1-3 people a double tap texts, what they get, and whether location is added. */
export type SafetyContacts = { contacts: AlertContact[]; message: string; include_location: boolean };
export type AlertOut = {
  sent: boolean;
  via: 'twilio' | 'none';
  reason?: string | null;
  sent_to: number;
  unsent: string[];
};
export type HealthDay = {
  day: string;
  sleep_hours?: number | null;
  resting_hr?: number | null;
  hrv_ms?: number | null;
  steps?: number | null;
};
