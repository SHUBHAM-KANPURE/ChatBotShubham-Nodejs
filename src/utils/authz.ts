import { AppError } from './app-error';
import type { AuthUser } from '../types/express';

/** Body/param user ids are claims, not identity: they must match the authenticated user. */
export function assertActingAs(auth: AuthUser, claimedUserId: string, what: string): void {
  if (auth.userId !== claimedUserId) {
    throw AppError.forbidden(`${what} must match the authenticated user`);
  }
}
