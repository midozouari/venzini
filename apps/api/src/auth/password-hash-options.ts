/**
 * Argon2id parameters of the SDD (PasswordHasher, SDD 5.3.1; ADR-07; NFR-06): 19 MiB memory, 2 iterations,
 * parallelism 1. Shared by the PasswordHasher and the seed, so seeded and new hashes are alike. Every hash
 * gets its own random salt from the library; the salt is stored inside the PHC string.
 */
export const PASSWORD_HASH_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
