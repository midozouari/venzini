# Model card: `fc-ml-1.0.0`

**What it does.** From a reference day (the last day with known sales) it forecasts the fuel sales of the next 7 days, with a low and a high value. It predicts a ratio: sales of the target day / average of the 28 days up to the reference day. Multiply by this average to get litres.

**What it is.** Three gradient boosting models (LightGBM 4.7.0) with the same inputs: middle, low (10%) and high (90%). **Venzini uses it since P9-T5**, for the tanks where it was clearly better than the formula: see "In Venzini".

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
| 10  | `temperature_vs_28_days` | Temperature of the target day minus the average of the last 28 days, °C   | as a weather forecast (1)       |
| 11  | `weekday`                | Weekday of the target day, 0 = first working day of the week              | always                          |
| 12  | `is_weekend`             | 1 = the target day is in the weekend (a setting of the country)           | always                          |
| 13  | `season_sin`             | Time of the year, first number of a circle (31 Dec is next to 1 Jan)      | always                          |
| 14  | `season_cos`             | Time of the year, second number of the circle                             | always                          |
| 15  | `is_holiday`             | 1 = the target day is a holiday                                           | always                          |
| 16  | `days_to_holiday`        | Days from the target day to the next holiday, 5 = 5 or more               | always                          |
| 17  | `days_since_holiday`     | Days since the last holiday before the target day, 5 = 5 or more          | always                          |
| 18  | `christmas_day`          | 24 Dec = 1, 25 Dec = 2 ... 2 Jan = 10, other days = 0                     | always                          |
| 19  | `special_1`              | 1 = the same weekday 1 week(s) before was a holiday or in 24 Dec to 2 Jan | always                          |
| 20  | `special_2`              | 1 = the same weekday 2 week(s) before was a holiday or in 24 Dec to 2 Jan | always                          |
| 21  | `special_3`              | 1 = the same weekday 3 week(s) before was a holiday or in 24 Dec to 2 Jan | always                          |
| 22  | `special_4`              | 1 = the same weekday 4 week(s) before was a holiday or in 24 Dec to 2 Jan | always                          |

(1) Trained and measured with the real weather. In use, only a weather forecast is known.

**Left out on purpose.** Stock and deliveries: in the UK data they are averages of many stations, so they move slowly; the tank of one real station goes from full to nearly empty, and the model has never seen that. Rain, wind and past stock are not in Venzini's database. The cost is small (choice period, same settings):

| Version                                                       | MAPE      |
| ------------------------------------------------------------- | --------- |
| 27 inputs: no price, no traffic                               | 4.41%     |
| 24 inputs: also without rain, wind and past stock             | 4.50%     |
| **22 inputs: also without stock and deliveries (this model)** | **4.47%** |
| 21 inputs: also without the temperature                       | 4.60%     |

"Ratio" = divided by the average sales of the 28 days. Weekend and first working day are settings of the country (`ml/src/features.py`).

## From the trees to the forecast

1. low = low model - 0.0066; high = high model + 0.0066 (the exact number is in the JSON file).
2. Never under 0, and always low <= middle <= high.
3. Litres = ratio x average of the 28 days.

## In Venzini

- The API reads the trees with its own TypeScript code (`apps/api/src/forecast/engine/ml`), from a compact copy of these files. The 200 cases of `reference-cases.json` give the same numbers (difference under 0.000000001).
- **It is not used everywhere.** The engine `fc-auto-1.0.0` compares it with the formula for each station and fuel, on the last 56 days, and uses it only if its error is at least 10% lower. It needs 84 days in a row with sales. On the sample data, 1 tank of 40 uses it.
- **The range** gets a second widening for each tank, from the errors of the same 56 days. It is never narrower than the saved one.
- **Settings for Tunisia:** weekend Saturday and Sunday, first working day Monday, the holidays of Venzini's calendar. `christmas_day` is always 0, and `special_1` to `special_4` are 1 only for these holidays.
- **Local events** are unknown to the model: its forecast is multiplied by the event factor of the formula.
- **On UK sales of 2026** the engine that chooses has a MAPE of 4.89% (formula 7.47%, model alone 4.77%, one reference day a week), uses the model for 94% of the forecasts, and its range holds 83.1% of the real sales, at least 74% in every series.

## Periods

| Period         | Target days                | Used for                                      |
| -------------- | -------------------------- | --------------------------------------------- |
| Training       | 24 Feb 2020 to 31 Dec 2024 | learn                                         |
| Choice         | 1 Jan to 30 Jun 2025       | choose the model, the settings and the inputs |
| Range check    | 1 Jul to 31 Dec 2025       | adjust the range                              |
| Final training | 24 Feb 2020 to 31 Dec 2025 | the saved files, same settings                |
| Final test     | 1 Jan to 27 Sep 2026       | opened once, in P9-T4: see below              |

Data: road fuel sales of 176 UK areas (DESNZ), one reference day in three. Left out: every row that touches a lockdown or the fuel panic of 2021, also inside the 28 days before.

**Sources and licences**, for the model files and for the rows in `reference-cases.json`, `input-cases.json` and `edge-cases.json`:

