import { describe, expect, it } from 'vitest';
import { buildTestApp, createChat, createGroup, sendMessage } from './helpers/test-app';

type Member = { userId: string; role: string };
const roles = (body: { chat: { members: Member[] } }) => Object.fromEntries(body.chat.members.map((m) => [m.userId, m.role]));

describe('POST /chat/group', () => {
  it('creates a group; the creator is added automatically as ADMIN', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').post('/chat/group').send({ name: '  Team  ', memberIds: ['bob', 'carol'] });
    expect(res.status).toBe(201);
    expect(res.body.chat).toMatchObject({ type: 'GROUP', name: 'Team' });
    expect(roles(res.body)).toEqual({ alice: 'ADMIN', bob: 'MEMBER', carol: 'MEMBER' });
  });

  it('dedupes ids and ignores the creator if listed', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').post('/chat/group').send({ name: 'g', memberIds: ['bob', 'bob', 'alice'] });
    expect(res.status).toBe(201);
    expect(res.body.chat.members).toHaveLength(2);
  });

  it('rejects: empty name, no other members, only self, unknown user', async () => {
    const ctx = await buildTestApp();
    const post = (body: object) => ctx.as('alice').post('/chat/group').send(body);
    expect((await post({ name: '  ', memberIds: ['bob'] })).status).toBe(400);
    expect((await post({ name: 'g', memberIds: [] })).status).toBe(400);
    expect((await post({ name: 'g', memberIds: ['alice'] })).status).toBe(400);
    const ghost = await post({ name: 'g', memberIds: ['bob', 'ghost'] });
    expect(ghost.status).toBe(404);
    expect(ghost.body.error.code).toBe('USER_NOT_FOUND');
    expect(ctx.chats.chats.size).toBe(0);
  });

  it('groups can send/read messages and appear in the chat list with their name', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob', 'carol']);
    await sendMessage(ctx, id, 'carol', 'hi all');
    const msgs = await ctx.as('bob').get(`/chat/${id}/messages`);
    expect(msgs.body.messages[0]).toMatchObject({ senderId: 'carol', text: 'hi all' });
    const list = await ctx.as('bob').get('/user/bob/chats');
    expect(list.body.chats[0]).toMatchObject({ id, type: 'GROUP', name: 'Team', adminIds: ['alice'] });
  });
});

describe('GET /chat/:chatId', () => {
  it('returns members with roles to members only', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob']);
    const ok = await ctx.as('bob').get(`/chat/${id}`);
    expect(ok.status).toBe(200);
    expect(roles(ok.body)).toEqual({ alice: 'ADMIN', bob: 'MEMBER' });
    expect((await ctx.as('mallory').get(`/chat/${id}`)).status).toBe(403);
    expect((await ctx.as('alice').get('/chat/nope')).status).toBe(404);
  });
});

describe('PATCH /chat/:chatId (rename)', () => {
  it('admin can rename; member cannot; 1:1 chats cannot', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob']);
    const ok = await ctx.as('alice').patch(`/chat/${id}`).send({ name: 'New name' });
    expect(ok.status).toBe(200);
    expect(ok.body.chat.name).toBe('New name');

    const denied = await ctx.as('bob').patch(`/chat/${id}`).send({ name: 'x' });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('NOT_ADMIN');

    const direct = await createChat(ctx, 'alice', 'bob');
    const res = await ctx.as('alice').patch(`/chat/${direct}`).send({ name: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NOT_A_GROUP');
  });
});

describe('POST /chat/:chatId/members', () => {
  it('admin adds members; new member gets access; duplicates are ignored', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob']);
    expect((await ctx.as('carol').get(`/chat/${id}/messages`)).status).toBe(403);

    const res = await ctx.as('alice').post(`/chat/${id}/members`).send({ userIds: ['carol', 'bob', 'carol'] });
    expect(res.status).toBe(200);
    expect(res.body.chat.members).toHaveLength(3);
    expect((await ctx.as('carol').get(`/chat/${id}/messages`)).status).toBe(200);
  });

  it('rejects: non-admin, non-member, 1:1 chat, unknown user', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob']);
    const asMember = await ctx.as('bob').post(`/chat/${id}/members`).send({ userIds: ['carol'] });
    expect(asMember.status).toBe(403);
    expect(asMember.body.error.code).toBe('NOT_ADMIN');
    expect((await ctx.as('mallory').post(`/chat/${id}/members`).send({ userIds: ['carol'] })).body.error.code).toBe('NOT_A_MEMBER');

    const direct = await createChat(ctx, 'alice', 'bob');
    expect((await ctx.as('alice').post(`/chat/${direct}/members`).send({ userIds: ['carol'] })).body.error.code).toBe('NOT_A_GROUP');

    const ghost = await ctx.as('alice').post(`/chat/${id}/members`).send({ userIds: ['ghost'] });
    expect(ghost.status).toBe(404);
    expect((await ctx.as('alice').post(`/chat/${id}/members`).send({ userIds: [] })).status).toBe(400);
  });
});

describe('DELETE /chat/:chatId/members/:userId', () => {
  it('admin removes a member, who immediately loses access', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob', 'carol']);
    const res = await ctx.as('alice').delete(`/chat/${id}/members/bob`);
    expect(res.status).toBe(200);
    expect((await ctx.as('bob').get(`/chat/${id}/messages`)).status).toBe(403);
    expect((await ctx.as('bob').post(`/chat/${id}/message/send`).send({ senderId: 'bob', text: 'x' })).status).toBe(403);
  });

  it('a member can leave but cannot remove someone else', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob', 'carol']);
    const kick = await ctx.as('bob').delete(`/chat/${id}/members/carol`);
    expect(kick.status).toBe(403);
    expect(kick.body.error.code).toBe('NOT_ADMIN');
    expect((await ctx.as('bob').delete(`/chat/${id}/members/bob`)).status).toBe(200);
    expect((await ctx.as('alice').get(`/chat/${id}`)).body.chat.members).toHaveLength(2);
  });

  it('promotes the longest-standing member when the last admin leaves', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob', 'carol']);
    await ctx.as('alice').delete(`/chat/${id}/members/alice`);
    const details = await ctx.as('bob').get(`/chat/${id}`);
    expect(roles(details.body)).toEqual({ bob: 'ADMIN', carol: 'MEMBER' });
  });

  it('404s for a non-member target, 400s for the last member, 400s on 1:1 chats', async () => {
    const ctx = await buildTestApp();
    const id = await createGroup(ctx, 'alice', ['bob']);
    expect((await ctx.as('alice').delete(`/chat/${id}/members/carol`)).status).toBe(404);
    await ctx.as('alice').delete(`/chat/${id}/members/bob`);
    const last = await ctx.as('alice').delete(`/chat/${id}/members/alice`);
    expect(last.status).toBe(400);

    const direct = await createChat(ctx, 'alice', 'bob');
    expect((await ctx.as('alice').delete(`/chat/${direct}/members/bob`)).body.error.code).toBe('NOT_A_GROUP');
  });
});
