"""ECMWF open-data reader: mirrors and failures (no network)."""

import json
import urllib.error
from datetime import UTC, datetime

import numpy as np
import pytest

from whitexmas.forecast import opendata
from whitexmas.forecast.opendata import OpenData

REAL_DECODE = opendata.decode  # the autouse fixture below replaces it

RUN = datetime(2026, 12, 12, 0, tzinfo=UTC)
INDEX = "\n".join(
    json.dumps(
        {
            "param": "sd",
            "type": "pf",
            "levtype": "sfc",
            "number": m,
            "_offset": 10 * m,
            "_length": 10,
        }
    )  # fmt: skip
    for m in (1, 2)
)


def getter(fail_grib_on: set[str]):
    calls = []

    def get(url, byte_range):
        calls.append(url)
        if url.endswith(".index"):
            return INDEX.encode()
        if any(url.startswith(opendata.SOURCES[s]) for s in fail_grib_on):
            raise urllib.error.HTTPError(url, 503, "Slow Down", {}, None)
        return f"msg{byte_range[0]}".encode()

    return get, calls


@pytest.fixture(autouse=True)
def fake_decode(monkeypatch):
    monkeypatch.setattr(opendata, "decode", lambda msg: np.full((2, 2), float(msg[3:])))


def test_a_failing_range_read_falls_back_to_the_next_mirror():
    get, calls = getter({"aws"})
    f = OpenData(("aws", "google"), getter=get, workers=2).fields(RUN, 300, ["sd"])
    assert f[("sd", 1)][0, 0] == 10 and f[("sd", 2)][0, 0] == 20
    assert any(c.startswith(opendata.SOURCES["google"]) and c.endswith(".grib2") for c in calls)


def test_it_fails_when_every_mirror_fails():
    get, _ = getter({"aws", "google"})
    with pytest.raises(urllib.error.HTTPError):
        OpenData(("aws", "google"), getter=get, workers=2).fields(RUN, 300, ["sd"])


def mirrors(index: dict[str, str], grib: dict[str, str]):
    """Fake mirrors. Per source: "ok", "404", "503" (throttled) or "slow" (times out on the
    quick try, answers with the full backoff). Returns (full getter, quick getter, calls)."""
    calls = []

    def make(patient: bool):
        def get(url, byte_range):
            src = next(s for s, b in opendata.SOURCES.items() if url.startswith(b))
            how = (index if url.endswith(".index") else grib)[src]
            calls.append((src, "index" if url.endswith(".index") else "grib", patient))
            if how == "404":
                raise FileNotFoundError(url)
            if how == "503":
                raise urllib.error.HTTPError(url, 503, "Slow Down", {}, None)
            if how == "slow" and not patient:
                raise TimeoutError(url)
            return INDEX.encode() if url.endswith(".index") else f"msg{byte_range[0]}".encode()

        return get

    return make(True), make(False), calls


def test_range_reads_skip_mirrors_without_the_file_and_end_on_the_index_mirror():
    # google has no such step, aws is throttled, ecmwf is slow: the patient try must go to
    # ecmwf (which has the file), not to google (the last mirror in config order)
    full, quick, calls = mirrors(
        index={"aws": "503", "google": "404", "ecmwf": "ok"},
        grib={"aws": "503", "google": "404", "ecmwf": "slow"},
    )
    od = OpenData(("aws", "google", "ecmwf"), getter=full, quick_getter=quick, workers=2)
    f = od.fields(RUN, 300, ["sd"])
    assert f[("sd", 1)][0, 0] == 10 and f[("sd", 2)][0, 0] == 20
    assert ("google", "grib", False) not in calls and ("google", "grib", True) not in calls
    assert ("ecmwf", "grib", True) in calls


def test_index_retries_a_throttled_mirror_patiently_when_no_mirror_answered_quickly():
    full, quick, calls = mirrors(
        index={"aws": "slow", "google": "404", "ecmwf": "503"},
        grib={"aws": "ok", "google": "404", "ecmwf": "ok"},
    )
    od = OpenData(("aws", "google", "ecmwf"), getter=full, quick_getter=quick, workers=2)
    assert od.has_step(RUN, 300)
    assert calls[-1] == ("aws", "index", True)


def test_a_step_no_mirror_has_is_missing_without_a_patient_retry():
    full, quick, calls = mirrors(index=dict.fromkeys(("aws", "google"), "404"), grib={})
    od = OpenData(("aws", "google"), getter=full, quick_getter=quick)
    assert not od.has_step(RUN, 300)
    assert all(not patient for _, _, patient in calls)


def test_decode_reads_a_real_grib2_message_with_the_eccodes_library():
    # Not mocked: fails where the ecCodes C library is missing, as the forecast job did from
    # 12 Dec 2026 (its first run that had to decode a GRIB file).
    eccodes = pytest.importorskip("eccodes")
    h = eccodes.codes_grib_new_from_samples("regular_ll_sfc_grib2")
    try:
        for k, v in {
            "Ni": opendata.NX,
            "Nj": opendata.NY,
            "latitudeOfFirstGridPointInDegrees": 90.0,
            "longitudeOfFirstGridPointInDegrees": 180.0,
            "latitudeOfLastGridPointInDegrees": -90.0,
            "longitudeOfLastGridPointInDegrees": 179.75,
            "iDirectionIncrementInDegrees": 0.25,
            "jDirectionIncrementInDegrees": 0.25,
            "jScansPositively": 0,
        }.items():
            eccodes.codes_set(h, k, v)
        # one column per 0.25° from 180°E: after the roll to -180, column i holds i
        eccodes.codes_set_values(h, np.tile(np.arange(opendata.NX, dtype=float), opendata.NY))
        message = eccodes.codes_get_message(h)
    finally:
        eccodes.codes_release(h)
    vals = REAL_DECODE(message)
    assert vals.shape == (opendata.NY, opendata.NX)
    np.testing.assert_allclose(vals[-1], np.arange(opendata.NX), atol=0.5)
