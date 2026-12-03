import 'express-serve-static-core';

export interface AuthUser {
  userId: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by auth middleware. */
    auth?: AuthUser;
    /** Set by validate middleware: the parsed { params, query, body }. */
    validated?: unknown;
  }
}
