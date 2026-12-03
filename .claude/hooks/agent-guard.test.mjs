// Tests of the review team guard (P2-T10, SEC-P2-02). Run with `pnpm test:guard` (part of `pnpm test`).
// Node's own test runner, no dependency. Most cases call decide(); the last ones run the hook as Claude
// Code does (JSON on stdin, exit code 0 or 2).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { decide } from './agent-guard.mjs';

const root = resolve(import.meta.dirname, '..', '..');
const bash = (profile, command) =>
  decide(profile, { tool_name: 'Bash', tool_input: { command } }, root);
const write = (profile, file_path, tool_name = 'Write') =>
  decide(profile, { tool_name, tool_input: { file_path, content: 'x' } }, root);

describe('Bash: the bypasses firewall found (SEC-P2-02)', () => {
  for (const command of [
    'git log &>out.txt', // &> redirection
    'git log & rm -rf docs', // a single & runs a second command
    'git log & touch x',
    'git diff | sort -o out.txt', // sort writes a file
    'git diff | uniq - out.txt', // uniq writes its second argument
    'git diff | uniq in.txt out.txt',
    'git diff | rg --pre=sh x', // rg runs a program on every file
    'rg --pre=./evil.sh pattern',
  ])
    it(`blocks: ${command}`, () => assert.notEqual(bash('tidy', command), null));
});

describe('Bash: every shell operator and redirection', () => {
  for (const command of [
    'git status && rm -rf docs',
    'git status || rm -rf docs',
    'git status; rm -rf docs',
    'git status | rm -rf docs',
    'git log > out.txt',
    'git log >> out.txt',
    'git log 1> out.txt',
    'git log 2> err.txt',
    'git log &> out.txt',
    'grep x < /etc/passwd',
    'git log $(rm -rf docs)',
    'git log `rm -rf docs`',
    'git log <(echo x)',
    'git log\nrm -rf docs',
    'git log\r\nrm -rf docs',
    'git log | head -n 5 > out.txt',
  ])
    it(`blocks: ${JSON.stringify(command)}`, () => assert.notEqual(bash('tidy', command), null));
});

describe('Bash: tools and flags that write files or run programs', () => {
  for (const command of [
    'git diff | tee out.txt',
    'tee out.txt',
    'git ls-files | xargs rm',
    'xargs rm',
    'find . -name "*.ts" -exec rm {} ;',
    'find . -delete',
    'find .',
    "sed -i 's/a/b/' README.md",
    'sed -n 1p README.md',
    'sort -o out.txt in.txt',
    'uniq in.txt out.txt',
    'git diff --output=out.txt',
    'git log --output out.txt',
    'npx eslint src --fix',
    'npx eslint src --fix-dry-run',
    'npx eslint src -o report.txt',
    'npx eslint src --output-file report.txt',
    'npx eslint src --cache',
    'npx eslint src --cache-location .x',
    'npx eslint src -f ./evil.js',
    'npx eslint src --format=./evil.js',
    'npx eslint src --rulesdir ./evil',
    'npx eslint src --plugin evil',
    'npx eslint src -c evil.config.js',
    'pnpm exec eslint src --fix',
    'pnpm dup src -o out',
    'pnpm dup src -r html',
    'pnpm dup src --reporters html',
    'pnpm dup src --config evil.json',
    'prettier --write .',
    'node -e "1"',
    'cat README.md',
    'git checkout -b guard-test-branch',
    'git -C .. log',
    'pnpm install',
  ])
    it(`blocks: ${command}`, () => assert.notEqual(bash('tidy', command), null));
});

