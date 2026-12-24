"""Texts trusted contacts through Twilio's REST API (httpx, so no extra SDK dependency). Never logs numbers or text."""
from __future__ import annotations

import logging
import time

import httpx

from ..config import settings

log = logging.getLogger("vera.sms")

_FAILED = {"failed", "undelivered", "canceled"}
_DONE = {"sent", "delivered"}


class SmsFailed(Exception):
    pass


def send_sms(to: str, body: str) -> None:
    """Raises SmsFailed if the text didn't go out. Practice mode does nothing."""
    if settings.sms_practice:
        return
    base = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages"
    auth = (settings.twilio_account_sid, settings.twilio_auth_token)
    try:
        r = httpx.post(
            f"{base}.json", data={"To": to, "From": settings.twilio_from_number, "Body": body}, auth=auth, timeout=6
        )
        r.raise_for_status()
        msg = r.json()
    except (httpx.HTTPError, ValueError) as exc:
        status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else ""
        log.error("Twilio send failed: %s %s", type(exc).__name__, status)
        raise SmsFailed() from exc

    # Twilio accepts a text before a carrier does, and US carriers block numbers that aren't registered. Without
    # this check the app would say "Sent" for a text nobody got. Still undecided after 2 seconds counts as sent.
    for _ in range(2):
        if msg.get("status") in _FAILED:
            log.error("Twilio could not deliver: %s", msg.get("error_code"))
            raise SmsFailed()
        if msg.get("status") in _DONE:
            return
        time.sleep(1)
        try:
            msg = httpx.get(f"{base}/{msg['sid']}.json", auth=auth, timeout=2).json()
        except (httpx.HTTPError, ValueError, KeyError):
            return  # it was accepted; only the check failed
    if msg.get("status") in _FAILED:
        raise SmsFailed()
