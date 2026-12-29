import { expect, it } from 'vitest';
import { loadState } from './load-state';

const q = (data: unknown, error: Error | null, isPending = false) => ({ data, error, isPending });

it('is failed only when something needed never arrived', () => {
  expect(loadState([q(1, null), q(undefined, null, true)])).toBe('loading');
  expect(loadState([q(undefined, new Error('x')), q(undefined, null, true)])).toBe('failed');
  expect(loadState([q(1, new Error('loading again failed'))])).toBe('ready');
  expect(loadState([q(null, null)])).toBe('ready'); // "nothing yet" is an answer
});
