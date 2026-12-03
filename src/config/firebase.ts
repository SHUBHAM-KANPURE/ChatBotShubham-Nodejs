import { readFileSync } from 'node:fs';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { Env } from './env';

interface ServiceAccountFile {
  project_id: string;
  client_email: string;
  private_key: string;
}

function isServiceAccountFile(value: unknown): value is ServiceAccountFile {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.project_id === 'string' && typeof v.client_email === 'string' && typeof v.private_key === 'string';
}

/** Initialises the Admin SDK once. Credentials come only from the environment / a file outside the repo. */
export function createFirestore(env: Env): Firestore {
  const existing: App | undefined = getApps()[0];
  if (existing) return getFirestore(existing);

  let app: App;
  if (env.FIREBASE_SERVICE_ACCOUNT_PATH) {
    const raw: unknown = JSON.parse(readFileSync(env.FIREBASE_SERVICE_ACCOUNT_PATH, 'utf8'));
    if (!isServiceAccountFile(raw)) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_PATH does not point at a valid service-account JSON file');
    }
    app = initializeApp({
      credential: cert({ projectId: raw.project_id, clientEmail: raw.client_email, privateKey: raw.private_key }),
    });
  } else if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
    app = initializeApp({
      credential: cert({
        projectId: env.FIREBASE_PROJECT_ID,
        clientEmail: env.FIREBASE_CLIENT_EMAIL,
        // .env files store the key with literal "\n" sequences.
        privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      }),
    });
  } else {
    // Emulator mode: no credentials required (env validation guarantees the project id).
    app = initializeApp({ projectId: env.FIREBASE_PROJECT_ID });
  }
  return getFirestore(app);
}
