import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler';
import { validate } from '../../middleware/validate.middleware';
import type { UserController } from './user.controller';
import { listUserChatsSchema } from './user.validation';

export function userRoutes(c: UserController): Router {
  const router = Router();
  router.get('/:userId/chats', validate(listUserChatsSchema), asyncHandler(c.listChats));
  return router;
}
