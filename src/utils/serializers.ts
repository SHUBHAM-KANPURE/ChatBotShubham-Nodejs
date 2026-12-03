import type { ChatRecord } from '../modules/chats/chat.repository';
import type { MessageRecord } from '../modules/messages/message.repository';
import type { LastSeen, ReadReceipt } from '../modules/receipts/receipt.repository';

export const serializeMessage = (m: MessageRecord) => ({
  id: m.id,
  chatId: m.chatId,
  senderId: m.senderId,
  // Deleted messages stay in the timeline as tombstones; their content is never returned.
  text: m.deletedAt ? null : m.text,
  edited: m.deletedAt === null && m.updatedAt.getTime() > m.createdAt.getTime(),
  createdAt: m.createdAt.toISOString(),
  updatedAt: m.updatedAt.toISOString(),
  deletedAt: m.deletedAt ? m.deletedAt.toISOString() : null,
});

export const serializeReceipt = (r: ReadReceipt) => ({
  chatId: r.chatId,
  messageId: r.messageId,
  userId: r.userId,
  readAt: r.readAt.toISOString(),
});

export const serializeLastSeen = (l: LastSeen) => ({
  chatId: l.chatId,
  userId: l.userId,
  lastSeenMessageId: l.lastSeenMessageId,
  lastSeenAt: l.lastSeenAt.toISOString(),
});

export const serializeChat = (c: ChatRecord, latest: MessageRecord | null) => ({
  id: c.id,
  type: c.type,
  name: c.name,
  memberIds: c.memberIds,
  adminIds: c.adminIds,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
  lastActivityAt: c.lastActivityAt.toISOString(),
  latestMessage: latest
    ? { id: latest.id, senderId: latest.senderId, text: latest.deletedAt ? null : latest.text.slice(0, 100), createdAt: latest.createdAt.toISOString() }
    : null,
});

export const serializeChatDetails = (c: ChatRecord) => ({
  id: c.id,
  type: c.type,
  name: c.name,
  members: c.memberIds.map((userId) => ({ userId, role: c.adminIds.includes(userId) ? 'ADMIN' : 'MEMBER' })),
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});
