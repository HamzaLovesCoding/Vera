import os
import sys
import threading
from datetime import UTC, datetime, timedelta

import pytest

import ml_client
from client_crypto import encrypt_text
from tests.conftest import count_rows, fake_jpeg, fake_wav

ANALYZE = "/api/v1/checkins/analyze"


def analyze(user, *, audio=None, image=None, scenario=None, how="form", **kw):
    files = {"audio": ("clip.wav", audio if audio is not None else fake_wav(), "audio/wav")}
    if image is not None:
        files["image"] = ("frame.jpg", image, "image/jpeg")
    data, params, headers = {}, {}, {}
    if scenario and how == "form":
        data["mock_scenario"] = scenario
    elif scenario and how == "query":
        params["mock_scenario"] = scenario
    elif scenario and how == "header":
        headers["X-Mock-Scenario"] = scenario
    return user.post(ANALYZE, files=files, data=data, params=params, headers=headers, **kw)


# ---- analyze ---------------------------------------------------------------------------------

def test_analyze_speech_from_tv_with_context_and_vision(patient):
    r = analyze(patient, image=fake_jpeg(), scenario="tv_weather")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["audio"]["speech_detected"] is True and body["audio"]["source_label"] == "tv"
    assert body["audio"]["transcript"].startswith("Tomorrow looks cloudy")
    assert body["context"]["threat"] == "none" and body["context"]["directed_at_user"] is False
    assert "No threat detected" in body["context"]["neutral_reading"]
    assert body["vision"]["objects"] and body["vision"]["confidence"] >= 0.6
    assert r.headers["X-Vera-ML-Mode"] == "mock"


@pytest.mark.parametrize("how", ["form", "query", "header"])
def test_scenario_can_be_forced_three_ways(patient, how):
    r = analyze(patient, scenario="person_lunch", how=how)
    assert r.status_code == 200
    assert r.json()["context"]["directed_at_user"] is True


def test_own_voice_and_no_speech_skip_the_context_check(patient):
    own = analyze(patient, scenario="own_voice").json()
    assert own["audio"]["own_voice"] is True and own["context"] is None
    quiet = analyze(patient, scenario="quiet_room").json()
    assert quiet["audio"]["speech_detected"] is False and quiet["audio"]["transcript"] is None
    assert quiet["context"] is None


def test_vision_is_null_without_an_image(patient):
    assert analyze(patient, scenario="tv_weather").json()["vision"] is None


def test_low_confidence_unclear_and_disagreeing_states(patient):
    unclear = analyze(patient, image=fake_jpeg(), scenario="unclear_speech").json()
    assert unclear["audio"]["confidence"] < 0.6
    assert unclear["context"]["threat"] == "unclear"
    assert unclear["vision"]["confidence"] < 0.6
    disagree = analyze(patient, image=fake_jpeg(), scenario="models_disagree").json()
    assert disagree["vision"]["models_agree"] is False
    tense = analyze(patient, scenario="person_tense").json()
    assert tense["context"]["threat"] == "possible" and tense["context"]["directed_at_user"] is True


def test_unknown_scenario_is_422_and_ml_down_is_a_calm_503(patient):
    r = analyze(patient, scenario="not_a_scenario")
    assert r.status_code == 422 and "scenarios" in r.json()["detail"]
    r = analyze(patient, scenario="ml_unavailable")
    assert r.status_code == 503
    assert r.json() == {"detail": "The analysis service isn't available right now. Please try again in a moment."}


def test_analyze_input_checks(patient, clinician, client):
    assert patient.post(ANALYZE, files={"image": ("f.jpg", fake_jpeg(), "image/jpeg")}).status_code == 422
    assert patient.post(ANALYZE, files={"audio": ("a.txt", b"hello there", "text/plain")}).status_code == 415
    assert patient.post(ANALYZE, json={"audio": "x"}).status_code == 415
    assert patient.post(ANALYZE, files={"video": ("v.mp4", b"x", "video/mp4")}).status_code == 400
    assert analyze(clinician, scenario="tv_weather").status_code == 403
    assert client.post(ANALYZE, files={"audio": ("clip.wav", fake_wav(), "audio/wav")}).status_code == 401


def test_audio_type_is_sniffed_when_the_content_type_is_generic(patient):
    r = patient.post(ANALYZE, files={"audio": ("blob", fake_wav(), "application/octet-stream")},
                     data={"mock_scenario": "quiet_room"})
    assert r.status_code == 200


def test_analyze_stores_nothing(patient, engine):
    before = count_rows(engine)
    for scenario in ("tv_weather", "person_tense", "own_voice", "quiet_room"):
        assert analyze(patient, image=fake_jpeg(), scenario=scenario).status_code == 200
    assert count_rows(engine) == before


