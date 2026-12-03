import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { validated } from '../../middleware/validate.middleware';
import { sendSuccess } from '../../utils/api-response';
import { serializeLastSeen, serializeMessage, serializeReceipt } from '../../utils/serializers';
import type { ReceiptService } from '../receipts/receipt.service';
import type { MessageService } from './message.service';
import { deleteMessageSchema, editMessageSchema, getMessagesSchema, lastSeenSchema, markReadSchema, sendMessageSchema } from './message.validation';

export class MessageController {
  constructor(
    private readonly messages: MessageService,
    private readonly receipts: ReceiptService,
  ) {}

  send = async (req: Request, res: Response): Promise<void> => {
    const { params, body } = validated(req, sendMessageSchema);
    const message = await this.messages.send(currentUser(req), params.chatId, body.senderId, body.text);
    sendSuccess(res, { message: serializeMessage(message) }, 201);
  };

  list = async (req: Request, res: Response): Promise<void> => {
    const { params, query } = validated(req, getMessagesSchema);
    const page = await this.messages.list(currentUser(req), params.chatId, query.limit, query.cursor);
    sendSuccess(res, { messages: page.messages.map(serializeMessage), nextCursor: page.nextCursor, hasMore: page.hasMore });
  };

  markRead = async (req: Request, res: Response): Promise<void> => {
    const { params, body } = validated(req, markReadSchema);
    const receipt = await this.receipts.markRead(currentUser(req), params.chatId, params.messageId, body.userId);
    sendSuccess(res, { receipt: serializeReceipt(receipt) });
  };

  updateLastSeen = async (req: Request, res: Response): Promise<void> => {
    const { params, body } = validated(req, lastSeenSchema);
    const { lastSeen, updated } = await this.receipts.updateLastSeen(currentUser(req), params.chatId, body.userId, body.messageId);
    sendSuccess(res, { lastSeen: serializeLastSeen(lastSeen), updated });
  };

  edit = async (req: Request, res: Response): Promise<void> => {
    const { params, body } = validated(req, editMessageSchema);
    const message = await this.messages.edit(currentUser(req), params.chatId, params.messageId, body.text);
    sendSuccess(res, { message: serializeMessage(message) });
  };

  delete = async (req: Request, res: Response): Promise<void> => {
    const { params } = validated(req, deleteMessageSchema);
    const message = await this.messages.delete(currentUser(req), params.chatId, params.messageId);
    sendSuccess(res, { message: serializeMessage(message) });
  };
}
