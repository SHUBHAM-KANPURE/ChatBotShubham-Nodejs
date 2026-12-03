import { describe, expect, it } from 'vitest';
import { buildTestApp, createChat, sendMessage } from './helpers/test-app';

describe('POST /chat/create', () => {
  it('creates a new 1:1 chat', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').post('/chat/create').send({ userAId: 'alice', userBId: 'bob' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ success: true, message: 'Chat created or retrieved successfully' });
    expect(typeof res.body.chatId).toBe('string');
    expect(ctx.chats.chats.get(res.body.chatId)?.memberIds.sort()).toEqual(['alice', 'bob']);
  });

  it('returns the existing chat (200) when called again', async () => {
    const ctx = await buildTestApp();
    const first = await ctx.as('alice').post('/chat/create').send({ userAId: 'alice', userBId: 'bob' });
    const second = await ctx.as('alice').post('/chat/create').send({ userAId: 'alice', userBId: 'bob' });
    expect(second.status).toBe(200);
    expect(second.body.chatId).toBe(first.body.chatId);
  });

  it('treats (A,B) and (B,A) as the same chat, regardless of who asks', async () => {
    const ctx = await buildTestApp();
    const ab = await ctx.as('alice').post('/chat/create').send({ userAId: 'alice', userBId: 'bob' });
    const ba = await ctx.as('bob').post('/chat/create').send({ userAId: 'bob', userBId: 'alice' });
    expect(ba.body.chatId).toBe(ab.body.chatId);
    expect(ctx.chats.chats.size).toBe(1);
  });

  it('does not create duplicates under concurrent requests', async () => {
    const ctx = await buildTestApp();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        i % 2 === 0
          ? ctx.as('alice').post('/chat/create').send({ userAId: 'alice', userBId: 'bob' })
          : ctx.as('bob').post('/chat/create').send({ userAId: 'bob', userBId: 'alice' }),
      ),
    );
    expect(new Set(results.map((r) => r.body.chatId)).size).toBe(1);
    expect(ctx.chats.chats.size).toBe(1);
  });

  it('rejects a chat with yourself (400)', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').post('/chat/create').send({ userAId: 'alice', userBId: 'alice' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('404s when a user does not exist', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').post('/chat/create').send({ userAId: 'alice', userBId: 'ghost' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('USER_NOT_FOUND');
  });

  it('403s when the caller is neither user (cannot create chats for others)', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('mallory').post('/chat/create').send({ userAId: 'alice', userBId: 'bob' });
    expect(res.status).toBe(403);
    expect(ctx.chats.chats.size).toBe(0);
  });

  it('400s on missing fields / bad JSON', async () => {
    const ctx = await buildTestApp();
    const missing = await ctx.as('alice').post('/chat/create').send({ userAId: 'alice' });
    expect(missing.status).toBe(400);
    expect(missing.body.error.details[0].path).toBe('body.userBId');

    const badJson = await ctx.as('alice').post('/chat/create').set('content-type', 'application/json').send('{nope');
    expect(badJson.status).toBe(400);
  });

  it('401s without credentials', async () => {
    const ctx = await buildTestApp();
    const { default: request } = await import('supertest');
    const res = await request(ctx.app).post('/chat/create').send({ userAId: 'alice', userBId: 'bob' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
});

describe('GET /user/:userId/chats', () => {
  it('returns an empty list for a user with no chats', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').get('/user/alice/chats');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, chats: [], hasMore: false, nextCursor: null });
  });

  it('lists chats with member ids, type, and latest-message preview, newest activity first', async () => {
    const ctx = await buildTestApp();
    const withBob = await createChat(ctx, 'alice', 'bob');
    const withCarol = await createChat(ctx, 'alice', 'carol');
    await sendMessage(ctx, withBob, 'bob', 'older');
    await sendMessage(ctx, withCarol, 'alice', 'newest');
    await createChat(ctx, 'bob', 'carol'); // not alice's

    const res = await ctx.as('alice').get('/user/alice/chats');
    expect(res.status).toBe(200);
    expect(res.body.chats.map((c: { id: string }) => c.id)).toEqual([withCarol, withBob]);
    expect(res.body.chats[0]).toMatchObject({
      type: 'ONE_TO_ONE',
      memberIds: expect.arrayContaining(['alice', 'carol']),
      latestMessage: { senderId: 'alice', text: 'newest' },
    });
    expect(res.body.chats[0]).toHaveProperty('createdAt');
    expect(res.body.chats[0]).toHaveProperty('updatedAt');
  });

  it('shows latestMessage null for a chat with no messages', async () => {
    const ctx = await buildTestApp();
    await createChat(ctx);
    const res = await ctx.as('alice').get('/user/alice/chats');
    expect(res.body.chats[0].latestMessage).toBeNull();
  });

  it('paginates with a cursor without repeats or gaps', async () => {
    const ctx = await buildTestApp();
    const ids: string[] = [];
    for (const other of ['bob', 'carol', 'mallory']) ids.push(await createChat(ctx, 'alice', other));
    ids.push(ctx.chats.addGroup(['alice', 'bob']).id);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/user/alice/chats?limit=3${cursor ? `&cursor=${cursor}` : ''}`;
      const res = await ctx.as('alice').get(url);
      expect(res.status).toBe(200);
      seen.push(...res.body.chats.map((c: { id: string }) => c.id));
      cursor = res.body.nextCursor;
      pages++;
    } while (cursor);

    expect(pages).toBe(2);
    expect(seen).toHaveLength(4);
    expect(new Set(seen)).toEqual(new Set(ids));
    expect(seen[0]).toBe(ids[3]); // most recently created = newest activity
  });

  it('400s on a garbage cursor', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').get('/user/alice/chats?cursor=%25%25%25');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CURSOR');
  });

  it("403s when listing someone else's chats", async () => {
    const ctx = await buildTestApp();
    await createChat(ctx);
    const res = await ctx.as('mallory').get('/user/alice/chats');
    expect(res.status).toBe(403);
  });

  it('404s for an authenticated user that does not exist', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('ghost').get('/user/ghost/chats');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('USER_NOT_FOUND');
  });
});
