// P5-T1: latestSalesDate() without a database (the seeded case is in data-module.e2e-spec.ts).
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../core/prisma/prisma.service';
import { ReferenceDataRepository } from './reference-data.repository';

function repoWithLatest(saleDate: Date | null): ReferenceDataRepository {
  const prisma = {
    salesHistory: { aggregate: () => Promise.resolve({ _max: { sale_date: saleDate } }) },
  };
  return new ReferenceDataRepository(prisma as unknown as PrismaService);
}

describe('ReferenceDataRepository.latestSalesDate', () => {
  it('gives the latest sale date as a local day', async () => {
    const repo = repoWithLatest(new Date('2026-11-02T00:00:00.000Z'));
    expect(await repo.latestSalesDate()).toBe('2026-11-02');
  });

  it('gives null when there are no sales', async () => {
    expect(await repoWithLatest(null).latestSalesDate()).toBeNull();
  });
});
