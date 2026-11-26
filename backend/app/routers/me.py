"""The signed-in account: profile, settings, and "delete all my data"."""

from __future__ import annotations

from fastapi import APIRouter, Response, status

from app.deps import DB, CurrentUser, Patient
from app.presenters import settings_out, user_out
from app.schemas import SettingsOut, SettingsPatch, UserOut
from app.services.deletion import delete_account

router = APIRouter(prefix="/me", tags=["account"])


@router.get("", response_model=UserOut)
def get_me(user: CurrentUser) -> UserOut:
    return user_out(user)


@router.patch("/settings", response_model=SettingsOut)
def patch_settings(body: SettingsPatch, patient: Patient, db: DB) -> SettingsOut:
    settings = patient.settings
    for name, value in body.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(settings, name, value)
    db.commit()
    db.refresh(settings)
    return settings_out(settings)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete the account and every row tied to it (cannot be undone)")
def delete_me(user: CurrentUser, db: DB) -> Response:
    delete_account(db, user)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
