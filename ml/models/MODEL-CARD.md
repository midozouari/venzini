# Model card: `fc-ml-1.0.0`

**What it does.** From a reference day (the last day with known sales) it forecasts the fuel sales of the next 7 days, with a low and a high value. It predicts a ratio: sales of the target day / average of the 28 days up to the reference day. Multiply by this average to get litres.

**What it is.** Three gradient boosting models (LightGBM 4.7.0) with the same inputs: middle, low (10%) and high (90%). Venzini does not use it yet.

| File                                              | Content                                                                                                                                  |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `fc-ml-1.0.0-low.txt`, `-middle.txt`, `-high.txt` | the trees, in the text format of LightGBM (together 7.4 MB)                                                                              |
| `fc-ml-1.0.0.json`                                | inputs in order, range adjustment, order of the steps, settings, periods, errors                                                         |
| `reference-cases.json`                            | 200 real examples of 2025: inputs, raw values of the three models, exact final outputs. Any copy of the model must give the same numbers |

## Inputs, in order

|     | Input                    | Meaning                                                                   | Known                           |
| --- | ------------------------ | ------------------------------------------------------------------------- | ------------------------------- |
| 1   | `days_ahead`             | Days between the reference day and the target day, 1 to 7                 | always                          |
| 2   | `is_diesel`              | 1 = diesel, 0 = petrol                                                    | always                          |
| 3   | `same_weekday_1`         | Sales of the same weekday, 1 week(s) before the target day (ratio)        | at the end of the reference day |
| 4   | `same_weekday_2`         | Sales of the same weekday, 2 week(s) before the target day (ratio)        | at the end of the reference day |
| 5   | `same_weekday_3`         | Sales of the same weekday, 3 week(s) before the target day (ratio)        | at the end of the reference day |
| 6   | `same_weekday_4`         | Sales of the same weekday, 4 week(s) before the target day (ratio)        | at the end of the reference day |
| 7   | `last_7_days`            | Average sales of the last 7 days (ratio)                                  | at the end of the reference day |
| 8   | `last_day`               | Sales of the reference day (ratio)                                        | at the end of the reference day |
| 9   | `variation`              | How much the sales vary: standard deviation of the 28 days (ratio)        | at the end of the reference day |
| 10  | `stock_pct`              | Stock at the end of the reference day, % of a full tank                   | at the end of the reference day |
| 11  | `stock_vs_28_days`       | Stock minus its average of 28 days, in points of %                        | at the end of the reference day |
| 12  | `deliveries_7_days`      | Average deliveries of the last 7 days (ratio to the average sales)        | at the end of the reference day |
| 13  | `temperature_vs_28_days` | Temperature of the target day minus the average of the last 28 days, °C   | as a weather forecast (1)       |
| 14  | `rain_mm`                | Rain of the target day, mm                                                | as a weather forecast (1)       |
| 15  | `wind_kmh`               | Strongest wind of the target day, km/h                                    | as a weather forecast (1)       |
| 16  | `weekday`                | Weekday of the target day, 0 = first working day of the week              | always                          |
| 17  | `is_weekend`             | 1 = the target day is in the weekend (a setting of the country)           | always                          |
| 18  | `season_sin`             | Time of the year, first number of a circle (31 Dec is next to 1 Jan)      | always                          |
| 19  | `season_cos`             | Time of the year, second number of the circle                             | always                          |
| 20  | `is_holiday`             | 1 = the target day is a holiday                                           | always                          |
| 21  | `days_to_holiday`        | Days from the target day to the next holiday, 5 = 5 or more               | always                          |
| 22  | `days_since_holiday`     | Days since the last holiday before the target day, 5 = 5 or more          | always                          |
| 23  | `christmas_day`          | 24 Dec = 1, 25 Dec = 2 ... 2 Jan = 10, other days = 0                     | always                          |
| 24  | `special_1`              | 1 = the same weekday 1 week(s) before was a holiday or in 24 Dec to 2 Jan | always                          |
| 25  | `special_2`              | 1 = the same weekday 2 week(s) before was a holiday or in 24 Dec to 2 Jan | always                          |
| 26  | `special_3`              | 1 = the same weekday 3 week(s) before was a holiday or in 24 Dec to 2 Jan | always                          |
| 27  | `special_4`              | 1 = the same weekday 4 week(s) before was a holiday or in 24 Dec to 2 Jan | always                          |

