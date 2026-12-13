import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  enableNetwork,
  disableNetwork,
  collection,
  doc,
  CACHE_SIZE_UNLIMITED,
  type CollectionReference,
  type DocumentReference,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getMessaging, isSupported, type Messaging } from 'firebase/messaging';
import { getAnalytics, isSupported as isAnalyticsSupported, logEvent, type Analytics } from 'firebase/analytics';
import { tenantCollectionPath, tenantDocPath } from './tenantContext';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyDQx0Jq6BglTBel-IqXAA_lo8BWNMA3IjQ',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'jefinvestment-e1fc1.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'jefinvestment-e1fc1',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'jefinvestment-e1fc1.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '1088168942774',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:1088168942774:web:dc5461bed599c344f3da17',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-9J35QQ7V6C'
};

const app = initializeApp(firebaseConfig);

const auth = getAuth(app);
const storage = getStorage(app);

// Initialize Firestore with multi-tab persistent cache + auto-detect long polling
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    cacheSizeBytes: CACHE_SIZE_UNLIMITED,
    tabManager: persistentMultipleTabManager()
  }),
  experimentalAutoDetectLongPolling: true,
});

/**
 * Returns a tenant-scoped Firestore CollectionReference when VITE_SAAS_ENABLED=true,
 * or the root collection in legacy single-tenant mode.
 */
function tenantCollection(collectionName: string, overrideTenantId?: string): CollectionReference {
  return collection(db, tenantCollectionPath(collectionName, overrideTenantId));
}

/**
 * Returns a tenant-scoped Firestore DocumentReference when VITE_SAAS_ENABLED=true,
 * or the root document in legacy single-tenant mode.
 */
function tenantDoc(collectionName: string, docId: string, overrideTenantId?: string): DocumentReference {
  return doc(db, tenantDocPath(collectionName, docId, overrideTenantId));
}

let lastReconnectAt = 0;
async function nudgeFirestoreNetwork(forceCycle = false): Promise<void> {
  const now = Date.now();
  if (now - lastReconnectAt < 4000) return;
  lastReconnectAt = now;
  try {
    if (forceCycle) {
      await disableNetwork(db);
    }
    await enableNetwork(db);
  } catch (e) {
    console.warn('Firestore network nudge notice:', e);
  }
}

// Secondary app for legacy single-tenant user creation
const secondaryApp = initializeApp(firebaseConfig, 'SecondaryApp');
const secondaryAuth = getAuth(secondaryApp);

let messagingInstance: Messaging | null = null;
async function getFirebaseMessaging(): Promise<Messaging | null> {
  if (typeof window === 'undefined') return null;
  if (messagingInstance) return messagingInstance;
  try {
    const supported = await isSupported();
    if (supported) {
      messagingInstance = getMessaging(app);
      return messagingInstance;
    }
  } catch (e) {
    console.warn('Firebase Messaging is not supported in this browser/environment:', e);
  }
  return null;
}

let analyticsInstance: Analytics | null = null;
async function getFirebaseAnalytics(): Promise<Analytics | null> {
  if (typeof window === 'undefined') return null;
  if (analyticsInstance) return analyticsInstance;
  try {
    const supported = await isAnalyticsSupported();
    if (supported && firebaseConfig.measurementId) {
      analyticsInstance = getAnalytics(app);
      return analyticsInstance;
    }
  } catch (e) {
    console.warn('Firebase Analytics is not supported in this environment:', e);
  }
  return null;
}

async function trackAnalyticsEvent(eventName: string, eventParams?: Record<string, any>) {
  try {
    const analytics = await getFirebaseAnalytics();
    if (analytics) {
      logEvent(analytics, eventName, eventParams);
    }
  } catch {
    // Non-blocking fail-safe
  }
}

export {
  app,
  auth,
  db,
  storage,
  firebaseConfig,
  secondaryApp,
  secondaryAuth,
  tenantCollection,
  tenantDoc,
  getFirebaseMessaging,
  getFirebaseAnalytics,
  trackAnalyticsEvent,
  nudgeFirestoreNetwork,
};
