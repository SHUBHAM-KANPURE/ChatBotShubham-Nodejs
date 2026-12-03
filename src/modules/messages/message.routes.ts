import { Router } from 'express';
import { asyncHandler } from '../../utils/async-handler';
import { validate } from '../../middleware/validate.middleware';
import type { MessageController } from './message.controller';
import { deleteMessageSchema, editMessageSchema, getMessagesSchema, lastSeenSchema, markReadSchema, sendMessageSchema } from './message.validation';

/** Mounted under /chat, next to the chat routes. */
export function messageRoutes(c: MessageController): Router {
  const router = Router();
  router.post('/:chatId/message/send', validate(sendMessageSchema), asyncHandler(c.send));
  router.get('/:chatId/messages', validate(getMessagesSchema), asyncHandler(c.list));
  router.post('/:chatId/message/:messageId/read', validate(markReadSchema), asyncHandler(c.markRead));
  router.post('/:chatId/lastseen', validate(lastSeenSchema), asyncHandler(c.updateLastSeen));
  // Edit / delete (bonus)
  router.patch('/:chatId/message/:messageId', validate(editMessageSchema), asyncHandler(c.edit));
  router.delete('/:chatId/message/:messageId', validate(deleteMessageSchema), asyncHandler(c.delete));
  return router;
}
