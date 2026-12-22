from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import List

from sqlalchemy.orm import Session

import ml_client
from ..models import CheckIn, HealthDaily, JournalEntry, User


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def health_input(db: Session, patient: User, days: int) -> List[ml_client.InsightsHealthDay]:
    if not patient.health_sharing_enabled:
        return []
    since = (datetime.now(timezone.utc) - timedelta(days=days)).date()
    rows = (
        db.query(HealthDaily.day, HealthDaily.metrics)
        .filter(HealthDaily.patient_id == patient.id, HealthDaily.day >= since)
        .order_by(HealthDaily.day)
    )
    return [ml_client.InsightsHealthDay(day=h.day, **h.metrics) for h in rows]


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

    return ml_client.InsightsInput(
        window_days=days,
        checkins=[
            ml_client.InsightsCheckIn(
                at=_aware(c.created_at),
                distress_before=c.data.get("distress_before"),
                distress_after=c.data.get("distress_after"),
                speech_detected=c.data.get("speech_detected"),
                source_label=c.data.get("source_label"),
            )
            for c in checkins
        ],
        entries=[
            ml_client.InsightsEntry(
                at=_aware(e.occurred_at),
                type=e.fields["type"],
                theme=e.fields["theme"],
                distress=e.fields["distress"],
                triggers=e.fields.get("triggers", []),
            )
            for e in entries
        ],
        health=health_input(db, patient, days),
        coping=[_coping(c) for c in checkins if (c.data.get("coping") or {}).get("strategy")],
    )


# Index of "people_nearby" in the coach's feature list (see the ML service's coach/context.py).
_PEOPLE_NEARBY = 6


def _coping(c: CheckIn) -> ml_client.InsightsCoping:
    cp = c.data["coping"]
    x = cp.get("x") or []
    return ml_client.InsightsCoping(
        at=_aware(c.created_at),
        strategy=cp["strategy"],
        rating=cp.get("rating"),
        hour=cp.get("hour"),
        people_nearby=bool(x[_PEOPLE_NEARBY]) if len(x) > _PEOPLE_NEARBY else None,
    )
