# TC-USE-02: the sentences, read

For the author of Venzini. NFR-09 asks for two things: every sentence at most 25 words (SRS; the SDD says under 25), and no technical word that is not explained.

**The length is checked by a test on every change** and passes: `packages/contracts/src/sentence-length.test.ts` (the sentences below, blanks filled with long values), `apps/web/src/sentences.test.ts` (the texts of the pages) and `plan-reasons.spec.ts` (sentences made of two parts).
**The words need a person.** The question for each line: would a station manager who has never seen Venzini understand it?

**Done:** Claude read all the sentences and showed the unclear ones to Mohamed Zouari, who decided on each, 31 December 2026. Lines changed: 11, 12, 14, 65, 142, 159 and 186 (catalogue tpl-1.9.0). The others stay.

Two long sentences were found and shortened in P8-T7: the blocked approval (34 words) and a plan whose day is over (30 and 36 words). One case can still be longer; it is in the [backlog](../backlog.md): the refusal of a quantity (ERR-PLAN-03) can reach 33 words with one station, and more with several. The test does not check that one.

Words looked at first: *feasible*, *stockout*, *uncertain*, *compartments*, *serving warehouse*, *optimal*, *Drag*.

- Catalogue: tpl-1.9.0, 31 December 2026. `{…}` is a value filled by Venzini.
- The 8 sentences of the trained model are lines 179 to 186, at the end of the Forecast table.

## 1. Explanations (templates)

**Forecast**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 1 | TPL-FC-01 | 9 | Recent {fuel} sales average {litres} per day on {weekday}s. |
| 2 | TPL-FC-02 | 8 | {month} demand is usually {pct} {higher_lower} than average. |
| 3 | TPL-FC-03 | 10 | {condition} weather ({temp} °C) on {date} {raises_lowers} demand by {pct}. |
| 4 | TPL-FC-04 | 8 | {event} on {date} {raises_lowers} expected demand by {pct}. |
| 5 | TPL-FC-05 | 7 | {holiday} on {date} {raises_lowers} demand by {pct}. |
| 6 | TPL-FC-06 | 10 | Deliveries in the last 28 days were {pct} {above_below} sales. |
| 7 | TPL-FC-07 | 11 | Current stock ({litres}) runs out on {date} if no delivery arrives. |
| 8 | TPL-FC-08 | 11 | Confidence is {pct}: {missing_input} is missing for {days} of 7 days. |
| 9 | TPL-FC-09 | 13 | Little sales history for {station} {fuel}: forecast based on similar stations, confidence {pct}. |
| 10 | TPL-FC-10 | 14 | Confidence is {pct}: sales data is missing for {days} of the last 28 days. |
| 11 | TPL-FC-11 | 13 | Confidence is {pct}: sales here usually go up or down by about {spread}. |
| 12 | TPL-FC-12 | 18 | {fuel} sales at similar stations average {litres} per day on {weekday}s, adjusted to the size of this tank. |
| 13 | TPL-FC-13 | 12 | Recent {fuel} sales average {litres} per day over the last 4 weeks. |
| 14 | TPL-FC-14 | 21 | {fuel} sales at similar stations average {litres} per day over the last 4 weeks, adjusted to the size of this tank. |
| 15 | TPL-FC-15 | 15 | {month} demand is usually {pct} {higher_lower} than average; no extra change is applied this week. |
| 16 | TPL-FC-16 | 9 | {month} demand is usually {pct} {higher_lower} than in {ref_month}. |
| 17 | TPL-FC-17 | 9 | {month} demand is usually close to the yearly average. |
| 18 | TPL-FC-18 | 11 | Seasonality is not used: not enough sales history to compare months. |
| 19 | TPL-FC-19 | 15 | No hot or rainy days are expected this week, so weather does not change demand. |
| 20 | TPL-FC-20 | 14 | Weather is missing for {days} of 7 days; those days assume no weather effect. |
| 21 | TPL-FC-21 | 7 | No local events are expected this week. |
| 22 | TPL-FC-22 | 15 | {holiday} on {date}: too few past holidays to estimate its effect, so none is applied. |
| 23 | TPL-FC-23 | 5 | No public holidays this week. |
| 24 | TPL-FC-24 | 9 | Previous orders are not used in this forecast yet. |
| 25 | TPL-FC-25 | 10 | Current stock ({litres}) lasts beyond {date} at the forecast demand. |
| 26 | TPL-FC-26 | 10 | Current stock is unknown: this station has no tank level. |
| 27 | TPL-FC-27 | 18 | {condition} weather ({temp} °C) on {date} {raises_lowers} demand by {pct}; weather is missing for {days} of 7 days. |
| 28 | TPL-FC-28 | 9 | {event} on {date} is not expected to change demand. |
| 29 | TPL-FC-29 | 11 | {holiday} on {date}: past holidays show no clear change in demand. |
| 30 | TPL-FC-30 | 10 | This tank is empty: no fuel is left at {station}. |
| 179 | TPL-FC-31 | 17 | The time of the year {raises_lowers} the forecast by {pct}, compared with the average of the year. |
| 180 | TPL-FC-32 | 12 | The time of the year does not change the forecast this week. |
| 181 | TPL-FC-33 | 12 | A temperature of {temp} °C on {date} {raises_lowers} the forecast by {pct}. |
| 182 | TPL-FC-34 | 20 | A temperature of {temp} °C on {date} {raises_lowers} the forecast by {pct}; weather is missing for {days} of 7 days. |
| 183 | TPL-FC-35 | 9 | The temperature does not change the forecast this week. |
| 184 | TPL-FC-36 | 15 | The temperature is not used: weather is missing for some of the last 28 days. |
| 185 | TPL-FC-37 | 8 | {holiday} on {date} does not change the forecast. |
| 186 | TPL-FC-38 | 17 | No public holidays this week; a holiday just before or after it {raises_lowers} the forecast by {pct}. |

