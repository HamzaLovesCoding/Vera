from __future__ import annotations

import time
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from typing import Deque, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import TrustedContact, User, utcnow
from ..schemas import AlertIn, AlertOut, SafetyContactsIn
from ..security import require_patient
from ..services.sms import SmsFailed, send_sms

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


@router.get("/auto-send")
def auto_send(user: User = Depends(require_patient)) -> dict:
    """Whether this server has a number to text from, so the app only offers what works."""
    return {"available": settings.can_text, "practice": settings.sms_practice}


def _text(name: str, message: str, body: AlertIn, include_location: bool) -> str:
    # It arrives from a number the contact doesn't know, so it has to say who it's from and where to answer.
    parts = [f"{name} sent you this with Vera:", message]
    if include_location:
        found = body.latitude is not None and body.longitude is not None
        parts.append(
            f"Location: https://maps.google.com/?q={body.latitude:.5f},{body.longitude:.5f}"
            if found
            else "Their location wasn't available."
        )
    at = (utcnow() + timedelta(minutes=body.utc_offset_min)).strftime("%I:%M %p").lstrip("0")
    parts.append(f"Sent at {at}. Replies to this number don't reach {name}, so please call or text them directly.")
    return "\n\n".join(parts)


@router.post("/alert", response_model=AlertOut)
def alert(body: AlertIn, user: User = Depends(require_patient), db: Session = Depends(get_db)) -> AlertOut:
    """Text every trusted contact from Vera's number, for people who turned that on.

    The app calls this after its five-second cancel window. The location is used for this text and not stored.
    """
    c = db.get(TrustedContact, user.id)
    if c is None:
        raise HTTPException(404, "No trusted contacts set up")
    data = _normalise(c.data)
    phones: List[str] = [x["phone"] for x in data["contacts"]]

    if not data.get("auto_send"):
        return AlertOut(unsent=phones, reason="off")
    if not settings.can_text:
        return AlertOut(unsent=phones, reason="not_configured")

    now = time.monotonic()
    recent = _recent[user.id]
    while recent and now - recent[0] > _ALERT_WINDOW_S:
        recent.popleft()
    if len(recent) >= _ALERT_MAX:
        return AlertOut(unsent=phones, reason="rate_limited")
    recent.append(now)

    text = _text(user.display_name, data["message"], body, data.get("include_location", True))

    def deliver(phone: str) -> bool:
        try:
            send_sms(phone, text)
            return True
        except SmsFailed:
            return False

    # All at once: a locked iPhone gives the app only a few seconds to hear back.
    with ThreadPoolExecutor(max_workers=len(phones)) as pool:
        results = list(pool.map(deliver, phones))
    unsent = [p for p, ok in zip(phones, results) if not ok]
    return AlertOut(unsent=unsent, practice=settings.sms_practice, reason="send_failed" if unsent else None)
