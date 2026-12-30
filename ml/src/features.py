"""The inputs of the forecast models. Each one is known at the end of the reference day.

The reference day is the last day with known sales. From it we forecast the next 7 days (`days_ahead` 1 to 7).
The model predicts a RATIO: sales of the target day / average sales of the 28 days up to the reference day.
"""

import numpy as np
import pandas as pd

from periods import in_christmas
from uk import SERIES

WINDOW, DAYS_AHEAD = 28, 7
# Two settings of the country. 0 = Monday ... 6 = Sunday.
FIRST_WORKING_DAY = 0
WEEKEND = (5, 6)
NEAR = 5  # days_to_holiday and days_since_holiday stop at 5: "no holiday near"

# name: (group, meaning, source, when it is known)
AFTER = "at the end of the reference day"
INPUTS = {
    "days_ahead": ("always", "Days between the reference day and the target day, 1 to 7", "calendar", "always"),
    "is_diesel": ("always", "1 = diesel, 0 = petrol", "fuel type", "always"),
    **{
        f"same_weekday_{k}": ("sales", f"Sales of the same weekday, {k} week(s) before the target day (ratio)", "sales", AFTER)
        for k in range(1, 5)
    },
    "last_7_days": ("sales", "Average sales of the last 7 days (ratio)", "sales", AFTER),
    "last_day": ("sales", "Sales of the reference day (ratio)", "sales", AFTER),
    "variation": ("sales", "How much the sales vary: standard deviation of the 28 days (ratio)", "sales", AFTER),
    "stock_pct": ("stock", "Stock at the end of the reference day, % of a full tank", "stock", AFTER),
    "stock_vs_28_days": ("stock", "Stock minus its average of 28 days, in points of %", "stock", AFTER),
    "deliveries_7_days": ("deliveries", "Average deliveries of the last 7 days (ratio to the average sales)", "deliveries", AFTER),
    "temperature_vs_28_days": ("weather", "Temperature of the target day minus the average of the last 28 days, °C", "weather", "as a weather forecast (1)"),
    "rain_mm": ("weather", "Rain of the target day, mm", "weather", "as a weather forecast (1)"),
    "wind_kmh": ("weather", "Strongest wind of the target day, km/h", "weather", "as a weather forecast (1)"),
    "weekday": ("calendar", "Weekday of the target day, 0 = first working day of the week", "calendar", "always"),
    "is_weekend": ("calendar", "1 = the target day is in the weekend (a setting of the country)", "calendar", "always"),
    "season_sin": ("calendar", "Time of the year, first number of a circle (31 Dec is next to 1 Jan)", "calendar", "always"),
    "season_cos": ("calendar", "Time of the year, second number of the circle", "calendar", "always"),
    "is_holiday": ("calendar", "1 = the target day is a holiday", "calendar", "always"),
    "days_to_holiday": ("calendar", "Days from the target day to the next holiday, 5 = 5 or more", "calendar", "always"),
    "days_since_holiday": ("calendar", "Days since the last holiday before the target day, 5 = 5 or more", "calendar", "always"),
    "christmas_day": ("calendar", "24 Dec = 1, 25 Dec = 2 ... 2 Jan = 10, other days = 0", "calendar", "always"),
    **{
        f"special_{k}": ("calendar", f"1 = the same weekday {k} week(s) before was a holiday or in 24 Dec to 2 Jan", "calendar", "always")
        for k in range(1, 5)
    },
    "price_change_7": ("price", "Change of the last published price in 7 days, %", "price", "already published"),
    "price_change_28": ("price", "Change of the last published price in 28 days, %", "price", "already published"),
    "traffic": ("traffic", "Last published road traffic (1.00 = Feb 2020)", "traffic", "already published"),
    "traffic_change": ("traffic", "The same minus the value known 28 days earlier", "traffic", "already published"),
}  # fmt: skip
ALL = list(INPUTS)
GROUPS = ["price", "traffic", "weather", "calendar", "stock", "deliveries"]


