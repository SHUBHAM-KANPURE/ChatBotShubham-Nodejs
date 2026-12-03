import { createPrismaClient } from '../config/database';
import { loadEnv } from '../config/env';

/** Creates three fixed demo users (ids match the Postman collection). Idempotent. */
async function main(): Promise<void> {
  const env = loadEnv();
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    const users = [
      { id: 'user_alice', name: 'Alice', email: 'alice@example.com' },
      { id: 'user_bob', name: 'Bob', email: 'bob@example.com' },
      { id: 'user_carol', name: 'Carol', email: 'carol@example.com' },
    ];
    for (const u of users) {
      await prisma.user.upsert({ where: { id: u.id }, update: {}, create: u });
    }
    console.log(`Seeded ${users.length} users`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
