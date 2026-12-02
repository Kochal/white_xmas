"""Snowfall station check (D-4): is ">= A mm water equivalent of ERA5-Land snowfall on one of
24-26 December" a fair stand-in for "fresh snow fell at the station"?

For each station we compare, year by year,

- the **observed** event: new snow of at least ``obs_mm`` (default 10 mm, i.e. 1 cm of fresh
  snow, about 1 mm of water at the usual 10:1 ratio) on at least one of 24, 25 and 26 December,
  counted only in years where all three days are reported;
- the **model** event: ERA5-Land daily snowfall (00-24 UTC, from the accumulation at 00 UTC of
  the next day) of at least A mm w.e. at the station's cell (contract rounding; nearest land cell
  within 2 cells), for each amount A in ``amounts_mm_we``.

Sources, both with redistributable derived results:

- **GHCN-Daily** ``SNOW`` (NOAA NCEI, public domain): daily snowfall in mm of snow. In practice
  only the US and Canada report it. US observers report tenths of an inch (2.5 mm steps), so
  "at least 10 mm" means "at least 0.4 inch"; a trace ("T", too little to measure) counts as 0.
  Co-op observers read in the morning, local time, so their "24 December" is mostly the 24 hours
  before that morning: the any-of-three-days rule absorbs most of that shift.
- **DWD** daily ``NSH_TAG`` (Deutscher Wetterdienst, CC BY 4.0): new snow in cm, -999 missing,
  measured in the morning for the previous 24 hours. ECA&D, the other European source, allows
  non-commercial research use only and no redistribution, so it is not used.

Stations come from the station inventories, not a hand list: GHCN stations north of 25° N with
``SNOW`` spanning at least ``min_span`` years of 1996-2025, and DWD stations with a record over
the whole of 1996-2025; each source thinned to the longest record per ``thin_deg`` box so dense
networks don't dominate. Stations reuse the snow-depth check's exclusions (record coverage,
"always" events, station far above or below its cell) and its calibration statistics; the best
amount is the one with the smallest mean bias.

Run: ``whitexmas stations-snowfall`` (writes ``products/sanity/snowfall_station_check.html``,
``.json`` and ``.csv``; caches station files under ``external/ghcn/`` and ``external/dwd/``).
"""

from __future__ import annotations

import gzip
import html
import io
import json
import logging
import re
import urllib.request
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from .config import Config
from .paths import DataPaths
from .stations import GHCN, USER_AGENT, _exclusion, _get, calibrate

log = logging.getLogger(__name__)

# a station value dated D is the morning reading of the 24 h before it (DWD ~06 UTC, US co-op
# observers mostly 07-08 local time), so new snow that fell on 24 Dec is reported on 25 Dec.
# We read 24-27 Dec and compare the model's 24-26 Dec with the readings of 25-27 Dec
# (``offset`` 1, the default) or, as a check, of 24-26 Dec (``offset`` 0).
DAYS = ("1224", "1225", "1226", "1227")
OFFSETS = (1, 0)
DWD = (
    "https://opendata.dwd.de/climate_environment/CDC/observations_germany/climate/daily/"
    "more_precip/historical/"
)
DWD_STATIONS = "RR_Tageswerte_Beschreibung_Stationen.txt"
DEFAULTS = {
    "obs_mm": 10,
    "amounts_mm_we": [0.5, 1.0, 1.5, 2.0, 3.0, 5.0],
    "window": [1996, 2025],
    "min_span": 25,
    "thin_deg": 2.0,
    "dwd_thin_deg": 1.0,
    "min_years": 15,
    "min_coverage": 0.8,
    "always_white_pct": 95,
    "max_elev_diff_m": 200,
}


@dataclass
class SnowStation:
    id: str
    name: str
    lat: float
    lon: float
    elev: float
    source: str  # "ghcn" | "dwd"
    span: int = 0  # years of record within the selection window
    url: str = ""


def settings(cfg: Config) -> dict:
    sc = {**DEFAULTS, **((cfg.raw.get("stations") or {}).get("snowfall") or {})}
    sc["amounts_mm_we"] = [float(a) for a in sc["amounts_mm_we"]]
    return sc


# --------------------------------------------------------------------------- reading
def read_ghcn_snow(path: Path) -> dict[int, list[int | None]]:
    """{year: [SNOW mm on 24-27 Dec]} with None for missing or quality-flagged days."""
    out: dict[int, list[int | None]] = {}
    with gzip.open(path, "rt") as f:
        for line in f:
            p = line.rstrip("\n").split(",")
            if len(p) < 6 or p[2] != "SNOW" or p[1][4:8] not in DAYS:
                continue
            row = out.setdefault(int(p[1][:4]), [None] * len(DAYS))
            if p[5] == "":  # no quality flag
                row[DAYS.index(p[1][4:8])] = int(p[3])  # a trace ("T") is stored as 0
    return out


