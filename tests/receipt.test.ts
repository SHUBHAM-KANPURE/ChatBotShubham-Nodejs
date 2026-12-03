import { describe, expect, it } from 'vitest';
import { buildTestApp, createChat, sendMessage } from './helpers/test-app';

async function setup() {
  const ctx = await buildTestApp();
  const chatId = await createChat(ctx, 'alice', 'bob');
  const m1 = await sendMessage(ctx, chatId, 'alice', 'one');
  const m2 = await sendMessage(ctx, chatId, 'alice', 'two');
  const m3 = await sendMessage(ctx, chatId, 'alice', 'three');
  return { ctx, chatId, m1, m2, m3 };
}

describe('POST /chat/:chatId/message/:messageId/read', () => {
  it('creates a read receipt', async () => {
    const { ctx, chatId, m1 } = await setup();
    const res = await ctx.as('bob').post(`/chat/${chatId}/message/${m1}/read`).send({ userId: 'bob' });
    expect(res.status).toBe(200);
    expect(res.body.receipt).toMatchObject({ chatId, messageId: m1, userId: 'bob' });
    expect(ctx.receipts.receipts.size).toBe(1);
  });

  it('is idempotent: repeating keeps one receipt and the original readAt', async () => {
    const { ctx, chatId, m1 } = await setup();
    const a = await ctx.as('bob').post(`/chat/${chatId}/message/${m1}/read`).send({ userId: 'bob' });
    const b = await ctx.as('bob').post(`/chat/${chatId}/message/${m1}/read`).send({ userId: 'bob' });
    expect(b.status).toBe(200);
    expect(b.body.receipt.readAt).toBe(a.body.receipt.readAt);
    expect(ctx.receipts.receipts.size).toBe(1);
  });

  it('rejects marking your own message (400)', async () => {
    const { ctx, chatId, m1 } = await setup();
    const res = await ctx.as('alice').post(`/chat/${chatId}/message/${m1}/read`).send({ userId: 'alice' });
    expect(res.status).toBe(400);
    expect(ctx.receipts.receipts.size).toBe(0);
  });

  it('404s for a missing message, and for a message of another chat', async () => {
    const { ctx, chatId } = await setup();
    const missing = await ctx.as('bob').post(`/chat/${chatId}/message/nope/read`).send({ userId: 'bob' });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('MESSAGE_NOT_FOUND');

    const other = await createChat(ctx, 'bob', 'carol');
    const foreign = await sendMessage(ctx, other, 'carol', 'x');
    const res = await ctx.as('bob').post(`/chat/${chatId}/message/${foreign}/read`).send({ userId: 'bob' });
    expect(res.status).toBe(404);
  });

  it('403s for non-members and for impersonation', async () => {
    const { ctx, chatId, m1 } = await setup();
    const nonMember = await ctx.as('mallory').post(`/chat/${chatId}/message/${m1}/read`).send({ userId: 'mallory' });
    expect(nonMember.status).toBe(403);
    expect(nonMember.body.error.code).toBe('NOT_A_MEMBER');
    const spoof = await ctx.as('mallory').post(`/chat/${chatId}/message/${m1}/read`).send({ userId: 'bob' });
    expect(spoof.status).toBe(403);
    expect(ctx.receipts.receipts.size).toBe(0);
  });
});

describe('POST /chat/:chatId/lastseen', () => {
  it('sets the last-seen message', async () => {
    const { ctx, chatId, m2 } = await setup();
    const res = await ctx.as('bob').post(`/chat/${chatId}/lastseen`).send({ userId: 'bob', messageId: m2 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, updated: true, lastSeen: { chatId, userId: 'bob', lastSeenMessageId: m2 } });
  });

  it('moves forward but never backwards', async () => {
    const { ctx, chatId, m1, m2, m3 } = await setup();
    const post = (messageId: string) => ctx.as('bob').post(`/chat/${chatId}/lastseen`).send({ userId: 'bob', messageId });

    expect((await post(m2)).body.updated).toBe(true);
    const back = await post(m1);
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ updated: false, lastSeen: { lastSeenMessageId: m2 } });
    const same = await post(m2);
    expect(same.body).toMatchObject({ updated: false, lastSeen: { lastSeenMessageId: m2 } });
    const fwd = await post(m3);
    expect(fwd.body).toMatchObject({ updated: true, lastSeen: { lastSeenMessageId: m3 } });
  });

  it('tracks each user independently', async () => {
    const { ctx, chatId, m1, m3 } = await setup();
    await ctx.as('bob').post(`/chat/${chatId}/lastseen`).send({ userId: 'bob', messageId: m3 });
    const alice = await ctx.as('alice').post(`/chat/${chatId}/lastseen`).send({ userId: 'alice', messageId: m1 });
    expect(alice.body).toMatchObject({ updated: true, lastSeen: { lastSeenMessageId: m1 } });
  });

  it('rejects a message from another chat (404) and unknown messages', async () => {
    const { ctx, chatId } = await setup();
    const other = await createChat(ctx, 'bob', 'carol');
    const foreign = await sendMessage(ctx, other, 'carol', 'x');
    const res = await ctx.as('bob').post(`/chat/${chatId}/lastseen`).send({ userId: 'bob', messageId: foreign });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('MESSAGE_NOT_FOUND');
    expect((await ctx.as('bob').post(`/chat/${chatId}/lastseen`).send({ userId: 'bob', messageId: 'nope' })).status).toBe(404);
  });

  it('403s for non-members and impersonation; 400s on missing body fields', async () => {
    const { ctx, chatId, m1 } = await setup();
    expect((await ctx.as('mallory').post(`/chat/${chatId}/lastseen`).send({ userId: 'mallory', messageId: m1 })).status).toBe(403);
    expect((await ctx.as('mallory').post(`/chat/${chatId}/lastseen`).send({ userId: 'bob', messageId: m1 })).status).toBe(403);
    expect((await ctx.as('bob').post(`/chat/${chatId}/lastseen`).send({ userId: 'bob' })).status).toBe(400);
    expect(ctx.receipts.lastSeen.size).toBe(0);
  });
});
