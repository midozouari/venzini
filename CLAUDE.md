# CLAUDE.md: working rules for Venzini

Venzini is a fuel demand forecasting and delivery planning web platform. The MVP is built; the **v1 is built phase by phase, each on its own branch (Phases 1 to 9 and the Ponytail pass ✅ merged; next, the release 1.0.0)**.

## Source documents (read before each step)

- `docs/Venzini 3 - SDD FV.pdf`: the design. For the MVP, the key parts are ch. 7 (MVP: mock layer, fixtures, screens and flows), 5.6 (API contracts the mocks must follow), 5.12 (UI design view, design system), 6.1.1 (RBAC matrix), 8.4 (AC-21) and Appendix B (repo structure).
- `docs/Venzini 2 - SRS FV.pdf`: the requirements (UI-01–UI-08, FR, BR, AC-21; UC-01–UC-11 are cited there).
- `docs/Venzini 1 - Requirement Elicitation FV.pdf`: defines UC-01–UC-11.
- **Precedence: the SDD wins** over the SRS, as the SDD itself states ("Where this SDD and the SRS differ, this SDD applies"). Always tell the user when they differ.
- Never invent features that are in neither document. If something is unclear, **ask first**.

## Scope: MVP and v1 backend built (SDD ch. 7, AC-21, D-26)

- One frontend, two builds (P8-T2): `pnpm dev` / `pnpm build` = **the real API** (`VITE_USE_MOCKS=false`, the default, nothing of the mock inside); `pnpm dev:demo` / `pnpm build:demo` = **the demo**, answered by **Mock Service Worker** with fake fixtures, where nothing is saved and a reload resets the state. `pnpm e2e` tests the demo, `pnpm e2e:real` the real API (each test has its own database and API; the three browsers in CI, where the demo runs in Chrome only), `pnpm lighthouse` four pages with Lighthouse, `pnpm e2e:stack` the Docker containers (its own temporary stack).
- `pnpm stack:up` starts everything in Docker: http://localhost:8080 and https://localhost:8443. nginx applies a strict page policy (`docker/web/nginx.conf`): no inline script, no `eval`, no `style="…"` in an HTML string (set `element.style` instead).
- **v1 backend** in `apps/api`, built phase by phase (Phases 1 to 9 ✅ merged).
- The mock handlers do no real calculations: they return scripted outcomes (SDD 7.1, 7.2).
- Never implement (SRS §20): price setting or equipment control; driver accounts or screens; automatic approval or dispatch; LLMs, chatbots, agents or free-text generation; editing or deleting decision-log entries; manager editing of tankers, drivers or stock; loading at another warehouse; split deliveries; mobile, live tracking or real integrations; FR-10; plan handover to drivers.

## Data

- **Fake sample data only. Never real data.** Fixtures come from `packages/sample-data` (deterministic, seed 42).
  - **One exception, for Phase 9:** public real data is allowed only in `ml/` and `private-data/`. The app, its fixtures and its database keep the sample data. `private-data/` never goes to git, and no row of Favorita (Ecuador) ever leaves it.

## Logo and favicon (strict)

- **Logo:** the only logo is `apps/web/public/logo.png` (navy artwork on a transparent background). Use that exact file wherever the logo appears (login page, navigation panel). Alt text: `Venzini`.
  - Never draw, generate, recreate, trace, recolor, crop or replace it, and never make an SVG or text version. Only **resized copies of the same file**, keeping the aspect ratio, are allowed.
  - Because it is navy on transparent, always place it on a light surface (panel `#FFFDF9`), never directly on navy.
- **Favicon:** the user's own square mark `apps/web/public/favicon.png` (the "VE" mark, 1:1). Use it exactly as it is.
  - Only **resized copies** are allowed (`favicon-16.png`, `favicon-32.png`, `apple-touch-icon.png` 180 px, …). Never redraw, recolor, crop, pad or change its background (it is transparent).
  - The favicon is never made from `logo.png`.

## Design system (SDD 5.12.4, Figure 42, with the user's approved visual direction)

- **Tokens only:** use the CSS variables in `apps/web/src/index.css`, mapped in `apps/web/tailwind.config.ts`. Components never use raw hex values. When merging classes, `cn()` knows the custom text sizes (`text-title`, `text-section`, `text-body`, `text-caption`, `text-kpi`).
- **Canvas (whole app, login included):** the fixed navy gradient `--vz-canvas` on the `body`. It fills the window and never scrolls with the content. Screens never paint their own page background; they place panels on this canvas.
  - The exact value is radial gradients `rgba(30,70,160,…)` / `rgba(11,46,107,…)` at the top centre and both bottom corners, over `#021C45`; see `index.css`.
  - **Text placed directly on the canvas is cream `#F7F3EC`** (`text-on-navy`), at least 8.7:1 even at the brightest glow. Navy text never sits on the canvas.
