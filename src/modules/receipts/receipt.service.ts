import { AppError } from '../../utils/app-error';
import { assertActingAs } from '../../utils/authz';
import { isAfter } from '../../utils/message-order';
import type { AuthUser } from '../../types/express';
import type { ChatService } from '../chats/chat.service';
import type { MessageRecord, MessageStore } from '../messages/message.repository';
import type { LastSeen, ReadReceipt, ReceiptStore } from './receipt.repository';

export class ReceiptService {
  constructor(
    private readonly chatService: ChatService,
    private readonly messages: MessageStore,
    private readonly receipts: ReceiptStore,
  ) {}

  private async requireMessage(chatId: string, messageId: string): Promise<MessageRecord> {
    const message = await this.messages.findById(chatId, messageId);
    if (!message) throw AppError.notFound('MESSAGE_NOT_FOUND', 'Message does not exist in this chat');
    return message;
  }

  async markRead(auth: AuthUser, chatId: string, messageId: string, userId: string): Promise<ReadReceipt> {
    assertActingAs(auth, userId, 'userId');
    await this.chatService.assertMember(chatId, userId);
    const message = await this.requireMessage(chatId, messageId);
    if (message.senderId === userId) {
      throw AppError.badRequest('VALIDATION_ERROR', 'You cannot mark your own message as read');
    }
    return this.receipts.markRead(chatId, messageId, userId);
  }

  async updateLastSeen(
    auth: AuthUser,
    chatId: string,
    userId: string,
    messageId: string,
  ): Promise<{ lastSeen: LastSeen; updated: boolean }> {
    assertActingAs(auth, userId, 'userId');
    await this.chatService.assertMember(chatId, userId);
    // Also proves the message belongs to THIS chat (lookup is scoped to chats/{chatId}/messages).
    const target = await this.requireMessage(chatId, messageId);
    return this.receipts.advanceLastSeen(chatId, userId, target, isAfter, async (id) => {
      const m = await this.messages.findById(chatId, id);
      return m ? m.orderKey : null;
    });
  }
}
