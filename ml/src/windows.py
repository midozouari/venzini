"""Numbers made from the days BEFORE a day: never the same day, never a later one."""


def prior_window(table, keys, column, how, days=28, min_days=28):
    """The mean or median of `column` over the `days` days before each row, series by series.

    The table must have one row per day in each series (no missing day) and be sorted by day.
    `shift(1)` moves everything one day down first, so the day itself is never inside its own window.
    """

    def one_series(values):
        window = values.shift(1).rolling(days, min_periods=min_days)
        return window.median() if how == "median" else window.mean()

    return table.groupby(keys, observed=True, sort=False)[column].transform(one_series)


def mark_unusual(table, keys, column="sales", min_days=28):
    """True when a day is under 30% or over 200% of the median of the 28 days before; empty when there is no median."""
    ratio = table[column] / prior_window(table, keys, column, "median", min_days=min_days)
    return ((ratio < 0.3) | (ratio > 2)).astype("boolean").mask(ratio.isna())
