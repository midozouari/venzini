---
description: Run the review team on one phase (firewall, nitpick and tidy in parallel, then captain-drop, then scribble) and record the metrics. Usage - /phase-review <N>
argument-hint: <phase number> | <name> <base SHA>
---

Run the Venzini review team on **Phase $ARGUMENTS**. The agents are in `.claude/agents/`, their rules and
file format in `docs/reviews/README.md`. Do not fix any finding: this command only reviews.

## Base given by hand (commits already on `main`)

`/phase-review <name> <base SHA>`, for example `/phase-review release 251fd0c`, reviews commits that are
already merged. Only these points change, in every step below:

- Base SHA: the one given (check it with `git merge-base --is-ancestor <base> origin/main`), never
  `git merge-base`. Head SHA: `git rev-parse origin/main`. Branch: `main`.
- Folder: `docs/reviews/<name>/` (`docs/reviews/release/`) instead of `docs/reviews/phase-N/`.
- Finding IDs: the letter R instead of PN (`SEC-R-01`, `QA-R-01`, `CQ-R-01`). Phase in the metrics: the
  name, "Release".

## 1. Resolve the phase

- N = `$ARGUMENTS` (a whole number; stop and ask if it is missing or not a number).
- Branch: the local or remote branch named `phase-N-*` (`git branch -a --list "*phase-N-*"`). If none
  exists and Phase N is already merged, stop and ask which commits to review.
- Run `git fetch origin` first; if it fails, stop and tell the user (a stale local `main` would add
  earlier phases to the review).
- Head SHA: `git rev-parse <branch>`; base SHA: `git merge-base origin/main <branch>`. Always
  `origin/main`, never the local `main`.
- Date: today, written "DD Mon YYYY".
- Check that the database for the API tests is reachable (`pnpm db:up` if needed), because nitpick runs
  `pnpm test:cov`.

## 2. Fan-out: three reviews in parallel

In **one message**, start three agents: `firewall`, `nitpick` and `tidy`. Give each the same inputs:
phase N, branch, base SHA, head SHA, date, the diff range `<base>...<head>`, and this rule: "When
graphify-out/graph.json exists, run graphify query before your first grep or source read; the graph is
for navigation only, IDs and rules are checked against the SDD/SRS." Wait for all three.

They write `docs/reviews/phase-N/security.md`, `stqa.md` and `code-quality.md`. If one fails, rerun it
once; if it fails again, go on and tell the user.

## 3. Fan-in

Start `captain-drop` with phase N, head SHA and date. It writes `docs/reviews/phase-N/phase-review.md`.

## 4. Report notes

Start `scribble` with phase N, branch, base SHA, head SHA and date. It has no write access: it returns
its section as text. **You** append that text, unchanged, to `docs/report-notes.md` (create the file
first with the title `# Report notes` and the line "Written by scribble, one short factual section per
phase, as the source for the report drafters." if it does not exist).

## 5. Metrics log (done by you, not by an agent)

Append one row per agent to `docs/reviews/metrics.md`, taken from the metrics table at the top of each
review file (copy the values, do not recompute them). Create the file first if it does not exist:

```markdown
# Review metrics by phase

Written by `/phase-review`: one row per agent per run.

| Phase | Agent | Date | Commit | Metrics |
| ----- | ----- | ---- | ------ | ------- |
```

Rows: `firewall`, `nitpick`, `tidy`, `captain-drop` (metrics as "name: value; name: value"), and
`scribble` with "notes: Phase N section appended; feeds: <topics it named>".

## 6. Report back

Tell the user, briefly: each agent's metrics, captain-drop's verdict with the blockers (if any), and the
paths of the files written. Do not fix anything and do not commit.
