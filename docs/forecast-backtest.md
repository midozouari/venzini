# Forecast backtest: fc-stat-1.0.0 (P5-T2, P5-T3)

A quick check of the statistical forecast (ALG-01 and ALG-02, SDD 5.9.1 and 5.9.2) on the sample data, made while building it. **It is not the TC-AI-01 evaluation:** that one, with its gates (MAPE ≤ 15%, |bias| ≤ 5%, 80% band coverage ≥ 75%), is in `docs/ai-evaluation.md` (P5-T7). It reuses this backtest's input builder and metrics.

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
- **Run it:** `pnpm --filter @venzini/api backtest:forecast` (`apps/api/test/backtest/`). It takes about 30 seconds and prints the tables below.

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

## Confidence and band (ALG-02, P5-T3)

The measurements of the SDD's Equations 8 and 10 showed two weaknesses: the band was too narrow on days 1–4, and confidence above 70% did not follow the real error. Both equations were corrected (`docs/sdd-deviations.md`, P5-T3) and compared fairly, with the **decision rule fixed before the results were seen**: adopt S1 if, in both years, overall coverage is between 75% and 85% and every day 1 to 7 is at least 75%. No constant was tuned.

| | Method |
| --- | --- |
| S0 | The SDD: Eq. 8 per day (population standard deviation ÷ mean of the same weekday over 8 weeks), Eq. 10 sigma = cv × litres × (1 + 0.05(d − 1)) |
| S1 | **Corrected, shipped as fc-stat-1.0.0:** one pooled cv per tank, sigma = cv × litres × sqrt(1 + 1/n), no growth per day |
| S2 | S1 with the 5% growth per day |

All three use the same fc-stat-1.0.0 litres and Eq. 9, 11 and 12 unchanged. S1 and S2 have the same cv, so the same confidence; only their bands differ.

**Two years.** The method was compared first on the earlier year, then confirmed on the latest one:

- **Earlier year:** blocks 53–104, forecast days 05 Nov 2024 to 03 Nov 2025.
- **Latest year:** blocks 1–52, forecast days 04 Nov 2025 to 02 Nov 2026 (the year of the P5-T2 tables).
- **History in the earlier year:** the sales start on 03 Nov 2023. The season and holiday factors were available for every forecast in both years. The oldest blocks read fewer than 393 days (83 forecasts), but never fewer than 365, and the days they miss come before the first holiday row (17 Dec 2023).
- ST020 Petrol 95 has no sales in the earlier year, so it has nothing to score there.

### Decision

| Year | Method | Overall in band | Lowest day | Rule |
| --- | --- | ---: | ---: | --- |
| Earlier | S0 | 75.8% | 69.3% (day 1) | fails |
| Earlier | **S1** | **83.3%** | **81.1%** (day 3) | **passes** |
| Earlier | S2 | 87.8% | 84.3% (day 1) | fails (above 85%) |
| Latest | S0 | 75.6% | 70.4% (day 1) | fails |
| Latest | **S1** | **82.9%** | **81.5%** (day 7) | **passes** |
| Latest | S2 | 87.5% | 82.3% (day 1) | fails (above 85%) |

**S1 is adopted.** In the last 4 weeks (the TC-AI-01 window) S1 covers 84.0% (S0 77.5%, S2 88.3%).

### 80% band coverage per horizon day

| Day | Earlier S0 | Earlier S1 | Earlier S2 | Latest S0 | Latest S1 | Latest S2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All days | 75.8% | 83.3% | 87.8% | 75.6% | 82.9% | 87.5% |
| Day 1 | 69.3% | 84.3% | 84.3% | 70.4% | 82.3% | 82.3% |
| Day 2 | 73.0% | 82.8% | 84.7% | 72.2% | 83.3% | 85.0% |
| Day 3 | 72.8% | 81.1% | 84.7% | 73.7% | 81.9% | 85.0% |
| Day 4 | 75.9% | 83.8% | 88.6% | 74.7% | 83.8% | 88.3% |
| Day 5 | 78.1% | 83.3% | 89.0% | 78.1% | 83.4% | 90.2% |
| Day 6 | 79.8% | 83.9% | 90.5% | 79.8% | 83.8% | 91.2% |
| Day 7 | 81.7% | 84.0% | 92.5% | 80.0% | 81.5% | 90.4% |

