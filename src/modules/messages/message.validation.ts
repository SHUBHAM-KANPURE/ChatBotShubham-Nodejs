import { z } from 'zod';
import { idSchema } from '../chats/chat.validation';

export const MAX_MESSAGE_LENGTH = 4000;
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

/** Trim, drop control characters (keeping \n and \t), then require non-empty. Output escaping is the client's job. */
const messageText = z
  .string()
  .transform((s) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim())
  .pipe(z.string().min(1, 'Message text cannot be empty').max(MAX_MESSAGE_LENGTH, `Message text cannot exceed ${MAX_MESSAGE_LENGTH} characters`));

const chatParams = z.object({ chatId: idSchema });

export const sendMessageSchema = z.object({
  params: chatParams,
  body: z.object({ senderId: idSchema, text: messageText }),
});
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const getMessagesSchema = z.object({
  params: chatParams,
  query: z.object({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
    cursor: idSchema.optional(),
  }),
});
export type GetMessagesInput = z.infer<typeof getMessagesSchema>;

export const markReadSchema = z.object({
  params: z.object({ chatId: idSchema, messageId: idSchema }),
  body: z.object({ userId: idSchema }),
});
export type MarkReadInput = z.infer<typeof markReadSchema>;

export const lastSeenSchema = z.object({
  params: chatParams,
  body: z.object({ userId: idSchema, messageId: idSchema }),
});
export type LastSeenInput = z.infer<typeof lastSeenSchema>;

export const editMessageSchema = z.object({
  params: z.object({ chatId: idSchema, messageId: idSchema }),
  body: z.object({ text: messageText }),
});
export type EditMessageInput = z.infer<typeof editMessageSchema>;

export const deleteMessageSchema = z.object({ params: z.object({ chatId: idSchema, messageId: idSchema }) });
