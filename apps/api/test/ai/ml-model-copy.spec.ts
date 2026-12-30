// P9-T5: the model the API ships is the model of ml/models. If this fails: pnpm --filter @venzini/api copy:model,
// then the new fingerprint in load-model.ts, and a new version when the trees changed.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MODEL_FILE } from '../../src/forecast/model/load-model';
import { compactModel } from './compact-model';

it('the compact copy in src/forecast/model is what ml/models gives', () => {
  expect(readFileSync(MODEL_FILE, 'utf8') === compactModel()).toBe(true);
});
