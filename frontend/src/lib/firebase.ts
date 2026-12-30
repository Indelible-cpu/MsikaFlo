import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  enableNetwork,
  onSnapshot,
  terminate,
  clearIndexedDbPersistence,
  collection,
  doc,
  CACHE_SIZE_UNLIMITED,
  type CollectionReference,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type FirestoreError,
  type Query,
  type QuerySnapshot,
  type SnapshotListenOptions,
  type Unsubscribe,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getMessaging, isSupported, type Messaging } from 'firebase/messaging';
import { getAnalytics, isSupported as isAnalyticsSupported, logEvent, type Analytics } from 'firebase/analytics';
import { tenantCollectionPath, tenantDocPath } from './tenantContext';
import { isInteractiveWorkBusy, onIdleForUpdate } from '../utils/appSessionGuard';
import { reportClientError } from '../utils/telemetry';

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

const APP_CHECK_SITE_KEY = (import.meta.env.VITE_APP_CHECK_SITE_KEY || '').trim();
if (typeof window !== 'undefined' && APP_CHECK_SITE_KEY) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(APP_CHECK_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    // Non-blocking if App Check already initialized during HMR
  }
}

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

const FS_RECOVERY_KEY = 'msikaflo_fs_recovery_at';
const FS_RECOVERY_COOLDOWN_MS = 45_000;
let firestorePoisoned = false;
let recoveryInFlight = false;
let pendingIdleRecovery = false;

function isFirestoreAssertionError(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('internal assertion failed') ||
    (lower.includes('firestore') && lower.includes('unexpected state')) ||
    /\(id:\s*(b815|ca9|da08)\)/i.test(msg)
  );
}

async function clearFirestoreCacheAndReload(): Promise<void> {
  if (typeof window === 'undefined' || recoveryInFlight) return;
  recoveryInFlight = true;
  try {
    sessionStorage.setItem(FS_RECOVERY_KEY, String(Date.now()));
  } catch {
    // Ignore sessionStorage errors
  }

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await Promise.race([terminate(db), wait(2500)]);
  } catch {
    // Ignore terminate errors on poisoned queue
  }
  let idbCleared = false;
  try {
    await Promise.race([
      clearIndexedDbPersistence(db).then(() => {
        idbCleared = true;
      }),
      wait(3000),
    ]);
  } catch {
    // Ignore clearIndexedDbPersistence errors
  }

  // Fallback for multi-tab / WebKit persistence locks: explicitly drop firestore* IndexedDB databases
  if (!idbCleared && typeof indexedDB !== 'undefined' && typeof (indexedDB as any).databases === 'function') {
    try {
      const dbs = await (indexedDB as any).databases();
      const fsDbs = Array.isArray(dbs)
        ? dbs.filter((d: any) => typeof d?.name === 'string' && d.name.toLowerCase().includes('firestore'))
        : [];
      await Promise.race([
        Promise.all(
          fsDbs.map(
            (d: { name: string }) =>
              new Promise<void>((resolve) => {
                const req = indexedDB.deleteDatabase(d.name);
                req.onsuccess = () => resolve();
                req.onerror = () => resolve();
                req.onblocked = () => resolve();
              }),
          ),
        ),
        wait(2000),
      ]);
    } catch {
      // Ignore indexedDB.databases errors
    }
  }
  window.location.reload();
}

function handleFirestoreAssertionFailure(error: unknown, forceReload = false): void {
  firestorePoisoned = true;
  const msg = String((error as any)?.message || error || 'Firestore internal assertion failed');
  console.error('Firestore SDK assertion failure detected:', msg);
  try {
    reportClientError('RUNTIME_ERROR', msg);
  } catch {
    // Non-blocking telemetry
  }

  if (typeof window === 'undefined' || recoveryInFlight) return;

  if (!forceReload) {
    try {
      const lastRecovery = Number(sessionStorage.getItem(FS_RECOVERY_KEY) || 0);
      if (lastRecovery > 0 && Date.now() - lastRecovery < FS_RECOVERY_COOLDOWN_MS) {
        return;
      }
    } catch {
      // Proceed if sessionStorage is unavailable
    }

    if (isInteractiveWorkBusy()) {
      if (!pendingIdleRecovery) {
        pendingIdleRecovery = true;
        const unsub = onIdleForUpdate(() => {
          if (!pendingIdleRecovery || isInteractiveWorkBusy()) return;
          pendingIdleRecovery = false;
          unsub();
          void clearFirestoreCacheAndReload();
        });
      }
      return;
    }
  }

  void clearFirestoreCacheAndReload();
}

