"""Coping coach, voice enrollment and the clinician's strategy list."""
from __future__ import annotations

import base64
import io
import wave

import httpx
import pytest

import ml_client
from app.config import settings
from app.db import SessionLocal
from app.models import CopingProfile, VoicePrint
from conftest import connect, register


def _wav(seconds: float) -> str:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"\x00\x00" * int(16000 * seconds))
    return base64.b64encode(buf.getvalue()).decode()


def _profile(patient_id: str):
    with SessionLocal() as db:
        row = db.get(CopingProfile, patient_id)
        return dict(row.data) if row else None


def test_suggest_then_rating_teaches_the_model(patient):
    r = patient.post("/coping/suggest", json={"hour": 20, "people_nearby": None, "earbuds": False})
    assert r.status_code == 200
    s = r.json()
    assert s["strategy"] in ml_client.COPING_STRATEGIES and len(s["x"]) == 9
    assert s["breathing"] == {"inhale_ms": 4000, "exhale_ms": 6000, "cycles": 6}
    assert "model" not in s  # the phone never gets the model

    c = patient.post("/checkins", json={
        "distress_before": 4, "distress_after": 2,
        "coping": {"strategy": s["strategy"], "x": s["x"], "propensity": s["propensity"], "hour": 20,
                   "tried": True, "rating": "helped"},
    })
    assert c.status_code == 201
    assert c.json()["coping_strategy"] == s["strategy"] and c.json()["coping_rating"] == "helped"
    assert _profile(patient.id)["model"]["counts"][s["strategy"]] == 1


def test_noisy_reaches_the_coach(patient):
    quiet = patient.post("/coping/suggest", json={"hour": 20}).json()["x"]
    loud = patient.post("/coping/suggest", json={"hour": 20, "noisy": True}).json()["x"]
    assert quiet[-1] == 0.0 and loud[-1] == 1.0  # "noisy" is the coach's last feature


def test_only_approved_strategies_are_suggested(patient, clinician):
    connect(patient, clinician)
    t = clinician.get(f"/clinician/patients/{patient.id}/toolkit")
    assert t.status_code == 200 and all(x["approved"] for x in t.json()["strategies"])

    r = clinician.put(f"/clinician/patients/{patient.id}/toolkit", json={"approved": ["hum"]})
    assert r.status_code == 200
    assert [x["id"] for x in r.json()["strategies"] if x["approved"]] == ["hum"]
    for _ in range(5):
        assert patient.post("/coping/suggest", json={"hour": 20}).json()["strategy"] == "hum"

    clinician.put(f"/clinician/patients/{patient.id}/toolkit", json={"approved": []})
    assert patient.post("/coping/suggest", json={"hour": 20}).json()["strategy"] is None

    assert clinician.put(f"/clinician/patients/{patient.id}/toolkit", json={"approved": ["nap"]}).status_code == 422
    actions = {(e["action"], e["resource"]) for e in patient.get("/audit").json()}
    assert ("changed", "toolkit") in actions


def test_toolkit_needs_a_grant(patient, clinician):
    assert clinician.get(f"/clinician/patients/{patient.id}/toolkit").status_code == 403
    assert clinician.put(f"/clinician/patients/{patient.id}/toolkit", json={"approved": []}).status_code == 403


@pytest.mark.parametrize("strategy", ["postpone", "music", "check_reminder"])
def test_paused_ideas_are_never_suggested(patient, clinician, strategy):
    """postpone needs a reminder Vera doesn't have; earbuds and check_shown are always sent as false."""
    connect(patient, clinician)
    clinician.put(f"/clinician/patients/{patient.id}/toolkit", json={"approved": [strategy]})
    alone = {"hour": 12, "people_nearby": False, "others_talking": False, "earbuds": True}
    assert patient.post("/coping/suggest", json=alone).json()["strategy"] is None


def test_one_patient_cannot_rate_anothers_suggestion(client, patient):
    other = register(client, "patient", "Other Example")
    s = patient.post("/coping/suggest", json={"hour": 20}).json()
    before = _profile(patient.id)
    stolen = {"coping": {"strategy": s["strategy"], "x": s["x"], "tried": True, "rating": "no"}}

    # The rating only ever goes to the signed-in user's own model. This one has none yet, so nothing is learned.
    assert other.post("/checkins", json=stolen).status_code == 201
    assert _profile(patient.id) == before and _profile(other.id) is None

    # Naming the other patient in the body changes nothing either.
    other.post("/coping/suggest", json={"hour": 20})
    assert other.post("/checkins", json={**stolen, "patient_id": patient.id}).status_code == 201
    assert _profile(patient.id) == before
    assert _profile(other.id)["model"]["counts"][s["strategy"]] == 1