(1) Trained and measured with the real weather. In use, only a weather forecast is known.

"Ratio" = divided by the average sales of the 28 days. Weekend and first working day are settings of the country (`ml/src/features.py`).

## From the trees to the forecast

1. low = low model - 0.0056; high = high model + 0.0056 (the exact number is in the JSON file).
2. Never under 0, and always low <= middle <= high.
3. Litres = ratio x average of the 28 days.

## Periods

| Period         | Target days                | Used for                                      |
| -------------- | -------------------------- | --------------------------------------------- |
| Training       | 24 Feb 2020 to 31 Dec 2024 | learn                                         |
| Choice         | 1 Jan to 30 Jun 2025       | choose the model, the settings and the inputs |
| Range check    | 1 Jul to 31 Dec 2025       | adjust the range                              |
| Final training | 24 Feb 2020 to 31 Dec 2025 | the saved files, same settings                |
| Final test     | 1 Jan to 27 Sep 2026       | **closed** until task P9-T4                   |

Data: road fuel sales of 176 UK areas (DESNZ), one reference day in three. Left out: every row that touches a lockdown or the fuel panic of 2021, also inside the 28 days before.

## Settings

400 trees, 63 leaves, learning rate 0.06, at least 200 rows per leaf, 50% of the inputs and 80% of the rows per tree, seed 42. Middle: absolute error. Low and high: quantile 10% and 90%.

## Errors

Measured with the model trained until 31 Dec 2024. **The saved files, trained until 31 Dec 2025, have no measured error yet:** that is the final test of 2026.

| Period               | Fuel   | MAPE  | MAE   | RMSE  | R2    | Bias   | Real sales inside the range |
| -------------------- | ------ | ----- | ----- | ----- | ----- | ------ | --------------------------- |
| 1 Jan to 30 Jun 2025 | both   | 4.41% | 295 L | 430 L | 0.969 | -0.18% | 78.6%                       |
| 1 Jan to 30 Jun 2025 | petrol | 4.61% | 297 L | 430 L | 0.953 | +0.15% | 77.5%                       |
| 1 Jan to 30 Jun 2025 | diesel | 4.21% | 293 L | 430 L | 0.977 | -0.48% | 79.6%                       |
| 1 Jul to 31 Dec 2025 | both   | 4.19% | 280 L | 400 L | 0.972 | +0.08% | 80.0%                       |
| 1 Jul to 31 Dec 2025 | petrol | 4.34% | 289 L | 410 L | 0.958 | +0.04% | 79.0%                       |
| 1 Jul to 31 Dec 2025 | diesel | 4.03% | 272 L | 391 L | 0.980 | +0.13% | 80.9%                       |
| Whole of 2025        | both   | 4.30% | 288 L | 415 L | 0.971 | -0.05% | 79.3%                       |
| Whole of 2025        | petrol | 4.47% | 293 L | 420 L | 0.956 | +0.09% | 78.3%                       |
| Whole of 2025        | diesel | 4.12% | 283 L | 411 L | 0.978 | -0.18% | 80.3%                       |

For comparison, "same weekday last week" has a MAPE of 7.6% on the choice period. The range was adjusted on 1 Jul to 31 Dec 2025, so its 80% there is true by construction; the 78.6% of January to June is the fair number.

## Limits

- A UK area is an average of many stations. **One real station is harder to forecast**, and its range must be wider.
- The choice period was used to choose the settings, so its error may look a little too good.
- The range was adjusted before the final training. We suppose that it still fits.
- The weather was the real one, not a forecast.
- Venzini's database has no rain in mm, no wind and no stock levels of the past days. Three inputs need them: `rain_mm`, `wind_kmh` and `stock_vs_28_days`. Without the three, the error goes from 4.41% to 4.50% (choice period).
- Christmas Day is hard (error near 50% in 2025), and so is a storm that nobody knows in advance.
- It never learned from a lockdown or a fuel panic. Do not trust it in a crisis.
- `season_sin` and `season_cos` learned the British year. Another climate, or the south of the world, needs a new training.