function safeOnSnapshot<AppModelType = DocumentData, DbModelType extends DocumentData = DocumentData>(
  queryRef: Query<AppModelType, DbModelType>,
  onNext: (snapshot: QuerySnapshot<AppModelType, DbModelType>) => void,
  onError?: (error: FirestoreError) => void,
): Unsubscribe;
function safeOnSnapshot<AppModelType = DocumentData, DbModelType extends DocumentData = DocumentData>(
  queryRef: Query<AppModelType, DbModelType>,
  options: SnapshotListenOptions,
  onNext: (snapshot: QuerySnapshot<AppModelType, DbModelType>) => void,
  onError?: (error: FirestoreError) => void,
): Unsubscribe;
function safeOnSnapshot<AppModelType = DocumentData, DbModelType extends DocumentData = DocumentData>(
  reference: DocumentReference<AppModelType, DbModelType>,
  onNext: (snapshot: DocumentSnapshot<AppModelType, DbModelType>) => void,
  onError?: (error: FirestoreError) => void,
): Unsubscribe;
function safeOnSnapshot<AppModelType = DocumentData, DbModelType extends DocumentData = DocumentData>(
  reference: DocumentReference<AppModelType, DbModelType>,
  options: SnapshotListenOptions,
  onNext: (snapshot: DocumentSnapshot<AppModelType, DbModelType>) => void,
  onError?: (error: FirestoreError) => void,
): Unsubscribe;
function safeOnSnapshot(
  target: any,
  optionsOrNext: any,
  nextOrError?: any,
  maybeError?: any,
): Unsubscribe {
  if (firestorePoisoned) {
    return () => {};
  }

  const hasOptions = typeof optionsOrNext !== 'function';
  const onNext = hasOptions ? nextOrError : optionsOrNext;
  const userOnError = hasOptions ? maybeError : nextOrError;

  const wrappedOnNext = (snap: any) => {
    try {
      onNext(snap);
    } catch (err) {
      console.error('Firestore snapshot handler error:', err);
    }
  };

  const wrappedOnError = (err: FirestoreError) => {
    if (isFirestoreAssertionError(err)) {
      handleFirestoreAssertionFailure(err);
    }
    userOnError?.(err);
  };

  try {
    const unsub = hasOptions
      ? onSnapshot(target, optionsOrNext, wrappedOnNext, wrappedOnError)
      : onSnapshot(target, wrappedOnNext, wrappedOnError);

    return () => {
      try {
        unsub();
      } catch (err) {
        if (isFirestoreAssertionError(err)) {
          handleFirestoreAssertionFailure(err);
        }
      }
    };
  } catch (err: any) {
    if (isFirestoreAssertionError(err)) {
      handleFirestoreAssertionFailure(err);
    } else {
      console.warn('Failed to attach Firestore listener:', err);
    }
    userOnError?.(err);
    return () => {};
  }
}

let lastReconnectAt = 0;
async function nudgeFirestoreNetwork(forceCycle = false): Promise<void> {
  if (firestorePoisoned) return;
  const now = Date.now();
  const cooldown = forceCycle ? 4000 : 15000;
  if (now - lastReconnectAt < cooldown) return;
  lastReconnectAt = now;
  try {
    // Only nudge enableNetwork without cycling disableNetwork, as disable/enable
    // teardown races with active Watch streams can trigger WatchChangeAggregator ca9 assertions.
    await enableNetwork(db);
  } catch (e) {
    if (isFirestoreAssertionError(e)) {
      handleFirestoreAssertionFailure(e);
    } else {
      console.warn('Firestore network nudge notice:', e);
    }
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
  safeOnSnapshot,
  isFirestoreAssertionError,
  handleFirestoreAssertionFailure,
  clearFirestoreCacheAndReload,
  getFirebaseMessaging,
  getFirebaseAnalytics,
  trackAnalyticsEvent,
  nudgeFirestoreNetwork,
};
