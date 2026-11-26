"""Texting the trusted contact through Twilio's REST API (httpx; no Twilio SDK).

Called ONLY when SAFETY_DRY_RUN=false AND TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
TWILIO_FROM_NUMBER are all set. In every other case the route answers "dry_run" or
"not_configured" and this module is never touched (the tests check that).
"""

from __future__ import annotations

import logging

import httpx

from app.config import Settings

log = logging.getLogger("vera.safety")

TWILIO_MESSAGES_URL = "https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"


class SmsError(Exception):
    pass


def build_message(preset: str, lat: float | None, lon: float | None, accuracy_m: float | None) -> str:
    message = preset.strip()
    if lat is not None and lon is not None:
        link = f"https://maps.google.com/?q={lat:.5f},{lon:.5f}"
        message += f"\nMy location: {link}"
        if accuracy_m is not None:
            message += f" (within about {round(accuracy_m)} m)"
    return message


def mask_phone(phone_e164: str) -> str:
    """+12025550134 -> +1••••••0134 (enough to recognise, not enough to copy)."""
    if len(phone_e164) <= 6:
        return "•" * len(phone_e164)
    return phone_e164[:2] + "•" * (len(phone_e164) - 6) + phone_e164[-4:]


def send_sms(to_e164: str, body: str, settings: Settings) -> str:
    url = TWILIO_MESSAGES_URL.format(sid=settings.twilio_account_sid)
    try:
        with httpx.Client(timeout=httpx.Timeout(10.0, connect=5.0)) as client:
            response = client.post(
                url,
                data={"To": to_e164, "From": settings.twilio_from_number, "Body": body},
                auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            )
    except httpx.HTTPError as exc:
        log.warning("Twilio request failed (%s)", type(exc).__name__)  # no numbers or message text in logs
        raise SmsError("network error") from exc
    if response.status_code >= 300:
        log.warning("Twilio answered HTTP %s", response.status_code)
        raise SmsError(f"HTTP {response.status_code}")
    try:
        return str(response.json().get("sid", ""))
    except ValueError:
        return ""