def test_large_audio_never_touches_the_disk(patient, monkeypatch):
    """Starlette would spool a >1 MB upload to a temp file; ours must stay in memory."""
    writes: list = []
    active = threading.Event()

    def hook(event, args):
        if not active.is_set():
            return
        if event == "open":
            path, mode, flags = (list(args) + [None, None, None])[:3]
            by_mode = isinstance(mode, str) and any(m in mode for m in "wax+")
            by_flags = isinstance(flags, int) and bool(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT))
            if by_mode or by_flags:
                writes.append(path)
        if event in ("tempfile.mkstemp", "tempfile.mkdtemp"):
            writes.append(event)

    sys.addaudithook(hook)  # audit hooks can't be removed; the flag switches it off afterwards
    big_audio = fake_wav(3_000_000)  # 3 MB, built in memory
    active.set()
    try:
        r = analyze(patient, audio=big_audio, image=fake_jpeg(1_500_000), scenario="tv_weather")
    finally:
        active.clear()
    assert r.status_code == 200, r.text
    assert writes == []


def test_upload_size_limit(patient, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "max_audio_bytes", 10_000)
    r = analyze(patient, audio=fake_wav(20_000), scenario="tv_weather")
    assert r.status_code == 413


def test_random_mock_results_vary_and_repeat_with_a_seed(patient):
    first = [analyze(patient).json()["audio"]["transcript"] for _ in range(12)]
    ml_client.reset_mocks()
    second = [analyze(patient).json()["audio"]["transcript"] for _ in range(12)]
    assert first == second  # MOCK_ML_SEED is set in tests
    assert len(set(first)) >= 4  # and they vary


# ---- stored check-ins -------------------------------------------------------------------------

def checkin_body(**over):
    body = {
        "started_at": datetime.now(UTC).isoformat(), "source": "simulator",
        "distress_before": 4, "distress_after": None, "speech_detected": True,
        "source_label": "tv", "own_voice": False, "threat": "none", "directed_at_user": False,
        "audio_confidence": 0.89, "vision_confidence": 0.92, "vision_models_agree": True,
        "grounding_completed": False, "transcript_ciphertext": None, "key_version": None,
    }
    body.update(over)
    return body


def test_create_patch_list_delete_checkins(patient):
    r = patient.post("/api/v1/checkins", json=checkin_body())
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["id"] and c["created_at"] and c["distress_before"] == 4 and c["source_label"] == "tv"
    r = patient.patch(f"/api/v1/checkins/{c['id']}", json={"distress_after": 2, "grounding_completed": True})
    assert r.status_code == 200 and r.json()["distress_after"] == 2 and r.json()["grounding_completed"] is True
    old = patient.post("/api/v1/checkins", json=checkin_body(
        started_at=(datetime.now(UTC) - timedelta(days=10)).isoformat())).json()
    listed = patient.get("/api/v1/checkins").json()
    assert [x["id"] for x in listed] == [c["id"], old["id"]]  # newest first
    recent = patient.get("/api/v1/checkins", params={"from": (datetime.now(UTC) - timedelta(days=2)).isoformat()}).json()
    assert [x["id"] for x in recent] == [c["id"]]
    assert patient.delete(f"/api/v1/checkins/{old['id']}").status_code == 204
    assert len(patient.get("/api/v1/checkins").json()) == 1


def test_date_only_ranges_include_the_whole_day(patient):
    patient.post("/api/v1/checkins", json=checkin_body(started_at="2026-01-10T23:30:00-08:00"))
    patient.post("/api/v1/checkins", json=checkin_body(started_at="2026-01-12T08:00:00-08:00"))
    got = patient.get("/api/v1/checkins", params={"from": "2026-01-10", "to": "2026-01-10", "tz": "America/Los_Angeles"}).json()
    assert len(got) == 1
    assert patient.get("/api/v1/checkins", params={"from": "not-a-date"}).status_code == 422


def test_transcripts_are_saved_only_when_the_setting_is_on(patient):
    jk = patient.setup_journal_key()
    ct = encrypt_text(jk, "Has anyone seen my keys?")
    body = checkin_body(transcript_ciphertext=ct, key_version=1)
    assert patient.post("/api/v1/checkins", json=body).status_code == 409
    patient.patch("/api/v1/me/settings", json={"save_context_transcripts": True})
    r = patient.post("/api/v1/checkins", json=body)
    assert r.status_code == 201 and r.json()["transcript_ciphertext"] == ct
    assert patient.post("/api/v1/checkins", json=checkin_body(transcript_ciphertext=ct, key_version=2)).status_code == 422
    assert patient.post("/api/v1/checkins", json=checkin_body(transcript_ciphertext=ct)).status_code == 422
    assert patient.post("/api/v1/checkins", json=checkin_body(transcript_ciphertext="plain words", key_version=1)).status_code == 422


def test_checkin_validation_and_ownership(patient, make_patient, clinician):
    assert patient.post("/api/v1/checkins", json=checkin_body(distress_before=7)).status_code == 422
    assert patient.post("/api/v1/checkins", json=checkin_body(threat="maybe")).status_code == 422
    assert patient.post("/api/v1/checkins", json=checkin_body(audio_confidence=1.5)).status_code == 422
    mine = patient.post("/api/v1/checkins", json=checkin_body()).json()
    other = make_patient()
    assert other.patch(f"/api/v1/checkins/{mine['id']}", json={"distress_after": 1}).status_code == 404
    assert other.delete(f"/api/v1/checkins/{mine['id']}").status_code == 404
    assert clinician.get("/api/v1/checkins").status_code == 403