def test_deleting_the_account_deletes_the_coach_model(patient):
    patient.post("/coping/suggest", json={"hour": 20})
    assert _profile(patient.id) is not None
    assert patient.delete("/me").status_code == 204
    assert _profile(patient.id) is None


def test_coach_needs_a_signed_in_patient(client):
    assert client.post("/coping/suggest", json={"hour": 20}).status_code == 401


def test_coping_in_insights(patient, clinician):
    connect(patient, clinician)
    patient.patch("/me/settings", json={"analysis_enabled": True})
    s = patient.post("/coping/suggest", json={"hour": 9}).json()
    for rating in ("helped", "no"):
        patient.post("/checkins", json={"coping": {"strategy": s["strategy"], "x": s["x"], "rating": rating}})
    ins = clinician.get(f"/clinician/patients/{patient.id}/insights?refresh=true").json()["insights"]
    assert ins["coping"] == [{"strategy": s["strategy"], "suggested": 2, "rated": 2, "help_rate": 0.5}]


def test_voice_enroll_status_and_forget(patient):
    assert patient.get("/voice").json() == {"enrolled": False}
    assert patient.post("/voice/enroll", json={"audio_b64": _wav(3)}).status_code == 422
    r = patient.post("/voice/enroll", json={"audio_b64": _wav(10)})
    assert r.status_code == 200 and r.json()["enrolled"] is True
    assert patient.get("/voice").json() == {"enrolled": True}
    assert patient.delete("/voice").status_code == 204
    assert patient.get("/voice").json() == {"enrolled": False}


def test_voiceprint_goes_with_checkin_audio(patient, monkeypatch):
    patient.post("/voice/enroll", json={"audio_b64": _wav(10)})
    seen = {}

    def fake(audio, mime, scenario=None, voiceprint=None):
        seen["voiceprint"] = voiceprint
        return ml_client.AudioResult(speech_detected=False, transcript="", source_label="none", own_voice=False,
                                     confidence=0.9)

    monkeypatch.setattr(ml_client, "analyze_audio", fake)
    assert patient.post("/checkins/analyze", json={"audio_b64": _wav(2), "audio_mime": "audio/wav"}).status_code == 200
    assert seen["voiceprint"] and len(seen["voiceprint"]) == 192


def test_ml_outage_never_blocks_saving(patient, monkeypatch):
    s = patient.post("/coping/suggest", json={"hour": 20}).json()

    def boom(*a, **k):
        raise ml_client.MLUnavailable("x")

    monkeypatch.setattr(ml_client, "rate_coping", boom)
    c = patient.post("/checkins", json={"coping": {"strategy": s["strategy"], "x": s["x"], "rating": "helped"}})
    assert c.status_code == 201
    monkeypatch.setattr(ml_client, "suggest_coping", boom)
    assert patient.post("/coping/suggest", json={"hour": 20}).status_code == 503
    monkeypatch.setattr(ml_client, "enroll_voice", boom)
    assert patient.post("/voice/enroll", json={"audio_b64": _wav(10)}).status_code == 503


def test_clinician_cannot_use_patient_endpoints(clinician):
    assert clinician.post("/coping/suggest", json={"hour": 20}).status_code == 403
    assert clinician.get("/voice").status_code == 403


