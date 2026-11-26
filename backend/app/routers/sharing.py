"""Sharing, patient side: invite codes, approving/denying clinicians, revoking, the audit log."""

from __future__ import annotations

import secrets
import uuid
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import delete, select

from app.crypto_at_rest import keyed_hash
from app.deps import DB, Patient
from app.models import AuditEntry, CareLink, Invite, KeyGrant, User
from app.presenters import clinician_info
from app.schemas import ActiveLinkOut, ApproveIn, AuditEntryOut, InviteOut, PatientAccessRequestOut
from app.timeutil import utcnow

router = APIRouter(prefix="/sharing", tags=["sharing (patient)"])

CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I/L
CODE_LENGTH = 8
INVITE_LIFETIME = timedelta(hours=24)


def normalize_code(code: str) -> str:
    return "".join(ch for ch in code.upper() if ch not in "- \t")


def code_hash(normalized: str) -> str:
    return keyed_hash("vera-invite-code-v1", normalized)


def format_code(normalized: str) -> str:
    return f"{normalized[:4]}-{normalized[4:]}"


def new_invite(db, patient_id: uuid.UUID) -> tuple[str, Invite]:
    for _ in range(5):
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        h = code_hash(code)
        if db.scalar(select(Invite.id).where(Invite.code_hash == h)) is None:
            invite = Invite(patient_id=patient_id, code_hash=h, expires_at=utcnow() + INVITE_LIFETIME)
            db.add(invite)
            return code, invite
    raise RuntimeError("could not generate a unique invite code")


@router.post("/invites", response_model=InviteOut, status_code=status.HTTP_201_CREATED,
             summary="Create a single-use invite code for a clinician (expires in 24 h)")
def create_invite(patient: Patient, db: DB) -> InviteOut:
    code, invite = new_invite(db, patient.id)
    db.commit()
    return InviteOut(code=format_code(code), expires_at=invite.expires_at)


@router.get("/requests", response_model=list[PatientAccessRequestOut], summary="Pending access requests")
def pending_requests(patient: Patient, db: DB) -> list[PatientAccessRequestOut]:
    rows = db.execute(
        select(CareLink, User).join(User, User.id == CareLink.clinician_id)
        .where(CareLink.patient_id == patient.id, CareLink.status == "pending")
        .order_by(CareLink.requested_at.desc())
    ).all()
    return [PatientAccessRequestOut(id=link.id, clinician=clinician_info(c), requested_at=link.requested_at)
            for link, c in rows]


def _own_link(db, patient, request_id: uuid.UUID) -> CareLink:
    link = db.scalar(select(CareLink).where(CareLink.id == request_id, CareLink.patient_id == patient.id).with_for_update())
    if link is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Request not found.")
    return link


@router.post("/requests/{request_id}/approve", response_model=ActiveLinkOut,
             summary="Approve a clinician: upload the journal key sealed to them, for every key version")
def approve(request_id: uuid.UUID, body: ApproveIn, patient: Patient, db: DB) -> ActiveLinkOut:
    link = _own_link(db, patient, request_id)
    if link.status != "pending":
        raise HTTPException(status.HTTP_409_CONFLICT, "This request was already handled.")
    versions = patient.settings.current_key_version
    provided = [g.key_version for g in body.grants]
    if len(set(provided)) != len(provided):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Each key version can only appear once.")
    if set(provided) != set(range(1, versions + 1)):
        expected = f"versions 1 to {versions}" if versions else "no versions (you have no journal key yet)"
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT,
                            f"Include a sealed journal key for every key version: {expected}.")
    clinician = db.get(User, link.clinician_id)
    now = utcnow()
    db.execute(delete(KeyGrant).where(KeyGrant.patient_id == patient.id, KeyGrant.recipient_user_id == clinician.id))
    for g in body.grants:
        db.add(KeyGrant(patient_id=patient.id, recipient_user_id=clinician.id, key_version=g.key_version,
                        sealed_key=g.sealed_key))
    link.status, link.approved_at = "active", now
    db.add(AuditEntry(patient_id=patient.id, clinician_id=clinician.id, clinician_display_name=clinician.display_name,
                      action="access_approved", resource="Sharing", at=now))
    db.commit()
    return ActiveLinkOut(id=link.id, clinician=clinician_info(clinician), approved_at=now)


@router.post("/requests/{request_id}/deny", status_code=status.HTTP_204_NO_CONTENT)
def deny(request_id: uuid.UUID, patient: Patient, db: DB) -> Response:
    link = _own_link(db, patient, request_id)
    if link.status != "pending":
        raise HTTPException(status.HTTP_409_CONFLICT, "This request was already handled.")
    clinician = db.get(User, link.clinician_id)
    now = utcnow()
    link.status, link.denied_at = "denied", now
    db.add(AuditEntry(patient_id=patient.id, clinician_id=clinician.id, clinician_display_name=clinician.display_name,
                      action="access_denied", resource="Sharing", at=now))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/clinicians", response_model=list[ActiveLinkOut], summary="Clinicians who can see your data now")
def active_clinicians(patient: Patient, db: DB) -> list[ActiveLinkOut]:
    rows = db.execute(
        select(CareLink, User).join(User, User.id == CareLink.clinician_id)
        .where(CareLink.patient_id == patient.id, CareLink.status == "active")
        .order_by(CareLink.approved_at)
    ).all()
    return [ActiveLinkOut(id=link.id, clinician=clinician_info(c), approved_at=link.approved_at) for link, c in rows]


@router.delete("/clinicians/{clinician_user_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Revoke a clinician's access immediately")
def revoke(clinician_user_id: uuid.UUID, patient: Patient, db: DB) -> Response:
    link = db.scalar(select(CareLink).where(
        CareLink.patient_id == patient.id, CareLink.clinician_id == clinician_user_id, CareLink.status == "active",
    ).with_for_update())
    if link is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That clinician doesn't have access.")
    clinician = db.get(User, clinician_user_id)
    now = utcnow()
    # One transaction: the grants disappear and the link is marked revoked together, so the very
    # next clinician request is refused (every clinician endpoint re-checks the link).
    db.execute(delete(KeyGrant).where(KeyGrant.patient_id == patient.id, KeyGrant.recipient_user_id == clinician_user_id))
    link.status, link.revoked_at = "revoked", now
    db.add(AuditEntry(patient_id=patient.id, clinician_id=clinician_user_id, clinician_display_name=clinician.display_name,
                      action="access_revoked", resource="Sharing", at=now))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/audit-log", response_model=list[AuditEntryOut], summary="Who viewed what, and when (newest first)")
def audit_log(patient: Patient, db: DB, limit: Annotated[int, Query(ge=1, le=2000)] = 500) -> list[AuditEntryOut]:
    rows = db.scalars(
        select(AuditEntry).where(AuditEntry.patient_id == patient.id)
        .order_by(AuditEntry.at.desc(), AuditEntry.id.desc()).limit(limit)
    ).all()
    return [AuditEntryOut(at=a.at, clinician_display_name=a.clinician_display_name, action=a.action, resource=a.resource)
            for a in rows]
