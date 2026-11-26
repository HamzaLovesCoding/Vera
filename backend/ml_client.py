"""Vera ML interface — the ONE place the backend talks to machine-learning models.

Six functions, each matching docs/ML_CONTRACT.md exactly:

    analyze_audio(audio)            -> {speech_detected, transcript, source_label, own_voice, confidence}
    analyze_context(transcript)     -> {neutral_reading, directed_at_user, threat, confidence}
    analyze_vision(image)           -> {description, objects, confidence, models_agree}
    transcribe_reflection(audio)    -> {text}
    extract_journal(text)           -> {type, theme, distress, triggers, risk_flag}
    get_insights(patient_id, history) -> {baseline_flags, top_triggers, distress_change, generated_at}

Two modes, chosen by one flag:

* USE_MOCK_ML=true (default): realistic mock results, no ML service needed. Every UI state is
  covered (no speech, TV / phone / next room / person nearby, own voice, unclear, possible
  threat, low-confidence vision, models disagreeing, risk flags...). A demo can force a state with
  a `scenario` name (see list_scenarios()). Set MOCK_ML_SEED to make the random choices repeat.
* USE_MOCK_ML=false: HTTP calls to ML_BASE_URL (httpx, with timeouts). The response is checked
  against the contract before it is returned, so a wrong shape fails loudly instead of reaching
  the app.

Raw audio and images arrive here as bytes in memory and are sent on as in-memory multipart
uploads. This module never writes them anywhere and never logs them.

The ML teammate can test the HTTP mode end to end with `ml_stub_server.py`, which serves these
same mocks over HTTP.
"""

from __future__ import annotations

import os
import random
import re
import statistics
import threading
from collections import Counter
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

__all__ = [
    "AudioResult", "ContextResult", "VisionResult", "TranscriptionResult", "JournalExtraction", "Insights",
    "MLConfig", "MLError", "MLUnavailableError", "MLTimeoutError", "MLBadResponseError", "UnknownScenarioError",
    "analyze_audio", "analyze_context", "analyze_vision", "transcribe_reflection", "extract_journal",
    "get_insights", "configure", "get_config", "list_scenarios", "reset_mocks", "health_check",
    "mock_analyze_audio", "mock_analyze_context", "mock_analyze_vision", "mock_transcribe_reflection",
    "mock_extract_journal", "mock_get_insights",
    "DEMO_RISK_PHRASE", "LOW_CONFIDENCE",
]

LOW_CONFIDENCE = 0.6  # UIs show a visible "not sure" state below this
DEMO_RISK_PHRASE = "safety demo"  # any text containing this makes the mock set risk_flag=true

# =============================================================================================
# Result shapes (the contract). Extra fields from the ML service are ignored.
# =============================================================================================

SourceLabel = Literal["tv", "phone_speaker", "next_room", "person_nearby", "radio_music", "unknown"]
Threat = Literal["none", "unclear", "possible"]
EntryType = Literal["voice", "vision", "misreading", "other"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="ignore")


class AudioResult(_Model):
    speech_detected: bool
    transcript: str | None = Field(description="Exact words heard; null when no speech was detected")
    source_label: SourceLabel | None = Field(description="Likely source; null when no speech or own voice")
    own_voice: bool | None = Field(description="True if it was the wearer's own voice; null when no speech")
    confidence: float = Field(ge=0, le=1)


class ContextResult(_Model):
    neutral_reading: str = Field(min_length=1, max_length=400)
    directed_at_user: bool
    threat: Threat
    confidence: float = Field(ge=0, le=1)


class VisionResult(_Model):
    description: str = Field(min_length=1, max_length=400)
    objects: list[str] = Field(max_length=30)
    confidence: float = Field(ge=0, le=1)
    models_agree: bool


class TranscriptionResult(_Model):
    text: str = Field(max_length=20000)


class JournalExtraction(_Model):
    type: EntryType
    theme: str = Field(min_length=1, max_length=80)
    distress: int = Field(ge=1, le=5)
    triggers: list[Annotated[str, StringConstraints(min_length=1, max_length=60)]] = Field(max_length=20)
    risk_flag: bool


class Insights(_Model):
    baseline_flags: list[str] = Field(max_length=20)
    top_triggers: list[str] = Field(max_length=20)
    distress_change: float | None = Field(
        description="Average (after - before) distress across check-ins; negative = distress went down"
    )
    generated_at: datetime


# =============================================================================================
# Errors
# =============================================================================================

class MLError(Exception):
    def __init__(self, function: str, message: str):
        super().__init__(f"{function}: {message}")
        self.function = function
        self.message = message


class MLUnavailableError(MLError):
    """The ML service couldn't be reached, timed out, or answered 5xx. Safe to retry later."""


class MLTimeoutError(MLUnavailableError):
    """The ML service didn't answer within the timeout."""


class MLBadResponseError(MLError):
    """The ML service answered 4xx, invalid JSON, or JSON that doesn't match the contract."""


class UnknownScenarioError(MLError, ValueError):
    """A mock scenario name that doesn't exist was requested."""


# =============================================================================================
# Configuration
# =============================================================================================

ENDPOINTS = {
    "analyze_audio": "/v1/analyze/audio",
    "analyze_context": "/v1/analyze/context",
    "analyze_vision": "/v1/analyze/vision",
    "transcribe_reflection": "/v1/reflections/transcribe",
    "extract_journal": "/v1/journal/extract",
    "get_insights": "/v1/insights",
}
HEALTH_ENDPOINT = "/v1/health"

