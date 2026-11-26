"""Check-ins (single press). /analyze handles raw audio + image IN MEMORY and stores nothing."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from sqlalchemy import select

import ml_client
from app.config import get_settings
from app.deps import DB, Patient
from app.media import AUDIO_MIME, IMAGE_MIME, audio_format, image_format, multipart_openapi, read_multipart_in_memory
from app.mlcalls import call_ml_async, mark_ml_mode, pick_scenario
from app.models import CheckIn, PatientSettings
from app.schemas import AnalyzeOut, CheckInIn, CheckInOut, CheckInPatch
from app.timeutil import apply_range, aware, get_zone

router = APIRouter(prefix="/checkins", tags=["check-ins"])

MAX_LIST = 2000


def check_key_version(version: int | None, settings: PatientSettings) -> None:
    if version is None:
        return
    if settings.current_key_version == 0:
        raise HTTPException(status.HTTP_409_CONFLICT, "Set up your journal key first (POST /api/v1/keys/journal).")
    if not 1 <= version <= settings.current_key_version:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT,
                            f"key_version must be between 1 and {settings.current_key_version}.")


@router.post(
    "/analyze",
    response_model=AnalyzeOut,
    summary="Analyze the last ~15 s of audio and one camera frame (nothing is stored)",
    openapi_extra=multipart_openapi(
        {"audio": "Up to ~15 s, WAV / M4A / WebM", "image": "Optional camera frame, JPEG / PNG"}, ["audio"]
    ),
)
async def analyze(
    request: Request,
    response: Response,
    patient: Patient,
    mock_scenario: Annotated[str | None, Query(description="Demo only; see docs/ML_CONTRACT.md")] = None,
    x_mock_scenario: Annotated[str | None, Header()] = None,
) -> AnalyzeOut:
    s = get_settings()
    upload = await read_multipart_in_memory(request, {"audio": s.max_audio_bytes, "image": s.max_image_bytes})
    try:
        audio = upload.files.get("audio")
        if audio is None or len(audio.data) == 0:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Attach the audio clip as the 'audio' file field.")
        afmt = audio_format(audio)
        image = upload.files.get("image")
        ifmt = image_format(image) if image is not None and len(image.data) > 0 else None
        scenario = pick_scenario(upload.fields.get("mock_scenario"), mock_scenario, x_mock_scenario)

        audio_result = await call_ml_async(ml_client.analyze_audio, audio.data, content_type=AUDIO_MIME[afmt],
                                           filename=f"checkin.{afmt}", scenario=scenario)
        context_result = None
        # Context check only for real speech that wasn't the wearer's own voice.
        if audio_result["speech_detected"] and not audio_result["own_voice"] and audio_result["transcript"]:
            context_result = await call_ml_async(ml_client.analyze_context, audio_result["transcript"], scenario=scenario)
        vision_result = None
        if ifmt is not None:
            vision_result = await call_ml_async(ml_client.analyze_vision, image.data, content_type=IMAGE_MIME[ifmt],
                                                filename=f"frame.{'jpg' if ifmt == 'jpeg' else ifmt}", scenario=scenario)
        mark_ml_mode(response)
        return AnalyzeOut(audio=audio_result, context=context_result, vision=vision_result)
    finally:
        upload.wipe()  # raw media is gone once the response is built


@router.post("", response_model=CheckInOut, status_code=status.HTTP_201_CREATED)
def create_checkin(body: CheckInIn, patient: Patient, db: DB) -> CheckInOut:
    settings = patient.settings
    data = body.model_dump()
    if body.transcript_ciphertext is not None:
        if not settings.save_context_transcripts:
            raise HTTPException(status.HTTP_409_CONFLICT,
                                "Saving check-in transcripts is turned off in settings, so the transcript wasn't saved.")
        check_key_version(body.key_version, settings)
    else:
        data["key_version"] = None
    data["started_at"] = aware(body.started_at)
    checkin = CheckIn(patient_id=patient.id, **data)
    db.add(checkin)
    db.commit()
    db.refresh(checkin)
    return CheckInOut.model_validate(checkin)


@router.get("", response_model=list[CheckInOut], summary="Your check-ins, newest first")
def list_checkins(
    patient: Patient,
    db: DB,
    from_: Annotated[str | None, Query(alias="from", description="Date (2026-11-01) or ISO date-time")] = None,
    to: Annotated[str | None, Query(description="Date (whole day included) or ISO date-time")] = None,
    tz: Annotated[str | None, Query(description="Time zone for plain dates (default DEFAULT_TIMEZONE)")] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIST)] = 1000,
) -> list[CheckInOut]:
    stmt = select(CheckIn).where(CheckIn.patient_id == patient.id)
    stmt = apply_range(stmt, CheckIn.started_at, from_, to, get_zone(tz))
    rows = db.scalars(stmt.order_by(CheckIn.started_at.desc()).limit(limit)).all()
    return [CheckInOut.model_validate(r) for r in rows]


def _own_checkin(db, patient, checkin_id: uuid.UUID) -> CheckIn:
    checkin = db.scalar(select(CheckIn).where(CheckIn.id == checkin_id, CheckIn.patient_id == patient.id))
    if checkin is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Check-in not found.")
    return checkin


@router.patch("/{checkin_id}", response_model=CheckInOut)
def patch_checkin(checkin_id: uuid.UUID, body: CheckInPatch, patient: Patient, db: DB) -> CheckInOut:
    checkin = _own_checkin(db, patient, checkin_id)
    for name, value in body.model_dump(exclude_unset=True).items():
        if name == "grounding_completed" and value is None:
            continue
        setattr(checkin, name, value)
    db.commit()
    db.refresh(checkin)
    return CheckInOut.model_validate(checkin)


@router.delete("/{checkin_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete one check-in (extension)")
def delete_checkin(checkin_id: uuid.UUID, patient: Patient, db: DB) -> Response:
    db.delete(_own_checkin(db, patient, checkin_id))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