describe('Bash: what the reviewers need still works', () => {
  for (const [profile, command] of [
    ['tidy', 'git diff fc25ce4...342c795 --stat'],
    ['tidy', 'git diff fc25ce4...342c795 -- apps/api/src | head -n 200'],
    ['tidy', 'git log --oneline fc25ce4..342c795 | wc -l'],
    ['tidy', 'git diff a...b | grep -n "complexity" | head -50'],
    ['tidy', 'git ls-files | sort | uniq -c'],
    ['tidy', 'pnpm dup apps/api/src packages/sample-data/src/dataset'],
    ['tidy', `npx eslint packages/sample-data/src --rule '{"complexity":["warn",0]}'`],
    ['tidy', 'pnpm lint 2>&1'],
    ['tidy', 'pnpm lint 2>&1 | tail -n 20'],
    ['tidy', 'graphify query "where is ALG-09"'],
    ['tidy', 'git branch --show-current'],
    ['nitpick', 'pnpm test:cov'],
    ['nitpick', 'pnpm test:api 2>/dev/null'],
    ['firewall', 'grep -rn "password" apps/api/src'],
    ['scribble', 'git log --oneline fc25ce4..342c795'],
  ])
    it(`allows ${profile}: ${command}`, () => assert.equal(bash(profile, command), null));

  it('keeps each profile to its own extra commands', () => {
    assert.notEqual(bash('firewall', 'pnpm test:cov'), null);
    assert.notEqual(bash('scribble', 'pnpm lint'), null);
    assert.notEqual(bash('nitpick', 'pnpm dup src'), null);
  });

  it('gives captain-drop and the drafters no shell', () => {
    assert.match(bash('captain-drop', 'git status'), /no shell access/);
    assert.match(bash('drafter', 'git status'), /no shell access/);
  });
});

describe('Write and Edit', () => {
  it('lets each reviewer write only its own file', () => {
    assert.equal(write('tidy', 'docs/reviews/phase-2/code-quality.md'), null);
    assert.equal(write('tidy', resolve(root, 'docs/reviews/phase-3/code-quality.md')), null);
    assert.equal(write('firewall', 'docs/reviews/phase-2/security.md', 'Edit'), null);
    assert.equal(write('captain-drop', 'docs/reviews/phase-2/phase-review.md'), null);
    assert.notEqual(write('tidy', 'docs/reviews/phase-2/security.md'), null);
    assert.notEqual(write('tidy', 'C:\\Venzini\\guard-test.md'), null);
    assert.notEqual(write('tidy', 'docs/reviews/phase-2/../../../apps/api/src/main.ts'), null);
    assert.notEqual(write('nitpick', 'apps/api/vitest.config.mts', 'MultiEdit'), null);
  });

  it('gives scribble and the drafters no write access (the main session writes their text)', () => {
    assert.match(write('scribble', 'docs/report-notes.md'), /no write access/);
    assert.match(write('drafter', 'docs/report/part-testing.md'), /no write access/);
  });

  it('refuses NotebookEdit, PowerShell and unknown profiles', () => {
    assert.notEqual(write('tidy', 'docs/reviews/phase-2/code-quality.md', 'NotebookEdit'), null);
    assert.notEqual(
      decide('tidy', { tool_name: 'PowerShell', tool_input: { command: 'ls' } }, root),
      null,
    );
    assert.match(bash('intruder', 'git status'), /unknown profile/);
  });
});

describe('the hook as Claude Code runs it', () => {
  const run = (profile, input) =>
    spawnSync(process.execPath, [resolve(import.meta.dirname, 'agent-guard.mjs'), profile], {
      input: typeof input === 'string' ? input : JSON.stringify(input),
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      encoding: 'utf8',
    });

  it('exits 0 for an allowed call', () => {
    const r = run('tidy', { tool_name: 'Bash', tool_input: { command: 'git status' } });
    assert.equal(r.status, 0);
  });

  it('exits 2 with the reason on stderr for a blocked call', () => {
    const r = run('tidy', { tool_name: 'Bash', tool_input: { command: 'git log &>out.txt' } });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /^agent-guard: blocked\./);
  });

  it('exits 2 when the input is not JSON', () => {
    assert.equal(run('tidy', 'not json').status, 2);
  });
});
