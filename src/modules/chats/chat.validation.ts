import { z } from 'zod';

/** Ids are used as Firestore document ids / path segments: no slashes, bounded length. */
export const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'must contain only letters, digits, "_" or "-"');

export const createChatSchema = z.object({
  body: z
    .object({ userAId: idSchema, userBId: idSchema })
    .refine((b) => b.userAId !== b.userBId, { message: 'Cannot create a chat with the same user', path: ['userBId'] }),
});
export type CreateChatInput = z.infer<typeof createChatSchema>;

const chatIdParams = z.object({ chatId: idSchema });
export const MAX_GROUP_MEMBERS = 100;
const groupName = z.string().trim().min(1, 'Group name cannot be empty').max(100);

export const createGroupSchema = z.object({
  body: z.object({
    name: groupName,
    /** Other members. The authenticated creator is added automatically (as ADMIN). */
    memberIds: z.array(idSchema).min(1, 'A group needs at least one other member').max(MAX_GROUP_MEMBERS - 1),
  }),
});
export type CreateGroupInput = z.infer<typeof createGroupSchema>;

export const getChatSchema = z.object({ params: chatIdParams });
export const renameGroupSchema = z.object({ params: chatIdParams, body: z.object({ name: groupName }) });
export const addMembersSchema = z.object({
  params: chatIdParams,
  body: z.object({ userIds: z.array(idSchema).min(1).max(50) }),
});
export const removeMemberSchema = z.object({ params: z.object({ chatId: idSchema, userId: idSchema }) });
