# Sample data: the true rules of the v1 history

This document describes exactly how `packages/sample-data` generates the **v1 sample data set**:

- the three-year daily sales history and external factors behind the database seed (P2-T6);
- the CSV export for forecasting experiments.

The rules are written down so that a forecasting model (Phase 5, TC-AI-01) can later be measured on **how well it rediscovers them**. All data is fake (seed 42).

The constants live in `packages/sample-data/src/dataset/rules.ts` and `calendar.ts`. This document explains them. If you change a value there, change it here too.

> **Data leakage warning.** `truth.csv` (and the `TruthRow` objects of `generateHistory()`) contain the hidden factors of every value, including the noise and the outliers.
> They are **for evaluation only**. **Never use them as model input.** A model may only see `sales_history.csv`, `external_factors.csv` and `stations.csv`, and for TC-AI-01 only the training part of the history.

## 1. Two data sets, one generator

| Data set | Used by | History |
| --- | --- | --- |
| **MVP fixtures** (`fixtures/`, unchanged by P2-T5) | the web app's mock API and the e2e tests | 365 days, `src/history.ts` |
| **v1 data set** (`buildDataset()`, built in memory, not committed) | the database seed (P2-T6), the CSV export | 3 years, `src/dataset/history.ts` (this document) |

**What the v1 data set keeps from the MVP:** the demo state (stations, tanks, users, resources, plan PL-2211, trips, decision history, forecasts), with the same IDs and values the web app shows.

**What is new:** only the sales history and the past external factors.

**Known consequence:**

- The seeded demo-day forecasts are the MVP's scripted `fc-sim-1.1.0` values. They are close in size to the new history, but not computed from it.
- Phase 5 recomputes forecasts from the database.

## 2. Period and held-back data

| | Value |
| --- | --- |
| History | 03 Nov 2023 – 02 Nov 2026 (1,096 days), every station and fuel |
| Held back for evaluation (TC-AI-01, SDD 8.2) | the last **28 days**, 06 Oct – 02 Nov 2026 (`split = holdout`) |
| Forecast week (external factors only) | 03 – 09 Nov 2026, the MVP's weather and events |

**Intentional deviation from SRS FR-74 / SDD 5.11.3 and 8.2, approved in P2-T5:**

- The documents say 365 days of history; the v1 data set has **3 years**.
- Reason: a model needs more than one year to learn a trend and year-over-year seasonality.
- FR-74's "covers several seasons" is better served.
- The 28-day held-back period is unchanged.

**TC-AI-01 thresholds** on the held-back days: MAPE ≤ 15%, |bias| ≤ 5%, 80% band coverage ≥ 75%.

**Reference:** a seasonal-naive forecast (the mean of the same weekday over the 4 weeks before 06 Oct) reaches **MAPE 11.5%** but **bias +8.0%**. It misses the autumn decline, so it fails TC-AI-01. A model that learns the yearly shape can pass.

## 3. The formula

For station *s*, fuel *f* and day *d*:

```text
expected(s, f, d) = base(s, f) × trend(s, d) × yearly(s, d) × weekly(s, d)
                  × calendar(d) × weather(region(s), d) × event(region(s), d)

litres_sold(s, f, d) = round( expected × noise(s, f, d) × outlier(s, f, d) ), at least 0
```

Some days have **no row** (section 10).

| Factor | Rule |
| --- | --- |
| **base** | size-class daily litres × uniform(0.95, 1.05), one value per station and fuel; the level at 02 Nov 2026 |
| **trend** | 1 + (0.02 + drift(s)) × years since 02 Nov 2026 (negative in the past); linear |
| **yearly** | 1 + 0.12 × summer(s) × cos(2π(doy − 210)/365.25) + 0.03 × cos(4π(doy − 210)/365.25); peak around 29 Jul |
| **weekly** | the station's archetype profile, Monday … Sunday (section 4) |
| **calendar** | product of the calendar effects of the day (section 5); national |
| **weather** | rain × 0.93; temperature ≥ 33 °C × 1.03; ≤ 8 °C × 0.97; a missing weather row has no effect |
| **event** | × (1 + impact_pct / 100) of the event row of that region and day |
| **noise** | × exp(e − σ²/2), e(t) = 0.3 e(t−1) + √(1 − 0.3²) σ z, z ~ N(0, 1); σ = the station's noise (mean 1, autocorrelated) |
| **outlier** | about 0.4% of days: pump outage × 0.3–0.6, or fleet fill × 1.6–2.0 (half each); not marked in the database |

