from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Dict, List

from sqlalchemy.orm import Session

import ml_client
from ..models import CheckIn, HealthDaily, JournalEntry, User


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def health_rows(db: Session, patient: User, days: int) -> list:
    if not patient.health_sharing_enabled:
        return []
    since = (datetime.now(timezone.utc) - timedelta(days=days)).date()
    return (
        db.query(HealthDaily.day, HealthDaily.metrics)
        .filter(HealthDaily.patient_id == patient.id, HealthDaily.day >= since)
        .order_by(HealthDaily.day)
        .all()
    )


def utc_offsets(health: list) -> Dict[date, int]:
    return {h.day: h.metrics["utc_offset_min"] for h in health if h.metrics.get("utc_offset_min") is not None}


def in_patient_time(at: datetime, offsets: Dict[date, int]) -> datetime:
    """The insights service matches entries to health days by calendar date. In UTC, a 9 pm entry in
    California is already tomorrow and would be compared with the wrong night's sleep. Days synced
    before the phone sent its time zone have no offset; without any, times stay in UTC."""
    at = _aware(at)
    if not offsets:
        return at
    nearest = min(offsets, key=lambda d: abs((d - at.date()).days))
    return at.astimezone(timezone(timedelta(minutes=offsets[nearest])))


def build_input(db: Session, patient: User, days: int = 60) -> ml_client.InsightsInput:
    """Only structured fields go to the insights service. Never journal text (which
    the server can't read anyway), never transcripts, never names or contact details."""
    since = datetime.now(timezone.utc) - timedelta(days=days)
    checkins = (
        db.query(CheckIn)
        .filter(CheckIn.patient_id == patient.id, CheckIn.created_at >= since)
        .order_by(CheckIn.created_at, CheckIn.id)
        .populate_existing()
        .all()
    )
    entries = (
        db.query(JournalEntry)
        .filter(JournalEntry.patient_id == patient.id, JournalEntry.occurred_at >= since)
        .order_by(JournalEntry.occurred_at, JournalEntry.id)
        .populate_existing()
        .all()
    )

    health = health_rows(db, patient, days)
    offsets = utc_offsets(health)

    return ml_client.InsightsInput(
        window_days=days,
        checkins=[
            ml_client.InsightsCheckIn(
                at=in_patient_time(c.created_at, offsets),
                distress_before=c.data.get("distress_before"),
                distress_after=c.data.get("distress_after"),
                speech_detected=c.data.get("speech_detected"),
                source_label=c.data.get("source_label"),
            )
            for c in checkins
        ],
        entries=[
            ml_client.InsightsEntry(
                at=in_patient_time(e.occurred_at, offsets),
                type=e.fields["type"],
                theme=e.fields["theme"],
                distress=e.fields["distress"],
                triggers=e.fields.get("triggers", []),
            )
            for e in entries
        ],
        health=[ml_client.InsightsHealthDay(day=h.day, **h.metrics) for h in health],
        coping=[_coping(c, offsets) for c in checkins if (c.data.get("coping") or {}).get("strategy")],
    )


# Index of "people_nearby" in the coach's feature list (see the ML service's coach/context.py).
_PEOPLE_NEARBY = 6


def _coping(c: CheckIn, offsets: Dict[date, int]) -> ml_client.InsightsCoping:
    cp = c.data["coping"]
    x = cp.get("x") or []
    return ml_client.InsightsCoping(
        at=in_patient_time(c.created_at, offsets),
        strategy=cp["strategy"],
        rating=cp.get("rating"),
        hour=cp.get("hour"),
        people_nearby=bool(x[_PEOPLE_NEARBY]) if len(x) > _PEOPLE_NEARBY else None,
    )
