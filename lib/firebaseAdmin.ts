import { initializeApp, getApps, cert, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAuth, type Auth } from 'firebase-admin/auth';

if (typeof window !== 'undefined') {
  throw new Error('lib/firebaseAdmin must only be imported on the server.');
}

function normalizePrivateKey(raw?: string): string | undefined {
  if (!raw) return undefined;
  let trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1);
  }
  return trimmed.replace(/\\n/g, '\n').trim();
}

const projectId =
  process.env.FIREBASE_ADMIN_PROJECT_ID?.trim() ||
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL?.trim();
const privateKey = normalizePrivateKey(process.env.FIREBASE_ADMIN_PRIVATE_KEY);

export const isAdminSdkConfigured = Boolean(projectId && clientEmail && privateKey);

export function getAdminApp(): App {
  const existing = getApps()[0];
  if (existing) {
    return existing;
  }

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      'Firebase Admin SDK is not configured. Set FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, and FIREBASE_ADMIN_PRIVATE_KEY.'
    );
  }

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

export function getAdminDb(): Firestore {
  const app = getAdminApp();
  const dbId = process.env.NEXT_PUBLIC_FIREBASE_FIRESTORE_DATABASE_ID?.trim();
  return dbId && dbId !== '(default)'
    ? getFirestore(app, dbId)
    : getFirestore(app);
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

// Convenience bindings when credentials are configured in the environment.
// Remain null cleanly during Next.js build or unit tests without service account secrets.
export const adminApp: App | null = isAdminSdkConfigured ? getAdminApp() : null;
export const adminDb: Firestore | null = isAdminSdkConfigured ? getAdminDb() : null;
export const adminAuth: Auth | null = isAdminSdkConfigured ? getAdminAuth() : null;
