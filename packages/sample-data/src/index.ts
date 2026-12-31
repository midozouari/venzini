// Deterministic sample-data generator (SDD 7.2, ADR-17): seed 42 builds the MVP fixtures
// and, later, the Prisma seed. Everything it produces is fake.
export { Rng, rngFor, SAMPLE_DATA_SEED } from './prng';
export { DEMO_PASSWORD } from './master';
export { Fixtures, HistoryFixture } from './schemas';
