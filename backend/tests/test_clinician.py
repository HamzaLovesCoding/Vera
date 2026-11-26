"""Clinician views: summary numbers, insights (only when analysis is on), reflections, role checks."""

from collections import Counter
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import ml_client
from client_crypto import decrypt_text, encrypt_text, unseal
from tests.conftest import link

LA = ZoneInfo("America/Los_Angeles")


def add_checkin(p, started_at, before, after, *, grounding=False):
    r = p.post("/api/v1/checkins", json={
        "started_at": started_at.isoformat(), "source": "badge", "distress_before": before, "distress_after": after,
        "speech_detected": True, "source_label": "tv", "own_voice": False, "threat": "none",
        "directed_at_user": False, "audio_confidence": 0.9, "vision_confidence": 0.8, "vision_models_agree": True,
        "grounding_completed": grounding,
    })
    assert r.status_code == 201, r.text


def add_reflection(p, recorded_at, *, theme, triggers, text="Synthetic test reflection."):
    r = p.post("/api/v1/reflections", json={
        "recorded_at": recorded_at.isoformat(), "text_ciphertext": encrypt_text(p.journal_keys[1], text),
        "key_version": 1, "type": "voice", "theme": theme, "distress_before": 3, "distress_after": 2,
        "extracted_distress": 3, "triggers": triggers, "voice_location": "outside", "risk_flag": False,
    })
    assert r.status_code == 201, r.text


def test_summary_numbers_are_correct(linked):
    p, c = linked
    now = datetime.now(UTC)
    checkins = [(now - timedelta(hours=2), 4, 2), (now - timedelta(hours=3), 5, 3),
                (now - timedelta(hours=27), 3, 3), (now - timedelta(days=10), 5, 1)]  # the last one is outside 7 days
    for at, before, after in checkins:
        add_checkin(p, at, before, after)
    add_checkin(p, now - timedelta(hours=4), 2, None)  # no "after": counts for avg_before only
    refl = [(now - timedelta(hours=5), "crowds", ["crowded places", "loud noise"]),
            (now - timedelta(hours=30), "crowds", ["crowded places"]),
            (now - timedelta(hours=50), "sleep", ["short sleep"])]
    for at, theme, trig in refl:
        add_reflection(p, at, theme=theme, triggers=trig)

    r = c.get(f"/api/v1/clinician/patients/{p.id}/summary", params={"days": 7, "tz": "America/Los_Angeles"})
    assert r.status_code == 200, r.text
    s = r.json()
    assert s["days"] == 7 and s["timezone"] == "America/Los_Angeles"
    assert s["patient"]["patient_id"] == p.id and s["patient"]["analysis_enabled"] is False

    # Every day of the window is present (zeros included), and counts match the local dates.
    days = s["episodes_by_day"]
    assert len(days) == 7
    today = now.astimezone(LA).date()
    assert days[-1]["date"] == today.isoformat() and days[0]["date"] == (today - timedelta(days=6)).isoformat()
    in_window = [at for at, *_ in checkins if (today - at.astimezone(LA).date()).days < 7] + [now - timedelta(hours=4)]
    want_checkins = Counter(at.astimezone(LA).date().isoformat() for at in in_window)
    want_reflections = Counter(at.astimezone(LA).date().isoformat() for at, *_ in refl)
    for d in days:
        assert d["checkins"] == want_checkins.get(d["date"], 0)
        assert d["reflections"] == want_reflections.get(d["date"], 0)

    dist = s["distress"]
    assert dist["avg_before"] == round((4 + 5 + 3 + 2) / 4, 2)
    assert dist["avg_after"] == round((2 + 3 + 3) / 3, 2)
    assert len(dist["pairs"]) == 3

    assert s["top_triggers"][0] == {"trigger": "crowded places", "count": 2}
    assert {t["trigger"] for t in s["top_triggers"]} == {"crowded places", "loud noise", "short sleep"}
    assert sum(t["count"] for t in s["themes_by_week"]) == 3
    assert s["health_by_day"] == []  # health sharing is off by default


def test_summary_health_only_when_sharing_is_on(linked):
    p, c = linked
    p.patch("/api/v1/me/settings", json={"health_sharing_enabled": True})
    today = datetime.now(UTC).astimezone(LA).date()
    days = [{"date": (today - timedelta(days=i)).isoformat(), "sleep_minutes": 300 + i * 30, "resting_hr": 64.0,
             "hrv_ms": 41.5, "steps": 5000 + i} for i in range(3)]
    assert p.post("/api/v1/health/daily", json={"days": days}).status_code == 200

    shown = c.get(f"/api/v1/clinician/patients/{p.id}/summary", params={"days": 7}).json()["health_by_day"]
    assert [d["date"] for d in shown] == sorted(d["date"] for d in days)
    assert shown[-1]["sleep_minutes"] == 300

    p.patch("/api/v1/me/settings", json={"health_sharing_enabled": False})
    assert c.get(f"/api/v1/clinician/patients/{p.id}/summary", params={"days": 7}).json()["health_by_day"] == []


