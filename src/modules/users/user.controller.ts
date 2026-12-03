import type { Request, Response } from 'express';
import { currentUser } from '../../middleware/auth.middleware';
import { validated } from '../../middleware/validate.middleware';
import { sendSuccess } from '../../utils/api-response';
import { serializeChat } from '../../utils/serializers';
import type { UserService } from './user.service';
import { createUserSchema, listUserChatsSchema } from './user.validation';

export class UserController {
  constructor(private readonly service: UserService) {}

  listChats = async (req: Request, res: Response): Promise<void> => {
    const { params, query } = validated(req, listUserChatsSchema);
    const result = await this.service.listChats(currentUser(req), params.userId, query.limit, query.cursor);
    sendSuccess(res, {
      chats: result.chats.map((c) => serializeChat(c.chat, c.latestMessage)),
      nextCursor: result.nextCursor,
      hasMore: result.hasMore,
    });
  };

  /** Dev bootstrap only (not mounted in production). */
  create = async (req: Request, res: Response): Promise<void> => {
    const { body } = validated(req, createUserSchema);
    const user = await this.service.createUser(body);
    sendSuccess(res, { user: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt.toISOString() } }, 201);
  };
}
