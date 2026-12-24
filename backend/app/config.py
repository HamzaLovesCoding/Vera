"""Settings read from environment variables (and backend/.env if present)."""
from __future__ import annotations

import base64
import os
from dataclasses import dataclass, field
from typing import List

from dotenv import load_dotenv

load_dotenv()


def _bool(name: str, default: str = "false") -> bool:
    return os.getenv(name, default).strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class Settings:
    database_url: str = field(
        default_factory=lambda: os.getenv(
            "DATABASE_URL", "postgresql+psycopg://vera:vera@localhost:5432/vera"
        )
    )
    jwt_secret: str = field(default_factory=lambda: os.getenv("JWT_SECRET", ""))
    jwt_ttl_minutes: int = field(default_factory=lambda: int(os.getenv("JWT_TTL_MINUTES", "720")))
    data_encryption_key_b64: str = field(default_factory=lambda: os.getenv("DATA_ENCRYPTION_KEY", ""))
    use_mock_ml: bool = field(default_factory=lambda: _bool("USE_MOCK_ML", "true"))
    ml_base_url: str = field(default_factory=lambda: os.getenv("ML_BASE_URL", "http://localhost:9000"))
    ml_api_key: str = field(default_factory=lambda: os.getenv("ML_API_KEY", ""))
    ml_timeout_seconds: float = field(default_factory=lambda: float(os.getenv("ML_TIMEOUT_SECONDS", "20")))
    twilio_account_sid: str = field(default_factory=lambda: os.getenv("TWILIO_ACCOUNT_SID", ""))
    twilio_auth_token: str = field(default_factory=lambda: os.getenv("TWILIO_AUTH_TOKEN", ""))
    twilio_from_number: str = field(default_factory=lambda: os.getenv("TWILIO_FROM_NUMBER", ""))
    # Pretend to text, for trying the flow before the number is approved. The app says nothing was really sent.
    sms_practice: bool = field(default_factory=lambda: _bool("SMS_PRACTICE"))
    cors_origins: List[str] = field(
        default_factory=lambda: [
            o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()
        ]
    )
    require_https: bool = field(default_factory=lambda: _bool("REQUIRE_HTTPS"))

    @property
    def data_key(self) -> bytes:
        if not self.data_encryption_key_b64 or self.data_encryption_key_b64 == "replace-me":
            raise RuntimeError(
                "DATA_ENCRYPTION_KEY is not set. See backend/.env.example for how to generate one."
            )
        key = base64.b64decode(self.data_encryption_key_b64)
        if len(key) != 32:
            raise RuntimeError("DATA_ENCRYPTION_KEY must decode to exactly 32 bytes (AES-256).")
        return key

    @property
    def can_text(self) -> bool:
        return self.sms_practice or bool(
            self.twilio_account_sid and self.twilio_auth_token and self.twilio_from_number
        )

    def validate(self) -> None:
        if not self.jwt_secret or self.jwt_secret == "replace-me" or len(self.jwt_secret) < 32:
            raise RuntimeError("JWT_SECRET must be set to a random string of 32+ characters.")
        _ = self.data_key


settings = Settings()
