# Appendix – Functions of the API

This appendix lists every route of the Venzini API. A route is one method (GET, POST, PUT, PATCH) with one address. There is no DELETE route: accounts and stations are deactivated, and the decision history is never changed.

**How to read the tables**

- **Number:** the number of the function in the design document and in the code. One number can have several routes. "–" means no number.
- **Roles:** who may call the route. "Everybody signed in" means the manager, the dispatcher and the admin. "Nobody signed in" means that no login is needed.
- **Main errors:** the HTTP status and the error code. The errors that many routes share are listed only once, below.

**Errors shared by the routes under `/api/v1`**

| Error | When |
| --- | --- |
| 401 ERR-AUTH-05 | There is no valid session. This applies to every route except the login and the health check. |
| 403 ERR-AUTH-04 | The role of the user may not call this route. |
| 403 ERR-AUTH-06 | A POST, PUT or PATCH request does not have the security header `X-Requested-With: venzini`. |
| 400 ERR-VAL-01 | A required value is missing. The error names the field. |
| 400 ERR-VAL-02 | A value breaks a rule. The error names the field. A request body over 256 KB gets the same code with status 413. |
| 429 ERR-API-02 | Too many requests. The normal limit is 120 per minute, counted per user, or per IP address before the login. |
| 500 ERR-SYS-01 | An unexpected error. |

## Login and session

| Number | Method and address | What it does | Roles | Main errors |
| --- | --- | --- | --- | --- |
| API-01 | POST `/api/v1/auth/login` | Checks the login and the password, and starts a session of 12 hours in a protected cookie. Limit: 10 requests per minute per IP address. | Nobody signed in | 401 ERR-AUTH-01 (wrong login or password), 401 ERR-AUTH-02 (account deactivated), 401 ERR-AUTH-03 (login locked), 429 ERR-API-02 |
| API-02 | POST `/api/v1/auth/logout` | Ends the session at once and clears the cookie. | Everybody signed in | 401 ERR-AUTH-05 |
| API-03 | GET `/api/v1/me` | Gives the current user, with the pages and the controls of their role. | Everybody signed in | 401 ERR-AUTH-05 |

## Network

| Number | Method and address | What it does | Roles | Main errors |
| --- | --- | --- | --- | --- |
| API-09 | GET `/api/v1/network` | Gives the network overview: active stations with their tanks and risks, warehouses, key figures, stockout alerts, and stations without data. | Manager | 400 ERR-VAL-02 (wrong day) |

## Forecasts

| Number | Method and address | What it does | Roles | Main errors |
| --- | --- | --- | --- | --- |
| API-10 | GET `/api/v1/forecasts` | Gives the 7-day forecast of one station and one fuel: litres per day, confidence, 80% band, the factors with their sentences, and the last 7 days of sales. | Manager | 400 ERR-VAL-02 (date out of range), 404 ERR-API-01 (unknown or inactive station, or no tank of this fuel), 422 ERR-DATA-01 (no usable sales) |
| API-19 | GET `/api/v1/forecasts/totals` | Gives the forecast totals of one fuel per day, for the whole network or per warehouse. | Manager; dispatcher (warehouse level only) | 400 ERR-VAL-02 (a warehouse is given with the network level), 403 ERR-AUTH-04 (dispatcher at network level), 404 ERR-API-01 (unknown fuel or warehouse) |

## Resources and trips

| Number | Method and address | What it does | Roles | Main errors |
| --- | --- | --- | --- | --- |
| API-06 | GET `/api/v1/resources/:day` | Gives the tankers, the drivers and the warehouse stock of a delivery day. | Manager, dispatcher | 400 ERR-VAL-02 (wrong day), 404 ERR-API-01 (no resources saved for the day) |
| API-07 | PUT `/api/v1/resources/:day` | Saves the tankers, the drivers and the stock of a delivery day as a new version. | Dispatcher | 400 ERR-VAL-02 (wrong value, unknown ID or no change), 409 ERR-VAL-04 (day already decided) |
| API-P3 | GET `/api/v1/trips` | Lists the trips of a day once its plan is decided, with estimated and actual times. | Manager, dispatcher | 400 ERR-VAL-02 (wrong day or page) |
| API-08 | PATCH `/api/v1/trips/:routeId` | Records the actual departure and return of a trip, or cancels a planned trip. | Dispatcher | 400 ERR-VAL-01 (departure missing), 400 ERR-VAL-02 (wrong time), 404 ERR-API-01 (unknown trip), 409 ERR-VAL-04 (plan not decided, no approved delivery, or trip closed) |

## Plans

