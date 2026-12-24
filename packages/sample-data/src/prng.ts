// Seeded pseudo-random numbers: the same seed always gives the same data (NFR-13, SDD 7.2). The generator itself
// is in contracts (random.ts).
import { hashString, Rng } from '@venzini/contracts';

/** The generator seed (SDD 7.2). */
export const SAMPLE_DATA_SEED = 42;

export { Rng };

/** One independent stream per purpose, all derived from seed 42. */
export function rngFor(...parts: (string | number)[]): Rng {
  return new Rng(hashString(`${SAMPLE_DATA_SEED}|${parts.join('|')}`));
}
