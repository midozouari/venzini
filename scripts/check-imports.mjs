// pnpm check:imports (CI, job Web). Fails on a circular import in the API, its test helpers and the packages, and on an
// import between two modules of the API that is not in ALLOWED. Type imports count too.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

const ROOT = resolve(import.meta.dirname, '..');
const API = 'apps/api/src/';

/** Module of apps/api/src → the modules it imports (docs/sdd-deviations.md, SDD 5.4). A new import is a decision: add it here. */
const ALLOWED = {
  core: [],
  data: ['core'],
  auth: ['core'],
  admin: ['auth', 'core', 'data'],
  cost: [],
  explanation: [],
  resources: ['core', 'data'],
  forecast: ['core', 'data', 'explanation'],
  risk: ['core', 'data', 'explanation', 'forecast', 'resources'],
  routing: ['core', 'cost', 'data', 'explanation', 'forecast', 'resources', 'risk'],
  edit: ['core', 'cost', 'data', 'explanation', 'routing'],
  decision: ['core', 'cost', 'data', 'edit', 'explanation', 'resources', 'routing'],
};

const files = globSync('{packages/*/src,apps/api/{src,test,prisma}}/**/*.ts', { cwd: ROOT })
  .map((f) => f.split(sep).join('/'))
  .filter((f) => !f.startsWith(`${API}generated/`));

/** The files of this repository that a file imports. The Prisma client is generated: nothing of ours is behind it. */
function importsOf(file) {
  return ts
    .preProcessFile(readFileSync(join(ROOT, file), 'utf8'))
    .importedFiles.map((i) => i.fileName)
    .filter((name) => name.startsWith('.') && !name.includes('/generated/'))
    .map((name) => {
      const path = resolve(ROOT, dirname(file), name.replace(/\.js$/, ''));
      const found = [`${path}.ts`, join(path, 'index.ts'), path].find((p) => existsSync(p));
      if (!found) throw new Error(`${file}: ${name} was not found`);
      return relative(ROOT, found).split(sep).join('/');
    });
}

const graph = new Map(files.map((f) => [f, importsOf(f)]));
const problems = [];

const done = new Set();
function visit(file, path) {
  if (path.includes(file)) {
    problems.push(`circular import: ${[...path.slice(path.indexOf(file)), file].join(' -> ')}`);
    return;
  }
  if (done.has(file)) return;
  for (const next of graph.get(file) ?? []) visit(next, [...path, file]);
  done.add(file);
}
for (const file of files) visit(file, []);

/** The module of a product file; none for the files at the root, which put the modules together, and for the test helpers. */
function moduleOf(file) {
  if (!file.startsWith(API) || file.endsWith('.spec.ts')) return undefined;
  const [folder, inside] = file.slice(API.length).split('/');
  return inside === undefined || folder === 'testing' ? undefined : folder;
}
for (const [file, imports] of graph) {
  const from = moduleOf(file);
  if (!from) continue;
  for (const target of imports) {
    const to = target.startsWith(API) ? target.slice(API.length).split('/')[0] : target;
    if (to !== from && !ALLOWED[from]?.includes(to))
      problems.push(`${file} imports ${target}: ${from} -> ${to} is not allowed`);
  }
}

console.log(`Imports: ${files.length} files, ${[...graph.values()].flat().length} imports.`);
for (const p of problems) console.error(p);
if (problems.length > 0 || files.length === 0) process.exit(1);
