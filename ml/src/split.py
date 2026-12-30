"""The periods of Phase 9. The days are never mixed, and the final test stays closed until task P9-T4.

A forecast belongs to a period by its TARGET day (the day that we forecast), not by the day when we make it.
"""

import pandas as pd

from build import PUBLIC_UK_FILE

PERIODS = {
    "training": ("2020-02-24", "2024-12-31"),  # 24 Feb 2020: the first day with 28 days before it
    "choice": ("2025-01-01", "2025-06-30"),
    "range_check": ("2025-07-01", "2025-12-31"),
    "all_2025": ("2025-01-01", "2025-12-31"),
    "training_and_2025": ("2020-02-24", "2025-12-31"),  # only to train the final model again
    "final_test": ("2026-01-01", "2026-09-27"),
}
CLOSED = "final_test"
FIRST_CLOSED_DAY = pd.Timestamp(PERIODS[CLOSED][0])


def limits(period):
    """First and last day of a period: a name of PERIODS, or a pair of days. A pair can never reach 2026."""
    if isinstance(period, str):
        first, last = PERIODS[period]
        return pd.Timestamp(first), pd.Timestamp(last)
    first, last = map(pd.Timestamp, period)
    if last >= FIRST_CLOSED_DAY:
        raise ValueError(f"The days from {FIRST_CLOSED_DAY:%d %b %Y} are closed. Only the name '{CLOSED}' opens them.")
    return first, last


def days_of(table, period, column="target_day"):
    """The rows of `table` whose target day is inside the period."""
    first, last = limits(period)
    return table[table[column].between(first, last)]


def load_uk(until="all_2025"):
    """The UK table from its first day to the last day of a period. The days after it are not even read."""
    _, last = limits(until)
    return pd.read_parquet(PUBLIC_UK_FILE, filters=[("date", "<=", last)])


def load_calendar():
    """The bank holidays of each nation, 2026 included: a calendar is known long before. No sales in it."""
    table = pd.read_parquet(PUBLIC_UK_FILE, columns=["date", "nation", "is_holiday"])
    return table.drop_duplicates(["nation", "date"]).reset_index(drop=True)
