import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { correlationId } from './correlation';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A request with the given X-Correlation-Id header and a response that records its headers. */
function call(header?: string | string[]) {
  const req = {
    headers: header === undefined ? {} : { 'x-correlation-id': header },
  } as unknown as IncomingMessage;
  const set: Record<string, string> = {};
  const res = {
    setHeader: (name: string, value: string) => {
      set[name] = value;
    },
  } as unknown as ServerResponse;
  return { id: correlationId(req, res), set };
}

describe('correlationId (SDD 5.6.1)', () => {
  it.each([
    'mido-check-001',
    'abc',
    'A.b_c:d-e',
    'x'.repeat(100),
    '6f1c2d3e-0000-4000-8000-000000000000',
  ])('keeps the safe ID %s and returns it on the response', (header) => {
    const { id, set } = call(header);
    expect(id).toBe(header);
    expect(set['X-Correlation-Id']).toBe(header);
  });

  it.each([
    ['a space', 'bad id'],
    ['a quote', 'bad"id'],
    ['a line break (log injection)', 'id\n{"level":"fatal"}'],
    ['101 characters', 'x'.repeat(101)],
    ['an empty value', ''],
    ['a slash', 'a/b'],
  ])('replaces an ID with %s by a new UUID', (_, header) => {
    const { id, set } = call(header);
    expect(id).toMatch(UUID);
    expect(id).not.toBe(header);
    expect(set['X-Correlation-Id']).toBe(id);
  });

  it('creates a UUID when no ID is sent', () => {
    const { id, set } = call();
    expect(id).toMatch(UUID);
    expect(set['X-Correlation-Id']).toBe(id);
  });

  it('replaces a repeated header (sent twice) instead of picking one', () => {
    expect(call(['one', 'two']).id).toMatch(UUID);
  });

  it('creates a different ID for every request', () => {
    expect(call().id).not.toBe(call().id);
  });
});
