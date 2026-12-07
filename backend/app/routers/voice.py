"""Teach Vera my voice: so the patient's own voice isn't reported as someone else talking.

The recording is passed to the ML service in memory and dropped. Only the resulting numbers (the
voiceprint) are kept, encrypted at rest, and sent with each check-in's audio.
"""
from __future__ import annotations

import base64
import binascii
import io
import wave
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session

import ml_client
from ..db import get_db
from ..models import User, VoicePrint
from ..schemas import VoiceEnrollIn
from ..security import require_patient

router = APIRouter(prefix="/voice", tags=["voice"])

MIN_SECONDS = 8.0


def voiceprint_for(db: Session, patient_id: str) -> Optional[List[float]]:
    row = db.get(VoicePrint, patient_id)
    return list(row.data["vector"]) if row else None


def _wav_seconds(audio: bytes) -> Optional[float]:
    try:
        with wave.open(io.BytesIO(audio)) as w:
            return w.getnframes() / float(w.getframerate())
    except (wave.Error, EOFError, ZeroDivisionError):
        return None


@router.get("")
def status(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> Dict[str, bool]:
    return {"enrolled": db.get(VoicePrint, user.id) is not None}


@router.post("/enroll")
def enroll(body: VoiceEnrollIn, user: User = Depends(require_patient), db: Session = Depends(get_db)):
    try:
        audio = base64.b64decode(body.audio_b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "audio_b64 must be standard base64")
    seconds = _wav_seconds(audio) if body.audio_mime in ("audio/wav", "audio/x-wav") else None
    if seconds is not None and seconds < MIN_SECONDS:
        raise HTTPException(422, "Need at least 8 seconds of speech")
    try:
        out = ml_client.enroll_voice(audio, body.audio_mime)
    except ml_client.MLUnavailable:
        raise HTTPException(503, "Voice setup is unavailable right now")
    finally:
        del audio
    data = {"vector": out.voiceprint, "consistency": out.consistency}
    row = db.get(VoicePrint, user.id)
    if row:
        row.data = data
    else:
        db.add(VoicePrint(patient_id=user.id, data=data))
    db.commit()
    # Low consistency usually means a noisy room or more than one voice; the app suggests trying again.
    return {"enrolled": True, "consistency": out.consistency}


@router.delete("", status_code=204)
def forget(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> Response:
    db.query(VoicePrint).filter_by(patient_id=user.id).delete()
    db.commit()
    return Response(status_code=204)
