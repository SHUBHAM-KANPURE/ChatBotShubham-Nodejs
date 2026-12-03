import { createApp } from './app';
import { createPrismaClient } from './config/database';
import { loadEnv } from './config/env';
import { createFirestore } from './config/firebase';
import { DevHeaderAuthProvider } from './middleware/auth.middleware';
import { PrismaChatRepository } from './modules/chats/chat.repository';
import { FirestoreMessageStore } from './modules/messages/message.repository';
import { FirestoreReceiptStore } from './modules/receipts/receipt.repository';
import { PrismaUserRepository } from './modules/users/user.repository';

function main(): void {
  const env = loadEnv();
  const prisma = createPrismaClient(env.DATABASE_URL);
  const db = createFirestore(env);

  const app = createApp({
    userRepo: new PrismaUserRepository(prisma),
    chatRepo: new PrismaChatRepository(prisma),
    messageStore: new FirestoreMessageStore(db),
    receiptStore: new FirestoreReceiptStore(db),
    authProvider: new DevHeaderAuthProvider(),
    enableUserBootstrap: env.NODE_ENV !== 'production',
  });

  const server = app.listen(env.PORT, () => {
    console.log(`Chat backend listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = (signal: string): void => {
    console.log(`${signal} received, shutting down`);
    server.close(() => {
      void prisma.$disconnect().finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
