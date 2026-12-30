"""The closed year, the inputs known on the reference day, and the range. Needs only the public table."""

import json
import re

import numpy as np
import pandas as pd
import pytest

from features import ALL, INPUTS, calendar_numbers, make_rows
from models import put_in_order, range_adjustment
from paths import ML, MODELS
from saved_model import SavedModel, size_mb
from split import FIRST_CLOSED_DAY, PERIODS, days_of, limits, load_calendar, load_uk

REFERENCE = pd.Timestamp("2025-04-14")  # the week of Good Friday and Easter Monday
CHANGED_AFTER = ["sales", "stock_pct", "deliveries", "price_pence_per_l", "traffic_all"]


@pytest.fixture(scope="module")
def few():
    """Three areas, from September 2024."""
    uk = load_uk()
    uk = uk[uk["place_id"].isin(["TLC11", "TLM50", "TLN06"]) & (uk["date"] >= "2024-09-02")]
    return uk.reset_index(drop=True)


def week_after(uk, day=REFERENCE):
    rows = make_rows(uk, load_calendar(), day + pd.Timedelta(days=1), day + pd.Timedelta(days=7), every=1)
    return rows.where(rows.about["reference_day"] == day)


def test_2026_is_closed_unless_asked_by_name():
    assert load_uk()["date"].max() == pd.Timestamp("2025-12-31") < FIRST_CLOSED_DAY
    with pytest.raises(ValueError, match="closed"):
        limits(("2025-07-01", "2026-01-01"))
    with pytest.raises(ValueError, match="closed"):
        load_uk(("2020-01-27", "2026-09-27"))
    table = pd.DataFrame({"target_day": pd.date_range("2025-12-30", periods=4)})
    assert len(days_of(table, "range_check")) == 2 and len(days_of(table, "final_test")) == 2


def test_periods_do_not_share_a_day():
    order = [limits(name) for name in ("training", "choice", "range_check", "final_test")]
    for (_, last), (first, _) in zip(order, order[1:]):
        assert first - last == pd.Timedelta(days=1)


def test_only_the_final_test_opens_2026():
    """P9-T4 opened it once, and P9-T5 measures the finished engine on it. The code that trains and chooses may not use it."""
    files = [*ML.glob("src/*.py"), *ML.glob("notebooks/0[34]*.ipynb")]
    users = {f.name for f in files if re.search(r"final_test|engine_proof|PUBLIC_UK_FILE", f.read_text("utf-8"))}
    assert users <= {"split.py", "build.py", "final_test.py", "formula.py", "engine_proof.py"}
    assert list(PERIODS)[-1] == "final_test"


def test_a_row_belongs_to_a_period_by_its_target_day(few):
    rows = make_rows(few, load_calendar(), "2025-01-01", "2025-01-10")
    assert rows.about["target_day"].min() == pd.Timestamp("2025-01-01")
    assert rows.about["reference_day"].min() < pd.Timestamp("2025-01-01")
    assert ((rows.about["target_day"] - rows.about["reference_day"]).dt.days == rows.about["days_ahead"]).all()


def test_nothing_after_the_reference_day_changes_an_input(few):
    before = week_after(few)
    changed = few.copy()
    later = changed["date"] > REFERENCE
    for column in CHANGED_AFTER:
        changed[column] = changed[column].astype("float64").mask(later, changed[column] * 7 + 13)
    after = week_after(changed)
    assert len(before.x) == 3 * 2 * 7
    np.testing.assert_array_equal(before.x, after.x)
    assert (before.about["sales"] != after.about["sales"]).all()  # the change was real


def test_the_reference_day_itself_is_used(few):
    changed = few.copy()
    changed.loc[changed["date"] == REFERENCE, "sales"] *= 2
    moved = (week_after(few).x != week_after(changed).x).any(axis=0)
    assert moved[ALL.index("last_day")] and moved[ALL.index("same_weekday_1")]


