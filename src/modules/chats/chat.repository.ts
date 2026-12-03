import { Prisma, type PrismaClient } from '../../generated/prisma/client';
import type { ChatCursor } from '../../utils/cursor';

export type ChatType = 'ONE_TO_ONE' | 'GROUP';

export interface ChatRecord {
  id: string;
  type: ChatType;
  name: string | null;
  memberIds: string[];
  adminIds: string[];
  lastActivityAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatRepository {
  findById(chatId: string): Promise<ChatRecord | null>;
  isMember(chatId: string, userId: string): Promise<boolean>;
  getOrCreateDirect(userAId: string, userBId: string): Promise<{ chat: ChatRecord; created: boolean }>;
  listForUser(userId: string, limit: number, cursor?: ChatCursor): Promise<ChatRecord[]>;
  touchActivity(chatId: string, at: Date): Promise<void>;

  createGroup(name: string, creatorId: string, otherMemberIds: string[]): Promise<ChatRecord>;
  addMembers(chatId: string, userIds: string[]): Promise<ChatRecord>;
  removeMember(chatId: string, userId: string): Promise<void>;
  rename(chatId: string, name: string): Promise<ChatRecord>;
}
export function directKeyFor(userAId: string, userBId: string): string {
  return [userAId, userBId].sort().join(':');
}
const withMembers = {
  members: { select: { userId: true, role: true }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ChatInclude;
type ChatWithMembers = Prisma.ChatGetPayload<{ include: typeof withMembers }>;
function toRecord(row: ChatWithMembers): ChatRecord {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    memberIds: row.members.map((m) => m.userId),
    adminIds: row.members.filter((m) => m.role === 'ADMIN').map((m) => m.userId),
    lastActivityAt: row.lastActivityAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}
export class PrismaChatRepository implements ChatRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(chatId: string): Promise<ChatRecord | null> {
    const row = await this.prisma.chat.findUnique({ where: { id: chatId }, include: withMembers });
    return row ? toRecord(row) : null;
  }
  async isMember(chatId: string, userId: string): Promise<boolean> {
    const row = await this.prisma.chatMember.findUnique({
      where: { chatId_userId: { chatId, userId } },
      select: { id: true },
    });
    return row !== null;
  }
  async getOrCreateDirect(userAId: string, userBId: string): Promise<{ chat: ChatRecord; created: boolean }> {
    const directKey = directKeyFor(userAId, userBId);
    const find = () => this.prisma.chat.findUnique({ where: { directKey }, include: withMembers });
    const existing = await find();
    if (existing) return { chat: toRecord(existing), created: false };

    try {
      const row = await this.prisma.chat.create({
        data: {
          type: 'ONE_TO_ONE',
          directKey,
          members: { create: [{ userId: userAId }, { userId: userBId }] },
        },
        include: withMembers,
      });
      return { chat: toRecord(row), created: true };
    } catch (e) {
      // another request created the chat first, return that one
      if (isUniqueViolation(e)) {
        const winner = await find();
        if (winner) return { chat: toRecord(winner), created: false };
      }
      throw e;
    }
  }
  async listForUser(userId: string, limit: number, cursor?: ChatCursor): Promise<ChatRecord[]> {
    const where: Prisma.ChatWhereInput = {
      members: { some: { userId } },
      ...(cursor && {
        OR: [
          { lastActivityAt: { lt: cursor.at } },
          { lastActivityAt: cursor.at, id: { lt: cursor.id } },
        ],
      }),
    };
    const rows = await this.prisma.chat.findMany({
      where,
      include: withMembers,
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toRecord);
  }
  async touchActivity(chatId: string, at: Date): Promise<void> {
    await this.prisma.chat.updateMany({
      where: { id: chatId, lastActivityAt: { lt: at } },
      data: { lastActivityAt: at },
    });
  }
  async createGroup(name: string, creatorId: string, otherMemberIds: string[]): Promise<ChatRecord> {
    const row = await this.prisma.chat.create({
      data: {
        type: 'GROUP',
        name,
        members: {
          create: [
            { userId: creatorId, role: 'ADMIN' },
            ...otherMemberIds.map((userId) => ({ userId })),
          ],
        },
      },
      include: withMembers,
    });
    return toRecord(row);
  }
  async addMembers(chatId: string, userIds: string[]): Promise<ChatRecord> {
    await this.prisma.chatMember.createMany({
      data: userIds.map((userId) => ({ chatId, userId })),
      skipDuplicates: true,
    });
    const row = await this.prisma.chat.findUniqueOrThrow({ where: { id: chatId }, include: withMembers });
    return toRecord(row);
  }
  async removeMember(chatId: string, userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const removed = await tx.chatMember.deleteMany({ where: { chatId, userId } });
      if (removed.count === 0) return;
      const admins = await tx.chatMember.count({ where: { chatId, role: 'ADMIN' } });
      if (admins > 0) return;
      const next = await tx.chatMember.findFirst({
        where: { chatId },
        orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      });
      if (next) await tx.chatMember.update({ where: { id: next.id }, data: { role: 'ADMIN' } });
    });
  }
  async rename(chatId: string, name: string): Promise<ChatRecord> {
    const row = await this.prisma.chat.update({ where: { id: chatId }, data: { name }, include: withMembers });
    return toRecord(row);
  }
}