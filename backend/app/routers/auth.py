"""Sign-up and sign-in. The real password never reaches the server (see docs/ARCHITECTURE.md):
the client derives `password_auth_key` from it with Argon2id, and we store argon2id(auth_key)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.deps import DB
from app.models import PatientSettings, User
from app.presenters import user_out
from app.schemas import AuthParams, LoginIn, LoginOut, RegisterIn, TokenOut
from app.security import (
    KDF_MEMLIMIT,
    KDF_OPSLIMIT,
    create_access_token,
    email_lookup_hash,
    fake_kdf_salt,
    hash_auth_key,
    login_limiter,
    needs_rehash,
    normalize_email,
    verify_auth_key,
)

router = APIRouter(prefix="/auth", tags=["auth"])

BAD_LOGIN = "Email or password is incorrect."
TOO_MANY = "Too many sign-in attempts. Please wait a few minutes and try again."


@router.get("/params", response_model=AuthParams, summary="KDF salt + limits for an email (fake but stable for unknown emails)")
def auth_params(db: DB, email: Annotated[str, Query(min_length=3, max_length=320)]) -> AuthParams:
    user = db.scalar(select(User).where(User.email_lookup == email_lookup_hash(email)))
    if user is not None:
        return AuthParams(kdf_salt=user.kdf_salt, opslimit=user.kdf_opslimit, memlimit=user.kdf_memlimit)
    return AuthParams(kdf_salt=fake_kdf_salt(email), opslimit=KDF_OPSLIMIT, memlimit=KDF_MEMLIMIT)


@router.post("/register", response_model=TokenOut, status_code=status.HTTP_201_CREATED)
def register(body: RegisterIn, db: DB) -> TokenOut:
    lookup = email_lookup_hash(body.email)
    if db.scalar(select(User.id).where(User.email_lookup == lookup)) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists. Try signing in.")
    user = User(
        email_lookup=lookup,
        email=normalize_email(body.email),
        display_name=body.display_name,
        role=body.role,
        password_hash=hash_auth_key(body.password_auth_key),
        kdf_salt=body.kdf_salt,
        kdf_opslimit=KDF_OPSLIMIT,
        kdf_memlimit=KDF_MEMLIMIT,
        public_key=body.public_key,
        encrypted_private_key=body.encrypted_private_key,
        is_synthetic=False,
    )
    if body.role == "patient":
        user.settings = PatientSettings(
            analysis_enabled=False, save_context_transcripts=False, earbud_audio=False,
            haptics=True, health_sharing_enabled=False, current_key_version=0,
        )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists. Try signing in.")
    db.refresh(user)
    token, expires_in = create_access_token(user.id, user.role)
    return TokenOut(access_token=token, expires_in=expires_in, user=user_out(user))


@router.post("/login", response_model=LoginOut)
def login(body: LoginIn, request: Request, db: DB) -> LoginOut:
    s = get_settings()
    lookup = email_lookup_hash(body.email)
    ip = request.client.host if request.client else "unknown"
    email_key, ip_key = f"email:{lookup}", f"ip:{ip}"
    wait = (login_limiter.retry_after(email_key, s.login_max_failures_per_email, s.login_window_seconds)
            or login_limiter.retry_after(ip_key, s.login_max_failures_per_ip, s.login_window_seconds))
    if wait:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, TOO_MANY, headers={"Retry-After": str(wait)})

    user = db.scalar(select(User).where(User.email_lookup == lookup))
    # verify_auth_key spends the same time whether or not the account exists.
    if not verify_auth_key(user.password_hash if user else None, body.password_auth_key) or user is None:
        login_limiter.hit(email_key, s.login_window_seconds)
        login_limiter.hit(ip_key, s.login_window_seconds)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, BAD_LOGIN)

    login_limiter.clear(email_key)
    if needs_rehash(user.password_hash):
        user.password_hash = hash_auth_key(body.password_auth_key)
        db.commit()
    token, expires_in = create_access_token(user.id, user.role)
    return LoginOut(
        access_token=token,
        expires_in=expires_in,
        user=user_out(user),
        kdf_salt=user.kdf_salt,
        public_key=user.public_key,
        encrypted_private_key=user.encrypted_private_key,
    )
