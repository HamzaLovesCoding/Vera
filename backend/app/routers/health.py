"""Apple Health daily metrics (sleep, resting HR, HRV, steps), only with the patient's permission."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import delete, select

from app.deps import DB, Patient
from app.models import HealthDay
from app.schemas import HealthDayOut, HealthUpsertIn, HealthUpsertOut
from app.timeutil import parse_bound, get_zone

router = APIRouter(prefix="/health", tags=["health"])


@router.post("/daily", response_model=HealthUpsertOut, summary="Upsert days by date (409 if health sharing is off)")
def upsert_days(body: HealthUpsertIn, patient: Patient, db: DB) -> HealthUpsertOut:
    if not patient.settings.health_sharing_enabled:
        raise HTTPException(status.HTTP_409_CONFLICT,
                            "Health sharing is turned off. Turn it on in settings to sync health data.")
    by_date = {d.date: d for d in body.days}  # last one wins if a date repeats
    existing = {h.day: h for h in db.scalars(
        select(HealthDay).where(HealthDay.patient_id == patient.id, HealthDay.day.in_(list(by_date)))
    ).all()}
    for day, d in by_date.items():
        row = existing.get(day)
        if row is None:
            row = HealthDay(patient_id=patient.id, day=day)
            db.add(row)
        row.sleep_minutes, row.resting_hr, row.hrv_ms, row.steps = d.sleep_minutes, d.resting_hr, d.hrv_ms, d.steps
    db.commit()
    return HealthUpsertOut(upserted=len(by_date))


@router.get("/daily", response_model=list[HealthDayOut], summary="Your synced days, oldest first")
def get_days(
    patient: Patient,
    db: DB,
    from_: Annotated[str | None, Query(alias="from", description="YYYY-MM-DD")] = None,
    to: Annotated[str | None, Query(description="YYYY-MM-DD (included)")] = None,
) -> list[HealthDayOut]:
    zone = get_zone(None)
    stmt = select(HealthDay).where(HealthDay.patient_id == patient.id)
    start, _ = parse_bound(from_, end=False, zone=zone)
    stop, exclusive = parse_bound(to, end=True, zone=zone)
    if start is not None:
        stmt = stmt.where(HealthDay.day >= start.date())
    if stop is not None:
        stmt = stmt.where(HealthDay.day < stop.date() if exclusive else HealthDay.day <= stop.date())
    rows = db.scalars(stmt.order_by(HealthDay.day)).all()
    return [HealthDayOut(date=h.day, sleep_minutes=h.sleep_minutes, resting_hr=h.resting_hr, hrv_ms=h.hrv_ms,
                         steps=h.steps) for h in rows]


@router.delete("/daily", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete all synced health data and turn health sharing off")
def delete_days(patient: Patient, db: DB) -> Response:
    db.execute(delete(HealthDay).where(HealthDay.patient_id == patient.id))
    patient.settings.health_sharing_enabled = False
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
