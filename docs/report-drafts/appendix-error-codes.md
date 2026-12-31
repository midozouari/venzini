# Appendix – Error and warning codes

Every refused request to the Venzini API returns the same JSON body: a code, a message for the user and, when useful, the name of the field and extra details. Every API answer also carries a correlation ID in the `X-Correlation-Id` header. The same ID is on every server log line of that request, so an error can be traced. When a whole page cannot be shown because of an API error, the error page shows this ID as "Reference". Technical details, such as a stack trace, go only to the server log and never to the user.

In the tables, words in braces such as `{day}` are filled in when the message is shown. A "–" in the HTTP status column means that the code is not sent as a failed request.

## Login and access

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| ERR-AUTH-01 | 401 | "Login or password is incorrect." | The login is unknown or the password is wrong. The message is the same in both cases, so it does not reveal which logins exist. | Check the login and the password, then try again. |
| ERR-AUTH-02 | 401 | "This account is deactivated. Contact your system admin." | The password is right, but the account is deactivated. | Contact the system admin. |
| ERR-AUTH-03 | 401 | "Too many attempts. Try again in {n} minutes." | The login is locked for 15 minutes after 5 failed attempts within 15 minutes. | Wait for the number of minutes shown. |
| ERR-AUTH-04 | 403 | "You don't have access to this page." | The user's role may not open the page or make the request. | Go back to the home page of the role. |
| ERR-AUTH-05 | 401 | "Your session has expired. Please log in again." | There is no valid session: the user was inactive for too long (30 minutes by default), the session reached its 12-hour limit, or it was ended. | Log in again. |
| ERR-AUTH-06 | 403 | "Request blocked for security reasons. Reload the page and try again." | A request that changes something does not carry the security header `X-Requested-With: venzini`. This protects against requests forged by another website. | Reload the page and try again. |

## Validation

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| ERR-VAL-01 | 400 | "{field} is required." | A required value is missing or empty. Examples: the login, a stock value, the actual departure of a trip, or the confirmation that a new quantity replaces the route edits. | Fill in the field named in the message. |
| ERR-VAL-02 | 400 (413 when the request body is over 256 KB) | "{field}: {rule}" | A value breaks a rule. Examples: "Actual return: must be after the departure", or a delivery day outside the 7 forecast days. | Correct the field named in the message. |
| ERR-VAL-03 | 400 | "This {item} already exists." | An admin creates an account with a login that is already used, or a station with an ID that is already used. | Choose another login or station ID. |
| ERR-VAL-04 | 409 | Main text: "The plan for {day} is already decided. This data can no longer be changed."<br>Partly decided day: "Some deliveries for {day} are already decided, so a new plan can't be generated."<br>Nothing to decide: "This plan has no delivery to decide." | Main text: a change to a plan, a delivery or resources that are already decided, or to a trip that can no longer be changed.<br>Second text: a new plan is requested after some deliveries were decided.<br>Third text: "approve all" or "reject all" on a plan with no pending delivery. | Main text: nothing to correct; the data is read-only.<br>Second text: decide the remaining deliveries of the current plan.<br>Third text: no action is needed. |
| ERR-VAL-05a | 400 | "This quantity exceeds the space left on tanker {tanker}. Enter {max} L or less." | The new quantity is above the maximum, and the tanker sets the limit. | Enter the maximum shown, or less. |
| ERR-VAL-05b | 400 | "This quantity exceeds the free space in the station's tank. Enter {max} L or less." | The new quantity is above the maximum, and the station's tank sets the limit. | Enter the maximum shown, or less. |
| ERR-VAL-05c | 400 | "This quantity exceeds the {fuel} stock at {warehouse}. Enter {max} L or less." | The new quantity is above the maximum, and the warehouse stock sets the limit. | Enter the maximum shown, or less. |
| ERR-VAL-07 | 400 | "You can't deactivate your own admin account." | An admin deactivates their own account. The same message appears when a change would leave no active admin. | Keep the account active. At least one active admin must remain. |

## Planning and approval

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| ERR-PLAN-01 | 422 | "No plan can be made: {missing} for {day}." | A new plan is requested, but something necessary is missing, for example "no tankers", "no drivers" or no fuel stock. | Have the missing resources corrected for that day, then generate the plan again. |
| ERR-PLAN-02 | 422 | "Resources for {day} are not uploaded yet." | A plan is requested for a day without saved resources. | Have the resources of that day saved first. |
| ERR-PLAN-03 | 422 | Main text: "No feasible plan with these quantities: {constraint}."<br>Second trip: "This change can't be made: the second trip of tanker {tanker} would return after 22:00."<br>Rejection: "The delivery was not rejected: no plan can be made without it ({constraint})."<br>Old plan: "This plan can't be edited. Make a new plan first."<br>Too slow: "The plan could not be calculated in time. Nothing was changed. Please try again in a moment."<br>Too large: "This plan is too large to calculate. Nothing was changed." | Main text: no plan can deliver the quantities set by the manager, or the day is no longer one of the 7 forecast days.<br>Second trip: a route edit would make a second trip return too late.<br>Rejection: no new plan is possible without the rejected delivery.<br>Old plan: the plan was stored without the data needed to edit it.<br>Too slow: the calculation or the database gave no answer in time.<br>Too large: the calculation needed more memory than allowed. | Main text: enter another quantity.<br>Second trip: choose another position or route.<br>Rejection: read the reason in the message; the delivery is still pending.<br>Old plan: generate a new plan.<br>Too slow: try again in a moment.<br>Too large: nothing was changed; the current plan stays in place. |
| ERR-PLAN-04 | 409 | Main text: "Tanker {tanker} is overloaded: {load} L on a {capacity} L tanker. Remove {excess} L before approving."<br>Compartments: "Tanker {tanker} is overloaded: its load does not fit its compartments. Remove {excess} before approving." | The manager approves a delivery or a plan with an overloaded tanker. The second text appears when the total fits the tanker but cannot be split into its compartments. | Remove the litres shown from the tanker, then approve. |

