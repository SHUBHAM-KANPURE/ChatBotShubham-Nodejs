import { AppError } from '../../utils/app-error';
import type { AuthUser } from '../../types/express';
import type { UserRepository } from '../users/user.repository';
import type { ChatRecord, ChatRepository } from './chat.repository';
import { MAX_GROUP_MEMBERS } from './chat.validation';

export class ChatService {
  constructor(
    private readonly chats: ChatRepository,
    private readonly users: UserRepository,
  ) {}

  async createOrGetDirectChat(
    auth: AuthUser,
    userAId: string,
    userBId: string,
  ): Promise<{ chat: ChatRecord; created: boolean }> {
    if (userAId === userBId) {
      throw AppError.badRequest('VALIDATION_ERROR', 'Cannot create a chat with the same user');
    }
    // You may only open a chat that you are part of.
    if (auth.userId !== userAId && auth.userId !== userBId) {
      throw AppError.forbidden('You can only create chats that include yourself');
    }
    const existing = new Set(await this.users.findExistingIds([userAId, userBId]));
    for (const id of [userAId, userBId]) {
      if (!existing.has(id)) throw AppError.notFound('USER_NOT_FOUND', `User ${id} does not exist`);
    }
    return this.chats.getOrCreateDirect(userAId, userBId);
  }

  /** Shared authorization check used by every chat-scoped operation. 404 if no chat, 403 if not a member. */
  async assertMember(chatId: string, userId: string): Promise<ChatRecord> {
    const chat = await this.chats.findById(chatId);
    if (!chat) throw AppError.notFound('CHAT_NOT_FOUND', 'Chat does not exist');
    if (!chat.memberIds.includes(userId)) {
      throw AppError.forbidden('You are not a member of this chat', 'NOT_A_MEMBER');
    }
    return chat;
  }

  // ------------------------------------------------------------------ groups

  private async assertUsersExist(ids: string[]): Promise<void> {
    const existing = new Set(await this.users.findExistingIds(ids));
    const missing = ids.filter((id) => !existing.has(id));
    if (missing.length > 0) {
      throw AppError.notFound('USER_NOT_FOUND', `User(s) not found: ${missing.join(', ')}`);
    }
  }

  /** Member + group + admin check for management actions. */
  private async assertGroupAdmin(chatId: string, userId: string): Promise<ChatRecord> {
    const chat = await this.assertMember(chatId, userId);
    if (chat.type !== 'GROUP') throw AppError.badRequest('NOT_A_GROUP', 'This operation is only available for group chats');
    if (!chat.adminIds.includes(userId)) throw AppError.forbidden('Only group admins can do this', 'NOT_ADMIN');
    return chat;
  }

  async createGroup(auth: AuthUser, name: string, memberIds: string[]): Promise<ChatRecord> {
    const others = [...new Set(memberIds)].filter((id) => id !== auth.userId);
    if (others.length === 0) throw AppError.badRequest('VALIDATION_ERROR', 'A group needs at least one member other than you');
    await this.assertUsersExist([auth.userId, ...others]);
    return this.chats.createGroup(name, auth.userId, others);
  }

  async getChat(auth: AuthUser, chatId: string): Promise<ChatRecord> {
    return this.assertMember(chatId, auth.userId);
  }

  async renameGroup(auth: AuthUser, chatId: string, name: string): Promise<ChatRecord> {
    await this.assertGroupAdmin(chatId, auth.userId);
    return this.chats.rename(chatId, name);
  }

  async addMembers(auth: AuthUser, chatId: string, userIds: string[]): Promise<ChatRecord> {
    const chat = await this.assertGroupAdmin(chatId, auth.userId);
    const incoming = [...new Set(userIds)].filter((id) => !chat.memberIds.includes(id));
    if (incoming.length === 0) return chat; // everyone is already in: idempotent
    if (chat.memberIds.length + incoming.length > MAX_GROUP_MEMBERS) {
      throw AppError.badRequest('VALIDATION_ERROR', `A group can have at most ${MAX_GROUP_MEMBERS} members`);
    }
    await this.assertUsersExist(incoming);
    return this.chats.addMembers(chatId, incoming);
  }

  /** Admins can remove anyone; any member can remove themselves (leave). */
  async removeMember(auth: AuthUser, chatId: string, targetUserId: string): Promise<void> {
    const chat = await this.assertMember(chatId, auth.userId);
    if (chat.type !== 'GROUP') throw AppError.badRequest('NOT_A_GROUP', 'This operation is only available for group chats');
    if (targetUserId !== auth.userId && !chat.adminIds.includes(auth.userId)) {
      throw AppError.forbidden('Only group admins can remove other members', 'NOT_ADMIN');
    }
    if (!chat.memberIds.includes(targetUserId)) {
      throw AppError.notFound('USER_NOT_FOUND', 'That user is not a member of this group');
    }
    if (chat.memberIds.length === 1) {
      throw AppError.badRequest('VALIDATION_ERROR', 'Cannot remove the last member of a group');
    }
    await this.chats.removeMember(chatId, targetUserId);
  }
}
