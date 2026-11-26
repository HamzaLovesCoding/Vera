"""Turn database rows into API response objects."""

from __future__ import annotations

from app import e2e
from app.models import PatientSettings, User
from app.schemas import ClinicianInfo, PatientBrief, SettingsOut, UserOut


def settings_out(s: PatientSettings) -> SettingsOut:
    return SettingsOut(
        analysis_enabled=s.analysis_enabled,
        save_context_transcripts=s.save_context_transcripts,
        earbud_audio=s.earbud_audio,
        haptics=s.haptics,
        health_sharing_enabled=s.health_sharing_enabled,
        current_key_version=s.current_key_version,
    )


def user_out(u: User) -> UserOut:
    return UserOut(
        id=u.id,
        email=u.email,
        role=u.role,
        display_name=u.display_name,
        is_synthetic=u.is_synthetic,
        public_key=u.public_key,
        created_at=u.created_at,
        settings=settings_out(u.settings) if u.role == "patient" and u.settings is not None else None,
    )


def clinician_info(u: User) -> ClinicianInfo:
    return ClinicianInfo(
        user_id=u.id,
        display_name=u.display_name,
        email=u.email,
        public_key=u.public_key,
        fingerprint=e2e.fingerprint(u.public_key),
        is_synthetic=u.is_synthetic,
    )


def patient_brief(u: User) -> PatientBrief:
    return PatientBrief(patient_id=u.id, display_name=u.display_name, is_synthetic=u.is_synthetic)
