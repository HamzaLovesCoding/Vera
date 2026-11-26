"""Calling ml_client from the API: picks the demo scenario and turns ML errors into calm HTTP errors."""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

from fastapi import HTTPException, Response, status
from starlette.concurrency import run_in_threadpool

import ml_client
from app.config import get_settings

log = logging.getLogger("vera.ml")

ML_UNAVAILABLE = "The analysis service isn't available right now. Please try again in a moment."
ML_BAD_RESPONSE = "The analysis service sent back something unexpected. Please try again."


def pick_scenario(*candidates: str | None) -> str | None:
    """First non-empty of (form field, query param, X-Mock-Scenario header), if demos may force one."""
    if not get_settings().allow_mock_scenario:
        return None
    for value in candidates:
        if value is not None and value.strip():
            return value.strip()
    return None


def ml_mode() -> str:
    return "mock" if ml_client.get_config().use_mock else "live"


def mark_ml_mode(response: Response) -> None:
    response.headers["X-Vera-ML-Mode"] = ml_mode()


def call_ml(fn: Callable[..., dict], *args: Any, **kwargs: Any) -> dict:
    try:
        return fn(*args, **kwargs)
    except ml_client.UnknownScenarioError as exc:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Unknown mock_scenario. See GET /api/v1/ml/scenarios for the names. ({exc.message})",
        )
    except ml_client.MLUnavailableError as exc:
        log.warning("ML call failed: %s", exc)  # messages never contain audio, images or text
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, ML_UNAVAILABLE)
    except ml_client.MLBadResponseError as exc:
        log.warning("ML call returned a bad response: %s", exc)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, ML_BAD_RESPONSE)


async def call_ml_async(fn: Callable[..., dict], *args: Any, **kwargs: Any) -> dict:
    """ml_client is synchronous (simple for the ML teammate); run it off the event loop."""
    return await run_in_threadpool(call_ml, fn, *args, **kwargs)
