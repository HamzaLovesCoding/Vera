"""ml_client: mock variety and contract validity, HTTP mode (MockTransport + respx), and the
backend running in USE_MOCK_ML=false mode end to end against ml_stub_server."""

import json
import re
from datetime import date, timedelta

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

import ml_client
from ml_client import (
    AUDIO_MOCKS,
    CHECKIN_SCENARIOS,
    CONTEXT_MOCKS,
    INSIGHTS_SCENARIOS,
    REFLECTION_SCENARIOS,
    VISION_MOCKS,
    AudioResult,
    ContextResult,
    Insights,
    JournalExtraction,
    TranscriptionResult,
    VisionResult,
)
from tests.conftest import fake_jpeg, fake_wav

BANNED = ["not real", "isn't real", "wasn't real", "aren't real", "imagin", "hallucinat", "delusion", "psychotic",
          "crazy", "nothing there", "no one said", "nobody said", "you're fine", "calm down", "diagnos"]


def banned_in(text: str) -> list[str]:
    t = text.lower().replace("’", "'").replace("does not diagnose", "")
    return [b for b in BANNED if b in t]


@pytest.fixture
def mock_mode():
    ml_client.configure(use_mock=True, mock_seed="1234")
    yield


# ---- mocks ---------------------------------------------------------------------------------

def test_every_checkin_scenario_is_contract_valid(mock_mode):
    for name, s in CHECKIN_SCENARIOS.items():
        audio = ml_client.analyze_audio(fake_wav(), scenario=name)
        AudioResult.model_validate(audio)
        if audio["speech_detected"]:
            assert audio["transcript"], name  # exact words whenever speech was detected
            if not audio["own_voice"]:
                ContextResult.model_validate(ml_client.analyze_context(audio["transcript"], scenario=name))
        else:
            assert audio["transcript"] is None and audio["source_label"] is None and audio["own_voice"] is None
        VisionResult.model_validate(ml_client.analyze_vision(fake_jpeg(), scenario=name))
        assert s["about"]


def test_checkin_scenarios_cover_every_ui_state():
    audio = [AUDIO_MOCKS[s["audio"]] for s in CHECKIN_SCENARIOS.values()]
    ctx = [CONTEXT_MOCKS[s["audio"]] for s in CHECKIN_SCENARIOS.values() if s["audio"] in CONTEXT_MOCKS]
    vision = [VISION_MOCKS[s["vision"]] for s in CHECKIN_SCENARIOS.values()]
    assert any(not a["speech_detected"] for a in audio)
    assert {"tv", "phone_speaker", "next_room", "person_nearby"} <= {a["source_label"] for a in audio}
    assert any(a["own_voice"] for a in audio)
    assert {c["threat"] for c in ctx} == {"none", "unclear", "possible"}
    assert {c["directed_at_user"] for c in ctx} == {True, False}
    assert any(v["confidence"] < ml_client.LOW_CONFIDENCE for v in vision)
    assert any(v["confidence"] >= 0.8 for v in vision)
    assert any(not v["models_agree"] for v in vision)
    assert any(a["confidence"] < ml_client.LOW_CONFIDENCE for a in audio)


def test_random_mode_varies_and_repeats_with_the_seed(mock_mode):
    first = [ml_client.analyze_audio(fake_wav())["transcript"] for _ in range(40)]
    vis = [ml_client.analyze_vision(fake_jpeg())["description"] for _ in range(40)]
    assert len(set(first)) >= 5 and len(set(vis)) >= 4
    ml_client.reset_mocks()
    assert [ml_client.analyze_audio(fake_wav())["transcript"] for _ in range(40)] == first
    ml_client.configure(mock_seed="another seed")
    assert [ml_client.analyze_audio(fake_wav())["transcript"] for _ in range(40)] != first


def test_reflection_scenarios_and_extraction(mock_mode):
    types = set()
    for name, s in REFLECTION_SCENARIOS.items():
        text = ml_client.transcribe_reflection(fake_wav(), scenario=name)["text"]
        TranscriptionResult.model_validate({"text": text})
        forced = ml_client.extract_journal("whatever", scenario=name)
        assert forced == JournalExtraction.model_validate(s["extraction"]).model_dump(mode="json")
        from_text = ml_client.extract_journal(text)  # the rule-based mock agrees with the scenario's text
        assert from_text["type"] == s["extraction"]["type"] and from_text["risk_flag"] == s["extraction"]["risk_flag"]
        types.add(forced["type"])
    assert types == {"voice", "vision", "misreading", "other"}


