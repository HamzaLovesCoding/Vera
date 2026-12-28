"""The ONLY place the backend talks to ML models.

Every ML feature in Vera goes through one of the functions below. With
USE_MOCK_ML=true they return realistic mock data (see ml_mocks.py). With
USE_MOCK_ML=false they POST JSON to the ML service at ML_BASE_URL.

The exact request/response JSON for each endpoint is in docs/ML_CONTRACT.md.
The pydantic models in this file are the source of truth for that contract:
real responses are validated against them, so a shape mismatch fails loudly
here instead of showing the patient something half-parsed.

Run `python ml_client.py --schema` to print the JSON Schemas (also saved in
docs/ml_contract.schema.json).
"""
from __future__ import annotations

import base64
import logging
import re
import sys
from datetime import date, datetime
from typing import Any, Dict, List, Literal, Optional, Type, TypeVar

import httpx
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, ValidationError

from app.config import settings

log = logging.getLogger("vera.ml")

# --------------------------------------------------------------------------
# Contract models
# --------------------------------------------------------------------------

SourceLabel = Literal[
    "none",           # no speech
    "tv",
    "phone_speaker",  # speakerphone, video call, voice message
    "radio_music",    # radio, podcast, song lyrics
    "person_nearby",  # someone in the same room
    "next_room",      # muffled, through a wall or door
    "user",           # the wearer's own voice
    "unknown",
]


class AudioResult(BaseModel):
    speech_detected: bool
    transcript: str = Field(description="Exact words heard. Empty string if no speech.")
    source_label: SourceLabel
    own_voice: bool
    confidence: float = Field(ge=0, le=1)


class ContextResult(BaseModel):
    neutral_reading: str = Field(description="One or two calm, factual sentences.")
    directed_at_user: Literal["yes", "no", "unclear"]
    threat: Literal["none", "unclear", "possible"]
    confidence: float = Field(ge=0, le=1)


class DetectedObject(BaseModel):
    label: str
    confidence: float = Field(ge=0, le=1)


class VisionResult(BaseModel):
    description: str
    objects: List[DetectedObject]
    confidence: float = Field(ge=0, le=1)
    models_agree: bool = Field(description="Whether the vision models in the ensemble agree.")


class ReflectionTranscript(BaseModel):
    text: str


class JournalExtraction(BaseModel):
    type: Literal["voice", "vision", "misreading", "other"]
    theme: str
    distress: int = Field(ge=1, le=5)
    triggers: List[str]
    risk_flag: bool


class BaselineFlag(BaseModel):
    title: str
    detail: str


class TriggerCount(BaseModel):
    trigger: str
    count: int


class CopingStat(BaseModel):
    strategy: str
    suggested: int
    rated: int
    help_rate: Optional[float] = Field(description="Mean rating, helped=1, a little=0.5, no=0. null if never rated.")


class EarlySignal(BaseModel):
    """One thing Vera tracks: the last two weeks next to this person's usual."""

    key: str
    area: str
    recent: float
    usual: float
    n_recent: int
    n_usual: int
    changed: bool
    label: Optional[str] = Field(default=None, description="The theme's name, for key 'theme'.")


class EarlySigns(BaseModel):
    """Changes from the patient's own usual. Not a relapse prediction, and never a probability (docs/DECISIONS.md D56)."""

    status: Literal["not_enough_data", "usual", "one_change", "several_changes"]
    recent_days: int
    usual_days: int
    signals: List[EarlySignal]


class Insights(BaseModel):
    baseline_flags: List[BaselineFlag]
    top_triggers: List[TriggerCount]
    distress_change: Optional[float] = Field(
        description="Mean (after - before) distress across check-ins in the window. "
        "Negative means distress went down. null if no check-ins."
    )
    coping: List[CopingStat] = Field(default_factory=list, description="How each suggested strategy was rated.")
    early_signs: Optional[EarlySigns] = Field(
        default=None, description="null from an ML service that doesn't have it yet."
    )
    generated_at: datetime


# ---- coping coach --------------------------------------------------------
# The ML service keeps no state: Vera stores each patient's model (encrypted) and
# sends it with every call. The app has the wording for each strategy id.

COPING_STRATEGIES = ["breathe_more", "hum", "grounding", "music", "reach_out", "postpone", "check_reminder"]
CopingRating = Literal["helped", "a_little", "no"]


