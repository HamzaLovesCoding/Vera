"""Journal keys (JK). The server only stores sealed copies; it can never open them."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from app import e2e
from app.deps import DB, CurrentUser, Patient, audit
from app.models import CareLink, KeyGrant, PatientSettings, User
from app.schemas import JournalGrantOut, NewJournalKeyIn, NewJournalKeyOut, RecipientOut

router = APIRouter(prefix="/keys", tags=["journal keys"])


def active_clinician_ids(db, patient_id) -> set:
    return set(db.scalars(
        select(CareLink.clinician_id).where(CareLink.patient_id == patient_id, CareLink.status == "active")
    ).all())


@router.get("/journal", response_model=list[JournalGrantOut],
            summary="Your sealed journal keys (patients: your own; clinicians: for actively linked patients)")
def my_grants(user: CurrentUser, db: DB) -> list[JournalGrantOut]:
    if user.role == "patient":
        rows = db.scalars(
            select(KeyGrant).where(KeyGrant.patient_id == user.id, KeyGrant.recipient_user_id == user.id)
            .order_by(KeyGrant.key_version)
        ).all()
        return [JournalGrantOut(key_version=g.key_version, sealed_key=g.sealed_key, patient_id=g.patient_id) for g in rows]

    rows = db.execute(
        select(KeyGrant, User)
        .join(CareLink, (CareLink.patient_id == KeyGrant.patient_id) & (CareLink.clinician_id == user.id)
              & (CareLink.status == "active"))
        .join(User, User.id == KeyGrant.patient_id)
        .where(KeyGrant.recipient_user_id == user.id)
        .order_by(KeyGrant.patient_id, KeyGrant.key_version)
    ).all()
    for patient in {p.id: p for _, p in rows}.values():
        audit(db, patient=patient, clinician=user, action="downloaded_keys", resource="Journal keys")
    db.commit()
    return [JournalGrantOut(key_version=g.key_version, sealed_key=g.sealed_key, patient_id=g.patient_id) for g, _ in rows]


@router.post("/journal", response_model=NewJournalKeyOut, status_code=status.HTTP_201_CREATED,
             summary="Upload a new journal key version (first one, or a rotation after a revoke)")
def new_key_version(body: NewJournalKeyIn, patient: Patient, db: DB) -> NewJournalKeyOut:
    # Lock the settings row so two rotations can't race each other.
    settings = db.scalar(select(PatientSettings).where(PatientSettings.user_id == patient.id).with_for_update())
    expected = settings.current_key_version + 1
    if body.key_version != expected:
        raise HTTPException(status.HTTP_409_CONFLICT,
                            f"key_version must be {expected} (your current version + 1).")
    recipients = [g.recipient_user_id for g in body.grants]
    if len(set(recipients)) != len(recipients):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Each recipient can only appear once.")
    if patient.id not in recipients:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Include a grant sealed to your own public key.")
    allowed = active_clinician_ids(db, patient.id) | {patient.id}
    if any(r not in allowed for r in recipients):
        raise HTTPException(status.HTTP_403_FORBIDDEN,
                            "Journal keys can only be shared with yourself and clinicians you've approved.")
    for g in body.grants:
        db.add(KeyGrant(patient_id=patient.id, recipient_user_id=g.recipient_user_id,
                        key_version=body.key_version, sealed_key=g.sealed_key))
    settings.current_key_version = body.key_version
    db.commit()
    return NewJournalKeyOut(key_version=body.key_version, current_key_version=body.key_version,
                            recipient_user_ids=recipients)


@router.get("/recipients", response_model=list[RecipientOut],
            summary="You and your active clinicians, with public keys, for sealing a new key version")
def recipients(patient: Patient, db: DB) -> list[RecipientOut]:
    people = [patient] + list(db.scalars(
        select(User).join(CareLink, CareLink.clinician_id == User.id)
        .where(CareLink.patient_id == patient.id, CareLink.status == "active")
        .order_by(CareLink.approved_at)
    ).all())
    return [RecipientOut(user_id=u.id, display_name=u.display_name, role=u.role, public_key=u.public_key,
                         fingerprint=e2e.fingerprint(u.public_key)) for u in people]
