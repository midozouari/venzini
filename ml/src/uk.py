"""The UK table: one row per day, area and fuel. Each function is one step of notebook 1."""

import json
from concurrent.futures import ProcessPoolExecutor

import holidays as holidays_library
import pandas as pd
from python_calamine import CalamineWorkbook

from paths import RAW
from periods import OTHER_REASONS, PANIC, in_christmas, in_lockdown
from windows import mark_unusual

FIRST_DAY, LAST_DAY = pd.Timestamp("2020-01-27"), pd.Timestamp("2026-09-27")
MAIN_FILE = "20261008_Average_road_fuel_sales_deliveries_and_stock_levels.xlsx"
AREA_FILES = [
    ("Historical_sub_regional_forecourt_metrics_2020.xlsx", "Sub-regional data 2020"),
    ("Historical_sub_regional_forecourt_metrics_2021.xlsx", "Sub-regional data 2021"),
    ("Historical_sub_regional_forecourt_metrics_2022.xlsx", "Sub-regional data 2022"),
    ("Historical_sub_regional_metrics_2023.xlsx", "Sub-regional table 2023"),
    ("Historical_sub_regional_metrics_2024.xlsx", "Sub-regional table 2024"),
    ("Historical_sub_regional_metrics_2025.xlsx", "Sub-regional table 2025"),
    (MAIN_FILE, "Sub-regional table 2026"),
]
HEADER_ROW = 8
COLUMNS = [
    "date", "weekday", "fuel", "region", "region_id", "itl2_name", "itl2", "place_name", "place_id",
    "sales", "deliveries", "stock_pct",
]  # fmt: skip
NATIONS = {"TLL": "Wales", "TLM": "Scotland", "TLN": "Northern Ireland"}  # every other region is in England
SERIES = ["place_id", "fuel_type_id"]


def to_day(values, **options):
    """Dates of every source in the same unit, so pandas can join them."""
    return pd.to_datetime(values, **options).astype("datetime64[us]")


# ---------- the areas ----------


def _read_sheet(source):
    file, sheet = source
    workbook = CalamineWorkbook.from_path(str(RAW / file))
    rows = workbook.get_sheet_by_name(sheet).to_python(skip_empty_area=False)
    assert str(rows[HEADER_ROW - 1][0]) == "Date", f"{file}: the header is not on row {HEADER_ROW}"
    assert rows[-1][0] == "Return to top of the page", f"{file}: unexpected last row"
    part, texts = pd.DataFrame(rows[HEADER_ROW:-1], columns=COLUMNS), 0
    for column in ["sales", "deliveries", "stock_pct"]:
        texts += part[column].map(lambda v: isinstance(v, str)).sum()
        part[column] = pd.to_numeric(part[column])
    part["date"] = to_day(part["date"])
    return part, texts


def read_areas(steps):
    """Reads the 7 sheets. The header is on row 8; the last row is a link, not data."""
    parts, text_values = [], 0
    with ProcessPoolExecutor(max_workers=4) as pool:
        for (_, sheet), (part, texts) in zip(AREA_FILES, pool.map(_read_sheet, AREA_FILES)):
            parts.append(part)
            text_values += texts
            steps.add(f"read {sheet}", "header on row 8, last row is a link", rows_out=len(part))
    areas = pd.concat(parts, ignore_index=True)
    steps.add(
        "all small-area rows", "the 7 sheets together; one delivery of 2022 was the text '0', now the number 0",
        rows_in=len(areas), marked=text_values, rows_out=len(areas),
    )  # fmt: skip
    return areas


def has_right_parent(areas):
    """An area code (ITL3) must start with the code of its parent (ITL2)."""
    return pd.Series([a.startswith(b) for a, b in zip(areas["place_id"], areas["itl2"])], index=areas.index)


def compare_versions(areas):
    """The two versions of the seven West Midlands areas, side by side: they are not copies."""
    right = has_right_parent(areas)
    key = ["place_id", "date", "fuel"]
    both = areas[right].merge(areas[~right], on=key, suffixes=("", "_second"))
    both["difference_percent"] = (both["sales_second"] / both["sales"] - 1).abs() * 100
    both["same"] = (both["sales_second"] == both["sales"]) * 100.0
    by_area = both.groupby(["place_id", "place_name"])
    out = by_area[["sales", "sales_second"]].mean().round()
    out["difference_percent"] = by_area["difference_percent"].median().round(1)
    out["identical_percent"] = by_area["same"].mean().round(1)
    out["correlation"] = by_area[["sales", "sales_second"]].apply(lambda t: t["sales"].corr(t["sales_second"])).round(3)
    return out


