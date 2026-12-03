// The sample network with the shared ALG-09 (@venzini/contracts): unit cases are in road-distance.test.ts.
import { distanceBetween } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { buildState } from './fixtures';

describe('ALG-09 on the sample road network', () => {
  it('gives a complete, symmetric matrix of 23 × 22 = 506 pairs', () => {
    const { matrix } = buildState();
    expect(matrix.unreachable).toEqual([]);
    let pairs = 0;
    for (const a of matrix.ids)
      for (const b of matrix.ids) {
        if (a === b) continue;
        pairs++;
        const ab = distanceBetween(matrix, a, b);
        expect(ab.km).toBeGreaterThan(0);
        expect(ab.minutes).toBeGreaterThan(0);
        expect(distanceBetween(matrix, b, a).km).toBe(ab.km);
      }
    expect(pairs).toBe(506);
  });
});
