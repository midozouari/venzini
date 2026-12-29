// The findings of one part of the full scan, in the summary of the GitHub job; fails on High and on Medium.
import { appendFileSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

const out = process.argv[2];
const report = JSON.parse(readFileSync(`${out}/report.json`, 'utf8'));
const own = report.site.filter((s) => s['@name'].includes('localhost'));
if (own.length === 0) throw new Error('ZAP saw nothing of Venzini');
const alerts = own.flatMap((s) => s.alerts);
const text = [
  `### ZAP full scan: ${basename(out)}`,
  '',
  '| Risk (confidence) | Rule | Finding | Times |',
  '| --- | --- | --- | --- |',
  ...alerts.map((a) => `| ${a.riskdesc} | ${a.pluginid} | ${a.alert} | ${a.count} |`),
  '',
  '```text',
  readFileSync(`${out}/end.txt`, 'utf8').trim(),
  '```',
  '',
].join('\n');
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
const serious = alerts.filter((a) => Number(a.riskcode) >= 2);
for (const a of serious)
  for (const i of a.instances.slice(0, 5))
    console.log(`::error title=ZAP ${a.riskdesc}::${a.pluginid} ${a.alert}: ${i.method} ${i.uri}`);
process.exitCode = serious.length > 0 ? 1 : 0;
