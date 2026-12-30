"""The calculations of notebook 2: normalization, reference error and the sales format of Venzini."""

import pandas as pd

from windows import prior_window


def add_ratios(table, keys, min_days=28):
    """Two ways to compare a day with the days before it (1.00 = like before).

    - `vs_28_days`: sales divided by the average of the 28 days before (the normalization).
    - `vs_weekday`: sales divided by the average of the same weekday in the 4 weeks before, so a quiet Sunday is
      compared with other Sundays. Only used in the charts, to see the effect of holidays and weather.
    """
    same_weekday = sum(table.groupby(keys, observed=True)["sales"].shift(7 * week) for week in range(1, 5)) / 4
    return table.assign(
        average_28=(average := prior_window(table, keys, "sales", "mean", min_days=min_days)),
        vs_28_days=table["sales"] / average,
        vs_weekday=table["sales"] / same_weekday,
    )


def reference_error(table, keys):
    """The error of the simplest forecast: "the same weekday last week". In % of the real sales, row by row."""
    last_week = table.groupby(keys, observed=True)["sales"].shift(7)
    return (table["sales"] - last_week).abs() / table["sales"] * 100


def to_sales_history(uk):
    """The UK table in the format of Venzini's SalesHistory (apps/api/prisma/schema.prisma). Nothing is stored."""
    return pd.DataFrame(
        {
            "station_id": "UK-" + uk["place_id"].astype(str),  # at most 12 characters
            "fuel_type_id": uk["fuel_type_id"].astype(str),
            "sale_date": uk["date"].dt.date,
            "litres_sold": uk["sales"].astype(int),
            "source": "real",
        }
    )
