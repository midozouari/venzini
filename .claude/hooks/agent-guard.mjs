#!/usr/bin/env node
// Review team guard (P2-T9, hardened in P2-T10 after SEC-P2-02). Wired as a PreToolUse hook in each
// agent's frontmatter: `node .claude/hooks/agent-guard.mjs <profile>`.
// - Write / Edit / MultiEdit: allowed only on the profile's own output file. scribble and the report
//   drafters have none: they return their text and the main session writes it.
// - Bash: deny by default. A command is one allowed read-only command, optionally followed by a trailing
//   `2>&1` or `2>/dev/null` and by pipes into a fixed list of filters. Any other shell operator or
//   redirection (&, &&, ||, ;, |, >, >>, &>, <, $(, backticks, newlines) is refused, and so are tools and
//   flags that write files or run other programs.
// - PowerShell and NotebookEdit: always refused.
// Exit 0 = allow; exit 2 = block, with the reason on stderr (Claude Code shows it to the agent).
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The one file each profile may write (paths relative to the repository root); null = none. */
const OUTPUTS = {
  firewall: /^docs\/reviews\/phase-\d+\/security\.md$/,
  nitpick: /^docs\/reviews\/phase-\d+\/stqa\.md$/,
  tidy: /^docs\/reviews\/phase-\d+\/code-quality\.md$/,
  'captain-drop': /^docs\/reviews\/phase-\d+\/phase-review\.md$/,
  scribble: null,
  drafter: null,
};

/** Read-only commands every profile with a shell may run (matched from the start of the command). */
const READ_ONLY = [
  /^git (diff|log|show|rev-parse|merge-base|ls-files|status|cat-file|shortlog|blame)( |$)/,
  /^git branch --show-current$/,
  /^graphify (query|path|explain|section) /,
  /^(grep|head|tail|wc) /,
];

/** Shell access per profile: extra commands on top of READ_ONLY; a missing profile has no shell. */
const SHELL = {
  firewall: [/^pnpm (lint|typecheck)$/],
  nitpick: [/^pnpm (lint|typecheck|test|test:api|test:cov)$/],
  tidy: [/^pnpm (lint|typecheck)$/, /^pnpm dup( |$)/, /^(npx|pnpm exec) eslint /],
  scribble: [],
};

/** The only filters allowed after a pipe, matched in full. */
const FILTERS = [
  /^(head|tail) (-n )?-?\d+$/,
  /^wc -l$/,
  /^grep( -[a-zA-Z]+)* ("[^"]*"|'[^']*'|[^\s"']+)$/,
  /^sort( -n| -r| -rn| -nr)?$/,
  /^uniq( -c)?$/,
];

/** What is left after the allowed pieces are removed must contain none of these. */
const OPERATORS = /[&;|<>`\r\n]|\$\(/;

/** Tools that write files or run other programs, refused even where a pattern would let them through. */
const BLOCKED_TOOLS =
  /^(tee|xargs|find|sed|awk|perl|python3?|node|sh|bash|env|rm|mv|cp|rg|sort|uniq)\b/;

/** Flags that write files or load code, per tool (checked on the whole command). */
const BLOCKED_FLAGS = [
  { tool: /^/, re: /(^|\s)(--output(-file)?|--fix[a-z-]*|--write)(=|\s|$)/ },
  {
    tool: /^(npx|pnpm exec) eslint /,
    re: /(^|\s)(-o|-f|-c|--format|--config|--cache|--cache-location|--rulesdir|--plugin|--resolve-plugins-relative-to)(=|\s|$)/,
  },
  { tool: /^pnpm dup/, re: /(^|\s)(-o|-r|-c|--reporters|--config)(=|\s|$)/ },
];

/**
 * The guard's decision for one tool call: null when allowed, otherwise the reason it is refused.
 * Exported for the tests (.claude/hooks/agent-guard.test.mjs).
 */
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

export function decide(profile, input, root) {
  if (!(profile in OUTPUTS)) return `unknown profile "${profile}".`;
  const tool = input?.tool_name;
  if (WRITE_TOOLS.has(tool)) return decideWrite(profile, tool, input.tool_input ?? {}, root);
  if (tool === 'PowerShell') return 'PowerShell is not available to review agents.';
  if (tool === 'Bash') return decideBash(profile, String(input.tool_input?.command ?? '').trim());
  return null;
}

function decideWrite(profile, tool, args, root) {
  const output = OUTPUTS[profile];
  if (!output)
    return `${profile} has no write access: return your text and the main session writes it.`;
  const target = String(args.file_path ?? args.notebook_path ?? '');
  const absolute = isAbsolute(target) ? target : resolve(root, target);
  const rel = relative(root, absolute).replaceAll('\\', '/');
  if (tool === 'NotebookEdit' || !output.test(rel))
    return `${profile} may only write its own output file, not "${rel}".`;
  return null;
}

function decideBash(profile, command) {
  if (!(profile in SHELL)) return `${profile} has no shell access.`;
  if (/[\r\n]/.test(command)) return 'a command must be a single line.';
  const [first = '', ...filters] = command.split('|').map((part) => part.trim());
  const main = first.replace(/\s+2>(&1|\/dev\/null)$/, '');
  if (main === '' || filters.some((f) => f === ''))
    return `"${command}" uses an empty command or "||".`;
  return checkParts([main, ...filters]) ?? checkFilters(filters) ?? checkMain(profile, main);
}

/** No operator or redirection is left, and no part runs a tool that writes or runs programs. */
function checkParts(parts) {
  for (const part of parts) {
    if (OPERATORS.test(part)) return `"${part}" uses a shell operator or redirection.`;
    if (BLOCKED_TOOLS.test(part) && !FILTERS.some((re) => re.test(part)))
      return `"${part}" uses a tool that writes files or runs other programs.`;
  }
  return null;
}

function checkFilters(filters) {
  const bad = filters.find((f) => !FILTERS.some((re) => re.test(f)));
  return bad === undefined ? null : `"${bad}" is not an allowed filter after a pipe.`;
}

/** The command itself is on the profile's list and uses no flag that writes files or loads code. */
function checkMain(profile, main) {
  if (![...READ_ONLY, ...SHELL[profile]].some((re) => re.test(main)))
    return `"${main}" is not on ${profile}'s read-only command list.`;
  const flag = BLOCKED_FLAGS.find(({ tool, re }) => tool.test(main) && re.test(main));
  return flag ? `"${main}" uses a flag that writes files or loads code.` : null;
}

function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    input = null;
  }
  const root = process.env.CLAUDE_PROJECT_DIR || input?.cwd || process.cwd();
  const reason = input ? decide(process.argv[2], input, root) : 'the hook input could not be read.';
  if (reason === null) process.exit(0);
  process.stderr.write(
    `agent-guard: blocked. ${reason} Review agents are read-only; report it instead.\n`,
  );
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
