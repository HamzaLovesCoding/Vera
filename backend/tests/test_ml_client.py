"""The ML interface: mock coverage, language rule, and the real HTTP path."""
from __future__ import annotations

import json
from datetime import datetime, timezone

import httpx
import pytest

import ml_client
import ml_mocks
from app.config import settings


def test_every_mock_obeys_the_language_rule():
    texts = []
    for s in ml_mocks.AUDIO_SCENARIOS:
        a = ml_mocks.analyze_audio(s)
        texts.append(ml_mocks.analyze_context(a.transcript, s).neutral_reading)
    texts += [ml_mocks.analyze_vision(s).description for s in ml_mocks.VISION_SCENARIOS]
    for t in texts:
        assert ml_client.language_ok(t), t


def test_mocks_cover_every_ui_state():
    audio = [ml_mocks.analyze_audio(s) for s in ml_mocks.AUDIO_SCENARIOS]
    assert any(not a.speech_detected for a in audio)
    assert any(a.own_voice for a in audio)
    assert any(a.confidence < 0.5 for a in audio)
    assert {a.source_label for a in audio} >= {"none", "tv", "person_nearby", "next_room", "phone_speaker", "user"}
    threats = {ml_mocks.analyze_context(a.transcript, s).threat for a, s in zip(audio, ml_mocks.AUDIO_SCENARIOS) if a.speech_detected}
    assert threats == {"none", "unclear", "possible"}
    vision = [ml_mocks.analyze_vision(s) for s in ml_mocks.VISION_SCENARIOS]
    assert any(v.confidence < 0.5 for v in vision) and any(not v.models_agree for v in vision)
    risks = [ml_mocks.extract_journal(ml_mocks.transcribe_reflection(s).text).risk_flag for s in ml_mocks.REFLECTION_SCENARIOS]
    assert True in risks and False in risks


def test_unknown_transcript_is_unclear_never_a_guess():
    r = ml_mocks.analyze_context("something the mock has never seen")
    assert r.threat == "unclear" and r.directed_at_user == "unclear"


def test_random_mocks_vary():
    labels = {ml_client.analyze_audio(b"").source_label for _ in range(200)}
    assert len(labels) >= 5


def test_language_guard_replaces_judging_text(monkeypatch):
    bad = ml_client.ContextResult(
        neutral_reading="That voice wasn't real, it's all in your head.", directed_at_user="no", threat="none", confidence=0.9
    )
    monkeypatch.setattr(ml_mocks, "analyze_context", lambda *a, **k: bad)
    out = ml_client.analyze_context("x")
    assert "real" not in out.neutral_reading and ml_client.language_ok(out.neutral_reading)


