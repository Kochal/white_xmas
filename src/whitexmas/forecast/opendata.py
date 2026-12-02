"""ECMWF open data (IFS ENS, 0.25°): read single GRIB fields by HTTP range request.

Each forecast step is one GRIB2 file with a JSON-lines ``.index`` that gives every field's
byte offset and length, so a field (one parameter of one member) costs one small request.
The same files are mirrored on AWS and Google Cloud; ``data.ecmwf.int`` limits concurrent
connections and answers 429 under load, so the mirrors are tried first.

Licence: CC BY 4.0 (ECMWF open data).
"""

from __future__ import annotations

import functools
import json
import logging
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import numpy as np

from .core import RUN_HOURS

log = logging.getLogger(__name__)

SOURCES = {
    "aws": "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com",
    "google": "https://storage.googleapis.com/ecmwf-open-data",
    "ecmwf": "https://data.ecmwf.int/forecasts",
}
NY, NX = 721, 1440  # 0.25° global: lat 90 … -90, lon -180 … 179.75

# getter(url, byte_range | None) -> bytes; raises FileNotFoundError for a missing file
Getter = Callable[[str, tuple[int, int] | None], bytes]


def http_get(url: str, byte_range: tuple[int, int] | None = None, retries: int = 5) -> bytes:
    headers = {"User-Agent": "whitexmas-forecast/1"}
    if byte_range:
        headers["Range"] = f"bytes={byte_range[0]}-{byte_range[1]}"
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(
                urllib.request.Request(url, headers=headers), timeout=60
            ) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404, 409):
                raise FileNotFoundError(url) from e
            if attempt == retries:
                raise
        except (urllib.error.URLError, TimeoutError):
            if attempt == retries:
                raise
        time.sleep(min(60, 5 * 2**attempt))
    raise AssertionError("unreachable")


def step_url(base: str, run: datetime, step: int) -> str:
    """URL of one step's GRIB file, without extension."""
    d, h = run.strftime("%Y%m%d"), run.strftime("%H")
    return f"{base}/{d}/{h}z/ifs/0p25/enfo/{d}{h}0000-{step}h-enfo-ef"


def select_fields(index_text: str, params: Iterable[str]) -> list[dict]:
    """Perturbed-member fields of the given parameters, sorted by member then parameter."""
    want = set(params)
    out = []
    for line in index_text.splitlines():
        if not line.strip():
            continue
        e = json.loads(line)
        if e.get("param") in want and e.get("type") in ("pf", "cf") and e.get("levtype") == "sfc":
            out.append(e)
    return sorted(out, key=lambda e: (int(e.get("number", 0)), e["param"]))


def decode(message: bytes) -> np.ndarray:
    """One GRIB message → float32 (721, 1440), north to south, west (-180) to east."""
    import eccodes

    h = eccodes.codes_new_from_message(message)
    try:
        ni, nj = eccodes.codes_get(h, "Ni"), eccodes.codes_get(h, "Nj")
        lat0 = eccodes.codes_get(h, "latitudeOfFirstGridPointInDegrees")
        lon0 = eccodes.codes_get(h, "longitudeOfFirstGridPointInDegrees")
        j_pos = eccodes.codes_get(h, "jScansPositively")
        vals = eccodes.codes_get_values(h).astype("float32").reshape(nj, ni)
    finally:
        eccodes.codes_release(h)
    if (nj, ni) != (NY, NX):
        raise ValueError(f"unexpected grid {nj}x{ni}")
    if j_pos or lat0 != 90.0:
        raise ValueError("unexpected latitude order")
    # lon0 is 180 (= -180) on the open-data grid; roll any other start to -180
    shift = int(round(((lon0 + 180.0) % 360.0) / 0.25))
    return np.roll(vals, shift, axis=1) if shift else vals


