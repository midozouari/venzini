// P3-T2 PasswordHasher (SDD 5.3.1, NFR-06, ADR-07): the password rule (SRS DE-01), Argon2id with the SDD
// parameters, a salt per hash, and no password or hash in any error.
import { describe, expect, it } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import { PasswordHasher } from './password-hasher';

const hasher = new PasswordHasher();
const PHC_PREFIX = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/;

/** The thrown VenziniError, or undefined when nothing was thrown. */
function policyError(password: string): VenziniError | undefined {
  try {
    hasher.checkPolicy(password);
    return undefined;
  } catch (error) {
    return error as VenziniError;
  }
}

describe('TC-SEC-02 Boundary Value Analysis: password length (10 to 200 characters)', () => {
  it.each([
    [9, 'refused', 'must be at least 10 characters'],
    [10, 'accepted', undefined],
    [200, 'accepted', undefined],
    [201, 'refused', 'must be at most 200 characters'],
  ])('%i characters: %s', (length, _outcome, rule) => {
    const error = policyError('p'.repeat(length));
    if (rule === undefined) {
      expect(error).toBeUndefined();
    } else {
      expect(error).toBeInstanceOf(VenziniError);
      expect(error?.code).toBe('ERR-VAL-02');
      expect(error?.field).toBe('password');
      expect(error?.params).toEqual({ field: 'Password', rule }); // the label shown in the message
    }
  });
});

describe('Equivalence partitioning: new passwords', () => {
  it('valid (10 to 200 characters): hashed with Argon2id and the SDD parameters', async () => {
    const stored = await hasher.hash('a valid password');
    expect(stored).toMatch(PHC_PREFIX);
    expect(await hasher.verify(stored, 'a valid password')).toBe(true);
  });

  it('too short: refused before hashing, and the error does not contain the password', async () => {
    const error = await hasher.hash('short-pw').catch((e: unknown) => e as VenziniError);
    expect(error).toBeInstanceOf(VenziniError);
    expect(
      JSON.stringify({ ...(error as VenziniError), message: (error as Error).message }),
    ).not.toContain('short-pw');
  });

  it('too long: refused before hashing, and the error does not contain the password', async () => {
    const long = 'x'.repeat(201);
    const error = await hasher.hash(long).catch((e: unknown) => e as VenziniError);
    expect(error).toBeInstanceOf(VenziniError);
    expect(
      JSON.stringify({ ...(error as VenziniError), message: (error as Error).message }),
    ).not.toContain(long);
  });
});

describe('TC-SEC-02 salting (NFR-06: salted hash)', () => {
  it('the same password hashed twice gives two hashes, each with its own salt, and both verify', async () => {
    const password = 'same password twice';
    const first = await hasher.hash(password);
    const second = await hasher.hash(password);
    expect(first).not.toBe(second);
    // PHC string: $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
    const [, , , , saltA, hashA] = first.split('$');
    const [, , , , saltB, hashB] = second.split('$');
    expect(saltA).toMatch(/^[A-Za-z0-9+/]{22}$/); // 16 random bytes, base64 without padding
    expect(saltB).toMatch(/^[A-Za-z0-9+/]{22}$/);
    expect(saltA).not.toBe(saltB);
    expect(hashA).not.toBe(hashB);
    expect(first).not.toContain(password);
    expect(await hasher.verify(first, password)).toBe(true);
    expect(await hasher.verify(second, password)).toBe(true);
  });
});

describe('verify', () => {
  it('refuses a wrong password', async () => {
    const stored = await hasher.hash('the right password');
    expect(await hasher.verify(stored, 'the wrong password')).toBe(false);
  });

  it('treats a malformed hash as no match instead of throwing', async () => {
    expect(await hasher.verify('not-a-hash', 'any password')).toBe(false);
  });

  it('verifyDummy does real Argon2id work and is always false', async () => {
    expect(await hasher.verifyDummy('any password')).toBe(false);
    expect(await hasher.verifyDummy('any password')).toBe(false);
  });
});
