# Data dictionary

Two clean tables, made by `python ml/src/build.py`. They stay apart: never add them together.

- **UK**: `ml/data/uk_daily.parquet` (also in `private-data/phase-9/clean/`). One row per day, area and fuel: 857,472 rows, 27 Jan 2020 to 27 Sep 2026.
- **Ecuador**: `private-data/phase-9/clean/ecuador_daily.parquet`, on the computer only. One row per day and shop: 91,152 rows, 1 Jan 2013 to 15 Aug 2017.

**"Known when"** says from which day a value may be used in a forecast. A value that is known later than the day of the row must never be used to forecast that day.

**Licences:** OGL = [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). CC BY = [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/).

## UK table

| Column                        | Meaning                                                                                                           | Unit                                        | Known when                  | Source              | Licence |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------- | ------------------- | ------- |
| `date`                        | Day of the sales                                                                                                  | day                                         | always                      | DESNZ               | OGL     |
| `weekday`                     | Name of the day                                                                                                   | text                                        | always                      | DESNZ               | OGL     |
| `place_id`                    | Code of the small area (ITL3). Always use the code, not the name                                                  | text                                        | always                      | DESNZ               | OGL     |
| `place_name`                  | Name of the small area                                                                                            | text                                        | always                      | DESNZ               | OGL     |
| `region_id`, `region`         | Code and name of the region (ITL1), 12 regions                                                                    | text                                        | always                      | DESNZ               | OGL     |
| `nation`                      | England, Wales, Scotland or Northern Ireland                                                                      | text                                        | always                      | from the region     | OGL     |
| `fuel_type_id`                | `P95` (petrol) or `DIESEL`, as in Venzini                                                                         | text                                        | always                      | DESNZ               | OGL     |
| `sales`                       | Average sales of **one station** of the area. It is an average of many stations, not a real station               | litres per station and day                  | after the day               | DESNZ               | OGL     |
| `deliveries`                  | Average litres delivered to one station of the area                                                               | litres per station and day                  | after the day               | DESNZ               | OGL     |
| `stock_pct`                   | Average stock at the end of the day (rounded to 2 decimals)                                                       | % of a full tank                            | after the day               | DESNZ               | OGL     |
| `temperature_c`               | Mean temperature, in the largest city of the region                                                               | °C                                          | after the day (1)           | Open-Meteo          | CC BY   |
| `rain_mm`                     | Everything that fell: rain, and melted snow                                                                       | mm                                          | after the day (1)           | Open-Meteo          | CC BY   |
| `wind_kmh`                    | Strongest wind of the day at 10 m                                                                                 | km/h                                        | after the day (1)           | Open-Meteo          | CC BY   |
| `weather_code`                | WMO code of the **worst** weather of the day                                                                      | code                                        | after the day (1)           | Open-Meteo          | CC BY   |
| `weather`                     | The code as a condition of Venzini: 0, 1 = `sunny`; 2, 3, 45, 48 = `cloudy`; all others = `rain`                  | text                                        | after the day (1)           | from `weather_code` | CC BY   |
| `holiday`, `is_holiday`       | Name of the bank holiday of the nation (empty = none), and true or false                                          | text, true/false                            | always                      | GOV.UK (2)          | OGL     |
| `price_pence_per_l`           | Average UK pump price of this fuel, the last one already published                                                | pence per litre, taxes included             | already known on `date`     | DESNZ               | OGL     |
| `price_date`                  | The Monday of this price. It is used from the Tuesday                                                             | day                                         | already known on `date`     | DESNZ               | OGL     |
| `traffic_all`                 | Road traffic of Great Britain on `traffic_date`, all vehicles. Empty for Northern Ireland                         | 1.00 = same weekday, first week of Feb 2020 | already known on `date` (3) | Dept for Transport  | OGL     |
| `traffic_cars`, `traffic_hgv` | The same for cars, and for trucks (heavy goods vehicles)                                                          | same                                        | already known on `date` (3) | Dept for Transport  | OGL     |
| `traffic_date`                | The day that the three traffic numbers describe. **Not** the day of the row: it is 4 to 38 days older             | day                                         | already known on `date` (3) | Dept for Transport  | OGL     |
| `is_lockdown`                 | The law of the nation said "stay at home"                                                                         | true/false                                  | see (4)                     | laws, see below     | OGL     |
| `is_fuel_panic`               | 23 Sep to 3 Oct 2021                                                                                              | true/false                                  | see (4)                     | DESNZ, "Highlights" | OGL     |
| `is_christmas_new_year`       | 24 December to 2 January                                                                                          | true/false                                  | always                      | calendar            | –       |
| `is_unusual`                  | Sales under 30% or over 200% of the median of the 28 days before. Empty in the first 28 days                      | true/false                                  | after the day               | calculated          | –       |
| `is_other_unusual`            | Unusual, but outside the three periods above                                                                      | true/false                                  | after the day               | calculated          | –       |
| `unusual_reason`              | `christmas_new_year`, `lockdown`, `fuel_panic`, `storm_eowyn`, `state_funeral` or `unknown`; empty if not unusual | text                                        | after the day               | see notebook 1      | –       |

