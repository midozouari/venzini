"""The finished engine of Venzini on the UK sales of 2026 (P9-T5): python ml/src/engine_proof.py

It runs the real TypeScript engines (apps/api/test/backtest/run-engines-on-uk.ts): the formula, the model with its saved range, and
the engine that chooses for each series. One reference day a week. This only MEASURES the finished engine: the final
test of P9-T4 already opened 2026, and nothing is chosen or changed with these numbers.
"""

import json
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor

import matplotlib
import numpy as np
import pandas as pd

matplotlib.use("Agg")  # no window: this is a script, not a notebook

from final_charts import FORECASTS, grouped_bars
from final_test import TEST, open_test
from formula import engine_input
from paths import ML, PRIVATE, RESULTS
from split import limits
from steps import Steps

FOLDER = PRIVATE / "engine"
ANSWER = FOLDER / "engines.csv"
STEPS_FILE = RESULTS / "engine-steps.json"
PARTS = 6  # programs at the same time
NAMES = {
    "formula": "Formula (fc-stat-1.0.0)",
    "model": "Model (fc-ml-1.0.0)",
    "auto": "Chooser (fc-auto-1.0.0)",
}
FORECASTS = {**FORECASTS, NAMES["auto"]: "#c0632d"}


def weekly_reference_days(first, last):
    """Weeks that do not overlap: the target days of one start after those of the week before."""
    return pd.date_range(first - pd.Timedelta(days=1), last - pd.Timedelta(days=7), freq="7D")


def run_engines(uk):
    first, last = limits(TEST)
    everything = engine_input(uk, first, last, every=1)
    everything["referenceDays"] = weekly_reference_days(first, last).strftime("%Y-%m-%d").tolist()
    FOLDER.mkdir(parents=True, exist_ok=True)
    pnpm = shutil.which("pnpm")

    def one(part):
        source, answer = FOLDER / f"input-{part}.json", FOLDER / f"output-{part}.csv"
        series = everything["series"][part::PARTS]
        source.write_text(json.dumps({**everything, "series": series}), encoding="utf-8")
        command = [pnpm, "--filter", "@venzini/api", "exec", "tsx", "test/backtest/run-engines-on-uk.ts"]
        subprocess.run([*command, str(source), str(answer)], cwd=ML.parent, check=True)
        return pd.read_csv(answer, parse_dates=["reference_day"])

    with ThreadPoolExecutor(PARTS) as pool:
        table = pd.concat(pool.map(one, range(PARTS)), ignore_index=True)
    table.to_csv(ANSWER, index=False)
    return table


def with_sales(table, uk):
    table = table.assign(target_day=table["reference_day"] + pd.to_timedelta(table["days_ahead"], unit="D"))
    sales = uk[["place_id", "fuel_type_id", "date", "sales"]].astype({"place_id": str, "fuel_type_id": str})
    joined = table.astype({"place_id": str}).merge(
        sales, left_on=["place_id", "fuel_type_id", "target_day"], right_on=["place_id", "fuel_type_id", "date"]
    )
    if len(joined) != len(table):
        raise ValueError("Every forecast needs its real sales.")
    return joined


def scores(table, name):
    real, forecast = table["sales"], table[f"{name}_litres"]
    inside = (real >= table[f"{name}_low"]) & (real <= table[f"{name}_high"])
    width = (table[f"{name}_high"] - table[f"{name}_low"]) / real
    return {
        "MAPE": round(float((np.abs(forecast - real) / real).mean() * 100), 3),
        "bias": round(float((forecast - real).sum() / real.sum() * 100), 3),
        "inside the range": round(float(inside.mean() * 100), 2),
        "width of the range": round(float(width.mean() * 100), 2),
    }


FUELS = {"both": ["P95", "DIESEL"], "petrol": ["P95"], "diesel": ["DIESEL"]}


def chart(errors):
    table = pd.DataFrame({NAMES[n]: {k: errors[NAMES[n]][k]["MAPE"] for k in FUELS} for n in NAMES})
    table.index = ["Both fuels", "Petrol", "Diesel"]
    grouped_bars(table, [FORECASTS[name] for name in table.columns], "35_engine_that_chooses", "The finished engine on UK sales of 2026", "MAPE, %", "{:.2f}")  # fmt: skip


def main():
    uk = open_test()
    table = with_sales(run_engines(uk), uk)
    of_fuel = {k: table[table["fuel_type_id"].isin(f)] for k, f in FUELS.items()}
    errors = {NAMES[n]: {k: scores(part, n) for k, part in of_fuel.items()} for n in NAMES}
    weeks = table[table["days_ahead"] == 1]
    days = [f"{d:%Y-%m-%d}" for d in (table["target_day"].min(), table["target_day"].max())]
    steps = Steps("uk_2026", STEPS_FILE)
    steps.add("rows", "one reference day a week, 7 target days, 352 series", rows_out=len(table), days=days, forecasts=len(weeks))
    steps.add("three engines", "the real TypeScript code; nothing was changed after these numbers", errors=errors)
    steps.add(
        "how often the model is used",
        "the model needs an error at least 10% lower than the formula over the last 56 days",
        share_of_forecasts=round(float((weeks["used"] == "fc-ml-1.0.0").mean() * 100), 2),
        average_widening_of_the_range=round(float(weeks.loc[weeks["widening"].notna(), "widening"].mean()), 4),
    )
    used = table[table["used"] == "fc-ml-1.0.0"]
    kept = table[table["used"] != "fc-ml-1.0.0"]
    steps.add(
        "was the choice right",
        "the same days with both forecasts, by what the engine chose",
        where_the_model_was_used={n: scores(used, k) for k, n in NAMES.items() if k != "auto"},
        where_the_formula_was_kept={n: scores(kept, k) for k, n in NAMES.items() if k != "auto"},
    )
    for name, column in (("model, saved range", "model"), ("chooser, range of each series", "auto")):
        inside = ((table["sales"] >= table[f"{column}_low"]) & (table["sales"] <= table[f"{column}_high"])).groupby(
            [table["place_id"], table["fuel_type_id"]]
        )
        share = inside.mean() * 100
        steps.add(
            f"range by series: {name}",
            "the share of the real sales inside the range, for each of the 352 series",
            lowest=round(float(share.min()), 1),
            quarter=round(float(share.quantile(0.25)), 1),
            middle=round(float(share.median()), 1),
            three_quarters=round(float(share.quantile(0.75)), 1),
            highest=round(float(share.max()), 1),
            series_under_70=int((share < 70).sum()),
        )
    steps.save()
    chart(errors)
    print(json.dumps(steps.rows, indent=1))


if __name__ == "__main__":
    main()
