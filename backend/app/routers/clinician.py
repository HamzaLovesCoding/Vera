"""Clinician side. Every patient-data endpoint depends on `LinkedPatient`, which re-checks the
care link in the database on each request, and writes an audit entry the patient can see.

These views are for reviewing trends between appointments, NOT for emergency monitoring.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.deps import DB, Clinician, LinkedPatient, audit
from app.mlcalls import call_ml, mark_ml_mode, pick_scenario
from app.models import AuditEntry, CareLink, Invite, KeyGrant, Reflection, User
from app.presenters import patient_brief
from app.routers.sharing import CODE_ALPHABET, CODE_LENGTH, code_hash, normalize_code
from app.schemas import (
    AccessRequestCreated,
    AccessRequestIn,
    ClinicianPatientOut,
    ClinicianRequestOut,
    Insights,
    InsightsDisabled,
    KeyGrantOut,
    ReflectionOut,
    SummaryOut,
)
from app.security import invite_limiter
from app.services.insights import insights_for
from app.services.summary import build_summary
from app.timeutil import apply_range, get_zone, utcnow

router = APIRouter(prefix="/clinician", tags=["clinician"])

BAD_CODE = "That code didn't work. It may have expired or already been used. Ask the patient for a new one."
CODE_FAILS, CODE_WINDOW = 10, 900


@router.post("/access-requests", response_model=AccessRequestCreated, status_code=status.HTTP_201_CREATED,
             summary="Request access with a patient's invite code")
def request_access(body: AccessRequestIn, clinician: Clinician, db: DB) -> AccessRequestCreated:
    key = f"code:{clinician.id}"
    wait = invite_limiter.retry_after(key, CODE_FAILS, CODE_WINDOW)
    if wait:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Please wait a few minutes.",
                            headers={"Retry-After": str(wait)})
    code = normalize_code(body.code)
    invite = None
    if len(code) == CODE_LENGTH and all(ch in CODE_ALPHABET for ch in code):
        invite = db.scalar(select(Invite).where(Invite.code_hash == code_hash(code)).with_for_update())
    now = utcnow()
    if invite is None or invite.used_at is not None or invite.expires_at <= now:
        invite_limiter.hit(key, CODE_WINDOW)
        raise HTTPException(status.HTTP_404_NOT_FOUND, BAD_CODE)
    already = db.scalar(select(CareLink.id).where(
        CareLink.patient_id == invite.patient_id, CareLink.clinician_id == clinician.id,
        CareLink.status.in_(("pending", "active")),
    ))
    if already is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "You already have a pending request or access for this patient.")
    invite.used_at = now
    link = CareLink(patient_id=invite.patient_id, clinician_id=clinician.id, status="pending", requested_at=now)
    db.add(link)
    db.add(AuditEntry(patient_id=invite.patient_id, clinician_id=clinician.id,
                      clinician_display_name=clinician.display_name, action="access_requested", resource="Sharing", at=now))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "You already have a pending request or access for this patient.")
    return AccessRequestCreated(id=link.id)


@router.get("/access-requests", response_model=list[ClinicianRequestOut], summary="Your access requests and their status")
def my_requests(clinician: Clinician, db: DB) -> list[ClinicianRequestOut]:
    rows = db.execute(
        select(CareLink, User).join(User, User.id == CareLink.patient_id)
        .where(CareLink.clinician_id == clinician.id).order_by(CareLink.requested_at.desc())
    ).all()
    return [ClinicianRequestOut(id=l.id, status=l.status, requested_at=l.requested_at, approved_at=l.approved_at,
                                denied_at=l.denied_at, revoked_at=l.revoked_at, patient=patient_brief(p))
            for l, p in rows]


@router.get("/patients", response_model=list[ClinicianPatientOut], summary="Patients who currently share with you")
def my_patients(clinician: Clinician, db: DB) -> list[ClinicianPatientOut]:
    rows = db.execute(
        select(CareLink, User).join(User, User.id == CareLink.patient_id)
        .where(CareLink.clinician_id == clinician.id, CareLink.status == "active").order_by(CareLink.approved_at)
    ).all()
    for _, patient in rows:
        audit(db, patient=patient, clinician=clinician, action="viewed_patient_list", resource="Name in patient list")
    db.commit()
    return [ClinicianPatientOut(patient_id=p.id, display_name=p.display_name, is_synthetic=p.is_synthetic,
                                linked_since=l.approved_at or l.requested_at) for l, p in rows]


@router.get("/patients/{pid}/summary", response_model=SummaryOut)
def patient_summary(
    request: Request,
    patient: LinkedPatient,
    clinician: Clinician,
    db: DB,
    days: Annotated[int, Query(ge=1, le=365)] = 60,
    tz: Annotated[str | None, Query(description="Time zone for grouping by day (default DEFAULT_TIMEZONE)")] = None,
) -> SummaryOut:
    zone = get_zone(tz or get_settings().default_timezone)
    summary = build_summary(db, patient, request.state.care_link, days=days, zone=zone)
    audit(db, patient=patient, clinician=clinician, action="viewed_summary", resource=f"Summary (last {days} days)")
    db.commit()
    return summary


@router.get("/patients/{pid}/insights", response_model=Insights | InsightsDisabled,
            summary="ML insights ('flags to discuss'), or {disabled: true} if the patient turned analysis off")
def patient_insights(
    response: Response,
    patient: LinkedPatient,
    clinician: Clinician,
    db: DB,
    mock_scenario: Annotated[str | None, Query()] = None,
    tz: Annotated[str | None, Query()] = None,
):
    result = call_ml(insights_for, db, patient, get_zone(tz), pick_scenario(mock_scenario))
    audit(db, patient=patient, clinician=clinician, action="viewed_insights",
          resource="Insights" if not result.get("disabled") else "Insights (analysis off)")
    db.commit()
    mark_ml_mode(response)
    return result


@router.get("/patients/{pid}/reflections", response_model=list[ReflectionOut],
            summary="Reflections (text is end-to-end encrypted ciphertext + structured fields)")
def patient_reflections(
    patient: LinkedPatient,
    clinician: Clinician,
    db: DB,
    from_: Annotated[str | None, Query(alias="from")] = None,
    to: Annotated[str | None, Query()] = None,
    tz: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=2000)] = 1000,
) -> list[ReflectionOut]:
    stmt = apply_range(select(Reflection).where(Reflection.patient_id == patient.id), Reflection.recorded_at,
                       from_, to, get_zone(tz))
    rows = db.scalars(stmt.order_by(Reflection.recorded_at.desc()).limit(limit)).all()
    audit(db, patient=patient, clinician=clinician, action="viewed_reflections", resource=f"Reflections ({len(rows)})")
    db.commit()
    return [ReflectionOut.model_validate(r) for r in rows]


@router.get("/patients/{pid}/keys", response_model=list[KeyGrantOut],
            summary="The patient's journal key versions sealed to YOUR public key")
def patient_keys(patient: LinkedPatient, clinician: Clinician, db: DB) -> list[KeyGrantOut]:
    rows = db.scalars(
        select(KeyGrant).where(KeyGrant.patient_id == patient.id, KeyGrant.recipient_user_id == clinician.id)
        .order_by(KeyGrant.key_version)
    ).all()
    audit(db, patient=patient, clinician=clinician, action="downloaded_keys", resource="Journal keys")
    db.commit()
    return [KeyGrantOut(key_version=g.key_version, sealed_key=g.sealed_key) for g in rows]
