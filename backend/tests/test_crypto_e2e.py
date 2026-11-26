"""The end-to-end crypto flow exactly as the apps do it (PyNaCl = libsodium, like the JS apps).

Real Argon2id interactive parameters are used here (opslimit=2, memlimit=64 MiB) so the
server's /auth/params values are proven to work for a new device.
"""

import base64

import nacl.exceptions
import nacl.public
import pytest
from sqlalchemy import text

from client_crypto import (
    ClientIdentity,
    b64,
    decrypt_text,
    derive_keys,
    encrypt_text,
    fingerprint,
    new_journal_key,
    seal,
    secretbox_decrypt,
    unb64,
    unseal,
)
from tests.conftest import register

PASSWORD = "a long synthetic test passphrase"


def new_device_login(client, email, password=PASSWORD) -> tuple[ClientIdentity, dict]:
    params = client.get("/api/v1/auth/params", params={"email": email}).json()
    assert params["alg"] == "argon2id13"
    kek, auth_key = derive_keys(password, unb64(params["kdf_salt"]), params["opslimit"], params["memlimit"])
    r = client.post("/api/v1/auth/login", json={"email": email, "password_auth_key": auth_key})
    assert r.status_code == 200, r.text
    body = r.json()
    ident = ClientIdentity.from_login(email, password, body["kdf_salt"], body["encrypted_private_key"],
                                      params["opslimit"], params["memlimit"])
    return ident, body


