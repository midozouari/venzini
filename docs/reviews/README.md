# Phase reviews

Written by the review team in `.claude/agents/` and run with the `/phase-review <N>` command
(`.claude/commands/phase-review.md`). One folder per phase: `docs/reviews/phase-N/`.

| Agent            | Job                                                  | Output                               |
| ---------------- | ---------------------------------------------------- | ------------------------------------ |
| **firewall**     | Security                                             | `phase-N/security.md`                |
| **nitpick**      | Testing and quality assurance (`docs/stqa-plan.md`)  | `phase-N/stqa.md`                    |
| **tidy**         | Code quality                                         | `phase-N/code-quality.md`            |
| **captain-drop** | Phase review: merges, ranks, one verdict             | `phase-N/phase-review.md`            |
| **scribble**     | Report notes                                         | appends to `docs/report-notes.md`    |
| **doodle**, **jingle**, **blocky** | Report drafts (end of the milestone) | `docs/report/part-<slug>.md`         |

`docs/reviews/metrics.md` keeps one line per agent per phase, to follow the numbers across phases.

## Rules for every agent

1. **Read-only.** Never edit code, tests, config, migrations or another agent's file. Write only your own
   output file. A problem is reported, never fixed: fixing is a separate task the user approves. The
   guard hook `.claude/hooks/agent-guard.mjs` enforces this.
2. **No invented findings.** Every finding cites a real file and line that you read, with the evidence.
   If something is fine, say so in "Checked and found fine".
3. **Navigation.** When `graphify-out/graph.json` exists, run `graphify query "<question>"` before your
   first grep or source read; use `graphify path` / `explain` / `section` for focused questions, and read
   raw files only for lines the graph or an earlier read located. The graph is for navigation only:
   requirement IDs, business rules and numbers are checked against the SDD / SRS and `docs/`, never taken
   from the graph. Where the SDD and the SRS differ, the SDD wins.
4. **Scope.** Review the phase's changes: `git diff <base>...<head>` (base = `git merge-base main <branch>`),
   plus the code they touch when needed to judge them.

## Review file format

```markdown
# <Title> – Phase N

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| <name> | N | DD Mon YYYY | <short SHA> |

| Metric | Value |
| ------ | ----- |
| <exactly 2 or 3 metrics> | … |

## Findings

### <ID> – <short title>

- **Severity:** High | Medium | Low
- **Where:** `path/to/file.ts:LINE`
- **Evidence:** what the code does (quote the line).
- **Why it matters:** the risk or rule (OWASP, SDD/SRS ID, CLAUDE.md rule).
- **Suggested fix:** what to change (not applied).

## Checked and found fine

- <area>: <what was checked, why it is fine>
```

- IDs: `SEC-PN-01` (firewall), `QA-PN-01` (nitpick), `CQ-PN-01` (tidy), numbered in order, two digits.
- Severities: **High / Medium / Low**. captain-drop maps them to **blocker / should fix / nice to have**.
- "No findings" is a valid result: then the Findings section says "None." and the fine list is the review.