def test_summary_parameter_checks(linked):
    p, c = linked
    base = f"/api/v1/clinician/patients/{p.id}/summary"
    assert c.get(base, params={"days": 0}).status_code == 422
    assert c.get(base, params={"days": 366}).status_code == 422
    assert c.get(base, params={"tz": "Mars/Olympus_Mons"}).status_code == 422
    assert c.get(base).json()["days"] == 60


def test_insights_off_means_the_ml_service_is_never_called(linked, monkeypatch):
    p, c = linked
    calls = []
    monkeypatch.setattr(ml_client, "get_insights", lambda *a, **k: calls.append(a) or {})
    r = c.get(f"/api/v1/clinician/patients/{p.id}/insights")
    assert r.status_code == 200 and r.json() == {"disabled": True}
    assert p.get("/api/v1/insights").json() == {"disabled": True}
    assert calls == []
    audit = p.get("/api/v1/sharing/audit-log").json()
    assert audit[0]["action"] == "viewed_insights" and audit[0]["resource"] == "Insights (analysis off)"


def test_insights_on_sends_structured_history_only(linked, monkeypatch):
    p, c = linked
    p.patch("/api/v1/me/settings", json={"analysis_enabled": True})
    now = datetime.now(UTC)
    add_checkin(p, now - timedelta(hours=1), 4, 2, grounding=True)
    add_reflection(p, now - timedelta(hours=2), theme="crowds", triggers=["crowded places"],
                   text="PRIVATE words that must never reach the ML service")
    seen = {}
    real = ml_client.get_insights

    def spy(patient_id, history=None, *, scenario=None):
        seen["patient_id"], seen["history"] = patient_id, history
        return real(patient_id, history, scenario=scenario)

    monkeypatch.setattr(ml_client, "get_insights", spy)
    r = c.get(f"/api/v1/clinician/patients/{p.id}/insights")
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"baseline_flags", "top_triggers", "distress_change", "generated_at"}
    assert body["distress_change"] == -2.0 and "crowded places" in body["top_triggers"]
    assert r.headers["X-Vera-ML-Mode"] == "mock"

    hist = seen["history"]
    assert seen["patient_id"] != p.id and p.id not in str(hist)  # pseudonymous reference only
    flat = str(hist)
    assert "PRIVATE" not in flat and "ciphertext" not in flat and "v1:" not in flat
    assert len(hist["checkins"]) == 1 and len(hist["reflections"]) == 1 and hist["health_days"] == []

    # The patient sees the same kind of result; the forced scenario works too.
    mine = p.get("/api/v1/insights", params={"mock_scenario": "insights_no_flags"}).json()
    assert mine["baseline_flags"] == []


def test_insights_ml_down_is_a_calm_503(linked):
    p, c = linked
    p.patch("/api/v1/me/settings", json={"analysis_enabled": True})
    r = c.get(f"/api/v1/clinician/patients/{p.id}/insights", params={"mock_scenario": "ml_unavailable"})
    assert r.status_code == 503 and "try again" in r.json()["detail"]


def test_clinician_reads_reflections_and_decrypts_with_its_grant(linked):
    p, c = linked
    add_reflection(p, datetime.now(UTC) - timedelta(minutes=5), theme="bus", triggers=[], text="Heard my name on the bus.")
    rows = c.get(f"/api/v1/clinician/patients/{p.id}/reflections").json()
    keys = c.get(f"/api/v1/clinician/patients/{p.id}/keys").json()
    jk = unseal(keys[0]["sealed_key"], c.identity.private_key)
    assert decrypt_text(jk, rows[0]["text_ciphertext"]) == "Heard my name on the bus."


def test_clinician_routes_need_an_active_link(patient, make_clinician, clinician):
    patient.setup_journal_key()
    other = make_clinician()
    link(patient, clinician)
    for path in ("summary", "insights", "reflections", "keys"):
        assert other.get(f"/api/v1/clinician/patients/{patient.id}/{path}").status_code == 403
        assert patient.get(f"/api/v1/clinician/patients/{patient.id}/{path}").status_code == 403
        assert clinician.get(f"/api/v1/clinician/patients/{other.id}/{path}").status_code == 403
    assert other.get("/api/v1/clinician/patients").json() == []
    assert patient.get("/api/v1/clinician/patients").status_code == 403
    assert patient.post("/api/v1/clinician/access-requests", json={"code": "ABCD-EFGH"}).status_code == 403
    listed = clinician.get("/api/v1/clinician/patients").json()
    assert [x["patient_id"] for x in listed] == [patient.id]
    requests = clinician.get("/api/v1/clinician/access-requests").json()
    assert requests[0]["status"] == "active" and requests[0]["patient"]["patient_id"] == patient.id