@pytest.mark.parametrize("phrase", ml_client.RISK_PHRASES)
def test_every_documented_risk_phrase_sets_the_flag(mock_mode, phrase):
    out = ml_client.extract_journal(f"Today was long. {phrase.upper()}. Then I made tea.")
    assert out["risk_flag"] is True and out["distress"] >= 4
    # A risk phrase wins even when a calm scenario is forced.
    assert ml_client.extract_journal(f"I {phrase}", scenario="reflection_calm")["risk_flag"] is True


def test_extraction_rules(mock_mode):
    assert ml_client.extract_journal("I didn't hear any voices today, it was a good day.")["type"] == "other"
    assert ml_client.extract_journal("I did not see any shadows or figures tonight.")["type"] == "other"
    assert ml_client.extract_journal("I didn't sleep and heard voices after midnight.")["type"] == "voice"
    assert ml_client.extract_journal("I heard someone whisper my name at work.")["type"] == "voice"
    assert ml_client.extract_journal("I saw a shadow by the door.")["type"] == "vision"
    out = ml_client.extract_journal("I thought they were laughing at me on the crowded bus. 4/5")
    assert out["type"] == "misreading" and out["distress"] == 4
    assert {"crowded places", "public transit"} <= set(out["triggers"])
    assert ml_client.extract_journal("A plain day.")["risk_flag"] is False


def test_unknown_and_unavailable_scenarios(mock_mode):
    with pytest.raises(ml_client.UnknownScenarioError):
        ml_client.analyze_audio(fake_wav(), scenario="no_such_thing")
    with pytest.raises(ml_client.MLUnavailableError):
        ml_client.extract_journal("hello", scenario="ml_unavailable")
    ml_client.configure(use_mock=False, base_url="http://ml.test", transport=httpx.MockTransport(lambda r: 1 / 0))
    with pytest.raises(ml_client.UnknownScenarioError):  # checked before any HTTP call
        ml_client.analyze_context("hi", scenario="no_such_thing")


def rich_history():
    """Synthetic history with all the patterns the insights mock looks for."""
    start = date(2026, 9, 1)
    checkins, reflections, health = [], [], []
    for i in range(56):
        d = start + timedelta(days=i)
        short = i % 3 == 0
        health.append({"date": d.isoformat(), "sleep_minutes": 300 if short else 450,
                       "resting_hr": 70 if short else 62, "hrv_ms": 40, "steps": 6000})
        for k in range(3 if short else 1):
            grounded = k % 2 == 0
            checkins.append({"started_at": f"{d}T20:00:00+00:00", "local_date": d.isoformat(), "source": "badge",
                             "distress_before": 4, "distress_after": 2 if grounded else 4, "speech_detected": True,
                             "source_label": "tv", "own_voice": False, "threat": "none", "directed_at_user": False,
                             "audio_confidence": 0.9, "vision_confidence": None, "vision_models_agree": None,
                             "grounding_completed": grounded})
        if i % 4 == 0:
            reflections.append({"recorded_at": f"{d}T21:00:00+00:00", "local_date": d.isoformat(), "type": "voice",
                                "theme": "crowds", "distress_before": 4, "distress_after": 3, "extracted_distress": 4,
                                "triggers": ["crowded places"], "voice_location": "outside", "risk_flag": i == 8})
    return {"patient_ref": "x", "timezone": "UTC", "checkins": checkins, "reflections": reflections,
            "health_days": health}


def test_insights_find_the_built_in_patterns(mock_mode):
    out = ml_client.get_insights("ref", rich_history())
    Insights.model_validate(out)
    flags = " | ".join(out["baseline_flags"])
    assert "grounding" in flags and "under 6 hours of sleep" in flags and "heart rate" in flags
    assert "crowded places" in flags and "safety flag" in flags and "TV" in flags
    assert out["top_triggers"][0] == "crowded places" and out["distress_change"] < 0
    assert ml_client.get_insights("ref", rich_history(), scenario="insights_no_flags")["baseline_flags"] == []
    empty = ml_client.get_insights("ref", {"checkins": [], "reflections": [], "health_days": []})
    assert empty["baseline_flags"] == [] and empty["distress_change"] is None


def test_mock_text_follows_the_language_rule(mock_mode):
    strings = []
    for table in (AUDIO_MOCKS, CONTEXT_MOCKS, VISION_MOCKS, CHECKIN_SCENARIOS, REFLECTION_SCENARIOS):
        strings.append(json.dumps(table, ensure_ascii=False))
    strings.append(json.dumps(ml_client.list_scenarios(), ensure_ascii=False))
    strings += ml_client.get_insights("ref", rich_history())["baseline_flags"]
    for s in strings:
        assert banned_in(s) == [], s[:200]


