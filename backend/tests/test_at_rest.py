"""Encryption at rest (AES-256-GCM) for structured fields, and ciphertext-only E2E fields."""

import base64
from datetime import UTC, datetime

import pytest
from sqlalchemy import text

from app.crypto_at_rest import AtRestCipher, AtRestDecryptionError, Encrypted, get_cipher
from app.db import Base
from client_crypto import encrypt_text


def raw(engine, sql, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).mappings().all()


def test_raw_columns_are_not_plaintext(make_patient, engine):
    p = make_patient(email="Robin.Synthetic@Vera.Example", display_name="Robin Quill (synthetic)")
    jk = p.setup_journal_key()
    p.put("/api/v1/safety/contact", json={"name": "Sky Rowan (synthetic)", "phone_e164": "+12025550142",
                                          "preset_message": "Please call me back soon"})
    p.post("/api/v1/checkins", json={
        "started_at": datetime.now(UTC).isoformat(), "source": "badge", "distress_before": 5, "distress_after": 1,
        "speech_detected": True, "source_label": "phone_speaker", "own_voice": False, "threat": "possible",
        "directed_at_user": True, "audio_confidence": 0.77,
    }).raise_for_status()
    sent_ct = encrypt_text(jk, "Heard someone call my name at the station.")
    p.post("/api/v1/reflections", json={
        "recorded_at": datetime.now(UTC).isoformat(), "text_ciphertext": sent_ct, "key_version": 1,
        "type": "voice", "theme": "the train station", "triggers": ["public transit"], "risk_flag": False,
    }).raise_for_status()

    user = raw(engine, "SELECT * FROM users")[0]
    assert user["email"].startswith("a1:") and "robin" not in user["email"].lower()
    assert user["display_name"].startswith("a1:") and "Robin" not in user["display_name"]
    assert "robin" not in user["email_lookup"] and len(user["email_lookup"]) == 64  # keyed hash, not the email

    contact = raw(engine, "SELECT name, phone_e164, preset_message FROM trusted_contacts")[0]
    checkin = raw(engine, "SELECT source, distress_before, source_label, threat, directed_at_user, audio_confidence "
                          "FROM checkins")[0]
    refl = raw(engine, "SELECT text_ciphertext, type, theme, triggers, risk_flag FROM reflections")[0]
    plaintexts = ["Sky Rowan", "2025550142", "Please call", "badge", "phone_speaker", "possible", "0.77",
                  "voice", "train station", "public transit"]
    for row in (contact, checkin, {k: v for k, v in refl.items() if k != "text_ciphertext"}):
        for value in row.values():
            assert value.startswith("a1:"), value
            decoded = base64.b64decode(value[3:])
            assert not any(pt.encode() in decoded or pt in value for pt in plaintexts)
    # End-to-end ciphertext is stored exactly as the app sent it (the server never decrypts it).
    assert refl["text_ciphertext"] == sent_ct
    # ...and the API still returns the real values.
    assert p.get("/api/v1/safety/contact").json()["phone_e164"] == "+12025550142"
    assert p.get("/api/v1/checkins").json()[0]["threat"] == "possible"


def test_values_are_padded_so_lengths_do_not_leak():
    c = get_cipher()
    assert len(c.encrypt_value(True, "t.c")) == len(c.encrypt_value(False, "t.c"))
    assert len(c.encrypt_value("none", "t.c")) == len(c.encrypt_value("possible", "t.c"))
    assert len(c.encrypt_value(1, "t.c")) == len(c.encrypt_value(5, "t.c"))
    assert c.encrypt_value(3, "t.c") != c.encrypt_value(3, "t.c")  # a fresh nonce every time
    assert c.decrypt_value(c.encrypt_value(["a", "b"], "t.c"), "t.c") == ["a", "b"]


def test_tampered_swapped_or_wrong_key_values_fail():
    c = get_cipher()
    token = c.encrypt_value(4, "checkins.distress_before")
    blob = bytearray(base64.b64decode(token[3:]))
    blob[-1] ^= 1
    with pytest.raises(AtRestDecryptionError):
        c.decrypt_value("a1:" + base64.b64encode(bytes(blob)).decode(), "checkins.distress_before")
    with pytest.raises(AtRestDecryptionError):  # copied into another column
        c.decrypt_value(token, "checkins.distress_after")
    with pytest.raises(AtRestDecryptionError):
        AtRestCipher(bytes(32)).decrypt_value(token, "checkins.distress_before")
    for bad in ("4", "a1:not base64!", "a1:" + base64.b64encode(b"short").decode()):
        with pytest.raises(AtRestDecryptionError):
            c.decrypt_value(bad, "checkins.distress_before")


def test_null_stays_null(patient, engine):
    patient.post("/api/v1/checkins", json={
        "started_at": datetime.now(UTC).isoformat(), "source": "app", "speech_detected": False,
        "audio_confidence": 0.95,
    }).raise_for_status()
    row = raw(engine, "SELECT distress_after, source_label, vision_confidence FROM checkins")[0]
    assert all(v is None for v in row.values())


def test_every_encrypted_column_uses_its_own_purpose():
    purposes = []
    for table in Base.metadata.sorted_tables:
        for col in table.columns:
            if isinstance(col.type, Encrypted):
                assert col.type.purpose == f"{table.name}.{col.name}"
                purposes.append(col.type.purpose)
    assert len(purposes) == len(set(purposes)) >= 25


def test_settings_toggles_are_stored_plainly_but_hold_no_free_text(engine, patient):
    # Settings are booleans the server needs to act on (e.g. "is analysis on?"); documented in PRIVACY.md.
    row = raw(engine, "SELECT * FROM patient_settings")[0]
    assert {type(v) for k, v in row.items() if k != "user_id"} <= {bool, int, datetime}
