// Proves the security lint rules of the shared ESLint config (P3-T1, security checklist item 7).
// SDD 6.1.3: dangerouslySetInnerHTML is banned by a lint rule (react/no-danger as error).
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { ESLint } from 'eslint';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });
// A path inside the web app, so the same rules apply as to a real component (the file is never written).
const filePath = `${repoRoot}apps/web/src/lint-probe.tsx`;

async function lint(code) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages;
}

test('dangerouslySetInnerHTML is a lint error (react/no-danger)', async () => {
  const messages = await lint(
    'export function Note({ html }: { html: string }) {\n' +
      '  return <p dangerouslySetInnerHTML={{ __html: html }} />;\n' +
      '}\n',
  );
  const danger = messages.filter((m) => m.ruleId === 'react/no-danger');
  assert.equal(danger.length, 1);
  assert.equal(danger[0].severity, 2);
});

test('plain text rendering passes the rule', async () => {
  const messages = await lint(
    'export function Note({ text }: { text: string }) {\n  return <p>{text}</p>;\n}\n',
  );
  assert.deepEqual(
    messages.filter((m) => m.ruleId === 'react/no-danger'),
    [],
  );
});
