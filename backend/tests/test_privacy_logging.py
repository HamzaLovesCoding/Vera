"""Nothing sensitive ends up in logs or error messages; the server never does client-side crypto."""

import ast
import logging
import sys
from datetime import UTC, datetime
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_engine
from app.logging_utils import ExceptionValuesFilter, StripQueryStringFilter, install_log_redaction
from client_crypto import encrypt_text
from tests.conftest import fake_wav

BACKEND = Path(__file__).resolve().parent.parent


def test_no_secret_or_private_text_reaches_the_logs(caplog, client, make_patient, monkeypatch):
    caplog.set_level(logging.DEBUG)
    p = make_patient(email="logcheck.synthetic@vera.example")
    jk = p.setup_journal_key()
    reflection = "PRIVATE-REFLECTION-WORDS about my week"
    p.post("/api/v1/reflections/extract", json={"text": reflection})
    p.post("/api/v1/reflections", json={"recorded_at": datetime.now(UTC).isoformat(),
                                        "text_ciphertext": encrypt_text(jk, reflection), "key_version": 1,
                                        "type": "other", "theme": "week"})
    r = p.post("/api/v1/checkins/analyze", files={"audio": ("a.wav", fake_wav(), "audio/wav")},
               data={"mock_scenario": "tv_weather"})
    transcript = r.json()["audio"]["transcript"]
    p.put("/api/v1/safety/contact", json={"name": "Lee (synthetic)", "phone_e164": "+12025550177",
                                          "preset_message": "Please call me"})
    p.post("/api/v1/safety/text-contact", json={"lat": 47.6, "lon": -122.3})
    client.post("/api/v1/auth/login", json={"email": "logcheck.synthetic@vera.example",
                                            "password_auth_key": p.identity.auth_key[:-4] + "AAA="})
    client.get("/api/v1/auth/params", params={"email": "someone.else@vera.example"})
    p.post("/api/v1/reflections/extract", json={"text": "x", "mock_scenario": "ml_unavailable"})  # logs a warning

    s = get_settings()
    # Leave out the TEST client's own request lines (httpx logs the URLs it calls); everything the
    # server logged stays in, including any outgoing httpx calls it made.
    logs = "\n".join(f"{rec.name} {rec.getMessage()} {rec.exc_text or ''}" for rec in caplog.records
                     if not (rec.name == "httpx" and "http://testserver/" in rec.getMessage()))
    assert "vera.ml" in logs  # the capture really saw the server's logs
    for secret in (reflection, "PRIVATE-REFLECTION", transcript, "2025550177", p.identity.auth_key, p.token,
                   s.jwt_secret, s.data_encryption_key, "logcheck.synthetic", "someone.else", "47.6"):
        assert secret not in logs, f"found {secret[:12]!r} in the logs"


def test_access_log_query_strings_are_removed():
    record = logging.LogRecord("uvicorn.access", logging.INFO, __file__, 1, '%s - "%s %s HTTP/%s" %d',
                               ("127.0.0.1:5000", "GET", "/api/v1/auth/params?email=maya.demo%40vera.example", "1.1", 200),
                               None)
    assert StripQueryStringFilter().filter(record) is True
    assert record.getMessage() == '127.0.0.1:5000 - "GET /api/v1/auth/params?[redacted] HTTP/1.1" 200'
    plain = logging.LogRecord("uvicorn.access", logging.INFO, __file__, 1, "%s", ("no query",), None)
    StripQueryStringFilter().filter(plain)
    assert plain.getMessage() == "no query"


def test_crash_logs_keep_the_location_but_not_the_values(caplog):
    install_log_redaction()
    logger = logging.getLogger("uvicorn.error")
    caplog.set_level(logging.ERROR, logger="uvicorn.error")
    try:
        raise ValueError("input_value='SECRET-IN-MESSAGE'")
    except ValueError:
        logger.exception("Exception in ASGI application")
    assert "SECRET-IN-MESSAGE" not in caplog.text
    assert "ValueError: [message removed]" in caplog.text and "test_privacy_logging.py" in caplog.text
    assert any(isinstance(f, ExceptionValuesFilter) for f in logger.filters)


def test_unexpected_errors_get_a_calm_message_without_details(app, patient, monkeypatch):
    import app.routers.me as me_router

    def boom(_user):
        raise RuntimeError("SECRET-DETAIL from deep inside")

    monkeypatch.setattr(me_router, "user_out", boom)
    with TestClient(app, raise_server_exceptions=False) as c:
        r = c.get("/api/v1/me", headers=patient.headers)
    assert r.status_code == 500
    assert r.json() == {"detail": "Something went wrong on our side. Please try again."}


def test_validation_errors_never_echo_what_was_sent(client, patient):
    marker = "ECHOCHECK" + "A" * 40
    checks = [
        client.post("/api/v1/auth/login", json={"email": "a@vera.example", "password_auth_key": marker}),
        patient.post("/api/v1/reflections", json={"recorded_at": "2026-11-20T10:00:00Z", "text_ciphertext": "v1:" + marker,
                                                  "key_version": 1, "type": "other", "theme": "t"}),
        patient.put("/api/v1/safety/contact", json={"name": "x", "phone_e164": marker, "preset_message": "hi"}),
        patient.post("/api/v1/health/daily", json={"days": [{"date": marker}]}),
        patient.patch("/api/v1/me/settings", json={"analysis_enabled": marker}),
    ]
    for r in checks:
        assert r.status_code == 422 and marker not in r.text, r.text
        assert isinstance(r.json()["detail"], str) and isinstance(r.json()["errors"], list)
    # An unknown field's NAME is shown (it helps fix typos); names are not values.
    r = patient.patch("/api/v1/me/settings", json={"analysis_enabld": True})
    assert r.status_code == 422 and r.json()["detail"] == "analysis_enabld: Extra inputs are not permitted"


def test_responses_are_not_cached_and_db_parameters_are_hidden(client, patient):
    r = patient.get("/api/v1/me")
    assert r.headers["Cache-Control"] == "no-store" and r.headers["X-Content-Type-Options"] == "nosniff"
    assert get_engine().hide_parameters is True


def test_server_code_never_imports_client_side_crypto():
    """The server must not be able to decrypt E2E data: it has no libsodium and no client helper."""
    files = list((BACKEND / "app").rglob("*.py")) + [BACKEND / "ml_client.py", BACKEND / "ml_stub_server.py"]
    for path in files:
        tree = ast.parse(path.read_text(), filename=str(path))
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [node.module or ""]
            for name in names:
                root = name.split(".")[0]
                assert root not in {"client_crypto", "nacl", "seed"}, f"{path.name} imports {name}"


def test_app_package_loads_without_nacl():
    """Run in a fresh interpreter where importing nacl fails: the API still builds."""
    import subprocess
    code = (
        "import sys, builtins\n"
        "real = builtins.__import__\n"
        "def guard(name, *a, **k):\n"
        "    if name.split('.')[0] in ('nacl', 'client_crypto'):\n"
        "        raise ImportError('blocked: ' + name)\n"
        "    return real(name, *a, **k)\n"
        "builtins.__import__ = guard\n"
        "import app.main\n"
        "print(len(app.main.app.openapi()['paths']))\n"
    )
    env = {"VERA_DISABLE_DOTENV": "1", "JWT_SECRET": "x" * 40, "DATA_ENCRYPTION_KEY": get_settings().data_encryption_key,
           "DATABASE_URL": get_settings().database_url, "PATH": "/usr/bin:/bin"}
    out = subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=env, capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr[-2000:]
    assert int(out.stdout.strip()) > 30