Size-class daily litres (`master.ts`):

| Size | Petrol 95 | Diesel |
| --- | --- | --- |
| S | 420 L | 480 L |
| M | 640 L | 720 L |
| L | 880 L | 1,000 L |

## 4. Station profiles

**Weekly archetypes** (Monday … Sunday, each averaging 1.00):

| Archetype | Mon | Tue | Wed | Thu | Fri | Sat | Sun |
| --- | --- | --- | --- | --- | --- | --- | --- |
| commuter | 1.06 | 1.06 | 1.05 | 1.06 | 1.04 | 0.92 | 0.81 |
| mixed | 0.98 | 0.99 | 1.00 | 1.02 | 1.08 | 1.04 | 0.89 |
| leisure | 0.92 | 0.92 | 0.94 | 0.98 | 1.10 | 1.12 | 1.02 |

**Per station:**

| Station | Archetype | Summer share | Drift / year | Noise σ |
| --- | --- | --- | --- | --- |
| ST001 | commuter | 0.9 | +2% | 0.07 |
| ST002 | leisure | 1.4 | +4% | 0.09 |
| ST003 | commuter | 0.9 | 0% | 0.07 |
| ST004 | commuter | 0.8 | +3% | 0.06 |
| ST005 | mixed | 1.0 | −1% | 0.08 |
| ST006 | mixed | 1.0 | +1% | 0.07 |
| ST007 | mixed | 1.1 | 0% | 0.08 |
| ST008 | commuter | 0.8 | −2% | 0.06 |
| ST009 | mixed | 1.0 | +2% | 0.08 |
| ST010 | leisure | 1.2 | +5% | 0.09 |
| ST011 | commuter | 0.8 | +1% | 0.06 |
| ST012 | mixed | 1.0 | 0% | 0.07 |
| ST013 | commuter | 0.9 | −3% | 0.07 |
| ST014 | mixed | 1.0 | +1% | 0.08 |
| ST015 | leisure | 1.3 | +3% | 0.10 |
| ST016 | mixed | 1.1 | 0% | 0.08 |
| ST017 | mixed | 1.0 | −1% | 0.08 |
| ST018 | leisure | 1.2 | +2% | 0.09 |
| ST019 | commuter | 0.9 | +2% | 0.07 |
| ST020 | leisure | 1.3 | +4% | 0.10 |

The total trend of a station is the network trend of +2%/year plus its drift.

## 5. Calendar (Tunisia)

**Effects**, multiplied together when several fall on one day:

| Effect | Multiplier | Days |
| --- | --- | --- |
| Public holiday | 0.88 | 01 Jan, 14 Jan, 20 Mar, 09 Apr, 01 May, 25 Jul, 13 Aug, 15 Oct, 17 Dec |
| Day before a public holiday | 1.08 | the day before each of the above |
| Ramadan | 0.94 | every day of the month |
| Eid (al-Fitr 2 days, al-Adha 3 days) | 0.75 | each Eid day |
| Two days before an Eid | 1.20 | the 2 days before the first Eid day (travel) |
| Islamic New Year | 0.90 | the day |
| Mouled | 0.90 | the day |

**The Islamic holiday dates are approximate.** They are astronomical estimates; the official dates are announced on the moon sighting and can differ by a day. That is good enough for fake data.

| | 2024 | 2025 | 2026 |
| --- | --- | --- | --- |
| Ramadan | 11 Mar – 09 Apr | 01 – 29 Mar | 18 Feb – 19 Mar |
| Eid al-Fitr (2 days) | 10 Apr | 30 Mar | 20 Mar |
| Eid al-Adha (3 days) | 16 Jun | 06 Jun | 27 May |
| Islamic New Year | 07 Jul | 26 Jun | 16 Jun |
| Mouled | 15 Sep | 04 Sep | 25 Aug |

