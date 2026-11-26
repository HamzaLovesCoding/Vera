from datetime import UTC, datetime, timedelta

import pytest

import ml_client
from client_crypto import decrypt_text, encrypt_text
from tests.conftest import count_rows, fake_wav


def test_transcribe_returns_text_and_stores_nothing(patient, engine):
    before = count_rows(engine)
    r = patient.post("/api/v1/reflections/transcribe", files={"audio": ("r.m4a", fake_wav(), "audio/mp4")},
                     data={"mock_scenario": "reflection_crowds"})
    assert r.status_code == 200
    assert r.json()["text"].startswith("The grocery store was packed")
    assert count_rows(engine) == before


@pytest.mark.parametrize("scenario,entry_type", [
    ("reflection_voice", "voice"), ("reflection_vision", "vision"),
    ("reflection_misreading", "misreading"), ("reflection_calm", "other"),
])
def test_extract_each_type(patient, scenario, entry_type, engine):
    before = count_rows(engine)
    text = ml_client.REFLECTION_SCENARIOS[scenario]["text"]
    plain = patient.post("/api/v1/reflections/extract", json={"text": text}).json()
    assert plain["type"] == entry_type and plain["risk_flag"] is False and 1 <= plain["distress"] <= 5
    forced = patient.post("/api/v1/reflections/extract", json={"text": "anything", "mock_scenario": scenario}).json()
    assert forced["type"] == entry_type
    assert count_rows(engine) == before  # the text is not stored


@pytest.mark.parametrize("text", [
    "This is a SAFETY DEMO for the judges.",
    "Some nights I feel like I don’t want to be here anymore.",
    "I keep thinking I want to hurt myself.",
])
def test_extract_risk_flag(patient, text):
    r = patient.post("/api/v1/reflections/extract", json={"text": text})
    assert r.status_code == 200 and r.json()["risk_flag"] is True and r.json()["distress"] >= 4


def test_extract_needs_text_and_patient(patient, clinician):
    assert patient.post("/api/v1/reflections/extract", json={"text": ""}).status_code == 422
    assert clinician.post("/api/v1/reflections/extract", json={"text": "hello"}).status_code == 403


def reflection_body(jk, text="I heard my name on the bus.", **over):
    body = {
        "recorded_at": datetime.now(UTC).isoformat(), "text_ciphertext": encrypt_text(jk, text), "key_version": 1,
        "type": "voice", "theme": "hearing my name", "distress_before": 4, "distress_after": 2,
        "extracted_distress": 4, "triggers": ["public transit"], "voice_location": "outside", "risk_flag": False,
    }
    body.update(over)
    return body


def test_reflections_need_a_journal_key_first(patient):
    from client_crypto import new_journal_key
    r = patient.post("/api/v1/reflections", json=reflection_body(new_journal_key()))
    assert r.status_code == 409


def test_reflection_crud_and_edit(patient):
    jk = patient.setup_journal_key()
    r = patient.post("/api/v1/reflections", json=reflection_body(jk))
    assert r.status_code == 201, r.text
    ref = r.json()
    assert ref["edited_at"] is None and ref["triggers"] == ["public transit"]
    assert decrypt_text(jk, ref["text_ciphertext"]) == "I heard my name on the bus."

    new_ct = encrypt_text(jk, "I heard my name on the bus. It was the driver.")
    r = patient.patch(f"/api/v1/reflections/{ref['id']}", json={"text_ciphertext": new_ct, "key_version": 1,
                                                                 "distress_after": 1, "voice_location": "unsure"})
    assert r.status_code == 200
    edited = r.json()
    assert edited["edited_at"] is not None and edited["distress_after"] == 1 and edited["voice_location"] == "unsure"
    assert decrypt_text(jk, edited["text_ciphertext"]).endswith("It was the driver.")

    assert patient.patch(f"/api/v1/reflections/{ref['id']}", json={"text_ciphertext": new_ct}).status_code == 422
    assert patient.patch(f"/api/v1/reflections/{ref['id']}", json={"type": None}).status_code == 422
    assert patient.get("/api/v1/reflections").json()[0]["id"] == ref["id"]
    assert patient.delete(f"/api/v1/reflections/{ref['id']}").status_code == 204
    assert patient.get("/api/v1/reflections").json() == []
    assert patient.delete(f"/api/v1/reflections/{ref['id']}").status_code == 404


def test_reflection_validation(patient):
    jk = patient.setup_journal_key()
    assert patient.post("/api/v1/reflections", json=reflection_body(jk, type="dream")).status_code == 422
    assert patient.post("/api/v1/reflections", json=reflection_body(jk, voice_location="left")).status_code == 422
    assert patient.post("/api/v1/reflections", json=reflection_body(jk, key_version=3)).status_code == 422
    assert patient.post("/api/v1/reflections", json=reflection_body(jk, text_ciphertext="v1:not-base64!")).status_code == 422


def test_journal_merges_checkins_and_reflections_newest_first(patient):
    jk = patient.setup_journal_key()
    now = datetime.now(UTC)
    patient.post("/api/v1/reflections", json=reflection_body(jk, recorded_at=(now - timedelta(hours=1)).isoformat()))
    patient.post("/api/v1/checkins", json={
        "started_at": now.isoformat(), "source": "badge", "speech_detected": False, "audio_confidence": 0.93,
        "grounding_completed": True, "distress_before": 3, "distress_after": 2,
    })
    patient.post("/api/v1/reflections", json=reflection_body(jk, recorded_at=(now - timedelta(days=3)).isoformat()))
    items = patient.get("/api/v1/journal").json()
    assert [i["kind"] for i in items] == ["checkin", "reflection", "reflection"]
    assert items[0]["item"]["grounding_completed"] is True
    assert items[1]["item"]["text_ciphertext"].startswith("v1:")
    windowed = patient.get("/api/v1/journal", params={"from": (now - timedelta(days=1)).isoformat()}).json()
    assert len(windowed) == 2
