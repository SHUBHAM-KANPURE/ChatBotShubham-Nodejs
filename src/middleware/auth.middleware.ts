import type { Request, RequestHandler } from 'express';
import type { AuthUser } from '../types/express';
import { AppError } from '../utils/app-error';

export interface AuthProvider {
  authenticate(req: Request): Promise<AuthUser | null>;
}
export class DevHeaderAuthProvider implements AuthProvider {
  async authenticate(req: Request): Promise<AuthUser | null> {
    const header = req.header('x-user-id');
    return header && /^[A-Za-z0-9_-]{1,128}$/.test(header) ? { userId: header } : null;
  }
}
export function authMiddleware(provider: AuthProvider): RequestHandler {
  return (req, _res, next) => {
    provider
      .authenticate(req)
      .then((user) => {
        if (!user) throw AppError.unauthorized();
        req.auth = user;
        next();
      })
      .catch(next);
  };
}
export function currentUser(req: Request): AuthUser {
  if (!req.auth) throw AppError.unauthorized();
  return req.auth;
}