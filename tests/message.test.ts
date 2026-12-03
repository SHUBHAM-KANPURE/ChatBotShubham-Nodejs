import { describe, expect, it } from 'vitest';
import { buildTestApp, createChat, sendMessage } from './helpers/test-app';

describe('POST /chat/:chatId/message/send', () => {
  it('stores the message and returns it with id and timestamp', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    const res = await ctx.as('alice').post(`/chat/${chatId}/message/send`).send({ senderId: 'alice', text: '  Hello!  ' });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toMatchObject({ chatId, senderId: 'alice', text: 'Hello!' });
    expect(typeof res.body.message.id).toBe('string');
    expect(new Date(res.body.message.createdAt).toString()).not.toBe('Invalid Date');
    expect(ctx.messages.byChat.get(chatId)).toHaveLength(1);
  });

  it('rejects empty / whitespace / too-long text (400)', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    for (const text of ['', '   \n\t ', 'x'.repeat(4001), 42]) {
      const res = await ctx.as('alice').post(`/chat/${chatId}/message/send`).send({ senderId: 'alice', text });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(ctx.messages.byChat.get(chatId) ?? []).toHaveLength(0);
  });

  it('strips control characters', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    const res = await ctx.as('alice').post(`/chat/${chatId}/message/send`).send({ senderId: 'alice', text: 'hi\u0000\u0007 there\nline2' });
    expect(res.body.message.text).toBe('hi there\nline2');
  });

  it('404s for an unknown chat', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').post('/chat/nope/message/send').send({ senderId: 'alice', text: 'hi' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('CHAT_NOT_FOUND');
  });

  it('403s for a non-member', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    const res = await ctx.as('mallory').post(`/chat/${chatId}/message/send`).send({ senderId: 'mallory', text: 'let me in' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_A_MEMBER');
    expect(ctx.messages.byChat.get(chatId) ?? []).toHaveLength(0);
  });

  it('403s when senderId is not the authenticated user (impersonation)', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    const res = await ctx.as('mallory').post(`/chat/${chatId}/message/send`).send({ senderId: 'alice', text: 'fake' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('still succeeds if updating chat activity fails, and logs it', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    ctx.chats.touchActivity = async () => {
      throw new Error('pg down');
    };
    const res = await ctx.as('alice').post(`/chat/${chatId}/message/send`).send({ senderId: 'alice', text: 'hi' });
    expect(res.status).toBe(201);
    expect(ctx.errors).toHaveLength(1);
  });
});

describe('GET /chat/:chatId/messages', () => {
  it('returns an empty page for a chat with no history', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    const res = await ctx.as('alice').get(`/chat/${chatId}/messages`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, messages: [], hasMore: false, nextCursor: null });
  });

  it('returns messages in chronological order (oldest first)', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    await sendMessage(ctx, chatId, 'alice', 'one');
    await sendMessage(ctx, chatId, 'bob', 'two');
    await sendMessage(ctx, chatId, 'alice', 'three');
    const res = await ctx.as('bob').get(`/chat/${chatId}/messages`);
    expect(res.body.messages.map((m: { text: string }) => m.text)).toEqual(['one', 'two', 'three']);
    const times = res.body.messages.map((m: { createdAt: string }) => Date.parse(m.createdAt));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('returns the NEWEST page first (chronological inside it), then older pages via cursor', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    for (let i = 1; i <= 7; i++) await sendMessage(ctx, chatId, i % 2 ? 'alice' : 'bob', `m${i}`);

    const p1 = await ctx.as('alice').get(`/chat/${chatId}/messages?limit=3`);
    expect(p1.body.messages.map((m: { text: string }) => m.text)).toEqual(['m5', 'm6', 'm7']);
    expect(p1.body.hasMore).toBe(true);
    expect(p1.body.nextCursor).toBe(p1.body.messages[0].id);

    const p2 = await ctx.as('alice').get(`/chat/${chatId}/messages?limit=3&cursor=${p1.body.nextCursor}`);
    expect(p2.body.messages.map((m: { text: string }) => m.text)).toEqual(['m2', 'm3', 'm4']);
    expect(p2.body.hasMore).toBe(true);

    const p3 = await ctx.as('alice').get(`/chat/${chatId}/messages?limit=3&cursor=${p2.body.nextCursor}`);
    expect(p3.body.messages.map((m: { text: string }) => m.text)).toEqual(['m1']);
    expect(p3.body).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it('hasMore is false when the page exactly exhausts history', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    await sendMessage(ctx, chatId, 'alice', 'a');
    await sendMessage(ctx, chatId, 'alice', 'b');
    const res = await ctx.as('alice').get(`/chat/${chatId}/messages?limit=2`);
    expect(res.body).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it('validates limit (max 100) and rejects unknown cursors', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    for (const bad of ['limit=0', 'limit=101', 'limit=abc']) {
      expect((await ctx.as('alice').get(`/chat/${chatId}/messages?${bad}`)).status).toBe(400);
    }
    const res = await ctx.as('alice').get(`/chat/${chatId}/messages?cursor=doesNotExist`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CURSOR');
  });

  it("rejects a cursor that belongs to a different chat's message", async () => {
    const ctx = await buildTestApp();
    const c1 = await createChat(ctx, 'alice', 'bob');
    const c2 = await createChat(ctx, 'alice', 'carol');
    const foreign = await sendMessage(ctx, c2, 'alice', 'secret');
    const res = await ctx.as('alice').get(`/chat/${c1}/messages?cursor=${foreign}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CURSOR');
  });

  it('prevents non-members from reading (403) and 404s unknown chats', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    await sendMessage(ctx, chatId, 'alice', 'private');
    const denied = await ctx.as('mallory').get(`/chat/${chatId}/messages`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('NOT_A_MEMBER');
    expect(JSON.stringify(denied.body)).not.toContain('private');
    expect((await ctx.as('alice').get('/chat/nope/messages')).status).toBe(404);
  });
});
