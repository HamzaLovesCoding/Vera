"""Test setup.

* Runs against the vera_test database (never the dev database: we refuse any DB whose name
  doesn't end in "_test"). The schema is built with `alembic upgrade head` at the start of the
  session (so migrations are tested too) and dropped at the end; tables are emptied after
  every test.
* A network guard makes every Python-level TCP/UDP connection fail (loopback included, because
  an HTTP proxy on localhost could forward a request to the internet), and proxy variables are
  removed, so no test can reach Twilio, an ML service or anything else. Postgres is unaffected:
  psycopg connects through libpq in C, not through Python's socket module. The FastAPI
  TestClient and respx never open sockets either.
* Settings come only from the variables below (backend/.env is ignored).
"""

from __future__ import annotations

import base64
import os
import socket
import sys
import uuid
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

TEST_DB_URL = os.environ.get("TEST_DATABASE_URL", "postgresql+psycopg://postgres@localhost:5432/vera_test")
os.environ.update({
    "VERA_DISABLE_DOTENV": "1",
    "APP_ENV": "test",
    "DATABASE_URL": TEST_DB_URL,
    "JWT_SECRET": "test-only-jwt-secret-" + "x" * 32,
    "DATA_ENCRYPTION_KEY": base64.b64encode(bytes(range(32))).decode(),
    "DEFAULT_TIMEZONE": "America/Los_Angeles",
    "USE_MOCK_ML": "true",
    "ML_BASE_URL": "http://ml.test.invalid",
    "ML_API_KEY": "",
    "ML_TIMEOUT_SECONDS": "",
    "MOCK_ML_SEED": "1234",
    "ALLOW_MOCK_SCENARIO": "true",
    "SAFETY_DRY_RUN": "true",
    "TWILIO_ACCOUNT_SID": "",
    "TWILIO_AUTH_TOKEN": "",
    "TWILIO_FROM_NUMBER": "",
    "ARGON2_TIME_COST": "1",
    "ARGON2_MEMORY_COST_KIB": "1024",
    "ARGON2_PARALLELISM": "1",
    "LOGIN_MAX_FAILURES_PER_EMAIL": "5",
    "LOGIN_MAX_FAILURES_PER_IP": "30",
    "LOGIN_WINDOW_SECONDS": "900",
})

import pytest  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402

if not (make_url(TEST_DB_URL).database or "").endswith("_test"):
    raise RuntimeError(f"Refusing to run tests against {make_url(TEST_DB_URL).database!r}: the name must end in _test")

# ---- network guard -------------------------------------------------------------------------
for _var in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
    os.environ.pop(_var, None)

_LOCAL_NAMES = {"127.0.0.1", "::1", "localhost", "testserver"}
_real_getaddrinfo = socket.getaddrinfo


class NetworkBlocked(RuntimeError):
    pass


def _target(address) -> str:
    return str(address[0]) if isinstance(address, tuple) and address else str(address)


def _guarded_connect(self, address):
    if self.family in (socket.AF_INET, socket.AF_INET6):
        raise NetworkBlocked(f"Network access is blocked in tests (tried to connect to {_target(address)})")
    return _real_connect(self, address)


def _guarded_connect_ex(self, address):
    if self.family in (socket.AF_INET, socket.AF_INET6):
        raise NetworkBlocked(f"Network access is blocked in tests (tried to connect to {_target(address)})")
    return _real_connect_ex(self, address)


def _guarded_getaddrinfo(host, *args, **kwargs):
    if host is not None and host not in _LOCAL_NAMES:
        raise NetworkBlocked(f"Network access is blocked in tests (tried to resolve {host})")
    return _real_getaddrinfo(host, *args, **kwargs)


_real_connect = socket.socket.connect
_real_connect_ex = socket.socket.connect_ex
socket.socket.connect = _guarded_connect
socket.socket.connect_ex = _guarded_connect_ex
socket.getaddrinfo = _guarded_getaddrinfo

# ---- app imports (after the environment is set) ---------------------------------------------
import ml_client  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config as AlembicConfig  # noqa: E402
from app.db import Base  # noqa: E402
from app.security import invite_limiter, login_limiter, sms_limiter  # noqa: E402
from client_crypto import ClientIdentity, new_journal_key, seal  # noqa: E402

FAST_KDF = {"opslimit": 1, "memlimit": 8192}  # libsodium minimums: keeps most tests fast

_engine = create_engine(TEST_DB_URL, hide_parameters=True)


def _reset_schema():
    with _engine.begin() as conn:
        conn.execute(text("DROP SCHEMA IF EXISTS public CASCADE"))
        conn.execute(text("CREATE SCHEMA public"))