- **Panels, cards and dialogs** are warm off-white `#FFFDF9` with borders `#E7E0D4`; `#F7F3EC` (`cream`) is used for quiet surfaces inside panels. Form-field borders are `#8C8270` (WCAG 1.4.11).
- **Text inside panels:** navy `#021C45` for text, headings, primary buttons and focus (the only brand color); warm grey `#6B6358` for secondary text.
- **Risk colors** `#C62828` (high), `#E07B00` (medium) and `#2E7D32` (low) are **used only for risk**, always with an icon and a word. Medium-risk label text uses `#8A4B00` for contrast. Never on buttons or routes (BR-09, BR-10).
- **Route lines:** the 8 route tokens only.
- **Feeling:** calm, premium, never overwhelming:
  - essentials first, details on demand (expand, drawers, tooltips);
  - generous spacing; one main action per screen;
  - few large numbers rather than dense tables.
- **Layout and layers:**
  1. the navy canvas;
  2. solid floating panels (16 px radius, thin border, soft shadow, slightly stronger on navy, **no blur**) with **20 px gaps** between panels and from the window edges (`--vz-gap`): the 240 px navigation panel on the left, the 64 px top bar on top, then each screen's own panels in the remaining area (`ContentArea`, or the screen's own grid using `--vz-safe-left`, `--vz-safe-top`, `--vz-gap`);
  3. dialogs and edit panels (20 px radius, strongest shadow). **Only** behind them is the app blurred (6 px) and dimmed with navy.
- **Maps sit inside their own rounded card**, never full-screen. Nothing overlaps a map except its own legend and controls inside the card. Details that would push the layout (such as the stock list) open in a dialog. The map tiles and their warm filter stay as they are.
- **Motion:** 150–300 ms, ease-out; fade, slide, gentle scale; never bouncy or slow; respect `prefers-reduced-motion`.
- **Interactive states on everything clickable:**
  - hover: tone shift, 1 px lift, bigger shadow;
  - press: scale 98%;
  - keyboard: 2 px focus ring.
- **Buttons:** primary = solid navy (Approve); secondary = off-white with a thin border and an icon (Reject = ✕). Destructive actions ("Reject all"…) always open a confirmation dialog.
- **Login:** the same navy canvas, with the logo on a floating off-white card.
- **Formats and layout:** Inter, tabular digits. Litres "34,000 L", 24 h times, dates "05 Nov 2026", money "$412.35". Minimum width 1366 px. A keyboard path for every action.
- **Unserved stations:** always show their reason in full (FR-38), using TPL-UNS-01 wording, never hidden behind a click.
- **Mock worker reconnection:** browsers stop an idle service worker; the restarted worker forgets the page and lets `/api/v1` requests through to the web server. The API client treats any answer without `X-Correlation-Id` as "not from the API": in the demo it reconnects the mock worker once and retries (`setApiRecovery` in `main.tsx`). Such failures show the client message "Venzini could not be reached. Please try again.", never the plan-edit wording of ERR-SYS-01.
- **Test hook:** e2e tests set map tiles through `window.__VENZINI_TEST__.tileUrl`, because the MSW worker fetches every request itself and Playwright cannot stub it.

## Stack and structure (MVP subset of SDD Appendix B)

- A pnpm monorepo (pnpm 12, Node ≥ 26, TypeScript 6.0, ESLint 9):
  - `apps/web`: React 19, Vite, Tailwind v4, shadcn/ui, TanStack Query (server data), Zustand (view state), React Router, MSW. Handlers live in `src/mocks/handlers/`.
  - `apps/api`: the v1 server: NestJS, Prisma, PostgreSQL. Its tests are in `test/` and next to the code.
  - `packages/contracts`: Zod schemas for every endpoint. Handlers parse requests and return responses with these schemas.
  - `packages/sample-data`: the generator.
  - `packages/config`: ESLint, Prettier, tsconfig.
  - `e2e`: Playwright, with Chrome, Firefox and Edge at 1366×768.
  - `ml`: the trained forecast model (Python 3.12): public data, training, results. Not in the product.
  - `docker` (nginx, database start), `perf` (k6 speed tests), `scripts` (checks, demo video).
  - `docs`.
- The browser never computes a business value. `dangerouslySetInnerHTML` is banned (lint rule).
- Always give `.sort()` a compare function (for text: `.sort((a, b) => a.localeCompare(b))`); SonarCloud refuses a bare `.sort()` (rule S2871).
- Demo accounts (fake): `sara.m` (manager), `karim.b` (dispatcher), `nadia.a` (admin). Password in the demo: `venzini-demo`. The seeded database has the same accounts, with the `DEMO_PASSWORD` of `.env`.

