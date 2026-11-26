"""Login secret hashing, bearer tokens, fake KDF salts and the login rate limit."""

from __future__ import annotations

import base64
import threading
import time
import uuid
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from functools import lru_cache

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.config import get_settings
from app.crypto_at_rest import keyed_hash, keyed_hash_bytes

JWT_ALGORITHM = "HS256"
JWT_ISSUER = "vera-backend"

# libsodium crypto_pwhash Argon2id "interactive" limits, used by every client (ARCHITECTURE.md).
KDF_OPSLIMIT = 2  # crypto_pwhash_OPSLIMIT_INTERACTIVE
KDF_MEMLIMIT = 67108864  # crypto_pwhash_MEMLIMIT_INTERACTIVE (64 MiB)
KDF_ALG = "argon2id13"


# ---- emails --------------------------------------------------------------------------------

def normalize_email(email: str) -> str:
    return email.strip().lower()


def email_lookup_hash(email: str) -> str:
    return keyed_hash("vera-email-lookup-v1", normalize_email(email))


def fake_kdf_salt(email: str) -> str:
    """Deterministic salt for unknown emails, so /auth/params can't be used to find accounts."""
    return base64.b64encode(keyed_hash_bytes("vera-fake-kdf-salt-v1", normalize_email(email))[:16]).decode()


# ---- hashing the client's login secret -----------------------------------------------------

@lru_cache
def password_hasher() -> PasswordHasher:
    s = get_settings()
    return PasswordHasher(
        time_cost=s.argon2_time_cost,
        memory_cost=s.argon2_memory_cost_kib,
        parallelism=s.argon2_parallelism,
    )


@lru_cache
def _dummy_hash() -> str:
    # Used to spend the same time on unknown emails as on real ones.
    return password_hasher().hash(base64.b64encode(b"\0" * 32).decode())


def hash_auth_key(auth_key_b64: str) -> str:
    return password_hasher().hash(auth_key_b64)


def verify_auth_key(stored_hash: str | None, auth_key_b64: str) -> bool:
    try:
        return password_hasher().verify(stored_hash or _dummy_hash(), auth_key_b64) and stored_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(stored_hash: str) -> bool:
    try:
        return password_hasher().check_needs_rehash(stored_hash)
    except InvalidHashError:
        return False


# ---- tokens --------------------------------------------------------------------------------

def token_lifetime(role: str) -> timedelta:
    s = get_settings()
    minutes = s.jwt_patient_expires_minutes if role == "patient" else s.jwt_clinician_expires_minutes
    return timedelta(minutes=minutes)


def create_access_token(user_id: uuid.UUID, role: str) -> tuple[str, int]:
    now = datetime.now(UTC)
    lifetime = token_lifetime(role)
    payload = {
        "sub": str(user_id),
        "role": role,
        "typ": "access",
        "iss": JWT_ISSUER,
        "iat": int(now.timestamp()),
        "exp": int((now + lifetime).timestamp()),
        "jti": uuid.uuid4().hex,
    }
    token = jwt.encode(payload, get_settings().jwt_secret, algorithm=JWT_ALGORITHM)
    return token, int(lifetime.total_seconds())


class TokenError(Exception):
    pass


def decode_access_token(token: str) -> dict:
    try:
        payload = jwt.decode(
            token,
            get_settings().jwt_secret,
            algorithms=[JWT_ALGORITHM],
            issuer=JWT_ISSUER,
            options={"require": ["exp", "iat", "sub", "iss"]},
        )
    except jwt.PyJWTError as exc:
        raise TokenError("invalid token") from exc
    if payload.get("typ") != "access":
        raise TokenError("invalid token type")
    return payload


# ---- rate limiting (in memory, per process) ------------------------------------------------

class SlidingWindowLimiter:
    """Counts events per key in a sliding time window. Good enough for one-process dev servers;
    production would keep these counters in Redis so every server process shares them."""

    def __init__(self) -> None:
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key: str, window: float, now: float) -> deque[float]:
        q = self._events[key]
        while q and q[0] <= now - window:
            q.popleft()
        return q

    def retry_after(self, key: str, limit: int, window: float) -> int | None:
        """Seconds to wait if `key` already reached `limit` events in the window, else None."""
        now = time.monotonic()
        with self._lock:
            q = self._prune(key, window, now)
            if len(q) >= limit:
                return max(1, int(q[0] + window - now) + 1)
            return None

    def hit(self, key: str, window: float) -> None:
        now = time.monotonic()
        with self._lock:
            self._prune(key, window, now).append(now)

    def clear(self, key: str) -> None:
        with self._lock:
            self._events.pop(key, None)

    def reset(self) -> None:
        with self._lock:
            self._events.clear()


login_limiter = SlidingWindowLimiter()
invite_limiter = SlidingWindowLimiter()
sms_limiter = SlidingWindowLimiter()
