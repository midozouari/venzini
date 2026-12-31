<p align="center">
  <img src="apps/web/public/logo.png" alt="Venzini" width="360">
</p>

# Venzini

Demo video: <https://youtu.be/lIsLhDI3NMA>

**An AI-Assisted Yield Management Platform for Data-Driven Optimization in the Petroleum Industry**

## 1. What is Venzini?

Venzini is a web platform for a fuel distributor that runs a network of fuel stations, warehouses (depots) and tanker trucks. It helps the team:

- **forecast fuel demand** for each station and fuel type (Petrol 95, Diesel) for the next 7 days, with a confidence level and the reasons behind each forecast;
- **spot stations at risk** of running out of fuel (high, medium or low risk, from the hours left before the tank is empty);
- **plan deliveries**: how many litres each station gets, which tanker serves it and in what order, shown as routes on a map;
- **edit the plan** (reorder stops, move a station to another tanker, change quantities) and see at once the extra cost, delay or overload that the change causes;
- **keep people in control**: nothing is final until the operations manager approves it, and every decision is written to a history that nobody can change.

Venzini has three roles:

| Role                   | What they do                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| **Operations manager** | Watches the network, reads forecasts, generates and edits the delivery plan, approves or rejects it. |
| **Dispatcher**         | Enters each day's available tankers, drivers and warehouse stock, and records actual trip times.     |
| **System admin**       | Manages user accounts and station records.                                                           |

## What it looks like

The real Venzini on its sample data, as the operations manager:

| Network overview                                                                                                                   | Station forecast                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| ![Network overview: a map of the stations with their risk, and the list of the most urgent ones](docs/images/network-overview.jpg) | ![Station forecast: the expected sales of 7 days with their range, the confidence and the reasons](docs/images/station-forecast.png) |
| **Delivery planner**                                                                                                               | **Approvals**                                                                                                                        |
| ![Delivery planner: the routes of the tankers on a map, with their stops, loads, times and cost](docs/images/delivery-planner.jpg) | ![Approvals: each delivery with its risk, and the buttons to approve, reject or adjust it](docs/images/approvals.png)                |

Map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.

## 2. Two ways to run it

The same web app runs in two ways:

