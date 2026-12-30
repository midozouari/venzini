"""The rules of the cleaning, on small made-up tables."""

import pandas as pd

from steps import Steps
from uk import add_known_from, join_known, keep_one_barking, keep_right_parent, second_thursday
from windows import mark_unusual, prior_window


def days(first, count):
    return pd.date_range(first, periods=count)


def test_west_midlands_keeps_only_the_right_parent():
    areas = pd.DataFrame({"place_id": ["TLG31", "TLG31", "TLC11"], "itl2": ["TLG3", "TLG1", "TLC1"]})
    assert keep_right_parent(areas, Steps("t"))["itl2"].tolist() == ["TLG3", "TLC1"]


def test_barking_uses_the_code_not_the_name():
    name = "Barking & Dagenham and Havering"
    areas = pd.DataFrame({"place_id": ["TLI52", "TLI58"], "place_name": [name, name]})
    assert keep_one_barking(areas, Steps("t"))["place_id"].tolist() == ["TLI52"]


def test_window_never_uses_the_same_day_or_later():
    table = pd.DataFrame({"id": "A", "date": days("2024-01-01", 60), "sales": range(1, 61)})
    table["sales"] = table["sales"].astype(float)
    before = prior_window(table, ["id"], "sales", "mean")
    assert before[:28].isna().all()
    assert before[28] == sum(range(1, 29)) / 28  # exactly the 28 days before

    changed = table.copy()
    changed.loc[40:, "sales"] = 1_000_000.0  # day 40 and everything after
    pd.testing.assert_series_equal(prior_window(changed, ["id"], "sales", "mean")[:41], before[:41])


def test_window_does_not_mix_two_series():
    one = pd.DataFrame({"id": "A", "date": days("2024-01-01", 30), "sales": 10.0})
    two = one.assign(id="B", sales=1000.0)
    result = prior_window(pd.concat([one, two], ignore_index=True), ["id"], "sales", "mean")
    assert result[28] == 10 and result[30:58].isna().all() and result[58] == 1000


def test_unusual_limits():
    table = pd.DataFrame({"id": "A", "sales": [100.0] * 28 + [30.0, 29.0, 200.0, 201.0]})
    marks = mark_unusual(table, ["id"])
    assert marks[:28].isna().all()
    assert marks[28:].tolist() == [False, True, False, True]


def test_price_is_not_used_before_its_tuesday():
    monday = pd.Timestamp("2024-01-08")
    prices = pd.DataFrame({"price_date": [monday - pd.Timedelta(days=7), monday], "price": [140.0, 150.0]})
    prices["known_from"] = prices["price_date"] + pd.Timedelta(days=1)
    table = pd.DataFrame({"date": days("2024-01-07", 3)})  # Sunday, Monday, Tuesday
    assert join_known(table, prices)["price"].tolist() == [140.0, 140.0, 150.0]


def test_traffic_is_known_only_after_its_publication():
    assert second_thursday(pd.Timestamp("2026-12-01")) == pd.Timestamp("2026-12-10")
    traffic = pd.DataFrame({"traffic_date": days("2026-11-01", 37)})
    traffic["traffic_all"] = 1.0
    known = add_known_from(traffic).set_index("traffic_date")["known_from"]
    assert known["2026-11-09"] == pd.Timestamp("2026-11-13")  # inside the publication of 12 November
    assert known["2026-11-10"] == pd.Timestamp("2026-12-11")  # one day too late for it: waits for December