def keep_right_parent(areas, steps):
    """Seven West Midlands areas are there twice, the second time (another average) under the parent TLG3."""
    kept = areas[has_right_parent(areas)].reset_index(drop=True)
    steps.add(
        "West Midlands rule",
        "keep a row only when its area code (ITL3) starts with its parent code (ITL2); the removed rows are not copies: "
        "they are another average of the same areas, usually higher",
        rows_in=len(areas), removed=len(areas) - len(kept), rows_out=len(kept),
    )  # fmt: skip
    return kept


def keep_one_barking(areas, steps):
    """The same place has two codes. TLI52 is complete; TLI58 stops on 28 Oct 2020."""
    kept = areas[areas["place_id"] != "TLI58"].reset_index(drop=True)
    steps.add(
        "Barking & Dagenham and Havering", "TLI58 is a second, partial series of the area TLI52 (complete)",
        rows_in=len(areas), removed=len(areas) - len(kept), rows_out=len(kept),
    )  # fmt: skip
    return kept


def check_and_drop_total(areas, steps):
    """Total is only a check: petrol + diesel = total, within 1 litre (rounding)."""
    wide = areas.pivot(index=["date", "place_id"], columns="fuel", values="sales")
    difference = (wide["Petrol"] + wide["Diesel"] - wide["Total"]).abs()
    assert difference.max() <= 1, "petrol + diesel is not the total"
    kept = areas[areas["fuel"] != "Total"].copy()
    kept["fuel_type_id"] = kept.pop("fuel").map({"Petrol": "P95", "Diesel": "DIESEL"})
    kept = kept.sort_values([*SERIES, "date"]).reset_index(drop=True)
    steps.add(
        "petrol and diesel only", "Total is used as a check only: petrol + diesel = total, within 1 litre",
        rows_in=len(areas), removed=len(areas) - len(kept), rows_out=len(kept),
        largest_difference_litres=float(difference.max()),
    )  # fmt: skip
    return kept


def check_complete(table, keys, first_day, last_day):
    """No duplicate and no missing day, in every series."""
    assert not table.duplicated([*keys, "date"]).any(), "duplicate rows"
    days = (last_day - first_day).days + 1
    per_series = table.groupby(keys, observed=True)["date"].agg(["min", "max", "size"])
    assert (per_series["size"] == days).all(), "a day is missing"
    assert (per_series["min"] == first_day).all() and (per_series["max"] == last_day).all()
    return days


# ---------- the other sources ----------

CLEAR, CLOUDY = {0, 1}, {2, 3, 45, 48}


def condition(code):
    """The weather code (WMO) as one of the three conditions of Venzini. Everything that falls (snow too) is rain."""
    return "sunny" if code in CLEAR else "cloudy" if code in CLOUDY else "rain"


def load_weather():
    parts = []
    for file in sorted((RAW / "weather").glob("TL?.json")):
        daily = pd.DataFrame(json.loads(file.read_text(encoding="utf-8"))["daily"])
        parts.append(daily.assign(region_id=file.stem))
    weather = pd.concat(parts, ignore_index=True)
    weather["date"] = to_day(weather.pop("time"))
    weather["weather"] = weather["weather_code"].map(condition)
    return weather.rename(
        columns={
            "temperature_2m_mean": "temperature_c",
            "precipitation_sum": "rain_mm",
            "wind_speed_10m_max": "wind_kmh",
        }
    )


LISTS = {
    "England": ("england-and-wales", "ENG"),
    "Wales": ("england-and-wales", "WLS"),
    "Scotland": ("scotland", "SCT"),
    "Northern Ireland": ("northern-ireland", "NIR"),
}


def load_uk_holidays():
    """The GOV.UK lists. They start in 2021: 2020 comes from the Python library "holidays".

    GOV.UK never lists a weekend day (it lists the weekday off instead), so the weekend days of the library are left
    out. Returns the table and the differences between both on the common years, 2021 to 2026.
    """
    official = json.loads((RAW / "bank-holidays" / "bank-holidays.json").read_text(encoding="utf-8"))
    rows, differences = [], []
    for nation, (gov_list, code) in LISTS.items():
        gov = {pd.Timestamp(e["date"]): e["title"] for e in official[gov_list]["events"]}
        library = holidays_library.country_holidays("GB", subdiv=code, years=range(2020, 2027))
        library = {pd.Timestamp(day): name for day, name in library.items()}
        common = {d for d in library if d.year >= 2021}
        gov_common = {d for d in gov if 2021 <= d.year <= 2026}
        for day in sorted(common ^ gov_common):
            only_in = "library" if day in common else "GOV.UK"
            name = library.get(day) or gov.get(day)
            differences.append((nation, day, day.day_name(), name, only_in))
        year_2020 = {d: n.replace(" (observed)", "") for d, n in library.items() if d.year == 2020 and d.weekday() < 5}
        rows += [(nation, day, name) for day, name in {**year_2020, **gov}.items()]
    table = pd.DataFrame(rows, columns=["nation", "date", "holiday"])
    table["date"] = to_day(table["date"])
    table = table[table["date"].between(FIRST_DAY, LAST_DAY)].reset_index(drop=True)
    return table, pd.DataFrame(differences, columns=["nation", "date", "weekday", "name", "only_in"])


