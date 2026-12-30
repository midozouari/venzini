"""The rules of the final test (P9-T4). All of them were fixed and committed before anybody opened 2026.

With VENZINI_REHEARSAL=1 the same code runs one year earlier: the test is 2025, and the model learns until 31 Dec 2024.
"""

import numpy as np
import pandas as pd
from scipy.stats import binomtest

from features import FINAL, WINDOW, make_rows
from models import coverage, errors, fit_lightgbm, put_in_order
from paths import REHEARSAL
from saved_model import PARTS, SavedModel
from split import PERIODS, limits, load_uk
from uk import SERIES

YEAR = 2025 if REHEARSAL else 2026
FIRST_DAY = PERIODS["training"][0]
TEST = ("2025-01-01", "2025-09-27") if REHEARSAL else "final_test"
LEARN = (FIRST_DAY, f"{YEAR - 1}-12-31")  # the days that the tested model learned from
# One year earlier: to compare the months, and to decide on the mix with Ecuador without looking at the test.
BEFORE = (f"{YEAR - 1}-01-01", f"{YEAR - 1}-12-31")
LEARN_BEFORE = (FIRST_DAY, f"{YEAR - 2}-12-31")

BUSY = 1.10  # busy = more than 10% above the average of the same weekday in the 4 weeks before
MEMORY = 56  # the safety rule looks at the errors of the last 56 known days
PROMISE = 0.8
SAME_WEEKDAYS = [f"same_weekday_{k}" for k in range(1, 5)]


def open_test():
    """The UK table with the test period. Only this function opens the final test."""
    return load_uk(TEST)


# ---- the models


class NewModel:
    """The three models with the settings of the saved one, trained on other rows. Used like SavedModel."""

    def __init__(self, rows, parts=PARTS):
        self.about = SavedModel().about
        self.inputs = self.about["inputs"]
        settings = dict(self.about["settings"])
        low, high = settings.pop("low"), settings.pop("high")
        settings.pop("seed")
        more = {
            "low": {"objective": "quantile", "alpha": low},
            "middle": {},
            "high": {"objective": "quantile", "alpha": high},
        }
        x, y = rows.matrix(self.inputs), rows.y
        self.trees = {part: fit_lightgbm(x, y, self.inputs, settings, **more[part]) for part in parts}

    def predict(self, x):
        raw, add = {part: tree.predict(x) for part, tree in self.trees.items()}, self.about["range_adjustment"]
        return put_in_order(raw["low"] - add, raw["middle"], raw["high"] + add)

    def middle(self, x):
        return np.maximum(self.trees["middle"].predict(x), 0)


def training_rows(uk, calendar, period):
    """The rows a model may learn from: nothing after the period, no lockdown, no fuel panic."""
    rows = make_rows(uk, calendar, *limits(period))
    return rows.where(~rows.about["touches_marked"])


def model_to_test(uk, calendar):
    """The saved model; in the rehearsal, the same model trained one year less."""
    return NewModel(training_rows(uk, calendar, LEARN)) if REHEARSAL else SavedModel()


# ---- the rows and the four forecasts


def join_formula(rows, formula):
    """The forecasts of the TypeScript engine, on exactly the same rows. Fails if one is missing."""
    keys = [*SERIES, "reference_day", "days_ahead"]
    left = rows.about[keys].astype(dict.fromkeys(SERIES, "str"))
    joined = left.merge(formula.astype(dict.fromkeys(SERIES, "str")), on=keys, how="left", validate="one_to_one")
    if joined["litres"].isna().any():
        raise ValueError("The formula has no forecast for some rows. Run ml/src/formula.py again.")
    return joined.drop(columns=keys).div(rows.about["average_28"], axis=0).assign(confidence=joined["confidence"])


def scores(about, ratio, low=None, high=None):
    """The errors for petrol, diesel and both, with the coverage and the width of the range if there is one."""
    out = {}
    for name, fuels in {"both": ["P95", "DIESEL"], "petrol": ["P95"], "diesel": ["DIESEL"]}.items():
        mask = about["fuel_type_id"].isin(fuels).to_numpy()
        out[name] = errors(about[mask], ratio[mask])
        if low is not None:
            real = (about["sales"] / about["average_28"]).to_numpy()[mask]
            out[name]["inside the range"] = round(coverage(real, low[mask], high[mask]), 3)
            out[name]["width of the range"] = round(float((high[mask] - low[mask]).mean() * 100), 3)
    return out


