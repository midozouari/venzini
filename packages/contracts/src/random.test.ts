import { describe, expect, it } from 'vitest';
import { hashString, Rng } from './random';

const first = (seed: number, n: number) => {
  const rng = new Rng(seed);
  return Array.from({ length: n }, () => rng.next());
};

describe('seeded random numbers (NFR-13)', () => {
  it('gives the same numbers for the same seed, and others for another seed', () => {
    expect(first(7, 5)).toEqual(first(7, 5));
    expect(first(7, 5)).not.toEqual(first(8, 5));
  });

  it('keeps its hash: FNV-1a reference values', () => {
    expect(hashString('')).toBe(0x811c9dc5);
    expect(hashString('a')).toBe(0xe40c292c);
    expect(hashString('foobar')).toBe(0xbf9cf968);
  });

  it('keeps int() inside its bounds, both included', () => {
    const rng = new Rng(42);
    const seen = new Set(Array.from({ length: 200 }, () => rng.int(2, 4)));
    expect([...seen].sort((a, b) => a - b)).toEqual([2, 3, 4]);
  });
});
