import type { ChatRecord, ChatRepository } from '../../src/modules/chats/chat.repository';
import { directKeyFor } from '../../src/modules/chats/chat.repository';
import type { EditResult, MessagePage, MessageRecord, MessageStore } from '../../src/modules/messages/message.repository';
import type { LastSeen, ReadReceipt, ReceiptStore } from '../../src/modules/receipts/receipt.repository';
import type { UserRecord, UserRepository } from '../../src/modules/users/user.repository';
import type { ChatCursor } from '../../src/utils/cursor';

/** Strictly increasing fake clock so "server timestamps" are deterministic. */
export class FakeClock {
  private t = Date.UTC(2026, 0, 1);
  tick(ms = 1000): Date {
    this.t += ms;
    return new Date(this.t);
  }
}

export class InMemoryUserRepository implements UserRepository {
  readonly users = new Map<string, UserRecord>();
  async create(input: { id?: string; name: string; email: string }): Promise<UserRecord> {
    if ([...this.users.values()].some((u) => u.email === input.email)) throw new Error('duplicate email');
    const now = new Date();
    const user: UserRecord = { id: input.id ?? `u_${this.users.size + 1}`, name: input.name, email: input.email, createdAt: now, updatedAt: now };
    this.users.set(user.id, user);
    return user;
  }
  async findById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }
  async findExistingIds(ids: string[]): Promise<string[]> {
    return ids.filter((id) => this.users.has(id));
  }
}

export class InMemoryChatRepository implements ChatRepository {
  readonly chats = new Map<string, ChatRecord>();
  readonly directKeys = new Map<string, string>(); // models the UNIQUE(directKey) constraint
  createCalls = 0;
  private seq = 0;
  constructor(private readonly clock: FakeClock) {}

  /** Test helper to create a group chat (no API for it in the mandatory scope). */
  addGroup(memberIds: string[]): ChatRecord {
    return this.insertGroup('Test group', memberIds[0]!, memberIds.slice(1));
  }
  private insertGroup(name: string, creatorId: string, others: string[]): ChatRecord {
    const now = this.clock.tick();
    const chat: ChatRecord = {
      id: `chat_${++this.seq}`, type: 'GROUP', name, memberIds: [creatorId, ...others], adminIds: [creatorId],
      lastActivityAt: now, createdAt: now, updatedAt: now,
    };
    this.chats.set(chat.id, chat);
    return chat;
  }
  async createGroup(name: string, creatorId: string, others: string[]): Promise<ChatRecord> {
    return this.insertGroup(name, creatorId, others);
  }
  async addMembers(chatId: string, userIds: string[]): Promise<ChatRecord> {
    const c = this.chats.get(chatId)!;
    for (const id of userIds) if (!c.memberIds.includes(id)) c.memberIds.push(id);
    return c;
  }
  async removeMember(chatId: string, userId: string): Promise<void> {
    const c = this.chats.get(chatId)!;
    c.memberIds = c.memberIds.filter((m) => m !== userId);
    c.adminIds = c.adminIds.filter((m) => m !== userId);
    const first = c.memberIds[0];
    if (c.adminIds.length === 0 && first) c.adminIds = [first]; // same promotion rule as the real repository
  }
  async rename(chatId: string, name: string): Promise<ChatRecord> {
    const c = this.chats.get(chatId)!;
    c.name = name;
    return c;
  }
  async findById(chatId: string): Promise<ChatRecord | null> {
    return this.chats.get(chatId) ?? null;
  }
  async isMember(chatId: string, userId: string): Promise<boolean> {
    return this.chats.get(chatId)?.memberIds.includes(userId) ?? false;
  }
  async getOrCreateDirect(a: string, b: string): Promise<{ chat: ChatRecord; created: boolean }> {
    const key = directKeyFor(a, b);
    const existingId = this.directKeys.get(key);
    if (existingId) return { chat: this.chats.get(existingId)!, created: false };
    this.createCalls++;
    const now = this.clock.tick();
    const chat: ChatRecord = { id: `chat_${++this.seq}`, type: 'ONE_TO_ONE', name: null, memberIds: [a, b], adminIds: [], lastActivityAt: now, createdAt: now, updatedAt: now };
    this.chats.set(chat.id, chat);
    this.directKeys.set(key, chat.id);
    return { chat, created: true };
  }
  async listForUser(userId: string, limit: number, cursor?: ChatCursor): Promise<ChatRecord[]> {
    return [...this.chats.values()]
      .filter((c) => c.memberIds.includes(userId))
      .sort((x, y) => y.lastActivityAt.getTime() - x.lastActivityAt.getTime() || (y.id < x.id ? -1 : 1))
      .filter((c) => !cursor || c.lastActivityAt < cursor.at || (c.lastActivityAt.getTime() === cursor.at.getTime() && c.id < cursor.id))
      .slice(0, limit);
  }
  async touchActivity(chatId: string, at: Date): Promise<void> {
    const c = this.chats.get(chatId);
    if (c && c.lastActivityAt < at) c.lastActivityAt = at;
  }
}

