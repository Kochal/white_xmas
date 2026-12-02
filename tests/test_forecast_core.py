"""Forecast core: which ensemble run covers which rule, and member counts per cell."""

from datetime import UTC, date, datetime

import numpy as np

from whitexmas.forecast.core import (
    daily_depth_cm,
    earliest_run,
    member_counts,
    rule_steps,
    snowfall_counts,
    snowfall_steps,
)

DAYS = [date(2026, 12, 24), date(2026, 12, 25), date(2026, 12, 26)]
INSTANTS = (0, 6, 12, 18)


def run(d: int, h: int = 0) -> datetime:
    return datetime(2026, 12, d, h, tzinfo=UTC)


def test_christmas_day_needs_the_four_instants_of_25_december():
    # run 11 Dec 00 UTC: 25 Dec 00/06/12/18 UTC are steps 336..354, all within 360 h
    assert rule_steps(run(11), DAYS, "christmas_day", INSTANTS) == [[336, 342, 348, 354]]


def test_a_rule_is_out_of_range_when_any_instant_is_beyond_the_last_step():
    # run 10 Dec 12 UTC reaches 25 Dec 12 UTC only; 25 Dec 18 UTC would be step 366
    assert rule_steps(run(10, 12), DAYS, "christmas_day", INSTANTS) is None
    # run 11 Dec 00 UTC reaches 26 Dec 00 UTC: Christmas Day yes, the three-day rules no
    assert rule_steps(run(11), DAYS, "all_three_days", INSTANTS) is None
    assert rule_steps(run(11), DAYS, "any_day", INSTANTS) is None
    assert rule_steps(run(12), DAYS, "any_day", INSTANTS)[0] == [288, 294, 300, 306]


def test_a_rule_is_out_of_range_once_its_days_are_in_the_past():
    assert rule_steps(run(25), DAYS, "all_three_days", INSTANTS) is None
    assert rule_steps(run(25), DAYS, "christmas_day", INSTANTS) == [[0, 6, 12, 18]]


def test_earliest_run_per_rule():
    assert earliest_run(DAYS, "christmas_day", INSTANTS) == run(11)
    assert earliest_run(DAYS, "all_three_days", INSTANTS) == run(12)


def test_daily_depth_is_geometric_depth_from_water_equivalent_and_density_floored_to_cm():
    # 0.02 m w.e. at 400 kg/m3 = 5 cm; 0.0199 m at 400 = 4.975 cm -> 4 (floored like the cube)
    sd = np.array([[0.02, 0.0199, 0.0]] * 4)  # (instant, cell)
    rsn = np.array([[400.0, 400.0, 100.0]] * 4)
    assert daily_depth_cm(sd, rsn).tolist() == [5, 4, 0]


def test_daily_depth_is_the_mean_over_the_instants():
    sd = np.array([[0.04], [0.04], [0.0], [0.0]])  # 10 cm, 10 cm, 0, 0 at 400 kg/m3
    rsn = np.full((4, 1), 400.0)
    assert daily_depth_cm(sd, rsn).tolist() == [5]


def test_member_counts_per_rule_and_threshold():
    # depth_cm[member, day, cell]: three members, three days, two cells
    depth = np.array(
        [
            [[5, 0], [5, 0], [5, 1]],  # white on all three days in cell 0
            [[0, 0], [6, 1], [0, 1]],  # white on Christmas Day only
            [[0, 1], [0, 1], [0, 1]],  # green at 5 cm, white on all days at 1 cm in cell 1
        ],
        dtype="int16",
    )
    assert member_counts(depth, "christmas_day", 5).tolist() == [2, 0]
    assert member_counts(depth, "all_three_days", 5).tolist() == [1, 0]
    assert member_counts(depth, "any_day", 5).tolist() == [2, 0]
    assert member_counts(depth, "all_three_days", 1).tolist() == [1, 1]


def test_snowfall_needs_the_accumulation_from_24_december_00_to_27_december_00_utc():
    assert snowfall_steps(run(12), DAYS) == [288, 312, 336, 360]
    assert snowfall_steps(run(11, 12), DAYS) is None  # 27 Dec 00 UTC would be step 372
    assert snowfall_steps(run(24), DAYS) == [0, 24, 48, 72]


def test_snowfall_counts_members_with_one_day_reaching_the_amount():
    # sf accumulated since the run start in m w.e., (boundary, member, cell)
    sf = np.array(
        [
            [[0.0, 0.0], [0.0, 0.0]],
            [[0.0005, 0.0], [0.0, 0.0]],  # 24 Dec: 0.5 mm in member 0, cell 0
            [[0.0010, 0.0], [0.0011, 0.0]],  # 25 Dec: 0.5 mm in member 0, 1.1 mm in member 1
            [[0.0016, 0.0], [0.0011, 0.0]],  # 26 Dec: 0.6 mm in member 0
        ]
    )
    # member 0 has 1.6 mm over three days but never 1 mm in one day
    assert snowfall_counts(sf, 0.001).tolist() == [1, 0]
