# Venzini: real data and forecast models (Phase 9)

This folder loads, cleans and explores **real, public data**, then trains and compares forecast models, in Python. Since P9-T5 the app uses the final model through its own TypeScript copy, but no Python and no real data: its fixtures and its database keep the sample data.

| What                                                                              | Where                                                     |
| --------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Load and clean, step by step                                                      | `notebooks/01_load_and_clean.ipynb`                       |
| Explore, normalize, reference error, format of Venzini                            | `notebooks/02_explore_and_map.ipynb`                      |
| Four types of areas                                                               | `notebooks/03_area_types.ipynb`                           |
| Train four kinds of models, compare them, choose one                              | `notebooks/04_train_and_compare.ipynb`                    |
| The final test on 2026                                                            | `notebooks/05_final_test.ipynb`                           |
| Regions never seen, and the shops of Ecuador                                      | `notebooks/06_other_places.ipynb`                         |
| The forecasts of Venzini's formula for 2026, made by the TypeScript engine        | `results/formula-forecasts.parquet`                       |
| The numbers of the final test, and of its rehearsal on 2025                       | `results/test-steps.json`, `results/rehearsal-steps.json` |
| The proof of the finished engine of Venzini on 2026 (`src/engine_proof.py`)       | `results/engine-steps.json`                               |
| What each column means, its unit, source and licence                              | `DATA-DICTIONARY.md`                                      |
| The clean UK table                                                                | `data/uk_daily.parquet`                                   |
| The final models, their card, and 200 examples to check a copy                    | `models/`                                                 |
| 20 rows with missing and extreme values, for the same check (`src/edge_cases.py`) | `models/edge-cases.json`                                  |
| The type of each area                                                             | `data/area_groups.csv`                                    |
| The charts                                                                        | `results/charts/`                                         |
| The numbers of every step: the data, then the models                              | `results/data-steps.json`, `results/model-steps.json`     |
| The raw files: source, licence and SHA-256 (a fingerprint of each file)           | `raw-files.json`                                          |
| The functions, and their tests                                                    | `src/`, `tests/`                                          |

## How to run it

You need Python 3.12. From the main folder of the project, in PowerShell:

```powershell
python -m venv ml/.venv                                      # a separate place for the libraries, only once
ml/.venv/Scripts/python -m pip install -r ml/requirements.txt
ml/.venv/Scripts/python ml/src/download.py                   # weather and bank holidays, about 5 minutes, only once
ml/.venv/Scripts/python ml/src/build.py                      # makes both clean tables, about 20 seconds
ml/.venv/Scripts/python -m pytest ml -q                      # the tests
ml/.venv/Scripts/python ml/run-notebooks.py                  # runs the six notebooks again
ml/.venv/Scripts/python ml/run-notebooks.py 03 04            # only the models, about 15 minutes
ml/.venv/Scripts/python ml/src/formula.py                    # only if the engine changes: needs Node, about 2 minutes
```

The notebooks 3 and 4 and their tests need only `data/uk_daily.parquet`, which is on GitHub. `build.py` and the notebooks 1 and 2 need more: `build.py` needs the 10 raw files in `private-data/phase-9/raw`. That folder is never on GitHub: the names and sources of the files are in `raw-files.json`. The weather provider may correct old days, so a new download can have another SHA-256.

## The periods

A forecast belongs to a period by its **target day**. The periods never share a day (`src/split.py`).

| Period      | Target days                | Used for                                      |
| ----------- | -------------------------- | --------------------------------------------- |
| Training    | 24 Feb 2020 to 31 Dec 2024 | the models learn                              |
| Choice      | 1 Jan to 30 Jun 2025       | choose the model, its settings and its inputs |
| Range check | 1 Jul to 31 Dec 2025       | adjust the low-high range                     |
| Final test  | 1 Jan to 27 Sep 2026       | opened once, in task P9-T4                    |

`load_uk()` does not read the sales of 2026 unless the period `final_test` is asked by its name, and a test checks that only the final test does.

**How the final test was kept honest.** The code, the rules and the limits were tried on 2025 (`VENZINI_REHEARSAL=1`, results in the private folder) and saved in git, commit `c0b6a0d`. Then 2026 was opened once. Notebook 6 also needs the private table of Ecuador.

## The model `fc-ml-1.0.0`

LightGBM with 22 inputs that Venzini has: past sales, calendar, temperature, fuel and days ahead (no stock, deliveries, rain, wind, price or traffic). On 2026, days that it had never seen, its average error is **4.8%**, against 7.5% for Venzini's formula and 7.9% for "same weekday last week". Everything about it, with its limits, is in `models/MODEL-CARD.md`.

**In Venzini (P9-T5).** The API reads a compact copy of the model (`apps/api/src/forecast/model/`). After a new training, make the copy again with `pnpm --filter @venzini/api copy:model`, and write the new fingerprint that it prints in `load-model.ts`; a test fails when the copy is not the same. `src/input_cases.py` writes 224 real rows of inputs (`models/input-cases.json`), and TypeScript must calculate the same numbers. `src/engine_proof.py` runs the finished engine on the UK sales of 2026: the engine that chooses has an error of **4.9%**, the formula 7.5%, the model alone 4.8%.

## What to remember

- A UK area is an **average of many stations**, not one station. A real station is harder to forecast.
- Seven West Midlands areas are in the UK files in two versions with slightly different numbers. We keep the one whose code agrees with its parent (notebook 1, step 2).
- Unusual days are marked, never deleted.
- Next to each day there are only prices and traffic that were already published on that day. The weather is the real one of the day: for a forecast, use a weather forecast.

## Security: LightGBM

**Never load a LightGBM model file that comes from somewhere else.** LightGBM 4.7.0 has a known weakness (CVE-2026-92786, High): a file made on purpose can write outside its memory when the effect of each input is calculated (`pred_contrib`, SHAP). On 31 December 2026 no corrected version exists.

- Our code loads only the three files of `models/`, and never uses `pred_contrib`.
- The app does not contain LightGBM or Python: it reads its own copy of the trees in TypeScript.
- When a corrected version exists, change `requirements.txt`, then run the tests.

## Credits

- Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/): road fuel sales, deliveries, stock levels and weekly prices (Department for Energy Security and Net Zero), domestic transport use by mode (Department for Transport), bank holidays (GOV.UK), laws (legislation.gov.uk).
- [Weather data by Open-Meteo.com](https://open-meteo.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: one point per region, rounded, and the weather code translated into three conditions.
- Ecuador: Corporación Favorita, [Store Sales, Kaggle](https://www.kaggle.com/competitions/store-sales-time-series-forecasting). Only totals and charts are shown here, never the data.
