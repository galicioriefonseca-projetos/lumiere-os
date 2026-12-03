/// <reference types="vite/client" />
import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, Auth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  Firestore,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import { getAnalytics, Analytics } from 'firebase/analytics';
import firebaseConfigFallback from '../../firebase-applet-config.json';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || firebaseConfigFallback?.apiKey || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || firebaseConfigFallback?.authDomain || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || firebaseConfigFallback?.projectId || '',
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || firebaseConfigFallback?.storageBucket || '',
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    firebaseConfigFallback?.messagingSenderId ||
    '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || firebaseConfigFallback?.appId || '',
  measurementId:
    import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || firebaseConfigFallback?.measurementId || '',
};

export const app: FirebaseApp | null = firebaseConfig.apiKey
  ? getApps().length === 0
    ? initializeApp(firebaseConfig)
    : getApp()
  : null;

export let auth: Auth | null = null;
try {
  if (app) {
    auth = getAuth(app);
  }
} catch (e) {
  console.error('Failed to initialize Firebase Auth:', e);
}

export let db: Firestore | null = null;
if (app) {
  try {
    db = initializeFirestore(app, {
      experimentalAutoDetectLongPolling: true,
      localCache:
        typeof window !== 'undefined'
          ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
          : memoryLocalCache(),
    });
  } catch (e) {
    console.warn('Multi-tab persistent cache unavailable, falling back to memory cache:', e);
    try {
      db = initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      });
    } catch (innerErr) {
      console.error('Failed to initialize Firestore:', innerErr);
    }
  }
}

export async function testFirestoreConnection(): Promise<void> {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'plans', 'starter'));
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes('the client is offline')) {
      console.warn('Firestore client is currently offline.');
    }
  }
}

if (typeof window !== 'undefined' && db) {
  void testFirestoreConnection();
}

export let analytics: Analytics | null = null;
try {
  analytics = typeof window !== 'undefined' && app ? getAnalytics(app) : null;
} catch (e) {
  console.warn('Analytics blocked or unsupported:', e);
}
