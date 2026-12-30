// Loads the trained model once, when the API starts and outside the pure engines (P9-T5). The file is a
// compact copy of ml/models, written by `pnpm --filter @venzini/api copy:model`; its fingerprint is fixed
// here, so a missing, changed or damaged file stops the API with a clear message instead of a wrong forecast.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildModel, ML_VERSION, type MlModel, type ModelFile } from '../engine/ml/ml-model';

export const MODEL_FILE = join(__dirname, `${ML_VERSION}.json`);
/** SHA-256 of the file. Another file is another model, so it needs a new version. */
export const MODEL_SHA256 = '75e6aa0f9542b321d7591d2ca7b7b7c150ece0e835285e2306281e43a530b596';

export function loadModel(file: string = MODEL_FILE): MlModel {
  const problem = (what: string) =>
    new Error(
      `The forecast model file ${file} ${what}. Restore it with "pnpm --filter @venzini/api copy:model", or set FORECAST_ENGINE=formula to run without the model.`,
    );
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw problem('is missing or cannot be read');
  }
  if (createHash('sha256').update(text).digest('hex') !== MODEL_SHA256)
    throw problem('is damaged or is another version');
  return buildModel(JSON.parse(text) as ModelFile);
}