def read_dwd_nsh(path: Path) -> dict[int, list[int | None]]:
    """{year: [new snow mm on 24-27 Dec]} from a DWD daily ``more_precip`` zip."""
    out: dict[int, list[int | None]] = {}
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if n.startswith("produkt_"))
        text = io.TextIOWrapper(z.open(name), encoding="latin-1")
        header = [h.strip() for h in next(text).split(";")]
        k_date, k_nsh = header.index("MESS_DATUM"), header.index("NSH_TAG")
        for line in text:
            p = [x.strip() for x in line.split(";")]
            if len(p) <= k_nsh or p[k_date][4:8] not in DAYS:
                continue
            row = out.setdefault(int(p[k_date][:4]), [None] * len(DAYS))
            v = int(float(p[k_nsh]))
            row[DAYS.index(p[k_date][4:8])] = None if v < 0 else 10 * v
    return out


def observed(obs: dict[int, list[int | None]], obs_mm: float, offset: int = 1) -> dict[int, bool]:
    """Years with all three readings reported (24-26 Dec shifted by ``offset`` days): did one
    reach ``obs_mm`` of new snow?"""
    out = {}
    for y, vals in obs.items():
        days = vals[offset : offset + 3]
        if len(days) == 3 and all(v is not None for v in days):
            out[y] = any(v >= obs_mm for v in days)
    return out


# --------------------------------------------------------------------------- selection
def ghcn_candidates(inventory: Path, window=(1996, 2025), min_span=25) -> list[SnowStation]:
    out = []
    for line in open(inventory, encoding="utf-8", errors="replace"):
        p = line.split()
        if len(p) < 6 or p[3] != "SNOW" or float(p[1]) < 25:
            continue
        span = min(int(p[5]), window[1]) - max(int(p[4]), window[0]) + 1
        if span >= min_span:
            out.append(SnowStation(p[0], "", float(p[1]), float(p[2]), float("nan"), "ghcn",
                                   span))  # fmt: skip
    return out


def dwd_candidates(stations_txt: Path, window=(1996, 2025)) -> list[SnowStation]:
    """DWD precipitation stations whose record covers the whole window."""
    out = []
    for line in open(stations_txt, encoding="latin-1"):
        m = re.match(r"\s*(\d{5}) (\d{8}) (\d{8})\s+(-?\d+)\s+([\d.]+)\s+([\d.]+)\s+(.+?)\s{2,}",
                     line)  # fmt: skip
        if not m:
            continue
        start, end = int(m[2][:4]), int(m[3][:4])
        if start <= window[0] and end >= window[1]:
            out.append(SnowStation(m[1], m[7], float(m[5]), float(m[6]), float(m[4]), "dwd",
                                   window[1] - window[0] + 1))  # fmt: skip
    return out


def thin(stations: list[SnowStation], deg: float) -> list[SnowStation]:
    """The longest record (then the lowest id) in each ``deg`` x ``deg`` box."""
    best: dict[tuple[int, int], SnowStation] = {}
    for s in stations:
        k = (int(np.floor(s.lat / deg)), int(np.floor(s.lon / deg)))
        b = best.get(k)
        if b is None or (s.span, b.id) > (b.span, s.id):
            best[k] = s
    return sorted(best.values(), key=lambda s: s.id)


def select(paths: DataPaths, sc: dict) -> list[SnowStation]:
    """Candidate stations of both sources (downloads the inventories once)."""
    ext = paths.external
    window = tuple(sc["window"])
    inv = _get(GHCN + "ghcnd-inventory.txt", ext / "ghcn" / "ghcnd-inventory.txt")
    meta = _get(GHCN + "ghcnd-stations.txt", ext / "ghcn" / "ghcnd-stations.txt")
    ghcn = thin(ghcn_candidates(inv, window, int(sc["min_span"])), float(sc["thin_deg"]))
    want = {s.id: s for s in ghcn}
    for line in open(meta, encoding="utf-8", errors="replace"):
        s = want.get(line[:11])
        if s:
            s.elev, s.name = float(line[31:37]), line[41:71].strip()
    dwd_txt = _get(DWD + DWD_STATIONS, ext / "dwd" / DWD_STATIONS)
    dwd = thin(dwd_candidates(dwd_txt, window), float(sc["dwd_thin_deg"]))
    log.info("snowfall stations: %d GHCN, %d DWD candidates", len(ghcn), len(dwd))
    return ghcn + dwd