# ---- HTTP mode -----------------------------------------------------------------------------

GOOD = {
    "/v1/analyze/audio": AUDIO_MOCKS["tv_weather"],
    "/v1/analyze/context": CONTEXT_MOCKS["tv_weather"],
    "/v1/analyze/vision": VISION_MOCKS["kitchen"],
    "/v1/reflections/transcribe": {"text": "hello"},
    "/v1/journal/extract": REFLECTION_SCENARIOS["reflection_calm"]["extraction"],
    "/v1/insights": {"baseline_flags": [], "top_triggers": [], "distress_change": None,
                     "generated_at": "2026-11-26T10:00:00Z", "extra_field": "ignored"},
}


def live(handler, **over):
    ml_client.configure(ml_client.MLConfig(use_mock=False, base_url="http://ml.test/", api_key="test-key", **over),
                        transport=httpx.MockTransport(handler))


def call_all(scenario=None):
    return [
        ml_client.analyze_audio(fake_wav(), scenario=scenario),
        ml_client.analyze_context("words", scenario=scenario),
        ml_client.analyze_vision(fake_jpeg(), content_type="image/png", filename="f.png", scenario=scenario),
        ml_client.transcribe_reflection(fake_wav(), scenario=scenario),
        ml_client.extract_journal("some text", scenario=scenario),
        ml_client.get_insights("ref123", {"checkins": [], "reflections": [], "health_days": []}, scenario=scenario),
    ]


def test_http_mode_requests_match_the_contract():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=GOOD[request.url.path])

    live(handler)
    results = call_all(scenario="tv_weather")
    assert results[5]["generated_at"].startswith("2026-11-26") and "extra_field" not in results[5]
    assert [r.url.path for r in seen] == list(GOOD)
    assert all(r.method == "POST" and r.url.host == "ml.test" for r in seen)
    assert all(r.headers["authorization"] == "Bearer test-key" for r in seen)
    assert all(r.headers["x-mock-scenario"] == "tv_weather" for r in seen)

    def multipart(req, field, filename, ctype):
        assert req.headers["content-type"].startswith("multipart/form-data; boundary=")
        body = req.content
        assert f'name="{field}"; filename="{filename}"'.encode() in body and f"Content-Type: {ctype}".encode() in body

    multipart(seen[0], "audio", "checkin.wav", "audio/wav")
    multipart(seen[2], "image", "f.png", "image/png")
    multipart(seen[3], "audio", "reflection.m4a", "audio/mp4")
    assert json.loads(seen[1].content) == {"transcript": "words"}
    assert json.loads(seen[4].content) == {"text": "some text"}
    assert json.loads(seen[5].content) == {"patient_id": "ref123",
                                           "history": {"checkins": [], "reflections": [], "health_days": []}}

    # Timeouts: per function by default, one value when ML_TIMEOUT_SECONDS is set.
    reads = [r.extensions["timeout"]["read"] for r in seen]
    assert reads == [20.0, 10.0, 15.0, 30.0, 10.0, 30.0]
    assert all(r.extensions["timeout"]["connect"] == ml_client.CONNECT_TIMEOUT for r in seen)
    seen.clear()
    live(handler, timeout_override=4.5)
    call_all()
    assert {r.extensions["timeout"]["read"] for r in seen} == {4.5}
    assert not any("x-mock-scenario" in r.headers for r in seen)


@pytest.mark.parametrize("behaviour,error", [
    ("timeout", ml_client.MLTimeoutError),
    ("connect", ml_client.MLUnavailableError),
    ("http503", ml_client.MLUnavailableError),
    ("http400", ml_client.MLBadResponseError),
    ("not_json", ml_client.MLBadResponseError),
    ("wrong_shape", ml_client.MLBadResponseError),
])
def test_http_errors_are_clear(behaviour, error):
    def handler(request):
        if behaviour == "timeout":
            raise httpx.ReadTimeout("slow", request=request)
        if behaviour == "connect":
            raise httpx.ConnectError("refused", request=request)
        if behaviour == "http503":
            return httpx.Response(503, json={"detail": "down"})
        if behaviour == "http400":
            return httpx.Response(400, json={"detail": "bad"})
        if behaviour == "not_json":
            return httpx.Response(200, content=b"<html>oops</html>")
        return httpx.Response(200, json={"speech_detected": "maybe", "confidence": 7})

    live(handler)
    with pytest.raises(error) as info:
        ml_client.analyze_audio(fake_wav())
    assert info.value.function == "analyze_audio"
    if behaviour == "wrong_shape":
        assert "ML_CONTRACT.md" in str(info.value) and "speech_detected" in str(info.value)
    if behaviour == "timeout":
        assert "20s" in str(info.value)


