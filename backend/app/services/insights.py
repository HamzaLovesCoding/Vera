"""Insights: what the backend sends to the ML service, and when.

get_insights is ONLY called when the patient has turned analysis on. What is sent is the
decrypted STRUCTURED history (no free text — the server can't read reflections, they're
end-to-end encrypted), plus health days only when health sharing is on. The patient is
identified by a pseudonymous reference, not the database id. Shape: docs/ML_CONTRACT.md.
"""

from __future__ import annotations

from datetime import timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

import ml_client
from app.crypto_at_rest import keyed_hash
from app.models import CheckIn, HealthDay, Reflection, User
from app.timeutil import local_date, utcnow

HISTORY_DAYS = 90


def patient_ref(patient: User) -> str:
    return keyed_hash("vera-ml-patient-ref-v1", str(patient.id))[:32]


def build_history(db: Session, patient: User, zone: ZoneInfo, days: int = HISTORY_DAYS) -> dict:
    now = utcnow()
    since = now - timedelta(days=days)
    checkins = db.scalars(
        select(CheckIn).where(CheckIn.patient_id == patient.id, CheckIn.started_at >= since).order_by(CheckIn.started_at)
    ).all()
    reflections = db.scalars(
        select(Reflection).where(Reflection.patient_id == patient.id, Reflection.recorded_at >= since)
        .order_by(Reflection.recorded_at)
    ).all()
    health_rows = []
    if patient.settings is not None and patient.settings.health_sharing_enabled:
        health_rows = db.scalars(
            select(HealthDay).where(HealthDay.patient_id == patient.id, HealthDay.day >= since.date()).order_by(HealthDay.day)
        ).all()

    return {
        "patient_ref": patient_ref(patient),
        "timezone": zone.key,
        "window": {"from": since.astimezone(zone).date().isoformat(), "to": now.astimezone(zone).date().isoformat(), "days": days},
        "checkins": [
            {
                "started_at": c.started_at.isoformat(),
                "local_date": local_date(c.started_at, zone).isoformat(),
                "source": c.source,
                "distress_before": c.distress_before,
                "distress_after": c.distress_after,
                "speech_detected": c.speech_detected,
                "source_label": c.source_label,
                "own_voice": c.own_voice,
                "threat": c.threat,
                "directed_at_user": c.directed_at_user,
                "audio_confidence": c.audio_confidence,
                "vision_confidence": c.vision_confidence,
                "vision_models_agree": c.vision_models_agree,
                "grounding_completed": c.grounding_completed,
            }
            for c in checkins
        ],
        "reflections": [
            {
                "recorded_at": r.recorded_at.isoformat(),
                "local_date": local_date(r.recorded_at, zone).isoformat(),
                "type": r.type,
                "theme": r.theme,
                "distress_before": r.distress_before,
                "distress_after": r.distress_after,
                "extracted_distress": r.extracted_distress,
                "triggers": list(r.triggers or []),
                "voice_location": r.voice_location,
                "risk_flag": r.risk_flag,
            }
            for r in reflections
        ],
        "health_days": [
            {"date": h.day.isoformat(), "sleep_minutes": h.sleep_minutes, "resting_hr": h.resting_hr,
             "hrv_ms": h.hrv_ms, "steps": h.steps}
            for h in health_rows
        ],
    }


def insights_for(db: Session, patient: User, zone: ZoneInfo, scenario: str | None = None) -> dict:
    """Returns Insights, or {"disabled": True} without calling the ML service."""
    if patient.settings is None or not patient.settings.analysis_enabled:
        return {"disabled": True}
    history = build_history(db, patient, zone)
    return ml_client.get_insights(history["patient_ref"], history, scenario=scenario)
