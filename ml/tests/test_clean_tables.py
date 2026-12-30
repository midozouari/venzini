"""The finished tables. The UK one is on GitHub; the Ecuador one only exists on the computer that built it."""

import pandas as pd
import pytest

from build import ECUADOR_FILE, PUBLIC_UK_FILE, UK_FILE
from uk import FIRST_DAY, LAST_DAY, NATIONS, SERIES, check_complete


@pytest.fixture(scope="module")
def uk():
    file = UK_FILE if UK_FILE.exists() else PUBLIC_UK_FILE
    if not file.exists():
        pytest.skip("build the tables first: python ml/src/build.py")
    return pd.read_parquet(file)


def test_uk_size_and_no_missing_day(uk):
    assert len(uk) == 857_472
    assert uk["place_id"].nunique() == 176 and set(uk["fuel_type_id"]) == {"P95", "DIESEL"}
    assert check_complete(uk, SERIES, FIRST_DAY, LAST_DAY) == 2436  # also refuses duplicates


def test_uk_codes(uk):
    codes = set(uk["place_id"])
    assert "TLI52" in codes and "TLI58" not in codes
    assert sum(code.startswith("TLG") for code in codes) == 14


def test_uk_has_no_future_price_or_traffic(uk):
    assert ((uk["date"] - uk["price_date"]).dt.days >= 1).all()
    age = (uk["date"] - uk["traffic_date"]).dt.days.dropna()
    assert age.min() >= 4 and age.max() <= 38


def test_traffic_is_empty_for_northern_ireland(uk):
    assert uk.loc[uk["nation"] == NATIONS["TLN"], ["traffic_all", "traffic_date"]].isna().all().all()


def test_unusual_days_are_marked_not_removed(uk):
    storm = uk[(uk["date"] == "2025-01-24") & uk["is_unusual"].fillna(False)]
    assert len(storm) == 14 and set(storm["unusual_reason"]) == {"storm_eowyn"}


def test_ecuador():
    if not ECUADOR_FILE.exists():
        pytest.skip("the Ecuador table is private")
    table = pd.read_parquet(ECUADOR_FILE)
    assert len(table) == 54 * 1688 and not table.duplicated(["place_id", "date"]).any()
    assert table.loc[table["is_closed"] | table["is_before_opening"], "sales"].isna().all()
    assert table.loc[table["date"].dt.strftime("%m-%d") == "12-25", "sales"].isna().all()
