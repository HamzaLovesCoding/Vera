"""Auth, check-ins, journal, safety, health and insights endpoints."""
from __future__ import annotations

import base64
from datetime import date, datetime, timedelta, timezone

import pytest

import ml_client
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
    # Someone who never agreed to texts going through the server doesn't get them sent that way.
    assert patient.post("/safety/alert", json={}).json() == {
        "unsent": ["+15555550123"], "practice": False, "reason": "off",
    }


TWO = (("Sam", "+15555550123"), ("Riley", "+15555550199"))


@pytest.fixture
def texts(monkeypatch):
    """A configured number whose texts land in a list. Numbers added to `texts.fail` can't be reached."""
    from app.config import settings
    from app.routers import safety

    class Texts(list):
        fail = set()

    out = Texts()

    def fake(to, body):
        if to in out.fail:
            raise safety.SmsFailed()
        out.append((to, body))

    for k in ("twilio_account_sid", "twilio_auth_token", "twilio_from_number"):
        monkeypatch.setattr(settings, k, "test")
    monkeypatch.setattr(safety, "send_sms", fake)
    return out


def _auto(patient, **kw):
    assert patient.put("/safety/contacts", json={**_contacts(*TWO, **kw), "auto_send": True}).status_code == 200


def test_alert_texts_every_contact(patient, texts):
    _auto(patient)
    assert patient.get("/safety/auto-send").json() == {"available": True, "practice": False}
    r = patient.post("/safety/alert", json={"latitude": 40.7128, "longitude": -74.006, "utc_offset_min": -480}).json()
    assert r == {"unsent": [], "practice": False, "reason": None}
    assert sorted(to for to, _ in texts) == ["+15555550123", "+15555550199"]
    body = texts[0][1]
    # The number is a stranger's, so the text has to say who it's from.
    assert body.startswith("Pat Example sent you this with Vera:") and "Please call me." in body
    assert "q=40.71280,-74.00600" in body


def test_alert_says_when_location_is_missing_or_off(patient, texts):
    _auto(patient)
    patient.post("/safety/alert", json={})
    assert "location wasn't available" in texts[-1][1]
    _auto(patient, include_location=False)
    patient.post("/safety/alert", json={"latitude": 40.7, "longitude": -74.0})
    assert "ocation" not in texts[-1][1]


def test_alert_reports_who_it_could_not_text(patient, texts):
    _auto(patient)
    texts.fail = {"+15555550199"}
    assert patient.post("/safety/alert", json={}).json()["unsent"] == ["+15555550199"]


def test_alert_limits_a_stuck_button(patient, texts):
    _auto(patient)
    for _ in range(5):
        patient.post("/safety/alert", json={})
    r = patient.post("/safety/alert", json={}).json()
    assert r["reason"] == "rate_limited" and len(r["unsent"]) == 2 and len(texts) == 10


def test_alert_without_a_number_leaves_it_to_the_phone(patient):
    assert patient.post("/safety/alert", json={}).status_code == 404
    _auto(patient)
    assert patient.get("/safety/auto-send").json() == {"available": False, "practice": False}
    r = patient.post("/safety/alert", json={}).json()
    assert r["reason"] == "not_configured" and len(r["unsent"]) == 2


def test_practice_mode_never_reaches_twilio(patient, monkeypatch):
    from app.config import settings
    from app.services import sms

    monkeypatch.setattr(settings, "sms_practice", True)
    monkeypatch.setattr(sms.httpx, "post", lambda *a, **k: pytest.fail("texted for real"))
    _auto(patient)
    assert patient.post("/safety/alert", json={}).json() == {"unsent": [], "practice": True, "reason": None}


