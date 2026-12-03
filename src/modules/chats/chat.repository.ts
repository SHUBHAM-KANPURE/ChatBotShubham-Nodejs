import { Prisma, type PrismaClient } from '../../generated/prisma/client';
import type { ChatCursor } from '../../utils/cursor';

export type ChatType = 'ONE_TO_ONE' | 'GROUP';

export interface ChatRecord {
  id: string;
  type: ChatType;
  /** Group name; null for 1:1 chats. */
  name: string | null;
  /** In join order (oldest first). */
  memberIds: string[];
  /** Subset of memberIds with the ADMIN role (groups only). */
  adminIds: string[];
  lastActivityAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatRepository {
  findById(chatId: string): Promise<ChatRecord | null>;
  isMember(chatId: string, userId: string): Promise<boolean>;
  /** Atomically returns the existing 1:1 chat for the pair or creates it. Safe under concurrency. */
  getOrCreateDirect(userAId: string, userBId: string): Promise<{ chat: ChatRecord; created: boolean }>;
  /** Chats of a user, newest activity first. Returns up to `limit` rows after `cursor`. */
  listForUser(userId: string, limit: number, cursor?: ChatCursor): Promise<ChatRecord[]>;
  touchActivity(chatId: string, at: Date): Promise<void>;

  // ---- group chats ----
  /** Creates a GROUP chat. `creatorId` becomes ADMIN; `otherMemberIds` become MEMBERs. One atomic write. */
  createGroup(name: string, creatorId: string, otherMemberIds: string[]): Promise<ChatRecord>;
  /** Adds users as MEMBERs, silently skipping existing members. Returns the updated chat. */
  addMembers(chatId: string, userIds: string[]): Promise<ChatRecord>;
  /**
   * Removes a member in one transaction. If that leaves the group without an admin,
   * the longest-standing remaining member is promoted so the group is never unmanaged.
   */
  removeMember(chatId: string, userId: string): Promise<void>;
  rename(chatId: string, name: string): Promise<ChatRecord>;
}

/** Canonical key: same value for (A,B) and (B,A). Backed by a UNIQUE column. */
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
      // Nested create runs as ONE transaction: chat row + both memberships, or nothing.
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
      // A concurrent request won the race on the UNIQUE directKey: return its chat.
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
    // Only moves forward, so out-of-order sends can't rewind the chat list.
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
      skipDuplicates: true, // backed by UNIQUE(chatId, userId)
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
