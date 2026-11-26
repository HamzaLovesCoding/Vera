"""App settings, read from environment variables (and backend/.env if it exists).

Every variable is listed with an explanation in backend/.env.example.
"""

from __future__ import annotations

import base64
import binascii
import os
from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
ENV_FILE = BACKEND_DIR / ".env"


class ConfigError(RuntimeError):
    """Raised at startup when a required setting is missing or malformed."""


def normalize_database_url(url: str) -> str:
    """Make sure SQLAlchemy uses psycopg 3 ("postgresql+psycopg://")."""
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore")

    # App
    app_env: str = "development"
    default_timezone: str = "America/Los_Angeles"

    # Database
    database_url: str = "postgresql+psycopg://postgres@localhost:5432/vera"
    test_database_url: str = "postgresql+psycopg://postgres@localhost:5432/vera_test"

    # Secrets
    jwt_secret: str = ""
    data_encryption_key: str = ""

    # Auth
    jwt_patient_expires_minutes: int = 7 * 24 * 60
    jwt_clinician_expires_minutes: int = 12 * 60
    login_max_failures_per_email: int = 5
    login_max_failures_per_ip: int = 30
    login_window_seconds: int = 900
    argon2_time_cost: int = 3
    argon2_memory_cost_kib: int = 65536
    argon2_parallelism: int = 4

    # CORS
    cors_origins: str = (
        "http://localhost:3000,http://127.0.0.1:3000,http://localhost:8081,"
        "http://127.0.0.1:8081,http://localhost:19006,http://127.0.0.1:19006"
    )
    cors_origin_regex: str = ""

    # ML
    use_mock_ml: bool = True
    ml_base_url: str = "http://localhost:8001"
    ml_api_key: str = ""
    ml_timeout_seconds: float | None = None
    mock_ml_seed: str = ""
    allow_mock_scenario: bool = True

    # Safety
    safety_dry_run: bool = True
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_from_number: str = ""

    # Uploads
    max_audio_bytes: int = 12_000_000
    max_image_bytes: int = 8_000_000

    @field_validator("ml_timeout_seconds", mode="before")
    @classmethod
    def _blank_timeout_is_none(cls, value):
        if value is None or (isinstance(value, str) and value.strip() == ""):
            return None
        return value

    @field_validator("database_url", "test_database_url")
    @classmethod
    def _psycopg3(cls, value: str) -> str:
        return normalize_database_url(value)

    # ---- derived helpers -------------------------------------------------------------------

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def twilio_configured(self) -> bool:
        return bool(self.twilio_account_sid and self.twilio_auth_token and self.twilio_from_number)

    def require_secrets(self) -> None:
        """Fail early, with instructions, if the secrets are missing or malformed."""
        hint = "Run `python scripts/generate_secrets.py` in the backend folder to create backend/.env."
        if len(self.jwt_secret) < 32:
            raise ConfigError(f"JWT_SECRET is missing or shorter than 32 characters. {hint}")
        self.data_key_bytes()  # validates

    def data_key_bytes(self) -> bytes:
        hint = "Run `python scripts/generate_secrets.py` in the backend folder to create backend/.env."
        if not self.data_encryption_key:
            raise ConfigError(f"DATA_ENCRYPTION_KEY is missing. {hint}")
        try:
            key = base64.b64decode(self.data_encryption_key, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ConfigError(f"DATA_ENCRYPTION_KEY must be standard base64. {hint}") from exc
        if len(key) != 32:
            raise ConfigError(f"DATA_ENCRYPTION_KEY must decode to exactly 32 bytes (AES-256). {hint}")
        return key


@lru_cache
def get_settings() -> Settings:
    # Tests set VERA_DISABLE_DOTENV=1 so a developer's backend/.env can't leak into them.
    if os.environ.get("VERA_DISABLE_DOTENV") == "1":
        return Settings(_env_file=None)
    return Settings()
