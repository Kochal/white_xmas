"""Forecast build: forecast.json, PMTiles and the member-count grid from an ensemble run."""

import gzip
import json
from datetime import UTC, datetime, timedelta

import numpy as np
import pytest

from whitexmas.forecast.build import build_forecast, read_grid

NY, NX = 73, 144  # a coarse 2.5° grid keeps the test fast; the real one is 0.25°
N_MEMBERS = 50
SNOWY = (10, 20)  # (row, col): 65° N, 130° W; 30 of 50 members have 10 cm, the rest none
THIN = (10, 21)  # 3 cm in every member: white at 1 cm, green at 5 cm
SEA = (40, 0)
ICE = (70, 50)  # ice sheet: the model holds 10 m w.e. of snow there


class FakeSource:
    def __init__(self, run: datetime):
        self.run = run
        self.requested: list[int] = []
        self.runs: set[datetime] = set()

    def latest_run(self, now, last_step=360):
        return self.run

    def fields(self, run, step, params):
        self.runs.add(run)
        self.requested.append(step)
        out = {}
        for m in range(1, N_MEMBERS + 1):
            sd = np.zeros((NY, NX), "float32")
            sd[SNOWY] = 0.04 if m <= 30 else 0.0  # 10 cm at 400 kg/m3
            sd[THIN] = 0.012  # 3 cm
            sd[ICE] = 10.0
            rsn = np.full((NY, NX), 400.0, "float32")
            lsm = np.ones((NY, NX), "float32")
            lsm[SEA] = 0.0
            # snowfall since the run start: 3 mm w.e. on 25 Dec in members 1-20 at SNOWY
            sf = np.zeros((NY, NX), "float32")
            if m <= 20 and run + timedelta(hours=step) >= datetime(2026, 12, 26, tzinfo=UTC):
                sf[SNOWY] = 0.003
            for p, a in (("sd", sd), ("rsn", rsn), ("lsm", lsm), ("sf", sf)):
                if p in params:
                    out[(p, m)] = a
        return out


@pytest.fixture
def fcfg(cfg):
    cfg.raw["forecast"] = {**cfg.raw.get("forecast", {}), "tile_maxzoom": 1, "season": 2026}
    return cfg


def load(out):
    return json.loads((out / "forecast" / "forecast.json").read_text(encoding="utf-8"))


def test_before_christmas_is_in_range_it_writes_a_pending_state_without_numbers(fcfg, tmp_path):
    src = FakeSource(datetime(2026, 12, 2, 0, tzinfo=UTC))
    build_forecast(fcfg, src, tmp_path, now=datetime(2026, 12, 2, 9, tzinfo=UTC))
    f = load(tmp_path)
    assert f["status"] == "pending"
    assert f["layers"] == [] and "grid" not in f
    assert f["available_from"]["christmas_day"] == "2026-12-11"
    assert f["available_from"]["all_three_days"] == "2026-12-12"
    assert f["available_from"]["snowfall"] == "2026-12-12"
    assert f["run"]["time"] == "2026-12-02T00:00:00Z"
    assert f["run"]["reaches"] == "2026-12-17T00:00:00Z"
    assert src.requested == []  # nothing downloaded
    assert not (tmp_path / "forecast" / "tiles").exists()


