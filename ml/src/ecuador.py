"""The Ecuador table (Favorita shops): total sales per shop and day. Never on GitHub, not one row of it."""

import zipfile

import pandas as pd

from paths import RAW
from periods import in_christmas
from windows import mark_unusual

ZIP = RAW / "store-sales-time-series-forecasting.zip"
SERIES = ["place_id"]
MIN_OPEN_DAYS = 21  # a shop is closed some days: 21 open days of the 28 are enough for an average


def _read(name, **options):
    with zipfile.ZipFile(ZIP) as archive, archive.open(name) as file:
        return pd.read_csv(file, **options)


def read_daily_sales(steps):
    """Adds up the product families: one number per shop and day."""
    raw = _read("train.csv", usecols=["date", "store_nbr", "sales"], parse_dates=["date"])
    daily = raw.groupby(["store_nbr", "date"], as_index=False)["sales"].sum()
    steps.add(
        "read Favorita", "33 product families added up per shop and day",
        rows_in=len(raw), rows_out=len(daily), shops=daily["store_nbr"].nunique(), days=daily["date"].nunique(),
    )  # fmt: skip
    return daily


def add_missing_days(daily, steps):
    """The four 25 December are not in the file. We add them without sales, so the calendar has no hole."""
    days = pd.date_range(daily["date"].min(), daily["date"].max())
    missing = days.difference(pd.DatetimeIndex(daily["date"].unique()))
    assert [d.strftime("%m-%d") for d in missing] == ["12-25"] * 4, "other days are missing"
    full = pd.MultiIndex.from_product([sorted(daily["store_nbr"].unique()), days], names=["store_nbr", "date"])
    table = daily.set_index(["store_nbr", "date"]).reindex(full).reset_index()
    steps.add(
        "add the four 25 December", "every shop is closed that day; sales stay empty, nothing is invented",
        rows_in=len(daily), marked=len(table) - len(daily), rows_out=len(table),
    )  # fmt: skip
    return table


def mark_closed(table, steps):
    """Zero sales = closed. Before the first sale of a shop = not open yet. Their sales become empty, not 0."""
    first_sale = table[table["sales"] > 0].groupby("store_nbr")["date"].min()
    # 1 January 2013 is the first day of the file and a day off: a shop that sells from the 2nd was just closed.
    first_sale = first_sale.where(first_sale > "2013-01-02", table["date"].min())
    before = table["date"] < table["store_nbr"].map(first_sale)
    closed = (table["sales"].fillna(0) == 0) & ~before
    out = table.assign(is_before_opening=before, is_closed=closed)
    out["sales"] = out["sales"].mask(before | closed)
    for column, why in [("is_before_opening", "days before the first sale"), ("is_closed", "no sale at all that day")]:
        steps.add(f"mark {column}", why, rows_in=len(out), removed=0, marked=out[column].sum(), rows_out=len(out))
    return out


def load_days_off():
    """holidays_events.csv, cleaned: (days off, events).

    - `transferred` = True: the holiday was moved, so this day was a normal working day: left out. The day off itself
      is another row, of type "Transfer".
    - "Work Day": a Saturday worked to pay back a bridge day: not a day off.
    - "Event" (football, Black Friday, the earthquake of 2016): not a day off, kept in its own column.
    """
    raw = _read("holidays_events.csv", parse_dates=["date"])
    real = raw[~raw["transferred"]]
    return real[~real["type"].isin(["Work Day", "Event"])], real[real["type"] == "Event"]


def join_days_off(table, steps):
    shops = _read("stores.csv").set_index("store_nbr")
    table = table.assign(
        place_name="Shop " + table["store_nbr"].astype(str),
        place_id="EC-" + table["store_nbr"].astype(str).str.zfill(2),
        city=table["store_nbr"].map(shops["city"]),
        region=table["store_nbr"].map(shops["state"]),
        nation="Ecuador",
        weekday=table["date"].dt.day_name(),
    )
    days_off, events = load_days_off()
    names = []
    for locale, column in [("National", "nation"), ("Regional", "region"), ("Local", "city")]:
        part = days_off[days_off["locale"] == locale]
        text = part.groupby(["date", "locale_name"])["description"].agg(" / ".join)
        keys = pd.MultiIndex.from_arrays([table["date"], table[column]])
        names.append(pd.Series(text.reindex(keys).to_numpy(), index=table.index))
    table["holiday"] = names[0].fillna(names[1]).fillna(names[2])
    table["is_holiday"] = table["holiday"].notna()
    table["event"] = table["date"].map(events.groupby("date")["description"].agg(" / ".join))
    steps.add(
        "join days off", "national, regional or local; a transferred day counts on its new date only",
        rows_in=len(table), marked=table["is_holiday"].sum(), rows_out=len(table),
    )  # fmt: skip
    return table


def mark_days(table, steps):
    table = table.assign(
        is_christmas_new_year=in_christmas(table["date"]), is_unusual=mark_unusual(table, SERIES, min_days=MIN_OPEN_DAYS)
    )
    for column, why in [
        ("is_christmas_new_year", "24 December to 2 January"),
        ("is_unusual", "under 30% or over 200% of the median of the open days among the 28 days before"),
    ]:
        steps.add(f"mark {column}", why, rows_in=len(table), removed=0, marked=table[column].sum(), rows_out=len(table))
    return table


FINAL = [
    "date", "weekday", "place_id", "place_name", "city", "region", "nation", "sales", "holiday", "is_holiday", "event",
    "is_before_opening", "is_closed", "is_christmas_new_year", "is_unusual",
]  # fmt: skip


def build_ecuador(steps):
    table = read_daily_sales(steps)
    table = add_missing_days(table, steps)
    table = mark_closed(table, steps)
    table = join_days_off(table, steps)
    return mark_days(table, steps)[FINAL]
