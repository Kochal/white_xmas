"""'Snow falling' normal (D-3): ERA5-Land snowfall, at least 2 mm w.e. on one of 24-26 Dec."""

import gzip
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import xarray as xr

from whitexmas import snowfall as sfn
from whitexmas.paths import DataPaths

NY, NX = 19, 36  # a 10° grid stands in for the 0.1° one


def write_year(path: Path, year: int, sf_m: np.ndarray) -> None:
    """sf_m: (3, NY, NX) on a lat 90..-90, lon -180.. grid; written like the CDS file:
    longitude 0..360, accumulated values at 00 UTC of 25, 26 and 27 Dec."""
    lon = np.arange(NX) * 10.0  # 0 .. 350
    order = np.argsort(((lon + 180) % 360) - 180)  # file column -> -180-based column
    data = np.empty_like(sf_m)
    data[..., order] = sf_m
    t = pd.to_datetime([f"{year}-12-{d}" for d in (25, 26, 27)])
    path.parent.mkdir(parents=True, exist_ok=True)
    xr.Dataset(
        {"sf": (("valid_time", "latitude", "longitude"), data.astype("f4"))},
        coords={"valid_time": t, "latitude": 90.0 - 10.0 * np.arange(NY), "longitude": lon},
    ).to_netcdf(path)


def test_read_year_gives_daily_totals_in_mm_on_the_cube_grid(tmp_path):
    sf = np.zeros((3, NY, NX), "f4")
    sf[1, 5, 0] = 0.0015  # 1.5 mm w.e. on 25 Dec at lon -180
    sf[:, 0, 0] = np.nan
    write_year(tmp_path / "f.nc", 2000, sf)
    mm = sfn.read_year(tmp_path / "f.nc")
    assert mm.shape == (3, NY, NX)
    assert mm[1, 5, 0] == pytest.approx(1.5)
    assert np.isnan(mm[0, 0, 0])


def test_a_year_is_snowy_when_one_day_reaches_the_amount():
    mm = np.zeros((3, 1, 4), "f4")
    mm[0, 0, 0] = 1.0  # exactly the amount counts (>=, like the snow-depth thresholds)
    mm[:, 0, 1] = 0.9  # three days just short: not snowy
    mm[2, 0, 2] = 5.0
    mm[:, 0, 3] = np.nan
    s = sfn.snowy(mm, 1.0)
    assert s.tolist() == [[1, 0, 1, 255]]


@pytest.fixture
def sfcfg(cfg):
    cfg.raw["export"] = {**cfg.raw.get("export", {}), "tile_maxzoom": 1}
    return cfg


def test_normal_is_the_share_of_years_with_snow_falling(sfcfg, tmp_path):
    paths = DataPaths(tmp_path)
    for y in range(1996, 2026):
        sf = np.zeros((3, NY, NX), "f4")
        if y % 3 == 0:  # 10 of 30 years
            sf[2, 4, 7] = 0.004
        sf[:, 18, :] = np.nan  # Antarctic row stands in for sea
        write_year(paths.snowfall_raw / f"sf_00utc_{y}_dec25-27.nc", y, sf)
    p, n = sfn.normal(sfcfg, paths, "1996_2025")
    assert p[4, 7] == pytest.approx(100 * 10 / 30)
    assert p[4, 8] == 0
    assert np.isnan(p[18, 0]) and n[4, 7] == 30


def test_normal_needs_most_years(sfcfg, tmp_path):
    paths = DataPaths(tmp_path)
    for y in range(1996, 2006):  # 10 of 30 years downloaded
        write_year(paths.snowfall_raw / f"sf_00utc_{y}_dec25-27.nc", y, np.zeros((3, NY, NX)))
    with pytest.raises(FileNotFoundError, match="20 of 30"):
        sfn.normal(sfcfg, paths, "1996_2025")


def test_export_writes_the_layer_and_the_panel_grid(sfcfg, tmp_path):
    paths = DataPaths(tmp_path / "data")
    for y in range(1996, 2026):
        sf = np.zeros((3, NY, NX), "f4")
        sf[0, 4, 7] = 0.003 if y < 2011 else 0.0  # 15 of 30 years
        write_year(paths.snowfall_raw / f"sf_00utc_{y}_dec25-27.nc", y, sf)
    land = np.ones((NY, NX), bool)
    land[0] = False
    web = tmp_path / "web"
    layers, block = sfn.export_snowfall(sfcfg, paths, web, land)
    (ly,) = layers
    assert ly["id"] == "probability__snowfall__1996_2025"
    assert ly["kind"] == "probability" and ly["definition"] == "snowfall"
    assert ly["window"] == "1996_2025" and ly["threshold"] == sfcfg.default_threshold["id"]
    assert (web / ly["url"]).exists()
    assert block["amount_mm_we"] == 2.0 and block["window"] == "1996_2025"
    g = block["grid"]
    assert (g["nx"], g["ny"], g["nodata"]) == (NX, NY, 255)
    arr = np.frombuffer(gzip.decompress((web / g["url"]).read_bytes()), "uint8").reshape(NY, NX)
    assert arr[4, 7] == 50 and arr[4, 8] == 0 and (arr[0] == 255).all()
    json.dumps(block)  # goes into manifest.json
