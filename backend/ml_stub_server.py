"""Example ML service for Vera — serves the ml_client mocks over HTTP, matching docs/ML_CONTRACT.md.

Use it to test the backend's real HTTP path (USE_MOCK_ML=false) end to end, and as a starting
template for the real ML service: keep the routes, field names and response shapes, and replace
each `run_mock(...)` call with your model.

Run (from the backend folder, in a second terminal):

    uvicorn ml_stub_server:app --port 8001

then start the backend with USE_MOCK_ML=false and ML_BASE_URL=http://localhost:8001.

Rules the real service must keep:
* Never write raw audio or images to disk (no temp files, no caches, no logging of bytes).
  Starlette normally moves uploads bigger than 1 MB to a temporary FILE; the line below keeps
  them in memory instead.
* Never log transcripts or reflection text.
* Answer with exactly the JSON shapes below (extra fields are ignored; missing ones are errors).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile, status
from pydantic import BaseModel, Field
from starlette.formparsers import MultiPartParser

import ml_client

# Keep uploads in memory (default would spool anything over 1 MB to a temp file on disk).
# BodyLimit below refuses anything bigger than this before it is read, so nothing can spill over.
MultiPartParser.spool_max_size = 64 * 1024 * 1024
MAX_BODY_BYTES = 25 * 1024 * 1024


class BodyLimit:
    """Refuse request bodies over MAX_BODY_BYTES, and uploads with no Content-Length (pure ASGI)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["method"] == "POST":
            headers = dict(scope.get("headers", []))
            length = headers.get(b"content-length", b"")
            is_upload = headers.get(b"content-type", b"").startswith(b"multipart/")
            if (length.isdigit() and int(length) > MAX_BODY_BYTES) or (is_upload and not length.isdigit()):
                code = 413 if length.isdigit() else 411
                await send({"type": "http.response.start", "status": code,
                            "headers": [(b"content-type", b"application/json")]})
                await send({"type": "http.response.body", "body": b'{"detail": "request body too large or not sized"}'})
                return
        await self.app(scope, receive, send)


app = FastAPI(title="Vera ML stub", version="1", summary="Serves the Vera mock ML results over HTTP (docs/ML_CONTRACT.md)")
app.add_middleware(BodyLimit)


def run_mock(fn, *args, **kwargs):
    """Call one of ml_client's mock_* functions (they always return mocks). Replace with your model."""
    try:
        return fn(*args, **kwargs)
    except ml_client.UnknownScenarioError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, exc.message)
    except ml_client.MLUnavailableError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, exc.message)


def scenario_header(x_mock_scenario: Annotated[str | None, Header()] = None) -> str | None:
    """The backend forwards a demo's forced scenario in this header. A real service ignores it."""
    return x_mock_scenario or None


Scenario = Annotated[str | None, Depends(scenario_header)]

AUDIO_TYPES = {"audio/wav", "audio/x-wav", "audio/wave", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac", "audio/webm"}
IMAGE_TYPES = {"image/jpeg", "image/png"}


async def read_upload(upload: UploadFile, allowed: set[str], max_bytes: int) -> bytes:
    if (upload.content_type or "").split(";")[0].lower() not in allowed:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, f"unsupported content type {upload.content_type}")
    data = await upload.read()
    if len(data) > max_bytes:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "file too large")
    return data


class ContextIn(BaseModel):
    transcript: str = Field(max_length=5000)


class ExtractIn(BaseModel):
    text: str = Field(max_length=20000)


class InsightsIn(BaseModel):
    patient_id: str
    history: dict


@app.get("/v1/health")
def health() -> dict:
    return {"status": "ok", "kind": "stub"}


@app.post("/v1/analyze/audio", response_model=ml_client.AudioResult)
async def analyze_audio(scenario: Scenario, audio: Annotated[UploadFile, File(description="wav / m4a (audio/mp4) / webm, <= 15 s")]):
    data = await read_upload(audio, AUDIO_TYPES, 12_000_000)
    try:
        return run_mock(ml_client.mock_analyze_audio, data, scenario=scenario)
    finally:
        del data


@app.post("/v1/analyze/context", response_model=ml_client.ContextResult)
def analyze_context(body: ContextIn, scenario: Scenario):
    return run_mock(ml_client.mock_analyze_context, body.transcript, scenario=scenario)


@app.post("/v1/analyze/vision", response_model=ml_client.VisionResult)
async def analyze_vision(scenario: Scenario, image: Annotated[UploadFile, File(description="jpeg / png, one frame")]):
    data = await read_upload(image, IMAGE_TYPES, 8_000_000)
    try:
        return run_mock(ml_client.mock_analyze_vision, data, scenario=scenario)
    finally:
        del data


@app.post("/v1/reflections/transcribe", response_model=ml_client.TranscriptionResult)
async def transcribe(scenario: Scenario, audio: Annotated[UploadFile, File(description="wav / m4a (audio/mp4) / webm")]):
    data = await read_upload(audio, AUDIO_TYPES, 12_000_000)
    try:
        return run_mock(ml_client.mock_transcribe_reflection, data, scenario=scenario)
    finally:
        del data


@app.post("/v1/journal/extract", response_model=ml_client.JournalExtraction)
def extract(body: ExtractIn, scenario: Scenario):
    return run_mock(ml_client.mock_extract_journal, body.text, scenario=scenario)


@app.post("/v1/insights", response_model=ml_client.Insights)
def insights(body: InsightsIn, scenario: Scenario):
    return run_mock(ml_client.mock_get_insights, body.patient_id, body.history, scenario=scenario)
