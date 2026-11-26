"""The seed script: synthetic only, idempotent, --reset, patterns present, logins work."""

import base64
import io
import re
from datetime import timedelta

import pytest
from sqlalchemy import select, text

import seed
from app.config import get_settings
from app.crypto_at_rest import AtRestDecryptionError, reset_cipher_cache
from app.db import get_sessionmaker
from app.models import AuditEntry, CareLink, KeyGrant, PatientSettings, TrustedContact, User
from app.timeutil import utcnow
from tests.conftest import count_rows, register


def public_keys() -> dict[str, str]:
    with get_sessionmaker()() as db:  # always close sessions: an open one would block TRUNCATE
        return {u.email: u.public_key for u in db.scalars(select(User)).all()}


def run(*args) -> tuple[int, str]:
    out = io.StringIO()
    code = seed.main(list(args), out=out)
    return code, out.getvalue()


def test_seed_creates_the_story_and_is_idempotent(client, engine):
    real = register(client, "patient", email="real.person@vera.example")  # a non-synthetic account

    code, out = run("--days", "30")
    assert code == 0, out
    assert "vera-demo-2026" in out and "Synthetic demo data" in out
    invite_code = re.search(r"Fresh invite code from Jordan .*: ([A-Z0-9]{4}-[A-Z0-9]{4})", out).group(1)
    first = count_rows(engine)

    with get_sessionmaker()() as db:
        users = {u.email: u for u in db.scalars(select(User)).all()}
        demo = {e: u for e, u in users.items() if e.endswith(".demo@vera.example")}
        assert len(demo) == 6 and all(u.is_synthetic for u in demo.values())
        assert all("(synthetic)" in u.display_name for u in demo.values())
        assert users["real.person@vera.example"].is_synthetic is False
        ids = {e.split(".")[0]: u.id for e, u in demo.items()}

        settings = {s.user_id: s for s in db.scalars(select(PatientSettings)).all()}
        assert settings[ids["sam"]].analysis_enabled is False and settings[ids["maya"]].analysis_enabled is True
        assert settings[ids["alex"]].current_key_version == 2

        phones = [c.phone_e164 for c in db.scalars(select(TrustedContact)).all()]
        assert len(phones) == 4 and all(re.fullmatch(r"\+120255501\d\d", p) for p in phones)

        links = {(l.patient_id, l.clinician_id): l.status for l in db.scalars(select(CareLink)).all()}
        assert links[(ids["alex"], ids["chen"])] == "revoked" and links[(ids["alex"], ids["rivera"])] == "active"
        assert links[(ids["maya"], ids["chen"])] == "pending" and links[(ids["sam"], ids["chen"])] == "active"
        chen_alex_grants = db.scalars(select(KeyGrant).where(KeyGrant.patient_id == ids["alex"],
                                                             KeyGrant.recipient_user_id == ids["chen"])).all()
        assert chen_alex_grants == []  # revoked = grants deleted
        rivera_alex = {g.key_version for g in db.scalars(select(KeyGrant).where(
            KeyGrant.patient_id == ids["alex"], KeyGrant.recipient_user_id == ids["rivera"])).all()}
        assert rivera_alex == {1, 2}

        alex_log = db.scalars(select(AuditEntry).where(AuditEntry.patient_id == ids["alex"])).all()
        actions = {a.action for a in alex_log}
        assert {"access_revoked", "access_refused", "viewed_summary", "downloaded_keys"} <= actions
        assert all(a.at < utcnow() - timedelta(hours=1) for a in alex_log)  # backdated into the story

    # The seeded logins work like a new device, and the patterns show in the API.
    rivera = seed.login(seed.Api(client), "rivera.demo@vera.example")
    summary = client.get(f"/api/v1/clinician/patients/{ids['jordan']}/summary",
                         headers={"Authorization": f"Bearer {rivera.token}"}).json()
    assert summary["patient"]["is_synthetic"] is True
    assert summary["top_triggers"][0]["trigger"] == "crowded places"
    assert summary["distress"]["avg_after"] < summary["distress"]["avg_before"]  # grounding helps
    sam_insights = client.get(f"/api/v1/clinician/patients/{ids['sam']}/insights",
                              headers={"Authorization": f"Bearer {seed.login(seed.Api(client), 'chen.demo@vera.example').token}"})
    assert sam_insights.json() == {"disabled": True}

    # Running again changes nothing (except a fresh invite code for Jordan, replacing the old one).
    code, out2 = run()
    assert code == 0 and "already exist" in out2
    again = count_rows(engine)
    assert {k: v for k, v in again.items() if k != "audit_log"} == {k: v for k, v in first.items() if k != "audit_log"}
    assert again["audit_log"] == first["audit_log"] + 2  # the two reads made by this test above
    assert invite_code not in out2

    # --reset recreates the same accounts with the same keys; real accounts are untouched.
    before_keys = public_keys()
    code, out3 = run("--reset", "--days", "30")
    assert code == 0 and "removed 6 synthetic accounts" in out3
    after_keys = public_keys()
    assert after_keys == before_keys
    assert client.get("/api/v1/me", headers=real.headers).status_code == 200


def test_seed_refuses_a_partial_or_non_synthetic_state(client, engine):
    register(client, "patient", email="maya.demo@vera.example")  # someone registered a demo email for real
    code, out = run("--days", "14")
    assert code == 2 and "not synthetic" in out
    with engine.begin() as conn:
        conn.execute(text("UPDATE users SET is_synthetic = true"))
    code, out = run("--days", "14")
    assert code == 2 and "only some demo accounts exist" in out


def test_maya_short_sleep_pattern_is_strong_enough_for_insights(client, engine):
    assert run("--days", "60")[0] == 0
    maya = seed.login(seed.Api(client), "maya.demo@vera.example")
    insights = client.get("/api/v1/insights", headers={"Authorization": f"Bearer {maya.token}"}).json()
    flags = " ".join(insights["baseline_flags"])
    assert "under 6 hours of sleep" in flags and "grounding" in flags and "safety flag" in flags
    assert insights["distress_change"] < 0


def test_reset_works_after_the_data_key_was_replaced(linked, engine, monkeypatch):
    patient, _ = linked
    assert patient.put("/api/v1/safety/contact", json={"name": "Sky", "phone_e164": "+12025550199",
                                                        "preset_message": "Please call me."}).status_code == 200
    with engine.begin() as conn:
        conn.execute(text("UPDATE users SET is_synthetic = true"))
    # As if DATA_ENCRYPTION_KEY had been replaced (scripts/generate_secrets.py --force): the old
    # rows can no longer be decrypted...
    monkeypatch.setattr(get_settings(), "data_encryption_key", base64.b64encode(b"\x07" * 32).decode())
    reset_cipher_cache()
    try:
        with get_sessionmaker()() as db, pytest.raises(AtRestDecryptionError):
            db.scalars(select(User)).all()
        # ...but `python -m seed --reset` still removes every synthetic account and all its data.
        assert seed.reset(engine, io.StringIO()) == 2
        assert all(n == 0 for n in count_rows(engine).values())
    finally:
        monkeypatch.undo()
        reset_cipher_cache()
