# Performance report of Venzini v1 (P8-T5)

29 December 2026, branch `phase-8-connect`. Every number comes from the files of the GitHub runs named below; nothing was measured on the laptop, except the memory table where it says so.

**Before Phase 9:** the forecasts were made by the formula `fc-stat-1.0.0` alone. Since then the engine chooses between the formula and the trained model: the first network overview of a new day went from 315 to 423 ms on the laptop, a repeated one from 89 to 99 ms ([ai-evaluation.md](ai-evaluation.md)). The tests were run again for version 1.0.0: see [the next section](#again-for-version-100).

## Summary

- **Every target of the SRS that was measured is met**, with one user: edits, pages, new plans, 100 stations. The soak test too: 4 hours with 20 users, no error, no interruption, no restart.
- **Up to 20 users at the same time** Venzini is quick and gives no error. On the slower of the two machines, the four budgets of SDD 5.10.1 are missed.
- **Between 20 and 40 users** it reaches its limit, about 30 requests a second. The processor of the API is full first. It stays alive with 100 users, only slower: no error 500 and no restart.
- **With 40 users and more, a new plan can take more than 10 s**, and a few are refused with 429 because the queue of plans is full.
- **After a spike of 100 users** the normal speed came back in 10 s in three runs and in 30 s in one, always without a restart. The cause of the 30 s is not proven.

## Again for version 1.0.0

31 December 2026, `main`, commit db9a7b4, run [52990939100](https://github.com/midozouari/venzini/actions/runs/52990939100). **Every target is still met.** Two results are clearly slower than on 29 December: the network overview and a new plan.

| Target | 29 December (Intel Xeon 6975P-C) | Version 1.0.0 (AMD EPYC 7763) | Met |
| --- | --- | --- | --- |
| 100 edits in the browser: 95% within 1 s, all within 2 s | p95 91, max 100 ms | p95 122, max 191 ms | **Yes** |
| Forecast, plan and history pages: 95% within 3 s | p95 929, 954, 939 ms | p95 1,044, 1,079, 1,031 ms | **Yes** |
| **Network overview: 95% within 3 s** | p95 939 ms | **p95 1,534 ms** | **Yes** |
| **20 new plans, each within 10 s** | median 406, max 773 ms | **median 686, max 1,722 ms** | **Yes** |
| 100 stations: a plan within 30 s; an edit within 2 s | max 582; max 124 ms | max 471; max 105 ms (AMD EPYC 9V45) | **Yes** |
| A very slow computer: 10 plans of 10 | 15.2 to 39.3 s | 16.9 to 43.1 s | **Yes** |

GitHub gave a slower processor this time, so the two causes can't be told apart: the machine, and the engine of Phase 9, which compares the formula and the model for each tank. The other pages are only 10% to 13% slower, so the machine alone probably does not explain the network overview. Our own limits refuse the same requests as before.

### Load, stress and spike again

31 December 2026, the same commit, run [52993751121](https://github.com/midozouari/venzini/actions/runs/52993751121), twice each. No answer 5xx and no restart in the six runs.

| Scenario | Users | Run | Requests | Per second | Median ms | p95 ms | Max ms | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Load | 20 | 1 | 14,399 | 20 | 37 | 253 | 1,638 | 0 |
| Load | 20 | 2 | 14,404 | 20 | 37 | 242 | 2,249 | 0 |
| Stress | 20 | 1 | 3,626 | 20 | 39 | 252 | 2,232 | 0 |
| Stress | 20 | 2 | 3,601 | 19.8 | 37 | 267 | 1,549 | 0 |
| Stress | 40 | 1 | 6,812 | 36 | 258 | 960 | 9,365 | 0 |
| Stress | 40 | 2 | 6,846 | 36.2 | 243 | 887 | 8,929 | 0 |
| Stress | 60 | 1 | 8,012 | 40.9 | 991 | 1,891 | 18,045 | 5, all 429 |
| Stress | 60 | 2 | 7,969 | 41.3 | 1,012 | 1,929 | 16,218 | 3, all 429 |
| Stress | 80 | 1 | 8,051 | 41.1 | 1,618 | 2,740 | 21,285 | 5, all 429 |
| Stress | 80 | 2 | 7,934 | 39.3 | 1,662 | 2,835 | 22,803 | 11, all 429 |
| Stress | 100 | 1 | 7,998 | 43.5 | 2,229 | 3,541 | 26,192 | 7, all 429 |
| Stress | 100 | 2 | 8,089 | 44.2 | 2,226 | 3,516 | 26,325 | 6, all 429 |
| Spike: before | 10 | 1 | 1,206 | 9.9 | 39 | 280 | 1,765 | 0 |
| Spike: before | 10 | 2 | 1,207 | 10 | 37 | 259 | 1,373 | 0 |
| Spike: 10 to 100 users in 10 s | 100 | 1 | 2,089 | 25.5 | 2,675 | 5,693 | 38,664 | 1, a 429 |
| Spike: 10 to 100 users in 10 s | 100 | 2 | 2,683 | 33.1 | 2,070 | 4,159 | 28,340 | 3, all 429 |
| Spike: after | 10 | 1 | 1,800 | 10.6 | 53 | 1,960 | 9,360 | 0 |
| Spike: after | 10 | 2 | 1,886 | 11.1 | 42 | 1,773 | 3,352 | 0 |

- **These numbers do not say that Venzini is faster.** The processors were not the same as on 29 December: Intel Xeon 6975P-C for load 1, load 2 and stress 1, Intel Xeon 6973P-C for stress 2, AMD EPYC 7763 for spike 1 and Intel Xeon Platinum 8573C for spike 2.
- **The limit** was about 40 requests a second here, and about 30 on 29 December. The number we promise stays **about 30**.
- **After the spike**, the normal speed came back after **30 s in run 1 and 10 s in run 2**. The cause of the difference is not proven.

| Run | Normal | p95 of each 5 s after the spike (ms) | Back after |
| --- | --- | --- | --- |
| 1 | 336 ms or less | 4,980, 2,203, 373, 164, 323, 598, 126, 250 | **30 s** |
| 2 | 311 ms or less | 3,172, 1,581, 115, 281, 206, 297, 485, 120 | **10 s** |

The rest of this report is the measurement of 29 December.

## How it was measured

- **The product as it is delivered**: the containers of `docker-compose.yml` (nginx on HTTPS, the API, PostgreSQL), in a throwaway copy with the fake sample data.
- **The machine**: a GitHub runner with 4 processors and 16 GB. GitHub gives a different processor each time, and the speed follows: it is written with each run.
- **What Venzini may use** (`docker-compose.perf.yml`): API 2 processors and 512 MB, database 1.5 processors and 512 MB, nginx 0.5 processor and 128 MB.
- **The users** (`perf/venzini.js`, k6 2.3.0): each has its own account, half managers and half dispatchers, and sends about one request a second: pages, new plans, edits, resources.
- **Our own limits stay as they are**: 120 requests a minute for a user, 10 logins a minute for an address, 6 new plans a minute for a user, one plan calculation at a time.
- **An error** is any answer that is not a success or a refusal by a business rule. A 429 counts as an error.
- **The files** of each run (every request, the processor and memory each 5 s, the logs) are kept with the GitHub run.

| Run | What | Commit |
| --- | --- | --- |
| [52525471651](https://github.com/midozouari/venzini/actions/runs/52525471651) | Load, stress and spike, twice each | b859846 |
| [52528485170](https://github.com/midozouari/venzini/actions/runs/52528485170) | TC-PERF-01 to 04, our limits, a slow computer | b0492f0 |

The product is the same in both: only tests changed between the two commits. After them, nginx got one more header (`Cache-Control: no-store` on the API); it is in the soak test. Two earlier runs are not used: their script sent wrong requests or ran three measurements at once.

## Load, stress and spike

| Scenario | Users | Run | Requests | Per second | Median ms | p95 ms | Max ms | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Load | 20 | 1 | 14,230 | 19.7 | 78 | 521 | 5,123 | 0 |
| Load | 20 | 2 | 14,417 | 20 | 35 | 262 | 2,150 | 0 |
| Stress | 20 | 1 | 3,601 | 19.9 | 77 | 503 | 2,855 | 0 |
| Stress | 20 | 2 | 3,568 | 19.7 | 88 | 519 | 3,241 | 0 |
| Stress | 40 | 1 | 5,928 | 30.7 | 735 | 1,574 | 16,578 | 0 |
| Stress | 40 | 2 | 5,877 | 31.8 | 720 | 1,687 | 15,187 | 0 |
| Stress | 60 | 1 | 6,216 | 30.6 | 1,426 | 2,644 | 23,453 | 11 (0.18%), all 429 |
| Stress | 60 | 2 | 6,011 | 30.2 | 1,581 | 2,774 | 22,569 | 8 (0.13%), all 429 |
| Stress | 80 | 1 | 6,294 | 31.5 | 2,225 | 3,618 | 27,174 | 8 (0.13%), all 429 |
| Stress | 80 | 2 | 6,036 | 29.2 | 2,361 | 3,700 | 30,466 | 4 (0.07%), all 429 |
| Stress | 100 | 1 | 6,290 | 34 | 2,888 | 4,565 | 30,008 | 8 (0.13%), all 429 |
| Stress | 100 | 2 | 6,163 | 33.3 | 2,921 | 4,694 | 29,258 | 2 (0.03%), all 429 |
| Spike: before | 10 | 1 | 1,205 | 10 | 12 | 116 | 829 | 0 |
| Spike: before | 10 | 2 | 1,201 | 10 | 38 | 250 | 1,691 | 0 |
| Spike: 10 to 100 users in 10 s | 100 | 1 | 3,487 | 43.6 | 1,398 | 3,048 | 20,389 | 2 (0.06%), all 429 |
| Spike: 10 to 100 users in 10 s | 100 | 2 | 2,231 | 27.2 | 2,339 | 5,087 | 32,509 | 1 (0.04%), all 429 |
| Spike: after | 10 | 1 | 1,986 | 11.8 | 31 | 1,224 | 8,823 | 1 (0.05%), all 429 |
| Spike: after | 10 | 2 | 1,801 | 10.6 | 48 | 1,592 | 4,977 | 0 |

Load lasts 12 minutes, each step of the stress 3 minutes, the spike 1 minute. No answer 5xx, no restart and no error in the log of the API in the six runs.

| Run | Processor of the machine |
| --- | --- |
| Load 1 | AMD EPYC 7763 |
| Load 2 | AMD EPYC 9V74 |
| Stress 1 | AMD EPYC 7763 |
| Stress 2 | AMD EPYC 7763 |
| Spike 1 | Intel Xeon 6973P-C |
| Spike 2 | AMD EPYC 7763 |

### Where it slows down, and what is full first

Up to 20 users the answers are quick. **Between 20 and 40 users** the speed stops growing: about 30 requests a second, whatever the number of users. From there each new user only makes all wait longer.

**The processor of the API is full first.** The 200% are two processors: one for the thread that answers all requests, one for the thread that calculates plans. The first cannot use more than its own 100%, so around 170% it probably has nothing left (docker measures both threads together, not each one). The database stays under half of its processor, memory far under its 512 MB, and at most 7 of the 10 connections work at once.

| Scenario | Users | Run | API processor (median, max; 200% = full) | API memory, max (512 MB = full) | Database processor (median, max; 150% = full) | Connections busy, max (10 = full) | Waiting for a lock, max |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Load | 20 | 1 | 122%, 197% | 252 MB | 29%, 73% | 5 | 0 |
| Load | 20 | 2 | 96%, 195% | 257 MB | 23%, 38% | 4 | 0 |
| Stress | 20 | 1 | 144%, 192% | 254 MB | 29%, 43% | 3 | 0 |
| Stress | 20 | 2 | 135%, 193% | 245 MB | 31%, 47% | 4 | 1 |
| Stress | 40 | 1 | 170%, 194% | 259 MB | 44%, 54% | 5 | 1 |
| Stress | 40 | 2 | 167%, 194% | 251 MB | 47%, 56% | 6 | 0 |
| Stress | 60 | 1 | 166%, 199% | 284 MB | 44%, 56% | 5 | 1 |
| Stress | 60 | 2 | 167%, 194% | 264 MB | 46%, 57% | 4 | 0 |
| Stress | 80 | 1 | 168%, 194% | 276 MB | 45%, 59% | 4 | 0 |
| Stress | 80 | 2 | 166%, 191% | 270 MB | 44%, 60% | 5 | 0 |
| Stress | 100 | 1 | 168%, 189% | 281 MB | 44%, 62% | 5 | 0 |
| Stress | 100 | 2 | 168%, 199% | 271 MB | 44%, 57% | 7 | 0 |
| Spike: before | 10 | 1 | 38%, 88% | 217 MB | 10%, 19% | 2 | 0 |
| Spike: before | 10 | 2 | 62%, 147% | 222 MB | 14%, 26% | 2 | 0 |
| Spike: 10 to 100 users in 10 s | 100 | 1 | 176%, 192% | 262 MB | 38%, 45% | 4 | 0 |
| Spike: 10 to 100 users in 10 s | 100 | 2 | 169%, 177% | 268 MB | 50%, 56% | 7 | 0 |
| Spike: after | 10 | 1 | 35%, 179% | 262 MB | 10%, 43% | 2 | 0 |
| Spike: after | 10 | 2 | 56%, 178% | 268 MB | 18%, 36% | 3 | 0 |

All 10 connections are open during every run; the table counts the ones that work.

### After the spike

The normal speed is the p95 before the spike, plus 20% or 50 ms. In these two runs of 29 December it is back **10 s after the users begin to leave**, without a restart. This is not a general result: one of the two runs of 31 December took 30 s ([above](#load-stress-and-spike-again)). These 10 s include the time the 90 users take to leave.

| Run | Normal | p95 of each 5 s after the spike (ms) |
| --- | --- | --- |
| 1 | 166 ms or less | 2,240, 1,159, 86, 79, 98, 156, 83, 108 |
| 2 | 300 ms or less | 4,830, 1,677, 173, 227, 247, 267, 142, 182 |

Later, a few 5-second slices go over it again (up to 423 and 770 ms), when a plan is calculated; the same happens before the spike.

The first version of the report said 5 s and 0 s. It counted from the end of the last slow request, which was too kind; `perf/report.mjs` now counts from the moment the users begin to leave. The table is calculated from the same files.

### The 429 answers

45 requests got a 429 in the stress and spike runs, none under load. **None comes from the limits per minute.** All are new plans or changes of a quantity, refused because the queue of the plan calculations was full: one runs, 5 wait, the next one is refused at once (SEC-P6-03). It is a real limit of Venzini under too many users, so they stay in the table as errors. The manager reads "Too many requests. Please wait a moment.".

## The targets

| Source | Target | Measured | Met |
| --- | --- | --- | --- |
| NFR-01 (TC-PERF-01) | 100 edits in the browser, from the drop to the screen: 95% within 1 s, all within 2 s | median 62, p95 91, max 100 ms | **Yes** |
| NFR-02, NFR-20 (TC-PERF-02) | 50 loads of each page: 95% within 3 s | p95 929 ms (forecast), 954 (plan), 939 (network), 939 (history); max 968 ms | **Yes** |
| NFR-19 (TC-PERF-03) | 20 new plans, each within 10 s | median 406, p95 438, max 773 ms | **Yes** |
| NFR-24 (TC-PERF-04) | 100 stations: a plan within 30 s | 20 plans: p95 544, max 582 ms | **Yes** |
| | 100 stations: an edit within 2 s | 100 edits: p95 64, max 124 ms | **Yes** |
| Proposed: load | Under 1% errors, no 5xx | 0 errors in 28,647 requests, both runs | **Yes** |
| NFR-03 | Soak: no interruption, no restart | 4 h: 0 errors in 287,728 requests, never a second without an answer, 0 restarts | **Yes** |

TC-PERF-01 to 03 run in Chrome through nginx on HTTPS, with one user (Intel Xeon 6975P-C, 4 processors). The edits of TC-PERF-01 put the second stop of a route in the first place. The 100 stations are not in the sample data, so TC-PERF-04 runs on the API and PostgreSQL without the browser, on the same kind of machine.

**The budgets of SDD 5.10.1** are design estimates (p95) and name no number of users. Here with two numbers of users; the 10 are the ones of the limits test below.

| Request | Budget | 10 users | 20 users, run 1 | 20 users, run 2 | Met |
| --- | --- | --- | --- | --- | --- |
| API-10 forecast | 200 ms | 115 ms | **418 ms** | 190 ms | With 10 users yes; with 20, missed in run 1 |
| API-P2 plan | 300 ms | 134 ms | **409 ms** | 173 ms | With 10 users yes; with 20, missed in run 1 |
| API-09 network | 400 ms | 224 ms | **569 ms** | 288 ms | With 10 users yes; with 20, missed in run 1 |
| API-17 history | 200 ms | 71 ms | **227 ms** | 102 ms | With 10 users yes; with 20, missed in run 1 |

Run 1 had a slower processor (AMD EPYC 7763) than run 2 (AMD EPYC 9V74). The 10 users had the slower one.

**What the targets do not say.** They are measured with one user. With more users at the same time:

- **An edit that changes a quantity** calculates the plan again. With 20 users its p95 is 2,617 and 1,227 ms, its maximum 5,123 and 2,150 ms: over the 2 s of NFR-01, under the 10 s of a new plan. A reorder or a move stays under 2 s (maximum 1,442 and 787 ms).
- **A new plan** takes at most 4.1 s with 20 users. **From 40 users it can pass the 10 s of NFR-19**: up to 30 s with 100 users, because plans are calculated one at a time.

**The cure is a bigger change, so it was not started**: find what the request thread spends its time on, then run more than one API or calculate two plans at a time. It is in the [backlog](backlog.md).

## Each request under load

Median / p95 / maximum, in ms, with 20 users.

| Request | Run 1 | Run 2 |
| --- | --- | --- |
| API-06 resources | 45 / 353 / 905 | 10 / 151 / 466 |
| API-07 save resources | 74 / 553 / 784 | 21 / 302 / 421 |
| API-09 network | 194 / 569 / 1,033 | 103 / 288 / 531 |
| API-10 forecast | 60 / 418 / 905 | 17 / 190 / 434 |
| API-11 new plan | 1,136 / 2,696 / 4,091 | 633 / 1,458 / 2,036 |
| API-13 quantity | 1,165 / 2,617 / 5,123 | 611 / 1,227 / 2,150 |
| API-13 reorder or move | 139 / 697 / 1,442 | 62 / 323 / 787 |
| API-17 history | 26 / 227 / 643 | 5 / 102 / 369 |
| API-19 totals | 117 / 456 / 939 | 52 / 221 / 544 |
| API-P2 plan | 49 / 409 / 867 | 13 / 173 / 541 |
| API-P3 trips | 38 / 229 / 669 | 7 / 115 / 364 |

## Our own limits still work

One user goes over each limit on purpose, while 10 others work.

| User | What | Result |
| --- | --- | --- |
| The one over the limit | 130 reads in a minute | 120 answered, 10 refused with 429 |
| | 8 new plans in a minute | 6 made, 2 refused with 429 |
| | 12 logins in a minute | 10 checked, 2 refused with 429 |
| The 10 others | 1,610 requests, 10 a second | 0 errors, no 429; median 27, p95 198, max 1,234 ms |

Measured on an AMD EPYC 7763. An earlier run ([52525478436](https://github.com/midozouari/venzini/actions/runs/52525478436)) gives the same counts.

## A very slow computer

The API gets 5% of one processor, and 10 plans are asked, one after the other. All 10 end with a plan (201), the best one found in the time, marked "time limited": 15.2 to 39.3 s. No error 500. An earlier run ([52523688718](https://github.com/midozouari/venzini/actions/runs/52523688718)) gives 10 of 10 too, in 14.2 to 37.5 s. A plan that finds nothing in time gets the sentence of ERR-PLAN-03 (`plans-worker.e2e-spec.ts`).

## The memory of a plan

Three plans for each limit; "3/3" means that all three ended.

| Memory of the worker | 100 stations | 300 stations |
| --- | --- | --- |
| 8 MB | 0/3 | 0/3 |
| 16 MB | 3/3 | 3/3 here, but 2/3 in two earlier measurements, one on the laptop: not enough |
| **24 MB, what 300 stations need** | 3/3 | 3/3, in every measurement |
| 32, 64 MB | 3/3 | 3/3 |
| **128 MB, the limit chosen** | 3/3 | 3/3 |

A plan of 20 stations is what v1 calculates. 128 MB leaves five times what 300 stations need, and stays far under the 512 MB of the container. Under the limit, a plan that is too large gets a clear error and the API goes on (`plans-worker.e2e-spec.ts`).

## The soak test

Run [52535134667](https://github.com/midozouari/venzini/actions/runs/52535134667), commit 455a1b5, 20 users for 4 hours, once. Processor: Intel Xeon 6975P-C, 4 cores.

| Scenario | Users | Requests | Per second | Median ms | p95 ms | Max ms | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Soak | 20 | 287,728 | 20 | 31 | 183 | 1,959 | 0 |

| API processor (median, max; 200% = full) | API memory, max (512 MB = full) | Database processor (median, max; 150% = full) | Connections busy, max (10 = full) | Waiting for a lock, max |
| --- | --- | --- | --- | --- |
| 77%, 198% | 294 MB | 23%, 120% | 6 | 0 |

No 5xx, no 429, no restart, no container out of memory, no error in the log of the API, and every second had an answer. 182 quantity edits were refused by a rule (400, too many litres), as they should be.

**The first hour against the last:**

| | Hour 1 | Hour 2 | Hour 3 | Hour 4 |
| --- | --- | --- | --- | --- |
| Requests | 71,957 | 71,914 | 71,894 | 71,963 |
| Median, p95 | 28, 167 ms | 30, 179 ms | 32, 191 ms | **33, 193 ms** |
| Maximum | 1,712 ms | 1,562 ms | 1,854 ms | 1,959 ms |
| New plan, p95 | 853 ms | 862 ms | 849 ms | 883 ms |
| Quantity edit, p95 | 878 ms | 878 ms | 947 ms | 962 ms |
| API memory, median (max) | 236 (278) MB | 240 (269) MB | 242 (277) MB | 242 (294) MB |
| Database memory, median | 144 MB | 216 MB | 218 MB | 220 MB |
| API processor, median | 75% | 76% | 78% | 80% |
| Database processor, median | 18% | 21% | 25% | **33%** |

- **Memory:** the API does not grow after the second hour, so no leak is seen. The database fills its cache in the first hour, then stays level.
- **Speed:** the p95 is 26 ms (16%) higher in the last hour. It stays far under every target, but it rises.
- **The database works harder:** its processor goes from 18% to 33%. In 4 hours the test stored 12,350 plans with their routes and stops, about 370 MB. Undecided plans were never removed: the daily clean-up was not built yet (SEC-P5-01, built in Entry 143; it removes them after 30 days). This is the probable cause; it was not proved. The test makes far more plans than a real day: about 3,100 an hour.

## How to run it again

`perf/run.sh smoke` is the one-minute test for a laptop. The others run on GitHub: push a branch named `perf/short`, `perf/checks` or `perf/soak`, or, once the workflow is on `main`, Actions → Speed → Run workflow.