class OpenData:
    """ENS fields for one run, from the first source that has it."""

    def __init__(self, sources: Iterable[str] = ("aws", "google", "ecmwf"),
                 getter: Getter = http_get, workers: int = 8,
                 quick_getter: Getter | None = None):  # fmt: skip
        self.bases = [SOURCES.get(s, s) for s in sources]
        self.get = getter
        # while another mirror is left, don't sit through the full backoff on a throttled one
        self.quick_get = quick_getter or (
            functools.partial(http_get, retries=1) if getter is http_get else getter
        )
        self.workers = workers

    def _index(self, run: datetime, step: int) -> tuple[str, str, set[str]]:
        """``(url, index text, mirrors without the file)`` from the first mirror that answers.

        Every mirror gets a quick try first. A mirror that answered 403/404 doesn't have the
        step; when none had it but some failed otherwise (throttled, timed out), the first of
        those gets the full backoff before we give up.
        """
        missing: set[str] = set()
        flaky: list[tuple[str, str]] = []
        err: Exception | None = None
        for base in self.bases:
            url = step_url(base, run, step)
            get = self.get if len(self.bases) == 1 else self.quick_get
            try:
                return url, get(url + ".index", None).decode(), missing
            except FileNotFoundError as e:
                missing.add(base)
                err = e
            except Exception as e:  # noqa: BLE001 - try the next mirror
                log.warning("index %s failed: %s", url, e)
                flaky.append((base, url))
                err = e
        if flaky and len(self.bases) > 1:
            base, url = flaky[0]
            try:
                return url, self.get(url + ".index", None).decode(), missing
            except Exception as e:  # noqa: BLE001 - reported below
                err = e
        raise FileNotFoundError(f"run {run:%Y-%m-%d %H} step {step}: {err}")

    def has_step(self, run: datetime, step: int) -> bool:
        try:
            self._index(run, step)
            return True
        except FileNotFoundError:
            return False

    def latest_run(self, now: datetime, last_step: int = 360, lookback_days: int = 3) -> datetime:
        """Newest 00/12 UTC run whose last step is published."""
        t = now.astimezone(UTC).replace(minute=0, second=0, microsecond=0)
        end = t - timedelta(days=lookback_days)
        while t >= end:
            if t.hour in RUN_HOURS and self.has_step(t, last_step):
                return t
            t -= timedelta(hours=1)
        raise FileNotFoundError(f"no complete ENS run in the {lookback_days} days before {now}")

    def fields(
        self, run: datetime, step: int, params: Iterable[str]
    ) -> dict[tuple[str, int], np.ndarray]:
        """``{(param, member): array}`` for every member of one step."""
        url, text, missing = self._index(run, step)
        entries = select_fields(text, params)
        if not entries:
            raise FileNotFoundError(f"{url}: none of {list(params)} in the index")

        # the mirrors hold identical files, so a range read that keeps failing on one (S3
        # answers 503 "Slow Down" under load) is tried on the others before giving up
        # answers 503 "Slow Down" under load) is tried quickly on the others, leaving out those
        # whose index answered 403/404; the last, patient try goes back to the mirror whose
        # index we read, the one known to have the file
        own = next(b for b in self.bases if url.startswith(b))
        path = url[len(own) :]
        others = [b + path for b in self.bases if b != own and b not in missing]
        chain = [(m, self.quick_get) for m in [url, *others]] if others else []
        chain.append((url, self.get))

        def one(e: dict) -> bytes:
            o, n = int(e["_offset"]), int(e["_length"])
            for k, (m, get) in enumerate(chain):
                try:
                    return get(m + ".grib2", (o, o + n - 1))
                except Exception as err:  # noqa: BLE001 - try the next mirror
                    if k == len(chain) - 1:
                        raise
                    log.warning("%s.grib2 failed (%s); trying the next mirror", m, err)
            raise AssertionError("unreachable")

        # download in threads, decode here: eccodes' first-use initialisation is not thread-safe
        with ThreadPoolExecutor(self.workers) as pool:
            messages = list(pool.map(one, entries))
        return {
            (e["param"], int(e.get("number", 0))): decode(msg)
            for e, msg in zip(entries, messages, strict=True)
        }
