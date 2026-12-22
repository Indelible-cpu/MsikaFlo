import { useEffect } from 'react';
import {
  useSyncQueueStore,
  checkRealConnectivity,
  invalidateConnectivityCache,
  getOfflineSalesBackup,
  getOfflineOps,
} from '../store/syncQueueStore';
import { hasDirtyForm, isTransactionInFlight } from '../utils/appSessionGuard';

let daemonMountCount = 0;
let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
let listenersAttached = false;

function scheduleNextHeartbeat() {
  if (heartbeatTimer) {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (daemonMountCount <= 0) return;

  const { isOnline, pendingCount, consecutiveFailures } = useSyncQueueStore.getState();

  let nextInterval = 30000;
  if (pendingCount > 0) {
    // Fast retry with bounded backoff: 4s -> 8s -> 16s -> 30s max
    const backoff = Math.min(30000, 4000 * Math.pow(2, Math.min(consecutiveFailures, 3)));
    nextInterval = isOnline ? backoff : 6000;
  } else if (!isOnline) {
    nextInterval = 6000;
  }

  heartbeatTimer = setTimeout(() => {
    runHeartbeat().catch(() => {});
  }, nextInterval);
}

async function runHeartbeat() {
  if (
    typeof document !== 'undefined' &&
    document.visibilityState === 'hidden' &&
    useSyncQueueStore.getState().pendingCount === 0
  ) {
    scheduleNextHeartbeat();
    return;
  }

  const realOnline = await checkRealConnectivity();
  const state = useSyncQueueStore.getState();
  const wasOffline = !state.isOnline;
  state.setOnline(realOnline);

  if (realOnline && (state.pendingCount > 0 || wasOffline) && !state.isSyncing) {
    await state.syncAll(false, wasOffline).catch((e) => console.warn('Auto-sync cycle notice:', e));
  }

  scheduleNextHeartbeat();
}

function handleOnline() {
  invalidateConnectivityCache();
  const store = useSyncQueueStore.getState();
  const wasOffline = !store.isOnline;
  store.setOnline(true);
  store.syncAll(false, wasOffline).catch((e) => console.warn('Online sync notice:', e));
  scheduleNextHeartbeat();
}

function handleOffline() {
  invalidateConnectivityCache();
  useSyncQueueStore.getState().setOnline(false);
  scheduleNextHeartbeat();
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible') {
    runHeartbeat().catch(() => {});
  } else if (document.visibilityState === 'hidden') {
    useSyncQueueStore.getState().flushOnPageHide();
  }
}

function handleFocus() {
  const state = useSyncQueueStore.getState();
  if (state.pendingCount > 0 && !state.isSyncing) {
    state.syncAll(false).catch(() => {});
  }
}

function handlePageHide() {
  useSyncQueueStore.getState().flushOnPageHide(true);
}

function handleBeforeUnload(e: BeforeUnloadEvent) {
  const localUnsynced = getOfflineSalesBackup().length + getOfflineOps().length;
  const activeWork = isTransactionInFlight() || hasDirtyForm();

  if (localUnsynced > 0) {
    useSyncQueueStore.getState().flushOnPageHide(true);
  }

  // Queued offline sales & ops are already durably persisted in localStorage,
  // so reloading never loses them. Only prompt Chrome's "Reload site?" dialog
  // when an active in-flight transaction or unsaved form edits would be interrupted.
  if (activeWork) {
    e.preventDefault();
    e.returnValue = 'You have unsaved changes or an active transaction in progress.';
    return e.returnValue;
  }
}

function startSyncDaemon() {
  daemonMountCount += 1;
  if (listenersAttached) return;
  listenersAttached = true;

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('focus', handleFocus);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('beforeunload', handleBeforeUnload);

  runHeartbeat().catch(() => {});
}

function stopSyncDaemon() {
  daemonMountCount = Math.max(0, daemonMountCount - 1);
  if (daemonMountCount > 0 || !listenersAttached) return;

  listenersAttached = false;
  if (heartbeatTimer) {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  }

  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  window.removeEventListener('focus', handleFocus);
  window.removeEventListener('pagehide', handlePageHide);
  window.removeEventListener('beforeunload', handleBeforeUnload);
}

export const useSyncEngine = () => {
  const isOnline = useSyncQueueStore((s) => s.isOnline);
  const isSyncing = useSyncQueueStore((s) => s.isSyncing);
  const pendingCount = useSyncQueueStore((s) => s.pendingCount);
  const pendingSales = useSyncQueueStore((s) => s.pendingSales);
  const lastSyncedAt = useSyncQueueStore((s) => s.lastSyncedAt);
  const syncError = useSyncQueueStore((s) => s.syncError);
  const cloudReadError = useSyncQueueStore((s) => s.cloudReadError);
  const syncAll = useSyncQueueStore((s) => s.syncAll);

  useEffect(() => {
    startSyncDaemon();
    return () => {
      stopSyncDaemon();
    };
  }, []);

  const syncStatus: 'IDLE' | 'SYNCING' | 'ERROR' = isSyncing
    ? 'SYNCING'
    : syncError || cloudReadError
      ? 'ERROR'
      : 'IDLE';

  return {
    isOnline,
    isSyncing,
    pendingCount,
    pendingSales,
    lastSyncedAt,
    syncStatus,
    cloudReadError,
    syncAll,
    processQueue: syncAll,
  };
};
