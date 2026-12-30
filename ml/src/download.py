"""Downloads the open data that is not in the 10 raw files: weather and UK bank holidays.

Each answer is saved as it came in private-data/phase-9/raw/<source>/ and never downloaded twice. Next to it, SOURCE.json
says where it comes from, when it was downloaded and its licence.

Run: python ml/src/download.py
"""

import json
import time
from datetime import datetime, timezone

import requests

from paths import RAW

FIRST_DAY, LAST_DAY = "2020-01-27", "2026-09-27"

# One point per region: its largest city (latitude, longitude).
CITIES = {
    "TLC": ("Newcastle upon Tyne", 54.978, -1.617),
    "TLD": ("Manchester", 53.481, -2.242),
    "TLE": ("Leeds", 53.801, -1.549),
    "TLF": ("Leicester", 52.637, -1.140),
    "TLG": ("Birmingham", 52.486, -1.890),
    "TLH": ("Norwich", 52.630, 1.297),
    "TLI": ("London", 51.507, -0.128),
    "TLJ": ("Southampton", 50.910, -1.404),
    "TLK": ("Bristol", 51.455, -2.588),
    "TLL": ("Cardiff", 51.482, -3.179),
    "TLM": ("Glasgow", 55.861, -4.250),
    "TLN": ("Belfast", 54.597, -5.930),
}
DAILY = ["temperature_2m_mean", "precipitation_sum", "wind_speed_10m_max", "weather_code"]
WEATHER_URL = "https://archive-api.open-meteo.com/v1/archive"
HOLIDAYS_URL = "https://www.gov.uk/bank-holidays.json"

# Free use: under 600 calls a minute, 5,000 an hour and 10,000 a day. A request of more than 2 weeks counts as several
# calls: 2,436 days / 14 = 174 calls. One request each 25 seconds stays far under the limits.
WAIT_SECONDS = 25


def _save(folder, name, url, params, licence):
    target = RAW / folder / name
    if target.exists():
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    answer = requests.get(url, params=params, timeout=120)
    answer.raise_for_status()
    target.write_bytes(answer.content)
    note = target.parent / "SOURCE.json"
    sources = json.loads(note.read_text(encoding="utf-8")) if note.exists() else {}
    sources[name] = {
        "url": answer.url,
        "downloaded_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "licence": licence,
    }
    note.write_text(json.dumps(sources, indent=2), encoding="utf-8")
    return True


def download_all():
    if _save("bank-holidays", "bank-holidays.json", HOLIDAYS_URL, None, "Open Government Licence v3.0"):
        print("bank holidays: downloaded")
    for region, (city, latitude, longitude) in CITIES.items():
        params = {
            "latitude": latitude,
            "longitude": longitude,
            "start_date": FIRST_DAY,
            "end_date": LAST_DAY,
            "daily": ",".join(DAILY),
            "timezone": "Europe/London",
        }
        if _save("weather", f"{region}.json", WEATHER_URL, params, "CC BY 4.0 (Open-Meteo.com)"):
            print(f"weather {region} {city}: downloaded", flush=True)
            time.sleep(WAIT_SECONDS)


if __name__ == "__main__":
    download_all()
