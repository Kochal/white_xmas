"""The "Snow falling" normal (D-3, D-5): how often at least 2 mm water equivalent of snow fell on
one of 24-26 December, from ERA5-Land snowfall.

ERA5-Land's snowfall (``sf``, m of water equivalent) is accumulated from 00 UTC, so its hourly
value at 00 UTC of 25, 26 and 27 December is the total of 24, 25 and 26 December (UTC days). The
daily-statistics product used for snow depth has no snowfall, so ``whitexmas download
--snowfall`` fetches those three hourly fields per year from ``reanalysis-era5-land``.

A year counts as "snow falling" where one of the three days reaches the amount, the same
>= 2 mm w.e. the forecast uses (``forecast.snowfall_mm_we``). The normal is the share of such
years in the forecast's normal window, written as a probability map layer with definition
``snowfall`` and as a small grid for the place panel (contract v1.8, additive).
"""

from __future__ import annotations

import gzip
import logging
from pathlib import Path

import numpy as np

from .config import Config
from .indicators import min_valid_years
from .paths import DataPaths

log = logging.getLogger(__name__)

GRID_FORMAT = "wx-sfgrid-v1"
NO_DATA = 255


def amount_mm_we(cfg: Config) -> float:
    return float((cfg.raw.get("forecast") or {}).get("snowfall_mm_we", 2.0))


def normal_window(cfg: Config) -> str:
    return str((cfg.raw.get("forecast") or {}).get("normal_window", cfg.change_pair[1]))


def year_file(paths: DataPaths, year: int) -> Path | None:
    hits = sorted(paths.snowfall_raw.glob(f"sf_00utc_{year}_*.nc"))
    return hits[0] if hits else None


def read_year(path: Path) -> np.ndarray:
    """Daily snowfall in mm w.e., float32 (day, lat, lon) on the cube grid (lat 90 → -90,
    lon -180 → 180), NaN at sea."""
    import xarray as xr

    from .ingest import _lat_order, _lon_order

    with xr.open_dataset(path, engine="netcdf4") as ds:
        da = ds["sf"]
        tdim = next(d for d in da.dims if "time" in d)
        da = da.sortby(tdim)
        lat = ds[next(d for d in da.dims if d.startswith("lat"))].values
        lon = ds[next(d for d in da.dims if d.startswith("lon"))].values
        sf = da.values.astype("float32")
    return sf[:, _lat_order(lat)][:, :, _lon_order(lon)] * 1000.0


def snowy(mm: np.ndarray, amount: float) -> np.ndarray:
    """uint8 (lat, lon): 1 where one day reaches ``amount`` mm, 0 where none does,
    NO_DATA where the cell has no data."""
    valid = np.isfinite(mm).all(axis=0)
    hit = (np.nan_to_num(mm, nan=-1.0) >= amount - 1e-6).any(axis=0)
    out = hit.astype("uint8")
    out[~valid] = NO_DATA
    return out


def normal(cfg: Config, paths: DataPaths, window: str) -> tuple[np.ndarray, np.ndarray]:
    """Probability (%, NaN without enough years) and number of valid years per cell."""
    win = cfg.window(window)
    years = list(range(win.start, win.end + 1))
    files = {y: year_file(paths, y) for y in years}
    missing = [y for y, f in files.items() if f is None]
    need = min_valid_years(win.n_years, float(cfg.raw.get("min_valid_fraction", 0.8)))
    if len(years) - len(missing) < need:
        raise FileNotFoundError(
            f"snowfall: {len(missing)} of {len(years)} years missing for {window} in "
            f"{paths.snowfall_raw}; run `whitexmas download --snowfall-only`"
        )
    if missing:
        log.warning("snowfall: %d years missing for %s: %s", len(missing), window, missing)
    amount = amount_mm_we(cfg)
    hits = n = None
    for y in years:
        if files[y] is None:
            continue
        s = snowy(read_year(files[y]), amount)
        if hits is None:
            hits = np.zeros(s.shape, "int16")
            n = np.zeros(s.shape, "int16")
        ok = s != NO_DATA
        hits += (s == 1) & ok
        n += ok
    with np.errstate(invalid="ignore", divide="ignore"):
        p = np.where(n >= need, 100.0 * hits / np.maximum(n, 1), np.nan).astype("float32")
    return p, n


def export_snowfall(
    cfg: Config, paths: DataPaths, web_out: Path, land: np.ndarray
) -> tuple[list[dict], dict]:
    """Writes the normal's PMTiles and panel grid into ``web_out``; returns the manifest layers
    and the manifest's ``snowfall`` block."""
    from .export.tiles import LayerGrid, write_pmtiles

    wid = normal_window(cfg)
    p, _n = normal(cfg, paths, wid)
    p = np.where(land, p, np.nan)
    ny, nx = p.shape
    res = 180.0 / (ny - 1)
    ex = cfg.export
    maxz = int(ex.get("tile_maxzoom", 6))
    lid = f"probability__snowfall__{wid}"
    layer = {
        "id": lid, "kind": "probability", "definition": "snowfall", "window": wid,
        "threshold": cfg.default_threshold["id"], "url": f"tiles/{lid}.pmtiles",
        "colormap": "probability", "minzoom": 0, "maxzoom": maxz,
    }  # fmt: skip
    meta = {k: v for k, v in layer.items() if k != "url"}
    meta["amount_mm_we"] = amount_mm_we(cfg)
    meta["attribution"] = "ERA5-Land (Copernicus C3S)"
    web_out = Path(web_out)
    # snow falling on a glacier is still worth showing, so glaciers are not greyed out here
    write_pmtiles(
        web_out / layer["url"],
        LayerGrid.build(p, "probability"),
        maxzoom=maxz,
        quality=int(ex.get("webp_quality", 50)),
        lossless=bool(ex.get("webp_lossless", True)),
        metadata=meta,
        res=res,
    )
    grid = np.where(np.isfinite(p), np.rint(np.nan_to_num(p)), NO_DATA).astype("uint8")
    url = f"snowfall/normal_{wid}.bin.gz"
    (web_out / "snowfall").mkdir(parents=True, exist_ok=True)
    (web_out / url).write_bytes(gzip.compress(grid.tobytes(), 9, mtime=0))
    block = {
        "rule": "any_day",
        "amount_mm_we": amount_mm_we(cfg),
        "window": wid,
        "layer": lid,
        "grid": {
            "url": url, "format": GRID_FORMAT, "res": res, "nx": nx, "ny": ny,
            "lon0": -180.0, "lat0": 90.0, "nodata": NO_DATA,
        },
    }  # fmt: skip
    log.info("snowfall normal %s: grid %.0f kB", wid, (web_out / url).stat().st_size / 1e3)
    return [layer], block