def without(*groups):
    return [name for name in ALL if INPUTS[name][0] not in groups]


VENZINI = without("price", "traffic")
# Venzini's database has the temperature, but not the rain in mm, the wind or the past stock levels.
NOT_IN_DATABASE = ["rain_mm", "wind_kmh", "stock_vs_28_days"]
# The stock and the deliveries of a UK area are averages of many stations: they move slowly. The tank of one real
# station goes from full to nearly empty, and a model trained on the averages has never seen that.
UNLIKE_A_STATION = ["stock_pct", "deliveries_7_days"]
FINAL = [name for name in VENZINI if name not in NOT_IN_DATABASE + UNLIKE_A_STATION]


def input_table():
    rows = [(name, *INPUTS[name]) for name in ALL]
    return pd.DataFrame(rows, columns=["input", "group", "meaning", "source", "known when"]).set_index("input")


def calendar_numbers(days, holidays):
    """The calendar inputs of each day. `holidays`: the holidays of the nation, as days."""
    days = pd.DatetimeIndex(days)
    number = days.to_numpy().astype("datetime64[D]").astype(int)
    holiday = np.unique(pd.DatetimeIndex(holidays).to_numpy().astype("datetime64[D]").astype(int))
    padded = np.concatenate([[-(10**6)], holiday, [10**6]])
    after = padded[np.searchsorted(padded, number, side="right")] - number
    before = number - padded[np.searchsorted(padded, number, side="left") - 1]
    christmas = in_christmas(pd.Series(days)).to_numpy()
    is_holiday = np.isin(number, holiday)
    angle = 2 * np.pi * (days.day_of_year.to_numpy() - 1) / 365.25
    return {
        "weekday": (days.day_of_week.to_numpy() - FIRST_WORKING_DAY) % 7,
        "is_weekend": np.isin(days.day_of_week, WEEKEND),
        "season_sin": np.sin(angle),
        "season_cos": np.cos(angle),
        "is_holiday": is_holiday,
        "days_to_holiday": np.minimum(after, NEAR),
        "days_since_holiday": np.minimum(before, NEAR),
        "christmas_day": np.where(christmas, np.where(days.month == 12, days.day - 23, days.day + 8), 0),
        "special": is_holiday | christmas,
    }


class Rows:
    """The rows of the models: `x` the inputs, `y` the ratio to predict, `about` what each row is about."""

    def __init__(self, x, about):
        self.x, self.about = x, about

    @property
    def y(self):
        return (self.about["sales"] / self.about["average_28"]).to_numpy("float64")

    def matrix(self, names=ALL):
        return self.x if list(names) == ALL else self.x[:, [ALL.index(n) for n in names]]

    def where(self, mask):
        return Rows(self.x[np.asarray(mask)], self.about[np.asarray(mask)].reset_index(drop=True))


def _means(values, days):
    """Average of the last `days` days up to each day, for a table (series, days). Empty at the start."""
    total = np.cumsum(np.pad(values, ((0, 0), (1, 0))), axis=1)
    out = np.full(values.shape, np.nan)
    out[:, days - 1 :] = (total[:, days:] - total[:, :-days]) / days
    return out