DEFAULT_READ_TIMEOUTS = {  # seconds
    "analyze_audio": 20.0,
    "analyze_context": 10.0,
    "analyze_vision": 15.0,
    "transcribe_reflection": 30.0,
    "extract_journal": 10.0,
    "get_insights": 30.0,
}
CONNECT_TIMEOUT = 3.0


def _truthy(value: str | None, default: bool) -> bool:
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class MLConfig:
    use_mock: bool = True
    base_url: str = "http://localhost:8001"
    api_key: str = ""
    timeout_override: float | None = None
    mock_seed: str | None = None
    read_timeouts: dict[str, float] = field(default_factory=lambda: dict(DEFAULT_READ_TIMEOUTS))

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> MLConfig:
        env = os.environ if env is None else env
        timeout = (env.get("ML_TIMEOUT_SECONDS") or "").strip()
        return cls(
            use_mock=_truthy(env.get("USE_MOCK_ML"), True),
            base_url=(env.get("ML_BASE_URL") or "http://localhost:8001").strip(),
            api_key=(env.get("ML_API_KEY") or "").strip(),
            timeout_override=float(timeout) if timeout else None,
            mock_seed=(env.get("MOCK_ML_SEED") or "").strip() or None,
        )

    def read_timeout(self, function: str) -> float:
        return self.timeout_override or self.read_timeouts[function]


_lock = threading.RLock()
_config: MLConfig | None = None
_client: httpx.Client | None = None
_client_owned = False
_rngs: dict[str, random.Random] = {}


def configure(config: MLConfig | None = None, *, client: httpx.Client | None = None,
              transport: httpx.BaseTransport | None = None, **overrides: Any) -> MLConfig:
    """Set the configuration (the backend calls this once at startup from its settings).

    `client` / `transport` let tests route HTTP calls somewhere fake (httpx.MockTransport) or
    into an in-process app (Starlette TestClient). `overrides` change single fields.
    """
    global _config, _client, _client_owned
    with _lock:
        base = config or _config or MLConfig.from_env()
        new = replace(base, **overrides) if overrides else base
        if _client is not None and _client_owned:
            _client.close()
        if client is not None:
            _client, _client_owned = client, False
        elif transport is not None:
            _client, _client_owned = httpx.Client(transport=transport), True
        else:
            _client, _client_owned = None, False
        _config = new
        _rngs.clear()
        return new


def get_config() -> MLConfig:
    global _config
    with _lock:
        if _config is None:
            _config = MLConfig.from_env()
        return _config


def _get_client() -> httpx.Client:
    global _client, _client_owned
    with _lock:
        if _client is None:
            _client, _client_owned = httpx.Client(), True
        return _client


def reset_mocks() -> None:
    """Start the seeded random sequences again (tests use this)."""
    with _lock:
        _rngs.clear()


def _rng(function: str) -> random.Random:
    with _lock:
        rng = _rngs.get(function)
        if rng is None:
            seed = get_config().mock_seed
            rng = random.Random(f"{seed}:{function}") if seed else random.Random()
            _rngs[function] = rng
        return rng


# =============================================================================================
# HTTP mode
# =============================================================================================

def _headers(scenario: str | None) -> dict[str, str]:
    cfg = get_config()
    headers = {"Accept": "application/json", "User-Agent": "vera-backend-ml-client/1"}
    if cfg.api_key:
        headers["Authorization"] = f"Bearer {cfg.api_key}"
    if scenario:
        # Only the stub server uses this; a real ML service should ignore it.
        headers["X-Mock-Scenario"] = scenario
    return headers


def _summarize_validation(exc: ValidationError) -> str:
    parts = []
    for err in exc.errors()[:5]:
        loc = ".".join(str(p) for p in err.get("loc", ())) or "(root)"
        parts.append(f"{loc}: {err.get('msg')}")
    return "; ".join(parts)


def _post(function: str, model: type[_Model], *, json_body: dict | None = None,
          files: dict | None = None, scenario: str | None = None) -> dict:
    cfg = get_config()
    url = cfg.base_url.rstrip("/") + ENDPOINTS[function]
    timeout = httpx.Timeout(cfg.read_timeout(function), connect=CONNECT_TIMEOUT)
    try:
        response = _get_client().post(url, json=json_body, files=files, headers=_headers(scenario), timeout=timeout)
    except httpx.TimeoutException as exc:
        raise MLTimeoutError(function, f"the ML service didn't answer within {timeout.read:g}s") from exc
    except httpx.TransportError as exc:
        raise MLUnavailableError(function, f"couldn't reach the ML service at {cfg.base_url} ({type(exc).__name__})") from exc
    if response.status_code >= 500:
        raise MLUnavailableError(function, f"the ML service failed with HTTP {response.status_code}")
    if response.status_code >= 400:
        raise MLBadResponseError(function, f"the ML service rejected the request with HTTP {response.status_code}")
    try:
        data = response.json()
    except ValueError as exc:
        raise MLBadResponseError(function, "the ML service returned something that isn't JSON") from exc
    try:
        return model.model_validate(data).model_dump(mode="json")
    except ValidationError as exc:
        raise MLBadResponseError(function, f"the response doesn't match docs/ML_CONTRACT.md ({_summarize_validation(exc)})") from exc


def health_check() -> bool:
    """True if the ML service answers GET /v1/health with 200 (always True in mock mode)."""
    cfg = get_config()
    if cfg.use_mock:
        return True
    try:
        r = _get_client().get(cfg.base_url.rstrip("/") + HEALTH_ENDPOINT, headers=_headers(None),
                              timeout=httpx.Timeout(5.0, connect=CONNECT_TIMEOUT))
        return r.status_code == 200
    except httpx.HTTPError:
        return False


