export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_CURSOR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_A_MEMBER'
  | 'NOT_A_GROUP'
  | 'NOT_ADMIN'
  | 'MESSAGE_DELETED'
  | 'USER_NOT_FOUND'
  | 'CHAT_NOT_FOUND'
  | 'MESSAGE_NOT_FOUND'
  | 'NOT_FOUND'
  | 'DUPLICATE'
  | 'PAYLOAD_TOO_LARGE'
  | 'DATABASE_UNAVAILABLE'
  | 'FIREBASE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(code: ErrorCode, message: string, details?: unknown): AppError {
    return new AppError(400, code, message, details);
  }
  static unauthorized(message = 'Authentication required'): AppError {
    return new AppError(401, 'UNAUTHORIZED', message);
  }
  static forbidden(message: string, code: ErrorCode = 'FORBIDDEN'): AppError {
    return new AppError(403, code, message);
  }
  static notFound(code: ErrorCode, message: string): AppError {
    return new AppError(404, code, message);
  }
  static conflict(message: string, code: ErrorCode = 'DUPLICATE'): AppError {
    return new AppError(409, code, message);
  }
}