- Road fuel sales (Department for Energy Security and Net Zero) and bank holidays (GOV.UK): contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). The weekdays of 2020 come from the Python library `holidays` (MIT licence).
- Temperature: [Weather data by Open-Meteo.com](https://open-meteo.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: one point per region, rounded, then the difference with the 28 days before.

## Settings

400 trees, 63 leaves, learning rate 0.06, at least 200 rows per leaf, 50% of the inputs and 80% of the rows per tree, seed 42. Middle: absolute error. Low and high: quantile 10% and 90%.

## Errors

### The final test: the saved files on 2026

1 Jan to 27 Sep 2026, days that the model had never seen, opened once (`ml/notebooks/05_final_test.ipynb`). **This is the real error of the model.**

| Forecast                         | Fuel   | MAPE      | MAE   | RMSE  | R2    | Bias   | Real sales inside the range |
| -------------------------------- | ------ | --------- | ----- | ----- | ----- | ------ | --------------------------- |
| **`fc-ml-1.0.0`**                | both   | **4.79%** | 332 L | 503 L | 0.956 | -0.15% | 78.9%                       |
| `fc-ml-1.0.0`                    | petrol | 4.94%     | 342 L | 519 L | 0.932 | -0.06% | 79.2%                       |
| `fc-ml-1.0.0`                    | diesel | 4.65%     | 322 L | 486 L | 0.968 | -0.23% | 78.6%                       |
| Venzini's formula, fc-stat-1.0.0 | both   | 7.45%     | 518 L | 756 L | 0.900 | -3.07% | 75.4%                       |
| Same weekday last week           | both   | 7.94%     | 548 L | 918 L | 0.853 | -0.91% | -                           |

- **By month:** 7.5% in March and 7.0% in April 2026 (a fuel rush when the war in Iran began, then quiet weeks); 3.4% to 5.3% in the other months.
- **By region:** 4.0% to 5.5%, but 8.1% in Northern Ireland.
- **Range:** 78.9% on average, but not in each area: only 55% of the 352 series are believable for 80% (binomial check, a guide and not a proof).
- **Busy days** (more than 10% above the average of the same weekday in the 4 weeks before): it finds 42% of them, and 82% of its alarms are true. With the high value: 79% and 37%.
- **Temperature unknown:** 4.86%, with the average of the last 7 days in its place. Venzini does something else: when a day of the weather is missing, the trees read the difference with the last 28 days as 0. That rule was not measured on real sales; Python and TypeScript give the same answers with it (`edge-cases.json`).
- **Regions never seen** in the training: 4.88%. **Shops in Ecuador:** 17.0%, no better than "same weekday last week" (16.7%); trained again there with the same settings: 10.6% (`ml/notebooks/06_other_places.ipynb`).

### Before the final training: 2025

Measured with the model trained until 31 Dec 2024.

| Period               | Fuel   | MAPE  | MAE   | RMSE  | R2    | Bias   | Real sales inside the range |
| -------------------- | ------ | ----- | ----- | ----- | ----- | ------ | --------------------------- |
| 1 Jan to 30 Jun 2025 | both   | 4.47% | 298 L | 437 L | 0.968 | -0.29% | 79.7%                       |
| 1 Jan to 30 Jun 2025 | petrol | 4.68% | 300 L | 437 L | 0.952 | -0.05% | 78.5%                       |
| 1 Jan to 30 Jun 2025 | diesel | 4.27% | 295 L | 437 L | 0.976 | -0.52% | 80.9%                       |
| 1 Jul to 31 Dec 2025 | both   | 4.37% | 290 L | 414 L | 0.970 | +0.11% | 80.0%                       |
| 1 Jul to 31 Dec 2025 | petrol | 4.55% | 302 L | 428 L | 0.954 | -0.01% | 78.5%                       |
| 1 Jul to 31 Dec 2025 | diesel | 4.19% | 278 L | 399 L | 0.979 | +0.22% | 81.4%                       |
| Whole of 2025        | both   | 4.42% | 294 L | 426 L | 0.969 | -0.09% | 79.9%                       |
| Whole of 2025        | petrol | 4.61% | 301 L | 433 L | 0.953 | -0.03% | 78.5%                       |
| Whole of 2025        | diesel | 4.23% | 287 L | 418 L | 0.977 | -0.15% | 81.2%                       |

For comparison, "same weekday last week" has a MAPE of 7.6% on the choice period. The range was adjusted on 1 Jul to 31 Dec 2025, so its 80% there is true by construction; the 79.7% of January to June is the fair number.

## Limits

- A UK area is an average of many stations. **One real station is harder to forecast**, and its range must be wider.
- The choice period was used to choose the settings, so its error may look a little too good.
- The range was adjusted before the final training. On 2026 it holds 78.9% on average, but it is too narrow in the difficult areas (Northern Ireland 66%, London 74%) and too wide in the easy ones.
- The weather was the real one, not a forecast. With the average of the last 7 days in the place of the temperature, the error is only 0.06 points higher.
- **It does not know Ramadan** and learned no Tunisian sales. Real stations need a new training with their own sales.
- It does not see the stock: if a tank runs dry, the sales stop, and the model does not know it.
- Christmas Day is hard (error near 54% in 2025), and so is a storm that nobody knows in advance.
- It never learned from a lockdown or a fuel panic. Do not trust it in a crisis: in the rush of 2 to 4 March 2026 it was 14 to 22% too low.
- `season_sin` and `season_cos` learned the British year. Another climate, or the south of the world, needs a new training. We may say "designed to adapt to another place, tested on unseen regions and on the shops of another country", not "it works everywhere".
