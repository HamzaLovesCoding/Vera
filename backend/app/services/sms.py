"""Twilio SMS via its REST API (httpx, so no extra SDK dependency)."""
from __future__ import annotations

import logging

import httpx

from ..config import settings

log = logging.getLogger("vera.sms")


class SmsFailed(Exception):
    pass


def send_sms(to: str, body: str) -> None:
    url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
    try:
        resp = httpx.post(
            url,
            data={"To": to, "From": settings.twilio_from_number, "Body": body},
            auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            timeout=10,
        )
        resp.raise_for_status()
    except httpx.HTTPError as exc:
        # Don't log the number or body.
        log.error("Twilio send failed: %s", type(exc).__name__)
        raise SmsFailed() from exc