With S1, actual sales fall below the band on 6.4% (earlier) and 6.9% (latest) of days, and above it on 10.2% in both years.

### Uncertain forecasts

One forecast is one tank and one block. A forecast can have several reasons; the number in brackets counts the forecasts with that reason alone. S2 is the same as S1.

| Year | Method | Uncertain | Variation | Missing weather | Missing sales days | Short history |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Earlier | S0 | 583 of 2080 (28.0%) | 383 (347) | 29 (20) | 213 (125) | 52 (0) |
| Earlier | S1 | 421 of 2080 (20.2%) | 204 (178) | 36 (26) | 213 (151) | 52 (0) |
| Latest | S0 | 613 of 2080 (29.5%) | 408 (383) | 97 (68) | 148 (77) | 52 (0) |
| Latest | S1 | 399 of 2080 (19.2%) | 170 (155) | 111 (88) | 148 (81) | 52 (0) |

How a reason is counted:

- **Variation:** a day under 70% would be under 70% from cv and the horizon alone (95 − 100·cv − 2(d − 1)).
- **Missing weather:** a day under 70% has no weather.
- **Missing sales days:** more than 5% of the last 28 days have no sales (g > 5%).
- **Short history:** a similar-stations forecast, capped at 60%. It always comes with missing sales days.

**The cv fallbacks were never needed** in either year: every tank had a weekday with at least 2 values.

### Error per confidence group

Each day is grouped by its own confidence. The MAPE is of the same fc-stat-1.0.0 litres.

| Year | Day confidence | S0 n | S0 MAPE | S0 in band | S1 n | S1 MAPE | S1 in band | S2 in band |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Earlier | Below 70% | 839 | 10.2% | 91.4% | 870 | 8.5% | 88.0% | 93.3% |
| Earlier | 70–79% | 5725 | 8.3% | 81.7% | 7068 | 8.5% | 84.4% | 90.4% |
| Earlier | 80% and above | 7409 | 8.0% | 69.5% | 6035 | 7.9% | 81.4% | 83.8% |
| Earlier | of which 90% and above | 304 | 7.6% | 43.1% | 2 | 7.4% | 50.0% | 50.0% |
| Latest | Below 70% | 777 | 10.9% | 89.7% | 664 | 8.7% | 87.3% | 92.2% |
| Latest | 70–79% | 5668 | 8.4% | 82.0% | 7212 | 8.6% | 83.8% | 90.2% |
| Latest | 80% and above | 7563 | 8.2% | 69.3% | 6132 | 8.3% | 81.2% | 83.8% |
| Latest | of which 90% and above | 248 | 8.8% | 44.8% | 5 | 5.3% | 80.0% | 80.0% |

- **The S1 band is calibrated across confidence groups:** 81–88% in band, where S0 fell to 43–45% at 90% and above.
- **The confidence still separates the error only a little:** S1's MAPE is 7.9–8.7% in every group. 90% and above has almost gone, because a pooled cv no longer gets very low by chance.

### Noise per tank

For the 39 tanks with their own forecast, S1's mean cv per tank was:

- Earlier year: 0.075 to 0.139 (median 0.096). Latest year: 0.071 to 0.123 (median 0.099).
- Each tank's MAPE ranged from 6.5% to 11.0% (earlier) and 6.0% to 10.9% (latest).
- Across tanks, cv and MAPE are correlated at 0.95 in both years.

So the generated tanks are **not all equally noisy**, and cv picks the noisier ones out well. But they differ only within a narrow range: cv moves confidence by about 5 points between the calmest and the noisiest tank. The horizon (up to 12 points), missing weather (12) and missing sales days (10) move it more. None of these three changes the error in this data: all 7 days share one baseline, and the recorded weather is used as if it had been forecast. That is why confidence groups have almost the same MAPE.

### Known limitation: confidence barely separates the error