def test_a_run_covering_all_days_gives_counts_per_rule_and_threshold(fcfg, tmp_path):
    src = FakeSource(datetime(2026, 12, 12, 0, tzinfo=UTC))
    build_forecast(fcfg, src, tmp_path, now=datetime(2026, 12, 12, 9, tzinfo=UTC))
    f = load(tmp_path)
    assert f["status"] == "ok"
    assert f["run"]["members"] == 50
    assert f["normal_window"] == "1996_2025"
    ids = {(ly["definition"], ly["threshold"]) for ly in f["layers"]}
    assert ids == {(d, t) for d in ("christmas_day", "all_three_days", "any_day")
                   for t in ("calibrated", "raw")}  # fmt: skip
    for ly in f["layers"]:
        assert (tmp_path / ly["url"]).stat().st_size > 0
        assert ly["kind"] == "forecast" and ly["colormap"] == "probability"
    grid = read_grid(tmp_path, f)
    assert grid["christmas_day", "calibrated"][SNOWY] == 30
    assert grid["all_three_days", "calibrated"][THIN] == 0
    assert grid["all_three_days", "raw"][THIN] == 50
    assert grid["any_day", "calibrated"][SEA] == 255  # sea: no data
    # 24-26 Dec, 4 instants each, and 27 Dec 00 UTC for the snowfall accumulation
    assert sorted(set(src.requested)) == [*range(288, 355, 6), 360]
    snow = f["snowfall"]
    assert snow["layer"]["url"].endswith("forecast__snowfall.pmtiles")
    assert (tmp_path / snow["layer"]["url"]).stat().st_size > 0
    assert snow["amount_mm_we"] == 2.0
    assert grid["snowfall", None][SNOWY] == 20
    assert grid["snowfall", None][THIN] == 0
    glacier = grid["glacier", None]
    assert glacier[ICE] == 1 and glacier[SNOWY] == 0 and glacier[SEA] == 255
    assert ("glacier", None) not in {(ly["definition"], ly["threshold"]) for ly in f["layers"]}


def test_a_run_covering_only_christmas_day_lists_the_other_rules_as_pending(fcfg, tmp_path):
    src = FakeSource(datetime(2026, 12, 11, 0, tzinfo=UTC))
    build_forecast(fcfg, src, tmp_path, now=datetime(2026, 12, 11, 9, tzinfo=UTC))
    f = load(tmp_path)
    assert f["status"] == "ok"
    assert {ly["definition"] for ly in f["layers"]} == {"christmas_day"}
    assert set(f["available_from"]) == {"all_three_days", "any_day", "snowfall"}
    assert "snowfall" not in f
    assert sorted(set(src.requested)) == [336, 342, 348, 354]


def test_from_christmas_eve_the_forecast_stays_on_the_last_run_before_the_days(fcfg, tmp_path):
    # the newest run is 25 Dec 00 UTC, but the three-day rules need 24 Dec from step 0
    src = FakeSource(datetime(2026, 12, 25, 0, tzinfo=UTC))
    build_forecast(fcfg, src, tmp_path, now=datetime(2026, 12, 25, 9, tzinfo=UTC))
    f = load(tmp_path)
    assert src.runs == {datetime(2026, 12, 24, 0, tzinfo=UTC)}
    assert f["run"]["time"] == "2026-12-24T00:00:00Z"
    assert len(f["layers"]) == 6


def test_grid_file_is_small_and_gzipped(fcfg, tmp_path):
    src = FakeSource(datetime(2026, 12, 12, 0, tzinfo=UTC))
    build_forecast(fcfg, src, tmp_path, now=datetime(2026, 12, 12, 9, tzinfo=UTC))
    f = load(tmp_path)
    raw = gzip.decompress((tmp_path / f["grid"]["url"]).read_bytes())
    assert len(raw) == 8 * NY * NX  # 3 rules x 2 thresholds + snowfall + glacier


def test_glacier_cells_are_greyed_out_in_the_snow_depth_layers(fcfg, tmp_path, monkeypatch):
    from whitexmas.export import tiles

    seen = []
    real = tiles.LayerGrid.build

    def spy(values, cmap, glacier=None, hatch=None):
        seen.append(None if glacier is None else glacier.copy())
        return real(values, cmap, glacier, hatch)

    monkeypatch.setattr(tiles.LayerGrid, "build", staticmethod(spy))
    build_forecast(fcfg, FakeSource(datetime(2026, 12, 12, 0, tzinfo=UTC)), tmp_path,
                   now=datetime(2026, 12, 12, 9, tzinfo=UTC))  # fmt: skip
    f = load(tmp_path)
    n_depth = len(f["layers"])
    depth_masks, snowfall_masks = seen[:n_depth], seen[n_depth:]
    assert all(g is not None and g[ICE] and g.sum() == 1 for g in depth_masks)
    assert snowfall_masks == [None]  # snow falling on a glacier is still worth showing
