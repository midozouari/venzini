"""Runs the real TypeScript engine of Venzini (fc-stat-1.0.0) on the test period: python ml/src/formula.py

It writes the UK data as one JSON file (private folder), starts apps/api/test/backtest/run-formula-on-uk.ts, and keeps
the forecasts as a small Parquet file in ml/results. The notebook reads that file, so it does not need Node.
"""

import json
import shutil
import subprocess

import pandas as pd

from features import DAYS_AHEAD, WINDOW
from paths import FORMULA_FILE, ML, PRIVATE
from split import limits
from uk import SERIES

KEYS = [*SERIES, "reference_day", "days_ahead"]


def engine_input(uk, first_target, last_target, every=3):
    """What the script reads. The reference days are the ones of features.make_rows."""
    uk = uk.sort_values([*SERIES, "date"])
    days = pd.DatetimeIndex(uk["date"].unique()).sort_values()
    first, last = days.get_indexer([pd.Timestamp(first_target), pd.Timestamp(last_target)])
    ref = [i for i in range(WINDOW - 1, len(days), every) if first - DAYS_AHEAD <= i < last]
    weather = uk.drop_duplicates(["region", "date"]).sort_values("date")
    holidays = uk[uk["is_holiday"]].drop_duplicates(["nation", "date"]).sort_values("date")
    return {
        "days": days.strftime("%Y-%m-%d").tolist(),
        "referenceDays": days[ref].strftime("%Y-%m-%d").tolist(),
        "weather": {
            region: [{"temp_c": round(float(t), 1), "condition": c} for t, c in zip(part["temperature_c"], part["weather"])]
            for region, part in weather.groupby("region", observed=True)
        },
        "holidays": {
            nation: [{"date": f"{d:%Y-%m-%d}", "name": n} for d, n in zip(part["date"], part["holiday"])]
            for nation, part in holidays.groupby("nation", observed=True)
        },
        "series": [
            {"place": place, "fuel": fuel, "region": part["region"].iloc[0], "nation": part["nation"].iloc[0], "sales": part["sales"].tolist()}
            for (place, fuel), part in uk.groupby(SERIES, observed=True, sort=True)
        ],
    }  # fmt: skip


def run_formula(uk, period):
    folder = PRIVATE / "formula"
    folder.mkdir(parents=True, exist_ok=True)
    source, answer = folder / "input.json", folder / "output.csv"
    source.write_text(json.dumps(engine_input(uk, *limits(period))), encoding="utf-8")
    command = [shutil.which("pnpm"), "--filter", "@venzini/api", "exec", "tsx", "test/backtest/run-formula-on-uk.ts"]
    subprocess.run([*command, str(source), str(answer)], cwd=ML.parent, check=True)
    table = pd.read_csv(answer, parse_dates=["reference_day"])
    numbers = [c for c in table.columns if c not in KEYS]
    table = table.astype({**dict.fromkeys(SERIES, "category"), **dict.fromkeys(numbers, "int32"), "days_ahead": "int8"})
    FORMULA_FILE.parent.mkdir(parents=True, exist_ok=True)
    table.to_parquet(FORMULA_FILE, index=False, compression="zstd")
    return table


if __name__ == "__main__":
    from final_test import TEST, open_test

    print(f"{len(run_formula(open_test(), TEST)):,} forecast days in {FORMULA_FILE}")
