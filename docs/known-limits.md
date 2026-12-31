# Known limits of Venzini 1.0.0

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

## The trained forecast model and the simulation

| Limit | What it means | Source |
| --- | --- | --- |
| The trained model learned from areas of the United Kingdom | Real stations need a new training with their own sales. Until then a tank uses the model only where it was clearly better; on the sample data that is 1 tank of 40 | [Model card](../ml/models/MODEL-CARD.md) |
| It needs 84 days in a row with sales | One missing day keeps the formula for 12 weeks | [Deviations](sdd-deviations.md), P9-T5 |
| It does not know Ramadan | The formula does not know it either: both can be wrong in that month | same |
| **Venzini drives many more km than a simple rule** | In the simulation of 28 days it drove 6 to 11 times the km of a rule that waits until a tank is under its safety stock and then fills it. Venzini fills a tank for 7 days only, so the next day it is under the line again, and nearly every station gets a small delivery (about 1,200 L) every day. In return it keeps 28% to 36% less fuel in the tanks. Nobody ran out of fuel with either. Fewer, larger deliveries would need a new rule, which neither the SRS nor the SDD has | [TC-AI-05](ai-evaluation.md) |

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
| The tools that trained the model (`ml/`) use LightGBM 4.7.0, which has a known weakness without a corrected version (CVE-2026-92786, High). It is not in the product. Never load a model file that comes from somewhere else | [Security report](security-report.md) |

## Tests

| Limit | Source |
| --- | --- |
| Never tried on macOS: no machine. Windows and Linux are tested | TC-PORT-01 |
| The published images are for Intel and AMD processors. On another one, build them ([installation guide](installation-guide.md#a-venzini-in-docker)) | Release 1.0.0 |
| The unit tests of the web app (91.4% of its lines) have no layout: the drawing of the maps and the real drags are tested in the browser only | [Quality report](quality-report.md) |
