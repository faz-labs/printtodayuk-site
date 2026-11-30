import { initializeApp, getApps, cert, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAuth, type Auth } from 'firebase-admin/auth';

if (typeof window !== 'undefined') {
  throw new Error('lib/firebaseAdmin must only be imported on the server.');
}

function stripQuotesAndComma(raw?: string): string | undefined {
  if (!raw) return undefined;
  let trimmed = raw.trim();
  if (trimmed.endsWith(',')) {
    trimmed = trimmed.slice(0, -1).trim();
  }
  while (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed || undefined;
}

/**
 * Normalizes private keys pasted into .env.local or Vercel Environment Variables
 * (handles escaped \\n / \\\\n, CRLF, surrounding quotes, space-flattened PEMs, or JSON blobs).
 */
export function normalizePrivateKey(raw?: string): string | undefined {
  const unquoted = stripQuotesAndComma(raw);
  if (!unquoted) return undefined;

  let candidate = unquoted;

  // Support pasting an entire service-account JSON object accidentally
  if (candidate.startsWith('{')) {
    try {
      const parsed = JSON.parse(candidate) as { private_key?: unknown };
      if (typeof parsed.private_key === 'string' && parsed.private_key.trim()) {
        candidate = parsed.private_key.trim();
      }
    } catch {
      // Fall through to PEM normalization
    }
  }

  candidate = candidate
    .replace(/\\r\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\\+n/g, '\n')
    .trim();

  // Repair space-flattened PEM (e.g. if UI stripped newlines into spaces)
  const pemMatch = candidate.match(
    /^(-----BEGIN [A-Z0-9 ]+-----)\s*([\s\S]+?)\s*(-----END [A-Z0-9 ]+-----)$/
  );
  if (pemMatch && !candidate.includes('\n')) {
    const [, header, body, footer] = pemMatch;
    const cleanBody = body.replace(/\s+/g, '');
    const wrapped = cleanBody.match(/.{1,64}/g)?.join('\n') || cleanBody;
    return `${header}\n${wrapped}\n${footer}\n`;
  }

  return candidate;
}

function resolveAdminCredentials() {
  const adminProjectId = stripQuotesAndComma(process.env.FIREBASE_ADMIN_PROJECT_ID);
  const publicProjectId = stripQuotesAndComma(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID);
  const projectId = adminProjectId || publicProjectId;
  const clientEmail = stripQuotesAndComma(process.env.FIREBASE_ADMIN_CLIENT_EMAIL);
  const privateKey = normalizePrivateKey(process.env.FIREBASE_ADMIN_PRIVATE_KEY);
  const projectMismatch = Boolean(
    adminProjectId && publicProjectId && adminProjectId !== publicProjectId
  );
  return { projectId, clientEmail, privateKey, projectMismatch };
}

export function hasAdminSdkCredentials(): boolean {
  const { projectId, clientEmail, privateKey } = resolveAdminCredentials();
  return Boolean(projectId && clientEmail && privateKey);
}

export const isAdminSdkConfigured = hasAdminSdkCredentials();

/**
 * Lazily initializes Firebase Admin App on first call rather than at module import time,
 * preventing malformed Vercel env vars from crashing unrelated route handlers on cold boot.
 */
export function getAdminApp(): App {
  const existing = getApps()[0];
  if (existing) {
    return existing;
  }

  const { projectId, clientEmail, privateKey, projectMismatch } = resolveAdminCredentials();
  if (!projectId || !clientEmail || !privateKey) {
    const errMsg =
      'Firebase Admin init failed: missing FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, or FIREBASE_ADMIN_PRIVATE_KEY.';
    console.error(errMsg);
    throw new Error(errMsg);
  }

  if (projectMismatch) {
    console.warn(
      'Firebase Admin init warning: project mismatch between FIREBASE_ADMIN_PROJECT_ID and NEXT_PUBLIC_FIREBASE_PROJECT_ID.'
    );
  }

  if (
    !privateKey.includes('-----BEGIN') ||
    !privateKey.includes('-----END')
  ) {
    const pemErrMsg =
      'Firebase Admin init failed: invalid FIREBASE_ADMIN_PRIVATE_KEY format (missing PEM BEGIN/END markers).';
    console.error(pemErrMsg);
    throw new Error(pemErrMsg);
  }

  try {
    return initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
    });
  } catch (err: any) {
    const rawMsg = String(err?.message || '');
    const reason = /pem|key|asn|private/i.test(rawMsg)
      ? 'invalid FIREBASE_ADMIN_PRIVATE_KEY format'
      : 'invalid service-account credentials';
    const safeMsg = `Firebase Admin init failed: ${reason}.`;
    console.error(safeMsg);
    throw new Error(safeMsg);
  }
}

export function getAdminDb(): Firestore {
  const app = getAdminApp();
  const dbId = stripQuotesAndComma(process.env.NEXT_PUBLIC_FIREBASE_FIRESTORE_DATABASE_ID);
  return dbId && dbId !== '(default)'
    ? getFirestore(app, dbId)
    : getFirestore(app);
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}
