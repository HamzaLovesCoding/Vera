import base64

from sqlalchemy import text

from app.config import get_settings
from client_crypto import ClientIdentity, b64
from tests.conftest import FAST_KDF, register


def test_params_for_unknown_email_are_fake_but_stable(client):
    a1 = client.get("/api/v1/auth/params", params={"email": "nobody@vera.example"}).json()
    a2 = client.get("/api/v1/auth/params", params={"email": "  NOBODY@vera.example "}).json()
    b = client.get("/api/v1/auth/params", params={"email": "someone-else@vera.example"}).json()
    assert a1 == a2  # same answer every time (and case/whitespace-insensitive)
    assert a1["kdf_salt"] != b["kdf_salt"]
    assert len(base64.b64decode(a1["kdf_salt"])) == 16
    assert a1["opslimit"] == 2 and a1["memlimit"] == 67108864 and a1["alg"] == "argon2id13"


def test_params_for_known_email_return_the_registered_salt(client, make_patient):
    p = make_patient(email="Maya.Test@vera.example")
    r = client.get("/api/v1/auth/params", params={"email": "maya.test@VERA.example"})
    assert r.status_code == 200
    assert r.json()["kdf_salt"] == b64(p.identity.salt)
    # Same shape as the fake answer, so the two can't be told apart.
    fake = client.get("/api/v1/auth/params", params={"email": "unknown@vera.example"}).json()
    assert set(fake) == set(r.json())


def test_register_returns_token_and_user(client):
    ident = ClientIdentity.create("new.patient@vera.example", "pw", **FAST_KDF)
    r = client.post("/api/v1/auth/register", json=ident.register_body("patient", "New Patient"))
    assert r.status_code == 201
    body = r.json()
    assert body["token_type"] == "bearer" and body["access_token"] and body["expires_in"] > 0
    user = body["user"]
    assert user["email"] == "new.patient@vera.example"
    assert user["role"] == "patient" and user["is_synthetic"] is False
    assert user["public_key"] == ident.public_key
    assert user["settings"] == {
        "analysis_enabled": False, "save_context_transcripts": False, "earbud_audio": False,
        "haptics": True, "health_sharing_enabled": False, "current_key_version": 0,
    }


def test_register_duplicate_email_is_409_case_insensitive(client, make_patient):
    make_patient(email="dup@vera.example")
    ident = ClientIdentity.create("DUP@vera.example", "pw", **FAST_KDF)
    r = client.post("/api/v1/auth/register", json=ident.register_body("clinician", "Dr. Dup"))
    assert r.status_code == 409


def test_register_validates_crypto_formats_without_echoing_input(client):
    ident = ClientIdentity.create("fmt@vera.example", "pw", **FAST_KDF)
    good = ident.register_body("patient", "Fmt")
    cases = {
        "public_key": b64(b"x" * 31),
        "kdf_salt": b64(b"x" * 8),
        "encrypted_private_key": good["encrypted_private_key"][3:],  # missing "v1:"
        "password_auth_key": base64.urlsafe_b64encode(b"\xfb" * 32).decode(),  # URL-safe alphabet
        "role": "admin",
    }
    for field, bad in cases.items():
        r = client.post("/api/v1/auth/register", json={**good, field: bad})
        assert r.status_code == 422, field
        body = r.json()
        assert isinstance(body["detail"], str) and field in body["detail"]
        assert bad not in r.text  # the submitted value is never reflected back


def test_register_rejects_unknown_fields(client):
    ident = ClientIdentity.create("extra@vera.example", "pw", **FAST_KDF)
    r = client.post("/api/v1/auth/register", json={**ident.register_body("patient", "X"), "password": "plain"})
    assert r.status_code == 422


