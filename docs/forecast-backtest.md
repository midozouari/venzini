# Forecast backtest: fc-stat-1.0.0 (P5-T2)

A quick check of the statistical forecast (ALG-01, SDD 5.9.1) on the sample data, made while building it. **It is not the TC-AI-01 evaluation:** that one, with its gates (MAPE ≤ 15%, |bias| ≤ 5%, 80% band coverage ≥ 75%), comes in P5-T7.

## Method

- **Data:** the seed's tables (`sales_history`, `external_factor`, `station`, `tank`) from `buildDataset()`. The generator's `truth` rows are never read.
- **Blocks:** 52 rolling weekly blocks. Block *b* has reference date 02 Nov 2026 − 7*b* days and forecasts the 7 days after it, using only sales up to its reference date.
  - The blocks cover 03 Nov 2025 to 02 Nov 2026.
  - "Last 4 weeks" is blocks 1–4, which forecast 06 Oct to 02 Nov 2026 (the TC-AI-01 held-back period).
- **Series:** all 40 station–fuel series. ST020 Petrol 95 is forecast from similar stations (it has sales only from 24 Oct 2026).
- **Days counted:** days that have an actual sale and a value from all four versions, so every version is measured on the same days (14,008 days; 1,072 in the last 4 weeks).
- **Metrics:**
  - MAPE = mean of |forecast − actual| ÷ actual.
  - Bias = Σ(forecast − actual) ÷ Σ actual (positive = forecasts too high).
- **Run it:** `pnpm --filter @venzini/api backtest:forecast` (`apps/api/test/backtest/`). It takes about 15 seconds and prints the tables below.

**Versions:**

| | Version |
| --- | --- |
| A | Same weekday last week (or the latest same weekday with sales, up to 4 weeks back) |
| B | The plain SDD formula: Equations 1–4 with a fixed holiday factor of 1.10, holidays kept in the weekday baseline |
| C | **fc-stat-1.0.0**, the shipped version: holidays left out of the weekday baseline and its 28-day fallback, and a holiday factor estimated from the station's own last 365 days |
| D | C, but with the season denominator taken from the months of the baseline days instead of the reference month. **Measured only, not shipped.** |

No constant was tuned to improve these results.

## Results

### Last 52 weeks

| Days | n | A MAPE | A bias | B MAPE | B bias | C MAPE | C bias | D MAPE | D bias |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All days | 14008 | 11.2% | -0.1% | 9.5% | -0.3% | 8.5% | -0.7% | 8.4% | -1.5% |
| Holidays | 574 | 21.4% | +17.4% | 31.7% | +29.6% | 9.7% | +0.0% | 9.7% | -0.1% |
| Holiday eves | 463 | 11.8% | -8.8% | 11.4% | -8.3% | 11.2% | -7.9% | 11.7% | -8.4% |
| Ramadan | 1150 | 11.2% | -0.7% | 8.8% | -0.8% | 8.8% | -0.8% | 9.0% | -2.2% |
| Fuel DIESEL | 7181 | 11.4% | -0.1% | 9.6% | -0.3% | 8.6% | -0.7% | 8.5% | -1.5% |
| Fuel P95 | 6827 | 11.1% | -0.1% | 9.4% | -0.3% | 8.4% | -0.7% | 8.3% | -1.5% |

### Last 4 weeks (06 Oct – 02 Nov 2026)

| Days | n | A MAPE | A bias | B MAPE | B bias | C MAPE | C bias | D MAPE | D bias |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| All days | 1072 | 11.3% | +1.3% | 9.5% | +3.7% | 8.9% | +2.9% | 8.4% | -1.7% |
| Holidays | 37 | 15.3% | +13.0% | 27.9% | +27.6% | 7.7% | -2.3% | 9.7% | -7.1% |
| Holiday eves | 38 | 11.8% | -11.3% | 7.8% | -4.9% | 7.8% | -4.9% | 12.0% | -11.8% |
| Ramadan | 0 | – | – | – | – | – | – | – | – |
| Fuel DIESEL | 548 | 11.3% | +1.0% | 9.3% | +3.4% | 8.6% | +2.7% | 8.4% | -2.2% |
| Fuel P95 | 524 | 11.4% | +1.8% | 9.8% | +4.0% | 9.2% | +3.3% | 8.5% | -1.1% |

**Estimated holiday factor on 02 Nov 2026 (version C):** available for all 40 series; min 0.800, mean 0.843, max 0.875. **2 of the 40 series are limited by the 0.80 floor:** ST006 Diesel (unclamped 0.789) and ST020 Diesel (0.797). The limit is unchanged.

## What it shows

- **The weekday baseline beats "same weekday last week"**: 8.5% against 11.2% MAPE over the year.
- **The holiday correction is the main gain over the plain SDD formula** (C against B: 8.5% against 9.5% overall).
  - On holidays, B's fixed 1.10 raises demand while sales actually drop, so B is off by 31.7%, with forecasts 29.6% too high. C is off by 9.7%, with no bias.
  - Leaving holidays out of the baseline also helps the following weeks: one holiday in 4 weeks lowered a weekday baseline by 2.1% on average on 05 Nov (P5-T2 plan).
- **Holiday eves stay too low** (bias −8% to −11% in every version). Eves have no calendar row and are not modelled (a known limitation).
- **Ramadan** costs little: MAPE 8.8%, the same as an ordinary day, with a bias of −0.8%.
  - The baseline is an average of the previous 4 weeks, so after the first weeks of Ramadan it already includes the lower sales.
  - No factor and no exclusion (a known limitation).
- **Version D** (season denominator from the baseline days) gains a little MAPE (8.4% against 8.5%) but pushes the yearly bias down (−1.5% against −0.7%).
  - In the last 4 weeks it removes most of C's upward bias (−1.7% against +2.9%): Equation 3 compares November with November on 02 Nov although the baseline days are almost all in October, so C misses the autumn decline.
  - The two periods point in different directions, so D stays measured only. It is a candidate for a later model version.

## What flatters these numbers

These results are better than the same method would reach on real data:

1. **Weather is known exactly.** The recorded weather of each target day is used as if it had been forecast. A real weather forecast has errors.
2. **Events work exactly as the model assumes.** The generator applies each event as exactly × (1 + impact_pct / 100), with one event per region and day. That is the same as Equation 4, and the event rows are complete and correct.
3. **The weekly pattern has the model's shape.** The generator multiplies a fixed weekday profile into every day, which is exactly what a same-weekday average captures.
4. **The calendar is known and complete.** Every holiday has a row, and no holiday is announced late or moved.
5. **Clean history.** Missing days are rare (at most 6 in a row) and there are no zero-sale days. Outliers (about 0.4% of days) are the only shocks.

What does **not** flatter them:

- The weather table (≥ 30 °C → 1.04, rain → 0.95) differs from the generator's (rain 0.93, ≥ 33 °C 1.03, ≤ 8 °C 0.97).
- The holiday factor is estimated from sales, never copied from the generator (holiday 0.88, eve 1.08, Eid 0.75, Ramadan 0.94).