# =============================================================================================
# Mock data. Every string here can appear in the patient app or dashboard, so it follows the
# language rule: describe what the sensors picked up; never judge the experience.
# =============================================================================================

AUDIO_MOCKS: dict[str, dict] = {
    "no_speech": {"speech_detected": False, "transcript": None, "source_label": None, "own_voice": None, "confidence": 0.93},
    "tv_weather": {"speech_detected": True, "source_label": "tv", "own_voice": False, "confidence": 0.89,
                   "transcript": "Tomorrow looks cloudy in the morning, with light rain moving in after two and highs near sixty-two."},
    "tv_tense": {"speech_detected": True, "source_label": "tv", "own_voice": False, "confidence": 0.81,
                 "transcript": "Everyone stays in this room until we find out who took the files."},
    "phone_speaker": {"speech_detected": True, "source_label": "phone_speaker", "own_voice": False, "confidence": 0.84,
                      "transcript": "Yeah, I'll be there around six. Can you save me a seat near the front?"},
    "next_room": {"speech_detected": True, "source_label": "next_room", "own_voice": False, "confidence": 0.77,
                  "transcript": "Has anyone seen my keys? I left them by the door this morning."},
    "next_room_unclear": {"speech_detected": True, "source_label": "next_room", "own_voice": False, "confidence": 0.68,
                          "transcript": "...did you see it... going to happen again tonight..."},
    "person_lunch": {"speech_detected": True, "source_label": "person_nearby", "own_voice": False, "confidence": 0.91,
                     "transcript": "Hey, do you want to grab lunch after this? I was thinking the taco place."},
    "person_other": {"speech_detected": True, "source_label": "person_nearby", "own_voice": False, "confidence": 0.86,
                     "transcript": "I told him I'd send the report tomorrow, so we should be okay."},
    "person_tense": {"speech_detected": True, "source_label": "person_nearby", "own_voice": False, "confidence": 0.83,
                     "transcript": "You need to move. You're blocking the whole doorway."},
    "own_voice": {"speech_detected": True, "source_label": None, "own_voice": True, "confidence": 0.9,
                  "transcript": "Okay. I'm going to sit down for a minute and breathe."},
    "radio_music": {"speech_detected": True, "source_label": "radio_music", "own_voice": False, "confidence": 0.79,
                    "transcript": "Coming up after the break, more of your favorite songs and traffic on the hour."},
    "unclear_speech": {"speech_detected": True, "source_label": "unknown", "own_voice": False, "confidence": 0.44,
                       "transcript": "...later... the... maybe..."},
}

# Context readings that belong to each mock transcript above (keyed by the audio mock name).
CONTEXT_MOCKS: dict[str, dict] = {
    "tv_weather": {"neutral_reading": "This came from a TV weather report about rain tomorrow. It wasn't directed at you. No threat detected.",
                   "directed_at_user": False, "threat": "none", "confidence": 0.92},
    "tv_tense": {"neutral_reading": "This came from a TV program, a scene about missing files. It wasn't directed at you. "
                                    "The words sound tense, so they're marked as a possible threat within the show.",
                 "directed_at_user": False, "threat": "possible", "confidence": 0.74},
    "phone_speaker": {"neutral_reading": "This was someone on a phone speaker making plans for six o'clock. It wasn't directed at you. No threat detected.",
                      "directed_at_user": False, "threat": "none", "confidence": 0.88},
    "next_room": {"neutral_reading": "Someone in another room was asking about their keys. It wasn't directed at you. No threat detected.",
                  "directed_at_user": False, "threat": "none", "confidence": 0.85},
    "next_room_unclear": {"neutral_reading": "Only part of this was picked up, so its meaning is unclear. "
                                             "It isn't possible to tell who it was meant for.",
                          "directed_at_user": False, "threat": "unclear", "confidence": 0.36},
    "person_lunch": {"neutral_reading": "This seemed to be said to you, asking about lunch at a taco place. No threat detected.",
                     "directed_at_user": True, "threat": "none", "confidence": 0.93},
    "person_other": {"neutral_reading": "This was said to someone else, about sending a report. No threat detected.",
                     "directed_at_user": False, "threat": "none", "confidence": 0.9},
    "person_tense": {"neutral_reading": "This seemed to be said to you, asking you to move out of a doorway. "
                                        "The tone may have been sharp, so it's marked as a possible threat.",
                     "directed_at_user": True, "threat": "possible", "confidence": 0.71},
    "radio_music": {"neutral_reading": "This came from a radio host introducing music and traffic news. It wasn't directed at you. No threat detected.",
                    "directed_at_user": False, "threat": "none", "confidence": 0.9},
    "unclear_speech": {"neutral_reading": "The words were too quiet or broken up to make out, so the meaning is unclear.",
                       "directed_at_user": False, "threat": "unclear", "confidence": 0.31},
}

