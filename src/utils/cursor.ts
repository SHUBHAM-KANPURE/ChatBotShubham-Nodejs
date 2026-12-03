import { AppError } from './app-error';

/** Opaque keyset cursor for the chat list: (lastActivityAt, id). */
export interface ChatCursor {
  at: Date;
  id: string;
}

export function encodeChatCursor(c: ChatCursor): string {
  return Buffer.from(`${c.at.toISOString()}|${c.id}`, 'utf8').toString('base64url');
}

export function decodeChatCursor(raw: string): ChatCursor {
  const invalid = (): never => {
    throw AppError.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
  };
  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  const sep = decoded.indexOf('|');
  if (sep < 1) return invalid();
  const at = new Date(decoded.slice(0, sep));
  const id = decoded.slice(sep + 1);
  if (Number.isNaN(at.getTime()) || id.length === 0) return invalid();
  return { at, id };
}