export class InMemoryMessageStore implements MessageStore {
  readonly byChat = new Map<string, MessageRecord[]>();
  private seq = 0;
  constructor(private readonly clock: FakeClock) {}

  private list(chatId: string): MessageRecord[] {
    let l = this.byChat.get(chatId);
    if (!l) this.byChat.set(chatId, (l = []));
    return l;
  }
  async create(chatId: string, senderId: string, text: string): Promise<MessageRecord> {
    const at = this.clock.tick();
    const id = `msg_${String(++this.seq).padStart(4, '0')}`;
    const m: MessageRecord = { id, chatId, senderId, text, createdAt: at, updatedAt: at, deletedAt: null, orderKey: `${String(at.getTime()).padStart(15, '0')}:${id}` };
    this.list(chatId).push(m);
    return m;
  }
  async findById(chatId: string, messageId: string): Promise<MessageRecord | null> {
    return this.list(chatId).find((m) => m.id === messageId) ?? null;
  }
  async listPage(chatId: string, limit: number, beforeId?: string): Promise<MessagePage | null> {
    const desc = [...this.list(chatId)].sort((a, b) => (a.orderKey < b.orderKey ? 1 : -1));
    let start = 0;
    if (beforeId) {
      const idx = desc.findIndex((m) => m.id === beforeId);
      if (idx < 0) return null;
      start = idx + 1;
    }
    const slice = desc.slice(start, start + limit + 1);
    return { hasMore: slice.length > limit, messages: slice.slice(0, limit).reverse() };
  }
  async edit(chatId: string, messageId: string, text: string): Promise<EditResult> {
    const m = this.list(chatId).find((x) => x.id === messageId);
    if (!m) return { status: 'missing' };
    if (m.deletedAt) return { status: 'deleted' };
    m.text = text;
    m.updatedAt = this.clock.tick();
    return { status: 'ok', message: m };
  }
  async softDelete(chatId: string, messageId: string): Promise<MessageRecord | null> {
    const m = this.list(chatId).find((x) => x.id === messageId);
    if (!m) return null;
    if (!m.deletedAt) {
      m.text = '';
      m.deletedAt = this.clock.tick();
      m.updatedAt = m.deletedAt;
    }
    return m;
  }
  async latest(chatId: string): Promise<MessageRecord | null> {
    const l = this.list(chatId);
    return l.length ? [...l].sort((a, b) => (a.orderKey < b.orderKey ? 1 : -1))[0]! : null;
  }
}

export class InMemoryReceiptStore implements ReceiptStore {
  readonly receipts = new Map<string, ReadReceipt>();
  readonly lastSeen = new Map<string, LastSeen>();
  constructor(private readonly clock: FakeClock) {}

  async markRead(chatId: string, messageId: string, userId: string): Promise<ReadReceipt> {
    const key = `${chatId}/${messageId}/${userId}`;
    const existing = this.receipts.get(key);
    if (existing) return existing;
    const r: ReadReceipt = { chatId, messageId, userId, readAt: this.clock.tick() };
    this.receipts.set(key, r);
    return r;
  }
  async advanceLastSeen(
    chatId: string,
    userId: string,
    target: MessageRecord,
    isNewer: (t: string, c: string) => boolean,
    orderKeyOfMessage: (id: string) => Promise<string | null>,
  ): Promise<{ lastSeen: LastSeen; updated: boolean }> {
    const key = `${chatId}/${userId}`;
    const current = this.lastSeen.get(key);
    if (current) {
      const currentKey = await orderKeyOfMessage(current.lastSeenMessageId);
      if (currentKey !== null && !isNewer(target.orderKey, currentKey)) return { lastSeen: current, updated: false };
    }
    const next: LastSeen = { chatId, userId, lastSeenMessageId: target.id, lastSeenAt: this.clock.tick() };
    this.lastSeen.set(key, next);
    return { lastSeen: next, updated: true };
  }
}
