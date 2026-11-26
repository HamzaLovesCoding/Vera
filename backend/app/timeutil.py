"""Dates, time zones and ?from=&to= ranges."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, status

from app.config import get_settings


def utcnow() -> datetime:
    return datetime.now(UTC)


def aware(dt: datetime) -> datetime:
    """Treat a timestamp without a timezone as UTC."""
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt


def get_zone(name: str | None) -> ZoneInfo:
    name = name or get_settings().default_timezone
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Unknown time zone '{name}'. Use an IANA name like America/Los_Angeles.")


def local_date(dt: datetime, zone: ZoneInfo) -> date:
    return aware(dt).astimezone(zone).date()


def parse_bound(value: str | None, *, end: bool, zone: ZoneInfo) -> tuple[datetime | None, bool]:
    """Parse a ?from= / ?to= value. Returns (datetime, exclusive).

    * "2026-11-01" (a date) means that whole day in `zone`; for `to` it includes the whole day.
    * "2026-11-01T09:30:00Z" (a date-time) is used exactly; a missing offset means UTC.
    """
    if value is None or value.strip() == "":
        return None, False
    value = value.strip()
    try:
        if len(value) == 10:
            d = date.fromisoformat(value)
            start = datetime.combine(d, time.min, tzinfo=zone)
            return (start + timedelta(days=1), True) if end else (start, False)
        return aware(datetime.fromisoformat(value)), False
    except ValueError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"'{value}' isn't a valid date or date-time. Use ISO 8601, e.g. 2026-11-01 or 2026-11-01T09:30:00Z.",
        )


def apply_range(stmt, column, from_: str | None, to: str | None, zone: ZoneInfo):
    start, _ = parse_bound(from_, end=False, zone=zone)
    stop, exclusive = parse_bound(to, end=True, zone=zone)
    if start is not None:
        stmt = stmt.where(column >= start)
    if stop is not None:
        stmt = stmt.where(column < stop if exclusive else column <= stop)
    return stmt


def week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())  # Monday
