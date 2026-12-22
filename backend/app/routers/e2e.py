"""Key envelopes and journal-key rotation.

The server only stores and hands out sealed envelopes. It cannot open them:
opening needs the recipient's private key, which stays on their device.
"""
from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AccessGrant, CheckIn, JournalEntry, KeyEnvelope, User
from ..schemas import EnvelopeOut, RotateIn, RotationItem, RotationSnapshot
from ..security import active_grant_or_403, current_user, require_patient

router = APIRouter(prefix="/keys", tags=["keys"])


def check_key_version(user: User, version: int) -> None:
    # Stops a stale device writing new entries under a key a revoked clinician may still hold.
    if version != user.journal_key_version:
        raise HTTPException(409, "Your encryption key has changed. Refresh and try again.")


@router.get("/envelopes", response_model=List[EnvelopeOut])
def my_envelopes(
    patient_id: Optional[str] = Query(default=None),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> List[EnvelopeOut]:
    pid = patient_id or user.id
    if user.role == "clinician":
        active_grant_or_403(db, user, pid)
    elif pid != user.id:
        raise HTTPException(403, "Not your data")
    rows = db.query(KeyEnvelope).filter_by(patient_id=pid, recipient_id=user.id).all()
    return [EnvelopeOut(patient_id=r.patient_id, key_version=r.key_version, sealed_key=r.sealed_key) for r in rows]


@router.get("/rotation-items", response_model=RotationSnapshot)
def rotation_items(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> RotationSnapshot:
    """Rotation needs all encrypted records, including ones outside the journal display limits."""
    def items(model) -> List[RotationItem]:
        rows = (
            db.query(model.id, model.e2e_ciphertext, model.e2e_nonce, model.e2e_key_version)
            .filter(model.patient_id == user.id, model.e2e_ciphertext.isnot(None))
        )
        return [
            RotationItem(id=row.id, ciphertext=row.e2e_ciphertext, nonce=row.e2e_nonce, key_version=row.e2e_key_version)
            for row in rows
        ]

    return RotationSnapshot(entries=items(JournalEntry), checkins=items(CheckIn))


@router.post("/rotate", status_code=204)
def rotate(body: RotateIn, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> None:
    """Swap in a new journal key and re-encrypted copies of every E2E item, atomically.

    Called by the phone right after it revokes a clinician. The revoked
    clinician may have cached the old key; after rotation nothing stored on the
    server is readable with it.
    """
    db.refresh(user, with_for_update=True)
    if body.new_version != user.journal_key_version + 1:
        raise HTTPException(409, "Key version out of date. Refresh and try again.")

    active = {
        g.clinician_id
        for g in db.query(AccessGrant).filter_by(patient_id=user.id, status="active").all()
    }
    recipients = {e.recipient_id for e in body.envelopes}
    if len(recipients) != len(body.envelopes):
        raise HTTPException(422, "Duplicate envelope recipient")
    if user.id not in recipients:
        raise HTTPException(422, "Missing your own envelope for the new key")
    if recipients - {user.id} != active:
        raise HTTPException(409, "Envelopes must cover exactly your currently approved clinicians")

    entries = {e.id: e for e in db.query(JournalEntry).filter_by(patient_id=user.id).all()}
    checkins = {
        c.id: c
        for c in db.query(CheckIn).filter_by(patient_id=user.id).all()
        if c.e2e_ciphertext is not None
    }
    for items, rows in ((body.entries, entries), (body.checkins, checkins)):
        if len(items) != len(rows) or {i.id for i in items} != set(rows):
            raise HTTPException(409, "Every encrypted item must be re-encrypted. Refresh and try again.")
        # An edit replaces the nonce but keeps the ID. Never overwrite a newer edit.
        if any(i.previous_nonce != rows[i.id].e2e_nonce for i in items):
            raise HTTPException(409, "Journal changed during rotation. Refresh and try again.")

    for item in body.entries:
        e = entries[item.id]
        e.e2e_ciphertext, e.e2e_nonce, e.e2e_key_version = item.ciphertext, item.nonce, body.new_version
    for item in body.checkins:
        c = checkins[item.id]
        c.e2e_ciphertext, c.e2e_nonce, c.e2e_key_version = item.ciphertext, item.nonce, body.new_version

    db.query(KeyEnvelope).filter_by(patient_id=user.id).delete()
    for env in body.envelopes:
        db.add(
            KeyEnvelope(
                patient_id=user.id, recipient_id=env.recipient_id, key_version=body.new_version, sealed_key=env.sealed_key
            )
        )
    user.journal_key_version = body.new_version
    db.commit()