def make_rows(uk, calendar, first_target, last_target, every=3):
    """All the rows whose target day is in [first_target, last_target], from one reference day in `every`.

    The reference days are counted from the first day of the table, so a day is a reference day or not in all periods.
    """
    uk = uk.sort_values([*SERIES, "date"])
    days = pd.DatetimeIndex(np.sort(uk["date"].unique()))
    series = uk[[*SERIES, "nation"]].drop_duplicates(SERIES).reset_index(drop=True)
    if len(uk) != len(series) * len(days):
        raise ValueError("One row per day in each series is needed.")

    def grid(column):
        return uk[column].to_numpy("float64").reshape(len(series), len(days))

    sales, stock, temperature = grid("sales"), grid("stock_pct"), grid("temperature_c")
    price, traffic = grid("price_pence_per_l"), grid("traffic_all")
    average, warm = _means(sales, WINDOW), _means(temperature, WINDOW)
    spread = np.sqrt(np.maximum(_means(sales**2, WINDOW) - average**2, 0))
    week, stock_average, received = _means(sales, 7), _means(stock, WINDOW), _means(grid("deliveries"), 7)
    rain, wind = grid("rain_mm"), grid("wind_kmh")
    marked = np.cumsum(np.pad((grid("is_lockdown") + grid("is_fuel_panic")) > 0, ((0, 0), (1, 0))), axis=1)

    by_nation = {
        nation: calendar_numbers(days, calendar.loc[(calendar["nation"] == nation) & calendar["is_holiday"], "date"])
        for nation in series["nation"].unique()
    }
    dates = {
        name: np.stack([by_nation[nation][name] for nation in series["nation"]]).astype("float64")
        for name in next(iter(by_nation.values()))
    }

    def earlier(values, ref, gap):
        """The value `gap` days before the reference day; empty before the first day."""
        return np.where(ref >= gap, values[:, np.maximum(ref - gap, 0)], np.nan)

    first, last = days.get_indexer([pd.Timestamp(first_target), pd.Timestamp(last_target)])
    if min(first, last) < 0:
        raise ValueError("The target days must be inside the table.")
    x, about = [], []
    diesel = (series["fuel_type_id"] == "DIESEL").to_numpy("float64")[:, None]
    for ahead in range(1, DAYS_AHEAD + 1):
        ref = np.arange(WINDOW - 1, len(days), every)
        ref = ref[(ref + ahead >= first) & (ref + ahead <= last)]
        target, base = ref + ahead, average[:, ref]
        columns = {
            "days_ahead": np.full(base.shape, float(ahead)),
            "is_diesel": np.broadcast_to(diesel, base.shape),
            **{f"same_weekday_{k}": sales[:, target - 7 * k] / base for k in range(1, 5)},
            "last_7_days": week[:, ref] / base,
            "last_day": sales[:, ref] / base,
            "variation": spread[:, ref] / base,
            "stock_pct": stock[:, ref],
            "stock_vs_28_days": stock[:, ref] - stock_average[:, ref],
            "deliveries_7_days": received[:, ref] / base,
            "temperature_vs_28_days": temperature[:, target] - warm[:, ref],
            "rain_mm": rain[:, target],
            "wind_kmh": wind[:, target],
            **{name: values[:, target] for name, values in dates.items() if name != "special"},
            **{f"special_{k}": dates["special"][:, target - 7 * k] for k in range(1, 5)},
            "price_change_7": (price[:, ref] / earlier(price, ref, 7) - 1) * 100,
            "price_change_28": (price[:, ref] / earlier(price, ref, 28) - 1) * 100,
            "traffic": traffic[:, ref],
            "traffic_change": traffic[:, ref] - earlier(traffic, ref, 28),
        }
        x.append(np.stack([columns[name].ravel() for name in ALL], axis=1).astype("float32"))
        which = np.repeat(np.arange(len(series)), len(ref))
        about.append(
            pd.DataFrame(
                {
                    "place_id": series["place_id"].to_numpy()[which],
                    "fuel_type_id": series["fuel_type_id"].to_numpy()[which],
                    "reference_day": np.tile(days[ref], len(series)),
                    "target_day": np.tile(days[target], len(series)),
                    "days_ahead": np.int8(ahead),
                    "average_28": base.ravel(),
                    "sales": sales[:, target].ravel(),
                    # a lockdown or panic day among the 28 days, or between them and the target day
                    "touches_marked": (marked[:, target + 1] - marked[:, ref - WINDOW + 1]).ravel() > 0,
                }
            )
        )
    about = pd.concat(about, ignore_index=True)
    for key in ("place_id", "fuel_type_id"):
        about[key] = about[key].astype("category")
    return Rows(np.concatenate(x), about)