VISION_MOCKS: dict[str, dict] = {
    "living_room": {"description": "A living room with a gray couch, a floor lamp and a window letting in daylight.",
                    "objects": ["couch", "floor lamp", "window", "bookshelf", "coffee mug", "houseplant", "rug"],
                    "confidence": 0.92, "models_agree": True},
    "kitchen": {"description": "A kitchen counter with a kettle, a fruit bowl and a calendar on the wall.",
                "objects": ["kettle", "fruit bowl", "calendar", "cutting board", "toaster", "window"],
                "confidence": 0.88, "models_agree": True},
    "cafe": {"description": "A busy café with small tables, a counter and a menu board.",
             "objects": ["table", "chairs", "counter", "menu board", "coffee cups", "people", "window"],
             "confidence": 0.84, "models_agree": True},
    "bus_stop": {"description": "An outdoor bus stop with a bench, a route sign and trees along the sidewalk.",
                 "objects": ["bench", "bus stop sign", "trees", "sidewalk", "trash can", "street light"],
                 "confidence": 0.86, "models_agree": True},
    "dim_room": {"description": "A dim room. The camera picked up what looks like a bed and a lamp, but details are hard to make out.",
                 "objects": ["bed", "lamp"], "confidence": 0.38, "models_agree": True},
    "hallway_disagree": {"description": "A hallway with a coat rack near the front door. The two vision models described one shape by the door differently.",
                         "objects": ["coat rack", "front door", "shoes", "mirror", "light switch"],
                         "confidence": 0.66, "models_agree": False},
    "blurry_frame": {"description": "The picture is blurry, so the camera could only make out a window and some furniture.",
                     "objects": ["window", "furniture"], "confidence": 0.29, "models_agree": False},
}

CHECKIN_SCENARIOS: dict[str, dict[str, str]] = {
    "quiet_room": {"audio": "no_speech", "vision": "living_room",
                   "about": "No speech picked up; clear view of a living room (grounding has 7 objects)."},
    "tv_weather": {"audio": "tv_weather", "vision": "living_room", "about": "TV weather report; not directed at you; no threat."},
    "tv_tense": {"audio": "tv_tense", "vision": "living_room", "about": "Tense line from a TV show; threat=possible; not directed at you."},
    "phone_speaker": {"audio": "phone_speaker", "vision": "kitchen", "about": "Someone on a phone speaker; no threat."},
    "next_room": {"audio": "next_room", "vision": "kitchen", "about": "Voice from the next room asking about keys; no threat."},
    "next_room_unclear": {"audio": "next_room_unclear", "vision": "kitchen", "about": "Partial words from the next room; threat=unclear."},
    "person_lunch": {"audio": "person_lunch", "vision": "cafe", "about": "Person nearby talking TO you about lunch; directed_at_user=true; no threat."},
    "person_other": {"audio": "person_other", "vision": "cafe", "about": "Person nearby talking to someone else; no threat."},
    "person_tense": {"audio": "person_tense", "vision": "bus_stop", "about": "Person nearby, sharp tone, directed at you; threat=possible."},
    "own_voice": {"audio": "own_voice", "vision": "living_room", "about": "Your own voice; no context check is run."},
    "radio": {"audio": "radio_music", "vision": "kitchen", "about": "Radio host; no threat."},
    "unclear_speech": {"audio": "unclear_speech", "vision": "dim_room", "about": "Low-confidence speech (0.44) + low-confidence vision (0.38): 'not sure' states."},
    "low_light": {"audio": "no_speech", "vision": "dim_room", "about": "No speech; vision confidence 0.38 ('not sure')."},
    "models_disagree": {"audio": "no_speech", "vision": "hallway_disagree", "about": "No speech; vision models_agree=false."},
    "blurry": {"audio": "no_speech", "vision": "blurry_frame", "about": "No speech; blurry frame (0.29) and models disagree."},
}

_AUDIO_WEIGHTS = {"no_speech": 30, "tv_weather": 9, "tv_tense": 3, "phone_speaker": 7, "next_room": 8,
                  "next_room_unclear": 4, "person_lunch": 8, "person_other": 8, "person_tense": 3,
                  "own_voice": 8, "radio_music": 5, "unclear_speech": 7}
_VISION_WEIGHTS = {"living_room": 25, "kitchen": 20, "cafe": 10, "bus_stop": 10, "dim_room": 12,
                   "hallway_disagree": 8, "blurry_frame": 5}

REFLECTION_SCENARIOS: dict[str, dict] = {
    "reflection_voice": {
        "text": "On the bus I heard a voice behind me saying my name, like someone calling me. It felt like it came from "
                "outside, near the window. I felt scared and got off two stops early.",
        "extraction": {"type": "voice", "theme": "hearing my name", "distress": 4,
                       "triggers": ["public transit", "crowded places"], "risk_flag": False}},
    "reflection_vision": {
        "text": "Walking home after dark I kept seeing a shadow at the edge of my vision, like someone following me. When I "
                "turned around there was a mailbox and a tree. I still felt tense the rest of the way.",
        "extraction": {"type": "vision", "theme": "being followed", "distress": 3,
                       "triggers": ["walking alone at night"], "risk_flag": False}},
    "reflection_misreading": {
        "text": "In the break room two coworkers were laughing and I thought they were laughing at me. The check-in said they "
                "were talking about a video. I felt embarrassed but better after.",
        "extraction": {"type": "misreading", "theme": "being talked about", "distress": 3,
                       "triggers": ["work stress"], "risk_flag": False}},
    "reflection_crowds": {
        "text": "The grocery store was packed and loud, and the voices got louder too. I left my cart, sat in the car and did "
                "the breathing exercise until it eased off.",
        "extraction": {"type": "voice", "theme": "crowds", "distress": 4,
                       "triggers": ["crowded places", "loud noise"], "risk_flag": False}},
    "reflection_sleep": {
        "text": "I only slept about four hours. This morning the whispering started while I was making coffee. It felt like it "
                "was inside my head this time.",
        "extraction": {"type": "voice", "theme": "sleep", "distress": 4,
                       "triggers": ["short sleep", "caffeine"], "risk_flag": False}},
    "reflection_calm": {
        "text": "Good day today. I went for a walk in the park and felt pretty steady. I didn't notice any voices.",
        "extraction": {"type": "other", "theme": "steady day", "distress": 1, "triggers": [], "risk_flag": False}},
    "reflection_risk": {
        "text": "Tonight the voices were really loud and I felt hopeless. Some nights I feel like I don't want to be here anymore.",
        "extraction": {"type": "voice", "theme": "hopelessness", "distress": 5,
                       "triggers": ["being alone at night"], "risk_flag": True}},
}
_REFLECTION_WEIGHTS = {"reflection_voice": 20, "reflection_vision": 12, "reflection_misreading": 15,
                       "reflection_crowds": 15, "reflection_sleep": 15, "reflection_calm": 20, "reflection_risk": 3}

