"""Invite -> request -> approve -> revoke, and that revoke takes effect immediately."""
from __future__ import annotations

from datetime import timedelta

import pytest
from nacl.exceptions import CryptoError

import e2e_reference as e2e
from app.db import SessionLocal
from app.models import CheckIn, Invite, JournalEntry, KeyEnvelope
from conftest import connect, make_entry, register

CLINICIAN_READS = ["summary", "reflections", "insights", "checkin-transcripts"]


def test_pending_request_grants_no_access(patient, clinician):
    code = patient.post("/access/invites").json()["code"]
    grant = clinician.post("/access/requests", json={"code": code}).json()
    assert grant["status"] == "pending"
    for path in CLINICIAN_READS:
        assert clinician.get(f"/clinician/patients/{patient.id}/{path}").status_code == 403
    assert clinician.get("/clinician/patients").json() == []


def test_invite_code_is_single_use(client, patient, clinician):
    code = patient.post("/access/invites").json()["code"]
    assert clinician.post("/access/requests", json={"code": code}).status_code == 201
    other = register(client, "clinician", "Dr Other")
    assert other.post("/access/requests", json={"code": code}).status_code == 404


def test_expired_invite_rejected(patient, clinician):
    code = patient.post("/access/invites").json()["code"]
    with SessionLocal() as db:
        inv = db.query(Invite).one()
        inv.expires_at = inv.expires_at - timedelta(hours=25)
        db.commit()
    assert clinician.post("/access/requests", json={"code": code}).status_code == 404


def test_invite_code_accepts_lowercase_and_no_dash(patient, clinician):
    code = patient.post("/access/invites").json()["code"]
    assert clinician.post("/access/requests", json={"code": code.replace("-", "").lower()}).status_code == 201


def test_approved_clinician_can_read_and_decrypt(patient, clinician):
    make_entry(patient, "The voice said my name twice.")
    connect(patient, clinician)

    assert clinician.get(f"/clinician/patients/{patient.id}/summary").status_code == 200
    reflections = clinician.get(f"/clinician/patients/{patient.id}/reflections").json()
    env = clinician.get(f"/keys/envelopes?patient_id={patient.id}").json()
    jk = e2e.open_envelope(env[0]["sealed_key"], clinician.identity)
    assert e2e.decrypt_text(reflections[0]["text"], jk, patient.id, "entry") == "The voice said my name twice."


def test_revoke_takes_effect_on_the_very_next_request(patient, clinician):
    make_entry(patient)
    grant_id = connect(patient, clinician)
    assert clinician.get(f"/clinician/patients/{patient.id}/reflections").status_code == 200

    r = patient.post(f"/access/grants/{grant_id}/revoke")
    assert r.status_code == 200 and r.json()["status"] == "revoked"

    # Same token, no re-login, no cache: every read is refused straight away.
    for path in CLINICIAN_READS:
        assert clinician.get(f"/clinician/patients/{patient.id}/{path}").status_code == 403
    assert clinician.get(f"/keys/envelopes?patient_id={patient.id}").status_code == 403
    assert clinician.get("/clinician/patients").json() == []

    with SessionLocal() as db:
        assert db.query(KeyEnvelope).filter_by(recipient_id=clinician.id).count() == 0


def test_rotation_after_revoke_locks_out_a_cached_key(client, patient, clinician):
    entry = make_entry(patient, "old secret")
    grant_id = connect(patient, clinician)
    env = clinician.get(f"/keys/envelopes?patient_id={patient.id}").json()
    cached_key = e2e.open_envelope(env[0]["sealed_key"], clinician.identity)  # a clinician keeps a copy

    stays = register(client, "clinician", "Dr Stays")
    connect(patient, stays)
    patient.post(f"/access/grants/{grant_id}/revoke")

    # Phone rotates: new key, re-encrypt everything, envelopes for self + remaining clinicians only.
    new_key = e2e.new_journal_key()
    stays_pk = e2e.b64d(next(g for g in patient.get("/access/grants").json() if g["clinician_id"] == stays.id)["clinician_public_key"])
    patient.key_version, patient.journal_key = 2, new_key
    re = patient.encrypt("old secret")
    r = patient.post(
        "/keys/rotate",
        json={
            "new_version": 2,
            "envelopes": [
                {"recipient_id": patient.id, "sealed_key": e2e.seal_key(new_key, patient.identity.public_key)},
                {"recipient_id": stays.id, "sealed_key": e2e.seal_key(new_key, stays_pk)},
            ],
            "entries": [{"id": entry["id"], "previous_nonce": entry["text"]["nonce"], **re}],
            "checkins": [],
        },
    )
    assert r.status_code == 204, r.text

    stored = patient.get("/journal/entries").json()[0]["text"]
    assert stored["key_version"] == 2
    with pytest.raises(CryptoError):
        e2e.decrypt_text(stored, cached_key, patient.id, "entry")

    # The clinician who still has access can read with the new envelope.
    env2 = stays.get(f"/keys/envelopes?patient_id={patient.id}").json()
    assert [e["key_version"] for e in env2] == [2]
    k2 = e2e.open_envelope(env2[0]["sealed_key"], stays.identity)
    refl = stays.get(f"/clinician/patients/{patient.id}/reflections").json()
    assert e2e.decrypt_text(refl[0]["text"], k2, patient.id, "entry") == "old secret"


