import {
  FieldValue,
  Timestamp,
  type DocumentData,
  type DocumentSnapshot,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';

export interface MessageRecord {
  id: string;
  chatId: string;
  senderId: string;
  text: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  /** Exact, lexicographically sortable position (seconds.nanos:id). Date alone would lose sub-ms precision. */
  orderKey: string;
}

export interface MessagePage {
  /** Chronological (oldest -> newest). */
  messages: MessageRecord[];
  hasMore: boolean;
}

export interface MessageStore {
  create(chatId: string, senderId: string, text: string): Promise<MessageRecord>;
  findById(chatId: string, messageId: string): Promise<MessageRecord | null>;
  /**
   * Newest-first paging. With no `before`, returns the latest `limit` messages.
   * With `beforeId`, returns the `limit` messages immediately older than that message.
   * Returns null when `beforeId` does not exist in this chat (invalid cursor).
   */
  listPage(chatId: string, limit: number, beforeId?: string): Promise<MessagePage | null>;
  latest(chatId: string): Promise<MessageRecord | null>;
  /** Atomically edits text unless the message is missing or already deleted. */
  edit(chatId: string, messageId: string, text: string): Promise<EditResult>;
  /** Soft delete: sets deletedAt and wipes the stored text. Idempotent. Null if the message does not exist. */
  softDelete(chatId: string, messageId: string): Promise<MessageRecord | null>;
}

export type EditResult =
  | { status: 'ok'; message: MessageRecord }
  | { status: 'missing' }
  | { status: 'deleted' };

function toDate(value: unknown): Date | null {
  return value instanceof Timestamp ? value.toDate() : null;
}

function orderKeyOf(ts: Timestamp, id: string): string {
  return `${String(ts.seconds).padStart(12, '0')}.${String(ts.nanoseconds).padStart(9, '0')}:${id}`;
}

function toRecord(chatId: string, snap: DocumentSnapshot<DocumentData> | QueryDocumentSnapshot<DocumentData>): MessageRecord | null {
  const data = snap.data();
  if (!data) return null;
  const created: unknown = data.createdAt;
  if (!(created instanceof Timestamp) || typeof data.senderId !== 'string' || typeof data.text !== 'string') return null;
  const createdAt = created.toDate();
  return {
    id: snap.id,
    chatId,
    senderId: data.senderId,
    text: data.text,
    createdAt,
    updatedAt: toDate(data.updatedAt) ?? createdAt,
    deletedAt: toDate(data.deletedAt),
    orderKey: orderKeyOf(created, snap.id),
  };
}

export class FirestoreMessageStore implements MessageStore {
  constructor(private readonly db: Firestore) {}

  private col(chatId: string) {
    return this.db.collection('chats').doc(chatId).collection('messages');
  }

  async create(chatId: string, senderId: string, text: string): Promise<MessageRecord> {
    const ref = this.col(chatId).doc();
    await ref.set({
      senderId,
      text,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      deletedAt: null,
    });
    // Read back so the response carries the real server-assigned timestamp.
    const record = toRecord(chatId, await ref.get());
    if (!record) throw new Error('Message was written but could not be read back');
    return record;
  }

  async findById(chatId: string, messageId: string): Promise<MessageRecord | null> {
    return toRecord(chatId, await this.col(chatId).doc(messageId).get());
  }

  async listPage(chatId: string, limit: number, beforeId?: string): Promise<MessagePage | null> {
    // createdAt DESC, then document id DESC as a stable tie-break. Both are covered by the
    // automatic single-field index on createdAt; no composite index is needed.
    let query = this.col(chatId).orderBy('createdAt', 'desc').orderBy('__name__', 'desc');
    if (beforeId) {
      // Cursor by snapshot keeps full timestamp precision (no ms rounding).
      const cursorSnap = await this.col(chatId).doc(beforeId).get();
      if (!cursorSnap.exists) return null;
      query = query.startAfter(cursorSnap);
    }

    // limit + 1 tells us whether an older page exists without counting the collection.
    const snap = await query.limit(limit + 1).get();
    const hasMore = snap.docs.length > limit;
    const messages = snap.docs
      .slice(0, limit)
      .map((d) => toRecord(chatId, d))
      .filter((m): m is MessageRecord => m !== null)
      .reverse();
    return { messages, hasMore };
  }

  async latest(chatId: string): Promise<MessageRecord | null> {
    const snap = await this.col(chatId).orderBy('createdAt', 'desc').limit(1).get();
    const doc = snap.docs[0];
    return doc ? toRecord(chatId, doc) : null;
  }

  async edit(chatId: string, messageId: string, text: string): Promise<EditResult> {
    const ref = this.col(chatId).doc(messageId);
    const outcome = await this.db.runTransaction(async (tx): Promise<'ok' | 'missing' | 'deleted'> => {
      const snap = await tx.get(ref);
      if (!snap.exists) return 'missing';
      if (snap.data()?.deletedAt != null) return 'deleted';
      tx.update(ref, { text, updatedAt: FieldValue.serverTimestamp() });
      return 'ok';
    });
    if (outcome !== 'ok') return { status: outcome };
    const message = toRecord(chatId, await ref.get());
    if (!message) throw new Error('Message was updated but could not be read back');
    return { status: 'ok', message };
  }

  async softDelete(chatId: string, messageId: string): Promise<MessageRecord | null> {
    const ref = this.col(chatId).doc(messageId);
    const exists = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      // Keep the original deletedAt if it was already deleted (idempotent).
      if (snap.data()?.deletedAt == null) {
        tx.update(ref, { text: '', deletedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      }
      return true;
    });
    return exists ? toRecord(chatId, await ref.get()) : null;
  }
}