def test_two_users_seal_encrypt_rotate(client, engine):
    patient = register(client, "patient", password=PASSWORD, real_kdf=True)
    clinician = register(client, "clinician", password=PASSWORD, real_kdf=True)

    # A new device recovers the same keypair from the password alone.
    p_dev, login = new_device_login(client, patient.identity.email)
    assert p_dev.public_key == patient.identity.public_key == login["public_key"]
    assert p_dev.auth_key == patient.identity.auth_key

    # Journal key v1, sealed to the patient's own public key.
    jk1 = new_journal_key()
    sealed_self = seal(jk1, p_dev.public_key)
    assert len(base64.b64decode(sealed_self)) == 80
    patient.post("/api/v1/keys/journal", json={"key_version": 1, "grants": [
        {"recipient_user_id": patient.id, "sealed_key": sealed_self}]}).raise_for_status()
    ct1 = encrypt_text(jk1, "Synthetic reflection one.")
    assert ct1.startswith("v1:") and len(base64.b64decode(ct1[3:])) == 24 + 16 + len("Synthetic reflection one.")
    patient.post("/api/v1/reflections", json={"recorded_at": "2026-11-20T18:00:00Z", "text_ciphertext": ct1,
                                              "key_version": 1, "type": "other", "theme": "test"}).raise_for_status()

    # The patient's own grant round-trips.
    mine = patient.get("/api/v1/keys/journal").json()
    assert unseal(mine[0]["sealed_key"], p_dev.private_key) == jk1

    # Sharing: the patient compares the clinician's fingerprint (shown in both apps), then seals.
    code = patient.post("/api/v1/sharing/invites").json()["code"]
    clinician.post("/api/v1/clinician/access-requests", json={"code": code}).raise_for_status()
    req = patient.get("/api/v1/sharing/requests").json()[0]
    assert req["clinician"]["fingerprint"] == fingerprint(clinician.identity.public_key)
    patient.post(f"/api/v1/sharing/requests/{req['id']}/approve", json={"grants": [
        {"key_version": 1, "sealed_key": seal(jk1, req["clinician"]["public_key"])}]}).raise_for_status()

    c_dev, _ = new_device_login(client, clinician.identity.email)
    grants = clinician.get(f"/api/v1/clinician/patients/{patient.id}/keys").json()
    c_jk1 = unseal(grants[0]["sealed_key"], c_dev.private_key)
    assert c_jk1 == jk1
    rows = clinician.get(f"/api/v1/clinician/patients/{patient.id}/reflections").json()
    assert decrypt_text(c_jk1, rows[0]["text_ciphertext"]) == "Synthetic reflection one."

    # A sealed key can't be opened by anyone else.
    with pytest.raises(nacl.exceptions.CryptoError):
        unseal(grants[0]["sealed_key"], nacl.public.PrivateKey.generate())

    # Rotation to v2: sealed to the patient and the (still linked) clinician.
    recipients = patient.get("/api/v1/keys/recipients").json()
    assert {r["user_id"] for r in recipients} == {patient.id, clinician.id}
    jk2 = new_journal_key()
    r = patient.post("/api/v1/keys/journal", json={"key_version": 2, "grants": [
        {"recipient_user_id": r["user_id"], "sealed_key": seal(jk2, r["public_key"])} for r in recipients]})
    assert r.status_code == 201 and r.json()["current_key_version"] == 2
    ct2 = encrypt_text(jk2, "Synthetic reflection two.")
    patient.post("/api/v1/reflections", json={"recorded_at": "2026-11-21T18:00:00Z", "text_ciphertext": ct2,
                                              "key_version": 2, "type": "other", "theme": "test"}).raise_for_status()
    keys = {g["key_version"]: unseal(g["sealed_key"], c_dev.private_key)
            for g in clinician.get(f"/api/v1/clinician/patients/{patient.id}/keys").json()}
    rows = clinician.get(f"/api/v1/clinician/patients/{patient.id}/reflections").json()
    texts = sorted(decrypt_text(keys[row["key_version"]], row["text_ciphertext"]) for row in rows)
    assert texts == ["Synthetic reflection one.", "Synthetic reflection two."]
    with pytest.raises(nacl.exceptions.CryptoError):
        decrypt_text(jk1, ct2)  # each version really is a different key

    # The server never held a secret: no password, KEK, private key or journal key in any table.
    secrets = [PASSWORD.encode(), p_dev.kek, bytes(p_dev.private_key), c_dev.kek, bytes(c_dev.private_key), jk1, jk2]
    secrets_b64 = [b64(s) for s in secrets[1:]]
    with engine.connect() as conn:
        dump = " ".join(str(v) for t in ("users", "key_grants", "reflections", "patient_settings")
                        for row in conn.execute(text(f"SELECT * FROM {t}")).all() for v in row)
        hashes = [h for (h,) in conn.execute(text("SELECT password_hash FROM users")).all()]
    assert not any(s in dump for s in secrets_b64) and PASSWORD not in dump
    assert all(h.startswith("$argon2id$") for h in hashes)
    assert patient.identity.auth_key not in dump  # only an argon2id hash of it is stored


def test_wrong_password_gets_nowhere(client):
    patient = register(client, "patient", password=PASSWORD, real_kdf=True)
    params = client.get("/api/v1/auth/params", params={"email": patient.identity.email}).json()
    kek, auth_key = derive_keys("not the password", unb64(params["kdf_salt"]), params["opslimit"], params["memlimit"])
    assert client.post("/api/v1/auth/login", json={"email": patient.identity.email,
                                                   "password_auth_key": auth_key}).status_code == 401
    with pytest.raises(nacl.exceptions.CryptoError):
        secretbox_decrypt(kek, patient.identity.encrypted_private_key)


def test_server_rejects_malformed_ciphertext(patient):
    jk = patient.setup_journal_key()
    good = encrypt_text(jk, "hello")
    base = {"recorded_at": "2026-11-20T18:00:00Z", "key_version": 1, "type": "other", "theme": "t"}
    for bad in ("hello", "v2:" + good[3:], "v1:not*base64", "v1:" + b64(b"too short"), good.replace("+", "-") + "_"):
        r = patient.post("/api/v1/reflections", json={**base, "text_ciphertext": bad})
        assert r.status_code == 422, bad
    bad_grant = {"key_version": 2, "grants": [{"recipient_user_id": patient.id, "sealed_key": b64(b"x" * 79)}]}
    assert patient.post("/api/v1/keys/journal", json=bad_grant).status_code == 422
