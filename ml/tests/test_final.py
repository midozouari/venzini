"""The rules of the final test (P9-T4), checked on 2025 or on invented rows: no test here reads the sales of 2026."""

import numpy as np
import pandas as pd
import pytest

from ecuador import MIN_OPEN_DAYS
from features import ALL, FINAL, make_rows
from final_test import MEMORY, binomial_by_series, busy_scores, is_busy, join_formula, safety_rule, temperature_unknown, usual
from formula import engine_input
from other_places import REGION_GROUPS, ecuador_rows, in_regions
from split import load_calendar, load_uk


@pytest.fixture(scope="module")
def few():
    uk = load_uk()
    uk = uk[uk["place_id"].isin(["TLC11", "TLM50", "TLN06"]) & (uk["date"] >= "2024-09-02")]
    return uk.reset_index(drop=True)


@pytest.fixture(scope="module")
def rows(few):
    return make_rows(few, load_calendar(), "2025-01-01", "2025-09-27")


def test_busy_never_uses_the_target_day_or_later(few):
    calendar, day = load_calendar(), pd.Timestamp("2025-05-15")
    before = make_rows(few, calendar, day, day, every=1)
    later = few["date"] >= day
    after = make_rows(few.assign(sales=few["sales"].mask(later, few["sales"] * 9)), calendar, day, day, every=1)
    np.testing.assert_array_equal(usual(before), usual(after))
    one = few[(few["place_id"] == "TLC11") & (few["fuel_type_id"] == "P95")].set_index("date")["sales"]
    mean = one[[day - pd.Timedelta(weeks=k) for k in range(1, 5)]].mean()
    mine = ((before.about["place_id"] == "TLC11") & (before.about["fuel_type_id"] == "P95")).to_numpy()
    np.testing.assert_allclose((usual(before) * before.about["average_28"])[mine], mean, rtol=1e-6)


def test_busy_limit_and_scores():
    assert is_busy([1.11, 1.09, 2.0], [1.0, 1.0, 1.9]).tolist() == [True, False, False]
    got = busy_scores([True, True, True, False, False], [True, True, False, True, False])
    assert (got["busy, and said busy"], got["not busy, but said busy"], got["busy, but not said"]) == (2, 1, 1)
    assert got["precision"] == got["recall"] == got["F1"] == pytest.approx(66.667)
    assert busy_scores([True], [False])["F1"] == 0


def _slow_rule(about, model, formula, first_day):
    """The same rule written in the most simple way, row by row."""
    out = []
    for row in about.itertuples():
        past = (
            (about["place_id"] == row.place_id) & (about["fuel_type_id"] == row.fuel_type_id)
            & (about["target_day"] <= row.reference_day)
            & (about["target_day"] > row.reference_day - pd.Timedelta(days=56))
        )  # fmt: skip
        known_days = (row.reference_day - pd.Timestamp(first_day)).days + 1
        out.append(known_days >= 56 and model[past].mean() > formula[past].mean())
    return np.array(out)


def test_safety_rule_against_a_slow_version(rows):
    some = rows.where((rows.about["place_id"] == "TLC11") & (rows.about["target_day"] < "2025-05-01")).about
    model, formula = np.random.default_rng(42).uniform(0, 10, (2, len(some)))
    fast = safety_rule(some, model, formula, "2025-01-01")
    np.testing.assert_array_equal(fast, _slow_rule(some, model, formula, "2025-01-01"))
    assert fast.any() and not fast.all() and MEMORY == 56


def test_safety_rule_uses_only_errors_already_known(rows):
    about, day = rows.about, pd.Timestamp("2025-06-01")
    model, formula = np.random.default_rng(42).uniform(0, 10, (2, len(about)))
    later = (about["target_day"] > day).to_numpy()
    known = (about["reference_day"] <= day).to_numpy()
    before = safety_rule(about, model, formula, "2025-01-01")
    after = safety_rule(about, np.where(later, model * 100, model), formula, "2025-01-01")
    np.testing.assert_array_equal(before[known], after[known])
    assert (before[~known] != after[~known]).any()
    first = (about["reference_day"] < "2025-02-25").to_numpy()  # 1 Jan to 25 Feb: 56 days
    assert not safety_rule(about, model + 100, formula, "2025-01-01")[first].any()
    assert safety_rule(about, model + 100, formula, "2025-01-01")[~first].all()


