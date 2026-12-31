# Security review – Release

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| firewall | Release | 31 Dec 2026 | 371c8e5 (base 251fd0c) |

| Metric | Value |
| ------ | ----- |
| Findings by severity | High 0 / Medium 1 / Low 3 |
| Secrets found | 0 |

"Main session evidence" below means facts gathered by the main session (gitleaks, `pnpm audit`, the advisory, the images, the contents of the data files). This agent did not run them. The images it looked at were built before PR 46.

## Findings

### SEC-R-01 – The open High alert on LightGBM is written in no security document

- **Severity:** Medium
- **Where:** `docs/security-report.md:13` and `:41`; `docs/security-checklist.md:36`; the package is at `ml/requirements.txt:4`
- **Evidence:** `ml/requirements.txt:4` pins `lightgbm==4.7.0`. CVE-2026-92786 (GHSA-fhjh-xqqj-cjf5, CVSS 7.8) covers "<= 4.7.0", has no fixed version, and Dependabot alert 11 is open (main session evidence). The security report still says "**No High and no Medium finding is known.**" (line 13) and "0 High or Critical, 29 Dec 2026; Dependabot" (line 41). The checklist says "0 high / critical" (line 36). Proof: `grep` for `92786`, `fhjh` and `LightGBM 4` in `docs`, `README.md`, `ml/README.md`, `ml/requirements.txt`, the model card and `.github` finds only the version in the model card. No text names the CVE or the alert.
- **Why it matters:** OWASP A06. The sentences were true when they were written, before Phase 9, but they are not true for the release. The practical risk is low: the product does not contain LightGBM, and the vulnerable function is not called (see "Checked and found fine", LightGBM). This decision to accept the risk must be written down, or a reader of the release believes that no alert is open.
- **Suggested fix:** Add the CVE as an accepted limit to `docs/security-report.md`, `docs/security-checklist.md` and `docs/known-limits.md`. Say that it concerns `ml/` only, that `pred_contrib` is never called, that only the three model files of the repository are loaded, and that LightGBM must be updated when a fixed version exists. Add to `ml/README.md`: never load a LightGBM model file that comes from somewhere else.
- **Fix time:** 15 minutes
- **Changes what the user sees:** no

### SEC-R-02 – The Python libraries have no update rule, no audit in CI and no lock file

- **Severity:** Low
- **Where:** `.github/dependabot.yml:5`; `.github/workflows/ci.yml:440`; `ml/requirements.txt:1`
- **Evidence:** `dependabot.yml` has four ecosystems (`npm`, `github-actions`, `docker`, `docker-compose`) and no `pip`. The Python job only runs `python -m pip install -r ml/requirements.txt` and then pytest. `pnpm audit` (`ci.yml:65`) does not read Python packages. `requirements.txt` pins the 14 direct libraries exactly, but holds no hash and none of the packages that these libraries bring. Scenario: a dependency of pandas or scikit-learn publishes a bad version, and the next CI run or a new `ml/.venv` installs it with no change in Git.
- **Why it matters:** OWASP A06 and A08. The npm side has a lockfile, an audit and weekly updates; the Python side added in Phase 9 does not. The effect is limited: the job has no secret, `contents: read` only, and nothing of Python goes into the product. Dependabot alerts do see `requirements.txt` (alert 11), so known vulnerabilities in the direct libraries are not invisible.
- **Suggested fix:** Add a `pip` entry for `/ml` in `dependabot.yml`, and a `pip-audit` step with an exact, commented exception for GHSA-fhjh-xqqj-cjf5. If wanted, add a full lock file with hashes.
- **Fix time:** 30 minutes (1 hour with the lock file)
- **Changes what the user sees:** no

### SEC-R-03 – The model card does not name all its data sources, nor any licence