def test_rotation_refuses_envelope_for_revoked_clinician(patient, clinician):
    grant_id = connect(patient, clinician)
    patient.post(f"/access/grants/{grant_id}/revoke")
    k = e2e.new_journal_key()
    r = patient.post(
        "/keys/rotate",
        json={
            "new_version": 2,
            "envelopes": [
                {"recipient_id": patient.id, "sealed_key": e2e.seal_key(k, patient.identity.public_key)},
                {"recipient_id": clinician.id, "sealed_key": e2e.seal_key(k, clinician.identity.public_key)},
            ],
            "entries": [],
            "checkins": [],
        },
    )
    assert r.status_code == 409


def test_rotation_refuses_partial_reencryption(patient):
    make_entry(patient)
    k = e2e.new_journal_key()
    r = patient.post(
        "/keys/rotate",
        json={
            "new_version": 2,
            "envelopes": [{"recipient_id": patient.id, "sealed_key": e2e.seal_key(k, patient.identity.public_key)}],
            "entries": [],
            "checkins": [],
        },
    )
    assert r.status_code == 409


def test_old_key_version_rejected_for_new_writes(patient):
    blob = patient.encrypt("x")
    blob["key_version"] = 99
    r = patient.post(
        "/journal/entries",
        json={"fields": {"type": "other", "theme": "t", "distress": 1}, "text": blob},
    )
    assert r.status_code == 409


def test_patient_cannot_touch_someone_elses_grant(client, patient, clinician):
    grant_id = connect(patient, clinician)
    intruder = register(client, "patient", "Someone Else")
    assert intruder.post(f"/access/grants/{grant_id}/revoke").status_code == 404


def test_clinician_cannot_see_unconnected_patient(client, patient, clinician):
    other = register(client, "patient", "Unconnected")
    connect(patient, clinician)
    assert clinician.get(f"/clinician/patients/{other.id}/summary").status_code == 403


def test_patient_cannot_use_clinician_endpoints(patient):
    assert patient.get("/clinician/patients").status_code == 403
    assert patient.post("/access/requests", json={"code": "ABCD-EFGH"}).status_code == 403


def test_audit_log_records_views_and_patient_can_read_it(patient, clinician):
    grant_id = connect(patient, clinician)
    clinician.get(f"/clinician/patients/{patient.id}/summary")
    clinician.get(f"/clinician/patients/{patient.id}/reflections")
    patient.post(f"/access/grants/{grant_id}/revoke")
    clinician.get(f"/clinician/patients/{patient.id}/summary")  # refused, so not logged as a view

    log = patient.get("/audit").json()
    actions = [(e["action"], e["resource"]) for e in reversed(log)]
    assert actions == [
        ("access_approved", "access"),
        ("viewed", "summary"),
        ("viewed", "reflections"),
        ("access_revoked", "access"),
    ]
    assert all(e["clinician_name"] == "Dr Example" for e in log)


def test_deny_request(patient, clinician):
    code = patient.post("/access/invites").json()["code"]
    gid = clinician.post("/access/requests", json={"code": code}).json()["id"]
    assert patient.post(f"/access/grants/{gid}/deny").json()["status"] == "denied"
    assert clinician.get(f"/clinician/patients/{patient.id}/summary").status_code == 403


def test_rotation_snapshot_includes_old_items_and_only_own_ciphertext(patient, clinician, client):
    connect(patient, clinician)
    other = register(client, "patient", "Other Patient")
    make_entry(other)
    patient.post("/checkins", {})
    with SessionLocal() as db:
        for model, count, kind in ((JournalEntry, 1001, "entry"), (CheckIn, 501, "checkin")):
            for _ in range(count):
                blob = patient.encrypt("x", kind)
                row = model(patient_id=patient.id, e2e_ciphertext=blob["ciphertext"], e2e_nonce=blob["nonce"],
                            e2e_key_version=blob["key_version"])
                if kind == "entry":
                    row.fields = {"type": "other", "theme": "", "distress": 2}
                else:
                    row.data = {}
                db.add(row)
        db.commit()

    assert clinician.get("/keys/rotation-items").status_code == 403
    snapshot = patient.get("/keys/rotation-items").json()
    assert len(snapshot["entries"]) == 1001
    assert len(snapshot["checkins"]) == 501
    assert all(set(row) == {"id", "nonce", "ciphertext", "key_version"} for rows in snapshot.values() for row in rows)
    assert len(other.get("/keys/rotation-items").json()["entries"]) == 1


def test_rotation_never_overwrites_a_later_edit(patient):
    entry = make_entry(patient)
    old = patient.get("/keys/rotation-items").json()["entries"][0]
    edited = patient.encrypt("updated")
    assert patient.patch(f"/journal/entries/{entry['id']}", {"text": edited}).status_code == 200
    key = e2e.new_journal_key()
    response = patient.post("/keys/rotate", {
        "new_version": 2,
        "envelopes": [{"recipient_id": patient.id, "sealed_key": e2e.seal_key(key, patient.identity.public_key)}],
        "entries": [{"id": old["id"], "previous_nonce": old["nonce"], **patient.encrypt("x")}],
        "checkins": [],
    })
    assert response.status_code == 409
    assert patient.get("/journal/entries").json()[0]["text"] == edited
    assert patient.get("/me").json()["journal_key_version"] == 1
