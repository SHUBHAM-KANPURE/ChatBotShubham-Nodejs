import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler';
import { validate } from '../../middleware/validate.middleware';
import type { ChatController } from './chat.controller';
import { addMembersSchema, createChatSchema, createGroupSchema, getChatSchema, removeMemberSchema, renameGroupSchema } from './chat.validation';

export function chatRoutes(controller: ChatController): Router {
  const router = Router();
  router.post('/create', validate(createChatSchema), asyncHandler(controller.create));
  // Group chats (bonus). Static paths first so they are never captured by /:chatId.
  router.post('/group', validate(createGroupSchema), asyncHandler(controller.createGroup));
  router.get('/:chatId', validate(getChatSchema), asyncHandler(controller.get));
  router.patch('/:chatId', validate(renameGroupSchema), asyncHandler(controller.rename));
  router.post('/:chatId/members', validate(addMembersSchema), asyncHandler(controller.addMembers));
  router.delete('/:chatId/members/:userId', validate(removeMemberSchema), asyncHandler(controller.removeMember));
  return router;
}