def test_unseen_regions_are_absent_from_the_training():
    uk = load_uk(("2020-01-27", "2020-03-31"))
    region_of = uk.drop_duplicates("place_id").set_index("place_id")["region"].astype(str)
    region_of.index = region_of.index.astype(str)
    everyone = [region for group in REGION_GROUPS.values() for region in group]
    assert sorted(everyone) == sorted(region_of.unique()) and len(set(everyone)) == 12
    rows = make_rows(uk, load_calendar(), "2020-02-24", "2020-03-31")
    for regions in REGION_GROUPS.values():
        out = in_regions(rows.about, region_of, regions)
        train, test = rows.where(~out), rows.where(out)
        seen = set(train.about["place_id"].astype(str).map(region_of))
        assert seen.isdisjoint(regions) and len(seen) == 8
        assert set(test.about["place_id"].astype(str).map(region_of)) == set(regions)
        assert set(train.about["place_id"].astype(str)).isdisjoint(test.about["place_id"].astype(str))


def test_temperature_unknown_uses_the_last_7_days(few, rows):
    changed = few.assign(temperature_c=few["temperature_c"].mask(few["date"] > "2025-06-01", 40.0))
    known = (rows.about["reference_day"] <= "2025-06-01").to_numpy()
    x = temperature_unknown(rows, few)
    np.testing.assert_array_equal(x[known], temperature_unknown(rows, changed)[known])
    at = FINAL.index("temperature_vs_28_days")
    np.testing.assert_array_equal(np.delete(x, at, axis=1), np.delete(rows.matrix(FINAL), at, axis=1))
    row = rows.about.iloc[0]
    warm = few[few["place_id"] == row["place_id"]].drop_duplicates("date").set_index("date")["temperature_c"]
    past = warm[: row["reference_day"]]
    assert x[0, at] == pytest.approx(past.tail(7).mean() - past.tail(28).mean(), abs=1e-4)


def test_formula_gets_the_same_reference_days(few, rows):
    data = engine_input(few, "2025-01-01", "2025-09-27")
    assert data["referenceDays"] == sorted({f"{d:%Y-%m-%d}" for d in rows.about["reference_day"]})
    assert all(len(s["sales"]) == len(data["days"]) for s in data["series"]) and len(data["series"]) == 6
    with pytest.raises(ValueError, match="no forecast"):
        empty = pd.DataFrame({"place_id": ["x"], "fuel_type_id": "P95", "reference_day": pd.Timestamp("2025-01-01"), "days_ahead": 1, "litres": 1, "confidence": 1})
        join_formula(rows, empty)


def test_binomial_counts_each_day_once(rows):
    table = binomial_by_series(rows.about, np.ones(len(rows.about), dtype=bool))
    assert (table["days"] == 270).all() and (table["share"] == 100).all() and (table["p"] < 0.001).all()


def test_closed_days_of_a_shop():
    """An invented shop, not a real one: closed on one Thursday and on one target day."""
    days = pd.date_range("2016-01-04", periods=70)
    sales = pd.Series(np.arange(100.0, 170.0))
    sales[[38, 45]] = np.nan
    shop = pd.DataFrame({"date": days, "place_id": "S", "sales": sales, "is_holiday": False})
    rows = ecuador_rows(shop, days[40], days[60], every=1)
    assert days[45] not in set(rows.about["target_day"])
    row = ((rows.about["target_day"] == days[52]) & (rows.about["days_ahead"] == 1)).to_numpy()
    got = dict(zip(ALL, rows.x[row][0]))
    base = np.nanmean(sales[24:52])
    assert got["same_weekday_1"] == pytest.approx(sales[31] / base)  # 45 and 38 were closed
    assert got["same_weekday_3"] == pytest.approx(sales[31] / base)
    assert np.isnan(got["temperature_vs_28_days"]) and MIN_OPEN_DAYS == 21
    changed = ecuador_rows(shop.assign(sales=sales.where(np.arange(70) < 52, sales * 5)), days[40], days[60], every=1)
    np.testing.assert_array_equal(rows.x[row], changed.x[row])
