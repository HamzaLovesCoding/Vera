"""Request and response bodies for the public API.

Binary crypto values (keys, nonces, ciphertext) are libsodium base64
"URLSAFE_NO_PADDING" strings, which is the libsodium default on both clients.
"""
from __future__ import annotations

import re
from datetime import date, datetime, timezone
from typing import Annotated, Dict, List, Literal, Optional


from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, field_validator

Role = Literal["patient", "clinician"]
B64 = Annotated[str, StringConstraints(min_length=1, max_length=400_000, pattern=r"^[A-Za-z0-9_-]+$")]
DistressInt = Annotated[int, Field(ge=1, le=5)]


def _utc(value: datetime) -> datetime:
    # SQLite drops offsets on write and returns naive timestamps on read.
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


UtcTime = Annotated[datetime, AfterValidator(_utc)]


class Orm(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- auth -----------------------------------------------------------------


class KeyBackup(BaseModel):
    """The user's X25519 private key, encrypted on-device with an Argon2id key from their password."""

    public_key: B64
    wrapped_private_key: B64
    wrap_nonce: B64
    wrap_salt: B64
    wrap_opslimit: int = Field(ge=1, le=10)
    wrap_memlimit: int = Field(ge=8 * 1024 * 1024, le=1024 * 1024 * 1024)


class RegisterIn(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(min_length=10, max_length=256)
    role: Role
    display_name: str = Field(min_length=1, max_length=120)
    keys: KeyBackup
    # Patients only: their new journal key, sealed to their own public key (version 1).
    self_envelope: Optional[str] = Field(default=None, max_length=1000, pattern=r"^[A-Za-z0-9_-]+$")

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        v = v.strip().lower()
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v):
            raise ValueError("Enter a valid email address")
        return v


class LoginIn(BaseModel):
    email: str
    password: str

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        return v.strip().lower()


class UserOut(Orm):
    id: str
    email: str
    role: Role
    display_name: str
    is_synthetic: bool
    analysis_enabled: bool
    health_sharing_enabled: bool
    journal_key_version: int
    public_key: Optional[str]


class AuthOut(BaseModel):
    token: str
    user: UserOut
    keys: KeyBackup


class SettingsIn(BaseModel):
    analysis_enabled: Optional[bool] = None
    health_sharing_enabled: Optional[bool] = None


# ---- e2e ------------------------------------------------------------------


class E2EBlob(BaseModel):
    ciphertext: B64
    nonce: B64
    key_version: int = Field(ge=1)


class EnvelopeOut(BaseModel):
    patient_id: str
    key_version: int
    sealed_key: str


class RotateEnvelope(BaseModel):
    recipient_id: str
    sealed_key: B64


class RotationItem(E2EBlob):
    id: str


class RotationSnapshot(BaseModel):
    entries: List[RotationItem]
    checkins: List[RotationItem]


class ReencryptedItem(BaseModel):
    previous_nonce: B64
    id: str
    ciphertext: B64
    nonce: B64


class RotateIn(BaseModel):
    new_version: int = Field(ge=2)
    envelopes: List[RotateEnvelope]
    entries: List[ReencryptedItem]
    checkins: List[ReencryptedItem]


# ---- check-ins ------------------------------------------------------------


class AnalyzeIn(BaseModel):
    # Standard base64. Either or both may be sent: the phone sends audio the moment
    # the button is pressed, then the photo once the user has taken it.
    audio_b64: Optional[str] = Field(default=None, max_length=6_000_000)
    audio_mime: str = Field(default="audio/mp4", max_length=64)
    image_b64: Optional[str] = Field(default=None, max_length=6_000_000)
    image_mime: str = Field(default="image/jpeg", max_length=64)


class CopingIn(BaseModel):
    """The strategy Vera suggested during this check-in and how it went. x is what /coping/suggest returned."""

    strategy: str = Field(max_length=32)
    x: List[float] = Field(max_length=32)
    propensity: Optional[float] = Field(default=None, ge=0, le=1)
    hour: Optional[int] = Field(default=None, ge=0, le=23)
    tried: bool = False
    rating: Optional[Literal["helped", "a_little", "no"]] = None


class CheckInIn(BaseModel):
    occurred_at: Optional[UtcTime] = None
    distress_before: Optional[DistressInt] = None
    distress_after: Optional[DistressInt] = None
    speech_detected: Optional[bool] = None
    source_label: Optional[str] = Field(default=None, max_length=32)
    own_voice: Optional[bool] = None
    threat: Optional[Literal["none", "unclear", "possible"]] = None
    vision_confident: Optional[bool] = None
    grounding_completed: bool = False
    breathing_completed: bool = False
    coping: Optional[CopingIn] = None
    transcript: Optional[E2EBlob] = None


class CheckInPatch(BaseModel):
    distress_after: Optional[DistressInt] = None
    grounding_completed: Optional[bool] = None


class CheckInOut(BaseModel):
    id: str
    created_at: UtcTime
    distress_before: Optional[int]
    distress_after: Optional[int]
    speech_detected: Optional[bool]
    source_label: Optional[str]
    own_voice: Optional[bool]
    threat: Optional[str]
    vision_confident: Optional[bool]
    grounding_completed: bool
    breathing_completed: bool = False
    coping_strategy: Optional[str] = None
    coping_rating: Optional[str] = None
    transcript: Optional[E2EBlob]
    is_synthetic: bool


# ---- journal --------------------------------------------------------------


class TranscribeIn(BaseModel):
    audio_b64: str = Field(max_length=12_000_000)
    audio_mime: str = Field(default="audio/mp4", max_length=64)


class ExtractIn(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)


class EntryFields(BaseModel):
    type: Literal["voice", "vision", "misreading", "other"]
    theme: str = Field(max_length=120)
    distress: int = Field(ge=1, le=5)
    triggers: List[str] = Field(default_factory=list, max_length=20)
    risk_flag: bool = False
    perceived_location: Optional[Literal["outside", "inside", "unsure"]] = None
    extracted_by: Literal["ml", "user", "ml_edited"] = "ml"


class EntryIn(BaseModel):
    occurred_at: Optional[UtcTime] = None
    fields: EntryFields
    text: E2EBlob


class EntryPatch(BaseModel):
    fields: Optional[EntryFields] = None
    text: Optional[E2EBlob] = None
    occurred_at: Optional[UtcTime] = None


class EntryOut(BaseModel):
    id: str
    occurred_at: UtcTime
    created_at: UtcTime
    updated_at: UtcTime
    fields: EntryFields
    text: E2EBlob
    # Result of the latest check-in before this entry, if there was one in the
    # preceding LINK_CHECKIN_WITHIN. Its transcript is left out.
    latest_checkin: Optional[CheckInOut] = None
    is_synthetic: bool


# ---- access ---------------------------------------------------------------


class InviteOut(BaseModel):
    code: str
    expires_at: UtcTime


class RequestAccessIn(BaseModel):
    code: str = Field(min_length=4, max_length=16)


class GrantOut(BaseModel):
    id: str
    status: str
    created_at: UtcTime
    approved_at: Optional[UtcTime]
    ended_at: Optional[UtcTime]
    patient_id: str
    patient_name: str
    clinician_id: str
    clinician_name: str
    clinician_email: str
    clinician_public_key: Optional[str]
    is_synthetic: bool


class ApproveIn(BaseModel):
    key_version: int = Field(ge=1)
    sealed_key: B64


class AuditOut(Orm):
    id: str
    clinician_name: str
    action: str
    resource: str
    at: UtcTime


# ---- safety ---------------------------------------------------------------


MAX_ALERT_CONTACTS = 3


class ContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(max_length=24)

    @field_validator("name")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Add their name")
        return v

    @field_validator("phone")
    @classmethod
    def _e164(cls, v: str) -> str:
        v = re.sub(r"[\s().-]", "", v)
        # Vera is US-only for now (988), so a bare 10-digit number is treated as +1.
        if re.fullmatch(r"[2-9]\d{9}", v):
            v = "+1" + v
        elif re.fullmatch(r"1[2-9]\d{9}", v):
            v = "+" + v
        if not re.fullmatch(r"\+[1-9]\d{6,14}", v):
            raise ValueError("Check this number. US numbers have 10 digits. Others start with + and the country code")
        return v


class SafetyContactsIn(BaseModel):
    """The people a double tap texts (1-3), the message they get, and whether location is added."""

    contacts: List[ContactIn] = Field(min_length=1, max_length=MAX_ALERT_CONTACTS)
    message: str = Field(min_length=1, max_length=300)
    include_location: bool = True
    # Off unless the person turned it on: their message and location then pass through this server.
    auto_send: bool = False

    @field_validator("contacts")
    @classmethod
    def _unique(cls, v: List[ContactIn]) -> List[ContactIn]:
        if len({c.phone for c in v}) != len(v):
            raise ValueError("Each contact needs a different number")
        return v


class AlertIn(BaseModel):
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    utc_offset_min: int = Field(default=0, ge=-840, le=840)


class AlertOut(BaseModel):
    # Numbers the server couldn't text. The phone offers to text these itself.
    unsent: List[str]
    practice: bool = False
    reason: Optional[Literal["off", "not_configured", "rate_limited", "send_failed"]] = None


# ---- health ---------------------------------------------------------------


class HealthDayIn(BaseModel):
    day: date
    sleep_hours: Optional[float] = Field(default=None, ge=0, le=24)
    resting_hr: Optional[float] = Field(default=None, ge=20, le=250)
    hrv_ms: Optional[float] = Field(default=None, ge=0, le=500)
    steps: Optional[int] = Field(default=None, ge=0, le=200_000)
    # The phone's time zone that day, so entries can be matched to health days by the patient's calendar, not UTC's.
    utc_offset_min: Optional[int] = Field(default=None, ge=-840, le=840)


class HealthUploadIn(BaseModel):
    days: List[HealthDayIn] = Field(max_length=400)

    @field_validator("days")
    @classmethod
    def unique_days(cls, days: List[HealthDayIn]) -> List[HealthDayIn]:
        if len({d.day for d in days}) != len(days):
            raise ValueError("Send only one set of metrics per day")
        return days


# ---- coping coach -----------------------------------------------------------


class CopingSuggestIn(BaseModel):
    """What the phone knows at the results step. The server adds last night's sleep (if shared)."""

    hour: int = Field(ge=0, le=23)
    people_nearby: Optional[bool] = None
    others_talking: Optional[bool] = None
    # Worked out on the phone from the check-in's sound level; the sound itself isn't needed for it.
    noisy: Optional[bool] = None


class CopingSuggestOut(BaseModel):
    strategy: Optional[str]
    x: List[float]
    propensity: Optional[float]
    breathing: Dict[str, int]


class ToolkitIn(BaseModel):
    approved: List[str] = Field(max_length=32)


# ---- voice ------------------------------------------------------------------


class VoiceEnrollIn(BaseModel):
    audio_b64: str = Field(max_length=6_000_000)
    audio_mime: str = Field(default="audio/wav", max_length=64)
