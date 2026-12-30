"""Places that the model has never seen (P9-T4): UK regions left out of the training, and the shops of Ecuador."""

import numpy as np
import pandas as pd

from ecuador import MIN_OPEN_DAYS
from features import ALL, DAYS_AHEAD, WINDOW, Rows, calendar_numbers
from paths import CLEAN, REHEARSAL

# Three groups of 4 regions, mixed in size: 58, 59 and 59 areas. Fixed before the test.
REGION_GROUPS = {
    "A": ["London", "West Midlands", "Wales", "Yorkshire and The Humber"],
    "B": ["South East", "East", "East Midlands", "Northern Ireland"],
    "C": ["Scotland", "North West", "South West", "North East"],
}
LAST = 2016 - REHEARSAL  # the last year that a model may learn from in Ecuador
ECUADOR_LEARN = ("2013-01-01", f"{LAST}-12-31")
ECUADOR_TEST = (f"{LAST + 1}-01-01", f"{LAST + 1}-08-15")
WIN = 0.05  # the mix with Ecuador helps only if it wins at least 0.05 points of MAPE


def in_regions(about, region_of, regions):
    """True for the rows of these regions. `region_of`: place_id -> region."""
    region = about["place_id"].astype(str).map(region_of)
    if region.isna().any():
        raise ValueError("A place without a region.")
    return region.isin(regions).to_numpy()


def load_ecuador():
    """The private table, until the last test day."""
    return pd.read_parquet(CLEAN / "ecuador_daily.parquet", filters=[("date", "<=", pd.Timestamp(ECUADOR_TEST[1]))])


def ecuador_rows(shops, first_target, last_target, every=3):
    """The same inputs as features.make_rows, for shops that are closed some days.

    - The averages use the open days only: at least 21 of the 28 days, and at least one of the last 7.
    - A closed day is replaced by the last open day of the same weekday before it, for `last_day` and `same_weekday_k`.
    - A row whose target day is closed is left out. Temperature, stock, prices and traffic are empty; `is_diesel` is 0.
    """
    first_target, last_target = pd.Timestamp(first_target), pd.Timestamp(last_target)
    x, about = [], []
    for place, shop in shops.sort_values("date").groupby("place_id", observed=True):
        days = pd.DatetimeIndex(shop["date"])
        if (np.diff(days) != np.timedelta64(1, "D")).any():
            raise ValueError("One row per day in each shop is needed.")
        sales = shop["sales"].astype("float64").reset_index(drop=True)
        average = sales.rolling(WINDOW, min_periods=MIN_OPEN_DAYS).mean().to_numpy()
        spread = sales.rolling(WINDOW, min_periods=MIN_OPEN_DAYS).std(ddof=0).to_numpy()
        week = sales.rolling(7, min_periods=1).mean().to_numpy()
        filled = sales.groupby(np.arange(len(sales)) % 7).ffill().to_numpy()
        sales = sales.to_numpy()
        dates = calendar_numbers(days, days[shop["is_holiday"].to_numpy()])
        for ahead in range(1, DAYS_AHEAD + 1):
            ref = np.arange(WINDOW - 1, len(days) - ahead, every)
            target = ref + ahead
            past = np.stack([filled[target - 7 * k] for k in range(1, 5)])
            good = (days[target] >= first_target) & (days[target] <= last_target) & ~np.isnan(sales[target])
            good &= ~np.isnan(average[ref] + week[ref] + filled[ref] + past.sum(axis=0))
            ref, target, past = ref[good], target[good], past[:, good]
            base = average[ref]
            columns = {
                "days_ahead": np.full(len(ref), float(ahead)),
                "is_diesel": np.zeros(len(ref)),
                **{f"same_weekday_{k}": past[k - 1] / base for k in range(1, 5)},
                "last_7_days": week[ref] / base,
                "last_day": filled[ref] / base,
                "variation": spread[ref] / base,
                **{name: values[target] for name, values in dates.items() if name != "special"},
                **{f"special_{k}": dates["special"][target - 7 * k] for k in range(1, 5)},
            }
            empty = np.full(len(ref), np.nan)
            x.append(np.stack([columns.get(name, empty) for name in ALL], axis=1).astype("float32"))
            about.append(
                pd.DataFrame(
                    {
                        "place_id": place, "fuel_type_id": "SHOP", "reference_day": days[ref], "target_day": days[target],
                        "days_ahead": ahead, "average_28": base, "sales": sales[target],
                    }
                )
            )  # fmt: skip
    return Rows(np.concatenate(x), pd.concat(about, ignore_index=True))


def together(first, second):
    """Two sets of rows as one."""
    about = [r.about.astype({"place_id": "str", "fuel_type_id": "str"}) for r in (first, second)]
    return Rows(np.concatenate([first.x, second.x]), pd.concat(about, ignore_index=True))
