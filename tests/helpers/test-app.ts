import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../../src/app';
import { DevHeaderAuthProvider } from '../../src/middleware/auth.middleware';
import {
  FakeClock,
  InMemoryChatRepository,
  InMemoryMessageStore,
  InMemoryReceiptStore,
  InMemoryUserRepository,
} from './fakes';

export interface TestContext {
  app: Express;
  users: InMemoryUserRepository;
  chats: InMemoryChatRepository;
  messages: InMemoryMessageStore;
  receipts: InMemoryReceiptStore;
  errors: unknown[];
  /** supertest agent pre-authenticated as `userId` via the dev header. */
  as: (userId: string) => {
    post: (url: string) => request.Test;
    get: (url: string) => request.Test;
    patch: (url: string) => request.Test;
    delete: (url: string) => request.Test;
  };
}

export async function buildTestApp(userIds: string[] = ['alice', 'bob', 'carol', 'mallory']): Promise<TestContext> {
  const clock = new FakeClock();
  const users = new InMemoryUserRepository();
  const chats = new InMemoryChatRepository(clock);
  const messages = new InMemoryMessageStore(clock);
  const receipts = new InMemoryReceiptStore(clock);
  for (const id of userIds) await users.create({ id, name: id, email: `${id}@example.com` });

  const errors: unknown[] = [];
  const app = createApp({
    userRepo: users,
    chatRepo: chats,
    messageStore: messages,
    receiptStore: receipts,
    authProvider: new DevHeaderAuthProvider(),
    enableUserBootstrap: true,
    logger: { error: (...args: unknown[]) => void errors.push(args) },
  });

  return {
    app, users, chats, messages, receipts, errors,
    as: (userId) => ({
      post: (url) => request(app).post(url).set('x-user-id', userId),
      get: (url) => request(app).get(url).set('x-user-id', userId),
      patch: (url) => request(app).patch(url).set('x-user-id', userId),
      delete: (url) => request(app).delete(url).set('x-user-id', userId),
    }),
  };
}

/** Creates the alice<->bob chat and returns its id. */
export async function createChat(ctx: TestContext, a = 'alice', b = 'bob'): Promise<string> {
  const res = await ctx.as(a).post('/chat/create').send({ userAId: a, userBId: b });
  return (res.body as { chatId: string }).chatId;
}

export async function sendMessage(ctx: TestContext, chatId: string, senderId: string, text: string): Promise<string> {
  const res = await ctx.as(senderId).post(`/chat/${chatId}/message/send`).send({ senderId, text });
  return (res.body as { message: { id: string } }).message.id;
}

/** Creates a group via the API (creator becomes ADMIN) and returns its id. */
export async function createGroup(ctx: TestContext, creator: string, others: string[], name = 'Team'): Promise<string> {
  const res = await ctx.as(creator).post('/chat/group').send({ name, memberIds: others });
  return (res.body as { chat: { id: string } }).chat.id;
}
