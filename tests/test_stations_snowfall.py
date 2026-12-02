"""Snowfall station check (D-4): observed fresh snow against ERA5-Land snowfall."""

import gzip
import io
import zipfile

import numpy as np

from whitexmas import stations_snowfall as ss


def ghcn_file(tmp_path, lines):
    p = tmp_path / "X.csv.gz"
    with gzip.open(p, "wt") as f:
        f.write("\n".join(lines) + "\n")
    return p


def test_ghcn_snow_reads_the_three_days_drops_flagged_values_and_counts_trace_as_zero(tmp_path):
    p = ghcn_file(tmp_path, [
        "USW1,20001224,SNOW,25,,,7,",
        "USW1,20001225,SNOW,0,T,,7,",      # trace: snow fell but too little to measure
        "USW1,20001226,SNOW,51,,,7,",
        "USW1,20011224,SNOW,13,,X,7,",     # quality flag: dropped
        "USW1,20011225,SNOW,0,,,7,",
        "USW1,20011226,SNOW,0,,,7,",
        "USW1,20001225,SNWD,100,,,7,",     # other elements ignored
        "USW1,20001201,SNOW,0,,,7,",
    ])  # fmt: skip
    obs = ss.read_ghcn_snow(p)
    assert obs[2000] == [25, 0, 51, None]
    assert obs[2001] == [None, 0, 0, None]


def test_dwd_new_snow_in_cm_becomes_mm_and_minus_999_is_missing(tmp_path):
    text = (
        "STATIONS_ID;MESS_DATUM;QN_6;  RS; RSF;SH_TAG;NSH_TAG;eor\n"
        "       3379;20101224;    9;   6.3;   4;   0;   2;eor\n"
        "       3379;20101225;    9;   1.5;   4;   5;   0;eor\n"
        "       3379;20101226;    9;   0.0;   4;   7;-999;eor\n"
        "       3379;20101227;    9;   0.0;   4;   5;   9;eor\n"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("produkt_nieder_tag_19540601_20251231_03379.txt", text)
    p = tmp_path / "d.zip"
    p.write_bytes(buf.getvalue())
    assert ss.read_dwd_nsh(p) == {2010: [20, 0, None, 90]}


def test_observed_needs_all_three_readings():
    obs = {2000: [0, 12, None, 0], 2001: [0, 12, 0, 0], 2002: [0, 9, 0, 0], 2003: [None] * 4}
    assert ss.observed(obs, 10, offset=0) == {2001: True, 2002: False}


def test_readings_are_shifted_by_a_day_by_default():
    # a morning reading dated 25 Dec covers snow that fell on 24 Dec, so the model's 24-26 Dec
    # are compared with the readings of 25-27 Dec
    obs = {2000: [12, 0, 0, 0], 2001: [None, 0, 0, 15], 2002: [0, 0, 0, None]}
    assert ss.observed(obs, 10) == {2000: False, 2001: True}
    assert ss.observed(obs, 10, offset=0) == {2000: True, 2002: False}


def test_rows_compare_observed_years_with_model_amounts():
    obs = {y: [0, 12 if y % 2 else 0, 0, 0] for y in range(1996, 2026)}  # 15 of 30 years
    # model: 2 mm w.e. in the odd years, 0.6 mm in the even ones
    model = {y: np.array([2.0 if y % 2 else 0.6, 0.0, 0.0]) for y in range(1996, 2026)}
    st = ss.SnowStation("US1", "Test", 45.0, -90.0, 300.0, "ghcn")
    row = ss.station_row(st, obs, model, cell_elev=320.0, amounts=[0.5, 1.0, 3.0],
                         obs_mm=10, sc={}, years=(1950, 2025))  # fmt: skip
    assert row["obs_pct"] == 50
    assert row["model_pct"] == {0.5: 100, 1.0: 50, 3.0: 0}
    assert row["agree_pct"][1.0] == 100
    assert row["exclude"] is None and row["years"] == 30


def test_thinning_keeps_the_longest_record_per_box():
    cands = [
        ss.SnowStation("A", "a", 45.1, -90.1, 0, "ghcn", span=20),
        ss.SnowStation("B", "b", 45.9, -90.9, 0, "ghcn", span=29),  # same 2° box, longer
        ss.SnowStation("C", "c", 48.0, -90.0, 0, "ghcn", span=25),
    ]
    assert [s.id for s in ss.thin(cands, 2.0)] == ["B", "C"]


def test_inventory_selection(tmp_path):
    inv = tmp_path / "inv.txt"
    inv.write_text(
        "USC00110001  40.1000  -88.2000 SNOW 1950 2025\n"
        "USC00110002  40.2000  -88.3000 SNOW 2010 2025\n"   # too short in 1996-2025
        "USC00110003  40.3000  -88.4000 SNWD 1950 2025\n"   # not SNOW
        "ASN00000001 -33.0000  151.0000 SNOW 1950 2025\n"   # southern hemisphere
    )  # fmt: skip
    got = ss.ghcn_candidates(inv, window=(1996, 2025), min_span=25)
    assert [s.id for s in got] == ["USC00110001"]
    assert got[0].span == 30