@pytest.fixture(scope="session", autouse=True)
def database():
    _reset_schema()
    cfg = AlembicConfig(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    cfg.set_main_option("sqlalchemy.url", TEST_DB_URL)
    cfg.attributes["skip_logging_config"] = True
    command.upgrade(cfg, "head")
    yield _engine
    _reset_schema()
    _engine.dispose()


@pytest.fixture(autouse=True)
def clean_state():
    yield
    names = ", ".join(t.name for t in Base.metadata.sorted_tables)
    with _engine.begin() as conn:
        # Fail clearly (instead of hanging) if a test left a session open that holds a lock.
        conn.execute(text("SET LOCAL lock_timeout = '15s'"))
        conn.execute(text(f"TRUNCATE {names} CASCADE"))
    for limiter in (login_limiter, invite_limiter, sms_limiter):
        limiter.reset()
    from app.main import configure_ml_client
    configure_ml_client()  # back to mock mode with the test seed
    ml_client.reset_mocks()


@pytest.fixture
def engine():
    return _engine


@pytest.fixture(scope="session")
def app():
    from app.main import app as fastapi_app
    return fastapi_app


@pytest.fixture
def client(app):
    from fastapi.testclient import TestClient
    with TestClient(app) as c:
        yield c


# ---- helpers: act like the real apps --------------------------------------------------------

class ApiUser:
    """A signed-up user plus the client-side keys a real app would hold."""

    def __init__(self, client, identity: ClientIdentity, role: str, display_name: str, payload: dict):
        self.client = client
        self.identity = identity
        self.role = role
        self.display_name = display_name
        self.token = payload["access_token"]
        self.user = payload["user"]
        self.id = payload["user"]["id"]
        self.journal_keys: dict[int, bytes] = {}

    @property
    def headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}

    def get(self, url, **kw):
        return self.client.get(url, headers={**self.headers, **kw.pop("headers", {})}, **kw)

    def post(self, url, **kw):
        return self.client.post(url, headers={**self.headers, **kw.pop("headers", {})}, **kw)

    def put(self, url, **kw):
        return self.client.put(url, headers={**self.headers, **kw.pop("headers", {})}, **kw)

    def patch(self, url, **kw):
        return self.client.patch(url, headers={**self.headers, **kw.pop("headers", {})}, **kw)

    def delete(self, url, **kw):
        return self.client.delete(url, headers={**self.headers, **kw.pop("headers", {})}, **kw)

    # patient helpers
    def setup_journal_key(self) -> bytes:
        jk = new_journal_key()
        r = self.post("/api/v1/keys/journal", json={
            "key_version": 1, "grants": [{"recipient_user_id": self.id, "sealed_key": seal(jk, self.identity.public_key)}],
        })
        assert r.status_code == 201, r.text
        self.journal_keys[1] = jk
        return jk


def register(client, role: str, *, email: str | None = None, password: str = "correct horse battery staple",
             display_name: str | None = None, real_kdf: bool = False) -> ApiUser:
    email = email or f"{role}-{uuid.uuid4().hex[:8]}@vera.example"
    kdf = {} if real_kdf else FAST_KDF
    identity = ClientIdentity.create(email, password, **kdf)
    display_name = display_name or ("Dr. Test" if role == "clinician" else "Test Patient")
    r = client.post("/api/v1/auth/register", json=identity.register_body(role, display_name))
    assert r.status_code == 201, r.text
    return ApiUser(client, identity, role, display_name, r.json())


@pytest.fixture
def make_patient(client):
    def factory(**kw) -> ApiUser:
        return register(client, "patient", **kw)
    return factory


@pytest.fixture
def make_clinician(client):
    def factory(**kw) -> ApiUser:
        return register(client, "clinician", **kw)
    return factory


@pytest.fixture
def patient(make_patient) -> ApiUser:
    return make_patient()


@pytest.fixture
def clinician(make_clinician) -> ApiUser:
    return make_clinician()


def link(patient: ApiUser, clinician: ApiUser) -> str:
    """Invite -> request -> approve with sealed grants (as the real apps do). Returns the request id."""
    code = patient.post("/api/v1/sharing/invites").json()["code"]
    req = clinician.post("/api/v1/clinician/access-requests", json={"code": code})
    assert req.status_code == 201, req.text
    pending = patient.get("/api/v1/sharing/requests").json()
    request_id = next(p["id"] for p in pending if p["clinician"]["user_id"] == clinician.id)
    pk = next(p["clinician"]["public_key"] for p in pending if p["id"] == request_id)
    grants = [{"key_version": v, "sealed_key": seal(jk, pk)} for v, jk in sorted(patient.journal_keys.items())]
    r = patient.post(f"/api/v1/sharing/requests/{request_id}/approve", json={"grants": grants})
    assert r.status_code == 200, r.text
    return request_id


@pytest.fixture
def linked(make_patient, make_clinician):
    """A patient with journal key v1 and an approved clinician."""
    p = make_patient()
    p.setup_journal_key()
    c = make_clinician()
    link(p, c)
    return p, c


def count_rows(engine) -> dict[str, int]:
    with engine.connect() as conn:
        return {t.name: conn.execute(text(f"SELECT count(*) FROM {t.name}")).scalar_one() for t in Base.metadata.sorted_tables}


WAV_HEADER = b"RIFF\x24\x00\x00\x00WAVEfmt "


def fake_wav(n_bytes: int = 4000) -> bytes:
    """In-memory bytes that look like a WAV (never written to disk)."""
    return WAV_HEADER + bytes(max(0, n_bytes - len(WAV_HEADER)))


def fake_jpeg(n_bytes: int = 2000) -> bytes:
    return b"\xff\xd8\xff\xe0" + bytes(max(0, n_bytes - 4))
