// TC-USE-02, NFR-09: every sentence of the catalogue and every message is under 25 words, with its blanks filled.
import { describe, expect, it } from 'vitest';
import { ERRORS } from './errors';
import { TEMPLATES } from './templates';

/** The longest value a blank gets in practice, when it is more than one word. */
const LONG: Record<string, string> = {
  station: 'La Marsa Corniche',
  fuel: 'Petrol 95',
  date: '05 Nov 2026',
  day: '05 Nov 2026',
  event: 'A football match',
  holiday: "New Year's Day",
  missing_input: 'weather data',
  input: 'weather data',
  litres: '34,000 L',
  need: '34,000 L',
  free: '34,000 L',
  delivered: '34,000 L',
  requested: '34,000 L',
  load: '34,000 L',
  capacity: '34,000 L',
  excess: '1,000 L of Petrol 95',
  max: '34,000 L',
  assigned: '34,000 L',
  amount: '12.5 km',
  km: '12.5 km',
  condition: 'Partly cloudy',
  field: 'Delivery day',
  rule: 'must be between 04 Nov 2026 and 10 Nov 2026',
  missing: 'no tankers, no drivers and no Petrol 95 stock',
  // Composed by the API: plan-reasons.spec.ts checks the full sentences, except the list of refused quantities,
  // which can be longer (docs/backlog.md, P8-T7).
  reason: 'x',
  constraint: 'x',
};

const texts: [string, string][] = [
  ...Object.entries(TEMPLATES),
  ...Object.entries(ERRORS).flatMap(([code, entry]): [string, string][] => [
    [code, entry.message],
    ...Object.entries('variants' in entry ? entry.variants : {}).map(
      ([name, text]): [string, string] => [`${code} ${name}`, text],
    ),
  ]),
];

describe('TC-USE-02: sentences under 25 words (NFR-09)', () => {
  it.each(texts)('%s', (_, text) => {
    const filled = text.replace(/\{(\w+)\}/g, (_blank, name: string) => LONG[name] ?? 'x');
    for (const sentence of filled.split(/(?<=[.!?])\s+/))
      expect(sentence.split(/\s+/).length, sentence).toBeLessThan(25);
  });
});
