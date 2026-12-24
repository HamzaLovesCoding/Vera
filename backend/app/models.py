"""Database tables.

What is stored how (details in docs/PRIVACY.md):
- `EncryptedJSON` columns: AES-256-GCM at rest, server holds the key.
- `e2e_*` columns: libsodium ciphertext made on the patient's phone. The server
  cannot decrypt these and never sees the key.
- Plain columns: ids, foreign keys, timestamps and flags the server needs to
  sort, join and enforce access rules.
- Raw audio and images have no table. They are never stored.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from typing import Optional

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .crypto_at_rest import EncryptedJSON
from .db import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _patient_fk() -> Mapped[str]:
    return mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16))  # "patient" | "clinician"
    display_name: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    # Bumped on logout-everywhere / password change to invalidate old tokens.
    token_version: Mapped[int] = mapped_column(Integer, default=0)
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=False)

    # E2E identity. The private key never reaches the server unencrypted: it is
    # wrapped on-device with a key derived from the password (Argon2id).
    public_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    wrapped_private_key: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    wrap_nonce: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    wrap_salt: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    wrap_opslimit: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    wrap_memlimit: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Patient-only settings. Both default OFF: analysis and health sharing are opt-in.
    analysis_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    health_sharing_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    journal_key_version: Mapped[int] = mapped_column(Integer, default=0)


class KeyEnvelope(Base):
    """The patient's journal key, sealed (crypto_box_seal) to one recipient's public key."""

    __tablename__ = "key_envelopes"
    __table_args__ = (UniqueConstraint("patient_id", "recipient_id", "key_version"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    patient_id: Mapped[str] = _patient_fk()
    recipient_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    key_version: Mapped[int] = mapped_column(Integer)
    sealed_key: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CheckIn(Base):
    __tablename__ = "checkins"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    patient_id: Mapped[str] = _patient_fk()
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    # {distress_before, distress_after, speech_detected, source_label, own_voice,
    #  threat, vision_confident, grounding_completed}
    data: Mapped[dict] = mapped_column(EncryptedJSON)
    # Context-check transcript, only if the patient chose to save it. E2E encrypted.
    e2e_ciphertext: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    e2e_nonce: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    e2e_key_version: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=False)


class JournalEntry(Base):
    __tablename__ = "journal_entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    patient_id: Mapped[str] = _patient_fk()
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    # {type, theme, distress, triggers, risk_flag, perceived_location, extracted_by}
    fields: Mapped[dict] = mapped_column(EncryptedJSON)
    e2e_ciphertext: Mapped[str] = mapped_column(Text)
    e2e_nonce: Mapped[str] = mapped_column(Text)
    e2e_key_version: Mapped[int] = mapped_column(Integer)
    # The patient's most recent check-in shortly before this entry (see journal.create).
    checkin_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("checkins.id", ondelete="SET NULL"), nullable=True
    )
    checkin: Mapped[Optional[CheckIn]] = relationship(lazy="joined")
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=False)


class HealthDaily(Base):
    __tablename__ = "health_daily"
    __table_args__ = (UniqueConstraint("patient_id", "day"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    patient_id: Mapped[str] = _patient_fk()
    day: Mapped[date] = mapped_column(Date)
    # {sleep_hours, resting_hr, hrv_ms, steps, utc_offset_min}, any may be null
    metrics: Mapped[dict] = mapped_column(EncryptedJSON)
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=False)


class TrustedContact(Base):
    __tablename__ = "trusted_contacts"

    patient_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # {name, phone, message}
    data: Mapped[dict] = mapped_column(EncryptedJSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Invite(Base):
    __tablename__ = "invites"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    patient_id: Mapped[str] = _patient_fk()
    # SHA-256 of the code, so a database leak doesn't hand out live codes.
    code_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AccessGrant(Base):
    __tablename__ = "access_grants"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    patient_id: Mapped[str] = _patient_fk()
    clinician_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|active|revoked|denied
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)


class AuditEvent(Base):
    __tablename__ = "audit_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    patient_id: Mapped[str] = _patient_fk()
    # SET NULL so the patient keeps the record even if the clinician deletes their account.
    clinician_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    clinician_name: Mapped[str] = mapped_column(String(120))
    action: Mapped[str] = mapped_column(String(64))
    resource: Mapped[str] = mapped_column(String(64))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class InsightsCache(Base):
    __tablename__ = "insights_cache"

    patient_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    data: Mapped[dict] = mapped_column(EncryptedJSON)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CopingProfile(Base):
    """What the coping coach has learned about this patient, plus their clinician's approved strategies.
    The ML service keeps nothing; this model is sent with each suggestion and rating."""

    __tablename__ = "coping_profiles"

    patient_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # {"model": {...} | None, "approved": [strategy ids] | None (None = all)}
    data: Mapped[dict] = mapped_column(EncryptedJSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class VoicePrint(Base):
    """Numbers describing how the patient's voice sounds, so their own voice isn't counted as someone else's.
    Made from a recording that is never stored. Deleted by "Forget my voice" and by deleting the account."""

    __tablename__ = "voice_prints"

    patient_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # {"vector": [floats], "consistency": float}
    data: Mapped[dict] = mapped_column(EncryptedJSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
