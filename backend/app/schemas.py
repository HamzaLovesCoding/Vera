"""Request and response bodies (Pydantic v2). These generate the OpenAPI docs at /docs."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field, StringConstraints, model_validator

from app import e2e
from ml_client import AudioResult, ContextResult, Insights, JournalExtraction, VisionResult  # noqa: F401 (re-exported)

PublicKey = Annotated[str, AfterValidator(e2e.check_public_key)]
KdfSalt = Annotated[str, AfterValidator(e2e.check_kdf_salt)]
AuthKey = Annotated[str, AfterValidator(e2e.check_auth_key)]
SealedKey = Annotated[str, AfterValidator(e2e.check_sealed_key)]
EncryptedPrivateKey = Annotated[str, AfterValidator(e2e.check_encrypted_private_key)]
TextCiphertext = Annotated[str, AfterValidator(e2e.check_text_ciphertext)]
Distress = Annotated[int, Field(ge=1, le=5)]
Confidence = Annotated[float, Field(ge=0, le=1)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Trigger = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]

Role = Literal["patient", "clinician"]
SourceLabel = Literal["tv", "phone_speaker", "next_room", "person_nearby", "radio_music", "unknown"]
Threat = Literal["none", "unclear", "possible"]
EntryType = Literal["voice", "vision", "misreading", "other"]
VoiceLocation = Literal["outside", "inside", "unsure"]
CheckInSource = Literal["badge", "simulator", "app"]


class StrictIn(BaseModel):
    """Request bodies reject unknown fields, so typos fail loudly instead of being ignored."""
    model_config = ConfigDict(extra="forbid")


# ---- auth ----------------------------------------------------------------------------------

class AuthParams(BaseModel):
    kdf_salt: str
    opslimit: int
    memlimit: int
    alg: Literal["argon2id13"] = "argon2id13"


class RegisterIn(StrictIn):
    email: EmailStr
    password_auth_key: AuthKey
    role: Role
    display_name: ShortText
    kdf_salt: KdfSalt
    public_key: PublicKey
    encrypted_private_key: EncryptedPrivateKey


class LoginIn(StrictIn):
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=320)]
    password_auth_key: AuthKey


class SettingsOut(BaseModel):
    analysis_enabled: bool
    save_context_transcripts: bool
    earbud_audio: bool
    haptics: bool
    health_sharing_enabled: bool
    current_key_version: int


class SettingsPatch(StrictIn):
    analysis_enabled: bool | None = None
    save_context_transcripts: bool | None = None
    earbud_audio: bool | None = None
    haptics: bool | None = None
    health_sharing_enabled: bool | None = None


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    role: Role
    display_name: str
    is_synthetic: bool
    public_key: str
    created_at: datetime
    settings: SettingsOut | None = None


class TokenOut(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int = Field(description="Seconds until the token expires")
    user: UserOut


class LoginOut(TokenOut):
    kdf_salt: str
    public_key: str
    encrypted_private_key: str


# ---- journal keys --------------------------------------------------------------------------

class JournalGrantOut(BaseModel):
    key_version: int
    sealed_key: str
    patient_id: uuid.UUID


class GrantIn(StrictIn):
    recipient_user_id: uuid.UUID
    sealed_key: SealedKey


class NewJournalKeyIn(StrictIn):
    key_version: Annotated[int, Field(ge=1)]
    grants: Annotated[list[GrantIn], Field(min_length=1, max_length=50)]


class NewJournalKeyOut(BaseModel):
    key_version: int
    current_key_version: int
    recipient_user_ids: list[uuid.UUID]


class RecipientOut(BaseModel):
    user_id: uuid.UUID
    display_name: str
    role: Role
    public_key: str
    fingerprint: str


# ---- check-ins -----------------------------------------------------------------------------

class AnalyzeOut(BaseModel):
    audio: AudioResult
    context: ContextResult | None
    vision: VisionResult | None


class CheckInIn(StrictIn):
    started_at: datetime
    source: CheckInSource
    distress_before: Distress | None = None
    distress_after: Distress | None = None
    speech_detected: bool
    source_label: SourceLabel | None = None
    own_voice: bool | None = None
    threat: Threat | None = None
    directed_at_user: bool | None = None
    audio_confidence: Confidence
    vision_confidence: Confidence | None = None
    vision_models_agree: bool | None = None
    grounding_completed: bool = False
    transcript_ciphertext: TextCiphertext | None = None
    key_version: Annotated[int, Field(ge=1)] | None = None

    @model_validator(mode="after")
    def _transcript_needs_key_version(self):
        if self.transcript_ciphertext is not None and self.key_version is None:
            raise ValueError("key_version is required when transcript_ciphertext is sent")
        return self


class CheckInPatch(StrictIn):
    distress_before: Distress | None = None
    distress_after: Distress | None = None
    grounding_completed: bool | None = None


class CheckInOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    created_at: datetime
    started_at: datetime
    source: CheckInSource
    distress_before: int | None
    distress_after: int | None
    speech_detected: bool
    source_label: SourceLabel | None
    own_voice: bool | None
    threat: Threat | None
    directed_at_user: bool | None
    audio_confidence: float
    vision_confidence: float | None
    vision_models_agree: bool | None
    grounding_completed: bool
    transcript_ciphertext: str | None
    key_version: int | None


# ---- reflections ---------------------------------------------------------------------------

class TranscribeOut(BaseModel):
    text: str


class ExtractIn(StrictIn):
    text: Annotated[str, StringConstraints(min_length=1, max_length=20000)]
    mock_scenario: str | None = Field(default=None, description="Demo only (USE_MOCK_ML=true). See docs/ML_CONTRACT.md.")


class ReflectionIn(StrictIn):
    recorded_at: datetime
    text_ciphertext: TextCiphertext
    key_version: Annotated[int, Field(ge=1)]
    type: EntryType
    theme: ShortText
    distress_before: Distress | None = None
    distress_after: Distress | None = None
    extracted_distress: Distress | None = None
    triggers: Annotated[list[Trigger], Field(max_length=20)] = []
    voice_location: VoiceLocation | None = None
    risk_flag: bool = False


class ReflectionPatch(StrictIn):
    recorded_at: datetime | None = None
    text_ciphertext: TextCiphertext | None = None
    key_version: Annotated[int, Field(ge=1)] | None = None
    type: EntryType | None = None
    theme: ShortText | None = None
    distress_before: Distress | None = None
    distress_after: Distress | None = None
    extracted_distress: Distress | None = None
    triggers: Annotated[list[Trigger], Field(max_length=20)] | None = None
    voice_location: VoiceLocation | None = None
    risk_flag: bool | None = None

    @model_validator(mode="after")
    def _ciphertext_and_version_together(self):
        sent = self.model_fields_set
        if ("text_ciphertext" in sent) != ("key_version" in sent):
            raise ValueError("send text_ciphertext and key_version together")
        if "text_ciphertext" in sent and self.text_ciphertext is None:
            raise ValueError("text_ciphertext can't be null")
        for required in ("recorded_at", "type", "theme", "triggers", "risk_flag"):
            if required in sent and getattr(self, required) is None:
                raise ValueError(f"{required} can't be null")
        return self


class ReflectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    recorded_at: datetime
    created_at: datetime
    edited_at: datetime | None
    text_ciphertext: str
    key_version: int
    type: EntryType
    theme: str
    distress_before: int | None
    distress_after: int | None
    extracted_distress: int | None
    triggers: list[str]
    voice_location: VoiceLocation | None
    risk_flag: bool


class JournalItem(BaseModel):
    kind: Literal["checkin", "reflection"]
    at: datetime
    item: CheckInOut | ReflectionOut


# ---- safety --------------------------------------------------------------------------------

PhoneE164 = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^\+[1-9][0-9]{7,14}$")]


class TrustedContactIO(StrictIn):
    name: ShortText
    phone_e164: PhoneE164
    preset_message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class TextContactIn(StrictIn):
    lat: Annotated[float, Field(ge=-90, le=90)] | None = None
    lon: Annotated[float, Field(ge=-180, le=180)] | None = None
    accuracy_m: Annotated[float, Field(ge=0, le=100000)] | None = None


class TextContactOut(BaseModel):
    mode: Literal["sent", "dry_run", "not_configured"]
    message_preview: str
    to_masked: str


# ---- sharing -------------------------------------------------------------------------------

class InviteOut(BaseModel):
    code: str = Field(description="Shown as ABCD-EFGH; accepted with or without the dash, any case")
    expires_at: datetime


class ClinicianInfo(BaseModel):
    user_id: uuid.UUID
    display_name: str
    email: str
    public_key: str
    fingerprint: str
    is_synthetic: bool


class PatientAccessRequestOut(BaseModel):
    id: uuid.UUID
    clinician: ClinicianInfo
    requested_at: datetime


class ApproveGrantIn(StrictIn):
    key_version: Annotated[int, Field(ge=1)]
    sealed_key: SealedKey


class ApproveIn(StrictIn):
    grants: Annotated[list[ApproveGrantIn], Field(max_length=500)] = []


class ActiveLinkOut(BaseModel):
    id: uuid.UUID
    status: Literal["active"] = "active"
    clinician: ClinicianInfo
    approved_at: datetime


class AuditEntryOut(BaseModel):
    at: datetime
    clinician_display_name: str
    action: str
    resource: str


# ---- clinician -----------------------------------------------------------------------------

class AccessRequestIn(StrictIn):
    code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=20)]


class AccessRequestCreated(BaseModel):
    id: uuid.UUID
    status: Literal["pending"] = "pending"


class PatientBrief(BaseModel):
    patient_id: uuid.UUID
    display_name: str
    is_synthetic: bool


class ClinicianRequestOut(BaseModel):
    id: uuid.UUID
    status: Literal["pending", "active", "denied", "revoked"]
    requested_at: datetime
    approved_at: datetime | None
    denied_at: datetime | None
    revoked_at: datetime | None
    patient: PatientBrief


class ClinicianPatientOut(BaseModel):
    patient_id: uuid.UUID
    display_name: str
    is_synthetic: bool
    linked_since: datetime


class SummaryPatient(BaseModel):
    patient_id: uuid.UUID
    display_name: str
    is_synthetic: bool
    linked_since: datetime
    analysis_enabled: bool
    health_sharing_enabled: bool


class EpisodesDay(BaseModel):
    date: date
    checkins: int
    reflections: int


class DistressPair(BaseModel):
    date: date
    before: int
    after: int


class DistressSummary(BaseModel):
    avg_before: float | None
    avg_after: float | None
    pairs: list[DistressPair]


class TriggerCount(BaseModel):
    trigger: str
    count: int


class ThemeWeek(BaseModel):
    week_start: date
    theme: str
    count: int


class HealthDayOut(BaseModel):
    date: date
    sleep_minutes: int | None
    resting_hr: float | None
    hrv_ms: float | None
    steps: int | None


class SummaryOut(BaseModel):
    patient: SummaryPatient
    days: int
    timezone: str
    episodes_by_day: list[EpisodesDay]
    distress: DistressSummary
    top_triggers: list[TriggerCount]
    themes_by_week: list[ThemeWeek]
    health_by_day: list[HealthDayOut]


class KeyGrantOut(BaseModel):
    key_version: int
    sealed_key: str


class InsightsDisabled(BaseModel):
    disabled: Literal[True] = True


# ---- health --------------------------------------------------------------------------------

class HealthDayIn(StrictIn):
    date: date
    sleep_minutes: Annotated[int, Field(ge=0, le=1440)] | None = None
    resting_hr: Annotated[float, Field(ge=20, le=250)] | None = None
    hrv_ms: Annotated[float, Field(ge=0, le=500)] | None = None
    steps: Annotated[int, Field(ge=0, le=300000)] | None = None


class HealthUpsertIn(StrictIn):
    days: Annotated[list[HealthDayIn], Field(min_length=1, max_length=400)]


class HealthUpsertOut(BaseModel):
    upserted: int
