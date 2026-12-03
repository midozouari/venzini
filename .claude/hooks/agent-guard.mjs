#!/usr/bin/env node
// P2-T9 review team: write guard for the review and report agents (.claude/agents/*.md).
// Wired as a PreToolUse hook in each agent's frontmatter: `node .claude/hooks/agent-guard.mjs <profile>`.
// - Write / Edit / NotebookEdit: allowed only on the profile's own output file.
// - Bash: allowed only when every part of the command (split on |, &&, ||, ;) is on the profile's
//   read-only allow-list; redirections into files, command substitution and output flags are refused.
// Exit 0 = allow; exit 2 = block, with the reason on stderr (Claude Code shows it to the agent).
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

/** The one file each profile may write (paths relative to the repository root). */
const OUTPUTS = {
  firewall: /^docs\/reviews\/phase-\d+\/security\.md$/,
  nitpick: /^docs\/reviews\/phase-\d+\/stqa\.md$/,
  tidy: /^docs\/reviews\/phase-\d+\/code-quality\.md$/,
  'captain-drop': /^docs\/reviews\/phase-\d+\/phase-review\.md$/,
  scribble: /^docs\/report-notes\.md$/,
  drafter: /^docs\/report\/part-[a-z0-9]+(-[a-z0-9]+)*\.md$/,
};

/** Read-only commands every profile with Bash may run. */
const READ_ONLY = [
  /^git (diff|log|show|rev-parse|merge-base|ls-files|status|cat-file|shortlog|blame)( |$)/,
  /^git branch --show-current$/,
  /^graphify (query|path|explain|section) /,
  // Filters used after a pipe.
  /^(head|tail|wc|sort|uniq|cut|grep|rg)( |$)/,
];

/** Extra commands per profile (all leave source, config and data untouched). */
const EXTRA = {
  firewall: [/^pnpm (lint|typecheck)$/],
  nitpick: [/^pnpm (lint|typecheck|test|test:api|test:cov)$/],
  tidy: [/^pnpm (lint|typecheck)$/, /^pnpm dup( |$)/, /^(npx|pnpm exec) eslint /],
  scribble: [],
};

/** Never allowed, whatever the profile: writes, substitutions and flags that write files. */
const FORBIDDEN = [
  { re: /\$\(|`|<\(/, why: 'command substitution' },
  { re: /(^|[^0-9&])>|[0-9]>(?!&1|\s*\/dev\/null)/, why: 'redirection into a file' },
  { re: /(^|\s)--output(-file)?(=|\s|$)/, why: 'an output-file flag' },
  { re: /(^|\s)(--fix|--write)(=|\s|$)/, why: 'a flag that changes files' },
];

/** Short flags that write files, refused only for the tools that have them. */
const TOOL_FLAGS = [
  { tool: /^(pnpm dup|npx jscpd|pnpm exec jscpd)/, re: /(^|\s)(-o|-r|--reporters)(=|\s|$)/ },
  { tool: /^(npx|pnpm exec) eslint/, re: /(^|\s)-o(=|\s|$)/ },
];

function block(reason) {
  process.stderr.write(
    `agent-guard: blocked. ${reason} Review agents are read-only; report it instead.\n`,
  );
  process.exit(2);
}

const profile = process.argv[2];
if (!(profile in OUTPUTS)) block(`unknown profile "${profile}".`);

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  block('the hook input could not be read.');
}
const tool = input.tool_name;
const args = input.tool_input ?? {};
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();

if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
  const target = String(args.file_path ?? args.notebook_path ?? '');
  const absolute = isAbsolute(target) ? target : resolve(root, target);
  const rel = relative(root, absolute).replaceAll('\\', '/');
  if (tool === 'NotebookEdit' || !OUTPUTS[profile].test(rel))
    block(`${profile} may only write its own output file, not "${rel}".`);
  process.exit(0);
}

if (tool === 'Bash' || tool === 'PowerShell') {
  if (tool === 'PowerShell') block('PowerShell is not available to review agents.');
  const command = String(args.command ?? '').trim();
  for (const { re, why } of FORBIDDEN) if (re.test(command)) block(`"${command}" uses ${why}.`);
  const allowed = [...READ_ONLY, ...(EXTRA[profile] ?? [])];
  const parts = command
    .replace(/\s+2>&1|\s+2>\s*\/dev\/null/g, '')
    .split(/\|\||&&|\||;|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!(profile in EXTRA)) block(`${profile} has no shell access.`);
  for (const part of parts) {
    if (!allowed.some((re) => re.test(part)))
      block(`"${part}" is not on ${profile}'s read-only command list.`);
    if (TOOL_FLAGS.some(({ tool, re }) => tool.test(part) && re.test(part)))
      block(`"${part}" writes a report file.`);
  }
  process.exit(0);
}

process.exit(0);
