"""Health daily metrics: upsert by date, read, delete, and the sharing toggle."""

from datetime import date, timedelta

from sqlalchemy import text


def day(d: date, **over):
    body = {"date": d.isoformat(), "sleep_minutes": 420, "resting_hr": 62.0, "hrv_ms": 48.0, "steps": 6400}
    body.update(over)
    return body


def test_sync_needs_health_sharing_on(patient):
    r = patient.post("/api/v1/health/daily", json={"days": [day(date(2026, 11, 1))]})
    assert r.status_code == 409 and "turned off" in r.json()["detail"]


def test_upsert_get_and_update(patient, engine):
    patient.patch("/api/v1/me/settings", json={"health_sharing_enabled": True})
    d0 = date(2026, 11, 1)
    r = patient.post("/api/v1/health/daily", json={"days": [day(d0 + timedelta(days=2)), day(d0), day(d0 + timedelta(days=1))]})
    assert r.status_code == 200 and r.json() == {"upserted": 3}
    got = patient.get("/api/v1/health/daily").json()
    assert [g["date"] for g in got] == ["2026-11-01", "2026-11-02", "2026-11-03"]  # oldest first

    # Same date again: updated in place, not duplicated. Nulls are allowed (e.g. no watch that night).
    r = patient.post("/api/v1/health/daily", json={"days": [day(d0, sleep_minutes=300, hrv_ms=None)]})
    assert r.json() == {"upserted": 1}
    got = patient.get("/api/v1/health/daily").json()
    assert len(got) == 3 and got[0]["sleep_minutes"] == 300 and got[0]["hrv_ms"] is None

    # A date repeated in one request: the last one wins.
    patient.post("/api/v1/health/daily", json={"days": [day(d0, steps=1), day(d0, steps=2)]})
    assert patient.get("/api/v1/health/daily").json()[0]["steps"] == 2

    # Ranges (dates are included).
    ranged = patient.get("/api/v1/health/daily", params={"from": "2026-11-02", "to": "2026-11-02"}).json()
    assert [g["date"] for g in ranged] == ["2026-11-02"]

    # The numbers are encrypted at rest.
    with engine.connect() as conn:
        raw = conn.execute(text("SELECT sleep_minutes, resting_hr, hrv_ms, steps FROM health_days")).all()
    assert all(v is None or v.startswith("a1:") for row in raw for v in row)


def test_validation(patient):
    patient.patch("/api/v1/me/settings", json={"health_sharing_enabled": True})
    bad = [
        {"days": []},
        {"days": [day(date(2026, 11, 1), sleep_minutes=2000)]},
        {"days": [day(date(2026, 11, 1), resting_hr=5)]},
        {"days": [day(date(2026, 11, 1), steps=-1)]},
        {"days": [day(date(2026, 11, 1), blood_type="O")]},
        {"days": [day(date(2026, 1, 1) + timedelta(days=i)) for i in range(401)]},
        {"days": [{"date": "not-a-date"}]},
    ]
    for body in bad:
        assert patient.post("/api/v1/health/daily", json=body).status_code == 422, body


def test_delete_removes_everything_and_turns_sharing_off(patient, make_patient):
    other = make_patient()
    for u in (patient, other):
        u.patch("/api/v1/me/settings", json={"health_sharing_enabled": True})
        u.post("/api/v1/health/daily", json={"days": [day(date(2026, 11, 1)), day(date(2026, 11, 2))]})
    assert patient.delete("/api/v1/health/daily").status_code == 204
    assert patient.get("/api/v1/health/daily").json() == []
    assert patient.get("/api/v1/me").json()["settings"]["health_sharing_enabled"] is False
    assert patient.post("/api/v1/health/daily", json={"days": [day(date(2026, 11, 3))]}).status_code == 409
    assert len(other.get("/api/v1/health/daily").json()) == 2  # other patients are untouched


def test_health_is_patient_only(clinician):
    assert clinician.get("/api/v1/health/daily").status_code == 403
    assert clinician.post("/api/v1/health/daily", json={"days": [day(date(2026, 11, 1))]}).status_code == 403
    assert clinician.delete("/api/v1/health/daily").status_code == 403
