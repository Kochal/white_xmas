"""Build the Christmas forecast layer (contract v1.7, ``forecast/``) from one ENS run.

Writes into ``web_out/forecast/``:

- ``forecast.json``: status (``ok`` or ``pending``), the run, member count, layers, the
  date each not-yet-covered rule comes into range, and the grid description;
- ``tiles/forecast__<definition>[__<threshold>].pmtiles``: share of members with snow, in %;
- ``grid.bin.gz``: member counts per cell, uint8 ``[band][lat][lon]`` on the 0.25° grid,
  255 = no data (sea), bands in the order of ``grid.bands``; a last band ``glacier`` holds 1 on
  the model's glaciers and ice sheets, 0 elsewhere on land.

Nothing else in the web data changes, so the daily refresh needs neither ERA5-Land nor CDS.
"""

from __future__ import annotations

import gzip
import json
import logging
import shutil
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Protocol

import numpy as np

from ..config import Config
from ..definitions import NODATA
from ..ingest import to_cm
from .core import (
    MAX_STEP,
    earliest_run,
    earliest_snowfall_run,
    instant_depth_m,
    member_counts,
    rule_days,
    rule_steps,
    snowfall_day,
    snowfall_steps,
)

log = logging.getLogger(__name__)

FORMAT = "wx-forecast-v1"
GRID_FORMAT = "wx-fcgrid-v1"
# grid band (not a layer): 1 where the model holds a glacier or ice sheet, 0 elsewhere on land
GLACIER_BAND = "glacier"
NO_DATA = 255
ATTRIBUTION = "Forecast: ECMWF open data (IFS ensemble), CC BY 4.0."
PUBLISH_DELAY_H = 9  # an ENS run's last step is online about 8-9 h after its start


class Source(Protocol):
    def latest_run(self, now: datetime, last_step: int = MAX_STEP) -> datetime: ...
    def fields(
        self, run: datetime, step: int, params: list[str]
    ) -> dict[tuple[str, int], np.ndarray]: ...


def _iso(t: datetime) -> str:
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def settings(cfg: Config, now: datetime) -> dict:
    fc = cfg.raw.get("forecast", {}) or {}
    season = int(fc.get("season") or now.year)
    month = int(cfg.download.get("month", 12))
    if fc.get("days"):  # explicit dates (testing on a run whose range ends before Christmas)
        days = [date.fromisoformat(str(d)) for d in fc["days"]]
    else:
        days = [date(season, month, int(d)) for d in cfg.download.get("days", [24, 25, 26])]
    return {
        "season": season,
        "days": days,
        "instants": tuple(int(h) for h in fc.get("instants_utc", [0, 6, 12, 18])),
        "max_step": int(fc.get("max_step", MAX_STEP)),
        "normal_window": str(fc.get("normal_window", cfg.change_pair[1])),
        "land_fraction": float(fc.get("land_fraction", 0.5)),
        "maxzoom": int(fc.get("tile_maxzoom", 5)),
        "snowfall_mm_we": float(fc.get("snowfall_mm_we", 2.0)),
        "glacier_sd_m_we": float(fc.get("glacier_sd_m_we", 5.0)),
    }


def layer_id(definition: str, threshold: dict) -> str:
    return f"forecast__{definition}{threshold['suffix']}"


