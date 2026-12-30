// Writes the compact copy of the trained model for the API: pnpm --filter @venzini/api copy:model
// Prints its fingerprint, which must be MODEL_SHA256 in src/forecast/model/load-model.ts.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compactModel } from './compact-model';

const FILE = join(__dirname, '../../src/forecast/model/fc-ml-1.0.0.json');
const text = compactModel();
writeFileSync(FILE, text);
process.stdout.write(
  `${FILE}: ${(text.length / 1e6).toFixed(1)} MB, sha256 ${createHash('sha256').update(text).digest('hex')}\n`,
);
