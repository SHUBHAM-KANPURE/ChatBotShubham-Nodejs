import { AppError } from '../../utils/app-error';
import { assertActingAs } from '../../utils/authz';
import { decodeChatCursor, encodeChatCursor } from '../../utils/cursor';
import type { AuthUser } from '../../types/express';
import type { ChatRecord, ChatRepository } from '../chats/chat.repository';
import type { MessageRecord, MessageStore } from '../messages/message.repository';
import type { UserRecord, UserRepository } from './user.repository';

export interface ChatSummary {
  chat: ChatRecord;
  latestMessage: MessageRecord | null;
}

export class UserService {
  constructor(
    private readonly users: UserRepository,
    private readonly chats: ChatRepository,
    private readonly messages: MessageStore,
  ) {}

  createUser(input: { id?: string; name: string; email: string }): Promise<UserRecord> {
    return this.users.create(input);
  }

  async listChats(
    auth: AuthUser,
    userId: string,
    limit: number,
    rawCursor?: string,
  ): Promise<{ chats: ChatSummary[]; nextCursor: string | null; hasMore: boolean }> {
    assertActingAs(auth, userId, 'userId');
    if (!(await this.users.findById(userId))) throw AppError.notFound('USER_NOT_FOUND', 'User does not exist');

    const cursor = rawCursor ? decodeChatCursor(rawCursor) : undefined;
    const rows = await this.chats.listForUser(userId, limit + 1, cursor);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);

    // One bounded Firestore read per chat on the page (<= limit), in parallel.
    const chats = await Promise.all(
      page.map(async (chat) => ({ chat, latestMessage: await this.messages.latest(chat.id) })),
    );

    const last = page[page.length - 1];
    const nextCursor = hasMore && last ? encodeChatCursor({ at: last.lastActivityAt, id: last.id }) : null;
    return { chats, nextCursor, hasMore };
  }
}
