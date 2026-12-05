from __future__ import annotations

from datetime import timedelta
from typing import Callable, Optional

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import AccessGrant, User, utcnow

_hasher = PasswordHasher()  # Argon2id with the library's current recommended parameters
_bearer = HTTPBearer(auto_error=False)
_ALG = "HS256"


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


# A real hash of a random string, so login takes the same time whether or not the email exists.
_DUMMY_HASH = _hasher.hash("vera-timing-equaliser")


def verify_password_or_dummy(user: Optional[User], password: str) -> bool:
    if user is None:
        verify_password(_DUMMY_HASH, password)
        return False
    return verify_password(user.password_hash, password)


def create_token(user: User) -> str:
    now = utcnow()
    payload = {
        "sub": user.id,
        "role": user.role,
        "tv": user.token_version,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.jwt_ttl_minutes)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=_ALG)


def _unauthorized() -> HTTPException:
    return HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in", headers={"WWW-Authenticate": "Bearer"})


def current_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    if creds is None:
        raise _unauthorized()
    try:
        payload = jwt.decode(creds.credentials, settings.jwt_secret, algorithms=[_ALG])
    except jwt.PyJWTError:
        raise _unauthorized()
    user = db.get(User, payload.get("sub"))
    # Deleted accounts and bumped token versions are rejected on every request.
    if user is None or user.token_version != payload.get("tv"):
        raise _unauthorized()
    return user


def require_role(role: str) -> Callable[..., User]:
    def dep(user: User = Depends(current_user)) -> User:
        if user.role != role:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Only {role} accounts can do this")
        return user

    return dep


require_patient = require_role("patient")
require_clinician = require_role("clinician")


def active_grant_or_403(db: Session, clinician: User, patient_id: str) -> AccessGrant:
    """Checked on EVERY clinician request, with no caching, so a revoke takes effect immediately."""
    grant = (
        db.query(AccessGrant)
        .filter_by(patient_id=patient_id, clinician_id=clinician.id, status="active")
        .one_or_none()
    )
    if grant is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You don't have access to this patient's data")
    return grant