@pytest.fixture
def real_ml(monkeypatch):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        body = json.loads(request.content)
        calls.append((request.url.path, body))
        if request.url.path == "/v1/suggest_coping":
            return httpx.Response(200, json={"strategy": "mystery", "propensity": 0.5, "x": [1.0] * 9,
                                             "model": {"dim": 9}, "breathing": {"inhale_ms": 4000,
                                                                                "exhale_ms": 6000, "cycles": 6}})
        if request.url.path == "/v1/rate_coping":
            return httpx.Response(200, json={"model": {"dim": 9, "n": 1}})
        if request.url.path == "/v1/enroll_voice":
            return httpx.Response(200, json={"voiceprint": [0.1, 0.2] * 96, "windows": 3, "consistency": 0.9})
        if request.url.path == "/v1/analyze_audio":
            return httpx.Response(200, json={"speech_detected": False, "transcript": "", "source_label": "none",
                                             "own_voice": False, "confidence": 0.9})
        return httpx.Response(500)

    real_client = httpx.Client
    monkeypatch.setattr(ml_client.httpx, "Client", lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(settings, "use_mock_ml", False)
    return calls


def test_real_mode_payloads(real_ml):
    ctx = ml_client.CopingContext(hour=20, people_nearby=True)
    out = ml_client.suggest_coping(None, ["hum"], ctx)
    assert out.strategy is None  # unknown ids are dropped: the app has no wording for them
    path, body = real_ml[0]
    assert path == "/v1/suggest_coping" and body["approved"] == ["hum"] and body["context"]["hour"] == 20
    assert ml_client.rate_coping({"dim": 9}, "hum", [1.0] * 9, "helped").model == {"dim": 9, "n": 1}
    assert ml_client.enroll_voice(b"\x00").voiceprint == [0.1, 0.2] * 96
    ml_client.analyze_audio(b"\x00", "audio/wav", voiceprint=[0.1, 0.2] * 96)
    assert real_ml[-1][1]["voiceprint"] == [0.1, 0.2] * 96
    ml_client.analyze_audio(b"\x00", "audio/wav")
    assert "voiceprint" not in real_ml[-1][1]


def test_reach_out_needs_a_trusted_contact(patient, clinician):
    connect(patient, clinician)
    clinician.put(f"/clinician/patients/{patient.id}/toolkit", json={"approved": ["reach_out"]})
    assert patient.post("/coping/suggest", json={"hour": 12}).json()["strategy"] is None

    contacts = {"contacts": [{"name": "Sam", "phone": "+15555550123"}], "message": "Can you call me?"}
    assert patient.put("/safety/contacts", json=contacts).status_code == 200
    assert patient.post("/coping/suggest", json={"hour": 12}).json()["strategy"] == "reach_out"

    # Everything turned off stays off, contacts or not.
    patient.delete("/safety/contacts")
    clinician.put(f"/clinician/patients/{patient.id}/toolkit", json={"approved": []})
    assert patient.post("/coping/suggest", json={"hour": 12}).json()["strategy"] is None


@pytest.mark.parametrize("operation", ["suggest", "rate"])
def test_clinician_change_during_coaching_wins(patient, clinician, monkeypatch, operation):
    connect(patient, clinician)
    url = f"/clinician/patients/{patient.id}/toolkit"
    clinician.put(url, {"approved": ["hum"]})
    original = getattr(ml_client, operation + "_coping")

    def racing(*args):
        assert clinician.put(url, {"approved": []}).status_code == 200
        return original(*args)

    monkeypatch.setattr(ml_client, operation + "_coping", racing)
    s = patient.post("/coping/suggest", {"hour": 10}).json()
    if operation == "suggest":
        assert s["strategy"] is None and s["propensity"] is None
    else:
        rating = {"strategy": "hum", "x": s["x"], "rating": "helped"}
        assert patient.post("/checkins", {"coping": rating}).status_code == 201
        assert _profile(patient.id)["model"]["counts"]["hum"] == 1
    assert _profile(patient.id)["approved"] == []


@pytest.mark.parametrize("length,last", [(191, 0.), (193, 0.), (192, float("nan")), (192, "1"), (192, True)])
def test_bad_enrollment_response_keeps_previous_voice(patient, monkeypatch, length, last):
    assert patient.post("/voice/enroll", {"audio_b64": _wav(10)}).status_code == 200
    with SessionLocal() as db:
        before = db.get(VoicePrint, patient.id).data
    monkeypatch.setattr(settings, "use_mock_ml", False)
    payload = {"voiceprint": [0.] * (length - 1) + [last], "windows": 3, "consistency": 0.9}

    class MalformedResponse(httpx.Response):
        def json(self):
            return payload

    real_client = httpx.Client
    transport = httpx.MockTransport(lambda req: MalformedResponse(200))
    monkeypatch.setattr(ml_client.httpx, "Client", lambda **kw: real_client(transport=transport, **kw))
    assert patient.post("/voice/enroll", {"audio_b64": _wav(10)}).status_code == 503
    with SessionLocal() as db:
        assert db.get(VoicePrint, patient.id).data == before
