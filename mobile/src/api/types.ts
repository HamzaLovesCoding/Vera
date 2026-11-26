/** Request/response shapes from docs/ARCHITECTURE.md ("API"). */

export type Role = 'patient' | 'clinician';

export type PatientSettings = {
  analysis_enabled: boolean;
  save_context_transcripts: boolean;
  earbud_audio: boolean;
  haptics: boolean;
  health_sharing_enabled: boolean;
  current_key_version: number;
};

export type User = {
  id: string;
  email: string;
  role: Role;
  display_name: string;
  is_synthetic: boolean;
  public_key?: string;
  created_at?: string;
  settings?: PatientSettings | null;
};

export type AuthParams = { kdf_salt: string; opslimit: number; memlimit: number; alg: string };

export type RegisterBody = {
  email: string;
  password_auth_key: string;
  role: Role;
  display_name: string;
  kdf_salt: string;
  public_key: string;
  encrypted_private_key: string;
};

export type AuthResponse = { access_token: string; token_type: string; expires_in?: number; user: User };

export type LoginResponse = AuthResponse & {
  kdf_salt: string;
  public_key: string;
  encrypted_private_key: string;
};

export type KeyGrant = { key_version: number; sealed_key: string; patient_id?: string };
export type Recipient = {
  user_id: string;
  display_name: string;
  role: Role;
  public_key: string;
  fingerprint?: string;
};

export type SourceLabel = 'tv' | 'phone_speaker' | 'next_room' | 'person_nearby' | 'radio_music' | 'unknown';
export type Threat = 'none' | 'unclear' | 'possible';

export type AudioResult = {
  speech_detected: boolean;
  transcript: string | null;
  source_label: SourceLabel | null;
  own_voice: boolean | null;
  confidence: number;
};

export type ContextResult = {
  neutral_reading: string;
  directed_at_user: boolean | null;
  threat: Threat;
  confidence: number;
};

export type VisionResult = {
  description: string;
  objects: string[];
  confidence: number;
  models_agree: boolean;
};

export type AnalyzeResponse = {
  audio: AudioResult;
  context: ContextResult | null;
  vision: VisionResult | null;
};

export type CheckInSource = 'badge' | 'simulator' | 'app';

export type CheckInBody = {
  started_at: string;
  source: CheckInSource;
  distress_before: number | null;
  distress_after: number | null;
  speech_detected: boolean;
  source_label: SourceLabel | null;
  own_voice: boolean | null;
  threat: Threat | null;
  directed_at_user: boolean | null;
  audio_confidence: number;
  vision_confidence: number | null;
  vision_models_agree: boolean | null;
  grounding_completed: boolean;
  transcript_ciphertext: string | null;
  key_version: number | null;
};

export type CheckIn = CheckInBody & { id: string; created_at: string };

export type ReflectionType = 'voice' | 'vision' | 'misreading' | 'other';
export type VoiceLocation = 'outside' | 'inside' | 'unsure';

export type JournalExtraction = {
  type: ReflectionType;
  theme: string;
  distress: number;
  triggers: string[];
  risk_flag: boolean;
};

export type ReflectionBody = {
  recorded_at: string;
  text_ciphertext: string;
  key_version: number;
  type: ReflectionType;
  theme: string;
  distress_before: number | null;
  distress_after: number | null;
  extracted_distress: number | null;
  triggers: string[];
  voice_location: VoiceLocation | null;
  risk_flag: boolean;
};

export type Reflection = ReflectionBody & { id: string; created_at: string; edited_at: string | null };

export type JournalItem =
  | { kind: 'checkin'; at: string; item: CheckIn }
  | { kind: 'reflection'; at: string; item: Reflection };

export type TrustedContact = { name: string; phone_e164: string; preset_message: string };

export type TextContactResponse = {
  mode: 'sent' | 'dry_run' | 'not_configured';
  message_preview: string;
  to_masked: string;
};

export type Invite = { code: string; expires_at: string };

export type ClinicianInfo = {
  user_id: string;
  display_name: string;
  email: string;
  public_key: string;
  fingerprint: string;
  is_synthetic?: boolean;
};

export type AccessRequest = { id: string; clinician: ClinicianInfo; requested_at: string };
export type ActiveClinician = { id?: string; status?: 'active'; clinician: ClinicianInfo; approved_at: string };
export type AuditEntry = { at: string; clinician_display_name: string; action: string; resource: string };

export type HealthDay = {
  date: string;
  sleep_minutes: number | null;
  resting_hr: number | null;
  hrv_ms: number | null;
  steps: number | null;
};

export type Insights =
  | { disabled: true }
  | { baseline_flags: string[]; top_triggers: string[]; distress_change: number | null; generated_at: string };

export type DateRange = { from?: string; to?: string; tz?: string };

/** GET /ml/scenarios (backend extension, demo only). */
export type MlScenarios = {
  ml_mode?: string;
  low_confidence_threshold?: number;
  risk_demo_phrase?: string;
  scenarios: {
    checkin?: Record<string, string>;
    reflection?: Record<string, string>;
    insights?: Record<string, string>;
    global?: Record<string, string>;
  };
};
