// SessionRepository.revokeAllForUser: with a transaction of the caller, and without one.
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../core/prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import { SessionRepository } from './session.repository';

const at = new Date('2026-11-02T08:00:00Z');
const client = (count: number) => ({
  session: { updateMany: vi.fn(() => Promise.resolve({ count })) },
});

describe('SessionRepository.revokeAllForUser', () => {
  it('without a transaction it uses the ordinary connection, and says how many sessions ended', async () => {
    const prisma = client(2);
    const repository = new SessionRepository(prisma as unknown as PrismaService);
    await expect(repository.revokeAllForUser('user-1', at)).resolves.toBe(2);
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: { user_id: 'user-1', revoked_at: null },
      data: { revoked_at: at },
    });
  });

  it('with a transaction it uses only that one', async () => {
    const [prisma, tx] = [client(0), client(1)];
    const repository = new SessionRepository(prisma as unknown as PrismaService);
    const count = await repository.revokeAllForUser(
      'user-1',
      at,
      tx as unknown as Prisma.TransactionClient,
    );
    expect(count).toBe(1);
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
  });
});
