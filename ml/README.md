# Venzini: real data (Phase 9)

This folder loads, cleans and explores **real, public data**, in Python. The app does not use it: the app, its fixtures and its database keep the sample data. There is no trained model here yet.

| What                                                                    | Where                                        |
| ----------------------------------------------------------------------- | -------------------------------------------- |
| Load and clean, step by step                                            | `notebooks/01_load_and_clean.ipynb`          |
| Explore, normalize, reference error, format of Venzini                  | `notebooks/02_explore_and_map.ipynb`         |
| What each column means, its unit, source and licence                    | `DATA-DICTIONARY.md`                         |
| The clean UK table                                                      | `data/uk_daily.parquet`                      |
| The charts, and the numbers of every step                               | `results/charts/`, `results/data-steps.json` |
| The raw files: source, licence and SHA-256 (a fingerprint of each file) | `raw-files.json`                             |
| The functions, and their tests                                          | `src/`, `tests/`                             |

## How to run it

You need Python 3.12. From the main folder of the project, in PowerShell:

```powershell
python -m venv ml/.venv                                      # a separate place for the libraries, only once
ml/.venv/Scripts/python -m pip install -r ml/requirements.txt
ml/.venv/Scripts/python ml/src/download.py                   # weather and bank holidays, about 5 minutes, only once
ml/.venv/Scripts/python ml/src/build.py                      # makes both clean tables, about 20 seconds
ml/.venv/Scripts/python -m pytest ml -q                      # the tests
ml/.venv/Scripts/python ml/run-notebooks.py                  # runs both notebooks again
```

`build.py` needs the 10 raw files in `private-data/phase-9/raw`. That folder is never on GitHub: the names and sources of the files are in `raw-files.json`. The weather provider may correct old days, so a new download can have another SHA-256.

## What to remember

- A UK area is an **average of many stations**, not one station. A real station is harder to forecast.
- Seven West Midlands areas are in the UK files in two versions with slightly different numbers. We keep the one whose code agrees with its parent (notebook 1, step 2).
- Unusual days are marked, never deleted.
- Next to each day there are only prices and traffic that were already published on that day. The weather is the real one of the day: for a forecast, use a weather forecast.

## Credits

- Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/): road fuel sales, deliveries, stock levels and weekly prices (Department for Energy Security and Net Zero), domestic transport use by mode (Department for Transport), bank holidays (GOV.UK), laws (legislation.gov.uk).
- [Weather data by Open-Meteo.com](https://open-meteo.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: one point per region, rounded, and the weather code translated into three conditions.
- Ecuador: Corporación Favorita, [Store Sales, Kaggle](https://www.kaggle.com/competitions/store-sales-time-series-forecasting). Only totals and charts are shown here, never the data.