**Risk**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 31 | TPL-RISK-H | 13 | {station} is high risk: current {fuel} stock covers {hours} hours of forecast demand. |
| 32 | TPL-RISK-H1 | 13 | {station} is high risk: current {fuel} stock covers 1 hour of forecast demand. |
| 33 | TPL-RISK-H0 | 15 | {station} is high risk: current {fuel} stock covers less than 1 hour of forecast demand. |
| 34 | TPL-RISK-HE | 9 | {station} is high risk: the {fuel} tank is empty. |
| 35 | TPL-RISK-M | 13 | {station} is medium risk: current {fuel} stock covers {hours} hours of forecast demand. |
| 36 | TPL-RISK-L | 12 | {station} is low risk: current {fuel} stock lasts more than 3 days. |
| 37 | TPL-RISK-G | 7 | {station} is {level} risk: {time} to stockout. |

**Priority**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 38 | TPL-PRI-01 | 10 | Priority {rank}: {level} risk, {hours} hours to stockout, needs {litres}. |

**Stations not served**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 39 | TPL-UNS-01 | 6 | {station} is not served today: {reason}. It moves up in tomorrow's plan. |
| 40 | TPL-UNS-DISTANCE | 8 | no road distance is known for this station |
| 41 | TPL-UNS-STOCK | 6 | no {fuel} stock left at {warehouse} |
| 42 | TPL-UNS-STOCK-ALL | 7 | no {fuel} stock left at any warehouse |
| 43 | TPL-UNS-PAIR | 9 | no tanker with a driver is available at {warehouse} |
| 44 | TPL-UNS-CAPACITY | 14 | the delivery needs {need}, but the tankers of {warehouse} have at most {free} left |
| 45 | TPL-UNS-COMPARTMENTS | 11 | the delivery does not fit the tanker compartments left at {warehouse} |
| 46 | TPL-UNS-WINDOW | 13 | no tanker of {warehouse} can add it and keep every delivery on time |
| 47 | TPL-UNS-DEPOT | 15 | no tanker of {warehouse} can add it and be back by the depot closing time |
| 48 | TPL-UNS-ZERO | 7 | the manager set its quantity to 0 |
| 49 | TPL-UNS-SHORT | 7 | no warehouse has all of it left |
| 50 | TPL-UNS-TANK | 8 | the tank has only {free} of free space |
| 51 | TPL-UNS-DATA | 7 | no data is available for this tank |
| 52 | TPL-UNS-02 | 7 | Not dispatched: the manager rejected this delivery. |
| 53 | TPL-UNS-03 | 6 | {station} gets no {fuel} today: {reason}. |

**Notes of a plan**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 54 | TPL-NOTE-PARTLY | 10 | {station} gets {delivered} of the {requested} of {fuel} it needs. |
| 55 | TPL-NOTE-PAIR | 12 | Tanker {tanker} is not used: no driver is available at its warehouse. |
| 56 | TPL-NOTE-TIME | 14 | The calculation reached its time limit: this is the best plan found until then. |