@pytest.fixture
def real_ml(monkeypatch):
    """Switch to real mode and route httpx to a fake ML server."""
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append((request.url.path, body, request.headers.get("authorization")))
        if request.url.path == "/v1/analyze_audio":
            return httpx.Response(200, json={"speech_detected": True, "transcript": "hi", "source_label": "tv", "own_voice": False, "confidence": 0.7})
        if request.url.path == "/v1/extract_journal":
            return httpx.Response(200, json={"type": "nonsense"})  # contract violation
        if request.url.path == "/v1/get_insights":
            return httpx.Response(200, json={"baseline_flags": [], "top_triggers": [], "distress_change": None, "generated_at": "2026-01-01T00:00:00Z"})
        return httpx.Response(500)

    real_client = httpx.Client
    monkeypatch.setattr(ml_client.httpx, "Client", lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(settings, "use_mock_ml", False)
    monkeypatch.setattr(settings, "ml_base_url", "http://ml.test")
    monkeypatch.setattr(settings, "ml_api_key", "k123")
    return calls


def test_real_mode_posts_base64_with_api_key(real_ml):
    r = ml_client.analyze_audio(b"\x00\x01", "audio/mp4")
    assert r.source_label == "tv"
    path, body, auth = real_ml[0]
    assert path == "/v1/analyze_audio" and body == {"audio_b64": "AAE=", "mime_type": "audio/mp4"} and auth == "Bearer k123"


def test_real_mode_contract_violation_raises(real_ml):
    with pytest.raises(ml_client.MLUnavailable):
        ml_client.extract_journal("text")


def test_real_mode_server_error_raises(real_ml):
    with pytest.raises(ml_client.MLUnavailable):
        ml_client.analyze_context("x")


def test_real_mode_insights_payload(real_ml):
    data = ml_client.InsightsInput(
        window_days=60,
        checkins=[ml_client.InsightsCheckIn(at=datetime(2026, 1, 1, tzinfo=timezone.utc), distress_before=4, distress_after=2, speech_detected=False, source_label="none")],
        entries=[],
        health=[],
    )
    ml_client.get_insights("p1", data)
    path, body, _ = real_ml[0]
    assert path == "/v1/get_insights" and body["patient_id"] == "p1" and body["data"]["checkins"][0]["distress_before"] == 4


def test_commanding_voice_theme_and_shift_flag():
    from datetime import timedelta

    assert ml_mocks.extract_journal("A voice kept telling me to leave the room.").theme == "commanding voice"
    now = datetime(2026, 6, 1, tzinfo=timezone.utc)

    def entry(days_ago, theme):
        return ml_client.InsightsEntry(at=now - timedelta(days=days_ago), type="voice", theme=theme, distress=3, triggers=[])

    earlier = [entry(30 + i, "commenting voice") for i in range(10)] + [entry(45, "commanding voice")]
    recent = [entry(i, "commanding voice") for i in range(1, 7)] + [entry(2, "commenting voice"), entry(3, "work")]
    data = ml_client.InsightsInput(window_days=60, entries=earlier + recent, checkins=[], health=[])
    titles = [f.title for f in ml_mocks.get_insights("p", data).baseline_flags]
    assert 'Shift toward "commanding voice" reflections' in titles

    steady = ml_client.InsightsInput(window_days=60, entries=earlier + [entry(i, "commenting voice") for i in range(8)], checkins=[], health=[])
    assert not any("Shift toward" in f.title for f in ml_mocks.get_insights("p", steady).baseline_flags)


def test_language_guard_recognises_smart_apostrophes():
    for word in ("isn’t", "wasn’t", "aren’t", "weren’t"):
        assert not ml_client.language_ok(f"{word} real")


def test_unapproved_ml_suggestion_is_dropped(monkeypatch):
    ctx = ml_client.CopingContext(hour=9)
    response = ml_mocks.suggest_coping(None, ["hum"], ctx)
    assert response.strategy == "hum"
    monkeypatch.setattr(settings, "use_mock_ml", False)
    monkeypatch.setattr(ml_client, "_post", lambda *args: response)
    assert ml_client.suggest_coping(None, [], ctx).strategy is None


def test_early_signs_are_language_checked_and_optional():
    signs = ml_client.EarlySigns(
        status="one_change", recent_days=14, usual_days=46,
        signals=[ml_client.EarlySignal(key="theme", area="themes", recent=0.6, usual=0.1, n_recent=9, n_usual=20,
                                       changed=True, label="paranoid thoughts")],
    )
    result = ml_mocks.get_insights("p", ml_client.InsightsInput(window_days=60, checkins=[], entries=[], health=[]))
    assert result.early_signs.status == "not_enough_data"
    result.early_signs = signs
    original, ml_mocks.get_insights = ml_mocks.get_insights, lambda *a: result
    try:
        out = ml_client.get_insights("p", None)
    finally:
        ml_mocks.get_insights = original
    assert out.early_signs.signals[0].label == "one theme"
    old = result.model_dump(mode="json")
    del old["early_signs"]                       # an ML service from before this existed still works
    assert ml_client.Insights.model_validate(old).early_signs is None
