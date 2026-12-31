# Installation guide

Venzini on your own computer: Windows, macOS or Linux. The short version is in the [README](../README.md).

| You want | You need | Go to |
| --- | --- | --- |
| Venzini at once, nothing to build | Docker Desktop | [D](#d-venzini-from-the-published-images) |
| Venzini, built on your computer in one command | Git, Docker Desktop | [A](#a-venzini-in-docker) |
| To change its code | Git, Docker Desktop, Node.js 26, pnpm 12 | [B](#b-venzini-for-development) |
| Only the demo, nothing saved | Git, Node.js 26, pnpm 12 | [C](#c-the-demo) |

On Windows, type the commands in **PowerShell**, not in Command Prompt: `cp` does not exist there. In parts A, B and D, Docker Desktop must be **running**, with 4 processors and 4 GB of memory free for Venzini. The first build downloads about 1 GB.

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

Nothing else must be changed. `FORECAST_ENGINE=auto` lets Venzini choose, for each station and fuel, between its formula and the trained model; `formula` uses the formula alone.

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

### Without the demo data: the first administrator

For a real installation, write `SEED_ON_START=false` in `.env` **before the first start**. The database is then empty and nobody can log in. Make the first administrator:

```bash
docker compose exec api node dist/admin/first-admin.js
```

It asks for the full name, the login and the password, twice. Nothing appears while you type the password: that is normal. Then log in, and add the other people on the **Users** page.

- The rules are those of the Users page: a login of 3 to 40 characters, a password of 10 to 200.
- It works only while there is **no active administrator**. After that it refuses and changes nothing.
- For a script, give the name and the login, and the password as the only line of a file. Make the file with a text editor, outside the project folder: `echo` would leave the password in the history of the terminal. Delete it afterwards. This is for a Linux or macOS terminal, or Git Bash; in PowerShell, use the questions.

```bash
docker compose exec -T api node dist/admin/first-admin.js --name "Full Name" --login your.login < password.txt
```

The password is never part of the command: other programs on the computer could read it there.

## B. Venzini for development

Get the project and make `.env` as in part A (without starting it). Then, once:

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

To start without the demo data, run `pnpm db:migrate` instead of `pnpm db:reset` on a new database, then `pnpm create-admin`: it asks the same questions as in part A.

## C. The demo

```bash
git clone https://github.com/midozouari/venzini.git
cd venzini
npm install -g pnpm@12
pnpm install
pnpm dev:demo
```

Open **http://localhost:5173** and log in as `sara.m` with the password `venzini-demo`. A reload starts from the beginning.

## D. Venzini from the published images

The images of version 1.0.0 are ready on GitHub (`ghcr.io/midozouari`), so nothing is built: no Node.js, no pnpm. Everyone can download them, without an account: [`venzini-web`](https://github.com/midozouari/venzini/pkgs/container/venzini-web), [`venzini-api`](https://github.com/midozouari/venzini/pkgs/container/venzini-api), [`venzini-api-migrate`](https://github.com/midozouari/venzini/pkgs/container/venzini-api-migrate), [`venzini-cert`](https://github.com/midozouari/venzini/pkgs/container/venzini-cert). They are the same images that passed the tests of the containers. They are made for Intel and AMD processors; on a computer with another one (an Apple M1 or later, for example), use part A.

**1. Get the files.** With Git:

```bash
git clone --branch v1.0.0 --depth 1 https://github.com/midozouari/venzini.git
cd venzini
```

Without Git: download [the ZIP of version 1.0.0](https://github.com/midozouari/venzini/archive/refs/tags/v1.0.0.zip), open it, and open a terminal in its folder. Only `docker-compose.yml`, `docker-compose.release.yml`, `.env.example` and the folder `docker/db/init` are used. Keep them together: without `docker/db/init`, the database starts without its users.

**2. Make `.env`** from `.env.example`, exactly as in part A.

**3. Start it.** The first time downloads about 430 MB:

```bash
docker compose -f docker-compose.yml -f docker-compose.release.yml up -d --wait web
```

Open **http://localhost:8080** and log in as in part A.

| To | Command |
| --- | --- |
| Stop, and keep the data | `docker compose down` |
| Start again | The command of step 3 |
| **Delete everything, the data included** | `docker compose down --volumes` |

Both files must be named to start it: with `docker compose up` alone, Docker builds the images as in part A. The first administrator of a database without the demo data is made as [above](#without-the-demo-data-the-first-administrator).

## When something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| `Cannot connect to the Docker daemon` | Docker Desktop is not running | Start it and wait until it says "running" |
| `running scripts is disabled on this system` | PowerShell refuses `npm` and `pnpm` on a new Windows | Once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then try again |
| `port is already allocated`, with 8080 or 8443 | Another program uses that port | Write other numbers in `WEB_PORT` and `WEB_HTTPS_PORT` in `.env` |
| `port is already allocated`, with 5433 | The database of another copy of Venzini is running. For development this port cannot be changed | Stop the other copy: `docker compose down` in its folder. Its data is kept |
| `required variable ... is missing a value` | `.env` is missing, or a line was deleted | Make it again from `.env.example` |
| The API does not start and speaks of `JWT_SECRET` | It is still the example, or too short | See the table above |
| The API does not start and speaks of `The forecast model file` | The file of the trained model is missing or was changed | Get the file again: `git checkout -- apps/api/src/forecast/model`, then build again. Or write `FORECAST_ENGINE=formula` in `.env`: Venzini then works without the model |
| `password authentication failed` | The passwords changed after the first start: the database keeps the first ones | Put the old ones back, or delete everything (above) and start again |
| The login of `sara.m` is refused | Another `DEMO_PASSWORD` was used at the first start | The same |
| `No administrator was created` | The line says why: an administrator exists already, or a rule of the login or the password | Log in with that administrator, or start the command again |
| "Venzini could not be reached" | The API is not running | Look at terminal 1, or at `docker compose logs api` |

Two copies of Venzini on the same computer need two names: write `COMPOSE_PROJECT_NAME=venzini2` and other ports in the `.env` of the second. Without it, both use the **same database**. The Docker images have the same names in both copies, so build again (`--build`) when you change from one to the other; no data is lost. For development, only one copy at a time: `pnpm db:reset` accepts only the database on port 5433.
