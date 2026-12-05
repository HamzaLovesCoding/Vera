from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import HealthDaily, InsightsCache, KeyEnvelope, User
from ..schemas import AuthOut, KeyBackup, LoginIn, RegisterIn, SettingsIn, UserOut
from ..security import create_token, current_user, hash_password, verify_password_or_dummy

router = APIRouter(tags=["auth"])


def _keys(user: User) -> KeyBackup:
    return KeyBackup(
        public_key=user.public_key or "",
        wrapped_private_key=user.wrapped_private_key or "",
        wrap_nonce=user.wrap_nonce or "",
        wrap_salt=user.wrap_salt or "",
        wrap_opslimit=user.wrap_opslimit or 1,
        wrap_memlimit=user.wrap_memlimit or 8 * 1024 * 1024,
    )


@router.post("/auth/register", response_model=AuthOut, status_code=201)
def register(body: RegisterIn, db: Session = Depends(get_db)) -> AuthOut:
    if db.query(User).filter_by(email=body.email).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
    if body.role == "patient" and not body.self_envelope:
        raise HTTPException(422, "Patients must send their journal key envelope")
    user = User(
        email=body.email,
        password_hash=hash_password(body.password),
        role=body.role,
        display_name=body.display_name.strip(),
        **body.keys.model_dump(),
    )
    db.add(user)
    db.flush()
    if body.role == "patient":
        user.journal_key_version = 1
        db.add(KeyEnvelope(patient_id=user.id, recipient_id=user.id, key_version=1, sealed_key=body.self_envelope))
    db.commit()
    return AuthOut(token=create_token(user), user=UserOut.model_validate(user), keys=_keys(user))


@router.post("/auth/login", response_model=AuthOut)
def login(body: LoginIn, db: Session = Depends(get_db)) -> AuthOut:
    user = db.query(User).filter_by(email=body.email).first()
    if not verify_password_or_dummy(user, body.password):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Email or password is incorrect")
    assert user is not None
    return AuthOut(token=create_token(user), user=UserOut.model_validate(user), keys=_keys(user))


@router.post("/auth/logout-all", status_code=204)
def logout_all(user: User = Depends(current_user), db: Session = Depends(get_db)) -> Response:
    user.token_version += 1
    db.commit()
    return Response(status_code=204)


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)) -> User:
    return user


@router.patch("/me/settings", response_model=UserOut)
def update_settings(body: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)) -> User:
    if user.role != "patient":
        raise HTTPException(403, "Only patients have these settings")
    if body.analysis_enabled is not None:
        user.analysis_enabled = body.analysis_enabled
        if not body.analysis_enabled:
            # Turning analysis off also removes anything the insights service produced.
            db.query(InsightsCache).filter_by(patient_id=user.id).delete()
    if body.health_sharing_enabled is not None:
        user.health_sharing_enabled = body.health_sharing_enabled
        if not body.health_sharing_enabled:
            # Stopping sharing deletes every synced health day, not just future syncs.
            db.query(HealthDaily).filter_by(patient_id=user.id).delete()
    db.commit()
    return user


@router.delete("/me", status_code=204)
def delete_everything(user: User = Depends(current_user), db: Session = Depends(get_db)) -> Response:
    """Delete the account and every row that belongs to it.

    Every patient-owned table has ON DELETE CASCADE to users.id, so deleting the
    user row removes check-ins, journal entries, health data, key envelopes,
    trusted contact, invites, access grants, audit log and cached insights in one
    transaction. tests/test_delete_all.py checks each table is empty afterwards.
    """
    db.delete(user)
    db.commit()
    return Response(status_code=204)
