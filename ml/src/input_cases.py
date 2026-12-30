"""Real rows of the 22 inputs, to check that TypeScript calculates the same numbers: python ml/src/input_cases.py

Four UK series (England, Scotland, Wales, Northern Ireland; both fuels) and eight reference days of 2025: ordinary
weeks, Easter, the bank holidays of May and August, Christmas and the New Year. Written once to ml/models/input-cases.json, with
everything the inputs are calculated from.
"""

import json

import pandas as pd

from features import DAYS_AHEAD, FINAL, WINDOW, make_rows
from paths import MODELS
from saved_model import VERSION
from split import load_calendar, load_uk
from uk import SERIES

FILE = MODELS / "input-cases.json"
REFERENCE_DAYS = ["2025-02-12", "2025-04-16", "2025-05-04", "2025-06-30", "2025-08-22", "2025-10-19", "2025-12-22", "2025-01-08"]
FIRST_DAY = "2024-11-01"


def chosen_series(uk):
    """The first area of each nation, petrol and diesel in turn."""
    places = uk.drop_duplicates("nation").sort_values("nation")["place_id"]
    return [(place, ["P95", "DIESEL"][i % 2]) for i, place in enumerate(places)]


def cases():
    uk = load_uk()
    uk = uk[uk["date"] >= FIRST_DAY]
    keep = pd.concat([uk[(uk["place_id"] == p) & (uk["fuel_type_id"] == f)] for p, f in chosen_series(uk)])
    for key in SERIES:
        keep[key] = keep[key].astype(str)
    calendar = load_calendar()
    rows = make_rows(keep, calendar, REFERENCE_DAYS[-1], "2025-12-31", every=1)
    x = pd.DataFrame(rows.matrix(FINAL).astype("float64"), columns=FINAL)
    out = []
    for (place, fuel), part in keep.groupby(SERIES):
        part = part.set_index("date").sort_index()
        nation = part["nation"].iloc[0]
        holidays = calendar.loc[(calendar["nation"] == nation) & calendar["is_holiday"], "date"]
        for day in map(pd.Timestamp, REFERENCE_DAYS):
            first, last = day - pd.Timedelta(days=WINDOW - 1), day + pd.Timedelta(days=DAYS_AHEAD)
            about = rows.about
            mine = (about["place_id"] == place) & (about["fuel_type_id"] == fuel) & (about["reference_day"] == day)
            expected = x[mine.to_numpy() & (about["target_day"] <= last).to_numpy()].sort_values("days_ahead")
            near = holidays[holidays.between(first - pd.Timedelta(days=10), last + pd.Timedelta(days=10))]
            out.append(
                {
                    "nation": str(nation),
                    "fuel": fuel,
                    "reference_day": f"{day:%Y-%m-%d}",
                    "sales": part.loc[first:day, "sales"].tolist(),
                    "temperature": part.loc[first:last, "temperature_c"].astype(float).tolist(),
                    "holidays": sorted(f"{d:%Y-%m-%d}" for d in near.unique()),
                    "expected": expected.to_numpy().tolist(),
                }
            )
    return out


if __name__ == "__main__":
    all_cases = cases()
    head = json.dumps({"version": VERSION, "inputs": FINAL}, indent=2)[:-2]
    lines = ",\n".join("    " + json.dumps(case) for case in all_cases)
    FILE.write_text(f'{head},\n  "cases": [\n{lines}\n  ]\n}}\n', "utf-8", newline="\n")
    print(len(all_cases), "cases,", sum(len(c["expected"]) for c in all_cases), "rows,", FILE.stat().st_size // 1000, "kB")
