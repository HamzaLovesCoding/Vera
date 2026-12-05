from __future__ import annotations

import time
from collections import defaultdict, deque
from typing import Deque, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import TrustedContact, User, utcnow
from ..schemas import AlertIn, AlertOut, SafetyContactsIn
from ..services.sms import SmsFailed, send_sms
from ..security import require_patient

router = APIRouter(prefix="/safety", tags=["safety"])

# Per-process limit so a stuck button can't spam contacts. Five alerts per 10 minutes.
_ALERT_WINDOW_S = 600
_ALERT_MAX = 5
_recent: Dict[str, Deque[float]] = defaultdict(deque)


def _normalise(data: dict) -> dict:
    # Rows saved before multi-contact support held a single {name, phone, message}.
    if "contacts" in data:
        return data
    return {
        "contacts": [{"name": data["name"], "phone": data["phone"]}],
        "message": data["message"],
        "include_location": True,
    }


@router.get("/contacts")
def get_contacts(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> Optional[dict]:
    c = db.get(TrustedContact, user.id)
    return _normalise(c.data) if c else None


@router.put("/contacts")
def put_contacts(body: SafetyContactsIn, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> dict:
    c = db.get(TrustedContact, user.id)
    if c is None:
        c = TrustedContact(patient_id=user.id, data=body.model_dump())
        db.add(c)
    else:
        c.data, c.updated_at = body.model_dump(), utcnow()
    db.commit()
    return c.data


@router.delete("/contacts", status_code=204)
def delete_contacts(user: User = Depends(require_patient), db: Session = Depends(get_db)) -> None:
    db.query(TrustedContact).filter_by(patient_id=user.id).delete()
    db.commit()


def _body(message: str, lat: Optional[float], lng: Optional[float], include_location: bool) -> str:
    when = utcnow().strftime("%H:%M UTC")
    if not include_location:
        return f"{message}\n\nSent from Vera at {when}."
    loc = (
        f"Location: https://maps.google.com/?q={lat:.5f},{lng:.5f}"
        if lat is not None and lng is not None
        else "Location wasn't available."
    )
    return f"{message}\n\n{loc}\nSent from Vera at {when}."


@router.post("/alert", response_model=AlertOut)
def alert(body: AlertIn, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> AlertOut:
    """Optional: text every alert contact through Twilio, so no Send tap is needed.

    The app's default is to send from the phone's own Messages app and never call
    this. It's only used when the patient turns on "Send without opening Messages".
    Location is used for this message only and not stored.
    """
    c = db.get(TrustedContact, user.id)
    if c is None:
        raise HTTPException(404, "No trusted contacts set up")
    data = _normalise(c.data)
    phones: List[str] = [x["phone"] for x in data["contacts"]]

    if not settings.twilio_configured:
        return AlertOut(sent=False, via="none", reason="not_configured", unsent=phones)

    now = time.monotonic()
    q = _recent[user.id]
    while q and now - q[0] > _ALERT_WINDOW_S:
        q.popleft()
    if len(q) >= _ALERT_MAX:
        return AlertOut(sent=False, via="none", reason="rate_limited", unsent=phones)

    msg = _body(data["message"], body.latitude, body.longitude, data.get("include_location", True))
    unsent: List[str] = []
    for phone in phones:
        try:
            send_sms(phone, msg)
        except SmsFailed:
            unsent.append(phone)
    sent_to = len(phones) - len(unsent)
    if sent_to == 0:
        return AlertOut(sent=False, via="none", reason="send_failed", unsent=unsent)
    q.append(now)
    return AlertOut(sent=True, via="twilio", sent_to=sent_to, unsent=unsent)