def percent_errors(about, ratio):
    """Forecast minus real sales, in % of the real sales, row by row."""
    real = (about["sales"] / about["average_28"]).to_numpy()
    return (np.maximum(ratio, 0) - real) / real * 100


def temperature_unknown(rows, uk):
    """The inputs of the model when nobody knows the weather: the average of the last 7 days replaces the temperature."""
    warm = uk.drop_duplicates(["place_id", "date"]).pivot(index="date", columns="place_id", values="temperature_c")
    warm = warm.astype("float64").sort_index()
    difference = (warm.rolling(7).mean() - warm.rolling(WINDOW).mean()).stack()
    keys = pd.MultiIndex.from_arrays([rows.about["reference_day"], rows.about["place_id"].astype(str)])
    difference.index = difference.index.set_levels(difference.index.levels[1].astype(str), level=1)
    x = rows.matrix(FINAL).copy()
    x[:, FINAL.index("temperature_vs_28_days")] = difference.reindex(keys).to_numpy()
    return x


# ---- the range


def one_forecast_per_day(about):
    """True for one row per series and target day: the last forecast made before it."""
    order = about["days_ahead"].groupby([about["place_id"], about["fuel_type_id"], about["target_day"]], observed=True)
    return (about["days_ahead"] == order.transform("min")).to_numpy()


def binomial_by_series(about, inside):
    """One line per series: days, days inside the range, and how believable that is if the promise of 80% is true."""
    keep = one_forecast_per_day(about)
    part = about[keep].assign(inside=np.asarray(inside)[keep])
    table = part.groupby(SERIES, observed=True)["inside"].agg(days="size", inside="sum")
    table["share"] = table["inside"] / table["days"] * 100
    table["p"] = [binomtest(int(k), int(n), PROMISE).pvalue for n, k in zip(table["days"], table["inside"])]
    return table


# ---- busy days


def usual(rows):
    """The average of the same weekday in the 4 weeks before the target day (ratio). Known on the reference day."""
    return rows.matrix(SAME_WEEKDAYS).astype("float64").mean(axis=1)


def is_busy(ratio, usual_ratio):
    return np.asarray(ratio) > BUSY * np.asarray(usual_ratio)


def busy_scores(really, said):
    """The confusion matrix and its three numbers."""
    really, said = np.asarray(really), np.asarray(said)
    hit, false, missed = int((really & said).sum()), int((~really & said).sum()), int((really & ~said).sum())
    precision = hit / (hit + false) if hit + false else 0.0
    recall = hit / (hit + missed) if hit + missed else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "busy, and said busy": hit, "not busy, but said busy": false, "busy, but not said": missed,
        "not busy, and not said": int((~really & ~said).sum()),
        "precision": round(precision * 100, 3), "recall": round(recall * 100, 3), "F1": round(f1 * 100, 3),
    }  # fmt: skip


# ---- the safety rule


def safety_rule(about, model_error, formula_error, first_day):
    """True where the formula is used. `..._error`: the distance to the real sales in %, one value per row.

    For each series and reference day: the errors of the forecasts whose target day is one of the last 56 days, the
    reference day included. These real sales are already known. In the first 56 days of the test: always the model.
    """
    series = about.groupby(SERIES, observed=True).ngroup().to_numpy()
    start = about["reference_day"].min()
    target = (about["target_day"] - start).dt.days.to_numpy()
    ref = (about["reference_day"] - start).dt.days.to_numpy()
    shape = (series.max() + 1, target.max() + 2)

    def known_until(values):
        """Sum of the values with a target day before each day number."""
        total = np.zeros(shape)
        np.add.at(total, (series, target + 1), np.asarray(values, "float64"))
        return np.cumsum(total, axis=1)

    model, formula = known_until(model_error), known_until(formula_error)
    until, since = ref + 1, np.maximum(ref + 1 - MEMORY, 0)
    model_past = model[series, until] - model[series, since]
    formula_past = formula[series, until] - formula[series, since]
    enough = ref >= (pd.Timestamp(first_day) - start).days + MEMORY - 1
    return enough & (model_past > formula_past + 1e-9)


# ---- special days


def kind_of_day(rows):
    """Holiday, Christmas and New Year (24 Dec to 2 Jan), or a normal day."""
    holiday, christmas = rows.matrix(["is_holiday", "christmas_day"]).T
    return np.where(christmas > 0, "Christmas and New Year", np.where(holiday > 0, "Other holidays", "Normal days"))


