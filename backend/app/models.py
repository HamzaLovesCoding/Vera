"""Database tables.

Plaintext columns: ids, foreign keys, timestamps/dates, role, account flags, settings toggles,
key versions, public keys, password hashes, sharing status and audit action names.
`Encrypted(...)` columns: AES-256-GCM at rest (the server holds the key; see crypto_at_rest.py).
`*_ciphertext` / `encrypted_private_key` / `sealed_key`: produced by the CLIENT with libsodium.
The server stores them as opaque text and never decrypts them (end-to-end encryption).
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.crypto_at_rest import Encrypted
from app.db import Base


def _uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _now_col(**kw) -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), **kw)


def _user_fk(ondelete: str = "CASCADE", nullable: bool = False, index: bool = True):
    return mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete=ondelete), nullable=nullable, index=index
    )


class User(Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint("role IN ('patient','clinician')", name="ck_users_role"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    # Keyed hash (HMAC-SHA256) of the normalised email, used to find the account at login.
    email_lookup: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    email: Mapped[str] = mapped_column(Encrypted("users.email"), nullable=False)
    display_name: Mapped[str] = mapped_column(Encrypted("users.display_name"), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    # argon2id hash of the client's password_auth_key (the real password never reaches us).
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    kdf_salt: Mapped[str] = mapped_column(String(32), nullable=False)
    kdf_opslimit: Mapped[int] = mapped_column(Integer, nullable=False)
    kdf_memlimit: Mapped[int] = mapped_column(BigInteger, nullable=False)
    public_key: Mapped[str] = mapped_column(String(64), nullable=False)
    encrypted_private_key: Mapped[str] = mapped_column(Text, nullable=False)
    is_synthetic: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    created_at: Mapped[datetime] = _now_col()

    settings: Mapped[PatientSettings | None] = relationship(
        back_populates="user", uselist=False, cascade="all, delete-orphan", passive_deletes=True
    )


class PatientSettings(Base):
    __tablename__ = "patient_settings"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    analysis_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    save_context_transcripts: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    earbud_audio: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    haptics: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    health_sharing_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # 0 = the app hasn't uploaded journal key v1 yet. Versions start at 1.
    current_key_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = _now_col(onupdate=func.now())

    user: Mapped[User] = relationship(back_populates="settings")


class TrustedContact(Base):
    __tablename__ = "trusted_contacts"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    name: Mapped[str] = mapped_column(Encrypted("trusted_contacts.name"), nullable=False)
    phone_e164: Mapped[str] = mapped_column(Encrypted("trusted_contacts.phone_e164"), nullable=False)
    preset_message: Mapped[str] = mapped_column(Encrypted("trusted_contacts.preset_message"), nullable=False)
    updated_at: Mapped[datetime] = _now_col(onupdate=func.now())


class CheckIn(Base):
    __tablename__ = "checkins"
    __table_args__ = (Index("ix_checkins_patient_started", "patient_id", "started_at"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    patient_id: Mapped[uuid.UUID] = _user_fk()
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = _now_col()
    updated_at: Mapped[datetime] = _now_col(onupdate=func.now())

    source: Mapped[str] = mapped_column(Encrypted("checkins.source"), nullable=False)
    distress_before: Mapped[int | None] = mapped_column(Encrypted("checkins.distress_before"))
    distress_after: Mapped[int | None] = mapped_column(Encrypted("checkins.distress_after"))
    speech_detected: Mapped[bool] = mapped_column(Encrypted("checkins.speech_detected"), nullable=False)
    source_label: Mapped[str | None] = mapped_column(Encrypted("checkins.source_label"))
    own_voice: Mapped[bool | None] = mapped_column(Encrypted("checkins.own_voice"))
    threat: Mapped[str | None] = mapped_column(Encrypted("checkins.threat"))
    directed_at_user: Mapped[bool | None] = mapped_column(Encrypted("checkins.directed_at_user"))
    audio_confidence: Mapped[float] = mapped_column(Encrypted("checkins.audio_confidence"), nullable=False)
    vision_confidence: Mapped[float | None] = mapped_column(Encrypted("checkins.vision_confidence"))
    vision_models_agree: Mapped[bool | None] = mapped_column(Encrypted("checkins.vision_models_agree"))
    grounding_completed: Mapped[bool] = mapped_column(Encrypted("checkins.grounding_completed"), nullable=False)

    # End-to-end encrypted by the app (only when the patient turned on saving transcripts).
    transcript_ciphertext: Mapped[str | None] = mapped_column(Text)
    key_version: Mapped[int | None] = mapped_column(Integer)


class Reflection(Base):
    __tablename__ = "reflections"
    __table_args__ = (Index("ix_reflections_patient_recorded", "patient_id", "recorded_at"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    patient_id: Mapped[uuid.UUID] = _user_fk()
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = _now_col()
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # End-to-end encrypted by the app.
    text_ciphertext: Mapped[str] = mapped_column(Text, nullable=False)
    key_version: Mapped[int] = mapped_column(Integer, nullable=False)

    type: Mapped[str] = mapped_column(Encrypted("reflections.type"), nullable=False)
    theme: Mapped[str] = mapped_column(Encrypted("reflections.theme"), nullable=False)
    distress_before: Mapped[int | None] = mapped_column(Encrypted("reflections.distress_before"))
    distress_after: Mapped[int | None] = mapped_column(Encrypted("reflections.distress_after"))
    extracted_distress: Mapped[int | None] = mapped_column(Encrypted("reflections.extracted_distress"))
    triggers: Mapped[list[str]] = mapped_column(Encrypted("reflections.triggers"), nullable=False)
    voice_location: Mapped[str | None] = mapped_column(Encrypted("reflections.voice_location"))
    risk_flag: Mapped[bool] = mapped_column(Encrypted("reflections.risk_flag"), nullable=False)


class KeyGrant(Base):
    """A journal key (JK) version sealed (crypto_box_seal) to one reader's public key."""

    __tablename__ = "key_grants"
    __table_args__ = (
        UniqueConstraint("patient_id", "recipient_user_id", "key_version", name="uq_key_grants_patient_recipient_version"),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    patient_id: Mapped[uuid.UUID] = _user_fk()
    recipient_user_id: Mapped[uuid.UUID] = _user_fk()
    key_version: Mapped[int] = mapped_column(Integer, nullable=False)
    sealed_key: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = _now_col()


class Invite(Base):
    __tablename__ = "invites"

    id: Mapped[uuid.UUID] = _uuid_pk()
    patient_id: Mapped[uuid.UUID] = _user_fk()
    # Only a keyed hash of the code is stored, never the code itself.
    code_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    created_at: Mapped[datetime] = _now_col()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CareLink(Base):
    """An access request from a clinician to a patient, and (once approved) the active link."""

    __tablename__ = "care_links"
    __table_args__ = (
        CheckConstraint("status IN ('pending','active','denied','revoked')", name="ck_care_links_status"),
        Index(
            "uq_care_links_open_pair",
            "patient_id",
            "clinician_id",
            unique=True,
            postgresql_where=text("status IN ('pending','active')"),
        ),
    )

    id: Mapped[uuid.UUID] = _uuid_pk()
    patient_id: Mapped[uuid.UUID] = _user_fk()
    clinician_id: Mapped[uuid.UUID] = _user_fk()
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    requested_at: Mapped[datetime] = _now_col()
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    denied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AuditEntry(Base):
    """What a clinician looked at (and sharing events), visible to the patient."""

    __tablename__ = "audit_log"
    __table_args__ = (Index("ix_audit_log_patient_at", "patient_id", "at"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    patient_id: Mapped[uuid.UUID] = _user_fk()
    # SET NULL: if a clinician deletes their account, the patient keeps the record of past access.
    clinician_id: Mapped[uuid.UUID | None] = _user_fk(ondelete="SET NULL", nullable=True)
    clinician_display_name: Mapped[str] = mapped_column(Encrypted("audit_log.clinician_display_name"), nullable=False)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    resource: Mapped[str] = mapped_column(String(128), nullable=False)
    at: Mapped[datetime] = _now_col()


class HealthDay(Base):
    __tablename__ = "health_days"
    __table_args__ = (UniqueConstraint("patient_id", "day", name="uq_health_days_patient_day"),)

    id: Mapped[uuid.UUID] = _uuid_pk()
    patient_id: Mapped[uuid.UUID] = _user_fk()
    day: Mapped[date] = mapped_column(Date, nullable=False)
    sleep_minutes: Mapped[int | None] = mapped_column(Encrypted("health_days.sleep_minutes"))
    resting_hr: Mapped[float | None] = mapped_column(Encrypted("health_days.resting_hr"))
    hrv_ms: Mapped[float | None] = mapped_column(Encrypted("health_days.hrv_ms"))
    steps: Mapped[int | None] = mapped_column(Encrypted("health_days.steps"))
    updated_at: Mapped[datetime] = _now_col(onupdate=func.now())


# Every table that holds data tied to a user, with the columns that point at users.id.
# Used by DELETE /me and by the delete-everything test.
USER_REFERENCES: dict[str, tuple[str, ...]] = {
    "users": ("id",),
    "patient_settings": ("user_id",),
    "trusted_contacts": ("user_id",),
    "checkins": ("patient_id",),
    "reflections": ("patient_id",),
    "key_grants": ("patient_id", "recipient_user_id"),
    "invites": ("patient_id",),
    "care_links": ("patient_id", "clinician_id"),
    "audit_log": ("patient_id", "clinician_id"),
    "health_days": ("patient_id",),
}
