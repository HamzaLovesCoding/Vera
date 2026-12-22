"""The coping coach: after a check-in, suggest one strategy the clinician hasn't turned off.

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

# No reminder is available, and Vera always sets earbuds and check_shown to false.
PAUSED = {"postpone", "music", "check_reminder"}


def load_profile(db: Session, patient_id: str) -> Dict[str, Any]:
    row = db.get(CopingProfile, patient_id, populate_existing=True)
    return dict(row.data) if row else {"model": None, "approved": None}


def locked_profile(db: Session, patient_id: str) -> Dict[str, Any]:
    # The parent exists even before either writer has created a profile.
    if db.query(User.id).filter_by(id=patient_id).with_for_update().first() is None:
        raise HTTPException(404, "Patient not found")
    return load_profile(db, patient_id)


def _eligible(db: Session, patient_id: str, profile: Dict[str, Any], hour: int) -> List[str]:
    approved = profile.get("approved")
    choices = [s for s in ml_client.COPING_STRATEGIES if s not in PAUSED and (approved is None or s in approved)]
    if not 7 <= hour < 22 or db.get(TrustedContact, patient_id, populate_existing=True) is None:
        choices = [s for s in choices if s != "reach_out"]
    return choices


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
        # Both off on purpose: no music idea, and no idea that leans on what the check did or didn't pick up.
        earbuds=False,
        check_shown=False,
    )
    approved = _eligible(db, user.id, profile, body.hour)
    try:
        out = ml_client.suggest_coping(profile.get("model"), approved, context)
    except ml_client.MLUnavailable:
        raise HTTPException(503, "Suggestions are unavailable right now")
    latest = locked_profile(db, user.id)
    allowed = _eligible(db, user.id, latest, body.hour)
    strategy = out.strategy if out.strategy in approved and out.strategy in allowed else None
    if out.model != profile.get("model") and latest.get("model") == profile.get("model"):
        save_profile(db, user.id, {**latest, "model": out.model})
    return CopingSuggestOut(
        strategy=strategy, x=out.x, propensity=out.propensity if strategy else None, breathing=out.breathing.model_dump()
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
    latest = locked_profile(db, patient_id)
    if latest.get("model") != profile["model"]:
        return False  # A newer rating already updated the model. Keep the saved check-in.
    save_profile(db, patient_id, {**latest, "model": out.model})
    return True