def test_login_returns_the_material_a_new_device_needs(client, make_patient):
    p = make_patient(email="login@vera.example", password="hunter2 hunter2")
    r = client.post("/api/v1/auth/login", json={"email": "LOGIN@vera.example", "password_auth_key": p.identity.auth_key})
    assert r.status_code == 200
    body = r.json()
    assert body["kdf_salt"] == b64(p.identity.salt)
    assert body["public_key"] == p.identity.public_key
    assert body["encrypted_private_key"] == p.identity.encrypted_private_key
    # A "new device" can recover the private key from the password alone.
    again = ClientIdentity.from_login("login@vera.example", "hunter2 hunter2", body["kdf_salt"],
                                      body["encrypted_private_key"], **FAST_KDF)
    assert bytes(again.private_key) == bytes(p.identity.private_key)
    me = client.get("/api/v1/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200 and me.json()["id"] == p.id


def test_wrong_password_and_unknown_email_get_the_same_answer(client, make_patient):
    p = make_patient(email="same@vera.example")
    wrong = client.post("/api/v1/auth/login", json={"email": "same@vera.example", "password_auth_key": b64(b"\1" * 32)})
    unknown = client.post("/api/v1/auth/login", json={"email": "ghost@vera.example", "password_auth_key": b64(b"\1" * 32)})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json() == {"detail": "Email or password is incorrect."}
    assert p.token  # the real account still works
    assert client.post("/api/v1/auth/login", json=p.identity.login_body()).status_code == 200


def test_login_rate_limit_per_email(client, make_patient):
    p = make_patient(email="limited@vera.example")
    bad = {"email": "limited@vera.example", "password_auth_key": b64(b"\2" * 32)}
    for _ in range(5):
        assert client.post("/api/v1/auth/login", json=bad).status_code == 401
    blocked = client.post("/api/v1/auth/login", json=p.identity.login_body())  # even the right key waits
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0
    assert "Too many" in blocked.json()["detail"]
    # Another account from the same IP is not blocked (per-IP limit is higher).
    other = make_patient(email="other@vera.example")
    assert client.post("/api/v1/auth/login", json=other.identity.login_body()).status_code == 200


def test_login_rate_limit_per_ip(client, make_patient, monkeypatch):
    monkeypatch.setattr(get_settings(), "login_max_failures_per_ip", 3)
    p = make_patient(email="ip@vera.example")
    for i in range(3):
        r = client.post("/api/v1/auth/login", json={"email": f"x{i}@vera.example", "password_auth_key": b64(b"\3" * 32)})
        assert r.status_code == 401
    assert client.post("/api/v1/auth/login", json=p.identity.login_body()).status_code == 429


def test_successful_login_resets_the_email_counter(client, make_patient):
    p = make_patient(email="reset@vera.example")
    bad = {"email": "reset@vera.example", "password_auth_key": b64(b"\4" * 32)}
    for _ in range(4):
        client.post("/api/v1/auth/login", json=bad)
    assert client.post("/api/v1/auth/login", json=p.identity.login_body()).status_code == 200
    for _ in range(4):
        assert client.post("/api/v1/auth/login", json=bad).status_code == 401


def test_tokens_are_required_and_checked(client, make_patient):
    assert client.get("/api/v1/me").status_code == 401
    assert client.get("/api/v1/me", headers={"Authorization": "Bearer not-a-jwt"}).status_code == 401
    assert client.get("/api/v1/me", headers={"Authorization": "Basic abc"}).status_code == 401
    p = make_patient()
    assert p.delete("/api/v1/me").status_code == 204
    assert p.get("/api/v1/me").status_code == 401  # a deleted account's token stops working


def test_server_stores_only_an_argon2id_hash_of_the_auth_key(client, make_patient, engine):
    p = make_patient()
    with engine.connect() as conn:
        stored = conn.execute(text("SELECT password_hash FROM users WHERE id = :id"), {"id": p.id}).scalar_one()
    assert stored.startswith("$argon2id$")
    assert p.identity.auth_key not in stored
    assert p.identity.password not in stored


def test_register_clinician(client):
    c = register(client, "clinician", display_name="Dr. Lane")
    assert c.user["role"] == "clinician" and c.user["settings"] is None
