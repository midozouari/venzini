// CI helper (P1-T8, extended in P2-T8): the API job's run summary as a Markdown table.
// - Coverage totals from coverage/coverage-summary.json (Istanbul json-summary reporter), with the gates
//   of vitest.config.mts: statements >= 80%, branches >= 70% (and 80% lines on src/**/engine/**).
// - The number of passed Boundary Value Analysis tests (names starting with "BVA:"), from the JSON test
//   report coverage/test-results.json written by pnpm test:cov.
// - TC-AI-01 forecast accuracy on the held-back sample data (P5-T7): MAPE, bias and 80% band coverage with
//   their gates, from coverage/ai-evaluation.json written by test/ai/tc-ai-01-accuracy.spec.ts.
// - The highest cyclomatic complexity of a function in apps/api (src, prisma, test, scripts), measured
//   with the ESLint API (rule "complexity", limit 10 in the shared config).
// Writes to $GITHUB_STEP_SUMMARY when it is set, otherwise prints the table. Never fails the job: the gates
// themselves fail their own steps; a missing file only prints a note.
// Usage (from apps/api): node scripts/coverage-summary.mjs
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { ESLint } from 'eslint';

const apiRoot = resolve(import.meta.dirname, '..');
const coverageFile = resolve(apiRoot, 'coverage/coverage-summary.json');
const testsFile = resolve(apiRoot, 'coverage/test-results.json');
const aiFile = resolve(apiRoot, 'coverage/ai-evaluation.json');

function readJson(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function coverageRows() {
  const summary = readJson(coverageFile);
  if (!summary) return ['| Coverage | not produced (the coverage step failed) | |'];
  const { statements, branches } = summary.total;
  return [
    `| Statements | ${statements.pct}% (${statements.covered} / ${statements.total}) | ≥ 80% |`,
    `| Branches | ${branches.pct}% (${branches.covered} / ${branches.total}) | ≥ 70% |`,
  ];
}

/** TC-AI-01 (SRS 16.3): the gates themselves fail the test step; this only reports the values. */
function accuracyRows() {
  const ai = readJson(aiFile);
  if (!ai) return ['| Forecast accuracy (TC-AI-01) | not produced | |'];
  const signed = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;
  const days = `${ai.modelVersion}, ${ai.n} held-back days`;
  return [
    `| Forecast MAPE (TC-AI-01, ${days}) | ${ai.mape.toFixed(1)}% | ≤ ${ai.gates.mapeMax}% |`,
    `| Forecast bias (TC-AI-01) | ${signed(ai.bias)}% | abs(bias) ≤ ${ai.gates.absBiasMax}% |`,
    `| Forecast 80% band coverage (TC-AI-01) | ${ai.coverage.toFixed(1)}% | ≥ ${ai.gates.coverageMin}% |`,
  ];
}

function bvaRow() {
  const report = readJson(testsFile);
  if (!report) return '| BVA tests | no test report | |';
  const bva = report.testResults
    .flatMap((file) => file.assertionResults)
    .filter((test) => test.title.startsWith('BVA:'));
  const passed = bva.filter((test) => test.status === 'passed').length;
  return `| BVA tests (passed / total) | ${passed} / ${bva.length} | all pass |`;
}

/** Every function's complexity (limit 0 reports them all); the highest one. */
async function complexityRow() {
  const eslint = new ESLint({
    cwd: resolve(apiRoot, '../..'),
    overrideConfig: { rules: { complexity: ['warn', 0] } },
  });
  const results = await eslint.lintFiles(['apps/api/src', 'apps/api/prisma', 'apps/api/test']);
  let top = { value: 0, where: '-' };
  for (const result of results)
    for (const message of result.messages) {
      const value = Number(/complexity of (\d+)/.exec(message.message)?.[1] ?? 0);
      if (message.ruleId === 'complexity' && value > top.value) {
        const file = relative(apiRoot, result.filePath).replaceAll('\\', '/');
        top = { value, where: `${file}:${message.line}` };
      }
    }
  return `| Highest cyclomatic complexity | ${top.value} (\`${top.where}\`) | ≤ 10 |`;
}

let complexity;
try {
  complexity = await complexityRow();
} catch (error) {
  complexity = `| Highest cyclomatic complexity | not measured (${error.message}) | ≤ 10 |`;
}

const markdown = [
  '### API: coverage, forecast accuracy, BVA tests and complexity',
  '',
  '| Measure | Value | Gate |',
  '| --- | ---: | ---: |',
  ...coverageRows(),
  ...accuracyRows(),
  bvaRow(),
  complexity,
  '',
].join('\n');

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}
console.log(markdown);
