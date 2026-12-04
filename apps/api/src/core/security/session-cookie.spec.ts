// readCookie (SDD 6.1.2): the vz_session value from a Cookie header. Equivalence partitioning.
import { describe, expect, it } from 'vitest';
import { readCookie } from './session-cookie';

describe('readCookie: equivalence partitioning', () => {
  it.each([
    ['the only cookie', 'vz_session=abc.def.ghi', 'abc.def.ghi'],
    ['among others, with spaces', 'theme=dark;  vz_session=tok ; lang=fr', 'tok'],
    ['quoted', 'vz_session="tok"', 'tok'],
    ['percent-encoded', 'vz_session=a%2Eb', 'a.b'],
    ['the first of two', 'vz_session=one; vz_session=two', 'one'],
  ])('%s → the value', (_, header, value) => {
    expect(readCookie(header, 'vz_session')).toBe(value);
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['another cookie only', 'theme=dark'],
    ['a name that only starts the same', 'vz_session_old=tok'],
    ['an empty value', 'vz_session='],
    ['a part without "="', 'vz_session'],
    ['invalid percent-encoding', 'vz_session=%E0%A4%A'],
  ])('%s → undefined', (_, header) => {
    expect(readCookie(header, 'vz_session')).toBeUndefined();
  });
});
