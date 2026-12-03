import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { MessageRecord } from '../messages/message.repository';

export interface ReadReceipt {
  chatId: string;
  messageId: string;
  userId: string;
  readAt: Date;
}

export interface LastSeen {
  chatId: string;
  userId: string;
  lastSeenMessageId: string;
  lastSeenAt: Date;
}

export interface ReceiptStore {
  /** Idempotent: an existing receipt is returned untouched (the first readAt is kept). */
  markRead(chatId: string, messageId: string, userId: string): Promise<ReadReceipt>;
  /**
   * Atomically moves the user's last-seen pointer to `target`, but only if `target` is newer than the
   * current pointer. Returns the resulting pointer and whether it changed.
   */
  advanceLastSeen(
    chatId: string,
    userId: string,
    target: MessageRecord,
    isNewer: (target: string, current: string) => boolean,
    orderKeyOfMessage: (messageId: string) => Promise<string | null>,
  ): Promise<{ lastSeen: LastSeen; updated: boolean }>;
}

function requireDate(value: unknown, field: string): Date {
  if (value instanceof Timestamp) return value.toDate();
  throw new Error(`Firestore document is missing a valid ${field}`);
}

export class FirestoreReceiptStore implements ReceiptStore {
  constructor(private readonly db: Firestore) {}

  private chatRef(chatId: string) {
    return this.db.collection('chats').doc(chatId);
  }

  async markRead(chatId: string, messageId: string, userId: string): Promise<ReadReceipt> {
    const ref = this.chatRef(chatId).collection('messages').doc(messageId).collection('readReceipts').doc(userId);
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) tx.set(ref, { userId, readAt: FieldValue.serverTimestamp() });
    });
    const data = (await ref.get()).data();
    return { chatId, messageId, userId, readAt: requireDate(data?.readAt, 'readAt') };
  }

  async advanceLastSeen(
    chatId: string,
    userId: string,
    target: MessageRecord,
    isNewer: (target: string, current: string) => boolean,
    orderKeyOfMessage: (messageId: string) => Promise<string | null>,
  ): Promise<{ lastSeen: LastSeen; updated: boolean }> {
    const ref = this.chatRef(chatId).collection('lastSeen').doc(userId);

    const updated = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const currentId: unknown = snap.data()?.lastSeenMessageId;
      if (typeof currentId === 'string') {
        const currentKey = await orderKeyOfMessage(currentId);
        // If the previous pointer's message vanished, any valid target is an advance.
        if (currentKey !== null && !isNewer(target.orderKey, currentKey)) return false;
      }
      tx.set(ref, { userId, lastSeenMessageId: target.id, lastSeenAt: FieldValue.serverTimestamp() });
      return true;
    });

    const data = (await ref.get()).data();
    const lastSeenMessageId: unknown = data?.lastSeenMessageId;
    if (typeof lastSeenMessageId !== 'string') throw new Error('Last-seen document is malformed');
    return {
      updated,
      lastSeen: { chatId, userId, lastSeenMessageId, lastSeenAt: requireDate(data?.lastSeenAt, 'lastSeenAt') },
    };
  }
}
