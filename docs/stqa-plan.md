# STQA plan (software testing and quality assurance)

The test and quality plan of Venzini v1 (API, web app and trained forecast model), used by the review agent **nitpick**
(`.claude/agents/nitpick.md`) and by the phase reviews in `docs/reviews/`. Quality model: **ISO/IEC 25010**.

## Tools

| Tool                    | Use                                     | From              |
| ----------------------- | --------------------------------------- | ----------------- |
| Vitest + Supertest      | Unit and API tests                      | now               |
| Playwright              | System, use-case and acceptance tests   | now               |
| Istanbul                | Coverage                                | now (P2-T8)       |
| ESLint `complexity`     | Cyclomatic complexity ≤ 10 per function | now (P2-T8)       |
| jscpd                   | Duplication % (`pnpm dup`)              | now (P2-T9)       |
| SonarQube               | Static analysis                         | now (P3)          |
| Snyk                    | SAST and dependencies                   | now (P3)          |
| OWASP ZAP               | DAST: baseline scan / full scan         | now (P3, P8)      |
| k6                      | Load, stress, spike and soak tests      | now (P8)          |
| Lighthouse CI           | Front-end quality                       | now               |
| pytest                  | Tests of `ml/` (data, trained model)    | now (P9)          |

## Techniques

- **Black box:** equivalence partitioning, boundary value analysis (BVA), decision tables,
  state-transition tests, use-case tests.
- **White box:** statement and branch coverage.
- **Gray box:** database-aware API tests (real PostgreSQL, checks on the stored rows, roles and triggers).
- **Static:** the agent reviews in `docs/reviews/` are technical reviews / inspections.

## Gates

| Gate                         | Threshold                              |
| ---------------------------- | -------------------------------------- |
| Statements coverage          | ≥ 80%                                  |
| Branches coverage            | ≥ 70%                                  |
| Engine lines coverage        | ≥ 80% (`src/**/engine/**`, SDD 8.1)    |
| Web app lines (unit tests)   | ≥ 70% (SDD 8.1)                        |
| Cyclomatic complexity        | ≤ 10 per function                      |
| Duplication                  | < 3%                                   |
| Vulnerabilities              | 0 critical / high                      |
| Forecast accuracy (TC-AI-01) | MAPE ≤ 15%                             |
| Forecast bias (TC-AI-01)     | \|bias\| ≤ 5%                           |
| Forecast band (TC-AI-01)     | 80% band coverage ≥ 75%                |

## Metrics

- Coverage (statements, branches, engine lines).
- Cyclomatic complexity **V(G) = E − N + 2P** (edges, nodes, connected components of the control-flow
  graph).
- Duplication %.
- Defect density = defects / KLOC per module (no GitHub Issue was made: counted from the reviews and the `fix` commits, `docs/quality-report.md`).
- Throughput, p95 latency, error rate, availability (soak test).
- Vulnerabilities by severity.
- MAPE, bias and 80% band coverage of the forecast on the held-back data (TC-AI-01, `docs/ai-evaluation.md`).

## Placement by phase

| Phase   | Testing and quality work                                                              |
| ------- | ------------------------------------------------------------------------------------- |
| P2      | Coverage gates, BVA on the database CHECK constraints                                 |
| P3      | Security scanning; access-control, injection and XSS tests                            |
| P4–P6   | Decision tables, state transitions, BVA on the engines, MAPE                          |
| P7      | Decision table of the decisions, state transitions of plans and deliveries, races, TC-AI-04 |
| P8      | Performance tests, full ZAP scan, final metrics and the ISO/IEC 25010 mapping         |
| P9      | The trained model: Python tests, a final test on days never seen, 200 reference cases and 20 cases with missing or extreme values compared in TypeScript |
| Release | The 28-day simulation (TC-AI-05), the sentences read (TC-USE-02), AC-21 signed, the last review (`docs/reviews/release/`) |