def test_http_mode_with_respx():
    ml_client.configure(ml_client.MLConfig(use_mock=False, base_url="http://ml.respx.test"))  # default httpx client
    with respx.mock(base_url="http://ml.respx.test", assert_all_called=True) as mock:
        route = mock.post("/v1/analyze/context").respond(json=CONTEXT_MOCKS["person_tense"])
        health = mock.get("/v1/health").respond(json={"status": "ok"})
        out = ml_client.analyze_context("Hey, you, stop right there.")
        assert out["threat"] == "possible" and out["directed_at_user"] is True
        assert ml_client.health_check() is True
        assert route.calls.last.request.headers["user-agent"] == "vera-backend-ml-client/1"
        assert "authorization" not in route.calls.last.request.headers  # no ML_API_KEY set
        assert health.called


def test_health_check_modes():
    ml_client.configure(use_mock=True)
    assert ml_client.health_check() is True
    live(lambda r: httpx.Response(500))
    assert ml_client.health_check() is False

    def refuse(request):
        raise httpx.ConnectError("refused", request=request)

    live(refuse)
    assert ml_client.health_check() is False


# ---- the whole backend in live mode, against ml_stub_server -------------------------------

@pytest.fixture
def stub_live():
    import ml_stub_server
    with TestClient(ml_stub_server.app, base_url="http://ml.stub.test") as stub:
        ml_client.configure(ml_client.MLConfig(use_mock=False, base_url="http://ml.stub.test", mock_seed="1234"),
                            client=stub)
        yield stub


def test_backend_end_to_end_through_the_stub_server(stub_live, patient):
    r = patient.post("/api/v1/checkins/analyze",
                     files={"audio": ("a.wav", fake_wav(), "audio/wav"), "image": ("i.jpg", fake_jpeg(), "image/jpeg")},
                     data={"mock_scenario": "person_tense"})
    assert r.status_code == 200, r.text
    assert r.headers["X-Vera-ML-Mode"] == "live"
    body = r.json()
    assert body["audio"]["source_label"] == "person_nearby"
    assert body["context"]["threat"] == "possible" and body["vision"]["description"]

    r = patient.post("/api/v1/reflections/transcribe", files={"audio": ("r.m4a", fake_wav(), "audio/mp4")},
                     data={"mock_scenario": "reflection_misreading"})
    assert r.status_code == 200 and r.json()["text"] == REFLECTION_SCENARIOS["reflection_misreading"]["text"]
    r = patient.post("/api/v1/reflections/extract", json={"text": "This is a safety demo."})
    assert r.status_code == 200 and r.json()["risk_flag"] is True

    assert patient.get("/api/v1/insights").json() == {"disabled": True}
    patient.patch("/api/v1/me/settings", json={"analysis_enabled": True})
    r = patient.get("/api/v1/insights")
    assert r.status_code == 200 and set(r.json()) == {"baseline_flags", "top_triggers", "distress_change", "generated_at"}

    # Errors from the service come back as calm API errors.
    r = patient.post("/api/v1/reflections/extract", json={"text": "hi", "mock_scenario": "ml_unavailable"})
    assert r.status_code == 503 and r.json()["detail"].startswith("The analysis service isn't available")
    r = patient.post("/api/v1/reflections/extract", json={"text": "hi", "mock_scenario": "nope"})
    assert r.status_code == 422
    assert patient.get("/healthz").json()["ml_mode"] == "live"


def test_stub_server_rejects_bad_uploads(stub_live):
    r = stub_live.post("/v1/analyze/audio", files={"audio": ("a.txt", b"hello", "text/plain")})
    assert r.status_code == 415
    r = stub_live.post("/v1/analyze/vision", files={"image": ("a.jpg", fake_jpeg(), "image/jpeg")},
                       headers={"X-Mock-Scenario": "blurry"})
    assert r.status_code == 200 and r.json()["confidence"] < ml_client.LOW_CONFIDENCE
    assert stub_live.get("/v1/health").json()["status"] == "ok"
    too_big = stub_live.post("/v1/analyze/audio", content=b"x", headers={
        "content-type": "multipart/form-data; boundary=b", "content-length": str(26 * 1024 * 1024)})
    assert too_big.status_code == 413


def test_backend_maps_a_broken_ml_service_to_502(patient):
    live(lambda r: httpx.Response(200, json={"unexpected": True}))
    r = patient.post("/api/v1/reflections/extract", json={"text": "hello"})
    assert r.status_code == 502 and "unexpected" in r.json()["detail"]
    assert re.search(r"try again", r.json()["detail"])
