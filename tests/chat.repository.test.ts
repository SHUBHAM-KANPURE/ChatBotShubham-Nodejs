import { describe, expect, it, vi } from 'vitest';
import { Prisma, type PrismaClient } from '../src/generated/prisma/client';
import { PrismaChatRepository, directKeyFor } from '../src/modules/chats/chat.repository';

const row = (id: string) => ({
  id,
  type: 'ONE_TO_ONE' as const,
  name: null,
  directKey: 'alice:bob',
  lastActivityAt: new Date(0),
  createdAt: new Date(0),
  updatedAt: new Date(0),
  members: [{ userId: 'alice', role: 'MEMBER' as const }, { userId: 'bob', role: 'MEMBER' as const }],
});

describe('directKeyFor', () => {
  it('is order independent', () => {
    expect(directKeyFor('bob', 'alice')).toBe(directKeyFor('alice', 'bob'));
    expect(directKeyFor('a', 'b')).toBe('a:b');
  });
});

describe('PrismaChatRepository.getOrCreateDirect (race handling)', () => {
  it('returns the winner when the UNIQUE directKey constraint fires (P2002)', async () => {
    const findUnique = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(row('winner'));
    const create = vi.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }),
    );
    const prisma = { chat: { findUnique, create } } as unknown as PrismaClient;

    const result = await new PrismaChatRepository(prisma).getOrCreateDirect('bob', 'alice');
    expect(result).toMatchObject({ created: false, chat: { id: 'winner', memberIds: ['alice', 'bob'] } });
    expect(create.mock.calls[0]?.[0].data.directKey).toBe('alice:bob');
  });

  it('rethrows unrelated database errors', async () => {
    const prisma = {
      chat: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockRejectedValue(new Error('boom')) },
    } as unknown as PrismaClient;
    await expect(new PrismaChatRepository(prisma).getOrCreateDirect('a', 'b')).rejects.toThrow('boom');
  });

  it('creates chat + both memberships in a single nested write', async () => {
    const create = vi.fn().mockResolvedValue(row('new'));
    const prisma = { chat: { findUnique: vi.fn().mockResolvedValue(null), create } } as unknown as PrismaClient;
    const result = await new PrismaChatRepository(prisma).getOrCreateDirect('alice', 'bob');
    expect(result.created).toBe(true);
    expect(create.mock.calls[0]?.[0].data.members.create).toHaveLength(2);
  });
});
