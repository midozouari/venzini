import { resolve } from 'node:path';
import { build } from 'esbuild';

const dist = resolve(__dirname, '../../dist');
/** Beside plan-worker.js, which the API starts from its own folder. */
export const ONE_FILE = resolve(dist, 'routing/browser-tests.js');

/**
 * The built API (dist/main.js) and its libraries in one file. Loading thousands of small files takes 8 s on
 * Windows, this one takes about 1 s, and each browser test starts an API. The delivered form, with all its
 * files, is tested in the containers (e2e/stack).
 */
export const makeOneFile = () =>
  build({
    entryPoints: [resolve(dist, 'main.js')],
    outfile: ONE_FILE,
    bundle: true,
    platform: 'node',
    logLevel: 'error',
    // Native code, and optional parts of Nest that Venzini does not install.
    external: [
      '@node-rs/argon2',
      '@nestjs/microservices',
      '@nestjs/websockets',
      '@fastify/static',
      'class-transformer',
      'class-validator',
      'pg-native',
    ],
    define: { 'import.meta.url': 'fileAddress' },
    banner: { js: "const fileAddress = require('node:url').pathToFileURL(__filename).href;" },
  });