**Another warehouse**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 57 | TPL-FB-01 | 10 | {station} gets {fuel} from {warehouse} today: {nearest} has none left. |

**Trips**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 58 | TPL-TRIP-01 | 8 | Plan for {date} decided: {n} trips to record. |
| 59 | TPL-TRIP-02 | 11 | Tanker {tanker} makes a second trip, leaving at {time} after reloading. |
| 60 | TPL-TRIP-03 | 4 | Trip {trip} cancelled: {reason}. |

**Risks of an edit**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 61 | TPL-EDIT-01 | 9 | Tanker {tanker} is overloaded: {load} on a {capacity} tanker. Remove {excess} before approving. |
| 62 | TPL-EDIT-01C | 11 | Tanker {tanker} is overloaded: its load does not fit its compartments. Remove {excess} before approving. |
| 63 | TPL-EDIT-02 | 12 | {station} may run out of {fuel} {minutes} min before the tanker arrives. |
| 64 | TPL-EDIT-03 | 10 | {station} would be reached at {time}, outside its {open}–{close} window. |
| 65 | TPL-EDIT-04 | 10 | The tanker would reach {station} {minutes} min later than planned. |
| 66 | TPL-EDIT-05 | 10 | This change adds {amount} ({pct}) of distance to the plan. |
| 67 | TPL-EDIT-06 | 10 | This change adds {amount} ({pct}) of time to the plan. |
| 68 | TPL-EDIT-07 | 10 | This change adds {amount} ({pct}) of cost to the plan. |

**Recommended plan**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 69 | TPL-WHY-01 | 9 | The recommended plan was {usd} cheaper and {km} shorter. |

**Largest quantity**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 70 | TPL-LIM-01 | 12 | Max for this stop: {max}. Tanker {tanker} has {free} left for {fuel} ({capacity} capacity, {assigned} already assigned). |
| 71 | TPL-LIM-02 | 8 | Max for this stop: {max}. The station's tank has {free} of free space. |
| 72 | TPL-LIM-03 | 6 | Max for this stop: {max}. {warehouse} has {free} of {fuel} left. |
| 73 | TPL-LIM-04 | 7 | Max for this stop: not available. The tank level of {station} is unknown. |

**History**

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 74 | TPL-HIST-01 | 8 | Moved {station} to stop {position} on tanker {tanker}. |
| 75 | TPL-HIST-02 | 7 | Moved {station} to tanker {tanker}, stop {position}. |
| 76 | TPL-HIST-03 | 5 | Set {station} {fuel} to {litres}. |

## 2. Messages (errors and warnings)