def load_prices():
    """One row per week and fuel. The price of a Monday is known from the Tuesday."""
    raw = pd.read_csv(RAW / "CSV__2018_-__.csv", encoding="utf-8-sig")
    monday = to_day(raw["Date"], format="%d/%m/%Y")
    assert (monday.dt.weekday == 0).all(), "a price is not on a Monday"
    parts = [
        pd.DataFrame({"price_date": monday, "fuel_type_id": fuel, "price_pence_per_l": raw[column]})
        for fuel, column in [
            ("P95", "ULSP (Ultra low sulphur unleaded petrol) Pump price in pence/litre"),
            ("DIESEL", "ULSD (Ultra low sulphur diesel) Pump price in pence/litre"),
        ]
    ]
    prices = pd.concat(parts, ignore_index=True)
    prices["known_from"] = prices["price_date"] + pd.Timedelta(days=1)
    return prices


def load_traffic():
    """Road traffic of Great Britain per day, 1.00 = the same weekday in the first week of February 2020."""
    book = CalamineWorkbook.from_path(str(RAW / "domestic-transport-use-by-mode-statistics.ods"))
    rows = book.get_sheet_by_name("Transport_use_(GB)").to_python(skip_empty_area=False)
    table = pd.DataFrame([r[:6] for r in rows[5:]], columns=["traffic_date", "weekday", "cars", "vans", "hgv", "all"])
    table["traffic_date"] = to_day(table["traffic_date"])
    values = {f"traffic_{c}": pd.to_numeric(table[c]) for c in ["all", "cars", "hgv"]}
    return pd.DataFrame({"traffic_date": table["traffic_date"], **values})


def second_thursday(month):
    first = month.replace(day=1)
    return first + pd.Timedelta(days=(3 - first.weekday()) % 7 + 7)


def add_known_from(traffic):
    """When each traffic day could be known.

    The file is published on the second Thursday of the month and stops on the Monday before (cover of the file:
    10 Dec 2026 with data to 7 Dec, next one 14 Jan 2027). We use a publication from the day after it.
    """
    months = pd.date_range(traffic["traffic_date"].min().replace(day=1), traffic["traffic_date"].max(), freq="MS")
    published = pd.DataFrame({"published": [second_thursday(m) for m in months]})
    published["published"] = to_day(published["published"])
    published["last_day_inside"] = published["published"] - pd.Timedelta(days=3)
    out = pd.merge_asof(
        traffic.sort_values("traffic_date"), published,
        left_on="traffic_date", right_on="last_day_inside", direction="forward",
    )  # fmt: skip
    out["known_from"] = out["published"] + pd.Timedelta(days=1)
    return out.drop(columns=["published", "last_day_inside"])


# ---------- joining, without any future data ----------


def join_known(table, source, by=None):
    """Adds the latest row of `source` that was already known on each day (`known_from` <= date)."""
    left = table.assign(_order=range(len(table))).sort_values("date", kind="stable")
    right = source.dropna(subset=["known_from"]).sort_values(["known_from", *(c for c in source if c.endswith("_date"))])
    joined = pd.merge_asof(left, right, left_on="date", right_on="known_from", by=by, direction="backward")
    return joined.sort_values("_order").drop(columns=["_order", "known_from"]).reset_index(drop=True)


