"""Request dependencies: who is calling, and are they allowed to?"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import AuditEntry, CareLink, User
from app.security import TokenError, decode_access_token
from app.timeutil import utcnow

bearer_scheme = HTTPBearer(auto_error=False, description="JWT from /auth/login or /auth/register")

DB = Annotated[Session, Depends(get_db)]

NOT_SIGNED_IN = "Please sign in again."


def get_current_user(
    db: DB,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> User:
    if creds is None or creds.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, NOT_SIGNED_IN, headers={"WWW-Authenticate": "Bearer"})
    try:
        payload = decode_access_token(creds.credentials)
        user_id = uuid.UUID(payload["sub"])
    except (TokenError, ValueError, KeyError):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, NOT_SIGNED_IN, headers={"WWW-Authenticate": "Bearer"})
    # Always re-load from the database: a deleted account's token stops working immediately.
    user = db.get(User, user_id)
    if user is None or user.role != payload.get("role"):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, NOT_SIGNED_IN, headers={"WWW-Authenticate": "Bearer"})
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_patient(user: CurrentUser) -> User:
    if user.role != "patient":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This is only available to patient accounts.")
    return user


def require_clinician(user: CurrentUser) -> User:
    if user.role != "clinician":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This is only available to clinician accounts.")
    return user


Patient = Annotated[User, Depends(require_patient)]
Clinician = Annotated[User, Depends(require_clinician)]

NO_ACCESS = "You don't have access to this patient's data."


def linked_patient(pid: uuid.UUID, clinician: Clinician, db: DB, request: Request) -> User:
    """Re-checks the care link in the database on EVERY clinician request (no caching), so a
    revoke takes effect on the very next request."""
    link = db.scalar(
        select(CareLink).where(
            CareLink.patient_id == pid,
            CareLink.clinician_id == clinician.id,
            CareLink.status == "active",
        )
    )
    if link is None:
        # If this clinician used to have access, record the refused attempt for the patient.
        past = db.scalar(
            select(CareLink.id).where(
                CareLink.patient_id == pid,
                CareLink.clinician_id == clinician.id,
                CareLink.status == "revoked",
            ).limit(1)
        )
        if past is not None:
            db.add(AuditEntry(
                patient_id=pid,
                clinician_id=clinician.id,
                clinician_display_name=clinician.display_name,
                action="access_refused",
                resource=_resource_for(request),
                at=utcnow(),
            ))
            db.commit()
        raise HTTPException(status.HTTP_403_FORBIDDEN, NO_ACCESS)
    patient = db.get(User, pid)
    if patient is None or patient.role != "patient":
        raise HTTPException(status.HTTP_403_FORBIDDEN, NO_ACCESS)
    request.state.care_link = link
    return patient


def _resource_for(request: Request) -> str:
    path = request.url.path.rstrip("/")
    tail = path.rsplit("/", 1)[-1]
    return {
        "summary": "Summary",
        "insights": "Insights",
        "reflections": "Reflections",
        "keys": "Journal keys",
    }.get(tail, "Patient data")


LinkedPatient = Annotated[User, Depends(linked_patient)]


def audit(db: Session, *, patient: User, clinician: User, action: str, resource: str) -> None:
    """Record a clinician read. Committed together with the request's other work."""
    db.add(AuditEntry(
        patient_id=patient.id,
        clinician_id=clinician.id,
        clinician_display_name=clinician.display_name,
        action=action,
        resource=resource,
        at=utcnow(),  # set here (not by the DB) so entries written in one transaction keep their order
    ))