**Calendar rows in `external_factor`:**

- One row per region with `kind = calendar` for every holiday (`{holiday: true, name}`) and every Ramadan day (`{holiday: false, name: "Ramadan"}`).
- The day-before and two-days-before effects have no row of their own: a model has to learn them from the holiday rows.

## 6. Weather

One weather row per region and day (`{temp_c, condition}`), except about 1% of region-days, which have **no row**.

- **Temperature:** round(19 + 10 cos(2π(doy − 205)/365.25) + 3 z) °C.
- **Condition:** rain with a monthly chance (Jan 30%, Feb 28%, Mar 22%, Apr 15%, May 8%, Jun 3%, Jul 1%, Aug 2%, Sep 10%, Oct 18%, Nov 15%, Dec 28%). Otherwise cloudy 40%, sunny 60%.

The forecast week (03 – 09 Nov 2026) has the MVP's weather, including the missing Tunis Centre rows on 06 and 07 Nov.

## 7. Local events

On about 4% of region-days, one event row (`{name, impact_pct}`). Its effect on every station of that region is exactly `impact_pct`.

| Event | impact_pct |
| --- | --- |
| A football match | +8 |
| A local festival | +6 |
| A trade fair | +5 |
| A concert | +4 |
| Road works nearby | −8 |
| A marathon with roads closed | −10 |

The forecast week has the MVP's events: a football match in Tunis North on 05 Nov (+8), the Mornag wine fair in Tunis South on 07 Nov (+5).

## 8. Noise

- The noise is multiplicative and log-normal, with mean 1.
- Its standard deviation σ is the station's (section 4, 0.06 – 0.10).
- It's autocorrelated with ρ = 0.3, so a bad day is often followed by another.

## 9. Outliers

- On about 0.4% of station-fuel-days, the value is multiplied by:
  - 0.3 – 0.6 (`pump_outage`), or
  - 1.6 – 2.0 (`fleet_fill`).
- They are not marked in the database or in `sales_history.csv`, only in `truth.csv`.
- A robust model should not let them distort its baseline.

## 10. Missing days and short history

| Case | Rows | Rule |
| --- | --- | --- |
| Random missing days | none | about 1.5% of station-fuel-days (SRS 8.7: allowed and counted) |
| Station outage | none | ST009, both fuels, 10 – 15 Feb 2025 (6 days) |
| Short history (FR-83) | only the last 10 days | ST020 Petrol 95: sales only from 24 Oct 2026, so fewer than 14 days in the last 28; its forecast uses similar stations |
| Missing tank level | sales kept | ST017 has sales but no tank level (P2-T1 deviation, ERR-DATA-01) |

## 11. The rest of the data set (for the seed, P2-T6)

`buildDataset()` returns rows for all 26 tables, in a valid foreign-key order, plus the highest number used by each ID sequence.

- **Passwords:** the data set holds no password. The seed hashes `DEMO_PASSWORD` from the environment (SDD 5.11.2).
- **Resource versions:**
  - RV-0192 (03 Nov, version 3, unlocked) and RV-0188 (01 Nov, version 2, locked) come from the MVP.
  - Every other past day with decisions has a locked version, RV-0168 – RV-0186: a copy of the 01 Nov resources.
  - Because of the BR-30 trigger, the seed inserts each version **unlocked**, then its availability and stock rows, then locks it.
