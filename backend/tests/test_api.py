"""Auth, check-ins, journal, safety, health and insights endpoints."""
from __future__ import annotations

import base64
from datetime import date, datetime, timedelta, timezone

import pytest

import ml_client
from app.config import settings
from app.routers import safety as safety_router
from conftest import connect, make_entry, register

AUDIO = base64.b64encode(b"fake-m4a-bytes" * 50).decode()
IMAGE = base64.b64encode(b"\xff\xd8fake-jpeg").decode()


# ---- auth -----------------------------------------------------------------


def test_login_and_me(client, patient):
    r = client.post("/auth/login", json={"email": "PAT.example@example.test ", "password": patient.password})
    assert r.status_code == 200
    me = client.get("/me", headers={"Authorization": f"Bearer {r.json()['token']}"}).json()
    assert me["role"] == "patient" and me["analysis_enabled"] is False and me["health_sharing_enabled"] is False


def test_wrong_password_and_unknown_email_look_the_same(client, patient):
    a = client.post("/auth/login", json={"email": "pat.example@example.test", "password": "wrong-password"})
    b = client.post("/auth/login", json={"email": "nobody@example.test", "password": "wrong-password"})
    assert a.status_code == b.status_code == 401
    assert a.json() == b.json()


def test_duplicate_email(client, patient):
    with pytest.raises(AssertionError):
        register(client, "patient", "Pat Example")


def test_short_password_rejected(client):
    r = client.post(
        "/auth/register",
        json={"email": "a@b.co", "password": "short", "role": "patient", "display_name": "A", "keys": {}},
    )
    assert r.status_code == 422