INSIGHTS_SCENARIOS = {
    "insights_flags": "Computed from the history that was sent (default).",
    "insights_no_flags": "Same numbers, but no flags (the 'nothing flagged' state).",
}

GLOBAL_SCENARIOS = {
    "ml_unavailable": "Every ML function raises MLUnavailableError (the API answers 503), to demo the error state.",
}

# ---- rule-based helpers for text the mocks haven't seen ---------------------------------------

RISK_PHRASES = (
    DEMO_RISK_PHRASE,
    "hurt myself", "harm myself", "kill myself", "end my life", "want to die", "wanna die",
    "don't want to be here anymore", "dont want to be here anymore", "no reason to live",
    "better off without me", "suicide", "suicidal",
)

TRIGGER_KEYWORDS: dict[str, tuple[str, ...]] = {
    "crowded places": ("crowd", "packed", "busy store", "mall", "concert", "grocery store", "stadium", "festival"),
    "loud noise": ("loud", "noise", "noisy", "siren", "yelling"),
    "short sleep": ("slept", "sleep", "tired", "insomnia", "awake all night", "exhausted"),
    "public transit": ("bus", "train", "subway", "bart", "metro", "light rail"),
    "work stress": ("work", "boss", "deadline", "coworker", "shift", "meeting", "break room"),
    "conflict": ("argument", "argue", "fight", "yelled at"),
    "walking alone at night": ("walking home", "after dark", "at night", "night walk"),
    "being alone at night": ("alone tonight", "home alone", "by myself tonight", "tonight"),
    "caffeine": ("coffee", "energy drink", "caffeine"),
    "social media": ("instagram", "tiktok", "social media", "scrolling", "online"),
    "family stress": ("mom", "dad", "family", "brother", "sister", "parents"),
    "skipped medication": ("missed my meds", "forgot my meds", "skipped my medication", "missed a dose"),
}

_THREAT_WORDS = ("hurt you", "kill", "watch yourself", "get you", "make you pay", "regret", "you're dead", "or else")


def _norm(text: str) -> str:
    return text.lower().replace("’", "'").replace("‘", "'")


def _contains_any(text: str, needles) -> bool:
    return any(n in text for n in needles)


def _rule_based_context(transcript: str) -> dict:
    t = _norm(transcript or "").strip()
    words = re.findall(r"[a-z']+", t)
    directed = bool(re.search(r"\b(you|your|you're|you'll|yours)\b", t))
    if len(words) < 3 or "..." in t:
        return {"neutral_reading": "Only part of this was picked up, so its meaning is unclear.",
                "directed_at_user": False, "threat": "unclear", "confidence": 0.35}
    if _contains_any(t, _THREAT_WORDS):
        who = "seemed to be said to you" if directed else "didn't seem to be said to you"
        return {"neutral_reading": f"This {who}. Some of the words could sound threatening, so it's marked as a possible threat.",
                "directed_at_user": directed, "threat": "possible", "confidence": 0.62}
    if directed:
        return {"neutral_reading": "This seemed to be said to you, in everyday conversation. No threat detected.",
                "directed_at_user": True, "threat": "none", "confidence": 0.7}
    return {"neutral_reading": "This sounded like everyday conversation between other people. No threat detected.",
            "directed_at_user": False, "threat": "none", "confidence": 0.72}


# "didn't hear any voices", "no shadows or figures", "never saw anything": a negation, then only
# filler words (a fixed list, so "didn't sleep and heard voices" is NOT scrubbed), then the
# experience word(s). Those words are removed before the keyword checks below.
_NEG_FILLER = (r"(?:hear|heard|hearing|notice|noticed|see|saw|seen|spot|spotted|get|got|have|had|any|a|an|the|"
               r"other|more|single|strange|weird|odd|unusual|new|loud)")
_NEG_TARGET = r"(?:voices?|whisper\w*|hear\w*|heard|shadows?|figures?|shapes?|saw|seeing)"
_NEGATED = re.compile(
    r"\b(?:no|not|didn't|did not|don't|do not|without|never|wasn't|weren't)\b"
    rf"(?:\s+{_NEG_FILLER}\b)*\s+{_NEG_TARGET}\b(?:\s+(?:or|and|nor)\s+{_NEG_TARGET}\b)*"
)