- **Severity:** Low
- **Where:** `ml/models/MODEL-CARD.md:78`
- **Evidence:** The card says "Data: road fuel sales of 176 UK areas (DESNZ)". The model also learned from the temperature (input 10, `temperature_vs_28_days`: Open-Meteo, CC BY 4.0) and from the UK bank holidays (inputs 15 to 22: GOV.UK, OGL v3.0). `grep -i` for `licen` and `open-meteo` in the card finds nothing. `reference-cases.json` holds 200 real UK rows and `input-cases.json` 224, in the same folder, also without a licence note. `ml/DATA-DICTIONARY.md` gives the origin of `area_groups.csv`, but not its licence.
- **Why it matters:** Both licences ask for credit to the source. The credits exist and are right in `ml/README.md` ("Credits"), so the repository as a whole gives them. The card is the document that goes with the model, and it is incomplete.
- **Suggested fix:** Add a "Sources and licences" paragraph to the card (DESNZ and GOV.UK: OGL v3.0; Open-Meteo: CC BY 4.0, with the changes made), covering the model files and both case files. Add the licence of `area_groups.csv` to the data dictionary.
- **Fix time:** 10 minutes
- **Changes what the user sees:** no

### SEC-R-04 – An old exception to the waiting time for new packages is still there and is not documented (older)

- **Severity:** Low
- **Where:** `pnpm-workspace.yaml:21`
- **Evidence:** `minimumReleaseAgeExclude: - mysql2@3.26.1`. `git log -S"minimumReleaseAgeExclude"` gives one commit: b31fa89, 3 Dec 2026, "P3-T1 Snyk findings". The exception let a version that was new on that day be installed at once. The version is now at least 28 days old. The comment at line 19 says "Each one is documented in docs/security-checklist.md", but `grep minimumReleaseAge` in that file finds nothing.
- **Why it matters:** OWASP A05 and A08. An exception to a supply-chain protection should not live longer than its reason. The risk is very small, because it names one exact version and the lockfile fixes its hash.
- **Suggested fix:** Remove the two lines and check with `pnpm install --frozen-lockfile`. If pnpm still needs them, document why in the checklist.
- **Fix time:** 5 minutes
- **Changes what the user sees:** no

## Checked and found fine

**1. The model file**

- **Read at start, once.** `forecast.module.ts` calls `createForecastEngine`, which calls `loadModel()` when Nest builds the module. With `formula` the file is not read at all.
- **Fingerprint.** `load-model.ts` compares the SHA-256 of the text with a constant in the code before `JSON.parse`. The constant `75e6aa0f…b596` is the hash of both the source copy and the copy in the image (main session evidence).
- **Changed or missing.** The API does not start, and the error names the file and the way back (`FORECAST_ENGINE=formula`). `forecast.module.spec.ts` tests both cases. The error is not caught in `main.ts`, so it is printed with a stack trace in the container log, never to a client.
- **Too large.** There is no size check before the read. A larger file fails the fingerprint; one too large for Node to read gives "missing or cannot be read". This was deduced from the code, not run. Only somebody who can already write in the image could cause it, and that person could change the code too.
- **Requests.** No request can reach it: the path is a constant (`__dirname` and the version), `loadModel` has no caller in a controller or service, and API-10 and API-19 accept only station, fuel, date, level and warehouse. In the container the file belongs to `node`, but the file system is `read_only: true` (`docker-compose.yml`).
- **Origin.** `copy-model.ts` makes the copy from `ml/models`, and `ml-model-copy.spec.ts` fails when the two differ.

**2. Migration 20261230090000**

- **Compared with 20261229090000.** Apart from comments, only the condition on forecasts changed. A plan of `fc-auto-…` now keeps the forecasts of every model for its days, and the plans are read as distinct pairs of day and model.
- **What it keeps or deletes.** It can only keep more than before, never delete more. The rules for plans, sessions (7 days) and login attempts (90 days) are the same. The decision log is never deleted.
- **Rights.** `CREATE OR REPLACE` keeps the owner and the rights, so leaving out `REVOKE` and `GRANT` is right. `SECURITY DEFINER` is declared again, there is no parameter, and `search_path` is set again to the schema and then `pg_temp`.
- **Who can run it.** Only the owner and `venzini_app`, not PUBLIC. `database-roles.e2e-spec.ts:140` checks the owner, the rights, the `search_path` and that it is the only such function, on the fully migrated schema.
- **Tests.** `purge.e2e-spec.ts` has new cases for `fc-auto`, on both sides of the 7-day limit. The accepted limit SEC-KL-01 is unchanged.

**3. FORECAST_ENGINE**

- `config.schema.ts` accepts only `auto` and `formula`; an empty value gives `auto`, and any other value stops the start (`config.spec.ts`).
- The configuration is the only input of the factory. No header, query, role or database value changes the engine. The `forecastEngine` option of `test-app.ts` is test code only.

