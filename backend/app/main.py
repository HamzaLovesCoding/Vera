"""Vera backend — FastAPI app.

Run (from the backend folder):  uvicorn app.main:app --reload --port 8000
Interactive API docs:           http://localhost:8000/docs   (OpenAPI JSON at /openapi.json)
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.datastructures import MutableHeaders

import ml_client
from app.config import get_settings
from app.db import get_engine
from app.logging_utils import install_log_redaction
from app.routers import auth, checkins, clinician, health, insights, keys, me, reflections, safety, sharing

log = logging.getLogger("vera")

API_PREFIX = "/api/v1"
VERSION = "0.1.0"
MULTIPART_PATHS = {f"{API_PREFIX}/checkins/analyze", f"{API_PREFIX}/reflections/transcribe"}
MAX_JSON_BODY = 2_000_000


class GuardMiddleware:
    """Pure ASGI middleware: refuses oversized bodies early and adds cautious response headers.
    (It never reads or logs bodies.)"""

    def __init__(self, app, max_multipart: int):
        self.app = app
        self.max_multipart = max_multipart

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit = self.max_multipart if scope.get("path") in MULTIPART_PATHS else MAX_JSON_BODY
        for name, value in scope.get("headers", []):
            if name == b"content-length" and value.isdigit() and int(value) > limit:
                response = JSONResponse({"detail": "The request is too large."}, status_code=status.HTTP_413_CONTENT_TOO_LARGE)
                await response(scope, receive, send)
                return

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.setdefault("Cache-Control", "no-store")
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers.setdefault("Referrer-Policy", "no-referrer")
                headers.setdefault("X-Frame-Options", "DENY")
            await send(message)

        await self.app(scope, receive, send_with_headers)


def configure_ml_client() -> None:
    s = get_settings()
    ml_client.configure(ml_client.MLConfig(
        use_mock=s.use_mock_ml,
        base_url=s.ml_base_url,
        api_key=s.ml_api_key,
        timeout_override=s.ml_timeout_seconds,
        mock_seed=s.mock_ml_seed or None,
    ))


@asynccontextmanager
async def lifespan(app: FastAPI):
    install_log_redaction()
    s = get_settings()
    log.info("Vera backend %s starting: ML=%s, SAFETY_DRY_RUN=%s", VERSION,
             "mock" if s.use_mock_ml else f"live ({s.ml_base_url})", s.safety_dry_run)
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    settings.require_secrets()  # clear error + instructions if .env is missing
    configure_ml_client()

    app = FastAPI(
        title="Vera API",
        version=VERSION,
        summary="Backend for Vera, a prototype wearable badge + app. Designed around HIPAA principles; NOT HIPAA-compliant.",
        description=(
            "All routes are under `/api/v1` and use `Authorization: Bearer <token>` from `/auth/login`.\n\n"
            "Errors are always `{\"detail\": \"...\"}` (422 also has `errors`). See docs/API.md and "
            "docs/ARCHITECTURE.md. Raw audio/images are processed in memory and never stored."
        ),
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_origin_regex=settings.cors_origin_regex or None,
        allow_credentials=False,  # bearer tokens, no cookies
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Mock-Scenario"],
        expose_headers=["X-Vera-ML-Mode", "Retry-After"],
    )
    app.add_middleware(GuardMiddleware, max_multipart=settings.max_audio_bytes + settings.max_image_bytes + 64_000)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        # Never echo the submitted values back (they can be secrets or ciphertext).
        errors = []
        for err in exc.errors():
            loc = [str(p) for p in err.get("loc", ()) if p != "body"]
            msg = str(err.get("msg", "invalid value")).removeprefix("Value error, ")
            errors.append({"loc": loc, "msg": msg, "type": err.get("type")})
        if errors:
            where = ".".join(errors[0]["loc"]) or "request"
            detail = f"{where}: {errors[0]['msg']}"
        else:
            detail = "Some fields are missing or invalid."
        return JSONResponse({"detail": detail, "errors": errors}, status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, exc: Exception):
        log.error("Unhandled error on %s %s: %s", request.method, request.url.path, type(exc).__name__)
        return JSONResponse({"detail": "Something went wrong on our side. Please try again."},
                            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR)

    for module in (auth, me, keys, checkins, safety, sharing, clinician, health):
        app.include_router(module.router, prefix=API_PREFIX)
    app.include_router(reflections.router, prefix=API_PREFIX)
    app.include_router(reflections.journal_router, prefix=API_PREFIX)
    app.include_router(insights.router, prefix=API_PREFIX)

    @app.get("/healthz", tags=["health check"], summary="Liveness + database check")
    def healthz():
        s = get_settings()
        try:
            with get_engine().connect() as conn:
                conn.execute(text("SELECT 1"))
            db_ok = True
        except Exception:  # noqa: BLE001 - report, don't crash
            db_ok = False
        body = {
            "status": "ok" if db_ok else "degraded",
            "database": "ok" if db_ok else "unreachable",
            "ml_mode": "mock" if ml_client.get_config().use_mock else "live",
            "safety_dry_run": s.safety_dry_run,
            "version": VERSION,
        }
        return JSONResponse(body, status_code=200 if db_ok else 503)

    return app


app = create_app()