| # | Code | Words | Sentence |
| --- | --- | --- | --- |
| 77 | ERR-AUTH-01 | 5 | Login or password is incorrect. |
| 78 | ERR-AUTH-02 | 4 | This account is deactivated. Contact your system admin. |
| 79 | ERR-AUTH-03 | 5 | Too many attempts. Try again in {n} minutes. |
| 80 | ERR-AUTH-04 | 7 | You don't have access to this page. |
| 81 | ERR-AUTH-05 | 4 | Your session has expired. Please log in again. |
| 82 | ERR-AUTH-06 | 6 | Request blocked for security reasons. Reload the page and try again. |
| 83 | ERR-VAL-01 | 3 | {field} is required. |
| 84 | ERR-VAL-02 | 2 | {field}: {rule} |
| 85 | ERR-VAL-03 | 4 | This {item} already exists. |
| 86 | ERR-VAL-04 | 7 | The plan for {day} is already decided. This data can no longer be changed. |
| 87 | ERR-VAL-04, partly_decided | 14 | Some deliveries for {day} are already decided, so a new plan can't be generated. |
| 88 | ERR-VAL-04, nothing_to_decide | 7 | This plan has no delivery to decide. |
| 89 | ERR-VAL-05a | 9 | This quantity exceeds the space left on tanker {tanker}. Enter {max} L or less. |
| 90 | ERR-VAL-05b | 10 | This quantity exceeds the free space in the station's tank. Enter {max} L or less. |
| 91 | ERR-VAL-05c | 8 | This quantity exceeds the {fuel} stock at {warehouse}. Enter {max} L or less. |
| 92 | ERR-VAL-07 | 7 | You can't deactivate your own admin account. |
| 93 | ERR-PLAN-01 | 8 | No plan can be made: {missing} for {day}. |
| 94 | ERR-PLAN-02 | 7 | Resources for {day} are not uploaded yet. |
| 95 | ERR-PLAN-03 | 7 | No feasible plan with these quantities: {constraint}. |
| 96 | ERR-PLAN-03, second_trip | 15 | This change can't be made: the second trip of tanker {tanker} would return after 22:00. |
| 97 | ERR-PLAN-03, rejection | 13 | The delivery was not rejected: no plan can be made without it ({constraint}). |
| 98 | ERR-PLAN-03, no_inputs | 5 | This plan can't be edited. Make a new plan first. |
| 99 | ERR-PLAN-03, too_slow | 8 | The plan could not be calculated in time. Nothing was changed. Please try again in a moment. |
| 100 | ERR-PLAN-03, too_large | 7 | This plan is too large to calculate. Nothing was changed. |
| 101 | ERR-PLAN-04 | 11 | Tanker {tanker} is overloaded: {load} L on a {capacity} L tanker. Remove {excess} L before approving. |
| 102 | ERR-PLAN-04, compartments | 11 | Tanker {tanker} is overloaded: its load does not fit its compartments. Remove {excess} before approving. |
| 103 | ERR-DATA-01 | 4 | Data unavailable for {station}. |
| 104 | ERR-DATA-02 | 12 | No distance data for {station}; it is left out of the plan. |
| 105 | ERR-DATA-03 | 6 | Route cost not available: missing {missing}. |
| 106 | ERR-AI-02 | 8 | Low confidence: {input} is missing for this forecast. |
| 107 | ERR-AI-03 | 7 | Explanation shortened: some details are not available. |
| 108 | ERR-API-01 | 5 | We couldn't find this item. It may have been removed. |
| 109 | ERR-API-02 | 4 | Too many requests. Please wait a moment. |
| 110 | ERR-API-03 | 7 | This plan changed since you opened it. Reload to see the latest version. |
| 111 | ERR-SYS-01 | 8 | The change couldn't be calculated and was undone. Please try again. |
| 112 | ERR-SYS-01, unexpected | 6 | Something went wrong on our side. Please try again. |
| 113 | ERR-SYS-02 | 10 | The plan failed a safety check and was not shown. Please try again or contact support. |
| 114 | ERR-SYS-03 | 7 | Map background unavailable; routes are still shown. |
| 115 | ERR-SYS-04 | 5 | Your decision couldn't be saved. Nothing was changed. Please try again. |
| 116 | WARN-RES-01 | 8 | Tanker {tanker} has not returned from trip {trip}. Check before marking it available. |
| 117 | WARN-EDIT-01 | 8 | This tanker loads at another warehouse. Stations can only move between tankers of {warehouse}. |

## 3. Longer texts written in the pages (8 words or more)