| Number | Method and address | What it does | Roles | Main errors |
| --- | --- | --- | --- | --- |
| API-11 | POST `/api/v1/plans` | Generates the optimal plan of a delivery day from the latest resources. Limit: 6 requests per minute per user, one calculation at a time. | Manager | 400 ERR-VAL-02 (not one of the 7 forecast days), 409 ERR-VAL-04 (deliveries already decided), 409 ERR-API-03 (plan changed during the calculation), 422 ERR-PLAN-01 (something is missing), 422 ERR-PLAN-02 (no resources saved), 422 ERR-PLAN-03 (calculation too slow or too large), 429 ERR-API-02, 500 ERR-SYS-02 (plan failed the safety check) |
| API-P2 | GET `/api/v1/plans` | Gives the current plan of a delivery day, and says if the resources changed since it was made. | Manager | 400 ERR-VAL-01 or ERR-VAL-02 (day missing or wrong), 404 ERR-API-01 (no plan for the day) |
| API-12 | GET `/api/v1/plans/:id` | Gives any stored plan by its ID, also a plan that was replaced. | Manager | 404 ERR-API-01 (unknown plan) |
| API-13 | POST `/api/v1/plans/:id/edits` | Changes the plan: reorder a stop, move it to another tanker, set its litres, or go back to the optimal plan. | Manager | 400 ERR-VAL-01 (replacing the route edits is not confirmed), 400 ERR-VAL-05a, ERR-VAL-05b or ERR-VAL-05c (too many litres for the tanker, the tank or the warehouse), 404 ERR-API-01, 409 ERR-API-03 (plan changed since it was read), 409 ERR-VAL-04 (already decided), 422 ERR-PLAN-03 (no possible plan), 422 WARN-EDIT-01 (tanker of another warehouse), 429 ERR-API-02, 500 ERR-SYS-01 |
| API-14 | GET `/api/v1/plans/:id/limits` | Gives the most litres of a fuel that a stop can get, and what sets this limit. | Manager | 404 ERR-API-01 (unknown plan or stop, or fuel not delivered there), 422 ERR-PLAN-03 (plan too old to be edited) |
| API-15 | POST `/api/v1/plans/:id/stops/:stopId/decision` | Approves or rejects one delivery. After a rejection, the day is planned again without the station. | Manager | 404 ERR-API-01, 409 ERR-PLAN-04 (tanker overloaded), 409 ERR-VAL-04 (already decided), 409 ERR-API-03 (plan changed since it was read), 422 ERR-PLAN-03 (no plan possible without the station), 429 ERR-API-02, 500 ERR-SYS-04 (decision not saved) |
| API-16 | POST `/api/v1/plans/:id/decision` | Approves or rejects all the pending deliveries of the plan. The plan is then decided. | Manager | 404 ERR-API-01, 409 ERR-PLAN-04 (tanker overloaded), 409 ERR-VAL-04 (already decided, or nothing to decide), 409 ERR-API-03 (plan changed since it was read), 500 ERR-SYS-04 (decision not saved) |

## Decision history

| Number | Method and address | What it does | Roles | Main errors |
| --- | --- | --- | --- | --- |
| API-17 | GET `/api/v1/decisions` | Lists the decisions, newest first, with filters: dates, type, station, user and search text. | Everybody signed in | 400 ERR-VAL-02 (wrong filter or page) |
| API-18 | GET `/api/v1/decisions/:id` | Gives one decision in full: the recommendation, the final version, the edits, the risks, the costs and the note. | Everybody signed in | 404 ERR-API-01 (unknown entry) |

## Administration

| Number | Method and address | What it does | Roles | Main errors |
| --- | --- | --- | --- | --- |
| API-04 | GET `/api/v1/users` | Lists the accounts, page by page. The password is never shown. | Admin | 400 ERR-VAL-02 (wrong page) |
| API-04 | POST `/api/v1/users` | Creates an account. | Admin | 400 ERR-VAL-01 or ERR-VAL-02 (value missing or wrong), 400 ERR-VAL-03 (login already exists) |
| API-04 | PATCH `/api/v1/users/:id` | Changes the name, the role, the status or the password of an account. | Admin | 400 ERR-VAL-07 (own account deactivated, or no active admin left), 404 ERR-API-01 (unknown user) |
| API-05 | GET `/api/v1/stations` | Lists the stations with their tanks, page by page. A filter shows the active or the inactive ones. | Manager, admin | 400 ERR-VAL-02 (wrong filter or page) |
| API-05 | POST `/api/v1/stations` | Creates a station with its tanks, and updates the distances. | Manager, admin | 400 ERR-VAL-01 or ERR-VAL-02 (value missing or wrong), 400 ERR-VAL-03 (station ID already exists) |
| API-05 | PATCH `/api/v1/stations/:id` | Changes a station or its tanks, and deactivates or reactivates a station. | Manager, admin | 400 ERR-VAL-02 (wrong value), 404 ERR-API-01 (unknown station) |

## System and documentation

The three documentation routes are outside `/api/v1`. They exist only outside production. In production they answer 404 ERR-API-01.

| Number | Method and address | What it does | Roles | Main errors |
| --- | --- | --- | --- | --- |
| API-P1 | GET `/api/v1/reference` | Gives the lists used by the screens: fuel types, active warehouses and regions. | Everybody signed in | 401 ERR-AUTH-05 |
| API-P4 | GET `/api/v1/health` | Says that the API is running, and if the database answers within 1 second. | Nobody signed in | 429 ERR-API-02. If the database is down, the answer is still 200, with the database marked "down". |
| – | GET `/api/docs` | Shows the interactive documentation of the API (Swagger UI). | Nobody signed in | 404 ERR-API-01 in production |
| – | GET `/api/docs-json` | Gives the same documentation as an OpenAPI file in JSON format. | Nobody signed in | 404 ERR-API-01 in production |
| – | GET `/api/docs-yaml` | Gives the same documentation as an OpenAPI file in YAML format. | Nobody signed in | 404 ERR-API-01 in production |

Total: 30 routes
