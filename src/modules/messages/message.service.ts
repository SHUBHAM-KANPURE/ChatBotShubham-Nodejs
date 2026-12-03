import { AppError } from '../../utils/app-error';
import { assertActingAs } from '../../utils/authz';
import type { AuthUser } from '../../types/express';
import type { ChatService } from '../chats/chat.service';
import type { ChatRepository } from '../chats/chat.repository';
import type { MessagePage, MessageRecord, MessageStore } from './message.repository';

export class MessageService {
  constructor(
    private readonly chatService: ChatService,
    private readonly chats: ChatRepository,
    private readonly messages: MessageStore,
    private readonly logger: Pick<Console, 'error'> = console,
  ) {}

  async send(auth: AuthUser, chatId: string, senderId: string, text: string): Promise<MessageRecord> {
    assertActingAs(auth, senderId, 'senderId');
    await this.chatService.assertMember(chatId, senderId);

    const message = await this.messages.create(chatId, senderId, text);

    // Keep the chat list's "latest activity" in sync. The message is already durable, so a failure here
    // only makes list ordering stale; it must not turn a successful send into an error.
    try {
      await this.chats.touchActivity(chatId, message.createdAt);
    } catch (err) {
      this.logger.error('Failed to update chat lastActivityAt', { chatId, err });
    }
    return message;
  }

  async list(auth: AuthUser, chatId: string, limit: number, cursor?: string): Promise<MessagePage & { nextCursor: string | null }> {
    await this.chatService.assertMember(chatId, auth.userId);

    const page = await this.messages.listPage(chatId, limit, cursor);
    if (!page) throw AppError.badRequest('INVALID_CURSOR', 'The pagination cursor does not match any message in this chat');

    // Pass nextCursor back as `cursor` to load the page of older messages.
    const oldest = page.messages[0];
    return { ...page, nextCursor: page.hasMore && oldest ? oldest.id : null };
  }

  /** Only the original sender can edit, and only while the message is not deleted. */
  async edit(auth: AuthUser, chatId: string, messageId: string, text: string): Promise<MessageRecord> {
    await this.chatService.assertMember(chatId, auth.userId);
    const existing = await this.messages.findById(chatId, messageId);
    if (!existing) throw AppError.notFound('MESSAGE_NOT_FOUND', 'Message does not exist in this chat');
    if (existing.senderId !== auth.userId) throw AppError.forbidden('You can only edit your own messages');

    const result = await this.messages.edit(chatId, messageId, text);
    if (result.status === 'missing') throw AppError.notFound('MESSAGE_NOT_FOUND', 'Message does not exist in this chat');
    if (result.status === 'deleted') throw AppError.conflict('Deleted messages cannot be edited', 'MESSAGE_DELETED');
    return result.message;
  }

  /** Soft delete. Allowed for the sender, and for group admins (moderation). Idempotent. */
  async delete(auth: AuthUser, chatId: string, messageId: string): Promise<MessageRecord> {
    const chat = await this.chatService.assertMember(chatId, auth.userId);
    const existing = await this.messages.findById(chatId, messageId);
    if (!existing) throw AppError.notFound('MESSAGE_NOT_FOUND', 'Message does not exist in this chat');

    const isModerator = chat.type === 'GROUP' && chat.adminIds.includes(auth.userId);
    if (existing.senderId !== auth.userId && !isModerator) {
      throw AppError.forbidden('You can only delete your own messages');
    }
    const deleted = await this.messages.softDelete(chatId, messageId);
    if (!deleted) throw AppError.notFound('MESSAGE_NOT_FOUND', 'Message does not exist in this chat');
    return deleted;
  }
}
