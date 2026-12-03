import { describe, expect, it } from 'vitest';
import { buildTestApp, createChat, createGroup, sendMessage } from './helpers/test-app';

describe('PATCH /chat/:chatId/message/:messageId (edit)', () => {
  it('lets the sender edit; text and updatedAt change, id and createdAt do not', async () => {
    const ctx = await buildTestApp();
    const chat = await createChat(ctx);
    const id = await sendMessage(ctx, chat, 'alice', 'helo');
    const before = (await ctx.as('bob').get(`/chat/${chat}/messages`)).body.messages[0];
    expect(before.edited).toBe(false);

    const res = await ctx.as('alice').patch(`/chat/${chat}/message/${id}`).send({ text: '  hello  ' });
    expect(res.status).toBe(200);
    expect(res.body.message).toMatchObject({ id, text: 'hello', edited: true, createdAt: before.createdAt });
    expect(Date.parse(res.body.message.updatedAt)).toBeGreaterThan(Date.parse(before.createdAt));

    const after = (await ctx.as('bob').get(`/chat/${chat}/messages`)).body.messages[0];
    expect(after.text).toBe('hello');
  });

  it("403s when editing someone else's message (even a group admin)", async () => {
    const ctx = await buildTestApp();
    const chat = await createChat(ctx);
    const id = await sendMessage(ctx, chat, 'alice', 'mine');
    expect((await ctx.as('bob').patch(`/chat/${chat}/message/${id}`).send({ text: 'hijack' })).status).toBe(403);

    const group = await createGroup(ctx, 'alice', ['bob']);
    const gm = await sendMessage(ctx, group, 'bob', 'bob says');
    expect((await ctx.as('alice').patch(`/chat/${group}/message/${gm}`).send({ text: 'edited by admin' })).status).toBe(403);
  });

  it('validates text, 404s unknown messages, 403s non-members, 409s deleted messages', async () => {
    const ctx = await buildTestApp();
    const chat = await createChat(ctx);
    const id = await sendMessage(ctx, chat, 'alice', 'x');
    expect((await ctx.as('alice').patch(`/chat/${chat}/message/${id}`).send({ text: '   ' })).status).toBe(400);
    expect((await ctx.as('alice').patch(`/chat/${chat}/message/${id}`).send({ text: 'y'.repeat(4001) })).status).toBe(400);
    expect((await ctx.as('alice').patch(`/chat/${chat}/message/nope`).send({ text: 'y' })).status).toBe(404);
    expect((await ctx.as('mallory').patch(`/chat/${chat}/message/${id}`).send({ text: 'y' })).status).toBe(403);

    await ctx.as('alice').delete(`/chat/${chat}/message/${id}`);
    const res = await ctx.as('alice').patch(`/chat/${chat}/message/${id}`).send({ text: 'zombie' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('MESSAGE_DELETED');
  });

  it("cannot edit a message through another chat's URL", async () => {
    const ctx = await buildTestApp();
    const c1 = await createChat(ctx, 'alice', 'bob');
    const c2 = await createChat(ctx, 'alice', 'carol');
    const id = await sendMessage(ctx, c2, 'alice', 'in c2');
    expect((await ctx.as('alice').patch(`/chat/${c1}/message/${id}`).send({ text: 'x' })).status).toBe(404);
  });
});

describe('DELETE /chat/:chatId/message/:messageId (soft delete)', () => {
  it('sender deletes: tombstone keeps position, text is hidden and wiped in storage', async () => {
    const ctx = await buildTestApp();
    const chat = await createChat(ctx);
    await sendMessage(ctx, chat, 'alice', 'first');
    const id = await sendMessage(ctx, chat, 'alice', 'secret');
    await sendMessage(ctx, chat, 'bob', 'last');

    const res = await ctx.as('alice').delete(`/chat/${chat}/message/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatchObject({ id, text: null, edited: false });
    expect(res.body.message.deletedAt).not.toBeNull();

    const list = await ctx.as('bob').get(`/chat/${chat}/messages`);
    expect(list.body.messages.map((m: { id: string }) => m.id)).toContain(id);
    expect(list.body.messages.map((m: { text: string | null }) => m.text)).toEqual(['first', null, 'last']);
    expect(JSON.stringify(list.body)).not.toContain('secret');
    expect(ctx.messages.byChat.get(chat)!.find((m) => m.id === id)!.text).toBe('');
  });

  it('is idempotent and keeps the first deletedAt', async () => {
    const ctx = await buildTestApp();
    const chat = await createChat(ctx);
    const id = await sendMessage(ctx, chat, 'alice', 'x');
    const a = await ctx.as('alice').delete(`/chat/${chat}/message/${id}`);
    const b = await ctx.as('alice').delete(`/chat/${chat}/message/${id}`);
    expect(b.status).toBe(200);
    expect(b.body.message.deletedAt).toBe(a.body.message.deletedAt);
  });

  it('403s for non-senders in 1:1 chats and for plain group members; group admins can moderate', async () => {
    const ctx = await buildTestApp();
    const chat = await createChat(ctx);
    const id = await sendMessage(ctx, chat, 'alice', 'x');
    expect((await ctx.as('bob').delete(`/chat/${chat}/message/${id}`)).status).toBe(403);
    expect((await ctx.as('mallory').delete(`/chat/${chat}/message/${id}`)).status).toBe(403);

    const group = await createGroup(ctx, 'alice', ['bob', 'carol']);
    const gm = await sendMessage(ctx, group, 'bob', 'bob msg');
    expect((await ctx.as('carol').delete(`/chat/${group}/message/${gm}`)).status).toBe(403);
    expect((await ctx.as('alice').delete(`/chat/${group}/message/${gm}`)).status).toBe(200);
  });

  it('404s for unknown messages; chat-list preview does not leak deleted text', async () => {
    const ctx = await buildTestApp();
    const chat = await createChat(ctx);
    expect((await ctx.as('alice').delete(`/chat/${chat}/message/nope`)).status).toBe(404);
    const id = await sendMessage(ctx, chat, 'alice', 'top secret');
    await ctx.as('alice').delete(`/chat/${chat}/message/${id}`);
    const list = await ctx.as('alice').get('/user/alice/chats');
    expect(list.body.chats[0].latestMessage.text).toBeNull();
    expect(JSON.stringify(list.body)).not.toContain('top secret');
  });

  it('read receipts and last-seen still work on a deleted message position', async () => {
    const ctx = await buildTestApp();
    const chat = await createChat(ctx);
    const id = await sendMessage(ctx, chat, 'alice', 'x');
    await ctx.as('alice').delete(`/chat/${chat}/message/${id}`);
    const res = await ctx.as('bob').post(`/chat/${chat}/lastseen`).send({ userId: 'bob', messageId: id });
    expect(res.status).toBe(200);
  });
});