def _dwd_listing() -> dict[str, str]:
    """{station id: zip name} from the DWD folder listing (the zip names carry end dates)."""
    req = urllib.request.Request(DWD, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as r:
        page = r.read().decode()
    names = re.findall(r'href="(tageswerte_RR_(\d{5})_\d{8}_\d{8}_hist\.zip)"', page)
    return {sid: name for name, sid in names}


def fetch(stations: list[SnowStation], ext: Path) -> None:
    from concurrent.futures import ThreadPoolExecutor

    dwd = [s for s in stations if s.source == "dwd"]
    if dwd:
        listing = _dwd_listing()
        for s in dwd:
            s.url = DWD + listing[s.id] if s.id in listing else ""

    def one(s: SnowStation) -> None:
        try:
            if s.source == "ghcn":
                _get(f"{GHCN}by_station/{s.id}.csv.gz", ext / "ghcn" / f"{s.id}.csv.gz")
            elif s.url:
                _get(s.url, ext / "dwd" / f"{s.id}.zip")
        except Exception as e:  # noqa: BLE001 - a missing station is skipped, not fatal
            log.warning("%s: download failed: %s", s.id, e)

    with ThreadPoolExecutor(6) as ex:
        list(ex.map(one, stations))


def station_file(s: SnowStation, ext: Path) -> Path:
    return ext / s.source / (f"{s.id}.csv.gz" if s.source == "ghcn" else f"{s.id}.zip")


# --------------------------------------------------------------------------- model
def model_series(
    paths: DataPaths, cells: list[tuple[int, int]], years: list[int]
) -> dict[int, np.ndarray]:
    """{year: (n_cells, 3) daily snowfall mm w.e.} at the given cells, one read per year."""
    from .snowfall import read_year, year_file

    jj = np.array([c[0] for c in cells])
    ii = np.array([c[1] for c in cells])
    out = {}
    for y in years:
        f = year_file(paths, y)
        if f is not None:
            out[y] = read_year(f)[:, jj, ii].T
    return out


def station_row(
    st: SnowStation,
    obs: dict[int, list[int | None]],
    model: dict[int, np.ndarray],
    cell_elev: float,
    amounts: list[float],
    obs_mm: float,
    sc: dict,
    years: tuple[int, int],
    offset: int = 1,
) -> dict | None:
    """One station's observed and model frequencies, or None with too few common years."""
    ev = observed(obs, obs_mm, offset)
    yrs = sorted(y for y in ev if years[0] <= y <= years[1] and y in model
                 and np.isfinite(model[y]).all())  # fmt: skip
    if len(yrs) < int(sc.get("min_years", 15)):
        return None
    o = np.array([ev[y] for y in yrs])
    mmax = np.array([float(np.max(model[y])) for y in yrs])
    row = {
        "id": st.id, "name": st.name, "source": st.source, "lat": st.lat, "lon": st.lon,
        "elev_m": st.elev, "cell_elev_m": cell_elev, "years": len(yrs), "first": yrs[0],
        "last": yrs[-1], "coverage": len(yrs) / (yrs[-1] - yrs[0] + 1),
        "obs_pct": 100 * float(o.mean()),
        "model_pct": {a: 100 * float((mmax >= a - 1e-6).mean()) for a in amounts},
        "agree_pct": {a: 100 * float(((mmax >= a - 1e-6) == o).mean()) for a in amounts},
    }  # fmt: skip
    row["exclude"] = _exclusion(row, sc)
    return row


# --------------------------------------------------------------------------- run
def run(cfg: Config, paths: DataPaths, out_dir: Path | None = None) -> dict:
    import zarr

    from .export.places import cell_index, nearest_valid

    sc = settings(cfg)
    stations = select(paths, sc)
    fetch(stations, paths.external)
    cube = zarr.open_group(str(paths.cube), mode="r")
    land = cube["land"][:]
    oro = cube["orography_m"][:] if "orography_m" in cube else None
    picked: list[tuple[SnowStation, dict, tuple[int, int]]] = []
    for s in stations:
        p = station_file(s, paths.external)
        if not p.exists():
            continue
        try:
            obs = read_ghcn_snow(p) if s.source == "ghcn" else read_dwd_nsh(p)
        except (OSError, ValueError, StopIteration, zipfile.BadZipFile) as e:
            log.warning("%s: unreadable (%s)", s.id, e)
            continue
        cell = nearest_valid(land, *cell_index(s.lat, s.lon))
        if cell is not None and observed(obs, sc["obs_mm"]):
            picked.append((s, obs, (int(cell[0]), int(cell[1]))))
    years = list(range(cfg.first_year, cfg.last_year + 1))
    model = model_series(paths, [c for _, _, c in picked], years)
    if not model:
        raise FileNotFoundError("no ERA5-Land snowfall files: run `whitexmas download --snowfall`")
    amounts = sc["amounts_mm_we"]
    white = float(sc["always_white_pct"])

    def rows_for(yrs: tuple[int, int], offsets: dict[str, int]) -> list[dict]:
        rows = []
        for k, (st, obs, cell) in enumerate(picked):
            series = {y: m[k] for y, m in model.items()}
            elev = float(oro[cell]) if oro is not None else float("nan")
            r = station_row(st, obs, series, elev, amounts, sc["obs_mm"], sc, yrs,
                            offsets[st.source])  # fmt: skip
            if r:
                r["cell"] = list(cell)
                r["offset_days"] = offsets[st.source]
                rows.append(r)
        return rows

    def calibration(rows: list[dict]) -> dict:
        return {
            "all": calibrate(rows, amounts, white),
            **{
                src: calibrate([r for r in rows if r["source"] == src], amounts, white)
                for src in ("ghcn", "dwd")
                if sum(1 for r in rows if r["source"] == src and not r["exclude"]) > 2
            },
        }

    def agreement(rows: list[dict], src: str) -> float:
        """Mean share of years where model and station agree, over the amounts and stations."""
        used = [r for r in rows if r["source"] == src and not r["exclude"]]
        if not used:
            return float("nan")
        return float(np.mean([np.mean(list(r["agree_pct"].values())) for r in used]))

    # which reading day goes with the model's UTC day depends on the observing practice
    # (morning readings dated the next day, or calendar days), so per source we keep the
    # offset under which station and model agree in more years
    full = (cfg.first_year, cfg.last_year)
    by_offset = {o: rows_for(full, dict.fromkeys(("ghcn", "dwd"), o)) for o in OFFSETS}
    agree = {src: {o: agreement(by_offset[o], src) for o in OFFSETS} for src in ("ghcn", "dwd")}
    chosen = {src: max(OFFSETS, key=lambda o, src=src: (agree[src][o], o)) for src in agree}

    from .snowfall import normal_window

    normal = tuple(int(y) for y in normal_window(cfg).split("_"))
    variants = [(full, chosen)] + [(full, dict.fromkeys(chosen, o)) for o in OFFSETS]
    variants.append((normal, chosen))
    done = []
    for yrs, offs in variants:
        rows_v = rows_for(yrs, offs)
        done.append({"years": list(yrs), "offset_days": offs, "rows": rows_v,
                     "calibration": calibration(rows_v)})  # fmt: skip
    head = done[0]
    rows = head["rows"]
    result = {
        "built": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "amount_in_use_mm_we": float((cfg.raw.get("forecast") or {}).get("snowfall_mm_we", 2.0)),
        "obs_mm": sc["obs_mm"],
        "years": head["years"],
        "offset_days": head["offset_days"],
        "agreement_by_offset": agree,
        "stations": rows,
        "calibration": head["calibration"],
        "checks": [
            {k: v for k, v in var.items() if k != "rows"} | {"n_rows": len(var["rows"])}
            for var in done[1:]
        ],
    }
    out_dir = out_dir or paths.products / "sanity"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "snowfall_station_check.json").write_text(json.dumps(result, indent=1, default=str))
    _write_csv(out_dir / "snowfall_station_check.csv", rows, amounts)
    (out_dir / "snowfall_station_check.html").write_text(render_html(result, amounts),
                                                          encoding="utf-8")  # fmt: skip
    c = result["calibration"]["all"]
    log.info("snowfall stations: %d rows, %d for calibration; best amount %s mm w.e.",
             len(rows), c["n_calibration"], c["best_cm"])  # fmt: skip
    return result