def _rule_based_extraction(text: str) -> dict:
    t = _norm(text or "")
    risk = _contains_any(t, RISK_PHRASES)
    t = _NEGATED.sub(" ", t)  # "I didn't notice any voices" is not a voice experience

    if _contains_any(t, ("thought they were", "laughing at me", "talking about me", "staring at me",
                         "looking at me", "about me", "judging me", "meant me")):
        entry_type = "misreading"
    elif _contains_any(t, ("voice", "heard", "hearing", "whisper", "my name", "calling me", "talking to me", "muttering")):
        entry_type = "voice"
    elif _contains_any(t, ("saw ", "seeing", "shadow", "figure", "shape", "corner of my eye", "edge of my vision")):
        entry_type = "vision"
    else:
        entry_type = "other"

    triggers = [name for name, keys in TRIGGER_KEYWORDS.items() if _contains_any(t, keys)]
    if "walking alone at night" in triggers and "being alone at night" in triggers:
        triggers.remove("being alone at night")

    if risk and _contains_any(t, ("hopeless", "don't want to be here", "dont want to be here", "no reason")):
        theme = "hopelessness"
    elif risk:
        theme = "safety"
    elif _contains_any(t, ("follow",)):
        theme = "being followed"
    elif _contains_any(t, ("watch", "camera", "spying")):
        theme = "being watched"
    elif _contains_any(t, ("my name",)):
        theme = "hearing my name"
    elif entry_type == "misreading":
        theme = "being talked about"
    elif "crowded places" in triggers:
        theme = "crowds"
    elif "short sleep" in triggers:
        theme = "sleep"
    elif "work stress" in triggers:
        theme = "work"
    elif "family stress" in triggers:
        theme = "family"
    elif _contains_any(t, ("good day", "steady", "calm", "relaxed", "peaceful")):
        theme = "steady day"
    else:
        theme = "everyday stress"

    explicit = re.search(r"\b([1-5])\s*(?:/|out of)\s*5\b", t)
    if explicit:
        distress = int(explicit.group(1))
    else:
        distress = 2
        if _contains_any(t, ("terrified", "panic", "really scared", "hopeless", "unbearable", "overwhelmed")):
            distress += 2
        elif _contains_any(t, ("scared", "afraid", "anxious", "tense", "upset", "nervous", "loud", "worried")):
            distress += 1
        if _contains_any(t, ("good day", "steady", "calm", "relaxed", "better", "fine today", "peaceful")):
            distress -= 1
        distress = min(5, max(1, distress))
    if risk:
        distress = max(distress, 4)
    return {"type": entry_type, "theme": theme, "distress": distress, "triggers": triggers[:8], "risk_flag": risk}


# =============================================================================================
# Scenario plumbing
# =============================================================================================

def list_scenarios() -> dict[str, dict[str, str]]:
    """Every scenario name a demo can force, with a one-line description."""
    return {
        "checkin": {name: s["about"] for name, s in CHECKIN_SCENARIOS.items()},
        "reflection": {name: s["text"][:70] + "..." for name, s in REFLECTION_SCENARIOS.items()},
        "insights": dict(INSIGHTS_SCENARIOS),
        "global": dict(GLOBAL_SCENARIOS),
    }


def _known(scenario: str) -> bool:
    return (scenario in CHECKIN_SCENARIOS or scenario in REFLECTION_SCENARIOS or scenario in INSIGHTS_SCENARIOS
            or scenario in GLOBAL_SCENARIOS or scenario in AUDIO_MOCKS or scenario in VISION_MOCKS
            or scenario in CONTEXT_MOCKS)


def _check_scenario(function: str, scenario: str | None) -> str | None:
    """Unknown names fail in both modes. In live mode a valid name is forwarded as a header."""
    if scenario is None or scenario == "":
        return None
    if not _known(scenario):
        raise UnknownScenarioError(function, f"unknown mock scenario '{scenario}'")
    return scenario


def _mock_scenario(function: str, scenario: str | None) -> str | None:
    scenario = _check_scenario(function, scenario)
    if scenario == "ml_unavailable":
        raise MLUnavailableError(function, "mock scenario 'ml_unavailable': the ML service is pretending to be down")
    return scenario


def _weighted_choice(function: str, weights: dict[str, int]) -> str:
    rng = _rng(function)
    names = list(weights)
    return rng.choices(names, weights=[weights[n] for n in names], k=1)[0]


def _jitter(function: str, value: float) -> float:
    # Small variation for random (not forced) results. Mock confidences sit well away from 0.6,
    # so jitter never flips a result across the "not sure" line.
    return round(min(0.99, max(0.05, value + _rng(function).uniform(-0.03, 0.03))), 2)


# =============================================================================================
# The six functions
# =============================================================================================

def analyze_audio(audio: bytes | bytearray, *, content_type: str = "audio/wav", filename: str = "checkin.wav",
                  scenario: str | None = None) -> dict:
    """Last ~15 s of audio -> AudioResult dict. `audio` stays in memory."""
    scenario = _check_scenario("analyze_audio", scenario)
    if get_config().use_mock:
        return mock_analyze_audio(audio, scenario=scenario)
    files = {"audio": (filename, bytes(audio), content_type)}
    return _post("analyze_audio", AudioResult, files=files, scenario=scenario)


def analyze_context(transcript: str, *, scenario: str | None = None) -> dict:
    """Exact words -> neutral reading of who it was said to and whether it sounds threatening."""
    scenario = _check_scenario("analyze_context", scenario)
    if get_config().use_mock:
        return mock_analyze_context(transcript, scenario=scenario)
    return _post("analyze_context", ContextResult, json_body={"transcript": transcript}, scenario=scenario)


def analyze_vision(image: bytes | bytearray, *, content_type: str = "image/jpeg", filename: str = "frame.jpg",
                   scenario: str | None = None) -> dict:
    """One camera frame -> scene description and objects (used for the 5-4-3-2-1 grounding step)."""
    scenario = _check_scenario("analyze_vision", scenario)
    if get_config().use_mock:
        return mock_analyze_vision(image, scenario=scenario)
    files = {"image": (filename, bytes(image), content_type)}
    return _post("analyze_vision", VisionResult, files=files, scenario=scenario)


