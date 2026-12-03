import 'dotenv/config';
import { z } from 'zod';

const emptyToUndefined = (v: unknown): unknown => (v === '' ? undefined : v);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

    // Firebase: provide ONE of (a) a service-account file path, (b) the three inline vars,
    // or (c) the Firestore emulator (FIRESTORE_EMULATOR_HOST + FIREBASE_PROJECT_ID).
    FIREBASE_SERVICE_ACCOUNT_PATH: z.preprocess(emptyToUndefined, z.string().optional()),
    FIREBASE_PROJECT_ID: z.preprocess(emptyToUndefined, z.string().optional()),
    FIREBASE_CLIENT_EMAIL: z.preprocess(emptyToUndefined, z.string().optional()),
    FIREBASE_PRIVATE_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
    FIRESTORE_EMULATOR_HOST: z.preprocess(emptyToUndefined, z.string().optional()),

    // Which identity mechanism to use. "dev-header" is refused in production.
    AUTH_MODE: z.enum(['dev-header']).default('dev-header'),
  })
  .superRefine((env, ctx) => {
    const hasFile = Boolean(env.FIREBASE_SERVICE_ACCOUNT_PATH);
    const hasInline = Boolean(env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY);
    const hasEmulator = Boolean(env.FIRESTORE_EMULATOR_HOST && env.FIREBASE_PROJECT_ID);
    if (!hasFile && !hasInline && !hasEmulator) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Firebase is not configured. Set FIREBASE_SERVICE_ACCOUNT_PATH, or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY, or FIRESTORE_EMULATOR_HOST + FIREBASE_PROJECT_ID.',
      });
    }
    if (env.NODE_ENV === 'production' && env.AUTH_MODE === 'dev-header') {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_MODE'],
        message: 'AUTH_MODE=dev-header is development-only. Plug a real AuthProvider (JWT etc.) before running in production.',
      });
    }
  });

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
