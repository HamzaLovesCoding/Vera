from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import settings
from .db import Base, engine
from .routers import access, auth, checkins, clinician, coping, e2e, health, journal, safety, voice

logging.basicConfig(level=logging.INFO)

# Check-in uploads are ~15 s of audio plus one photo, base64 encoded.
MAX_BODY_BYTES = 16 * 1024 * 1024


def create_app() -> FastAPI:
    settings.validate()
    # Prototype: tables are created on startup. A production build would use
    # migrations (Alembic). See docs/DECISIONS.md.
    Base.metadata.create_all(engine)

    app = FastAPI(title="Vera API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-Mock-Scenario", "X-Mock-Vision"],
    )

    @app.middleware("http")
    async def guards(request: Request, call_next):  # type: ignore[no-untyped-def]
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > MAX_BODY_BYTES:
            return JSONResponse({"detail": "Upload too large"}, status_code=413)
        if settings.require_https:
            proto = request.headers.get("x-forwarded-proto", request.url.scheme)
            if proto != "https":
                return JSONResponse({"detail": "HTTPS required"}, status_code=400)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        if settings.require_https:
            response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
        return response

    @app.get("/health-check")
    def health_check() -> dict:
        return {"ok": True, "mock_ml": settings.use_mock_ml, "twilio": settings.twilio_configured}

    for r in (auth, e2e, checkins, journal, access, clinician, safety, health, coping, voice):
        app.include_router(r.router)
    return app


app = create_app()
