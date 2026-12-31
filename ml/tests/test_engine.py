"""The files and the measures of P9-T5, checked on 2025 or on invented rows: no test here reads the sales of 2026."""

import json

import numpy as np
import pandas as pd
import pytest

from edge_cases import FILE as EDGE_FILE, cases as edge_cases
from engine_proof import scores, weekly_reference_days
from input_cases import FILE, cases


def test_the_cases_for_typescript_are_up_to_date():
    saved = json.loads(FILE.read_text("utf-8"))["cases"]
    now = json.loads(json.dumps(cases()))
    assert len(saved) == len(now) == 32
    for old, new in zip(saved, now):
        np.testing.assert_allclose(old.pop("expected"), new.pop("expected"), rtol=0, atol=1e-6)
        assert old == new


def test_the_missing_and_extreme_cases_are_up_to_date():
    saved = json.loads(EDGE_FILE.read_text("utf-8"))["cases"]
    _, now = edge_cases()
    assert len(saved) == len(now) == 20
    for old, new in zip(saved, now):
        for key in ("raw", "output"):
            assert old.pop(key) == pytest.approx(new.pop(key), rel=0, abs=1e-12)
        assert old == new


def test_each_target_day_is_measured_once():
    first, last = pd.Timestamp("2025-01-01"), pd.Timestamp("2025-02-28")
    targets = [d + pd.Timedelta(days=k) for d in weekly_reference_days(first, last) for k in range(1, 8)]
    assert len(set(targets)) == len(targets) and min(targets) == first and max(targets) <= last
    assert (last - max(targets)).days < 7


def test_the_scores():
    table = pd.DataFrame({"sales": [100.0, 200.0], "x_litres": [110.0, 180.0], "x_low": [90.0, 100.0], "x_high": [120.0, 190.0]})
    assert scores(table, "x") == pytest.approx({"MAPE": 10, "bias": -3.333, "inside the range": 50, "width of the range": 37.5})
