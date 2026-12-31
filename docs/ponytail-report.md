# The Ponytail pass: before and after

P8-T9 makes the code of Venzini smaller without changing what it does. This page holds the same measures, taken by the same commands, before and after.

**Measured before:** commit `13c6e10` of `main`, tag `before-ponytail`, on 31 December 2026. **After:** branch `optimize-ponytail`, the commit `24da700`, on the same day.

## The numbers

| What | Command | Before | After |
| --- | --- | --- | --- |
| Product code: files / lines / lines of code | `node scripts/measure-code.mjs` | 343 / 43,163 / 35,826 | 349 / 43,702 / 36,171 |
| Test code: files / lines / lines of code | `node scripts/measure-code.mjs` | 331 / 50,042 / 43,998 | 337 / 49,961 / 43,900 |
| Scripts: files / lines / lines of code | `node scripts/measure-code.mjs` | 22 / 2,009 / 1,684 | 23 / 2,108 / 1,765 |
| All the code: files / lines / lines of code | `node scripts/measure-code.mjs` | 696 / 95,214 / 81,508 | 709 / 95,771 / 81,836 |
| Product code: characters / tokens (estimate) | `node scripts/measure-code.mjs` | 1,642,288 / 410,572 | 1,637,143 / 409,286 |
| Test code: characters / tokens (estimate) | `node scripts/measure-code.mjs` | 2,057,215 / 514,304 | 2,052,831 / 513,208 |
| Scripts: characters / tokens (estimate) | `node scripts/measure-code.mjs` | 79,893 / 19,973 | 83,707 / 20,927 |
| All the code: characters / tokens (estimate) | `node scripts/measure-code.mjs` | 3,779,396 / 944,849 | 3,773,681 / 943,420 |
| Direct dependencies, product / dev, all the package.json added | `node scripts/measure-code.mjs` | 47 / 72 | 47 / 72 |
| Functions above complexity 10, TypeScript and JavaScript | `pnpm exec eslint . --no-inline-config -f json`, rule `complexity` only | 34, highest 43 | **0**, highest 10 |
| Functions above complexity 10, `ml/src` | `ruff check ml/src --select C901 --config 'lint.mccabe.max-complexity=10' --ignore-noqa --isolated` (ruff 0.17.1) | 0 | 0 |
| Duplication | `pnpm dup` | 98 clones, 890 lines of 92,279 (0.96%) | 76 clones, 674 lines of 93,005 (0.72%) |
| Largest page, JS and CSS compressed (limit 250 kB) | `pnpm build`, then `pnpm size` | 242.2 kB (planner) | 243.1 kB (planner) |
| Docker image `venzini-web` | `docker compose build`, then `docker images` | 32.7 MB | 32.7 MB |
| Docker image `venzini-api` | `docker compose build`, then `docker images` | 394 MB | 394 MB |
| Docker image `venzini-api-migrate` | `docker compose build`, then `docker images` | 976 MB | 976 MB |
| Docker image `venzini-cert` | `docker compose build`, then `docker images` | 22.8 MB | 22.8 MB |
| Tests of `packages/contracts` | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 240 | 240 |
| Tests of `packages/sample-data` | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 119 | 119 |
| Tests of `packages/config` | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 2 | 2 |
| Tests of the web app | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 623 | 623 |
| Tests of the API: unit / with the database / together | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 1,412 / 1,729 / 3,141 | 1,413 / 1,729 / 3,142 |
| Tests of the agent guard | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 82 | 82 |
| Browser tests on the real API: Chrome / Firefox / Edge | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 81 / 81 / 81 | 81 / 81 / 81 |
| Accessibility test (Lighthouse), Chrome | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 1 | 1 |
| Browser tests of the demo, Chrome | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 88 | 88 |
| Tests of the containers | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 22 | 22 |
| Python tests | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093) | 37 passed, 1 skipped | 37 passed, 1 skipped |
| Coverage of `packages/contracts`: statements / branches / lines, % | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093), `pnpm test:cov` | 92.64 / 86.13 / 93.29 | 91.74 / 85.81 / 92.79 |
| Coverage of `packages/sample-data`: statements / branches / lines, % | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093), `pnpm test:cov` | 97.28 / 85.63 / 97.88 | 97.48 / 86.5 / 98.09 |
| Coverage of `apps/web`: statements / branches / lines, % | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093), `pnpm test:cov` | 89.18 / 85.28 / 90.72 | 89.74 / 85.3 / 91.37 |
| Coverage of `apps/api`: statements / branches / lines, % | [CI #201](https://github.com/midozouari/venzini/actions/runs/52841407093), `pnpm test:cov` | 98.39 / 95.88 / 98.62 | 98.43 / 96.26 / 98.66 |
| A plan of the sample day through the API (SC-01), median | `pnpm --filter @venzini/api perf:plans`, 3 times | 431, 415, 386 ms: **415 ms** | 436, 449, 373 ms: **436 ms**, no measurable difference |
| The same, 95th percentile | `pnpm --filter @venzini/api perf:plans`, 3 times | 592, 511, 636 ms: **592 ms** | 629, 544, 508 ms: **544 ms**, no measurable difference |
| A plan of 100 stations, median | `pnpm --filter @venzini/api perf:plans`, 3 times | 505, 613, 488 ms: **505 ms** | 578, 717, 493 ms: **578 ms**, no measurable difference |
| The same, 95th percentile | `pnpm --filter @venzini/api perf:plans`, 3 times | 697, 793, 712 ms: **712 ms** | 754, 814, 713 ms: **754 ms**, no measurable difference |
| Reading a plan through the API, median | `pnpm --filter @venzini/api perf:plans`, 3 times | 21, 22, 20 ms: **21 ms** | 20, 20, 20 ms: **20 ms**, no measurable difference |
| Same plans and forecasts as the fingerprints | `pnpm check:same` | all 4 groups identical: 154 plans, 40 forecasts, 40 engine forecasts, 104 engine plans | the same 4 groups, identical |
| Graphify: files / nodes / links / communities | `graphify update .` | 891 / 7,813 / 21,469 / 293 | 904 / 8,052 / 22,265 / 288 |
| Graphify: import cycles | the same, in `GRAPH_REPORT.md` | 1, in the tests: `plan-calls.ts` and `route-cases.ts` of `apps/api/test/support` | none |

What went up, and why:

- **Lines of the product code (+539) and links in the graph:** the big components of the web app are now small ones, and each needs its own list of properties. The characters went down.
- **Scripts (+99 lines):** the new check of the imports (77 lines), and the video script in named steps.
- **Largest page (+0.9 kB, 6.9 kB under the limit):** the names and the properties of the new small parts of the planner.

And one number went down: **the coverage of `packages/contracts`** (92.64% to 91.74% of the statements). 4 more statements stand there, such as the shared text order, and the tests that run them are those of the other modules.

The tests and the coverage after come from [CI #211](https://github.com/midozouari/venzini/actions/runs/52914426674), all green.

- **Tokens are an estimate:** characters / 4. "Lines of code" leaves out the empty lines and the comments.
- **The speed** was measured again for both columns on 31 December 2026, one run after the other: tag, new, tag, new, tag, new. The "Before" speeds of the first day are replaced: OneDrive used about one core that day, and the same code was slower (646 ms for the plan of the sample day, 415 ms now), so the two days cannot be compared. This time OneDrive was closed and nothing of the project ran beside it, except the idle development database. The three results are the three runs, in order; the one in bold is the middle one.
- **The conditions:** Dell Vostro 15 3530, Intel Core i7-1355U (10 cores), 16 GB, Windows 11, "Balanced" power mode. Both used the same temporary database, in a container limited to 512 MB.
- **No measurable difference:** on each of the 5 lines, the middle results before and after are closer to each other than two runs of the same code. One reserve: for 100 stations the new code was a little slower in each of the three pairs (73, 104 and 5 ms), while the same code varies by 125 ms (tag) and 224 ms (new). Three runs cannot tell whether that is chance; both stay far below the limit of 30 seconds.

## The code by module

`node scripts/measure-code.mjs`. The top of the script lists what is left out.

| Module | Kind | Files | Lines | Lines of code | Characters | Tokens (estimate) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| API tests | test | 218 | 36,914 | 32,399 | 1,495,993 | 373,998 |
| apps/api/src (files at its root) | product | 3 | 177 | 134 | 7,050 | 1,763 |
| apps/api/src/admin | product | 9 | 1,192 | 970 | 44,263 | 11,066 |
| apps/api/src/auth | product | 12 | 1,019 | 776 | 39,491 | 9,873 |
| apps/api/src/core | product | 31 | 1,597 | 1,159 | 62,380 | 15,595 |
| apps/api/src/cost | product | 3 | 143 | 78 | 6,462 | 1,616 |
| apps/api/src/data | product | 13 | 981 | 751 | 37,014 | 9,254 |
| apps/api/src/decision | product | 9 | 1,031 | 885 | 40,622 | 10,156 |
| apps/api/src/edit | product | 8 | 981 | 837 | 39,072 | 9,768 |
| apps/api/src/explanation | product | 4 | 776 | 616 | 28,499 | 7,125 |
| apps/api/src/forecast | product | 27 | 2,997 | 2,267 | 119,514 | 29,879 |
| apps/api/src/resources | product | 9 | 1,080 | 835 | 43,880 | 10,970 |
| apps/api/src/risk | product | 9 | 675 | 481 | 27,997 | 6,999 |
| apps/api/src/routing | product | 44 | 5,980 | 4,716 | 241,759 | 60,440 |
| apps/api/src/types | product | 1 | 21 | 16 | 744 | 186 |
| apps/web/src (without the mock) | product | 78 | 10,940 | 9,908 | 395,534 | 98,884 |
| e2e | test | 53 | 5,925 | 5,174 | 263,002 | 65,751 |
| ml/src | product | 22 | 2,462 | 1,818 | 115,871 | 28,968 |
| ml/tests | test | 5 | 432 | 317 | 20,852 | 5,213 |
| packages/contracts | product | 20 | 2,208 | 1,719 | 82,743 | 20,686 |
| packages/contracts tests | test | 7 | 840 | 750 | 28,978 | 7,245 |
| packages/sample-data | product | 26 | 6,764 | 6,013 | 229,971 | 57,493 |
| packages/sample-data tests | test | 11 | 1,097 | 988 | 47,458 | 11,865 |
| perf | test | 3 | 686 | 599 | 27,071 | 6,768 |
| scripts | tools | 22 | 2,009 | 1,684 | 79,893 | 19,973 |
| the mock (apps/web/src/mocks) | product | 15 | 2,139 | 1,847 | 79,422 | 19,856 |
| web tests | test | 34 | 4,148 | 3,771 | 173,861 | 43,465 |

"API tests" also holds the test helpers of `apps/api/src/testing`. "scripts" holds every script of the project and the seed of the database.

## Direct dependencies

The packages of Venzini itself (`@venzini/…`) are counted too.

| File | Product | Dev |
| --- | ---: | ---: |
| `apps/api/package.json` | 18 | 15 |
| `apps/web/package.json` | 26 | 18 |
| `e2e/package.json` | 0 | 7 |
| `package.json` | 0 | 14 |
| `packages/config/package.json` | 0 | 0 |
| `packages/contracts/package.json` | 1 | 6 |
| `packages/sample-data/package.json` | 2 | 6 |
| `scripts/demo-video/package.json` | 0 | 6 |

## The 34 functions above complexity 10

This was the list before. **After the pass it is empty:** each one was split by meaning, and no lint exception is left.

| Complexity | Function | Where |
| ---: | --- | --- |
| 43 | Async arrow function, no name | `apps/web/src/mocks/handlers/plans.ts:431` |
| 29 | `LineBandChart` | `apps/web/src/features/charts/LineBandChart.tsx:40` |
| 29 | `Approvals` | `apps/web/src/pages/approvals/ApprovalsPage.tsx:90` |
| 28 | `StationDialog` | `apps/web/src/pages/admin/StationsPage.tsx:231` |
| 26 | `Planner` | `apps/web/src/pages/planner/PlannerPage.tsx:108` |
| 25 | `QuantityDialog` | `apps/web/src/features/planner/EditDialogs.tsx:132` |
| 25 | `ForecastPage` | `apps/web/src/pages/forecast/ForecastPage.tsx:34` |
| 21 | Arrow function, no name | `packages/sample-data/src/fixtures.ts:575` |
| 20 | `RouteCard` | `apps/web/src/features/planner/RouteList.tsx:203` |
| 19 | `TotalsView` | `apps/web/src/features/forecast/TotalsView.tsx:78` |
| 18 | `logDecision` | `apps/web/src/mocks/handlers/plans.ts:245` |
| 18 | `NetworkPage` | `apps/web/src/pages/network/NetworkPage.tsx:42` |
| 17 | `UserDialog` | `apps/web/src/pages/admin/UsersPage.tsx:213` |
| 16 | `Shell` | `apps/web/src/app/Shell.tsx:23` |
| 16 | Async arrow function, no name | `apps/web/src/mocks/handlers/plans.ts:351` |
| 16 | `toForecast` | `packages/sample-data/src/forecast.ts:163` |
| 15 | Async arrow function, no name | `apps/web/src/mocks/handlers/admin.ts:130` |
| 15 | `LoginPage` | `apps/web/src/pages/login/LoginPage.tsx:31` |
| 14 | Async arrow function, no name | `apps/web/src/mocks/handlers/plans.ts:774` |
| 14 | `ActionRow` | `apps/web/src/pages/approvals/ApprovalsPage.tsx:430` |
| 14 | `HistoryPage` | `apps/web/src/pages/history/HistoryPage.tsx:32` |
| 14 | `generateExternal` | `packages/sample-data/src/history.ts:60` |
| 13 | `EntryPanel` | `apps/web/src/features/history/EntryPanel.tsx:41` |
| 13 | `ImpactBar` | `apps/web/src/features/planner/ImpactBar.tsx:29` |
| 13 | Arrow function, no name | `apps/web/src/features/planner/PlanMap.tsx:253` |
| 13 | Async arrow function, no name | `apps/web/src/mocks/handlers/plans.ts:642` |
| 13 | `ResourcesForm` | `apps/web/src/pages/resources/ResourcesPage.tsx:89` |
| 13 | `generateSales` | `packages/sample-data/src/history.ts:122` |
| 13 | `validatePlan` | `packages/sample-data/src/planning.ts:348` |
| 13 | `quantityLimits` | `packages/sample-data/src/planning.ts:760` |
| 13 | `buildRoads` | `packages/sample-data/src/roads.ts:16` |
| 12 | `computeTanks` | `packages/sample-data/src/planning.ts:84` |
| 11 | `TripsPage` | `apps/web/src/pages/resources/TripsPage.tsx:31` |
| 11 | `main` | `scripts/demo-video/src/main.ts:35` |

## Not measured

- **The coverage of the Python code** (`ml/src`): the CI runs its tests without measuring it.
- **The 4 shell scripts of Docker** and the settings files are not in the lines of code. The script names the shell scripts in `codeOutsideTheParts`.
- **Graphify** does not read the 12 SQL files, because a part of it is not installed. Its files also include documents, which change for other reasons than the code.
- **The duplication** counts product and test code together. `scripts/measure-code.mjs` was added after these measures: it leaves itself out, but `pnpm dup` and Graphify will count it after.

## The pass, module by module

Lines of all the files of the module, counted by `node scripts/measure-code.mjs`: at the start of the pass, and just after the module's own commit. After each module: types, lint, its tests, and `pnpm check:same` with the 4 groups identical.

| Module | Lines before | Lines after | What went away |
| --- | ---: | ---: | --- |
| `packages/contracts` | 2,208 | 2,213 | `DayQuery` and `PlanDayQuery` are one `DayParam` (CQ-P4-03); 4 types nobody used; 29 schemas and constants used in one file only are no longer exported |
| `packages/sample-data` | 7,861 | 7,811 | No function above complexity 10 (8 before) and their 8 lint exceptions; two copies each of the driver pairing, the time to stockout, the unloading time, the trial of one more station and the weather types; the same expected outcomes written in 4 parity tables; exports nobody imports; one `round2` and one text order (`compareText`) in the contracts |
| `data` and `cost` | 1,124 | 1,120 | 3 copies of "add days to a day" and 2 of the date in Tunis are `addDays`, `localDate` and `firstForecastDay` in `data/dates.ts` (CQ-P5-03, CQ-P6-04); `dataUnavailable`, a reader no code called; `cost` was already lean |
| `forecast` with its three engines | 2,997 | 2,992 | the engine uses `gapShare` instead of its own division (CQ-P5-05); 14 names no other file used are no longer exported; the copy of 12 fields before the insert. The switches that only the backtest uses stay: each is one branch in the middle of an equation, and moving them would need a second copy of the engine |
| `risk` and `explanation` | 1,451 | 1,441 | the order high, medium, low is `RISK_ORDER` of the contracts, also for the sample data (3 copies); "a, b and c" is written once; a misplaced comment; 9 names no other file used are no longer exported |
| `resources` | 1,080 | 1,084 | the circular import between the repository and the save rules (`VersionRows` is now where it is written); the stock sorted and listed for API-06 and API-09 is one function; the comments of CQ-P4-02; one `tripRecord` for two test files (CQ-P4-04) |
| `routing` | 5,980 | 6,002 | the moves left `local-search.ts` for `moves.ts`, and `shakes` (null, a number or 0) is now a phase with a name (CQ-P6-03); "litres above 0" is filtered once in `Network` (CQ-P6-10); one shown total, one `tripKey`, one `NO_CONSTRAINTS` (CQ-P7-06, CQ-P7-07); `wouldLoadHere` and `namedWarehouse` say their rule (CQ-P7-13). The validator is untouched |
| `edit` | 981 | 966 | litres added to each stop only to throw them away again (2 copies: `loadOf` now takes any stop with quantities); `excessText` and `timeOf` are used by the edit and the decision (CQ-P7-08); one way to refuse a field |
| `decision` | 1,031 | 1,054 | the building of the log entries left the service for `log-entries.ts`, a function without database (CQ-P7-04); 5 copies of the fuel name look-up became `fuelNamer` (CQ-P7-05) |
| `admin`, `auth`, `core` and the files at the root | 3,985 | 3,954 | the circular import between `auth.service.ts` and `session.service.ts` (`VerifiedUser` is now where a session starts); 2 copies of the test for a duplicate row; the port and the idle limit use `wholeNumber` like the other numbers; `StationValues` repeats no field; 12 names used in one file only are no longer exported |
| `ml/src` | 2,462 | 2,456 | no dead code; 3 copies of the groups petrol, diesel and both, 2 of the chart with two bars per forecast, 2 of the layout of the files with test cases (the two committed files come out the same, byte for byte) |
| the API tests, their helpers and the seed scripts | 36,914 | 36,834 | the import cycle between `plan-calls.ts` and `route-cases.ts` (the accounts are in `accounts.ts`); the set-up of two migration tests (CQ-P7-14), the refusals of the database (3 copies), the input of the two scripts on UK data, the median of the speed scripts (3 copies), 11 copies of the test password; the last bare `.sort()` of the API and the packages (CQ-P6-17); 27 names used in one file only are no longer exported |
| web: `app`, `stores`, `lib`, `api`, `components/ui` | 3,094 | 3,116 | the question "is this the demo?" was written in 9 places and is now `__DEMO__`, set once in `vite.config.ts` (CQ-P8-08; a shared constant of a module kept the mock in the real build, so Vite writes the answer into the code); the text of the plan message left `reloadIfOutdated`, which now only loads again (CQ-P8-09); `Shell` is a menu, a log-out button and a top bar; 2 copies each of the totals request, the field frame and the dialog backdrop; the order of the fuels (`useFuelTypes`) for the 5 pages that sort them |
| web: `features/charts`, `features/forecast`, the forecast pages | 1,275 | 1,440 | `LineBandChart` (complexity 29) is a scale, the axes, the last day with sales, the lines and the tooltip; the path of a line was written 3 times; a `useMemo` that never saved a calculation; `TotalsView` (19) hands each warehouse to `TotalsPanel`; `ForecastPage` (25) asks `useForecastChoice` which station and fuel to show, and its 3 empty panels are one; 3 lint exceptions |
| web: `features/network`, `features/resources`, the network and resources pages | 2,114 | 2,316 | `NetworkPage` (18) is a map card, the key figures, the stock dialog and the right panel; the legend, the zoom buttons and the note about missing tiles stood on both maps, now once in `MapControls.tsx`; `ResourcesForm` (13) is tankers, stock, drivers and the save dialog, with one `Availability` instead of 2 copies; `useWarehouseName` (3 copies); `TripsPage` (11) hands its two dialogs to `TripDialog`; 3 lint exceptions |
| web: `features/planner`, the planner page | 2,892 | 3,012 | `Planner` (26) is the edits, the head of the routes, their messages and the map card; `useSelectedStation` holds the station of the address; the rule of the litres left `QuantityDialog` (25) for `litresError`; `ImpactBar` (13) is a cost and a list of risks (CQ-P7-02); `RouteCard` (20) has its closed part in `RouteSummary`; a leg of the map (13) is a component with one look out of 3; the legend and the zoom come from `MapControls.tsx`; 2 copies of the search for a stop, 2 of the order of the risks, 1 of the risk words, a comment without its code; 5 lint exceptions |
| web: the approvals page | 882 | 975 | one hook for the decisions of the day; the header, the overload note, the result, the buttons of a stop in named parts; the mark "uncertain" shared with the planner |
| web: history, administration, login, page not found | 2,742 | 2,767 | the station form (complexity 28) is a draft, what changed in it, `StationFields` and `TankFields`; the user form (17) and the station form share `RecordDialog`; `HistoryPage` (14) asks `useFilters` for the address and hands the list to `Decisions`; `EntryPanel` (13) has its title and its folded parts apart; `LoginPage` (15) has `PasswordField`, and no promise is left alone (S9383); 3 copies of the table, now `components/ui/table.tsx`; the page "This screen arrives in Step…", which no address could reach; 5 lint exceptions |
| the mock (`apps/web/src/mocks`) | 3,261 | 3,219 | the handler of the plan edits (complexity 43) is a list of cases: `resetPlan`, `reorderStop`, `moveStop`, `setLitres`; the two route edits share `commitRouteEdit`, a quantity edit and a rejection share `commitOptimal`; the refusals of "Generate plan" in one function (CQ-P6-11), those of the litres in another (CQ-P7-02); the decision log (18) says what it is about and what came out of it; 9 copies of a refused field are `invalid`, 3 of a page of a list are `page`; `util.ts` (CQ-P4-05); 5 lint exceptions; 4,850 random requests get the same answers from the old and the new mock |
| browser tests, `scripts`, `perf` | 7,496 | 7,516 | the steps that the demo, the real API and Docker tests repeat, now in `e2e/steps.ts` (CQ-P8-10): the login form, the saved resources, two days back, a new station; 2 steps of the demo tests in `helpers.ts`; `main` of the demo video (11) is the script, the voice and the recording; 3 bare `.sort()`; `perf` was already lean |

In all: 95,214 lines before, 95,771 after. The 12 modules of the server side lost 129 lines, the check of the imports added 77, and the 8 parts of the web app, its mock and its tests added the rest. The code was already lean. The gain is in copies, circular imports, unused exports and functions too long to read, not in lines.

**How the web app was checked.** 80 states of the screens were opened in Chrome, in the demo of the tag `before-ponytail` and in the new one: pages, dialogs, errors, no access, page not found. The picture and the HTML of each (160 files), with the focus and the typed values, are identical, byte for byte, after each part and at the end. The old and the new mock also gave the same answers to 4,850 random requests. No test changed what it checks.

## Three pieces of code, before and after

**1. Litres that nobody needed** (`edit/engine/quantity-limit.ts`). `loadOf` asked for whole stops with their total litres, so the edit calculated totals only to throw them away. It now takes anything that has quantities.

Before:

```ts
const rest = route.stops.map((s) => {
  const quantities = s.quantities.filter(
    (q) => s.stationId !== stationId || q.fuelTypeId !== fuelTypeId,
  );
  return { ...s, quantities, litres: quantities.reduce((sum, q) => sum + q.litres, 0) };
});
const load = loadOf(rest).filter(([, litres]) => litres > 0);
```

After:

```ts
const load = loadOf(
  route.stops.map((s) => ({
    quantities: s.quantities.filter(
      (q) => s.stationId !== stationId || q.fuelTypeId !== fuelTypeId,
    ),
  })),
);
```

**2. A number with three meanings** (`routing/engine/local-search.ts`). `shakes` was null during the search, a number during a shake, and 0 while the plan was rebuilt. The phase now has a name. The plans are identical.

Before:

```ts
private shakes: number | null = null;
// …
if (this.moves.length === 0) this.shakes = 0;
if (this.shakes === 0 && this.waiting().length === 0) this.shakes = null;
```

After:

```ts
private phase: 'search' | 'shake' | 'rebuild' = 'search';
private shakesLeft = 0;
// …
if (this.moves.length === 0) this.phase = 'rebuild';
if (this.phase === 'rebuild' && this.waiting().length === 0) this.phase = 'search';
```

**3. What changed in a station** (`pages/admin/StationsPage.tsx`). The form kept 8 states, listed the old values once more by hand, and compared the tanks apart. A draft is now one value, and the old station goes through the same two functions as the typed one.

Before:

```ts
const before: Record<string, unknown> = {
  name: station.name,
  region: station.region,
  // … 4 more fields
};
const body: Record<string, unknown> = {};
for (const [k, v] of Object.entries(values)) if (v !== before[k]) body[k] = v;
const original = station.tanks.map((t) => ({
  fuel_type_id: t.fuel_type_id,
  // … 3 more fields
}));
if (JSON.stringify(tankBody()) !== JSON.stringify(original)) body['tanks'] = tankBody();
```

After:

```ts
const before: Record<string, unknown> = bodyOf(draftOf(station));
return Object.fromEntries(
  Object.entries(bodyOf(draft)).filter(
    ([field, value]) => JSON.stringify(value) !== JSON.stringify(before[field]),
  ),
);
```

## Seen, not changed

- **"Reactivate" in the administration:** while one station is saved, the button of every station is disabled; on the page of the users, only the button of that user is.
- **The pages of the stations and the users** still look alike in their first lines (the message, the open dialog). One shared part would need more options than it saves.

- **A missing choice in a request** gives ERR-VAL-02 (wrong value) and not the error for a missing field: `isMissing` in `validation.ts`. It is already in the backlog.
- **The database driver `pg`** warns, during the API tests, that a second query on a client that is still busy will be refused from version 9.
- **A newer `ruff`** than the one of the project gives 5 style remarks on `ml/`. The project's own version gives none.