def build_forecast(cfg: Config, source: Source, web_out: Path, now: datetime | None = None) -> dict:
    """Write ``web_out/forecast/`` for the newest usable run. Returns forecast.json."""
    from ..export.tiles import LayerGrid, write_pmtiles

    now = now or datetime.now(UTC)
    s = settings(cfg, now)
    days, inst, max_step = s["days"], s["instants"], s["max_step"]
    out = Path(web_out) / "forecast"
    run = source.latest_run(now, max_step)
    # From Christmas Eve 00 UTC on, newer runs no longer cover 24 Dec: keep that run.
    freeze = datetime(days[0].year, days[0].month, days[0].day, tzinfo=UTC)
    run = min(run, freeze)
    defs = cfg.definition_ids
    steps = {d: rule_steps(run, days, d, inst, max_step) for d in defs}
    covered = [d for d in defs if steps[d] is not None]
    sf_steps = snowfall_steps(run, days, max_step)
    pending = {
        d: _published(earliest_run(days, d, inst, max_step)) for d in defs if d not in covered
    }
    if sf_steps is None:
        pending["snowfall"] = _published(earliest_snowfall_run(days, max_step))
    doc: dict = {
        "format": FORMAT,
        "status": "ok" if covered or sf_steps else "pending",
        "season": s["season"],
        "days": [d.isoformat() for d in days],
        "instants_utc": list(inst),
        "built": _iso(datetime.now(UTC)),
        "run": {
            "model": "ECMWF IFS ENS",
            "time": _iso(run),
            "reaches": _iso(run + timedelta(hours=max_step)),
            "resolution_deg": 0.25,
        },
        "normal_window": s["normal_window"],
        "available_from": pending,
        "attribution": ATTRIBUTION,
        "layers": [],
    }
    tiles_dir = out / "tiles"
    if tiles_dir.exists():
        shutil.rmtree(tiles_dir)
    (out / "grid.bin.gz").unlink(missing_ok=True)
    if doc["status"] == "pending":
        _write(out, doc)
        log.info("forecast: run %s does not reach %s yet", _iso(run), days[1])
        return doc

    # Which day (if any) each step's snow depth belongs to, and which steps need snowfall.
    day_of: dict[int, int] = {}
    for d in covered:
        for k, st in zip(rule_days(days, d), steps[d], strict=True):
            day_of.update({x: k for x in st})
    n_inst = {k: sum(1 for v in day_of.values() if v == k) for k in set(day_of.values())}
    sf_set = set(sf_steps or [])
    depth = land = sf_prev = snowy = glacier = None
    acc: dict[int, np.ndarray] = {}  # day -> sum of per-instant depth in m, (member, lat, lon)
    members: list[int] = []
    amount = s["snowfall_mm_we"] / 1000.0
    for step in sorted(set(day_of) | sf_set):
        params = (["sd", "rsn"] if step in day_of else []) + (["sf"] if step in sf_set else [])
        if land is None:
            params.append("lsm")
        f = source.fields(run, step, params)
        members = sorted({m for (p, m) in f if p == params[0]})
        if land is None:
            land = f[("lsm", members[0])] >= s["land_fraction"]
        if step in sf_set:
            sf = np.stack([f[("sf", m)] for m in members]).astype("float32")
            if sf_prev is not None:
                day = snowfall_day(sf_prev, sf, amount)
                snowy = day if snowy is None else snowy | day
            sf_prev = sf
        if step in day_of:
            k = day_of[step]
            if glacier is None:
                # ice sheets and glaciers: the model keeps metres of snow water there (it caps
                # at 10 m), so every run is "white"; grey them out like the ERA5-Land layers do
                sd_med = np.median(np.stack([f[("sd", m)] for m in members]), axis=0)
                glacier = sd_med >= s["glacier_sd_m_we"]
            inst_m = np.stack(
                [instant_depth_m(f[("sd", m)], f[("rsn", m)]).astype("float32") for m in members]
            )
            acc[k] = inst_m if k not in acc else acc[k] + inst_m
            n_inst[k] -= 1
            if n_inst[k] == 0:  # the day is complete: floor its mean to whole cm
                day_cm = to_cm(acc.pop(k) / sum(1 for v in day_of.values() if v == k))
                if depth is None:
                    depth = np.full((len(members), len(days), *day_cm.shape[1:]), NODATA, "int16")
                depth[:, k] = day_cm
        del f

    n = len(members)
    ny, nx = land.shape
    res = 180.0 / (ny - 1)
    bands: list[dict] = []
    counts: list[np.ndarray] = []

    def add(c: np.ndarray, lid: str, d: str, tid: str | None, ice: np.ndarray | None) -> dict:
        c = c.astype("uint8")
        c[~land] = NO_DATA
        counts.append(c)
        bands.append({"definition": d, "threshold": tid})
        meta = {
            "id": lid, "kind": "forecast", "definition": d, "threshold": tid,
            "run": doc["run"]["time"], "members": n, "attribution": ATTRIBUTION,
        }  # fmt: skip
        write_pmtiles(
            tiles_dir / f"{lid}.pmtiles",
            LayerGrid.build(np.where(land, 100.0 * c / n, np.nan), "probability", ice),
            maxzoom=s["maxzoom"],
            metadata=meta,
            quality=int(cfg.export.get("webp_quality", 50)),
            lossless=bool(cfg.export.get("webp_lossless", True)),
            res=res,
        )
        return {
            "id": lid, "kind": "forecast", "definition": d, "threshold": tid,
            "url": f"forecast/tiles/{lid}.pmtiles", "colormap": "probability",
            "minzoom": 0, "maxzoom": s["maxzoom"],
        }  # fmt: skip

    for d in covered:
        for t in cfg.thresholds:
            c = member_counts(depth, d, t["cm"])
            doc["layers"].append(add(c, layer_id(d, t), d, t["id"], glacier & land))
    if snowy is not None:
        doc["snowfall"] = {
            "rule": "any_day",
            "amount_mm_we": s["snowfall_mm_we"],
            "layer": add(snowy.sum(axis=0), "forecast__snowfall", "snowfall", None, None),
        }
    if glacier is not None and covered:
        # the model's glaciers, so the place panel can say so instead of "50 of 50 runs"
        g = glacier.astype("uint8")
        g[~land] = NO_DATA
        counts.append(g)
        bands.append({"definition": GLACIER_BAND, "threshold": None})
    (out / "grid.bin.gz").write_bytes(gzip.compress(np.stack(counts).tobytes(), 9, mtime=0))
    doc["run"]["members"] = n
    doc["glacier_sd_m_we"] = s["glacier_sd_m_we"]
    doc["grid"] = {
        "url": "forecast/grid.bin.gz", "format": GRID_FORMAT, "res": res, "nx": nx, "ny": ny,
        "lon0": -180.0, "lat0": 90.0, "nodata": NO_DATA, "bands": bands,
    }  # fmt: skip
    _write(out, doc)
    log.info("forecast: run %s, %d members, %d layers, grid %.0f kB", _iso(run), n,
             len(doc["layers"]), (out / "grid.bin.gz").stat().st_size / 1e3)  # fmt: skip
    return doc


def _published(run: datetime) -> str:
    """The date a run is online (its last step comes out ~9 h after the run starts)."""
    return (run + timedelta(hours=PUBLISH_DELAY_H)).date().isoformat()


def _write(out: Path, doc: dict) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / "forecast.json").write_text(json.dumps(doc, indent=1), encoding="utf-8")


def read_grid(web_out: Path, doc: dict) -> dict[tuple[str, str], np.ndarray]:
    """``{(definition, threshold): uint8 (ny, nx)}`` from a written forecast."""
    g = doc["grid"]
    raw = np.frombuffer(gzip.decompress((Path(web_out) / g["url"]).read_bytes()), "uint8")
    arr = raw.reshape(len(g["bands"]), g["ny"], g["nx"])
    return {(b["definition"], b["threshold"]): arr[i] for i, b in enumerate(g["bands"])}
