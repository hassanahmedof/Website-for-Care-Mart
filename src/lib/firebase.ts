import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import localFallbackConfig from '../../firebase-applet-config.json';

export interface FirebaseClientConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

export function resolveFirebaseConfig(): FirebaseClientConfig {
  const env: Record<string, string | undefined> =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env as unknown as Record<string, string | undefined>)
      : {};

  const projectId = (
    env.VITE_FIREBASE_PROJECT_ID ||
    localFallbackConfig?.projectId ||
    ''
  ).trim();

  const firestoreDatabaseId = (
    env.VITE_FIREBASE_DATABASE_ID ||
    (localFallbackConfig as { firestoreDatabaseId?: string })?.firestoreDatabaseId ||
    ''
  ).trim();

  const apiKey = (
    env.VITE_FIREBASE_API_KEY ||
    localFallbackConfig?.apiKey ||
    ''
  ).trim();

  const authDomain = (
    env.VITE_FIREBASE_AUTH_DOMAIN ||
    localFallbackConfig?.authDomain ||
    ''
  ).trim();

  const storageBucket = (
    env.VITE_FIREBASE_STORAGE_BUCKET ||
    (localFallbackConfig as { storageBucket?: string })?.storageBucket ||
    ''
  ).trim();

  const messagingSenderId = (
    env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    (localFallbackConfig as { messagingSenderId?: string })?.messagingSenderId ||
    ''
  ).trim();

  const appId = (
    env.VITE_FIREBASE_APP_ID ||
    localFallbackConfig?.appId ||
    ''
  ).trim();

  // Fail-closed validation: Named database & project ID MUST be configured.
  if (!projectId) {
    throw new Error(
      'Configuration Error: Firebase project ID is missing. Please set VITE_FIREBASE_PROJECT_ID.'
    );
  }

  if (!firestoreDatabaseId || firestoreDatabaseId === '(default)') {
    throw new Error(
      'Configuration Error: Named Firestore database ID is required (ai-studio-36596f53-ce10-4ba0-aae2-9d7f9051d6fe). Connecting to (default) is forbidden to prevent data isolation breaches.'
    );
  }

  if (!apiKey) {
    throw new Error(
      'Configuration Error: Firebase API key is missing. Please set VITE_FIREBASE_API_KEY.'
    );
  }

  return {
    projectId,
    firestoreDatabaseId,
    apiKey,
    authDomain,
    storageBucket,
    messagingSenderId,
    appId,
  };
}

export const firebaseConfig = resolveFirebaseConfig();

export function getSafePublicConfig() {
  return {
    projectId: firebaseConfig.projectId,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
    authDomain: firebaseConfig.authDomain,
    storageBucket: firebaseConfig.storageBucket,
  };
}

const app = getApps().some((a) => a.name === '[DEFAULT]')
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      storageBucket: firebaseConfig.storageBucket,
      messagingSenderId: firebaseConfig.messagingSenderId,
      appId: firebaseConfig.appId,
    });

function initDb() {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        { experimentalAutoDetectLongPolling: true },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
}

export const db = initDb();
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
  };
  console.error('Firestore Operation Error: ', JSON.stringify(errInfo));
  throw new Error(errInfo.error);
}
