import { describe, expect, it } from 'vitest';
import { Prisma } from '../src/generated/prisma/client';
import { toAppError } from '../src/middleware/error.middleware';
import { AppError } from '../src/utils/app-error';
import { buildTestApp, createChat } from './helpers/test-app';

describe('error mapping', () => {
  it('maps PostgreSQL connection failures to 503 DATABASE_UNAVAILABLE', () => {
    const e = new Prisma.PrismaClientKnownRequestError("Can't reach database", { code: 'P1001', clientVersion: 'test' });
    expect(toAppError(e)).toMatchObject({ statusCode: 503, code: 'DATABASE_UNAVAILABLE' });
  });
  it('maps Firestore UNAVAILABLE (gRPC 14) to 503 FIREBASE_UNAVAILABLE', () => {
    expect(toAppError(Object.assign(new Error('14 UNAVAILABLE'), { code: 14 }))).toMatchObject({
      statusCode: 503,
      code: 'FIREBASE_UNAVAILABLE',
    });
  });
  it('maps unique violations to 409', () => {
    const e = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
    expect(toAppError(e)).toMatchObject({ statusCode: 409, code: 'DUPLICATE' });
  });
  it('hides unknown errors behind a generic 500', () => {
    const mapped = toAppError(new Error('secret connection string postgres://user:pw@host'));
    expect(mapped).toMatchObject({ statusCode: 500, code: 'INTERNAL_ERROR' });
    expect(mapped.message).not.toContain('postgres');
  });
  it('passes AppError through', () => {
    const e = AppError.forbidden('no');
    expect(toAppError(e)).toBe(e);
  });
});

describe('HTTP error behaviour', () => {
  it('returns 503 with a consistent body when Firestore is down, and logs the cause', async () => {
    const ctx = await buildTestApp();
    const chatId = await createChat(ctx);
    ctx.messages.create = async () => {
      throw Object.assign(new Error('14 UNAVAILABLE: No connection established'), { code: 14 });
    };
    const res = await ctx.as('alice').post(`/chat/${chatId}/message/send`).send({ senderId: 'alice', text: 'hi' });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ success: false, error: { code: 'FIREBASE_UNAVAILABLE', message: 'Firestore is unavailable, please retry' } });
    expect(ctx.errors).toHaveLength(1);
  });

  it('returns 404 JSON for unknown routes', async () => {
    const ctx = await buildTestApp();
    const res = await ctx.as('alice').get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('exposes /health without auth', async () => {
    const ctx = await buildTestApp();
    const { default: request } = await import('supertest');
    expect((await request(ctx.app).get('/health')).status).toBe(200);
  });
});