|                     | **The real Venzini** (`pnpm dev`)                                | **The demo** (`pnpm dev:demo`)                                                                          |
| ------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Who answers         | The API and the PostgreSQL database on your computer (section 7) | A small mock API inside your browser ([Mock Service Worker](https://mswjs.io/)): no server, no database |
| What you do         | **Is saved.** A reload keeps your session and your work          | Is forgotten: a reload resets everything and logs you out                                               |
| Forecasts and plans | Really calculated                                                | Prepared in advance; five plan edits have scripted results (see the demo script)                        |
| Needs               | Node.js, pnpm, Docker Desktop                                    | Node.js and pnpm                                                                                        |

Both use the same fake sample data, all 8 screens (UI-01 to UI-08) and all 11 use cases (UC-01 to UC-11). The demo is the **MVP** of chapter 7 of the design document (acceptance criterion AC-21; the checklist is in [e2e/AC-21.md](e2e/AC-21.md)). Nothing of the mock is in the real build: a test searches the built files.

## 3. Install and run (Windows, macOS or Linux)

### What you need first

1. **Git**, to download the project: [git-scm.com](https://git-scm.com/). To check, open a terminal and type `git --version`.
2. **Node.js 26 or newer**: [nodejs.org](https://nodejs.org/). Node.js runs the development tools. To check, type `node --version`.
3. **pnpm 12**, which downloads the project's libraries. After installing Node.js, run this once:

   ```bash
   npm install -g pnpm@12
   ```

   To check, type `pnpm --version`.

On Windows, "a terminal" means **PowerShell** (search for it in the Start menu). The commands of this page also work in the terminals of macOS and Linux.

If PowerShell answers "running scripts is disabled on this system" to `npm` or `pnpm`, run this once, then try again. It lets your own account run scripts that are on this computer:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### Download and install

```bash
git clone https://github.com/midozouari/venzini.git   # downloads the project into a "venzini" folder
cd venzini                                            # goes into that folder
pnpm install                                          # downloads the libraries (a few minutes the first time)
```

### Start the demo

```bash
pnpm dev:demo
```

Then open **http://localhost:5173** in Chrome, Firefox or Edge, in a window at least **1366 px wide**. To stop it, go back to the terminal and press `Ctrl + C`.

### Start the real Venzini with one command (Docker)

You need Git and Docker Desktop only, and Docker Desktop must be running. The first time, get the project (not again if you already have it) and make your settings file:

```bash
git clone https://github.com/midozouari/venzini.git
cd venzini
cp .env.example .env
```

Open `.env` and replace every `change-me` value; the [installation guide](docs/installation-guide.md) says what to write for each one, and what to do when something goes wrong. Then, the first time and every time after:

```bash
docker compose up -d --build --wait web
```

(`pnpm stack:up` is the same.) The first time takes a few minutes; it comes back when Venzini is ready. Open **http://localhost:8080** and log in as `sara.m`, `karim.b` or `nadia.a` with the `DEMO_PASSWORD` of your `.env` file. `docker compose down` stops it and keeps the data.

- **https://localhost:8443** is the same Venzini over HTTPS. The browser shows a warning, because the certificate was made on your own computer and nobody else has signed it: choose "Advanced", then "Continue to localhost". Do not install the certificate in Windows.
- Both addresses answer on this computer only.
- **Demo accounts** exist only when `.env` says `SEED_ON_START=true` (as `.env.example` does) and the database was empty. Never use it on a real server.
- **Without the demo data** the database starts empty: make the first administrator with one command ([installation guide](docs/installation-guide.md#without-the-demo-data-the-first-administrator)). What version 1 does not do: [docs/known-limits.md](docs/known-limits.md).
- It uses the same database as `pnpm db:up`, so what you do here is there too.

### Start Venzini from the published images

The fastest way: nothing is built, and Node.js and pnpm are not needed. The [release 1.0.0](https://github.com/midozouari/venzini/releases/tag/v1.0.0) has four public images: [`venzini-web`](https://github.com/midozouari/venzini/pkgs/container/venzini-web), [`venzini-api`](https://github.com/midozouari/venzini/pkgs/container/venzini-api), [`venzini-api-migrate`](https://github.com/midozouari/venzini/pkgs/container/venzini-api-migrate), [`venzini-cert`](https://github.com/midozouari/venzini/pkgs/container/venzini-cert). You need Docker, the files of the project (the two compose files, `.env.example` and the folder `docker/db/init`) and your own `.env`:

```bash
git clone --branch v1.0.0 --depth 1 https://github.com/midozouari/venzini.git
cd venzini
cp .env.example .env
```

Replace every `change-me` value in `.env`, as above, then:

```bash
docker compose -f docker-compose.yml -f docker-compose.release.yml up -d --wait web
```

The rest is the same: the addresses, the accounts, and `docker compose down` to stop. Without Git, and for a computer with an Apple processor: [installation guide, part D](docs/installation-guide.md#d-venzini-from-the-published-images).

### Start the real Venzini for development

The first time only: install Docker Desktop and make your settings file (section 7, "First-time setup"), then run:

```bash
pnpm install    # downloads the libraries, if not done yet
pnpm db:up      # starts the database
pnpm db:reset   # makes the tables and fills them with the sample data (deletes what was in the dev database)
```

Every time, with Docker Desktop running:

```bash
pnpm db:up      # starts the database (nothing happens when it already runs)
pnpm dev:api    # terminal 1: the API. Leave it open and wait for "Nest application successfully started"
pnpm dev        # terminal 2: the pages
```

Then open **http://localhost:5173** and log in as `sara.m`, `karim.b` or `nadia.a` with the `DEMO_PASSWORD` of your own `.env` file. The demo and the real Venzini use the same address, so run only one of them at a time.

Good to know:

- The sample data ends on **02 Nov 2026**, so the app opens on the delivery day **03 Nov 2026**. A plan can be made for the 7 forecast days, 03 to 09 Nov, once the day has resources (03 Nov has them). The times of your own actions use the real date.
- "Venzini could not be reached" means that the API is not running: look at terminal 1.
- To start again from the beginning, run `pnpm db:reset`.

## 4. Demo accounts

These accounts are fake. The password below is the one of the **demo**; the real Venzini uses the `DEMO_PASSWORD` of your `.env` file. Each role lands on its own home page and sees only its own menu.

| Role               | Login     | Password       | Home page              |
| ------------------ | --------- | -------------- | ---------------------- |
| Operations manager | `sara.m`  | `venzini-demo` | Network overview       |
| Dispatcher         | `karim.b` | `venzini-demo` | Resources              |
| System admin       | `nadia.a` | `venzini-demo` | Administration (users) |

Good to know (demo):

- **Reloading the page logs you out** and resets the data; just log in again.
- `omar.b` is a deactivated account and `rania.m` is locked for a few minutes, so you can see those login errors.
- After 28 idle minutes, a dialog asks whether you want to stay signed in; at 30 minutes you are signed out.

### The sample data

All data is invented and generated by `packages/sample-data` from a fixed seed (42), so every computer shows exactly the same data. The demo is set on **02 Nov 2026, 08:00 (Tunis time)**, and the plan to prepare is for **03 Nov 2026**.

- 3 warehouses and 20 stations in Greater Tunis, 2 fuels (Petrol 95, Diesel), 6 tankers, 6 drivers.
- On 03 Nov: 3 stations at high risk, 5 at medium risk, 11 at low risk, and 1 station (ST017) with unknown tank levels, shown with a grey "no data" marker.
- 01 Nov is a past day that is already decided, with trips to record.
- 30 past decisions in the history.

## 5. Demo script

This section is about the demo (`pnpm dev:demo`).

### A tour of each role

- **Operations manager (`sara.m`):** the network map shows each station's risk. Click a high-risk alert, then **Open forecast**. Harbor Road (ST014) Diesel is an uncertain forecast (66%), and Khelidia (ST020) Petrol 95 has little sales history. Then click **Plan deliveries** → **Generate plan**, and try the five flows below.
- **Dispatcher (`karim.b`):** change a tanker's availability or a stock figure, then **Save resources**; a confirmation lists the changes. For the trips of 01 Nov, go back two days with the arrows in the top bar, then open **Trips** and record a departure and a return.
- **System admin (`nadia.a`):** create a user, log out and log in with it. Deactivate `karim.b` and try to log in with that account. In **Stations**, add a station (for example ST021 "Lac 2 Centre", 36.8421, 10.2731). It appears on the manager's network map as a grey "no data" marker, because the demo has no forecast for it.
- **Everyone:** **Decision history** lists who decided what and when. Search **ST015** and open the row: it was moved to another tanker before approval. Decisions you make in Approvals appear at the top.

### The five planner and approval flows

These flows have scripted answers in the mock API (SDD 7.2), so they always give the same result. Log in as `sara.m`, click **Plan deliveries** on the network page, then **Generate plan**. Each flow starts from the untouched recommended plan: between flows, click **Reset to optimal**, or use the developer toolbar below.

| #   | What you do                                                                                                                                                    | What you see                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Move ST012 to T-02.** Drag Westside Terminal (stop 1 of T-01) by its ⠿ handle onto the **T-02** card. Or use the ⇄ button on its row, then **Move to T-02**. | T-02 is overloaded (34,000 L on a 32,000 L tanker). The banner says approval is blocked, and **Show on map** highlights T-02. |
| 2   | **Reorder on T-03.** Open the **T-03** card and drag La Marsa Corniche (ST003) onto Borj Louzir (ST005), so it becomes stop 3.                                 | A medium risk: "This change makes ST003 arrive 90 min later than planned."                                                    |
| 3   | **Reorder on T-01.** Click ↓ on Westside Terminal (ST012).                                                                                                     | "No risk: this change keeps all deliveries on time and within limits."                                                        |
| 4   | **Quantity above the limit.** Click Westside Terminal (ST012), then **Edit quantity** next to Petrol 95, and type 7000.                                        | "This quantity exceeds the space left on tanker T-01. Enter 6,400 L or less." Save stays disabled.                            |
| 5   | **Reject ST014.** Click **Go to approvals**, then **✕ Reject** on Harbor Road (ST014), then confirm.                                                           | A new plan in which ST019 (Bardo Road) is served. ST014 is listed as not dispatched.                                          |

Then try **Approve all** (it asks for confirmation). The plan becomes decided, and **Go to trips** shows the trips to record.

### The hidden developer toolbar

The demo build has a hidden toolbar for demos and testing (SDD 7.1). Press **Ctrl + Alt + D** on any screen (or add `?dev` to the address) to open it. It changes only the in-browser mock data:

- **Scenario:** you can choose one of four:
  - _Normal day_ (SC-01);
  - _Critical resource missing_ (SC-03): no drivers on 03 Nov, so no plan can be made;
  - _No resources uploaded_;
  - _No decisions yet_.

  The other test scenarios of the SRS (SC-02, SC-04 to SC-08) need the real calculations, so they are in the real Venzini (section 7, "Scenarios").

- **Forced errors:** switch on ERR-PLAN-01 (Generate plan), ERR-VAL-04 (day already decided) or ERR-SYS-01 (a plan edit fails) to see each error message. A "Dev" chip in the top bar reminds you while something is switched on.
- **Demo flows:** one **Set up** button per flow above. It signs in as `sara.m`, starts from fresh data with a newly generated plan, and opens the right screen with the station selected. Then you do the action yourself.
- **Reset demo data:** back to the starting sample data without a reload (you stay signed in). It asks for confirmation first.

The toolbar exists only in the demo (`VITE_USE_MOCKS=true`, in `apps/web/.env.demo`): the real build does not contain it.

### Demo video

The MVP demo video (about 6 minutes, 1080p) is made automatically from the written script [docs/demo-script.md](docs/demo-script.md):

- **Recording:** Playwright opens the demo build of the app in Chromium at 1920×1080 and performs each scene's actions at a person's pace, with a visible cursor and a short title at the start of each scene. The developer toolbar is never shown.
- **Voice-over:** each scene's narration is spoken by Microsoft Edge's text-to-speech voice _en-US-AndrewNeural_ (through the `edge-tts` tool). Each scene lasts at least as long as its narration.
- **Assembly:** ffmpeg puts the picture and the voice clips together and exports an H.264 MP4.

To make it again, install `edge-tts` once (`pip install edge-tts`; it needs Python and internet access), then run:

```bash
pnpm demo:video
```

It takes about 10 minutes. The video is saved as `demo-output/venzini-demo.mp4`; that folder is not saved in Git. Details and options are in [scripts/demo-video/README.md](scripts/demo-video/README.md).

## 6. Tests and checks

| Command                                                                      | What it does                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                                                  | Checks the code for mistakes and banned patterns.                                                                                                                                                                                                                                                                                      |
| `pnpm format:check`                                                          | Checks that every file is formatted the same way (Prettier). `pnpm format` fixes it.                                                                                                                                                                                                                                                   |
| `pnpm typecheck`                                                             | Checks that the TypeScript types are consistent.                                                                                                                                                                                                                                                                                       |
| `pnpm test`                                                                  | Runs the unit tests: API contracts, sample data, the web app, the API without its database, the lint rules and the guard of the review agents.                                                                                                                                                                                         |
| `pnpm build`                                                                 | Builds the real web app into `apps/web/dist/`. `pnpm build:demo` builds the demo into `apps/web/dist-demo/`.                                                                                                                                                                                                                           |
| `pnpm size`                                                                  | After a build: checks that no page loads more than 250 kB of gzipped code (NFR-02). See below.                                                                                                                                                                                                                                         |
| `pnpm --filter @venzini/e2e exec playwright install chromium firefox msedge` | One-time setup: downloads the browsers for the end-to-end tests.                                                                                                                                                                                                                                                                       |
| `pnpm e2e`                                                                   | Runs the end-to-end tests (Playwright) of the demo in Chrome, Firefox and Edge at 1366×768. Builds and starts the demo itself.                                                                                                                                                                                                         |
| `pnpm e2e:real`                                                              | Browser tests on the real API, in Chrome, Firefox and Edge (about 16 minutes; one browser: add `--project=chromium`). Needs `pnpm db:up` and a laptop that is plugged in: on its battery it is too slow for the time limits. Each test has its own API and its own copy of the database, removed after it: your data is never touched. |
| `pnpm e2e:real --project=chromium --headed --workers=1`                      | The same, in a browser you can watch. Add the name of a file, for example `plan.spec`, to see only that part.                                                                                                                                                                                                                          |
| `pnpm lighthouse`                                                            | Lighthouse on the login, network, planner and history pages: accessibility must reach 95; the other scores are shown. Needs `pnpm db:up`. The reports are in `e2e/test-results/lighthouse`.                                                                                                                                            |

The end-to-end suite clicks through every screen and use case for each role (AC-21) and checks every error state. It also runs automatic accessibility checks (axe-core, WCAG 2.1 AA) on every screen and dialog.

**Page size (NFR-02).** Each page loads only when you open it (route-based code splitting).

- `pnpm size` lists, for each page, the gzipped JavaScript and CSS the page needs before it appears. Every page is below 250 kB; the largest is the delivery planner, at about 243 kB.
- **How the budget is read:** the map library Leaflet (about 46 kB gzipped) loads _after_ the page appears, on the network overview and the delivery planner, so it is **not counted** in the 250 kB. `pnpm size` lists it separately. With Leaflet, the planner page totals about **290 kB**.
- The **mock API** (Mock Service Worker plus all the sample data, about 196 kB gzipped) is only in the demo build.

The same checks run automatically on GitHub on every pull request into `main` and every push to `main` ([.github/workflows/ci.yml](.github/workflows/ci.yml)), in several jobs: **Web** (the checks above), **API** (the backend's checks and tests, section 7), **E2E** (the browser tests on the real API, one job per browser, and Lighthouse), **Demo** (the demo in Chrome), **Docker** (the containers), **Python** (the tests of the trained model in `ml/`) and **Security**. Before a release, run the demo in the three browsers by hand: on GitHub, Actions → CI → Run workflow. On a tag `v*`, [release.yml](.github/workflows/release.yml) builds the 4 Docker images, tests them and publishes them.

**The numbers of version 1.0.0** ([CI run 52990937911](https://github.com/midozouari/venzini/actions/runs/52990937911); details in the [quality report](docs/quality-report.md)):

| What                                       | Result                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Unit tests                                 | 2,429 (contracts 240, sample data 119, web app 623, API 1,447), and 84 for the lint rules and the agent guard |
| API tests on a real database               | 1,729                                                                                                         |
| Browser tests, in Chrome, Firefox and Edge | 81 on the real API, 88 on the demo                                                                            |
| Tests of the containers                    | 22                                                                                                            |
| Python tests of the model                  | 39                                                                                                            |
| Coverage                                   | API 98.4% of statements, web app 91.4% of lines                                                               |
| Accuracy of the forecast (MAPE)            | 8.8% on the sample data, for a limit of 15%                                                                   |

## 7. Backend (v1 API)

`apps/api` is the version 1 server: a NestJS API with a PostgreSQL 17 database (through Prisma), built phase by phase. Phases 1 to 8 made the foundation, the database, login and security, the data endpoints, the forecasts and risks, the delivery plans with their routes and costs, the editing and approval of plans with the decision history, and the connection of the web app with its containers and tests. Phase 9 added a trained forecast model ([ml/README.md](ml/README.md)), and all of it together is version 1.0.0 ([release notes](docs/release-notes-1.0.0.md)).

### What you need first

- **Node.js 26** and **pnpm 12** (see section 3).
- **Docker Desktop**, installed and running: [docker.com](https://www.docker.com/products/docker-desktop/). To check, type `docker --version`.

### First-time setup

```bash
cp .env.example .env   # makes your own settings file (works in PowerShell, macOS and Linux)
```

Open `.env` and replace every `change-me` password with your own (letters and digits only), using the same values inside the URLs below them. `.env` is never committed. The database roles are created only on the very first `pnpm db:up`, so changing a password later needs a fresh database volume.

`PROVIDER_WEATHER`, `PROVIDER_EVENTS` and `PROVIDER_DIST` choose where weather, local events and road distances come from. Version 1 only has `simulated` (the sample data in the database), so leave them as they are.

`FORECAST_ENGINE` chooses how sales are forecast. `auto` (the default) picks, for each station and fuel, the formula or the trained model, whichever was clearly better over its last 56 days. `formula` is the way back: the formula alone, as before Phase 9. Restart the API after a change.

`DEMO_PASSWORD` is the password of every sample account (`sara.m`, `karim.b`, `nadia.a`, …) once the database is seeded: at least 10 characters, stored only as an Argon2id hash, never printed. Choose your own; the demo keeps its documented password.

`JWT_SECRET` signs the login sessions (at least 32 characters; the API refuses to start without it, or with the `change-me` example value). Replace the `change-me` value with a random one of your own; this command prints one to paste in:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Changing it later logs everyone out. `SESSION_IDLE_MIN` (default 30) is how many minutes without activity end a session.

**Logging in to the API.** `POST /api/v1/auth/login` with `{"login": "sara.m", "password": "<your DEMO_PASSWORD>"}` starts a session. The session is sent back only as the `vz_session` cookie (HttpOnly, Secure, SameSite=Strict, for `/api` only), never in the response body. A browser accepts this Secure cookie on `http://localhost`. Login allows 10 requests per minute from one address; the 11th gets `429`. Every other endpoint except the health check needs that cookie: `GET /api/v1/me` shows who is logged in and what the role may see and do, and `POST /api/v1/auth/logout` ends the session at once. A session also ends after `SESSION_IDLE_MIN` minutes without a request, and at the latest 12 hours after login; then the API answers `401` (ERR-AUTH-05). In Swagger, log in first: the browser then sends the cookie with every request.

**Rules for every request.** Every `POST`, `PUT`, `PATCH` and `DELETE` (login included) must carry the header `X-Requested-With: venzini`, or the API answers `403` (ERR-AUTH-06); this blocks requests forged by other websites. Swagger adds this header for you. A JSON body may be at most 256 KB; a larger one gets `413` (ERR-VAL-02). Each user may send 120 requests per minute (120 per address before logging in); the next one gets `429`. Each endpoint is open only to the roles of the permission matrix; any other role gets `403` (ERR-AUTH-04).

**Managing users (admin only).** Logged in as `nadia.a`, `GET /api/v1/users` lists the accounts (`page` and `page_size`, 50 by default, 200 at most), `POST /api/v1/users` creates one and `PATCH /api/v1/users/{id}` changes its name, role, status or password. Accounts are never deleted, only deactivated. An admin cannot deactivate their own account, and the last active admin cannot be deactivated or given another role (`400`, ERR-VAL-07). Deactivating an account, changing its role or resetting its password logs that person out at once.

**Delivery plans (manager only).** `POST /api/v1/plans` with `{"delivery_day": "2026-11-03"}` calculates the plan of a day: routes, quantities, times, costs, a reason for every stop, and a reason for every station left out. The day must be one of the 7 forecast days and its resources must be saved. `GET /api/v1/plans?day=2026-11-03` reads the current plan of a day and `GET /api/v1/plans/{id}` any stored plan.

**Editing and deciding (manager only).** `POST /api/v1/plans/{id}/edits` reorders a route, moves a station to another tanker, changes a quantity or resets the route edits; `GET /api/v1/plans/{id}/limits` gives the largest quantity a stop can get, and why. `POST /api/v1/plans/{id}/stops/{stopId}/decision` approves or rejects one delivery, and `POST /api/v1/plans/{id}/decision` all the pending ones. Each of these requests carries the version of the plan on screen; if somebody changed the plan in between, the answer is `409` (ERR-API-03) and nothing is saved. After the last decision the day is closed and its resources are locked.

**Decision history (every role, read-only).** `GET /api/v1/decisions` lists the decisions, newest first, with filters (`from`, `to`, `type`, `station`, `user`) and a search (`q`); `GET /api/v1/decisions/{id}` shows one in full. An entry can never be changed or deleted, by the API or in the database.

### Commands

| Command                               | What it does                                                                                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm db:up` / `pnpm db:down`         | Starts / stops the database alone in Docker, on `localhost:5433`. The data is kept.                                                                                   |
| `pnpm db:migrate`                     | Applies new database migrations to the dev database.                                                                                                                  |
| `pnpm seed`                           | Fills an **empty** database with the sample data (3 years of history, the demo day). Refuses a filled database.                                                       |
| `pnpm db:reset`                       | Deletes the local dev database, rebuilds it from the migrations and seeds it. Refuses any other database.                                                             |
| `pnpm create-admin`                   | Creates the first administrator in a database without the demo data ([installation guide](docs/installation-guide.md#without-the-demo-data-the-first-administrator)). |
| `pnpm dev:api`                        | Runs the API on your computer with automatic reload, on port 3000. Needs `pnpm db:up` first.                                                                          |
| `pnpm dev:api:pretty`                 | The same, with easy-to-read logs.                                                                                                                                     |
| `pnpm stack:up:dev`                   | Builds and starts everything in Docker in development mode (also ports 3000 and 5433, on this computer only).                                                         |
| `pnpm stack:up`                       | The same in production mode: only ports 8080 and 8443 (the pages), and Swagger is off.                                                                                |
| `pnpm stack:health`                   | Asks the running API container for its health check (useful in production mode).                                                                                      |
| `pnpm stack:logs` / `pnpm stack:down` | Follows the logs of the pages and the API (`Ctrl + C` to stop following) / stops everything. The data is kept.                                                        |
| `pnpm test`                           | Unit tests of every package, including the API. No Docker needed.                                                                                                     |
| `pnpm test:api`                       | API tests against a real database. Needs `pnpm db:up`; uses the separate `venzini_test` database, never your data.                                                    |
| `pnpm e2e:stack`                      | Builds the Docker images and tests a separate, temporary Venzini through nginx (ports 18080 and 18443).                                                               |
| `pnpm test:cov`                       | The tests of every package with their coverage; for the API open `apps/api/coverage/index.html` in a browser.                                                         |
| `pnpm check:same`                     | Proves that the same data still gives exactly the same plans and forecasts.                                                                                           |
| `pnpm knip` / `pnpm dup`              | Look for code that nobody uses / for copied code.                                                                                                                     |
| `pnpm check:imports`                  | Refuses circular imports, and an API module that uses the inside of another one.                                                                                      |

**Quality gates (P2-T8).** `pnpm test:cov` fails below 80% of statements or 70% of branches in the API, or below 80% of lines in its `engine` folders (SDD 8.1, NFR-28), and below 70% of lines in the web app ([quality report](docs/quality-report.md)). `pnpm lint` refuses any function with a cyclomatic complexity above 10, without exception. In CI, the API job also applies all migrations to an empty database, checks that `schema.prisma` matches them (`pnpm --filter @venzini/api db:drift`), seeds it, checks the row counts (`db:check-seed`) and proves that a second seed changes nothing.

`pnpm dev:api` and `pnpm stack:up:dev` both use port 3000: run only one at a time.

**Scenarios.** `pnpm db:reset --scenario SC-02` (or `pnpm seed --scenario SC-02` on an empty database) loads a test scenario instead of the normal day: SC-02 tanker shortage, SC-03a/b/c missing drivers / tankers / stock, SC-04 tight windows and long distances, SC-05 edits, SC-06 data gaps, SC-07 risk boundaries, SC-08 fairness (SRS 16.1). The rules of the sample history are in [docs/sample-data-rules.md](docs/sample-data-rules.md).

**Docker start.** The one-shot `migrate` container applies the migrations, then seeds the database only if it is empty **and** `.env` says `SEED_ON_START=true` (scenario `SEED_SCENARIO`). **Never set it in a real deployment:** the seed loads demo accounts that all share the demo password.

### Addresses (with `pnpm dev:api` or `pnpm stack:up:dev`)

- Health check: **http://localhost:3000/api/v1/health** (answers `{"status":"ok","database":"up"}`)
- API documentation (Swagger): **http://localhost:3000/api/docs** (development mode only)

## 8. Folder structure

```
venzini/
├─ apps/
│  ├─ api/                 # the version 1 server (NestJS, Prisma, tests in test/), Dockerfile
│  └─ web/                 # the React web app (all screens)
│     ├─ public/           # static files: logo, favicon, mock service worker
│     ├─ scripts/          # size.mjs: the page size budget check
│     └─ src/
│        ├─ app/           # app shell, router, route guards
│        ├─ pages/         # one folder per screen
│        ├─ features/      # parts shared by screens (maps, route list, forecast chart, history, developer toolbar…)
│        ├─ components/ui/ # base UI components (buttons, dialogs, fields, station picker…)
│        ├─ api/           # API client and data hooks (TanStack Query)
│        ├─ stores/        # small view-state stores (Zustand)
│        ├─ mocks/         # the mock API of the demo (MSW handlers, scenarios, forced errors)
│        └─ lib/           # helpers: formats, Tunis time
├─ packages/
│  ├─ contracts/           # shapes of every API request and response (Zod schemas), error messages, roles
│  ├─ sample-data/         # generator of the fake sample data (seed 42) and the generated fixtures
│  └─ config/              # shared ESLint, Prettier and TypeScript settings
├─ docker/db/init/         # database setup scripts run on the first start (roles, test database)
├─ docker/web/             # nginx settings and the script that makes the local HTTPS certificate
├─ e2e/                    # browser tests (Playwright): tests/ of the demo, real/ on the real API, stack/ on the Docker containers, the AC-21 checklist
├─ perf/                   # speed tests (k6); docker-compose.perf.yml holds their containers to fixed limits
├─ .zap/                   # the ZAP security scans
├─ ml/                     # the trained forecast model (Python): public data, training, results, model card
├─ scripts/demo-video/     # the automated demo video pipeline (pnpm demo:video)
├─ scripts/release/        # builds, checks and publishes the Docker images of a release (release.yml)
├─ scripts/                # check-imports.mjs (pnpm check:imports) and measure-code.mjs (size of the code)
├─ docs/                   # project documents, backlog, AI usage log, prompt log
├─ .github/workflows/      # continuous integration (GitHub Actions)
├─ CLAUDE.md, AGENTS.md    # working rules for the AI coding assistants
├─ docker-compose.yml      # the whole Venzini in Docker (docker-compose.dev.yml adds the dev profile,
│                          #   docker-compose.release.yml takes the published images instead of building them)
├─ .env.example            # the settings to copy into your own .env
├─ .gitignore              # keeps out of Git: node_modules, builds, test reports, .env, private-data/, *.dump, demo-output/
├─ package.json            # root commands (pnpm dev, lint, test, build, e2e, demo:video…)
├─ pnpm-workspace.yaml     # the packages of the monorepo
└─ README.md
```

The sample data files are in `packages/sample-data/fixtures/` and are saved in Git. They are never edited by hand: if the generator changes, rebuild them with `pnpm --filter @venzini/sample-data generate` (a test fails when they are out of date).

## 9. Documents

The project documents are in [docs/](docs/). [docs/README.md](docs/README.md) is an index of all of them. It also lists where each diagram is: UML use case, activity, class, sequence and state diagrams, ERDs and more.

- `Venzini 0 - Project Proposal FV.pdf`: the project idea, goals and scope.
- `Venzini 1 - Requirement Elicitation FV.pdf`: stakeholders, user needs, user stories and use cases.
- `Venzini 2 - SRS FV.pdf`: the Software Requirements Specification (what the system must do).
- `Venzini 3 - SDD FV.pdf`: the Software Design Document (how it is built). Chapter 7 describes this MVP.
- [Venzini 4 - Backend Report FV.pdf](docs/Venzini%204%20-%20Backend%20Report%20FV.pdf): the final report: architecture, database, forecast, routes, approvals, security, tests, CI/CD and how AI was used.
- [Venzini 5 - User Guide Methodology and AI Ethics FV.pdf](docs/Venzini%205%20-%20User%20Guide%20Methodology%20and%20AI%20Ethics%20FV.pdf): the way of working (Kanban), the guide for each role, and the reflection on AI and ethics.
- [Venzini - Final Presentation.pptx](docs/Venzini%20-%20Final%20Presentation.pptx): the slides of the final presentation, with their videos and the speaker notes. Download it to open it in PowerPoint.
- [Venzini - Academic Honesty Statement.pdf](docs/Venzini%20-%20Academic%20Honesty%20Statement.pdf): the signed statement about the work and the use of AI.
- [docs/uml/](docs/uml/): six UML diagrams, with their PlantUML sources.
- [release-notes-1.0.0.md](docs/release-notes-1.0.0.md): what version 1.0.0 is, in one page.
- [installation-guide.md](docs/installation-guide.md), [known-limits.md](docs/known-limits.md) and [sdd-deviations.md](docs/sdd-deviations.md): how to install it, what version 1 does not do, and where it differs from the design.
- [quality-report.md](docs/quality-report.md), [performance-report.md](docs/performance-report.md) and [security-report.md](docs/security-report.md): the measured results.
- [usability/](docs/usability/): the sentences that were read (TC-USE-02).
- [backlog.md](docs/backlog.md): the product backlog (user stories and requirements) and what is still open after version 1.0.0.
- [ai-usage-log.md](docs/ai-usage-log.md) and [prompt_log.md](docs/prompt_log.md): how AI was used, and every prompt of the build.

Where the SRS and the SDD differ, this project follows the SDD.
