"""Safety: the trusted contact and the double-tap text. 988 calls are placed by the phone, never
by the server, and the server does not record 988 use. See docs/SAFETY.md."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status

from app.config import get_settings
from app.deps import DB, Patient
from app.models import TrustedContact
from app.schemas import TextContactIn, TextContactOut, TrustedContactIO
from app.security import sms_limiter
from app.services.sms import SmsError, build_message, mask_phone, send_sms

router = APIRouter(prefix="/safety", tags=["safety"])

NO_CONTACT = "No trusted contact is set up yet."
SMS_LIMIT, SMS_WINDOW = 5, 600


@router.get("/contact", response_model=TrustedContactIO)
def get_contact(patient: Patient, db: DB) -> TrustedContactIO:
    contact = db.get(TrustedContact, patient.id)
    if contact is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, NO_CONTACT)
    return TrustedContactIO(name=contact.name, phone_e164=contact.phone_e164, preset_message=contact.preset_message)


@router.put("/contact", response_model=TrustedContactIO)
def put_contact(body: TrustedContactIO, patient: Patient, db: DB) -> TrustedContactIO:
    contact = db.get(TrustedContact, patient.id)
    if contact is None:
        contact = TrustedContact(user_id=patient.id, name=body.name, phone_e164=body.phone_e164,
                                 preset_message=body.preset_message)
        db.add(contact)
    else:
        contact.name, contact.phone_e164, contact.preset_message = body.name, body.phone_e164, body.preset_message
    db.commit()
    return body


@router.post("/text-contact", response_model=TextContactOut,
             summary="Text the trusted contact (dry run unless SAFETY_DRY_RUN=false and Twilio is configured)")
def text_contact(body: TextContactIn, patient: Patient, db: DB) -> TextContactOut:
    contact = db.get(TrustedContact, patient.id)
    if contact is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, NO_CONTACT)
    message = build_message(contact.preset_message, body.lat, body.lon, body.accuracy_m)
    masked = mask_phone(contact.phone_e164)
    s = get_settings()

    if s.safety_dry_run:
        return TextContactOut(mode="dry_run", message_preview=message, to_masked=masked)
    if not s.twilio_configured:
        # The app falls back to the phone's own SMS compose sheet.
        return TextContactOut(mode="not_configured", message_preview=message, to_masked=masked)

    key = f"sms:{patient.id}"
    wait = sms_limiter.retry_after(key, SMS_LIMIT, SMS_WINDOW)
    if wait:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS,
                            "Several texts were just sent. Please use your phone's messaging app for now.",
                            headers={"Retry-After": str(wait)})
    sms_limiter.hit(key, SMS_WINDOW)
    try:
        send_sms(contact.phone_e164, message, s)
    except SmsError:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY,
                            "The text couldn't be sent. Please use your phone's messaging app instead.")
    return TextContactOut(mode="sent", message_preview=message, to_masked=masked)