1. This is the weather that really happened. To forecast tomorrow, only a weather **forecast** is known.
2. The GOV.UK list starts in 2021. The weekdays of 2020 come from the Python library `holidays` (MIT licence), compared with GOV.UK on 2021 to 2026: the only differences are weekend days, which GOV.UK never lists.
3. The traffic is **published once a month**, on the second Thursday, with the data up to the Monday before. We use it from the day after. So the last known day can be more than 5 weeks old. We use today's calendar and today's (corrected) numbers for all the years. Never join the traffic of the same day for a forecast.
4. A mark to explain the past or to leave days out. Nobody knew these dates long before.

The dates of the lockdowns and the link to each law are in `ml/src/periods.py` and in notebook 1.

The sales of the areas are published once per quarter. In Venzini the station's own sales take this place, and they are known the next day.

## Types of areas

`ml/data/area_groups.csv`, made by notebook 3 from the UK table, 2022 to 2024: `place_id` and `group` (1 = Big city, 2 = Working week, 3 = Summer holidays, 4 = Quiet Sunday). It comes from the road fuel sales of the Department for Energy Security and Net Zero: Open Government Licence v3.0.

## Ecuador table

Source of all the columns: Corporación Favorita, Kaggle competition "Store Sales". **The rules of the competition do not allow sharing the data: no row may leave the computer.** The columns with the same name have the same meaning as above; weather, price, traffic, deliveries and stock do not exist here.

| Column                     | Meaning                                                                                  | Unit                  | Known when    |
| -------------------------- | ---------------------------------------------------------------------------------------- | --------------------- | ------------- |
| `date`, `weekday`          | Day of the sales                                                                         | day, text             | always        |
| `place_id`, `place_name`   | The shop, `EC-01` to `EC-54`. One **real** shop, not an average                          | text                  | always        |
| `city`, `region`, `nation` | City and state of the shop; Ecuador                                                      | text                  | always        |
| `sales`                    | All product families together. Empty when the shop is closed or not open yet             | units, **not** litres | after the day |
| `holiday`, `is_holiday`    | National, regional or local day off. A transferred day counts on its new date only       | text, true/false      | always        |
| `event`                    | Something special that is not a day off (football, Black Friday, the earthquake of 2016) | text                  | mostly after  |
| `is_before_opening`        | Before the first sale of the shop                                                        | true/false            | after the day |
| `is_closed`                | No sale at all that day                                                                  | true/false            | after the day |
| `is_christmas_new_year`    | 24 December to 2 January                                                                 | true/false            | always        |
| `is_unusual`               | Under 30% or over 200% of the median of the 28 days before (at least 21 open days)       | true/false            | after the day |
