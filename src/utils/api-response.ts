import type { Response } from 'express';

export function sendSuccess<T extends object>(res: Response, body: T, status = 200): void {
  res.status(status).json({ success: true, ...body });
}

export interface ErrorBody {
  success: false;
  error: { code: string; message: string; details?: unknown };
}
