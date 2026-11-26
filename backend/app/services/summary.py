"""The clinician summary: plain counts and averages (no ML involved).

Values are decrypted row by row in Python, because encrypted columns can't be summed in SQL.
"""

from __future__ import annotations

import statistics
from collections import Counter
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CareLink, CheckIn, HealthDay, Reflection, User
from app.schemas import (
    DistressPair,
    DistressSummary,
    EpisodesDay,
    HealthDayOut,
    SummaryOut,
    SummaryPatient,
    ThemeWeek,
    TriggerCount,
)
from app.timeutil import local_date, utcnow, week_start


def _avg(values: list[int]) -> float | None:
    return round(statistics.fmean(values), 2) if values else None


def build_summary(db: Session, patient: User, link: CareLink, *, days: int, zone: ZoneInfo) -> SummaryOut:
    today = utcnow().astimezone(zone).date()
    first_day = today - timedelta(days=days - 1)
    since = datetime.combine(first_day, datetime.min.time(), tzinfo=zone)

    checkins = db.scalars(
        select(CheckIn).where(CheckIn.patient_id == patient.id, CheckIn.started_at >= since).order_by(CheckIn.started_at)
    ).all()
    reflections = db.scalars(
        select(Reflection).where(Reflection.patient_id == patient.id, Reflection.recorded_at >= since)
        .order_by(Reflection.recorded_at)
    ).all()

    # Episodes per day (every day in the window, zeros included, so charts have no gaps).
    per_day = {first_day + timedelta(days=i): [0, 0] for i in range(days)}
    for c in checkins:
        d = local_date(c.started_at, zone)
        if d in per_day:
            per_day[d][0] += 1
    for r in reflections:
        d = local_date(r.recorded_at, zone)
        if d in per_day:
            per_day[d][1] += 1
    episodes = [EpisodesDay(date=d, checkins=v[0], reflections=v[1]) for d, v in sorted(per_day.items())]

    # Distress before vs after check-ins.
    befores = [c.distress_before for c in checkins if c.distress_before is not None]
    afters = [c.distress_after for c in checkins if c.distress_after is not None]
    pairs = [
        DistressPair(date=local_date(c.started_at, zone), before=c.distress_before, after=c.distress_after)
        for c in checkins
        if c.distress_before is not None and c.distress_after is not None
    ]

    # Triggers and themes from reflections.
    triggers: Counter[str] = Counter()
    themes: Counter[tuple] = Counter()
    for r in reflections:
        triggers.update(r.triggers or [])
        themes[(week_start(local_date(r.recorded_at, zone)), r.theme)] += 1

    settings = patient.settings
    health: list[HealthDayOut] = []
    if settings is not None and settings.health_sharing_enabled:
        rows = db.scalars(
            select(HealthDay).where(HealthDay.patient_id == patient.id, HealthDay.day >= first_day, HealthDay.day <= today)
            .order_by(HealthDay.day)
        ).all()
        health = [HealthDayOut(date=h.day, sleep_minutes=h.sleep_minutes, resting_hr=h.resting_hr,
                               hrv_ms=h.hrv_ms, steps=h.steps) for h in rows]

    return SummaryOut(
        patient=SummaryPatient(
            patient_id=patient.id,
            display_name=patient.display_name,
            is_synthetic=patient.is_synthetic,
            linked_since=link.approved_at or link.requested_at,
            analysis_enabled=bool(settings and settings.analysis_enabled),
            health_sharing_enabled=bool(settings and settings.health_sharing_enabled),
        ),
        days=days,
        timezone=zone.key,
        episodes_by_day=episodes,
        distress=DistressSummary(avg_before=_avg(befores), avg_after=_avg(afters), pairs=pairs),
        top_triggers=[TriggerCount(trigger=t, count=n) for t, n in triggers.most_common(10)],
        themes_by_week=[ThemeWeek(week_start=w, theme=t, count=n) for (w, t), n in sorted(themes.items(), key=lambda kv: (kv[0][0], -kv[1], kv[0][1]))],
        health_by_day=health,
    )
