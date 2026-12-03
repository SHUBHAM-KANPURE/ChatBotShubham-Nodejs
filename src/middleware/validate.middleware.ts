import type { Request, RequestHandler } from 'express';
import type { z } from 'zod';
import { AppError } from '../utils/app-error';

/** Validates { params, query, body } against a Zod schema and stores the parsed result on req.validated. */
export function validate(schema: z.ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse({ params: req.params, query: req.query, body: req.body });
    if (!result.success) {
      const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      next(AppError.badRequest('VALIDATION_ERROR', 'Invalid request data', details));
      return;
    }
    req.validated = result.data;
    next();
  };
}

/** Typed accessor for what validate() stored. The schema passed here must be the one used on the route. */
export function validated<S extends z.ZodType>(req: Request, _schema: S): z.output<S> {
  return req.validated as z.output<S>;
}
