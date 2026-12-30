"""The forecast models of notebook 4, their errors and the low-high range. Same seed everywhere."""

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression
from sklearn.neighbors import KNeighborsRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

SEED = 42
SAMPLE = 200_000  # KNN and random forest learn from a random sample of this size
LOW, HIGH = 0.1, 0.9
START = {
    "objective": "regression", "learning_rate": 0.06, "num_leaves": 63, "min_data_in_leaf": 200,
    "feature_fraction": 0.8, "bagging_fraction": 0.8, "bagging_freq": 1, "trees": 400,
}  # fmt: skip


def fit_lightgbm(x, y, names, settings=START, **more):
    settings = {**settings, **more}
    trees = settings.pop("trees")
    fixed = {"seed": SEED, "deterministic": True, "force_row_wise": True, "num_threads": 8, "verbosity": -1}
    data = lgb.Dataset(x, y, feature_name=list(names), params={"verbosity": -1})
    return lgb.train({**settings, **fixed}, data, num_boost_round=trees)


def _prepared(names, model):
    """For the models that need it: empty values filled, weekday and Christmas day as yes/no columns, same scale."""
    names = list(names)
    words = [names.index(n) for n in ("weekday", "christmas_day") if n in names]
    numbers = [i for i in range(len(names)) if i not in words]
    prepare = ColumnTransformer(
        [
            ("numbers", make_pipeline(SimpleImputer(strategy="median"), StandardScaler()), numbers),
            ("words", OneHotEncoder(handle_unknown="ignore", sparse_output=False, dtype=np.float32), words),
        ]
    )
    return make_pipeline(prepare, model)


def _sample(x, y):
    if len(y) <= SAMPLE:
        return x, y
    chosen = np.sort(np.random.default_rng(SEED).choice(len(y), SAMPLE, replace=False))
    return x[chosen], y[chosen]


def fit_linear(x, y, names):
    return _prepared(names, LinearRegression()).fit(x, y)


def fit_knn(x, y, names):
    return _prepared(names, KNeighborsRegressor(n_neighbors=30, weights="distance", algorithm="brute", n_jobs=1)).fit(
        *_sample(x, y)
    )


def fit_forest(x, y, names):
    x, y = _sample(x, y)
    forest = RandomForestRegressor(
        n_estimators=150, min_samples_leaf=10, max_features=0.4, n_jobs=8, random_state=SEED
    )
    return make_pipeline(SimpleImputer(strategy="median"), forest).fit(x, y)


MODELS = {
    "Linear regression": fit_linear,
    "KNN": fit_knn,
    "Random forest": fit_forest,
    "LightGBM": fit_lightgbm,
}


def reference_forecasts(rows):
    """Two forecasts without any training, as ratios."""
    past = rows.matrix([f"same_weekday_{k}" for k in range(1, 5)]).astype("float64")
    return {"Same weekday last week": past[:, 0], "Average of 4 same weekdays": past.mean(axis=1)}


def errors(about, ratio):
    """All the errors of one forecast, in litres and in %. `ratio` is what the model says."""
    real, forecast = about["sales"].to_numpy("float64"), np.maximum(ratio, 0) * about["average_28"].to_numpy()
    gap = forecast - real
    # Rounded: the forest adds its trees in parallel, so its 16th digit can change from one run to the next.
    numbers = {
        "MAPE": float(np.mean(np.abs(gap) / real) * 100),
        "MAE": float(np.mean(np.abs(gap))),
        "RMSE": float(np.sqrt(np.mean(gap**2))),
        "R2": float(1 - np.sum(gap**2) / np.sum((real - real.mean()) ** 2)),
        "bias": float(gap.sum() / real.sum() * 100),
    }
    return {name: round(value, 6) for name, value in numbers.items()}


FUEL_GROUPS = {"both": ["P95", "DIESEL"], "petrol": ["P95"], "diesel": ["DIESEL"]}


def errors_by_fuel(about, ratio):
    out = {}
    for name, fuels in FUEL_GROUPS.items():
        mask = about["fuel_type_id"].isin(fuels).to_numpy()
        out[name] = errors(about[mask], ratio[mask])
    return out


def mape(about, ratio):
    return errors(about, ratio)["MAPE"]


def mape_by(about, ratio, key):
    part = np.abs(ratio * about["average_28"] - about["sales"]) / about["sales"] * 100
    return part.groupby([about["fuel_type_id"], about[key]], observed=True).mean().unstack(0)


def put_in_order(low, middle, high):
    """Always 0 <= low <= middle <= high."""
    middle = np.maximum(middle, 0)
    return np.clip(low, 0, middle), middle, np.maximum(high, middle)


def range_adjustment(y, low, high, inside=0.8):
    """How much to widen the range on both sides (as a ratio) so that `inside` of the real values are in it.

    For each real value: how far it is outside the range (or, with a minus sign, how deep inside).
    The adjustment is the 80% point of these distances. It can be negative: then the range gets narrower.
    """
    outside = np.sort(np.maximum(low - y, y - high))
    return float(outside[min(int(np.ceil((len(y) + 1) * inside)), len(y)) - 1])


def coverage(y, low, high):
    return float(np.mean((y >= low) & (y <= high)) * 100)


def table_of(results):
    """{model: {fuel: errors}} as one table."""
    return pd.concat({name: pd.DataFrame(value).T for name, value in results.items()}, names=["model", "fuel"])
