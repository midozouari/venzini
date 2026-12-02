// CI helper (P1-T8): turns the API coverage totals (coverage/coverage-summary.json, Vitest's json-summary
// reporter) into a Markdown table in the GitHub run summary. Report only: there is no threshold yet,
// the 80% gate comes in Phase 5 (SDD 8.1, NFR-28). Writes to $GITHUB_STEP_SUMMARY when it is set,
// otherwise prints the table. Never fails the job: a missing file only prints a note.
// Usage (from apps/api): node scripts/coverage-summary.mjs
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const summaryFile = resolve(import.meta.dirname, '../coverage/coverage-summary.json');
const metrics = [
  ['Lines', 'lines'],
  ['Statements', 'statements'],
  ['Branches', 'branches'],
  ['Functions', 'functions'],
];

let markdown;
if (existsSync(summaryFile)) {
  const { total } = JSON.parse(readFileSync(summaryFile, 'utf8'));
  const rows = metrics.map(
    ([label, key]) =>
      `| ${label} | ${total[key].pct}% | ${total[key].covered} / ${total[key].total} |`,
  );
  markdown = [
    '### API test coverage (report only, no threshold yet)',
    '',
    '| Metric | Coverage | Covered |',
    '| --- | ---: | ---: |',
    ...rows,
    '',
  ].join('\n');
} else {
  markdown =
    '### API test coverage\n\nNo coverage summary was produced (the coverage step failed).\n';
}

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}
console.log(markdown);