def test_no_token_and_bad_token(client):
    assert client.get("/me").status_code == 401
    assert client.get("/me", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_logout_all_invalidates_tokens(patient):
    assert patient.post("/auth/logout-all").status_code == 204
    assert patient.get("/me").status_code == 401


# ---- check-ins ------------------------------------------------------------


def test_checkin_no_speech_skips_context(patient):
    r = patient.post("/checkins/analyze", json={"audio_b64": AUDIO}, headers={"X-Mock-Scenario": "no_speech"})
    body = r.json()
    assert r.status_code == 200
    assert body["audio"]["speech_detected"] is False
    assert body["context"] is None
    assert body["vision"] is None  # no image sent


def test_checkin_speech_returns_exact_words_and_reading(patient):
    r = patient.post(
        "/checkins/analyze",
        json={"audio_b64": AUDIO, "image_b64": IMAGE},
        headers={"X-Mock-Scenario": "person_lunch", "X-Mock-Vision": "kitchen"},
    ).json()
    assert r["audio"]["transcript"].startswith("Do you want to grab lunch")
    assert r["context"]["neutral_reading"] == "This was said to someone else, about lunch. No threat detected."
    assert r["context"]["threat"] == "none"
    assert "kettle" in [o["label"] for o in r["vision"]["objects"]]


def test_checkin_unclear_stays_unclear(patient):
    r = patient.post("/checkins/analyze", json={"audio_b64": AUDIO}, headers={"X-Mock-Scenario": "unclear"}).json()
    assert r["context"]["threat"] == "unclear"
    assert r["context"]["directed_at_user"] == "unclear"


def test_checkin_low_confidence_vision(patient):
    r = patient.post(
        "/checkins/analyze", json={"audio_b64": AUDIO, "image_b64": IMAGE}, headers={"X-Mock-Vision": "bedroom_dark"}
    ).json()
    assert r["vision"]["confidence"] < 0.5 and r["vision"]["models_agree"] is False


def test_checkin_ml_outage_is_reported_not_guessed(patient, monkeypatch):
    def boom(*a, **k):
        raise ml_client.MLUnavailable("x")

    monkeypatch.setattr(ml_client, "analyze_audio", boom)
    monkeypatch.setattr(ml_client, "analyze_vision", boom)
    r = patient.post("/checkins/analyze", json={"audio_b64": AUDIO, "image_b64": IMAGE}).json()
    assert r["audio"] is None and r["vision"] is None
    assert set(r["unavailable"]) == {"audio", "vision"}


def test_checkin_image_only_and_empty(patient):
    r = patient.post("/checkins/analyze", json={"image_b64": IMAGE}).json()
    assert r["audio"] is None and r["vision"] is not None and r["unavailable"] == []
    assert patient.post("/checkins/analyze", json={}).status_code == 422


def test_checkin_bad_base64(patient):
    assert patient.post("/checkins/analyze", json={"audio_b64": "not base64!!"}).status_code == 422


def test_checkin_save_and_rate_after(patient):
    c = patient.post("/checkins", json={"distress_before": 4, "speech_detected": False}).json()
    assert c["distress_after"] is None
    c = patient.patch(f"/checkins/{c['id']}", json={"distress_after": 2, "grounding_completed": True}).json()
    assert (c["distress_before"], c["distress_after"], c["grounding_completed"]) == (4, 2, True)
    assert patient.post("/checkins", json={"distress_before": 7}).status_code == 422


def test_clinician_cannot_run_patient_checkin(clinician):
    assert clinician.post("/checkins/analyze", json={"audio_b64": AUDIO}).status_code == 403


# ---- journal --------------------------------------------------------------


def test_transcribe_and_extract(patient):
    t = patient.post("/journal/transcribe", json={"audio_b64": AUDIO}, headers={"X-Mock-Scenario": "misreading"})
    text = t.json()["text"]
    ex = patient.post("/journal/extract", json={"text": text}).json()
    assert ex["type"] == "misreading"
    assert "work stress" in ex["triggers"]
    assert ex["risk_flag"] is False


def test_extract_risk_flag(patient):
    t = patient.post("/journal/transcribe", json={"audio_b64": AUDIO}, headers={"X-Mock-Scenario": "risk"}).json()
    assert patient.post("/journal/extract", json={"text": t["text"]}).json()["risk_flag"] is True


def test_entry_edit_and_delete(patient):
    e = make_entry(patient)
    fields = {**e["fields"], "distress": 5, "extracted_by": "ml_edited"}
    r = patient.patch(f"/journal/entries/{e['id']}", json={"fields": fields, "text": patient.encrypt("edited")})
    assert r.json()["fields"]["distress"] == 5
    assert patient.delete(f"/journal/entries/{e['id']}").status_code == 204
    assert patient.get("/journal/entries").json() == []


def test_cannot_edit_other_patients_entry(client, patient):
    e = make_entry(patient)
    other = register(client, "patient", "Other Pat")
    assert other.patch(f"/journal/entries/{e['id']}", json={"fields": e["fields"]}).status_code == 404
    assert other.delete(f"/journal/entries/{e['id']}").status_code == 404


def test_quick_log_links_latest_recent_checkin(patient):
    from datetime import datetime, timedelta, timezone

    old = datetime.now(timezone.utc) - timedelta(hours=5)
    patient.post("/checkins", json={"occurred_at": old.isoformat(), "distress_before": 2})
    assert make_entry(patient)["latest_checkin"] is None  # 5 hours ago is too old to link

    c = patient.post(
        "/checkins",
        json={"distress_before": 4, "distress_after": 2, "speech_detected": True, "source_label": "tv"},
    ).json()
    e = make_entry(patient)
    assert e["latest_checkin"]["id"] == c["id"]
    assert e["latest_checkin"]["source_label"] == "tv" and e["latest_checkin"]["transcript"] is None
    listed = patient.get("/journal/entries").json()
    assert listed[0]["latest_checkin"]["id"] == c["id"]

    patient.delete(f"/checkins/{c['id']}")
    assert patient.get("/journal/entries").json()[0]["latest_checkin"] is None


# ---- safety ---------------------------------------------------------------


def _contacts(*people, message="Please call me.", include_location=True):
    return {
        "contacts": [{"name": n, "phone": p} for n, p in people],
        "message": message,
        "include_location": include_location,
    }


def test_contacts_validation(patient):
    put = lambda body: patient.put("/safety/contacts", json=body)
    assert put(_contacts(("Sam", "555-1234"))).status_code == 422
    assert put(_contacts()).status_code == 422  # need at least one
    four = [(f"P{i}", f"+1555555012{i}") for i in range(4)]
    assert put(_contacts(*four)).status_code == 422  # at most three
    assert put(_contacts(("A", "+15555550123"), ("B", "+1 555 555 0123"))).status_code == 422  # duplicate
    r = put(_contacts(("Sam", "+1 (555) 555-0123"), ("Riley", "(555) 555-0199"), ("Ana", "+447700900123")))
    assert r.status_code == 200
    assert [c["phone"] for c in r.json()["contacts"]] == ["+15555550123", "+15555550199", "+447700900123"]
    assert patient.get("/safety/contacts").json()["contacts"][1]["name"] == "Riley"
    assert patient.delete("/safety/contacts").status_code == 204
    assert patient.get("/safety/contacts").json() is None


def test_contacts_reads_old_single_contact_rows(patient):
    from app.db import SessionLocal
    from app.models import TrustedContact

    with SessionLocal() as db:
        db.add(TrustedContact(patient_id=patient.id, data={"name": "Sam", "phone": "+15555550123", "message": "Hi"}))
        db.commit()
    r = patient.get("/safety/contacts").json()
    assert r == {"contacts": [{"name": "Sam", "phone": "+15555550123"}], "message": "Hi", "include_location": True}


def test_alert_without_twilio_tells_phone_to_send(patient):
    patient.put("/safety/contacts", json=_contacts(("Sam", "+15555550123"), ("Riley", "+15555550199")))
    r = patient.post("/safety/alert", json={"latitude": 40.7128, "longitude": -74.006}).json()
    assert r["sent"] is False and r["reason"] == "not_configured"
    assert r["unsent"] == ["+15555550123", "+15555550199"]


def _twilio(monkeypatch, fail=()):
    sent = []
    monkeypatch.setattr(settings, "twilio_account_sid", "AC_test")
    monkeypatch.setattr(settings, "twilio_auth_token", "tok")
    monkeypatch.setattr(settings, "twilio_from_number", "+15550000000")

    def fake(to, body):
        if to in fail:
            raise safety_router.SmsFailed("nope")
        sent.append((to, body))

    monkeypatch.setattr(safety_router, "send_sms", fake)
    safety_router._recent.clear()
    return sent


def test_alert_with_twilio_texts_every_contact(patient, monkeypatch):
    sent = _twilio(monkeypatch)
    patient.put("/safety/contacts", json=_contacts(("Sam", "+15555550123"), ("Riley", "+15555550199")))
    r = patient.post("/safety/alert", json={"latitude": 40.7128, "longitude": -74.006}).json()
    assert r["sent"] is True and r["via"] == "twilio" and r["sent_to"] == 2 and r["unsent"] == []
    assert [to for to, _ in sent] == ["+15555550123", "+15555550199"]
    assert "Please call me." in sent[0][1] and "maps.google.com/?q=40.71280,-74.00600" in sent[0][1]
    for _ in range(4):
        patient.post("/safety/alert", json={})
    assert patient.post("/safety/alert", json={}).json()["reason"] == "rate_limited"


def test_alert_reports_partial_failure(patient, monkeypatch):
    _twilio(monkeypatch, fail={"+15555550199"})
    patient.put("/safety/contacts", json=_contacts(("Sam", "+15555550123"), ("Riley", "+15555550199")))
    r = patient.post("/safety/alert", json={}).json()
    assert r["sent"] is True and r["sent_to"] == 1 and r["unsent"] == ["+15555550199"]


def test_alert_respects_location_off(patient, monkeypatch):
    sent = _twilio(monkeypatch)
    patient.put("/safety/contacts", json=_contacts(("Sam", "+15555550123"), include_location=False))
    patient.post("/safety/alert", json={"latitude": 40.7, "longitude": -74.0})
    assert "maps.google.com" not in sent[0][1] and "Location" not in sent[0][1]


def test_alert_needs_contact(patient):
    assert patient.post("/safety/alert", json={}).status_code == 404


# ---- health + insights ----------------------------------------------------


def test_health_requires_opt_in_and_opt_out_deletes(patient):
    days = {"days": [{"day": "2026-01-01", "sleep_hours": 7.5, "steps": 4000}]}
    assert patient.post("/health/daily", json=days).status_code == 409
    patient.patch("/me/settings", json={"health_sharing_enabled": True})
    assert patient.post("/health/daily", json=days).json() == {"saved": 1}
    assert len(patient.get("/health/daily").json()) == 1
    patient.patch("/me/settings", json={"health_sharing_enabled": False})
    assert patient.get("/health/daily").json() == []


def test_insights_off_unless_patient_enables_analysis(patient, clinician):
    connect(patient, clinician)
    r = clinician.get(f"/clinician/patients/{patient.id}/insights").json()
    assert r == {"enabled": False, "insights": None}


def test_insights_detect_short_sleep_pattern(patient, clinician):
    connect(patient, clinician)
    patient.patch("/me/settings", json={"analysis_enabled": True, "health_sharing_enabled": True})
    today = date.today()
    health = []
    for i in range(20):
        d = today - timedelta(days=i)
        short = i % 2 == 0
        health.append({"day": d.isoformat(), "sleep_hours": 4.5 if short else 8})
        for _ in range(3 if short else 0):
            at = datetime(d.year, d.month, d.day, 15, tzinfo=timezone.utc).isoformat()
            patient.post(
                "/journal/entries",
                json={
                    "occurred_at": at,
                    "fields": {"type": "voice", "theme": "t", "distress": 3, "triggers": ["poor sleep"]},
                    "text": patient.encrypt("x"),
                },
            )
    patient.post("/health/daily", json={"days": health})
    patient.post("/checkins", json={"distress_before": 4, "distress_after": 2})

    ins = clinician.get(f"/clinician/patients/{patient.id}/insights?refresh=true").json()["insights"]
    titles = [f["title"] for f in ins["baseline_flags"]]
    assert "More logged episodes after short sleep" in titles
    assert ins["top_triggers"][0] == {"trigger": "poor sleep", "count": 30}
    assert ins["distress_change"] == -2


def test_analysis_off_clears_cached_insights(patient, clinician):
    connect(patient, clinician)
    patient.patch("/me/settings", json={"analysis_enabled": True})
    assert clinician.get(f"/clinician/patients/{patient.id}/insights").json()["enabled"] is True
    patient.patch("/me/settings", json={"analysis_enabled": False})
    assert clinician.get(f"/clinician/patients/{patient.id}/insights").json()["insights"] is None


def test_summary_shape(patient, clinician):
    connect(patient, clinician)
    make_entry(patient)
    patient.post("/checkins", json={"distress_before": 4, "distress_after": 3})
    s = clinician.get(f"/clinician/patients/{patient.id}/summary").json()
    assert s["patient"]["name"] == "Pat Example"
    assert len(s["entries"]) == 1 and len(s["checkins"]) == 1
    assert "text" not in s["entries"][0]  # no ciphertext in the summary view


def test_duplicate_health_day_is_rejected_before_saving(patient):
    patient.patch("/me/settings", {"health_sharing_enabled": True})
    day = {"day": "2026-01-01", "steps": 4000}
    assert patient.post("/health/daily", {"days": [day, day]}).status_code == 422
    assert patient.get("/health/daily").json() == []


@pytest.mark.parametrize("opt_out", [False, True])
def test_removing_health_data_discards_derived_insights(patient, clinician, opt_out):
    from app.db import SessionLocal
    from app.models import InsightsCache

    connect(patient, clinician)
    patient.patch("/me/settings", {"analysis_enabled": True, "health_sharing_enabled": True})
    patient.post("/health/daily", {"days": [{"day": date.today().isoformat(), "steps": 4000}]})
    url = f"/clinician/patients/{patient.id}/insights"
    assert clinician.get(url).status_code == 200
    with SessionLocal() as db:
        assert db.get(InsightsCache, patient.id) is not None
    if opt_out:
        patient.patch("/me/settings", {"health_sharing_enabled": False})
    else:
        assert patient.delete("/health/daily").status_code == 204
    with SessionLocal() as db:
        assert db.get(InsightsCache, patient.id) is None


def test_consent_change_during_analysis_discards_result(patient, clinician, monkeypatch):
    from app.db import SessionLocal
    from app.models import InsightsCache

    connect(patient, clinician)
    patient.patch("/me/settings", {"analysis_enabled": True, "health_sharing_enabled": True})
    original = ml_client.get_insights

    def during_analysis(pid, data):
        patient.patch("/me/settings", {"health_sharing_enabled": False})
        return original(pid, data)

    monkeypatch.setattr(ml_client, "get_insights", during_analysis)
    response = clinician.get(f"/clinician/patients/{patient.id}/insights")
    assert response.status_code == 409
    with SessionLocal() as db:
        assert db.get(InsightsCache, patient.id) is None


def test_edit_time_relinks_checkin_and_roundtrips_utc(patient):
    checkin = patient.post("/checkins", {"occurred_at": "2026-01-01T09:00:00-08:00"}).json()
    entry = make_entry(patient)
    url = f"/journal/entries/{entry['id']}"
    linked = patient.patch(url, {"occurred_at": "2026-01-01T18:00:00Z"}).json()
    assert linked["latest_checkin"]["id"] == checkin["id"]
    assert patient.get("/checkins").json()[0]["created_at"] == "2026-01-01T17:00:00Z"
    unlinked = patient.patch(url, {"occurred_at": "2026-01-01T20:00:00Z"}).json()
    assert unlinked["latest_checkin"] is None
    saved = patient.get("/journal/entries").json()[0]
    assert saved["occurred_at"] == "2026-01-01T20:00:00Z"
    assert saved["latest_checkin"] is None


def test_health_deletion_during_failed_refresh_cannot_fall_back_to_old_cache(patient, clinician, monkeypatch):
    connect(patient, clinician)
    patient.patch("/me/settings", {"analysis_enabled": True, "health_sharing_enabled": True})
    patient.post("/health/daily", {"days": [{"day": date.today().isoformat(), "steps": 4000}]})
    url = f"/clinician/patients/{patient.id}/insights"
    assert clinician.get(url).status_code == 200

    def during_analysis(pid, data):
        assert patient.delete("/health/daily").status_code == 204
        raise ml_client.MLUnavailable()

    monkeypatch.setattr(ml_client, "get_insights", during_analysis)
    assert clinician.get(url + "?refresh=true").status_code == 409


@pytest.mark.parametrize("kind", ["checkin", "entry"])
@pytest.mark.parametrize("outage", [False, True])
def test_deleted_record_cannot_return_via_insights(patient, clinician, monkeypatch, kind, outage):
    from app.db import SessionLocal
    from app.models import InsightsCache

    connect(patient, clinician)
    patient.patch("/me/settings", {"analysis_enabled": True})
    url = f"/clinician/patients/{patient.id}/insights"
    if kind == "entry":
        path = "/journal/entries/" + make_entry(patient)["id"]
    else:
        path = "/checkins/" + patient.post("/checkins", {"distress_before": 3}).json()["id"]
    assert clinician.get(url).status_code == 200
    original = ml_client.get_insights

    def racing(pid, data):
        assert patient.delete(path).status_code == 204
        if outage:
            raise ml_client.MLUnavailable()
        return original(pid, data)

    monkeypatch.setattr(ml_client, "get_insights", racing)
    assert clinician.get(url + "?refresh=true").status_code == 409
    with SessionLocal() as db:
        assert db.get(InsightsCache, patient.id) is None


@pytest.mark.parametrize("kind", ["checkin", "entry"])
def test_record_writes_invalidate_insights(patient, clinician, kind):
    from app.db import SessionLocal
    from app.models import InsightsCache

    connect(patient, clinician)
    patient.patch("/me/settings", {"analysis_enabled": True})
    url = f"/clinician/patients/{patient.id}/insights"
    assert clinician.get(url).status_code == 200
    if kind == "entry":
        path = "/journal/entries/" + make_entry(patient)["id"]
        patch = {"occurred_at": datetime.now(timezone.utc).isoformat()}
    else:
        path = "/checkins/" + patient.post("/checkins", {"distress_before": 3}).json()["id"]
        patch = {"distress_after": 2}
    with SessionLocal() as db:
        assert db.get(InsightsCache, patient.id) is None
    assert clinician.get(url).status_code == 200
    assert patient.patch(path, patch).status_code == 200
    with SessionLocal() as db:
        assert db.get(InsightsCache, patient.id) is None
