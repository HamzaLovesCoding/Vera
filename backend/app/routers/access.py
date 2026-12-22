"""Patient <-> clinician access: invite code, request, approve, revoke.

Flow:
1. Patient creates an invite code (single use, expires in 24 hours).
2. Clinician enters the code -> a *pending* grant. No data is visible yet.
3. Patient approves on their phone and, in the same call, uploads the journal
   key sealed to the clinician's public key -> grant becomes *active*.
4. Patient can revoke at any time -> grant becomes *revoked* and the
   clinician's envelopes are deleted in the same transaction. Every clinician
   endpoint re-checks the grant on every request, so the next request fails.
   The phone then rotates the journal key (POST /keys/rotate).
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AccessGrant, AuditEvent, Invite, KeyEnvelope, User, utcnow
from ..schemas import ApproveIn, AuditOut, GrantOut, InviteOut, RequestAccessIn
from ..security import require_clinician, require_patient

router = APIRouter(tags=["access"])

# No 0/O, 1/I/L, so codes are easy to read aloud in an appointment.
_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
INVITE_TTL = timedelta(hours=24)


def _hash(code: str) -> str:
    return hashlib.sha256(code.replace("-", "").strip().upper().encode()).hexdigest()


def _as_aware(dt):  # type: ignore[no-untyped-def]
    # SQLite (tests) returns naive datetimes; Postgres returns aware ones.
    from datetime import timezone

    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _grant_out(db: Session, g: AccessGrant) -> GrantOut:
    patient = db.get(User, g.patient_id)
    clin = db.get(User, g.clinician_id)
    assert patient is not None and clin is not None
    return GrantOut(
        id=g.id,
        status=g.status,
        created_at=g.created_at,
        approved_at=g.approved_at,
        ended_at=g.ended_at,
        patient_id=patient.id,
        patient_name=patient.display_name,
        clinician_id=clin.id,
        clinician_name=clin.display_name,
        clinician_email=clin.email,
        clinician_public_key=clin.public_key,
        is_synthetic=patient.is_synthetic,
    )


def _audit(db: Session, patient_id: str, clinician: User, action: str, resource: str) -> None:
    db.add(
        AuditEvent(
            patient_id=patient_id,
            clinician_id=clinician.id,
            clinician_name=clinician.display_name,
            action=action,
            resource=resource,
        )
    )


# ---- patient side ---------------------------------------------------------


@router.post("/access/invites", response_model=InviteOut, status_code=201)
def create_invite(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> InviteOut:
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(8))
    code = f"{raw[:4]}-{raw[4:]}"
    inv = Invite(patient_id=user.id, code_hash=_hash(code), expires_at=utcnow() + INVITE_TTL)
    db.add(inv)
    db.commit()
    return InviteOut(code=code, expires_at=inv.expires_at)


@router.get("/access/grants", response_model=List[GrantOut])
def patient_grants(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> List[GrantOut]:
    rows = db.query(AccessGrant).filter_by(patient_id=user.id).order_by(AccessGrant.created_at.desc()).all()
    return [_grant_out(db, g) for g in rows]


def _patient_grant(db: Session, user: User, grant_id: str) -> AccessGrant:
    g = db.get(AccessGrant, grant_id)
    if g is None or g.patient_id != user.id:
        raise HTTPException(404, "Request not found")
    return g


@router.post("/access/grants/{grant_id}/approve", response_model=GrantOut)
def approve(
    grant_id: str, body: ApproveIn, user: User = Depends(require_patient), db: Session = Depends(get_db)
) -> GrantOut:
    db.refresh(user, with_for_update=True)
    g = _patient_grant(db, user, grant_id)
    if g.status != "pending":
        raise HTTPException(409, f"This request is already {g.status}")
    if body.key_version != user.journal_key_version:
        raise HTTPException(409, "Your encryption key has changed. Refresh and try again.")
    g.status = "active"
    g.approved_at = utcnow()
    db.add(
        KeyEnvelope(
            patient_id=user.id, recipient_id=g.clinician_id, key_version=body.key_version, sealed_key=body.sealed_key
        )
    )
    clin = db.get(User, g.clinician_id)
    assert clin is not None
    _audit(db, user.id, clin, "access_approved", "access")
    db.commit()
    return _grant_out(db, g)


@router.post("/access/grants/{grant_id}/deny", response_model=GrantOut)
def deny(grant_id: str, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> GrantOut:
    db.refresh(user, with_for_update=True)
    g = _patient_grant(db, user, grant_id)
    if g.status != "pending":
        raise HTTPException(409, f"This request is already {g.status}")
    g.status = "denied"
    g.ended_at = utcnow()
    db.commit()
    return _grant_out(db, g)


@router.post("/access/grants/{grant_id}/revoke", response_model=GrantOut)
def revoke(grant_id: str, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> GrantOut:
    db.refresh(user, with_for_update=True)
    g = _patient_grant(db, user, grant_id)
    if g.status not in ("active", "pending"):
        raise HTTPException(409, f"This access is already {g.status}")
    g.status = "revoked"
    g.ended_at = utcnow()
    db.query(KeyEnvelope).filter_by(patient_id=user.id, recipient_id=g.clinician_id).delete()
    clin = db.get(User, g.clinician_id)
    assert clin is not None
    _audit(db, user.id, clin, "access_revoked", "access")
    db.commit()
    return _grant_out(db, g)


@router.get("/audit", response_model=List[AuditOut])
def audit_log(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> List[AuditEvent]:
    return db.query(AuditEvent).filter_by(patient_id=user.id).order_by(AuditEvent.at.desc()).limit(500).all()


# ---- clinician side -------------------------------------------------------


@router.post("/access/requests", response_model=GrantOut, status_code=201)
def request_access(
    body: RequestAccessIn, user: User = Depends(require_clinician), db: Session = Depends(get_db)
) -> GrantOut:
    inv = db.query(Invite).filter_by(code_hash=_hash(body.code)).one_or_none()
    if inv is None or inv.used_at is not None or _as_aware(inv.expires_at) < utcnow():
        raise HTTPException(404, "That code isn't valid. Codes work once and expire after 24 hours.")
    existing = (
        db.query(AccessGrant)
        .filter(
            AccessGrant.patient_id == inv.patient_id,
            AccessGrant.clinician_id == user.id,
            AccessGrant.status.in_(["pending", "active"]),
        )
        .first()
    )
    if existing:
        raise HTTPException(409, f"You already have a {existing.status} request with this patient")
    inv.used_at = utcnow()
    g = AccessGrant(patient_id=inv.patient_id, clinician_id=user.id, status="pending")
    db.add(g)
    db.commit()
    return _grant_out(db, g)


@router.get("/clinician/requests", response_model=List[GrantOut])
def clinician_grants(user: User = Depends(require_clinician), db: Session = Depends(get_db)) -> List[GrantOut]:
    rows = db.query(AccessGrant).filter_by(clinician_id=user.id).order_by(AccessGrant.created_at.desc()).all()
    return [_grant_out(db, g) for g in rows]