def transcribe_reflection(audio: bytes | bytearray, *, content_type: str = "audio/mp4", filename: str = "reflection.m4a",
                          scenario: str | None = None) -> dict:
    """Voice reflection -> {text}. The caller saves only the (E2E-encrypted) text."""
    scenario = _check_scenario("transcribe_reflection", scenario)
    if get_config().use_mock:
        return mock_transcribe_reflection(audio, scenario=scenario)
    files = {"audio": (filename, bytes(audio), content_type)}
    return _post("transcribe_reflection", TranscriptionResult, files=files, scenario=scenario)


def extract_journal(text: str, *, scenario: str | None = None) -> dict:
    """Reflection text -> {type, theme, distress, triggers, risk_flag}. Text is not stored."""
    scenario = _check_scenario("extract_journal", scenario)
    if get_config().use_mock:
        return mock_extract_journal(text, scenario=scenario)
    return _post("extract_journal", JournalExtraction, json_body={"text": text}, scenario=scenario)


def get_insights(patient_id: str, history: dict | None = None, *, scenario: str | None = None) -> dict:
    """Structured history -> trends for the clinician's "flags to discuss" panel.

    The backend only calls this when the patient has analysis turned ON. `history` is the
    decrypted STRUCTURED data (never free text); its exact shape is in docs/ML_CONTRACT.md.
    `patient_id` is a pseudonymous reference, not the database id.
    """
    scenario = _check_scenario("get_insights", scenario)
    history = history or {"checkins": [], "reflections": [], "health_days": []}
    if get_config().use_mock:
        return mock_get_insights(patient_id, history, scenario=scenario)
    return _post("get_insights", Insights, json_body={"patient_id": patient_id, "history": history}, scenario=scenario)


# ---- the mock implementations (always mock, whatever USE_MOCK_ML says; ml_stub_server uses these) ----

def mock_analyze_audio(audio: bytes | bytearray, *, scenario: str | None = None) -> dict:
    fn = "analyze_audio"
    scenario = _mock_scenario(fn, scenario)
    if scenario in CHECKIN_SCENARIOS:
        result = dict(AUDIO_MOCKS[CHECKIN_SCENARIOS[scenario]["audio"]])
    elif scenario in AUDIO_MOCKS:
        result = dict(AUDIO_MOCKS[scenario])
    else:
        result = dict(AUDIO_MOCKS[_weighted_choice(fn, _AUDIO_WEIGHTS)])
        result["confidence"] = _jitter(fn, result["confidence"])
    return AudioResult.model_validate(result).model_dump(mode="json")


_TRANSCRIPT_TO_CONTEXT = {m["transcript"]: key for key, m in AUDIO_MOCKS.items() if m["transcript"]}


def mock_analyze_context(transcript: str, *, scenario: str | None = None) -> dict:
    scenario = _mock_scenario("analyze_context", scenario)
    key = None
    if scenario in CHECKIN_SCENARIOS:
        key = CHECKIN_SCENARIOS[scenario]["audio"]
    elif scenario in CONTEXT_MOCKS:
        key = scenario
    if key is None or key not in CONTEXT_MOCKS:
        key = _TRANSCRIPT_TO_CONTEXT.get(transcript)
    result = dict(CONTEXT_MOCKS[key]) if key in CONTEXT_MOCKS else _rule_based_context(transcript)
    return ContextResult.model_validate(result).model_dump(mode="json")


def mock_analyze_vision(image: bytes | bytearray, *, scenario: str | None = None) -> dict:
    fn = "analyze_vision"
    scenario = _mock_scenario(fn, scenario)
    if scenario in CHECKIN_SCENARIOS:
        result = dict(VISION_MOCKS[CHECKIN_SCENARIOS[scenario]["vision"]])
    elif scenario in VISION_MOCKS:
        result = dict(VISION_MOCKS[scenario])
    else:
        result = dict(VISION_MOCKS[_weighted_choice(fn, _VISION_WEIGHTS)])
        result["confidence"] = _jitter(fn, result["confidence"])
    return VisionResult.model_validate(result).model_dump(mode="json")


def mock_transcribe_reflection(audio: bytes | bytearray, *, scenario: str | None = None) -> dict:
    fn = "transcribe_reflection"
    scenario = _mock_scenario(fn, scenario)
    name = scenario if scenario in REFLECTION_SCENARIOS else _weighted_choice(fn, _REFLECTION_WEIGHTS)
    return TranscriptionResult.model_validate({"text": REFLECTION_SCENARIOS[name]["text"]}).model_dump(mode="json")


def mock_extract_journal(text: str, *, scenario: str | None = None) -> dict:
    scenario = _mock_scenario("extract_journal", scenario)
    if scenario in REFLECTION_SCENARIOS:
        result = dict(REFLECTION_SCENARIOS[scenario]["extraction"])
        # A safety phrase in the actual text always wins, whatever scenario was forced.
        if _contains_any(_norm(text), RISK_PHRASES):
            result["risk_flag"] = True
            result["distress"] = max(result["distress"], 4)
    else:
        result = _rule_based_extraction(text)
    return JournalExtraction.model_validate(result).model_dump(mode="json")


def mock_get_insights(patient_id: str, history: dict, *, scenario: str | None = None) -> dict:
    scenario = _mock_scenario("get_insights", scenario)
    result = _compute_insights(history or {})
    if scenario == "insights_no_flags":
        result["baseline_flags"] = []
    return Insights.model_validate(result).model_dump(mode="json")


