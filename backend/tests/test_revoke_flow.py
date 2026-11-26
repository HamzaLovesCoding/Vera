"""The access-revoke flow: approve -> clinician can read -> revoke -> the very next request is
403 and the grants are gone -> the patient rotates to a new journal key without that clinician."""

from datetime import UTC, datetime

from sqlalchemy import text

from client_crypto import decrypt_text, encrypt_text, new_journal_key, seal, unseal
from tests.conftest import link

READS = ("summary", "insights", "reflections", "keys")


def write_reflection(p, text_, version):
    r = p.post("/api/v1/reflections", json={
        "recorded_at": datetime.now(UTC).isoformat(), "text_ciphertext": encrypt_text(p.journal_keys[version], text_),
        "key_version": version, "type": "voice", "theme": "test", "triggers": [], "risk_flag": False,
    })
    assert r.status_code == 201, r.text


def grants_for(engine, patient_id, recipient_id):
    with engine.connect() as conn:
        return conn.execute(text("SELECT count(*) FROM key_grants WHERE patient_id = :p AND recipient_user_id = :r"),
                            {"p": patient_id, "r": recipient_id}).scalar_one()


def test_revoke_is_immediate_and_rotation_works(make_patient, make_clinician, engine):
    p = make_patient()
    p.setup_journal_key()
    leaving, staying = make_clinician(display_name="Dr. Leaving"), make_clinician(display_name="Dr. Staying")
    link(p, leaving)
    link(p, staying)
    write_reflection(p, "before the revoke", 1)

    # Approved: the clinician can read and decrypt.
    for path in READS:
        assert leaving.get(f"/api/v1/clinician/patients/{p.id}/{path}").status_code == 200
    jk1 = unseal(leaving.get(f"/api/v1/clinician/patients/{p.id}/keys").json()[0]["sealed_key"], leaving.identity.private_key)
    ref = leaving.get(f"/api/v1/clinician/patients/{p.id}/reflections").json()[0]
    assert decrypt_text(jk1, ref["text_ciphertext"]) == "before the revoke"
    assert grants_for(engine, p.id, leaving.id) == 1

    # Revoke.
    assert p.delete(f"/api/v1/sharing/clinicians/{leaving.id}").status_code == 204

    # The very next request to every clinician endpoint is refused, and the grants are gone.
    for path in READS:
        r = leaving.get(f"/api/v1/clinician/patients/{p.id}/{path}")
        assert r.status_code == 403, path
        assert r.json() == {"detail": "You don't have access to this patient's data."}
    assert grants_for(engine, p.id, leaving.id) == 0
    assert leaving.get("/api/v1/clinician/patients").json() == []
    assert all(g["patient_id"] != p.id for g in leaving.get("/api/v1/keys/journal").json())
    assert [r["status"] for r in leaving.get("/api/v1/clinician/access-requests").json()] == ["revoked"]
    assert [x["clinician"]["user_id"] for x in p.get("/api/v1/sharing/clinicians").json()] == [staying.id]

    # The patient sees the revoke and the refused attempts in the audit log.
    actions = [e["action"] for e in p.get("/api/v1/sharing/audit-log").json()]
    assert actions[:4] == ["access_refused"] * 4 and "access_revoked" in actions

    # Rotation: a revoked clinician can't be included...
    jk2 = new_journal_key()
    bad = [{"recipient_user_id": p.id, "sealed_key": seal(jk2, p.identity.public_key)},
           {"recipient_user_id": leaving.id, "sealed_key": seal(jk2, leaving.identity.public_key)}]
    assert p.post("/api/v1/keys/journal", json={"key_version": 2, "grants": bad}).status_code == 403

    # ...the patient and the remaining clinician can.
    recipients = p.get("/api/v1/keys/recipients").json()
    assert {x["user_id"] for x in recipients} == {p.id, staying.id}
    good = [{"recipient_user_id": x["user_id"], "sealed_key": seal(jk2, x["public_key"])} for x in recipients]
    assert p.post("/api/v1/keys/journal", json={"key_version": 2, "grants": good}).status_code == 201
    p.journal_keys[2] = jk2
    write_reflection(p, "after the rotation", 2)

    staying_keys = {g["key_version"]: unseal(g["sealed_key"], staying.identity.private_key)
                    for g in staying.get(f"/api/v1/clinician/patients/{p.id}/keys").json()}
    assert staying_keys == {1: jk1, 2: jk2}
    texts = sorted(decrypt_text(staying_keys[r["key_version"]], r["text_ciphertext"])
                   for r in staying.get(f"/api/v1/clinician/patients/{p.id}/reflections").json())
    assert texts == ["after the rotation", "before the revoke"]

    # The patient can still read everything with their own grants.
    own = {g["key_version"]: unseal(g["sealed_key"], p.identity.private_key) for g in p.get("/api/v1/keys/journal").json()}
    assert own == {1: jk1, 2: jk2}

    # Honest limit (docs/PRIVACY.md): the revoked clinician kept jk1 from before, but has no way to get jk2.
    assert grants_for(engine, p.id, leaving.id) == 0


def test_revoking_twice_or_unknown_is_404(linked):
    p, c = linked
    assert p.delete(f"/api/v1/sharing/clinicians/{c.id}").status_code == 204
    assert p.delete(f"/api/v1/sharing/clinicians/{c.id}").status_code == 404
