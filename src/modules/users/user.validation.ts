import { z } from 'zod';
import { idSchema } from '../chats/chat.validation';

export const createUserSchema = z.object({
  body: z.object({
    id: idSchema.optional(),
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  }),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const listUserChatsSchema = z.object({
  params: z.object({ userId: idSchema }),
  query: z.object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().min(1).max(256).optional(),
  }),
});
export type ListUserChatsInput = z.infer<typeof listUserChatsSchema>;
