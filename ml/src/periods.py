"""The special periods that we mark (never delete), with their official sources."""

import pandas as pd

PANIC = ("2021-09-23", "2021-10-03")  # sheet "Highlights" of the main file (DESNZ)

LAW = "https://www.legislation.gov.uk/"
SCOTTISH_PARLIAMENT = "https://spice-spotlight.scot/2023/05/10/timeline-of-coronavirus-covid-19-in-scotland/"
FIRST_SPEECH = (
    "https://www.gov.uk/government/speeches/pm-address-to-the-nation-on-coronavirus-23-march-2020"
)

# One rule for the four nations: the days when the law said "stay at home" (nobody may leave home without a reasonable
# excuse). First day = the first full day; last day = the last full day. The first lockdown starts on 24 March 2020
# everywhere: the day after the speech of 23 March, a few days before the laws.
LOCKDOWNS = [
    ("England", "2020-03-24", "2020-05-31", FIRST_SPEECH, LAW + "uksi/2020/558/made"),
    ("England", "2020-11-05", "2020-12-02", LAW + "uksi/2020/1200/made", LAW + "uksi/2020/1200/made"),
    ("England", "2021-01-06", "2021-03-28", LAW + "uksi/2021/8/made", LAW + "uksi/2021/364/made"),
    ("Wales", "2020-03-24", "2020-05-31", FIRST_SPEECH, LAW + "wsi/2020/557/made"),
    ("Wales", "2020-10-24", "2020-11-08", LAW + "wsi/2020/1149/made", LAW + "wsi/2020/1149/made"),
    ("Wales", "2020-12-20", "2021-03-12", LAW + "wsi/2020/1610/made", LAW + "wsi/2021/307/made"),
    ("Scotland", "2020-03-24", "2020-05-28", SCOTTISH_PARLIAMENT, SCOTTISH_PARLIAMENT),
    ("Scotland", "2021-01-05", "2021-04-01", SCOTTISH_PARLIAMENT, SCOTTISH_PARLIAMENT),
    ("Northern Ireland", "2020-03-24", "2020-07-23", FIRST_SPEECH, LAW + "nisr/2020/150/made"),
    (
        "Northern Ireland",
        "2021-01-08",
        "2021-04-11",
        LAW + "nisr/2021/3/made",
        "https://www.executiveoffice-ni.gov.uk/news/executive-confirms-relaxations-restrictions",
    ),
]
LOCKDOWN_TABLE = pd.DataFrame(LOCKDOWNS, columns=["nation", "first_day", "last_day", "source_start", "source_end"])

# Reasons found for the other unusual days: (day, nations or None for all, reason, source).
OTHER_REASONS = [
    (
        "2025-01-24",
        ["Scotland", "Northern Ireland"],
        "storm_eowyn",
        "https://www.metoffice.gov.uk/about-us/news-and-media/media-centre/weather-and-climate-news/2025/"
        "red-weather-warnings-issued-with-damaging-winds-forecast-for-storm-eowyn",
    ),
    ("2022-09-19", None, "state_funeral", "https://www.gov.uk/bank-holidays.json"),
]


def in_lockdown(date, nation):
    mark = pd.Series(False, index=date.index)
    for name, first, last, *_ in LOCKDOWNS:
        mark |= (nation == name) & date.between(first, last)
    return mark


def in_christmas(date):
    """24 December to 2 January."""
    return ((date.dt.month == 12) & (date.dt.day >= 24)) | ((date.dt.month == 1) & (date.dt.day <= 2))