- **The band is well calibrated:** with S1, 81–88% of sales fall inside it in every confidence group, in both years.
- **The confidence percentage barely separates the real error on this data:** MAPE is 7.9–8.7% in every confidence group.
- **The SDD penalties stay** (2 points per horizon day, 12 per missing input, 10 for missing sales days). With real weather forecasts, later days and missing weather should affect the error. In this backtest they cannot: the recorded weather is used as if it had been forecast, and all 7 days share one baseline.
- **Checked on real data in P9-T4:** on UK fuel sales of 2026 the band holds 75.4% of the sales instead of 80%, and only 64% where the confidence is 90 or more.

### New-station experiment

Every normal series (own forecast) in every block was forecast again as a new station: all but its **last 10 sales days hidden**, so it uses similar stations. "Own" is the same day forecast from its full history.

| Year | Days | Own MAPE | Own bias | New-station MAPE | New-station bias | S0 in band | S1 in band | S2 in band |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Earlier | 13973 | 8.3% | -0.6% | 9.8% | -1.0% | 50.0% | **81.6%** | 86.6% |
| Latest | 14005 | 8.5% | -0.7% | 9.5% | -1.1% | 52.4% | **81.7%** | 86.9% |

- **The similar-stations litres are good:** about 1–1.5 points of MAPE worse than the station's own history, with a small bias (−1.0% to −1.1%).
- **S0's band fails for new stations** (50–52% in band). It takes cv from the scaled mean of the peers, and averaging several stations smooths away most of the day-to-day noise.
- **S1** (cv = sqrt(a² + b²): the peers' own noise plus the spread of their levels) covers 81.6–81.7%, about the same as for normal stations.
- Per day, S1 covers 79.0% to 85.4% (earlier) and 78.6% to 86.2% (latest).
- These forecasts are capped at 60% confidence (FR-83), so they are always flagged uncertain.

### Demo week (reference date 02 Nov 2026, S1): 19 of 40 forecasts uncertain

With S0 it was 22.

| Reason | Forecasts |
| --- | --- |
| Missing weather (06 and 07 Nov, days 4 and 5) | ST006, ST008, ST011, ST012, ST013, ST014 and ST019, both fuels (14) |
| Variation | ST003 P95, ST008 Diesel, ST010 P95, ST015 Diesel, ST018 P95 (5) |
| Missing sales days | ST008 Diesel, ST011 P95, ST012 Diesel, ST013 P95, ST015 Diesel, ST019 P95, ST020 P95 (7) |
| Short history | ST020 P95 (1) |

- **No longer uncertain with S1:** ST001 P95, ST017 Diesel and ST018 Diesel (22 − 3 = 19). One day's cv had been high by chance. ST006 Diesel loses its variation reason but stays flagged for missing weather.
- **Newly flagged for variation:** ST008 Diesel (cv 0.136), which was already uncertain for its other reasons.
- **The lowest day is now day 7** for every own-history tank without missing weather, because cv is the same on all 7 days and only the horizon term changes.
- **ST014 Petrol 95:** cv 0.134, 82% on day 1, overall 62% (07 Nov, missing weather).
- **ST020 Petrol 95:** cv 0.130 (a = 0.118, b = 0.055), 60% on every day.

## What flatters these numbers

These results are better than the same method would reach on real data. The ALG-02 numbers inherit this: smaller errors give a higher band coverage, and the missing-weather penalty costs confidence without costing accuracy.

1. **Weather is known exactly.** The recorded weather of each target day is used as if it had been forecast. A real weather forecast has errors.
2. **Events work exactly as the model assumes.** The generator applies each event as exactly × (1 + impact_pct / 100), with one event per region and day. That is the same as Equation 4, and the event rows are complete and correct.
3. **The weekly pattern has the model's shape.** The generator multiplies a fixed weekday profile into every day, which is exactly what a same-weekday average captures.
4. **The calendar is known and complete.** Every holiday has a row, and no holiday is announced late or moved.
5. **Clean history.** Missing days are rare (at most 6 in a row) and there are no zero-sale days. Outliers (about 0.4% of days) are the only shocks.

What does **not** flatter them:

- The weather table (≥ 30 °C → 1.04, rain → 0.95) differs from the generator's (rain 0.93, ≥ 33 °C 1.03, ≤ 8 °C 0.97).
- The holiday factor is estimated from sales, never copied from the generator (holiday 0.88, eve 1.08, Eid 0.75, Ramadan 0.94).
