// Measures the size of the code, before and after the Ponytail pass (P8-T9).
// Run from the root of the project: node scripts/measure-code.mjs
// It reads the files known to Git and prints one JSON. It writes nothing.
//
// Left out, never counted:
// - generated files (apps/api/src/generated) and mockServiceWorker.js;
// - fixtures (packages/sample-data/fixtures) and every JSON file;
// - the model files (ml/models, apps/api/src/forecast/model/*.json), notebooks, ml/data and ml/results;
// - lockfiles, documents, pictures, HTML, SQL migrations, the Prisma schema, Docker, nginx and YAML files;
// - the settings of the tools at the root and in the packages (*.config.*), and packages/config;
// - .claude (the hooks of the AI assistant, not part of Venzini);
// - this script itself.
//
// "Lines of code" are the lines that hold code: no empty line, no line with only a comment.
// Python docstrings count as comments. Tokens are an estimate: characters / 4.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const LEFT_OUT = [
  /^scripts\/measure-code\.mjs$/,
  /\/generated\//,
  /mockServiceWorker\.js$/,
  /^packages\/sample-data\/fixtures\//,
  /^ml\/(models|notebooks|data|results)\//,
  /^\.claude\//,
  /^packages\/config\//,
  /^(?!e2e\/).*\.config\.\w+$/,
];
const CODE_FILE = /\.(ts|tsx|mts|js|mjs|css|py|sh)$/;

// The first rule that matches gives the part and its kind. "$1" is the folder.
const PARTS = [
  [/^apps\/api\/(test\/|src\/testing\/|src\/.*\.spec\.ts$)/, 'API tests', 'test'],
  [/^apps\/api\/src\/([^/]+)\//, 'apps/api/src/$1', 'product'],
  [/^apps\/api\/src\//, 'apps/api/src (files at its root)', 'product'],
  [/^apps\/web\/src\/(test\/|.*\.test\.tsx?$)/, 'web tests', 'test'],
  [/^apps\/web\/src\/mocks\//, 'the mock (apps/web/src/mocks)', 'product'],
  [/^apps\/web\/src\//, 'apps/web/src (without the mock)', 'product'],
  [/^packages\/([^/]+)\/src\/.*\.test\.ts$/, 'packages/$1 tests', 'test'],
  [/^packages\/([^/]+)\/src\//, 'packages/$1', 'product'],
  [/^ml\/src\//, 'ml/src', 'product'],
  [/^ml\/tests\//, 'ml/tests', 'test'],
  [/^e2e\//, 'e2e', 'test'],
  [/^perf\//, 'perf', 'test'],
  // Also the seed of the database, the ZAP scripts and the one that runs the notebooks.
  [/(^|\/)scripts\/|^apps\/api\/prisma\/|^\.zap\/|^ml\/run-/, 'scripts', 'tools'],
];

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);

/** Adds the lines of a piece of text to the set, except the empty ones. */
function addLines(set, text, start, end) {
  let line = text.slice(0, start).split('\n').length;
  for (const part of text.slice(start, end).split('\n')) {
    if (part.trim() !== '') set.add(line);
    line += 1;
  }
}

/** TypeScript and JavaScript: the lines that hold at least one token, read by the TypeScript parser. */
function scriptLines(text, file) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const lineOf = (position) => source.getLineAndCharacterOfPosition(position).line;
  const textLines = text.split('\n');
  const lines = new Set();
  const visit = (node) => {
    if (ts.isJSDoc(node) || (ts.isJsxExpression(node) && !node.expression)) return; // comments
    const children = node.getChildren(source);
    if (children.length > 0) return children.forEach(visit);
    if (node.getWidth(source) === 0) return;
    for (let line = lineOf(node.getStart(source)); line <= lineOf(node.end); line += 1)
      if (textLines[line].trim() !== '') lines.add(line);
  };
  visit(source);
  return lines.size;
}

/** Python: strings are skipped as a whole, so a "#" inside one is not a comment. */
function pythonLines(text) {
  const lines = new Set();
  const token = /("""|''')[\s\S]*?\1|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#.*|[^\s"'#]+/g;
  for (const match of text.matchAll(token)) {
    const lineStart = text.lastIndexOf('\n', match.index) + 1;
    const docstring = match[1] && text.slice(lineStart, match.index).trim() === '';
    if (match[0].startsWith('#') || docstring) continue;
    addLines(lines, text, match.index, match.index + match[0].length);
  }
  return lines.size;
}

const filled = (text) => text.split('\n').filter((line) => line.trim() !== '');

function codeLines(text, file) {
  if (file.endsWith('.py')) return pythonLines(text);
  if (file.endsWith('.css')) return filled(text.replace(/\/\*[\s\S]*?\*\//g, '')).length;
  if (file.endsWith('.sh')) return filled(text).filter((line) => !/^\s*#(?!!)/.test(line)).length;
  return scriptLines(text, file);
}

function partOf(file) {
  const rule = PARTS.find(([pattern]) => pattern.test(file));
  if (!rule) return null;
  const folder = rule[0].exec(file)[1] ?? '';
  return { name: rule[1].replace('$1', folder), kind: rule[2] };
}

const empty = () => ({ files: 0, lines: 0, codeLines: 0, characters: 0 });
function add(sum, one) {
  for (const key of Object.keys(one)) sum[key] += one[key];
}
const withTokens = (sum) => ({ ...sum, tokensEstimate: Math.round(sum.characters / 4) });

const parts = new Map();
const totals = { product: empty(), test: empty(), tools: empty(), all: empty() };
const codeOutsideTheParts = [];
const tracked = git('ls-files');

for (const file of tracked) {
  if (!CODE_FILE.test(file) || LEFT_OUT.some((pattern) => pattern.test(file))) continue;
  const part = partOf(file);
  if (!part) {
    codeOutsideTheParts.push(file);
    continue;
  }
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  const one = {
    files: 1,
    lines: text.split('\n').length - (text.endsWith('\n') ? 1 : 0),
    codeLines: codeLines(text, file),
    characters: text.length,
  };
  if (!parts.has(part.name)) parts.set(part.name, { kind: part.kind, sum: empty() });
  add(parts.get(part.name).sum, one);
  add(totals[part.kind], one);
  add(totals.all, one);
}

const dependencies = {};
for (const file of tracked.filter((name) => /(^|\/)package\.json$/.test(name))) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  const product = Object.keys(json.dependencies ?? {});
  const dev = Object.keys(json.devDependencies ?? {});
  dependencies[file] = {
    productCount: product.length,
    devCount: dev.length,
    product,
    dev,
  };
}

const result = {
  commit: git('rev-parse', 'HEAD')[0],
  parts: Object.fromEntries(
    [...parts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, { kind, sum }]) => [name, { kind, ...withTokens(sum) }]),
  ),
  totals: Object.fromEntries(Object.entries(totals).map(([kind, sum]) => [kind, withTokens(sum)])),
  codeOutsideTheParts,
  dependencies,
};
console.log(JSON.stringify(result, null, 2));
