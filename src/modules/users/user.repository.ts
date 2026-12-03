import type { PrismaClient } from '../../generated/prisma/client';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserRepository {
  create(input: { id?: string; name: string; email: string }): Promise<UserRecord>;
  findById(id: string): Promise<UserRecord | null>;
  /** Returns the subset of `ids` that exist. */
  findExistingIds(ids: string[]): Promise<string[]>;
}

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(input: { id?: string; name: string; email: string }): Promise<UserRecord> {
    return this.prisma.user.create({ data: input });
  }

  findById(id: string): Promise<UserRecord | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async findExistingIds(ids: string[]): Promise<string[]> {
    const rows = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return rows.map((r) => r.id);
  }
}