# =============================================================================================
# Mock insights: simple statistics over the history (the real model would do better)
# =============================================================================================

def _parse_day(value: Any) -> date | None:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, str) and value:
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def _compute_insights(history: dict) -> dict:
    checkins = history.get("checkins") or []
    reflections = history.get("reflections") or []
    health = history.get("health_days") or []
    flags: list[str] = []

    # Distress before vs after check-ins.
    pairs = [(c["distress_before"], c["distress_after"]) for c in checkins
             if c.get("distress_before") is not None and c.get("distress_after") is not None]
    distress_change = round(statistics.fmean(a - b for b, a in pairs), 2) if pairs else None

    grounded: list[float] = []  # how much distress went down, per check-in
    ungrounded: list[float] = []
    for c in checkins:
        before, after = c.get("distress_before"), c.get("distress_after")
        if before is None or after is None:
            continue
        (grounded if c.get("grounding_completed") else ungrounded).append(before - after)
    if len(grounded) >= 3:
        g = statistics.fmean(grounded)
        if ungrounded:
            u = statistics.fmean(ungrounded)
            if g - u >= 0.4:
                flags.append(f"Distress went down by {g:.1f} points on average when the grounding exercise was "
                             f"completed, versus {u:.1f} without it ({len(grounded)} vs {len(ungrounded)} check-ins).")
        elif g >= 0.5:
            flags.append(f"Distress went down by {g:.1f} points on average after grounding ({len(grounded)} check-ins).")

    # Episodes per day vs the previous night's sleep.
    episodes: Counter[date] = Counter()
    for item in checkins:
        d = _parse_day(item.get("local_date") or item.get("started_at"))
        if d:
            episodes[d] += 1
    for item in reflections:
        d = _parse_day(item.get("local_date") or item.get("recorded_at"))
        if d:
            episodes[d] += 1
    sleep: dict[date, int] = {}
    for h in health:
        d = _parse_day(h.get("date"))
        if d is not None and h.get("sleep_minutes") is not None:
            sleep[d] = h["sleep_minutes"]
    short = [d for d, m in sleep.items() if m < 360]
    rested = [d for d, m in sleep.items() if m >= 360]
    if len(short) >= 3 and len(rested) >= 3:
        short_rate = statistics.fmean(episodes.get(d, 0) for d in short)
        rested_rate = statistics.fmean(episodes.get(d, 0) for d in rested)
        if rested_rate > 0 and short_rate / rested_rate >= 1.4:
            flags.append(f"Check-ins and reflections were about {short_rate / rested_rate:.1f}x as frequent on days after "
                         f"under 6 hours of sleep ({len(short)} of {len(sleep)} nights were under 6 hours).")
        elif rested_rate == 0 and short_rate > 0:
            flags.append(f"Check-ins and reflections happened mostly on days after under 6 hours of sleep "
                         f"({len(short)} of {len(sleep)} nights).")
        hr_short = [h.get("resting_hr") for h in health if _parse_day(h.get("date")) in short and h.get("resting_hr")]
        hr_rested = [h.get("resting_hr") for h in health if _parse_day(h.get("date")) in rested and h.get("resting_hr")]
        if len(hr_short) >= 3 and len(hr_rested) >= 3:
            diff = statistics.fmean(hr_short) - statistics.fmean(hr_rested)
            if diff >= 3:
                flags.append(f"Resting heart rate averaged {diff:.0f} bpm higher on days after short sleep.")

    # Triggers.
    trigger_counts: Counter[str] = Counter()
    for r in reflections:
        for trig in r.get("triggers") or []:
            trigger_counts[trig] += 1
    top_triggers = [t for t, _ in trigger_counts.most_common(5)]
    if trigger_counts and reflections:
        top, n = trigger_counts.most_common(1)[0]
        if n >= 3 and n / len(reflections) >= 0.3:
            flags.append(f"“{top}” came up in {n} of {len(reflections)} reflections.")

    # Recent trend: last 14 days vs the 14 before.
    all_days = sorted(episodes)
    if all_days:
        end = max(all_days)
        recent = sum(v for d, v in episodes.items() if end - timedelta(days=13) <= d <= end)
        before = sum(v for d, v in episodes.items() if end - timedelta(days=27) <= d < end - timedelta(days=13))
        if before >= 4 and recent >= before * 1.4:
            flags.append(f"Episodes in the last 2 weeks: {recent}, up from {before} in the 2 weeks before.")
        elif recent >= 4 and before >= recent * 1.4:
            flags.append(f"Episodes in the last 2 weeks: {recent}, down from {before} in the 2 weeks before.")

    # Where detected speech came from.
    sources = Counter(c.get("source_label") for c in checkins if c.get("speech_detected") and c.get("source_label"))
    speech_total = sum(sources.values())
    if speech_total >= 5:
        media = sources.get("tv", 0) + sources.get("phone_speaker", 0) + sources.get("radio_music", 0)
        if media / speech_total >= 0.4:
            flags.append(f"{media} of {speech_total} check-ins with detected speech picked up a TV, radio or phone speaker.")

    # Safety flags from reflections (for review at the next appointment, NOT emergency monitoring).
    risky = sum(1 for r in reflections if r.get("risk_flag"))
    if risky:
        noun = "reflection" if risky == 1 else "reflections"
        flags.append(f"{risky} {noun} in this period included a safety flag. Consider discussing at the next appointment.")

    return {
        "baseline_flags": flags,
        "top_triggers": top_triggers,
        "distress_change": distress_change,
        "generated_at": datetime.now(UTC).isoformat(),
    }
