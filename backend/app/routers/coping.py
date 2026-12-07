"""The coping coach: after a check-in, suggest one strategy the patient's clinician has approved.

The ML service keeps no state. This patient's model lives here (encrypted at rest) and goes to the ML
service with each call; the rating comes back with the saved check-in (see checkins.create).
"""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

import ml_client
from ..db import get_db
from ..models import CopingProfile, HealthDaily, TrustedContact, User, utcnow
from ..schemas import CopingSuggestIn, CopingSuggestOut
from ..security import require_patient

log = logging.getLogger("vera.coping")
router = APIRouter(prefix="/coping", tags=["coping"])


def load_profile(db: Session, patient_id: str) -> Dict[str, Any]:
    row = db.get(CopingProfile, patient_id)
    return dict(row.data) if row else {"model": None, "approved": None}


def save_profile(db: Session, patient_id: str, data: Dict[str, Any]) -> None:
    row = db.get(CopingProfile, patient_id)
    if row:
        row.data = data
    else:
        db.add(CopingProfile(patient_id=patient_id, data=data))
    db.commit()


def _last_night_sleep(db: Session, patient: User) -> Optional[float]:
    if not patient.health_sharing_enabled:
        return None
    today = utcnow().date()
    for day in (today, today - timedelta(days=1)):
        row = db.query(HealthDaily).filter_by(patient_id=patient.id, day=day).first()
        if row and row.metrics.get("sleep_hours") is not None:
            return float(row.metrics["sleep_hours"])
    return None


@router.post("/suggest", response_model=CopingSuggestOut)
def suggest(body: CopingSuggestIn, user: User = Depends(require_patient), db: Session = Depends(get_db)):
    profile = load_profile(db, user.id)
    context = ml_client.CopingContext(
        hour=body.hour,
        sleep_hours=_last_night_sleep(db, user),
        people_nearby=body.people_nearby,
        others_talking=body.others_talking,
        noisy=body.noisy,
        earbuds=body.earbuds,
        check_shown=True,  # Vera always shows what the check picked up
    )
    approved = profile.get("approved")
    if db.get(TrustedContact, user.id) is None:
        # Reaching out opens a text to trusted contacts; with none set up, Try it could only show an error.
        approved = [s for s in (ml_client.COPING_STRATEGIES if approved is None else approved) if s != "reach_out"]
    try:
        out = ml_client.suggest_coping(profile.get("model"), approved, context)
    except ml_client.MLUnavailable:
        raise HTTPException(503, "Suggestions are unavailable right now")
    if out.model != profile.get("model"):
        save_profile(db, user.id, {**profile, "model": out.model})
    return CopingSuggestOut(
        strategy=out.strategy, x=out.x, propensity=out.propensity, breathing=out.breathing.model_dump()
    )


def learn_from_rating(db: Session, patient_id: str, strategy: str, x: List[float], rating: str) -> bool:
    """Teaches the patient's model. A failure never blocks saving the check-in."""
    profile = load_profile(db, patient_id)
    if not profile.get("model") or strategy not in ml_client.COPING_STRATEGIES:
        return False
    try:
        out = ml_client.rate_coping(profile["model"], strategy, x, rating)
    except ml_client.MLUnavailable:
        return False
    save_profile(db, patient_id, {**profile, "model": out.model})
    return True
