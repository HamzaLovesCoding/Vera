from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import HealthDaily, InsightsCache, User
from ..schemas import HealthUploadIn
from ..security import require_patient

router = APIRouter(prefix="/health", tags=["health"])


@router.post("/daily")
def upload(body: HealthUploadIn, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> Dict[str, int]:
    db.refresh(user, with_for_update=True)
    if not user.health_sharing_enabled:
        raise HTTPException(409, "Health sharing is turned off")
    existing = {h.day: h for h in db.query(HealthDaily).filter_by(patient_id=user.id).all()}
    for d in body.days:
        metrics = d.model_dump(exclude={"day"})
        if d.day in existing:
            existing[d.day].metrics = metrics
        else:
            db.add(HealthDaily(patient_id=user.id, day=d.day, metrics=metrics))
    db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    db.commit()
    return {"saved": len(body.days)}


@router.get("/daily")
def list_days(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> List[Dict[str, Any]]:
    rows = db.query(HealthDaily).filter_by(patient_id=user.id).order_by(HealthDaily.day.desc()).limit(400).all()
    return [{"day": h.day.isoformat(), **h.metrics} for h in rows]


@router.delete("/daily", status_code=204)
def delete_all(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> None:
    db.refresh(user, with_for_update=True)
    db.query(HealthDaily).filter_by(patient_id=user.id).delete()
    db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    db.commit()
