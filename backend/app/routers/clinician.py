"""Read-only views for approved clinicians. Every call checks the grant and writes an audit event."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import ml_client
from ..db import get_db
from ..models import AccessGrant, AuditEvent, CheckIn, InsightsCache, JournalEntry, User, utcnow
from ..schemas import ToolkitIn
from ..security import active_grant_or_403, require_clinician
from ..services.insights import build_input, health_rows, in_patient_time, utc_offsets
from .coping import load_profile, locked_profile, save_profile

router = APIRouter(prefix="/clinician", tags=["clinician"])

INSIGHTS_MAX_AGE = timedelta(hours=1)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _patient(db: Session, clinician: User, patient_id: str, resource: str) -> User:
    active_grant_or_403(db, clinician, patient_id)
    patient = db.get(User, patient_id)
    if patient is None:
        raise HTTPException(404, "Patient not found")
    db.add(
        AuditEvent(
            patient_id=patient_id,
            clinician_id=clinician.id,
            clinician_name=clinician.display_name,
            action="viewed",
            resource=resource,
        )
    )
    db.commit()
    return patient


@router.get("/patients")
def patients(user: User = Depends(require_clinician), db: Session = Depends(get_db)) -> List[Dict[str, Any]]:
    grants = db.query(AccessGrant).filter_by(clinician_id=user.id, status="active").all()
    out = []
    for g in grants:
        p = db.get(User, g.patient_id)
        if p is None:
            continue
        last = (
            db.query(JournalEntry.occurred_at)
            .filter_by(patient_id=p.id)
            .order_by(JournalEntry.occurred_at.desc())
            .first()
        )
        out.append(
            {
                "id": p.id,
                "name": p.display_name,
                "is_synthetic": p.is_synthetic,
                "approved_at": _aware(g.approved_at) if g.approved_at else None,
                "last_entry_at": _aware(last[0]) if last else None,
            }
        )
    return out


@router.get("/patients/{patient_id}/summary")
def summary(
    patient_id: str,
    days: int = Query(default=60, ge=7, le=365),
    user: User = Depends(require_clinician),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    p = _patient(db, user, patient_id, "summary")
    data = build_input(db, p, days)
    offsets = utc_offsets(health_rows(db, p, days))
    entries = (
        db.query(JournalEntry).filter_by(patient_id=p.id).order_by(JournalEntry.occurred_at).all()
    )
    since = utcnow() - timedelta(days=days)
    return {
        "patient": {
            "id": p.id,
            "name": p.display_name,
            "is_synthetic": p.is_synthetic,
            "analysis_enabled": p.analysis_enabled,
            "health_sharing_enabled": p.health_sharing_enabled,
        },
        "window_days": days,
        # Without one, times are in UTC and the dashboard has to say it is guessing the hour.
        "time_zone_known": bool(offsets),
        "checkins": [c.model_dump(mode="json") for c in data.checkins],
        "entries": [
            {
                "id": e.id,
                "at": in_patient_time(e.occurred_at, offsets).isoformat(),
                "type": e.fields["type"],
                "theme": e.fields["theme"],
                "distress": e.fields["distress"],
                "triggers": e.fields.get("triggers", []),
                "perceived_location": e.fields.get("perceived_location"),
            }
            for e in entries
            if _aware(e.occurred_at) >= since
        ],
        "health": [h.model_dump(mode="json") for h in data.health],
    }


@router.get("/patients/{patient_id}/reflections")
def reflections(
    patient_id: str, user: User = Depends(require_clinician), db: Session = Depends(get_db)
) -> List[Dict[str, Any]]:
    """Ciphertext only. The dashboard decrypts in the clinician's browser."""
    p = _patient(db, user, patient_id, "reflections")
    rows = (
        db.query(JournalEntry)
        .filter_by(patient_id=p.id)
        .order_by(JournalEntry.occurred_at.desc())
        .limit(200)
        .all()
    )
    return [
        {
            "id": e.id,
            "at": _aware(e.occurred_at).isoformat(),
            "fields": e.fields,
            "text": {"ciphertext": e.e2e_ciphertext, "nonce": e.e2e_nonce, "key_version": e.e2e_key_version},
        }
        for e in rows
    ]


