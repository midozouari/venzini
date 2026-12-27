import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { Password, toValidationFailure } from '@venzini/contracts';
import { z } from 'zod';
import { VenziniError } from '../core/errors/venzini-error';
import { PASSWORD_HASH_OPTIONS } from './password-hash-options';

const NewPassword = z.strictObject({ password: Password });

/**
 * PasswordHasher (SDD 5.3.1, NFR-06, ADR-07): Argon2id with 19 MiB memory, 2 iterations, parallelism 1,
 * and a new random salt per hash. A password or hash never appears in a return value, error or log line.
 */
@Injectable()
export class PasswordHasher {
  /** A hash of a random secret, made once: verified against for unknown logins (SDD SEQ-01). */
  private dummyHash?: Promise<string>;

  /** The rule for a new password (SRS DE-01): 10 to 200 characters, else ERR-VAL-02 on `password`. */
  checkPolicy(password: string): void {
    const result = NewPassword.safeParse({ password });
    if (result.success) return;
    const failure = toValidationFailure(result.error);
    throw new VenziniError(failure.code, failure.params, { field: failure.field });
  }

  /** Checks the rule, then hashes: a PHC string `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`. */
  async hash(password: string): Promise<string> {
    this.checkPolicy(password);
    return hash(password, PASSWORD_HASH_OPTIONS);
  }

  /** True when the password matches the stored hash; a malformed hash counts as no match. */
  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await verify(passwordHash, password);
    } catch {
      return false;
    }
  }

  /**
   * The same Argon2id work as a real check, for a login that does not exist, so the response time does
   * not reveal which logins exist. Always false.
   */
  async verifyDummy(password: string): Promise<false> {
    this.dummyHash ??= hash(randomBytes(32).toString('base64url'), PASSWORD_HASH_OPTIONS);
    await this.verify(await this.dummyHash, password);
    return false;
  }
}
