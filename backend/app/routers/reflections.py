"""Quick log (long press): voice reflection -> text (audio discarded) -> extracted fields.

The server stores only the end-to-end encrypted text (it can't read it) plus the structured
fields (encrypted at rest). /transcribe and /extract see audio/text transiently and store nothing.
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response, status
from sqlalchemy import select

import ml_client
from app.config import get_settings
from app.deps import DB, Patient
from app.media import AUDIO_MIME, audio_format, multipart_openapi, read_multipart_in_memory
from app.mlcalls import call_ml, call_ml_async, mark_ml_mode, pick_scenario
from app.models import CheckIn, Reflection
from app.routers.checkins import MAX_LIST, check_key_version
from app.schemas import (
    CheckInOut,
    ExtractIn,
    JournalExtraction,
    JournalItem,
    ReflectionIn,
    ReflectionOut,
    ReflectionPatch,
    TranscribeOut,
)
from app.timeutil import apply_range, aware, get_zone, utcnow

router = APIRouter(prefix="/reflections", tags=["reflections"])
journal_router = APIRouter(tags=["reflections"])


@router.post(
    "/transcribe",
    response_model=TranscribeOut,
    summary="Voice reflection -> text (audio is discarded, text is not stored)",
    openapi_extra=multipart_openapi({"audio": "Voice reflection, WAV / M4A / WebM"}, ["audio"]),
)
async def transcribe(
    request: Request,
    response: Response,
    patient: Patient,
    mock_scenario: Annotated[str | None, Query()] = None,
    x_mock_scenario: Annotated[str | None, Header()] = None,
) -> TranscribeOut:
    upload = await read_multipart_in_memory(request, {"audio": get_settings().max_audio_bytes})
    try:
        audio = upload.files.get("audio")
        if audio is None or len(audio.data) == 0:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Attach the recording as the 'audio' file field.")
        afmt = audio_format(audio)
        scenario = pick_scenario(upload.fields.get("mock_scenario"), mock_scenario, x_mock_scenario)
        result = await call_ml_async(ml_client.transcribe_reflection, audio.data, content_type=AUDIO_MIME[afmt],
                                     filename=f"reflection.{afmt}", scenario=scenario)
        mark_ml_mode(response)
        return TranscribeOut(**result)
    finally:
        upload.wipe()


@router.post("/extract", response_model=JournalExtraction,
             summary="Reflection text -> type, theme, distress, triggers, risk_flag (text is not stored)")
def extract(
    body: ExtractIn,
    response: Response,
    patient: Patient,
    mock_scenario: Annotated[str | None, Query()] = None,
    x_mock_scenario: Annotated[str | None, Header()] = None,
) -> JournalExtraction:
    scenario = pick_scenario(body.mock_scenario, mock_scenario, x_mock_scenario)
    result = call_ml(ml_client.extract_journal, body.text, scenario=scenario)
    mark_ml_mode(response)
    return JournalExtraction(**result)


@router.post("", response_model=ReflectionOut, status_code=status.HTTP_201_CREATED)
def create_reflection(body: ReflectionIn, patient: Patient, db: DB) -> ReflectionOut:
    check_key_version(body.key_version, patient.settings)
    data = body.model_dump()
    data["recorded_at"] = aware(body.recorded_at)
    reflection = Reflection(patient_id=patient.id, **data)
    db.add(reflection)
    db.commit()
    db.refresh(reflection)
    return ReflectionOut.model_validate(reflection)


@router.get("", response_model=list[ReflectionOut], summary="Your reflections, newest first")
def list_reflections(
    patient: Patient,
    db: DB,
    from_: Annotated[str | None, Query(alias="from")] = None,
    to: Annotated[str | None, Query()] = None,
    tz: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIST)] = 1000,
) -> list[ReflectionOut]:
    stmt = select(Reflection).where(Reflection.patient_id == patient.id)
    stmt = apply_range(stmt, Reflection.recorded_at, from_, to, get_zone(tz))
    rows = db.scalars(stmt.order_by(Reflection.recorded_at.desc()).limit(limit)).all()
    return [ReflectionOut.model_validate(r) for r in rows]


def _own_reflection(db, patient, reflection_id: uuid.UUID) -> Reflection:
    row = db.scalar(select(Reflection).where(Reflection.id == reflection_id, Reflection.patient_id == patient.id))
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Reflection not found.")
    return row


@router.patch("/{reflection_id}", response_model=ReflectionOut, summary="Edit an entry (sets edited_at)")
def patch_reflection(reflection_id: uuid.UUID, body: ReflectionPatch, patient: Patient, db: DB) -> ReflectionOut:
    row = _own_reflection(db, patient, reflection_id)
    changes = body.model_dump(exclude_unset=True)
    if "key_version" in changes:
        check_key_version(changes["key_version"], patient.settings)
    if "recorded_at" in changes:
        changes["recorded_at"] = aware(changes["recorded_at"])
    for name, value in changes.items():
        setattr(row, name, value)
    row.edited_at = utcnow()
    db.commit()
    db.refresh(row)
    return ReflectionOut.model_validate(row)


@router.delete("/{reflection_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_reflection(reflection_id: uuid.UUID, patient: Patient, db: DB) -> Response:
    db.delete(_own_reflection(db, patient, reflection_id))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@journal_router.get("/journal", response_model=list[JournalItem],
                    summary="Check-ins and reflections merged into one timeline, newest first")
def journal(
    patient: Patient,
    db: DB,
    from_: Annotated[str | None, Query(alias="from")] = None,
    to: Annotated[str | None, Query()] = None,
    tz: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIST)] = 1000,
) -> list[JournalItem]:
    zone = get_zone(tz)
    cstmt = apply_range(select(CheckIn).where(CheckIn.patient_id == patient.id), CheckIn.started_at, from_, to, zone)
    rstmt = apply_range(select(Reflection).where(Reflection.patient_id == patient.id), Reflection.recorded_at, from_, to, zone)
    items = [JournalItem(kind="checkin", at=c.started_at, item=CheckInOut.model_validate(c))
             for c in db.scalars(cstmt.order_by(CheckIn.started_at.desc()).limit(limit)).all()]
    items += [JournalItem(kind="reflection", at=r.recorded_at, item=ReflectionOut.model_validate(r))
              for r in db.scalars(rstmt.order_by(Reflection.recorded_at.desc()).limit(limit)).all()]
    items.sort(key=lambda i: i.at, reverse=True)
    return items[:limit]