class CopingContext(BaseModel):
    hour: int = Field(ge=0, le=23, description="Local hour of the check-in.")
    at_home: Optional[bool] = None
    sleep_hours: Optional[float] = None
    people_nearby: Optional[bool] = None
    others_talking: Optional[bool] = None
    noisy: Optional[bool] = None
    earbuds: Optional[bool] = None
    check_shown: Optional[bool] = None


class BreathingPlan(BaseModel):
    inhale_ms: int
    exhale_ms: int
    cycles: int


class CopingSuggestion(BaseModel):
    strategy: Optional[str] = Field(description="A strategy id, or null if none is approved and usable right now.")
    propensity: Optional[float] = Field(ge=0, le=1)
    x: List[float] = Field(description="The context features the choice was made on; sent back with the rating.")
    model: Dict[str, Any] = Field(description="The patient's model. Vera saves it; the ML service keeps nothing.")
    breathing: BreathingPlan


class CopingModel(BaseModel):
    model: Dict[str, Any]


class VoiceEnrollment(BaseModel):
    model_config = ConfigDict(strict=True, hide_input_in_errors=True)

    voiceprint: List[FiniteFloat] = Field(
        min_length=192, max_length=192, description="Numbers describing how the patient's voice sounds. Never audio."
    )
    windows: int = Field(ge=1)
    consistency: FiniteFloat


# Structured data sent with get_insights. The ML service has no database access:
# it only ever sees what is in this payload, and only if the patient turned on analysis.
class InsightsCheckIn(BaseModel):
    at: datetime
    distress_before: Optional[int]
    distress_after: Optional[int]
    speech_detected: Optional[bool]
    source_label: Optional[str]


class InsightsEntry(BaseModel):
    at: datetime
    type: str
    theme: str
    distress: int
    triggers: List[str]


class InsightsHealthDay(BaseModel):
    day: date
    sleep_hours: Optional[float] = None
    resting_hr: Optional[float] = None
    hrv_ms: Optional[float] = None
    steps: Optional[int] = None


class InsightsCoping(BaseModel):
    at: datetime
    strategy: str
    rating: Optional[CopingRating] = None
    hour: Optional[int] = None
    people_nearby: Optional[bool] = None


class InsightsInput(BaseModel):
    window_days: int
    checkins: List[InsightsCheckIn]
    entries: List[InsightsEntry]
    health: List[InsightsHealthDay]
    coping: List[InsightsCoping] = Field(default_factory=list)


class MLUnavailable(Exception):
    """The ML service could not be reached or returned something invalid."""


# --------------------------------------------------------------------------
# Language guard
# --------------------------------------------------------------------------
# Free text from the ML service is shown to patients. Vera reports what sensors
# detected and never judges the experience, so any model text that slips into
# judging or diagnosing is replaced before it reaches the phone. Keep in sync
# with docs/LANGUAGE.md and mobile/scripts/check-copy.mjs.
_BANNED = re.compile(
    r"\b(not real|isn['’]?t real|wasn['’]?t real|aren['’]?t real|weren['’]?t real|imagin\w*|hallucinat\w*|"
    r"delusion\w*|psychotic|psychosis|paranoi\w*|crazy|in your head|made it up|symptom\w*)\b",
    re.IGNORECASE,
)


def language_ok(text: str) -> bool:
    return not _BANNED.search(text or "")


def _guard(text: str, fallback: str, field: str) -> str:
    if language_ok(text):
        return text
    log.warning("ML %s failed the language rule and was replaced", field)
    return fallback


# --------------------------------------------------------------------------
# Transport
# --------------------------------------------------------------------------

M = TypeVar("M", bound=BaseModel)


def _post(path: str, payload: Dict[str, Any], model: Type[M]) -> M:
    headers = {"Content-Type": "application/json"}
    if settings.ml_api_key:
        headers["Authorization"] = f"Bearer {settings.ml_api_key}"
    url = settings.ml_base_url.rstrip("/") + path
    try:
        with httpx.Client(timeout=settings.ml_timeout_seconds) as client:
            resp = client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
            return model.model_validate(resp.json())
    except (httpx.HTTPError, ValidationError, ValueError) as exc:
        # Log the endpoint and error type only. Never the payload: it is patient data.
        log.error("ML call %s failed: %s", path, type(exc).__name__)
        raise MLUnavailable(path) from exc


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def _mock() -> Any:
    import ml_mocks

    return ml_mocks


# --------------------------------------------------------------------------
# Public interface
# --------------------------------------------------------------------------
# `scenario` is only honoured in mock mode. It lets the badge simulator force a
# specific result (e.g. "unclear") so every UI state can be demoed.


