"""'Delete all my data' really deletes everything."""
from __future__ import annotations

from sqlalchemy import inspect, text

from app.db import engine
from conftest import connect, make_entry, register


def _rows_mentioning(user_id: str) -> dict:
    found = {}
    with engine.connect() as conn:
        for table in inspect(engine).get_table_names():
            n = sum(1 for row in conn.execute(text(f"SELECT * FROM {table}")) if user_id in [str(v) for v in row])
            if n:
                found[table] = n
    return found


def test_delete_all_my_data(client, patient, clinician):
    other = register(client, "patient", "Other Patient")
    make_entry(other)

    make_entry(patient)
    patient.post("/checkins", json={"distress_before": 3, "transcript": patient.encrypt("words", "checkin")})
    patient.put("/safety/contacts", json={"contacts": [{"name": "Sam", "phone": "+15555550123"}], "message": "Hi"})
    patient.patch("/me/settings", json={"health_sharing_enabled": True, "analysis_enabled": True})
    patient.post("/health/daily", json={"days": [{"day": "2026-01-01", "sleep_hours": 6}]})
    patient.post("/access/invites")
    connect(patient, clinician)
    clinician.get(f"/clinician/patients/{patient.id}/summary")
    clinician.get(f"/clinician/patients/{patient.id}/insights")
    patient.post("/coping/suggest", json={"hour": 20})
    import base64, io, wave
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(16000), w.writeframes(b"\x00\x00" * 16000 * 10)
    patient.post("/voice/enroll", json={"audio_b64": base64.b64encode(buf.getvalue()).decode()})

    before = _rows_mentioning(patient.id)
    for table in ("users", "journal_entries", "checkins", "trusted_contacts", "health_daily", "invites",
                  "access_grants", "key_envelopes", "audit_events", "insights_cache", "coping_profiles",
                  "voice_prints"):
        assert table in before, f"test setup should have put data in {table}"

    assert patient.delete("/me").status_code == 204

    assert _rows_mentioning(patient.id) == {}
    assert patient.get("/me").status_code == 401
    assert clinician.get("/clinician/patients").json() == []
    # Other people's data is untouched.
    assert len(other.get("/journal/entries").json()) == 1
    assert clinician.get("/me").status_code == 200
