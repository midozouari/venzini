# Known limits of Venzini v1

What version 1 does not do, or does only up to a point. Everything here is known and accepted; the open work is in the [backlog](backlog.md).

## Using it

| Limit | What it means | Source |
| --- | --- | --- |
| Without the demo data, only the accounts can be used | After the [first administrator](installation-guide.md#without-the-demo-data-the-first-administrator) is made, users can be added and can log in, but every page is empty. No page or command adds fuel types, warehouses, tankers, drivers, sales history, weather and events, or the settings of the calculations (TBL-26). A station needs a fuel type, so none can be added either: no forecast and no plan. "Generate plan" says which data is missing. The data must first be put in the database by other means | Entries 143, 144 |
| The sample data ends on 02 Nov 2026 | Plans can be made for 03 to 09 Nov 2026. Your own actions have the real date | Phase 8 plan, Q1 |
| Simulated weather, events and distances | No connection to a real service; prices and levels are invented | SRS §20 |
| Not a public site | It answers on your own computer only. A real installation needs a real address and certificate | P8-T3 |
| A 9th tanker repeats a route colour | There are 8 route colours | Backlog, P6-T3 |
| A partly served fuel does not say why | Stock or tanker size: the plan does not tell which | Backlog, P6-T5 |
| Driver hours and rules for dangerous goods are not checked | Only tank, tanker, stock and time rules are | SRS NFR-18 |

## Speed

| Limit | Measured | Source |
| --- | --- | --- |
| Made for about 20 people at once | At about 30 requests a second the API is full; it stays alive with 100 users, only slower | [Performance report](performance-report.md) |
| One plan is calculated at a time | From 40 users a new plan can take more than 10 s, and some are refused (429) | same |
| With 20 users, an edit of a quantity can take more than 2 s | p95 2.6 s on the slower machine | same |
| The logs of the API keep the newest 90 files, of 50 MB at most | On a normal day there is one file, so 90 days. After a flood, fewer days | SEC-P8-05 |
| Some unused forecasts stay | The daily purge keeps every forecast that a stored plan *could* have used, because a plan does not store which ones it used | [Deviations](sdd-deviations.md), SDD 5.5.5 |

## Security

| Limit | Source |
| --- | --- |
| The total of a warehouse that served a single station would show the forecast of that station. In the sample data every warehouse serves at least 6 | SEC-P5-02 |
| An edit that calculates a new plan counts in the limit of 120 requests a minute, not in the 6 new plans a minute | SEC-P7-01 |
| Someone who has the database password of `venzini_app` could make the daily purge delete an undecided plan and its edits too early. No request to the API can do it, and the decision log is safe | SEC-KL-01 |

## Tests

| Limit | Source |
| --- | --- |
| Never tried on macOS: no machine. Windows and Linux are tested | TC-PORT-01 |
| The unit tests of the web app (90.7% of its lines) have no layout: the drawing of the maps and the real drags are tested in the browser only | [Quality report](quality-report.md) |
| The test with 5 non-technical people is not done: decided on 31 December 2026. The guide and the sheets are ready | TC-USE-01, [guide](usability/tc-use-01-guide.md) |