**4. Ponytail in auth, core, admin and decision (whole diff read, old against new)**

- **auth:** `VerifiedUser` moved to `session.service.ts` and some exports were removed. No check, order, cookie, token or log line changed.
- **core:** `PORT` and `SESSION_IDLE_MIN` now use the shared `wholeNumber`, with the same limits and defaults. The rate limits are the same numbers. `IdPipe` is the same.
- **admin:** `isDuplicateLogin` and `isDuplicateStation` had the same body (Prisma P2002) and became one `isDuplicate`. The answers are the same (ERR-VAL-03), and so are the log events and the list of values that may be logged.
- **decision:** the log entries moved to `log-entries.ts` with the same fields, the same values and the same order (one per delivery, then the plan). They are still written in the same transaction. The checks before a decision are untouched.
- **Outside these folders:** in the parts read of resources, data, edit, risk, routing and contracts, `DayParam` replaces two identical schemas, and no role or validation rule is weaker. In the web app, `__DEMO__` replaces `VITE_USE_MOCKS === 'true'`, and the page after login is still checked with `canOpen`.

**5. Favorita, private data, sources and licences**

- **Files and history.** `git log --all` shows no commit with `private-data`, `.env`, `ecuador_daily`, `store-sales` or a Favorita file. Each of the two parquet files was added once and never replaced. Both hold only the 176 UK areas (main session evidence).
- **Notebooks and results.** Lines about Ecuador in notebooks 01, 02 and 06 and in the results give only totals: row counts, errors, and three percentiles over all 54 shops. "EC-nn" appears only in the text of the data dictionary.
- **Charts.** Charts 13 and 33 were opened: 33 shows four error rates, 13 shows one bar for all shops together. According to the chart code, no other chart uses this data, except that chart 33 is drawn in notebook 06.
- **Personal data.** No commit since the base adds or removes a line with `@gmail` or the user's Windows folder. The deleted sheet for testers was an empty form.
- **Sources.** `raw-files.json` gives source, address, licence and fingerprint for all 23 raw files, and marks Favorita as "no sharing of the data". The data dictionary gives a source for each UK column. What is missing is in SEC-R-03.

**6. LightGBM**

- **Not in the product.** The API reads the trees with its own TypeScript (`trees.ts`), and `ml` is in `.dockerignore`. The images hold no Python and no LightGBM (main session evidence).
- **Which files are loaded.** Only `saved_model.py:21` loads LightGBM files: the three text files of `ml/models`, named by `fc-ml-1.0.0.json`. No caller found gives another folder, and `download.py` fetches only weather and bank holidays.
- **From outside.** A file could come only through a pull request. The Python job would load it in a throwaway machine with no secret and `contents: read`; such a pull request could run its own test code anyway.
- **The vulnerable function.** `pred_contrib` and SHAP are not used in `ml/src`, the tests or the notebooks (the few matches in notebooks are the word "shape"). `predict` is called without them.

**7. Dependencies, secrets and CI**

- **Audit.** `pnpm audit` and `pnpm audit --prod`: no known vulnerability (main session evidence).
- **Overrides.** The seven overrides cover six packages, all listed in the checklist, and the lockfile holds the patched versions: cross-spawn 7.1.2, effect 3.22.6, mysql2 3.26.1, minimatch 11.0.30, semver 6.3.2 and 7.8.6, js-yaml 4.3.3. Prisma is still 7.10.1, the version for which the first three were added. Whether a newer Prisma makes them unnecessary needs the network and was not checked.
- **Lockfile.** Besides the two wanted updates, only two packages that minimatch brings changed.
- **Secrets.** gitleaks on the 63 commits: no leak (main session evidence). `.gitleaksignore` did not change. The passwords in `ci.yml` are clearly fake CI values.
- **CI.** The new Python job uses actions fixed by commit, no secret, and the read-only rights of the workflow. The new import check only runs a script of the repository. No existing security step was removed or made weaker.
- **nginx.** Only the number of connections and open files was raised; the rate limits, headers and ports are the same.

**Other areas**

- **A03 Injection:** no raw query with text from a request in the changes read; `$queryRawUnsafe` appears only in the generated Prisma files.
- **A09 Logging:** no new log line with personal data or a secret in the changes read.
- **A10 SSRF:** the API got no new outgoing request; `download.py` uses two fixed HTTPS addresses and is run by hand.