def join_sources(table, steps):
    rows = len(table)
    table = table.assign(nation=table["region_id"].map(NATIONS).fillna("England"))

    weather = load_weather()
    table = table.merge(weather, on=["date", "region_id"], how="left", validate="many_to_one")
    assert table["temperature_c"].notna().all(), "weather is missing"
    steps.add("join weather", "by day and region", rows_in=rows, rows_out=len(table), weather_rows=len(weather))

    days_off, _ = load_uk_holidays()
    table = table.merge(days_off, on=["date", "nation"], how="left", validate="many_to_one")
    table["is_holiday"] = table["holiday"].notna()
    steps.add("join holidays", "by day and nation", rows_in=rows, marked=table["is_holiday"].sum(), rows_out=len(table))

    prices = load_prices()
    table = join_known(table, prices, by="fuel_type_id")
    steps.add(
        "join prices", "by fuel; the price of a Monday is used from the Tuesday",
        rows_in=rows, rows_out=len(table), weeks=prices["price_date"].nunique(),
    )  # fmt: skip

    traffic = load_traffic()
    table = join_known(table, add_known_from(traffic))
    outside = table["nation"] == "Northern Ireland"  # the traffic numbers are for Great Britain only
    table.loc[outside, ["traffic_all", "traffic_cars", "traffic_hgv"]] = float("nan")
    table.loc[outside, "traffic_date"] = pd.NaT
    age = (table["date"] - table["traffic_date"]).dt.days
    steps.add(
        "join traffic", "the last day already published; empty for Northern Ireland and before the first publication",
        rows_in=rows, rows_out=len(table), traffic_days=len(traffic), empty_rows=int(table["traffic_all"].isna().sum()),
        age_days_min=int(age.min()), age_days_max=int(age.max()),
    )  # fmt: skip
    assert len(table) == rows
    return table


# ---------- marks ----------


def mark_days(table, steps):
    """Marks the special days. No row is deleted."""
    date, nation = table["date"], table["nation"]
    table = table.assign(
        is_lockdown=in_lockdown(date, nation),
        is_fuel_panic=date.between(*PANIC),
        is_christmas_new_year=in_christmas(date),
        is_unusual=mark_unusual(table, SERIES),
    )
    known = table["is_lockdown"] | table["is_fuel_panic"] | table["is_christmas_new_year"]
    unusual = table["is_unusual"].fillna(False).astype(bool)
    table["is_other_unusual"] = unusual & ~known

    reason = pd.Series(pd.NA, index=table.index, dtype="string")
    reason[table["is_other_unusual"]] = "unknown"
    for day, nations, name, _ in OTHER_REASONS:
        here = table["is_other_unusual"] & (date == day) & (nation.isin(nations) if nations else True)
        reason[here] = name
    # The most precise reason wins: a Christmas inside a lockdown is a Christmas.
    for column in ["is_lockdown", "is_fuel_panic", "is_christmas_new_year"]:
        reason[unusual & table[column]] = column.removeprefix("is_")
    table["unusual_reason"] = reason

    rows = len(table)
    for column, why in {
        "is_lockdown": "the law said 'stay at home' in this nation",
        "is_fuel_panic": "23 Sep to 3 Oct 2021, sheet Highlights",
        "is_christmas_new_year": "24 December to 2 January",
        "is_unusual": "under 30% or over 200% of the median of the 28 days before",
        "is_other_unusual": "unusual, outside the three periods above",
    }.items():
        steps.add(f"mark {column}", why, rows_in=rows, removed=0, marked=table[column].sum(), rows_out=rows)
    steps.add(
        "reasons of the unusual days", "the reason is 'unknown' when we found none", rows_in=rows, rows_out=rows,
        reasons={k: int(v) for k, v in reason.value_counts().items()},
    )  # fmt: skip
    return table


FINAL = [
    "date", "weekday", "place_id", "place_name", "region_id", "region", "nation", "fuel_type_id",
    "sales", "deliveries", "stock_pct",
    "temperature_c", "rain_mm", "wind_kmh", "weather_code", "weather",
    "holiday", "is_holiday", "price_pence_per_l", "price_date",
    "traffic_all", "traffic_cars", "traffic_hgv", "traffic_date",
    "is_lockdown", "is_fuel_panic", "is_christmas_new_year", "is_unusual", "is_other_unusual", "unusual_reason",
]  # fmt: skip


def small_types(table):
    """Smaller types, so the file stays small. Text columns with few values become categories."""
    out = table[[c for c in FINAL if c in table]].copy()
    for column in ["sales", "deliveries", "weather_code"]:
        if column in out and out[column].notna().all() and (out[column] % 1 == 0).all():
            out[column] = out[column].astype("int32")
    for column in ["temperature_c", "rain_mm", "wind_kmh", "price_pence_per_l", "stock_pct"]:
        if column in out:
            out[column] = out[column].astype("float64").round(2).astype("float32")
    for column in ["traffic_all", "traffic_cars", "traffic_hgv"]:
        if column in out:
            out[column] = out[column].astype("float32")
    for column in out.select_dtypes(["object", "string"]).columns:
        out[column] = out[column].astype("category")
    return out


def build_uk(steps):
    areas = read_areas(steps)
    areas = keep_right_parent(areas, steps)
    areas = keep_one_barking(areas, steps)
    table = check_and_drop_total(areas, steps)
    check_complete(table, SERIES, FIRST_DAY, LAST_DAY)
    table = join_sources(table, steps)
    return small_types(mark_days(table, steps))