def analyze_audio(
    audio: bytes,
    mime_type: str = "audio/mp4",
    scenario: Optional[str] = None,
    voiceprint: Optional[List[float]] = None,
) -> AudioResult:
    """voiceprint: the patient's enrolled voice (see enroll_voice), so their own voice isn't counted as someone else."""
    if settings.use_mock_ml:
        return _mock().analyze_audio(scenario)
    payload: Dict[str, Any] = {"audio_b64": _b64(audio), "mime_type": mime_type}
    if voiceprint:
        payload["voiceprint"] = voiceprint
    return _post("/v1/analyze_audio", payload, AudioResult)


def analyze_context(transcript: str, scenario: Optional[str] = None) -> ContextResult:
    if settings.use_mock_ml:
        result = _mock().analyze_context(transcript, scenario)
    else:
        result = _post("/v1/analyze_context", {"transcript": transcript}, ContextResult)
    result.neutral_reading = _guard(
        result.neutral_reading, "Vera couldn't summarise these words clearly.", "neutral_reading"
    )
    return result


def analyze_vision(image: bytes, mime_type: str = "image/jpeg", scenario: Optional[str] = None) -> VisionResult:
    if settings.use_mock_ml:
        result = _mock().analyze_vision(scenario)
    else:
        result = _post("/v1/analyze_vision", {"image_b64": _b64(image), "mime_type": mime_type}, VisionResult)
    result.description = _guard(result.description, "Vera couldn't describe the scene clearly.", "description")
    return result


def transcribe_reflection(
    audio: bytes, mime_type: str = "audio/mp4", scenario: Optional[str] = None
) -> ReflectionTranscript:
    if settings.use_mock_ml:
        return _mock().transcribe_reflection(scenario)
    return _post(
        "/v1/transcribe_reflection", {"audio_b64": _b64(audio), "mime_type": mime_type}, ReflectionTranscript
    )


def extract_journal(text: str) -> JournalExtraction:
    if settings.use_mock_ml:
        return _mock().extract_journal(text)
    return _post("/v1/extract_journal", {"text": text}, JournalExtraction)


def get_insights(patient_id: str, data: InsightsInput) -> Insights:
    if settings.use_mock_ml:
        result = _mock().get_insights(patient_id, data)
    else:
        result = _post(
            "/v1/get_insights",
            {"patient_id": patient_id, "data": data.model_dump(mode="json")},
            Insights,
        )
    for flag in result.baseline_flags:
        flag.detail = _guard(flag.detail, "A pattern was noted; details withheld by Vera's language check.", "flag")
        flag.title = _guard(flag.title, "Pattern to discuss", "flag")
    for signal in result.early_signs.signals if result.early_signs else []:
        if signal.label:
            signal.label = _guard(signal.label, "one theme", "early sign")
    return result


def suggest_coping(
    model: Optional[Dict[str, Any]], approved: Optional[List[str]], context: CopingContext
) -> CopingSuggestion:
    if settings.use_mock_ml:
        return _mock().suggest_coping(model, approved, context)
    result = _post(
        "/v1/suggest_coping",
        {"model": model, "approved": approved, "context": context.model_dump()},
        CopingSuggestion,
    )
    if result.strategy is not None and (
        result.strategy not in COPING_STRATEGIES or (approved is not None and result.strategy not in approved)
    ):
        # The app only has wording for known ids; an unknown one is shown as no suggestion.
        log.warning("ML suggested an unavailable coping strategy")
        result.strategy = None
    return result


def rate_coping(model: Dict[str, Any], strategy: str, x: List[float], rating: str) -> CopingModel:
    if settings.use_mock_ml:
        return _mock().rate_coping(model, strategy, x, rating)
    return _post("/v1/rate_coping", {"model": model, "strategy": strategy, "x": x, "rating": rating}, CopingModel)


def enroll_voice(audio: bytes, mime_type: str = "audio/wav") -> VoiceEnrollment:
    if settings.use_mock_ml:
        return _mock().enroll_voice(audio)
    return _post("/v1/enroll_voice", {"audio_b64": _b64(audio), "mime_type": mime_type}, VoiceEnrollment)


if __name__ == "__main__" and "--schema" in sys.argv:
    import json

    for m in (AudioResult, ContextResult, VisionResult, ReflectionTranscript, JournalExtraction, InsightsInput, Insights,
              CopingContext, CopingSuggestion, CopingModel, VoiceEnrollment):
        print(f"## {m.__name__}\n{json.dumps(m.model_json_schema(), indent=2)}\n")
