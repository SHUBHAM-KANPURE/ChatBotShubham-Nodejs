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
  orderKey: string;
}

export interface MessagePage {
  messages: MessageRecord[];
  hasMore: boolean;
}

export interface MessageStore {
  create(chatId: string, senderId: string, text: string): Promise<MessageRecord>;
  findById(chatId: string, messageId: string): Promise<MessageRecord | null>;
  listPage(chatId: string, limit: number, beforeId?: string): Promise<MessagePage | null>;
  latest(chatId: string): Promise<MessageRecord | null>;
  edit(chatId: string, messageId: string, text: string): Promise<EditResult>;
  softDelete(chatId: string, messageId: string): Promise<MessageRecord | null>;
}
export type EditResult =
  | { status: 'ok'; message: MessageRecord }
  | { status: 'missing' }
  | { status: 'deleted' };
function toDate(value: unknown): Date | null {
  return value instanceof Timestamp ? value.toDate() : null;
}

// seconds + nanos + id, so ordering keeps full precision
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
    const record = toRecord(chatId, await ref.get());
    if (!record) throw new Error('Message was written but could not be read back');
    return record;
  }
  async findById(chatId: string, messageId: string): Promise<MessageRecord | null> {
    return toRecord(chatId, await this.col(chatId).doc(messageId).get());
  }

  async listPage(chatId: string, limit: number, beforeId?: string): Promise<MessagePage | null> {
    let query = this.col(chatId).orderBy('createdAt', 'desc').orderBy('__name__', 'desc');
    if (beforeId) {
      const cursorSnap = await this.col(chatId).doc(beforeId).get();
      if (!cursorSnap.exists) return null;
      query = query.startAfter(cursorSnap);
    }
    // fetch one extra row to know if there is a next page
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
      if (snap.data()?.deletedAt == null) {
        tx.update(ref, { text: '', deletedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      }
      return true;
    });
    return exists ? toRecord(chatId, await ref.get()) : null;
  }
}