## Way of working

1. **One step at a time.** Before each step, show a short plan and **wait for the user's OK**.
2. After each step, run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm e2e`, then fix failures. Give a short summary: what was built, which SDD/SRS IDs it covers, and how to try it.
3. **Git:**
   - **One branch per phase:** `phase-N-name` (for example `phase-1-foundation`), created from an up-to-date `main`.
   - **Every task** is committed with a conventional message (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `ci:`) and pushed to the phase branch.
   - **CI runs on the phase's pull request** into `main` (a draft until the phase is done).
   - **The pull request is merged into `main` only when the phase is done and CI (Web and API) is green**, with a regular merge commit so every task commit stays in `main`'s history. Then the remote branch is deleted.
   - **Never push directly to `main`** (the ruleset "Protect main" also blocks it).
   - **Never force-push.**
   - **Never commit secrets.**
   - **Test passwords and secrets are obviously fake plain words** (for example `new-account-password`, `test-demo-password`), never random-looking strings like `Xy7-Passw0rd-123`, so they never trip the secret scan (gitleaks).
   - **`.gitleaksignore` holds exact fingerprints only** (`commit:file:rule:line`), each with a comment saying why; never a whole file, folder or rule.
   - **Commit messages never contain a `Co-Authored-By` line or any Claude/AI attribution.**
4. The user is not experienced with these tools: explain any command they need to run themselves in simple words.
5. **Prompt log (until the end of the project):** after every new prompt from the user, add the next entry to `docs/prompt_log.md` and commit it together with the work of that step. Use exactly this template, number entries in order ("Entry N – <short title>"), and separate entries with 2 empty lines:

   ```text
   Entry N – <short title>

   * Prompt (exact):
   * What Claude Code gave back (1–2 lines):
   * What I accepted / rejected / changed:
   * How I verified it (tests, manual trace, diff):
   ```

   - The prompt is copied word for word (from the session transcript under `~/.claude/projects/`), never from memory.
   - "Accepted / rejected / changed" records what the user actually answered after the reply (options picked, corrections asked for); fill it in when the next prompt arrives.

6. **Save context.** Read only what the step needs.
   - Never open a large file in full (docs/prompt_log.md, docs/backlog.md, docs/sdd-deviations.md, the SDD and SRS, anything in packages/sample-data/fixtures): find the lines with grep, then read only those lines.
   - Add a prompt log entry at the end of the file without reading the rest.
   - Don't read again a file you already know and that has not changed.
   - Keep command output short: failures and the final summary only.

## Sample data decisions (approved by the user)

- Stations are ST001–ST020. The SDD's ST032 is **ST012 "Westside Terminal"**. Any SDD example with ST021 must map to an existing station; tell the user which.
- Risk mix on 03 Nov 2026: 3 high, 5 medium, 11 low, plus 1 station with data unavailable (ST017).
- Distances follow ALG-09 (Floyd–Warshall, 50 km/h ≤ 12 km, 70 km/h above), as SDD 5.11.3 states. Forecast version of the demo fixtures: `fc-sim-1.1.0`. The API uses `fc-auto-1.0.0`, which chooses `fc-stat-1.0.0` (the formula) or `fc-ml-1.0.0` (the trained model).
- Demo clock: 02 Nov 2026 08:00 Tunis time (it runs on from there); delivery day 03 Nov 2026; 01 Nov is a decided past day.
- Fixtures are generated (`pnpm --filter @venzini/sample-data generate`) and committed; a test fails when they are out of date. Never edit them by hand.

## Steps

- Step 0: move files, scaffold, configs, CI, README, CLAUDE.md. ✅
- Step 1: contracts, sample-data generator and fixtures, MSW handlers with role checks and in-memory session state (SDD 7.1, 7.2). ✅
- Step 2: screens of SDD 7.3: (a) app shell, login, network ✅; (b) forecast and totals, resources and trips ✅; (c) planner and approvals with the scripted edit outcomes ✅; (d) history and administration ✅.
- Step 3: hidden developer toolbar (scenarios, forced errors, and quick scenario buttons for the 5 demo flows of the README "Demo script" plus a reset), the Playwright MVP suite (every screen and flow per role, AC-21), the final README ✅.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:

- The Graphify graph is for navigation only. Requirement IDs, business rules and numbers must always be checked against the SRS/SDD and docs/, never taken from the graph.
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- After every task commit, run `graphify update .` to refresh the code graph.
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
