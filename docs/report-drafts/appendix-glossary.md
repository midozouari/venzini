# Appendix – Glossary

The terms are in alphabetical order. Capital letters are ignored, and numbers come before letters.

| Term | Meaning |
| --- | --- |
| 2-opt | A move of the local search. It reverses the order of a part of one trip to see if the plan gets better. |
| 80% band | The low and high values shown around a forecast. The real sales should fall between them about 80% of the time. |
| AC | Acceptance criterion. A condition that the finished product must meet. Example: AC-21 asks that every screen and use case of the MVP can be clicked through, for each role. |
| Admin | System administrator. The role that manages user accounts and station records. |
| ADR | Architecture decision record. A numbered technical choice of the design document. Example: ADR-08 protects the decision log. |
| Advisory lock | A lock in the database that the application asks for. Venzini takes one for each delivery day, so two people cannot change the same day at the same moment. |
| AIC | ID family of the four intelligent parts of Venzini: AIC-01 forecasting, AIC-02 risk, AIC-03 route planning and AIC-04 explanations. |
| ALG | Algorithm. ID family of the nine calculation methods of the design document, ALG-01 to ALG-09. Example: ALG-04 plans the routes. |
| Allocation | The sharing of the warehouse stock between the stations, in order of priority. Each fuel gets what it needs, or what is left. |
| API | Application programming interface. The set of addresses through which the web pages ask the server for data or actions. Venzini has 23, with IDs such as API-11 (make a plan). |
| Append-only | Said of a list where lines can be added but never changed or deleted. The decision log is protected this way in the database. |
| Argon2id | The method used to store passwords. Only a scrambled value is kept, never the password itself. |
| Backtest | A test of a forecast on past days. The engine sees only the sales before each day, and its forecast is compared with the real sales. |
| Baseline | A simple method used for comparison. In the 28-day simulation, baseline A refills a station to full when a tank falls under its safety stock. In the formula, the word also means the average sales of the same weekday over the last 4 weeks. |
| BG | ID family of the three business effects measured by the 28-day simulation: BG-01 stockouts, BG-02 litres above the target stock, BG-03 kilometres and fuel cost for each litre delivered. |
| Bias | Shows if forecasts are too high or too low overall. A positive bias means too high. The limit of the project is 5% in both directions. |
| Black-box test | A test that checks what the product answers, without looking at its code. |
| BR | Business rule. A rule of the business that the software must respect. Example: BR-26 sets the hours of each risk level. |
| BVA | Boundary value analysis. A test technique that checks the values just at, below and above a limit, where mistakes are frequent. |
| Carried-over station | A station that was not served in the decided plan of the day before. It moves up among the stations of the same risk level. |
| Cheapest insertion | The way the first version of a plan is built. Each station, in order of priority, is placed where it adds the fewest kilometres. |
| CI | Continuous integration. Automatic checks that run on GitHub each time a change is proposed. A change is accepted only when they pass. |
| Compartment | A separate section inside a tanker. Each compartment holds one fuel only, and never more than its size. |
| Confidence | A percentage that says how much a forecast can be trusted. It goes down when data is missing or when sales vary a lot. |
| Container | A closed package with a program and everything it needs to run. Venzini runs in containers for the pages, the API and the database. |
| Contract | The exact shape of a request or an answer of the API. The web app and the server share the same contracts. |
| Correlation ID | A code given to each request. It links an answer to its lines in the logs, which helps to find the cause of a problem. |
| Coverage (of code) | The share of the code that runs during the tests. The limits of the project for the API are 80% of statements and 70% of branches (the possible paths of a choice). |
| Coverage (of the range) | The share of real sales that fall inside the 80% band of the forecast. The limit of the project is at least 75%. |
| CSP | Content security policy. Rules sent with a page that tell the browser what it may run or load. They help to block XSS attacks. |
| CSRF | Cross-site request forgery. An attack where another site makes the browser of a logged-in user send a request. Venzini blocks it with a strict cookie and a special header. |
| Cyclomatic complexity | A number that counts the possible paths through a function. A high number means code that is hard to read and test. The limit is 10 for each function. |
| D | ID family of the numbered decisions of the design. Example: D-17 lets the dispatcher see the forecast totals of warehouses only. |
| DAST | Dynamic application security testing. A security test that attacks the running product from outside. Venzini uses ZAP for this. |
| DE | Data entity. ID family of the kinds of data that Venzini stores. Example: DE-02 is the station. |
| Decision log | The history of every approval and rejection: who decided, what and when. No entry can be changed or deleted. |
| Decision table | A test technique. A table lists each combination of conditions with the expected result, and each line is tested. |
| Decision tree | A chain of simple questions about the inputs that leads to a value. The trained forecast model adds the values of many trees. |
| Defect density | The number of defects for each 1,000 lines of code. |
| Delivery day | The day for which a plan is made. A plan can be made for each of the 7 forecast days. |
| Delivery window | The hours during which a station can receive a delivery. |
| Dependabot | A GitHub service that watches the outside libraries and proposes updates. |
| Dispatcher | The role that enters the available tankers, drivers and warehouse stock of each day, and records the real trip times. |
| Docker | The tool that builds and runs the containers. With it, the whole product starts in the same way on different computers. |
| Docker Compose | The part of Docker that starts several containers together, in the right order, from one file. |
| Duplication | The share of the code that is copied in more than one place. The limit is under 3%. |
| E2E | End-to-end. A test that uses the product in a real browser, as a person does, from the page to the result. |
| Engine | A part of the server that only calculates, for example the forecast, the risk or the routes. The same inputs always give the same result. |
| ERR | ID family of the error messages. Example: ERR-AUTH-01 means that the login or the password is incorrect. |
| ESLint | A tool that reads the code and reports mistakes and forbidden patterns. |
| Exchange move | A move of the local search. Two stations of two different trips of the same warehouse change places. |
| Factor | Something that raises or lowers a forecast, such as the season, the weather, a holiday or a local event. |
| fc-auto | The forecast engine in use (`fc-auto-1.0.0`). For each station and fuel it chooses the formula or the trained model. The model is used only if its error on the last 56 days is at least 10% lower. |
| fc-ml | The trained forecast model (`fc-ml-1.0.0`). It is made of three LightGBM models: low, middle and high. It learned from public road fuel sales of 176 areas of the United Kingdom. |
| fc-sim | The name of the prepared forecasts of the demo (`fc-sim-1.1.0`). They are sample values, not the result of the real engine. |
| fc-stat | The statistical forecast engine, called "the formula" (`fc-stat-1.0.0`). It starts from the average sales of the same weekday and applies the factors. |
| Fixture | A file of ready-made fake data, used by the demo and the tests. |
| Floyd–Warshall | The algorithm that finds the shortest road distance between all pairs of points, going through other points when it is shorter. It is ALG-09. |
| FR | Functional requirement. Something the system must do. The requirements document has FR-01 to FR-85. Example: FR-38 asks to list the stations that are not served, with the reason. |
| GitHub Actions | The GitHub service that runs the automatic checks of the project (CI). |
| gitleaks | A tool that searches the code and its whole history for passwords and keys left by mistake. |
| Gray-box test | A test that uses the product from outside and also checks inside, for example the rows saved in the database. |
| Held-back data | Days of sales hidden from the forecast and used only to measure its error. In the sample data they are the last 28 days, 06 October to 02 November 2026. |
| Home warehouse | The warehouse where the routes of a tanker start and end. |
| Horizon | The number of days that a forecast covers. In Venzini it is 7 days. |
| HSTS | HTTP strict transport security. A message that tells the browser to use only the protected connection (HTTPS) for this site. |
| HTTPS | Hypertext transfer protocol secure. The protected form of the web connection: nobody on the way can read or change what is sent. |
| IF | Interface. ID family of the entry points for outside data: IF-WEATHER, IF-EVENTS and IF-DIST (distances). In version 1 they are simulated. |
| ISO/IEC 25010 | The international standard that lists the qualities of good software, such as security, reliability and performance. The quality report follows it. |
| Istanbul | The tool that measures code coverage. |
| JWT | JSON Web Token. A short signed text that proves who is logged in. Venzini puts it in the session cookie, and the server also checks the session in the database. |
| k6 | The tool that imitates many users at the same time to measure speed. |
| KLOC | Thousand lines of code. The unit used for the defect density. |
| knip | A tool that finds libraries that the project installs but does not use. |
| Leaflet | The library that draws the maps in the web pages. |
| LightGBM | A machine learning library that builds many small decision trees, one after the other. It was used to train the model fc-ml. |
| Lighthouse | A Google tool that gives marks to a web page. In Venzini the accessibility mark must reach 95. |
| Load test | A speed test with a normal number of users. In Venzini it uses 20 users at the same time. |
| Local search | The second step of route planning. It tries small changes to a complete plan and keeps only those that improve it. |
| Lockout | The temporary block of a login. After 5 wrong passwords in 15 minutes, the login is blocked for 15 minutes. |
| MAE | Mean absolute error. The average distance between the forecast and the real sales, in litres. |
| MAPE | Mean absolute percentage error. The average error of a forecast, in percent of the real sales. Lower is better, and the limit of the project is 15%. |
| Migration | A file that changes the structure of the database, step by step and always in the same order. |
| Mock | A false server that gives prepared answers. The demo uses one, so it needs no server and no database. |
| MOD | Module. ID family of the parts of the server. Example: MOD-ROUTE makes the plans. |
| Monorepo | One single code repository that holds several parts of a project: here the web app, the API, the shared packages and the tests. |
| MSW | Mock Service Worker. The library that answers the requests of the demo inside the browser. |
| MVP | Minimum viable product. The first version of Venzini: all the screens can be used, but the data is fake and the results are prepared. |
| NestJS | The framework used to build the server. It organises the code in modules. |
| NFR | Non-functional requirement. It says how well the system must work, for example its speed or security. Example: NFR-19 asks for a new plan within 10 seconds. |
| nginx | The web server in front of Venzini. It sends the pages, passes the requests to the API and adds protections such as HTTPS. |
| Node.js | The program that runs JavaScript outside the browser. The API runs on it. |
| Objective (Equation 23) | The rule that says which of two plans is better. It compares first the expected stockouts, then the priority left unserved, and only then the cost. |
| OBS | ID family of the logs of the server. Example: OBS-L3 is the security log. |
| OpenAPI | A standard format that describes an API. Venzini creates this description from its contracts. |
| Operations manager | The role that watches the network, reads the forecasts, makes and edits the plan, and approves or rejects the deliveries. |
| Optimum | The best possible plan. It is known only for small test cases, where every solution can be tried. |
| OWASP | Open Worldwide Application Security Project. An organisation that publishes the best-known list of web security risks. The security design uses its Top 10. |
| p95 | 95th percentile. The time under which 95% of the answers arrive. In the data, "P95" is something else: the code of the fuel Petrol 95. |
| Plan | The proposal for one delivery day: which tanker serves which stations, in what order and with how many litres. Nothing is dispatched before the manager decides. |
| Playwright | The tool that controls real browsers for the end-to-end tests. |
| pnpm | The tool that installs the libraries and starts the commands of the project. |
| PostgreSQL | The database that stores the data of Venzini. |
| Prettier | A tool that gives all the code the same layout. |
| Priority rank | The place of a station in the order of service. It depends first on the risk level, then on other keys such as the hours left before a stockout. |
| Prisma | The library that the server uses to read and write the database. It also manages the migrations. |
| Purge | The daily cleaning of old rows in the database. Undecided plans are removed after 30 days. The decision log is never cleaned. |
| Rate limit | The highest number of requests allowed in a given time. Examples: 10 logins a minute for one address, 6 new plans a minute for one user. |
| RBAC | Role-based access control. The rights depend on the role of the user: manager, dispatcher or admin. What is not allowed is refused. |
| React | The library used to build the web pages. |
| Reference date | The last day whose sales are known to the forecast. The 7 forecast days start the day after. |
| Refill | The litres to deliver to a tank: enough for the 7 forecast days and the safety stock, but never more than the free space. It is rounded down to whole 100 L. |
| Relocate | A move of the local search. It takes one station out of a trip and puts it in another trip of the same warehouse. |
| REST | Representational state transfer. A common style of API, where each address stands for one kind of data, such as plans or stations. |
| RISK | ID family of the seven problems that an edit can cause, RISK-01 to RISK-07. Example: RISK-01 is an overloaded tanker, and it blocks the approval. |
| Risk level | How soon a station may run out of fuel. High is under 24 hours, medium is from 24 to 72 hours, low is above. |
| RMSE | Root mean square error. An average forecast error in litres that gives more weight to large errors. |
| Route | The path of one tanker trip, from its warehouse to the stations and back, with its distance, time and fuel cost. |
| Safety stock | The minimum quantity of fuel that a tank should keep. A station needs a delivery when its level is expected to fall under it within 7 days. |
| Sample data | The fake data of the project: 20 stations and 3 years of invented sales. No real company data is used in the application. |
| SAST | Static application security testing. A security check that reads the code without running it. Venzini uses Snyk for this. |
| SC | Scenario. ID family of the prepared data sets, SC-01 to SC-08. Example: SC-02 is a day with too few tankers. |
| SDD | Software Design Document. It describes how Venzini is built. When it differs from the SRS, the SDD applies. |
| Seed | Two meanings. The number that starts a random generator (42 here), so the results can be repeated. Also the first filling of the database with the sample data. |
| SEQ | Sequence diagram. ID family of the eight diagrams that show, step by step, how the parts talk to each other. Example: SEQ-01 is the login. |
| Serving warehouse | The warehouse closest to a station by road. |
| Session cookie | A small piece of data that keeps the user logged in. Scripts of the page cannot read it. A session ends after 30 minutes without activity by default, and after 12 hours at most. |
| Shake | A step of the local search. When no move helps any more, a few random changes are made and the search starts again, to find a better plan elsewhere. |
| SM | State machine. ID family of the four diagrams that show the possible states of an object, SM-01 to SM-04. Example: SM-03 says that a trip is planned, departed, returned or cancelled. |
| Snyk | A tool that looks for known security weaknesses in the outside libraries and in the code. |
| Soak test | A speed test that lasts a long time, to find slow problems such as growing memory. In Venzini it ran for 4 hours with 20 users. |
| SonarQube Cloud | An online service that reads the code and reports bugs, weaknesses and copied code. It is also called SonarCloud. |
| Spike test | A speed test where the number of users jumps suddenly. Here it goes from 10 to 100 users in 10 seconds. |
| SRS | Software Requirements Specification. The document that says what Venzini must do. |
| State-transition test | A test technique that checks each allowed change of state, and that the other changes are refused. |
| Stockout | The moment when a tank is empty and the station can no longer sell that fuel. |
| Stop | One delivery to one station inside a trip. The manager approves or rejects each stop. |
| STQA | Software testing and quality assurance. All the tests and checks that show the quality of the product. The STQA plan lists the methods and the limits to respect. |
| Stress test | A speed test with more and more users, to find the limit of the system. Here it goes from 20 to 100 users. |
| Swagger | A web page that shows all the addresses of the API and how to use them. It is switched off in production. |
| Tailwind CSS | The tool used for the colours, sizes and layout of the pages. |
| Tanker | The truck that carries the fuel. It has several compartments, and it can make at most two trips a day. |
| TanStack Query | The library that fetches the data of the server for the web pages and keeps it up to date. |
| TBL | Table. ID family of the 26 tables of the database, TBL-01 to TBL-26. Example: TBL-18 stores the plans. |
| TC | Test case. ID family of the planned tests, grouped by subject: TC-AI (forecast and routes), TC-SEC (security), TC-PERF (speed) and TC-USE (ease of use). |
| Template | A fixed sentence with blanks to fill. Every explanation shown to the user is made this way, so no text is invented. |
| TLS | Transport layer security. The technique that protects an HTTPS connection. Venzini accepts only versions 1.2 and 1.3. |
| TPL | Template ID. ID family of the fixed sentences. Example: TPL-UNS-01 says why a station is not served today. |
| Transaction | A group of database changes that are all saved together, or not at all. |
| Trigger | A rule inside the database that runs by itself. One of them refuses any change to the decision log. |
| Trip | One tour of a tanker: it leaves the warehouse, serves its stops and comes back. |
| TypeScript | The programming language of the web app and the API. It is JavaScript with checks on the type of each value. |
| UC | Use case. A task that a user does with the system. There are eleven, UC-01 to UC-11. Example: UC-05 is to generate the delivery plan. |
| UI | User interface. ID family of the eight screens, UI-01 to UI-08. Example: UI-05 is the delivery planner. |
| Uncertain forecast | A forecast with a confidence under 70%. It is marked, with the reason. |
| Unserved station | A station that needs fuel but has no stop in the plan. The reason is always shown. |
| US | User story. A need written from the point of view of a user. The project has US-01 to US-21. |
| Validator | A separate part of the code that checks every plan against the hard rules, such as tanker size, stock and delivery windows. It does not use the code of the planner. |
| Vite | The tool that builds the web app and runs it during development. |
| Vitest | The tool that runs the unit tests, which check small parts of the code. |
| WARN | ID family of the warnings. A warning informs the user but does not stop the action. |
| WCAG | Web Content Accessibility Guidelines. The international rules that make web pages usable by people with a disability. Venzini is checked against version 2.1, level AA. |
| Worker thread | A separate line of work inside the server. Each plan is calculated in one, so the server can still answer other requests. |
| XSS | Cross-site scripting. An attack that tries to run a foreign script inside a page. |
| ZAP | Zed Attack Proxy. A free security tool that attacks a test copy of the product to find weaknesses. |
| Zod | The library that checks the shape of the data. Each request is checked with it before it is used. |
| Zustand | A small library that keeps the state of the screens in the browser. |

Total: 167 terms