## Data

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| ERR-DATA-01 | 422 for a forecast; – in lists | "Data unavailable for {station}."<br>On the network view and in a plan, the code comes with a short reason instead, for example "No tank level" or "No forecast". | A forecast is requested, but no station has usable sales of this fuel. The code also marks stations left out of the forecast totals, and stations whose tank level or forecast is missing. | Choose another station or fuel. The other stations are still shown. |
| ERR-DATA-02 | – | "No distance data for {station}; it is left out of the plan." | An admin saves a station that no road reaches. This message is written to the server log only and is not shown on screen. In a plan, the station is listed as not served, with the reason "no road distance is known for this station". | An admin can check the station's data. |
| ERR-DATA-03 | – | "Route cost not available: missing {missing}." | The fuel price or the consumption of a tanker is missing. The plan is still made, but its cost is left empty. | Use the plan without its cost. The message names the missing data. |

## Forecast information

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| ERR-AI-02 | – | "Low confidence: {input} is missing for this forecast." | The weather of a forecast day is missing. The code is used only inside the server, and this message is never sent. The forecast explanation gives the information in its own words, for example "Weather is missing for {days} of 7 days; those days assume no weather effect." | Read the forecast with more care. No action is needed. |
| ERR-AI-03 | – | "Explanation shortened: some details are not available." | Defined in the list of codes, but never sent by the code. | – |

## Requests

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| ERR-API-01 | 404 | "We couldn't find this item. It may have been removed." | The address or the item does not exist, for example an unknown plan, delivery, station or account. For a day without a plan or without resources, the screen treats this answer as "nothing yet". | Go back and choose another item. |
| ERR-API-02 | 429 | "Too many requests. Please wait a moment." | A limit is passed: 120 requests per minute in general, 10 login requests per minute from one address, or 6 new plans per minute. It also appears when the user already has a plan calculation in progress, or when the waiting line for calculations is full. | Wait a moment, then try again. |
| ERR-API-03 | 409 | "This plan changed since you opened it. Reload to see the latest version."<br>When the page has already loaded the new version: "This plan changed since you opened it. The latest version is now shown." | The plan was changed or replaced after the user opened it. | Check the latest version, then make the change again if it is still needed. |

## System

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| ERR-SYS-01 | 500 | Plan change: "The change couldn't be calculated and was undone. Please try again."<br>Any other case: "Something went wrong on our side. Please try again." | First text: a plan edit, or the new plan after a rejection, fails unexpectedly.<br>Second text: any other unexpected failure. | Try again. |
| ERR-SYS-02 | 500 | "The plan failed a safety check and was not shown. Please try again or contact support." | A calculated plan breaks a rule in the automatic check made before it is saved. The plan is not saved. The broken rules are written to the server log only. | Try again or contact support. |
| ERR-SYS-03 | – | "Map background unavailable; routes are still shown." | The background images of the map cannot be loaded. The browser shows this note itself. | Continue to work; the stations and routes are still visible. |
| ERR-SYS-04 | 500 | "Your decision couldn't be saved. Nothing was changed. Please try again." | An approval or a rejection cannot be written to the database. The whole decision is cancelled. | Try again. |

## Warnings

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| WARN-RES-01 | – | "Tanker {tanker} has not returned from trip {trip}. Check before marking it available." | A tanker is marked available, but one of its trips from an earlier day has departed and has no recorded return. The warning does not block the save. | Check where the tanker is, and record its return if it is back. |
| WARN-EDIT-01 | 422 | "This tanker loads at another warehouse. Stations can only move between tankers of {warehouse}." | The manager moves a station to a tanker that loads at another warehouse. The move is refused and nothing changes. | Choose a tanker of the warehouse named in the message. |

## Connection between the browser and the server

The browser creates these codes itself when it gets no usable answer from the API. The user sees only the message, not the code.

| Code | HTTP status | Message shown | When it appears | What the user can do |
|---|---|---|---|---|
| CLIENT-UNREACHABLE | – | "Venzini could not be reached. Please try again." | There is no answer, or the answer does not come from the Venzini API. | Check the connection, then try again. |
| CLIENT-TIMEOUT | – (or 504 from the web server) | Reading data: "Venzini takes too long to answer. Please try again."<br>Saving data: "Venzini took too long to answer, so we cannot tell if this was saved. Reload the page to check before you try again." | No answer arrives within 30 seconds when reading, or 80 seconds when saving. It also appears when the web server itself stops waiting for the API. | Reading: try again.<br>Saving: reload the page and check before trying again. |
| CLIENT-TOO-LARGE | 413 from the web server | "This is too large to send, so nothing was saved. Shorten it and try again." | The web server refuses a request that is too large, before it reaches the API. | Shorten the text and try again. |
| CLIENT-UNREADABLE | – | "Venzini answered in a way this page does not understand. Reload the page and try again." | The API answers successfully, but the content does not have the format the page expects. | Reload the page and try again. |

Total: 36 codes
