from __future__ import annotations

import base64
import os
import secrets

# Must be set before the app is imported.
os.environ["DATABASE_URL"] = "sqlite://"
os.environ["JWT_SECRET"] = secrets.token_urlsafe(48)
os.environ["DATA_ENCRYPTION_KEY"] = base64.b64encode(os.urandom(32)).decode()
os.environ["USE_MOCK_ML"] = "true"
# A developer's own .env must never make the tests send real texts.
for k in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER", "SMS_PRACTICE"):
    os.environ[k] = ""

from dataclasses import dataclass, field  # noqa: E402
from typing import Dict, Optional  # noqa: E402

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import e2e_reference as e2e  # noqa: E402
from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402

# Fast Argon2 parameters for tests only; the apps use INTERACTIVE.
FAST = dict(opslimit=1, memlimit=8 * 1024 * 1024)


@pytest.fixture(autouse=True)
def fresh_db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


@dataclass
class Account:
    """Plays the part of a phone or browser: holds the private key and journal key locally."""

    client: TestClient
    id: str
    token: str
    identity: e2e.Identity
    password: str
    journal_key: Optional[bytes] = None
    key_version: int = 0
    extra: Dict = field(default_factory=dict)

    @property
    def h(self) -> Dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}

    def get(self, path: str, **kw):
        return self.client.get(path, headers={**self.h, **kw.pop("headers", {})}, **kw)

    def post(self, path: str, json=None, **kw):
        return self.client.post(path, json=json, headers={**self.h, **kw.pop("headers", {})}, **kw)

    def patch(self, path: str, json=None):
        return self.client.patch(path, json=json, headers=self.h)

    def put(self, path: str, json=None):
        return self.client.put(path, json=json, headers=self.h)

    def delete(self, path: str):
        return self.client.delete(path, headers=self.h)

    def encrypt(self, text: str, kind: str = "entry") -> Dict:
        assert self.journal_key is not None
        return e2e.encrypt_text(text, self.journal_key, self.id, kind, self.key_version)


def register(client: TestClient, role: str, name: str, email: Optional[str] = None) -> Account:
    password = "correct horse battery"
    ident = e2e.new_identity()
    body = {
        "email": email or f"{name.lower().replace(' ', '.')}@example.test",
        "password": password,
        "role": role,
        "display_name": name,
        "keys": e2e.wrap_identity(ident, password, **FAST),
    }
    jk = None
    if role == "patient":
        jk = e2e.new_journal_key()
        body["self_envelope"] = e2e.seal_key(jk, ident.public_key)
    r = client.post("/auth/register", json=body)
    assert r.status_code == 201, r.text
    data = r.json()
    return Account(client, data["user"]["id"], data["token"], ident, password, jk, 1 if jk else 0)


@pytest.fixture
def patient(client) -> Account:
    return register(client, "patient", "Pat Example")


@pytest.fixture
def clinician(client) -> Account:
    return register(client, "clinician", "Dr Example")


def connect(patient: Account, clinician: Account) -> str:
    """Run the full invite -> request -> approve flow. Returns the grant id."""
    code = patient.post("/access/invites").json()["code"]
    r = clinician.post("/access/requests", json={"code": code})
    assert r.status_code == 201, r.text
    grant = r.json()
    clin_pk = e2e.b64d(grant["clinician_public_key"])
    r = patient.post(
        f"/access/grants/{grant['id']}/approve",
        json={"key_version": patient.key_version, "sealed_key": e2e.seal_key(patient.journal_key, clin_pk)},
    )
    assert r.status_code == 200, r.text
    return grant["id"]


def make_entry(patient: Account, text: str = "I heard my name on the bus.") -> Dict:
    r = patient.post(
        "/journal/entries",
        json={
            "fields": {"type": "voice", "theme": "hearing my name", "distress": 3, "triggers": ["crowded place"]},
            "text": patient.encrypt(text),
        },
    )
    assert r.status_code == 201, r.text
    return r.json()