def _write_csv(path: Path, rows: list[dict], amounts: list[float]) -> None:
    import csv

    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["id", "name", "source", "lat", "lon", "elev_m", "cell_elev_m", "years",
                    "first", "last", "coverage", "obs_pct", "exclude"]
                   + [f"model_ge_{a:g}mm_pct" for a in amounts])  # fmt: skip
        for r in rows:
            w.writerow([r["id"], r["name"], r["source"], r["lat"], r["lon"], r["elev_m"],
                        round(r["cell_elev_m"], 1), r["years"], r["first"], r["last"],
                        round(r["coverage"], 3), round(r["obs_pct"], 1), r["exclude"] or ""]
                       + [round(r["model_pct"][a], 1) for a in amounts])  # fmt: skip


def render_html(res: dict, amounts: list[float]) -> str:
    def table(cal: dict) -> str:
        rows = "".join(
            f"<tr{' class=best' if a == cal['best_cm'] else ''}><td>{a:g}</td>"
            f"<td>{s['bias_pp']:+.1f}</td><td>{s['mae_pp']:.1f}</td><td>{s['r']:.2f}</td>"
            f"<td>{s['agree_pct']:.0f}</td></tr>"
            for a, s in cal["stats"].items()
        )
        loo = ", ".join(f"{a:g} mm: {n}" for a, n in cal["loo_counts"].items())
        return (f"<p>{cal['n_calibration']} stations ({cal['n_excluded']} left out). Best amount: "
                f"<b>{cal['best_cm']:g} mm w.e.</b> Leave-one-out picks: {loo}.</p>"
                "<table><tr><th>ERA5-Land ≥ (mm w.e.)</th><th>mean bias (pp)</th>"
                "<th>mean abs. bias (pp)</th><th>r</th><th>years agreeing (%)</th></tr>"
                f"{rows}</table>")  # fmt: skip

    parts = []
    for k, label in (("all", "All stations"), ("ghcn", "North America (GHCN-Daily SNOW)"),
                     ("dwd", "Germany (DWD NSH_TAG)")):  # fmt: skip
        if k in res["calibration"]:
            parts.append(f"<h2>{label}</h2>{table(res['calibration'][k])}")
    use = res["amount_in_use_mm_we"]
    checks = "".join(
        f"<li>Years {c['years'][0]}–{c['years'][1]}, readings shifted by "
        + ", ".join(f"{k} {v} day(s)" for k, v in c["offset_days"].items())
        + ": "
        + "; ".join(
            f"{k} best {cal['best_cm']:g} mm, bias at {use:g} mm "
            f"{cal['stats'][use]['bias_pp']:+.1f} pp, "
            f"agreement {cal['stats'][use]['agree_pct']:.0f}%"
            for k, cal in c["calibration"].items()
            if use in cal["stats"]
        )
        + "</li>"
        for c in res.get("checks", [])
    )
    if checks:
        parts.append(f"<h2>Checks</h2><ul>{checks}</ul>")
    stations = "".join(
        f"<tr><td>{html.escape(r['name'] or r['id'])}</td><td>{r['source']}</td>"
        f"<td>{r['years']}</td><td>{r['obs_pct']:.0f}</td>"
        + "".join(f"<td>{r['model_pct'][a]:.0f}</td>" for a in amounts)
        + f"<td>{html.escape(r['exclude'] or '')}</td></tr>"
        for r in sorted(res["stations"], key=lambda r: (r["source"], r["name"]))
    )
    head = "".join(f"<th>≥ {a:g} mm</th>" for a in amounts)
    return f"""<!doctype html><meta charset=utf-8><title>Snowfall station check</title>
<style>body{{font:14px system-ui;max-width:60em;margin:2em auto}}table{{border-collapse:collapse}}
td,th{{border:1px solid #ccc;padding:2px 6px;text-align:right}}.best{{background:#e8f4ff}}</style>
<h1>Snow falling: ERA5-Land snowfall against stations</h1>
<p>Built {res["built"]}. Observed: at least {res["obs_mm"]} mm of new snow in one of the
readings matched to 24–26 December (all three reported). Readings are shifted per source by
the number of days under which station and model agree more often:
{", ".join(f"{k} {v}" for k, v in res["offset_days"].items())} (a morning reading dated 25 Dec
covers the 24 hours before it). Model: ERA5-Land daily snowfall (UTC days 24–26 December) at
the station's cell, at least the amount in water equivalent. Years
{res["years"][0]}–{res["years"][1]} where both exist.
The site uses ≥ {res["amount_in_use_mm_we"]:g} mm w.e.</p>
<p>Sources: GHCN-Daily (NOAA NCEI) and Deutscher Wetterdienst (CC BY 4.0). ERA5-Land snowfall is
interpolated ERA5 model output, not an observation; stations measure one point, the model a
9 km cell, and observers read in the morning, local time, so days are shifted by some hours.</p>
{"".join(parts)}
<h2>Stations</h2><table><tr><th>station</th><th>source</th><th>years</th><th>observed %</th>
{head}<th>left out</th></tr>{stations}</table>
"""
