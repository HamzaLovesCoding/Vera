"""DELETE /me: remove the account and every row tied to it, in one transaction.

Foreign keys also cascade (ON DELETE CASCADE), but the deletes are spelled out here so it is
obvious what goes, and so nothing depends on a constraint being configured correctly.

Patients: everything — check-ins, reflections, health days, trusted contact, settings, invites,
care links (both directions), key grants (theirs and to them), and their whole audit log.

Clinicians: their account, care links, access requests and every key grant sealed to them.
Entries in patients' audit logs that record what this clinician viewed are kept for the
patient (it's the patient's record of who saw their data), but are unlinked from the deleted
account (clinician_id set to NULL; the display name shown at the time stays).
"""

from __future__ import annotations

import uuid

from sqlalchemy import delete, or_, update
from sqlalchemy.orm import Session

from app.models import (
    AuditEntry,
    CareLink,
    CheckIn,
    HealthDay,
    Invite,
    KeyGrant,
    PatientSettings,
    Reflection,
    TrustedContact,
    User,
)


def delete_account(db: Session, user: User) -> None:
    delete_user_rows(db, user.id, user.role)


def delete_user_rows(db: Session, uid: uuid.UUID, role: str) -> None:
    """Same as delete_account, by id. Needs no decryption, so it also works on rows written with
    an older DATA_ENCRYPTION_KEY (used by `python -m seed --reset`)."""
    if role == "patient":
        db.execute(delete(AuditEntry).where(AuditEntry.patient_id == uid))
        db.execute(delete(KeyGrant).where(or_(KeyGrant.patient_id == uid, KeyGrant.recipient_user_id == uid)))
        db.execute(delete(CareLink).where(or_(CareLink.patient_id == uid, CareLink.clinician_id == uid)))
        db.execute(delete(Invite).where(Invite.patient_id == uid))
        db.execute(delete(CheckIn).where(CheckIn.patient_id == uid))
        db.execute(delete(Reflection).where(Reflection.patient_id == uid))
        db.execute(delete(HealthDay).where(HealthDay.patient_id == uid))
        db.execute(delete(TrustedContact).where(TrustedContact.user_id == uid))
        db.execute(delete(PatientSettings).where(PatientSettings.user_id == uid))
    else:
        db.execute(delete(KeyGrant).where(KeyGrant.recipient_user_id == uid))
        db.execute(delete(CareLink).where(CareLink.clinician_id == uid))
        db.execute(update(AuditEntry).where(AuditEntry.clinician_id == uid).values(clinician_id=None))
    db.execute(delete(User).where(User.id == uid))
    db.commit()
