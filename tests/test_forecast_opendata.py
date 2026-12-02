"""ECMWF open-data reader: mirrors and failures (no network)."""

import json
import urllib.error
from datetime import UTC, datetime

import numpy as np
import pytest

from whitexmas.forecast import opendata
from whitexmas.forecast.opendata import OpenData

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
