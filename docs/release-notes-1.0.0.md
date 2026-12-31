# Venzini 1.0.0

31 December 2026. The first complete version.

## What Venzini does

Venzini helps a fuel distributor decide, each day, which stations get fuel, how much, and by which tanker.

- **Forecast:** the sales of the next 7 days for each station and fuel, with a confidence level and the reasons.
- **Risk:** the stations that will run out first, with the hours left.
- **Plan:** the litres, the tankers, the order of the stops, the times and the fuel cost, on a map.
- **Changes:** move a stop or change a quantity, and see at once the cost, the delays and the risks.
- **Decision:** nothing is final before the operations manager approves it. Each decision is kept in a history that nobody can change.

Three roles use it: operations manager, dispatcher and system admin. Venzini never sets a price, never controls equipment and never sends a tanker by itself.

## How to start it

You need Docker, the files of the project and a `.env` file made from `.env.example`:

```bash
docker compose -f docker-compose.yml -f docker-compose.release.yml up -d --wait web
```

Then open http://localhost:8080. Every step is in the [installation guide](installation-guide.md#d-venzini-from-the-published-images), with two other ways: build it yourself, or try the demo without a database.

## The main numbers

| What | Result |
| --- | --- |
| Tests | 2,429 unit tests, 1,729 API tests on a real database, 81 browser tests on the real API and 88 on the demo, 22 on the containers, 39 in Python. All pass |
| Coverage | API 98.4% of statements; web app 91.4% of lines |
| Forecast error (MAPE) | 8.8% on the sample data. The trained model alone: 4.8% on real fuel sales of UK areas in 2026, days it had never seen |
| Speed | 20 users for 4 hours: 95% of the answers within 183 ms, no error. The limit is about 30 requests a second |
| Defects | 49 found since the start, 1.5 for 1,000 lines of code. All are repaired, except accepted limits |
| Security | No High and no Medium finding open in the product |

Sources: [CI run 52990937911](https://github.com/midozouari/venzini/actions/runs/52990937911), [quality report](quality-report.md), [performance report](performance-report.md), [security report](security-report.md), [forecast evaluation](ai-evaluation.md), [model card](../ml/models/MODEL-CARD.md).

## What you should know before you use it

- **The sample data is generated.** The stations, sales, prices and tank levels are invented. The results on them show that Venzini follows its rules, not that it is right about a real network.
- **Less fuel in the tanks, but many more km.** In a simulation of 28 days, Venzini kept 28% to 36% less fuel in the tanks than a simple rule (wait until a tank is under its safety stock, then fill it). But it drove 6 to 11 times the km, because it makes many small deliveries. Nobody ran out of fuel with either. The simulation does not prove that Venzini avoids stockouts better.
- **The trained model learned from areas of the United Kingdom,** not from single stations. Venzini uses it for a tank only when it was clearly better there; on the sample data that is 1 tank of 40. Real stations need a new training with their own sales.
- **Without the demo data, only the accounts can be used.** No page adds warehouses, tankers or sales history: the data must be put in the database by other means.
- **It runs on one computer** and answers on that computer only. The weather, the events and the distances are simulated. It was never tried on macOS.
- **LightGBM**, the tool that trained the model, has a known weakness without a corrected version. It is not in the product.

The complete list: [known limits](known-limits.md). What comes next: [backlog](backlog.md).
