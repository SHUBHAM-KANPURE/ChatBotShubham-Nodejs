import type { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '../generated/prisma/client';
import { AppError } from '../utils/app-error';
import type { ErrorBody } from '../utils/api-response';

// gRPC status codes surfaced by the Firestore SDK.
const GRPC_UNAVAILABLE_LIKE = new Set([4 /* DEADLINE_EXCEEDED */, 7 /* PERMISSION_DENIED */, 8, 14 /* UNAVAILABLE */, 16 /* UNAUTHENTICATED */]);
const PRISMA_CONNECTION_CODES = new Set(['P1000', 'P1001', 'P1002', 'P1008', 'P1017', 'P2024']);

function grpcCode(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'number') return err.code;
  return undefined;
}

function httpErrorType(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'type' in err && typeof err.type === 'string') return err.type;
  return undefined;
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return AppError.conflict('Resource already exists');
    if (PRISMA_CONNECTION_CODES.has(err.code)) {
      return new AppError(503, 'DATABASE_UNAVAILABLE', 'Database is unavailable, please retry');
    }
  }
  if (err instanceof Prisma.PrismaClientInitializationError || err instanceof Prisma.PrismaClientRustPanicError) {
    return new AppError(503, 'DATABASE_UNAVAILABLE', 'Database is unavailable, please retry');
  }

  const grpc = grpcCode(err);
  if (grpc !== undefined && GRPC_UNAVAILABLE_LIKE.has(grpc)) {
    return new AppError(503, 'FIREBASE_UNAVAILABLE', 'Firestore is unavailable, please retry');
  }

  const type = httpErrorType(err);
  if (type === 'entity.parse.failed') return AppError.badRequest('VALIDATION_ERROR', 'Request body is not valid JSON');
  if (type === 'entity.too.large') return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');

  return new AppError(500, 'INTERNAL_ERROR', 'Unexpected server error');
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(AppError.notFound('NOT_FOUND', `Route ${req.method} ${req.path} not found`));
};

export function createErrorHandler(logger: Pick<Console, 'error'> = console): ErrorRequestHandler {
  return (err, _req, res, _next) => {
    const appError = toAppError(err);
    // Log anything that is the server's fault (5xx), including the original cause. Never leak it to clients.
    if (appError.statusCode >= 500) logger.error('Request failed', err);

    const body: ErrorBody = {
      success: false,
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.details !== undefined && { details: appError.details }),
      },
    };
    res.status(appError.statusCode).json(body);
  };
}
