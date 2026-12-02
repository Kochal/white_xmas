"""Pure forecast logic: which run covers which rule, daily snow depth, member counts.

A rule (``christmas_day``, ``all_three_days``, ``any_day``) is covered by an ensemble run when
every 6-hourly instant of every day it needs lies between step 0 and the run's last step.
The daily mean is the mean of those instants (00, 06, 12, 18 UTC by default), an
approximation of ERA5-Land's mean of 24 hourly values.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import numpy as np

from ..definitions import white
from ..ingest import to_cm

MAX_STEP = 360  # ECMWF ENS open data: 15 days
RUN_HOURS = (0, 12)  # runs that reach MAX_STEP (06/18 UTC stop at 144 h)


def rule_days(days: list[date], definition: str) -> list[int]:
    """Indices into ``days`` (Dec 24, 25, 26) that a rule needs."""
    if definition == "christmas_day":
        return [1]
    if definition in ("all_three_days", "any_day"):
        return [0, 1, 2]
    raise ValueError(f"unknown definition {definition!r}")


def _valid(d: date, hour: int) -> datetime:
    return datetime(d.year, d.month, d.day, hour, tzinfo=UTC)


def rule_steps(
    run: datetime,
    days: list[date],
    definition: str,
    instants: tuple[int, ...] = (0, 6, 12, 18),
    max_step: int = MAX_STEP,
) -> list[list[int]] | None:
    """Forecast steps (hours) per needed day, or None when the run does not cover the rule."""
    out = []
    for k in rule_days(days, definition):
        steps = [int((_valid(days[k], h) - run).total_seconds() // 3600) for h in instants]
        if min(steps) < 0 or max(steps) > max_step:
            return None
        out.append(steps)
    return out


def earliest_run(
    days: list[date],
    definition: str,
    instants: tuple[int, ...] = (0, 6, 12, 18),
    max_step: int = MAX_STEP,
) -> datetime:
    """The first 00/12 UTC run whose range covers the rule."""
    last = max(_valid(days[k], max(instants)) for k in rule_days(days, definition))
    t = last - timedelta(hours=max_step)
    t = t.replace(minute=0, second=0, microsecond=0)
    while t.hour not in RUN_HOURS:
        t += timedelta(hours=1)
    return t


def daily_depth_cm(sd: np.ndarray, rsn: np.ndarray) -> np.ndarray:
    """Daily-mean geometric snow depth in whole cm (floored, like the ERA5-Land cube).

    ``sd``: snow depth water equivalent in m, ``rsn``: snow density in kg/m³, both
    ``(instant, ...)``. Depth = sd · 1000 / rsn (the way ERA5-Land derives snow depth).
    """
    return to_cm(instant_depth_m(sd, rsn).mean(axis=0))


def instant_depth_m(sd: np.ndarray, rsn: np.ndarray) -> np.ndarray:
    """Geometric snow depth in m from water equivalent (m) and density (kg/m³)."""
    sd = np.asarray(sd, dtype="float64")
    rsn = np.asarray(rsn, dtype="float64")
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(sd > 0, sd * 1000.0 / rsn, 0.0)


def member_counts(depth_cm: np.ndarray, definition: str, threshold_cm: int) -> np.ndarray:
    """Members that are white under a rule. ``depth_cm``: int16 ``(member, day, ...)``."""
    w = white(depth_cm, definition, threshold_cm)  # (member, ...): 1 / 0 / NaN
    return np.nansum(w, axis=0).astype("int16")


def snowfall_steps(run: datetime, days: list[date], max_step: int = MAX_STEP) -> list[int] | None:
    """Steps at 00 UTC of each day and of the day after the last: the snowfall field is
    accumulated since the run start, so a day's snowfall is the difference across it."""
    bounds = [_valid(d, 0) for d in days] + [_valid(days[-1], 0) + timedelta(days=1)]
    steps = [int((b - run).total_seconds() // 3600) for b in bounds]
    return steps if steps[0] >= 0 and steps[-1] <= max_step else None


def earliest_snowfall_run(days: list[date], max_step: int = MAX_STEP) -> datetime:
    return _valid(days[-1], 0) + timedelta(days=1) - timedelta(hours=max_step)


def snowfall_day(sf_start: np.ndarray, sf_end: np.ndarray, amount_m: float) -> np.ndarray:
    """Where a day's snowfall reaches ``amount_m`` (m w.e.); ``sf_*`` are accumulated since
    the run start, at the day's start and end."""
    return (np.asarray(sf_end) - np.asarray(sf_start)) >= amount_m - 1e-9


def snowfall_counts(sf: np.ndarray, amount_m: float) -> np.ndarray:
    """Members with at least ``amount_m`` (m w.e.) of snowfall on at least one day.
    ``sf``: accumulated snowfall at the day boundaries, ``(boundary, member, ...)``."""
    hit = np.zeros(np.shape(sf)[1:], dtype=bool)
    for a, b in zip(sf[:-1], sf[1:], strict=True):
        hit |= snowfall_day(a, b, amount_m)
    return hit.sum(axis=0).astype("int16")