@router.get("/patients/{patient_id}/checkin-transcripts")
def checkin_transcripts(
    patient_id: str, user: User = Depends(require_clinician), db: Session = Depends(get_db)
) -> List[Dict[str, Any]]:
    p = _patient(db, user, patient_id, "checkin_transcripts")
    rows = (
        db.query(CheckIn)
        .filter(CheckIn.patient_id == p.id, CheckIn.e2e_ciphertext.isnot(None))
        .order_by(CheckIn.created_at.desc())
        .limit(100)
        .all()
    )
    return [
        {
            "id": c.id,
            "at": _aware(c.created_at).isoformat(),
            "text": {"ciphertext": c.e2e_ciphertext, "nonce": c.e2e_nonce, "key_version": c.e2e_key_version},
        }
        for c in rows
    ]


@router.get("/patients/{patient_id}/insights")
def insights(
    patient_id: str,
    refresh: bool = False,
    user: User = Depends(require_clinician),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    p = _patient(db, user, patient_id, "insights")
    if not p.analysis_enabled:
        return {"enabled": False, "insights": None}
    cached = db.get(InsightsCache, p.id)
    if cached and not refresh and utcnow() - _aware(cached.generated_at) < INSIGHTS_MAX_AGE:
        return {"enabled": True, "insights": cached.data}
    data = build_input(db, p, 60)
    sharing = p.health_sharing_enabled
    try:
        result = ml_client.get_insights(p.id, data).model_dump(mode="json")
    except ml_client.MLUnavailable:
        result = None

    # Consent or the underlying records can change while ML runs. Serialize this final
    # check with settings changes without holding a row lock through inference.
    db.refresh(p, with_for_update=True)
    active_grant_or_403(db, user, patient_id)
    if cached:
        db.expire(cached)
    if not p.analysis_enabled:
        return {"enabled": False, "insights": None}
    if sharing != p.health_sharing_enabled or data != build_input(db, p, 60):
        raise HTTPException(409, "Records changed during analysis. Refresh and try again.")
    if result is None:
        cached = db.get(InsightsCache, p.id)
        if cached:
            return {"enabled": True, "insights": cached.data, "stale": True}
        raise HTTPException(503, "Insights are unavailable right now")
    _store_insights(db, p.id, result)
    return {"enabled": True, "insights": result}


def _store_insights(db: Session, patient_id: str, result: Dict[str, Any]) -> None:
    # Two dashboard tabs can ask at the same moment; whoever inserts second updates instead.
    cached = db.get(InsightsCache, patient_id)
    if cached:
        cached.data, cached.generated_at = result, utcnow()
        db.commit()
        return
    try:
        db.add(InsightsCache(patient_id=patient_id, data=result))
        db.commit()
    except IntegrityError:
        db.rollback()
        row = db.get(InsightsCache, patient_id)
        if row:
            row.data, row.generated_at = result, utcnow()
            db.commit()


# ---- coping toolkit -------------------------------------------------------
# Vera only suggests strategies the patient's clinician has approved. All are approved until changed.


def _toolkit(approved: Any) -> Dict[str, Any]:
    return {
        "strategies": [
            {"id": sid, "approved": approved is None or sid in approved} for sid in ml_client.COPING_STRATEGIES
        ]
    }


@router.get("/patients/{patient_id}/toolkit")
def get_toolkit(patient_id: str, user: User = Depends(require_clinician), db: Session = Depends(get_db)):
    p = _patient(db, user, patient_id, "toolkit")
    return _toolkit(load_profile(db, p.id).get("approved"))


@router.put("/patients/{patient_id}/toolkit")
def put_toolkit(
    patient_id: str, body: ToolkitIn, user: User = Depends(require_clinician), db: Session = Depends(get_db)
):
    active_grant_or_403(db, user, patient_id)
    unknown = sorted(set(body.approved) - set(ml_client.COPING_STRATEGIES))
    if unknown:
        raise HTTPException(422, f"Unknown strategies: {', '.join(unknown)}")
    profile = locked_profile(db, patient_id)
    active_grant_or_403(db, user, patient_id)
    approved = [s for s in ml_client.COPING_STRATEGIES if s in body.approved]
    db.add(
        AuditEvent(
            patient_id=patient_id,
            clinician_id=user.id,
            clinician_name=user.display_name,
            action="changed",
            resource="toolkit",
        )
    )
    save_profile(db, patient_id, {**profile, "approved": approved})
    return _toolkit(approved)
