from __future__ import annotations

import base64
import binascii
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from sqlalchemy.orm import Session

import ml_client
from ..db import get_db
from ..models import CheckIn, InsightsCache, User, utcnow
from ..schemas import AnalyzeIn, CheckInIn, CheckInOut, CheckInPatch, E2EBlob
from ..security import require_patient
from .coping import learn_from_rating
from .e2e import check_key_version
from .voice import voiceprint_for

router = APIRouter(prefix="/checkins", tags=["checkins"])


def _decode(b64: str, what: str) -> bytes:
    try:
        return base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, f"{what} must be standard base64")


@router.post("/analyze")
def analyze(
    body: AnalyzeIn,
    user: User = Depends(require_patient),
    db: Session = Depends(get_db),
    x_mock_scenario: Optional[str] = Header(default=None),
    x_mock_vision: Optional[str] = Header(default=None),
) -> Dict[str, Any]:
    """Run a check-in through the ML interface and return the results.

    Audio and image arrive as base64 in the JSON body, so they only ever live in
    this process's memory (multipart uploads can spill to a temp file on disk).
    They are passed to ml_client and dropped when this function returns. Nothing
    from this request is written to the database or the logs.
    """
    if not body.audio_b64 and not body.image_b64:
        raise HTTPException(422, "Send audio_b64, image_b64 or both")
    audio = _decode(body.audio_b64, "audio_b64") if body.audio_b64 else None
    image = _decode(body.image_b64, "image_b64") if body.image_b64 else None
    out: Dict[str, Any] = {"audio": None, "context": None, "vision": None, "unavailable": []}

    if audio is not None:
        try:
            a = ml_client.analyze_audio(
                audio, body.audio_mime, scenario=x_mock_scenario, voiceprint=voiceprint_for(db, user.id)
            )
            out["audio"] = a.model_dump()
            if a.speech_detected and a.transcript.strip():
                try:
                    out["context"] = ml_client.analyze_context(a.transcript, scenario=x_mock_scenario).model_dump()
                except ml_client.MLUnavailable:
                    out["unavailable"].append("context")
        except ml_client.MLUnavailable:
            out["unavailable"].append("audio")

    if image is not None:
        try:
            out["vision"] = ml_client.analyze_vision(image, body.image_mime, scenario=x_mock_vision).model_dump()
        except ml_client.MLUnavailable:
            out["unavailable"].append("vision")

    del audio, image
    return out


def _out(c: CheckIn) -> CheckInOut:
    d = c.data or {}
    transcript = (
        E2EBlob(ciphertext=c.e2e_ciphertext, nonce=c.e2e_nonce, key_version=c.e2e_key_version)
        if c.e2e_ciphertext and c.e2e_nonce and c.e2e_key_version
        else None
    )
    return CheckInOut(
        id=c.id,
        created_at=c.created_at,
        distress_before=d.get("distress_before"),
        distress_after=d.get("distress_after"),
        speech_detected=d.get("speech_detected"),
        source_label=d.get("source_label"),
        own_voice=d.get("own_voice"),
        threat=d.get("threat"),
        vision_confident=d.get("vision_confident"),
        grounding_completed=bool(d.get("grounding_completed")),
        breathing_completed=bool(d.get("breathing_completed")),
        coping_strategy=(d.get("coping") or {}).get("strategy"),
        coping_rating=(d.get("coping") or {}).get("rating"),
        transcript=transcript,
        is_synthetic=c.is_synthetic,
    )


@router.post("", response_model=CheckInOut, status_code=201)
def create(body: CheckInIn, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> CheckInOut:
    c = CheckIn(
        patient_id=user.id,
        created_at=body.occurred_at or utcnow(),
        data=body.model_dump(exclude={"occurred_at", "transcript"}),
    )
    db.refresh(user, with_for_update=True)
    if body.transcript:
        check_key_version(user, body.transcript.key_version)
        c.e2e_ciphertext = body.transcript.ciphertext
        c.e2e_nonce = body.transcript.nonce
        c.e2e_key_version = body.transcript.key_version
    db.add(c)
    db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    db.commit()
    cp = body.coping
    if cp and cp.rating:
        learn_from_rating(db, user.id, cp.strategy, cp.x, cp.rating)
    return _out(c)


@router.get("", response_model=List[CheckInOut])
def list_checkins(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> List[CheckInOut]:
    rows = db.query(CheckIn).filter_by(patient_id=user.id).order_by(CheckIn.created_at.desc()).limit(500).all()
    return [_out(c) for c in rows]


def _own(db: Session, user: User, checkin_id: str) -> CheckIn:
    c = db.get(CheckIn, checkin_id)
    if c is None or c.patient_id != user.id:
        raise HTTPException(404, "Check-in not found")
    return c


@router.patch("/{checkin_id}", response_model=CheckInOut)
def patch(
    checkin_id: str, body: CheckInPatch, user: User = Depends(require_patient), db: Session = Depends(get_db)
) -> CheckInOut:
    db.refresh(user, with_for_update=True)
    c = _own(db, user, checkin_id)
    data = dict(c.data)
    data.update(body.model_dump(exclude_none=True))
    c.data = data
    db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    db.commit()
    return _out(c)


@router.delete("/{checkin_id}", status_code=204)
def delete(checkin_id: str, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> Response:
    db.refresh(user, with_for_update=True)
    db.delete(_own(db, user, checkin_id))
    db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    db.commit()
    return Response(status_code=204)
