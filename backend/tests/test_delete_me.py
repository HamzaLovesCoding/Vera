"""DELETE /me really deletes every row tied to the user (counted across ALL tables)."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import text

from app.db import Base
from app.models import USER_REFERENCES
from client_crypto import encrypt_text
from tests.conftest import count_rows, link


def rows_referencing(engine, user_id) -> dict[str, int]:
    """For every table: how many rows point at this user in any user column."""
    out = {}
    with engine.connect() as conn:
        for table in Base.metadata.sorted_tables:
            cols = USER_REFERENCES[table.name]  # KeyError = a new table someone forgot to list
            where = " OR ".join(f"{c} = :uid" for c in cols)
            out[table.name] = conn.execute(text(f"SELECT count(*) FROM {table.name} WHERE {where}"),
                                           {"uid": str(user_id)}).scalar_one()
    return out


def fill_everything(p):
    """Give a patient at least one row in every table."""
    p.setup_journal_key()
    p.patch("/api/v1/me/settings", json={"health_sharing_enabled": True, "save_context_transcripts": True})
    p.put("/api/v1/safety/contact", json={"name": "Robin (synthetic)", "phone_e164": "+12025550111",
                                          "preset_message": "Could you call me when you can?"})
    now = datetime.now(UTC)
    p.post("/api/v1/checkins", json={
        "started_at": now.isoformat(), "source": "badge", "distress_before": 4, "distress_after": 2,
        "speech_detected": True, "source_label": "tv", "own_voice": False, "threat": "none",
        "directed_at_user": False, "audio_confidence": 0.9, "grounding_completed": True,
        "transcript_ciphertext": encrypt_text(p.journal_keys[1], "the weather tonight"), "key_version": 1,
    }).raise_for_status()
    p.post("/api/v1/reflections", json={
        "recorded_at": now.isoformat(), "text_ciphertext": encrypt_text(p.journal_keys[1], "A synthetic note."),
        "key_version": 1, "type": "other", "theme": "a calm day", "triggers": ["short sleep"],
    }).raise_for_status()
    p.post("/api/v1/health/daily", json={"days": [{"date": (date.today() - timedelta(days=1)).isoformat(),
                                                   "sleep_minutes": 400}]}).raise_for_status()
    p.post("/api/v1/sharing/invites").raise_for_status()  # an unused invite


def test_delete_me_removes_every_row_of_a_patient(make_patient, make_clinician, engine, client):
    a, b = make_patient(), make_patient()
    c, d = make_clinician(), make_clinician()
    for p in (a, b):
        fill_everything(p)
        link(p, c)
    c.get(f"/api/v1/clinician/patients/{a.id}/summary")  # audit rows
    c.get(f"/api/v1/clinician/patients/{b.id}/summary")
    code = a.post("/api/v1/sharing/invites").json()["code"]
    d.post("/api/v1/clinician/access-requests", json={"code": code}).raise_for_status()  # pending request

    before_a = rows_referencing(engine, a.id)
    assert all(n > 0 for n in before_a.values()), before_a  # the test really covers every table
    before_b, before_c = rows_referencing(engine, b.id), rows_referencing(engine, c.id)
    total_before = count_rows(engine)

    assert a.delete("/api/v1/me").status_code == 204

    assert rows_referencing(engine, a.id) == {t: 0 for t in before_a}
    assert rows_referencing(engine, b.id) == before_b  # other patients are untouched
    total_after = count_rows(engine)
    for table, n in total_before.items():
        assert total_after[table] == n - before_a[table], table
    # The clinician lost exactly the rows that involved patient A.
    after_c = rows_referencing(engine, c.id)
    assert after_c["care_links"] == before_c["care_links"] - 1 and after_c["users"] == 1

    # The old token is useless and the email no longer signs in (same answer as any wrong login).
    assert a.get("/api/v1/me").status_code == 401
    r = client.post("/api/v1/auth/login", json=a.identity.login_body())
    assert r.status_code == 401 and r.json()["detail"] == "Email or password is incorrect."
    fake = client.get("/api/v1/auth/params", params={"email": a.identity.email}).json()
    assert fake["kdf_salt"] != a.identity.register_body("patient", "x")["kdf_salt"]


def test_delete_me_as_clinician_keeps_the_patients_audit_record(make_patient, make_clinician, engine):
    p = make_patient()
    fill_everything(p)
    c = make_clinician(display_name="Dr. Gone (synthetic)")
    link(p, c)
    c.get(f"/api/v1/clinician/patients/{p.id}/reflections")
    patient_rows_before = rows_referencing(engine, p.id)

    assert c.delete("/api/v1/me").status_code == 204

    left = rows_referencing(engine, c.id)
    assert left == {t: 0 for t in left}
    after = rows_referencing(engine, p.id)
    assert after["care_links"] == 0 and after["key_grants"] == patient_rows_before["key_grants"] - 1
    assert after["audit_log"] == patient_rows_before["audit_log"]  # the patient's record stays
    log = p.get("/api/v1/sharing/audit-log").json()
    assert any(e["action"] == "viewed_reflections" and e["clinician_display_name"] == "Dr. Gone (synthetic)" for e in log)
    assert p.get("/api/v1/sharing/clinicians").json() == []
    # The patient can keep using the app, including rotating keys.
    assert p.get("/api/v1/me").status_code == 200


def test_every_table_is_listed_in_user_references():
    assert set(USER_REFERENCES) == {t.name for t in Base.metadata.sorted_tables}
