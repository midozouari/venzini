# Installation guide

Venzini on your own computer: Windows, macOS or Linux. The short version is in the [README](../README.md).

| You want | You need | Go to |
| --- | --- | --- |
| Venzini, with a database, in one command | Git, Docker Desktop | [A](#a-venzini-in-docker) |
| To change its code | Git, Docker Desktop, Node.js 26, pnpm 12 | [B](#b-venzini-for-development) |
| Only the demo, nothing saved | Git, Node.js 26, pnpm 12 | [C](#c-the-demo) |

Docker Desktop must be **running**, with 4 processors and 4 GB of memory free for Venzini. The first build downloads about 1 GB.

## A. Venzini in Docker

```bash
git clone https://github.com/midozouari/venzini.git
cd venzini
cp .env.example .env
```

Open `.env` in a text editor and replace **every** `change-me` value:

| Setting | What to write |
| --- | --- |
| `POSTGRES_PASSWORD`, `APP_DB_PASSWORD` | Two passwords of your own, **letters and digits only**: they are also part of web-style addresses, where `@`, `/`, `:` or `#` break them |
| `DATABASE_URL`, `TEST_DATABASE_URL` | The same `APP_DB_PASSWORD` in the place of `change-me-app-password` |
| `MIGRATE_DATABASE_URL`, `TEST_MIGRATE_DATABASE_URL` | The same `POSTGRES_PASSWORD` in the place of `change-me-owner-password` |
| `DEMO_PASSWORD` | The password of all demo accounts, at least 10 characters |
| `JWT_SECRET` | At least 32 random characters. Without Node.js, this prints some: `docker run --rm node:26-alpine node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |

Then start it. The first time takes a few minutes:

```bash
docker compose up -d --build --wait web
```

Open **http://localhost:8080** and log in as `sara.m` with your `DEMO_PASSWORD`. `https://localhost:8443` is the same over HTTPS: the browser warns once, because the certificate was made on your computer.

| To | Command |
| --- | --- |
| Stop, and keep the data | `docker compose down` |
| Start again | `docker compose up -d --wait web` |
| Get a new version | `git pull`, then `docker compose up -d --build --wait web` |
| See what it says | `docker compose logs -f web api` |
| **Delete everything, the data included** | `docker compose down --volumes` |

## B. Venzini for development

Make `.env` as in part A. Then, once:

```bash
npm install -g pnpm@12
pnpm install
pnpm db:up      # starts the database
pnpm db:reset   # makes the tables and fills them. It deletes what was in the development database
```

And each time, in two terminals:

```bash
pnpm dev:api    # terminal 1: wait for "Nest application successfully started"
pnpm dev        # terminal 2, then open http://localhost:5173
```

## C. The demo

```bash
npm install -g pnpm@12
pnpm install
pnpm dev:demo
```

Open **http://localhost:5173** and log in as `sara.m` with the password `venzini-demo`. A reload starts from the beginning.

## When something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| `Cannot connect to the Docker daemon` | Docker Desktop is not running | Start it and wait until it says "running" |
| `port is already allocated` | Another program uses 8080 or 8443 | Write other numbers in `WEB_PORT` and `WEB_HTTPS_PORT` in `.env` |
| `required variable ... is missing a value` | `.env` is missing, or a line was deleted | Make it again from `.env.example` |
| The API does not start and speaks of `JWT_SECRET` | It is still the example, or too short | See the table above |
| `password authentication failed` | The passwords changed after the first start: the database keeps the first ones | Put the old ones back, or delete everything (above) and start again |
| The login of `sara.m` is refused | Another `DEMO_PASSWORD` was used at the first start | The same |
| "Venzini could not be reached" | The API is not running | Look at terminal 1, or at `docker compose logs api` |

Two copies of Venzini on the same computer need two names: write `COMPOSE_PROJECT_NAME=venzini2` and other ports in the `.env` of the second. Without it, both use the **same database**. The Docker images have the same names in both copies, so build again (`--build`) when you change from one to the other; no data is lost. For development, only one copy at a time: `pnpm db:reset` accepts only the database on port 5433.