- **Plans:**
  - PL-2211 (03 Nov, draft, current) is the MVP's optimal plan.
  - Every route has its legs (`segments`), every stop its wait (`wait_min`) and every plan its `notes` (P6-T5). Only PL-2211 has something noted: the similar-stations forecast of ST020 Petrol 95 and the missing tank levels of ST017. Hours to stockout are rounded down to 0.1 h, as in API-09.
  - PL-2204 (01 Nov, decided, current) carries the MVP trips R-07 – R-12, with two approved stops each.
  - Each of the 30 MVP decision-log entries has its decided plan (PL-2140 …), rebuilt from its snapshot:
    - an action entry gives one route and one stop;
    - a plan entry gives a summary-only plan row (total litres from the snapshot, km and minutes 0).
  - The MVP reuses R- and S- numbers in every plan, so past plans get fresh route and stop IDs (R-13 …, S-18 …). The log keeps the MVP's `stop_id` as text (TBL-24: the snapshot is the record).
  - Because of the P2-T4 trigger, the seed inserts each decided plan as **draft**, then its routes, stops, quantities, risks and edits, then switches it to **decided**, and only then adds its decision log entries.
- **Users:**
  - rania.m is locked until 07:12 UTC (08:12 in Tunis) on 02 Nov, after 5 failed logins in the minutes before the demo clock (07:00 UTC).
  - There are four revoked past sessions with their successful logins, plus one failed unknown login. The client addresses are from the documentation ranges 192.0.2.0/24 and 198.51.100.0/24.
- **Sequences:** after the inserts, the seed moves each sequence (`resource_version_seq`, `plan_seq`, `route_seq`, `stop_seq`, `risk_seq`, `plan_edit_seq`) past the highest number in `sequences`.
- **Distances (ALG-09, P2-T7):**
  - The simulated road network links each of the 23 points to its 3 nearest points. Each road is longer than the straight line by a seeded winding factor between 1.15 and 1.40, and extra roads join any separate parts.
  - The 506 `distance_entry` rows are the Floyd–Warshall result on that network (km to 2 decimals and at least 0.01, whole minutes and at least 1, 50 km/h up to 12 km and 70 km/h above).
  - The generator and the API use the same ALG-09 code and rounding rule: `packages/contracts/src/road-distance.ts` (P2-T10, an approved SDD deviation, see `sdd-deviations.md`).
  - `pnpm --filter @venzini/sample-data generate` also writes the network itself to `apps/api/src/data/simulated/road-network.json` (points with their coordinates, and the roads). The API's simulated distance adapter uses it to run ALG-09 again when a station changes. A test fails when the file is out of date; never edit it by hand.
  - **Rule for a station that is new or moved** (not in the file, or at other coordinates): its roads from the file are dropped, and it gets roads to its 3 nearest points with the **midpoint winding factor 1.275**, so no random draw is needed. A point that no longer exists is dropped with its roads.
  - Run again on the unchanged sample network, the API's rebuild writes exactly the seeded 506 rows (checked by an API test).

## 12. Determinism

- **Same output on every run:** the same seed gives the same data set. A SHA-256 of the whole data set is pinned in `src/dataset/dataset.test.ts`.
- **No unseeded randomness or clock:** randomness comes only from the seeded generator (`src/prng.ts`, one stream per purpose). A lint rule bans `Math.random`, `Date.now` and `new Date()` without arguments in `packages/sample-data/src`.
- **Draws don't shift each other:** each day draws a fixed number of random values, so changing one rule doesn't move the random draws of the others.
- **If you change a rule on purpose:** review the difference, then update the pinned hash.

## 13. CSV export

```bash
pnpm --filter @venzini/sample-data export:csv
```

It writes to `packages/sample-data/out/`, which git ignores:

| File | Content |
| --- | --- |
| `sales_history.csv` | station_id, fuel_type_id, sale_date, litres_sold, split (`train` / `holdout`) |
| `external_factors.csv` | factor_date, area, kind, temp_c, condition, event_name, impact_pct, holiday, name |
| `stations.csv` | station_id, name, region, size, archetype, tank capacities |
| `truth.csv` | **evaluation only**: every station-fuel-day with litres_sold (empty when missing), missing_reason, expected_l and every factor of section 3 |

**Reading the files in Python:**

```python
import pandas as pd
sales = pd.read_csv("sales_history.csv", parse_dates=["sale_date"])
truth = pd.read_csv("truth.csv", comment="#")  # evaluation only, never as model input
```
