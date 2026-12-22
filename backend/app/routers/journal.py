from __future__ import annotations

import base64
import binascii
from datetime import timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from sqlalchemy.orm import Session

import ml_client
from ..db import get_db
from ..models import CheckIn, InsightsCache, JournalEntry, User, utcnow
from ..schemas import E2EBlob, EntryIn, EntryOut, EntryPatch, ExtractIn, TranscribeIn
from ..security import require_patient
from .checkins import _out as checkin_out
from .e2e import check_key_version

router = APIRouter(prefix="/journal", tags=["journal"])

# A quick log is linked to the latest check-in only if it was this recent. Older
# than that, it's probably about something else.
LINK_CHECKIN_WITHIN = timedelta(hours=2)


@router.post("/transcribe")
def transcribe(
    body: TranscribeIn,
    user: User = Depends(require_patient),
    x_mock_scenario: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    """Voice reflection -> text. The audio is held in memory only and dropped on return.

    The text is returned to the phone and NOT stored here. The phone encrypts it
    and saves the ciphertext with POST /journal/entries.
    """
    try:
        audio = base64.b64decode(body.audio_b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "audio_b64 must be standard base64")
    try:
        result = ml_client.transcribe_reflection(audio, body.audio_mime, scenario=x_mock_scenario)
    except ml_client.MLUnavailable:
        raise HTTPException(503, "Transcription is unavailable right now")
    finally:
        del audio
    return result.model_dump()


@router.post("/extract")
def extract(body: ExtractIn, user: User = Depends(require_patient)) -> Dict[str, Any]:
    """Text -> structured fields. The text is not stored or logged."""
    try:
        return ml_client.extract_journal(body.text).model_dump()
    except ml_client.MLUnavailable:
        raise HTTPException(503, "Extraction is unavailable right now")


def _out(e: JournalEntry) -> EntryOut:
    return EntryOut(
        id=e.id,
        occurred_at=e.occurred_at,
        created_at=e.created_at,
        updated_at=e.updated_at,
        fields=e.fields,
        text=E2EBlob(ciphertext=e.e2e_ciphertext, nonce=e.e2e_nonce, key_version=e.e2e_key_version),
        latest_checkin=checkin_out(e.checkin).model_copy(update={"transcript": None}) if e.checkin else None,
        is_synthetic=e.is_synthetic,
    )


def _latest_checkin(db: Session, patient_id: str, at) -> Optional[CheckIn]:
    return (
        db.query(CheckIn)
        .filter(
            CheckIn.patient_id == patient_id,
            CheckIn.created_at <= at,
            CheckIn.created_at >= at - LINK_CHECKIN_WITHIN,
        )
        .order_by(CheckIn.created_at.desc())
        .first()
    )


@router.post("/entries", response_model=EntryOut, status_code=201)
def create(body: EntryIn, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> EntryOut:
    db.refresh(user, with_for_update=True)
    check_key_version(user, body.text.key_version)
    now = utcnow()
    occurred = body.occurred_at or now
    latest = _latest_checkin(db, user.id, occurred)
    e = JournalEntry(
        patient_id=user.id,
        checkin_id=latest.id if latest else None,
        occurred_at=occurred,
        created_at=now,
        updated_at=now,
        fields=body.fields.model_dump(),
        e2e_ciphertext=body.text.ciphertext,
        e2e_nonce=body.text.nonce,
        e2e_key_version=body.text.key_version,
    )
    db.add(e)
    db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    db.commit()
    return _out(e)


@router.get("/entries", response_model=List[EntryOut])
def list_entries(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> List[EntryOut]:
    rows = (
        db.query(JournalEntry)
        .filter_by(patient_id=user.id)
        .order_by(JournalEntry.occurred_at.desc())
        .limit(1000)
        .all()
    )
    return [_out(e) for e in rows]


def _own(db: Session, user: User, entry_id: str) -> JournalEntry:
    e = db.get(JournalEntry, entry_id)
    if e is None or e.patient_id != user.id:
        raise HTTPException(404, "Entry not found")
    return e


@router.patch("/entries/{entry_id}", response_model=EntryOut)
def patch(
    entry_id: str, body: EntryPatch, user: User = Depends(require_patient), db: Session = Depends(get_db)
) -> EntryOut:
    db.refresh(user, with_for_update=True)
    e = _own(db, user, entry_id)
    if body.fields is not None:
        e.fields = body.fields.model_dump()
    if body.text is not None:
        check_key_version(user, body.text.key_version)
        e.e2e_ciphertext, e.e2e_nonce, e.e2e_key_version = body.text.ciphertext, body.text.nonce, body.text.key_version
    if body.occurred_at is not None:
        e.occurred_at = body.occurred_at
        e.checkin = _latest_checkin(db, user.id, e.occurred_at)
    e.updated_at = utcnow()
    db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    db.commit()
    return _out(e)


@router.delete("/entries/{entry_id}", status_code=204)
def delete(entry_id: str, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> Response:
    db.refresh(user, with_for_update=True)
    db.delete(_own(db, user, entry_id))
    db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    db.commit()
    return Response(status_code=204)
