import type { Request, RequestHandler } from 'express';
import type { AuthUser } from '../types/express';
import { AppError } from '../utils/app-error';

/**
 * Authentication seam. Implement this for your identity system (JWT, Firebase Auth ID tokens, sessions...)
 * and pass it to createApp(). Return null when the request carries no valid credentials.
 *
 * Everything downstream trusts ONLY `req.auth`; userIds in bodies/params are treated as claims
 * that must match it.
 */
export interface AuthProvider {
  authenticate(req: Request): Promise<AuthUser | null>;
}

/**
 * DEVELOPMENT ONLY. Trusts an `x-user-id` header, i.e. anyone can impersonate anyone.
 * It exists so the API can be exercised from Postman without an identity provider.
 * env.ts refuses to boot in production with this provider.
 */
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

/** Accessor that guarantees auth ran (throws 401 otherwise). */
export function currentUser(req: Request): AuthUser {
  if (!req.auth) throw AppError.unauthorized();
  return req.auth;
}
