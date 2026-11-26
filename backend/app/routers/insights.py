"""The patient's own insights, plus the list of demo mock scenarios."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query, Response

import ml_client
from app.deps import DB, CurrentUser, Patient
from app.mlcalls import call_ml, mark_ml_mode, ml_mode, pick_scenario
from app.schemas import Insights, InsightsDisabled
from app.services.insights import insights_for
from app.timeutil import get_zone

router = APIRouter(tags=["insights"])


@router.get("/insights", response_model=Insights | InsightsDisabled,
            summary="Your insights, or {disabled: true} when analysis is turned off (the ML service isn't called)")
def my_insights(
    response: Response,
    patient: Patient,
    db: DB,
    mock_scenario: Annotated[str | None, Query()] = None,
    tz: Annotated[str | None, Query()] = None,
):
    result = call_ml(insights_for, db, patient, get_zone(tz), pick_scenario(mock_scenario))
    mark_ml_mode(response)
    return result


@router.get("/ml/scenarios", tags=["ml (demo)"], summary="Mock scenario names a demo can force (extension)")
def scenarios(user: CurrentUser) -> dict:
    return {
        "ml_mode": ml_mode(),
        "low_confidence_threshold": ml_client.LOW_CONFIDENCE,
        "risk_demo_phrase": ml_client.DEMO_RISK_PHRASE,
        "how_to_force": "Send mock_scenario as a multipart form field, a query parameter, or an X-Mock-Scenario header "
                        "(for /reflections/extract it can also be a JSON field). Only honored when USE_MOCK_ML=true "
                        "and ALLOW_MOCK_SCENARIO=true; in live mode it is forwarded to the ML service as a header.",
        "scenarios": ml_client.list_scenarios(),
    }
