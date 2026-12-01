// Docker build helper (apps/api/Dockerfile, deploy-api stage): removes every package from a deployed
// node_modules that the API cannot reach through required links. pnpm also links optional peer
// dependencies that happen to be in the workspace (for example the Prisma CLI, an optional peer of
// @prisma/client, and TypeScript), which the API never loads at runtime.
// Reachable = the API's direct dependencies, then their dependencies, optionalDependencies and
// non-optional peerDependencies, recursively. Usage: node prune-unreachable.mjs /out
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('usage: node prune-unreachable.mjs <deployed folder>');
const modules = join(root, 'node_modules');
const store = join(modules, '.pnpm');

/** Direct children of a node_modules folder, including scoped packages (@scope/name). */
function entries(folder) {
  const names = [];
  for (const name of readdirSync(folder)) {
    if (name.startsWith('.')) continue;
    if (name.startsWith('@')) {
      for (const inner of readdirSync(join(folder, name))) names.push(`${name}/${inner}`);
    } else names.push(name);
  }
  return names;
}

/** The node_modules folder a package lives in (where pnpm links its dependencies as siblings). */
function siblingsOf(packageDir, name) {
  return name.includes('/') ? dirname(dirname(packageDir)) : dirname(packageDir);
}

function requiredNames(packageDir) {
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
  const optionalPeers = new Set(
    Object.entries(manifest.peerDependenciesMeta ?? {})
      .filter(([, meta]) => meta?.optional)
      .map(([name]) => name),
  );
  return [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}).filter((name) => !optionalPeers.has(name)),
  ];
}

const reachable = new Set();
const queue = entries(modules).map((name) => ({ name, path: join(modules, name) }));
while (queue.length > 0) {
  const { name, path } = queue.pop();
  if (!existsSync(path)) continue; // an optional dependency that is not installed
  const real = realpathSync(path);
  if (reachable.has(real)) continue;
  reachable.add(real);
  const siblings = siblingsOf(real, name);
  for (const dependency of requiredNames(real)) {
    queue.push({ name: dependency, path: join(siblings, dependency) });
  }
}

// A store folder (node_modules/.pnpm/<id>) stays if any package in it is reachable.
const keep = new Set([...reachable].map((path) => path.slice(store.length + 1).split(sep)[0]));
let removed = 0;
for (const id of readdirSync(store)) {
  if (id.startsWith('.') || id === 'node_modules' || keep.has(id)) continue;
  rmSync(join(store, id), { recursive: true, force: true });
  removed += 1;
}

// Links that pointed into removed folders (for example @prisma/client -> prisma) are now dangling.
let dangling = 0;
for (const id of readdirSync(store)) {
  const folder = join(store, id, 'node_modules');
  if (!existsSync(folder)) continue;
  for (const name of entries(folder)) {
    const link = join(folder, name);
    if (lstatSync(link).isSymbolicLink() && !existsSync(link)) {
      rmSync(link, { force: true });
      dangling += 1;
    }
  }
}
console.log(`prune-unreachable: removed ${removed} packages and ${dangling} dangling links`);