def test_weather_is_only_the_target_day_and_the_past(few):
    changed = few.copy()
    far = changed["date"] > REFERENCE + pd.Timedelta(days=1)
    for column in ("temperature_c", "rain_mm", "wind_kmh"):
        changed.loc[far, column] += 50
    tomorrow = week_after(few).about["days_ahead"] == 1
    np.testing.assert_array_equal(week_after(few).x[tomorrow], week_after(changed).x[tomorrow])


def test_inputs_have_no_size(few):
    """A station that sells 10 times more has the same inputs, so the model can move to another country."""
    big = few.assign(sales=few["sales"] * 10, deliveries=few["deliveries"] * 10)
    np.testing.assert_allclose(week_after(few).x, week_after(big).x, rtol=1e-5, atol=1e-5)
    assert not any("litre" in meaning.lower() or "region" in name for name, (_, meaning, *_) in INPUTS.items())


def test_inputs_against_a_calculation_by_hand(few):
    rows = week_after(few)
    row = ((rows.about["place_id"] == "TLC11") & (rows.about["fuel_type_id"] == "P95") & (rows.about["days_ahead"] == 4)).to_numpy()
    got = dict(zip(ALL, rows.x[row][0]))
    one = few[(few["place_id"] == "TLC11") & (few["fuel_type_id"] == "P95")].set_index("date")
    base = one.loc["2025-03-18":"2025-04-14", "sales"].mean()  # 28 days
    assert got["same_weekday_1"] == pytest.approx(one.loc["2025-04-11", "sales"] / base)
    assert got["same_weekday_4"] == pytest.approx(one.loc["2025-03-21", "sales"] / base)
    assert got["last_7_days"] == pytest.approx(one.loc["2025-04-08":"2025-04-14", "sales"].mean() / base)
    assert (got["is_holiday"], got["weekday"], got["days_to_holiday"], got["days_since_holiday"]) == (1, 4, 3, 5)
    assert rows.y[row][0] == pytest.approx(one.loc["2025-04-18", "sales"] / base)


def test_calendar_and_special_days(few):
    numbers = calendar_numbers(pd.date_range("2024-12-23", "2025-01-03"), ["2024-12-25", "2024-12-26", "2025-01-01"])
    assert numbers["christmas_day"].tolist() == [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0]
    assert numbers["days_to_holiday"][:4].tolist() == [2, 1, 1, 5]
    rows = make_rows(few, load_calendar(), "2025-01-08", "2025-01-08", every=1)
    first = rows.x[:, [ALL.index("special_1"), ALL.index("special_2"), ALL.index("special_3")]]
    assert (first == [1, 1, 0]).all()  # 1 Jan, 25 Dec, 18 Dec


def test_range_is_in_order_and_adjusted():
    low, middle, high = put_in_order(np.array([0.5, -1.0]), np.array([0.4, 0.2]), np.array([0.3, 0.9]))
    assert (0 <= low).all() and (low <= middle).all() and (middle <= high).all()
    y = np.random.default_rng(42).normal(1, 0.1, 10_000)
    add = range_adjustment(y, np.full(10_000, 0.99), np.full(10_000, 1.01))
    assert np.mean((y >= 0.99 - add) & (y <= 1.01 + add)) == pytest.approx(0.8, abs=0.001)


def test_saved_models_give_the_reference_cases():
    """The files of ml/models still give the 200 saved answers, bit for bit or almost (1e-12)."""
    file = MODELS / "reference-cases.json"
    saved, model = json.loads(file.read_text("utf-8")), SavedModel()
    assert saved["inputs"] == model.inputs and len(saved["cases"]) == 200
    x = np.array([case["inputs"] for case in saved["cases"]])
    low, middle, high = model.predict(x)
    for part, got in (("low", low), ("middle", middle), ("high", high)):
        np.testing.assert_allclose(got, [case["output"][part] for case in saved["cases"]], rtol=1e-12)
    assert (0 <= low).all() and (low <= middle).all() and (middle <= high).all()
    assert size_mb() < 10


def test_the_model_never_saw_2026():
    about = json.loads((MODELS / "fc-ml-1.0.0.json").read_text("utf-8"))
    assert about["trained_on_target_days"][1] <= "2025-12-31"