@pytest.mark.parametrize("first,later,ok", [
    ("queued", "sent", True), ("queued", "undelivered", False), ("queued", "queued", True), ("failed", None, False),
])
def test_twilio_accepting_a_text_is_not_the_same_as_sending_it(monkeypatch, caplog, first, later, ok):
    import httpx
    from app.services import sms

    reply = lambda s, code: httpx.Response(code, json={"sid": "SM1", "status": s}, request=httpx.Request("GET", "http://t"))
    monkeypatch.setattr(sms.time, "sleep", lambda s: None)
    monkeypatch.setattr(sms.httpx, "post", lambda *a, **k: reply(first, 201))
    monkeypatch.setattr(sms.httpx, "get", lambda *a, **k: reply(later, 200))
    if ok:
        sms.send_sms("+15555550123", "private words")
    else:
        with pytest.raises(sms.SmsFailed):
            sms.send_sms("+15555550123", "private words")
    assert "private words" not in caplog.text and "5555550123" not in caplog.text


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


@pytest.mark.parametrize("offset", [-480, None])
def test_entries_reach_insights_on_the_patients_own_calendar_day(patient, clinician, monkeypatch, offset):
    connect(patient, clinician)
    patient.patch("/me/settings", {"analysis_enabled": True, "health_sharing_enabled": True})
    day = date.today() - timedelta(days=3)
    patient.post("/health/daily", {"days": [{"day": day.isoformat(), "sleep_hours": 5, "utc_offset_min": offset}]})
    nine_pm = datetime(day.year, day.month, day.day, 21, tzinfo=timezone(timedelta(hours=-8)))
    patient.post(
        "/journal/entries",
        {
            "occurred_at": nine_pm.isoformat(),
            "fields": {"type": "voice", "theme": "t", "distress": 3, "triggers": []},
            "text": patient.encrypt("x"),
        },
    )
    patient.post("/checkins", {"occurred_at": nine_pm.isoformat(), "distress_before": 4})

    sent = []
    original = ml_client.get_insights
    monkeypatch.setattr(ml_client, "get_insights", lambda pid, data: sent.append(data) or original(pid, data))
    assert clinician.get(f"/clinician/patients/{patient.id}/insights").status_code == 200
    # Without a time zone from the phone the server only knows UTC, where 9 pm is already the next day.
    expected = day if offset else day + timedelta(days=1)
    assert sent[0].entries[0].at.date() == expected and sent[0].checkins[0].at.date() == expected
    assert sent[0].entries[0].at == nine_pm
    summary = clinician.get(f"/clinician/patients/{patient.id}/summary").json()
    assert "utc_offset_min" not in summary["health"][0]
    # The dashboard reads the hour straight from the text, so 9 pm has to arrive as 21, or be marked as unknown.
    assert summary["time_zone_known"] is bool(offset)
    assert datetime.fromisoformat(summary["entries"][0]["at"]) == nine_pm
    assert summary["entries"][0]["at"][11:13] == ("21" if offset else "05")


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


def test_early_signs_compare_a_patient_with_their_own_usual(patient, clinician):
    connect(patient, clinician)
    patient.patch("/me/settings", json={"analysis_enabled": True, "health_sharing_enabled": True})
    url = f"/clinician/patients/{patient.id}/insights?refresh=true"
    assert clinician.get(url).json()["insights"]["early_signs"]["status"] == "not_enough_data"

    today = date.today()
    days = [{"day": (today - timedelta(days=i)).isoformat(), "sleep_hours": (5 if i <= 14 else 7.5) + 0.2 * (i % 3),
             "steps": (3500 if i <= 14 else 7000) + 200 * (i % 4), "resting_hr": 64 + i % 3} for i in range(1, 56)]
    patient.post("/health/daily", json={"days": days})
    early = clinician.get(url).json()["insights"]["early_signs"]
    assert early["status"] == "several_changes"
    assert {s["key"] for s in early["signals"] if s["changed"]} == {"sleep_hours", "steps"}

    # Turning health sharing off takes the numbers back out.
    patient.patch("/me/settings", json={"health_sharing_enabled": False})
    assert clinician.get(url).json()["insights"]["early_signs"]["status"] == "not_enough_data"
