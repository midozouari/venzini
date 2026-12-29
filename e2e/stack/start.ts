import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compose, start } from './stack';

const folder = fileURLToPath(new URL('../test-results/', import.meta.url));

/** Removes the test stack with its data, after keeping its logs in test-results/stack.log. */
function remove() {
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}stack.log`, compose(['logs', '--no-color', '--timestamps']));
  } finally {
    // E2E_KEEP_STACK=1 leaves it running, to look at it by hand.
    if (!process.env.E2E_KEEP_STACK) compose(['down', '--volumes']);
  }
}

/** From nothing: no container and no data of an earlier run. Fails when a container is not healthy. */
export default function setup() {
  compose(['down', '--volumes']);
  const began = Date.now();
  try {
    start(true);
  } catch (error) {
    remove();
    throw error;
  }
  console.log(`The stack was built and healthy in ${Math.round((Date.now() - began) / 1000)} s.`);
  return remove;
}
