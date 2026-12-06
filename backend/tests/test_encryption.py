"""At-rest AES-256-GCM and end-to-end libsodium encryption."""
from __future__ import annotations

import os
import re

import pytest
from cryptography.exceptions import InvalidTag
from nacl.exceptions import CryptoError
from sqlalchemy import inspect, text

import e2e_reference as e2e
from app.crypto_at_rest import decrypt_value, encrypt_value
from app.db import SessionLocal, engine
from conftest import connect, make_entry, register

SECRET_TEXT = "The voice told me the neighbours were listening through the wall"


def _dump_database() -> str:
    """Every value in every table, as one big string, like a stolen backup."""
    parts = []
    with engine.connect() as conn:
        for table in inspect(engine).get_table_names():
            for row in conn.execute(text(f"SELECT * FROM {table}")):
                parts.extend(str(v) for v in row)
    return "\n".join(parts)


# ---- at rest -------------------------------------------------------------


def test_aes_roundtrip_and_format():
    token = encrypt_value({"distress": 4, "triggers": ["poor sleep"]})
    assert token.startswith("v1:")
    assert decrypt_value(token) == {"distress": 4, "triggers": ["poor sleep"]}


def test_aes_uses_fresh_nonce_each_time():
    assert encrypt_value({"a": 1}) != encrypt_value({"a": 1})


def test_aes_wrong_key_fails():
    token = encrypt_value({"a": 1})
    with pytest.raises(InvalidTag):
        decrypt_value(token, key=os.urandom(32))


def test_aes_tampering_detected():
    token = encrypt_value({"distress": 2})
    raw = bytearray(token.encode())
    raw[-5] = ord("A") if raw[-5] != ord("A") else ord("B")
    with pytest.raises(Exception):
        decrypt_value(raw.decode())


def test_structured_fields_are_not_plaintext_in_db(patient):
    patient.post("/checkins", json={"distress_before": 4, "distress_after": 2, "source_label": "next_room"})
    patient.put("/safety/contacts", json={"contacts": [{"name": "Sam Trusted", "phone": "+15555550123"}], "message": "Please call me"})
    patient.patch("/me/settings", json={"health_sharing_enabled": True})
    patient.post("/health/daily", json={"days": [{"day": "2026-01-01", "sleep_hours": 4.25}]})
    make_entry(patient)
    s = patient.post("/coping/suggest", json={"hour": 20}).json()
    patient.post("/checkins", json={"coping": {"strategy": s["strategy"], "x": s["x"], "rating": "helped"}})
    import base64, io, wave
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(16000), w.writeframes(b"\x00\x00" * 16000 * 10)
    patient.post("/voice/enroll", json={"audio_b64": base64.b64encode(buf.getvalue()).decode()})

    # Drop the ciphertext first: a short needle like "hum" can turn up by chance inside base64.
    dump = re.sub(r"v1:[A-Za-z0-9+/=]+", "", _dump_database())
    # Look for JSON keys and values that only exist inside the encrypted blobs. (Avoid bare
    # numbers: they can legitimately appear inside timestamps.)
    for needle in ("next_room", "distress_before", "Sam Trusted", "+15555550123", "sleep_hours", "crowded place",
                   "hearing my name", s["strategy"], "counts", "vector", "consistency"):
        assert needle not in dump, f"{needle!r} found in plaintext"


# ---- end to end ----------------------------------------------------------


def test_server_never_holds_journal_plaintext(patient):
    make_entry(patient, SECRET_TEXT)
    assert SECRET_TEXT not in _dump_database()
    # Not even under at-rest decryption: the server has no key for E2E data.
    with SessionLocal() as db:
        row = db.execute(text("SELECT e2e_ciphertext FROM journal_entries")).scalar_one()
    assert not row.startswith("v1:")


def test_patient_can_decrypt_own_entries(patient):
    make_entry(patient, SECRET_TEXT)
    blob = patient.get("/journal/entries").json()[0]["text"]
    assert e2e.decrypt_text(blob, patient.journal_key, patient.id, "entry") == SECRET_TEXT


def test_patient_recovers_key_on_new_device_from_password(client, patient):
    make_entry(patient, SECRET_TEXT)
    r = client.post("/auth/login", json={"email": "pat.example@example.test", "password": patient.password})
    keys = r.json()["keys"]
    ident = e2e.unwrap_identity(keys, patient.password)
    assert ident.private_key == patient.identity.private_key

    tok = {"Authorization": f"Bearer {r.json()['token']}"}
    env = client.get("/keys/envelopes", headers=tok).json()[0]
    jk = e2e.open_envelope(env["sealed_key"], ident)
    blob = client.get("/journal/entries", headers=tok).json()[0]["text"]
    assert e2e.decrypt_text(blob, jk, patient.id, "entry") == SECRET_TEXT


def test_wrong_password_cannot_unwrap_key(client, patient):
    keys = client.post("/auth/login", json={"email": "pat.example@example.test", "password": patient.password}).json()["keys"]
    with pytest.raises(CryptoError):
        e2e.unwrap_identity(keys, "not the password")


def test_unapproved_clinician_cannot_open_envelope(client, patient, clinician):
    connect(patient, clinician)
    outsider = register(client, "clinician", "Dr Outsider")
    env = clinician.get(f"/keys/envelopes?patient_id={patient.id}").json()[0]
    with pytest.raises(CryptoError):
        e2e.open_envelope(env["sealed_key"], outsider.identity)


def test_ciphertext_is_bound_to_patient(client, patient):
    """A server that copies one patient's ciphertext into another patient's record can't make it decrypt."""
    blob = patient.encrypt(SECRET_TEXT)
    with pytest.raises(CryptoError):
        e2e.decrypt_text(blob, patient.journal_key, "some-other-patient-id", "entry")
    with pytest.raises(CryptoError):
        e2e.decrypt_text(blob, patient.journal_key, patient.id, "checkin")


def test_saved_checkin_transcript_is_e2e(patient):
    words = "Do you want to grab lunch after this?"
    r = patient.post("/checkins", json={"distress_before": 3, "transcript": patient.encrypt(words, "checkin")})
    assert r.status_code == 201
    assert words not in _dump_database()
    blob = patient.get("/checkins").json()[0]["transcript"]
    assert e2e.decrypt_text(blob, patient.journal_key, patient.id, "checkin") == words


def test_password_is_hashed_with_argon2(patient):
    with SessionLocal() as db:
        h = db.execute(text("SELECT password_hash FROM users")).scalar_one()
    assert h.startswith("$argon2id$") and patient.password not in h


def test_private_key_never_stored_unwrapped(patient):
    dump = _dump_database()
    assert e2e.b64e(patient.identity.private_key) not in dump
    assert e2e.b64e(patient.journal_key) not in dump