| # | Page | Words | Text |
| --- | --- | --- | --- |
| 118 | client | 14 | Venzini took too long to answer, so we cannot tell if this was saved. Reload the page to check before you try again. |
| 119 | client | 10 | This is too large to send, so nothing was saved. Shorten it and try again. |
| 120 | client | 10 | Venzini answered in a way this page does not understand. Reload the page and try again. |
| 121 | IdleWatcher | 16 | For your security, you will be signed out in {…} minutes if there is no activity. |
| 122 | Placeholder | 9 | This screen arrives in Step {…} of the MVP. (No longer in the app: the page was removed in P8-T9.) |
| 123 | LineBandChart | 11 | {…}. Use the left and right arrow keys to read each day. |
| 124 | EntryPanel | 10 | It may belong to an earlier session of the demo. |
| 125 | EntryPanel | 10 | Check the address, or open the decision from the list. |
| 126 | RiskPanel | 8 | High-risk fuel stocks, shortest time to stockout first. Levels as of {…}. |
| 127 | RiskPanel | 9 | Every station has more than 24 hours of fuel. |
| 128 | RiskPanel | 12 | Every tank with known data has more than 24 hours of fuel. |
| 129 | EditDialogs | 8 | {…} · {…} stops · {…} of {…} |
| 130 | EditDialogs | 9 | Litres: must be a whole number, 0 or more. |
| 131 | EditDialogs | 14 | Saving makes a new optimal plan with this quantity (the other stops may change). |
| 132 | EditDialogs | 12 | Replace my route changes (reorders and moves) with the new optimal plan. |
| 133 | ImpactBar | 8 | Optimal {…} · distance {…} · time {…} |
| 134 | ImpactBar | 8 | Most serious first. Choose one to see it on the map. |
| 135 | ImpactBar | 22 | Your reorders and moves are undone and the recommended plan comes back exactly as it was. An approval is kept only when the tanker, litres and arrival of the delivery do not change; the others are pending again. |
| 136 | PlanNotes | 11 | Hours to stockout are counted from {…}, the first forecast day. |
| 137 | RouteList | 19 | To pick up a stop, press space or enter. Use the arrow keys to move it, then press space or enter to drop it, or escape to cancel. The Move up, Move down and Move to tanker buttons do the same. |
| 138 | RouteList | 8 | {…} stops · {…} km · {…} {…} |
| 139 | RouteList | 10 | No stops. Drag a station here to give this tanker a stop. |
| 140 | RouteList | 8 | Waits {…} min for the station to open |
| 141 | StationsPage | 9 | Tanks, safety stock and delivery windows of every station. |
| 142 | StationsPage | 13 | No warehouse delivers to it yet, because its road distances are not known. |
| 143 | StationsPage | 13 | The station no longer appears on the network map. Its record and past decisions are kept, and you can reactivate it later. |
| 144 | UsersPage | 8 | {…} is active again and can log in. |
| 145 | UsersPage | 12 | Accounts are never deleted, only deactivated, so past decisions keep their author. |
| 146 | UsersPage | 8 | Changing the role ends this user's current session. |
| 147 | UsersPage | 8 | A new password ends this user's current session. |
| 148 | UsersPage | 12 | {…} can no longer log in, and any open session ends now. The account is kept, so past decisions still show who made them. You can reactivate it later. |
| 149 | UsersPage | 9 | {…} is deactivated and can no longer log in. |
| 150 | ApprovalsPage | 8 | Generate the day's plan in the planner first. |
| 151 | ApprovalsPage | 11 | {…} recommended actions for {…} · {…} pending · version {…} |
| 152 | ApprovalsPage | 17 | Approve all and the approvals on this tanker stay off until the overload is gone. Move a station back or to another tanker, lower a quantity, or reset to the optimal plan. |
| 153 | ApprovalsPage | 11 | {…} was approved, but the new plan no longer serves it. |
| 154 | ApprovalsPage | 11 | Every station that needs fuel is served, except those without data. |
| 155 | ApprovalsPage | 9 | {…} {…} · {…} · leaves {…} from {…} |
| 156 | ApprovalsPage | 8 | Priority {…} · stockout in {…} {…} {…} |
| 157 | ApprovalsPage | 16 | {…} is {…} risk: rejecting it leaves it unserved on {…}. Venzini then makes a new optimal plan without it; approvals that stay the same are kept. {…} |
| 158 | ApprovalsPage | 11 | The route changes of this plan (reorders and moves) are replaced. |
| 159 | ApprovalsPage | 20 | The plan for {…} is then decided: its resources can no longer be changed, and its trips can be recorded.{…} |
| 160 | ApprovalsPage | 9 | The {…} risk warnings are recorded with your approval. |
| 161 | ApprovalsPage | 9 | None of these deliveries will be dispatched on {…}. This cannot be undone. |
| 162 | ForecastPage | 8 | Forecasts appear here once a station is active. |
| 163 | ForecastPage | 10 | Weather data is not available for part of the week. |
| 164 | ForecastPage | 8 | {…} · {…} · from {…} · {…} |
| 165 | ForecastPage | 10 | It is still used for planning; check it before approving. |
| 166 | ForecastPage | 8 | Average effect over the 7 days, largest first. |
| 167 | HistoryPage | 11 | Approvals and rejections appear here as soon as a manager decides. |
| 168 | PlannerPage | 20 | Venzini plans the deliveries of the day from the forecasts, the resources and the warehouse stock, using every available tanker. |
| 169 | PlannerPage | 8 | {…} routes · {…} stops · version {…} |
| 170 | PlannerPage | 8 | The resources changed after this plan was made. |
| 171 | PlannerPage | 15 | Fix it: move a station back or to another tanker, lower a quantity, or reset. |
| 172 | PlannerPage | 10 | New optimal plan made with the changed quantity for {…}. |
| 173 | ResourcesPage | 8 | Last updated by {…}, {…} · version {…} |
| 174 | ResourcesPage | 8 | Resources for {…} have not been entered yet. |
| 175 | ResourcesPage | 11 | The next plan made for this day will use these resources. |
| 176 | ResourcesPage | 14 | A new version is saved; the next plan for this day will use it. |
| 177 | TripsPage | 11 | Trips appear here once the plan for this day is decided. |
| 178 | TripsPage | 9 | Tanker {…} · driver {…} · estimated {…} {…}. Times are in Tunis time. |
