import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { validated } from '../../middleware/validate.middleware';
import { sendSuccess } from '../../utils/api-response';
import { serializeChatDetails } from '../../utils/serializers';
import type { ChatService } from './chat.service';
import { addMembersSchema, createChatSchema, createGroupSchema, getChatSchema, removeMemberSchema, renameGroupSchema } from './chat.validation';

export class ChatController {
  constructor(private readonly service: ChatService) {}

  create = async (req: Request, res: Response): Promise<void> => {
    const { body } = validated(req, createChatSchema);
    const { chat, created } = await this.service.createOrGetDirectChat(currentUser(req), body.userAId, body.userBId);
    sendSuccess(res, { chatId: chat.id, message: 'Chat created or retrieved successfully', created }, created ? 201 : 200);
  };

  createGroup = async (req: Request, res: Response): Promise<void> => {
    const { body } = validated(req, createGroupSchema);
    const chat = await this.service.createGroup(currentUser(req), body.name, body.memberIds);
    sendSuccess(res, { chat: serializeChatDetails(chat) }, 201);
  };

  get = async (req: Request, res: Response): Promise<void> => {
    const { params } = validated(req, getChatSchema);
    sendSuccess(res, { chat: serializeChatDetails(await this.service.getChat(currentUser(req), params.chatId)) });
  };

  rename = async (req: Request, res: Response): Promise<void> => {
    const { params, body } = validated(req, renameGroupSchema);
    sendSuccess(res, { chat: serializeChatDetails(await this.service.renameGroup(currentUser(req), params.chatId, body.name)) });
  };

  addMembers = async (req: Request, res: Response): Promise<void> => {
    const { params, body } = validated(req, addMembersSchema);
    sendSuccess(res, { chat: serializeChatDetails(await this.service.addMembers(currentUser(req), params.chatId, body.userIds)) });
  };

  removeMember = async (req: Request, res: Response): Promise<void> => {
    const { params } = validated(req, removeMemberSchema);
    await this.service.removeMember(currentUser(req), params.chatId, params.userId);
    sendSuccess(res, { message: 'Member removed' });
  };
}
